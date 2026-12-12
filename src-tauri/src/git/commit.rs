// Committing what WenPad saves.

use super::repository::{filter_of, hooks, last_commit, signature, Author, Stop, COMMIT_HOOKS};
use git2::{Commit, Index, Repository, RepositoryState};
use serde::Serialize;
use std::path::{Component, Path};

/// A path WenPad saved but left out of the commit, and why: `lfs`, `filter` or `ignored`.
#[derive(Serialize, Debug, PartialEq)]
pub struct LeftOut {
    pub path: String,
    pub reason: &'static str,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// `hooks`: the repository has commit hooks, which libgit2 doesn't run.
    Committed {
        hooks: bool,
        left_out: Vec<LeftOut>,
    },
    /// The files already matched the last commit.
    Unchanged {
        left_out: Vec<LeftOut>,
    },
    Refused {
        reason: Stop,
    },
}

/// Commits only `paths`, relative to the repository's folder, as they are on disk: a file that exists is
/// added, one that doesn't is removed (a deleted folder by its own path). Anything else already staged
/// stays staged and out of the commit. Files stored in Git LFS or under another git filter, and
/// untracked ones git ignores, are left out.
pub fn commit(
    repo: &Repository,
    paths: &[String],
    message: &str,
    author: Option<&Author>,
) -> Result<Outcome, git2::Error> {
    let root = repo
        .workdir()
        .ok_or_else(|| git2::Error::from_str("the repository has no working folder"))?;
    let refused = |reason| Ok(Outcome::Refused { reason });
    let config = repo.config()?;
    if config.get_bool("commit.gpgsign").unwrap_or(false) {
        return refused(Stop::Signs);
    }
    if repo.state() != RepositoryState::Clean {
        return refused(Stop::Busy);
    }
    if repo.head_detached()? {
        return refused(Stop::Detached);
    }
    let Some(signature) = signature(repo, author)? else {
        return refused(Stop::Identity);
    };
    let parent = last_commit(repo)?;
    let mut index = repo.index()?;
    let mut only = Index::new()?;
    if let Some(parent) = &parent {
        only.read_tree(&parent.tree()?)?;
    }
    let real_root = root
        .canonicalize()
        .map_err(|error| git2::Error::from_str(&error.to_string()))?;
    let mut left_out = Vec::new();
    for path in paths {
        let relative = Path::new(path);
        let full = root.join(relative);
        if path.contains('\\')
            || !relative
                .components()
                .all(|part| matches!(part, Component::Normal(_)))
            || !inside(&real_root, &full)
        {
            return Err(git2::Error::from_str(&format!(
                "{path} is not inside the repository."
            )));
        }
        if full.is_file() {
            if let Some(reason) = kept_out(repo, &index, relative)? {
                left_out.push(LeftOut {
                    path: path.clone(),
                    reason,
                });
                continue;
            }
            index.add_path(relative)?;
            if let Some(entry) = index.get_path(relative, 0) {
                only.add(&entry)?;
            }
        } else if !full.exists() {
            for index in [&mut index, &mut only] {
                index.remove_path(relative)?;
                index.remove_dir(relative, 0)?;
            }
        }
    }
    index.write()?;
    let tree = repo.find_tree(only.write_tree_to(repo)?)?;
    let unchanged = match &parent {
        Some(parent) => parent.tree_id() == tree.id(),
        None => tree.is_empty(),
    };
    if unchanged {
        return Ok(Outcome::Unchanged { left_out });
    }
    let parents: Vec<&Commit> = parent.iter().collect();
    repo.commit(
        Some("HEAD"),
        &signature,
        &signature,
        message,
        &tree,
        &parents,
    )?;
    Ok(Outcome::Committed {
        hooks: hooks(repo, &config, &COMMIT_HOOKS),
        left_out,
    })
}

/// Whether `full`'s real path lies inside `real_root`: a path that is gone by its nearest folder that is there, so a
/// link to a folder outside can't take a commit there.
fn inside(real_root: &Path, full: &Path) -> bool {
    full.ancestors()
        .find(|path| path.exists())
        .and_then(|path| path.canonicalize().ok())
        .is_some_and(|real| real.starts_with(real_root))
}

