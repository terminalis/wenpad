// Syncing a branch with GitHub: what it lacks, fetching, merging, pushing and publishing.

use super::remote::{callbacks, failure, fetch_options, Login, GITHUB};
use super::repository::{
    branch, filtered, hooks, last_commit, new_paths, signature, Author, Stop, SYNC_HOOKS,
};
use crate::failure::{message, Failure};
use git2::build::CheckoutBuilder;
use git2::{
    DiffFindOptions, ErrorCode, FetchPrune, Index, Oid, PushOptions, RemoteRedirect, Repository,
    RepositoryState, Status, Tree,
};
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::path::Path;

/// What Sync needs to know about a repository, as of the last fetch.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteState {
    /// Whether the repository has any remote; without one, Sync reads Publish to GitHub.
    pub remotes: bool,
    /// The address Sync uses: the branch's upstream remote's, otherwise `origin`'s.
    pub url: Option<String>,
    /// Whether that address is on https://github.com.
    pub github: bool,
    /// The files the commits GitHub lacks change, by their paths in the repository: every committed file before the
    /// branch is on GitHub; none without a remote.
    pub unsent: Vec<String>,
}

/// What a fetch found, before anything in the folder changes. `fetched` is the commit fetched, which Sync merges.
#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Fetched {
    /// GitHub has nothing new.
    UpToDate {
        fetched: String,
    },
    /// Only GitHub moved; `incoming` are the paths its changes touch.
    FastForward {
        fetched: String,
        incoming: Vec<String>,
    },
    /// Both moved; `incoming` are the paths GitHub's changes touch, `conflicts` those both changed on the same lines.
    Merge {
        fetched: String,
        incoming: Vec<String>,
        conflicts: Vec<String>,
    },
    /// The branch has no upstream, or GitHub doesn't have it: Sync publishes it to `origin`.
    Publish,
    Stopped {
        reason: Stop,
        paths: Vec<String>,
    },
}

/// The side kept of a conflicting file.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Choice {
    Mine,
    Theirs,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Synced {
    /// `pushed`: commits went to GitHub. `published`: the branch was new there and is now linked to it. `hooks`:
    /// the repository has hooks git would have run.
    Done {
        pushed: bool,
        published: bool,
        hooks: bool,
    },
    /// GitHub has commits the last fetch didn't bring; the commits stay in the repository, and the next Sync merges
    /// GitHub's.
    Moved,
    /// GitHub refused the push, with its reason; the commits stay in the repository.
    Refused {
        message: String,
    },
    Stopped {
        reason: Stop,
        paths: Vec<String>,
    },
}

/// A branch's upstream: its remote, the branch on that remote, and the local ref that tracks it.
struct Upstream {
    remote: String,
    merge: String,
    tracking: String,
}

fn upstream(repo: &Repository, branch: &str) -> Option<Upstream> {
    let text = |buf: git2::Buf| buf.as_str().ok().map(str::to_string);
    Some(Upstream {
        remote: text(repo.branch_upstream_remote(branch).ok()?)?,
        merge: text(repo.branch_upstream_merge(branch).ok()?)?,
        tracking: text(repo.branch_upstream_name(branch).ok()?)?,
    })
}

pub fn remote_state(repo: &Repository) -> Result<RemoteState, git2::Error> {
    let upstream = branch(repo).and_then(|branch| upstream(repo, &branch));
    let name = upstream
        .as_ref()
        .map_or("origin", |upstream| upstream.remote.as_str());
    let url = repo
        .find_remote(name)
        .ok()
        .and_then(|remote| remote.url().ok().map(str::to_string));
    let tracking = upstream.and_then(|upstream| repo.refname_to_id(&upstream.tracking).ok());
    let remotes = !repo.remotes()?.is_empty();
    Ok(RemoteState {
        remotes,
        github: url.as_deref().is_some_and(|url| url.starts_with(GITHUB)),
        url,
        unsent: if remotes {
            unsent(repo, tracking)?
        } else {
            vec![]
        },
    })
}

