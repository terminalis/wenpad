// The page's saved state on disk: documents, preferences, sources, versions and their bodies, one JSON file per
// row. Plain functions over a folder; main.rs offers them to the page as commands.

use serde::Deserialize;
use serde_json::Value;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Deserialize, Clone, Copy, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Store {
    Documents,
    Preferences,
    Sources,
    Versions,
    VersionBodies,
}

impl Store {
    fn folder(self) -> &'static str {
        match self {
            Store::Documents => "documents",
            Store::Preferences => "preferences",
            Store::Sources => "sources",
            Store::Versions => "versions",
            Store::VersionBodies => "version-bodies",
        }
    }
}

/// Sets the row at `key` to `value`, or deletes it without one.
#[derive(Deserialize)]
pub struct Change {
    pub store: Store,
    pub key: String,
    pub value: Option<Value>,
}

/// Holds when the row's `field` equals `value`; a missing row or field reads as null.
#[derive(Deserialize)]
pub struct Expect {
    pub store: Store,
    pub key: String,
    pub field: String,
    pub value: Value,
}

pub struct State {
    dir: PathBuf,
    lock: Mutex<()>,
}

fn hex(key: &str) -> String {
    key.bytes().map(|byte| format!("{byte:02x}")).collect()
}

fn unreadable(path: &Path, error: impl std::fmt::Display) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        format!("{}: {error}", path.display()),
    )
}

impl State {
    /// The state kept under `data`.
    pub fn new(data: PathBuf) -> State {
        State {
            dir: data.join("state"),
            lock: Mutex::new(()),
        }
    }

    fn row(&self, store: Store, key: &str) -> PathBuf {
        self.dir
            .join(store.folder())
            .join(format!("{}.json", hex(key)))
    }

    fn read(path: &Path) -> io::Result<Option<Value>> {
        match std::fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|error| unreadable(path, error)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(unreadable(path, error)),
        }
    }

    pub fn get(&self, store: Store, key: &str) -> io::Result<Option<Value>> {
        let _held = self.lock.lock().unwrap();
        Self::read(&self.row(store, key))
    }

    pub fn all(&self, store: Store) -> io::Result<Vec<Value>> {
        let _held = self.lock.lock().unwrap();
        let entries = match std::fs::read_dir(self.dir.join(store.folder())) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error),
        };
        let mut rows = Vec::new();
        for entry in entries {
            let path = entry?.path();
            if path
                .extension()
                .is_some_and(|extension| extension == "json")
            {
                rows.extend(Self::read(&path)?);
            }
        }
        Ok(rows)
    }

    /// Applies every change, unless the expectation fails first, when nothing is written and this is false.
    pub fn change(&self, changes: &[Change], expect: Option<&Expect>) -> io::Result<bool> {
        let _held = self.lock.lock().unwrap();
        if let Some(expect) = expect {
            let row = Self::read(&self.row(expect.store, &expect.key))?;
            let found = row
                .as_ref()
                .and_then(|row| row.get(&expect.field))
                .unwrap_or(&Value::Null);
            if *found != expect.value {
                return Ok(false);
            }
        }
        for change in changes {
            let path = self.row(change.store, &change.key);
            match &change.value {
                Some(value) => {
                    std::fs::create_dir_all(path.parent().unwrap())?;
                    let temporary = path.with_extension("tmp");
                    let mut file = std::fs::File::create(&temporary)?;
                    file.write_all(&serde_json::to_vec(value)?)?;
                    file.sync_all()?;
                    std::fs::rename(&temporary, &path)?;
                }
                None => match std::fs::remove_file(&path) {
                    Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
                    _ => {}
                },
            }
        }
        Ok(true)
    }
}

/// The script that gives the page its saved theme before it paints.
pub fn theme_script(data: &Path) -> String {
    let theme = State::new(data.to_path_buf())
        .get(Store::Preferences, "device")
        .ok()
        .flatten()
        .and_then(|row| row.get("theme").cloned())
        .unwrap_or(Value::Null);
    format!("window.wenpadTheme = {theme};")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::folder;
    use serde_json::json;
    use std::fs;

    fn set(store: Store, key: &str, value: Value) -> Change {
        Change {
            store,
            key: key.to_string(),
            value: Some(value),
        }
    }

    fn expect(key: &str, field: &str, value: Value) -> Expect {
        Expect {
            store: Store::Documents,
            key: key.to_string(),
            field: field.to_string(),
            value,
        }
    }

    #[test]
    fn rows_are_kept_one_file_each_and_read_back() {
        let data = folder();
        let state = State::new(data.clone());
        let row = json!({"id": "a/é", "title": "One"});
        assert!(state
            .change(&[set(Store::Documents, "a/é", row.clone())], None)
            .unwrap());
        assert_eq!(
            state.get(Store::Documents, "a/é").unwrap(),
            Some(row.clone())
        );
        assert_eq!(state.get(Store::Documents, "b").unwrap(), None);
        assert_eq!(state.all(Store::Documents).unwrap(), vec![row.clone()]);
        assert!(state.all(Store::Sources).unwrap().is_empty());
        let file = data.join("state").join("documents").join("612fc3a9.json");
        assert_eq!(fs::read(file).unwrap(), serde_json::to_vec(&row).unwrap());
    }

    #[test]
    fn a_change_with_a_failed_expectation_writes_nothing() {
        let state = State::new(folder());
        let one = json!({"id": "a", "revision": 1});
        state
            .change(&[set(Store::Documents, "a", one.clone())], None)
            .unwrap();
        let write = [set(
            Store::Documents,
            "a",
            json!({"id": "a", "revision": 2}),
        )];
        assert!(!state
            .change(&write, Some(&expect("a", "revision", json!(5))))
            .unwrap());
        assert!(!state
            .change(&write, Some(&expect("a", "revision", Value::Null)))
            .unwrap());
        assert_eq!(state.get(Store::Documents, "a").unwrap(), Some(one));
        assert!(state
            .change(&write, Some(&expect("a", "revision", json!(1))))
            .unwrap());
        let other = [set(Store::Documents, "b", json!({"id": "b"}))];
        assert!(state
            .change(&other, Some(&expect("b", "id", Value::Null)))
            .unwrap());
        assert!(!state
            .change(&other, Some(&expect("b", "id", Value::Null)))
            .unwrap());
    }

    #[test]
    fn deleting_a_missing_row_is_not_an_error() {
        let state = State::new(folder());
        let delete = Change {
            store: Store::Versions,
            key: "gone".to_string(),
            value: None,
        };
        assert!(state.change(&[delete], None).unwrap());
    }

    #[test]
    fn an_unreadable_row_is_an_error_naming_its_file() {
        let data = folder();
        let state = State::new(data.clone());
        let directory = data.join("state").join("sources");
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("6162.json"), "{").unwrap();
        let error = state.all(Store::Sources).unwrap_err();
        assert!(error.to_string().contains("6162.json"));
    }

    #[test]
    fn theme_script_carries_the_saved_theme_or_null() {
        let data = folder();
        assert_eq!(theme_script(&data), "window.wenpadTheme = null;");
        State::new(data.clone())
            .change(
                &[set(
                    Store::Preferences,
                    "device",
                    json!({"id": "device", "theme": "dark"}),
                )],
                None,
            )
            .unwrap();
        assert_eq!(theme_script(&data), "window.wenpadTheme = \"dark\";");
    }

    #[test]
    fn unknown_store_names_are_refused() {
        assert!(serde_json::from_str::<Store>("\"cache\"").is_err());
        assert!(serde_json::from_str::<Store>("\"version-bodies\"").is_ok());
    }
}
