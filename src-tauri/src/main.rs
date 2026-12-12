// WenPad's desktop app: one window showing the desktop page (src/native/), with commands for the writer's
// files, git and GitHub.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "e2e")]
mod e2e;
mod failure;
mod files;
mod git;
mod github;
mod state;
mod webview;

use failure::{message, Failure};
use github::GitHub;
use state::{Change, Expect, State, Store};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::webview::NewWindowResponse;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
#[cfg(not(feature = "e2e"))]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;
#[cfg(not(feature = "e2e"))]
use tauri_plugin_opener::OpenerExt;

/// Files handed to WenPad that the page hasn't taken yet.
#[derive(Default)]
struct Opened(Mutex<Vec<String>>);

/// Held across a write's version check and the write, so two writes to a file can't both pass the check.
#[derive(Default)]
struct Writing(Mutex<()>);

/// Set when the writer cancels the clone under way. Each clone has its own flag.
#[derive(Default)]
struct Cloning(Mutex<Arc<AtomicBool>>);

impl Cloning {
    fn start(&self) -> Arc<AtomicBool> {
        let cancelled = Arc::default();
        *self.0.lock().unwrap() = Arc::clone(&cancelled);
        cancelled
    }

    fn cancel(&self) {
        self.0.lock().unwrap().store(true, Ordering::SeqCst);
    }
}

/// Files the system asked WenPad to open ("Open with"): the arguments after the program's own path.
/// The page may read and write each one, as it may a file picked in a dialog, and takes them once it's
/// ready, so files handed over while WenPad starts aren't lost.
fn hand_over(app: &tauri::AppHandle, args: impl IntoIterator<Item = String>) {
    let files: Vec<String> = args.into_iter().skip(1).collect();
    for file in &files {
        let _ = app.fs_scope().allow_file(file);
    }
    app.state::<Opened>().0.lock().unwrap().extend(files);
}

/// Takes the files handed to WenPad since the page last asked.
#[tauri::command]
fn opened_files(opened: tauri::State<Opened>) -> Vec<String> {
    std::mem::take(&mut *opened.0.lock().unwrap())
}

/// The window frame follows WenPad's appearance where the system lets an app choose it. Not through
/// Tauri's window theme, which would also change the page's own light-or-dark preference.
#[tauri::command]
fn set_frame(window: tauri::WebviewWindow, dark: bool, background: String, text: String) {
    webview::colour_frame(&window, dark, &background, &text);
}

fn refusal(path: &Path) -> String {
    format!("WenPad can't reach {}.", path.display())
}

/// `path` as given, when its real path is somewhere the page may reach: inside a folder or file the writer
/// opened. A path that doesn't exist is refused, as `..` could take it anywhere.
fn reach(allowed: impl Fn(&Path) -> bool, path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if std::fs::canonicalize(&path).is_ok_and(|real| allowed(&real)) {
        Ok(path)
    } else {
        Err(refusal(&path))
    }
}

/// What the file plugin's scope allows.
fn in_scope(app: &tauri::AppHandle) -> impl Fn(&Path) -> bool {
    let scope = app.fs_scope();
    move |path| scope.is_allowed(path)
}

fn reach_in(app: &tauri::AppHandle, path: &str) -> Result<PathBuf, String> {
    reach(in_scope(app), path)
}

/// `path` as given, for something that may not be there yet: its folder must be somewhere the page may reach,
/// and its last part a name, not `..`, `.` or nothing.
fn reach_new(allowed: impl Fn(&Path) -> bool, path: &str) -> Result<PathBuf, String> {
    let name = path
        .rsplit(std::path::is_separator)
        .next()
        .unwrap_or_default();
    let named = matches!(
        Path::new(name).components().collect::<Vec<_>>()[..],
        [std::path::Component::Normal(_)]
    );
    if named && reach(allowed, &path[..path.len() - name.len()]).is_ok() {
        Ok(PathBuf::from(path))
    } else {
        Err(refusal(Path::new(path)))
    }
}

fn reach_new_in(app: &tauri::AppHandle, path: &str) -> Result<PathBuf, String> {
    reach_new(in_scope(app), path)
}

