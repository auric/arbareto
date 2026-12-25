// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher, RandomState};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, HANDLE};

use crate::file_facts::is_wsl_path;
use crate::process_requests::Code;
use crate::schema::process_reply::{IdentityListIdentitiesItem, IdentityRefusedReason};
use crate::schema::reply;
use crate::wsl::WslIdentity;
use windows::Win32::Storage::FileSystem::{
    FILE_FLAG_BACKUP_SEMANTICS, FILE_ID_INFO, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE,
    FILE_SHARE_READ, FILE_SHARE_WRITE, FileIdInfo, GetFileInformationByHandleEx,
};

/// A bootstrap context lasts at most 60 seconds (contract §6 "Registration bootstrap").
pub const CONTEXT_LIFETIME: Duration = Duration::from_secs(60);
/// Feature 004 data-model §2: a `workbenchToken` lives 60 seconds (001 §5 "Approval lifetime"). Its `worktreeAdd` context lives as long.
pub const REVIEW_TOKEN_LIFETIME: Duration = Duration::from_secs(60);

/// A native physical identity: the 64-bit volume serial number and the 128-bit file ID of `FILE_ID_INFO` (contract §6).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Identity {
    pub volume_serial: u64,
    pub file_id: [u8; 16],
}

impl Identity {
    /// Refuses the all-zero and the all-ones file ID with `UNSUPPORTED_REPOSITORY` (MS-FSCC, research R2).
    pub fn checked(volume_serial: u64, file_id: [u8; 16]) -> Result<Identity, &'static str> {
        if file_id == [0; 16] || file_id == [0xff; 16] {
            return Err("UNSUPPORTED_REPOSITORY");
        }
        Ok(Identity {
            volume_serial,
            file_id,
        })
    }

    /// The identity reply `{"volumeSerial":"<16 hex>","fileId":"<32 hex>"}` (contract §6 "Process fields").
    #[cfg(test)]
    pub fn reply(&self) -> serde_json::Value {
        PhysicalIdentity::Windows(*self).reply()
    }

    /// `volumeSerial` and `fileId` in lowercase hex, in array order.
    pub fn hex(&self) -> (String, String) {
        (
            format!("{:016x}", self.volume_serial),
            crate::settings::hex(&self.file_id),
        )
    }
}

/// A Windows identity or a WSL identity (contract §6 "Process fields", gaps.md W2).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum PhysicalIdentity {
    Windows(Identity),
    Wsl(WslIdentity),
}

impl PhysicalIdentity {
    /// The identity form of contract §6 "Process fields", as `reply::identity_of` builds it.
    pub fn reply(&self) -> serde_json::Value {
        serde_json::to_value(reply::identity_of(self)).expect("an identity encodes to JSON")
    }

    /// The identity text: `volumeSerial` then `fileId` without a separator, or `<distroGuid>:<fileSystemId>:<inode>`.
    /// The mutex name, the trust record file name, and the lingering Job tag use its SHA-256.
    pub fn text(&self) -> String {
        match self {
            PhysicalIdentity::Windows(identity) => format!(
                "{:016x}{}",
                identity.volume_serial,
                crate::settings::hex(&identity.file_id)
            ),
            PhysicalIdentity::Wsl(identity) => identity.text(),
        }
    }
}

/// The identity of a bootstrap context. A WSL path binds no identity at creation (gaps.md W1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ContextIdentity {
    Windows(Identity),
    /// The shell binds the §11 identity at `wslProbe` and reads it again before `register`.
    Wsl,
    /// Feature 003 contract Δ6: a clone destination binds no identity before its clone process exits with status 0.
    Pending {
        wsl: bool,
    },
}

/// Opens `path` with `FILE_READ_ATTRIBUTES`, full sharing, and `FILE_FLAG_BACKUP_SEMANTICS`.
pub(crate) fn open(path: &Path) -> std::io::Result<std::fs::File> {
    #[cfg(test)]
    tests::held_open(path)?;
    std::fs::OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES.0)
        .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE).0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)
}

/// True for an open error of `ERROR_FILE_NOT_FOUND` or `ERROR_PATH_NOT_FOUND`.
fn not_found(error: &std::io::Error) -> bool {
    error.raw_os_error().is_some_and(|code| {
        code == ERROR_FILE_NOT_FOUND.0 as i32 || code == ERROR_PATH_NOT_FOUND.0 as i32
    })
}

/// True when the identity open of `path` fails with `ERROR_FILE_NOT_FOUND` or `ERROR_PATH_NOT_FOUND`.
pub fn is_absent(path: &Path) -> bool {
    open(path).is_err_and(|error| not_found(&error))
}

/// Opens `path` as `open` does, then reads `FileIdInfo`.
pub fn read_identity(path: &Path) -> Result<Identity, &'static str> {
    file_identity(&open(path).map_err(|_| "UNSUPPORTED_REPOSITORY")?)
}

/// Git `read_gitfile_gently` reads no larger `.git` file.
const GITFILE_BYTES: u64 = 1 << 20;

/// The folder whose `.git` gives Git the repository `git_directory` for the cwd `root`. `None`: `.git` is gone, unreadable, or names another repository.
/// The walk goes up as Git does, because `core.worktree` can name a folder below the one that holds `.git`.
pub fn git_holder(root: &Path, git_directory: Identity) -> Option<PathBuf> {
    let (holder, dot, facts) = root.ancestors().find_map(|folder| {
        let dot = folder.join(".git");
        let facts = std::fs::metadata(&dot).ok()?;
        Some((folder, dot, facts))
    })?;
    let found = if facts.is_file() {
        let bytes = (facts.len() <= GITFILE_BYTES).then(|| std::fs::read(&dot).ok())??;
        holder.join(gitfile_target(&bytes)?)
    } else {
        dot
    };
    (read_identity(&found) == Ok(git_directory)).then(|| holder.to_path_buf())
}

/// The path of a `.git` file, by the rule of Git `read_gitfile_gently`.
fn gitfile_target(bytes: &[u8]) -> Option<&str> {
    let text = std::str::from_utf8(bytes.strip_prefix(b"gitdir: ")?).ok()?;
    Some(text.trim_end_matches(['\n', '\r'])).filter(|path| !path.is_empty())
}