/// The files that differ between `tracking` (GitHub's branch as of the last fetch; none when GitHub doesn't have it)
/// and the branch's last commit. A rename counts once, under its new name.
fn unsent(repo: &Repository, tracking: Option<Oid>) -> Result<Vec<String>, git2::Error> {
    let Ok(Some(head)) = last_commit(repo) else {
        return Ok(vec![]);
    };
    let base = match tracking {
        Some(id) => Some(repo.find_commit(id)?.tree()?),
        None => None,
    };
    let mut diff = repo.diff_tree_to_tree(base.as_ref(), Some(&head.tree()?), None)?;
    diff.find_similar(Some(DiffFindOptions::new().renames(true)))?;
    Ok(new_paths(&diff))
}

/// What bringing `fetched` into the checked-out branch would do, refusing what Sync can't do safely.
fn plan(repo: &Repository, fetched: Oid) -> Result<Fetched, git2::Error> {
    let stopped = |reason, paths| Ok(Fetched::Stopped { reason, paths });
    if repo.state() != RepositoryState::Clean {
        return stopped(Stop::Busy, vec![]);
    }
    let head = repo.head()?.peel_to_commit()?;
    let theirs = repo.find_commit(fetched)?;
    let base = repo.merge_base(head.id(), fetched)?;
    let id = fetched.to_string();
    if base == fetched {
        return Ok(Fetched::UpToDate { fetched: id });
    }
    // What GitHub changed is what the folder would change.
    let shared = repo.find_commit(base)?.tree()?;
    let incoming =
        new_paths(&repo.diff_tree_to_tree(Some(&shared), Some(&theirs.tree()?), None)?);
    let filtered = filtered(repo, &incoming)?;
    if !filtered.is_empty() {
        return stopped(Stop::Filter, filtered);
    }
    let changed: Vec<String> = incoming
        .iter()
        .filter(|path| {
            repo.status_file(Path::new(path))
                .is_ok_and(|status| !(status - Status::IGNORED).is_empty())
        })
        .cloned()
        .collect();
    if !changed.is_empty() {
        return stopped(Stop::Changed, changed);
    }
    if base == head.id() {
        return Ok(Fetched::FastForward {
            fetched: id,
            incoming,
        });
    }
    if repo.config()?.get_bool("commit.gpgsign").unwrap_or(false) {
        return stopped(Stop::Signs, vec![]);
    }
    Ok(Fetched::Merge {
        fetched: id,
        incoming,
        conflicts: conflicts(&repo.merge_commits(&head, &theirs, None)?)?,
    })
}

fn conflict_path(conflict: &git2::IndexConflict) -> String {
    let entry = conflict
        .our
        .as_ref()
        .or(conflict.their.as_ref())
        .or(conflict.ancestor.as_ref())
        .expect("a conflict has an entry");
    String::from_utf8_lossy(&entry.path).into_owned()
}

fn conflicts(index: &Index) -> Result<Vec<String>, git2::Error> {
    let mut paths = Vec::new();
    for conflict in index.conflicts()? {
        paths.push(conflict_path(&conflict?));
    }
    Ok(paths)
}

/// Fetches the branch's upstream and works out, without changing the folder, what Sync would do.
pub fn fetch(repo: &Repository, login: Option<&Login>) -> Result<Fetched, Failure> {
    let Some(branch) = branch(repo) else {
        return Ok(Fetched::Stopped {
            reason: Stop::Detached,
            paths: vec![],
        });
    };
    let Some(upstream) = upstream(repo, &branch) else {
        return match repo.find_remote("origin") {
            Ok(_) => Ok(Fetched::Publish),
            Err(_) => Err(message(
                "This branch has no upstream, and the repository has no origin to publish it to.",
            )),
        };
    };
    let mut remote = repo.find_remote(&upstream.remote)?;
    let url = remote.url().unwrap_or_default().to_string();
    let asked = Cell::new(0);
    let refspec = format!("+{}:{}", upstream.merge, upstream.tracking);
    let mut options = fetch_options(callbacks(login, &asked));
    // A branch GitHub doesn't have leaves no tracking ref behind.
    options.prune(FetchPrune::On);
    remote
        .fetch(&[refspec], Some(&mut options), None)
        .map_err(|error| failure(error, &url, login, asked.get()))?;
    let fetched = match repo.refname_to_id(&upstream.tracking) {
        Ok(fetched) => fetched,
        // GitHub doesn't have the branch, as in an empty repository or after deleting it there: Sync publishes it.
        Err(error) if error.code() == ErrorCode::NotFound => return Ok(Fetched::Publish),
        Err(error) => return Err(error.into()),
    };
    Ok(plan(repo, fetched)?)
}