/// A file to write whatever is there: one already there must be reachable itself, as a file opened on its own
/// is reachable without its folder; a new one goes through its folder.
fn reach_written(allowed: impl Fn(&Path) -> bool, path: &str) -> Result<PathBuf, String> {
    if Path::new(path).symlink_metadata().is_ok() {
        reach(allowed, path)
    } else {
        reach_new(allowed, path)
    }
}

#[derive(serde::Deserialize)]
#[cfg_attr(feature = "e2e", allow(dead_code))]
struct Filter {
    name: String,
    extensions: Vec<String>,
}

#[cfg(not(feature = "e2e"))]
fn pick_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.dialog().file().blocking_pick_file()?.into_path().ok()
}

#[cfg(not(feature = "e2e"))]
fn pick_folder(
    app: &tauri::AppHandle,
    title: Option<String>,
    start: Option<String>,
) -> Option<PathBuf> {
    let mut dialog = app.dialog().file();
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    if let Some(start) = start {
        dialog = dialog.set_directory(start);
    }
    dialog.blocking_pick_folder()?.into_path().ok()
}

#[cfg(not(feature = "e2e"))]
fn pick_save_target(app: &tauri::AppHandle, name: String, filters: Vec<Filter>) -> Option<PathBuf> {
    filters
        .iter()
        .fold(app.dialog().file().set_file_name(name), |dialog, filter| {
            let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
            dialog.add_filter(&filter.name, &extensions)
        })
        .blocking_save_file()?
        .into_path()
        .ok()
}

#[cfg(feature = "e2e")]
fn pick_file(_app: &tauri::AppHandle) -> Option<PathBuf> {
    e2e::answer()
}

#[cfg(feature = "e2e")]
fn pick_folder(
    _app: &tauri::AppHandle,
    _title: Option<String>,
    _start: Option<String>,
) -> Option<PathBuf> {
    e2e::answer()
}

#[cfg(feature = "e2e")]
fn pick_save_target(
    _app: &tauri::AppHandle,
    _name: String,
    _filters: Vec<Filter>,
) -> Option<PathBuf> {
    e2e::answer()
}

fn shown(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

fn failed(error: std::io::Error) -> String {
    error.to_string()
}

// The file commands run off the window's thread too: a dialog holds the thread it waits on until the writer answers.
/// A file picked in the system's dialog, which the page may then read and write.
#[tauri::command(async)]
fn files_open_file(app: tauri::AppHandle) -> Option<String> {
    let file = pick_file(&app)?;
    let _ = app.fs_scope().allow_file(&file);
    Some(shown(file))
}

/// A folder picked in the system's dialog. The page may then reach everything in it, at any depth.
#[tauri::command(async)]
fn files_choose_folder(
    app: tauri::AppHandle,
    title: Option<String>,
    start: Option<String>,
) -> Option<String> {
    let folder = pick_folder(&app, title, start)?;
    let _ = app.fs_scope().allow_directory(&folder, true);
    Some(shown(folder))
}

/// Where to save, picked in the system's dialog; the file is there, empty if it is new, when this returns.
#[tauri::command(async)]
fn files_save_as(
    app: tauri::AppHandle,
    name: String,
    filters: Vec<Filter>,
) -> Result<Option<String>, String> {
    let Some(file) = pick_save_target(&app, name, filters) else {
        return Ok(None);
    };
    let _ = app.fs_scope().allow_file(&file);
    files::prepare_save_target(&file).map_err(failed)?;
    Ok(Some(shown(file)))
}

#[tauri::command(async)]
fn files_read(app: tauri::AppHandle, path: String) -> Result<Response, String> {
    std::fs::read(reach_in(&app, &path)?)
        .map(Response::new)
        .map_err(failed)
}

/// A header the page sent URI-encoded, as headers carry only ASCII.
fn header(request: &Request, name: &str) -> Result<Option<String>, String> {
    request
        .headers()
        .get(name)
        .map(|value| {
            let value = value.to_str().map_err(|error| error.to_string())?;
            percent_encoding::percent_decode_str(value)
                .decode_utf8()
                .map(String::from)
                .map_err(|error| error.to_string())
        })
        .transpose()
}

/// Writes the request's bytes to the file at its `path` header, when the file still has the version in its
/// `expected` header; with no `expected`, creates or replaces the file.
#[tauri::command(async)]
fn files_write(
    app: tauri::AppHandle,
    writing: tauri::State<Writing>,
    request: Request,
) -> Result<files::Written, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("A write carries the file's bytes.".to_string());
    };
    let path = header(&request, "path")?.ok_or("A write names its file.")?;
    let expected = header(&request, "expected")?;
    let path = match expected {
        Some(_) => reach_in(&app, &path)?,
        None => reach_written(in_scope(&app), &path)?,
    };
    let _held = writing.0.lock().unwrap();
    files::write_if(&path, bytes, expected.as_deref()).map_err(failed)
}

