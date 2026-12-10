// Finding, opening and starting repositories, and what the other git modules look up in one.

use git2::{
    AttrCheckFlags, Commit, Config, Diff, ErrorCode, Repository, RepositoryInitOptions, Signature,
    Status,
};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// The name and email WenPad keeps for repositories whose git settings have none.
#[derive(Deserialize)]
pub struct Author {
    pub name: String,
    pub email: String,
}

/// The repositories at `folder` and directly inside it, as paths relative to it ("" for the folder itself).
/// Repositories outside what `allowed` reaches, or that libgit2 can't open, are left out.
pub fn repositories(
    folder: &Path,
    allowed: impl Fn(&Path) -> bool,
) -> std::io::Result<Vec<String>> {
    let mut found = Vec::new();
    if folder.join(".git").exists() {
        found.push(String::new());
    }
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() && entry.path().join(".git").exists() {
            found.push(entry.file_name().to_string_lossy().into_owned());
        }
    }
    found.retain(|name| open(&folder.join(name), &allowed).is_some());
    found.sort();
    Ok(found)
}

/// The repository at `root`, when it works on `root` itself (not a folder its settings point elsewhere) and
/// keeps its git data, shared data included, where `allowed` says WenPad may reach. WenPad works on the
/// repository this returns, so changing its settings afterwards can't move its working folder or git data.
pub fn open(root: &Path, allowed: impl Fn(&Path) -> bool) -> Option<Repository> {
    let real = |path: &Path| std::fs::canonicalize(path).ok();
    let repo = Repository::open(root).ok()?;
    let (workdir, root) = (repo.workdir().and_then(real)?, real(root)?);
    let reachable = [repo.path(), repo.commondir()]
        .into_iter()
        .all(|path| real(path).is_some_and(|path| allowed(&path)));
    (workdir == root && reachable).then_some(repo)
}

/// The first branch of a new repository: git's `init.defaultBranch` when set, otherwise `main`, as
/// GitHub and Git 3.0 use, rather than libgit2's own `master`.
fn default_branch(config: &Config) -> String {
    config
        .get_string("init.defaultBranch")
        .ok()
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "main".into())
}

/// Starts a repository in `folder`, writing its `.git`, and for `leave_out` (names directly inside the folder) lines in
/// `.gitignore` that keep them out of commits.
pub fn init(folder: &Path, leave_out: &[String]) -> Result<(), git2::Error> {
    let branch = default_branch(&Config::open_default()?);
    if !leave_out.is_empty() {
        let file = folder.join(".gitignore");
        let mut text = match std::fs::read(&file) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(git2::Error::from_str(&error.to_string())),
        };
        if !text.is_empty() && !text.ends_with(b"\n") {
            text.push(b'\n');
        }
        for name in leave_out {
            text.extend_from_slice(ignore_line(name).as_bytes());
            text.push(b'\n');
        }
        std::fs::write(&file, text).map_err(|error| git2::Error::from_str(&error.to_string()))?;
    }
    Repository::init_opts(folder, RepositoryInitOptions::new().initial_head(&branch))?;
    Ok(())
}

/// A `.gitignore` line matching only the entry `name` directly inside the repository's folder, with the characters
/// `.gitignore` reads specially escaped.
fn ignore_line(name: &str) -> String {
    let mut line = String::from("/");
    for c in name.chars() {
        if matches!(c, '\\' | '*' | '?' | '[' | ' ') {
            line.push('\\');
        }
        line.push(c);
    }
    line
}

/// The files a first commit takes: everything in the repository's folder that git doesn't ignore.
pub fn untracked(repo: &Repository) -> Result<Vec<String>, git2::Error> {
    let mut options = git2::StatusOptions::new();
    options.include_untracked(true).recurse_untracked_dirs(true);
    Ok(repo
        .statuses(Some(&mut options))?
        .iter()
        .filter(|entry| entry.status().contains(Status::WT_NEW))
        .filter_map(|entry| entry.path().ok().map(str::to_string))
        .collect())
}

/// The branch's last commit; none before its first.
pub(super) fn last_commit(repo: &Repository) -> Result<Option<Commit<'_>>, git2::Error> {
    match repo.head() {
        Ok(head) => head.peel_to_commit().map(Some),
        Err(error) if error.code() == ErrorCode::UnbornBranch => Ok(None),
        Err(error) => Err(error),
    }
}