/// git's own wording for merging a fetched branch: "Merge branch 'main' of https://github.com/owner/notes".
fn merge_message(merge: &str, url: &str) -> String {
    let url = url.trim_end_matches('/');
    let url = url.strip_suffix(".git").unwrap_or(url);
    format!(
        "Merge branch '{}' of {url}",
        merge.trim_start_matches("refs/heads/")
    )
}

/// Takes the picked side of each conflicting path, leaving a merge with no conflicts.
fn settle(index: &mut Index, choices: &HashMap<String, Choice>) -> Result<(), Failure> {
    let conflicts = index.conflicts()?.collect::<Result<Vec<_>, _>>()?;
    for conflict in conflicts {
        let path = conflict_path(&conflict);
        let side = match choices.get(&path) {
            Some(Choice::Mine) => conflict.our,
            Some(Choice::Theirs) => conflict.their,
            None => return Err(message(format!("No version of {path} was picked."))),
        };
        index.conflict_remove(Path::new(&path))?;
        // A side that deleted the file leaves it deleted.
        if let Some(mut entry) = side {
            // Stage 0: no longer one side of a conflict.
            entry.flags &= !0x3000;
            index.add(&entry)?;
        }
    }
    Ok(())
}

/// Writes `tree` to the folder through a safe checkout, which refuses to overwrite files changed since the last
/// commit, then moves the branch to `commit`.
fn advance(repo: &Repository, branch: &str, tree: &Tree, commit: Oid) -> Result<(), git2::Error> {
    repo.checkout_tree(tree.as_object(), Some(CheckoutBuilder::new().safe()))?;
    repo.reference(branch, commit, true, "Sync")?;
    Ok(())
}

/// Pushes `refspec` to `remote`, following no redirect to another site. GitHub's answer for the branch comes back
/// through libgit2's push report. Returns how Sync ends when the push didn't go through.
fn push(
    repo: &Repository,
    remote: &str,
    refspec: &str,
    login: Option<&Login>,
) -> Result<Option<Synced>, Failure> {
    let mut remote = repo.find_remote(remote)?;
    let url = remote.url().unwrap_or_default().to_string();
    let (asked, refused) = (Cell::new(0), RefCell::new(None));
    let mut callbacks = callbacks(login, &asked);
    callbacks.push_update_reference(|_, status| {
        if let Some(status) = status {
            *refused.borrow_mut() = Some(status.to_string());
        }
        Ok(())
    });
    let mut options = PushOptions::new();
    options
        .remote_callbacks(callbacks)
        .follow_redirects(RemoteRedirect::None);
    match remote.push(&[refspec], Some(&mut options)) {
        // The remote has commits this repository lacks.
        Err(error) if error.code() == ErrorCode::NotFastForward => Ok(Some(Synced::Moved)),
        Err(error) => Err(failure(error, &url, login, asked.get())),
        Ok(()) => Ok(refused.take().map(|message| Synced::Refused { message })),
    }
}

/// Pushes the branch to `origin` under its own name and links the two, as `git push -u origin <branch>` does.
fn publish_branch(
    repo: &Repository,
    branch: &str,
    login: Option<&Login>,
) -> Result<Synced, Failure> {
    let moved = match push(repo, "origin", &format!("{branch}:{branch}"), login)? {
        Some(refused @ Synced::Refused { .. }) => return Ok(refused),
        moved => moved,
    };
    // Linked also when GitHub's branch of that name has commits this one lacks, so the next Sync merges them.
    let name = branch.trim_start_matches("refs/heads/");
    let mut config = repo.config()?;
    config.set_str(&format!("branch.{name}.remote"), "origin")?;
    config.set_str(&format!("branch.{name}.merge"), branch)?;
    Ok(moved.unwrap_or_else(|| Synced::Done {
        pushed: true,
        published: true,
        hooks: hooks(repo, &config, &SYNC_HOOKS),
    }))
}

