// Cloning a repository into a new folder.

use super::remote::{callbacks, failure, fetch_options, Login};
use super::repository::filtered;
use crate::failure::{message, Failure};
use git2::build::{CheckoutBuilder, RepoBuilder};
use git2::Repository;
use serde::Serialize;
use std::cell::{Cell, RefCell};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

/// How far a clone has got: objects received, then files written.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Step {
    Receiving { done: usize, total: usize },
    Writing { done: usize, total: usize },
}

/// A finished clone: its folder, and the files that arrived in their stored form because git converts them with a
/// filter libgit2 can't run, such as Git LFS.
#[derive(Serialize, Debug, PartialEq)]
pub struct Cloned {
    pub folder: String,
    pub filtered: Vec<String>,
}

/// Refuses an address WenPad doesn't clone from: anything but https://, SSH addresses included.
pub fn check_address(url: &str) -> Result<(), Failure> {
    if url.starts_with("https://") {
        Ok(())
    } else {
        Err(message("WenPad clones from https:// addresses. On GitHub, copy the HTTPS address from the Code button."))
    }
}

/// The folder `git clone` names after a repository at `url`: its last segment, without `.git`. A segment that
/// could name a place outside the folder it's cloned into names nothing.
fn clone_name(url: &str) -> Option<&str> {
    let last = url.trim_end_matches('/').rsplit('/').next()?;
    let name = last.strip_suffix(".git").unwrap_or(last);
    let leaves = name.is_empty()
        || name == "."
        || name == ".."
        || name.contains(['\\', ':'])
        || name.chars().any(char::is_control);
    (!leaves).then_some(name)
}

/// Clones the repository at `url` into a new folder inside `into`, named after it, on its default branch, as
/// `git clone` does. `progress` hears each step, and setting `cancelled` stops it. A clone that fails or is cancelled
/// removes the folder it made.
pub fn clone(
    url: &str,
    into: &Path,
    login: Option<&Login>,
    cancelled: &AtomicBool,
    progress: impl FnMut(Step),
) -> Result<Cloned, Failure> {
    let name = clone_name(url).ok_or_else(|| message(format!("{url} names no repository.")))?;
    let folder = into.join(name);
    if folder
        .read_dir()
        .is_ok_and(|mut entries| entries.next().is_some())
    {
        return Err(message(format!(
            "{name} already exists in {} and isn't empty.",
            into.display()
        )));
    }
    let created = !folder.exists();
    let (asked, progress) = (Cell::new(0), RefCell::new(progress));
    let stopped = || cancelled.load(Ordering::SeqCst);
    let mut remote = callbacks(login, &asked);
    remote.transfer_progress(|stats| {
        progress.borrow_mut()(Step::Receiving {
            done: stats.received_objects(),
            total: stats.total_objects(),
        });
        !stopped()
    });
    // libgit2 stops only while receiving; a cancel while writing files takes effect when the clone returns.
    let mut checkout = CheckoutBuilder::new();
    checkout.progress(|_, done, total| progress.borrow_mut()(Step::Writing { done, total }));
    let result = match RepoBuilder::new()
        .fetch_options(fetch_options(remote))
        .with_checkout(checkout)
        .clone(url, &folder)
    {
        _ if stopped() => Err(message("The clone was cancelled.")),
        Ok(repo) => checked_out(&repo)
            .and_then(|files| filtered(&repo, &files))
            .map(|filtered| Cloned {
                folder: folder.to_string_lossy().into_owned(),
                filtered,
            })
            .map_err(Failure::from),
        Err(error) => Err(failure(error, url, login, asked.get())),
    };
    if result.is_err() && created {
        let _ = std::fs::remove_dir_all(&folder);
    }
    result
}

/// The files a clone checked out.
fn checked_out(repo: &Repository) -> Result<Vec<String>, git2::Error> {
    Ok(repo
        .index()?
        .iter()
        .map(|entry| String::from_utf8_lossy(&entry.path).into_owned())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::*;

    #[test]
    fn a_clone_goes_into_a_new_folder_named_after_the_repository() {
        let (origin, _repo) = repository();
        write(&origin, "a.md", "one\n");
        write(&origin, "big.bin", "pointer\n");
        save(&origin, &["a.md", "big.bin"], "Add files");
        write(
            &origin,
            ".gitattributes",
            "*.bin filter=lfs diff=lfs merge=lfs -text\n",
        );
        save(&origin, &[".gitattributes"], "Store .bin files in LFS");
        let into = folder();
        let name = origin.file_name().unwrap();
        let mut steps = Vec::new();
        let cloned = clone(
            &url(&origin),
            &into,
            None,
            &AtomicBool::new(false),
            |step| steps.push(step),
        )
        .unwrap();
        let expected = Cloned {
            folder: into.join(name).to_string_lossy().into_owned(),
            filtered: vec!["big.bin".to_string()],
        };
        assert_eq!(cloned, expected);
        assert_eq!(read(&into.join(name), "a.md"), "one\n");
        let repo = opened(&into.join(name));
        assert_eq!(repo.head().unwrap().shorthand().unwrap(), "master");
        assert!(steps
            .iter()
            .any(|step| matches!(step, Step::Writing { .. })));
    }

    #[test]
    fn a_clone_needs_an_empty_place_and_leaves_nothing_when_it_fails_or_is_cancelled() {
        let (origin, _repo) = repository();
        edit(&origin, "a.md", "one\n", "Add a.md");
        let name = origin.file_name().unwrap().to_string_lossy().into_owned();
        let into = folder();
        write(&into.join(&name), "kept.md", "mine\n");
        let refused = message(format!(
            "{name} already exists in {} and isn't empty.",
            into.display()
        ));
        assert_eq!(clone_into(&origin, &into), Err(refused));
        assert!(into.join(&name).join("kept.md").exists());
        let into = folder();
        let missing = folder().join("missing");
        assert!(clone_into(&missing, &into).is_err());
        assert!(!into.join("missing").exists());
        let cancelled = AtomicBool::new(false);
        let ended = clone(&url(&origin), &into, None, &cancelled, |step| {
            cancelled.store(matches!(step, Step::Writing { .. }), Ordering::SeqCst);
        });
        assert_eq!(ended, Err(message("The clone was cancelled.")));
        assert!(!into.join(&name).exists());
    }

    #[test]
    fn a_clone_name_that_would_leave_the_folder_is_refused() {
        for address in [
            "https://h/o/C:\\x",
            "https://h/o/a\\..\\..\\x",
            "https://h/o/..",
        ] {
            assert_eq!(clone_name(address), None, "{address}");
        }
        assert_eq!(clone_name("https://h/o/notes.git"), Some("notes"));
    }

    #[test]
    fn only_https_addresses_clone() {
        assert_eq!(check_address("https://github.com/owner/notes.git"), Ok(()));
        for address in [
            "git@github.com:owner/notes.git",
            "ssh://git@github.com/owner/notes.git",
            "http://github.com/owner/notes.git",
        ] {
            assert_eq!(
                check_address(address),
                Err(message("WenPad clones from https:// addresses. On GitHub, copy the HTTPS address from the Code button.")),
                "{address}"
            );
        }
    }
}