#[tauri::command(async)]
fn files_list(app: tauri::AppHandle, path: String) -> Result<Vec<files::Entry>, String> {
    files::list(&reach_in(&app, &path)?).map_err(failed)
}

/// What is at `path`, or nothing when nothing is there yet.
#[tauri::command(async)]
fn files_kind(app: tauri::AppHandle, path: String) -> Result<Option<files::Kind>, String> {
    match reach_in(&app, &path) {
        Ok(path) => Ok(files::kind(&path)),
        Err(_) => reach_new_in(&app, &path).map(|_| None),
    }
}

#[tauri::command(async)]
fn files_mkdir(app: tauri::AppHandle, path: String) -> Result<(), String> {
    std::fs::create_dir(reach_new_in(&app, &path)?).map_err(failed)
}

#[tauri::command(async)]
fn files_move(app: tauri::AppHandle, from: String, to: String) -> Result<(), String> {
    std::fs::rename(reach_in(&app, &from)?, reach_new_in(&app, &to)?).map_err(failed)
}

/// Removes a file, or a folder with everything in it.
#[tauri::command(async)]
fn files_remove(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let path = reach_in(&app, &path)?;
    if path.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
    .map_err(failed)
}

#[cfg(not(feature = "e2e"))]
fn open_url(app: &tauri::AppHandle, url: &tauri::Url) {
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
}

#[cfg(not(feature = "e2e"))]
fn open_path(app: &tauri::AppHandle, path: &Path) -> Result<(), String> {
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[cfg(feature = "e2e")]
fn open_url(_app: &tauri::AppHandle, url: &tauri::Url) {
    e2e::open(url.as_str());
}

#[cfg(feature = "e2e")]
fn open_path(_app: &tauri::AppHandle, path: &Path) -> Result<(), String> {
    e2e::open(&path.to_string_lossy());
    Ok(())
}

/// Whether `path` names an image of a type the page shows: the only files handed to the system's app.
fn image(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            ["png", "jpg", "jpeg", "gif", "svg", "webp", "avif"]
                .contains(&extension.to_ascii_lowercase().as_str())
        })
}

/// Opens the image in the system's app for it.
#[tauri::command(async)]
fn files_open_externally(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let path = reach_in(&app, &path)?;
    if !image(&path) {
        return Err(
            "WenPad opens only PNG, JPEG, GIF, SVG, WebP and AVIF images in another app."
                .to_string(),
        );
    }
    open_path(&app, &path)
}

#[tauri::command(async)]
fn state_get(
    state: tauri::State<State>,
    store: Store,
    key: String,
) -> Result<Option<serde_json::Value>, String> {
    state.get(store, &key).map_err(failed)
}

#[tauri::command(async)]
fn state_all(state: tauri::State<State>, store: Store) -> Result<Vec<serde_json::Value>, String> {
    state.all(store).map_err(failed)
}

/// Applies the changes together, unless the row `expect` names no longer holds the value it expects; false then.
#[tauri::command(async)]
fn state_change(
    state: tauri::State<State>,
    changes: Vec<Change>,
    expect: Option<Expect>,
) -> Result<bool, String> {
    state.change(&changes, expect.as_ref()).map_err(failed)
}

/// The repository at `root`, when the page may reach `root` and the repository works on it with all its git
/// data where the page may reach.
fn repository_in(app: &tauri::AppHandle, root: &str) -> Result<git2::Repository, String> {
    let root = reach_in(app, root)?;
    git::open(&root, in_scope(app)).ok_or_else(|| refusal(&root))
}

fn text(error: git2::Error) -> String {
    error.message().to_string()
}