/// Brings `fetched` (the commit `fetch` returned) into the branch, with the writer's pick for each conflicting path,
/// writes the result to the folder and pushes; with no `fetched`, publishes the branch to `origin`. The folder
/// changes only once everything is settled, through a safe checkout, and no merge state is written to `.git`.
pub fn sync(
    repo: &Repository,
    fetched: Option<&str>,
    choices: &HashMap<String, Choice>,
    author: Option<&Author>,
    login: Option<&Login>,
) -> Result<Synced, Failure> {
    let Some(branch) = branch(repo) else {
        return Ok(Synced::Stopped {
            reason: Stop::Detached,
            paths: vec![],
        });
    };
    let Some(fetched) = fetched else {
        return publish_branch(repo, &publishable(repo)?, login);
    };
    let fetched = Oid::from_str(fetched)?;
    let upstream = upstream(repo, &branch)
        .ok_or_else(|| message("This branch has no upstream to sync with."))?;
    let advanced = match plan(repo, fetched)? {
        Fetched::Stopped { reason, paths } => return Ok(Synced::Stopped { reason, paths }),
        Fetched::UpToDate { .. } | Fetched::Publish => false,
        Fetched::FastForward { .. } => {
            let tree = repo.find_commit(fetched)?.tree()?;
            advance(repo, &branch, &tree, fetched)?;
            true
        }
        Fetched::Merge { .. } => {
            let Some(signature) = signature(repo, author)? else {
                return Ok(Synced::Stopped {
                    reason: Stop::Identity,
                    paths: vec![],
                });
            };
            let head = repo.head()?.peel_to_commit()?;
            let theirs = repo.find_commit(fetched)?;
            let mut index = repo.merge_commits(&head, &theirs, None)?;
            settle(&mut index, choices)?;
            let tree = repo.find_tree(index.write_tree_to(repo)?)?;
            let remote = repo.find_remote(&upstream.remote)?;
            let message = merge_message(&upstream.merge, remote.url().unwrap_or_default());
            let parents = [&head, &theirs];
            let merged = repo.commit(None, &signature, &signature, &message, &tree, &parents)?;
            advance(repo, &branch, &tree, merged)?;
            true
        }
    };
    let head = repo.refname_to_id(&branch)?;
    let pushed = repo.graph_ahead_behind(head, fetched)?.0 > 0;
    if pushed {
        let refspec = format!("{branch}:{}", upstream.merge);
        if let Some(ended) = push(repo, &upstream.remote, &refspec, login)? {
            return Ok(ended);
        }
    }
    Ok(Synced::Done {
        pushed,
        published: false,
        hooks: (advanced || pushed) && hooks(repo, &repo.config()?, &SYNC_HOOKS),
    })
}

/// The branch Publish to GitHub pushes: the one checked out, once it has a commit.
pub fn publishable(repo: &Repository) -> Result<String, Failure> {
    let branch = branch(repo)
        .ok_or_else(|| message("This repository isn't on a branch, so WenPad can't publish it."))?;
    repo.refname_to_id(&branch).map_err(|_| {
        message("There's nothing to publish yet: save a file in this repository first.")
    })?;
    Ok(branch)
}