/// Why a file stays out of the commit, if it does.
fn kept_out(
    repo: &Repository,
    index: &Index,
    path: &Path,
) -> Result<Option<&'static str>, git2::Error> {
    Ok(match filter_of(repo, path)?.as_deref() {
        Some("lfs") => Some("lfs"),
        Some(_) => Some("filter"),
        None if index.get_path(path, 0).is_none() && repo.status_should_ignore(path)? => {
            Some("ignored")
        }
        None => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::*;
    use serde_json::json;
    use std::fs;

    fn committed(hooks: bool) -> Outcome {
        Outcome::Committed {
            hooks,
            left_out: vec![],
        }
    }

    fn refused(reason: Stop) -> Outcome {
        Outcome::Refused { reason }
    }

    fn tree_paths(root: &Path) -> Vec<String> {
        let repo = opened(root);
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        let mut paths = Vec::new();
        tree.walk(git2::TreeWalkMode::PreOrder, |dir, entry| {
            if entry.kind() == Some(git2::ObjectType::Blob) {
                paths.push(format!("{dir}{}", entry.name().unwrap()));
            }
            git2::TreeWalkResult::Ok
        })
        .unwrap();
        paths
    }

    #[test]
    fn a_commit_adds_changes_renames_and_deletions() {
        let (root, _repo) = repository();
        write(&root, "a.md", "one\n");
        write(&root, "docs/b.md", "two\n");
        assert_eq!(
            save(&root, &["a.md", "docs/b.md"], "Add a.md; add docs/b.md"),
            committed(false)
        );
        assert_eq!(tree_paths(&root), vec!["a.md", "docs/b.md"]);
        assert_eq!(
            head(&root),
            ("Add a.md; add docs/b.md".to_string(), "Writer".to_string())
        );
        fs::rename(root.join("a.md"), root.join("c.md")).unwrap();
        assert_eq!(
            save(&root, &["a.md", "c.md"], "Rename a.md to c.md"),
            committed(false)
        );
        assert_eq!(tree_paths(&root), vec!["c.md", "docs/b.md"]);
        fs::remove_dir_all(root.join("docs")).unwrap();
        assert_eq!(save(&root, &["docs"], "Delete docs"), committed(false));
        assert_eq!(tree_paths(&root), vec!["c.md"]);
        assert_eq!(
            save(&root, &["c.md"], "Edit c.md"),
            Outcome::Unchanged { left_out: vec![] }
        );
    }

    #[test]
    fn changes_another_tool_staged_stay_out_of_the_commit() {
        let (root, _repo) = repository();
        write(&root, "a.md", "one\n");
        write(&root, "b.md", "one\n");
        save(&root, &["a.md", "b.md"], "Add files");
        write(&root, "b.md", "staged elsewhere\n");
        let other = Repository::open(&root).unwrap();
        let mut index = other.index().unwrap();
        index.add_path(Path::new("b.md")).unwrap();
        index.write().unwrap();
        assert_eq!(
            save(&root, &["a.md"], "Edit a.md"),
            Outcome::Unchanged { left_out: vec![] }
        );
        assert_eq!(edit(&root, "a.md", "two\n", "Edit a.md"), committed(false));
        let repo = Repository::open(&root).unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        let in_head = tree.get_path(Path::new("b.md")).unwrap().id();
        assert_eq!(repo.find_blob(in_head).unwrap().content(), b"one\n");
        let staged = repo
            .index()
            .unwrap()
            .get_path(Path::new("b.md"), 0)
            .unwrap()
            .id;
        assert_ne!(staged, in_head);
    }

    #[test]
    fn paths_that_leave_the_repository_are_refused_and_nothing_is_committed() {
        let (root, _repo) = repository();
        edit(&root, "a.md", "one\n", "Add a.md");
        let before = head(&root);
        let outside = folder().join("x").to_string_lossy().into_owned();
        for path in [outside.as_str(), "../x", "a/../../x"] {
            write(&root, "a.md", "two\n");
            let error = commit(&opened(&root), &[path.to_string()], "Leave", None).unwrap_err();
            assert_eq!(
                error.message(),
                format!("{path} is not inside the repository.")
            );
            assert_eq!(head(&root), before);
        }
    }

    #[cfg(unix)]
    #[test]
    fn paths_through_a_link_to_a_folder_outside_are_refused() {
        let (root, _repo) = repository();
        edit(&root, "a.md", "one\n", "Add a.md");
        let before = head(&root);
        let outside = folder();
        write(&outside, "x.md", "outside\n");
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        for path in ["link/x.md", "link/gone.md"] {
            let error = commit(&opened(&root), &[path.to_string()], "Leave", None).unwrap_err();
            assert_eq!(
                error.message(),
                format!("{path} is not inside the repository.")
            );
            assert_eq!(head(&root), before);
        }
    }

    #[test]
    fn the_given_author_is_used_only_when_git_has_none() {
        let root = folder();
        Repository::init(&root).unwrap();
        write(&root, "a.md", "one\n");
        let paths = vec!["a.md".to_string()];
        assert_eq!(
            commit(&opened(&root), &paths, "Add a.md", None).unwrap(),
            refused(Stop::Identity)
        );
        let fallback = Author {
            name: "Fallback".into(),
            email: "fallback@example.com".into(),
        };
        assert_eq!(
            commit(&opened(&root), &paths, "Add a.md", Some(&fallback)).unwrap(),
            committed(false)
        );
        assert_eq!(head(&root).1, "Fallback");
        name_author(&opened(&root));
        write(&root, "a.md", "two\n");
        assert_eq!(
            commit(&opened(&root), &paths, "Edit a.md", Some(&fallback)).unwrap(),
            committed(false)
        );
        assert_eq!(head(&root).1, "Writer");
    }

    #[test]
    fn signing_a_part_way_merge_and_a_detached_commit_refuse() {
        let (root, repo) = repository();
        edit(&root, "a.md", "one\n", "Add a.md");
        write(&root, "a.md", "two\n");
        let mut config = repo.config().unwrap();
        config.set_bool("commit.gpgsign", true).unwrap();
        assert_eq!(save(&root, &["a.md"], "Edit a.md"), refused(Stop::Signs));
        config.remove("commit.gpgsign").unwrap();
        let tip = repo.head().unwrap().target().unwrap();
        fs::write(root.join(".git/MERGE_HEAD"), format!("{tip}\n")).unwrap();
        assert_eq!(save(&root, &["a.md"], "Edit a.md"), refused(Stop::Busy));
        fs::remove_file(root.join(".git/MERGE_HEAD")).unwrap();
        repo.set_head_detached(tip).unwrap();
        assert_eq!(save(&root, &["a.md"], "Edit a.md"), refused(Stop::Detached));
    }

    #[test]
    fn files_under_a_filter_and_ignored_ones_are_left_out() {
        let (root, _repo) = repository();
        let files = [
            (
                ".gitattributes",
                "*.png filter=lfs diff=lfs merge=lfs -text\nsecret.md filter=git-crypt\n",
            ),
            (".gitignore", "private/\n"),
            ("a.png", "image"),
            ("secret.md", "secret\n"),
            ("private/p.md", "secret\n"),
            ("a.md", "one\n"),
        ];
        for (path, text) in files {
            write(&root, path, text);
        }
        let left_out = [
            ("a.png", "lfs"),
            ("secret.md", "filter"),
            ("private/p.md", "ignored"),
        ]
        .map(|(path, reason)| LeftOut {
            path: path.into(),
            reason,
        });
        assert_eq!(
            save(&root, &files.map(|(path, _)| path), "Add files"),
            Outcome::Committed {
                hooks: false,
                left_out: left_out.into()
            }
        );
        assert_eq!(
            tree_paths(&root),
            vec![".gitattributes", ".gitignore", "a.md"]
        );
    }

    #[test]
    fn commit_hooks_are_reported_and_samples_are_not() {
        let (root, _repo) = repository();
        hook(&root, "pre-commit.sample");
        assert_eq!(edit(&root, "a.md", "one\n", "Add a.md"), committed(false));
        hook(&root, "pre-commit");
        assert_eq!(edit(&root, "a.md", "two\n", "Edit a.md"), committed(true));
    }

    #[test]
    fn core_hooks_path_is_followed() {
        let (root, repo) = repository();
        let mut config = repo.config().unwrap();
        config.set_str("core.hooksPath", "githooks").unwrap();
        write(&root, "githooks/pre-commit", "");
        assert_eq!(edit(&root, "a.md", "one\n", "Add a.md"), committed(true));
    }

    #[test]
    fn hooks_in_a_worktree_are_reported() {
        let (root, repo) = repository();
        edit(&root, "a.md", "one\n", "Add a.md");
        hook(&root, "pre-commit");
        let linked = folder().join("linked");
        repo.worktree("linked", &linked, None).unwrap();
        assert_eq!(edit(&linked, "a.md", "two\n", "Edit a.md"), committed(true));
    }

    #[test]
    fn the_page_receives_each_commit_outcome_by_kind() {
        let left_out = || {
            vec![LeftOut {
                path: "a.png".into(),
                reason: "lfs",
            }]
        };
        assert_eq!(
            json!([
                Outcome::Committed {
                    hooks: true,
                    left_out: left_out()
                },
                Outcome::Unchanged {
                    left_out: left_out()
                },
                refused(Stop::Signs),
                refused(Stop::Busy),
                refused(Stop::Detached),
                refused(Stop::Identity),
            ]),
            json!([
                { "kind": "committed", "hooks": true, "leftOut": [{ "path": "a.png", "reason": "lfs" }] },
                { "kind": "unchanged", "leftOut": [{ "path": "a.png", "reason": "lfs" }] },
                { "kind": "refused", "reason": "signs" },
                { "kind": "refused", "reason": "busy" },
                { "kind": "refused", "reason": "detached" },
                { "kind": "refused", "reason": "identity" }
            ])
        );
    }
}
