// Repositories and files for the git modules' tests.

use super::clone::{clone, Cloned};
use super::commit::{commit, Outcome};
use crate::failure::Failure;
use git2::Repository;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// A fresh folder for one test, inside one of its own for each run. git's machine-wide and user-wide settings
/// point at an empty folder, so this machine's own name, email and defaults don't reach the tests.
pub fn folder() -> PathBuf {
    static BASE: OnceLock<PathBuf> = OnceLock::new();
    static COUNT: AtomicUsize = AtomicUsize::new(0);
    let base = BASE.get_or_init(|| {
        // Windows reuses process IDs, so the time keeps an earlier run's files apart.
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::env::temp_dir().join(format!("wenpad-git-{}-{time}", std::process::id()));
        let empty = base.join("settings");
        fs::create_dir_all(&empty).unwrap();
        for level in [
            git2::ConfigLevel::System,
            git2::ConfigLevel::XDG,
            git2::ConfigLevel::Global,
            git2::ConfigLevel::ProgramData,
        ] {
            unsafe { git2::opts::set_search_path(level, empty.as_path()).unwrap() };
        }
        base
    });
    let path = base.join(COUNT.fetch_add(1, Ordering::SeqCst).to_string());
    fs::create_dir_all(&path).unwrap();
    path
}

/// A repository whose own settings name its author.
pub fn repository() -> (PathBuf, Repository) {
    let root = folder();
    let repo = Repository::init(&root).unwrap();
    name_author(&repo);
    (root, repo)
}

pub fn name_author(repo: &Repository) {
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "Writer").unwrap();
    config.set_str("user.email", "writer@example.com").unwrap();
}

pub fn write(root: &Path, path: &str, text: &str) {
    let full = root.join(path);
    fs::create_dir_all(full.parent().unwrap()).unwrap();
    fs::write(full, text).unwrap();
}

pub fn read(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap()
}

pub fn hook(root: &Path, name: &str) {
    write(root, &format!(".git/hooks/{name}"), "");
}

pub fn opened(root: &Path) -> Repository {
    Repository::open(root).unwrap()
}

/// A folder's file:// address, as a remote's address.
pub fn url(path: &Path) -> String {
    let path = path.to_string_lossy().replace('\\', "/");
    format!("file:///{}", path.trim_start_matches('/'))
}

pub fn save(root: &Path, paths: &[&str], message: &str) -> Outcome {
    let paths: Vec<String> = paths.iter().map(|path| path.to_string()).collect();
    commit(&opened(root), &paths, message, None).unwrap()
}

/// Writes `text` to `path` and commits it.
pub fn edit(root: &Path, path: &str, text: &str, message: &str) -> Outcome {
    write(root, path, text);
    save(root, &[path], message)
}

pub fn head(root: &Path) -> (String, String) {
    let repo = opened(root);
    let commit = repo.head().unwrap().peel_to_commit().unwrap();
    let author = commit.author().name().unwrap().to_string();
    (commit.message().unwrap().to_string(), author)
}

pub fn clone_into(origin: &Path, into: &Path) -> Result<Cloned, Failure> {
    clone(&url(origin), into, None, &AtomicBool::new(false), |_| {})
}