/// Adds `url` as the repository's `origin` and publishes `branch` there.
pub fn publish(
    repo: &Repository,
    url: &str,
    branch: &str,
    login: Option<&Login>,
) -> Result<Synced, Failure> {
    repo.remote("origin", url)?;
    publish_branch(repo, branch, login)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::history::{log, tracked};
    use crate::git::testing::*;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    /// An empty bare repository standing in for GitHub.
    fn bare() -> PathBuf {
        let root = folder();
        Repository::init_bare(&root).unwrap();
        root
    }

    fn push_branch(root: &Path, branch: &str) {
        let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
        let repo = opened(root);
        let mut origin = repo.find_remote("origin").unwrap();
        origin.push(&[refspec], None).unwrap();
    }

    /// A bare repository standing in for GitHub, holding a.md and b.md on master, and the writer's clone of it.
    fn github() -> (PathBuf, PathBuf) {
        let (seed, repo) = repository();
        write(&seed, "a.md", "# A\none\n");
        write(&seed, "b.md", "# B\none\n");
        save(&seed, &["a.md", "b.md"], "First");
        let origin = bare();
        repo.remote("origin", &url(&origin)).unwrap();
        push_branch(&seed, "master");
        let root = writer(&origin);
        (origin, root)
    }

    /// A clone of `origin` whose settings name its author.
    fn writer(origin: &Path) -> PathBuf {
        let root = PathBuf::from(clone_into(origin, &folder()).unwrap().folder);
        name_author(&opened(&root));
        root
    }

    /// A change made on GitHub: another clone commits `text` to `path` and pushes it.
    fn on_github(origin: &Path, path: &str, text: &str) {
        let other = writer(origin);
        edit(&other, path, text, "Edit on GitHub");
        push_branch(&other, "master");
    }

    fn fetched_id(fetched: &Fetched) -> String {
        match fetched {
            Fetched::UpToDate { fetched, .. }
            | Fetched::FastForward { fetched, .. }
            | Fetched::Merge { fetched, .. } => fetched.clone(),
            other => panic!("nothing fetched: {other:?}"),
        }
    }

    fn tip(root: &Path, name: &str) -> Oid {
        opened(root).refname_to_id(name).unwrap()
    }

    const PUBLISHED: Synced = Synced::Done {
        pushed: true,
        published: true,
        hooks: false,
    };

    fn synced(pushed: bool) -> Synced {
        Synced::Done {
            pushed,
            published: false,
            hooks: false,
        }
    }

    fn stopped(reason: Stop, paths: &[&str]) -> Fetched {
        Fetched::Stopped {
            reason,
            paths: paths.iter().map(|path| path.to_string()).collect(),
        }
    }

    fn fetch_now(root: &Path) -> Fetched {
        fetch(&opened(root), None).unwrap()
    }

    fn state(root: &Path) -> RemoteState {
        remote_state(&opened(root)).unwrap()
    }

    fn publish_now(root: &Path) -> Result<Synced, Failure> {
        sync(&opened(root), None, &HashMap::new(), None, None)
    }

    /// Checks out a new branch, draft.
    fn draft(root: &Path) {
        let repo = opened(root);
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        repo.branch("draft", &head, false).unwrap();
        repo.set_head("refs/heads/draft").unwrap();
    }

    fn draft_upstream(root: &Path) -> String {
        let config = opened(root).config().unwrap();
        config.get_string("branch.draft.merge").unwrap()
    }

    /// GitHub's repository with b.md edited, and the writer's clone with a.md edited.
    fn diverged() -> (PathBuf, PathBuf) {
        let (origin, root) = github();
        on_github(&origin, "b.md", "# B\ntwo\n");
        edit(&root, "a.md", "# A\ntwo\n", "Edit A");
        (origin, root)
    }

    fn sync_now(root: &Path, fetched: &Fetched, choices: &HashMap<String, Choice>) -> Synced {
        sync(
            &opened(root),
            Some(&fetched_id(fetched)),
            choices,
            None,
            None,
        )
        .unwrap()
    }

    #[test]
    fn remote_state_tells_publish_from_sync_and_lists_files_not_on_github() {
        let (plain, _repo) = repository();
        let alone = RemoteState {
            remotes: false,
            url: None,
            github: false,
            unsent: vec![],
        };
        assert_eq!(state(&plain), alone);
        let (origin, root) = github();
        edit(&root, "a.md", "# A\ntwo\n", "Edit A");
        let cloned = RemoteState {
            remotes: true,
            url: Some(url(&origin)),
            github: false,
            unsent: vec!["a.md".into()],
        };
        assert_eq!(state(&root), cloned);
        opened(&root)
            .remote_set_url("origin", "https://github.com/owner/notes.git")
            .unwrap();
        assert!(state(&root).github);
    }

    #[test]
    fn a_rename_is_one_file_not_on_github_and_only_committed_files_are_tracked() {
        let (_origin, root) = github();
        assert_eq!(state(&root).unsent, Vec::<String>::new());
        fs::rename(root.join("b.md"), root.join("c.md")).unwrap();
        save(&root, &["b.md", "c.md"], "Rename B");
        assert_eq!(state(&root).unsent, vec!["c.md"]);
        assert!(tracked(&opened(&root), "a.md"));
        assert!(tracked(&opened(&root), "c.md"));
        assert!(!tracked(&opened(&root), "b.md"));
        write(&root, "loose.md", "x");
        assert!(!tracked(&opened(&root), "loose.md"));
    }

    #[test]
    fn github_s_commits_fast_forward_into_the_folder() {
        let (origin, root) = github();
        on_github(&origin, "b.md", "# B\ntwo\n");
        let fetched = fetch_now(&root);
        assert!(
            matches!(&fetched, Fetched::FastForward { incoming, .. } if *incoming == ["b.md"]),
            "{fetched:?}"
        );
        assert_eq!(sync_now(&root, &fetched, &HashMap::new()), synced(false));
        assert_eq!(read(&root, "b.md"), "# B\ntwo\n");
        assert_eq!(
            tip(&root, "refs/heads/master"),
            tip(&origin, "refs/heads/master")
        );
    }

    #[test]
    fn saves_github_lacks_are_pushed_and_hooks_reported() {
        let (origin, root) = github();
        edit(&root, "a.md", "# A\ntwo\n", "Edit A");
        hook(&root, "pre-push");
        let fetched = fetch_now(&root);
        assert!(matches!(fetched, Fetched::UpToDate { .. }), "{fetched:?}");
        let pushed = Synced::Done {
            pushed: true,
            published: false,
            hooks: true,
        };
        assert_eq!(sync_now(&root, &fetched, &HashMap::new()), pushed);
        assert_eq!(
            tip(&origin, "refs/heads/master"),
            tip(&root, "refs/heads/master")
        );
        assert_eq!(state(&root).unsent, Vec::<String>::new());
    }

    #[test]
    fn edits_to_different_files_merge_in_one_commit_with_git_s_message() {
        let (origin, root) = diverged();
        let fetched = fetch_now(&root);
        assert!(
            matches!(&fetched, Fetched::Merge { incoming, conflicts, .. }
                if *incoming == ["b.md"] && conflicts.is_empty()),
            "{fetched:?}"
        );
        assert_eq!(sync_now(&root, &fetched, &HashMap::new()), synced(true));
        let repo = opened(&root);
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.parent_count(), 2);
        assert_eq!(
            head.message().unwrap(),
            format!("Merge branch 'master' of {}", url(&origin))
        );
        assert_eq!(head.author().name().unwrap(), "Writer");
        assert_eq!(read(&root, "a.md"), "# A\ntwo\n");
        assert_eq!(read(&root, "b.md"), "# B\ntwo\n");
        assert_eq!(tip(&origin, "refs/heads/master"), head.id());
        assert!(!root.join(".git/MERGE_HEAD").exists());
        assert_eq!(
            merge_message("refs/heads/main", "https://github.com/owner/notes.git/"),
            "Merge branch 'main' of https://github.com/owner/notes"
        );
    }

    #[test]
    fn each_conflicting_file_keeps_the_side_picked() {
        for (choice, kept) in [
            (Choice::Mine, "# A\nmine\n"),
            (Choice::Theirs, "# A\ngithub\n"),
        ] {
            let (origin, root) = github();
            on_github(&origin, "a.md", "# A\ngithub\n");
            edit(&root, "a.md", "# A\nmine\n", "Edit A");
            let fetched = fetch_now(&root);
            assert!(
                matches!(&fetched, Fetched::Merge { conflicts, .. } if *conflicts == ["a.md"]),
                "{fetched:?}"
            );
            let choices = HashMap::from([("a.md".to_string(), choice)]);
            assert_eq!(sync_now(&root, &fetched, &choices), synced(true));
            assert_eq!(read(&root, "a.md"), kept);
            // Version history hides the merge commit: the file matches the side kept.
            let newest = log(&opened(&root), "a.md", 0, 1).unwrap().remove(0);
            assert!(
                !newest.message.starts_with("Merge branch"),
                "{}",
                newest.message
            );
        }
    }

    #[test]
    fn a_branch_github_lacks_is_published_and_linked() {
        let (origin, root) = github();
        draft(&root);
        edit(&root, "a.md", "# A\ndraft\n", "Draft A");
        assert_eq!(fetch_now(&root), Fetched::Publish);
        assert_eq!(publish_now(&root).unwrap(), PUBLISHED);
        assert_eq!(
            tip(&origin, "refs/heads/draft"),
            tip(&root, "refs/heads/draft")
        );
        assert_eq!(draft_upstream(&root), "refs/heads/draft");
        assert_eq!(state(&root).unsent, Vec::<String>::new());
    }

    #[test]
    fn a_new_repository_is_published_to_an_empty_remote() {
        let (root, _repo) = repository();
        assert_eq!(
            publishable(&opened(&root)),
            Err(message(
                "There's nothing to publish yet: save a file in this repository first."
            ))
        );
        edit(&root, "a.md", "one\n", "Add a.md");
        let branch = publishable(&opened(&root)).unwrap();
        let origin = bare();
        assert_eq!(
            publish(&opened(&root), &url(&origin), &branch, None).unwrap(),
            PUBLISHED
        );
        assert_eq!(tip(&origin, &branch), tip(&root, &branch));
        assert!(state(&root).remotes);
    }

    #[test]
    fn a_clone_of_an_empty_repository_publishes_its_first_save() {
        let origin = bare();
        let root = writer(&origin);
        assert_eq!(fetch_now(&root), Fetched::Publish);
        assert_eq!(
            publish_now(&root),
            Err(message(
                "There's nothing to publish yet: save a file in this repository first."
            ))
        );
        edit(&root, "a.md", "one\n", "Add a.md");
        assert_eq!(fetch_now(&root), Fetched::Publish);
        assert_eq!(publish_now(&root).unwrap(), PUBLISHED);
        let branch = publishable(&opened(&root)).unwrap();
        assert_eq!(tip(&origin, &branch), tip(&root, &branch));
    }

    #[test]
    fn publishing_a_branch_github_already_has_links_it_for_the_next_sync_to_merge() {
        let (origin, root) = github();
        let other = writer(&origin);
        for (checkout, path) in [(&other, "b.md"), (&root, "a.md")] {
            draft(checkout);
            edit(checkout, path, "draft\n", "Draft");
        }
        push_branch(&other, "draft");
        assert_eq!(publish_now(&root).unwrap(), Synced::Moved);
        assert_eq!(draft_upstream(&root), "refs/heads/draft");
        let fetched = fetch_now(&root);
        assert!(matches!(fetched, Fetched::Merge { .. }), "{fetched:?}");
    }

    #[test]
    fn github_moving_between_fetch_and_push_changes_nothing() {
        let (origin, root) = github();
        edit(&root, "a.md", "# A\ntwo\n", "Edit A");
        let fetched = fetch_now(&root);
        on_github(&origin, "b.md", "# B\ntwo\n");
        let before = tip(&root, "refs/heads/master");
        assert_eq!(sync_now(&root, &fetched, &HashMap::new()), Synced::Moved);
        assert_eq!(tip(&root, "refs/heads/master"), before);
    }

    #[test]
    fn a_push_github_refuses_is_reported_with_its_reason() {
        let (origin, root) = github();
        edit(&root, "a.md", "# A\ntwo\n", "Edit A");
        let fetched = fetch_now(&root);
        // A lock on GitHub's branch makes the update fail, as a protected branch's refusal would.
        fs::write(origin.join("refs/heads/master.lock"), "").unwrap();
        let synced = sync_now(&root, &fetched, &HashMap::new());
        assert!(
            matches!(&synced, Synced::Refused { message } if message.contains("lock")),
            "{synced:?}"
        );
        assert_eq!(state(&root).unsent, vec!["a.md"]);
    }

    #[test]
    fn sync_stops_changing_nothing_when_it_cannot_merge_safely() {
        // Not on a branch.
        let (_, root) = github();
        let repo = opened(&root);
        repo.set_head_detached(repo.head().unwrap().target().unwrap())
            .unwrap();
        assert_eq!(fetch(&repo, None).unwrap(), stopped(Stop::Detached, &[]));

        // Another tool left a merge part-way.
        let (origin, root) = github();
        on_github(&origin, "b.md", "# B\ntwo\n");
        let commit = tip(&root, "refs/heads/master");
        fs::write(root.join(".git/MERGE_HEAD"), format!("{commit}\n")).unwrap();
        assert_eq!(fetch_now(&root), stopped(Stop::Busy, &[]));

        // A file GitHub changed was changed here by another tool and not committed.
        let (origin, root) = github();
        on_github(&origin, "b.md", "# B\ntwo\n");
        write(&root, "b.md", "# B\nmine, uncommitted\n");
        assert_eq!(fetch_now(&root), stopped(Stop::Changed, &["b.md"]));
        assert_eq!(read(&root, "b.md"), "# B\nmine, uncommitted\n");

        // A merge in a repository that signs its commits.
        let (_, root) = diverged();
        opened(&root)
            .config()
            .unwrap()
            .set_bool("commit.gpgsign", true)
            .unwrap();
        assert_eq!(fetch_now(&root), stopped(Stop::Signs, &[]));

        // GitHub changed a file under a filter WenPad can't run.
        let (origin, root) = github();
        fs::write(root.join(".git/info/attributes"), "*.bin filter=lfs\n").unwrap();
        on_github(&origin, "x.bin", "pointer\n");
        assert_eq!(fetch_now(&root), stopped(Stop::Filter, &["x.bin"]));

        // A merge commit needs a name and email, and git has none: WenPad asks, then syncs with the answer.
        let (_, root) = diverged();
        let mut config = opened(&root).config().unwrap();
        config.remove("user.name").unwrap();
        config.remove("user.email").unwrap();
        let fetched = fetch_now(&root);
        let identity = Synced::Stopped {
            reason: Stop::Identity,
            paths: vec![],
        };
        assert_eq!(sync_now(&root, &fetched, &HashMap::new()), identity);
        let author = Author {
            name: "Asked".into(),
            email: "asked@example.com".into(),
        };
        let answered = sync(
            &opened(&root),
            Some(&fetched_id(&fetched)),
            &HashMap::new(),
            Some(&author),
            None,
        );
        assert_eq!(answered.unwrap(), synced(true));
        assert_eq!(head(&root).1, "Asked");
    }

    #[test]
    fn the_page_receives_each_fetch_and_sync_result_by_kind() {
        let (fetched, paths) = (|| "abc123".to_string(), || vec!["a.md".to_string()]);
        assert_eq!(
            json!([
                Fetched::UpToDate { fetched: fetched() },
                Fetched::FastForward {
                    fetched: fetched(),
                    incoming: paths()
                },
                Fetched::Merge {
                    fetched: fetched(),
                    incoming: paths(),
                    conflicts: paths()
                },
                Fetched::Publish,
                Fetched::Stopped {
                    reason: Stop::Filter,
                    paths: paths()
                },
            ]),
            json!([
                { "kind": "upToDate", "fetched": "abc123" },
                { "kind": "fastForward", "fetched": "abc123", "incoming": ["a.md"] },
                { "kind": "merge", "fetched": "abc123", "incoming": ["a.md"], "conflicts": ["a.md"] },
                { "kind": "publish" },
                { "kind": "stopped", "reason": "filter", "paths": ["a.md"] }
            ])
        );
        assert_eq!(
            json!([
                Synced::Done {
                    pushed: true,
                    published: false,
                    hooks: true
                },
                Synced::Moved,
                Synced::Refused {
                    message: "Why.".into()
                },
                Synced::Stopped {
                    reason: Stop::Changed,
                    paths: paths()
                },
            ]),
            json!([
                { "kind": "done", "pushed": true, "published": false, "hooks": true },
                { "kind": "moved" },
                { "kind": "refused", "message": "Why." },
                { "kind": "stopped", "reason": "changed", "paths": ["a.md"] }
            ])
        );
        assert_eq!(
            json!([Stop::Detached, Stop::Busy, Stop::Signs, Stop::Identity]),
            json!(["detached", "busy", "signs", "identity"])
        );
    }
}
