// Why the git and GitHub commands end without their result, as the page receives it.

use serde::Serialize;

/// Why a network operation ended without its result. None of them carries the token.
#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Failure {
    /// GitHub asked for a sign-in, and there is none.
    SignIn,
    /// GitHub refused the sign-in's token.
    Refused,
    /// The remote couldn't be reached.
    Offline,
    Message {
        message: String,
    },
}

pub fn message(text: impl Into<String>) -> Failure {
    Failure::Message {
        message: text.into(),
    }
}

/// libgit2's wording when it can't reach a host: its own sockets on Linux, WinHTTP on Windows.
const UNREACHABLE: [&str; 3] = [
    "failed to resolve address",
    "failed to connect",
    "failed to send request",
];

impl From<git2::Error> for Failure {
    fn from(error: git2::Error) -> Self {
        if UNREACHABLE
            .iter()
            .any(|start| error.message().starts_with(start))
        {
            Failure::Offline
        } else {
            message(error.message())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_page_receives_each_failure_by_kind() {
        assert_eq!(
            json!([
                Failure::SignIn,
                Failure::Refused,
                Failure::Offline,
                message("Why.")
            ]),
            json!([
                { "kind": "signIn" },
                { "kind": "refused" },
                { "kind": "offline" },
                { "kind": "message", "message": "Why." }
            ])
        );
    }
}