/// The name and email commits carry: git's own, otherwise `author`'s; none without either.
pub(super) fn signature(
    repo: &Repository,
    author: Option<&Author>,
) -> Result<Option<Signature<'static>>, git2::Error> {
    match (repo.signature(), author) {
        (Ok(signature), _) => Ok(Some(signature)),
        (Err(_), Some(author)) => Signature::now(&author.name, &author.email).map(Some),
        (Err(_), None) => Ok(None),
    }
}

/// The paths a diff touches, a rename under its new name.
pub(super) fn new_paths(diff: &Diff) -> Vec<String> {
    diff.deltas()
        .filter_map(|delta| delta.new_file().path()?.to_str().map(str::to_string))
        .collect()
}

/// Hooks git would run around a commit, and around Sync's merge commit and push. libgit2 runs none of them.
pub(super) const COMMIT_HOOKS: [&str; 4] = [
    "pre-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-commit",
];
pub(super) const SYNC_HOOKS: [&str; 5] = [
    "pre-merge-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-merge",
    "pre-push",
];

/// Whether the repository has any of the hooks `names`.
pub(super) fn hooks(repo: &Repository, config: &Config, names: &[&str]) -> bool {
    let folder = match config.get_path("core.hooksPath") {
        Ok(path) if path.is_absolute() => path,
        Ok(path) => repo.workdir().unwrap_or(repo.path()).join(path),
        Err(_) => repo.commondir().join("hooks"),
    };
    names.iter().any(|name| folder.join(name).is_file())
}

/// The filter driver git runs on `path` as it commits and checks out, such as `lfs`.
pub(super) fn filter_of(repo: &Repository, path: &Path) -> Result<Option<String>, git2::Error> {
    let value = repo.get_attr(path, "filter", AttrCheckFlags::FILE_THEN_INDEX)?;
    Ok(match git2::AttrValue::from_string(value) {
        git2::AttrValue::String(driver) => Some(driver.to_string()),
        _ => None,
    })
}

/// Those of `paths` git converts with a filter libgit2 can't run.
pub(super) fn filtered(repo: &Repository, paths: &[String]) -> Result<Vec<String>, git2::Error> {
    let mut filtered = Vec::new();
    for path in paths {
        if filter_of(repo, Path::new(path))?.is_some() {
            filtered.push(path.clone());
        }
    }
    Ok(filtered)
}

/// Why a commit or Sync stopped, changing nothing.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Stop {
    /// The repository is on a commit, not a branch, where a commit could be lost.
    Detached,
    /// Another tool left a merge, rebase or cherry-pick part-way.
    Busy,
    /// A commit is needed, and git is set to sign commits, which libgit2 doesn't do.
    Signs,
    /// GitHub's changes include files under a filter libgit2 can't run, such as Git LFS.
    Filter,
    /// GitHub's changes include files another tool changed and didn't commit.
    Changed,
    /// A commit is needed, and git has no name and email for it.
    Identity,
}

