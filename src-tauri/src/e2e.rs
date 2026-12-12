// End-to-end tests' stand-ins for what happens outside the page, such as answering a file dialog or opening a link.

use std::path::PathBuf;

/// The folder the tests share with the app, named by `WENPAD_E2E_DATA`.
pub fn data_dir() -> PathBuf {
    std::env::var_os("WENPAD_E2E_DATA")
        .map(PathBuf::from)
        .expect("WENPAD_E2E_DATA must name the test data folder")
}

/// Points git's machine-wide and user-wide settings at the test data folder, so the runner's own, such as signing
/// every commit, don't reach the app.
pub fn isolate_git() {
    let data = data_dir();
    for level in [
        git2::ConfigLevel::System,
        git2::ConfigLevel::XDG,
        git2::ConfigLevel::Global,
        git2::ConfigLevel::ProgramData,
    ] {
        unsafe { git2::opts::set_search_path(level, data.as_path()) }
            .expect("git's settings must be able to point at the test data folder");
    }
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

/// Notes a URL or path the app would hand to the system's browser, mail app or file app, at the end of
/// `opened.json`, so that a test run opens nothing outside the app.
pub fn open(target: &str) {
    let file = data_dir().join("opened.json");
    let mut opened: Vec<String> = std::fs::read(&file)
        .map(|bytes| {
            serde_json::from_slice(&bytes).expect("opened.json must be a JSON array of strings")
        })
        .unwrap_or_default();
    opened.push(target.to_string());
    std::fs::write(&file, serde_json::to_vec(&opened).unwrap())
        .expect("opened.json must be writable");
}