// The git commands run off the window's thread, so a long history doesn't freeze it.
#[tauri::command(async)]
fn git_repositories(app: tauri::AppHandle, folder: String) -> Result<Vec<String>, String> {
    git::repositories(&reach_in(&app, &folder)?, in_scope(&app)).map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn git_init(app: tauri::AppHandle, folder: String, leave_out: Vec<String>) -> Result<(), String> {
    git::init(&reach_in(&app, &folder)?, &leave_out).map_err(text)
}

#[tauri::command(async)]
fn git_untracked(app: tauri::AppHandle, root: String) -> Result<Vec<String>, String> {
    git::untracked(&repository_in(&app, &root)?).map_err(text)
}

#[tauri::command(async)]
fn git_commit(
    app: tauri::AppHandle,
    root: String,
    paths: Vec<String>,
    message: String,
    author: Option<git::Author>,
) -> Result<git::Outcome, String> {
    git::commit(
        &repository_in(&app, &root)?,
        &paths,
        &message,
        author.as_ref(),
    )
    .map_err(text)
}

#[tauri::command(async)]
fn git_log(
    app: tauri::AppHandle,
    root: String,
    path: String,
    skip: usize,
    take: usize,
) -> Result<Vec<git::Entry>, String> {
    git::log(&repository_in(&app, &root)?, &path, skip, take).map_err(text)
}

/// The file's bytes as they are, for the page to decode as it decodes files on disk.
#[tauri::command(async)]
fn git_show(
    app: tauri::AppHandle,
    root: String,
    commit: String,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    git::show(&repository_in(&app, &root)?, &commit, &path)
        .map(tauri::ipc::Response::new)
        .map_err(text)
}

/// Runs git's network work on a thread of its own, with the sign-in; GitHub refusing the sign-in forgets it.
async fn with_login<T: Send + 'static>(
    github: &GitHub,
    work: impl FnOnce(Option<git::Login>) -> Result<T, Failure> + Send + 'static,
) -> Result<T, Failure> {
    let login = github.login().await;
    let result = tauri::async_runtime::spawn_blocking(move || work(login))
        .await
        .map_err(|error| message(error.to_string()))?;
    github.checked(result).await
}

/// Clones `url` into a new folder inside `folder`, telling the page how far it has got, once per percent.
#[tauri::command]
async fn git_clone(
    app: tauri::AppHandle,
    github: tauri::State<'_, GitHub>,
    url: String,
    folder: String,
    progress: Channel<git::Step>,
) -> Result<git::Cloned, Failure> {
    git::check_address(&url)?;
    let into = reach_in(&app, &folder).map_err(message)?;
    let cancelled = app.state::<Cloning>().start();
    with_login(&github, move |login| {
        let mut shown = None;
        git::clone(&url, &into, login.as_ref(), &cancelled, |step| {
            let percent = match step {
                git::Step::Receiving { done, total } => (0, done * 100 / total.max(1)),
                git::Step::Writing { done, total } => (1, done * 100 / total.max(1)),
            };
            if shown != Some(percent) {
                shown = Some(percent);
                let _ = progress.send(step);
            }
        })
    })
    .await
}

#[tauri::command]
fn git_cancel_clone(cloning: tauri::State<Cloning>) {
    cloning.cancel();
}

#[tauri::command(async)]
fn git_remote(app: tauri::AppHandle, repository: String) -> Result<git::RemoteState, String> {
    git::remote_state(&repository_in(&app, &repository)?).map_err(text)
}

#[tauri::command(async)]
fn git_tracked(app: tauri::AppHandle, root: String, path: String) -> Result<bool, String> {
    Ok(git::tracked(&repository_in(&app, &root)?, &path))
}

/// Refuses Publish before anything is committed, with the words Publish itself uses.
#[tauri::command(async)]
fn git_publishable(app: tauri::AppHandle, repository: String) -> Result<(), Failure> {
    git::publishable(&repository_in(&app, &repository).map_err(message)?).map(|_| ())
}

#[tauri::command]
async fn git_fetch(
    app: tauri::AppHandle,
    github: tauri::State<'_, GitHub>,
    repository: String,
) -> Result<git::Fetched, Failure> {
    with_login(&github, move |login| {
        let repo = repository_in(&app, &repository).map_err(message)?;
        git::fetch(&repo, login.as_ref())
    })
    .await
}