/// The checked-out branch's full name, also before its first commit; none when HEAD is a commit.
pub(super) fn branch(repo: &Repository) -> Option<String> {
    let head = repo.find_reference("HEAD").ok()?;
    head.symbolic_target()
        .ok()
        .flatten()
        .filter(|name| name.starts_with("refs/heads/"))
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::*;
    use std::fs;

    #[test]
    fn repositories_are_the_folder_and_folders_directly_inside_it() {
        let root = folder();
        Repository::init(&root).unwrap();
        Repository::init(root.join("notes")).unwrap();
        Repository::init(root.join("plain/deep")).unwrap();
        assert_eq!(
            repositories(&root, inside(&root)).unwrap(),
            vec!["".to_string(), "notes".to_string()]
        );
    }

    #[test]
    fn repositories_leave_out_a_folder_whose_git_data_is_outside() {
        let base = folder();
        Repository::init(base.join("notes")).unwrap();
        let (outside, _repo) = repository();
        point_at(&base.join("linked"), &outside);
        assert_eq!(
            repositories(&base, inside(&base)).unwrap(),
            vec!["notes".to_string()]
        );
    }

    /// Makes `folder` a checkout of the repository at `target`, with a `.git` file as git does.
    fn point_at(folder: &Path, target: &Path) {
        fs::create_dir_all(folder).unwrap();
        let git_dir = target.join(".git").to_string_lossy().replace('\\', "/");
        fs::write(folder.join(".git"), format!("gitdir: {git_dir}\n")).unwrap();
    }

    /// Allows what is inside `base`.
    fn inside(base: &Path) -> impl Fn(&Path) -> bool {
        let base = fs::canonicalize(base).unwrap();
        move |path| path.starts_with(&base)
    }

    #[test]
    fn a_repository_with_its_git_data_inside_opens() {
        let base = folder();
        let root = base.join("notes");
        init(&root, &[]).unwrap();
        assert!(open(&root, inside(&base)).is_some());
        assert!(open(&root, inside(&folder())).is_none());
    }

    #[test]
    fn a_repository_set_to_work_on_another_folder_does_not_open() {
        let base = folder();
        let root = base.join("notes");
        let repo = Repository::init(&root).unwrap();
        let elsewhere = folder();
        let mut config = repo.config().unwrap();
        config
            .set_str("core.worktree", elsewhere.to_str().unwrap())
            .unwrap();
        assert!(Repository::open(&root).unwrap().workdir().is_some());
        assert!(open(&root, inside(&base)).is_none());
    }

    #[test]
    fn a_git_file_pointing_outside_does_not_open() {
        let base = folder();
        let root = base.join("notes");
        let (outside, _repo) = repository();
        point_at(&root, &outside);
        assert!(Repository::open(&root).is_ok());
        assert!(open(&root, inside(&base)).is_none());
    }

    #[test]
    fn a_linked_worktree_opens_when_its_main_repository_is_inside() {
        let base = folder();
        let main = base.join("main");
        let repo = Repository::init(&main).unwrap();
        name_author(&repo);
        edit(&main, "a.md", "one\n", "Add a.md");
        let linked = base.join("linked");
        repo.worktree("linked", &linked, None).unwrap();
        assert!(open(&linked, inside(&base)).is_some());
        assert!(open(&linked, inside(&main.join(".git/worktrees"))).is_none());
    }

    #[test]
    fn the_first_branch_is_git_s_setting_or_main() {
        let file = folder().join("config");
        fs::write(&file, "[init]\n\tdefaultBranch = trunk\n").unwrap();
        assert_eq!(default_branch(&Config::open(&file).unwrap()), "trunk");
        fs::write(&file, "").unwrap();
        assert_eq!(default_branch(&Config::open(&file).unwrap()), "main");
    }

    #[test]
    fn starting_a_repository_writes_only_git_s_folder_on_main() {
        let root = folder();
        init(&root, &[]).unwrap();
        let repo = Repository::open(&root).unwrap();
        let head = repo.find_reference("HEAD").unwrap();
        assert_eq!(head.symbolic_target().unwrap(), Some("refs/heads/main"));
        let names: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, vec![std::ffi::OsString::from(".git")]);
    }

    #[test]
    fn starting_a_repository_leaves_out_the_names_given_and_finds_the_rest() {
        let root = folder();
        write(&root, ".gitignore", "*.tmp");
        write(&root, "notes.md", "x");
        write(&root, "scratch.tmp", "x");
        write(&root, "Drafts [old]/a.md", "x");
        write(&root, "big file.bin", "x");
        init(
            &root,
            &["Drafts [old]".to_string(), "big file.bin".to_string()],
        )
        .unwrap();
        assert_eq!(
            read(&root, ".gitignore"),
            "*.tmp\n/Drafts\\ \\[old]\n/big\\ file.bin\n"
        );
        assert_eq!(
            untracked(&opened(&root)).unwrap(),
            vec![".gitignore", "notes.md"]
        );
        // Linux allows the rest of .gitignore's special characters in names.
        assert_eq!(ignore_line("a*b?c\\d"), "/a\\*b\\?c\\\\d");
    }

    #[test]
    fn starting_a_repository_keeps_an_ignore_file_that_is_not_utf8() {
        let root = folder();
        fs::write(root.join(".gitignore"), b"caf\xe9/\n").unwrap();
        init(&root, &["big.bin".to_string()]).unwrap();
        assert_eq!(
            fs::read(root.join(".gitignore")).unwrap(),
            b"caf\xe9/\n/big.bin\n"
        );
    }

    #[test]
    fn starting_a_repository_fails_when_the_ignore_file_cannot_be_read() {
        let root = folder();
        fs::create_dir(root.join(".gitignore")).unwrap();
        assert!(init(&root, &["big.bin".to_string()]).is_err());
        assert!(root.join(".gitignore").is_dir());
        assert!(!root.join(".git").exists());
    }
}
