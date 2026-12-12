// The writer's files on disk: reading a folder, and writing a file only when it still holds what the page last
// read. Plain functions over paths; main.rs offers them to the page as commands.

use serde::Serialize;
use std::io;
use std::path::Path;

/// Git's blob id of the bytes, as the page works out the version of what it read.
pub fn version(bytes: &[u8]) -> String {
    git2::Oid::hash_object(git2::ObjectType::Blob, bytes)
        .expect("libgit2 hashes any bytes")
        .to_string()
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Written {
    Written {
        version: String,
    },
    /// The file changed since the page read it; nothing was written.
    Conflict {
        version: String,
    },
}

/// Writes `bytes` to `path` in place, when the file there still has the `expected` version, or always without one.
pub fn write_if(path: &Path, bytes: &[u8], expected: Option<&str>) -> io::Result<Written> {
    if let Some(expected) = expected {
        let disk = version(&std::fs::read(path)?);
        if disk != expected {
            return Ok(Written::Conflict { version: disk });
        }
    }
    std::fs::write(path, bytes)?;
    Ok(Written::Written {
        version: version(bytes),
    })
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub directory: bool,
}

/// What is in the folder at `path`. Git's own folder isn't one of the writer's files, and a link to a folder is a
/// folder.
pub fn list(path: &Path) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(path)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name != ".git" {
            let directory = std::fs::metadata(entry.path()).is_ok_and(|info| info.is_dir());
            entries.push(Entry { name, directory });
        }
    }
    Ok(entries)
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    File,
    Directory,
}

/// What is at `path`, following links, or nothing.
pub fn kind(path: &Path) -> Option<Kind> {
    std::fs::metadata(path).ok().map(|info| {
        if info.is_dir() {
            Kind::Directory
        } else {
            Kind::File
        }
    })
}

/// Saving as a new file creates it empty, as the browser's save picker does; an existing file keeps its contents.
pub fn prepare_save_target(path: &Path) -> io::Result<()> {
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
    {
        Err(error) if error.kind() != io::ErrorKind::AlreadyExists => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::folder;
    use std::fs;

    #[test]
    fn blob_versions_match_git() {
        assert_eq!(
            version(b"hello\n"),
            "ce013625030ba8dba906f756967f9e9ca394464a"
        );
    }

    #[test]
    fn a_write_with_the_expected_version_replaces_the_file() {
        let file = folder().join("note.md");
        fs::write(&file, "old").unwrap();
        let written = write_if(&file, b"new", Some(&version(b"old"))).unwrap();
        assert_eq!(
            written,
            Written::Written {
                version: version(b"new")
            }
        );
        assert_eq!(fs::read(&file).unwrap(), b"new");
    }

    #[test]
    fn a_write_against_a_changed_file_is_a_conflict_and_leaves_it() {
        let file = folder().join("note.md");
        fs::write(&file, "changed").unwrap();
        let written = write_if(&file, b"new", Some(&version(b"old"))).unwrap();
        assert_eq!(
            written,
            Written::Conflict {
                version: version(b"changed")
            }
        );
        assert_eq!(fs::read(&file).unwrap(), b"changed");
    }

    #[test]
    fn a_write_with_no_expected_version_creates_or_overwrites() {
        let file = folder().join("note.md");
        let created = write_if(&file, b"first", None).unwrap();
        assert_eq!(
            created,
            Written::Written {
                version: version(b"first")
            }
        );
        let overwritten = write_if(&file, b"second", None).unwrap();
        assert_eq!(
            overwritten,
            Written::Written {
                version: version(b"second")
            }
        );
        assert_eq!(fs::read(&file).unwrap(), b"second");
    }

    #[test]
    fn a_write_expecting_a_version_of_a_missing_file_is_not_found() {
        let file = folder().join("note.md");
        let error = write_if(&file, b"new", Some(&version(b"old"))).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
        assert!(!file.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_write_keeps_to_the_file_in_a_folder_it_cannot_add_to() {
        use std::os::unix::fs::PermissionsExt;
        let root = folder();
        let file = root.join("note.md");
        fs::write(&file, "old").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o555)).unwrap();
        let written = write_if(&file, b"new", Some(&version(b"old")));
        let names: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            written.unwrap(),
            Written::Written {
                version: version(b"new")
            }
        );
        assert_eq!(names, ["note.md"]);
        assert_eq!(fs::read(&file).unwrap(), b"new");
    }

    #[cfg(unix)]
    #[test]
    fn listing_skips_git_and_lists_links_to_folders_as_folders() {
        let root = folder();
        fs::create_dir(root.join(".git")).unwrap();
        fs::create_dir(root.join("drafts")).unwrap();
        fs::write(root.join("note.md"), "").unwrap();
        std::os::unix::fs::symlink(root.join("drafts"), root.join("linked")).unwrap();
        let mut entries = list(&root).unwrap();
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        let entry = |name: &str, directory| Entry {
            name: name.to_string(),
            directory,
        };
        assert_eq!(
            entries,
            [
                entry("drafts", true),
                entry("linked", true),
                entry("note.md", false)
            ]
        );
    }

    #[test]
    fn saving_as_an_existing_file_leaves_its_contents() {
        let root = folder();
        let existing = root.join("note.md");
        fs::write(&existing, "kept").unwrap();
        prepare_save_target(&existing).unwrap();
        assert_eq!(fs::read(&existing).unwrap(), b"kept");
        let new = root.join("new.md");
        prepare_save_target(&new).unwrap();
        assert_eq!(fs::read(&new).unwrap(), b"");
    }
}
