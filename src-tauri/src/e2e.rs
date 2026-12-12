// End-to-end tests' stand-ins for what a person does outside the page, such as answering a file dialog.

use std::path::PathBuf;

/// The folder the tests share with the app, named by `WENPAD_E2E_DATA`.
pub fn data_dir() -> PathBuf {
    std::env::var_os("WENPAD_E2E_DATA")
        .map(PathBuf::from)
        .expect("WENPAD_E2E_DATA must name the test data folder")
}

/// The next file dialog's answer: the first of the paths the test queued in `dialogs.json`, which keeps the rest.
/// No file, no paths left or `null` is the dialog cancelled.
pub fn answer() -> Option<PathBuf> {
    let queue = data_dir().join("dialogs.json");
    let mut answers: Vec<Option<String>> = serde_json::from_slice(&std::fs::read(&queue).ok()?)
        .expect("dialogs.json must be a JSON array of paths or nulls");
    if answers.is_empty() {
        return None;
    }
    let first = answers.remove(0);
    std::fs::write(&queue, serde_json::to_vec(&answers).unwrap())
        .expect("dialogs.json must be writable");
    first.map(PathBuf::from)
}