#[tauri::command]
async fn git_sync(
    app: tauri::AppHandle,
    github: tauri::State<'_, GitHub>,
    repository: String,
    fetched: Option<String>,
    choices: HashMap<String, git::Choice>,
    author: Option<git::Author>,
) -> Result<git::Synced, Failure> {
    with_login(&github, move |login| {
        let repo = repository_in(&app, &repository).map_err(message)?;
        git::sync(
            &repo,
            fetched.as_deref(),
            &choices,
            author.as_ref(),
            login.as_ref(),
        )
    })
    .await
}

#[tauri::command]
async fn github_device_code(
    github: tauri::State<'_, GitHub>,
    workflow: bool,
) -> Result<github::DeviceCode, Failure> {
    github.device_code(workflow).await
}

#[tauri::command]
async fn github_device_wait(github: tauri::State<'_, GitHub>) -> Result<github::Ended, Failure> {
    github.wait().await
}

#[tauri::command]
fn github_cancel_sign_in(github: tauri::State<GitHub>) {
    github.cancel();
}

#[tauri::command]
async fn github_account(github: tauri::State<'_, GitHub>) -> Result<Option<github::Account>, ()> {
    Ok(github.account().await)
}

#[tauri::command]
async fn github_sign_out(github: tauri::State<'_, GitHub>) -> Result<(), ()> {
    github.sign_out().await;
    Ok(())
}

#[tauri::command]
async fn github_repositories(
    github: tauri::State<'_, GitHub>,
    page: u32,
) -> Result<Vec<github::Repository>, Failure> {
    github.repositories(page).await
}

/// Publish to GitHub: creates the repository under the account, adds it as `origin` and pushes the branch.
#[tauri::command]
async fn github_publish(
    app: tauri::AppHandle,
    github: tauri::State<'_, GitHub>,
    repository: String,
    name: String,
    private: bool,
) -> Result<git::Synced, Failure> {
    let branch = git::publishable(&repository_in(&app, &repository).map_err(message)?)?;
    let url = github.create(&name, private).await?;
    with_login(&github, move |login| {
        let repo = repository_in(&app, &repository).map_err(message)?;
        git::publish(&repo, &url, &branch, login.as_ref())
    })
    .await
}

/// WenPad's own pages: the bundled app, or the development server under `tauri dev`.
fn own(url: &tauri::Url) -> bool {
    url.scheme() == "tauri"
        || url.host_str() == Some("tauri.localhost")
        || (cfg!(dev) && url.host_str() == Some("127.0.0.1"))
}

#[cfg(not(feature = "e2e"))]
fn data_dir(app: &tauri::App) -> tauri::Result<PathBuf> {
    app.path().app_data_dir()
}

#[cfg(feature = "e2e")]
fn data_dir(_app: &tauri::App) -> tauri::Result<PathBuf> {
    Ok(e2e::data_dir())
}

fn main() {
    let builder = tauri::Builder::default()
        .manage(Opened::default())
        .manage(GitHub::default())
        .manage(Cloning::default())
        .manage(Writing::default())
        // A second launch, such as "Open with" while WenPad runs, hands its files to this window. Opening
        // several files in Explorer starts one launch per file at once.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            hand_over(app, args);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
                // Tells a ready page that more files are waiting.
                let _ = window.emit("open-files", ());
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    // Keeps access to picked files and folders after a restart; after the file plugin.
    #[cfg(not(feature = "e2e"))]
    let builder = builder.plugin(tauri_plugin_persisted_scope::init());
    #[cfg(feature = "e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());
    builder
        // Links are opened by the window's own handlers below.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            opened_files,
            set_frame,
            files_open_file,
            files_choose_folder,
            files_save_as,
            files_read,
            files_write,
            files_list,
            files_kind,
            files_mkdir,
            files_move,
            files_remove,
            files_open_externally,
            state_get,
            state_all,
            state_change,
            git_repositories,
            git_init,
            git_untracked,
            git_commit,
            git_log,
            git_show,
            git_clone,
            git_cancel_clone,
            git_remote,
            git_tracked,
            git_publishable,
            git_fetch,
            git_sync,
            github_device_code,
            github_device_wait,
            github_cancel_sign_in,
            github_account,
            github_sign_out,
            github_repositories,
            github_publish
        ])
        .setup(|app| {
            // The files WenPad was started with.
            hand_over(app.handle(), std::env::args());
            #[cfg(feature = "e2e")]
            e2e::isolate_git();
            let data = data_dir(app)?;
            app.manage(State::new(data.clone()));
            let (links, popups) = (app.handle().clone(), app.handle().clone());
            let builder = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App("src/native/index.html".into()),
            )
            .title("WenPad")
            .inner_size(1200.0, 800.0)
            .min_inner_size(360.0, 480.0)
            // Edit › Paste reads the clipboard, as the browser lets it.
            .enable_clipboard_access()
            // The saved theme is there before the page paints.
            .initialization_script(state::theme_script(&data))
            // Tauri's own file-drop handling stops text being dragged within the editor on Windows.
            .disable_drag_drop_handler()
            // Links open in the browser or mail app; only WenPad's own pages load in the window.
            .on_navigation(move |url| {
                own(url) || {
                    open_url(&links, url);
                    false
                }
            })
            .on_new_window(move |url, _| {
                open_url(&popups, &url);
                NewWindowResponse::Deny
            });
            #[cfg(feature = "e2e")]
            let builder = builder.data_directory(data.join("webview"));
            let window = builder.build()?;
            webview::configure(&window);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running WenPad");
}

