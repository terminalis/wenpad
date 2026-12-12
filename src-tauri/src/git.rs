// Git for folders that are repositories: finding them, starting one, committing what WenPad saves, reading a file's
// history, and cloning, fetching, merging and pushing over HTTPS. Plain functions over paths and repositories;
// main.rs offers them to the page as commands.

mod clone;
mod commit;
mod history;
mod remote;
mod repository;
mod sync;
#[cfg(test)]
pub mod testing;

pub use clone::{check_address, clone, Cloned, Step};
pub use commit::{commit, Outcome};
pub use history::{log, show, tracked, Entry};
pub use remote::Login;
pub use repository::{init, open, repositories, untracked, Author};
pub use sync::{
    fetch, publish, publishable, remote_state, sync, Choice, Fetched, RemoteState, Synced,
};
