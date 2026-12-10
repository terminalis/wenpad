// A file's history, and the files the last commit has.

use super::repository::last_commit;
use git2::{Commit, Oid, Repository, Sort};
use serde::Serialize;
use std::path::Path;

/// A commit in a file's history.
#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub id: String,
    pub message: String,
    pub author: String,
    /// Seconds since 1970.
    pub time: i64,
}

/// The blob a commit holds at `path`, if any.
fn blob_at(commit: &Commit, path: &Path) -> Option<Oid> {
    commit
        .tree()
        .ok()?
        .get_path(path)
        .ok()
        .map(|entry| entry.id())
}

/// The commits that changed `path`, newest first, after skipping `skip` of them; at most `take`.
pub fn log(
    repo: &Repository,
    path: &str,
    skip: usize,
    take: usize,
) -> Result<Vec<Entry>, git2::Error> {
    let Some(last) = last_commit(repo)? else {
        return Ok(Vec::new());
    };
    let mut walk = repo.revwalk()?;
    walk.push(last.id())?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
    let path = Path::new(path);
    let (mut entries, mut matched) = (Vec::new(), 0);
    for oid in walk {
        let commit = repo.find_commit(oid?)?;
        let blob = blob_at(&commit, path);
        let unchanged = match commit.parent_count() {
            0 => blob.is_none(),
            _ => commit
                .parents()
                .any(|parent| blob_at(&parent, path) == blob),
        };
        if unchanged {
            continue;
        }
        matched += 1;
        if matched <= skip {
            continue;
        }
        entries.push(Entry {
            id: commit.id().to_string(),
            message: commit
                .summary()
                .ok()
                .flatten()
                .unwrap_or_default()
                .to_string(),
            author: commit.author().name().unwrap_or_default().to_string(),
            time: commit.time().seconds(),
        });
        if entries.len() == take {
            break;
        }
    }
    Ok(entries)
}

/// A file's contents as of a commit.
pub fn show(repo: &Repository, commit: &str, path: &str) -> Result<Vec<u8>, git2::Error> {
    let commit = repo.find_commit(Oid::from_str(commit)?)?;
    let entry = commit.tree()?.get_path(Path::new(path))?;
    let blob = repo.find_blob(entry.id())?;
    Ok(blob.content().to_vec())
}

/// Whether the branch's last commit has a file at `path`.
pub fn tracked(repo: &Repository, path: &str) -> bool {
    matches!(last_commit(repo), Ok(Some(last)) if blob_at(&last, Path::new(path)).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::*;

    /// The messages in a.md's log.
    fn messages(root: &Path, skip: usize, take: usize) -> Vec<String> {
        let entries = log(&opened(root), "a.md", skip, take).unwrap();
        entries.into_iter().map(|entry| entry.message).collect()
    }

    #[test]
    fn a_file_s_log_lists_the_commits_that_changed_it_newest_first() {
        let (root, _repo) = repository();
        assert_eq!(log(&opened(&root), "a.md", 0, 10).unwrap(), vec![]);
        for (path, text, message) in [
            ("a.md", "1\n", "First"),
            ("b.md", "1\n", "Other"),
            ("a.md", "2\n", "Second"),
            ("a.md", "3\n", "Third"),
        ] {
            edit(&root, path, text, message);
        }
        assert_eq!(messages(&root, 0, 2), vec!["Third", "Second"]);
        assert_eq!(messages(&root, 2, 2), vec!["First"]);
        assert_eq!(
            log(&opened(&root), "a.md", 0, 1).unwrap()[0].author,
            "Writer"
        );
        assert_eq!(log(&opened(&root), "missing.md", 0, 10).unwrap(), vec![]);
    }

    #[test]
    fn a_merge_that_only_brings_in_a_branch_s_change_is_not_listed() {
        let (root, repo) = repository();
        write(&root, "a.md", "1\n");
        write(&root, "b.md", "1\n");
        save(&root, &["a.md", "b.md"], "First");
        let first = repo.head().unwrap().peel_to_commit().unwrap();
        edit(&root, "b.md", "2\n", "Main edits b");
        let main = repo.head().unwrap().peel_to_commit().unwrap();
        let signature = repo.signature().unwrap();
        let blob = repo.blob(b"2\n").unwrap();
        let with_new_a = |base: &Commit| {
            let mut builder = repo.treebuilder(Some(&base.tree().unwrap())).unwrap();
            builder.insert("a.md", blob, 0o100644).unwrap();
            repo.find_tree(builder.write().unwrap()).unwrap()
        };
        let feature = repo
            .commit(
                None,
                &signature,
                &signature,
                "Feature edits a",
                &with_new_a(&first),
                &[&first],
            )
            .unwrap();
        let feature = repo.find_commit(feature).unwrap();
        repo.commit(
            Some("HEAD"),
            &signature,
            &signature,
            "Merge feature",
            &with_new_a(&main),
            &[&main, &feature],
        )
        .unwrap();
        assert_eq!(messages(&root, 0, 10), vec!["Feature edits a", "First"]);
    }

    #[test]
    fn show_reads_a_file_as_of_a_commit() {
        let (root, _repo) = repository();
        edit(&root, "a.md", "v1\n", "First");
        edit(&root, "a.md", "v2\n", "Second");
        let first = log(&opened(&root), "a.md", 1, 1).unwrap().remove(0);
        assert_eq!(show(&opened(&root), &first.id, "a.md").unwrap(), b"v1\n");
    }
}
