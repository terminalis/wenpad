// Reaching a remote over HTTPS: the sign-in git sends, to GitHub alone, and why an operation failed.

use crate::failure::{message, Failure};
use git2::{Cred, FetchOptions, RemoteCallbacks, RemoteRedirect};
use std::cell::Cell;

pub(super) const GITHUB: &str = "https://github.com/";

/// The GitHub account's login and token, which git sends only to addresses on https://github.com.
pub struct Login {
    pub login: String,
    pub token: String,
}

/// The sign-in git may send to `url`: only to an address on https://github.com.
fn login_for<'a>(url: &str, login: Option<&'a Login>) -> Option<&'a Login> {
    login.filter(|_| url.starts_with(GITHUB))
}

/// Answers git's request for credentials with the sign-in, once per operation; `asked` counts the requests, so a
/// second one means GitHub refused the token.
pub(super) fn callbacks<'a>(login: Option<&'a Login>, asked: &'a Cell<u32>) -> RemoteCallbacks<'a> {
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(move |url, _, _| {
        asked.set(asked.get() + 1);
        match login_for(url, login) {
            Some(login) if asked.get() == 1 => Cred::userpass_plaintext(&login.login, &login.token),
            _ => Err(git2::Error::from_str("no sign-in for this address")),
        }
    });
    callbacks
}

/// Fetch options that follow no redirect to another site.
pub(super) fn fetch_options(callbacks: RemoteCallbacks<'_>) -> FetchOptions<'_> {
    let mut options = FetchOptions::new();
    options
        .remote_callbacks(callbacks)
        .follow_redirects(RemoteRedirect::None);
    options
}

/// Why an operation on `url` failed, given how many times git asked for a sign-in.
pub(super) fn failure(error: git2::Error, url: &str, login: Option<&Login>, asked: u32) -> Failure {
    match (asked, login_for(url, login)) {
        _ if url.starts_with(GITHUB) && error.message().contains("status code: 403") => {
            message("GitHub refused this account access to this repository.")
        }
        (0, _) | (1, Some(_)) => error.into(),
        (_, Some(_)) => Failure::Refused,
        (_, None) if url.starts_with(GITHUB) => Failure::SignIn,
        (_, None) => message(format!(
            "{url} asks for a sign-in, and WenPad signs in only to GitHub."
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::folder;
    use git2::build::RepoBuilder;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn login() -> Login {
        Login {
            login: "writer".into(),
            token: "secret".into(),
        }
    }

    #[test]
    fn the_token_goes_only_to_addresses_on_https_github_com() {
        let login = login();
        assert!(login_for("https://github.com/owner/notes.git", Some(&login)).is_some());
        for address in [
            "http://github.com/owner/notes.git",
            "https://github.com.example.com/owner/notes.git",
            "https://gitlab.com/owner/notes.git",
            "https://example.com/https://github.com/",
            "file:///github.com/owner/notes",
        ] {
            assert!(login_for(address, Some(&login)).is_none(), "{address}");
        }
    }

    #[test]
    fn a_sign_in_github_asks_for_or_refuses_is_reported_as_such() {
        let login = login();
        let asked = || git2::Error::from_str("authentication required");
        let github = "https://github.com/owner/private.git";
        assert_eq!(failure(asked(), github, None, 1), Failure::SignIn);
        assert_eq!(failure(asked(), github, Some(&login), 2), Failure::Refused);
        assert_eq!(
            failure(asked(), github, Some(&login), 1),
            message("authentication required")
        );
        assert_eq!(
            failure(asked(), "https://example.com/notes.git", None, 1),
            message("https://example.com/notes.git asks for a sign-in, and WenPad signs in only to GitHub.")
        );
        let unreachable = git2::Error::from_str(
            "failed to resolve address for github.com: Name or service not known",
        );
        assert_eq!(failure(unreachable, github, None, 0), Failure::Offline);
        let forbidden = git2::Error::from_str("request failed with status code: 403");
        assert_eq!(
            failure(forbidden, github, Some(&login), 1),
            message("GitHub refused this account access to this repository.")
        );
    }

    #[test]
    fn git_follows_no_redirect_to_another_site() {
        use std::io::{Read, Write};
        use std::sync::Arc;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(AtomicUsize::new(0));
        let counted = requests.clone();
        // A server that sends every request to another host, as a hostile redirect would.
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                counted.fetch_add(1, Ordering::SeqCst);
                let (mut request, mut buffer) = (Vec::new(), [0; 1024]);
                while !request.ends_with(b"\r\n\r\n") {
                    let read = stream.read(&mut buffer).unwrap();
                    if read == 0 {
                        break;
                    }
                    request.extend_from_slice(&buffer[..read]);
                }
                let answer = format!(
                    "HTTP/1.1 302 Found\r\nLocation: https://localhost:{port}/elsewhere.git/info/refs?service=git-upload-pack\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(answer.as_bytes());
            }
        });
        let asked = Cell::new(0);
        let error = RepoBuilder::new()
            .fetch_options(fetch_options(callbacks(None, &asked)))
            .clone(
                &format!("http://127.0.0.1:{port}/notes.git"),
                &folder().join("notes"),
            )
            .err()
            .unwrap();
        assert!(error.message().contains("redirect"), "{}", error.message());
        assert_eq!(requests.load(Ordering::SeqCst), 1);
    }
}