/// The `FileIdInfo` identity of a path as a physical identity. A WSL path gives none (contract §11 "Route").
pub fn native_identity(path: &Path) -> Option<PhysicalIdentity> {
    read_identity(path).ok().map(PhysicalIdentity::Windows)
}

/// One entry of an identity reply (contract §6 "Process fields"). Only a not-found open adds `reason` `absent`.
/// `None` when `stop` is set after the open (contract §6 "Walks").
/// `file_identity` fails only with `UNSUPPORTED_REPOSITORY`.
pub fn identity_reply(path: &Path, stop: &AtomicBool) -> Option<IdentityListIdentitiesItem> {
    Some(match open(path) {
        Ok(_) if stop.load(Ordering::SeqCst) => return None,
        Ok(file) => file_identity(&file).map_or_else(
            |_| reply::identity_refused(None),
            |identity| reply::identity_of(&PhysicalIdentity::Windows(identity)),
        ),
        Err(error) if not_found(&error) => {
            reply::identity_refused(Some(IdentityRefusedReason::Absent))
        }
        Err(_) => reply::identity_refused(None),
    })
}

/// Reads `FileIdInfo` through the handle of `file`.
fn file_identity(file: &std::fs::File) -> Result<Identity, &'static str> {
    let mut info = FILE_ID_INFO::default();
    // SAFETY: `file` keeps the handle open, and `info` has the passed size.
    unsafe {
        GetFileInformationByHandleEx(
            HANDLE(file.as_raw_handle()),
            FileIdInfo,
            (&raw mut info).cast(),
            size_of::<FILE_ID_INFO>() as u32,
        )
    }
    .map_err(|_| "UNSUPPORTED_REPOSITORY")?;
    Identity::checked(info.VolumeSerialNumber, info.FileId.Identifier)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ContextKind {
    GitProbe,
    RepositoryDiscovery,
    /// Feature 003 contract Δ6: the destination of one clone.
    Clone,
    /// Feature 004 contract Δ6: the path of one `worktree add`, bound by the native step of its review.
    WorktreeAdd,
}

#[derive(Clone, Debug)]
pub struct Context {
    pub kind: ContextKind,
    pub path: PathBuf,
    pub identity: ContextIdentity,
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "only tests read the session of a context")
    )]
    pub session_id: String,
    pub expires_at: Instant,
    /// The path that the user selected. A `resolveGit` move keeps it (contract §3 "Git proposal").
    pub selected: PathBuf,
    /// A startup `gitProbe` context registers without Use this Git (contract §6 "Startup contexts").
    /// The service admits only a resolved file inside the installation root of the selected path.
    pub startup: bool,
    /// Feature 003 contract Δ6: the other context of one clone.
    pub peer: Option<String>,
    /// The URL of a `clone` context.
    pub url: Option<String>,
    /// The `.ppk` file of a `clone` context. The shell never saves it (FR-049).
    pub key: Option<PathBuf>,
    /// An owned context of a clone stays live until its operation ends.
    pub held: bool,
    /// The `repositoryId` of a `worktreeAdd` context.
    pub repository: Option<String>,
}

/// The options that a discovery `symbolic-ref` permits besides the one name `HEAD` (contract §6 "Registration bootstrap").
const SYMBOLIC_REF_OPTIONS: [&str; 3] = ["-q", "--quiet", "--short"];

/// The two configuration path reads of a `gitProbe` context (contract §7 "Configuration file paths").
/// The shell holds no admission state. The service runs them only after its admission checks.
const CONFIGURATION_PATH_READS: [[&str; 3]; 2] = [
    ["--no-lazy-fetch", "var", "GIT_CONFIG_SYSTEM"],
    ["--no-lazy-fetch", "var", "GIT_CONFIG_GLOBAL"],
];

/// A `refs/` name that `git check-ref-format` without options accepts.
/// The rules are the list in the git-check-ref-format(1) "DESCRIPTION" section of Git 2.56.0.
/// The `refs/` prefix also refuses `@`, a leading `/`, and option-like names such as `--foo`.
fn is_ref_name(name: &str) -> bool {
    name.starts_with("refs/")
        && !name.ends_with('/')
        && !name.ends_with('.')
        && !name.contains("..")
        && !name.contains("@{")
        && name.split('/').all(|component| {
            !component.is_empty() && !component.starts_with('.') && !component.ends_with(".lock")
        })
        && name
            .bytes()
            .all(|b| b >= 0x20 && b != 0x7f && !b" ~^:?*[\\".contains(&b))
}

/// The native bootstrap contexts of one service session.
pub struct Contexts {
    state: Mutex<State>,
}

struct State {
    session_id: String,
    contexts: HashMap<String, Context>,
    /// `RandomState` takes its keys from the OS random source.
    keys: RandomState,
    issued: u64,
}

impl State {
    /// A UUID-shaped ID: 64 keyed SipHash bits of the issue count, then the count itself, so no ID repeats in a process.
    fn next_id(&mut self) -> String {
        self.issued += 1;
        let mut hasher = self.keys.build_hasher();
        hasher.write_u64(self.issued);
        let random = hasher.finish();
        format!(
            "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
            random >> 32,
            (random >> 16) & 0xffff,
            random & 0xfff,
            0x8000 | ((self.issued >> 48) & 0x3fff),
            self.issued & 0xffff_ffff_ffff,
        )
    }

    fn live(&self, bootstrap_id: &str, now: Instant) -> Result<&Context, Code> {
        self.contexts
            .get(bootstrap_id)
            .filter(|context| context.held || now < context.expires_at)
            .ok_or(Code::UnknownTarget)
    }
}

impl Contexts {
    pub fn new(session_id: &str) -> Contexts {
        Contexts {
            state: Mutex::new(State {
                session_id: session_id.to_string(),
                contexts: HashMap::new(),
                keys: RandomState::new(),
                issued: 0,
            }),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Binds a new context to the selected path and its identity. Returns its UUID-shaped `bootstrapId`.
    pub fn create(
        &self,
        kind: ContextKind,
        path: &Path,
        now: Instant,
    ) -> Result<String, &'static str> {
        self.insert(kind, path, path, false, now)
    }

    /// Creates the startup `gitProbe` context for the saved selected path.
    pub fn create_startup(&self, selected: &Path, now: Instant) -> Result<String, &'static str> {
        self.insert(ContextKind::GitProbe, selected, selected, true, now)
    }