#[cfg(test)]
mod tests {
    use super::{image, reach, reach_new, reach_written, Cloning};
    use std::path::Path;
    use std::sync::atomic::Ordering;

    #[test]
    fn only_images_are_handed_to_the_system() {
        for path in [
            "a.png", "b.JPG", "c.jpeg", "d.gif", "e.Svg", "f.webp", "g.avif",
        ] {
            assert!(image(Path::new(path)), "{path}");
        }
        for path in [
            "a.exe",
            "b.bat",
            "c.lnk",
            "d.desktop",
            "e.bmp",
            "png",
            "f.png.exe",
        ] {
            assert!(!image(Path::new(path)), "{path}");
        }
    }

    #[test]
    fn a_second_clone_leaves_the_first_cancelled() {
        let cloning = Cloning::default();
        let first = cloning.start();
        cloning.cancel();
        let second = cloning.start();
        assert!(first.load(Ordering::SeqCst));
        assert!(!second.load(Ordering::SeqCst));
        cloning.cancel();
        assert!(second.load(Ordering::SeqCst));
    }

    #[test]
    fn git_commands_reach_only_folders_the_writer_opened() {
        let folder = std::env::temp_dir().join(format!("wenpad-reach-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let real = std::fs::canonicalize(&folder).unwrap();
        let inside = |path: &Path| path.starts_with(&real);
        let given = folder.to_str().unwrap();
        assert_eq!(reach(inside, given).unwrap(), folder);
        let refused = |path: &str| reach(inside, path).unwrap_err();
        let around = format!("{given}/../missing/deep");
        assert_eq!(refused(&around), format!("WenPad can't reach {around}."));
        let missing = format!("{given}/missing");
        assert_eq!(refused(&missing), format!("WenPad can't reach {missing}."));
        let outside = format!("{given}/..");
        assert_eq!(refused(&outside), format!("WenPad can't reach {outside}."));
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn new_paths_are_reached_through_their_folder() {
        let folder = std::env::temp_dir().join(format!("wenpad-reach-new-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let real = std::fs::canonicalize(&folder).unwrap();
        let inside = |path: &Path| path.starts_with(&real);
        let given = folder.to_str().unwrap();
        let new = format!("{given}/new.md");
        assert_eq!(reach_new(inside, &new).unwrap(), Path::new(&new));
        let refused = |path: &str| reach_new(inside, path).unwrap_err();
        for path in [
            format!("{given}/../outside.md"),
            format!("{given}/.."),
            format!("{given}/."),
            format!("{given}/"),
        ] {
            assert_eq!(refused(&path), format!("WenPad can't reach {path}."));
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn an_existing_file_in_scope_is_written_without_its_folder_in_scope() {
        let folder =
            std::env::temp_dir().join(format!("wenpad-reach-written-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("note.md");
        std::fs::write(&file, "").unwrap();
        let real = std::fs::canonicalize(&file).unwrap();
        let only_the_file = |path: &Path| path == real;
        let given = file.to_str().unwrap();
        assert_eq!(reach_written(only_the_file, given).unwrap(), file);
        let new = format!("{}/new.md", folder.to_str().unwrap());
        assert_eq!(
            reach_written(only_the_file, &new).unwrap_err(),
            format!("WenPad can't reach {new}.")
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