    /// Creates the `gitProbe` context of a `resolveGit` move with the identity that the walk read.
    /// It keeps the selected path and the startup state of `from`.
    pub fn create_moved(
        &self,
        from: &Context,
        resolved: &Path,
        identity: Identity,
        now: Instant,
    ) -> String {
        self.bind(
            ContextKind::GitProbe,
            resolved,
            ContextIdentity::Windows(identity),
            &from.selected,
            from.startup,
            now,
        )
    }

    fn insert(
        &self,
        kind: ContextKind,
        path: &Path,
        selected: &Path,
        startup: bool,
        now: Instant,
    ) -> Result<String, &'static str> {
        // gaps.md W1: a WSL folder starts no process and reads no identity at creation. A process could start a stopped distro.
        let identity = if kind == ContextKind::RepositoryDiscovery && is_wsl_path(path) {
            ContextIdentity::Wsl
        } else {
            ContextIdentity::Windows(read_identity(path).map_err(|code| match kind {
                ContextKind::GitProbe => "GIT_UNAVAILABLE",
                ContextKind::RepositoryDiscovery
                | ContextKind::Clone
                | ContextKind::WorktreeAdd => code,
            })?)
        };
        Ok(self.bind(kind, path, identity, selected, startup, now))
    }

    fn bind(
        &self,
        kind: ContextKind,
        path: &Path,
        identity: ContextIdentity,
        selected: &Path,
        startup: bool,
        now: Instant,
    ) -> String {
        let mut state = self.state();
        state
            .contexts
            .retain(|_, context| context.held || now < context.expires_at);
        let id = state.next_id();
        let context = Context {
            kind,
            path: path.to_path_buf(),
            identity,
            session_id: state.session_id.clone(),
            expires_at: now + CONTEXT_LIFETIME,
            selected: selected.to_path_buf(),
            startup,
            peer: None,
            url: None,
            key: None,
            held: false,
            repository: None,
        };
        state.contexts.insert(id.clone(), context);
        id
    }

    /// Feature 003 contract Δ6: one `clone` and one `repositoryDiscovery` context for the destination.
    /// Neither reads an identity, so an absent destination binds. Returns the `cloneId` and the `bootstrapId`.
    pub fn create_clone(
        &self,
        destination: &Path,
        url: &str,
        key: Option<PathBuf>,
        now: Instant,
    ) -> (String, String) {
        let identity = ContextIdentity::Pending {
            wsl: is_wsl_path(destination),
        };
        let kinds = [ContextKind::RepositoryDiscovery, ContextKind::Clone];
        let [bootstrap_id, clone_id] =
            kinds.map(|kind| self.bind(kind, destination, identity, destination, false, now));
        let mut state = self.state();
        if let Some(clone) = state.contexts.get_mut(&clone_id) {
            clone.peer = Some(bootstrap_id.clone());
            clone.url = Some(url.to_string());
            clone.key = key;
        }
        if let Some(discovery) = state.contexts.get_mut(&bootstrap_id) {
            discovery.peer = Some(clone_id.clone());
        }
        (clone_id, bootstrap_id)
    }

    /// Feature 004 contract Δ6: the `worktreeAdd` context of the path and the repository of one `worktree-add` review.
    /// It reads no identity, because the path is absent or an empty folder. It replaces each earlier one of the repository.
    /// Until its review result, it lasts at most `CONTEXT_LIFETIME`. Returns its `bootstrapId`.
    pub fn create_worktree_add(&self, path: &Path, repository_id: &str, now: Instant) -> String {
        self.release_repository(repository_id);
        let identity = ContextIdentity::Pending {
            wsl: is_wsl_path(path),
        };
        let id = self.bind(ContextKind::WorktreeAdd, path, identity, path, false, now);
        if let Some(context) = self.state().contexts.get_mut(&id) {
            context.repository = Some(repository_id.to_string());
        }
        id
    }

    /// Feature 004 contract Δ6: the review result binds a live `worktreeAdd` context to its review token.
    /// With a token, the context lives `REVIEW_TOKEN_LIFETIME` from `now`. Without one, the context ends.
    pub fn bind_review(&self, bootstrap_id: &str, token: bool, now: Instant) {
        let mut state = self.state();
        if state.contexts.get(bootstrap_id).map(|context| context.kind)
            != Some(ContextKind::WorktreeAdd)
        {
            return;
        }
        let live = state.live(bootstrap_id, now).is_ok();
        match state.contexts.get_mut(bootstrap_id) {
            Some(context) if live && token => context.expires_at = now + REVIEW_TOKEN_LIFETIME,
            _ => {
                state.contexts.remove(bootstrap_id);
            }
        }
    }

    /// Feature 004 contract Δ6: the release of a repository ends its `worktreeAdd` contexts.
    pub fn release_repository(&self, repository_id: &str) {
        self.state().contexts.retain(|_, context| {
            context.kind != ContextKind::WorktreeAdd
                || context.repository.as_deref() != Some(repository_id)
        });
    }

    /// Feature 003 contract Δ6: from its first request, the clone operation holds both contexts of its clone until it ends.
    pub fn hold(&self, id: &str) {
        let mut state = self.state();
        let peer = state
            .contexts
            .get(id)
            .and_then(|context| context.peer.clone());
        for id in std::iter::once(id.to_string()).chain(peer) {
            if let Some(context) = state.contexts.get_mut(&id) {
                context.held = true;
            }
        }
    }

    /// Feature 003 contract Δ6: after the clone process exits with status 0, the discovery context binds the destination identity.
    /// A Windows destination binds the `FileIdInfo` identity, and a failed read binds nothing. A WSL destination binds at `wslProbe`.
    pub fn bind_clone(&self, bootstrap_id: &str) {
        let pending =
            self.state()
                .contexts
                .get(bootstrap_id)
                .and_then(|context| match context.identity {
                    ContextIdentity::Pending { wsl } => Some((wsl, context.path.clone())),
                    _ => None,
                });
        let identity = match pending {
            Some((true, _)) => Some(ContextIdentity::Wsl),
            Some((false, path)) => read_identity(&path).ok().map(ContextIdentity::Windows),
            None => None,
        };
        if let (Some(identity), Some(context)) =
            (identity, self.state().contexts.get_mut(bootstrap_id))
        {
            context.identity = identity;
        }
    }

    /// A live context. An unknown, destroyed, or expired ID gives `UNKNOWN_TARGET`.
    pub fn get(&self, bootstrap_id: &str, now: Instant) -> Result<Context, Code> {
        self.state().live(bootstrap_id, now).cloned()
    }

    /// Removes a live context and returns it, so one context serves one bind. Then `get` gives `UNKNOWN_TARGET`.
    pub fn take(&self, bootstrap_id: &str, now: Instant) -> Result<Context, Code> {
        let mut state = self.state();
        let context = state.live(bootstrap_id, now)?.clone();
        state.contexts.remove(bootstrap_id);
        Ok(context)
    }

    /// Checks the arguments against the permitted probe of the context. A refused array gives `INVALID_REQUEST`.
    pub fn permits(
        &self,
        bootstrap_id: &str,
        arguments: &[String],
        now: Instant,
    ) -> Result<(), Code> {
        let permitted = match self.get(bootstrap_id, now)?.kind {
            ContextKind::GitProbe => {
                arguments == ["--exec-path"]
                    || arguments == ["version"]
                    || CONFIGURATION_PATH_READS
                        .iter()
                        .any(|read| arguments == read)
            }
            ContextKind::RepositoryDiscovery => match arguments {
                [prefix, command, rest @ ..] if prefix == "--no-lazy-fetch" => {
                    match command.as_str() {
                        "rev-parse" => true,
                        "show-ref" => match rest {
                            [head, verify, name] => {
                                head == "--head" && verify == "--verify" && name == "HEAD"
                            }
                            [exists, name] => exists == "--exists" && is_ref_name(name),
                            _ => false,
                        },
                        "symbolic-ref" => {
                            rest.iter().filter(|a| *a == "HEAD").count() == 1
                                && rest.iter().all(|a| {
                                    a == "HEAD" || SYMBOLIC_REF_OPTIONS.contains(&a.as_str())
                                })
                        }
                        _ => false,
                    }
                }
                _ => false,
            },
            // Feature 003 and feature 004 contract Δ6: `process_requests.rs` checks the fixed arrays with the bound path in Git's form.
            ContextKind::Clone | ContextKind::WorktreeAdd => false,
        };
        if permitted {
            Ok(())
        } else {
            Err(Code::InvalidRequest)
        }
    }

    /// Reads the identity of the selected path again. A changed identity destroys the context.
    /// The code is `GIT_CHANGED` for `gitProbe` and `UNKNOWN_TARGET` for `repositoryDiscovery`.
    pub fn revalidate(&self, bootstrap_id: &str, now: Instant) -> Result<(), Code> {
        let context = self.get(bootstrap_id, now)?;
        // Feature 003 and feature 004 contract Δ6: a `clone` or `worktreeAdd` context binds the path text that Git creates,
        // so it holds no identity.
        if matches!(context.kind, ContextKind::Clone | ContextKind::WorktreeAdd) {
            return Ok(());
        }
        // A WSL context revalidates only through the §11 identity probe of `process_requests.rs`.
        if matches!(context.identity, ContextIdentity::Windows(identity) if read_identity(&context.path) == Ok(identity))
        {
            return Ok(());
        }
        self.destroy(bootstrap_id);
        Err(match context.kind {
            ContextKind::GitProbe => Code::GitChanged,
            ContextKind::RepositoryDiscovery | ContextKind::Clone | ContextKind::WorktreeAdd => {
                Code::UnknownTarget
            }
        })
    }

    /// Cancel, failure, and completion destroy the context.
    pub fn destroy(&self, bootstrap_id: &str) {
        self.state().contexts.remove(bootstrap_id);
    }

    /// A service restart destroys every context and starts a new session.
    pub fn restart(&self, session_id: &str) {
        let mut state = self.state();
        state.contexts.clear();
        state.session_id = session_id.to_string();
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    use std::fs::File;
    use std::io::Read;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::{AsRawHandle, FromRawHandle};
    use std::sync::Arc;
    use std::sync::atomic::AtomicUsize;

    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_ID_INFO, FileIdInfo, GetFileInformationByHandleEx,
    };
    use windows::Win32::System::Pipes::CreatePipe;

    use crate::jobs::tests::{Fixture, eventually};

    // ---- Repository binding (contract §6) ----

    #[test]
    fn git_holder_accepts_each_layout_of_the_registered_git_directory_and_nothing_else() {
        let fixture = Fixture::new();
        let folder = |path: &str| {
            let path = fixture.path(path);
            std::fs::create_dir_all(&path).expect("folder");
            path
        };
        let file = |root: &str, text: &str| {
            std::fs::write(folder(root).join(".git"), text).expect("gitfile")
        };
        let id = |path: &str| read_identity(&fixture.path(path)).expect("identity");
        let holder = |root: &str, git: &str| git_holder(&fixture.path(root), id(git));

        // The outer repository, and the Git directory of the inner ones.
        folder("outer/.git/modules/m");
        let absolute = fixture.path("outer/.git/modules/m").display().to_string();
        let own = [
            "gitdir: ../.git/modules/m",
            "gitdir: ../.git/modules/m\n",
            "gitdir: ../.git/modules/m\r\n",
            &format!("gitdir: {absolute}\n"),
            &format!("gitdir: {}\n", absolute.replace('\\', "/")),
        ];
        for text in own {
            file("outer/sub", text);
            assert_eq!(
                holder("outer/sub", "outer/.git/modules/m"),
                Some(fixture.path("outer/sub")),
                "{text:?}"
            );
        }
        // `core.worktree` can name a folder below the holder.
        folder("outer/src/deep");
        assert_eq!(
            holder("outer/src/deep", "outer/.git"),
            Some(fixture.path("outer"))
        );
        // The path of a junction reaches the same Git directory.
        if crate::process_requests::tests::junction(
            &fixture.path("linked"),
            &fixture.path("outer"),
        ) {
            assert_eq!(
                holder("linked/sub", "outer/.git/modules/m"),
                Some(fixture.path("linked/sub"))
            );
        } else {
            println!("SKIP junction: missing capability ntfs-junction (unverified)");
        }

        let refused = |case: &str| {
            assert_eq!(
                holder("outer/sub", "outer/.git/modules/m"),
                None,
                "{case}"
            )
        };
        file("outer/sub", "../.git/modules/m");
        refused("no prefix");
        file("outer/sub", "gitdir: \n");
        refused("no path");
        file("outer/sub", "gitdir: ../.git/modules/gone");
        refused("a missing Git directory");
        std::fs::remove_file(fixture.path("outer/sub/.git")).expect("remove");
        refused("no .git, so Git finds the outer repository");
        folder("outer/sub/.git");
        refused("another Git directory");
    }

    // ---- Open hold (T314) ----

    /// The write ends of the waits on one held path. `None` after the release.
    type Writers = Arc<Mutex<Option<Vec<File>>>>;

    static HELD: Mutex<Vec<(PathBuf, Writers, Arc<AtomicUsize>)>> = Mutex::new(Vec::new());

    /// Test seam: each identity open of `path` first waits in a synchronous read of its own anonymous pipe.
    /// Attribute-only opens break no batch oplock (MS-FSA 2.1.4.12), so no file system state can hold them.
    /// `CancelSynchronousIo` ends the read with `ERROR_OPERATION_ABORTED`, and the open then fails with it.
    /// The drop closes every write end, so each waiting open goes on.
    pub(crate) struct Hold {
        path: PathBuf,
        writers: Writers,
        waiting: Arc<AtomicUsize>,
    }

    impl Hold {
        pub(crate) fn new(path: &Path) -> Hold {
            let hold = Hold {
                path: path.to_path_buf(),
                writers: Arc::new(Mutex::new(Some(Vec::new()))),
                waiting: Arc::new(AtomicUsize::new(0)),
            };
            HELD.lock().expect("held").push((
                hold.path.clone(),
                Arc::clone(&hold.writers),
                Arc::clone(&hold.waiting),
            ));
            hold
        }

        /// True when `count` opens wait in this hold within `timeout`.
        pub(crate) fn waiting(&self, count: usize, timeout: Duration) -> bool {
            eventually(timeout, || self.waiting.load(Ordering::SeqCst) == count)
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            HELD.lock()
                .expect("held")
                .retain(|(_, writers, _)| !Arc::ptr_eq(writers, &self.writers));
            self.writers.lock().expect("writers").take();
        }
    }

    /// Waits while a `Hold` holds `path`. Only `open` calls it.
    pub(crate) fn held_open(path: &Path) -> std::io::Result<()> {
        let found = HELD
            .lock()
            .expect("held")
            .iter()
            .find(|(held, ..)| held == path)
            .map(|(_, writers, waiting)| (Arc::clone(writers), Arc::clone(waiting)));
        let Some((writers, waiting)) = found else {
            return Ok(());
        };
        let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
        // SAFETY: two out handles without security attributes. The two `File` values below own them.
        unsafe { CreatePipe(&mut read, &mut write, None, 0) }?;
        // SAFETY: each handle is open, and only this `File` closes it.
        let (mut reader, writer) = unsafe {
            (
                File::from_raw_handle(read.0),
                File::from_raw_handle(write.0),
            )
        };
        match writers.lock().expect("writers").as_mut() {
            Some(open) => open.push(writer),
            None => return Ok(()),
        }
        drop(writers);
        waiting.fetch_add(1, Ordering::SeqCst);
        let read = reader.read(&mut [0u8; 1]);
        waiting.fetch_sub(1, Ordering::SeqCst);
        read.map(drop)
    }

    #[test]
    fn a_held_open_waits_until_the_release_and_a_cancel_fails_it() {
        let fixture = Fixture::new();
        let path = file(&fixture, "held");
        let hold = Hold::new(&path);
        let (done, ended) = std::sync::mpsc::channel();
        let worker = {
            let path = path.clone();
            std::thread::spawn(move || {
                let _ = done.send(read_identity(&path).map_err(str::to_string));
            })
        };
        assert!(hold.waiting(1, Duration::from_secs(10)), "the open waits");
        assert!(
            eventually(Duration::from_secs(10), || {
                // SAFETY: `worker` keeps the thread handle open for the call.
                unsafe {
                    let _ = windows::Win32::System::IO::CancelSynchronousIo(HANDLE(
                        worker.as_raw_handle(),
                    ));
                }
                ended.try_recv().is_ok_and(|read| read.is_err())
            }),
            "CancelSynchronousIo fails the held open"
        );
        let (done, ended) = std::sync::mpsc::channel();
        {
            let path = path.clone();
            std::thread::spawn(move || {
                let _ = done.send(read_identity(&path).is_ok());
            });
        }
        assert!(
            hold.waiting(1, Duration::from_secs(10)),
            "a second open waits"
        );
        drop(hold);
        assert_eq!(
            ended.recv_timeout(Duration::from_secs(10)),
            Ok(true),
            "the release lets the open go on"
        );
    }

    const SESSION: &str = "11111111-1111-4111-8111-111111111111";
    const NEXT_SESSION: &str = "22222222-2222-4222-8222-222222222222";

    fn strings(arguments: &[&str]) -> Vec<String> {
        arguments.iter().map(|s| s.to_string()).collect()
    }

    /// An independent `FileIdInfo` read through a `std::fs::File` handle.
    fn oracle(path: &Path) -> (u64, [u8; 16]) {
        let file = std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(path)
            .expect("open");
        let mut info = FILE_ID_INFO::default();
        let size = size_of::<FILE_ID_INFO>() as u32;
        unsafe {
            GetFileInformationByHandleEx(
                HANDLE(file.as_raw_handle()),
                FileIdInfo,
                (&raw mut info).cast(),
                size,
            )
        }
        .expect("FileIdInfo");
        (info.VolumeSerialNumber, info.FileId.Identifier)
    }

    fn file(fixture: &Fixture, name: &str) -> PathBuf {
        let path = fixture.path(name);
        std::fs::write(&path, name).expect("write fixture file");
        path
    }

    #[test]
    fn the_identity_is_the_volume_serial_and_the_128_bit_file_id_of_an_open_handle() {
        let fixture = Fixture::new();
        let directory = fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let other = file(&fixture, "other.txt");
        let identity = read_identity(&directory).expect("directory identity");
        let (serial, file_id) = oracle(&directory);
        assert_eq!(
            identity,
            Identity {
                volume_serial: serial,
                file_id
            },
            "FileIdInfo of the directory"
        );
        assert_eq!(
            read_identity(&directory).expect("again"),
            identity,
            "stable"
        );
        let other_identity = read_identity(&other).expect("file identity");
        assert_ne!(
            other_identity, identity,
            "another object has another identity"
        );
        assert_eq!(
            other_identity.volume_serial, identity.volume_serial,
            "same volume"
        );
    }

    #[test]
    fn a_set_stop_flag_gives_no_identity_entry_after_the_open() {
        let fixture = Fixture::new();
        let path = fixture.path("file");
        std::fs::write(&path, "abc").expect("fixture file");
        let expected = read_identity(&path).expect("identity").reply();
        assert_eq!(
            identity_reply(&path, &AtomicBool::new(false)).map(|entry| serde_json::json!(entry)),
            Some(expected)
        );
        assert!(
            identity_reply(&path, &AtomicBool::new(true)).is_none(),
            "the walk queries no identity after a stop (contract §6 \"Walks\")"
        );
    }

    #[test]
    fn the_identity_reply_uses_lowercase_hex_in_array_order() {
        let mut file_id = [0u8; 16];
        for (i, byte) in file_id.iter_mut().enumerate() {
            *byte = (i as u8) * 0x11;
        }
        let identity = Identity {
            volume_serial: 0x4474_2150_7421_4650,
            file_id,
        };
        let expected = serde_json::json!({ "volumeSerial": "4474215074214650", "fileId": "00112233445566778899aabbccddeeff" });
        assert_eq!(identity.reply(), expected);
        let small = Identity {
            volume_serial: 0xab,
            file_id: [0; 16],
        };
        assert_eq!(
            small.reply()["volumeSerial"],
            "00000000000000ab",
            "16 digits"
        );
    }

    #[test]
    fn a_context_binds_the_path_identity_session_probe_and_a_60_second_expiry() {
        let fixture = Fixture::new();
        let git = file(&fixture, "git.exe");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let id = contexts
            .create(ContextKind::GitProbe, &git, now)
            .expect("create");
        assert!(
            crate::process_requests::is_identifier(&id),
            "UUID-shaped bootstrapId: {id}"
        );
        let context = contexts.get(&id, now).expect("get");
        assert_eq!(context.kind, ContextKind::GitProbe);
        assert_eq!(context.path, git);
        assert_eq!(
            context.identity,
            ContextIdentity::Windows(read_identity(&git).expect("identity"))
        );
        assert_eq!(context.session_id, SESSION);
        assert_eq!(context.expires_at, now + CONTEXT_LIFETIME);
        assert!(
            contexts.get(&id, now + Duration::from_secs(59)).is_ok(),
            "live at 59 s"
        );
        assert_eq!(
            contexts.get(&id, now + CONTEXT_LIFETIME).err(),
            Some(Code::UnknownTarget),
            "expired at 60 s"
        );
        let unknown = "33333333-3333-4333-8333-333333333333";
        assert_eq!(contexts.get(unknown, now).err(), Some(Code::UnknownTarget));
    }

    /// Feature 004 contract Δ6: a `worktreeAdd` context lives until its review result, then as long as the review token.
    /// A new review of the repository, the release of the repository, and a review without a token end it.
    #[test]
    fn a_worktree_add_context_lives_with_the_token_of_its_review() {
        const REPOSITORY: &str = "44444444-4444-4444-8444-444444444444";
        const OTHER: &str = "55555555-5555-4555-8555-555555555555";
        let fixture = Fixture::new();
        let path = fixture.path("wt");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let early = now
            .checked_sub(Duration::from_secs(59))
            .expect("an uptime above 59 s");
        let id = contexts.create_worktree_add(&path, REPOSITORY, early);
        let context = contexts
            .get(&id, now)
            .expect("live before the review result");
        assert_eq!(
            (context.kind, context.path, context.repository.as_deref()),
            (ContextKind::WorktreeAdd, path.clone(), Some(REPOSITORY))
        );
        assert_eq!(context.expires_at, early + CONTEXT_LIFETIME);
        contexts.bind_review(&id, true, now);
        assert!(
            contexts.get(&id, now + Duration::from_secs(59)).is_ok(),
            "the token lifetime counts from the review result"
        );
        assert_eq!(
            contexts.get(&id, now + REVIEW_TOKEN_LIFETIME).err(),
            Some(Code::UnknownTarget),
            "the token expired"
        );
        let other = contexts.create_worktree_add(&path, OTHER, now);
        let next = contexts.create_worktree_add(&path, REPOSITORY, now);
        assert!(contexts.get(&id, now).is_err(), "a new review replaced it");
        assert!(contexts.get(&other, now).is_ok(), "another repository");
        contexts.release_repository(REPOSITORY);
        assert!(contexts.get(&next, now).is_err(), "the repository closed");
        assert!(contexts.get(&other, now).is_ok(), "another repository");
        contexts.bind_review(&other, false, now);
        assert!(
            contexts.get(&other, now).is_err(),
            "a review without a token"
        );
        let expired = contexts.create_worktree_add(&path, REPOSITORY, early);
        contexts.bind_review(&expired, true, now + Duration::from_secs(1));
        assert!(
            contexts.get(&expired, now).is_err(),
            "a review result after the context lifetime binds nothing"
        );
        let discovery = contexts
            .create(ContextKind::RepositoryDiscovery, &fixture.path(""), now)
            .expect("discovery context");
        contexts.bind_review(&discovery, false, now);
        contexts.release_repository(REPOSITORY);
        assert!(
            contexts.get(&discovery, now).is_ok(),
            "only worktreeAdd contexts"
        );
    }

    #[test]
    fn a_wsl_path_creates_a_pending_context_without_a_process_or_file_id_info() {
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        // No such distro or folder exists, so a `FileIdInfo` read would fail the creation.
        for path in [
            r"\\wsl.localhost\arbareto-no-distro\home\u\repo",
            r"\\WSL$\arbareto-no-distro\home\u\repo",
            "//wsl.localhost/arbareto-no-distro/home/u/repo",
        ] {
            let id = contexts
                .create(ContextKind::RepositoryDiscovery, Path::new(path), now)
                .expect("a pending WSL context");
            let context = contexts.get(&id, now).expect("get");
            assert_eq!(context.identity, ContextIdentity::Wsl, "{path}");
            // gaps.md W1: only the §11 identity probe can revalidate it.
            assert_eq!(contexts.revalidate(&id, now), Err(Code::UnknownTarget));
            assert!(contexts.get(&id, now).is_err(), "destroyed");
        }
        // A Git probe context of a WSL path stays a `FileIdInfo` read.
        assert_eq!(
            contexts.create(
                ContextKind::GitProbe,
                Path::new(r"\\wsl.localhost\arbareto-no-distro\usr\bin\git"),
                now
            ),
            Err("GIT_UNAVAILABLE")
        );
    }

    #[test]
    fn cancel_failure_completion_and_service_restart_destroy_the_context() {
        let fixture = Fixture::new();
        let directory = fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let ended = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        contexts.destroy(&ended);
        assert_eq!(
            contexts.get(&ended, now).err(),
            Some(Code::UnknownTarget),
            "destroyed by cancel, failure, or completion"
        );
        let before = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        contexts.restart(NEXT_SESSION);
        assert_eq!(
            contexts.get(&before, now).err(),
            Some(Code::UnknownTarget),
            "destroyed by a service restart"
        );
        let after = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        assert_eq!(
            contexts.get(&after, now).expect("get").session_id,
            NEXT_SESSION
        );
    }

    #[test]
    fn a_changed_target_identity_requires_a_new_selection() {
        let fixture = Fixture::new();
        let git = file(&fixture, "git.exe");
        let directory = fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let probe = contexts
            .create(ContextKind::GitProbe, &git, now)
            .expect("create");
        let discovery = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        assert_eq!(
            contexts.revalidate(&probe, now),
            Ok(()),
            "an unchanged executable"
        );
        assert_eq!(
            contexts.revalidate(&discovery, now),
            Ok(()),
            "an unchanged directory"
        );
        std::fs::remove_file(&git).expect("remove");
        std::fs::write(&git, "replaced").expect("replace");
        std::fs::remove_dir(&directory).expect("remove");
        std::fs::create_dir(&directory).expect("replace");
        assert_eq!(
            contexts.revalidate(&probe, now),
            Err(Code::GitChanged),
            "a changed executable identity"
        );
        assert!(
            contexts.revalidate(&discovery, now).is_err(),
            "a changed directory identity"
        );
        assert_eq!(
            contexts.get(&probe, now).err(),
            Some(Code::UnknownTarget),
            "the old selection is gone"
        );
        assert_eq!(
            contexts.get(&discovery, now).err(),
            Some(Code::UnknownTarget),
            "the old selection is gone"
        );
    }

    #[test]
    fn a_git_probe_context_permits_only_the_exec_path_and_version_probes() {
        let fixture = Fixture::new();
        let git = file(&fixture, "git.exe");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let id = contexts
            .create(ContextKind::GitProbe, &git, now)
            .expect("create");
        assert_eq!(contexts.permits(&id, &strings(&["version"]), now), Ok(()));
        assert_eq!(
            contexts.permits(&id, &strings(&["--exec-path"]), now),
            Ok(())
        );
        for refused in [
            &["version", "--build-options"][..],
            &["version", "--verbose"],
            &["--no-lazy-fetch", "version"],
            &["--build-options", "version"],
            &["--exec-path=C:\\other"],
            &["--exec-path", "version"],
            &["--no-lazy-fetch", "--exec-path"],
            &["--no-lazy-fetch", "rev-parse", "--show-toplevel"],
            &[],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(refused), now),
                Err(Code::InvalidRequest),
                "{refused:?}"
            );
        }
    }

    #[test]
    fn a_git_probe_context_permits_exactly_the_two_configuration_path_reads() {
        let fixture = Fixture::new();
        let git = file(&fixture, "git.exe");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let id = contexts
            .create(ContextKind::GitProbe, &git, now)
            .expect("create");
        for permitted in [
            &["--no-lazy-fetch", "var", "GIT_CONFIG_SYSTEM"][..],
            &["--no-lazy-fetch", "var", "GIT_CONFIG_GLOBAL"],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(permitted), now),
                Ok(()),
                "{permitted:?}"
            );
        }
        for refused in [
            &["--no-lazy-fetch", "var", "GIT_DIR"][..],
            &["--no-lazy-fetch", "var", "GIT_EDITOR"],
            &["--no-lazy-fetch", "var", "-l"],
            &["--no-lazy-fetch", "var", "git_config_system"],
            &[
                "--no-lazy-fetch",
                "var",
                "GIT_CONFIG_SYSTEM",
                "GIT_CONFIG_GLOBAL",
            ],
            &["--no-lazy-fetch", "var", "GIT_CONFIG_GLOBAL", "-l"],
            &["--no-lazy-fetch", "var"],
            &["var", "GIT_CONFIG_SYSTEM"],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(refused), now),
                Err(Code::InvalidRequest),
                "{refused:?}"
            );
        }
    }

    #[test]
    fn a_discovery_context_permits_only_the_two_show_ref_forms() {
        let fixture = Fixture::new();
        let directory = fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let id = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        for permitted in [
            &["--no-lazy-fetch", "show-ref", "--head", "--verify", "HEAD"][..],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/main"],
            &[
                "--no-lazy-fetch",
                "show-ref",
                "--exists",
                "refs/heads/feature/x-1",
            ],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(permitted), now),
                Ok(()),
                "{permitted:?}"
            );
        }
        for refused in [
            &["--no-lazy-fetch", "show-ref", "refs/heads/main"][..],
            &["--no-lazy-fetch", "show-ref", "--verify", "refs/heads/main"],
            &[
                "--no-lazy-fetch",
                "show-ref",
                "--head",
                "--verify",
                "HEAD",
                "-d",
            ],
            &["--no-lazy-fetch", "show-ref", "--verify", "--head", "HEAD"],
            &["--no-lazy-fetch", "show-ref"],
            &["--no-lazy-fetch", "show-ref", "--exists"],
            &[
                "--no-lazy-fetch",
                "show-ref",
                "--exists",
                "refs/heads/a",
                "refs/heads/b",
            ],
            &["--no-lazy-fetch", "show-ref", "refs/heads/main", "--exists"],
            &["--no-lazy-fetch", "show-ref", "--exists", "HEAD"],
            &["--no-lazy-fetch", "show-ref", "--exists", "heads/main"],
            &["--no-lazy-fetch", "show-ref", "--exists", "main"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a..b"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a\0b"],
            &["--no-lazy-fetch", "show-ref", "--exists", "--foo"],
            &["--no-lazy-fetch", "show-ref", "--exists", "--verify"],
            &[
                "--no-lazy-fetch",
                "show-ref",
                "--exists",
                "refs/heads/.hidden",
            ],
            &[
                "--no-lazy-fetch",
                "show-ref",
                "--exists",
                "refs/heads/x.lock",
            ],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads//x"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/x/"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/x."],
            &[
                "--no-lazy-fetch",
                "show-ref",
                "--exists",
                "refs/heads/x@{1}",
            ],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a b"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a\\b"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a~1"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a^"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a:b"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a?"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a*"],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a[b"],
            &[
                "--no-lazy-fetch",
                "show-ref",
                "--exists",
                "refs/heads/a\x7f",
            ],
            &["--no-lazy-fetch", "show-ref", "--exists", "refs/heads/a\tb"],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(refused), now),
                Err(Code::InvalidRequest),
                "{refused:?}"
            );
        }
    }

    #[test]
    fn a_discovery_context_permits_only_rev_parse_symbolic_ref_and_show_ref() {
        let fixture = Fixture::new();
        let directory = fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let id = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        for permitted in [
            &[
                "--no-lazy-fetch",
                "rev-parse",
                "--is-bare-repository",
                "--is-inside-git-dir",
            ][..],
            &[
                "--no-lazy-fetch",
                "rev-parse",
                "--show-toplevel",
                "--absolute-git-dir",
                "--git-common-dir",
            ],
            &["--no-lazy-fetch", "symbolic-ref", "-q", "HEAD"],
            &["--no-lazy-fetch", "show-ref", "--head", "--verify", "HEAD"],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(permitted), now),
                Ok(()),
                "{permitted:?}"
            );
        }
        for refused in [
            &["rev-parse", "--show-toplevel"][..],
            &["version"],
            &["--no-lazy-fetch", "status", "--porcelain=v2"],
            &["--no-lazy-fetch", "config", "list", "--show-scope"],
            &[
                "--no-lazy-fetch",
                "-c",
                "core.fsmonitor=calc",
                "rev-parse",
                "--show-toplevel",
            ],
            &["--no-lazy-fetch"],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(refused), now),
                Err(Code::InvalidRequest),
                "{refused:?}"
            );
        }
    }

    #[test]
    fn a_discovery_context_permits_only_read_forms_of_symbolic_ref() {
        let fixture = Fixture::new();
        let directory = fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let id = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        for refused in [
            &["--no-lazy-fetch", "symbolic-ref", "HEAD", "refs/heads/x"][..],
            &["--no-lazy-fetch", "symbolic-ref", "-d", "HEAD"],
            &["--no-lazy-fetch", "symbolic-ref", "--delete", "HEAD"],
            &[
                "--no-lazy-fetch",
                "symbolic-ref",
                "-m",
                "msg",
                "HEAD",
                "refs/heads/x",
            ],
            &["--no-lazy-fetch", "symbolic-ref", "HEAD", "HEAD"],
            &["--no-lazy-fetch", "symbolic-ref"],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(refused), now),
                Err(Code::InvalidRequest),
                "{refused:?}"
            );
        }
        for permitted in [
            &["--no-lazy-fetch", "symbolic-ref", "HEAD"][..],
            &["--no-lazy-fetch", "symbolic-ref", "-q", "HEAD"],
            &["--no-lazy-fetch", "symbolic-ref", "--short", "HEAD"],
            &[
                "--no-lazy-fetch",
                "symbolic-ref",
                "--quiet",
                "--short",
                "HEAD",
            ],
        ] {
            assert_eq!(
                contexts.permits(&id, &strings(permitted), now),
                Ok(()),
                "{permitted:?}"
            );
        }
    }

    #[test]
    fn no_context_permits_a_mutation() {
        let fixture = Fixture::new();
        let git = file(&fixture, "git.exe");
        let directory = fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let contexts = Contexts::new(SESSION);
        let now = Instant::now();
        let probe = contexts
            .create(ContextKind::GitProbe, &git, now)
            .expect("create");
        let discovery = contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("create");
        for mutation in [
            &["--no-lazy-fetch", "commit", "--quiet", "--file=-"][..],
            &["--no-lazy-fetch", "update-index", "--add", "--", "a"],
            &[
                "--no-lazy-fetch",
                "update-ref",
                "HEAD",
                "0000000000000000000000000000000000000000",
            ],
            &["--no-lazy-fetch", "apply", "--cached"],
            &["--no-lazy-fetch", "checkout", "main"],
            &["--no-lazy-fetch", "submodule", "update", "--init"],
            &["--no-lazy-fetch", "config", "--add", "safe.directory", "*"],
            &["--no-lazy-fetch", "worktree", "add", "x"],
        ] {
            for id in [&probe, &discovery] {
                assert_eq!(
                    contexts.permits(id, &strings(mutation), now),
                    Err(Code::InvalidRequest),
                    "{mutation:?}"
                );
            }
        }
    }
}
