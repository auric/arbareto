// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::OsString;
use std::fs::File;
use std::io::{Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, Weak, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Map, Value, json};
use windows::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_IO_DEVICE, ERROR_SHARING_VIOLATION, HANDLE,
    WAIT_OBJECT_0, WIN32_ERROR,
};
use windows::Win32::Storage::FileSystem::ReadFile;
use windows::Win32::System::IO::CancelSynchronousIo;
use windows::Win32::System::Pipes::PeekNamedPipe;
use windows::Win32::System::Threading::{
    CreateEventW, GetExitCodeProcess, SetEvent, TerminateProcess, WaitForSingleObject,
};

use crate::bootstrap::{
    ContextIdentity, ContextKind, Contexts, Identity, PhysicalIdentity, git_holder,
    identity_reply, native_identity, read_identity,
};
use crate::close::{Mutation, Running};
use crate::dialogs::Registered;
use crate::file_delete;
use crate::file_facts;
use crate::file_replace;
use crate::folder_open;
use crate::git_env::child_environment;
use crate::jobs::{Event, Supervisor, Tracker};
use crate::network;
use crate::putty;
use crate::putty::Program;
use crate::rebase_plan;
use crate::reveal;
use crate::save_as;
use crate::schema::mutation_request::StartedKind;
use crate::schema::process_reply::{
    ActivityState, ExitDeadline, FileFactsReplyFactsItem as FactItem, OutputStream,
    PageantResultResult, RegisterResultResult,
};
use crate::schema::process_request::{self as frame, EnvironmentPolicy};
use crate::schema::{self, reply, typed};
use crate::settings::{SavedWslGit, SshClient, SyncSettings, TerminalChoice};
use crate::shadow;
use crate::spawn::{Input, SpawnError, SpawnRequest, command_line, spawn};
use crate::terminal;
use crate::wsl;

/// Contract §5 "Native stdout/stderr chunk": decoded bytes in one `output` or `input` frame.
pub const CHUNK_BYTES: usize = 64 * 1024;
/// Contract §5 "Queued pipe data": queued chunks per stream, and unacknowledged input chunks per process.
pub const QUEUED_CHUNKS_PER_STREAM: usize = 8;
/// Contract §5 "Inline process input".
pub const INLINE_INPUT_BYTES: usize = 64 * 1024;
/// Contract §5 "Streamed process input".
pub const STREAMED_INPUT_BYTES: u64 = 536_870_912;
/// Contract §6: an identity request carries at most 8 paths.
pub const IDENTITY_PATHS: usize = 8;
/// Contract §6 "Channel frames": a path has at most 32,767 UTF-16 units.
pub const PATH_UNITS: usize = 32_767;
/// Contract §6 "Channel frames" `limits` caps, in milliseconds.
pub const BOOTSTRAP_DEADLINE_MS: u64 = 30_000;
pub const REGISTERED_DEADLINE_MS: u64 = 120_000;
pub const STALL_MS: u64 = 15_000;
pub const INACTIVITY_MS: u64 = 300_000;
pub const CEILING_MS: u64 = 14_400_000;
/// Contract §5 "Walk deadline": each walk (contract §6 "Walks").
pub const WALK_DEADLINE_MS: u64 = 30_000;
/// Contract §6 "Context rules": `register` field `version` is printable ASCII.
pub const VERSION_BYTES: usize = 64;
/// Contract §5 "JSON nesting".
const JSON_NESTING_LEVELS: usize = 16;
/// Contract §6 "Channel frames" `indexFile`.
const CANDIDATE_PREFIX: &str = "arbareto-candidate-";
/// The ended operation IDs that the shell keeps (contract §5 "Finished operation records" count).
/// A request for an older ended ID passes the active check.
const INACTIVE_OPERATIONS: usize = 256;
/// The wait for a process handle after the shell closes its Job.
const CLOSE_WAIT: Duration = Duration::from_secs(5);
/// The retry period of `CancelSynchronousIo`. A cancel before the thread enters its I/O is lost.
const POLL: Duration = Duration::from_millis(10);

const INVALID: Code = Code::InvalidRequest;
const UNKNOWN: Code = Code::UnknownTarget;
const OWNERSHIP: Code = Code::ProcessOwnershipFailed;
/// Feature 003 contract Δ3 `clone` step 4: the fixed items before the URL and the destination.
const CLONE_ARGUMENTS: [&str; 5] = [
    "--no-lazy-fetch",
    "clone",
    "--progress",
    "--no-recurse-submodules",
    "--",
];

/// Feature 008 contract Δ6 and plan.md D5a step 2: the one array whose deadline follows the size rule above `REGISTERED_DEADLINE_MS`.
pub(crate) const CHECKOUT_TEMP: [&str; 5] = [
    "--no-lazy-fetch",
    "checkout-index",
    "--temp",
    "--stdin",
    "-z",
];

/// A `refused` code of a `process` frame (contract §6 "Process replies").
pub(crate) type Code = schema::process_reply::RefusedCode;

/// Writes one frame body to the service. A queued chunk leaves its queue when this call returns.
pub type ReplySink = Arc<dyn Fn(String) + Send + Sync>;

/// Shows the Git selection confirmation for the selected path, the probed path, and the version (contract §3 "Git proposal").
pub type GitConfirmation = Box<dyn Fn(&Path, &Path, &str) -> Registered + Send + Sync>;

/// A Git that the user approved with Use this Git, or that a startup context registered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConfirmedGit {
    pub selected_path: PathBuf,
    pub executable_path: PathBuf,
    pub version: String,
    /// The SHA-256 of `executable_path` that the service sent with `register`.
    pub digest: String,
}

/// Saves the Git that a startup context registered without Use this Git (contract §6 "Startup contexts").
pub type StartupGit = Box<dyn Fn(ConfirmedGit) + Send + Sync>;

/// Reads the approved WSL Git of each distro GUID from the native settings (contract §11 "Git per distro").
pub type WslSaved = Box<dyn Fn() -> Vec<SavedWslGit> + Send + Sync>;

/// Shows the WSL Git confirmation with the distro, the Git path, and the version (contract §11 "Git per distro").
/// True only for Use this Git.
pub type WslConfirmation = Box<dyn Fn(&str, &str, &str) -> bool + Send + Sync>;

/// Saves the WSL Git that Use this Git approved, for its distro GUID. False for a failed save.
pub type WslStore = Box<dyn Fn(SavedWslGit) -> bool + Send + Sync>;

/// The settings record of the bound facts. The identity has the form `<file-system ID>:<inode>:<size>:<modification time>`.
fn saved_wsl_git(bound: &wsl::Bound) -> SavedWslGit {
    let (installation, file) = (&bound.installation, &bound.git_identity);
    SavedWslGit {
        guid: installation.guid.clone(),
        distro: installation.distro.clone(),
        git: installation.git.clone(),
        version: bound.version.clone(),
        identity: format!(
            "{}:{}:{}:{}",
            file.file_system_id, file.inode, file.size, file.modified
        ),
    }
}

/// Makes the host of the WSL processes of one operation. Without it, they run in the operation Job. Tests inject them.
pub type WslHosts = Box<dyn Fn(&str) -> Box<dyn wsl::Host + Send> + Send + Sync>;

/// Reads the feature 003 shell settings (data-model §10). Without it, `sshClient` is `git`.
pub type SyncSettingsRead = Box<dyn Fn() -> SyncSettings + Send + Sync>;

/// Feature 022 contract Δ5 `keyFiles`: moves or deletes the key file entries and writes the settings file (`settings::save_key_files`).
/// Arguments: the worktree keys, the old remote name, and the new name or none. `None`: the write failed.
/// Without it, every `keyFiles` reply is `failed`.
pub type KeyFilesWrite = Box<dyn Fn(&[&str], &str, Option<&str>) -> Option<usize> + Send + Sync>;

/// Starts the connect terminal. Without it, the shell starts a new console. Tests inject it.
pub type TerminalStart = Box<dyn Fn(&putty::Terminal) -> Result<(), SpawnError> + Send + Sync>;

/// Shows one path in Explorer. False when the shell cannot show it. Without it, `reveal::show` runs. Tests inject it.
pub type RevealShow = Box<dyn Fn(&Path) -> bool + Send + Sync>;

/// Feature 013 contract Δ4 `shellOpen`: the end of one launch after the walk.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Launched {
    Opened,
    Canceled,
    Dangerous,
    NoEditVerb,
    /// The HRESULT of the failed call.
    Failed(u32),
}

/// Feature 013 plan.md D5: opens one walked file with its Windows program. The WP4a `open_file.rs` gives it.
/// Without it, `shellOpen` gets `PROCESS_OWNERSHIP_FAILED` before the walk. Tests inject it.
pub type ShellLaunch = Box<dyn Fn(&Path, frame::ShellOpenVerb) -> Launched + Send + Sync>;

/// Feature 013 plan.md D6: the folder below the launch directory that holds the revision copies of each session.
const REVISIONS: &str = "revisions";

/// Feature 013 data-model §5: the named mutex that a running session holds.
fn revisions_mutex(session_id: &str) -> String {
    format!("Local\\Arbareto-revisions-{session_id}")
}

/// Feature 013 data-model §5: the revisions folder of the running service session. The drop of `_hold` ends the mutex hold.
struct Session {
    root: PathBuf,
    _hold: mpsc::Sender<()>,
}

/// The main window handle for the Recycle Bin `SetOwnerWindow` (feature 005 plan.md D7). `None` before the window exists.
pub type OwnerWindow = Box<dyn Fn() -> Option<isize> + Send + Sync>;

/// Feature 027 contract Δ3 `networkFacts`: reads data-model §5 for the main window handle. Without it, `network::read` runs.
/// Tests inject it.
pub type NetworkRead = Box<dyn Fn(Option<isize>) -> network::Facts + Send + Sync>;

/// Reads the feature 018 `terminal` setting (data-model §2). Without it, the default applies.
pub type TerminalChoiceRead = Box<dyn Fn() -> TerminalChoice + Send + Sync>;

/// Feature 018 contract Δ2 `openTerminal`. Without it, `terminal::open` starts the program. Tests inject it.
pub type TerminalOpen =
    Box<dyn Fn(TerminalChoice, &Path, &terminal::Target) -> terminal::Outcome + Send + Sync>;

/// Feature 018 contract Δ2 `openFolder`. Without it, `folder_open::open` starts Explorer. Tests inject it.
pub type FolderOpen = Box<dyn Fn(&Path) -> folder_open::Opened + Send + Sync>;

pub struct Config {
    /// The application-owned launch directory of a `gitProbe` run (contract §6 "Channel frames").
    pub launch_directory: PathBuf,
    /// `git_env` builds each child environment from this environment.
    pub base_environment: Vec<(OsString, OsString)>,
    /// Arguments before the request arguments at the `CreateProcessW` boundary, after validation.
    /// The product passes none. Tests pass the libtest arguments that re-execute the test binary.
    pub argument_prefix: Vec<String>,
    /// The product passes `WALK_DEADLINE_MS`. Tests pass a shorter deadline.
    pub walk_deadline: Duration,
}

/// The Git that `register` bound to a `gitInstallationId`.
enum Git {
    Windows {
        program: PathBuf,
        identity: Identity,
        /// The file that the user selected. `resolveGit` can move `program` to another folder of the installation.
        selected: PathBuf,
    },
    /// gaps.md W1: the shell compares a WSL Git identity only at `wslProbe`, so no `FileIdInfo` read runs for it.
    Wsl(wsl::Installation),
}

/// Research R2: the folder two levels above the selected Git file. A drive root is its own parent folder.
fn installation_root(selected: &Path) -> PathBuf {
    let folder = selected.parent().unwrap_or(selected);
    folder.parent().unwrap_or(folder).to_path_buf()
}

struct Repository {
    worktree_root: PathBuf,
    git_directory: PathBuf,
    /// Read at `register`. Each registered run needs it at the `.git` that Git would find (contract §6 "Repository binding").
    git_identity: PhysicalIdentity,
    common_directory: PathBuf,
    /// A WSL identity read of a stored path runs with this Git (gaps.md W2).
    git_installation_id: String,
}

/// Streamed input of one call (contract §6 "Streamed input").
struct Streamed {
    chunks: mpsc::Sender<Vec<u8>>,
    declared: u64,
    sent: u64,
    unacknowledged: Arc<AtomicUsize>,
}

struct Call {
    operation_id: String,
    streamed: Option<Streamed>,
    /// A Job close or a `stop` after the start of this call ended its process, so `exit` carries `exitCode` null.
    closed: bool,
    /// The process that the start of this `run` returned. Only a `stop` uses it (contract §6 "Process requests").
    process: Option<Arc<Owned>>,
}

/// The end of the work of a walk. Only the watchdog runs it, and only when the work ends before a deadline or a stop.
/// It makes the changes of the walk and returns the reply. `None`: no reply, or another thread replies later.
type Finish = Box<dyn FnOnce() -> Option<Value> + Send>;

/// The first event decides the reply of a walk (contract §6 "Walks").
enum WalkEvent {
    Done(Finish),
    Stop,
}

/// The deadline reply of one request type, such as `reply::identity_deadline`.
pub type DeadlineReply = fn(&str) -> Value;

/// How a walk replies (contract §6 "Walks").
#[derive(Clone, Copy)]
enum Reply {
    /// `identity` or `fileFacts`. `cancel` and `closeJob` stop it, and no reply follows.
    Walk(DeadlineReply),
    /// The start of a `run`. `cancel` and `closeJob` stop it, and every end replies `exit`.
    Start,
    /// A request of frame kind `.0`. Only its reply or its deadline reply ends it (T314 D3).
    Frame(&'static str, DeadlineReply),
    /// Feature 005 contract Δ6 `fileDelete`, `fileReplace`, and `shadow`: `cancel` and `closeJob` stop it, and the stop reply `.1` follows,
    /// so every request gets one reply.
    Answered(DeadlineReply, DeadlineReply),
}

impl Reply {
    fn frame(self) -> &'static str {
        match self {
            Reply::Frame(frame, _) => frame,
            Reply::Walk(_) | Reply::Start | Reply::Answered(..) => "process",
        }
    }

    fn deadline(self, call_id: &str) -> Value {
        match self {
            Reply::Start => reply::exit(call_id, None, Some(0), Some(ExitDeadline::Deadline)),
            Reply::Walk(deadline) | Reply::Frame(_, deadline) | Reply::Answered(deadline, _) => {
                deadline(call_id)
            }
        }
    }

    /// The reply after a stop. Only a `run` start and an `Answered` walk get one.
    fn stopped(self, call_id: &str) -> Option<Value> {
        match self {
            Reply::Start => Some(reply::exit(call_id, None, Some(0), None)),
            Reply::Answered(_, stopped) => Some(stopped(call_id)),
            Reply::Walk(_) | Reply::Frame(..) => None,
        }
    }
}

/// A walk until its watchdog takes the first event.
struct Walk {
    operation_id: String,
    events: mpsc::Sender<WalkEvent>,
    /// `cancel` and `closeJob` stop it.
    stoppable: bool,
}

/// The stop of one walk (contract §6 "Walks"). A Windows walk reads `flag`. A WSL walk waits on the manual-reset `event` with its `wsl.exe`.
struct WalkStop {
    flag: AtomicBool,
    event: Owned,
    /// Feature 008 contract Δ3 and Δ6: the size-rule time after the walk deadline, in milliseconds.
    extra_ms: AtomicU64,
}

// SAFETY: an Event is a kernel handle that any thread can set and wait on. `WalkStop` only reads it.
unsafe impl Sync for WalkStop {}

impl WalkStop {
    fn new() -> Option<WalkStop> {
        // SAFETY: a manual-reset event without a name and without security attributes.
        let event = unsafe { CreateEventW(None, true, false, None) }.ok()?;
        Some(WalkStop {
            flag: AtomicBool::new(false),
            event: Owned(event),
            extra_ms: AtomicU64::new(0),
        })
    }

    /// Moves the walk deadline to the walk deadline plus `extra`. A smaller value keeps the current deadline.
    fn extend(&self, extra: Duration) {
        let ms = u64::try_from(extra.as_millis()).unwrap_or(u64::MAX);
        self.extra_ms.fetch_max(ms, Ordering::SeqCst);
    }

    fn extra(&self) -> Duration {
        Duration::from_millis(self.extra_ms.load(Ordering::SeqCst))
    }
}

/// Ends a walk thread, also at a panic. The count drops first. Then the watchdog gets `Done`, or `Stop` without a reply.
struct WalkEnd {
    me: Arc<ProcessRequests>,
    events: mpsc::Sender<WalkEvent>,
    reply: Option<Finish>,
}

impl Drop for WalkEnd {
    fn drop(&mut self) {
        self.me.walk_threads.fetch_sub(1, Ordering::SeqCst);
        let event = self.reply.take().map_or(WalkEvent::Stop, WalkEvent::Done);
        let _ = self.events.send(event);
        #[cfg(test)]
        self.me.unsent_walk_events.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Ends the count of one walk watchdog, also at a panic.
struct WatchdogEnd(Arc<ProcessRequests>);

impl Drop for WatchdogEnd {
    fn drop(&mut self) {
        self.0.watchdogs.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Default)]
struct State {
    /// Operations after `ended` or `closeJob`, oldest first. Every other operation is active from its first request.
    inactive: VecDeque<String>,
    /// The first `operationId` of a `bootstrapId` owns it (contract §6 "Context rules").
    owners: HashMap<String, String>,
    gits: HashMap<String, Git>,
    repositories: HashMap<String, Repository>,
    /// Bound and released IDs. A released ID never binds again.
    issued: HashSet<String>,
    /// Each Git that the user approved with Use this Git, by `gitInstallationId`.
    confirmed: HashMap<String, ConfirmedGit>,
    /// The contexts whose approved WSL Git the store did not save.
    wsl_unsaved: HashSet<String>,
    calls: HashMap<String, Call>,
    /// `run` calls and walks share one `callId` namespace.
    walks: HashMap<String, Walk>,
    /// The mutations whose `started` reply carried a marker ID, until `ended`, with the mutation of the `started` frame.
    started: HashMap<String, Mutation>,
    /// The facts that `wslProbe` bound to each WSL `repositoryDiscovery` context, once (gaps.md W1).
    wsl_bound: HashMap<String, wsl::Bound>,
    /// The contexts with a `wslProbe` in flight. The reservation makes the bind happen once.
    wsl_probing: HashSet<String>,
    /// The last unit number of each operation with a WSL process (contract §11 "Process launch").
    wsl_units: HashMap<String, u32>,
    /// Feature 003 contract Δ6: the clone and discovery contexts that each clone operation holds, until its `closeJob`.
    clones: HashMap<String, Vec<String>>,
    /// Feature 005 contract Δ6: the shadow folder of each preview operation, by `shadowId`. The folder goes when the operation ends.
    shadows: HashMap<String, Shadow>,
    /// Feature 013 contract Δ4: the steps of each Save as action, by `operationId`, from `saveOpen` to `saveClose`.
    /// A `closeJob` or a service exit drops the sender, and the worker then removes what the action created.
    saves: HashMap<String, SaveAction>,
}

impl State {
    /// The Git of a repository whose registered worktree root is `folder`.
    fn git_of(&self, folder: &Path) -> Option<&Git> {
        let mut repositories = self.repositories.values();
        let repository = repositories.find(|repository| repository.worktree_root == folder)?;
        self.gits.get(&repository.git_installation_id)
    }
}

/// Feature 013 contract Δ4: the frame side of one Save as action.
struct SaveAction {
    steps: mpsc::Sender<SaveStep>,
    /// The `callId` of `saveOpen`. A `cancel` of it sets `stop`.
    open_call: String,
    /// Contract §6 "Walks": `cancel` and `closeJob` stop the layout walk of `saveOpen`, and no `saveOpen` reply follows.
    stop: Arc<AtomicBool>,
}

/// Feature 013 contract Δ4: one `saveWrite` or `saveClose` frame for the worker of its action.
enum SaveStep {
    Write {
        call_id: String,
        item: usize,
        data: Vec<u8>,
        end: bool,
    },
    Close {
        call_id: String,
        done: bool,
    },
}

/// Feature 005 contract Δ6: one shadow folder bound to a preview operation.
struct Shadow {
    operation_id: String,
    /// A Windows folder below `<launch>/preview`, or a WSL `/tmp/arbareto-preview-*` folder. The shell removes it at the operation end.
    folder: ShadowFolder,
}

/// A shadow folder on Windows, or in a WSL distro under `/tmp` (contract Δ11).
enum ShadowFolder {
    Windows(PathBuf),
    /// The distro installation and the folder name under `/tmp`.
    Wsl(wsl::Installation, String),
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Bootstrap(ContextKind),
    Registered,
    /// Feature 003 contract Δ6: the `clone` context.
    Clone,
    /// Feature 004 contract Δ6: the `globalConfig` context.
    GlobalConfig,
    /// Feature 004 contract Δ6: the `worktreeAdd` context.
    WorktreeAdd,
    /// Feature 005 contract Δ6: the `ignorePreview` context, bound to a shadow folder.
    IgnorePreview,
}

/// Feature 003 contract Δ6: the one array that a `clone` context admits, and its discovery context.
struct CloneTarget {
    arguments: Vec<String>,
    bootstrap_id: String,
}

/// The native selection that a request runs against.
struct Target {
    program: PathBuf,
    current_dir: PathBuf,
    bootstrap_id: Option<String>,
    /// `None` for a probe, whose context identity is the executable identity.
    git_identity: Option<Identity>,
    /// The registered Git directory and its identity.
    git_directory: Option<(PathBuf, PhysicalIdentity)>,
    /// A WSL Git, and the Linux form of `current_dir` (contract §11 "Paths and file access").
    wsl: Option<(wsl::Installation, String)>,
    clone: Option<CloneTarget>,
    /// Feature 004 contract Δ6: the bound path of a `worktreeAdd` context in Git's form.
    worktree: Option<String>,
}

/// The frame facts of a `resolveGit` finish.
struct Moved<'a> {
    bootstrap_id: &'a str,
    operation_id: &'a str,
    resolved: &'a Path,
    now: Instant,
}

enum RunInput {
    Closed,
    Bytes(Vec<u8>),
    Streamed(u64),
}

/// The two output pipes of one run and the budget that the completion signal sets (contract §6 "Completion signal").
struct Run {
    call_id: String,
    operation_id: String,
    generation: u64,
    pipes: [File; 2],
    state: Mutex<Drain>,
    changed: Condvar,
    /// True after `watch` removed the call. The input writer holds this lock while it sends `inputWritten`.
    exited: Arc<Mutex<bool>>,
    /// The activity of a request with `stallMs` (contract §6 "Activity and stall notice").
    tracker: Option<Arc<Tracker>>,
    /// A WSL run: its stdout starts with the start byte of the wrapper (contract §11 "Process launch").
    wsl: bool,
    /// A clone run: the discovery context that binds the destination identity at exit status 0 (feature 003 contract Δ6).
    clone: Option<String>,
}

#[derive(Default)]
struct Drain {
    /// The bytes that a stream may still forward. `None` until the completion signal.
    budget: [Option<u64>; 2],
    /// The stream forwarded its budget or reached end-of-file.
    done: [bool; 2],
    /// The reader released the lock for `wait_for_data`. It does no other I/O until it takes the lock again.
    /// A pipe peek waits while a read of that pipe is pending, so only the reader peeks a waiting stream.
    waiting: [bool; 2],
    /// The process handle signaled. A stream without a budget then takes the bytes of its next peek.
    exited: bool,
    /// The first stdout byte of a WSL run: `STARTED` or `UNBOUND` of the wrapper, or any other byte.
    first: Option<u8>,
}

const STREAMS: [OutputStream; 2] = [OutputStream::Stdout, OutputStream::Stderr];

/// The shell side of the private `process` channel (contract §6 "Channel frames").
pub struct ProcessRequests {
    me: Weak<ProcessRequests>,
    config: Config,
    contexts: Arc<Contexts>,
    jobs: Arc<Supervisor>,
    sink: ReplySink,
    state: Mutex<State>,
    /// A service exit starts a new generation. Replies of an older generation are dropped.
    generation: AtomicU64,
    peak: AtomicUsize,
    /// The walks whose work did not return yet.
    walk_threads: AtomicUsize,
    /// The walk watchdogs that did not end yet. Only a watchdog replies to a walk.
    watchdogs: AtomicUsize,
    /// Test hook: the walks whose work did not send its event to the watchdog yet.
    #[cfg(test)]
    unsent_walk_events: AtomicUsize,
    /// Test hook: the thread that reads each stream of each call.
    #[cfg(test)]
    readers: Mutex<Vec<(String, usize, std::thread::ThreadId)>>,
    /// Test hook: one entry for each wait of a stream reader on its empty pipe.
    #[cfg(test)]
    empty_waits: Mutex<Vec<(String, usize)>>,
    /// The stop of each WSL identity probe outside a walk. A service exit sets it and makes a new one.
    session_stop: Mutex<Option<Arc<WalkStop>>>,
    /// Without it, a `register` with `confirm: true` gets `declined`.
    git_confirmation: OnceLock<GitConfirmation>,
    startup_git: OnceLock<StartupGit>,
    /// Without it, a `wslDistros` reply holds no saved Git.
    wsl_saved: OnceLock<WslSaved>,
    /// Without it, a WSL `register` gets `declined`.
    wsl_confirmation: OnceLock<WslConfirmation>,
    wsl_store: OnceLock<WslStore>,
    wsl_hosts: OnceLock<WslHosts>,
    sync_settings: OnceLock<SyncSettingsRead>,
    key_files_write: OnceLock<KeyFilesWrite>,
    /// The running mutations of the close prompt. A clone enters it from its first owned request (feature 003 plan.md D12).
    running: OnceLock<Arc<Running>>,
    terminal_start: OnceLock<TerminalStart>,
    reveal_show: OnceLock<RevealShow>,
    /// Feature 005 plan.md D7: the main window handle for the Recycle Bin. Without it, the operation gets no owner window.
    owner_window: OnceLock<OwnerWindow>,
    network_read: OnceLock<NetworkRead>,
    shell_launch: OnceLock<ShellLaunch>,
    terminal_choice: OnceLock<TerminalChoiceRead>,
    terminal_open: OnceLock<TerminalOpen>,
    folder_open: OnceLock<FolderOpen>,
    /// Feature 013: set while this shell holds the mutex of the service session. Without it, `shellOpen` has no revisions root.
    session: Mutex<Option<Session>>,
}

impl ProcessRequests {
    pub fn new(
        config: Config,
        contexts: Arc<Contexts>,
        jobs: Arc<Supervisor>,
        sink: ReplySink,
    ) -> Arc<ProcessRequests> {
        Arc::new_cyclic(|me| ProcessRequests {
            me: me.clone(),
            config,
            contexts,
            jobs,
            sink,
            state: Mutex::new(State::default()),
            generation: AtomicU64::new(0),
            peak: AtomicUsize::new(0),
            walk_threads: AtomicUsize::new(0),
            watchdogs: AtomicUsize::new(0),
            #[cfg(test)]
            unsent_walk_events: AtomicUsize::new(0),
            #[cfg(test)]
            readers: Mutex::new(Vec::new()),
            #[cfg(test)]
            empty_waits: Mutex::new(Vec::new()),
            session_stop: Mutex::new(WalkStop::new().map(Arc::new)),
            git_confirmation: OnceLock::new(),
            startup_git: OnceLock::new(),
            wsl_saved: OnceLock::new(),
            wsl_confirmation: OnceLock::new(),
            wsl_store: OnceLock::new(),
            wsl_hosts: OnceLock::new(),
            sync_settings: OnceLock::new(),
            key_files_write: OnceLock::new(),
            running: OnceLock::new(),
            terminal_start: OnceLock::new(),
            reveal_show: OnceLock::new(),
            owner_window: OnceLock::new(),
            network_read: OnceLock::new(),
            shell_launch: OnceLock::new(),
            terminal_choice: OnceLock::new(),
            terminal_open: OnceLock::new(),
            folder_open: OnceLock::new(),
            session: Mutex::new(None),
        })
    }

    pub fn set_shell_launch(&self, launch: ShellLaunch) {
        let _ = self.shell_launch.set(launch);
    }

    /// Feature 013 data-model §5: holds the named mutex of the session that the handshake gave, until the next service exit.
    /// A failed take sets no revisions root, so `shellOpen` refuses a revision copy that a later start could remove.
    pub fn set_session(&self, session_id: &str) {
        if !is_identifier(session_id) {
            return;
        }
        let name = revisions_mutex(session_id);
        let (taken, taken_reply) = mpsc::channel();
        let (hold, held) = mpsc::channel::<()>();
        // A Windows mutex belongs to the thread that takes it. This thread holds it until `hold` drops, and runs no cleanup.
        let holder = std::thread::Builder::new().spawn(move || {
            let handle = crate::settings::take_mutex(&name).ok().flatten();
            let _ = taken.send(handle.is_some());
            if let Some(handle) = handle {
                let _ = held.recv();
                crate::settings::release_mutex(handle);
            }
        });
        if holder.is_ok() && taken_reply.recv() == Ok(true) {
            *lock(&self.session) = Some(Session {
                root: self
                    .config
                    .launch_directory
                    .join(REVISIONS)
                    .join(session_id),
                _hold: hold,
            });
        }
    }

    /// Feature 013 contract Δ4: at shell start, removes `<launch>/revisions/<sessionId>` for each session whose mutex this
    /// thread can take. A running session holds its mutex on its own thread, so its folder stays. A failed take keeps it too.
    pub fn remove_ended_revisions(&self) {
        let Ok(entries) = std::fs::read_dir(self.config.launch_directory.join(REVISIONS)) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(id) = name.to_str().filter(|id| is_identifier(id)) else {
                continue;
            };
            if let Ok(Some(handle)) = crate::settings::take_mutex(&revisions_mutex(id)) {
                shadow::remove(&entry.path());
                crate::settings::release_mutex(handle);
            }
        }
    }

    /// Feature 005 plan.md D7: binds the main window handle for the Recycle Bin operation.
    pub fn set_owner_window(&self, owner: OwnerWindow) {
        let _ = self.owner_window.set(owner);
    }

    /// The main window handle, or `None` before the window exists.
    pub fn owner_window(&self) -> Option<isize> {
        self.owner_window.get().and_then(|owner| owner())
    }

    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "only tests inject the network read")
    )]
    pub fn set_network_read(&self, read: NetworkRead) {
        let _ = self.network_read.set(read);
    }

    pub fn set_sync_settings(&self, read: SyncSettingsRead) {
        let _ = self.sync_settings.set(read);
    }

    pub fn set_key_files_write(&self, write: KeyFilesWrite) {
        let _ = self.key_files_write.set(write);
    }

    pub fn set_running(&self, running: Arc<Running>) {
        let _ = self.running.set(running);
    }

    #[cfg_attr(not(test), expect(dead_code, reason = "only tests inject the reveal"))]
    pub fn set_reveal(&self, show: RevealShow) {
        let _ = self.reveal_show.set(show);
    }

    /// Feature 004 contract Δ3 `openWorktree`: the worktree root of a registered repository.
    pub fn worktree_root(&self, repository_id: &str) -> Option<PathBuf> {
        self.state()
            .repositories
            .get(repository_id)
            .map(|repository| repository.worktree_root.clone())
    }

    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "only tests inject the terminal start")
    )]
    pub fn set_terminal_start(&self, start: TerminalStart) {
        let _ = self.terminal_start.set(start);
    }

    pub fn set_terminal_choice(&self, read: TerminalChoiceRead) {
        let _ = self.terminal_choice.set(read);
    }

    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "only tests inject the terminal")
    )]
    pub fn set_terminal_open(&self, open: TerminalOpen) {
        let _ = self.terminal_open.set(open);
    }

    #[cfg_attr(not(test), expect(dead_code, reason = "only tests inject Explorer"))]
    pub fn set_folder_open(&self, open: FolderOpen) {
        let _ = self.folder_open.set(open);
    }

    fn sync_settings(&self) -> SyncSettings {
        self.sync_settings
            .get()
            .map(|read| read())
            .unwrap_or_default()
    }

    pub fn set_git_confirmation(&self, confirmation: GitConfirmation) {
        let _ = self.git_confirmation.set(confirmation);
    }

    pub fn set_startup_git(&self, save: StartupGit) {
        let _ = self.startup_git.set(save);
    }

    pub fn set_wsl_saved(&self, saved: WslSaved) {
        let _ = self.wsl_saved.set(saved);
    }

    pub fn set_wsl_confirmation(&self, confirmation: WslConfirmation) {
        let _ = self.wsl_confirmation.set(confirmation);
    }

    pub fn set_wsl_store(&self, store: WslStore) {
        let _ = self.wsl_store.set(store);
    }

    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "only tests inject the WSL host")
    )]
    pub fn set_wsl_hosts(&self, hosts: WslHosts) {
        let _ = self.wsl_hosts.set(hosts);
    }

    /// The host of the WSL processes of an operation. The caller opened its Job.
    fn wsl_host(&self, operation_id: &str) -> Box<dyn wsl::Host + Send> {
        match self.wsl_hosts.get() {
            Some(hosts) => hosts(operation_id),
            None => Box::new(wsl::OperationHost {
                jobs: Arc::clone(&self.jobs),
                operation_id: operation_id.to_string(),
                current_dir: self.config.launch_directory.clone(),
            }),
        }
    }

    /// The identity of a frame path that the shell reads for its own frames (gaps.md W2).
    /// A WSL path reads through the identity probe of the registered repository whose stored path equals it.
    /// A service exit ends that probe.
    pub fn read_physical_identity(&self, path: &Path) -> Option<PhysicalIdentity> {
        let session = lock(&self.session_stop).clone();
        self.read_identity_in(
            path,
            session.as_deref(),
            Duration::from_millis(BOOTSTRAP_DEADLINE_MS),
        )
    }

    /// As `read_physical_identity`. A set `stop` ends the read, and `bound` limits the wait of a WSL probe.
    fn read_identity_in(
        &self,
        path: &Path,
        stop: Option<&WalkStop>,
        bound: Duration,
    ) -> Option<PhysicalIdentity> {
        if stop.is_some_and(|stop| stop.flag.load(Ordering::SeqCst)) {
            return None;
        }
        if !file_facts::is_wsl_path(path) {
            return native_identity(path);
        }
        let installation = self.wsl_installation(path)?;
        let linux = wsl::linux_path(path, &installation.distro)?;
        // An internal operation owns the Job of the probe.
        let operation = crate::settings::random_id().ok()?;
        self.jobs.open(&operation).ok()?;
        let found = wsl::identities(
            &*self.wsl_host(&operation),
            &installation,
            &operation,
            1,
            &[linux],
            &self.config.base_environment,
            stop.map(|stop| (stop.event.0, bound)),
        );
        self.jobs.close(&operation);
        found.into_iter().next()?.ok().map(PhysicalIdentity::Wsl)
    }

    /// The WSL Git of the registered repository whose stored path equals `path`.
    fn wsl_installation(&self, path: &Path) -> Option<wsl::Installation> {
        let state = self.state();
        let repository = state.repositories.values().find(|r| {
            [&r.worktree_root, &r.git_directory, &r.common_directory]
                .iter()
                .any(|stored| stored.as_path() == path)
        })?;
        match state.gits.get(&repository.git_installation_id)? {
            Git::Wsl(installation) => Some(installation.clone()),
            Git::Windows { .. } => None,
        }
    }

    /// False when a WSL identity probe of `path` cannot change the reply of `lingeringCount` or `revoke` (T314 D4).
    /// A Job tag or a record matches a probed identity only with the GUID of the distro, so then no `wsl.exe` starts.
    pub fn identity_read_needed(
        &self,
        path: &Path,
        records_hold: impl FnOnce(&str) -> bool,
    ) -> bool {
        if !file_facts::is_wsl_path(path) {
            return true;
        }
        let Some(installation) = self.wsl_installation(path) else {
            return true;
        };
        self.jobs.lingering_holds(&installation.guid) || records_hold(&installation.guid)
    }

    /// Runs the identity read of a `mutation` or `trust` frame as a walk (contract §6 "Walks").
    /// `finish` gets the identity and returns the reply. Only the watchdog runs it, and only before the deadline.
    pub fn frame_walk(
        &self,
        frame: &'static str,
        deadline: DeadlineReply,
        call_id: &str,
        operation_id: &str,
        path: PathBuf,
        finish: impl FnOnce(&ProcessRequests, Option<PhysicalIdentity>) -> Value + Send + 'static,
    ) -> Result<(), Code> {
        let read_at = Instant::now();
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let bound = self.walk_bound();
        let mut state = self.state();
        self.spawn_walk(
            &mut state,
            Reply::Frame(frame, deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let identity = me.read_identity_in(&path, Some(stop), bound);
                Box::new(move || Some(finish(&me, identity)))
            },
            || {},
        )
    }

    /// The next unit number of a WSL process of the operation (contract §11 "Process launch").
    fn next_unit(state: &mut State, operation_id: &str) -> u32 {
        let n = state.wsl_units.entry(operation_id.to_string()).or_insert(0);
        *n += 1;
        *n
    }

    /// The Git that Use this Git approved for `git_id`. Each approval is taken once.
    pub fn take_confirmed_git(&self, git_id: &str) -> Option<ConfirmedGit> {
        self.state().confirmed.remove(git_id)
    }

    /// True once for a context whose approved WSL Git the store did not save.
    pub fn take_wsl_unsaved(&self, bootstrap_id: &str) -> bool {
        self.state().wsl_unsaved.remove(bootstrap_id)
    }

    #[cfg(test)]
    pub fn mark_wsl_unsaved(&self, bootstrap_id: &str) {
        self.state().wsl_unsaved.insert(bootstrap_id.to_string());
    }

    #[cfg(test)]
    pub fn insert_confirmed(&self, git_id: &str, git: ConfirmedGit) {
        self.state().confirmed.insert(git_id.to_string(), git);
    }

    #[cfg(test)]
    pub fn handle(&self, body: &str) {
        if let Some(frame) = decode_strict(body) {
            self.handle_frame(&frame);
        }
    }

    /// Handles the strict decode of one `process` frame body. It never waits on a child pipe.
    pub fn handle_frame(&self, frame: &Value) {
        let Some(request) = frame.get("process").filter(|request| request.is_object()) else {
            return;
        };
        let call_id = request
            .get("callId")
            .and_then(Value::as_str)
            .filter(|id| is_identifier(id));
        let shaped = frame.as_object().is_some_and(|f| f.len() == 2)
            && frame.get("kind").and_then(Value::as_str) == Some("process");
        let result = if shaped {
            self.dispatch(request, call_id)
        } else {
            Err(INVALID)
        };
        if let (Err(code), Some(call_id)) = (result, call_id) {
            self.send(self.current(), reply::refused(call_id, code));
        }
    }

    /// Records a `started` reply with a marker ID, and tags the Job of that mutation with the common-directory identity.
    /// `started` comes before the first process, so the Job opens here (contract §6 "Recovery markers").
    pub fn tag(&self, operation_id: &str, mutation: Mutation, common_identity: PhysicalIdentity) {
        self.state()
            .started
            .insert(operation_id.to_string(), mutation);
        if self.jobs.open(operation_id).is_ok() {
            self.jobs.tag(operation_id, common_identity);
        }
    }

    /// Handles the `mutation` frame `ended` (contract §6 "Lingering Jobs").
    pub fn ended(&self, operation_id: &str, end_processes: bool) -> Result<(), Code> {
        let mut state = self.state();
        // Contract §6: `ended` comes only after a `started` reply with a marker ID. Read Jobs never linger.
        if state.started.remove(operation_id).is_none() {
            return Err(INVALID);
        }
        if end_processes {
            mark_closed(&mut state, operation_id);
        }
        self.jobs.ended(operation_id, end_processes);
        deactivate(&mut state, operation_id);
        Ok(())
    }

    /// Drops every pending call, and closes every operation Job outside the lingering set.
    pub fn service_exited(&self) {
        let mut state = self.state();
        for walk in state.walks.values() {
            let _ = walk.events.send(WalkEvent::Stop);
        }
        let mut session = lock(&self.session_stop);
        if let Some(stop) = session.take() {
            stop.flag.store(true, Ordering::SeqCst);
            // SAFETY: `stop` keeps the Event open for the call.
            let _ = unsafe { SetEvent(stop.event.0) };
        }
        *session = WalkStop::new().map(Arc::new);
        drop(session);
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.jobs.service_exited();
        // Feature 005 contract Δ6: a service exit removes every shadow folder.
        let shadows = std::mem::take(&mut state.shadows)
            .into_values()
            .map(|shadow| shadow.folder)
            .collect();
        *state = State::default();
        drop(state);
        // Feature 013 data-model §5: the session ended, so its hold ends.
        lock(&self.session).take();
        self.remove_shadows(shadows);
    }

    /// Test hook: the largest number of chunks that one stream queue held.
    #[cfg_attr(not(test), expect(dead_code, reason = "test hook"))]
    pub fn peak_queued_chunks(&self) -> usize {
        self.peak.load(Ordering::SeqCst)
    }

    /// Test hook: the walks whose work did not return yet.
    #[cfg_attr(not(test), expect(dead_code, reason = "test hook"))]
    pub fn active_walks(&self) -> usize {
        self.walk_threads.load(Ordering::SeqCst)
    }

    /// Test hook: the walk watchdogs that did not end yet. At 0, no walk sends another reply.
    #[cfg_attr(not(test), expect(dead_code, reason = "test hook"))]
    pub fn active_watchdogs(&self) -> usize {
        self.watchdogs.load(Ordering::SeqCst)
    }

    /// Test hook: the walks whose work did not send its event to the watchdog yet.
    #[cfg(test)]
    pub fn unsent_walk_events(&self) -> usize {
        self.unsent_walk_events.load(Ordering::SeqCst)
    }

    /// Test hook: the thread that reads `stream` of the call.
    #[cfg(test)]
    pub fn reader(&self, call_id: &str, stream: usize) -> Option<std::thread::ThreadId> {
        lock(&self.readers)
            .iter()
            .find(|(call, s, _)| call == call_id && *s == stream)
            .map(|(_, _, thread)| *thread)
    }

    /// Test hook: the waits of the reader of `stream` of the call on its empty pipe.
    #[cfg(test)]
    pub fn empty_waits(&self, call_id: &str, stream: usize) -> usize {
        lock(&self.empty_waits)
            .iter()
            .filter(|(call, s)| call == call_id && *s == stream)
            .count()
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn current(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    fn send(&self, generation: u64, reply: Value) {
        self.send_frame(generation, "process", reply);
    }

    /// Sends `{"kind":"<frame>","<frame>":<reply>}` (contract §6 "Channel frames").
    fn send_frame(&self, generation: u64, frame: &str, reply: Value) {
        if generation == self.current() {
            (self.sink)(json!({ "kind": frame, frame: reply }).to_string());
        }
    }

    /// An owner leaves with its context, because a destroyed or expired context refuses each request.
    /// Feature 003 contract Δ6: the clone operation owns both contexts of its clone from its first request and holds them
    /// until its `closeJob`. Meanwhile the close prompt names it "Clone" (plan.md D12).
    fn own(
        &self,
        state: &mut State,
        bootstrap_id: &str,
        operation_id: &str,
        now: Instant,
    ) -> Result<(), Code> {
        let contexts = &self.contexts;
        state.owners.retain(|id, _| contexts.get(id, now).is_ok());
        state
            .wsl_bound
            .retain(|id, _| contexts.get(id, now).is_ok());
        let peer = contexts
            .get(bootstrap_id, now)
            .ok()
            .and_then(|context| context.peer);
        let ids: Vec<String> = std::iter::once(bootstrap_id.to_string())
            .chain(peer.clone())
            .collect();
        let taken = |id: &String| {
            state
                .owners
                .get(id)
                .is_some_and(|owner| owner != operation_id)
        };
        if ids.iter().any(taken) {
            return Err(UNKNOWN);
        }
        for id in &ids {
            state.owners.insert(id.clone(), operation_id.to_string());
        }
        let owned = state.clones.entry(operation_id.to_string()).or_default();
        if peer.is_some() && !owned.contains(&ids[0]) {
            contexts.hold(bootstrap_id);
            owned.extend(ids);
            if let Some(running) = self.running.get() {
                running.started(operation_id, Mutation::Clone);
            }
        }
        if owned.is_empty() {
            state.clones.remove(operation_id);
        }
        Ok(())
    }

    /// Reads the exact `type` value once, then parses the generated type of that value (research.md "T323 typify gate").
    /// `typed` refuses every value outside the schema. Each handler keeps the checks that typify drops.
    fn dispatch(&self, request: &Value, call_id: Option<&str>) -> Result<(), Code> {
        let call = || call_id.ok_or(INVALID);
        match request.get("type").and_then(Value::as_str) {
            Some("run") => self.run(&typed(request).ok_or(INVALID)?, call()?),
            Some("input") => self.input(request),
            Some("cancel") => self.cancel(&typed(request).ok_or(INVALID)?),
            Some("stop") => self.stop(&typed(request).ok_or(INVALID)?),
            Some("identity") => self.identity(&typed(request).ok_or(INVALID)?, call()?),
            Some("fileFacts") => self.file_facts(&typed(request).ok_or(INVALID)?, call()?),
            Some("wslFiles") => self.wsl_files(request, &typed(request).ok_or(INVALID)?, call()?),
            Some("lingeringCount") => {
                self.lingering_count(&typed(request).ok_or(INVALID)?, call()?)
            }
            Some("register") => self.register(&typed(request).ok_or(INVALID)?, call()?),
            Some("resolveGit") => self.resolve_git(&typed(request).ok_or(INVALID)?, call()?),
            Some("release") => self.release(&typed(request).ok_or(INVALID)?),
            Some("closeJob") => self.close_job(&typed(request).ok_or(INVALID)?),
            Some("wslDistros") => self.wsl_distros(request, call()?),
            Some("wslProbe") => self.wsl_probe(request, call()?),
            Some("destinationFacts") => {
                self.destination_facts(&typed(request).ok_or(INVALID)?, call()?)
            }
            Some("pageant") => self.pageant(&typed(request).ok_or(INVALID)?, call()?),
            Some("terminal") => self.terminal(&typed(request).ok_or(INVALID)?, call()?),
            Some("reveal") => self.reveal(&typed(request).ok_or(INVALID)?, call()?),
            // Feature 005 contract Δ6.
            Some("fileDelete") => self.file_delete(&typed(request).ok_or(INVALID)?, call()?),
            Some("fileReplace") => self.file_replace(&typed(request).ok_or(INVALID)?, call()?),
            Some("shadow") => self.shadow(&typed(request).ok_or(INVALID)?, call()?),
            // Feature 008 contract Δ6.
            Some("tempRemove") => self.temp_remove(&typed(request).ok_or(INVALID)?, call()?),
            // 001 contract §6 "Index publication" (T424).
            Some("indexPublish") => self.index_publish(&typed(request).ok_or(INVALID)?, call()?),
            // Feature 013 contract Δ4.
            Some("shellOpen") => self.shell_open(&typed(request).ok_or(INVALID)?, call()?),
            Some("fileMove") => self.file_move(&typed(request).ok_or(INVALID)?, call()?),
            // Feature 022 contract Δ5.
            Some("keyFiles") => self.key_files(&typed(request).ok_or(INVALID)?, call()?),
            Some("saveOpen") => self.save_open(&typed(request).ok_or(INVALID)?, call()?),
            Some("saveWrite") => self.save_write(&typed(request).ok_or(INVALID)?, call()?),
            Some("saveClose") => self.save_close(&typed(request).ok_or(INVALID)?, call()?),
            // Feature 027 contract Δ3.
            Some("networkFacts") => {
                typed::<frame::NetworkFacts>(request).ok_or(INVALID)?;
                self.network_facts(call()?)
            }
            // Feature 018 contract Δ2.
            Some("openTerminal") => self.open_terminal(&typed(request).ok_or(INVALID)?, call()?),
            Some("openFolder") => self.open_folder(&typed(request).ok_or(INVALID)?, call()?),
            _ => Err(INVALID),
        }
    }

    /// Feature 003 contract Δ6 `destinationFacts`: the state of the bound destination. The request carries no path.
    /// A Windows destination reads OS facts. A WSL destination runs the `wslFiles` mode `destination` with its §11 Linux path.
    /// Feature 004 contract Δ6: a `worktreeAdd` binding serves the review and the run operation of one `worktree-add`.
    fn destination_facts(
        &self,
        request: &frame::DestinationFactsGroup,
        call_id: &str,
    ) -> Result<(), Code> {
        use frame::DestinationFactsGroup as G;
        let now = Instant::now();
        let mut state = self.state();
        let (operation_id, context, installation, git_path) = match request {
            G::Clone {
                operation_id,
                clone_id,
                ..
            } => {
                let (operation_id, clone_id) = (operation_id.as_str(), clone_id.as_str());
                check_active(&state, operation_id)?;
                let context = self.contexts.get(clone_id, now)?;
                if context.kind != ContextKind::Clone {
                    return Err(UNKNOWN);
                }
                self.own(&mut state, clone_id, operation_id, now)?;
                // The Perl text runs only with the WSL Git that the user approved for the facts of the clone probe.
                let installation = context
                    .peer
                    .as_ref()
                    .and_then(|peer| state.wsl_bound.get(peer))
                    .map(|bound| bound.installation.clone());
                (operation_id, context, installation, None)
            }
            G::WorktreeAdd {
                operation_id,
                bootstrap_id,
                ..
            } => {
                let operation_id = operation_id.as_str();
                check_active(&state, operation_id)?;
                let context = self.contexts.get(bootstrap_id, now)?;
                if context.kind != ContextKind::WorktreeAdd {
                    return Err(UNKNOWN);
                }
                let repository = context
                    .repository
                    .as_deref()
                    .and_then(|id| state.repositories.get(id))
                    .ok_or(UNKNOWN)?;
                let installation = match state.gits.get(&repository.git_installation_id) {
                    Some(Git::Windows { .. }) => None,
                    Some(Git::Wsl(installation)) => Some(installation.clone()),
                    None => return Err(UNKNOWN),
                };
                // Feature 004 contract Δ6: the reply gives the text that the `worktree add` path item must equal.
                let git_path = git_form(&context.path, installation.as_ref())?;
                (operation_id, context, installation, Some(git_path))
            }
        };
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (generation, call) = (self.current(), call_id.to_string());
        if !file_facts::is_wsl_path(&context.path) {
            std::thread::spawn(move || {
                let facts = destination(&context.path);
                me.send(
                    generation,
                    reply::destination_facts(&call, facts, git_path.as_deref()),
                );
            });
            return Ok(());
        }
        let installation = installation.ok_or(INVALID)?;
        let approved = state
            .gits
            .values()
            .any(|git| matches!(git, Git::Wsl(known) if *known == installation));
        if !approved {
            return Err(INVALID);
        }
        let linux = wsl::linux_path(&context.path, &installation.distro).ok_or(INVALID)?;
        let unit = wsl::unit_name(operation_id, Self::next_unit(&mut state, operation_id))?;
        let base = &self.config.base_environment;
        let command = wsl::destination_command(&installation, &unit, &linux, base);
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let (operation, deadline) = (operation_id.to_string(), self.walk_bound());
        std::thread::spawn(move || {
            let host = me.wsl_host(&operation);
            let ended = host.run_until(&command, wsl::DESTINATION_OUTPUT_BYTES + 2, deadline);
            let facts = wsl::destination_reply(ended.output);
            me.send(
                generation,
                reply::destination_facts(&call, facts, git_path.as_deref()),
            );
        });
        Ok(())
    }

    /// Feature 003 contract Δ6 `pageant`, for a Windows Git only. With `sshClient` `git`, no process starts.
    /// Under `plink`: the plink check, then the key file, then Pageant outside every Job with the readiness wait.
    /// The key file is the saved file of the worktree and the remote (O-8), or the picked file of the clone (FR-049).
    fn pageant(&self, request: &frame::PageantGroup, call_id: &str) -> Result<(), Code> {
        use frame::PageantGroup;
        let now = Instant::now();
        let mut state = self.state();
        let (saved, picked) = match request {
            PageantGroup::Remote {
                operation_id,
                repository_id,
                remote,
                ..
            } => {
                check_active(&state, operation_id)?;
                let repository = state
                    .repositories
                    .get(repository_id.as_str())
                    .ok_or(UNKNOWN)?;
                match state
                    .gits
                    .get(&repository.git_installation_id)
                    .ok_or(UNKNOWN)?
                {
                    Git::Windows { .. } if !file_facts::is_wsl_path(&repository.worktree_root) => {}
                    _ => return Err(INVALID),
                }
                (
                    Some((repository.worktree_root.clone(), remote.to_string())),
                    None,
                )
            }
            PageantGroup::Clone {
                operation_id,
                clone_id,
                ..
            } => {
                check_active(&state, operation_id)?;
                let context = self.contexts.get(clone_id, now)?;
                if context.kind != ContextKind::Clone {
                    return Err(UNKNOWN);
                }
                self.own(&mut state, clone_id, operation_id, now)?;
                if file_facts::is_wsl_path(&context.path) {
                    return Err(INVALID);
                }
                (None, context.key)
            }
        };
        drop(state);
        let settings = self.sync_settings();
        let (generation, call) = (self.current(), call_id.to_string());
        let (SshClient::Plink, Some(plink)) = (settings.ssh_client, settings.plink_path.clone())
        else {
            self.send(generation, reply::pageant(&call, PageantResultResult::Git));
            return Ok(());
        };
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        std::thread::spawn(move || {
            let sent = match putty::present(Program::Plink, &plink) {
                Err(failed) => reply::pageant_failed(&call, &failed),
                Ok(()) => {
                    // Contract §3 "Worktree key": the shell reads the identity of the registered worktree root.
                    let key = match saved {
                        Some((root, remote)) => match read_identity(&root) {
                            Ok(identity) => crate::settings::key_file(
                                &settings,
                                &putty::worktree_key(&identity),
                                &remote,
                            )
                            .map(Path::to_path_buf),
                            Err(_) => {
                                me.send(generation, reply::refused(&call, UNKNOWN));
                                return;
                            }
                        },
                        None => picked,
                    };
                    match key {
                        None => reply::pageant(&call, PageantResultResult::None),
                        Some(key) => {
                            let base = &me.config.base_environment;
                            match putty::start_pageant(&plink, &key, base, putty::PAGEANT_READY) {
                                Ok(_) => reply::pageant(&call, PageantResultResult::Ready),
                                Err(failed) => reply::pageant_failed(&call, &failed),
                            }
                        }
                    }
                }
            };
            me.send(generation, sent);
        });
        Ok(())
    }

    /// Feature 003 contract Δ6 `terminal`: the connect terminal of a Windows Git and an optional registered worktree.
    /// The shell takes the Git path and the worktree root from its own registrations. The service sends no path.
    fn terminal(&self, request: &frame::Terminal, call_id: &str) -> Result<(), Code> {
        let state = self.state();
        check_active(&state, &request.operation_id)?;
        let git_id = request.git_installation_id.as_str();
        let Some(Git::Windows { program, .. }) = state.gits.get(git_id) else {
            return Err(UNKNOWN);
        };
        let directory = match &request.repository_id {
            None => None,
            Some(id) => {
                let repository = state
                    .repositories
                    .get(id.as_str())
                    .filter(|repository| repository.git_installation_id == git_id)
                    .ok_or(UNKNOWN)?;
                Some(repository.worktree_root.clone())
            }
        };
        let program = program.clone();
        drop(state);
        // The terminal runs plink without `-batch`. Git's own SSH client has no connect terminal.
        let settings = self.sync_settings();
        let (SshClient::Plink, Some(plink)) = (settings.ssh_client, settings.plink_path) else {
            return Err(INVALID);
        };
        let system = putty::system_folder().ok_or(OWNERSHIP)?;
        let base = &self.config.base_environment;
        let target = request.target.as_str();
        let terminal = putty::terminal(
            &system,
            base,
            &program,
            directory.as_deref(),
            target,
            &plink,
        );
        command_line(&terminal.program, &terminal.arguments).map_err(|_| INVALID)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (generation, call) = (self.current(), call_id.to_string());
        std::thread::spawn(move || {
            let sent = match putty::present(Program::Plink, &plink) {
                Err(failed) => reply::terminal_failed(&call, &failed),
                Ok(()) => match me.start_terminal(&terminal) {
                    Ok(()) => reply::terminal_started(&call),
                    // Contract gap: no `terminal` reply names a failed console start.
                    Err(_) => reply::refused(&call, OWNERSHIP),
                },
            };
            me.send(generation, sent);
        });
        Ok(())
    }

    /// Feature 027 contract Δ3 `networkFacts`: data-model §5 at the time of the request. No cache.
    fn network_facts(&self, call_id: &str) -> Result<(), Code> {
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (generation, call) = (self.current(), call_id.to_string());
        std::thread::spawn(move || {
            let owner = me.owner_window();
            let facts = match me.network_read.get() {
                Some(read) => read(owner),
                None => network::read(owner),
            };
            me.send(generation, reply::network_facts(&call, facts));
        });
        Ok(())
    }

    /// Feature 018 contract Δ2 `openTerminal`. The folder and the WSL fields must equal one registration.
    /// The request names no program: the shell reads the `terminal` setting itself.
    fn open_terminal(&self, request: &frame::OpenTerminal, call_id: &str) -> Result<(), Code> {
        let folder = native_path(&request.folder)?;
        let target = match (request.kind, &self.state().git_of(&folder).ok_or(UNKNOWN)?) {
            (frame::OpenTerminalKind::Windows, Git::Windows { selected, .. }) => {
                terminal::Target::Windows {
                    git_root: installation_root(selected),
                }
            }
            (frame::OpenTerminalKind::Wsl, Git::Wsl(installation)) => {
                let distro = request.distro.as_ref().ok_or(INVALID)?.to_string();
                let linux_path = request.linux_path.as_ref().ok_or(INVALID)?.to_string();
                if distro != installation.distro
                    || wsl::linux_path(&folder, &distro).as_ref() != Some(&linux_path)
                {
                    return Err(UNKNOWN);
                }
                terminal::Target::Wsl { distro, linux_path }
            }
            _ => return Err(UNKNOWN),
        };
        let choice = self
            .terminal_choice
            .get()
            .map(|read| read())
            .unwrap_or_default();
        let system_folder = putty::system_folder().ok_or(OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (generation, call) = (self.current(), call_id.to_string());
        std::thread::spawn(move || {
            let outcome = match me.terminal_open.get() {
                Some(open) => open(choice, &folder, &target),
                None => {
                    terminal::open(&terminal::Windows, &system_folder, choice, &folder, &target)
                }
            };
            me.send(generation, reply::open_terminal(&call, &outcome));
        });
        Ok(())
    }

    /// Feature 018 contract Δ2 `openFolder`, only for a registered worktree root.
    fn open_folder(&self, request: &frame::OpenFolder, call_id: &str) -> Result<(), Code> {
        let folder = native_path(&request.folder)?;
        self.state().git_of(&folder).ok_or(UNKNOWN)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (generation, call) = (self.current(), call_id.to_string());
        std::thread::spawn(move || {
            let opened = match me.folder_open.get() {
                Some(open) => open(&folder),
                None => folder_open::open(&folder),
            };
            me.send(generation, reply::open_folder(&call, &opened));
        });
        Ok(())
    }

    fn start_terminal(&self, terminal: &putty::Terminal) -> Result<(), SpawnError> {
        match self.terminal_start.get() {
            Some(start) => start(terminal),
            None => putty::start_terminal(terminal, &self.config.launch_directory),
        }
    }

    /// Feature 004 contract Δ3 `revealPath`: Explorer shows a path that the walk finds below the worktree root.
    /// A WSL path walks through the distro and shows in its UNC form. Each refusal after the field rules gives `UNKNOWN_TARGET`.
    fn reveal(&self, request: &frame::Reveal, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let operation_id = request.operation_id.as_str();
        let path = native_path(&request.path)?;
        let mut state = self.state();
        check_active(&state, operation_id)?;
        let repository = state
            .repositories
            .get(request.repository_id.as_str())
            .ok_or(UNKNOWN)?;
        let root = repository.worktree_root.clone();
        let names = file_facts::below(&root, &path).ok_or(UNKNOWN)?;
        let installation = match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if file_facts::is_wsl_path(&root) => return Err(UNKNOWN),
            Git::Windows { .. } => None,
            Git::Wsl(installation) => Some(installation.clone()),
        };
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let call = call_id.to_string();
        let components = names.len();
        // A link counts only as the entry itself, because each folder on the way opened without a reparse point.
        let shown = move |fact: Option<&FactItem>| -> Finish {
            let inside = match fact {
                Some(FactItem::File { .. } | FactItem::Directory { .. }) => true,
                Some(FactItem::Link { component, .. }) => {
                    usize::try_from(*component) == Ok(components)
                }
                _ => false,
            };
            // Feature 005 contract Δ6 (D5): a walk that finds no entry replies `absent`, not `refused`.
            let absent = matches!(fact, Some(FactItem::Absent) | None);
            Box::new(move || {
                Some(if inside && me.show(&path) {
                    reply::reveal(&call)
                } else if absent {
                    reply::reveal_absent(&call)
                } else {
                    reply::refused(&call, UNKNOWN)
                })
            })
        };
        let reply = Reply::Walk(reveal_deadline);
        self.walk_entry(
            &mut state,
            reply,
            call_id,
            operation_id,
            read_at,
            root,
            names,
            installation,
            shown,
        )
    }

    /// The walk of `reveal` and `shellOpen`: the fact of one entry below `root`, then `finish` of that fact.
    /// A Windows root walks without a reparse point. A WSL root walks through the distro.
    #[allow(clippy::too_many_arguments)]
    fn walk_entry(
        &self,
        state: &mut State,
        reply: Reply,
        call_id: &str,
        operation_id: &str,
        read_at: Instant,
        root: PathBuf,
        names: Vec<String>,
        installation: Option<wsl::Installation>,
        finish: impl FnOnce(Option<&FactItem>) -> Finish + Send + 'static,
    ) -> Result<(), Code> {
        let Some(installation) = installation else {
            return self.spawn_walk(
                state,
                reply,
                call_id,
                operation_id,
                read_at,
                move |stop| {
                    let facts =
                        file_facts::walk([&root, &root, &root], false, &[(0, names)], &stop.flag);
                    finish(facts.first())
                },
                || {},
            );
        };
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let linux = wsl::linux_path(&root, &installation.distro).ok_or(UNKNOWN)?;
        let unit = wsl::unit_name(operation_id, Self::next_unit(state, operation_id))?;
        let entries = [wsl::FactEntry {
            root: 0,
            path: names,
        }];
        let command = wsl::file_facts_command(
            &installation,
            &unit,
            false,
            file_facts::Read::default(),
            &[linux.clone(), linux.clone(), linux],
            &entries,
            None,
            &self.config.base_environment,
        );
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let (operation, deadline) = (operation_id.to_string(), self.walk_bound());
        self.spawn_walk(
            state,
            reply,
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let host = me.wsl_host(&operation);
                let ended = host.run_walk(
                    &command,
                    wsl::FACTS_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                let (facts, _) = wsl::file_facts_reply(
                    ended.output,
                    &entries,
                    false,
                    file_facts::Read::default(),
                    None,
                );
                finish(facts.first())
            },
            || {},
        )
    }

    /// Feature 013 contract Δ4 `shellOpen`: opens a file that the reveal walk finds below its root (plan.md D5, data-model §4).
    /// The root is the worktree root of `repositoryId`, else the revisions folder of this session.
    /// The launch runs in the finish, so a dialog never meets the walk deadline. Field and state refusals come before any walk.
    fn shell_open(&self, request: &frame::ShellOpen, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let operation_id = request.operation_id.as_str();
        let path = native_path(&request.path)?;
        let verb = request.verb;
        let mut state = self.state();
        check_active(&state, operation_id)?;
        if self.shell_launch.get().is_none() {
            return Err(OWNERSHIP);
        }
        let (root, installation) = match &request.repository_id {
            Some(id) => {
                let repository = state.repositories.get(id.as_str()).ok_or(UNKNOWN)?;
                let root = repository.worktree_root.clone();
                match state
                    .gits
                    .get(&repository.git_installation_id)
                    .ok_or(UNKNOWN)?
                {
                    Git::Windows { .. } if file_facts::is_wsl_path(&root) => return Err(UNKNOWN),
                    Git::Windows { .. } => (root, None),
                    Git::Wsl(installation) => (root, Some(installation.clone())),
                }
            }
            None => (
                lock(&self.session)
                    .as_ref()
                    .map(|session| session.root.clone())
                    .ok_or(UNKNOWN)?,
                None,
            ),
        };
        let names = file_facts::below(&root, &path).ok_or(UNKNOWN)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let call = call_id.to_string();
        let components = names.len();
        // Spec FR-026: a link at a folder component and any other non-file fact on the way refuse `path`.
        let opened = move |fact: Option<&FactItem>| -> Finish {
            use schema::process_reply::ShellOpenRefusedReason as R;
            let refusal = match fact {
                Some(FactItem::File { .. }) => None,
                None | Some(FactItem::Absent) => {
                    return Box::new(move || Some(reply::shell_open_absent(&call)));
                }
                Some(FactItem::Error { .. }) => {
                    return Box::new(move || Some(reply::refused(&call, UNKNOWN)));
                }
                Some(FactItem::Link { component, .. })
                    if usize::try_from(*component) == Ok(components) =>
                {
                    Some(R::Link)
                }
                Some(FactItem::Directory { .. }) => Some(R::Folder),
                Some(FactItem::Link { .. } | FactItem::Other) => Some(R::Path),
            };
            Box::new(move || {
                Some(match (refusal, me.shell_launch.get()) {
                    (Some(reason), _) => reply::shell_open_refused(&call, reason),
                    (None, Some(launch)) => reply::shell_open(&call, launch(&path, verb)),
                    (None, None) => reply::refused(&call, OWNERSHIP),
                })
            })
        };
        let reply = Reply::Frame("process", file_tool_deadline);
        self.walk_entry(
            &mut state,
            reply,
            call_id,
            operation_id,
            read_at,
            root,
            names,
            installation,
            opened,
        )
    }

    /// Feature 013 contract Δ4 `fileMove`, under a `started` `rename-file` marker. Both paths lie below the worktree root
    /// and outside the Git directory. A Windows Git outside WSL runs the check in the walk and the rename without replace
    /// in the finish, so a deadline or a service exit moves nothing (plan.md D8). A WSL Git runs the move script (D13).
    fn file_move(&self, request: &frame::FileMove, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let operation_id = request.operation_id.as_str();
        let (from, to) = (native_path(&request.from)?, native_path(&request.to)?);
        let mut state = self.state();
        check_active(&state, operation_id)?;
        if !matches!(state.started.get(operation_id), Some(Mutation::RenameFile)) {
            return Err(INVALID);
        }
        let repository = state
            .repositories
            .get(request.repository_id.as_str())
            .ok_or(UNKNOWN)?;
        let root = repository.worktree_root.clone();
        let git = [
            repository.git_directory.clone(),
            repository.common_directory.clone(),
        ];
        let installation = match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. }
                if ![&root, &git[0], &git[1]]
                    .iter()
                    .any(|r| file_facts::is_wsl_path(r)) =>
            {
                None
            }
            Git::Wsl(installation) => Some(installation.clone()),
            Git::Windows { .. } => return Err(INVALID),
        };
        // The twin rule (`tests/git/bun-runner.ts` `insideGit`): a first name `.git` in any ASCII letter case.
        // It mirrors the `.git` component rule of Git `verify_path` (`verify_dotfile`, read-cache.c) for the first name.
        // The identity guard of `check_move` and of the move script covers the other names of the Git folder.
        let below = |path: &Path| {
            file_facts::below(&root, path).filter(|names| !names[0].eq_ignore_ascii_case(".git"))
        };
        let (Some(from), Some(to)) = (below(&from), below(&to)) else {
            return Err(INVALID);
        };
        let call = call_id.to_string();
        if let Some(installation) = installation {
            // Plan.md D13: the distro identity of the review and the bound size, in the distro of this Git.
            let bound = match (&request.identity, request.size) {
                (
                    frame::FileMoveIdentity::WslIdentity {
                        distro_guid, inode, ..
                    },
                    Some(size),
                ) if distro_guid.to_string() == installation.guid => {
                    // typify drops the `Count` minimum.
                    (inode.to_string(), u64::try_from(size).map_err(|_| INVALID)?)
                }
                _ => return Err(INVALID),
            };
            let linux: [String; 3] = [&root, &git[0], &git[1]]
                .map(|path| wsl::linux_path(path, &installation.distro).unwrap_or_default());
            if linux.iter().any(String::is_empty) {
                return Err(INVALID);
            }
            let unit = wsl::unit_name(operation_id, Self::next_unit(&mut state, operation_id))?;
            let command = wsl::move_command(
                &installation,
                &unit,
                &linux,
                &from,
                &to,
                (&bound.0, bound.1),
                &self.config.base_environment,
            );
            command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
            self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
            let me = self.me.upgrade().ok_or(OWNERSHIP)?;
            let (operation, deadline) = (operation_id.to_string(), self.walk_bound());
            // The script links and unlinks inside the walk, so a stop can leave both names. A fresh read decides.
            return self.spawn_walk(
                &mut state,
                Reply::Frame("process", file_tool_deadline),
                call_id,
                operation_id,
                read_at,
                move |stop| {
                    let host = me.wsl_host(&operation);
                    let ended =
                        host.run_walk(&command, wsl::MOVE_OUTPUT_BYTES + 2, deadline, stop.event.0);
                    reply_with(reply::file_move_wsl(&call, wsl::move_reply(ended.output)))
                },
                || {},
            );
        }
        let identity = match (&request.identity, request.size) {
            (
                frame::FileMoveIdentity::FileIdentity {
                    file_id,
                    volume_serial,
                },
                None,
            ) => (volume_serial.to_string(), file_id.to_string()),
            _ => return Err(INVALID),
        };
        self.spawn_walk(
            &mut state,
            Reply::Frame("process", file_tool_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let checked = file_replace::check_move(
                    &root,
                    &[&git[0], &git[1]],
                    &from,
                    &to,
                    (&identity.0, &identity.1),
                    &stop.flag,
                );
                Box::new(move || {
                    let result =
                        checked.map_or_else(|result| result, file_replace::MoveChecked::rename);
                    Some(reply::file_move(&call, result))
                })
            },
            || {},
        )
    }

    /// Feature 022 contract Δ5 `keyFiles`, under a `started` `remote-change` marker, for a Windows Git with no WSL root.
    /// The settings write runs on its own thread, so no file system call runs on the frame reader.
    fn key_files(&self, request: &frame::KeyFiles, call_id: &str) -> Result<(), Code> {
        let operation_id = request.operation_id.as_str();
        schema::key_files(request)?;
        let keys: Vec<String> = request
            .worktree_keys
            .iter()
            .map(|key| key.as_str().to_string())
            .collect();
        let (remote, to) = (
            request.remote.as_str().to_string(),
            request.to.as_ref().map(|to| to.as_str().to_string()),
        );
        let state = self.state();
        check_active(&state, operation_id)?;
        if !matches!(
            state.started.get(operation_id),
            Some(Mutation::ChangeRemote)
        ) {
            return Err(INVALID);
        }
        let repository = state
            .repositories
            .get(request.repository_id.as_str())
            .ok_or(UNKNOWN)?;
        let roots = [
            &repository.worktree_root,
            &repository.git_directory,
            &repository.common_directory,
        ];
        match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if !roots.iter().any(|r| file_facts::is_wsl_path(r)) => {}
            _ => return Err(INVALID),
        }
        drop(state);
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (generation, call) = (self.current(), call_id.to_string());
        std::thread::spawn(move || {
            let keys: Vec<&str> = keys.iter().map(String::as_str).collect();
            let saved = me
                .key_files_write
                .get()
                .and_then(|write| write(&keys, &remote, to.as_deref()));
            me.send(generation, reply::key_files(&call, saved));
        });
        Ok(())
    }

    /// Feature 013 contract Δ4 `saveOpen`: one Save as action per operation. A worker thread owns the kept folder handle
    /// and handles the later frames in order, so no file system call runs on the frame reader.
    fn save_open(&self, request: &frame::SaveOpen, call_id: &str) -> Result<(), Code> {
        let operation_id = request.operation_id.as_str();
        let mut state = self.state();
        check_active(&state, operation_id)?;
        if state.saves.contains_key(operation_id) {
            return Err(INVALID);
        }
        let registered = state
            .repositories
            .get(request.repository_id.as_str())
            .ok_or(UNKNOWN)?;
        let paths = &request.repository;
        let repository = [
            native_path(&paths.worktree_root)?,
            native_path(&paths.git_directory)?,
            native_path(&paths.common_directory)?,
        ];
        // The service names the folders of the registered repository only.
        if repository
            != [
                registered.worktree_root.clone(),
                registered.git_directory.clone(),
                registered.common_directory.clone(),
            ]
        {
            return Err(INVALID);
        }
        // Plan.md D13: a WSL repository takes the distro rule with its three Linux roots.
        let wsl = match state
            .gits
            .get(&registered.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Wsl(installation) => {
                let roots = repository
                    .clone()
                    .map(|path| wsl::linux_path(&path, &installation.distro).unwrap_or_default());
                if roots.iter().any(String::is_empty) {
                    return Err(INVALID);
                }
                Some((installation.clone(), roots))
            }
            Git::Windows { .. } => None,
        };
        let (folder, place) = match (&request.target, &request.folder) {
            (Some(target), None) if request.items.is_empty() => {
                let target = native_path(target)?;
                let name = target
                    .file_name()
                    .and_then(|name| name.to_str())
                    .ok_or(INVALID)?;
                let place = save_as::Place::One(name.to_string());
                (target.parent().ok_or(INVALID)?.to_path_buf(), place)
            }
            // Contract Δ4: 2 to `SAVE_FILES_PER_ACTION` items of at least one name. typify drops both bounds.
            (None, Some(folder))
                if (2..=save_as::SAVE_FILES_PER_ACTION).contains(&request.items.len())
                    && request.items.iter().all(|item| !item.is_empty()) =>
            {
                let items = request
                    .items
                    .iter()
                    .map(|item| item.iter().map(|name| name.to_string()).collect())
                    .collect();
                (native_path(folder)?, save_as::Place::Many(items))
            }
            _ => return Err(INVALID),
        };
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        if wsl.is_some() {
            self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        }
        let (steps, received) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        state.saves.insert(
            operation_id.to_string(),
            SaveAction {
                steps,
                open_call: call_id.to_string(),
                stop: Arc::clone(&stop),
            },
        );
        drop(state);
        let (generation, call, operation) = (
            self.current(),
            call_id.to_string(),
            operation_id.to_string(),
        );
        std::thread::spawn(move || {
            let wsl = wsl
                .as_ref()
                .map(|(installation, roots)| (installation, roots));
            me.save_worker(
                generation,
                &call,
                &operation,
                &folder,
                place,
                &repository,
                wsl,
                &received,
                &stop,
            );
        });
        Ok(())
    }

    /// Plan.md D13: the distro check of one Linux path on the share, in two units of the operation.
    fn wsl_save_check(
        &self,
        installation: &wsl::Installation,
        operation_id: &str,
        roots: &[String; 3],
        linux: &str,
    ) -> Result<(), save_as::Refusal> {
        let units = [(); 2].map(|()| Self::next_unit(&mut self.state(), operation_id));
        let host = self.wsl_host(operation_id);
        let base = &self.config.base_environment;
        match wsl::save_check(
            &*host,
            installation,
            operation_id,
            units,
            roots,
            linux,
            base,
        ) {
            Some(false) => Ok(()),
            Some(true) => Err(save_as::Refusal::InRepository),
            None => Err(save_as::Refusal::Unreadable),
        }
    }

    /// Replies to `saveOpen`, then to each step until `saveClose`. A closed channel is a `closeJob` or a service exit:
    /// the drop of the action then removes every file and folder that it created.
    /// `wsl`: the Git and the three Linux roots of a WSL repository (plan.md D13).
    #[allow(clippy::too_many_arguments)]
    fn save_worker(
        &self,
        generation: u64,
        call_id: &str,
        operation_id: &str,
        folder: &Path,
        place: save_as::Place,
        repository: &[PathBuf; 3],
        wsl: Option<(&wsl::Installation, &[String; 3])>,
        steps: &mpsc::Receiver<SaveStep>,
        stop: &AtomicBool,
    ) {
        // The action keeps the rule until `saveClose`, because each write checks the folders that it opens.
        let check;
        let rule: Option<(&str, &dyn Fn(&str) -> Result<(), save_as::Refusal>)> = match wsl {
            Some((installation, roots)) => {
                check = |linux: &str| self.wsl_save_check(installation, operation_id, roots, linux);
                Some((installation.distro.as_str(), &check))
            }
            None => None,
        };
        let opened = save_as::Save::open_for(folder, place, repository, rule, stop);
        let mut save = None;
        if !stop.load(Ordering::SeqCst) {
            self.send(
                generation,
                reply::save_open(call_id, opened.as_ref().map(|_| ())),
            );
            save = opened.ok();
        }
        // The files and folders that a `limit` or an `error` reply removed, for the `saveClose` count.
        let mut removed = 0;
        while let Ok(step) = steps.recv() {
            match step {
                SaveStep::Write {
                    call_id,
                    item,
                    data,
                    end,
                } => {
                    let written = save
                        .as_mut()
                        .map_or(Err(save_as::WriteEnd::Invalid), |active| {
                            active.write(item, &data, end)
                        });
                    if matches!(
                        written,
                        Err(save_as::WriteEnd::Limit
                            | save_as::WriteEnd::Error(_)
                            | save_as::WriteEnd::Refused(_))
                    ) && let Some(mut ended) = save.take()
                    {
                        removed = ended.remove();
                    }
                    self.send(generation, reply::save_write(&call_id, written));
                }
                SaveStep::Close { call_id, done } => {
                    let (saved, count) = save
                        .take()
                        .map_or((false, removed), |active| active.close(done));
                    self.send(generation, reply::save_close(&call_id, saved, count));
                    return;
                }
            }
        }
    }

    /// Feature 013 contract Δ4 `saveWrite`: the shell, not the schema, bounds `data`, so the decode has no bound here.
    fn save_write(&self, request: &frame::SaveWrite, call_id: &str) -> Result<(), Code> {
        let data = STANDARD
            .decode(request.data.as_str())
            .map_err(|_| INVALID)?;
        // The schema permits an empty `data` only in an `end` frame.
        if data.is_empty() && !request.end {
            return Err(INVALID);
        }
        let item = usize::try_from(request.item).map_err(|_| INVALID)?;
        let state = self.state();
        check_active(&state, request.operation_id.as_str())?;
        let action = state
            .saves
            .get(request.operation_id.as_str())
            .ok_or(INVALID)?;
        action
            .steps
            .send(SaveStep::Write {
                call_id: call_id.to_string(),
                item,
                data,
                end: request.end,
            })
            .map_err(|_| INVALID)
    }

    /// Feature 013 contract Δ4 `saveClose`: the last frame of the action.
    fn save_close(&self, request: &frame::SaveClose, call_id: &str) -> Result<(), Code> {
        let mut state = self.state();
        check_active(&state, request.operation_id.as_str())?;
        let action = state
            .saves
            .remove(request.operation_id.as_str())
            .ok_or(INVALID)?;
        action
            .steps
            .send(SaveStep::Close {
                call_id: call_id.to_string(),
                done: matches!(request.end, frame::SaveCloseEnd::Done),
            })
            .map_err(|_| INVALID)
    }

    fn show(&self, path: &Path) -> bool {
        match self.reveal_show.get() {
            Some(show) => show(path),
            None => reveal::show(path),
        }
    }

    /// Feature 005 contract Δ6 `fileDelete`: the Recycle Bin or permanent delete of reviewed entries and candidate folders (plan.md D7).
    /// The delete runs in the walk finish, so a stop before it deletes nothing. Exactly one reply follows.
    fn file_delete(&self, request: &frame::FileDelete, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let parsed = file_delete::parse(request)?;
        let operation_id = parsed.operation_id;
        let mut state = self.state();
        check_active(&state, operation_id)?;
        let repository = state
            .repositories
            .get(parsed.repository_id)
            .ok_or(UNKNOWN)?;
        let git_roots = [
            repository.worktree_root.clone(),
            repository.git_directory.clone(),
            repository.common_directory.clone(),
        ];
        let installation = match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if file_facts::is_wsl_path(&git_roots[0]) => return Err(INVALID),
            Git::Windows { .. } => None,
            Git::Wsl(installation) => Some(installation.clone()),
        };
        // The operation holds a `started` marker of action `delete-files`, or `revert-files` for `permanent` (feature 012 Δ6).
        // Feature 025 contract Δ6: a `submodule-leftovers` marker takes the tree mode only.
        let (root_index, tree_names) = file_delete::admit(
            &parsed,
            state.started.get(operation_id),
            [&git_roots[0], &git_roots[1]],
            installation.as_ref().map(|i| i.guid.as_str()),
        )?;
        let root = git_roots[root_index].clone();
        let (tree, wsl_tree) = match (tree_names, parsed.tree.as_ref().map(|tree| &tree.identity)) {
            (
                Some(names),
                Some(frame::FileDeleteTreeIdentity::FileIdentity {
                    file_id,
                    volume_serial,
                }),
            ) => (
                Some(file_delete::Tree {
                    names,
                    identity: (volume_serial.to_string(), file_id.to_string()),
                    // A tree below the worktree is no part of the Git folder, also through an 8.3 name.
                    git_folders: if root_index == 0 {
                        git_roots[1..].to_vec()
                    } else {
                        Vec::new()
                    },
                }),
                None,
            ),
            (Some(names), Some(frame::FileDeleteTreeIdentity::WslIdentity { inode, .. })) => {
                (None, Some((names.len(), inode.to_string())))
            }
            _ => (None, None),
        };
        // Each entry and folder lies below the root.
        let entries: Vec<(Vec<String>, PathBuf, file_delete::Expected)> = parsed
            .entries
            .iter()
            .map(|entry| {
                let names = file_facts::below(&root, &entry.path).ok_or(INVALID)?;
                Ok((names, entry.path.clone(), entry.expected.clone()))
            })
            .collect::<Result<_, Code>>()?;
        let folders: Vec<(Vec<String>, PathBuf)> = parsed
            .folders
            .iter()
            .map(|path| {
                let names = file_facts::below(&root, path).ok_or(INVALID)?;
                Ok((names, path.clone()))
            })
            .collect::<Result<_, Code>>()?;
        // Recycle has no Recycle Bin in a WSL workspace, and refuses a path of 260 or more UTF-16 units (plan.md D6, N10).
        if parsed.mode == file_delete::Mode::Recycle {
            if installation.is_some() {
                return Err(INVALID);
            }
            let long = parsed
                .entries
                .iter()
                .any(|entry| entry.path.as_os_str().encode_wide().count() >= file_delete::MAX_PATH);
            if long {
                return Err(INVALID);
            }
        }
        let (entry_count, folder_count) = (entries.len(), folders.len());
        let call = call_id.to_string();
        let Some(installation) = installation else {
            let (mode, owner) = (parsed.mode, self.owner_window());
            // The checks run in the walk and the delete in the finish, so a stop or a deadline before it changes nothing.
            return self.spawn_walk(
                &mut state,
                Reply::Answered(reply::file_delete_stopped, reply::file_delete_stopped),
                call_id,
                operation_id,
                read_at,
                move |stop| {
                    let plan = file_delete::check(
                        &root,
                        mode,
                        &entries,
                        &folders,
                        tree.as_ref(),
                        &stop.flag,
                    );
                    Box::new(move || {
                        let (e, f) = plan.run(owner);
                        Some(reply::file_delete(&call, &e, &f))
                    })
                },
                || {},
            );
        };
        // WSL: the `wslFiles` mode `delete` with the three Linux roots. Recycle is refused above.
        let linux: [String; 3] = git_roots
            .iter()
            .map(|path| wsl::linux_path(path, &installation.distro))
            .collect::<Option<Vec<_>>>()
            .ok_or(INVALID)?
            .try_into()
            .map_err(|_| INVALID)?;
        let wsl_entries: Vec<wsl::WslDeleteEntry> = entries
            .iter()
            .map(|(names, _, expected)| wsl::WslDeleteEntry {
                root: root_index,
                path: names.clone(),
                expected: match expected {
                    file_delete::Expected::File {
                        size,
                        last_write,
                        digest,
                    } => wsl::WslDeleteExpected::File {
                        size: *size,
                        last_write: *last_write,
                        digest: digest.clone(),
                    },
                    file_delete::Expected::Link { target, .. } => wsl::WslDeleteExpected::Link {
                        target: target.clone().unwrap_or_default(),
                    },
                },
            })
            .collect();
        let wsl_folders: Vec<(usize, Vec<String>)> = folders
            .iter()
            .map(|(names, _)| (root_index, names.clone()))
            .collect();
        let unit = wsl::unit_name(operation_id, Self::next_unit(&mut state, operation_id))?;
        let command = wsl::delete_command(
            &installation,
            &unit,
            &linux,
            &wsl_entries,
            &wsl_folders,
            wsl_tree
                .as_ref()
                .map(|(depth, inode)| (*depth, inode.as_str())),
            &self.config.base_environment,
        );
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (operation, deadline) = (operation_id.to_string(), self.walk_bound());
        // The `delete` process unlinks inside the walk, so a stop or a deadline leaves the outcome unknown.
        self.spawn_walk(
            &mut state,
            Reply::Answered(
                reply::file_delete_interrupted,
                reply::file_delete_interrupted,
            ),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let host = me.wsl_host(&operation);
                let ended = host.run_walk(
                    &command,
                    wsl::DELETE_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                reply_with(
                    match wsl::delete_reply(ended.output, entry_count, folder_count) {
                        Some((entries, folders)) => reply::file_delete(&call, &entries, &folders),
                        None => reply::file_delete_interrupted(&call),
                    },
                )
            },
            || {},
        )
    }

    /// Feature 005 contract Δ6 `fileReplace`: one atomic replace of `.gitignore` or `info/exclude` (plan.md D10).
    /// Feature 008 contract Δ6: the target `working` writes one file below the worktree root (plan.md D8, D9).
    fn file_replace(&self, request: &frame::FileReplace, call_id: &str) -> Result<(), Code> {
        if matches!(request.target, frame::FileReplaceTarget::Working) {
            return self.file_replace_working(request, call_id);
        }
        let read_at = Instant::now();
        let parsed = file_replace::parse(request)?;
        let operation_id = parsed.operation_id;
        let mut state = self.state();
        check_active(&state, operation_id)?;
        let action = if parsed.gitignore {
            Mutation::SaveGitignore
        } else {
            Mutation::SaveExclude
        };
        if state.started.get(operation_id) != Some(&action) {
            return Err(INVALID);
        }
        let repository = state
            .repositories
            .get(parsed.repository_id)
            .ok_or(UNKNOWN)?;
        let git_roots = [
            repository.worktree_root.clone(),
            repository.git_directory.clone(),
            repository.common_directory.clone(),
        ];
        let root = if parsed.gitignore { 0 } else { 2 };
        let names = file_facts::below(&git_roots[root], &parsed.path).ok_or(INVALID)?;
        let wanted: &[&str] = if parsed.gitignore {
            &[".gitignore"]
        } else {
            &["info", "exclude"]
        };
        if names != wanted {
            return Err(INVALID);
        }
        let installation = match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if git_roots.iter().any(|r| file_facts::is_wsl_path(r)) => {
                return Err(INVALID);
            }
            Git::Windows { .. } => None,
            Git::Wsl(installation) => Some(installation.clone()),
        };
        let (expected, bytes, call) = (parsed.expected, parsed.bytes, call_id.to_string());
        let Some(installation) = installation else {
            let base = git_roots[root].clone();
            // The check runs in the walk and the write in the finish, so a stop or a deadline before it writes nothing.
            return self.spawn_walk(
                &mut state,
                Reply::Answered(reply::file_replace_stopped, reply::file_replace_stopped),
                call_id,
                operation_id,
                read_at,
                move |stop| {
                    let expected = expected.as_ref().map(|(size, sha)| (*size, sha.as_str()));
                    let checked = file_replace::check(&base, &names, expected, &stop.flag);
                    Box::new(move || {
                        let result =
                            checked.map_or_else(|result| result, |checked| checked.write(&bytes));
                        Some(reply::file_replace(&call, result))
                    })
                },
                || {},
            );
        };
        // WSL: the `wslFiles` mode `replace` with the three Linux roots.
        let linux: [String; 3] = git_roots
            .iter()
            .map(|path| wsl::linux_path(path, &installation.distro))
            .collect::<Option<Vec<_>>>()
            .ok_or(INVALID)?
            .try_into()
            .map_err(|_| INVALID)?;
        let replace = wsl::WslReplace {
            root,
            path: names,
            expected,
            bytes,
        };
        let unit = wsl::unit_name(operation_id, Self::next_unit(&mut state, operation_id))?;
        let command = wsl::replace_command(
            &installation,
            &unit,
            &linux,
            &replace,
            &self.config.base_environment,
        );
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (operation, deadline) = (operation_id.to_string(), self.walk_bound());
        // The `replace` process can rename inside the walk, so a stop or a deadline leaves the outcome unknown.
        self.spawn_walk(
            &mut state,
            Reply::Answered(
                reply::file_replace_interrupted,
                reply::file_replace_interrupted,
            ),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let host = me.wsl_host(&operation);
                let ended = host.run_walk(
                    &command,
                    wsl::DELETE_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                reply_with(reply::file_replace(&call, wsl::replace_reply(ended.output)))
            },
            || {},
        )
    }

    /// Feature 008 contract Δ6 `fileReplace` `working`: the path, the marker, and the route checks, then the replace in a walk.
    fn file_replace_working(
        &self,
        request: &frame::FileReplace,
        call_id: &str,
    ) -> Result<(), Code> {
        let read_at = Instant::now();
        let parsed = file_replace::parse_working(request)?;
        let operation_id = parsed.operation_id;
        let mut state = self.state();
        check_active(&state, operation_id)?;
        if !reverting(&state, operation_id) {
            return Err(INVALID);
        }
        let repository = state
            .repositories
            .get(parsed.repository_id)
            .ok_or(UNKNOWN)?;
        let git_roots = [
            repository.worktree_root.clone(),
            repository.git_directory.clone(),
            repository.common_directory.clone(),
        ];
        let names = file_facts::below(&git_roots[0], &parsed.path).ok_or(INVALID)?;
        if names[0].eq_ignore_ascii_case(".git")
            || git_roots[1..]
                .iter()
                .any(|root| file_facts::below(root, &parsed.path).is_some())
        {
            return Err(INVALID);
        }
        // `folders` names the folders before the last name, and only an absent target has them.
        let folders = parsed.folders.len();
        if folders >= names.len()
            || names[names.len() - 1 - folders..names.len() - 1] != parsed.folders[..]
        {
            return Err(INVALID);
        }
        let installation = match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if git_roots.iter().any(|r| file_facts::is_wsl_path(r)) => {
                return Err(INVALID);
            }
            Git::Windows { .. } => None,
            Git::Wsl(installation) => Some(installation.clone()),
        };
        // Contract Δ3 and Δ6: the walk deadline plus 1 s for each started 64 MiB of the target and the source sizes.
        let source_size = match &parsed.content {
            file_replace::Content::Source(source) => source.size,
            file_replace::Content::Bytes(_) => 0,
        };
        let extra = file_replace::size_rule(
            parsed
                .present
                .as_ref()
                .map_or(0, |present| present.size)
                .saturating_add(source_size),
        );
        let (present, content, call) = (parsed.present, parsed.content, call_id.to_string());
        let Some(installation) = installation else {
            let present = match present {
                None => None,
                Some(file_replace::Present {
                    size,
                    sha256,
                    facts: file_replace::Facts::Windows(facts),
                }) => Some((size, sha256, facts)),
                Some(_) => return Err(INVALID),
            };
            // The check runs in the walk and the write in the finish, so a stop or a deadline before it writes nothing.
            return self.spawn_walk(
                &mut state,
                Reply::Answered(reply::file_replace_stopped, reply::file_replace_stopped),
                call_id,
                operation_id,
                read_at,
                move |stop| {
                    stop.extend(extra);
                    let bound = present
                        .as_ref()
                        .map(|(size, sha, facts)| (*size, sha.as_str(), facts));
                    let git = [git_roots[1].as_path(), git_roots[2].as_path()];
                    let checked = file_replace::check_working(
                        &git_roots[0],
                        &git,
                        &names,
                        bound,
                        folders,
                        &stop.flag,
                    );
                    Box::new(move || {
                        let written = checked
                            .map_or_else(|result| result.into(), |checked| checked.write(&content));
                        Some(reply::file_replace_written(&call, &written))
                    })
                },
                || {},
            );
        };
        // WSL: the `wslFiles` mode `replace` with the root `worktree` (contract Δ11).
        let present = match present {
            None => None,
            Some(file_replace::Present {
                size,
                sha256,
                facts: file_replace::Facts::Wsl(facts),
            }) => Some((size, sha256, facts)),
            Some(_) => return Err(INVALID),
        };
        let linux: [String; 3] = git_roots
            .iter()
            .map(|path| wsl::linux_path(path, &installation.distro))
            .collect::<Option<Vec<_>>>()
            .ok_or(INVALID)?
            .try_into()
            .map_err(|_| INVALID)?;
        let working = wsl::WslWorking {
            path: names,
            present,
            folders: parsed.folders,
            executable: parsed.executable,
            content,
        };
        let unit = wsl::unit_name(operation_id, Self::next_unit(&mut state, operation_id))?;
        let command = wsl::working_command(
            &installation,
            &unit,
            &linux,
            &working,
            &self.config.base_environment,
        );
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (operation, deadline) = (operation_id.to_string(), self.walk_bound() + extra);
        let folders = working.folders;
        // The `replace` process can rename inside the walk, so a stop or a deadline leaves the outcome unknown.
        self.spawn_walk(
            &mut state,
            Reply::Answered(
                reply::file_replace_interrupted,
                reply::file_replace_interrupted,
            ),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                stop.extend(extra);
                let host = me.wsl_host(&operation);
                let ended = host.run_walk(
                    &command,
                    wsl::DELETE_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                reply_with(reply::file_replace_written(
                    &call,
                    &wsl::working_reply(ended.output, &folders),
                ))
            },
            || {},
        )
    }

    /// Feature 008 contract Δ6 `tempRemove`: one Git temporary file in the worktree root goes when its facts equal `expected`.
    fn temp_remove(&self, request: &frame::TempRemove, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        schema::temp_remove(request)?;
        let operation_id = request.operation_id.as_str();
        let mut state = self.state();
        check_active(&state, operation_id)?;
        if !reverting(&state, operation_id) {
            return Err(INVALID);
        }
        let repository = state
            .repositories
            .get(request.repository_id.as_str())
            .ok_or(UNKNOWN)?;
        let git_roots = [
            repository.worktree_root.clone(),
            repository.git_directory.clone(),
            repository.common_directory.clone(),
        ];
        let installation = match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if file_facts::is_wsl_path(&git_roots[0]) => return Err(INVALID),
            Git::Windows { .. } => None,
            Git::Wsl(installation) => Some(installation.clone()),
        };
        let size = u64::try_from(request.expected.size).map_err(|_| INVALID)?;
        let (name, sha, call) = (
            request.name.to_string(),
            request.expected.sha256.to_string(),
            call_id.to_string(),
        );
        let extra = file_replace::size_rule(size);
        let Some(installation) = installation else {
            let root = git_roots[0].clone();
            // The check runs in the walk and the delete in the finish, so a stop or a deadline before it removes nothing.
            return self.spawn_walk(
                &mut state,
                Reply::Answered(reply::temp_remove_stopped, reply::temp_remove_stopped),
                call_id,
                operation_id,
                read_at,
                move |stop| {
                    stop.extend(extra);
                    let checked = file_replace::check_temp(&root, &name, (size, &sha), &stop.flag);
                    Box::new(move || {
                        let result =
                            checked.map_or_else(|result| result, file_replace::remove_temp);
                        Some(reply::temp_remove(&call, result))
                    })
                },
                || {},
            );
        };
        let linux: [String; 3] = git_roots
            .iter()
            .map(|path| wsl::linux_path(path, &installation.distro))
            .collect::<Option<Vec<_>>>()
            .ok_or(INVALID)?
            .try_into()
            .map_err(|_| INVALID)?;
        let unit = wsl::unit_name(operation_id, Self::next_unit(&mut state, operation_id))?;
        let command = wsl::temp_remove_command(
            &installation,
            &unit,
            &linux,
            &name,
            (size, &sha),
            &self.config.base_environment,
        );
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (operation, deadline) = (operation_id.to_string(), self.walk_bound() + extra);
        // The `tempRemove` process can unlink inside the walk, so a stop or a deadline leaves the outcome unknown.
        self.spawn_walk(
            &mut state,
            Reply::Answered(
                reply::temp_remove_interrupted,
                reply::temp_remove_interrupted,
            ),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                stop.extend(extra);
                let host = me.wsl_host(&operation);
                let ended = host.run_walk(
                    &command,
                    wsl::DELETE_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                reply_with(reply::temp_remove(
                    &call,
                    wsl::temp_remove_reply(ended.output),
                ))
            },
            || {},
        )
    }

    /// 001 contract §6 "Index publication" (T424): a Windows Git repository outside WSL, under a marker of an index action.
    fn index_publish(&self, request: &frame::IndexPublish, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let operation_id = request.operation_id.as_str();
        let mut state = self.state();
        check_active(&state, operation_id)?;
        if !publishing(&state, operation_id) {
            return Err(INVALID);
        }
        let repository = state
            .repositories
            .get(request.repository_id.as_str())
            .ok_or(UNKNOWN)?;
        let roots = [
            &repository.worktree_root,
            &repository.git_directory,
            &repository.common_directory,
        ];
        match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if !roots.iter().any(|r| file_facts::is_wsl_path(r)) => {}
            _ => return Err(INVALID),
        }
        let git_directory = repository.git_directory.clone();
        let owned = (
            request.lock.volume_serial.to_string(),
            request.lock.file_id.to_string(),
        );
        let call = call_id.to_string();
        // The check runs in the walk and the rename in the finish, so a deadline or a service exit renames nothing.
        self.spawn_walk(
            &mut state,
            Reply::Frame("process", reply::index_publish_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let checked =
                    file_replace::check_index(&git_directory, (&owned.0, &owned.1), &stop.flag);
                Box::new(move || {
                    let result =
                        checked.map_or_else(|result| result, file_replace::IndexChecked::publish);
                    Some(reply::index_publish(&call, result))
                })
            },
            || {},
        )
    }

    /// Feature 005 contract Δ6 `shadow`: makes one throwaway shadow folder for a preview operation (plan.md D9, D14).
    fn shadow(&self, request: &frame::Shadow, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let operation_id = request.operation_id.as_str();
        let mut state = self.state();
        check_active(&state, operation_id)?;
        let repository = state
            .repositories
            .get(request.repository_id.as_str())
            .ok_or(UNKNOWN)?;
        let root = repository.worktree_root.clone();
        let installation = match state
            .gits
            .get(&repository.git_installation_id)
            .ok_or(UNKNOWN)?
        {
            Git::Windows { .. } if file_facts::is_wsl_path(&root) => return Err(INVALID),
            Git::Windows { .. } => None,
            Git::Wsl(installation) => Some(installation.clone()),
        };
        let Some(installation) = installation else {
            // Windows: create the folder below `<launch>/preview`. The leftovers go after the state lock.
            let live: std::collections::HashSet<PathBuf> = state
                .shadows
                .values()
                .filter_map(|shadow| match &shadow.folder {
                    ShadowFolder::Windows(path) => Some(path.clone()),
                    ShadowFolder::Wsl(..) => None,
                })
                .collect();
            let me = shadow::self_identity();
            let created = shadow::create(&self.config.launch_directory, me, &live);
            let (reply, leftovers) = match created {
                Ok((folder, leftovers)) => {
                    let shadow_id = crate::settings::random_id().map_err(|_| OWNERSHIP)?;
                    state.shadows.insert(
                        shadow_id.clone(),
                        Shadow {
                            operation_id: operation_id.to_string(),
                            folder: ShadowFolder::Windows(folder),
                        },
                    );
                    (reply::shadow(call_id, &shadow_id), leftovers)
                }
                Err(error) => (
                    reply::shadow_error(call_id, io_fact_code(&error)),
                    Vec::new(),
                ),
            };
            self.send(self.current(), reply);
            drop(state);
            self.remove_shadows(leftovers.into_iter().map(ShadowFolder::Windows).collect());
            return Ok(());
        };
        // WSL: `scratch create` makes the folder under `/tmp`. The reply follows the walk.
        let me = shadow::self_identity();
        let name = format!(
            "arbareto-preview-{}",
            shadow::folder_name(me.0, me.1).map_err(|_| OWNERSHIP)?
        );
        let live: std::collections::HashSet<String> = state
            .shadows
            .values()
            .filter_map(|shadow| match &shadow.folder {
                ShadowFolder::Wsl(_, held) => Some(held.clone()),
                ShadowFolder::Windows(_) => None,
            })
            .collect();
        let unit = wsl::unit_name(operation_id, Self::next_unit(&mut state, operation_id))?;
        let command = wsl::scratch_command(
            &installation,
            &unit,
            &wsl::Scratch::Create(name.clone()),
            &self.config.base_environment,
        );
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let node = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (operation, deadline, call) = (
            operation_id.to_string(),
            self.walk_bound(),
            call_id.to_string(),
        );
        self.spawn_walk(
            &mut state,
            Reply::Answered(shadow_deadline, shadow_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                node.sweep_wsl_shadows(&installation, me, &live);
                let host = node.wsl_host(&operation);
                let ended = host.run_walk(
                    &command,
                    wsl::SCRATCH_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                let outcome = wsl::scratch_reply(ended.output, &wsl::Scratch::Create(name.clone()));
                Box::new(move || match outcome {
                    wsl::ScratchResult::Created => {
                        let Ok(shadow_id) = crate::settings::random_id() else {
                            return Some(shadow_deadline(&call));
                        };
                        node.state().shadows.insert(
                            shadow_id.clone(),
                            Shadow {
                                operation_id: operation.clone(),
                                folder: ShadowFolder::Wsl(installation.clone(), name.clone()),
                            },
                        );
                        Some(reply::shadow(&call, &shadow_id))
                    }
                    wsl::ScratchResult::Error(code) => Some(reply::shadow_error(&call, code)),
                    _ => Some(shadow_deadline(&call)),
                })
            },
            || {},
        )
    }

    /// Feature 005 contract Δ11: removes one WSL shadow folder with `scratch remove` on its own thread, in an internal operation Job.
    /// The walk bound limits the wait, so a stuck distro never holds the thread.
    fn remove_wsl_shadow(&self, installation: wsl::Installation, name: String) {
        let Some(me) = self.me.upgrade() else {
            return;
        };
        std::thread::spawn(move || {
            let Ok(operation) = crate::settings::random_id() else {
                return;
            };
            if me.jobs.open(&operation).is_err() {
                return;
            }
            if let Ok(unit) = wsl::unit_name(&operation, 1) {
                let command = wsl::scratch_command(
                    &installation,
                    &unit,
                    &wsl::Scratch::Remove(name),
                    &me.config.base_environment,
                );
                let host = me.wsl_host(&operation);
                let _ = host.run_until(&command, wsl::SCRATCH_OUTPUT_BYTES + 2, me.walk_bound());
            }
            me.jobs.close(&operation);
        });
    }

    /// Feature 005 plan.md D14: before a WSL create, removes each leftover `arbareto-preview-*` folder of the distro user.
    /// A folder of a gone shell process, or an own folder that `live` does not hold, goes. It runs in an internal operation Job.
    fn sweep_wsl_shadows(
        &self,
        installation: &wsl::Installation,
        me: (u32, u64),
        live: &std::collections::HashSet<String>,
    ) {
        let Ok(operation) = crate::settings::random_id() else {
            return;
        };
        if self.jobs.open(&operation).is_err() {
            return;
        }
        let host = self.wsl_host(&operation);
        let (base, bound) = (&self.config.base_environment, self.walk_bound());
        let mut unit = 0u32;
        let mut next = || {
            unit += 1;
            wsl::unit_name(&operation, unit)
        };
        if let Ok(sweep_unit) = next() {
            let command =
                wsl::scratch_command(installation, &sweep_unit, &wsl::Scratch::Sweep, base);
            let ended = host.run_until(&command, wsl::SCRATCH_OUTPUT_BYTES + 2, bound);
            if let wsl::ScratchResult::Swept(names) =
                wsl::scratch_reply(ended.output, &wsl::Scratch::Sweep)
            {
                for name in names {
                    let leftover = name
                        .strip_prefix("arbareto-preview-")
                        .and_then(shadow::parse_name)
                        .is_some_and(|owner| shadow::leftover(owner, me, live.contains(&name)));
                    if let (true, Ok(remove_unit)) = (leftover, next()) {
                        let command = wsl::scratch_command(
                            installation,
                            &remove_unit,
                            &wsl::Scratch::Remove(name),
                            base,
                        );
                        let _ = host.run_until(&command, wsl::SCRATCH_OUTPUT_BYTES + 2, bound);
                    }
                }
            }
        }
        self.jobs.close(&operation);
    }

    fn run(&self, request: &frame::RunGroup, call_id: &str) -> Result<(), Code> {
        use frame::RunGroup;
        let read_at = Instant::now();
        let (kind, ids) = match request {
            RunGroup::GitProbe { bootstrap_id, .. } => (
                Kind::Bootstrap(ContextKind::GitProbe),
                [Some(bootstrap_id.as_str()), None, None],
            ),
            RunGroup::RepositoryDiscovery {
                bootstrap_id,
                git_installation_id,
                ..
            } => (
                Kind::Bootstrap(ContextKind::RepositoryDiscovery),
                [
                    Some(bootstrap_id.as_str()),
                    Some(git_installation_id.as_str()),
                    None,
                ],
            ),
            RunGroup::RegisteredOperation {
                git_installation_id,
                repository_id,
                ..
            } => (
                Kind::Registered,
                [
                    None,
                    Some(git_installation_id.as_str()),
                    Some(repository_id.as_str()),
                ],
            ),
            RunGroup::Clone {
                clone_id,
                git_installation_id,
                ..
            } => (
                Kind::Clone,
                [
                    Some(clone_id.as_str()),
                    Some(git_installation_id.as_str()),
                    None,
                ],
            ),
            RunGroup::GlobalConfig {
                git_installation_id,
                ..
            } => (
                Kind::GlobalConfig,
                [None, Some(git_installation_id.as_str()), None],
            ),
            RunGroup::WorktreeAdd {
                bootstrap_id,
                git_installation_id,
                repository_id,
                ..
            } => (
                Kind::WorktreeAdd,
                [
                    Some(bootstrap_id.as_str()),
                    Some(git_installation_id.as_str()),
                    Some(repository_id.as_str()),
                ],
            ),
            // Feature 005 contract Δ6: the `ignorePreview` context runs the shadow Git under the shadow folder (plan.md D9).
            RunGroup::IgnorePreview {
                git_installation_id,
                ..
            } => (
                Kind::IgnorePreview,
                [None, Some(git_installation_id.as_str()), None],
            ),
        };
        // The context kinds hold the same `run` fields, each in its own generated type.
        macro_rules! run_fields {
            ($($variant:ident($limits:ident)),*) => {
                match request {$(
                    RunGroup::$variant {
                        operation_id,
                        arguments,
                        environment_policy,
                        limits,
                        input,
                        input_bytes,
                        transaction_id,
                        index_file,
                        ..
                    } => (
                        operation_id.as_str(),
                        arguments.iter().map(|a| a.to_string()).collect::<Vec<_>>(),
                        *environment_policy,
                        match limits {
                            frame::$limits::DeadlineLimits { deadline_ms, stall_ms } => {
                                Limits::Deadline(deadline_ms.get(), *stall_ms)
                            }
                            frame::$limits::NetworkLimits {
                                inactivity_ms,
                                ceiling_ms,
                                stall_ms,
                            } => Limits::Network(inactivity_ms.get(), ceiling_ms.get(), *stall_ms),
                            frame::$limits::CeilingLimits { ceiling_ms } => Limits::Ceiling(ceiling_ms.get()),
                        },
                        input.as_ref().map(|data| data.as_str()),
                        input_bytes.map(|total| total.get()),
                        transaction_id.is_some(),
                        index_file.as_ref().map(|file| file.as_str()),
                    ),
                )*}
            };
        }
        let (operation_id, arguments, policy, limits, input, input_bytes, transaction, index_file) = run_fields!(
            GitProbe(RunGitProbeLimits),
            RepositoryDiscovery(RunDiscoveryLimits),
            RegisteredOperation(RunRegisteredLimits),
            Clone(RunCloneLimits),
            GlobalConfig(RunGlobalConfigLimits),
            WorktreeAdd(RunWorktreeAddLimits),
            IgnorePreview(RunIgnorePreviewLimits)
        );
        // Feature 005 contract Δ6: the `ignorePreview` context names the shadow folder, the repository `s`|`c`, and the index.
        let (shadow_id, shadow_repository, shadow_index) = match request {
            RunGroup::IgnorePreview {
                shadow_id,
                shadow_repository,
                shadow_index,
                ..
            } => (
                Some(shadow_id.as_str()),
                Some(*shadow_repository),
                Some(*shadow_index),
            ),
            _ => (None, None, None),
        };
        // Feature 002 contract Δ6, feature 005 contract Δ6: each fixed script takes one policy.
        let (script, plan_id) = match request {
            RunGroup::RegisteredOperation {
                script, plan_id, ..
            } => (*script, plan_id.as_ref().map(|id| id.as_str())),
            _ => (None, None),
        };
        // Feature 023 plan.md D13: the policy `rebase` and a plan ID come only together.
        if (policy == EnvironmentPolicy::Rebase) != plan_id.is_some() {
            return Err(INVALID);
        }
        let script_fits = match script {
            None => true,
            Some(
                frame::RunRegisteredScript::MatchingProbe | frame::RunRegisteredScript::GrepProbe,
            ) => policy == EnvironmentPolicy::Search,
            Some(frame::RunRegisteredScript::SubmoduleWork) => policy == EnvironmentPolicy::Read,
        };
        if !script_fits {
            return Err(INVALID);
        }
        let scripted = script.is_some();
        let mutation = matches!(policy, EnvironmentPolicy::Mutation);
        // Feature 013 spec FR-019: the close prompt counts the `git difftool` processes from start to exit.
        let difftool = matches!(policy, EnvironmentPolicy::Difftool);
        // Contract §12: `network` serves only the update processes of the `updateSubmodules` mutation.
        // Feature 003 contract Δ3: `remote` and `integrate` serve only the steps of the `sync` mutation.
        // Feature 004 contract Δ6: `integrate` and `mergetool` also serve the steps of `runWorkbench` and `applyFiles`.
        // Feature 027 contract Δ4: `background` serves only the fetch step of a `sync` mutation.
        let changes = mutation
            || matches!(
                policy,
                EnvironmentPolicy::Network
                    | EnvironmentPolicy::Remote
                    | EnvironmentPolicy::Integrate
                    | EnvironmentPolicy::Mergetool
                    | EnvironmentPolicy::Background
                    | EnvironmentPolicy::Rebase
            );
        let policy_fits = match kind {
            Kind::Bootstrap(_) => matches!(policy, EnvironmentPolicy::Probe),
            Kind::Registered => matches!(
                policy,
                EnvironmentPolicy::Read
                    | EnvironmentPolicy::Mutation
                    | EnvironmentPolicy::Network
                    | EnvironmentPolicy::Search
                    | EnvironmentPolicy::Remote
                    | EnvironmentPolicy::Integrate
                    | EnvironmentPolicy::Mergetool
                    | EnvironmentPolicy::Difftool
                    | EnvironmentPolicy::Background
                    | EnvironmentPolicy::Rebase
            ),
            Kind::Clone => matches!(policy, EnvironmentPolicy::Remote),
            Kind::GlobalConfig => {
                matches!(
                    policy,
                    EnvironmentPolicy::Read | EnvironmentPolicy::Integrate
                )
            }
            Kind::WorktreeAdd => matches!(policy, EnvironmentPolicy::Integrate),
            // Feature 005 contract Δ6: the shadow commands run under the 001 `read` policy.
            Kind::IgnorePreview => matches!(policy, EnvironmentPolicy::Read),
        };
        if !policy_fits {
            return Err(INVALID);
        }
        // `matching_probe_command`, `submodule_work_command`, and `grep_probe_command` check the script arguments, with `runs_bound_command` for each Git run.
        if matches!(
            kind,
            Kind::Registered | Kind::GlobalConfig | Kind::WorktreeAdd | Kind::IgnorePreview
        ) && !scripted
            && arguments.first().map(String::as_str) != Some("--no-lazy-fetch")
        {
            return Err(INVALID);
        }
        // Feature 004 contract Δ6: the fixed arrays of `globalConfig`, each with the policy of its contract Δ3 step.
        if kind == Kind::GlobalConfig && !global_config_fits(&arguments, policy) {
            return Err(INVALID);
        }
        if kind == Kind::Registered && !scripted && runs_bound_command(&arguments) {
            return Err(INVALID);
        }
        let size_rule = kind == Kind::Registered && !scripted && arguments == CHECKOUT_TEMP;
        let limits = run_limits(limits, kind, policy, size_rule)?;
        let input = match (input, input_bytes) {
            (None, None) => RunInput::Closed,
            (Some(data), None) => RunInput::Bytes(chunk(data, INLINE_INPUT_BYTES)?),
            (None, Some(total)) if total <= STREAMED_INPUT_BYTES => RunInput::Streamed(total),
            _ => return Err(INVALID),
        };
        // Feature 004 contract Δ6: a `mergetool` child gets a closed stdin pipe. Feature 013 plan.md D3: a `difftool` child too.
        if matches!(
            policy,
            EnvironmentPolicy::Mergetool | EnvironmentPolicy::Difftool
        ) && !matches!(input, RunInput::Closed)
        {
            return Err(INVALID);
        }
        let index_file = match (transaction, index_file) {
            (false, None) => None,
            (true, Some(file)) if mutation => Some(native_path(file)?),
            _ => return Err(INVALID),
        };

        let mut state = self.state();
        if state.calls.contains_key(call_id) || state.walks.contains_key(call_id) {
            return Err(INVALID);
        }
        check_active(&state, operation_id)?;
        // The marker and the mutex exist before the first side effect (contract §6 "Recovery markers").
        // Feature 003 contract Δ6: a clone writes only into its new destination, so it has no `started` frame.
        let clone = kind == Kind::Clone;
        let started = state.started.get(operation_id).copied();
        if changes && !clone && started.is_none() {
            return Err(INVALID);
        }
        // Feature 003 contract Δ6: `remote` serves only an operation that started as kind `sync`.
        // Feature 004 contract Δ6 and Δ14: `integrate` also serves kinds `workbench` and `applyFiles`,
        // and `mergetool` serves only kind `workbench` with action `mergetool`.
        // Feature 027 contract Δ4: `background` serves only a `sync` fetch with `background: true`, and that fetch takes no `remote` run.
        let started_kind = started.and_then(Mutation::kind);
        let background = started == Some(Mutation::BackgroundFetch);
        let started_fits = match policy {
            EnvironmentPolicy::Remote => {
                clone || (started_kind == Some(StartedKind::Sync) && !background)
            }
            EnvironmentPolicy::Background => background,
            EnvironmentPolicy::Integrate => matches!(
                started_kind,
                Some(StartedKind::Sync | StartedKind::Workbench | StartedKind::ApplyFiles)
            ),
            EnvironmentPolicy::Mergetool => started == Some(Mutation::MergeTool),
            // Feature 023 plan.md D13: the start of an interactive rebase, and the `sync` steps that continue or end it.
            EnvironmentPolicy::Rebase => {
                started == Some(Mutation::InteractiveRebase)
                    || (started_kind == Some(StartedKind::Sync) && !background)
            }
            _ => true,
        };
        if !started_fits {
            return Err(INVALID);
        }
        let target = if kind == Kind::IgnorePreview {
            self.ignore_preview_target(&state, ids[1], shadow_id, shadow_repository, operation_id)?
        } else {
            self.target(&mut state, ids, kind, operation_id)?
        };
        // Feature 005 contract Δ6: the `ignorePreview` context admits only the fixed shadow arrays (plan.md D9, D14).
        if kind == Kind::IgnorePreview && !shadow::fits(&arguments, target.wsl.is_none()) {
            return Err(INVALID);
        }
        // `target` takes the ownership of a clone context. The run belongs to the owner, as the close prompt name does.
        let owned = |id: &str| {
            state
                .clones
                .get(operation_id)
                .is_some_and(|owned| owned.iter().any(|owned| owned == id))
        };
        if clone && !ids[0].is_some_and(owned) {
            return Err(INVALID);
        }
        if target
            .clone
            .as_ref()
            .is_some_and(|clone| clone.arguments != arguments)
        {
            return Err(INVALID);
        }
        if target
            .worktree
            .as_deref()
            .is_some_and(|path| !worktree_add_fits(&arguments, path))
        {
            return Err(INVALID);
        }
        if scripted && target.wsl.is_none() {
            return Err(INVALID);
        }
        if let Some(file) = &index_file {
            let named = file
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(CANDIDATE_PREFIX));
            let directory = target.git_directory.as_ref().map(|(path, _)| path.as_path());
            if !named || file.parent() != directory {
                return Err(INVALID);
            }
        }
        let now = Instant::now();
        if let Some(bootstrap_id) = &target.bootstrap_id {
            self.contexts.permits(bootstrap_id, &arguments, now)?;
        }
        // Feature 005 contract Δ6 (D9): the index of a shadow run, `<cwd>/.git/index` or `<cwd>/.git/exclude.index`.
        let shadow_index = match (kind, shadow_index) {
            (Kind::IgnorePreview, Some(frame::RunIgnorePreviewShadowIndex::Index)) => Some("index"),
            (Kind::IgnorePreview, Some(frame::RunIgnorePreviewShadowIndex::Exclude)) => {
                Some("exclude.index")
            }
            (Kind::IgnorePreview, None) => return Err(INVALID),
            _ => None,
        };
        // Contract §11 "Process launch": a WSL Git runs through the wrapper, and `-C` takes the Linux directory.
        let (wsl_command, full, mut environment) = match &target.wsl {
            Some((installation, directory)) => {
                let mut command = self.wsl_run_command(
                    &mut state,
                    operation_id,
                    installation,
                    directory,
                    policy,
                    index_file.as_deref(),
                    shadow_index,
                    &arguments,
                    &input,
                    script,
                    plan_id,
                )?;
                // A script run names its own repositories, so it needs no binding.
                if let (None, Some((_, PhysicalIdentity::Wsl(identity)))) =
                    (script, &target.git_directory)
                {
                    command = command.bind(directory, identity);
                }
                (Some(command), Vec::new(), Vec::new())
            }
            None => {
                let mut full = self.config.argument_prefix.clone();
                full.extend(arguments);
                let plan = plan_id
                    .map(|id| rebase_plan::folder(&self.config.launch_directory, id).ok_or(INVALID))
                    .transpose()?;
                // `git_env` fails only with `INVALID_REQUEST`. It keys its policies by the contract name.
                let mut environment = child_environment(
                    &policy.to_string(),
                    &self.config.base_environment,
                    index_file.as_deref(),
                    plan.as_deref(),
                )
                .map_err(|_| INVALID)?;
                // Feature 003 contract Δ6: only a `remote` run on a Windows context gets the PuTTY pair.
                if matches!(policy, EnvironmentPolicy::Remote) {
                    putty::add_pair(&mut environment, &self.sync_settings());
                }
                // `GIT_DIR=.git` names `<cwd>/.git`, so Git never finds a repository above the shadow folder.
                // Git `guess_repository_type`: `git init` makes a repository with a work tree only for `.git` or a value
                // that ends in `/.git`, so a `\.git` path would give a bare repository.
                if let Some(name) = shadow_index {
                    let index = target.current_dir.join(".git").join(name);
                    environment.push(("GIT_INDEX_FILE".into(), index.into_os_string()));
                    environment.push(("GIT_DIR".into(), ".git".into()));
                    // F15: Git for Windows caches the first `core.longpaths` value while it reads the system and global
                    // files, so `-c core.longpaths=true` cannot win over theirs. The shadow reads neither file.
                    let empty = target
                        .current_dir
                        .parent()
                        .ok_or(INVALID)?
                        .join(shadow::EMPTY_CONFIG);
                    environment.retain(|(name, _)| {
                        !crate::env_sanitize::name_is(name, "GIT_CONFIG_GLOBAL")
                            && !crate::env_sanitize::name_is(name, "GIT_CONFIG_SYSTEM")
                    });
                    environment.push(("GIT_CONFIG_GLOBAL".into(), empty.clone().into_os_string()));
                    environment.push(("GIT_CONFIG_SYSTEM".into(), empty.into_os_string()));
                }
                (None, full, environment)
            }
        };
        match &wsl_command {
            Some(command) => command_line(&command.program, &command.arguments),
            None => command_line(&target.program, &full),
        }
        .map_err(|_| INVALID)?;
        // Feature 004 contract Δ6: the admitted `worktree add` run consumes its binding.
        if let (Kind::WorktreeAdd, Some(bootstrap_id)) = (kind, ids[0]) {
            self.contexts.destroy(bootstrap_id);
        }

        // The start is a walk: the identity reads, the Job open, and the image open of the process start can wait (contract §6 "Walks").
        // An `input` chunk that comes before the start waits in the queue of the call.
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (chunks, queued) = mpsc::channel::<Vec<u8>>();
        let unacknowledged = Arc::new(AtomicUsize::new(0));
        let declared = match &input {
            RunInput::Streamed(declared) => Some(*declared),
            _ => None,
        };
        let streamed = declared.map(|declared| Streamed {
            chunks,
            declared,
            sent: 0,
            unacknowledged: Arc::clone(&unacknowledged),
        });
        let generation = self.current();
        let plan_id = plan_id.map(str::to_string);
        let wsl = wsl_command.is_some();
        let clone = target
            .clone
            .as_ref()
            .map(|clone| clone.bootstrap_id.clone());
        let (call, operation) = (call_id.to_string(), operation_id.to_string());
        let closer = Arc::clone(&me);
        let close_operation = operation.clone();
        self.spawn_walk(
            &mut state,
            Reply::Start,
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let refused = |code: Code| -> Finish {
                    let (me, call) = (Arc::clone(&me), call.clone());
                    Box::new(move || {
                        me.state().calls.remove(&call);
                        Some(reply::refused(&call, code))
                    })
                };
                if let Err(code) = me.revalidate(&target, now) {
                    return refused(code);
                }
                // Contract §6 "Repository binding": the ceiling keeps a Git that skips a damaged `.git` out of the repositories above.
                if let Some((_, PhysicalIdentity::Windows(identity))) = &target.git_directory {
                    let Some(holder) = git_holder(&target.current_dir, *identity) else {
                        return refused(Code::RepositoryUnavailable);
                    };
                    if let Some(above) = holder.parent() {
                        environment.push(("GIT_CEILING_DIRECTORIES".into(), above.into()));
                    }
                }
                let held = plan_id.as_deref().map(|id| {
                    let (git_directory, _) = target.git_directory.as_ref().ok_or(INVALID)?;
                    let launch = &me.config.launch_directory;
                    let program = target.wsl.is_none();
                    rebase_plan::hold(launch, id, git_directory, program, &stop.flag).ok_or(INVALID)
                });
                let plan = match held.transpose() {
                    Ok(plan) => plan,
                    Err(code) => return refused(code),
                };
                // A stop closes the Job and marks the call closed under the state lock, so no closed Job opens again.
                let opened = {
                    let state = me.state();
                    state.calls.get(&call).is_some_and(|call| !call.closed)
                        && !stop.flag.load(Ordering::SeqCst)
                        && me.jobs.open(&operation).is_ok()
                };
                if !opened {
                    return refused(OWNERSHIP);
                }
                let spawned = match (&target.wsl, &wsl_command) {
                    (Some((installation, _)), Some(command)) => {
                        let host = me.wsl_host(&operation);
                        // Contract §11 "Process ownership": a WSL mutation starts its anchor before its first Git process.
                        if changes {
                            let anchored = wsl::anchor_command(
                                installation,
                                &operation,
                                &me.config.base_environment,
                            )
                            .and_then(|anchor| host.anchor(&anchor).map_err(|_| OWNERSHIP));
                            if let Err(code) = anchored {
                                return refused(code);
                            }
                        }
                        host.start(command)
                    }
                    _ => {
                        let request = SpawnRequest {
                            program: &target.program,
                            arguments: &full,
                            environment: &environment,
                            current_dir: &target.current_dir,
                            wsl: false,
                            input: match &input {
                                RunInput::Closed => Input::Closed,
                                RunInput::Bytes(bytes) => Input::Bytes(bytes),
                                RunInput::Streamed(_) => Input::Stream,
                            },
                        };
                        me.jobs
                            .with_job(&operation, |job| spawn(&request, job))
                            .unwrap_or(Err(crate::spawn::SpawnError::OwnershipFailed))
                    }
                };
                let Ok(spawned) = spawned else {
                    return refused(OWNERSHIP);
                };
                let (process, pid) = (Arc::new(Owned(spawned.process)), spawned.pid);
                let (stdin, stdout, stderr) = (spawned.stdin, spawned.stdout, spawned.stderr);
                Box::new(move || {
                    // Contract §6: `stop` comes only after an `output` reply. So the call holds its process before the readers start.
                    if let Some(entry) = me.state().calls.get_mut(&call) {
                        entry.process = Some(Arc::clone(&process));
                    }
                    if let (true, Some(running)) = (difftool, me.running.get()) {
                        running.tool_started(&call);
                    }
                    let exited = Arc::new(Mutex::new(false));
                    if let (Some(declared), Some(stdin)) = (declared, stdin) {
                        Arc::clone(&me).write_input(
                            &call,
                            generation,
                            declared,
                            stdin,
                            Arc::clone(&exited),
                            queued,
                            unacknowledged,
                        );
                    }
                    let tracker = limits.stall.map(|stall| {
                        let sink = me.activity_sink(&call, &operation, generation);
                        let tracker = Tracker::new(stall, limits.inactivity, sink);
                        me.jobs.track(&operation, &tracker);
                        tracker
                    });
                    let run = Arc::new(Run {
                        call_id: call,
                        operation_id: operation,
                        generation,
                        pipes: [stdout, stderr],
                        state: Mutex::new(Drain::default()),
                        changed: Condvar::new(),
                        exited,
                        tracker,
                        wsl,
                        clone,
                    });
                    let readers = [0, 1].map(|stream| {
                        let (me, run) = (Arc::clone(&me), Arc::clone(&run));
                        std::thread::spawn(move || me.read_stream(&run, stream))
                    });
                    let wait = (limits.wait, limits.expiry);
                    std::thread::spawn(move || me.watch(&run, (process, pid), wait, readers, plan));
                    None
                })
            },
            move || {
                let mut state = closer.state();
                close_job_of(&closer.jobs, &mut state, &close_operation);
            },
        )?;
        state.calls.insert(
            call_id.to_string(),
            Call {
                operation_id: operation_id.to_string(),
                streamed,
                closed: false,
                process: None,
            },
        );
        Ok(())
    }

    /// Resolves the context IDs of a `run` or `identity` request (contract §6 "Context rules").
    /// `ids` holds `bootstrapId`, `gitInstallationId`, and `repositoryId`, each when its context kind carries it.
    fn target(
        &self,
        state: &mut State,
        [bootstrap_id, git_id, repository_id]: [Option<&str>; 3],
        kind: Kind,
        operation_id: &str,
    ) -> Result<Target, Code> {
        let now = Instant::now();
        let git = |state: &State| -> Result<Result<(PathBuf, Identity), wsl::Installation>, Code> {
            let id = git_id.ok_or(INVALID)?;
            Ok(match state.gits.get(id).ok_or(UNKNOWN)? {
                Git::Windows {
                    program, identity, ..
                } => Ok((program.clone(), *identity)),
                Git::Wsl(installation) => Err(installation.clone()),
            })
        };
        match kind {
            // Feature 005 contract Δ6: the `ignorePreview` context resolves through `ignore_preview_target`, never here.
            Kind::IgnorePreview => Err(INVALID),
            Kind::Bootstrap(context_kind) => {
                let bootstrap_id = bootstrap_id.ok_or(INVALID)?;
                let context = self.contexts.get(bootstrap_id, now)?;
                // Feature 003 contract Δ6: before its clone exits with status 0, a clone destination has no identity.
                if context.kind != context_kind
                    || matches!(context.identity, ContextIdentity::Pending { .. })
                {
                    return Err(UNKNOWN);
                }
                self.own(state, bootstrap_id, operation_id, now)?;
                let (program, git_identity, current_dir, wsl) = match context_kind {
                    ContextKind::Clone | ContextKind::WorktreeAdd => return Err(UNKNOWN),
                    ContextKind::GitProbe => (
                        context.path,
                        None,
                        self.config.launch_directory.clone(),
                        None,
                    ),
                    // gaps.md W1: a WSL context runs only the WSL Git of its bound GUID, and a Windows context only a Windows Git.
                    ContextKind::RepositoryDiscovery => match (git(state)?, context.identity) {
                        (Ok((program, identity)), ContextIdentity::Windows(_)) => {
                            (program, Some(identity), context.path, None)
                        }
                        (Err(installation), ContextIdentity::Wsl) => {
                            let bound = state.wsl_bound.get(bootstrap_id).ok_or(INVALID)?;
                            if bound.installation.guid != installation.guid {
                                return Err(INVALID);
                            }
                            let linux = wsl::linux_path(&context.path, &installation.distro)
                                .ok_or(INVALID)?;
                            (
                                wsl::wsl_program(),
                                None,
                                context.path,
                                Some((installation, linux)),
                            )
                        }
                        _ => return Err(INVALID),
                    },
                };
                Ok(Target {
                    program,
                    current_dir,
                    bootstrap_id: Some(bootstrap_id.to_string()),
                    git_identity,
                    git_directory: None,
                    wsl,
                    clone: None,
                    worktree: None,
                })
            }
            // Feature 003 contract Δ6: the fixed clone array ends with the destination in Git's form.
            // The cwd is the application-owned launch folder, or `/` in WSL.
            Kind::Clone => {
                let clone_id = bootstrap_id.ok_or(INVALID)?;
                let context = self.contexts.get(clone_id, now)?;
                if context.kind != ContextKind::Clone {
                    return Err(UNKNOWN);
                }
                self.own(state, clone_id, operation_id, now)?;
                let (Some(url), Some(peer)) = (context.url, context.peer) else {
                    return Err(INVALID);
                };
                let (program, git_identity, destination, wsl) = match git(state)? {
                    Ok(_) if file_facts::is_wsl_path(&context.path) => return Err(INVALID),
                    Ok((program, identity)) => {
                        let text = context.path.to_str().ok_or(INVALID)?.to_string();
                        (program, Some(identity), text, None)
                    }
                    Err(installation) => {
                        let linux =
                            wsl::linux_path(&context.path, &installation.distro).ok_or(INVALID)?;
                        let root = Some((installation, "/".to_string()));
                        (wsl::wsl_program(), None, linux, root)
                    }
                };
                let mut arguments: Vec<String> = CLONE_ARGUMENTS.map(String::from).to_vec();
                arguments.extend([url, destination]);
                Ok(Target {
                    program,
                    current_dir: self.config.launch_directory.clone(),
                    bootstrap_id: None,
                    git_identity,
                    git_directory: None,
                    wsl,
                    clone: Some(CloneTarget {
                        arguments,
                        bootstrap_id: peer,
                    }),
                    worktree: None,
                })
            }
            // Feature 004 contract Δ6: the fixed configuration arrays run in the application-owned launch folder.
            // Feature 006 contract Δ11: a WSL Git runs them at `/`, as a WSL clone does.
            // Inside a repository, Git gives a new lock file the mode of its `core.sharedRepository` (research R9).
            Kind::GlobalConfig => {
                let (program, git_identity, wsl) = match git(state)? {
                    Ok((program, identity)) => (program, Some(identity), None),
                    Err(installation) => (
                        wsl::wsl_program(),
                        None,
                        Some((installation, "/".to_string())),
                    ),
                };
                Ok(Target {
                    program,
                    current_dir: self.config.launch_directory.clone(),
                    bootstrap_id: None,
                    git_identity,
                    git_directory: None,
                    wsl,
                    clone: None,
                    worktree: None,
                })
            }
            // Feature 004 contract Δ6: the registered repository of the review, with the bound path in Git's form.
            // The review and the run are two operations, so no operation owns the context.
            Kind::WorktreeAdd => {
                let context = self.contexts.get(bootstrap_id.ok_or(INVALID)?, now)?;
                if context.kind != ContextKind::WorktreeAdd
                    || context.repository.as_deref() != repository_id
                {
                    return Err(UNKNOWN);
                }
                let mut target = self.target(
                    state,
                    [None, git_id, repository_id],
                    Kind::Registered,
                    operation_id,
                )?;
                let installation = target.wsl.as_ref().map(|(installation, _)| installation);
                target.worktree = Some(git_form(&context.path, installation)?);
                Ok(target)
            }
            Kind::Registered => {
                let found = git(state)?;
                let id = repository_id.ok_or(INVALID)?;
                let repository = state.repositories.get(id).ok_or(UNKNOWN)?;
                let (program, git_identity, wsl) = match found {
                    // Contract §11: a WSL repository never runs Git for Windows.
                    Ok(_) if file_facts::is_wsl_path(&repository.worktree_root) => {
                        return Err(INVALID);
                    }
                    Ok((program, identity)) => (program, Some(identity), None),
                    Err(installation) => {
                        let linux =
                            wsl::linux_path(&repository.worktree_root, &installation.distro)
                                .ok_or(INVALID)?;
                        (wsl::wsl_program(), None, Some((installation, linux)))
                    }
                };
                Ok(Target {
                    program,
                    current_dir: repository.worktree_root.clone(),
                    bootstrap_id: None,
                    git_identity,
                    git_directory: Some((
                        repository.git_directory.clone(),
                        repository.git_identity.clone(),
                    )),
                    wsl,
                    clone: None,
                    worktree: None,
                })
            }
        }
    }

    /// Feature 005 contract Δ6: the shadow target of an `ignorePreview` run (plan.md D9). The cwd is `<shadow>/s` or `<shadow>/c`.
    /// An unbound `shadowId`, or one of another operation, gives `UNKNOWN_TARGET`. A WSL shadow runs only the WSL Git of its distro.
    fn ignore_preview_target(
        &self,
        state: &State,
        git_id: Option<&str>,
        shadow_id: Option<&str>,
        repository: Option<frame::RunIgnorePreviewShadowRepository>,
        operation_id: &str,
    ) -> Result<Target, Code> {
        let git_id = git_id.ok_or(INVALID)?;
        let shadow_id = shadow_id.ok_or(INVALID)?;
        let sub = match repository.ok_or(INVALID)? {
            frame::RunIgnorePreviewShadowRepository::S => "s",
            frame::RunIgnorePreviewShadowRepository::C => "c",
        };
        let shadow = state
            .shadows
            .get(shadow_id)
            .filter(|shadow| shadow.operation_id == operation_id)
            .ok_or(UNKNOWN)?;
        let (program, git_identity, current_dir, wsl) =
            match (&shadow.folder, state.gits.get(git_id).ok_or(UNKNOWN)?) {
                (
                    ShadowFolder::Windows(folder),
                    Git::Windows {
                        program, identity, ..
                    },
                ) => (program.clone(), Some(*identity), folder.join(sub), None),
                // Contract §11 "Process launch": `wsl.exe` runs in the launch folder, and `-C` takes `/tmp/<shadow>/<s|c>`.
                (ShadowFolder::Wsl(bound, name), Git::Wsl(installation))
                    if bound == installation =>
                {
                    (
                        wsl::wsl_program(),
                        None,
                        self.config.launch_directory.clone(),
                        Some((installation.clone(), format!("/tmp/{name}/{sub}"))),
                    )
                }
                _ => return Err(INVALID),
            };
        Ok(Target {
            program,
            current_dir,
            bootstrap_id: None,
            git_identity,
            git_directory: None,
            wsl,
            clone: None,
            worktree: None,
        })
    }

    /// Reads the selected identities again before execution (contract §6 "Registration bootstrap").
    /// gaps.md W1: a WSL context gets no identity read before a run, because each read starts `wsl.exe`.
    /// `register` reads it again through the §11 identity probe.
    fn revalidate(&self, target: &Target, now: Instant) -> Result<(), Code> {
        if let (Some(bootstrap_id), None) = (&target.bootstrap_id, &target.wsl) {
            self.contexts.revalidate(bootstrap_id, now)?;
        }
        match target.git_identity {
            Some(identity) if read_identity(&target.program) != Ok(identity) => {
                Err(Code::GitChanged)
            }
            _ => Ok(()),
        }
    }

    /// Writes the chunks of `received` to the child stdin. `pending` counts the chunks without an `inputWritten` reply.
    #[allow(clippy::too_many_arguments)]
    fn write_input(
        self: Arc<Self>,
        call_id: &str,
        generation: u64,
        declared: u64,
        mut stdin: File,
        exited: Arc<Mutex<bool>>,
        received: mpsc::Receiver<Vec<u8>>,
        pending: Arc<AtomicUsize>,
    ) {
        let call_id = call_id.to_string();
        std::thread::spawn(move || {
            let mut written = 0u64;
            // The channel closes when the call exits, which drops the parent end of stdin.
            for chunk in received {
                if stdin.write_all(&chunk).is_err() {
                    return;
                }
                written += chunk.len() as u64;
                pending.fetch_sub(1, Ordering::SeqCst);
                // `exit` is the last reply of a `run` (contract §6 "Process replies").
                let exited = lock(&exited);
                if !*exited {
                    self.send(generation, reply::input_written(&call_id));
                }
                drop(exited);
                if written == declared {
                    return;
                }
            }
        });
    }

    /// Read without `frame::Input`: its base64 pattern check costs about 1 ms for each 64 KiB chunk on the frame reader.
    /// `dispatch` read `type`. So the three keys, the identifier rule, and the strict decode of `chunk` refuse each value outside `Input`.
    fn input(&self, request: &Value) -> Result<(), Code> {
        let fields = request
            .as_object()
            .filter(|fields| fields.len() == 3)
            .ok_or(INVALID)?;
        let data = fields.get("data").and_then(Value::as_str).ok_or(INVALID)?;
        let data = chunk(data, CHUNK_BYTES)?;
        let call_id = fields
            .get("callId")
            .and_then(Value::as_str)
            .filter(|id| is_identifier(id))
            .ok_or(INVALID)?;
        let mut state = self.state();
        // After `exit`, the shell drops each `input` of that call.
        let Some(call) = state.calls.get_mut(call_id) else {
            return Ok(());
        };
        // A call without `inputBytes` refuses the frame, and its Job stays open (contract §6 "Errors").
        let Some(streamed) = call.streamed.as_mut() else {
            return Err(INVALID);
        };
        if streamed.sent + data.len() as u64 <= streamed.declared {
            // Contract §6 "Streamed input": at most 8 chunks wait, and a refused frame keeps the Job open.
            if streamed.unacknowledged.load(Ordering::SeqCst) >= QUEUED_CHUNKS_PER_STREAM {
                return Err(INVALID);
            }
            streamed.sent += data.len() as u64;
            streamed.unacknowledged.fetch_add(1, Ordering::SeqCst);
            let _ = streamed.chunks.send(data);
            return Ok(());
        }
        // A chunk past `inputBytes` closes the operation Job. The `exit` then follows, also for a start that did not end.
        let operation_id = call.operation_id.clone();
        close_job_of(&self.jobs, &mut state, &operation_id);
        if let Some(walk) = state.walks.get(call_id) {
            let _ = walk.events.send(WalkEvent::Stop);
        }
        Ok(())
    }

    fn cancel(&self, request: &frame::Cancel) -> Result<(), Code> {
        let call_id = request.call_id.as_str();
        let mut state = self.state();
        // A cancel for an ended call is dropped. So is a cancel for a walk that only its reply ends (T314 D3).
        if let Some(operation_id) = state.calls.get(call_id).map(|c| c.operation_id.clone()) {
            close_job_of(&self.jobs, &mut state, &operation_id);
        }
        if let Some(walk) = state.walks.get(call_id).filter(|walk| walk.stoppable) {
            let _ = walk.events.send(WalkEvent::Stop);
        }
        if let Some(save) = state.saves.values().find(|save| save.open_call == call_id) {
            save.stop.store(true, Ordering::SeqCst);
        }
        Ok(())
    }

    /// Contract §6 `stop`: ends only the process of one `run` call. The operation Job stays open.
    /// The shell drops a stop for an ended call, for a `run` whose start did not end, and for a `wslProbe` call.
    fn stop(&self, request: &frame::Stop) -> Result<(), Code> {
        let mut state = self.state();
        let Some(call) = state.calls.get_mut(request.call_id.as_str()) else {
            return Ok(());
        };
        // `watch` reads `closed` under this lock after the handle signals.
        // An ended process gives `ERROR_ACCESS_DENIED` and keeps its exit code (Microsoft Learn `TerminateProcess`).
        // SAFETY: the call keeps the process handle open for the call.
        if let Some(process) = &call.process
            && unsafe { TerminateProcess(process.0, 1) }.is_ok()
        {
            call.closed = true;
        }
        Ok(())
    }

    fn identity(&self, request: &frame::IdentityGroup, call_id: &str) -> Result<(), Code> {
        use frame::IdentityGroup;
        let read_at = Instant::now();
        let (kind, ids, operation_id, paths) = match request {
            IdentityGroup::GitProbe {
                bootstrap_id,
                operation_id,
                paths,
                ..
            } => (
                Kind::Bootstrap(ContextKind::GitProbe),
                [Some(bootstrap_id.as_str()), None, None],
                operation_id.as_str(),
                paths.iter().map(|path| path.as_str()).collect::<Vec<_>>(),
            ),
            IdentityGroup::RepositoryDiscovery {
                bootstrap_id,
                git_installation_id,
                operation_id,
                paths,
                ..
            } => (
                Kind::Bootstrap(ContextKind::RepositoryDiscovery),
                [
                    Some(bootstrap_id.as_str()),
                    Some(git_installation_id.as_str()),
                    None,
                ],
                operation_id.as_str(),
                paths.iter().map(|path| path.as_str()).collect(),
            ),
            IdentityGroup::RegisteredOperation {
                git_installation_id,
                repository_id,
                operation_id,
                paths,
                ..
            } => (
                Kind::Registered,
                [
                    None,
                    Some(git_installation_id.as_str()),
                    Some(repository_id.as_str()),
                ],
                operation_id.as_str(),
                paths.iter().map(|path| path.as_str()).collect(),
            ),
        };
        // typify drops the array bounds.
        if !(1..=IDENTITY_PATHS).contains(&paths.len()) {
            return Err(INVALID);
        }
        let paths: Vec<PathBuf> = paths
            .into_iter()
            .map(native_path)
            .collect::<Result<_, _>>()?;
        let mut state = self.state();
        check_active(&state, operation_id)?;
        let target = self.target(&mut state, ids, kind, operation_id)?;
        if let Some((installation, _)) = target.wsl {
            let n = Self::next_unit(&mut state, operation_id);
            return self.wsl_identity(
                &mut state,
                &installation,
                operation_id,
                n,
                &paths,
                call_id,
                read_at,
            );
        }
        let call = call_id.to_string();
        self.spawn_walk(
            &mut state,
            Reply::Walk(reply::identity_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let stop = &stop.flag;
                let identities = paths
                    .iter()
                    .take_while(|_| !stop.load(Ordering::SeqCst))
                    .map_while(|path| identity_reply(path, stop))
                    .collect();
                reply_with(reply::identity(&call, identities))
            },
            || {},
        )
    }

    /// gaps.md W4 and W9: one identity probe for the request, as a walk. A path outside the distro gets the refusal alone.
    #[allow(clippy::too_many_arguments)]
    fn wsl_identity(
        &self,
        state: &mut State,
        installation: &wsl::Installation,
        operation_id: &str,
        n: u32,
        paths: &[PathBuf],
        call_id: &str,
        read_at: Instant,
    ) -> Result<(), Code> {
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let linux: Vec<String> = paths
            .iter()
            .map(|path| wsl::linux_path(path, &installation.distro).unwrap_or_default())
            .collect();
        let (installation, operation, call) = (
            installation.clone(),
            operation_id.to_string(),
            call_id.to_string(),
        );
        let deadline = self.walk_bound();
        self.spawn_walk(
            state,
            Reply::Walk(reply::identity_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let host = me.wsl_host(&operation);
                let identities = wsl::identities(
                    &*host,
                    &installation,
                    &operation,
                    n,
                    &linux,
                    &me.config.base_environment,
                    Some((stop.event.0, deadline)),
                )
                .into_iter()
                .map(|found| match found {
                    Ok(identity) => reply::identity_of(&PhysicalIdentity::Wsl(identity)),
                    Err(refusal) => reply::identity_refused(refusal.reason()),
                })
                .collect();
                reply_with(reply::identity(&call, identities))
            },
            || {},
        )
    }

    fn file_facts(&self, request: &frame::FileFacts, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let parsed = file_facts::parse(request)?;
        let mut state = self.state();
        check_active(&state, parsed.operation_id)?;
        // Feature 008 contract Δ6 (orchestrator decision 2026-10-31): a `detail` request or a revert marker may ask for a streamed digest.
        if parsed.read.stream && !parsed.read.detail && !reverting(&state, parsed.operation_id) {
            return Err(INVALID);
        }
        let id = request.repository_id.as_str();
        let ids = [None, Some(request.git_installation_id.as_str()), Some(id)];
        let target = self.target(&mut state, ids, Kind::Registered, parsed.operation_id)?;
        let repository = state.repositories.get(id).ok_or(UNKNOWN)?;
        let roots = [
            repository.worktree_root.clone(),
            repository.git_directory.clone(),
            repository.common_directory.clone(),
        ];
        if let Some((installation, _)) = target.wsl {
            let n = Self::next_unit(&mut state, parsed.operation_id);
            return self.wsl_file_facts(
                &mut state,
                &parsed,
                &installation,
                &roots,
                n,
                call_id,
                read_at,
            );
        }
        // A Windows Git never reads a WSL repository (contract §11 "Route"). The Windows shell refuses `index` and `content` (005 contract Δ6).
        if roots.iter().any(|root| file_facts::is_wsl_path(root))
            || parsed.index.is_some()
            || parsed.read.content
        {
            return Err(INVALID);
        }
        let (digest, read, files, call) = (
            parsed.digest,
            parsed.read,
            parsed.files,
            call_id.to_string(),
        );
        self.spawn_walk(
            &mut state,
            Reply::Walk(reply::file_facts_deadline),
            call_id,
            parsed.operation_id,
            read_at,
            move |stop| {
                // Contract Δ3 and Δ6: a streamed digest gets 1 s for each started 64 MiB after the walk deadline.
                let facts = file_facts::walk_read(
                    [&roots[0], &roots[1], &roots[2]],
                    digest,
                    read,
                    &files,
                    &stop.flag,
                    &|streamed| stop.extend(file_replace::size_rule(streamed)),
                );
                reply_with(reply::file_facts(&call, facts, None))
            },
            || {},
        )
    }

    /// The bound of the host wait of a WSL walk. The watchdog sets the stop Event at the walk deadline, and this bound lies one probe deadline later.
    /// So only a lost stop reaches it.
    fn walk_bound(&self) -> Duration {
        self.config.walk_deadline + Duration::from_millis(BOOTSTRAP_DEADLINE_MS)
    }

    /// Runs `work` on its own thread with a watchdog thread (contract §6 "Walks").
    /// Only the watchdog replies and runs the finish of `work`, so a walk gets one reply or none, and no finish runs after a stop.
    /// At the deadline, the watchdog runs `at_deadline` before the deadline reply. The caller holds `state` until it returns.
    #[allow(clippy::too_many_arguments)]
    fn spawn_walk(
        &self,
        state: &mut State,
        reply: Reply,
        call_id: &str,
        operation_id: &str,
        read_at: Instant,
        work: impl FnOnce(&WalkStop) -> Finish + Send + 'static,
        at_deadline: impl FnOnce() + Send + 'static,
    ) -> Result<(), Code> {
        if state.calls.contains_key(call_id) || state.walks.contains_key(call_id) {
            return Err(INVALID);
        }
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let stop = Arc::new(WalkStop::new().ok_or(OWNERSHIP)?);
        let (events, received) = mpsc::channel();
        state.walks.insert(
            call_id.to_string(),
            Walk {
                operation_id: operation_id.to_string(),
                events: events.clone(),
                stoppable: !matches!(reply, Reply::Frame(..)),
            },
        );
        let generation = self.current();

        self.walk_threads.fetch_add(1, Ordering::SeqCst);
        #[cfg(test)]
        self.unsent_walk_events.fetch_add(1, Ordering::SeqCst);
        let worker = {
            let (me, stop) = (Arc::clone(&me), Arc::clone(&stop));
            std::thread::Builder::new().spawn(move || {
                let mut end = WalkEnd {
                    me,
                    events,
                    reply: None,
                };
                end.reply = Some(work(&stop));
            })
        };
        let worker = match worker {
            Ok(worker) => Arc::new(worker),
            Err(_) => {
                self.walk_threads.fetch_sub(1, Ordering::SeqCst);
                #[cfg(test)]
                self.unsent_walk_events.fetch_sub(1, Ordering::SeqCst);
                state.walks.remove(call_id);
                return Err(OWNERSHIP);
            }
        };
        let (deadline, call) = (read_at + self.config.walk_deadline, call_id.to_string());
        self.watchdogs.fetch_add(1, Ordering::SeqCst);
        let watchdog = {
            let (worker, stop) = (Arc::clone(&worker), Arc::clone(&stop));
            std::thread::Builder::new().spawn(move || {
                // Dropped last, so the count falls after the reply.
                let _end = WatchdogEnd(Arc::clone(&me));
                // The walk can extend its deadline after the start, so a timeout reads the extension again.
                let event = loop {
                    let until = deadline + stop.extra();
                    match received.recv_timeout(until.saturating_duration_since(Instant::now())) {
                        Err(RecvTimeoutError::Timeout)
                            if Instant::now() < deadline + stop.extra() => {}
                        event => break event,
                    }
                };
                // `cancel`, `closeJob`, and a service exit send `Stop` under the state lock while `walks` holds the walk.
                // So after the removal, the queue holds each such `Stop`.
                let stopped = {
                    let mut state = me.state();
                    state.walks.remove(&call);
                    received
                        .try_iter()
                        .any(|event| matches!(event, WalkEvent::Stop))
                } || generation != me.current();
                let sent = match event {
                    _ if stopped => reply.stopped(&call),
                    Ok(WalkEvent::Done(finish)) => {
                        if let Some(sent) = finish() {
                            me.send_frame(generation, reply.frame(), sent);
                        }
                        return;
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        at_deadline();
                        Some(reply.deadline(&call))
                    }
                    Ok(WalkEvent::Stop) | Err(RecvTimeoutError::Disconnected) => {
                        reply.stopped(&call)
                    }
                };
                if matches!(reply, Reply::Start) {
                    me.state().calls.remove(&call);
                }
                stop_walk(&stop);
                if let Some(sent) = sent {
                    me.send_frame(generation, reply.frame(), sent);
                }
                cancel_io(&worker);
            })
        };
        if watchdog.is_err() {
            self.watchdogs.fetch_sub(1, Ordering::SeqCst);
            state.walks.remove(call_id);
            stop_walk(&stop);
            return Err(OWNERSHIP);
        }
        Ok(())
    }

    fn lingering_count(&self, request: &frame::LingeringCount, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let operation_id = request.operation_id.as_str();
        let common = native_path(&request.common_directory)?;
        check_active(&self.state(), operation_id)?;
        if !self.identity_read_needed(&common, |_| false) {
            self.send(self.current(), reply::lingering_count(call_id, 0));
            return Ok(());
        }
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (bound, call) = (self.walk_bound(), call_id.to_string());
        self.spawn_walk(
            &mut self.state(),
            Reply::Frame("process", reply::lingering_count_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let identity = me.read_identity_in(&common, Some(stop), bound);
                // An unreadable identity gives 0.
                Box::new(move || {
                    let count = identity.map_or(0, |tag| me.jobs.lingering_count(&tag));
                    Some(reply::lingering_count(&call, count))
                })
            },
            || {},
        )
    }

    fn register(&self, request: &frame::RegisterGroup, call_id: &str) -> Result<(), Code> {
        use frame::RegisterGroup;
        let read_at = Instant::now();
        // Each form holds these IDs in its own generated type.
        let (operation_id, bootstrap_id, git_id) = match request {
            RegisterGroup::Git {
                operation_id,
                bootstrap_id,
                git_installation_id,
                ..
            } => (
                operation_id.as_str(),
                bootstrap_id.as_str(),
                git_installation_id.as_str(),
            ),
            RegisterGroup::Repository {
                operation_id,
                bootstrap_id,
                git_installation_id,
                ..
            } => (
                operation_id.as_str(),
                bootstrap_id.as_str(),
                git_installation_id.as_str(),
            ),
            RegisterGroup::Wsl {
                operation_id,
                bootstrap_id,
                git_installation_id,
                ..
            } => (
                operation_id.as_str(),
                bootstrap_id.as_str(),
                git_installation_id.as_str(),
            ),
        };
        // The WSL form holds only `confirm` (contract §6 "WSL frames", §11 "Git per distro").
        if let RegisterGroup::Wsl { confirm, .. } = request {
            return self.register_wsl(operation_id, bootstrap_id, git_id, call_id, *confirm);
        }
        let now = Instant::now();
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let generation = self.current();
        let (bootstrap, git, call) = (
            bootstrap_id.to_string(),
            git_id.to_string(),
            call_id.to_string(),
        );
        let closer = Arc::clone(&self.contexts);
        let destroy = {
            let bootstrap = bootstrap.clone();
            move || closer.destroy(&bootstrap)
        };
        let revalidate = {
            let (contexts, bootstrap) = (Arc::clone(&self.contexts), bootstrap.clone());
            move || contexts.revalidate(&bootstrap, now)
        };
        let mut state = self.state();
        match request {
            RegisterGroup::Git {
                version,
                digest,
                confirm,
                ..
            } => {
                let confirm = *confirm;
                // Contract §6 "Context rules": a byte bound, which JSON Schema cannot hold.
                if version.len() > VERSION_BYTES
                    || !version.bytes().all(|b| (0x20..0x7f).contains(&b))
                {
                    return Err(INVALID);
                }
                if state.issued.contains(git_id) {
                    return Err(INVALID);
                }
                check_active(&state, operation_id)?;
                let context = self.contexts.get(bootstrap_id, now)?;
                if context.kind != ContextKind::GitProbe {
                    return Err(UNKNOWN);
                }
                // Only a startup context skips Use this Git (contract §6 "Startup contexts", FR-003).
                if !confirm && !context.startup {
                    return Err(INVALID);
                }
                self.own(&mut state, bootstrap_id, operation_id, now)?;
                let ContextIdentity::Windows(identity) = context.identity else {
                    return Err(INVALID);
                };
                let proposal = ConfirmedGit {
                    selected_path: context.selected,
                    executable_path: context.path,
                    version: version.to_string(),
                    digest: digest.to_string(),
                };
                // The identity read of the Git file is a walk (contract §6 "Walks").
                self.spawn_walk(
                    &mut state,
                    Reply::Frame("process", reply::register_deadline),
                    call_id,
                    operation_id,
                    read_at,
                    move |_| {
                        let revalidated = revalidate();
                        Box::new(move || {
                            let saved = (!confirm).then(|| proposal.clone());
                            let mut approved = false;
                            let reply =
                                me.bind(revalidated, &bootstrap, now, generation, &call, |state| {
                                    if confirm {
                                        me.confirm_git(proposal, identity, &git, &call, generation);
                                        return None;
                                    }
                                    if !state.issued.insert(git.clone()) {
                                        return Some(reply::refused(&call, INVALID));
                                    }
                                    let program = proposal.executable_path;
                                    let selected = proposal.selected_path;
                                    state.gits.insert(
                                        git,
                                        Git::Windows {
                                            program,
                                            identity,
                                            selected,
                                        },
                                    );
                                    approved = true;
                                    Some(reply::register(&call, RegisterResultResult::Approved))
                                });
                            if let (true, Some(saved), Some(save)) =
                                (approved, saved, me.startup_git.get())
                            {
                                save(saved);
                            }
                            reply
                        })
                    },
                    destroy,
                )
            }
            RegisterGroup::Repository {
                repository_id,
                worktree_root,
                git_directory,
                common_directory,
                ..
            } => {
                let repository_id = repository_id.as_str();
                let worktree_root = native_path(worktree_root)?;
                let git_directory = native_path(git_directory)?;
                let common_directory = native_path(common_directory)?;
                if state.issued.contains(repository_id) {
                    return Err(INVALID);
                }
                check_active(&state, operation_id)?;
                let context = self.contexts.get(bootstrap_id, now)?;
                if context.kind != ContextKind::RepositoryDiscovery {
                    return Err(UNKNOWN);
                }
                self.own(&mut state, bootstrap_id, operation_id, now)?;
                match (state.gits.get(git_id).ok_or(UNKNOWN)?, context.identity) {
                    (Git::Windows { .. }, ContextIdentity::Windows(_)) => {}
                    (Git::Wsl(installation), ContextIdentity::Wsl) => {
                        let installation = installation.clone();
                        drop(state);
                        return self.register_wsl_repository(
                            operation_id,
                            bootstrap_id,
                            repository_id,
                            &context.path,
                            &installation,
                            [worktree_root, git_directory, common_directory],
                            git_id,
                            call_id,
                            read_at,
                        );
                    }
                    _ => return Err(INVALID),
                }
                let repository_id = repository_id.to_string();
                // The identity reads of the context path and the Git directory are a walk (contract §6 "Walks").
                self.spawn_walk(
                    &mut state,
                    Reply::Frame("process", reply::register_deadline),
                    call_id,
                    operation_id,
                    read_at,
                    move |_| {
                        let revalidated = revalidate();
                        let found = native_identity(&git_directory);
                        Box::new(move || {
                            me.bind(revalidated, &bootstrap, now, generation, &call, |state| {
                                let Some(git_identity) = found else {
                                    return Some(reply::refused(
                                        &call,
                                        Code::RepositoryUnavailable,
                                    ));
                                };
                                if !state.issued.insert(repository_id.clone()) {
                                    return Some(reply::refused(&call, INVALID));
                                }
                                let repository = Repository {
                                    worktree_root,
                                    git_directory,
                                    git_identity,
                                    common_directory,
                                    git_installation_id: git,
                                };
                                state.repositories.insert(repository_id, repository);
                                Some(reply::register(&call, RegisterResultResult::Approved))
                            })
                        })
                    },
                    destroy,
                )
            }
            // The WSL form returned above.
            RegisterGroup::Wsl { .. } => Err(INVALID),
        }
    }

    /// The finish of a Windows `register` walk. Under the state lock, a current generation takes the context, then runs `bind`.
    /// A context that another frame took first gives `UNKNOWN_TARGET`, so one context binds once.
    fn bind(
        &self,
        revalidated: Result<(), Code>,
        bootstrap_id: &str,
        now: Instant,
        generation: u64,
        call_id: &str,
        bind: impl FnOnce(&mut State) -> Option<Value>,
    ) -> Option<Value> {
        if let Err(code) = revalidated {
            return Some(reply::refused(call_id, code));
        }
        let mut state = self.state();
        if generation != self.current() {
            return None;
        }
        if self.contexts.take(bootstrap_id, now).is_err() {
            return Some(reply::refused(call_id, UNKNOWN));
        }
        bind(&mut state)
    }

    /// Contract §6 `wslDistros` and §11 "Route": the context path, and for a WSL prefix the distro facts.
    /// The list calls run on their own thread in the operation Job, so the frame reader keeps running.
    fn wsl_distros(&self, request: &Value, call_id: &str) -> Result<(), Code> {
        let schema::wsl_request::WslRequest::WslDistros {
            operation_id,
            bootstrap_id,
            ..
        } = schema::wsl_request(request)?
        else {
            return Err(INVALID);
        };
        let (operation_id, bootstrap_id): (&str, &str) = (&operation_id, &bootstrap_id);
        let now = Instant::now();
        let path = {
            let mut state = self.state();
            check_active(&state, operation_id)?;
            let context = self.contexts.get(bootstrap_id, now)?;
            if context.kind != ContextKind::RepositoryDiscovery {
                return Err(UNKNOWN);
            }
            self.own(&mut state, bootstrap_id, operation_id, now)?;
            context.path
        };
        let generation = self.current();
        let text = path.to_str().ok_or(INVALID)?.to_string();
        if !file_facts::is_wsl_path(&path) {
            self.send(generation, reply::wsl_distros_path(call_id, &text));
            return Ok(());
        }
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let (operation_id, call_id) = (operation_id.to_string(), call_id.to_string());
        std::thread::spawn(move || {
            let host = me.wsl_host(&operation_id);
            let facts = wsl::distros(&*host, &me.config.base_environment);
            let saved = me.wsl_saved.get().map(|saved| saved()).unwrap_or_default();
            me.send(
                generation,
                wsl::distros_reply(&call_id, &text, facts, &saved),
            );
        });
        Ok(())
    }

    /// Contract §11 "Process launch": the wrapper command of one Git process of a WSL Git.
    /// Only a mutation passes the candidate index, as the Linux path of the checked file below the Git directory.
    #[allow(clippy::too_many_arguments)]
    fn wsl_run_command(
        &self,
        state: &mut State,
        operation_id: &str,
        installation: &wsl::Installation,
        directory: &str,
        policy: EnvironmentPolicy,
        index_file: Option<&Path>,
        shadow_index: Option<&str>,
        arguments: &[String],
        input: &RunInput,
        script: Option<frame::RunRegisteredScript>,
        plan_id: Option<&str>,
    ) -> Result<wsl::Command, Code> {
        let mode = match policy {
            EnvironmentPolicy::Probe => wsl::Mode::Probe,
            EnvironmentPolicy::Read => wsl::Mode::Read,
            EnvironmentPolicy::Mutation => wsl::Mode::Mutation,
            EnvironmentPolicy::Network => wsl::Mode::Network,
            EnvironmentPolicy::Search => wsl::Mode::Search,
            EnvironmentPolicy::Remote => wsl::Mode::Remote,
            EnvironmentPolicy::Integrate => wsl::Mode::Integrate,
            EnvironmentPolicy::Mergetool => wsl::Mode::Mergetool,
            EnvironmentPolicy::Difftool => wsl::Mode::Difftool,
            EnvironmentPolicy::Background => wsl::Mode::Background,
            EnvironmentPolicy::Rebase => wsl::Mode::Rebase,
        };
        let index = index_file
            .map(|file| wsl::linux_path(file, &installation.distro).ok_or(INVALID))
            .transpose()?;
        let unit = wsl::unit_name(operation_id, Self::next_unit(state, operation_id))?;
        let stdin = match input {
            RunInput::Closed => wsl::Stdin::Closed,
            RunInput::Bytes(bytes) => wsl::Stdin::Bytes(bytes.clone()),
            RunInput::Streamed(_) => wsl::Stdin::Open,
        };
        let base = &self.config.base_environment;
        match script {
            Some(frame::RunRegisteredScript::MatchingProbe) => {
                return wsl::matching_probe_command(installation, &unit, arguments, base, stdin);
            }
            Some(frame::RunRegisteredScript::SubmoduleWork) => {
                return wsl::submodule_work_command(installation, &unit, arguments, base, stdin);
            }
            Some(frame::RunRegisteredScript::GrepProbe) => {
                return wsl::grep_probe_command(installation, &unit, arguments, base, stdin);
            }
            None => {}
        }
        if let Some(plan_id) = plan_id {
            return wsl::rebase_command(
                installation,
                &unit,
                plan_id,
                directory,
                arguments,
                base,
                stdin,
            );
        }
        if let Some(index) = shadow_index {
            return wsl::shadow_command(
                installation,
                &unit,
                directory,
                index,
                arguments,
                base,
                stdin,
            );
        }
        wsl::git_command(
            installation,
            mode,
            &unit,
            index.as_deref(),
            directory,
            arguments,
            base,
            stdin,
        )
    }

    /// Contract §6 `wslProbe` (§11 "Git per distro", gaps.md W1): the bootstrap probe of a WSL context, with its Linux path.
    /// It answers as `run`: `output` frames, then `exit`. At exit status 0, the shell binds the facts that pass every §11 rule, once.
    fn wsl_probe(&self, request: &Value, call_id: &str) -> Result<(), Code> {
        let schema::wsl_request::WslRequest::WslProbe {
            operation_id,
            bootstrap_id,
            distro,
            limits,
            ..
        } = schema::wsl_request(request)?
        else {
            return Err(INVALID);
        };
        let (operation_id, bootstrap_id, distro): (&str, &str, &str) =
            (&operation_id, &bootstrap_id, &distro);
        let deadline = Duration::from_millis(limits.deadline_ms.get());
        let now = Instant::now();
        let mut state = self.state();
        if state.calls.contains_key(call_id) {
            return Err(INVALID);
        }
        check_active(&state, operation_id)?;
        let context = self.contexts.get(bootstrap_id, now)?;
        if context.kind != ContextKind::RepositoryDiscovery {
            return Err(UNKNOWN);
        }
        self.own(&mut state, bootstrap_id, operation_id, now)?;
        // gaps.md W1: a context binds once, because a rebind would defeat the revalidation at `register`.
        // Feature 003 contract Δ6: a clone destination binds its Git facts before the clone and its identity after exit 0.
        let identity = match (context.identity, state.wsl_bound.get(bootstrap_id)) {
            (ContextIdentity::Wsl, None) => true,
            (ContextIdentity::Pending { wsl: true }, None) => false,
            (ContextIdentity::Wsl, Some(bound))
                if context.peer.is_some() && bound.identity.is_none() =>
            {
                true
            }
            _ => return Err(INVALID),
        };
        if state.wsl_probing.contains(bootstrap_id) {
            return Err(INVALID);
        }
        let linux = wsl::linux_path(&context.path, distro).ok_or(INVALID)?;
        let host = self.wsl_host(operation_id);
        let guid = wsl::lookup(&host.keys(), distro)
            .map_err(|_| INVALID)?
            .guid
            .clone();
        let command = wsl::probe_command(distro, &linux, &self.config.base_environment);
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        state.calls.insert(
            call_id.to_string(),
            Call {
                operation_id: operation_id.to_string(),
                streamed: None,
                closed: false,
                process: None,
            },
        );
        state.wsl_probing.insert(bootstrap_id.to_string());
        drop(state);
        let generation = self.current();
        let (call_id, bootstrap_id, distro, operation_id) = (
            call_id.to_string(),
            bootstrap_id.to_string(),
            distro.to_string(),
            operation_id.to_string(),
        );
        std::thread::spawn(move || {
            let ended = host.run_until(&command, wsl::RETAINED_BYTES, deadline);
            let mut state = me.state();
            // A Job close after the start ended the probe, so its exit carries `exitCode` null and binds nothing.
            let closed = state.calls.remove(&call_id).is_some_and(|call| call.closed);
            let output = ended.output.filter(|_| !closed);
            let exit_code = output.as_ref().and_then(|out| out.exit_code);
            state.wsl_probing.remove(&bootstrap_id);
            if let (Some(0), Some(out)) = (exit_code, &output)
                && let Some(bound) = wsl::bind_probe(&distro, &guid, &out.stdout, identity)
            {
                match state.wsl_bound.entry(bootstrap_id) {
                    Entry::Vacant(entry) => {
                        entry.insert(bound);
                    }
                    // The destination identity binds only beside the Git facts of the first probe.
                    Entry::Occupied(mut entry) => {
                        let held = entry.get_mut();
                        let same = (&held.installation, &held.version, &held.git_identity)
                            == (&bound.installation, &bound.version, &bound.git_identity);
                        if held.identity.is_none() && same {
                            held.identity = bound.identity;
                        }
                    }
                }
            }
            drop(state);
            for chunk in output.iter().flat_map(|out| out.stdout.chunks(CHUNK_BYTES)) {
                let data = encode_base64(chunk);
                me.send(
                    generation,
                    reply::output(&call_id, OutputStream::Stdout, &data),
                );
            }
            // `ended.process` keeps the handle open until the count is read, so the ID cannot identify another process.
            let exited = ended.process.as_ref().map(|&(_, pid)| pid);
            let active = me.jobs.active_descendants(&operation_id, exited);
            let deadline = ended.deadline.then_some(ExitDeadline::Deadline);
            me.send(
                generation,
                reply::exit(&call_id, exit_code, active, deadline),
            );
        });
        Ok(())
    }

    /// Contract §6 `register` WSL form: the shell issues the ID only from the facts that `wslProbe` bound, after Use this Git.
    /// It then saves those facts for the distro GUID. The service never sends a Linux program path.
    /// Without `confirm`, the shell issues the ID only on a saved match in its own settings, and it saves nothing (§11 "Git per distro").
    fn register_wsl(
        &self,
        operation_id: &str,
        bootstrap_id: &str,
        git_id: &str,
        call_id: &str,
        confirm: bool,
    ) -> Result<(), Code> {
        let now = Instant::now();
        // The settings read takes the settings lock, so it runs before the state lock.
        let saved = if confirm {
            Vec::new()
        } else {
            self.wsl_saved
                .get()
                .map(|saved| saved())
                .unwrap_or_default()
        };
        let mut state = self.state();
        if state.issued.contains(git_id) {
            return Err(INVALID);
        }
        check_active(&state, operation_id)?;
        let context = self.contexts.get(bootstrap_id, now)?;
        if context.kind != ContextKind::RepositoryDiscovery {
            return Err(UNKNOWN);
        }
        self.own(&mut state, bootstrap_id, operation_id, now)?;
        let bound = state.wsl_bound.get(bootstrap_id).cloned().ok_or(INVALID)?;
        let generation = self.current();
        if !confirm {
            let probed = saved_wsl_git(&bound);
            if !saved.iter().any(|git| {
                (&git.guid, &git.git, &git.version, &git.identity)
                    == (&probed.guid, &probed.git, &probed.version, &probed.identity)
            }) {
                return Err(INVALID);
            }
            state.issued.insert(git_id.to_string());
            state
                .gits
                .insert(git_id.to_string(), Git::Wsl(bound.installation));
            drop(state);
            self.send(
                generation,
                reply::register(call_id, RegisterResultResult::Approved),
            );
            return Ok(());
        }
        drop(state);
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (git_id, call_id) = (git_id.to_string(), call_id.to_string());
        let bootstrap_id = bootstrap_id.to_string();
        // The confirmation runs on its own thread, so the frame reader keeps running.
        std::thread::spawn(move || {
            let installation = &bound.installation;
            let approved = me.wsl_confirmation.get().is_some_and(|confirm| {
                confirm(&installation.distro, &installation.git, &bound.version)
            });
            let mut result = RegisterResultResult::Declined;
            if approved {
                let mut state = me.state();
                if generation == me.current() && !state.issued.contains(&git_id) {
                    state.issued.insert(git_id.clone());
                    state.gits.insert(git_id, Git::Wsl(installation.clone()));
                    result = RegisterResultResult::Approved;
                }
            }
            if let (Some(store), RegisterResultResult::Approved) = (me.wsl_store.get(), result)
                && !store(saved_wsl_git(&bound))
            {
                me.state().wsl_unsaved.insert(bootstrap_id);
            }
            me.send(generation, reply::register(&call_id, result));
        });
        Ok(())
    }

    /// gaps.md W1: before the repository ID binds, the shell reads the context identity again with the §11 identity probe.
    /// A changed or failed read destroys the context. The three paths lie in the bound distro, and the Git has the bound GUID.
    #[allow(clippy::too_many_arguments)]
    fn register_wsl_repository(
        &self,
        operation_id: &str,
        bootstrap_id: &str,
        repository_id: &str,
        context_path: &Path,
        installation: &wsl::Installation,
        paths: [PathBuf; 3],
        git_id: &str,
        call_id: &str,
        read_at: Instant,
    ) -> Result<(), Code> {
        let mut state = self.state();
        let bound = state.wsl_bound.get(bootstrap_id).cloned().ok_or(INVALID)?;
        let linux = |path: &Path| wsl::linux_path(path, &bound.installation.distro).ok_or(INVALID);
        for path in &paths {
            linux(path)?;
        }
        if bound.installation.guid != installation.guid {
            return Err(INVALID);
        }
        let probed = [linux(context_path)?, linux(&paths[1])?];
        let n = Self::next_unit(&mut state, operation_id);
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let closer = Arc::clone(&me);
        let (generation, deadline) = (self.current(), self.walk_bound());
        let installation = installation.clone();
        let (operation, bootstrap, repository_id, git, call) = (
            operation_id.to_string(),
            bootstrap_id.to_string(),
            repository_id.to_string(),
            git_id.to_string(),
            call_id.to_string(),
        );
        let destroyed = bootstrap.clone();
        // The reread is a walk (contract §6 "Walks"). Only a current generation binds (T314).
        self.spawn_walk(
            &mut state,
            Reply::Frame("process", reply::register_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let host = me.wsl_host(&operation);
                let found = wsl::identities(
                    &*host,
                    &installation,
                    &operation,
                    n,
                    &probed,
                    &me.config.base_environment,
                    Some((stop.event.0, deadline)),
                );
                let [worktree_root, git_directory, common_directory] = paths;
                let repository = match (<[_; 2]>::try_from(found), &bound.identity) {
                    (Ok([Ok(context), Ok(git_identity)]), Some(bound)) if context == *bound => {
                        Some(Repository {
                            worktree_root,
                            git_directory,
                            git_identity: PhysicalIdentity::Wsl(git_identity),
                            common_directory,
                            git_installation_id: git,
                        })
                    }
                    _ => None,
                };
                Box::new(move || {
                    me.bind_wsl(
                        generation,
                        &bootstrap,
                        &repository_id,
                        repository,
                        &call,
                    )
                })
            },
            move || {
                closer.contexts.destroy(&destroyed);
                closer.state().wsl_bound.remove(&destroyed);
            },
        )
    }

    /// The finish of the WSL reread. Under the state lock, only a current generation binds, and the context serves one bind.
    /// A changed or failed read, or a context that is gone, gives `UNKNOWN_TARGET` (gaps.md W1).
    fn bind_wsl(
        &self,
        generation: u64,
        bootstrap_id: &str,
        repository_id: &str,
        repository: Option<Repository>,
        call_id: &str,
    ) -> Option<Value> {
        let mut state = self.state();
        if generation != self.current() {
            return None;
        }
        let live = self.contexts.take(bootstrap_id, Instant::now()).is_ok();
        state.wsl_bound.remove(bootstrap_id);
        let (Some(repository), true) = (repository, live) else {
            return Some(reply::refused(call_id, UNKNOWN));
        };
        if !state.issued.insert(repository_id.to_string()) {
            return Some(reply::refused(call_id, UNKNOWN));
        }
        state
            .repositories
            .insert(repository_id.to_string(), repository);
        Some(reply::register(call_id, RegisterResultResult::Approved))
    }

    /// gaps.md W3: the Perl probe of a WSL repository, on its own thread, in the Job of the request operation.
    #[allow(clippy::too_many_arguments)]
    fn wsl_file_facts(
        &self,
        state: &mut State,
        parsed: &file_facts::Request,
        installation: &wsl::Installation,
        roots: &[PathBuf; 3],
        n: u32,
        call_id: &str,
        read_at: Instant,
    ) -> Result<(), Code> {
        let linux: Vec<String> = roots
            .iter()
            .map(|root| wsl::linux_path(root, &installation.distro))
            .collect::<Option<_>>()
            .ok_or(INVALID)?;
        let roots: [String; 3] = linux.try_into().map_err(|_| INVALID)?;
        let unit = wsl::unit_name(parsed.operation_id, n)?;
        let entries: Vec<wsl::FactEntry> = parsed
            .files
            .iter()
            .map(|(root, path)| wsl::FactEntry {
                root: *root,
                path: path.iter().map(|component| component.to_string()).collect(),
            })
            .collect();
        let base = &self.config.base_environment;
        // Feature 008 contract Δ3 and Δ6: a stream first reads the sizes without a digest. They set the size-rule deadline of the digest pass.
        let sizes = parsed.read.stream.then(|| {
            let read = file_facts::Read::default();
            wsl::file_facts_command(
                installation,
                &unit,
                false,
                read,
                &roots,
                &entries,
                None,
                base,
            )
        });
        let unit = match sizes {
            Some(_) => wsl::unit_name(
                parsed.operation_id,
                Self::next_unit(state, parsed.operation_id),
            )?,
            None => unit,
        };
        let command = wsl::file_facts_command(
            installation,
            &unit,
            parsed.digest,
            parsed.read,
            &roots,
            &entries,
            parsed.index,
            base,
        );
        for command in sizes.iter().chain([&command]) {
            command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        }
        self.jobs.open(parsed.operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (operation, call, digest, read) = (
            parsed.operation_id.to_string(),
            call_id.to_string(),
            parsed.digest,
            parsed.read,
        );
        let index = parsed.index.map(|shared| shared.is_some());
        let bound = self.walk_bound();
        self.spawn_walk(
            state,
            Reply::Walk(reply::file_facts_deadline),
            call_id,
            parsed.operation_id,
            read_at,
            move |stop| {
                let host = me.wsl_host(&operation);
                let mut deadline = bound;
                if let Some(sizes) = &sizes {
                    let ended =
                        host.run_walk(sizes, wsl::FACTS_OUTPUT_BYTES + 2, bound, stop.event.0);
                    let none = file_facts::Read::default();
                    // A size pass without a full reply leaves the size rule unknown, so no digest pass starts.
                    // The read then ends with the items of a failed probe (gaps.md W3).
                    let Some((facts, _)) =
                        wsl::parse_file_facts(ended.output, &entries, false, none, None)
                    else {
                        let (facts, index) =
                            wsl::file_facts_reply(None, &entries, digest, read, index);
                        return reply_with(reply::file_facts(&call, facts, index));
                    };
                    let total = facts.iter().fold(0u64, |sum, fact| match fact {
                        FactItem::File { size, .. } => {
                            sum.saturating_add(u64::try_from(*size).unwrap_or(0))
                        }
                        _ => sum,
                    });
                    let extra = file_replace::size_rule(total);
                    stop.extend(extra);
                    deadline += extra;
                }
                // The start byte comes before the cap. One byte above the cap shows output past it.
                let ended = host.run_walk(
                    &command,
                    wsl::FACTS_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                let (facts, index) =
                    wsl::file_facts_reply(ended.output, &entries, digest, read, index);
                reply_with(reply::file_facts(&call, facts, index))
            },
            || {},
        )
    }

    /// Contract §6 "WSL file work": the fields, the target, then the Perl text of the request on its walk thread.
    fn wsl_files(
        &self,
        value: &Value,
        request: &frame::WslFilesGroup,
        call_id: &str,
    ) -> Result<(), Code> {
        let read_at = Instant::now();
        let (ids, files) = file_facts::wsl_files_request(value, request)?;
        let [operation_id, git, repository] = ids;
        let mut state = self.state();
        check_active(&state, operation_id)?;
        let target = self.target(
            &mut state,
            [None, Some(git), Some(repository)],
            Kind::Registered,
            operation_id,
        )?;
        let repository = state.repositories.get(repository).ok_or(UNKNOWN)?;
        // Only a WSL repository takes `wslFiles`.
        let Some((installation, _)) = target.wsl else {
            return Err(INVALID);
        };
        let roots: [String; 3] = [
            &repository.worktree_root,
            &repository.git_directory,
            &repository.common_directory,
        ]
        .map(|root| wsl::linux_path(root, &installation.distro).unwrap_or_default());
        if roots.iter().any(String::is_empty) {
            return Err(INVALID);
        }
        let n = Self::next_unit(&mut state, operation_id);
        let unit = wsl::unit_name(operation_id, n)?;
        let command = wsl::wsl_files_command(
            &installation,
            &unit,
            &roots,
            &files,
            &self.config.base_environment,
        );
        command_line(&command.program, &command.arguments).map_err(|_| INVALID)?;
        self.jobs.open(operation_id).map_err(|_| OWNERSHIP)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let (operation, call) = (operation_id.to_string(), call_id.to_string());
        let deadline = self.walk_bound();
        self.spawn_walk(
            &mut state,
            Reply::Walk(reply::wsl_files_deadline),
            call_id,
            operation_id,
            read_at,
            move |stop| {
                let host = me.wsl_host(&operation);
                // The start byte comes before the cap. One byte above the cap shows output past it.
                let ended = host.run_walk(
                    &command,
                    wsl::WSL_FILES_OUTPUT_BYTES + 2,
                    deadline,
                    stop.event.0,
                );
                reply_with(reply::wsl_files(
                    &call,
                    wsl::wsl_files_reply(ended.output, &files),
                ))
            },
            || {},
        )
    }

    /// Replaces a `gitProbe` context with one for `<exec-path>\git.exe` (contract §6 "Channel frames" `resolveGit`).
    fn resolve_git(&self, request: &frame::ResolveGit, call_id: &str) -> Result<(), Code> {
        let read_at = Instant::now();
        let operation_id = request.operation_id.as_str();
        let bootstrap_id = request.bootstrap_id.as_str();
        let resolved = native_path(&request.executable_path)?;
        let named = resolved
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("git.exe"));
        if !named {
            return Err(INVALID);
        }
        let now = Instant::now();
        let mut state = self.state();
        check_active(&state, operation_id)?;
        let context = self.contexts.get(bootstrap_id, now)?;
        if context.kind != ContextKind::GitProbe {
            return Err(UNKNOWN);
        }
        self.own(&mut state, bootstrap_id, operation_id, now)?;
        let me = self.me.upgrade().ok_or(OWNERSHIP)?;
        let generation = self.current();
        let (bootstrap, operation, call) = (
            bootstrap_id.to_string(),
            operation_id.to_string(),
            call_id.to_string(),
        );
        // The file check and the identity read open the file, so they are a walk (contract §6 "Walks").
        // A deadline keeps the first context and binds no new context.
        self.spawn_walk(
            &mut state,
            Reply::Frame("process", reply::resolve_git_deadline),
            call_id,
            operation_id,
            read_at,
            move |_| {
                let identity = std::fs::metadata(&resolved)
                    .is_ok_and(|file| file.is_file())
                    .then(|| read_identity(&resolved).ok())
                    .flatten();
                Box::new(move || {
                    let moved = Moved {
                        bootstrap_id: &bootstrap,
                        operation_id: &operation,
                        resolved: &resolved,
                        now,
                    };
                    me.resolve_finish(generation, &moved, identity, &call)
                })
            },
            || {},
        )
    }

    /// The finish of a `resolveGit` walk. Under the state lock, a current generation takes the first context once.
    /// It then binds the new context to the resolved file. A context that another frame took gives `UNKNOWN_TARGET`.
    fn resolve_finish(
        &self,
        generation: u64,
        moved: &Moved,
        identity: Option<Identity>,
        call_id: &str,
    ) -> Option<Value> {
        let Some(identity) = identity else {
            return Some(reply::refused(call_id, INVALID));
        };
        let mut state = self.state();
        if generation != self.current() {
            return None;
        }
        let Ok(first) = self.contexts.take(moved.bootstrap_id, moved.now) else {
            return Some(reply::refused(call_id, UNKNOWN));
        };
        let id = self
            .contexts
            .create_moved(&first, moved.resolved, identity, moved.now);
        if let Err(code) = self.own(&mut state, &id, moved.operation_id, moved.now) {
            return Some(reply::refused(call_id, code));
        }
        Some(reply::resolve_git(call_id, &id))
    }

    /// Shows the Git selection confirmation on its own thread, so the frame reader keeps running.
    /// Only Use this Git binds the ID. A reply after a service exit is dropped and binds nothing.
    fn confirm_git(
        &self,
        proposal: ConfirmedGit,
        identity: Identity,
        git_id: &str,
        call_id: &str,
        generation: u64,
    ) {
        let Some(me) = self.me.upgrade() else {
            return;
        };
        // A walk of an older session shows no dialog.
        if generation != self.current() {
            return;
        }
        let (git_id, call_id) = (git_id.to_string(), call_id.to_string());
        std::thread::spawn(move || {
            let mut registered =
                me.git_confirmation
                    .get()
                    .map_or(Registered::Declined, |confirm| {
                        confirm(
                            &proposal.selected_path,
                            &proposal.executable_path,
                            &proposal.version,
                        )
                    });
            if registered == Registered::Approved {
                let mut state = me.state();
                if generation != me.current() || state.issued.contains(&git_id) {
                    registered = Registered::Declined;
                } else {
                    state.issued.insert(git_id.clone());
                    let program = proposal.executable_path.clone();
                    let selected = proposal.selected_path.clone();
                    state.confirmed.insert(git_id.clone(), proposal);
                    state.gits.insert(
                        git_id,
                        Git::Windows {
                            program,
                            identity,
                            selected,
                        },
                    );
                }
            }
            me.send(generation, registered.reply(&call_id));
        });
    }

    fn release(&self, request: &frame::ReleaseGroup) -> Result<(), Code> {
        let mut state = self.state();
        match request {
            frame::ReleaseGroup::RepositoryFrame { repository_id, .. } => {
                state.repositories.remove(repository_id.as_str());
                self.contexts.release_repository(repository_id);
            }
            frame::ReleaseGroup::GitFrame {
                git_installation_id,
                ..
            } => {
                state.gits.remove(git_installation_id.as_str());
            }
        }
        Ok(())
    }

    fn close_job(&self, request: &frame::CloseJob) -> Result<(), Code> {
        let operation_id = request.operation_id.as_str();
        let mut state = self.state();
        close_job_of(&self.jobs, &mut state, operation_id);
        for walk in state.walks.values() {
            if walk.operation_id == operation_id && walk.stoppable {
                let _ = walk.events.send(WalkEvent::Stop);
            }
        }
        deactivate(&mut state, operation_id);
        // Feature 013 contract Δ4: the worker of a Save as action removes what it created.
        if let Some(save) = state.saves.remove(operation_id) {
            save.stop.store(true, Ordering::SeqCst);
        }
        // Feature 005 contract Δ6: a preview operation's shadow folder goes when the operation ends.
        let shadows = take_shadows_of(&mut state, operation_id);
        // Feature 003 contract Δ6: the end of a clone operation releases its contexts and its close prompt name.
        if let Some(ids) = state.clones.remove(operation_id) {
            for id in &ids {
                self.contexts.destroy(id);
                state.wsl_bound.remove(id);
            }
            if let Some(running) = self.running.get() {
                running.ended(operation_id);
            }
        }
        drop(state);
        self.remove_shadows(shadows);
        Ok(())
    }

    /// Feature 005 contract Δ6: removes shadow folders on their own threads, so the state lock never waits on a file system.
    fn remove_shadows(&self, folders: Vec<ShadowFolder>) {
        let mut windows = Vec::new();
        for folder in folders {
            match folder {
                ShadowFolder::Windows(path) => windows.push(path),
                ShadowFolder::Wsl(installation, name) => self.remove_wsl_shadow(installation, name),
            }
        }
        if !windows.is_empty() {
            std::thread::spawn(move || windows.iter().for_each(|path| shadow::remove(path)));
        }
    }

    /// Reads one pipe. Every read runs under the drain lock, so the completion signal sees an exact pipe count.
    /// An empty pipe blocks the reader in `wait_for_data` outside the lock.
    fn read_stream(&self, run: &Run, stream: usize) {
        #[cfg(test)]
        lock(&self.readers).push((run.call_id.clone(), stream, std::thread::current().id()));
        let pipe = &run.pipes[stream];
        let mut buffer = vec![0u8; CHUNK_BYTES];
        // The chunks that this stream read and did not yet write to the service.
        let mut queued = 0;
        let mut drain = lock(&run.state);
        while let Some(available) = peek(pipe) {
            if drain.exited && drain.budget[stream].is_none() {
                drain.budget[stream] = Some(available as u64);
            }
            let limit = match drain.budget[stream] {
                Some(0) => break,
                Some(budget) => budget.min(CHUNK_BYTES as u64) as usize,
                None => CHUNK_BYTES,
            };
            if available == 0 {
                #[cfg(test)]
                lock(&self.empty_waits).push((run.call_id.clone(), stream));
                drain.waiting[stream] = true;
                drop(drain);
                wait_for_data(pipe);
                drain = lock(&run.state);
                drain.waiting[stream] = false;
                continue;
            }
            // The pipe holds `available` bytes, so this read does not block.
            let Ok(read) = (&*pipe).read(&mut buffer[..available.min(limit)]) else {
                break;
            };
            if read == 0 {
                break;
            }
            if let Some(budget) = &mut drain.budget[stream] {
                *budget -= read as u64;
            }
            let mut data = &buffer[..read];
            // Contract §11 "Process launch": the service never gets the start byte.
            if run.wsl && stream == 0 && drain.first.is_none() {
                drain.first = Some(data[0]);
                if matches!(data[0], wsl::STARTED | wsl::UNBOUND) {
                    data = &data[1..];
                }
            }
            drop(drain);
            if !data.is_empty() {
                // A stream holds one chunk at a time, and its pipe waits while the frame write runs.
                queued += 1;
                self.peak.fetch_max(queued, Ordering::SeqCst);
                self.send(
                    run.generation,
                    reply::output(&run.call_id, STREAMS[stream], &encode_base64(data)),
                );
                if let Some(tracker) = &run.tracker {
                    tracker.output();
                }
                queued -= 1;
            }
            drain = lock(&run.state);
        }
        drain.done[stream] = true;
        run.changed.notify_all();
        drop(drain);
        // The discard sink: later bytes count toward no cap, and the shell never forwards them.
        while matches!((&*pipe).read(&mut buffer), Ok(read) if read > 0) {}
    }

    /// The `activity` replies of one call. An expired inactivity limit closes the Job (contract §12 "Deadlines and Cancel").
    fn activity_sink(
        &self,
        call_id: &str,
        operation_id: &str,
        generation: u64,
    ) -> impl Fn(Event) + Send + Sync + 'static {
        let (me, call) = (self.me.clone(), call_id.to_string());
        let operation = operation_id.to_string();
        move |event| {
            let Some(me) = me.upgrade() else {
                return;
            };
            let state = match event {
                Event::Stalled => ActivityState::Stalled,
                Event::Active => ActivityState::Active,
                Event::Inactivity => {
                    close_job_of(&me.jobs, &mut me.state(), &operation);
                    return;
                }
            };
            me.send(generation, reply::activity(&call, state));
        }
    }

    /// Ends the run at its process handle signal, never at pipe end-of-file (contract §6 "Completion signal").
    /// `limit` is the deadline, or the ceiling of a `network` request. `reason` names it in the exit reply.
    /// `readers` are the `read_stream` threads of stdout and stderr. `plan` stays held until the exit reply.
    fn watch(
        &self,
        run: &Run,
        (process, pid): (Arc<Owned>, u32),
        (limit, reason): (Duration, ExitDeadline),
        readers: [JoinHandle<()>; 2],
        plan: Option<rebase_plan::Held>,
    ) {
        let mut expired = None;
        if !wait(process.0, limit) {
            expired = Some(reason);
            close_job_of(&self.jobs, &mut self.state(), &run.operation_id);
            wait(process.0, CLOSE_WAIT);
        }
        let closed = self
            .state()
            .calls
            .get(&run.call_id)
            .is_some_and(|call| call.closed);
        // `process` stays open until the count is read, so `pid` cannot identify another process.
        let active = self.jobs.active_descendants(&run.operation_id, Some(pid));
        let mut code = 0u32;
        // SAFETY: `process` owns the open process handle, and `code` is a live local.
        let read = unsafe { GetExitCodeProcess(process.0, &mut code) }.is_ok();
        let exit_code = (!closed && read).then_some(code);
        drop(process);

        let mut drain = lock(&run.state);
        drain.exited = true;
        for stream in 0..2 {
            if !drain.done[stream] && !drain.waiting[stream] {
                drain.budget[stream] = Some(peek(&run.pipes[stream]).unwrap_or(0) as u64);
            }
        }
        while !drain.done.iter().all(|&done| done) {
            let mut period = Duration::from_secs(1);
            for (stream, reader) in readers.iter().enumerate() {
                if drain.waiting[stream] {
                    // A descendant can hold the empty pipe open, so only the cancel ends that wait.
                    // SAFETY: `reader` keeps the thread handle open. A thread outside I/O gives `ERROR_NOT_FOUND`.
                    let _ = unsafe { CancelSynchronousIo(HANDLE(reader.as_raw_handle())) };
                    // A cancel before the reader enters `ReadFile` is lost, so it repeats.
                    period = POLL;
                }
            }
            drain = run
                .changed
                .wait_timeout(drain, period)
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .0;
        }
        let started = drain.first == Some(wsl::STARTED);
        let unbound = drain.first == Some(wsl::UNBOUND);
        drop(drain);

        if let Some(tracker) = &run.tracker {
            self.jobs.untrack(&run.operation_id, tracker);
            if expired.is_none() && tracker.expired() {
                expired = Some(ExitDeadline::Inactivity);
            }
        }
        // Removing the call drops its input channel, so later `input`, `cancel`, and `stop` frames are dropped.
        self.state().calls.remove(&run.call_id);
        if let Some(running) = self.running.get() {
            running.tool_exited(&run.call_id);
        }
        *lock(&run.exited) = true;
        // Contract §11 "Process launch": a WSL process that ended by itself without the start byte did not start in its scope.
        let reply = if run.wsl && !started && exit_code.is_some() && expired.is_none() {
            let code = if unbound {
                Code::RepositoryUnavailable
            } else {
                OWNERSHIP
            };
            reply::refused(&run.call_id, code)
        } else {
            reply::exit(&run.call_id, exit_code, active, expired)
        };
        // Feature 003 contract Δ6: the destination identity binds only after exit status 0, before the exit reply.
        if let (Some(bootstrap_id), Some(0), None) = (&run.clone, exit_code, expired)
            && (!run.wsl || started)
        {
            self.contexts.bind_clone(bootstrap_id);
        }
        // The service removes the plan folder after the exit reply.
        drop(plan);
        self.send(run.generation, reply);
    }
}

/// An owned process handle. Drop closes it.
pub(crate) struct Owned(pub(crate) HANDLE);

// SAFETY: a process handle is a kernel handle that any thread can use. `Owned` is its only owner.
unsafe impl Send for Owned {}
unsafe impl Sync for Owned {}

impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: `Owned` owns the handle and closes it once.
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

/// The finish of a walk that only replies.
fn reply_with(reply: Value) -> Finish {
    Box::new(move || Some(reply))
}

/// Sets the stop flag and the stop Event of a walk (contract §6 "Walks"). `cancel_io` then ends its synchronous I/O.
/// The Event ends the `wsl.exe` of a WSL walk, so the stop never closes the operation Job.
fn stop_walk(stop: &WalkStop) {
    stop.flag.store(true, Ordering::SeqCst);
    // SAFETY: `stop` keeps the Event open for the call.
    let _ = unsafe { SetEvent(stop.event.0) };
}

/// Calls `CancelSynchronousIo` on a stopped walk thread until it ends, for at most `CLOSE_WAIT`.
/// A process start makes several opens, and each one can wait on an oplock break (research U3).
/// A cancel that comes before a driver queues its I/O can also leave the I/O waiting.
/// One call can itself wait while the I/O is not cancelable, as one wait of `CreateProcessW` on an oplock break (research U3).
/// Only the watchdog waits then: it holds no lock, its reply went out, and nothing joins it.
fn cancel_io(worker: &JoinHandle<()>) {
    let until = Instant::now() + CLOSE_WAIT;
    while !worker.is_finished() && Instant::now() < until {
        // SAFETY: `worker` keeps the thread handle open for the call. A thread outside I/O gives `ERROR_NOT_FOUND`.
        let _ = unsafe { CancelSynchronousIo(HANDLE(worker.as_raw_handle())) };
        std::thread::sleep(POLL);
    }
}

/// True when the handle signals within `timeout`.
pub(crate) fn wait(process: HANDLE, timeout: Duration) -> bool {
    let ms = u32::try_from(timeout.as_millis()).unwrap_or(u32::MAX - 1);
    // SAFETY: the caller keeps the process handle open for the call.
    unsafe { WaitForSingleObject(process, ms) == WAIT_OBJECT_0 }
}

/// The bytes that the pipe holds. `None` at end-of-file or on a failed call.
fn peek(pipe: &File) -> Option<usize> {
    let mut available = 0u32;
    // SAFETY: `pipe` keeps the handle open, and `available` is a live local.
    unsafe {
        PeekNamedPipe(
            HANDLE(pipe.as_raw_handle()),
            None,
            0,
            None,
            Some(&raw mut available),
            None,
        )
    }
    .ok()?;
    Some(available as usize)
}

/// Blocks until the pipe holds a byte or reaches end-of-file, or until `CancelSynchronousIo` ends the read.
/// A zero-byte `ReadFile` on a synchronous pipe takes no byte (libuv `uv_pipe_zero_readfile_thread_proc`).
fn wait_for_data(pipe: &File) {
    let (mut byte, mut read) = ([0u8; 1], 0u32);
    // SAFETY: `pipe` keeps the handle open. The buffer is empty, and `read` is a live local.
    let _ = unsafe {
        ReadFile(
            HANDLE(pipe.as_raw_handle()),
            Some(&mut byte[..0]),
            Some(&raw mut read),
            None,
        )
    };
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn close_job_of(jobs: &Supervisor, state: &mut State, operation_id: &str) {
    mark_closed(state, operation_id);
    jobs.close(operation_id);
}

fn mark_closed(state: &mut State, operation_id: &str) {
    for call in state.calls.values_mut() {
        if call.operation_id == operation_id {
            call.closed = true;
        }
    }
}

fn deactivate(state: &mut State, operation_id: &str) {
    state.wsl_units.remove(operation_id);
    if !state.inactive.iter().any(|id| id == operation_id) {
        state.inactive.push_back(operation_id.to_string());
    }
    if state.inactive.len() > INACTIVE_OPERATIONS {
        state.inactive.pop_front();
    }
}

/// Feature 005 contract Δ6: takes the shadow folders of `operation_id` out of the state. The caller removes them after the lock.
fn take_shadows_of(state: &mut State, operation_id: &str) -> Vec<ShadowFolder> {
    let ids: Vec<String> = state
        .shadows
        .iter()
        .filter(|(_, shadow)| shadow.operation_id == operation_id)
        .map(|(id, _)| id.clone())
        .collect();
    ids.iter()
        .filter_map(|id| state.shadows.remove(id))
        .map(|shadow| shadow.folder)
        .collect()
}

/// An operation is active from its first request until `ended` or `closeJob` (contract §6 "Channel frames").
fn check_active(state: &State, operation_id: &str) -> Result<(), Code> {
    if state.inactive.iter().any(|id| id == operation_id) {
        return Err(UNKNOWN);
    }
    Ok(())
}

/// Feature 008 contract Δ6: the operation holds a `started` marker of a revert action.
fn reverting(state: &State, operation_id: &str) -> bool {
    matches!(
        state.started.get(operation_id),
        Some(Mutation::RevertLines | Mutation::RevertFiles | Mutation::RevertUnstaged)
    )
}

/// 001 contract §6 "Index publication": a `started` marker of `applyHunk`, `applyFile`, `applyFiles`, or a revert action.
/// Feature 013 contract Δ2 adds the actions `rename-file` and `stop-tracking`.
fn publishing(state: &State, operation_id: &str) -> bool {
    use StartedKind::{ApplyFile, ApplyFiles, ApplyHunk};
    reverting(state, operation_id)
        || state.started.get(operation_id).is_some_and(|mutation| {
            matches!(mutation, Mutation::RenameFile | Mutation::StopTracking)
                || matches!(mutation.kind(), Some(ApplyHunk | ApplyFile | ApplyFiles))
        })
}

/// Feature 003 contract Δ6 `destinationFacts`: the destination state from OS facts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Destination {
    Absent,
    Empty,
    NotEmpty,
    File,
    /// A link, a junction, or another file type.
    Other,
    /// A contract §6 "File facts" error code.
    Error(&'static str),
}

/// Feature 003 contract Δ6: the destination entry itself, from OS facts. A name-surrogate reparse point,
/// such as a link or a junction, is `other` (Rust std `FileType::is_symlink` reads the reparse tag).
fn destination(path: &Path) -> Destination {
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Destination::Absent,
        Err(error) => return destination_error(&error),
    };
    let kind = metadata.file_type();
    if kind.is_symlink() {
        return Destination::Other;
    }
    if kind.is_file() {
        return Destination::File;
    }
    if !kind.is_dir() {
        return Destination::Other;
    }
    match std::fs::read_dir(path).map(|mut entries| entries.next()) {
        Ok(None) => Destination::Empty,
        Ok(Some(Ok(_))) => Destination::NotEmpty,
        Ok(Some(Err(error))) | Err(error) => destination_error(&error),
    }
}

/// Contract §6 "File facts": the `error` code of a Win32 error.
fn destination_error(error: &std::io::Error) -> Destination {
    let is = |code: WIN32_ERROR| error.raw_os_error() == Some(code.0 as i32);
    Destination::Error(if is(ERROR_ACCESS_DENIED) {
        "access-denied"
    } else if is(ERROR_SHARING_VIOLATION) {
        "sharing-violation"
    } else if is(ERROR_IO_DEVICE) {
        "io-error"
    } else {
        "other-error"
    })
}

/// The `limits` field of a `run` request, in milliseconds.
enum Limits {
    /// `deadlineMs` and the optional `stallMs`.
    Deadline(u64, Option<f64>),
    /// `inactivityMs`, `ceilingMs`, and `stallMs`.
    Network(u64, u64, f64),
    /// Feature 004 contract Δ6 `CeilingLimits`: `ceilingMs` alone.
    Ceiling(u64),
}

/// The checked `limits` of a `run` request (contract §6 "Channel frames").
struct RunLimits {
    /// The deadline, or the ceiling of a `network` request.
    wait: Duration,
    /// The `deadline` value of the exit reply when `wait` expires.
    expiry: ExitDeadline,
    /// With `stallMs`, the shell tracks the activity of the process.
    stall: Option<Duration>,
    inactivity: Option<Duration>,
}

/// Each limit within its contract cap. `stallMs` never exists in a bootstrap context (feature 003 contract Δ2).
/// The `network`, `remote`, `integrate`, `background`, and `rebase` policies carry the inactivity limit and the ceiling (feature 003 contract Δ6).
/// The `mergetool` policy carries only the ceiling, so it has no inactivity limit and no stall notice (feature 004 contract Δ6).
/// No other policy carries them. typify drops the integer ranges and the `stallMs` const, so this check keeps them.
/// Feature 008 contract Δ3 and Δ6: `size_rule` marks the `CHECKOUT_TEMP` array of a registered operation. Its deadline has no shell cap,
/// because the service computes it from blob sizes that the shell does not know.
fn run_limits(
    limits: Limits,
    kind: Kind,
    policy: EnvironmentPolicy,
    size_rule: bool,
) -> Result<RunLimits, Code> {
    let stall = |ms: f64| {
        (!matches!(kind, Kind::Bootstrap(_)) && ms == STALL_MS as f64)
            .then_some(Duration::from_millis(STALL_MS))
            .ok_or(INVALID)
    };
    let network = matches!(
        policy,
        EnvironmentPolicy::Network
            | EnvironmentPolicy::Remote
            | EnvironmentPolicy::Integrate
            | EnvironmentPolicy::Background
            | EnvironmentPolicy::Rebase
    );
    match limits {
        Limits::Network(inactivity, ceiling, stall_ms)
            if network && inactivity <= INACTIVITY_MS && ceiling <= CEILING_MS =>
        {
            Ok(RunLimits {
                wait: Duration::from_millis(ceiling),
                expiry: ExitDeadline::Ceiling,
                stall: Some(stall(stall_ms)?),
                inactivity: Some(Duration::from_millis(inactivity)),
            })
        }
        Limits::Ceiling(ceiling)
            if matches!(
                policy,
                EnvironmentPolicy::Mergetool | EnvironmentPolicy::Difftool
            ) && ceiling <= CEILING_MS =>
        {
            Ok(RunLimits {
                wait: Duration::from_millis(ceiling),
                expiry: ExitDeadline::Ceiling,
                stall: None,
                inactivity: None,
            })
        }
        Limits::Deadline(ms, stall_ms)
            if !network
                && !matches!(
                    policy,
                    EnvironmentPolicy::Mergetool | EnvironmentPolicy::Difftool
                ) =>
        {
            let cap = match kind {
                Kind::Bootstrap(_) => BOOTSTRAP_DEADLINE_MS,
                Kind::Registered if size_rule => u64::MAX,
                Kind::Registered
                | Kind::Clone
                | Kind::GlobalConfig
                | Kind::WorktreeAdd
                | Kind::IgnorePreview => REGISTERED_DEADLINE_MS,
            };
            if ms > cap {
                return Err(INVALID);
            }
            Ok(RunLimits {
                wait: Duration::from_millis(ms),
                expiry: ExitDeadline::Deadline,
                stall: stall_ms.map(stall).transpose()?,
                inactivity: None,
            })
        }
        _ => Err(INVALID),
    }
}

/// Feature 004 contract Δ6: Git's form of a bound `worktreeAdd` path for the route.
/// That is the Windows path for a Windows Git and the Linux path for a WSL Git. A path of the other route gives `INVALID_REQUEST`.
fn git_form(path: &Path, installation: Option<&wsl::Installation>) -> Result<String, Code> {
    match installation {
        None if !file_facts::is_wsl_path(path) => path.to_str().map(str::to_string).ok_or(INVALID),
        Some(installation) => wsl::linux_path(path, &installation.distro).ok_or(INVALID),
        None => Err(INVALID),
    }
}

/// Feature 004 contract Δ6 `globalConfig`: the listing under `read`, and the global write and removal under `integrate`.
fn global_config_fits(arguments: &[String], policy: EnvironmentPolicy) -> bool {
    let items: Vec<&str> = arguments.iter().map(String::as_str).collect();
    match items.as_slice() {
        [
            "--no-lazy-fetch",
            "--no-optional-locks",
            "--literal-pathspecs",
            "config",
            "list",
            "--show-scope",
            "--show-origin",
            "-z",
        ] => policy == EnvironmentPolicy::Read,
        ["--no-lazy-fetch", "config", "set", "--global", "--", _, _]
        | ["--no-lazy-fetch", "config", "unset", "--global", "--", _] => {
            policy == EnvironmentPolicy::Integrate
        }
        _ => false,
    }
}

/// Git 2.55 `git.c` `handle_options`: the global options that take the next item as their value.
const VALUE_OPTIONS: [&str; 8] = [
    "--git-dir",
    "--namespace",
    "--work-tree",
    "-c",
    "--config-env",
    "--shallow-file",
    "-C",
    "--attr-source",
];

/// Feature 004 contract Δ6: `worktree add` and `clone` write a folder that only their bound contexts name.
/// Git 2.55 `git.c` `handle_options` stops at the first item without `-` and at the help and version options.
pub(crate) fn runs_bound_command(arguments: &[String]) -> bool {
    let mut rest = arguments;
    while let [first, tail @ ..] = rest {
        if !first.starts_with('-') || matches!(first.as_str(), "--help" | "-h" | "--version" | "-v")
        {
            break;
        }
        let value = usize::from(VALUE_OPTIONS.contains(&first.as_str()));
        rest = tail.get(value..).unwrap_or_default();
    }
    let items: Vec<&str> = rest.iter().map(String::as_str).collect();
    matches!(items.as_slice(), ["clone", ..] | ["worktree", "add", ..])
}

/// Feature 004 contract Δ3 and Δ6 `worktreeAdd`: `worktree add [[--track] -b <new>] -- <path> <commit>` with the bound path.
/// The `--track` form starts from a remote-tracking ref only.
fn worktree_add_fits(arguments: &[String], path: &str) -> bool {
    let items: Vec<&str> = arguments.iter().map(String::as_str).collect();
    match items.as_slice() {
        ["--no-lazy-fetch", "worktree", "add", "--", bound, _]
        | [
            "--no-lazy-fetch",
            "worktree",
            "add",
            "-b",
            _,
            "--",
            bound,
            _,
        ] => *bound == path,
        [
            "--no-lazy-fetch",
            "worktree",
            "add",
            "--track",
            "-b",
            _,
            "--",
            bound,
            start,
        ] => {
            *bound == path
                && start
                    .strip_prefix("refs/remotes/")
                    .is_some_and(|rest| !rest.is_empty())
        }
        _ => false,
    }
}

/// Feature 004 contract Δ3 `revealPath`: an error, the deadline included, gives `UNKNOWN_TARGET`.
fn reveal_deadline(call_id: &str) -> Value {
    reply::refused(call_id, UNKNOWN)
}

/// Feature 013 contract Δ4 gives `shellOpen` and `fileMove` no deadline reply. The walk deadline comes before the launch
/// or the rename, so nothing opened and nothing moved.
fn file_tool_deadline(call_id: &str) -> Value {
    reply::refused(call_id, UNKNOWN)
}

/// Feature 005 contract Δ6 `shadow`: a WSL `scratch create` walk past its deadline or stopped gives an `error` reply.
fn shadow_deadline(call_id: &str) -> Value {
    reply::shadow_error(
        call_id,
        schema::process_reply::FileFactErrorCode::OtherError,
    )
}

/// The file-fact code of an OS error of a shadow folder create (contract §6 "File facts").
fn io_fact_code(error: &std::io::Error) -> schema::process_reply::FileFactErrorCode {
    use schema::process_reply::FileFactErrorCode as C;
    match error.raw_os_error().map(|code| WIN32_ERROR(code as u32)) {
        Some(ERROR_ACCESS_DENIED) => C::AccessDenied,
        Some(ERROR_SHARING_VIOLATION) => C::SharingViolation,
        Some(ERROR_IO_DEVICE) => C::IoError,
        _ => C::OtherError,
    }
}

/// A base64 chunk with 1 to `max` decoded bytes.
fn chunk(text: &str, max: usize) -> Result<Vec<u8>, Code> {
    STANDARD
        .decode(text)
        .ok()
        .filter(|bytes| (1..=max).contains(&bytes.len()))
        .ok_or(INVALID)
}

/// An absolute path with 1 to 32,767 UTF-16 units, no NUL, and no device prefix. A lone surrogate never decodes to a string.
pub(crate) fn path(value: &Value) -> Result<PathBuf, Code> {
    native_path(value.as_str().ok_or(INVALID)?)
}

/// As `path`, for the text of a typed field. typify counts characters, not UTF-16 units, and has no native path rule.
pub(crate) fn native_path(text: &str) -> Result<PathBuf, Code> {
    let units = text.encode_utf16().count();
    let path = PathBuf::from(text);
    if units == 0
        || units > PATH_UNITS
        || text.contains('\0')
        || is_device_path(text)
        || !Path::is_absolute(&path)
    {
        return Err(INVALID);
    }
    Ok(path)
}

/// The device prefix `\\.\` or `\\?\` with either separator (contract §6 "Channel frames").
/// A device such as a pipe can block a read without end.
pub(crate) fn is_device_path(text: &str) -> bool {
    let separator = |byte: &u8| matches!(byte, b'\\' | b'/');
    match text.as_bytes() {
        [first, second, b'.' | b'?', third, ..] => {
            separator(first) && separator(second) && separator(third)
        }
        _ => false,
    }
}

/// A UUID-shaped lowercase ASCII identifier, as `src/contracts/operations.ts` `isIdentifier` checks it.
pub(crate) fn is_identifier(id: &str) -> bool {
    let bytes = id.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(i, &b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        })
}

/// Standard base64 with padding (contract §6 "Channel frames").
pub(crate) fn encode_base64(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

/// The contract §1 strict decoder, as `src/contracts/strict-json.ts` applies it: no duplicate key, at most 16 nested levels, no trailing data, and only safe integers.
/// A string value with a lone surrogate decodes to `null`. So no string field accepts it, and the frame keeps its `callId`.
pub(crate) fn decode_strict(text: &str) -> Option<Value> {
    let mut parser = Parser { text, at: 0 };
    let value = parser.value(0)?;
    parser.space();
    (parser.at == text.len()).then_some(value)
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }

    fn next(&mut self) -> Option<u8> {
        let byte = self.peek()?;
        self.at += 1;
        Some(byte)
    }

    fn space(&mut self) {
        while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.peek() {
            self.at += 1;
        }
    }

    fn value(&mut self, depth: usize) -> Option<Value> {
        self.space();
        match self.peek()? {
            b'{' | b'[' if depth >= JSON_NESTING_LEVELS => None,
            b'{' => self.object(depth + 1),
            b'[' => self.array(depth + 1),
            b'"' => Some(self.string()?.map_or(Value::Null, Value::String)),
            b't' => self.literal("true", Value::Bool(true)),
            b'f' => self.literal("false", Value::Bool(false)),
            b'n' => self.literal("null", Value::Null),
            b'-' | b'0'..=b'9' => self.number(),
            _ => None,
        }
    }

    fn literal(&mut self, word: &str, value: Value) -> Option<Value> {
        self.text[self.at..].starts_with(word).then(|| {
            self.at += word.len();
            value
        })
    }

    fn array(&mut self, depth: usize) -> Option<Value> {
        self.at += 1;
        let mut out = Vec::new();
        self.space();
        if self.peek() == Some(b']') {
            self.at += 1;
            return Some(Value::Array(out));
        }
        loop {
            out.push(self.value(depth)?);
            self.space();
            match self.next()? {
                b']' => return Some(Value::Array(out)),
                b',' => {}
                _ => return None,
            }
        }
    }

    fn object(&mut self, depth: usize) -> Option<Value> {
        self.at += 1;
        let mut out = Map::new();
        self.space();
        if self.peek() == Some(b'}') {
            self.at += 1;
            return Some(Value::Object(out));
        }
        loop {
            self.space();
            if self.peek() != Some(b'"') {
                return None;
            }
            // A key with a lone surrogate fails the frame.
            let key = self.string()??;
            self.space();
            if self.next()? != b':' {
                return None;
            }
            let value = self.value(depth)?;
            if out.insert(key, value).is_some() {
                return None;
            }
            self.space();
            match self.next()? {
                b'}' => return Some(Value::Object(out)),
                b',' => {}
                _ => return None,
            }
        }
    }

    /// `Some(None)` is a well-formed string with a lone surrogate.
    fn string(&mut self) -> Option<Option<String>> {
        self.at += 1;
        let mut out = String::new();
        let mut lone = false;
        let mut segment = self.at;
        loop {
            match self.peek()? {
                b'"' => {
                    out.push_str(&self.text[segment..self.at]);
                    self.at += 1;
                    return Some((!lone).then_some(out));
                }
                0..=0x1f => return None,
                b'\\' => {
                    out.push_str(&self.text[segment..self.at]);
                    self.at += 1;
                    match self.next()? {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => match self.hex4()? {
                            high @ 0xd800..=0xdbff => {
                                let back = self.at;
                                let low = self.text[self.at..]
                                    .starts_with("\\u")
                                    .then(|| {
                                        self.at += 2;
                                        self.hex4()
                                    })
                                    .flatten();
                                match low {
                                    Some(low @ 0xdc00..=0xdfff) => out.push(char::from_u32(
                                        0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00),
                                    )?),
                                    _ => {
                                        lone = true;
                                        self.at = back;
                                    }
                                }
                            }
                            0xdc00..=0xdfff => lone = true,
                            unit => out.push(char::from_u32(unit)?),
                        },
                        _ => return None,
                    }
                    segment = self.at;
                }
                _ => self.at += 1,
            }
        }
    }

    fn hex4(&mut self) -> Option<u32> {
        let digits = self.text.get(self.at..self.at + 4)?;
        if !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        self.at += 4;
        u32::from_str_radix(digits, 16).ok()
    }

    fn number(&mut self) -> Option<Value> {
        let start = self.at;
        let digits = |p: &mut Self| {
            let from = p.at;
            while p.peek().is_some_and(|b| b.is_ascii_digit()) {
                p.at += 1;
            }
            p.at > from
        };
        if self.peek() == Some(b'-') {
            self.at += 1;
        }
        if self.peek() == Some(b'0') {
            self.at += 1;
        } else if !digits(self) {
            return None;
        }
        let mut integer = true;
        if self.peek() == Some(b'.') {
            self.at += 1;
            integer = false;
            if !digits(self) {
                return None;
            }
        }
        if let Some(b'e' | b'E') = self.peek() {
            self.at += 1;
            integer = false;
            if let Some(b'+' | b'-') = self.peek() {
                self.at += 1;
            }
            if !digits(self) {
                return None;
            }
        }
        let text = &self.text[start..self.at];
        if integer {
            // Number.MAX_SAFE_INTEGER.
            let n: i64 = text.parse().ok()?;
            (n.unsigned_abs() < 1 << 53).then(|| Value::from(n))
        } else {
            serde_json::Number::from_f64(text.parse().ok()?).map(Value::Number)
        }
    }
}

#[cfg(test)]
mod strict_tests {
    use super::*;

    #[test]
    fn the_strict_decoder_and_the_base64_codec_follow_the_contract() {
        assert_eq!(
            decode_strict(r#"{"a":[1,-2.5,{"b":"é😀"}]}"#),
            Some(json!({ "a": [1, -2.5, { "b": "é😀" }] }))
        );
        for refused in [
            r#"{"a":1,"a":2}"#,
            r#"{"a":1} x"#,
            "9007199254740992",
            "[01]",
            r#""\x""#,
            r#"{"\ud800":1}"#,
        ] {
            assert_eq!(decode_strict(refused), None, "{refused}");
        }
        let nested = |levels: usize| format!("{}{}", "[".repeat(levels), "]".repeat(levels));
        assert!(decode_strict(&nested(16)).is_some(), "16 levels");
        assert_eq!(decode_strict(&nested(17)), None, "17 levels");
        assert_eq!(
            decode_strict(r#"["\ud800","\udc00x","\ud800A"]"#),
            Some(json!([null, null, null])),
            "a lone surrogate gives no string"
        );
        for bytes in [&b"a"[..], b"ab", b"abc", b"abcd"] {
            assert_eq!(chunk(&encode_base64(bytes), 4).as_deref(), Ok(bytes));
        }
        for refused in ["", "YQ", "YR==", "Y===", "YQ==YQ==", "****"] {
            assert_eq!(chunk(refused, 4), Err(INVALID), "{refused:?}");
        }
        assert_eq!(chunk("YWJj", 2), Err(INVALID), "more than max bytes");
    }

    #[test]
    fn a_channel_path_with_a_device_prefix_is_refused() {
        for device in [
            r"\\.\pipe\git",
            "//./pipe/git",
            r"\/.\C:\Git\cmd\git.exe",
            r"\\?\C:\Git\cmd\git.exe",
            r"\\?\UNC\server\share\git.exe",
            "//?/C:/Git/cmd/git.exe",
        ] {
            assert_eq!(path(&json!(device)), Err(INVALID), "{device}");
        }
        for accepted in [
            r"C:\repo",
            "C:/repo",
            r"\\server\share\repo",
            "//server/share/repo",
        ] {
            assert!(path(&json!(accepted)).is_ok(), "{accepted}");
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    use std::io::{Read, Write};
    use std::os::windows::io::FromRawHandle;
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{Condvar, Mutex};
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

    use serde_json::{Map, Value, json};
    use windows::Win32::Foundation::ERROR_IO_PENDING;
    use windows::Win32::Storage::FileSystem::{
        FILE_FLAG_OVERLAPPED, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    use windows::Win32::System::IO::{DeviceIoControl, OVERLAPPED};
    use windows::Win32::System::Ioctl::FSCTL_REQUEST_BATCH_OPLOCK;
    use windows::Win32::System::Pipes::CreatePipe;
    use windows::Win32::System::Threading::CreateEventW;

    use crate::bootstrap::tests::Hold;
    use crate::bootstrap::{ContextKind, read_identity};
    use crate::jobs::tests::{
        CHILD_PREFIX, CLOSE_BOUND, Fixture, LastIo, Proc, TEST_END, WAIT, ends_by_test, eventually,
        test_exe, wait_file,
    };
    use crate::rebase_plan::tests::write_plan;

    /// The `register` digest of a test Git. The shell checks only its form.
    const DIGEST: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    // ---- Standard base64 with padding ----

    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    fn encode(bytes: &[u8]) -> String {
        let mut out = String::new();
        for chunk in bytes.chunks(3) {
            let n = (chunk[0] as u32) << 16
                | (*chunk.get(1).unwrap_or(&0) as u32) << 8
                | *chunk.get(2).unwrap_or(&0) as u32;
            for i in 0..4 {
                out.push(if i <= chunk.len() {
                    ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char
                } else {
                    '='
                });
            }
        }
        out
    }

    fn decode(text: &str) -> Vec<u8> {
        let mut out = Vec::new();
        let (mut acc, mut bits) = (0u32, 0);
        for c in text.bytes().filter(|&c| c != b'=') {
            acc = acc << 6 | ALPHABET.iter().position(|&a| a == c).expect("base64 digit") as u32;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push((acc >> bits) as u8);
                acc &= (1 << bits) - 1;
            }
        }
        out
    }

    // ---- Harness ----

    /// The variant digit `a` gives each ID a letter, so its uppercase form differs.
    pub(crate) fn uuid() -> String {
        static NEXT: AtomicU32 = AtomicU32::new(1);
        format!(
            "{:08x}-0000-4000-a000-{:012x}",
            NEXT.fetch_add(1, Ordering::SeqCst),
            std::process::id()
        )
    }

    /// Blocks the reply sink while closed. Each wait ends after 60 s, so a failed test never holds a shell thread forever.
    struct Gate {
        open: Mutex<bool>,
        changed: Condvar,
    }

    impl Gate {
        fn set(&self, open: bool) {
            *self.open.lock().expect("gate") = open;
            self.changed.notify_all();
        }

        fn pass(&self) {
            let guard = self.open.lock().expect("gate");
            let _ = self
                .changed
                .wait_timeout_while(guard, Duration::from_secs(60), |open| !*open);
        }
    }

    type Replies = Arc<(Mutex<Vec<(Instant, Value)>>, Condvar)>;
    /// The thread, `callId`, `type`, and `stream` of each frame that entered the reply sink, before its gate.
    type Entered = Arc<Mutex<Vec<(std::thread::ThreadId, Value)>>>;

    struct Harness {
        requests: Arc<ProcessRequests>,
        contexts: Arc<Contexts>,
        jobs: Arc<Supervisor>,
        replies: Replies,
        entered: Entered,
        gate: Arc<Gate>,
        /// Blocks only `inputWritten` replies while closed.
        input_gate: Arc<Gate>,
        fixture: Fixture,
    }

    struct Workspace {
        git: String,
        repository: String,
        worktree: PathBuf,
    }

    impl Harness {
        /// The test binary acts as Git: each run starts `child_entry` with the request arguments.
        fn child() -> Harness {
            Harness::new(
                Fixture::new(),
                CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
                std::env::vars_os().collect(),
                Duration::from_millis(WALK_DEADLINE_MS),
            )
        }

        fn new(
            fixture: Fixture,
            argument_prefix: Vec<String>,
            base_environment: Vec<(OsString, OsString)>,
            walk_deadline: Duration,
        ) -> Harness {
            let contexts = Arc::new(Contexts::new(&uuid()));
            let jobs = Supervisor::start().expect("start the supervisor");
            let replies: Replies = Arc::new((Mutex::new(Vec::new()), Condvar::new()));
            let entered: Entered = Arc::new(Mutex::new(Vec::new()));
            let gate = Arc::new(Gate {
                open: Mutex::new(true),
                changed: Condvar::new(),
            });
            let input_gate = Arc::new(Gate {
                open: Mutex::new(true),
                changed: Condvar::new(),
            });
            let sink: ReplySink = {
                let (replies, entered, gate, input_gate) = (
                    Arc::clone(&replies),
                    Arc::clone(&entered),
                    Arc::clone(&gate),
                    Arc::clone(&input_gate),
                );
                Arc::new(move |body: String| {
                    let frame: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                    let inner = &frame["process"];
                    entered.lock().expect("entered").push((
                        std::thread::current().id(),
                        json!({ "callId": inner["callId"], "type": inner["type"], "stream": inner["stream"] }),
                    ));
                    gate.pass();
                    let shaped =
                        frame["kind"] == "process" && frame.as_object().map(Map::len) == Some(2);
                    let reply = if shaped {
                        frame["process"].clone()
                    } else {
                        json!({ "type": "BAD_FRAME", "body": body })
                    };
                    if reply["type"] == "inputWritten" {
                        input_gate.pass();
                    }
                    let (list, changed) = &*replies;
                    list.lock().expect("replies").push((Instant::now(), reply));
                    changed.notify_all();
                })
            };
            let launch_directory = fixture.path("launch");
            std::fs::create_dir(&launch_directory).expect("launch directory");
            let config = Config {
                launch_directory,
                base_environment,
                argument_prefix,
                walk_deadline,
            };
            let requests =
                ProcessRequests::new(config, Arc::clone(&contexts), Arc::clone(&jobs), sink);
            Harness {
                requests,
                contexts,
                jobs,
                replies,
                entered,
                gate,
                input_gate,
                fixture,
            }
        }

        fn send(&self, inner: Value) {
            self.requests
                .handle(&json!({ "kind": "process", "process": inner }).to_string());
        }

        /// Handles the frame on another thread. False when the handler still runs after `bound`.
        fn send_within(&self, inner: Value, bound: Duration) -> bool {
            let requests = Arc::clone(&self.requests);
            let body = json!({ "kind": "process", "process": inner }).to_string();
            let (done, handled) = mpsc::channel();
            std::thread::spawn(move || {
                requests.handle(&body);
                let _ = done.send(());
            });
            handled.recv_timeout(bound).is_ok()
        }

        fn wait_reply(
            &self,
            timeout: Duration,
            mut matches: impl FnMut(&Value) -> bool,
        ) -> Option<(Instant, Value)> {
            let (list, changed) = &*self.replies;
            let deadline = Instant::now() + timeout;
            let mut guard = list.lock().expect("replies");
            loop {
                if let Some(found) = guard.iter().find(|(_, v)| matches(v)) {
                    return Some(found.clone());
                }
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return None;
                }
                guard = changed.wait_timeout(guard, left).expect("replies").0;
            }
        }

        fn reply(&self, call_id: &str) -> Value {
            self.wait_reply(WAIT, |v| v["callId"] == call_id)
                .unwrap_or_else(|| panic!("no reply for {call_id}"))
                .1
        }

        /// The last I/O or the last output frame of `call` until `until`. The shell can forward a byte after the write that changed the sum.
        fn last_activity(&self, call: &str, until: Instant, io: &LastIo) -> Instant {
            self.replies_for(call)
                .iter()
                .filter(|(at, v)| v["type"] == "output" && *at <= until)
                .map(|(at, _)| *at)
                .fold(io.after, Instant::max)
        }

        fn replies_for(&self, call_id: &str) -> Vec<(Instant, Value)> {
            self.replies
                .0
                .lock()
                .expect("replies")
                .iter()
                .filter(|(_, v)| v["callId"] == call_id)
                .cloned()
                .collect()
        }

        /// The threads that sent an `output` frame of `stream` for the call into the reply sink, in order.
        fn output_senders(&self, call_id: &str, stream: &str) -> Vec<std::thread::ThreadId> {
            let frame = json!({ "callId": call_id, "type": "output", "stream": stream });
            self.entered
                .lock()
                .expect("entered")
                .iter()
                .filter(|(_, v)| *v == frame)
                .map(|(thread, _)| *thread)
                .collect()
        }

        /// True when no thread other than the harness holds the shell side. Then no reply can follow.
        /// Only a tracker sink holds a weak reference, and these callers track no process.
        fn settled(&self) -> bool {
            eventually(WAIT, || Arc::strong_count(&self.requests) == 1)
        }

        fn all_replies(&self) -> Vec<Value> {
            self.replies
                .0
                .lock()
                .expect("replies")
                .iter()
                .map(|(_, v)| v.clone())
                .collect()
        }

        fn exit(&self, call_id: &str, timeout: Duration) -> Option<(Instant, Value)> {
            self.wait_reply(timeout, |v| v["callId"] == call_id && v["type"] == "exit")
        }

        fn output(&self, call_id: &str, stream: &str) -> Vec<u8> {
            let frames = self.replies_for(call_id);
            frames
                .iter()
                .filter(|(_, v)| v["type"] == "output" && v["stream"] == stream)
                .flat_map(|(_, v)| decode(v["data"].as_str().expect("data")))
                .collect()
        }

        /// Waits for a `<marker> <text>` line in the decoded output of the call. Returns the text.
        fn output_line(&self, call_id: &str, stream: &str, marker: &str) -> String {
            let needle = format!("{marker} ");
            let mut found = None;
            eventually(WAIT, || {
                let text = String::from_utf8_lossy(&self.output(call_id, stream)).into_owned();
                found = text.lines().find_map(|line| {
                    line.find(&needle)
                        .map(|at| line[at + needle.len()..].trim_end().to_string())
                });
                found.is_some()
            });
            found.unwrap_or_else(|| panic!("no `{marker}` line in the {stream} of {call_id}"))
        }

        fn register(&self, mut body: Value) {
            let call = uuid();
            body["type"] = json!("register");
            body["callId"] = json!(call);
            body["operationId"] = json!(uuid());
            self.send(body);
            assert_eq!(
                self.reply(&call),
                json!({ "type": "register", "callId": call, "result": "approved" })
            );
        }

        /// Registers `program` as the saved Git, which needs no confirmation.
        fn register_git(&self, program: &Path) -> String {
            let bootstrap_id = self
                .contexts
                .create_startup(program, Instant::now())
                .expect("startup gitProbe context");
            let git = uuid();
            self.register(json!({ "bootstrapId": bootstrap_id, "gitInstallationId": git, "version": "2.55.0.windows.3", "digest": DIGEST, "confirm": false }));
            git
        }

        fn register_repository(&self, git: &str, worktree: &Path) -> String {
            let bootstrap_id = self
                .contexts
                .create(ContextKind::RepositoryDiscovery, worktree, Instant::now())
                .expect("discovery context");
            let repository = uuid();
            let git_directory = worktree.join(".git");
            self.register(json!({
                "bootstrapId": bootstrap_id, "gitInstallationId": git, "repositoryId": repository,
                "worktreeRoot": worktree, "gitDirectory": git_directory, "commonDirectory": git_directory,
            }));
            repository
        }

        /// Registers the test binary as Git and an owned folder as the repository.
        fn child_workspace(&self, name: &str) -> Workspace {
            let worktree = self.fixture.path(name);
            std::fs::create_dir_all(worktree.join(".git")).expect("worktree");
            let git = self.register_git(&test_exe());
            let repository = self.register_repository(&git, &worktree);
            Workspace {
                git,
                repository,
                worktree,
            }
        }

        fn run(&self, operation: &str, workspace: &Workspace, mode: &[&str]) -> String {
            let call = uuid();
            self.send(run_body(
                &call,
                operation,
                workspace,
                mode,
                "read",
                json!({ "deadlineMs": 30_000 }),
            ));
            call
        }

        /// The shell side of a `started` reply with a marker ID for the workspace common directory.
        fn started(&self, operation: &str, workspace: &Workspace) {
            self.started_as(operation, Mutation::Commit, workspace);
        }

        fn started_as(&self, operation: &str, mutation: Mutation, workspace: &Workspace) {
            let common = workspace.worktree.join(".git");
            self.requests.tag(
                operation,
                mutation,
                crate::bootstrap::PhysicalIdentity::Windows(
                    read_identity(&common).expect("common-directory identity"),
                ),
            );
        }
    }

    impl Drop for Harness {
        fn drop(&mut self) {
            self.gate.set(true);
            self.input_gate.set(true);
            self.jobs.close_all();
            self.jobs.shutdown();
        }
    }

    fn run_body(
        call: &str,
        operation: &str,
        workspace: &Workspace,
        mode: &[&str],
        policy: &str,
        limits: Value,
    ) -> Value {
        let mut arguments = vec!["--no-lazy-fetch".to_string()];
        arguments.extend(mode.iter().map(|s| s.to_string()));
        json!({
            "type": "run", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
            "gitInstallationId": workspace.git, "repositoryId": workspace.repository,
            "arguments": arguments, "environmentPolicy": policy, "limits": limits,
        })
    }

    fn refused(call: &str, code: &str) -> Value {
        json!({ "type": "refused", "callId": call, "code": code })
    }

    type Edit = Box<dyn Fn(&mut Map<String, Value>)>;

    fn set(key: &'static str, value: Value) -> Edit {
        Box::new(move |m| {
            m.insert(key.to_string(), value.clone());
        })
    }

    fn remove(key: &'static str) -> Edit {
        Box::new(move |m| {
            m.remove(key);
        })
    }

    fn both(a: Edit, b: Edit) -> Edit {
        Box::new(move |m| {
            a(m);
            b(m);
        })
    }

    /// Sends `base` with each edit and expects `refused` with `code`. Afterwards, no refused call has any other reply.
    fn expect_refusals(
        harness: &Harness,
        base: impl Fn(&str) -> Value,
        cases: Vec<(&str, Edit)>,
        code: &str,
    ) {
        let mut calls = Vec::new();
        for (name, edit) in cases {
            let call = uuid();
            let mut body = base(&call);
            edit(body.as_object_mut().expect("object"));
            harness.send(body);
            assert_eq!(harness.reply(&call), refused(&call, code), "{name}");
            calls.push(call);
        }
        assert!(harness.settled(), "every thread of the shell side ended");
        for call in calls {
            assert_eq!(
                harness.replies_for(&call).len(),
                1,
                "a refused request starts nothing: {call}"
            );
        }
    }

    // ---- Field validation (contract §6 "Process fields" and "Channel frames") ----

    /// `input` frames skip `frame::Input` (T323). The hand read accepts the frame that the generated type accepts.
    /// It refuses a value that the generated type refuses. An unknown call drops an accepted chunk without a reply.
    #[test]
    fn the_hand_read_of_an_input_frame_agrees_with_its_generated_type() {
        let harness = Harness::child();
        let call = uuid();
        let frame = |data: Value| json!({ "type": "input", "callId": call, "data": data });
        let accepted = frame(json!(encode(&vec![b'i'; CHUNK_BYTES])));
        assert!(typed::<frame::Input>(&accepted).is_some());
        assert_eq!(harness.requests.dispatch(&accepted, Some(&call)), Ok(()));
        let mut extra = frame(json!(encode(b"x")));
        extra["extra"] = json!(1);
        let mut bad_call = frame(json!(encode(b"x")));
        bad_call["callId"] = json!("call-1");
        for refused in [
            frame(json!("***")),
            frame(json!("abc")),
            frame(json!(5)),
            extra,
            bad_call,
        ] {
            assert!(typed::<frame::Input>(&refused).is_none(), "{refused}");
            assert_eq!(
                harness.requests.dispatch(&refused, Some(&call)),
                Err(INVALID),
                "{refused}"
            );
        }
    }

    #[test]
    fn run_requests_that_break_a_field_rule_get_refused_invalid_request() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let git_directory = workspace.worktree.join(".git");
        let candidate = json!(git_directory.join("arbareto-candidate-0001"));
        let mutation = || set("environmentPolicy", json!("mutation"));
        let cases: Vec<(&str, Edit)> = vec![
            ("unknown field", set("extra", json!(1))),
            ("missing limits", remove("limits")),
            ("missing environmentPolicy", remove("environmentPolicy")),
            ("missing arguments", remove("arguments")),
            (
                "arguments not an array",
                set("arguments", json!("--no-lazy-fetch sleep 10")),
            ),
            (
                "argument not a string",
                set("arguments", json!(["--no-lazy-fetch", 5])),
            ),
            (
                "argument with NUL",
                set("arguments", json!(["--no-lazy-fetch", "sleep", "a\u{0}b"])),
            ),
            (
                "no leading --no-lazy-fetch",
                set("arguments", json!(["sleep", "10"])),
            ),
            (
                "quoted command line above 32,767 units",
                set(
                    "arguments",
                    json!(["--no-lazy-fetch", "sleep", "a".repeat(32_767)]),
                ),
            ),
            ("unknown contextKind", set("contextKind", json!("shell"))),
            (
                "bootstrapId for registeredOperation",
                set("bootstrapId", json!(uuid())),
            ),
            ("missing repositoryId", remove("repositoryId")),
            ("missing gitInstallationId", remove("gitInstallationId")),
            ("malformed operationId", set("operationId", json!("op"))),
            (
                "environmentPolicy not fixed",
                set("environmentPolicy", json!("custom")),
            ),
            (
                "probe policy for registeredOperation",
                set("environmentPolicy", json!("probe")),
            ),
            (
                "transactionId with read",
                both(
                    set("transactionId", json!(uuid())),
                    set("indexFile", candidate.clone()),
                ),
            ),
            (
                "indexFile without transactionId",
                both(mutation(), set("indexFile", candidate.clone())),
            ),
            (
                "transactionId without indexFile",
                both(mutation(), set("transactionId", json!(uuid()))),
            ),
            (
                "indexFile without the candidate prefix",
                both(
                    mutation(),
                    both(
                        set("transactionId", json!(uuid())),
                        set("indexFile", json!(git_directory.join("index"))),
                    ),
                ),
            ),
            (
                "indexFile outside the Git directory",
                both(
                    mutation(),
                    both(
                        set("transactionId", json!(uuid())),
                        set(
                            "indexFile",
                            json!(workspace.worktree.join("arbareto-candidate-0001")),
                        ),
                    ),
                ),
            ),
            (
                "input and inputBytes",
                both(
                    set("input", json!(encode(b"a"))),
                    set("inputBytes", json!(1)),
                ),
            ),
            ("empty input", set("input", json!(""))),
            (
                "input above 64 KiB",
                set("input", json!(encode(&vec![b'x'; INLINE_INPUT_BYTES + 1]))),
            ),
            ("input not base64", set("input", json!("***"))),
            ("inputBytes 0", set("inputBytes", json!(0))),
            (
                "inputBytes above 512 MiB",
                set("inputBytes", json!(STREAMED_INPUT_BYTES + 1)),
            ),
            ("inputBytes not an integer", set("inputBytes", json!(1.5))),
            ("deadlineMs 0", set("limits", json!({ "deadlineMs": 0 }))),
            (
                "deadlineMs above 120 s",
                set(
                    "limits",
                    json!({ "deadlineMs": REGISTERED_DEADLINE_MS + 1 }),
                ),
            ),
            ("deadlineMs missing", set("limits", json!({}))),
            (
                "deadlineMs a string",
                set("limits", json!({ "deadlineMs": "30000" })),
            ),
            (
                "stallMs not 15 s",
                set(
                    "limits",
                    json!({ "deadlineMs": 30_000, "stallMs": STALL_MS - 1 }),
                ),
            ),
            (
                "inactivityMs without network",
                set(
                    "limits",
                    json!({ "deadlineMs": 30_000, "inactivityMs": 1000 }),
                ),
            ),
            (
                "ceilingMs without network",
                set("limits", json!({ "deadlineMs": 30_000, "ceilingMs": 1000 })),
            ),
            (
                "unknown limits field",
                set("limits", json!({ "deadlineMs": 30_000, "cpuMs": 1 })),
            ),
        ];
        let base = |call: &str| {
            run_body(
                call,
                &operation,
                &workspace,
                &["sleep", "10"],
                "read",
                json!({ "deadlineMs": 30_000 }),
            )
        };
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
        // A lone surrogate exists only as a JSON escape, because a frame body is UTF-8.
        let call = uuid();
        let mut body = run_body(
            &call,
            &operation,
            &workspace,
            &["sleep", "LONE"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        );
        body["arguments"][2] = json!("LONE");
        harness.requests.handle(
            &json!({ "kind": "process", "process": body })
                .to_string()
                .replace("LONE", "\\ud800"),
        );
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "argument with a lone surrogate"
        );
    }

    /// Feature 002 contract Δ7: the `search` policy serves registered runs only.
    #[test]
    fn the_search_policy_fits_a_registered_run_and_no_bootstrap_run() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = uuid();
        harness.send(run_body(
            &call,
            &uuid(),
            &workspace,
            &["sleep", "10"],
            "search",
            json!({ "deadlineMs": 30_000 }),
        ));
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        let probe = |call: &str| {
            let bootstrap = harness
                .contexts
                .create(ContextKind::GitProbe, &test_exe(), Instant::now())
                .expect("context");
            json!({
                "type": "run", "callId": call, "operationId": uuid(), "contextKind": "gitProbe", "bootstrapId": bootstrap,
                "arguments": ["version"], "environmentPolicy": "probe", "limits": { "deadlineMs": 30_000 },
            })
        };
        let cases: Vec<(&str, Edit)> = vec![(
            "probe with the search policy",
            set("environmentPolicy", json!("search")),
        )];
        expect_refusals(&harness, probe, cases, "INVALID_REQUEST");
    }

    // ---- T225, T228: the `network` policy and activity (contract §6 "Process fields", §12 "Deadlines and Cancel") ----

    fn network_limits(inactivity: u64, ceiling: u64) -> Value {
        json!({ "inactivityMs": inactivity, "ceilingMs": ceiling, "stallMs": STALL_MS })
    }

    #[test]
    fn network_runs_follow_their_limit_rules() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started(&operation, &workspace);
        let cases: Vec<(&str, Edit)> = vec![
            (
                "network with deadlineMs",
                set(
                    "limits",
                    json!({ "deadlineMs": 30_000, "stallMs": STALL_MS }),
                ),
            ),
            (
                "inactivityMs above 300 s",
                set("limits", network_limits(INACTIVITY_MS + 1, 1000)),
            ),
            ("inactivityMs 0", set("limits", network_limits(0, 1000))),
            (
                "ceilingMs above 4 h",
                set("limits", network_limits(1000, CEILING_MS + 1)),
            ),
            (
                "stallMs not 15 s",
                set(
                    "limits",
                    json!({ "inactivityMs": 1000, "ceilingMs": 1000, "stallMs": STALL_MS - 1 }),
                ),
            ),
            (
                "stallMs missing",
                set("limits", json!({ "inactivityMs": 1000, "ceilingMs": 1000 })),
            ),
            (
                "network limits with read",
                set("environmentPolicy", json!("read")),
            ),
            (
                "network limits with mutation",
                set("environmentPolicy", json!("mutation")),
            ),
            ("network before started", set("operationId", json!(uuid()))),
        ];
        let base = |call: &str| {
            run_body(
                call,
                &operation,
                &workspace,
                &["sleep", "10"],
                "network",
                network_limits(1000, 1000),
            )
        };
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
    }

    /// Feature 003 contract Δ6: `remote` and `integrate` take the network limits and fit only a registered run.
    /// Each serves a step of the `sync` mutation, so each needs its `started` reply first.
    /// Feature 027 contract Δ4 and Δ5: `background` is the `remote` policy of the background `sync` fetch step.
    #[test]
    fn remote_and_integrate_runs_take_the_network_limits_and_fit_only_a_registered_run() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        for (policy, mutation) in [
            ("remote", Mutation::Fetch),
            ("integrate", Mutation::Fetch),
            ("background", Mutation::BackgroundFetch),
        ] {
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let call = uuid();
            harness.send(run_body(
                &call,
                &operation,
                &workspace,
                &["sleep", "10"],
                policy,
                network_limits(30_000, 60_000),
            ));
            let exit = harness.exit(&call, WAIT).expect("exit").1;
            assert_eq!(exit["exitCode"], 0, "{policy}");
            let cases: Vec<(&str, Edit)> = vec![
                (
                    "deadlineMs",
                    set(
                        "limits",
                        json!({ "deadlineMs": 30_000, "stallMs": STALL_MS }),
                    ),
                ),
                (
                    "inactivityMs above 300 s",
                    set("limits", network_limits(INACTIVITY_MS + 1, 1000)),
                ),
                (
                    "ceilingMs above 4 h",
                    set("limits", network_limits(1000, CEILING_MS + 1)),
                ),
                (
                    "stallMs missing",
                    set("limits", json!({ "inactivityMs": 1000, "ceilingMs": 1000 })),
                ),
                ("before started", set("operationId", json!(uuid()))),
            ];
            let base = |call: &str| {
                run_body(
                    call,
                    &operation,
                    &workspace,
                    &["sleep", "10"],
                    policy,
                    network_limits(1000, 1000),
                )
            };
            expect_refusals(&harness, base, cases, "INVALID_REQUEST");
            let probe = |call: &str| {
                let bootstrap = harness
                    .contexts
                    .create(ContextKind::GitProbe, &test_exe(), Instant::now())
                    .expect("context");
                json!({
                    "type": "run", "callId": call, "operationId": uuid(), "contextKind": "gitProbe", "bootstrapId": bootstrap,
                    "arguments": ["version"], "environmentPolicy": policy, "limits": network_limits(1000, 1000),
                })
            };
            let cases: Vec<(&str, Edit)> = vec![("a bootstrap run", remove("transactionId"))];
            expect_refusals(&harness, probe, cases, "INVALID_REQUEST");
        }
    }

    /// Feature 003 contract Δ6: `remote` and `integrate` fit only an operation whose `started` kind is `sync`.
    #[test]
    fn remote_and_integrate_runs_need_a_sync_operation() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (sync, commit, submodules) = (uuid(), uuid(), uuid());
        harness.started_as(&sync, Mutation::Fetch, &workspace);
        harness.started_as(&commit, Mutation::Commit, &workspace);
        harness.started_as(&submodules, Mutation::UpdateSubmodules, &workspace);
        for policy in ["remote", "integrate"] {
            let base = |call: &str| {
                run_body(
                    call,
                    &sync,
                    &workspace,
                    &["sleep", "10"],
                    policy,
                    network_limits(30_000, 60_000),
                )
            };
            let call = uuid();
            harness.send(base(&call));
            assert_eq!(
                harness.exit(&call, WAIT).expect("exit").1["exitCode"],
                0,
                "{policy}"
            );
            let cases: Vec<(&str, Edit)> = vec![
                ("a commit operation", set("operationId", json!(commit))),
                (
                    "an updateSubmodules operation",
                    set("operationId", json!(submodules)),
                ),
            ];
            expect_refusals(&harness, base, cases, "INVALID_REQUEST");
        }
    }

    /// Feature 027 contract Δ4: only the service starts a background run, as a `sync` fetch with `background: true`.
    /// So `background` fits only a `BackgroundFetch` operation, and that operation gets no `remote` run.
    #[test]
    fn a_background_run_fits_only_a_background_fetch_and_a_background_fetch_gets_no_remote_run() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (background, fetch, commit) = (uuid(), uuid(), uuid());
        harness.started_as(&background, Mutation::BackgroundFetch, &workspace);
        harness.started_as(&fetch, Mutation::Fetch, &workspace);
        harness.started_as(&commit, Mutation::Commit, &workspace);
        for (operation, policy) in [(&background, "background"), (&fetch, "remote")] {
            let call = uuid();
            harness.send(run_body(
                &call,
                operation,
                &workspace,
                &["sleep", "10"],
                policy,
                network_limits(30_000, 60_000),
            ));
            assert_eq!(
                harness.exit(&call, WAIT).expect("exit").1["exitCode"],
                0,
                "{policy}"
            );
        }
        for (operation, policy) in [
            (&fetch, "background"),
            (&commit, "background"),
            (&background, "remote"),
        ] {
            let call = uuid();
            harness.send(run_body(
                &call,
                operation,
                &workspace,
                &["sleep", "10"],
                policy,
                network_limits(30_000, 60_000),
            ));
            assert_eq!(
                harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{policy}"
            );
        }
    }

    /// Feature 003 contract Δ6: a clone has no `started` frame, so the run of a clone context that its operation owns needs no
    /// `sync` kind. Another operation gets no run of that context, and a `remote` run of a `commit` operation stays refused.
    #[test]
    fn an_owned_clone_context_runs_under_remote_and_a_commit_operation_gets_no_remote_run() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let destination = harness.fixture.path("clone");
        let text = destination.to_str().expect("path").to_string();
        let (clone, _) =
            harness
                .contexts
                .create_clone(&destination, CLONE_URL, None, Instant::now());
        let (owner, commit) = (uuid(), uuid());
        harness.started_as(&commit, Mutation::Commit, &workspace);
        let call = uuid();
        harness.send(clone_run(
            &call,
            &owner,
            &clone,
            &workspace.git,
            clone_arguments(CLONE_URL, &text),
        ));
        assert_eq!(
            harness.exit(&call, WAIT).expect("exit").1["exitCode"],
            0,
            "the owner runs its clone context under `remote`"
        );
        assert!(destination.join(".git").is_dir());
        let call = uuid();
        harness.send(clone_run(
            &call,
            &commit,
            &clone,
            &workspace.git,
            clone_arguments(CLONE_URL, &text),
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "UNKNOWN_TARGET"),
            "another operation owns the clone context"
        );
        let call = uuid();
        harness.send(run_body(
            &call,
            &commit,
            &workspace,
            &["sleep", "10"],
            "remote",
            network_limits(30_000, 60_000),
        ));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
    }

    /// Feature 003 contract Δ6: the schema holds the `clone` context, and a `run` without a bound clone context starts nothing.
    #[test]
    fn a_run_of_an_unbound_clone_context_gets_unknown_target() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let destination = workspace.worktree.join("clone");
        let body = |call: &str| {
            json!({
                "type": "run", "callId": call, "operationId": uuid(), "contextKind": "clone", "cloneId": uuid(),
                "gitInstallationId": workspace.git, "environmentPolicy": "remote", "limits": network_limits(1000, 1000),
                "arguments": ["--no-lazy-fetch", "clone", "--progress", "--no-recurse-submodules", "--", "https://example.test/a.git", destination],
            })
        };
        assert!(typed::<frame::ProcessRequest>(&body(&uuid())).is_some());
        let cases: Vec<(&str, Edit)> = vec![("a clone run", remove("transactionId"))];
        expect_refusals(&harness, body, cases, "UNKNOWN_TARGET");
        assert!(!destination.exists(), "no clone ran");
    }

    #[test]
    fn a_network_run_starts_detached_and_ends_at_its_ceiling_or_its_inactivity_limit() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started(&operation, &workspace);
        // Contract §12 "Environment and console": a `network` process gets `DETACHED_PROCESS`, as every Git process does.
        let call = uuid();
        harness.send(run_body(
            &call,
            &operation,
            &workspace,
            &["report"],
            "network",
            network_limits(30_000, 60_000),
        ));
        let report: Value =
            serde_json::from_str(&harness.output_line(&call, "stdout", "REPORT")).expect("report");
        assert_eq!(report["conout"], false, "no console");
        assert_eq!(report["consoleWindowNull"], true);
        let exit = harness.exit(&call, WAIT).expect("exit").1;
        assert_eq!(exit["exitCode"], 0);
        assert!(exit.get("deadline").is_none());

        for (limits, reason, bound) in [
            (network_limits(INACTIVITY_MS, 1000), "ceiling", 1000),
            (network_limits(1500, 60_000), "inactivity", 1500),
        ] {
            let call = uuid();
            let sent = Instant::now();
            harness.send(run_body(
                &call,
                &operation,
                &workspace,
                &["sleep", "20000"],
                "network",
                limits,
            ));
            let mut io = LastIo::new(sent);
            assert!(eventually(WAIT, || {
                io.read(&harness.jobs, &operation);
                harness.exit(&call, Duration::ZERO).is_some()
            }));
            let (at, exit) = harness.exit(&call, WAIT).expect("exit");
            assert_eq!(exit["deadline"], reason);
            assert_eq!(exit["exitCode"], Value::Null, "{reason}");
            let elapsed = at - sent;
            // The inactivity limit counts from the last activity, so a slow process start is no part of it.
            let last = match reason {
                "inactivity" => harness.last_activity(&call, at, &io),
                _ => sent,
            };
            assert!(
                elapsed >= Duration::from_millis(bound)
                    && at - last < Duration::from_millis(bound + 2500),
                "{reason}: {elapsed:?} after the send, {:?} after the last activity",
                at - last
            );
            assert!(
                !harness
                    .replies_for(&call)
                    .iter()
                    .any(|(_, v)| v["type"] == "activity"),
                "{reason}: no stall within the limit"
            );
        }
    }

    /// Contract §6 "Activity and stall notice": with the 15-second threshold, `stalled` goes out 15 to 17 seconds after the last activity.
    /// A commit request and a `network` request get the same tracking. A request without `stallMs` gets no event.
    #[test]
    fn a_tracked_run_sends_stalled_after_15_seconds_without_activity_and_active_at_its_next_output()
    {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (network, commit, read) = (uuid(), uuid(), uuid());
        harness.started(&network, &workspace);
        harness.started(&commit, &workspace);
        let calls = [
            (
                uuid(),
                &network,
                "network",
                network_limits(INACTIVITY_MS, 60_000),
            ),
            (
                uuid(),
                &commit,
                "mutation",
                json!({ "deadlineMs": 60_000, "stallMs": STALL_MS }),
            ),
            (uuid(), &read, "read", json!({ "deadlineMs": 60_000 })),
        ];
        let sent = Instant::now();
        for (call, operation, policy, limits) in &calls {
            harness.send(run_body(
                call,
                operation,
                &workspace,
                &["late", "19000"],
                policy,
                limits.clone(),
            ));
        }
        let mut ios = [LastIo::new(sent), LastIo::new(sent)];
        assert!(eventually(Duration::from_secs(30), || {
            let mut stalled = 0;
            for ((call, operation, ..), io) in calls.iter().zip(&mut ios) {
                io.read(&harness.jobs, operation);
                stalled += usize::from(
                    harness
                        .replies_for(call)
                        .iter()
                        .any(|(_, v)| v["type"] == "activity"),
                );
            }
            stalled == ios.len()
        }));
        for (index, (call, _, policy, _)) in calls.iter().enumerate() {
            let (at, exit) = harness
                .exit(call, Duration::from_secs(30))
                .unwrap_or_else(|| panic!("{policy}: no exit"));
            assert_eq!(exit["exitCode"], 0, "{policy}");
            let replies = harness.replies_for(call);
            let activity: Vec<(Instant, Value)> = replies
                .iter()
                .filter(|(_, v)| v["type"] == "activity")
                .cloned()
                .collect();
            if *policy == "read" {
                assert!(activity.is_empty(), "no stallMs, no event");
                continue;
            }
            let states: Vec<&Value> = activity.iter().map(|(_, v)| &v["state"]).collect();
            assert_eq!(states, [&json!("stalled"), &json!("active")], "{policy}");
            assert_eq!(
                activity[0].1,
                json!({ "type": "activity", "callId": call, "state": "stalled" })
            );
            let (at_stall, io) = (activity[0].0, &ios[index]);
            let most = at_stall - io.before;
            let least = at_stall - harness.last_activity(call, at_stall, io);
            assert!(
                most >= Duration::from_secs(15) && least < Duration::from_secs(17),
                "{policy}: {least:?} to {most:?}"
            );
            assert!(
                activity[1].0 <= at,
                "{policy}: the events come before the exit"
            );
        }
    }

    #[test]
    fn bootstrap_runs_follow_their_context_rules() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let probe = |call: &str, operation: &str, bootstrap: &str| {
            json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "gitProbe", "bootstrapId": bootstrap,
                "arguments": ["version"], "environmentPolicy": "probe", "limits": { "deadlineMs": 30_000 },
            })
        };
        let new_probe = || {
            harness
                .contexts
                .create(ContextKind::GitProbe, &test_exe(), Instant::now())
                .expect("context")
        };
        // Positive control: a valid probe run starts the selected program from the launch directory.
        let call = uuid();
        harness.send(probe(&call, &uuid(), &new_probe()));
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        assert!(
            String::from_utf8_lossy(&harness.output(&call, "stdout"))
                .contains("git version 2.55.0.windows.3")
        );
        let call = uuid();
        let mut exec_path = probe(&call, &uuid(), &new_probe());
        exec_path["arguments"] = json!(["--exec-path"]);
        harness.send(exec_path);
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        assert!(
            String::from_utf8_lossy(&harness.output(&call, "stdout")).contains("EXEC_PATH"),
            "the --exec-path probe runs"
        );
        let probe_cases: Vec<(&str, Edit)> = vec![
            (
                "probe with --no-lazy-fetch",
                set("arguments", json!(["--no-lazy-fetch", "version"])),
            ),
            (
                "probe with other arguments",
                set("arguments", json!(["rev-parse", "--show-toplevel"])),
            ),
            (
                "probe with gitInstallationId",
                set("gitInstallationId", json!(workspace.git)),
            ),
            (
                "probe with repositoryId",
                set("repositoryId", json!(workspace.repository)),
            ),
            ("probe without bootstrapId", remove("bootstrapId")),
            (
                "probe with the read policy",
                set("environmentPolicy", json!("read")),
            ),
            (
                "probe deadline above 30 s",
                set("limits", json!({ "deadlineMs": BOOTSTRAP_DEADLINE_MS + 1 })),
            ),
            (
                "probe with stallMs",
                set(
                    "limits",
                    json!({ "deadlineMs": 30_000, "stallMs": STALL_MS }),
                ),
            ),
        ];
        expect_refusals(
            &harness,
            |call| probe(call, &uuid(), &new_probe()),
            probe_cases,
            "INVALID_REQUEST",
        );
        let directory = harness.fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let discovery = |call: &str| {
            let bootstrap = harness
                .contexts
                .create(ContextKind::RepositoryDiscovery, &directory, Instant::now())
                .expect("context");
            json!({
                "type": "run", "callId": call, "operationId": uuid(), "contextKind": "repositoryDiscovery", "bootstrapId": bootstrap,
                "gitInstallationId": workspace.git, "arguments": ["--no-lazy-fetch", "rev-parse", "--show-toplevel"],
                "environmentPolicy": "probe", "limits": { "deadlineMs": 30_000 },
            })
        };
        let discovery_cases: Vec<(&str, Edit)> = vec![
            (
                "discovery without gitInstallationId",
                remove("gitInstallationId"),
            ),
            (
                "discovery with repositoryId",
                set("repositoryId", json!(workspace.repository)),
            ),
            (
                "discovery of a status read",
                set(
                    "arguments",
                    json!(["--no-lazy-fetch", "status", "--porcelain=v2"]),
                ),
            ),
            (
                "discovery of a mutation",
                set(
                    "arguments",
                    json!(["--no-lazy-fetch", "commit", "--quiet", "--file=-"]),
                ),
            ),
            (
                "discovery with the mutation policy",
                set("environmentPolicy", json!("mutation")),
            ),
        ];
        expect_refusals(&harness, discovery, discovery_cases, "INVALID_REQUEST");
    }

    #[test]
    fn inactive_unbound_and_expired_ids_get_unknown_target() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let probe = |call: &str, operation: &str, bootstrap: &str, kind: &str| {
            json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": kind, "bootstrapId": bootstrap,
                "arguments": ["version"], "environmentPolicy": "probe", "limits": { "deadlineMs": 30_000 },
            })
        };
        let mut calls = Vec::new();
        let mut expect = |call: String, name: &str| {
            assert_eq!(
                harness.reply(&call),
                refused(&call, "UNKNOWN_TARGET"),
                "{name}"
            );
            calls.push(call);
        };
        let unbound_repository = Workspace {
            git: workspace.git.clone(),
            repository: uuid(),
            worktree: workspace.worktree.clone(),
        };
        let call = uuid();
        harness.send(run_body(
            &call,
            &uuid(),
            &unbound_repository,
            &["sleep", "10"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        expect(call, "unbound repositoryId");
        let unbound_git = Workspace {
            git: uuid(),
            repository: workspace.repository.clone(),
            worktree: workspace.worktree.clone(),
        };
        let call = uuid();
        harness.send(run_body(
            &call,
            &uuid(),
            &unbound_git,
            &["sleep", "10"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        expect(call, "unbound gitInstallationId");
        match Instant::now().checked_sub(Duration::from_secs(61)) {
            Some(earlier) => {
                let expired = harness
                    .contexts
                    .create(ContextKind::GitProbe, &test_exe(), earlier)
                    .expect("context");
                let call = uuid();
                harness.send(probe(&call, &uuid(), &expired, "gitProbe"));
                expect(call, "expired context");
            }
            None => println!("SKIP: expired-context case needs a system uptime above 61 s"),
        }
        let other_kind = harness
            .contexts
            .create(ContextKind::GitProbe, &test_exe(), Instant::now())
            .expect("context");
        let call = uuid();
        let mut body = probe(&call, &uuid(), &other_kind, "repositoryDiscovery");
        body["gitInstallationId"] = json!(workspace.git);
        body["arguments"] = json!(["--no-lazy-fetch", "rev-parse", "--show-toplevel"]);
        harness.send(body);
        expect(call, "context of another kind");
        let owned = harness
            .contexts
            .create(ContextKind::GitProbe, &test_exe(), Instant::now())
            .expect("context");
        let first = uuid();
        harness.send(probe(&first, &uuid(), &owned, "gitProbe"));
        harness
            .exit(&first, WAIT)
            .expect("the first operation owns the context");
        let call = uuid();
        harness.send(probe(&call, &uuid(), &owned, "gitProbe"));
        expect(call, "context owned by another operationId");
        let ended = uuid();
        let first = harness.run(&ended, &workspace, &["sleep", "10"]);
        harness.exit(&first, WAIT).expect("exit");
        harness.send(json!({ "type": "closeJob", "operationId": ended }));
        let call = uuid();
        harness.send(run_body(
            &call,
            &ended,
            &workspace,
            &["sleep", "10"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        expect(call, "operationId after closeJob");
        let released = harness.child_workspace("released");
        harness.send(json!({ "type": "release", "repositoryId": released.repository }));
        let call = uuid();
        harness.send(run_body(
            &call,
            &uuid(),
            &released,
            &["sleep", "10"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        expect(call, "released repositoryId");
        let released_git = harness.child_workspace("released-git");
        harness.send(json!({ "type": "release", "gitInstallationId": released_git.git }));
        let call = uuid();
        harness.send(run_body(
            &call,
            &uuid(),
            &released_git,
            &["sleep", "10"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        expect(call, "released gitInstallationId");
        assert!(harness.settled(), "every thread of the shell side ended");
        for call in calls {
            assert_eq!(
                harness.replies_for(&call).len(),
                1,
                "a refused request starts nothing: {call}"
            );
        }
    }

    #[test]
    fn other_request_bodies_are_validated_by_the_channel_frames() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let identity = |call: &str| {
            json!({
                "type": "identity", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
                "gitInstallationId": workspace.git, "repositoryId": workspace.repository, "paths": [workspace.worktree],
            })
        };
        let long_path = format!(r"C:\{}", "a".repeat(PATH_UNITS));
        let identity_cases: Vec<(&str, Edit)> = vec![
            ("identity without paths", set("paths", json!([]))),
            (
                "identity with nine paths",
                set(
                    "paths",
                    json!(vec![workspace.worktree.clone(); IDENTITY_PATHS + 1]),
                ),
            ),
            (
                "identity with a NUL path",
                set("paths", json!(["C:\\a\u{0}b"])),
            ),
            (
                "identity with a path above 32,767 units",
                set("paths", json!([long_path])),
            ),
            (
                "identity with a relative path",
                set("paths", json!(["relative\\dir"])),
            ),
            ("identity with a non-string path", set("paths", json!([7]))),
            ("identity without contextKind", remove("contextKind")),
            ("identity with an unknown field", set("extra", json!(true))),
        ];
        expect_refusals(&harness, identity, identity_cases, "INVALID_REQUEST");
        let lingering = |call: &str| json!({ "type": "lingeringCount", "callId": call, "operationId": operation, "commonDirectory": workspace.worktree.join(".git") });
        let lingering_cases: Vec<(&str, Edit)> = vec![
            (
                "lingeringCount without commonDirectory",
                remove("commonDirectory"),
            ),
            (
                "lingeringCount with a relative path",
                set("commonDirectory", json!("relative")),
            ),
            (
                "lingeringCount with an unknown field",
                set("paths", json!([])),
            ),
        ];
        expect_refusals(&harness, lingering, lingering_cases, "INVALID_REQUEST");
        let register = |call: &str| {
            let bootstrap = harness
                .contexts
                .create_startup(&test_exe(), Instant::now())
                .expect("context");
            json!({ "type": "register", "callId": call, "operationId": uuid(), "bootstrapId": bootstrap, "gitInstallationId": uuid(), "version": "2.55.0", "digest": DIGEST, "confirm": false })
        };
        let register_cases: Vec<(&str, Edit)> = vec![
            (
                "register with version and repositoryId",
                set("repositoryId", json!(uuid())),
            ),
            (
                "register with a 65-byte version",
                set("version", json!("9".repeat(VERSION_BYTES + 1))),
            ),
            (
                "register with a non-printable version",
                set("version", json!("2.55\u{7}")),
            ),
            (
                "register with a non-boolean confirm",
                set("confirm", json!("no")),
            ),
            ("register without digest", remove("digest")),
            (
                "register with an uppercase digest",
                set("digest", json!(DIGEST.to_uppercase())),
            ),
            (
                "register with a 63-digit digest",
                set("digest", json!(&DIGEST[1..])),
            ),
            ("register without bootstrapId", remove("bootstrapId")),
        ];
        expect_refusals(&harness, register, register_cases, "INVALID_REQUEST");
        let call = uuid();
        harness.send(json!({ "type": "spawnShell", "callId": call }));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "unknown type"
        );
        let call = uuid();
        harness.requests.handle(
            &json!({ "kind": "process", "process": identity(&call), "extra": 1 }).to_string(),
        );
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "a frame body with a third key"
        );
        let running = uuid();
        let run = harness.run(&running, &workspace, &["sleep", "60000"]);
        let child = Proc::open(
            harness
                .output_line(&run, "stdout", "PID")
                .parse()
                .expect("pid"),
        );
        harness.send(json!({ "type": "cancel", "callId": run, "extra": 1 }));
        assert_eq!(
            harness
                .wait_reply(WAIT, |v| v["callId"] == run && v["type"] == "refused")
                .map(|r| r.1),
            Some(refused(&run, "INVALID_REQUEST"))
        );
        harness.send(json!({ "type": "stop", "callId": run, "extra": 1 }));
        assert_eq!(
            harness
                .replies_for(&run)
                .iter()
                .filter(|(_, v)| *v == refused(&run, "INVALID_REQUEST"))
                .count(),
            2,
            "a stop with an extra field is refused"
        );
        harness.send(json!({ "type": "input", "callId": run, "data": encode(b"x"), "extra": 1 }));
        // A malformed request without `callId` is dropped and changes nothing.
        harness.send(json!({ "type": "release", "repositoryId": workspace.repository, "gitInstallationId": workspace.git }));
        harness.send(json!({ "type": "closeJob", "operationId": running, "extra": 1 }));
        assert!(
            ends_by_test(child.handle),
            "the malformed closeJob never began to end the run"
        );
        assert_eq!(
            harness.exit(&run, WAIT).expect("exit").1["exitCode"],
            TEST_END,
            "the malformed closeJob closed nothing"
        );
        let still_bound = harness.run(&uuid(), &workspace, &["sleep", "10"]);
        assert_eq!(
            harness
                .exit(&still_bound, WAIT)
                .expect("the malformed release released nothing")
                .1["exitCode"],
            0
        );
        let run = harness.run(&running, &workspace, &["sleep", "60000"]);
        harness.output_line(&run, "stdout", "PID");
        harness.send(json!({ "type": "closeJob", "operationId": running }));
        assert!(
            harness.exit(&run, CLOSE_BOUND).is_some(),
            "a valid closeJob ends the run"
        );
    }

    #[test]
    fn register_without_confirmation_binds_only_the_startup_context() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let plain = harness
            .contexts
            .create(ContextKind::GitProbe, &test_exe(), Instant::now())
            .expect("context");
        let call = uuid();
        let git = uuid();
        harness.send(json!({ "type": "register", "callId": call, "operationId": uuid(), "bootstrapId": plain, "gitInstallationId": git, "version": "2.55.0.windows.3", "digest": DIGEST, "confirm": false }));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        let unbound = Workspace {
            git,
            repository: workspace.repository.clone(),
            worktree: workspace.worktree.clone(),
        };
        let run = uuid();
        harness.send(run_body(
            &run,
            &uuid(),
            &unbound,
            &["sleep", "10"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        assert_eq!(
            harness.reply(&run),
            refused(&run, "UNKNOWN_TARGET"),
            "the gitInstallationId stays unbound"
        );
        // `child_workspace` bound its Git through a startup context with `confirm: false`.
        let bound = harness.run(&uuid(), &workspace, &["sleep", "10"]);
        assert_eq!(harness.exit(&bound, WAIT).expect("exit").1["exitCode"], 0);
    }

    #[test]
    fn resolve_git_moves_a_git_probe_context_to_the_resolved_file() {
        let harness = Harness::child();
        let wrapper = harness.fixture.path("cmd").join("git.exe");
        let resolved = harness.fixture.path("git-core").join("git.exe");
        for file in [&wrapper, &resolved] {
            std::fs::create_dir_all(file.parent().expect("folder")).expect("mkdir");
            std::fs::copy(test_exe(), file).expect("copy");
        }
        let now = Instant::now();
        let candidate = harness
            .contexts
            .create(ContextKind::GitProbe, &wrapper, now)
            .expect("context");
        let operation = uuid();
        let call = uuid();
        harness.send(json!({ "type": "resolveGit", "callId": call, "operationId": operation, "bootstrapId": candidate, "executablePath": resolved }));
        let reply = harness.reply(&call);
        assert_eq!(reply["type"], "resolveGit", "{reply}");
        let moved = reply["bootstrapId"]
            .as_str()
            .expect("bootstrapId")
            .to_string();
        assert_eq!(
            reply,
            json!({ "type": "resolveGit", "callId": call, "bootstrapId": moved })
        );
        let context = harness.contexts.get(&moved, now).expect("new context");
        assert_eq!(
            context.path, resolved,
            "the new context binds the resolved file"
        );
        assert_eq!(context.kind, ContextKind::GitProbe);
        assert!(!context.startup, "the new context needs Use this Git");
        assert_eq!(
            context.selected, wrapper,
            "the new context keeps the selected path"
        );
        assert_eq!(
            harness.contexts.get(&candidate, now).err(),
            Some(UNKNOWN),
            "the candidate context is gone"
        );
        let probe = |call: &str, operation: &str, bootstrap: &str| {
            json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "gitProbe", "bootstrapId": bootstrap,
                "arguments": ["version"], "environmentPolicy": "probe", "limits": { "deadlineMs": 30_000 },
            })
        };
        let other = uuid();
        harness.send(probe(&other, &uuid(), &moved));
        assert_eq!(
            harness.reply(&other),
            refused(&other, "UNKNOWN_TARGET"),
            "the operation that resolved it owns the new context"
        );
        let run = uuid();
        harness.send(probe(&run, &operation, &moved));
        assert_eq!(harness.exit(&run, WAIT).expect("exit").1["exitCode"], 0);
    }

    #[test]
    fn resolve_git_refuses_a_file_that_is_not_a_regular_git_exe_also_for_a_startup_context() {
        let harness = Harness::child();
        let resolved = harness.fixture.path("git-core").join("git.exe");
        std::fs::create_dir_all(resolved.parent().expect("folder")).expect("mkdir");
        std::fs::copy(test_exe(), &resolved).expect("copy");
        let other_name = harness.fixture.path("git-core").join("other.exe");
        std::fs::copy(test_exe(), &other_name).expect("copy");
        let folder = harness.fixture.path("folder").join("git.exe");
        std::fs::create_dir_all(&folder).expect("mkdir");
        let missing = harness.fixture.path("missing").join("git.exe");
        let directory = harness.fixture.path("selected");
        std::fs::create_dir(&directory).expect("mkdir");
        let now = Instant::now();
        let plain = || {
            harness
                .contexts
                .create(ContextKind::GitProbe, &test_exe(), now)
                .expect("context")
        };
        let startup = || {
            harness
                .contexts
                .create_startup(&test_exe(), now)
                .expect("startup context")
        };
        let cases: Vec<(&str, String, &Path, &str)> = vec![
            (
                "a startup context and another file name",
                startup(),
                &other_name,
                "INVALID_REQUEST",
            ),
            (
                "a startup context and a folder",
                startup(),
                &folder,
                "INVALID_REQUEST",
            ),
            ("another file name", plain(), &other_name, "INVALID_REQUEST"),
            ("a folder", plain(), &folder, "INVALID_REQUEST"),
            ("a missing file", plain(), &missing, "INVALID_REQUEST"),
            (
                "a discovery context",
                harness
                    .contexts
                    .create(ContextKind::RepositoryDiscovery, &directory, now)
                    .expect("context"),
                &resolved,
                "UNKNOWN_TARGET",
            ),
        ];
        for (name, bootstrap, path, code) in cases {
            let call = uuid();
            harness.send(json!({ "type": "resolveGit", "callId": call, "operationId": uuid(), "bootstrapId": bootstrap, "executablePath": path }));
            assert_eq!(harness.reply(&call), refused(&call, code), "{name}");
            assert!(
                harness.contexts.get(&bootstrap, now).is_ok(),
                "{name}: the context stays"
            );
        }
    }

    /// Copies the test binary to `<fixture>\<folder>\git.exe`.
    fn git_copy(harness: &Harness, folder: &str) -> PathBuf {
        let path = harness.fixture.path(folder).join("git.exe");
        std::fs::create_dir_all(path.parent().expect("folder")).expect("mkdir");
        std::fs::copy(test_exe(), &path).expect("copy");
        path
    }

    #[test]
    fn a_startup_context_moves_to_a_new_resolved_git_exe_and_registers_and_saves_it_without_use_this_git()
     {
        let harness = Harness::child();
        let wrapper = git_copy(&harness, "Git\\cmd");
        // Git for Windows 2.56 moved from `mingw64` to `ucrt64`. The settings still name the old file.
        let upgraded = git_copy(&harness, "Git\\ucrt64\\libexec\\git-core");
        let saved = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&saved);
        harness.requests.set_startup_git(Box::new(move |git| {
            seen.lock().expect("saved").push(git);
        }));
        let now = Instant::now();
        let startup = harness
            .contexts
            .create_startup(&wrapper, now)
            .expect("startup context");
        let operation = uuid();
        let call = uuid();
        harness.send(json!({ "type": "resolveGit", "callId": call, "operationId": operation, "bootstrapId": startup, "executablePath": upgraded }));
        let reply = harness.reply(&call);
        let moved = reply["bootstrapId"]
            .as_str()
            .unwrap_or_else(|| panic!("{reply}"))
            .to_string();
        let context = harness.contexts.get(&moved, now).expect("new context");
        assert_eq!(
            (context.path, context.selected, context.startup),
            (upgraded.clone(), wrapper.clone(), true)
        );
        let git = uuid();
        let register = uuid();
        harness.send(json!({ "type": "register", "callId": register, "operationId": operation, "bootstrapId": moved, "gitInstallationId": git, "version": "2.56.0.windows.1", "digest": DIGEST, "confirm": false }));
        assert_eq!(
            harness.reply(&register),
            json!({ "type": "register", "callId": register, "result": "approved" }),
            "the moved startup context registers without Use this Git"
        );
        assert_eq!(
            *saved.lock().expect("saved"),
            [ConfirmedGit {
                selected_path: wrapper,
                executable_path: upgraded,
                version: "2.56.0.windows.1".to_string(),
                digest: DIGEST.to_string(),
            }]
        );
        assert_eq!(
            harness.requests.take_confirmed_git(&git),
            None,
            "a startup registration is no Use this Git approval"
        );
    }

    #[test]
    fn a_context_moved_from_a_plain_context_still_needs_use_this_git() {
        let harness = Harness::child();
        let wrapper = git_copy(&harness, "Git\\cmd");
        let resolved = git_copy(&harness, "Git\\ucrt64\\libexec\\git-core");
        let saved = Arc::new(Mutex::new(0));
        let seen = Arc::clone(&saved);
        harness.requests.set_startup_git(Box::new(move |_| {
            *seen.lock().expect("saved") += 1;
        }));
        let candidate = harness
            .contexts
            .create(ContextKind::GitProbe, &wrapper, Instant::now())
            .expect("context");
        let operation = uuid();
        let call = uuid();
        harness.send(json!({ "type": "resolveGit", "callId": call, "operationId": operation, "bootstrapId": candidate, "executablePath": resolved }));
        let reply = harness.reply(&call);
        let moved = reply["bootstrapId"]
            .as_str()
            .unwrap_or_else(|| panic!("{reply}"))
            .to_string();
        let register = uuid();
        harness.send(json!({ "type": "register", "callId": register, "operationId": operation, "bootstrapId": moved, "gitInstallationId": uuid(), "version": "2.56.0.windows.1", "digest": DIGEST, "confirm": false }));
        assert_eq!(
            harness.reply(&register),
            refused(&register, "INVALID_REQUEST")
        );
        assert_eq!(*saved.lock().expect("saved"), 0, "nothing is saved");
    }

    #[test]
    fn use_this_git_after_a_move_shows_and_keeps_the_selected_path_and_the_resolved_path() {
        let harness = Harness::child();
        let wrapper = git_copy(&harness, "cmd");
        let resolved = git_copy(&harness, "git-core");
        let shown = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&shown);
        harness
            .requests
            .set_git_confirmation(Box::new(move |selected, path, version| {
                seen.lock().expect("shown").push((
                    selected.to_path_buf(),
                    path.to_path_buf(),
                    version.to_string(),
                ));
                Registered::Approved
            }));
        let candidate = harness
            .contexts
            .create(ContextKind::GitProbe, &wrapper, Instant::now())
            .expect("context");
        let operation = uuid();
        let call = uuid();
        harness.send(json!({ "type": "resolveGit", "callId": call, "operationId": operation, "bootstrapId": candidate, "executablePath": resolved }));
        let reply = harness.reply(&call);
        let moved = reply["bootstrapId"]
            .as_str()
            .unwrap_or_else(|| panic!("{reply}"))
            .to_string();
        let git = uuid();
        let register = uuid();
        harness.send(json!({ "type": "register", "callId": register, "operationId": operation, "bootstrapId": moved, "gitInstallationId": git, "version": "2.55.0.windows.3", "digest": DIGEST, "confirm": true }));
        assert_eq!(
            harness.reply(&register),
            json!({ "type": "register", "callId": register, "result": "approved" })
        );
        let version = "2.55.0.windows.3".to_string();
        assert_eq!(
            *shown.lock().expect("shown"),
            [(wrapper.clone(), resolved.clone(), version.clone())]
        );
        assert_eq!(
            harness.requests.take_confirmed_git(&git),
            Some(ConfirmedGit {
                selected_path: wrapper,
                executable_path: resolved,
                version,
                digest: DIGEST.to_string(),
            })
        );
    }

    #[test]
    fn malformed_frames_without_a_valid_call_id_are_dropped() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let before = harness.all_replies().len();
        for body in [
            "not JSON".to_string(),
            "[1,2]".to_string(),
            r#"{"kind":"process"}"#.to_string(),
            json!({ "kind": "process", "process": { "type": "run" } }).to_string(),
            json!({ "kind": "process", "process": { "type": "identity", "callId": "short", "paths": [] } }).to_string(),
            json!({ "kind": "process", "process": { "type": "identity", "callId": 5 } }).to_string(),
        ] {
            harness.requests.handle(&body);
        }
        assert!(harness.settled(), "every thread of the shell side ended");
        assert_eq!(
            harness.all_replies().len(),
            before,
            "no reply: {:?}",
            &harness.all_replies()[before..]
        );
        let call = harness.run(&uuid(), &workspace, &["sleep", "10"]);
        assert!(
            harness.exit(&call, WAIT).is_some(),
            "the channel still works"
        );
    }

    // ---- Output, backpressure, and input ----

    #[test]
    fn stdout_and_stderr_drain_independently_in_64_kib_chunks() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = harness.run(&uuid(), &workspace, &["both", "1048576"]);
        let exit = harness
            .exit(&call, Duration::from_secs(30))
            .expect("a blocked stderr never stalls the process");
        assert_eq!(exit.1["exitCode"], 0);
        // libtest writes its own text before the child mode runs.
        assert!(
            harness
                .output(&call, "stderr")
                .ends_with(&vec![b'e'; 1_048_576]),
            "stderr holds every byte"
        );
        assert!(
            harness
                .output(&call, "stdout")
                .ends_with(&vec![b'o'; 1_048_576]),
            "stdout holds every byte"
        );
        for (_, frame) in harness
            .replies_for(&call)
            .iter()
            .filter(|(_, v)| v["type"] == "output")
        {
            let size = decode(frame["data"].as_str().expect("data")).len();
            assert!((1..=CHUNK_BYTES).contains(&size), "a chunk of {size} bytes");
        }
        assert!(harness.requests.peak_queued_chunks() <= QUEUED_CHUNKS_PER_STREAM);
    }

    #[test]
    fn a_full_queue_stops_the_reads_of_that_child_pipe() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let progress = harness.fixture.path("progress.txt");
        harness.gate.set(false);
        let call = harness.run(
            &uuid(),
            &workspace,
            &[
                "write",
                "stdout",
                "4194304",
                progress.to_str().expect("path"),
            ],
        );
        assert!(
            eventually(WAIT, || !harness.output_senders(&call, "stdout").is_empty()),
            "a stdout frame waits in the closed reply sink"
        );
        // The pipe reader itself waits in the sink. So the shell reads no further byte while the gate is closed.
        assert_eq!(
            harness.output_senders(&call, "stdout"),
            [harness.requests.reader(&call, 0).expect("stdout reader")],
            "the stdout reader waits on its frame write"
        );
        let written = |p: &Path| {
            std::fs::read_to_string(p)
                .ok()
                .and_then(|t| t.parse::<usize>().ok())
                .unwrap_or(0)
        };
        let stalled = written(&progress);
        assert!(
            stalled < 2 * 1024 * 1024,
            "the shell stopped reading: {stalled} bytes written"
        );
        assert!(
            harness.requests.peak_queued_chunks() <= QUEUED_CHUNKS_PER_STREAM,
            "at most 8 queued chunks"
        );
        harness.gate.set(true);
        assert_eq!(
            harness
                .exit(&call, Duration::from_secs(30))
                .expect("exit")
                .1["exitCode"],
            0
        );
        assert!(
            harness
                .output(&call, "stdout")
                .ends_with(&vec![b'o'; 4_194_304]),
            "every byte arrives after the queue drains"
        );
    }

    /// A silent stdout costs one wait in `wait_for_data`. A reader that polls the pipe waits once per poll period.
    #[test]
    fn a_silent_pipe_costs_one_reader_wait_not_one_per_poll_period() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = harness.run(&uuid(), &workspace, &["late", "500"]);
        harness.output_line(&call, "stdout", "PID");
        let before = harness.requests.empty_waits(&call, 0);
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        assert!(
            String::from_utf8_lossy(&harness.output(&call, "stdout")).contains("LATE"),
            "the line after the silence arrives"
        );
        let silent = harness.requests.empty_waits(&call, 0) - before;
        // A 10 ms poll waits 30 to 50 times in 500 ms. Load only makes each poll wait longer.
        assert!(
            silent <= 3,
            "{silent} empty-pipe waits in 500 ms of silence"
        );
    }

    /// Contract §6 "Completion signal": a descendant that holds an empty pipe never delays the exit reply.
    #[test]
    fn a_silent_grandchild_that_holds_both_pipes_never_delays_the_exit_reply() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let result = harness.fixture.path("late-writer.txt");
        let exit_file = harness.fixture.path("exit.txt");
        let operation = uuid();
        let mode = [
            "pipe-holder",
            "60000",
            "0",
            result.to_str().expect("path"),
            exit_file.to_str().expect("path"),
        ];
        let call = harness.run(&operation, &workspace, &mode);
        let grandchild = Proc::open(
            harness
                .output_line(&call, "stdout", "GRANDCHILD")
                .parse()
                .expect("pid"),
        );
        let exit = harness
            .exit(&call, WAIT)
            .expect("an exit reply while the grandchild holds the pipes")
            .1;
        assert_eq!(exit["exitCode"], 0);
        assert_eq!(exit["activeDescendants"], 1);
        assert!(
            !grandchild.exits_within(Duration::ZERO),
            "the grandchild still holds the pipes"
        );
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        assert!(harness.settled(), "both readers end at the Job close");
    }

    /// A pipe pair from `CreatePipe`, as `spawn` creates the output pipes.
    fn pipe_pair() -> (File, File) {
        let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
        unsafe { CreatePipe(&mut read, &mut write, None, 0) }.expect("CreatePipe");
        unsafe {
            (
                File::from_raw_handle(read.0),
                File::from_raw_handle(write.0),
            )
        }
    }

    #[test]
    fn a_zero_byte_read_waits_for_a_byte_takes_no_byte_and_ends_at_end_of_file() {
        let (read, mut write) = pipe_pair();
        let (sender, woke) = mpsc::channel();
        let waiter = std::thread::spawn(move || {
            for _ in 0..2 {
                wait_for_data(&read);
                let available = peek(&read);
                if available == Some(1) {
                    let _ = (&read).read(&mut [0u8; 1]);
                }
                let _ = sender.send(available);
            }
        });
        assert!(
            woke.recv_timeout(Duration::from_millis(200)).is_err(),
            "an empty pipe blocks the read"
        );
        write.write_all(b"x").expect("write");
        assert_eq!(
            woke.recv_timeout(WAIT),
            Ok(Some(1)),
            "the byte ends the read and stays in the pipe"
        );
        drop(write);
        assert_eq!(
            woke.recv_timeout(WAIT),
            Ok(None),
            "end-of-file ends the read"
        );
        waiter.join().expect("waiter");
    }

    #[test]
    fn cancel_synchronous_io_ends_a_zero_byte_read_on_an_open_empty_pipe() {
        let (read, write) = pipe_pair();
        let waiter = std::thread::spawn(move || wait_for_data(&read));
        assert!(
            !eventually(Duration::from_millis(200), || waiter.is_finished()),
            "the read waits while the write end stays open"
        );
        cancel_io(&waiter);
        assert!(waiter.is_finished(), "the cancel ended the read");
        drop(write);
    }

    #[test]
    fn streamed_input_waits_for_input_written_and_never_blocks_the_service_pipe_reader() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let call = uuid();
        let mut body = run_body(
            &call,
            &operation,
            &workspace,
            &["slow-stdin", "2000"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        );
        body["inputBytes"] = json!(8 * CHUNK_BYTES);
        harness.send(body);
        let chunk = encode(&vec![b'i'; CHUNK_BYTES]);
        for _ in 0..QUEUED_CHUNKS_PER_STREAM {
            let start = Instant::now();
            harness.send(json!({ "type": "input", "callId": call, "data": chunk }));
            assert!(
                start.elapsed() < Duration::from_millis(200),
                "an input frame never blocks the reader"
            );
        }
        let count = uuid();
        harness.send(json!({ "type": "lingeringCount", "callId": count, "operationId": operation, "commonDirectory": workspace.worktree.join(".git") }));
        assert!(
            harness
                .wait_reply(Duration::from_secs(1), |v| v["callId"] == count)
                .is_some(),
            "other frames get answers while input waits"
        );
        let written = |h: &Harness| {
            h.replies_for(&call)
                .iter()
                .filter(|(_, v)| v["type"] == "inputWritten")
                .count()
        };
        assert!(
            eventually(WAIT, || written(&harness) == QUEUED_CHUNKS_PER_STREAM),
            "one inputWritten per written chunk"
        );
        assert_eq!(
            harness.output_line(&call, "stdout", "STDIN"),
            (8 * CHUNK_BYTES).to_string(),
            "the shell closes stdin at inputBytes"
        );
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
    }

    #[test]
    fn an_input_frame_for_a_call_without_streamed_input_is_refused_and_keeps_the_job() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = harness.run(&uuid(), &workspace, &["sleep", "2000"]);
        harness.output_line(&call, "stdout", "PID");
        harness.send(json!({ "type": "input", "callId": call, "data": encode(b"x") }));
        assert_eq!(
            harness
                .wait_reply(WAIT, |v| v["callId"] == call && v["type"] == "refused")
                .map(|r| r.1),
            Some(refused(&call, "INVALID_REQUEST"))
        );
        assert_eq!(
            harness.exit(&call, WAIT).expect("exit").1["exitCode"],
            0,
            "the Job stays open, so the child exits by itself"
        );
    }

    #[test]
    fn a_ninth_unacknowledged_input_chunk_is_refused_and_keeps_the_job() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = uuid();
        let mut body = run_body(
            &call,
            &uuid(),
            &workspace,
            &["slow-stdin", "2000"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        );
        let total = (QUEUED_CHUNKS_PER_STREAM + 1) * CHUNK_BYTES;
        body["inputBytes"] = json!(total);
        harness.send(body);
        harness.output_line(&call, "stdout", "PID");
        let chunk =
            json!({ "type": "input", "callId": call, "data": encode(&vec![b'i'; CHUNK_BYTES]) });
        // The child reads no stdin for 2 s, so no chunk gets `inputWritten` before the ninth.
        for _ in 0..=QUEUED_CHUNKS_PER_STREAM {
            harness.send(chunk.clone());
        }
        assert_eq!(
            harness
                .wait_reply(WAIT, |v| v["callId"] == call && v["type"] == "refused")
                .map(|r| r.1),
            Some(refused(&call, "INVALID_REQUEST"))
        );
        harness
            .wait_reply(WAIT, |v| v["callId"] == call && v["type"] == "inputWritten")
            .expect("inputWritten");
        harness.send(chunk);
        assert_eq!(
            harness.output_line(&call, "stdout", "STDIN"),
            total.to_string(),
            "the refused chunk counts toward no total"
        );
        assert_eq!(
            harness.exit(&call, WAIT).expect("exit").1["exitCode"],
            0,
            "the Job stays open, so the child exits by itself"
        );
    }

    #[test]
    fn an_input_written_reply_never_follows_the_exit_reply() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = uuid();
        let mut body = run_body(
            &call,
            &uuid(),
            &workspace,
            &["sleep", "500"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        );
        body["inputBytes"] = json!(1);
        harness.send(body);
        harness.output_line(&call, "stdout", "PID");
        harness.input_gate.set(false);
        harness.send(json!({ "type": "input", "callId": call, "data": encode(b"x") }));
        // The child exits while its `inputWritten` reply waits in the sink.
        let _ = harness.exit(&call, Duration::from_secs(3));
        harness.input_gate.set(true);
        harness
            .wait_reply(WAIT, |v| v["callId"] == call && v["type"] == "inputWritten")
            .expect("inputWritten");
        harness.exit(&call, WAIT).expect("exit");
        let replies = harness.replies_for(&call);
        let position = |kind: &str| {
            replies
                .iter()
                .position(|(_, v)| v["type"] == kind)
                .unwrap_or_else(|| panic!("no {kind} reply: {replies:?}"))
        };
        assert!(
            position("inputWritten") < position("exit"),
            "replies: {replies:?}"
        );
        assert_eq!(
            position("exit"),
            replies.len() - 1,
            "exit is the last reply"
        );
    }

    // ---- Cancel, exit replies, and lingering Jobs ----

    #[test]
    fn cancel_closes_only_the_job_of_that_operation_at_once_while_a_grandchild_sleeps() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let canceled = harness.run(&uuid(), &workspace, &["grandchild", "1", "60000", "stay"]);
        let other = harness.run(&uuid(), &workspace, &["sleep", "60000"]);
        let grandchild = Proc::open(
            harness
                .output_line(&canceled, "stdout", "GRANDCHILD")
                .parse()
                .expect("pid"),
        );
        let other_child = Proc::open(
            harness
                .output_line(&other, "stdout", "PID")
                .parse()
                .expect("pid"),
        );
        let start = Instant::now();
        harness.send(json!({ "type": "cancel", "callId": canceled }));
        let exit = harness
            .exit(&canceled, Duration::from_secs(2))
            .expect("exit at once");
        assert!(exit.0.duration_since(start) < Duration::from_secs(2));
        assert_eq!(
            exit.1["exitCode"],
            Value::Null,
            "a Job close ended the process"
        );
        assert!(
            grandchild.exits_within(CLOSE_BOUND),
            "the sleeping grandchild ends"
        );
        assert!(
            ends_by_test(other_child.handle),
            "the cancel never began to end the other operation"
        );
        assert_eq!(
            harness.exit(&other, WAIT).expect("exit").1["exitCode"],
            TEST_END,
            "the cancel closed no Job of the other operation"
        );
    }

    /// Contract §12 "WSL repositories": the process-end run after a Cancel or a deadline needs a new Job for the same operation.
    #[test]
    fn a_run_after_a_run_cancel_starts_in_a_new_job_of_the_same_operation() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let canceled = harness.run(&operation, &workspace, &["sleep", "60000"]);
        harness.output_line(&canceled, "stdout", "PID");
        harness.send(json!({ "type": "cancel", "callId": canceled }));
        let exit = harness.exit(&canceled, WAIT).expect("exit").1;
        assert_eq!(exit["exitCode"], Value::Null, "the Job close ended it");
        // T116 B3-1: the closed Job gives no count, and a count of 0 would be a process-end fact (contract §6).
        assert_eq!(
            exit["activeDescendants"],
            Value::Null,
            "the closed Job has no count"
        );
        let next = harness.run(&operation, &workspace, &["sleep", "10"]);
        let exit = harness.exit(&next, WAIT).expect("exit of the next run").1;
        assert_eq!(
            (exit["exitCode"].clone(), exit["activeDescendants"].clone()),
            (json!(0), json!(0))
        );
    }

    /// T392, contract §6 `stop`: a stop ends only the process of its call. The Job stays open with every other process.
    #[test]
    fn stop_ends_only_the_process_of_its_call_and_the_job_stays_open() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let stopped = harness.run(
            &operation,
            &workspace,
            &["grandchild", "2", "60000", "stay"],
        );
        let sibling = harness.run(&operation, &workspace, &["sleep", "60000"]);
        let other = harness.run(&uuid(), &workspace, &["sleep", "60000"]);
        let mut pids = Vec::new();
        assert!(
            eventually(WAIT, || {
                let text =
                    String::from_utf8_lossy(&harness.output(&stopped, "stdout")).into_owned();
                pids = text
                    .lines()
                    .filter_map(|line| line.strip_prefix("GRANDCHILD "))
                    .map(|pid| pid.trim_end().parse::<u32>().expect("pid"))
                    .collect();
                pids.len() == 2
            }),
            "two GRANDCHILD lines"
        );
        let grandchildren: Vec<Proc> = pids.into_iter().map(Proc::open).collect();
        let child = |call: &str| {
            Proc::open(
                harness
                    .output_line(call, "stdout", "PID")
                    .parse()
                    .expect("pid"),
            )
        };
        let (sibling_child, other_child) = (child(&sibling), child(&other));
        let job = harness.jobs.job_handle(&operation).expect("operation Job");
        harness.send(json!({ "type": "stop", "callId": stopped }));
        let exit = harness.exit(&stopped, WAIT).expect("exit").1;
        assert_eq!(
            (exit["exitCode"].clone(), exit["activeDescendants"].clone()),
            (Value::Null, json!(3)),
            "the stop ended the process, and both grandchildren and the sibling stay in the Job"
        );
        assert_eq!(
            harness.jobs.job_handle(&operation),
            Some(job),
            "the Job stays open"
        );
        assert!(
            ends_by_test(grandchildren[0].handle),
            "the stop never began to end a grandchild"
        );
        assert!(
            ends_by_test(sibling_child.handle),
            "the stop never began to end the sibling"
        );
        assert_eq!(
            harness.exit(&sibling, WAIT).expect("exit").1["exitCode"],
            TEST_END
        );
        assert!(
            ends_by_test(other_child.handle),
            "the stop never began to end the other operation"
        );
        assert_eq!(
            harness.exit(&other, WAIT).expect("exit").1["exitCode"],
            TEST_END
        );
        let next = harness.run(&operation, &workspace, &["sleep", "10"]);
        assert_eq!(
            harness.exit(&next, WAIT).expect("exit of the next run").1["exitCode"],
            0
        );
        assert_eq!(
            harness.jobs.job_handle(&operation),
            Some(job),
            "the next run starts in the same Job"
        );
        let replies = harness.replies_for(&stopped).len();
        harness.send(json!({ "type": "stop", "callId": stopped }));
        assert_eq!(
            harness.replies_for(&stopped).len(),
            replies,
            "the shell drops a stop for an ended call"
        );
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        assert!(
            grandchildren[1].exits_within(CLOSE_BOUND),
            "closeJob ends the other grandchild"
        );
    }

    #[test]
    fn the_exit_reply_carries_active_descendants_and_no_process_detail() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let lingering = harness.run(&uuid(), &workspace, &["grandchild", "1", "60000", "exit"]);
        let plain = harness.run(&uuid(), &workspace, &["sleep", "10"]);
        for (call, count) in [(&lingering, 1), (&plain, 0)] {
            let exit = harness.exit(call, WAIT).expect("exit").1;
            let keys: Vec<&String> = exit.as_object().expect("object").keys().collect();
            assert!(
                keys.iter().all(|k| [
                    "type",
                    "callId",
                    "exitCode",
                    "activeDescendants",
                    "deadline"
                ]
                .contains(&k.as_str())),
                "fields: {keys:?}"
            );
            assert_eq!(exit["exitCode"], 0);
            assert_eq!(exit["activeDescendants"], count);
        }
    }

    /// T370: the process handle can signal before Windows removes the process from its Job.
    /// The count leaves out the exited child, so a child without descendants always gives 0 (contract §6 "Lingering Jobs").
    #[test]
    #[ignore = "run this load probe of the Job removal race alone with --ignored"]
    fn a_child_without_descendants_gives_zero_active_descendants_in_each_of_1600_runs() {
        // The race shows under CPU load. More than 8 children at a time delay the stall timers of other tests.
        const ROUNDS: usize = 200;
        const CONCURRENT: usize = 8;
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let mut counted = Vec::new();
        for _ in 0..ROUNDS {
            let calls: Vec<(String, String)> = (0..CONCURRENT)
                .map(|_| {
                    let operation = uuid();
                    let call = harness.run(&operation, &workspace, &["sleep", "10"]);
                    (operation, call)
                })
                .collect();
            for (operation, call) in calls {
                let exit = harness.exit(&call, WAIT).expect("exit").1;
                assert_eq!(exit["exitCode"], 0);
                if exit["activeDescendants"] != 0 {
                    counted.push(exit["activeDescendants"].clone());
                }
                harness.send(json!({ "type": "closeJob", "operationId": operation }));
            }
        }
        assert!(
            counted.is_empty(),
            "{} of {} exit replies counted a process: {counted:?}",
            counted.len(),
            ROUNDS * CONCURRENT
        );
    }

    #[test]
    fn ten_thousand_sequential_operations_leave_the_session_maps_bounded() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let program = test_exe();
        for _ in 0..10_000 {
            let read = uuid();
            let bootstrap = harness
                .contexts
                .create(ContextKind::GitProbe, &program, Instant::now())
                .expect("gitProbe context");
            let call = uuid();
            harness.send(json!({
                "type": "identity", "callId": call, "operationId": read, "contextKind": "gitProbe",
                "bootstrapId": bootstrap, "paths": [program],
            }));
            assert_eq!(harness.reply(&call)["type"], "identity");
            harness.contexts.destroy(&bootstrap);
            harness.send(json!({ "type": "closeJob", "operationId": read }));
            let mutation = uuid();
            harness.started(&mutation, &workspace);
            assert_eq!(harness.requests.ended(&mutation, false), Ok(()));
        }
        let state = harness.requests.state();
        assert!(state.inactive.len() <= INACTIVE_OPERATIONS, "inactive");
        assert!(state.owners.len() <= 1, "owners");
        assert!(state.started.is_empty(), "started");
        assert!(state.calls.is_empty(), "calls");
        assert!(state.walks.is_empty(), "walks");
        assert_eq!(harness.requests.active_walks(), 0, "walk threads");
    }

    #[test]
    fn an_ended_frame_for_an_empty_job_closes_it() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let call = harness.run(&operation, &workspace, &["sleep", "10"]);
        harness.exit(&call, WAIT).expect("exit");
        harness.started(&operation, &workspace);
        assert_eq!(harness.requests.ended(&operation, false), Ok(()));
        assert!(!harness.jobs.is_lingering(&operation));
        assert!(
            harness.jobs.job_handle(&operation).is_none(),
            "the empty Job closes"
        );
    }

    #[test]
    fn an_ended_frame_while_a_grandchild_sleeps_moves_the_job_to_the_lingering_set() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let call = harness.run(
            &operation,
            &workspace,
            &["grandchild", "1", "60000", "exit"],
        );
        let grandchild = Proc::open(
            harness
                .output_line(&call, "stdout", "GRANDCHILD")
                .parse()
                .expect("pid"),
        );
        harness.exit(&call, WAIT).expect("exit");
        harness.started(&operation, &workspace);
        assert_eq!(harness.requests.ended(&operation, false), Ok(()));
        assert!(harness.jobs.is_lingering(&operation), "the Job lingers");
        assert!(
            ends_by_test(grandchild.handle),
            "ended never began to end the grandchild"
        );
    }

    #[test]
    fn a_service_exit_closes_every_operation_job_outside_the_lingering_set() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let lingering = uuid();
        let call = harness.run(
            &lingering,
            &workspace,
            &["grandchild", "1", "60000", "exit"],
        );
        let grandchild = Proc::open(
            harness
                .output_line(&call, "stdout", "GRANDCHILD")
                .parse()
                .expect("pid"),
        );
        harness.exit(&call, WAIT).expect("exit");
        harness.started(&lingering, &workspace);
        assert_eq!(harness.requests.ended(&lingering, false), Ok(()));
        let running = harness.run(&uuid(), &workspace, &["sleep", "60000"]);
        let child = Proc::open(
            harness
                .output_line(&running, "stdout", "PID")
                .parse()
                .expect("pid"),
        );
        harness.requests.service_exited();
        assert!(
            child.exits_within(CLOSE_BOUND),
            "the running operation Job closes"
        );
        assert!(harness.jobs.is_lingering(&lingering));
        assert!(
            ends_by_test(grandchild.handle),
            "the service exit never began to end the lingering Job"
        );
    }

    #[test]
    fn an_ended_frame_without_a_started_reply_changes_nothing() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let call = harness.run(
            &operation,
            &workspace,
            &["grandchild", "1", "60000", "exit"],
        );
        let grandchild = Proc::open(
            harness
                .output_line(&call, "stdout", "GRANDCHILD")
                .parse()
                .expect("pid"),
        );
        harness.exit(&call, WAIT).expect("exit");
        assert_eq!(harness.requests.ended(&operation, false), Err(INVALID));
        assert!(
            !harness.jobs.is_lingering(&operation),
            "a read Job never lingers"
        );
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        assert!(
            grandchild.exits_within(CLOSE_BOUND),
            "closeJob still ends the read Job"
        );
    }

    #[test]
    fn a_mutation_run_needs_a_started_reply_with_a_marker() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let mutation = |call: &str| {
            run_body(
                call,
                &operation,
                &workspace,
                &["sleep", "10"],
                "mutation",
                json!({ "deadlineMs": 30_000 }),
            )
        };
        let early = uuid();
        harness.send(mutation(&early));
        assert_eq!(
            harness.reply(&early),
            refused(&early, "INVALID_REQUEST"),
            "no started reply"
        );
        harness.started(&operation, &workspace);
        let call = uuid();
        harness.send(mutation(&call));
        assert_eq!(
            harness.exit(&call, WAIT).expect("exit").1["exitCode"],
            0,
            "after the started reply"
        );
        assert_eq!(harness.requests.ended(&operation, false), Ok(()));
    }

    #[test]
    fn the_exit_reply_follows_the_child_exit_not_pipe_end_of_file() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let result = harness.fixture.path("late-writer.txt");
        let exit_file = harness.fixture.path("exit.txt");
        let operation = uuid();
        let mode = [
            "pipe-holder",
            "3000",
            "67108864",
            result.to_str().expect("path"),
            exit_file.to_str().expect("path"),
        ];
        let call = harness.run(&operation, &workspace, &mode);
        let (arrived, exit) = harness
            .exit(&call, WAIT)
            .expect("an exit reply before pipe end-of-file");
        let wall = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_millis()
            - arrived.elapsed().as_millis();
        let child_exit: u128 = wait_file(&exit_file, "", WAIT)
            .and_then(|t| t.parse().ok())
            .expect("exit file");
        assert!(
            wall.saturating_sub(child_exit) < 1000,
            "the exit reply arrives within 1 s of the child exit"
        );
        assert_eq!(exit["exitCode"], 0, "discarded bytes count toward no cap");
        assert_eq!(
            exit["activeDescendants"], 1,
            "the grandchild holds the pipes"
        );
        let replies = harness.replies_for(&call);
        let last = replies
            .iter()
            .position(|(_, v)| v["type"] == "exit")
            .expect("exit");
        assert_eq!(last, replies.len() - 1, "the exit reply is the last reply");
        let stdout = String::from_utf8_lossy(&harness.output(&call, "stdout")).into_owned();
        let stderr = String::from_utf8_lossy(&harness.output(&call, "stderr")).into_owned();
        assert!(
            stdout.contains("BEFORE stdout") && stderr.contains("BEFORE stderr"),
            "every byte before the exit arrives before the exit reply"
        );
        let written = wait_file(&result, "", Duration::from_secs(120))
            .expect("the grandchild finishes its writes");
        assert!(
            written.starts_with("ok"),
            "the grandchild never blocks or fails on a write: {written}"
        );
        // The grandchild stays. The Job close ends it, so both pipe readers reach end-of-file.
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        assert!(harness.settled(), "every thread of the shell side ended");
        assert_eq!(
            harness.replies_for(&call).len(),
            replies.len(),
            "no byte after the exit is forwarded"
        );
        let late = |bytes: Vec<u8>| bytes.windows(64).any(|w| w.iter().all(|&b| b == b'g'));
        assert!(
            !late(harness.output(&call, "stdout")) && !late(harness.output(&call, "stderr")),
            "no grandchild byte is forwarded"
        );
        assert!(
            harness.requests.peak_queued_chunks() <= QUEUED_CHUNKS_PER_STREAM,
            "the shell queues none of the discarded bytes"
        );
    }

    #[test]
    fn a_lingering_count_request_returns_the_tag_count_without_process_detail() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let common = workspace.worktree.join(".git");
        let operation = uuid();
        let call = harness.run(
            &operation,
            &workspace,
            &["grandchild", "2", "60000", "exit"],
        );
        harness.requests.tag(
            &operation,
            Mutation::Commit,
            crate::bootstrap::PhysicalIdentity::Windows(read_identity(&common).expect("identity")),
        );
        harness.exit(&call, WAIT).expect("exit");
        assert_eq!(harness.requests.ended(&operation, false), Ok(()));
        let count = uuid();
        harness.send(json!({ "type": "lingeringCount", "callId": count, "operationId": uuid(), "commonDirectory": common }));
        assert_eq!(
            harness.reply(&count),
            json!({ "type": "lingeringCount", "callId": count, "count": 2 })
        );
        let unreadable = uuid();
        harness.send(json!({ "type": "lingeringCount", "callId": unreadable, "operationId": uuid(), "commonDirectory": harness.fixture.path("absent") }));
        assert_eq!(
            harness.reply(&unreadable),
            json!({ "type": "lingeringCount", "callId": unreadable, "count": 0 })
        );
    }

    // ---- Identity requests ----

    pub(crate) fn junction(link: &Path, target: &Path) -> bool {
        Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }

    #[test]
    fn an_identity_request_returns_the_bootstrap_identity_and_follows_a_junction() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let target = workspace.worktree.join(".git");
        let link = harness.fixture.path("link");
        if !junction(&link, &target) {
            println!("SKIP: junction creation (mklink /J) failed");
            return;
        }
        let held = harness.fixture.path("held.txt");
        let _holder = {
            use std::os::windows::fs::OpenOptionsExt;
            std::fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .share_mode(0)
                .open(&held)
                .expect("hold without sharing")
        };
        // Win32 `CreateFileW` refuses `<` in a name with `ERROR_INVALID_NAME`, which is no not-found result.
        let invalid = harness.fixture.path("a<b");
        let call = uuid();
        harness.send(json!({
            "type": "identity", "callId": call, "operationId": uuid(), "contextKind": "registeredOperation",
            "gitInstallationId": workspace.git, "repositoryId": workspace.repository,
            "paths": [target, link, held, harness.fixture.path("absent"), harness.fixture.path("absent").join("child"), invalid],
        }));
        let expected = read_identity(&target).expect("bootstrap identity").reply();
        let reply = harness.reply(&call);
        assert_eq!(reply["type"], "identity");
        let identities = reply["identities"].as_array().expect("identities");
        assert_eq!(identities.len(), 6, "one entry per path, in order");
        assert_eq!(identities[0], expected, "the bootstrap identity");
        assert_eq!(
            identities[1], expected,
            "a junction gives the identity of its target"
        );
        assert_eq!(
            identities[2],
            read_identity(&held).expect("identity").reply(),
            "attribute-only access opens a file held without sharing"
        );
        assert_eq!(
            identities[3],
            json!({ "code": "UNSUPPORTED_REPOSITORY", "reason": "absent" }),
            "ERROR_FILE_NOT_FOUND"
        );
        assert_eq!(
            identities[4],
            json!({ "code": "UNSUPPORTED_REPOSITORY", "reason": "absent" }),
            "ERROR_PATH_NOT_FOUND"
        );
        assert_eq!(
            identities[5],
            json!({ "code": "UNSUPPORTED_REPOSITORY" }),
            "another failed open"
        );
    }

    #[test]
    fn an_all_zero_or_all_ones_file_id_gives_unsupported_repository() {
        assert_eq!(
            Identity::checked(0x4474_2150_7421_4650, [0; 16]),
            Err("UNSUPPORTED_REPOSITORY"),
            "not supported"
        );
        assert_eq!(
            Identity::checked(0x4474_2150_7421_4650, [0xff; 16]),
            Err("UNSUPPORTED_REPOSITORY"),
            "cannot be established"
        );
        let mut id = [0u8; 16];
        id[0] = 1;
        assert_eq!(
            Identity::checked(7, id),
            Ok(Identity {
                volume_serial: 7,
                file_id: id
            })
        );
    }

    #[test]
    fn identity_requests_refuse_nine_paths_a_nul_and_an_overlong_path() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let at_limit = format!(r"C:\{}", "a".repeat(PATH_UNITS - 3));
        assert_eq!(at_limit.encode_utf16().count(), PATH_UNITS);
        let above = format!("{at_limit}a");
        for (name, paths, refused_code) in [
            (
                "nine paths",
                json!(vec![workspace.worktree.clone(); IDENTITY_PATHS + 1]),
                true,
            ),
            (
                "a path with NUL",
                json!([format!("{}\u{0}x", workspace.worktree.display())]),
                true,
            ),
            ("a path above 32,767 units", json!([above]), true),
            (
                "eight paths",
                json!(vec![workspace.worktree.clone(); IDENTITY_PATHS]),
                false,
            ),
        ] {
            let call = uuid();
            harness.send(json!({
                "type": "identity", "callId": call, "operationId": uuid(), "contextKind": "registeredOperation",
                "gitInstallationId": workspace.git, "repositoryId": workspace.repository, "paths": paths,
            }));
            let reply = harness.reply(&call);
            if refused_code {
                assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{name}");
            } else {
                assert_eq!(
                    reply["identities"].as_array().map(Vec::len),
                    Some(IDENTITY_PATHS),
                    "{name}"
                );
            }
        }
    }

    // ---- File facts (contract §6 "File facts") ----

    fn file_facts_body(call: &str, workspace: &Workspace, files: Value) -> Value {
        json!({
            "type": "fileFacts", "callId": call, "operationId": uuid(), "contextKind": "registeredOperation",
            "gitInstallationId": workspace.git, "repositoryId": workspace.repository, "digest": true, "files": files,
        })
    }

    /// Registers the test binary as Git and a repository with the three roots as given.
    /// `register` reads the Git directory, so the roots replace the paths of a real folder after it.
    fn register_roots(harness: &Harness, roots: [&str; 3]) -> Workspace {
        let git = harness.register_git(&test_exe());
        let worktree = harness.fixture.path(&uuid());
        std::fs::create_dir_all(worktree.join(".git")).expect("discovery folder");
        let repository = harness.register_repository(&git, &worktree);
        {
            let mut state = harness.requests.state();
            let bound = state.repositories.get_mut(&repository).expect("bound");
            let [root, git_directory, common_directory] = roots.map(PathBuf::from);
            bound.worktree_root = root;
            bound.git_directory = git_directory;
            bound.common_directory = common_directory;
        }
        Workspace {
            git,
            repository,
            worktree,
        }
    }

    #[test]
    fn file_fact_requests_that_break_a_field_rule_get_refused_invalid_request() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let entry = |path: Value| json!({ "root": "gitDirectory", "path": path });
        let files = |path: Value| set("files", json!([entry(path)]));
        let cases: Vec<(&str, Edit)> = vec![
            ("component ..", files(json!(["hooks", ".."]))),
            (r"component a\b", files(json!([r"a\b"]))),
            ("component x:y", files(json!(["x:y"]))),
            ("component nul", files(json!(["nul"]))),
            ("component x.", files(json!(["x."]))),
            (
                "component of 256 UTF-16 units",
                files(json!(["\u{1f600}".repeat(128)])),
            ),
            ("no component", files(json!([]))),
            ("a component that is no string", files(json!([1]))),
            (
                "root home",
                set("files", json!([{ "root": "home", "path": ["h.sh"] }])),
            ),
            (
                "an entry with another key",
                set(
                    "files",
                    json!([{ "root": "gitDirectory", "path": ["hooks"], "x": 1 }]),
                ),
            ),
            ("no entry", set("files", json!([]))),
            (
                "65 entries",
                set("files", json!(vec![entry(json!(["hooks"])); 65])),
            ),
            ("no digest", remove("digest")),
            ("digest that is no boolean", set("digest", json!(1))),
            (
                "a discovery context",
                both(
                    set("contextKind", json!("repositoryDiscovery")),
                    set("bootstrapId", json!(uuid())),
                ),
            ),
            ("an unknown field", set("extra", json!(1))),
            (
                "an operation ID that is no identifier",
                set("operationId", json!("x")),
            ),
        ];
        expect_refusals(
            &harness,
            |call| file_facts_body(call, &workspace, json!([entry(json!(["hooks"]))])),
            cases,
            "INVALID_REQUEST",
        );
    }

    #[test]
    fn an_unbound_or_released_repository_id_gets_unknown_target() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let files = json!([{ "root": "gitDirectory", "path": ["hooks"] }]);
        let bound = uuid();
        harness.send(file_facts_body(&bound, &workspace, files.clone()));
        assert_eq!(
            harness.reply(&bound),
            json!({ "type": "fileFacts", "callId": bound, "facts": [{ "kind": "absent" }] })
        );
        let unbound = Workspace {
            git: workspace.git.clone(),
            repository: uuid(),
            worktree: workspace.worktree.clone(),
        };
        let call = uuid();
        harness.send(file_facts_body(&call, &unbound, files.clone()));
        assert_eq!(harness.reply(&call), refused(&call, "UNKNOWN_TARGET"));
        harness.send(json!({ "type": "release", "repositoryId": workspace.repository }));
        let released = uuid();
        harness.send(file_facts_body(&released, &workspace, files));
        assert_eq!(
            harness.reply(&released),
            refused(&released, "UNKNOWN_TARGET")
        );
    }

    #[test]
    fn a_file_facts_reply_holds_one_fact_per_entry_in_order_and_never_follows_a_junction() {
        use std::os::windows::fs::MetadataExt;

        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let hooks = workspace.worktree.join(".git").join("hooks");
        std::fs::create_dir(&hooks).expect("hooks");
        std::fs::write(hooks.join("pre-commit"), "abc").expect("hook");
        let outside = harness.fixture.path("outside");
        std::fs::create_dir(&outside).expect("outside");
        std::fs::write(outside.join("pre-commit"), "outside").expect("outside hook");
        if !junction(&hooks.join("linked"), &outside) {
            println!("SKIP fileFacts junction: missing capability ntfs-junction (unverified)");
            return;
        }
        let call = uuid();
        harness.send(file_facts_body(
            &call,
            &workspace,
            json!([
                { "root": "gitDirectory", "path": ["hooks", "linked", "pre-commit"] },
                { "root": "worktreeRoot", "path": [".git", "hooks", "pre-commit"] },
            ]),
        ));
        let metadata = std::fs::metadata(hooks.join("pre-commit")).expect("metadata");
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "fileFacts", "callId": call, "facts": [
                { "kind": "link", "component": 2, "tag": "junction", "target": format!(r"\??\{}", outside.display()), "relative": false },
                { "kind": "file", "size": 3, "lastWrite": metadata.last_write_time().to_string(), "digest": crate::file_facts::tests::ABC },
            ] })
        );
    }

    #[test]
    fn common_directory_reads_below_the_main_git_directory_after_a_linked_worktree_registration() {
        let harness = Harness::child();
        let common = harness.fixture.path("main").join(".git");
        let git_directory = common.join("worktrees").join("linked");
        let worktree = harness.fixture.path("linked");
        std::fs::create_dir_all(common.join("hooks")).expect("hooks");
        std::fs::create_dir_all(&git_directory).expect("worktree administration folder");
        std::fs::create_dir(&worktree).expect("linked worktree");
        std::fs::write(common.join("hooks").join("pre-commit"), "abc").expect("hook");
        std::fs::write(git_directory.join("commondir"), "../..\n").expect("commondir");
        let text = |path: &Path| path.to_str().expect("UTF-8 fixture path").to_string();
        let workspace = register_roots(
            &harness,
            [&text(&worktree), &text(&git_directory), &text(&common)],
        );
        let call = uuid();
        harness.send(file_facts_body(
            &call,
            &workspace,
            json!([
                { "root": "commonDirectory", "path": ["hooks", "pre-commit"] },
                { "root": "gitDirectory", "path": ["hooks", "pre-commit"] },
                { "root": "gitDirectory", "path": ["commondir"] },
                { "root": "worktreeRoot", "path": ["hooks"] },
            ]),
        ));
        let facts = harness.reply(&call)["facts"].clone();
        assert_eq!(facts[0]["digest"], crate::file_facts::tests::ABC, "{facts}");
        assert_eq!(facts[1], json!({ "kind": "absent" }), "{facts}");
        assert_eq!(facts[2]["size"], 6, "{facts}");
        assert_eq!(facts[3], json!({ "kind": "absent" }), "{facts}");
    }

    #[test]
    fn a_windows_git_never_reads_the_file_facts_of_a_wsl_repository() {
        let harness = Harness::child();
        for root in [
            r"\\wsl$\Ubuntu\home\u\repo",
            r"\\WSL.localhost\Ubuntu\home\u\repo",
        ] {
            let git_directory = format!(r"{root}\.git");
            let workspace = register_roots(&harness, [root, &git_directory, &git_directory]);
            let call = uuid();
            harness.send(file_facts_body(
                &call,
                &workspace,
                json!([{ "root": "gitDirectory", "path": ["hooks", "pre-commit"] }]),
            ));
            assert_eq!(
                harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{root}"
            );
        }
    }

    /// Contract §11: a WSL repository never runs Git for Windows. No distro has this name, so no process reaches WSL.
    /// Contract §6 "Repository binding": each registered run needs the registered Git directory, and its Git never looks above the worktree.
    #[test]
    fn a_registered_run_gets_the_ceiling_and_refuses_another_git_directory() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let run = || harness.run(&uuid(), &workspace, &["env", "GIT_CEILING_DIRECTORIES"]);
        let line = harness.output_line(&run(), "stdout", "ENV");
        let above = workspace.worktree.parent().expect("parent");
        assert_eq!(
            serde_json::from_str::<Value>(&line).expect("ENV"),
            json!({ "GIT_CEILING_DIRECTORIES": above })
        );

        let git_directory = workspace.worktree.join(".git");
        std::fs::remove_dir(&git_directory).expect("remove");
        let call = run();
        assert_eq!(
            harness.reply(&call),
            refused(&call, "REPOSITORY_UNAVAILABLE"),
            "gone"
        );
        // A new folder at the same path has another file ID.
        std::fs::create_dir(&git_directory).expect("create");
        let call = run();
        assert_eq!(
            harness.reply(&call),
            refused(&call, "REPOSITORY_UNAVAILABLE"),
            "replaced"
        );
    }

    #[test]
    fn a_windows_git_never_runs_in_a_registered_wsl_repository() {
        let harness = Harness::child();
        let root = r"\\wsl.localhost\Arbareto-No-Distro\home\u\repo";
        let git_directory = format!(r"{root}\.git");
        let workspace = register_roots(&harness, [root, &git_directory, &git_directory]);
        let (call, operation) = (uuid(), uuid());
        harness.send(run_body(
            &call,
            &operation,
            &workspace,
            &["status"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        assert!(
            harness.jobs.job_handle(&operation).is_none(),
            "no Job, so no process"
        );
    }

    // ---- WSL frames (gaps.md W1 to W4) ----

    const WSL_GUID: &str = "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}";
    const WSL_PATH: &str = r"\\wsl.localhost\Ubuntu-24.04\home\u\repo";
    /// The identity probe output of a repository `register`: the context path, then the Git directory.
    const REGISTER_IDS: &[u8] =
        b"Sid 4242 ef53:fedc9aa3bd65bc57\nid 4243 ef53:fedc9aa3bd65bc57\n";

    /// The Git directory of `REGISTER_IDS`.
    fn wsl_git_directory() -> wsl::WslIdentity {
        wsl::WslIdentity {
            guid: WSL_GUID.to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "4243".to_string(),
        }
    }

    /// The reference distro probe output with Git 2.55.0 and the context path lines.
    fn wsl_probe_output(change: &[(&str, &str)]) -> String {
        let mut lines: Vec<(String, String)> = [
            ("path git", "/usr/bin/git"),
            ("magic git", "ELF"),
            ("path systemd-run", "/usr/bin/systemd-run"),
            ("magic systemd-run", "ELF"),
            ("path systemctl", "/usr/bin/systemctl"),
            ("magic systemctl", "ELF"),
            ("path setsid", "/usr/bin/setsid"),
            ("magic setsid", "ELF"),
            ("path stat", "/usr/bin/stat"),
            ("magic stat", "ELF"),
            ("path env", "/usr/bin/env"),
            ("magic env", "ELF"),
            ("path perl", "/usr/bin/perl"),
            ("magic perl", "ELF"),
            ("path sha256sum", "/usr/bin/sha256sum"),
            ("magic sha256sum", "ELF"),
            ("pathenv", "/usr/bin"),
            ("version", "git version 2.55.0"),
            ("gitfs", "ef53:fedc9aa3bd65bc57"),
            ("gitfile", "43750:4066232:1751487822"),
            ("selfs", "ef53:fedc9aa3bd65bc57"),
            ("selino", "4242"),
            ("selstat", "ok"),
            ("scope", "0"),
            ("noexpand", "0"),
            ("verbatim", "0"),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        for (key, value) in change {
            if let Some(line) = lines.iter_mut().find(|(k, _)| k == key) {
                line.1 = value.to_string();
            }
        }
        lines.iter().map(|(k, v)| format!("{k} {v}\n")).collect()
    }

    /// The supervisor of the operation Jobs and the test child mode with its arguments.
    type ChildMode = (Arc<Supervisor>, Vec<String>);

    /// Answers each WSL process of every operation with the next scripted output, and records the commands.
    #[derive(Clone, Default)]
    struct ScriptHost {
        outputs: Arc<Mutex<VecDeque<Option<wsl::Output>>>>,
        commands: Arc<Mutex<Vec<wsl::Command>>>,
        /// While true, each process waits before it records its command.
        held: Arc<(Mutex<bool>, Condvar)>,
        /// The processes that wait in `held`.
        waiting: Arc<AtomicUsize>,
        /// While set, each walk process is a sleeping test child in the operation Job, and the product wait ends it.
        slow: Arc<Mutex<Option<Arc<Supervisor>>>>,
        /// While set, each `start` runs this test child mode in the operation Job as the `wsl.exe` of a `run`.
        /// The run reads the child stderr as stdout, because libtest writes its own lines to the child stdout.
        child: Arc<Mutex<Option<ChildMode>>>,
        /// The operation of this host. `set_wsl_hosts` gives one host to each operation.
        operation: String,
        /// The pause of each next process before its output, in order.
        pauses: Arc<Mutex<VecDeque<Duration>>>,
    }

    impl ScriptHost {
        fn hold(&self, held: bool) {
            *self.held.0.lock().expect("held") = held;
            self.held.1.notify_all();
        }

        fn push(&self, exit_code: u32, stdout: &[u8]) {
            self.outputs
                .lock()
                .expect("outputs")
                .push_back(Some(wsl::Output {
                    exit_code: Some(exit_code),
                    stdout: stdout.to_vec(),
                }));
        }

        fn commands(&self) -> Vec<wsl::Command> {
            self.commands.lock().expect("commands").clone()
        }
    }

    impl wsl::Host for ScriptHost {
        fn run(&self, command: &wsl::Command) -> Option<wsl::Output> {
            let (held, changed) = &*self.held;
            self.waiting.fetch_add(1, Ordering::SeqCst);
            let _ = changed
                .wait_timeout_while(held.lock().expect("held"), WAIT, |held| *held)
                .expect("held");
            self.waiting.fetch_sub(1, Ordering::SeqCst);
            self.commands
                .lock()
                .expect("commands")
                .push(command.clone());
            let pause = self.pauses.lock().expect("pauses").pop_front();
            std::thread::sleep(pause.unwrap_or_default());
            self.outputs
                .lock()
                .expect("outputs")
                .pop_front()
                .expect("scripted output")
        }

        fn keys(&self) -> Vec<wsl::Key> {
            vec![wsl::Key {
                guid: WSL_GUID.to_string(),
                name: "Ubuntu-24.04".to_string(),
                version: 2,
            }]
        }

        /// Records the Git command. Without `child`, it starts nothing, so the `run` ends refused.
        fn start(
            &self,
            command: &wsl::Command,
        ) -> Result<crate::spawn::Spawned, crate::spawn::SpawnError> {
            self.commands
                .lock()
                .expect("commands")
                .push(command.clone());
            let Some((jobs, mode)) = self.child.lock().expect("child").clone() else {
                return Err(crate::spawn::SpawnError::OwnershipFailed);
            };
            let mode: Vec<&str> = mode.iter().map(String::as_str).collect();
            let arguments = crate::jobs::tests::child_arguments(&mode);
            let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
            let directory = std::env::temp_dir();
            let request = SpawnRequest {
                program: &test_exe(),
                arguments: &arguments,
                environment: &environment,
                current_dir: &directory,
                wsl: false,
                input: Input::Closed,
            };
            let spawned = jobs
                .with_job(&self.operation, |job| spawn(&request, job))
                .unwrap_or(Err(crate::spawn::SpawnError::OwnershipFailed))?;
            Ok(crate::spawn::Spawned {
                stdout: spawned.stderr,
                stderr: spawned.stdout,
                ..spawned
            })
        }

        fn anchor(&self, command: &wsl::Command) -> Result<(), crate::spawn::SpawnError> {
            self.commands
                .lock()
                .expect("commands")
                .push(command.clone());
            Ok(())
        }

        fn run_walk(
            &self,
            command: &wsl::Command,
            cap: usize,
            deadline: Duration,
            stop: HANDLE,
        ) -> wsl::Ended {
            let slow = self.slow.lock().expect("slow").clone();
            let Some(jobs) = slow else {
                return wsl::Ended {
                    output: self.run(command),
                    deadline: false,
                    process: None,
                };
            };
            let arguments = crate::jobs::tests::child_arguments(&["sleep", "60000"]);
            let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
            let directory = std::env::temp_dir();
            let request = SpawnRequest {
                program: &test_exe(),
                arguments: &arguments,
                environment: &environment,
                current_dir: &directory,
                wsl: false,
                input: Input::Closed,
            };
            // As in `OperationHost`, a Job that closes during the start gives no output.
            let Ok(Ok(spawned)) = jobs.with_job(&self.operation, |job| spawn(&request, job)) else {
                return wsl::Ended {
                    output: None,
                    deadline: false,
                    process: None,
                };
            };
            // A test closes the Job after it sees this record, so the record needs a running child.
            self.commands
                .lock()
                .expect("commands")
                .push(command.clone());
            wsl::collect(spawned, cap, deadline, Some(stop))
        }
    }

    struct WslHarness {
        harness: Harness,
        host: ScriptHost,
        saved: Arc<Mutex<Vec<SavedWslGit>>>,
        /// The answer of the store: false for a failed save.
        stores: Arc<AtomicBool>,
        confirmations: Arc<Mutex<Vec<String>>>,
    }

    fn wsl_harness(approve: bool) -> WslHarness {
        wsl_harness_with(approve, Harness::child())
    }

    fn wsl_harness_with(approve: bool, harness: Harness) -> WslHarness {
        let host = ScriptHost::default();
        let shared = host.clone();
        harness.requests.set_wsl_hosts(Box::new(move |operation| {
            let mut host = shared.clone();
            host.operation = operation.to_string();
            Box::new(host)
        }));
        let saved = Arc::new(Mutex::new(Vec::new()));
        let store = Arc::clone(&saved);
        let stores = Arc::new(AtomicBool::new(true));
        let stored = Arc::clone(&stores);
        harness.requests.set_wsl_store(Box::new(move |git| {
            store.lock().expect("saved").push(git);
            stored.load(Ordering::SeqCst)
        }));
        let confirmations = Arc::new(Mutex::new(Vec::new()));
        let shown = Arc::clone(&confirmations);
        harness
            .requests
            .set_wsl_confirmation(Box::new(move |distro, git, version| {
                shown
                    .lock()
                    .expect("shown")
                    .push(format!("{distro} {git} {version}"));
                approve
            }));
        WslHarness {
            harness,
            host,
            saved,
            stores,
            confirmations,
        }
    }

    impl WslHarness {
        fn context(&self) -> String {
            self.harness
                .contexts
                .create(
                    ContextKind::RepositoryDiscovery,
                    Path::new(WSL_PATH),
                    Instant::now(),
                )
                .expect("pending WSL context")
        }

        fn probe(&self, operation: &str, bootstrap_id: &str) -> Value {
            let call = uuid();
            self.harness.send(json!({ "type": "wslProbe", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id, "distro": "Ubuntu-24.04", "limits": { "deadlineMs": 60000 } }));
            self.harness
                .wait_reply(WAIT, |v| {
                    v["callId"] == call.as_str() && (v["type"] == "exit" || v["type"] == "refused")
                })
                .expect("exit")
                .1
        }

        fn register_git(&self, operation: &str, bootstrap_id: &str, git: &str) -> Value {
            let call = uuid();
            self.harness.send(json!({ "type": "register", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "confirm": true }));
            self.harness.reply(&call)
        }

        fn register_repository(
            &self,
            operation: &str,
            bootstrap_id: &str,
            git: &str,
            root: &str,
        ) -> Value {
            let call = uuid();
            let git_directory = format!(r"{root}\.git");
            self.harness.send(json!({ "type": "register", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "repositoryId": uuid(), "worktreeRoot": root, "gitDirectory": git_directory, "commonDirectory": git_directory }));
            self.harness.reply(&call)
        }
    }

    #[test]
    fn a_wsl_probe_binds_the_context_once_and_streams_its_output_as_run() {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id) = (uuid(), wsl.context());
        let output = wsl_probe_output(&[]);
        wsl.host.push(0, output.as_bytes());
        let exit = wsl.probe(&operation, &bootstrap_id);
        assert_eq!(exit["exitCode"], 0);
        let call = exit["callId"].as_str().expect("call").to_string();
        assert_eq!(wsl.harness.output(&call, "stdout"), output.as_bytes());
        // gaps.md W1: the probe gets the Linux path of the context as its one argument.
        let probe = &wsl.host.commands()[0];
        assert_eq!(
            probe.arguments,
            wsl::probe_command("Ubuntu-24.04", "/home/u/repo", &[]).arguments
        );
        assert_eq!(
            wsl.harness
                .contexts
                .get(&bootstrap_id, Instant::now())
                .expect("context")
                .identity,
            ContextIdentity::Wsl
        );
        // A second probe of a bound context is refused, and nothing runs.
        assert_eq!(
            wsl.probe(&operation, &bootstrap_id)["code"],
            "INVALID_REQUEST"
        );
        assert_eq!(wsl.host.commands().len(), 1);
    }

    /// gaps.md W1: the bind is reserved when the probe arrives, so a second probe in flight cannot bind the context again.
    #[test]
    fn a_second_wsl_probe_while_the_first_runs_is_refused_and_starts_nothing() {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id) = (uuid(), wsl.context());
        wsl.host.push(0, wsl_probe_output(&[]).as_bytes());
        wsl.host
            .push(0, wsl_probe_output(&[("selino", "9999")]).as_bytes());
        wsl.host.hold(true);
        let first = uuid();
        wsl.harness.send(json!({ "type": "wslProbe", "callId": first, "operationId": operation, "bootstrapId": bootstrap_id, "distro": "Ubuntu-24.04", "limits": { "deadlineMs": 60000 } }));
        let second = uuid();
        wsl.harness.send(json!({ "type": "wslProbe", "callId": second, "operationId": operation, "bootstrapId": bootstrap_id, "distro": "Ubuntu-24.04", "limits": { "deadlineMs": 60000 } }));
        let early = wsl
            .harness
            .wait_reply(Duration::from_secs(2), |v| v["callId"] == second.as_str())
            .map(|(_, v)| v);
        wsl.host.hold(false);
        assert_eq!(early, Some(refused(&second, "INVALID_REQUEST")));
        let exit = wsl
            .harness
            .wait_reply(WAIT, |v| {
                v["callId"] == first.as_str() && v["type"] == "exit"
            })
            .expect("exit")
            .1;
        assert_eq!(exit["exitCode"], 0);
        assert_eq!(wsl.host.commands().len(), 1);
        let state = wsl.harness.requests.state();
        let bound = state.wsl_bound.get(&bootstrap_id).expect("bound");
        assert_eq!(bound.identity.as_ref().expect("identity").inode, "4242");
    }

    /// Per-context and per-operation WSL state leaves with its context and with its operation.
    #[test]
    fn the_bound_facts_leave_with_their_context_and_the_unit_counter_with_its_operation() {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        wsl.host.push(0, b"Sid 4242 ef53:fedc9aa3bd65bc57\n");
        let call = uuid();
        wsl.harness.send(json!({
            "type": "identity", "callId": call, "operationId": operation, "contextKind": "repositoryDiscovery",
            "bootstrapId": bootstrap_id, "gitInstallationId": git, "paths": [WSL_PATH],
        }));
        wsl.harness.reply(&call);
        assert!(
            wsl.harness
                .requests
                .state()
                .wsl_units
                .contains_key(&operation)
        );
        wsl.harness.contexts.destroy(&bootstrap_id);
        // Any later context request prunes the facts of a destroyed context.
        let (other_operation, other) = (uuid(), wsl.context());
        assert_eq!(
            wsl.register_git(&other_operation, &other, &uuid())["code"],
            "INVALID_REQUEST"
        );
        wsl.harness
            .send(json!({ "type": "closeJob", "operationId": operation }));
        let state = wsl.harness.requests.state();
        assert!(!state.wsl_bound.contains_key(&bootstrap_id), "bound facts");
        assert!(!state.wsl_units.contains_key(&operation), "unit counter");
    }

    // ---- WSL walks (T212 decision W9, contract §6 "Walks") ----

    /// A registered WSL repository. Each later walk process is a sleeping test child in its operation Job.
    fn slow_wsl_repository(wsl: &WslHarness) -> (String, String) {
        let (operation, bootstrap_id, git) = bound_wsl(wsl);
        wsl.host.push(0, REGISTER_IDS);
        let (call, repository) = (uuid(), uuid());
        let git_directory = format!(r"{WSL_PATH}\.git");
        wsl.harness.send(json!({ "type": "register", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "repositoryId": repository, "worktreeRoot": WSL_PATH, "gitDirectory": git_directory, "commonDirectory": git_directory }));
        assert_eq!(wsl.harness.reply(&call)["result"], "approved");
        *wsl.host.slow.lock().expect("slow") = Some(Arc::clone(&wsl.harness.jobs));
        (git, repository)
    }

    fn wsl_facts_body(call: &str, operation: &str, git: &str, repository: &str) -> Value {
        json!({
            "type": "fileFacts", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
            "gitInstallationId": git, "repositoryId": repository, "digest": false,
            "files": [{ "root": "gitDirectory", "path": ["hooks", "pre-commit"] }],
        })
    }

    /// True when the sleeping walk child of `operation` started in its Job.
    fn walk_child_started(wsl: &WslHarness, operation: &str) -> bool {
        eventually(WAIT, || {
            wsl.harness.jobs.active_processes(operation) == Some(1)
        })
    }

    #[test]
    fn a_wsl_walk_past_its_deadline_replies_deadline_and_its_wsl_exe_ends() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let wsl = wsl_harness_with(true, harness);
        let (git, repository) = slow_wsl_repository(&wsl);
        let (call, operation) = (uuid(), uuid());
        wsl.harness
            .send(wsl_facts_body(&call, &operation, &git, &repository));
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "fileFacts", "callId": call, "deadline": "deadline" })
        );
        assert!(
            eventually(CLOSE_WAIT, || wsl.harness.jobs.active_processes(&operation)
                == Some(0)),
            "the walk Event ends the wsl.exe process"
        );
        assert!(eventually(CLOSE_WAIT, || wsl
            .harness
            .requests
            .active_walks()
            == 0));
        assert!(
            wsl.harness.jobs.job_handle(&operation).is_some(),
            "the stop never closes the operation Job"
        );
        assert!(
            wsl.harness.settled(),
            "every thread of the shell side ended"
        );
        assert_eq!(wsl.harness.replies_for(&call).len(), 1, "one reply");
    }

    #[test]
    fn a_canceled_wsl_walk_sends_no_reply_and_its_wsl_exe_ends() {
        let wsl = wsl_harness(true);
        let (git, _) = slow_wsl_repository(&wsl);
        let (operation, bootstrap_id) = (uuid(), wsl.context());
        wsl.host.push(0, wsl_probe_output(&[]).as_bytes());
        // An identity request in a bound WSL context of another operation.
        *wsl.host.slow.lock().expect("slow") = None;
        wsl.probe(&operation, &bootstrap_id);
        *wsl.host.slow.lock().expect("slow") = Some(Arc::clone(&wsl.harness.jobs));
        let call = uuid();
        wsl.harness.send(json!({
            "type": "identity", "callId": call, "operationId": operation, "contextKind": "repositoryDiscovery",
            "bootstrapId": bootstrap_id, "gitInstallationId": git, "paths": [WSL_PATH],
        }));
        assert!(walk_child_started(&wsl, &operation), "the walk child runs");
        wsl.harness
            .send(json!({ "type": "cancel", "callId": call }));
        assert!(
            eventually(CLOSE_WAIT, || wsl.harness.jobs.active_processes(&operation)
                == Some(0)),
            "the walk Event ends the wsl.exe process"
        );
        assert!(eventually(CLOSE_WAIT, || wsl
            .harness
            .requests
            .active_walks()
            == 0));
        assert!(
            wsl.harness.jobs.job_handle(&operation).is_some(),
            "cancel never closes the operation Job"
        );
        assert!(
            wsl.harness.settled(),
            "every thread of the shell side ended"
        );
        assert!(wsl.harness.replies_for(&call).is_empty(), "no reply");
    }

    #[test]
    fn close_job_stops_a_wsl_walk_without_a_reply() {
        let wsl = wsl_harness(true);
        let (git, repository) = slow_wsl_repository(&wsl);
        let (call, operation) = (uuid(), uuid());
        wsl.harness
            .send(wsl_facts_body(&call, &operation, &git, &repository));
        assert!(walk_child_started(&wsl, &operation), "the walk child runs");
        wsl.harness
            .send(json!({ "type": "closeJob", "operationId": operation }));
        assert!(
            eventually(CLOSE_WAIT, || wsl.harness.requests.active_walks() == 0),
            "closeJob stops the walk"
        );
        assert!(
            wsl.harness.settled(),
            "every thread of the shell side ended"
        );
        assert!(wsl.harness.replies_for(&call).is_empty(), "no reply");
    }

    // ---- T325: WSL file work (contract §6 "WSL file work", "Index digest in a read") ----

    const HEX_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    /// The SHA-256 of the one byte 0xff.
    const HEX_FF: &str = "a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89";

    /// A registered WSL repository whose walks take the scripted outputs.
    fn wsl_repository(wsl: &WslHarness) -> (String, String) {
        let (operation, bootstrap_id, git) = bound_wsl(wsl);
        wsl.host.push(0, REGISTER_IDS);
        let (call, repository) = (uuid(), uuid());
        let git_directory = format!(r"{WSL_PATH}\.git");
        wsl.harness.send(json!({ "type": "register", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "repositoryId": repository, "worktreeRoot": WSL_PATH, "gitDirectory": git_directory, "commonDirectory": git_directory }));
        assert_eq!(wsl.harness.reply(&call)["result"], "approved");
        (git, repository)
    }

    fn wsl_files_body(call: &str, git: &str, repository: &str, fields: Value) -> Value {
        let mut body = json!({
            "type": "wslFiles", "callId": call, "operationId": uuid(), "contextKind": "registeredOperation",
            "gitInstallationId": git, "repositoryId": repository,
        });
        let Value::Object(fields) = fields else {
            panic!("fields")
        };
        body.as_object_mut().expect("body").extend(fields);
        body
    }

    /// The lock token of contract §4 "WSL index publication": 64 lowercase hex digits.
    const TOKEN: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

    fn lock_fields() -> Value {
        json!({ "mode": "lock", "bound": "MUTATION_RAW_INDEX_BYTES", "token": TOKEN })
    }

    fn stdin_of(command: &wsl::Command) -> Vec<u8> {
        match &command.stdin {
            wsl::Stdin::Bytes(bytes) => bytes.clone(),
            other => panic!("stdin bytes, not {other:?}"),
        }
    }

    #[test]
    fn a_wsl_files_request_runs_the_perl_text_with_the_bound_and_maps_its_records() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let mut records =
            format!("Sfile\x003\x000\x00sha256\x00{HEX_A}\x00link\x001\x001\x00").into_bytes();
        records.push(0xff);
        records.extend_from_slice(b"file\x001048577\x001\x00bound\x00");
        wsl.host.push(0, &records);
        let call = uuid();
        wsl.harness.send(wsl_files_body(
            &call,
            &git,
            &repository,
            json!({ "mode": "digest", "bound": "COMPARED_RAW_VERSION_BYTES", "files": [
                { "root": "worktreeRoot", "path": ["a.txt"] },
                { "root": "worktreeRoot", "path": ["l"] },
                { "root": "gitDirectory", "path": ["hooks", "big"] },
            ] }),
        ));
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "wslFiles", "callId": call, "results": [
                { "kind": "file", "size": 3, "changed": false, "sha256": HEX_A },
                { "kind": "link", "component": 1, "targetBytes": "/w==", "sha256": HEX_FF },
                { "kind": "file", "size": 1_048_577, "changed": true, "bound": "COMPARED_RAW_VERSION_BYTES" },
            ] })
        );
        let probe = wsl.host.commands().last().expect("Perl text").clone();
        let texts = wsl::texts();
        assert!(probe.arguments.contains(&texts.wsl_files));
        assert!(probe.arguments.ends_with(&[
            "--".to_string(),
            "digest".to_string(),
            "/home/u/repo".to_string(),
            "/home/u/repo/.git".to_string(),
            "/home/u/repo/.git".to_string(),
            "/usr/bin/git".to_string(),
            "/usr/bin/sha256sum".to_string(),
        ]));
        assert_eq!(
            stdin_of(&probe),
            b"1048576\x000\x001\x00a.txt\x000\x001\x00l\x001\x002\x00hooks\x00big\x00"
        );

        // A mode with fields sends them after the bound. A failed probe gives the one result `error` 0 `other-error`.
        wsl.host.push(1, b"");
        let call = uuid();
        wsl.harness.send(wsl_files_body(&call, &git, &repository, json!({
            "mode": "publish", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-7",
            "lock": { "device": "2112", "inode": "57001" }, "token": TOKEN, "expected": HEX_A,
        })));
        assert_eq!(
            wsl.harness.reply(&call)["results"],
            json!([{ "kind": "error", "component": 0, "code": "other-error" }])
        );
        let probe = wsl.host.commands().last().expect("Perl text").clone();
        assert_eq!(
            stdin_of(&probe),
            format!("67108864\x00arbareto-candidate-7\x002112\x0057001\x00{TOKEN}\x00{HEX_A}\x00")
                .into_bytes()
        );

        // `remove` sends the name and then the lock device, inode, and token, or the expected digest.
        // The token-only lock form sends an empty device and inode.
        for (fields, input) in [
            (
                json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "lock": { "device": "2112", "inode": "57001" }, "token": TOKEN }),
                format!("67108864\x00index.lock\x002112\x0057001\x00{TOKEN}\x00"),
            ),
            (
                json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "token": TOKEN }),
                format!("67108864\x00index.lock\x00\x00\x00{TOKEN}\x00"),
            ),
            (
                json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-7", "expected": HEX_A }),
                format!("67108864\x00arbareto-candidate-7\x00{HEX_A}\x00"),
            ),
        ] {
            wsl.host.push(0, b"Sremoved\x00");
            let call = uuid();
            wsl.harness
                .send(wsl_files_body(&call, &git, &repository, fields));
            assert_eq!(
                wsl.harness.reply(&call)["results"],
                json!([{ "kind": "removed" }])
            );
            let probe = wsl.host.commands().last().expect("Perl text").clone();
            assert_eq!(stdin_of(&probe), input.into_bytes());
        }
    }

    #[test]
    fn each_wsl_files_mode_maps_its_records_and_a_broken_record_gives_other_error() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let entry = json!([{ "root": "worktreeRoot", "path": ["src", "a.txt"] }]);
        let oid = "b".repeat(40);
        let cases = [
            (
                json!({ "mode": "indexDigest", "bound": "MUTATION_RAW_INDEX_BYTES", "sharedIndex": oid }),
                format!("index\x00digest\x00104\x00{HEX_A}\x00bound\x00"),
                json!({ "kind": "index", "index": { "kind": "digest", "size": 104, "sha256": HEX_A }, "sharedIndex": { "kind": "bound" } }),
            ),
            (
                json!({ "mode": "hashObject", "bound": "WHOLE_FILE_STAGE_INPUT_BYTES", "files": entry }),
                format!("object\x0012\x00{HEX_A}\x00{oid}\x00exit\x000\x00exit\x000\x00"),
                json!({ "kind": "object", "size": 12, "sha256": HEX_A, "oid": oid, "gitExit": { "exitCode": 0 }, "hashExit": { "exitCode": 0 } }),
            ),
            (
                json!({ "mode": "hashObject", "bound": "WHOLE_FILE_STAGE_INPUT_BYTES", "files": entry }),
                format!("object\x0012\x00{HEX_A}\x00none\x00exit\x00128\x00exit\x000\x00"),
                json!({ "kind": "object", "size": 12, "sha256": HEX_A, "gitExit": { "exitCode": 128 }, "hashExit": { "exitCode": 0 } }),
            ),
            (
                json!({ "mode": "catFile", "bound": "WHOLE_FILE_STAGE_INPUT_BYTES", "files": entry, "oid": oid, "size": 0 }),
                format!("blob\x001\x00{HEX_A}\x001\x00signal\x0013\x00exit\x000\x00"),
                json!({ "kind": "blob", "size": 1, "sha256": HEX_A, "over": true, "gitExit": { "signal": 13 }, "hashExit": { "exitCode": 0 } }),
            ),
            (
                lock_fields(),
                "lock\x002112\x0057001\x00".to_string(),
                json!({ "kind": "lock", "device": "2112", "inode": "57001" }),
            ),
            (
                lock_fields(),
                "locked\x00".to_string(),
                json!({ "kind": "locked" }),
            ),
            (
                json!({ "mode": "candidate", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-7" }),
                format!(
                    "candidate\x00104\x00{HEX_A}\x001791410531\x00104\x00{HEX_A}\x001791410530\x00"
                ),
                json!({ "kind": "candidate", "index": { "size": 104, "sha256": HEX_A, "mtime": "1791410531" }, "candidate": { "size": 104, "sha256": HEX_A, "mtime": "1791410530" } }),
            ),
            (
                json!({ "mode": "publish", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-7", "lock": { "device": "1", "inode": "2" }, "token": TOKEN, "expected": HEX_A }),
                "notOwned\x00".to_string(),
                json!({ "kind": "notOwned" }),
            ),
            (
                json!({ "mode": "candidate", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-7" }),
                "bound\x00".to_string(),
                json!({ "kind": "bound" }),
            ),
            (
                lock_fields(),
                "bound\x00".to_string(),
                json!({ "kind": "error", "component": 0, "code": "other-error" }),
            ),
            (
                json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "lock": { "device": "1", "inode": "2" }, "token": TOKEN }),
                "removed\x00".to_string(),
                json!({ "kind": "removed" }),
            ),
            (
                json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-7", "expected": HEX_A }),
                "notOwned\x00".to_string(),
                json!({ "kind": "notOwned" }),
            ),
            (
                json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "lock": { "device": "1", "inode": "2" }, "token": TOKEN }),
                "mismatch\x00".to_string(),
                json!({ "kind": "error", "component": 0, "code": "other-error" }),
            ),
            // Broken records: a kind of another mode, an exit form without its number, a lock with a leading zero, and trailing bytes.
            (
                lock_fields(),
                "mismatch\x00".to_string(),
                json!({ "kind": "error", "component": 0, "code": "other-error" }),
            ),
            (
                json!({ "mode": "catFile", "bound": "WHOLE_FILE_STAGE_INPUT_BYTES", "files": entry, "oid": oid, "size": 0 }),
                format!("blob\x001\x00{HEX_A}\x001\x00signal\x00exit\x000\x00"),
                json!({ "kind": "error", "component": 0, "code": "other-error" }),
            ),
            (
                lock_fields(),
                "lock\x0002\x003\x00".to_string(),
                json!({ "kind": "error", "component": 0, "code": "other-error" }),
            ),
            (
                lock_fields(),
                "locked\x00locked\x00".to_string(),
                json!({ "kind": "error", "component": 0, "code": "other-error" }),
            ),
        ];
        for (fields, records, result) in cases {
            wsl.host.push(0, format!("S{records}").as_bytes());
            let call = uuid();
            wsl.harness
                .send(wsl_files_body(&call, &git, &repository, fields.clone()));
            assert_eq!(
                wsl.harness.reply(&call)["results"],
                json!([result]),
                "{fields} {records:?}"
            );
        }
        // T377: a valid record without the start byte.
        wsl.host.push(0, b"locked\x00");
        let call = uuid();
        wsl.harness
            .send(wsl_files_body(&call, &git, &repository, lock_fields()));
        assert_eq!(
            wsl.harness.reply(&call)["results"],
            json!([{ "kind": "error", "component": 0, "code": "other-error" }])
        );
    }

    #[test]
    fn a_wsl_file_facts_request_with_index_passes_sha256sum_and_the_shared_hash_and_replies_the_index()
     {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let oid = "c".repeat(64);
        wsl.host.push(
            0,
            format!("Sabsent\0index\0digest\x00104\x00{HEX_A}\0absent\0").as_bytes(),
        );
        let call = uuid();
        let mut body = wsl_facts_body(&call, &uuid(), &git, &repository);
        body["index"] = json!({ "sharedIndex": oid });
        wsl.harness.send(body);
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "fileFacts", "callId": call, "facts": [{ "kind": "absent" }],
                "index": { "kind": "index", "index": { "kind": "digest", "size": 104, "sha256": HEX_A }, "sharedIndex": { "kind": "absent" } } })
        );
        let probe = wsl.host.commands().last().expect("Perl probe").clone();
        assert!(probe.arguments.ends_with(&[
            "0".to_string(),
            "/home/u/repo".to_string(),
            "/home/u/repo/.git".to_string(),
            "/home/u/repo/.git".to_string(),
            "/usr/bin/sha256sum".to_string(),
            oid,
        ]));

        // Without a shared hash, the probe gets sha256sum alone. A failed probe gives the index `error` 0 `other-error` too.
        wsl.host.push(2, b"");
        let call = uuid();
        let mut body = wsl_facts_body(&call, &uuid(), &git, &repository);
        body["index"] = json!({});
        wsl.harness.send(body);
        let error = json!({ "kind": "error", "component": 0, "code": "other-error" });
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "fileFacts", "callId": call, "facts": [error], "index": error })
        );
        let probe = wsl.host.commands().last().expect("Perl probe").clone();
        assert_eq!(
            probe.arguments.last(),
            Some(&"/usr/bin/sha256sum".to_string())
        );
    }

    #[test]
    fn wsl_files_and_index_that_break_a_rule_are_refused_before_any_process() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let entry = json!({ "root": "worktreeRoot", "path": ["a"] });
        let before = wsl.host.commands().len();
        let refusals = [
            json!({ "mode": "digest", "bound": "COMPARED_RAW_VERSION_BYTES", "files": vec![entry.clone(); 65] }),
            json!({ "mode": "digest", "bound": "WHOLE_FILE_STAGE_INPUT_BYTES", "files": [entry, entry] }),
            json!({ "mode": "digest", "bound": "MUTATION_RAW_INDEX_BYTES", "files": [entry] }),
            json!({ "mode": "digest", "bound": "COMPARED_RAW_VERSION_BYTES", "files": [{ "root": "worktreeRoot", "path": ["a:b"] }] }),
            json!({ "mode": "lock", "bound": "COMPARED_RAW_VERSION_BYTES" }),
            json!({ "mode": "lock", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-1" }),
            json!({ "mode": "lock" }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "token": TOKEN, "expected": HEX_A }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "lock": { "device": "1", "inode": "2" } }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "lock": { "device": "01", "inode": "2" }, "token": TOKEN }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "lock": { "device": "1", "inode": "18446744073709551616" }, "token": TOKEN }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "lock": { "device": "1", "inode": "2" }, "candidate": "arbareto-candidate-1", "expected": HEX_A }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-1" }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-1", "token": TOKEN, "expected": HEX_A }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "index.lock", "expected": HEX_A }),
            json!({ "mode": "remove", "bound": "MUTATION_RAW_INDEX_BYTES" }),
            json!({ "mode": "lock", "bound": "MUTATION_RAW_INDEX_BYTES" }),
            json!({ "mode": "lock", "bound": "MUTATION_RAW_INDEX_BYTES", "token": "C".repeat(64) }),
            json!({ "mode": "hashObject", "bound": "WHOLE_FILE_STAGE_INPUT_BYTES", "files": [{ "root": "gitDirectory", "path": ["index"] }] }),
            json!({ "mode": "catFile", "bound": "WHOLE_FILE_STAGE_INPUT_BYTES", "files": [entry], "oid": "b".repeat(40), "size": 536_870_913 }),
            json!({ "mode": "candidate", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "candidate-1" }),
            json!({ "mode": "publish", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-1", "lock": { "device": "01", "inode": "2" }, "token": TOKEN, "expected": HEX_A }),
            json!({ "mode": "publish", "bound": "MUTATION_RAW_INDEX_BYTES", "candidate": "arbareto-candidate-1", "lock": { "device": "1", "inode": "2" }, "token": "c".repeat(63), "expected": HEX_A }),
            json!({ "mode": "indexDigest", "bound": "MUTATION_RAW_INDEX_BYTES", "sharedIndex": "B".repeat(40) }),
        ];
        for fields in refusals {
            let call = uuid();
            wsl.harness
                .send(wsl_files_body(&call, &git, &repository, fields.clone()));
            assert_eq!(
                wsl.harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{fields}"
            );
        }
        // Another context kind.
        let call = uuid();
        let mut body = wsl_files_body(&call, &git, &repository, lock_fields());
        body["contextKind"] = json!("repositoryDiscovery");
        body["bootstrapId"] = json!(uuid());
        wsl.harness.send(body);
        assert_eq!(wsl.harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        // `index` with `digest: true`.
        let call = uuid();
        let mut body = wsl_facts_body(&call, &uuid(), &git, &repository);
        body["digest"] = json!(true);
        body["index"] = json!({});
        wsl.harness.send(body);
        assert_eq!(wsl.harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        assert_eq!(wsl.host.commands().len(), before, "no process");

        // A released repository gets UNKNOWN_TARGET.
        wsl.harness
            .send(json!({ "type": "release", "repositoryId": repository }));
        let call = uuid();
        wsl.harness
            .send(wsl_files_body(&call, &git, &repository, lock_fields()));
        assert_eq!(wsl.harness.reply(&call), refused(&call, "UNKNOWN_TARGET"));
    }

    #[test]
    fn the_windows_shell_refuses_wsl_files_and_index_for_a_windows_repository() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = uuid();
        harness.send(wsl_files_body(
            &call,
            &workspace.git,
            &workspace.repository,
            lock_fields(),
        ));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        let call = uuid();
        let mut body = file_facts_body(
            &call,
            &workspace,
            json!([{ "root": "gitDirectory", "path": ["hooks"] }]),
        );
        body["digest"] = json!(false);
        body["index"] = json!({});
        harness.send(body);
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
    }

    #[test]
    fn a_wsl_files_walk_ends_by_deadline_cancel_or_close_job_and_only_the_deadline_replies() {
        let wsl = wsl_harness_with(true, short_harness());
        let (git, repository) = slow_wsl_repository(&wsl);
        let (call, operation) = (uuid(), uuid());
        let mut body = wsl_files_body(&call, &git, &repository, lock_fields());
        body["operationId"] = json!(operation);
        wsl.harness.send(body);
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "wslFiles", "callId": call, "deadline": "deadline" })
        );
        assert!(eventually(CLOSE_WAIT, || wsl
            .harness
            .jobs
            .active_processes(&operation)
            == Some(0)));
        // The default walk deadline leaves time for the stop.
        let wsl = wsl_harness(true);
        let (git, repository) = slow_wsl_repository(&wsl);
        for stop in ["cancel", "closeJob"] {
            let (call, operation) = (uuid(), uuid());
            let mut body = wsl_files_body(&call, &git, &repository, lock_fields());
            body["operationId"] = json!(operation);
            wsl.harness.send(body);
            assert!(walk_child_started(&wsl, &operation), "{stop}");
            wsl.harness.send(if stop == "cancel" {
                json!({ "type": "cancel", "callId": call })
            } else {
                json!({ "type": "closeJob", "operationId": operation })
            });
            assert!(
                eventually(CLOSE_WAIT, || wsl.harness.requests.active_walks() == 0),
                "{stop}"
            );
            assert!(
                wsl.harness.settled(),
                "{stop}: every thread of the shell side ended"
            );
            assert!(
                wsl.harness.replies_for(&call).is_empty(),
                "{stop}: no reply"
            );
        }
    }

    // ---- T314: WSL frame walks ----

    fn repository_register(operation: &str, bootstrap_id: &str, git: &str, call: &str) -> Value {
        let git_directory = format!(r"{WSL_PATH}\.git");
        json!({ "type": "register", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "repositoryId": uuid(), "worktreeRoot": WSL_PATH, "gitDirectory": git_directory, "commonDirectory": git_directory })
    }

    #[test]
    fn a_wsl_register_reread_past_its_deadline_replies_deadline_and_destroys_the_context() {
        let wsl = wsl_harness_with(true, short_harness());
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        wsl.host.push(0, REGISTER_IDS);
        *wsl.host.slow.lock().expect("slow") = Some(Arc::clone(&wsl.harness.jobs));
        let call = uuid();
        wsl.harness
            .send(repository_register(&operation, &bootstrap_id, &git, &call));
        assert_eq!(wsl.harness.reply(&call), deadline_reply("register", &call));
        assert!(
            wsl.harness
                .contexts
                .get(&bootstrap_id, Instant::now())
                .is_err(),
            "the deadline destroys the context"
        );
        assert!(
            eventually(CLOSE_WAIT, || wsl.harness.jobs.active_processes(&operation)
                == Some(0)),
            "the walk Event ends the wsl.exe process"
        );
        assert!(eventually(CLOSE_WAIT, || wsl
            .harness
            .requests
            .active_walks()
            == 0));
        let state = wsl.harness.requests.state();
        assert!(!state.wsl_bound.contains_key(&bootstrap_id), "bound facts");
        assert!(state.repositories.is_empty(), "no bind");
    }

    #[test]
    fn a_wsl_register_reread_that_ends_after_a_service_exit_binds_nothing() {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        wsl.host.push(0, REGISTER_IDS);
        wsl.host.hold(true);
        let call = uuid();
        wsl.harness
            .send(repository_register(&operation, &bootstrap_id, &git, &call));
        assert!(
            eventually(WAIT, || wsl.host.waiting.load(Ordering::SeqCst) == 1),
            "the reread waits"
        );
        let commands = wsl.host.commands().len();
        wsl.harness.requests.service_exited();
        wsl.host.hold(false);
        assert!(
            eventually(WAIT, || wsl.host.commands().len() > commands),
            "the reread runs"
        );
        assert!(
            eventually(CLOSE_WAIT, || wsl.harness.requests.active_walks() == 0),
            "the reread ends"
        );
        let state = wsl.harness.requests.state();
        assert!(
            state.repositories.is_empty() && state.issued.is_empty(),
            "a reread of an older session binds nothing"
        );
    }

    /// A lingering Job whose tag is the WSL identity of the registered repository, with one sleeping grandchild.
    fn lingering_wsl_tag(wsl: &WslHarness) {
        let workspace = wsl.harness.child_workspace("windows");
        let operation = uuid();
        let call = wsl.harness.run(
            &operation,
            &workspace,
            &["grandchild", "1", "60000", "exit"],
        );
        wsl.harness.requests.tag(
            &operation,
            Mutation::Commit,
            PhysicalIdentity::Wsl(wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4242".to_string(),
            }),
        );
        wsl.harness.exit(&call, WAIT).expect("exit");
        assert_eq!(wsl.harness.requests.ended(&operation, false), Ok(()));
        assert!(wsl.harness.jobs.is_lingering(&operation), "lingering");
    }

    fn wsl_lingering_count(wsl: &WslHarness, call: &str) {
        let common = format!(r"{WSL_PATH}\.git");
        assert!(
            wsl.harness.send_within(
                json!({ "type": "lingeringCount", "callId": call, "operationId": uuid(), "commonDirectory": common }),
                CLOSE_WAIT
            ),
            "the frame reader never waits on the probe"
        );
    }

    #[test]
    fn a_wsl_lingering_count_starts_no_probe_when_no_lingering_job_holds_the_distro() {
        let wsl = wsl_harness(true);
        slow_wsl_repository(&wsl);
        *wsl.host.slow.lock().expect("slow") = None;
        let before = wsl.host.commands().len();
        let call = uuid();
        wsl_lingering_count(&wsl, &call);
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "lingeringCount", "callId": call, "count": 0 })
        );
        assert_eq!(
            wsl.host.commands().len(),
            before,
            "no wsl.exe starts (T314 D4)"
        );

        lingering_wsl_tag(&wsl);
        wsl.host.push(0, b"Sid 4242 ef53:fedc9aa3bd65bc57\n");
        let call = uuid();
        wsl_lingering_count(&wsl, &call);
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "lingeringCount", "callId": call, "count": 1 })
        );
        assert_eq!(wsl.host.commands().len(), before + 1, "one identity probe");
    }

    #[test]
    fn a_wsl_lingering_count_probe_past_its_deadline_replies_deadline_and_its_wsl_exe_ends() {
        let wsl = wsl_harness_with(true, short_harness());
        slow_wsl_repository(&wsl);
        lingering_wsl_tag(&wsl);
        wsl.host.push(0, b"Sid 4242 ef53:fedc9aa3bd65bc57\n");
        let call = uuid();
        wsl_lingering_count(&wsl, &call);
        assert_eq!(
            wsl.harness.reply(&call),
            deadline_reply("lingeringCount", &call)
        );
        assert!(
            eventually(CLOSE_WAIT, || wsl.harness.requests.active_walks() == 0),
            "the walk Event ends the wsl.exe process"
        );
    }

    #[test]
    fn a_wsl_revoke_needs_the_probe_only_when_a_lingering_tag_or_a_record_holds_the_distro() {
        let wsl = wsl_harness(true);
        slow_wsl_repository(&wsl);
        let requests = &wsl.harness.requests;
        let common = PathBuf::from(format!(r"{WSL_PATH}\.git"));
        assert!(
            !requests.identity_read_needed(&common, |_| false),
            "no tag and no record of the distro"
        );
        assert!(
            requests.identity_read_needed(&common, |guid| guid == WSL_GUID),
            "a record of the distro"
        );
        assert!(
            requests.identity_read_needed(&wsl.harness.fixture.path("windows"), |_| false),
            "a Windows path"
        );
        lingering_wsl_tag(&wsl);
        assert!(
            requests.identity_read_needed(&common, |_| false),
            "a lingering tag of the distro"
        );
    }

    #[test]
    fn a_shell_identity_read_of_a_wsl_path_stops_at_a_service_exit() {
        let wsl = wsl_harness(true);
        slow_wsl_repository(&wsl);
        wsl.host.push(0, b"Sid 4242 ef53:fedc9aa3bd65bc57\n");
        wsl.host.hold(true);
        let before = wsl.host.commands().len();
        let (done, read) = mpsc::channel();
        {
            let requests = Arc::clone(&wsl.harness.requests);
            std::thread::spawn(move || {
                let common = PathBuf::from(format!(r"{WSL_PATH}\.git"));
                let _ = done.send(requests.read_physical_identity(&common).is_some());
            });
        }
        assert!(
            eventually(WAIT, || wsl.host.waiting.load(Ordering::SeqCst) == 1
                || wsl.host.commands().len() > before),
            "the probe runs"
        );
        wsl.harness.requests.service_exited();
        let ended = read.recv_timeout(CLOSE_WAIT);
        wsl.host.hold(false);
        assert_eq!(
            ended,
            Ok(false),
            "a service exit ends the probe of a trust confirmation"
        );
    }

    #[test]
    fn a_probe_that_fails_a_section_11_rule_binds_nothing_and_the_wsl_register_is_refused() {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id) = (uuid(), wsl.context());
        wsl.host
            .push(0, wsl_probe_output(&[("selstat", "absent")]).as_bytes());
        assert_eq!(wsl.probe(&operation, &bootstrap_id)["exitCode"], 0);
        assert_eq!(
            wsl.register_git(&operation, &bootstrap_id, &uuid())["code"],
            "INVALID_REQUEST"
        );
        assert!(wsl.confirmations.lock().expect("shown").is_empty());
    }

    #[test]
    fn a_wsl_git_that_the_store_did_not_save_is_approved_and_marks_its_context() {
        let wsl = wsl_harness(true);
        wsl.stores.store(false, Ordering::SeqCst);
        let (operation, bootstrap_id) = (uuid(), wsl.context());
        wsl.host.push(0, wsl_probe_output(&[]).as_bytes());
        wsl.probe(&operation, &bootstrap_id);
        assert_eq!(
            wsl.register_git(&operation, &bootstrap_id, &uuid())["result"],
            "approved"
        );
        assert!(wsl.harness.requests.take_wsl_unsaved(&bootstrap_id));
        assert!(!wsl.harness.requests.take_wsl_unsaved(&bootstrap_id));
    }

    #[test]
    fn use_this_git_issues_the_wsl_git_from_the_bound_facts_and_saves_it() {
        for approve in [true, false] {
            let wsl = wsl_harness(approve);
            let (operation, bootstrap_id) = (uuid(), wsl.context());
            wsl.host.push(0, wsl_probe_output(&[]).as_bytes());
            wsl.probe(&operation, &bootstrap_id);
            let git = uuid();
            let reply = wsl.register_git(&operation, &bootstrap_id, &git);
            assert_eq!(
                reply["result"],
                if approve { "approved" } else { "declined" }
            );
            assert_eq!(
                *wsl.confirmations.lock().expect("shown"),
                vec!["Ubuntu-24.04 /usr/bin/git 2.55.0".to_string()]
            );
            let saved = wsl.saved.lock().expect("saved").clone();
            if approve {
                assert_eq!(
                    saved,
                    vec![SavedWslGit {
                        guid: WSL_GUID.to_string(),
                        distro: "Ubuntu-24.04".to_string(),
                        git: "/usr/bin/git".to_string(),
                        version: "2.55.0".to_string(),
                        identity: "fedc9aa3bd65bc57:43750:4066232:1751487822".to_string(),
                    }]
                );
            } else {
                assert!(saved.is_empty(), "Cancel saves nothing");
            }
        }
    }

    /// T407, contract §11 "Git per distro": `confirm: false` issues the WSL Git only on a saved match in the shell's own settings.
    #[test]
    fn a_wsl_register_without_the_confirmation_issues_the_git_only_on_a_saved_match() {
        let record = SavedWslGit {
            guid: WSL_GUID.to_string(),
            distro: "Ubuntu-24.04".to_string(),
            git: "/usr/bin/git".to_string(),
            version: "2.55.0".to_string(),
            identity: "fedc9aa3bd65bc57:43750:4066232:1751487822".to_string(),
        };
        let changed = [
            SavedWslGit {
                guid: "{8f51b15e-5f05-4b6d-8d78-5765530f558a}".to_string(),
                ..record.clone()
            },
            SavedWslGit {
                git: "/usr/local/bin/git".to_string(),
                ..record.clone()
            },
            SavedWslGit {
                version: "2.55.1".to_string(),
                ..record.clone()
            },
            SavedWslGit {
                identity: "fedc9aa3bd65bc57:43750:4066232:1751487823".to_string(),
                ..record.clone()
            },
        ];
        let cases = std::iter::once((record.clone(), true)).chain(changed.map(|s| (s, false)));
        for (saved, matched) in cases {
            let wsl = wsl_harness(true);
            let settings = vec![saved.clone()];
            wsl.harness
                .requests
                .set_wsl_saved(Box::new(move || settings.clone()));
            let (operation, bootstrap_id) = (uuid(), wsl.context());
            wsl.host.push(0, wsl_probe_output(&[]).as_bytes());
            wsl.probe(&operation, &bootstrap_id);
            let (call, git) = (uuid(), uuid());
            wsl.harness.send(json!({ "type": "register", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "confirm": false }));
            let reply = wsl.harness.reply(&call);
            assert!(
                wsl.confirmations.lock().expect("shown").is_empty(),
                "{saved:?}"
            );
            assert!(wsl.saved.lock().expect("saved").is_empty(), "{saved:?}");
            if !matched {
                assert_eq!(reply["code"], "INVALID_REQUEST", "{saved:?}");
                assert_eq!(
                    wsl.register_repository(&operation, &bootstrap_id, &git, WSL_PATH)["code"],
                    "UNKNOWN_TARGET",
                    "no ID is bound: {saved:?}"
                );
                continue;
            }
            assert_eq!(
                reply,
                json!({ "type": "register", "callId": call, "result": "approved" })
            );
            wsl.host.push(0, REGISTER_IDS);
            assert_eq!(
                wsl.register_repository(&operation, &bootstrap_id, &git, WSL_PATH)["result"],
                "approved"
            );
        }
    }

    /// A WSL context with the bound facts and an approved WSL Git.
    fn bound_wsl(wsl: &WslHarness) -> (String, String, String) {
        let (operation, bootstrap_id) = (uuid(), wsl.context());
        wsl.host.push(0, wsl_probe_output(&[]).as_bytes());
        wsl.probe(&operation, &bootstrap_id);
        let git = uuid();
        assert_eq!(
            wsl.register_git(&operation, &bootstrap_id, &git)["result"],
            "approved"
        );
        (operation, bootstrap_id, git)
    }

    #[test]
    fn the_repository_register_reads_the_context_identity_again_and_a_change_destroys_the_context()
    {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        wsl.host.push(0, REGISTER_IDS);
        assert_eq!(
            wsl.register_repository(&operation, &bootstrap_id, &git, WSL_PATH)["result"],
            "approved"
        );
        let check = wsl.host.commands().last().expect("identity probe").clone();
        assert!(check.arguments.contains(&"/home/u/repo".to_string()));

        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        wsl.host.push(
            0,
            b"Sid 9999 ef53:fedc9aa3bd65bc57\nid 4243 ef53:fedc9aa3bd65bc57\n",
        );
        let reply = wsl.register_repository(&operation, &bootstrap_id, &git, WSL_PATH);
        assert_eq!(reply["code"], "UNKNOWN_TARGET");
        assert!(
            wsl.harness
                .contexts
                .get(&bootstrap_id, Instant::now())
                .is_err(),
            "the context is destroyed"
        );

        // A path outside the bound distro is refused before any process.
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        let before = wsl.host.commands().len();
        let outside = r"\\wsl.localhost\Debian\home\u\repo";
        assert_eq!(
            wsl.register_repository(&operation, &bootstrap_id, &git, outside)["code"],
            "INVALID_REQUEST"
        );
        assert_eq!(wsl.host.commands().len(), before);
    }

    #[test]
    fn a_wsl_identity_request_runs_one_identity_probe_and_answers_absent() {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        wsl.host.push(
            0,
            b"Sid 4242 ef53:fedc9aa3bd65bc57\nabsent\nid 7 1021997:1\n",
        );
        let call = uuid();
        wsl.harness.send(json!({
            "type": "identity", "callId": call, "operationId": operation, "contextKind": "repositoryDiscovery",
            "bootstrapId": bootstrap_id, "gitInstallationId": git,
            "paths": [WSL_PATH, format!(r"{WSL_PATH}\gone"), r"\\wsl.localhost\Ubuntu-24.04\mnt\c\r", r"C:\repo"],
        }));
        assert_eq!(
            wsl.harness.reply(&call)["identities"],
            json!([
                { "distroGuid": WSL_GUID, "fileSystemId": "fedc9aa3bd65bc57", "inode": "4242" },
                { "code": "UNSUPPORTED_REPOSITORY", "reason": "absent" },
                { "code": "UNSUPPORTED_REPOSITORY", "reason": "mixed-location" },
                { "code": "UNSUPPORTED_REPOSITORY" },
            ])
        );
        // The Windows path never reaches the probe.
        let probe = wsl.host.commands().last().expect("identity probe").clone();
        assert!(!probe.arguments.iter().any(|a| a.contains("C:")));
    }

    #[test]
    fn a_windows_git_cannot_run_in_a_wsl_context_and_a_wsl_git_runs_through_the_wrapper() {
        let wsl = wsl_harness(true);
        let windows_git = wsl.harness.register_git(&test_exe());
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        let run = |git: &str, call: &str| {
            json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "repositoryDiscovery",
                "bootstrapId": bootstrap_id, "gitInstallationId": git,
                "arguments": ["--no-lazy-fetch", "rev-parse", "--is-bare-repository"], "environmentPolicy": "probe",
                "limits": { "deadlineMs": 30000 },
            })
        };
        let call = uuid();
        wsl.harness.send(run(&windows_git, &call));
        assert_eq!(wsl.harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        let installation = wsl
            .harness
            .requests
            .state()
            .wsl_bound
            .get(&bootstrap_id)
            .expect("bound")
            .installation
            .clone();
        let base = wsl.harness.requests.config.base_environment.clone();
        let git_command = |mode, operation: &str, n, arguments: &[&str]| {
            let arguments: Vec<String> = arguments.iter().map(|a| a.to_string()).collect();
            let unit = wsl::unit_name(operation, n).expect("unit");
            let command = wsl::git_command(
                &installation,
                mode,
                &unit,
                None,
                "/home/u/repo",
                &arguments,
                &base,
                wsl::Stdin::Closed,
            );
            command.expect("command")
        };
        // A registered run also names its Git directory (contract §6 "Repository binding").
        let bound_command = |mode, operation: &str, arguments: &[&str]| {
            git_command(mode, operation, 1, arguments)
                .bind("/home/u/repo", &wsl_git_directory())
                .arguments
        };
        // The WSL Git of the context: the host gets the wrapper command in `probe` mode, and `-C` takes the Linux directory.
        let call = uuid();
        wsl.harness.send(run(&git, &call));
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED"),
            "the script host starts nothing"
        );
        let arguments = ["--no-lazy-fetch", "rev-parse", "--is-bare-repository"];
        assert_eq!(
            wsl.host.commands().last().expect("Git").arguments,
            git_command(wsl::Mode::Probe, &operation, 1, &arguments).arguments
        );

        // A mutation of a registered WSL repository starts its anchor before its first Git process.
        wsl.host.push(0, REGISTER_IDS);
        let repository = uuid();
        let (register, git_directory) = (uuid(), format!(r"{WSL_PATH}\.git"));
        wsl.harness.send(json!({ "type": "register", "callId": register, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "repositoryId": repository, "worktreeRoot": WSL_PATH, "gitDirectory": git_directory, "commonDirectory": git_directory }));
        assert_eq!(wsl.harness.reply(&register)["result"], "approved");
        let mutation = uuid();
        let common = wsl::WslIdentity {
            guid: WSL_GUID.to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "4243".to_string(),
        };
        wsl.harness.requests.tag(
            &mutation,
            Mutation::Commit,
            crate::bootstrap::PhysicalIdentity::Wsl(common),
        );
        let before = wsl.host.commands().len();
        let arguments = ["--no-lazy-fetch", "commit", "--quiet"];
        let call = uuid();
        wsl.harness.send(json!({
            "type": "run", "callId": call, "operationId": mutation, "contextKind": "registeredOperation",
            "gitInstallationId": git, "repositoryId": repository, "arguments": arguments,
            "environmentPolicy": "mutation", "limits": { "deadlineMs": 30000 },
        }));
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED")
        );
        let anchor = wsl::anchor_command(&installation, &mutation, &base).expect("anchor");
        let launched: Vec<Vec<String>> = wsl.host.commands()[before..]
            .iter()
            .map(|command| command.arguments.clone())
            .collect();
        assert_eq!(
            launched,
            vec![
                anchor.arguments,
                bound_command(wsl::Mode::Mutation, &mutation, &arguments)
            ]
        );

        // T228: an `updateSubmodules` process starts the anchor too, and the wrapper runs in `network` mode.
        let network = uuid();
        let common = wsl::WslIdentity {
            guid: WSL_GUID.to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "4243".to_string(),
        };
        wsl.harness.requests.tag(
            &network,
            Mutation::UpdateSubmodules,
            crate::bootstrap::PhysicalIdentity::Wsl(common),
        );
        let before = wsl.host.commands().len();
        let arguments = [
            "--no-lazy-fetch",
            "fetch",
            "--progress",
            "--no-recurse-submodules",
        ];
        let call = uuid();
        wsl.harness.send(json!({
            "type": "run", "callId": call, "operationId": network, "contextKind": "registeredOperation",
            "gitInstallationId": git, "repositoryId": repository, "arguments": arguments,
            "environmentPolicy": "network", "limits": { "inactivityMs": INACTIVITY_MS, "ceilingMs": CEILING_MS, "stallMs": STALL_MS },
        }));
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED")
        );
        let anchor = wsl::anchor_command(&installation, &network, &base).expect("anchor");
        let launched: Vec<Vec<String>> = wsl.host.commands()[before..]
            .iter()
            .map(|command| command.arguments.clone())
            .collect();
        assert_eq!(
            launched,
            vec![
                anchor.arguments,
                bound_command(wsl::Mode::Network, &network, &arguments)
            ]
        );

        // Feature 003 contract Δ11: a `sync` step starts the anchor too, and the wrapper runs in the mode of its policy.
        // Feature 027 contract Δ6: `background` runs in wrapper mode `background`.
        for (policy, mode, mutation) in [
            ("remote", wsl::Mode::Remote, Mutation::Fetch),
            ("integrate", wsl::Mode::Integrate, Mutation::Fetch),
            (
                "background",
                wsl::Mode::Background,
                Mutation::BackgroundFetch,
            ),
        ] {
            let sync = uuid();
            let common = wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4243".to_string(),
            };
            wsl.harness.requests.tag(
                &sync,
                mutation,
                crate::bootstrap::PhysicalIdentity::Wsl(common),
            );
            let before = wsl.host.commands().len();
            let call = uuid();
            wsl.harness.send(json!({
                "type": "run", "callId": call, "operationId": sync, "contextKind": "registeredOperation",
                "gitInstallationId": git, "repositoryId": repository, "arguments": arguments,
                "environmentPolicy": policy, "limits": { "inactivityMs": INACTIVITY_MS, "ceilingMs": CEILING_MS, "stallMs": STALL_MS },
            }));
            assert_eq!(
                wsl.harness.reply(&call),
                refused(&call, "PROCESS_OWNERSHIP_FAILED"),
                "{policy}"
            );
            let anchor = wsl::anchor_command(&installation, &sync, &base).expect("anchor");
            let launched: Vec<Vec<String>> = wsl.host.commands()[before..]
                .iter()
                .map(|command| command.arguments.clone())
                .collect();
            assert_eq!(
                launched,
                vec![anchor.arguments, bound_command(mode, &sync, &arguments)],
                "{policy}"
            );
        }
    }

    /// Feature 002 contract Δ3 "Matching probe", Δ6: a `script` run reaches the host as the probe command with its input bytes.
    #[test]
    fn a_wsl_script_run_reaches_the_host_as_the_matching_probe_and_a_broken_one_starts_nothing() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let windows = wsl.harness.child_workspace("repo");
        let installation = match wsl.harness.requests.state().gits.get(&git) {
            Some(Git::Wsl(installation)) => installation.clone(),
            _ => panic!("WSL Git"),
        };
        let operation = uuid();
        let arguments = [
            "/tmp/arbareto-probe-0f0f0f0f-0000-4000-8000-0000000000aa",
            "0123456789abcdef0123456789abcdef01234567",
            "1",
            "--no-lazy-fetch",
            "--no-lazy-fetch",
        ];
        let input = b"blob\nmark :1\n";
        let body = |call: &str| {
            json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
                "gitInstallationId": git, "repositoryId": repository, "script": "matchingProbe",
                "arguments": arguments, "input": encode(input), "environmentPolicy": "search",
                "limits": { "deadlineMs": 30_000 },
            })
        };
        let before = wsl.host.commands().len();
        let call = uuid();
        wsl.harness.send(body(&call));
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED"),
            "the script host starts nothing"
        );
        let launched = wsl.host.commands()[before..].to_vec();
        let unit = wsl::unit_name(&operation, 1).expect("unit");
        let base = wsl.harness.requests.config.base_environment.clone();
        let expected = wsl::matching_probe_command(
            &installation,
            &unit,
            &arguments.map(String::from),
            &base,
            wsl::Stdin::Closed,
        )
        .expect("probe");
        assert_eq!(launched.len(), 1, "no anchor");
        assert_eq!(launched[0].arguments, expected.arguments);
        let wsl::Stdin::Bytes(bytes) = &launched[0].stdin else {
            panic!("stdin bytes");
        };
        assert_eq!(bytes.as_slice(), input);

        let mut bad_length = arguments.map(Value::from);
        bad_length[2] = json!("+1");
        let cases: Vec<(&str, Edit)> = vec![
            ("policy read", set("environmentPolicy", json!("read"))),
            (
                "a transaction",
                both(
                    set("transactionId", json!(uuid())),
                    set(
                        "indexFile",
                        json!(format!(r"{WSL_PATH}\.git\arbareto-candidate-1")),
                    ),
                ),
            ),
            ("a bad run length", set("arguments", json!(bad_length))),
            ("another script", set("script", json!("identity"))),
            (
                "a Windows Git",
                both(
                    set("gitInstallationId", json!(windows.git)),
                    set("repositoryId", json!(windows.repository)),
                ),
            ),
        ];
        expect_refusals(&wsl.harness, body, cases, "INVALID_REQUEST");
        assert_eq!(
            wsl.host.commands().len(),
            before + 1,
            "a refused script run reaches no host"
        );
        assert_eq!(
            wsl.harness.jobs.active_processes(&operation).unwrap_or(0),
            0,
            "a refused script run starts no process"
        );
    }

    /// Feature 026 contract Δ3 "Grep probe": a `grepProbe` run reaches the host as the probe command in mode `search` only.
    #[test]
    fn a_wsl_grep_probe_run_reaches_the_host_and_a_broken_one_starts_nothing() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let operation = uuid();
        let folder = "/tmp/arbareto-probe-0f0f0f0f-0000-4000-8000-0000000000aa";
        let git_dir = format!("--git-dir={folder}");
        let arguments = [folder, "--no-lazy-fetch", &git_dir, "grep"];
        let body = |call: &str| {
            json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
                "gitInstallationId": git, "repositoryId": repository, "script": "grepProbe",
                "arguments": arguments, "input": encode(b"blob\n"), "environmentPolicy": "search",
                "limits": { "deadlineMs": 30_000 },
            })
        };
        let before = wsl.host.commands().len();
        let call = uuid();
        wsl.harness.send(body(&call));
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED"),
            "the script host starts nothing"
        );
        let launched = wsl.host.commands()[before..].to_vec();
        assert_eq!(launched.len(), 1);
        assert!(launched[0].arguments.contains(&wsl::texts().grep_probe));
        let cases: Vec<(&str, Edit)> = vec![
            ("policy read", set("environmentPolicy", json!("read"))),
            (
                "no folder",
                set("arguments", json!(arguments[1..].to_vec())),
            ),
        ];
        expect_refusals(&wsl.harness, body, cases, "INVALID_REQUEST");
        assert_eq!(wsl.host.commands().len(), before + 1);
    }

    /// Feature 005 contract Δ3 `readSubmoduleWork` "WSL route", Δ6: a `submoduleWork` run reaches the host as the work command in mode `read`.
    #[test]
    fn a_wsl_submodule_work_run_reaches_the_host_as_the_work_command_and_a_broken_one_starts_nothing()
     {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let windows = wsl.harness.child_workspace("repo");
        let installation = match wsl.harness.requests.state().gits.get(&git) {
            Some(Git::Wsl(installation)) => installation.clone(),
            _ => panic!("WSL Git"),
        };
        let operation = uuid();
        let arguments = [
            "/tmp/arbareto-probe-0f0f0f0f-0000-4000-8000-0000000000aa",
            "a",
            "4194304",
            "/home/u/r/m/000",
        ];
        let body = |call: &str| {
            json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
                "gitInstallationId": git, "repositoryId": repository, "script": "submoduleWork",
                "arguments": arguments, "environmentPolicy": "read",
                "limits": { "deadlineMs": 30_000 },
            })
        };
        let before = wsl.host.commands().len();
        let call = uuid();
        wsl.harness.send(body(&call));
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED"),
            "the script host starts nothing"
        );
        let launched = wsl.host.commands()[before..].to_vec();
        let unit = wsl::unit_name(&operation, 1).expect("unit");
        let base = wsl.harness.requests.config.base_environment.clone();
        let expected = wsl::submodule_work_command(
            &installation,
            &unit,
            &arguments.map(String::from),
            &base,
            wsl::Stdin::Closed,
        )
        .expect("work");
        assert_eq!(launched.len(), 1, "no anchor");
        assert_eq!(launched[0].arguments, expected.arguments);
        assert!(matches!(launched[0].stdin, wsl::Stdin::Closed));

        let mut bad_bound = arguments.map(Value::from);
        bad_bound[2] = json!("01");
        let mut many = arguments.map(Value::from).to_vec();
        many.truncate(3);
        many.extend((0..17).map(|i| json!(format!("/home/u/r/m/{i:03}"))));
        let cases: Vec<(&str, Edit)> = vec![
            ("policy search", set("environmentPolicy", json!("search"))),
            (
                "policy mutation",
                set("environmentPolicy", json!("mutation")),
            ),
            (
                "a transaction",
                both(
                    set("transactionId", json!(uuid())),
                    set(
                        "indexFile",
                        json!(format!(r"{WSL_PATH}\.git\arbareto-candidate-1")),
                    ),
                ),
            ),
            ("bound 01", set("arguments", json!(bad_bound))),
            ("17 targets", set("arguments", json!(many))),
            ("another script", set("script", json!("submodulework"))),
            (
                "a Windows Git",
                both(
                    set("gitInstallationId", json!(windows.git)),
                    set("repositoryId", json!(windows.repository)),
                ),
            ),
        ];
        expect_refusals(&wsl.harness, body, cases, "INVALID_REQUEST");
        assert_eq!(
            wsl.host.commands().len(),
            before + 1,
            "a refused script run reaches no host"
        );
        assert_eq!(
            wsl.harness.jobs.active_processes(&operation).unwrap_or(0),
            0,
            "a refused script run starts no process"
        );
    }

    /// T377, contract §11 "Process launch": the shell strips the start byte of each WSL run, a `script` run too.
    /// A WSL process that ends by itself without the start byte never started in its scope, so its run ends `refused`.
    /// A Job close ends a run with `exit` and `exitCode` null, with or without the byte.
    #[test]
    fn a_wsl_run_forwards_stdout_after_the_start_byte_and_a_run_without_it_is_refused() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let start_with = |call: &str,
                          operation: &str,
                          child: &[&str],
                          script: bool,
                          policy: &str| {
            let mode = child.iter().map(|s| s.to_string()).collect();
            *wsl.host.child.lock().expect("child") = Some((Arc::clone(&wsl.harness.jobs), mode));
            let limits = match policy {
                "read" => json!({ "deadlineMs": 30_000 }),
                _ => network_limits(30_000, 60_000),
            };
            let mut body = json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
                "gitInstallationId": git, "repositoryId": repository, "arguments": ["--no-lazy-fetch", "status"],
                "environmentPolicy": policy, "limits": limits,
            });
            if script {
                body["script"] = json!("matchingProbe");
                body["environmentPolicy"] = json!("search");
                body["arguments"] = json!([
                    "/tmp/arbareto-probe-0f0f0f0f-0000-4000-8000-0000000000aa",
                    "0123456789abcdef0123456789abcdef01234567",
                    "1",
                    "--no-lazy-fetch",
                    "--no-lazy-fetch",
                ]);
            }
            wsl.harness.send(body);
        };
        let start = |call: &str, operation: &str, child: &[&str], script: bool| {
            start_with(call, operation, child, script, "read");
        };
        let end = |call: &str| {
            wsl.harness
                .wait_reply(WAIT, |v| {
                    v["callId"] == call && (v["type"] == "exit" || v["type"] == "refused")
                })
                .expect("the last reply")
                .1
        };
        for (script, emitted, forwarded) in [(false, "Sout", "out"), (true, "Send 0", "end 0")] {
            let call = uuid();
            start(&call, &uuid(), &["emit", emitted, "3"], script);
            let exit = end(&call);
            assert_eq!(exit["type"], "exit", "script {script}");
            assert_eq!(exit["exitCode"], 3, "script {script}");
            assert_eq!(
                wsl.harness.output(&call, "stdout"),
                forwarded.as_bytes(),
                "script {script}"
            );
        }
        // Contract §6 "Repository binding": the wrapper found another Git directory, or none.
        let call = uuid();
        start(&call, &uuid(), &["emit", "U", "125"], false);
        assert_eq!(end(&call), refused(&call, "REPOSITORY_UNAVAILABLE"));
        for (stdout, code) in [("", "1"), ("x", "0"), ("", "0")] {
            let call = uuid();
            start(&call, &uuid(), &["emit", stdout, code], false);
            assert_eq!(
                end(&call),
                refused(&call, "PROCESS_OWNERSHIP_FAILED"),
                "{stdout:?} exit {code}"
            );
        }
        // Feature 003 contract Δ11: the `remote` and `integrate` runs take the same wrapper, so the start byte rule holds for them.
        for policy in ["remote", "integrate"] {
            for (stdout, forwarded) in [("Sout", Some("out")), ("out", None)] {
                let (call, operation) = (uuid(), uuid());
                let common = wsl::WslIdentity {
                    guid: WSL_GUID.to_string(),
                    file_system_id: "fedc9aa3bd65bc57".to_string(),
                    inode: "4243".to_string(),
                };
                wsl.harness.requests.tag(
                    &operation,
                    Mutation::Fetch,
                    crate::bootstrap::PhysicalIdentity::Wsl(common),
                );
                start_with(&call, &operation, &["emit", stdout, "3"], false, policy);
                let last = end(&call);
                match forwarded {
                    Some(forwarded) => {
                        assert_eq!(last["exitCode"], 3, "{policy}");
                        assert_eq!(
                            wsl.harness.output(&call, "stdout"),
                            forwarded.as_bytes(),
                            "{policy}"
                        );
                    }
                    None => {
                        assert_eq!(last, refused(&call, "PROCESS_OWNERSHIP_FAILED"), "{policy}")
                    }
                }
            }
        }
        // A cancel closes the Job. The sleeping child prints no start byte.
        let (call, operation) = (uuid(), uuid());
        start(&call, &operation, &["sleep", "60000"], false);
        assert!(
            eventually(WAIT, || wsl.harness.jobs.active_processes(&operation)
                == Some(1)),
            "the child runs"
        );
        wsl.harness
            .send(json!({ "type": "cancel", "callId": call }));
        let exit = end(&call);
        assert_eq!(exit["type"], "exit");
        assert_eq!(exit["exitCode"], Value::Null);
    }

    #[test]
    fn a_wsl_file_facts_request_runs_the_perl_probe_and_maps_its_records() {
        let wsl = wsl_harness(true);
        let (operation, bootstrap_id, git) = bound_wsl(&wsl);
        wsl.host.push(0, REGISTER_IDS);
        let repository_call = uuid();
        let repository = uuid();
        let git_directory = format!(r"{WSL_PATH}\.git");
        wsl.harness.send(json!({ "type": "register", "callId": repository_call, "operationId": operation, "bootstrapId": bootstrap_id, "gitInstallationId": git, "repositoryId": repository, "worktreeRoot": WSL_PATH, "gitDirectory": git_directory, "commonDirectory": git_directory }));
        assert_eq!(wsl.harness.reply(&repository_call)["result"], "approved");
        wsl.host
            .push(0, b"Sabsent\0file\x006\x001\x001\x001\x00none\0");
        let call = uuid();
        wsl.harness.send(json!({
            "type": "fileFacts", "callId": call, "operationId": uuid(), "contextKind": "registeredOperation",
            "gitInstallationId": git, "repositoryId": repository, "digest": false,
            "files": [{ "root": "gitDirectory", "path": ["hooks", "pre-commit"] }, { "root": "worktreeRoot", "path": ["run.sh"] }],
        }));
        assert_eq!(
            wsl.harness.reply(&call)["facts"],
            json!([
                { "kind": "absent" },
                { "kind": "file", "size": 6, "lastWrite": "1000000000", "executable": true, "ownerExecute": true },
            ])
        );
        let probe = wsl.host.commands().last().expect("Perl probe").clone();
        assert!(probe.arguments.contains(&"/usr/bin/perl".to_string()));
        assert!(probe.arguments.ends_with(&[
            "0".to_string(),
            "/home/u/repo".to_string(),
            "/home/u/repo/.git".to_string(),
            "/home/u/repo/.git".to_string()
        ]));
        let wsl::Stdin::Bytes(input) = &probe.stdin else {
            panic!("stdin bytes");
        };
        assert_eq!(
            input.as_slice(),
            b"1\x002\x00hooks\x00pre-commit\x000\x001\x00run.sh\x00"
        );
    }

    /// Sends one WSL `fileFacts` request with `digest` for `big.bin` and the `read` fields, and returns its reply.
    fn wsl_read(wsl: &WslHarness, git: &str, repository: &str, read: Value) -> Value {
        let call = uuid();
        let mut body = wsl_facts_body(&call, &uuid(), git, repository);
        body["digest"] = json!(true);
        body["files"] = json!([{ "root": "worktreeRoot", "path": ["big.bin"] }]);
        body.as_object_mut()
            .expect("body")
            .extend(read.as_object().expect("read").clone());
        wsl.harness.send(body);
        wsl.harness.reply(&call)
    }

    /// The Perl arguments after `--` of a `fileFacts` probe: the read bits, the three roots, and for a stream `sha256sum`.
    fn facts_tail(flag: &str, sha256sum: bool) -> Vec<String> {
        let mut tail: Vec<String> = [
            "--",
            flag,
            "/home/u/repo",
            "/home/u/repo/.git",
            "/home/u/repo/.git",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        if sha256sum {
            tail.push("/usr/bin/sha256sum".to_string());
        }
        tail
    }

    /// Feature 008 T055 (contract Δ6, data-model §3): a WSL `fileFacts` request with `detail` or `stream` reaches the distro.
    /// `detail` adds the whole `st_mode`, `uid`, `gid`, `links`, `xattr`, and `own`. `stream` runs a size pass, then the digest inside the distro.
    #[test]
    fn a_wsl_file_facts_request_with_detail_or_stream_reaches_the_distro() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let file = json!({ "kind": "file", "size": 6, "lastWrite": "1000000000", "executable": false, "ownerExecute": false });
        let with = |fields: Value| {
            let mut fact = file.clone();
            fact.as_object_mut()
                .expect("fact")
                .extend(fields.as_object().expect("fields").clone());
            json!([fact])
        };

        let before = wsl.host.commands().len();
        wsl.host.push(
            0,
            b"Sfile\x006\x001\x000\x000\x0033188\x001000\x001000\x002\x001\x001\x00data\x006\0plain\n",
        );
        let reply = wsl_read(&wsl, &git, &repository, json!({ "detail": true }));
        let digest = crate::settings::hex(&crate::settings::sha256(b"plain\n"));
        assert_eq!(
            reply["facts"],
            with(
                json!({ "digest": digest, "mode": 33188, "uid": 1000, "gid": 1000, "links": 2, "xattr": true, "own": true })
            ),
            "{reply}"
        );
        let commands = wsl.host.commands();
        assert_eq!(commands.len(), before + 1, "one probe");
        assert!(
            commands[before]
                .arguments
                .ends_with(&facts_tail("3", false)),
            "{:?}",
            commands[before].arguments
        );

        let before = wsl.host.commands().len();
        wsl.host.push(0, b"Sfile\x006\x001\x000\x000\x00none\0");
        wsl.host.push(
            0,
            format!("Sfile\x006\x001\x000\x000\x0033188\x001000\x001000\x001\x000\x000\x00sha256\x00{HEX_A}\0")
                .as_bytes(),
        );
        let reply = wsl_read(
            &wsl,
            &git,
            &repository,
            json!({ "detail": true, "stream": true }),
        );
        assert_eq!(
            reply["facts"],
            with(
                json!({ "digest": HEX_A, "mode": 33188, "uid": 1000, "gid": 1000, "links": 1, "xattr": false, "own": false })
            ),
            "{reply}"
        );
        let commands = wsl.host.commands();
        assert_eq!(
            commands.len(),
            before + 2,
            "a size pass, then the stream pass"
        );
        assert!(
            commands[before]
                .arguments
                .ends_with(&facts_tail("0", false)),
            "{:?}",
            commands[before].arguments
        );
        assert!(
            commands[before + 1]
                .arguments
                .ends_with(&facts_tail("7", true)),
            "{:?}",
            commands[before + 1].arguments
        );
        let scope = |command: &wsl::Command| {
            command
                .arguments
                .iter()
                .find(|argument| argument.ends_with(".scope"))
                .cloned()
        };
        assert_ne!(
            scope(&commands[before]),
            scope(&commands[before + 1]),
            "each process has its own unit"
        );
    }

    /// Feature 008 batch 3 review S2: a size pass with an exit other than 0, or with output that gives no fact per entry, gives no size rule.
    /// The reply carries the items of a failed probe at once (gaps.md W3), and no digest pass starts. Its scripted output would wait 5 s,
    /// past the walk deadline of 2 s plus the size rule. A full size pass with an `error` fact gives the size rule of its files,
    /// so the digest pass runs, and each entry gets its own fact.
    #[test]
    fn a_wsl_size_pass_failure_ends_the_read_and_an_error_fact_keeps_the_digest_pass() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let wsl = wsl_harness_with(true, harness);
        let (git, repository) = wsl_repository(&wsl);
        let failed = json!({ "kind": "error", "component": 0, "code": "other-error" });
        let denied = json!({ "kind": "error", "component": 1, "code": "access-denied" });
        let file = json!({ "kind": "file", "size": 6, "lastWrite": "1000000000", "executable": false, "ownerExecute": false, "digest": HEX_A, "mode": 33188, "uid": 1000, "gid": 1000, "links": 1, "xattr": false, "own": true });
        let (now, late) = (Duration::ZERO, Duration::from_secs(5));
        for (exit, size_pass, pause, expected, processes) in [
            (
                0,
                b"Sfile\x006\x001\x000\x000\x00none\0error\x001\x00access-denied\0".to_vec(),
                now,
                json!([file, denied]),
                2,
            ),
            (
                0,
                b"Sfile\x006\x001".to_vec(),
                late,
                json!([failed, failed]),
                1,
            ),
            (
                1,
                b"Sfile\x006\x001\x000\x000\x00none\0absent\0".to_vec(),
                late,
                json!([failed, failed]),
                1,
            ),
        ] {
            let before = wsl.host.commands().len();
            wsl.host.push(exit, &size_pass);
            wsl.host.push(
                0,
                format!("Sfile\x006\x001\x000\x000\x0033188\x001000\x001000\x001\x000\x001\x00sha256\x00{HEX_A}\0error\x001\x00access-denied\0")
                    .as_bytes(),
            );
            *wsl.host.pauses.lock().expect("pauses") = VecDeque::from([Duration::ZERO, pause]);
            let call = uuid();
            let mut body = wsl_facts_body(&call, &uuid(), &git, &repository);
            body["digest"] = json!(true);
            body["detail"] = json!(true);
            body["stream"] = json!(true);
            body["files"] = json!([
                { "root": "worktreeRoot", "path": ["a.bin"] },
                { "root": "worktreeRoot", "path": ["b.bin"] },
            ]);
            wsl.harness.send(body);
            let reply = wsl.harness.reply(&call);
            assert_eq!(reply["facts"], expected, "{reply}");
            assert_eq!(wsl.host.commands().len(), before + processes, "{reply}");
            wsl.host.outputs.lock().expect("outputs").clear();
            wsl.host.pauses.lock().expect("pauses").clear();
        }
    }

    /// Feature 008 contract Δ3 and Δ6: a WSL streamed digest gets the walk deadline plus 1 s for each started 64 MiB.
    /// The size pass gives 192 MiB and 1 byte, so the deadline is 2 s + 4 s. The stream pass ends after 3 s, and the reply gives the facts.
    #[test]
    fn a_wsl_streamed_file_facts_walk_gets_the_size_rule_deadline_from_its_size_pass() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let wsl = wsl_harness_with(true, harness);
        let (git, repository) = wsl_repository(&wsl);
        let size = (192u64 << 20) + 1;
        wsl.host.push(
            0,
            format!("Sfile\x00{size}\x001\x000\x000\x00none\0").as_bytes(),
        );
        wsl.host.push(
            0,
            format!("Sfile\x00{size}\x001\x000\x000\x0033188\x001000\x001000\x001\x000\x001\x00sha256\x00{HEX_A}\0")
                .as_bytes(),
        );
        *wsl.host.pauses.lock().expect("pauses") =
            VecDeque::from([Duration::ZERO, Duration::from_secs(3)]);
        let sent = Instant::now();
        let reply = wsl_read(
            &wsl,
            &git,
            &repository,
            json!({ "detail": true, "stream": true }),
        );
        assert!(
            sent.elapsed() > Duration::from_secs(2),
            "the reply comes after the walk deadline"
        );
        assert_eq!(reply["facts"][0]["digest"], HEX_A, "{reply}");
    }

    /// Feature 005 contract Δ6 `content`: a WSL read gives the base64 of the probe data bytes beside their digest.
    /// The `revert-lines` review asks for it with `detail` (plan D9).
    #[test]
    fn a_wsl_file_facts_content_request_carries_the_probe_bytes() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        wsl.host.push(
            0,
            b"Sfile\x006\x001\x000\x000\x0033188\x001000\x001000\x001\x000\x001\x00data\x006\0plain\n",
        );
        let reply = wsl_read(
            &wsl,
            &git,
            &repository,
            json!({ "detail": true, "content": true }),
        );
        let fact = &reply["facts"][0];
        assert_eq!(fact["bytes"], STANDARD.encode(b"plain\n"), "{reply}");
        assert_eq!(
            fact["digest"],
            crate::settings::hex(&crate::settings::sha256(b"plain\n")),
            "{reply}"
        );
        let probe = wsl.host.commands().last().expect("Perl probe").clone();
        assert!(
            probe.arguments.ends_with(&facts_tail("3", false)),
            "{:?}",
            probe.arguments
        );
    }

    /// Feature 005 contract Δ6: `content` is WSL only. A Windows request with `content` gives `INVALID_REQUEST`.
    #[test]
    fn a_windows_file_facts_request_with_content_is_refused() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        std::fs::write(workspace.worktree.join(".gitignore"), b"/x\n").expect("ignore file");
        let send = |content: bool| {
            let call = uuid();
            let mut body = file_facts_body(
                &call,
                &workspace,
                json!([{ "root": "worktreeRoot", "path": [".gitignore"] }]),
            );
            if content {
                body["content"] = json!(true);
            }
            harness.send(body);
            (call.clone(), harness.reply(&call))
        };
        let (call, reply) = send(true);
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"));
        let (_, reply) = send(false);
        assert_eq!(
            reply["facts"][0]["digest"],
            crate::settings::hex(&crate::settings::sha256(b"/x\n")),
            "{reply}"
        );
    }

    #[test]
    fn wsl_distros_replies_only_the_path_of_a_windows_context_and_starts_no_process() {
        let harness = Harness::child();
        let directory = harness.fixture.path("repo");
        std::fs::create_dir(&directory).expect("repo");
        let now = Instant::now();
        let bootstrap_id = harness
            .contexts
            .create(ContextKind::RepositoryDiscovery, &directory, now)
            .expect("discovery context");
        let (operation, call) = (uuid(), uuid());
        let frame = |call: &str, operation: &str, bootstrap_id: &str| json!({ "type": "wslDistros", "callId": call, "operationId": operation, "bootstrapId": bootstrap_id });
        harness.send(frame(&call, &operation, &bootstrap_id));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "wslDistros", "callId": call, "path": directory.to_str().expect("UTF-8") })
        );
        assert!(
            harness.jobs.job_handle(&operation).is_none(),
            "no Job, so no list call"
        );
        // Contract §6 "Context rules": the first operation owns the context.
        let other = uuid();
        harness.send(frame(&other, &uuid(), &bootstrap_id));
        assert_eq!(harness.reply(&other), refused(&other, "UNKNOWN_TARGET"));
        // A `gitProbe` context names no repository folder.
        let probe = harness
            .contexts
            .create(
                ContextKind::GitProbe,
                &std::env::current_exe().expect("test binary"),
                now,
            )
            .expect("gitProbe context");
        let wrong = uuid();
        harness.send(frame(&wrong, &uuid(), &probe));
        assert_eq!(harness.reply(&wrong), refused(&wrong, "UNKNOWN_TARGET"));
        // The generated type refuses a field outside the frame.
        let extra = uuid();
        let mut body = frame(&extra, &operation, &bootstrap_id);
        body["path"] = json!(r"C:\repo");
        harness.send(body);
        assert_eq!(harness.reply(&extra), refused(&extra, "INVALID_REQUEST"));
    }

    // ---- Walks (contract §6 "Walks") ----

    /// A batch oplock on one file (Microsoft Learn `FSCTL_REQUEST_BATCH_OPLOCK`).
    /// An open with only `FILE_READ_ATTRIBUTES` and `SYNCHRONIZE` breaks no batch oplock (MS-FSA 2.1.4.12).
    /// So only the digest data open of a walk waits on the break, until the holder closes its handle.
    struct Oplock {
        file: Option<File>,
        overlapped: Option<Box<OVERLAPPED>>,
        event: Owned,
    }

    impl Oplock {
        /// `None` when the file system grants no batch oplock.
        fn request(path: &Path) -> Option<Oplock> {
            use std::os::windows::fs::OpenOptionsExt;
            let file = std::fs::OpenOptions::new()
                .read(true)
                .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE).0)
                .custom_flags(FILE_FLAG_OVERLAPPED.0)
                .open(path)
                .ok()?;
            // SAFETY: a manual-reset event without a name and without security attributes.
            let event = Owned(unsafe { CreateEventW(None, true, false, None) }.ok()?);
            let mut overlapped = Box::new(OVERLAPPED {
                hEvent: event.0,
                ..Default::default()
            });
            // SAFETY: `file` is open for overlapped I/O. `overlapped` stays allocated until the request completes (Drop).
            let requested = unsafe {
                DeviceIoControl(
                    HANDLE(file.as_raw_handle()),
                    FSCTL_REQUEST_BATCH_OPLOCK,
                    None,
                    0,
                    None,
                    0,
                    None,
                    Some(&raw mut *overlapped),
                )
            };
            // Microsoft Learn: `ERROR_IO_PENDING` means that the oplock is granted.
            if requested.err()?.code() != ERROR_IO_PENDING.to_hresult() {
                return None;
            }
            Some(Oplock {
                file: Some(file),
                overlapped: Some(overlapped),
                event,
            })
        }

        /// True when an open broke the oplock within `timeout`.
        fn broken(&self, timeout: Duration) -> bool {
            wait(self.event.0, timeout)
        }
    }

    impl Drop for Oplock {
        /// The close releases each open that waits on the break.
        fn drop(&mut self) {
            drop(self.file.take());
            // The kernel writes the OVERLAPPED until the request completes.
            if !wait(self.event.0, CLOSE_WAIT) {
                std::mem::forget(self.overlapped.take());
            }
        }
    }

    /// A batch oplock on a copied program. A scan of the new file can hold an open for a while, and the request then fails.
    /// So the request repeats until `WAIT` passes.
    fn program_oplock(program: &Path) -> Option<Oplock> {
        let mut oplock = None;
        eventually(WAIT, || {
            oplock = Oplock::request(program);
            oplock.is_some()
        });
        oplock
    }

    /// A repository whose hooks folder holds each of `names` with the content "abc".
    fn hooks_workspace(harness: &Harness, names: &[&str]) -> Workspace {
        let workspace = harness.child_workspace("repo");
        std::fs::create_dir(workspace.worktree.join(".git").join("hooks")).expect("hooks");
        for name in names {
            std::fs::write(hook(&workspace, name), "abc").expect("hook");
        }
        workspace
    }

    fn hook(workspace: &Workspace, name: &str) -> PathBuf {
        workspace.worktree.join(".git").join("hooks").join(name)
    }

    fn hook_facts(call: &str, operation: &str, workspace: &Workspace, name: &str) -> Value {
        let mut body = file_facts_body(
            call,
            workspace,
            json!([{ "root": "gitDirectory", "path": ["hooks", name] }]),
        );
        body["operationId"] = json!(operation);
        body
    }

    /// Sends a digest walk of the hook under `oplock`. Returns once its data open waits on the break.
    fn blocked_walk(
        harness: &Harness,
        workspace: &Workspace,
        oplock: &Oplock,
        name: &str,
        operation: &str,
    ) -> String {
        let call = uuid();
        assert!(
            harness.send_within(hook_facts(&call, operation, workspace, name), CLOSE_WAIT),
            "the frame reader never waits on a walk"
        );
        assert!(
            oplock.broken(WAIT),
            "the data open of the walk waits on the oplock break"
        );
        call
    }

    const SKIP_OPLOCK: &str = "SKIP walk: missing capability batch-oplock (unverified)";

    #[test]
    fn a_walk_past_its_deadline_replies_deadline_and_no_fact() {
        // Only the held walk runs in this harness. Before its data open, it makes one root open, two relative opens, and two queries on a local volume.
        // So the walk blocks in that open long before the 2 s deadline.
        let harness = Harness::new(
            Fixture::new(),
            Vec::new(),
            Vec::new(),
            Duration::from_secs(2),
        );
        let workspace = hooks_workspace(&harness, &["held"]);
        let Some(oplock) = Oplock::request(&hook(&workspace, "held")) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = blocked_walk(&harness, &workspace, &oplock, "held", &uuid());
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "fileFacts", "callId": call, "deadline": "deadline" })
        );
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "CancelSynchronousIo ends the wait on the oplock break (research U1)"
        );
        drop(oplock);
        assert!(harness.settled(), "every thread of the shell side ended");
        assert_eq!(
            harness.replies_for(&call).len(),
            1,
            "the deadline reply is the only reply"
        );
    }

    #[test]
    fn a_canceled_walk_ends_without_a_reply() {
        let harness = Harness::child();
        let workspace = hooks_workspace(&harness, &["held", "free"]);
        let Some(oplock) = Oplock::request(&hook(&workspace, "held")) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = blocked_walk(&harness, &workspace, &oplock, "held", &uuid());
        let free = uuid();
        harness.send(hook_facts(&free, &uuid(), &workspace, "free"));
        assert_eq!(
            harness.reply(&free)["facts"][0]["digest"],
            crate::file_facts::tests::ABC,
            "a second walk gets its fact while the first walk waits"
        );
        harness.send(json!({ "type": "cancel", "callId": call }));
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "cancel stops the walk, and CancelSynchronousIo ends its wait on the oplock break (research U1)"
        );
        drop(oplock);
        assert!(harness.settled(), "every thread of the shell side ended");
        assert!(
            harness.replies_for(&call).is_empty(),
            "a canceled walk gets no reply"
        );
    }

    #[test]
    fn close_job_stops_each_walk_of_its_operation_and_a_service_exit_stops_every_walk() {
        let harness = Harness::child();
        let workspace = hooks_workspace(&harness, &["closed", "other", "last"]);
        let (Some(closed_lock), Some(other_lock), Some(last_lock)) = (
            Oplock::request(&hook(&workspace, "closed")),
            Oplock::request(&hook(&workspace, "other")),
            Oplock::request(&hook(&workspace, "last")),
        ) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let operation = uuid();
        let closed = blocked_walk(&harness, &workspace, &closed_lock, "closed", &operation);
        let other = blocked_walk(&harness, &workspace, &other_lock, "other", &uuid());
        let last = blocked_walk(&harness, &workspace, &last_lock, "last", &uuid());
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 2),
            "closeJob stops the walk of its operation"
        );
        // A stopped walk gets no reply. So its fact proves that closeJob left the walk of another operation running.
        drop(other_lock);
        assert_eq!(
            harness.reply(&other)["facts"][0]["digest"],
            crate::file_facts::tests::ABC,
            "the walk of another operation still waits"
        );
        harness.requests.service_exited();
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "a service exit stops every walk"
        );
        drop(closed_lock);
        drop(last_lock);
        assert!(harness.settled(), "every thread of the shell side ended");
        assert!(
            harness.replies_for(&closed).is_empty() && harness.replies_for(&last).is_empty(),
            "a stopped walk gets no reply"
        );
    }

    /// Feature 008 contract Δ3 `runWorkbench`: the reconcile of one revert sends up to 8 `fileFacts` frames at once.
    #[test]
    fn two_walks_of_one_operation_run_at_once_and_both_reply() {
        let harness = Harness::child();
        let workspace = hooks_workspace(&harness, &["first", "second"]);
        let (Some(first_lock), Some(second_lock)) = (
            Oplock::request(&hook(&workspace, "first")),
            Oplock::request(&hook(&workspace, "second")),
        ) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let operation = uuid();
        let first = blocked_walk(&harness, &workspace, &first_lock, "first", &operation);
        let second = blocked_walk(&harness, &workspace, &second_lock, "second", &operation);
        assert_eq!(
            harness.requests.active_walks(),
            2,
            "both walks of the operation wait at once"
        );
        drop(first_lock);
        drop(second_lock);
        for call in [&first, &second] {
            assert_eq!(
                harness.reply(call)["facts"][0]["digest"],
                crate::file_facts::tests::ABC,
                "each walk replies its fact"
            );
        }
        assert!(harness.settled(), "every thread of the shell side ended");
    }

    #[test]
    fn a_cancel_after_the_walk_ended_but_before_its_reply_gives_no_reply() {
        let harness = Harness::child();
        let workspace = hooks_workspace(&harness, &["held"]);
        let Some(oplock) = Oplock::request(&hook(&workspace, "held")) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = blocked_walk(&harness, &workspace, &oplock, "held", &uuid());
        // The seam: the state lock holds the watchdog after the walk ends.
        let state = harness.requests.state();
        drop(oplock);
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "the walk ends after the oplock holder closes"
        );
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.unsent_walk_events() == 0),
            "the walk sends its end to the watchdog"
        );
        // `cancel` sends exactly this event under the state lock. The reader cannot run `cancel` while this test holds the lock.
        let _ = state.walks[call.as_str()].events.send(WalkEvent::Stop);
        drop(state);
        assert!(harness.settled(), "every thread of the shell side ended");
        assert!(
            harness.replies_for(&call).is_empty(),
            "a cancel before the reply wins over a finished walk"
        );
        assert!(harness.requests.state().walks.is_empty(), "walks");
    }

    #[test]
    fn a_walk_whose_work_panics_ends_without_a_reply() {
        let harness = Harness::new(
            Fixture::new(),
            Vec::new(),
            Vec::new(),
            Duration::from_millis(300),
        );
        let call = uuid();
        harness
            .requests
            .spawn_walk(
                &mut harness.requests.state(),
                Reply::Walk(reply::file_facts_deadline),
                &call,
                &uuid(),
                Instant::now(),
                |_| panic!("a test panic in a walk"),
                || {},
            )
            .expect("spawn the walk");
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "the count drops at the panic"
        );
        assert!(harness.settled(), "every thread of the shell side ended");
        assert!(
            harness.replies_for(&call).is_empty(),
            "a panic gives no reply and no deadline label"
        );
        assert!(harness.requests.state().walks.is_empty(), "walks");
    }

    /// One `CancelSynchronousIo` call on `worker`, from a helper thread. `Some(found)`: the call returned within `CLOSE_WAIT`.
    /// `None`: the call still waits. A call waits while the I/O of the worker is not cancelable (research U3).
    /// So no test thread ever waits in the call itself. The helper keeps the thread handle open.
    fn cancel_call(worker: &Arc<JoinHandle<()>>) -> Option<bool> {
        let (done, returned) = mpsc::channel();
        let target = Arc::clone(worker);
        std::thread::spawn(move || {
            // SAFETY: `target` keeps the thread handle open for the call.
            let found = unsafe { CancelSynchronousIo(HANDLE(target.as_raw_handle())) }.is_ok();
            let _ = done.send(found);
        });
        returned.recv_timeout(CLOSE_WAIT).ok()
    }

    /// The end of `cancel_until`.
    #[derive(Debug)]
    enum Canceled<T> {
        /// `ended` got the value after this count of calls.
        Ended(T, usize),
        /// One call did not return within `CLOSE_WAIT`.
        CallWaits,
        /// No value after 30 calls.
        NoEnd,
    }

    /// Repeats `CancelSynchronousIo` every 100 ms until `ended` gets a value, for at most 30 calls.
    fn cancel_until<T>(worker: &Arc<JoinHandle<()>>, ended: &mpsc::Receiver<T>) -> Canceled<T> {
        for calls in 0..30 {
            if let Ok(value) = ended.recv_timeout(Duration::from_millis(100)) {
                return Canceled::Ended(value, calls);
            }
            if cancel_call(worker).is_none() {
                return Canceled::CallWaits;
            }
        }
        Canceled::NoEnd
    }

    #[test]
    fn cancel_synchronous_io_ends_a_synchronous_pipe_read() {
        use std::os::windows::io::FromRawHandle;
        let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
        // SAFETY: two out handles without security attributes. The two `File` values below own them.
        unsafe { windows::Win32::System::Pipes::CreatePipe(&mut read, &mut write, None, 0) }
            .expect("anonymous pipe");
        // SAFETY: each handle is open, and only this `File` closes it.
        let (mut reader, writer) = unsafe {
            (
                File::from_raw_handle(read.0),
                File::from_raw_handle(write.0),
            )
        };
        let (done, ended) = mpsc::channel();
        let worker = Arc::new(std::thread::spawn(move || {
            let _ = done.send(reader.read(&mut [0u8; 1]).map_err(|e| e.raw_os_error()));
        }));
        // A first cancel can come before the pipe driver queues the read. A later call then ends it.
        match cancel_until(&worker, &ended) {
            Canceled::Ended(read, calls) => {
                println!("OBSERVATION T314: pipe read {read:?} after {calls} cancel calls");
                assert_eq!(
                    read,
                    Err(Some(995)),
                    "the read ends with ERROR_OPERATION_ABORTED"
                );
            }
            other => panic!("the read does not end at a cancel: {other:?}"),
        }
        drop(writer);
    }

    /// Research U3: a start of a program that a batch oplock holds waits on the break.
    /// A cancel ends each cancelable wait of the start, and the start then fails with no process.
    /// One wait of `CreateProcessW` on the break is not always cancelable. A cancel call then waits too, until the holder lets go.
    #[test]
    fn a_process_start_on_a_batch_oplock_break_ends_at_a_cancel_or_when_the_holder_lets_go() {
        let fixture = Fixture::new();
        let program = fixture.path("held.exe");
        std::fs::copy(test_exe(), &program).expect("copy the test program");
        let Some(oplock) = program_oplock(&program) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let job = crate::jobs::Job::create().expect("job");
        let (done, ended) = mpsc::channel();
        let worker = {
            let (program, directory) = (program.clone(), fixture.0.clone());
            Arc::new(std::thread::spawn(move || {
                let arguments = crate::jobs::tests::child_arguments(&["sleep", "0"]);
                let started = spawn(
                    &SpawnRequest {
                        program: &program,
                        arguments: &arguments,
                        environment: &std::env::vars_os().collect::<Vec<_>>(),
                        current_dir: &directory,
                        wsl: false,
                        input: Input::Closed,
                    },
                    job.handle(),
                );
                let _ = done.send(started.map(|spawned| drop(Owned(spawned.process))));
            }))
        };
        assert!(
            oplock.broken(WAIT),
            "the image open of the start breaks the batch oplock"
        );
        assert!(
            ended.recv_timeout(Duration::from_millis(500)).is_err(),
            "the start waits on the break"
        );
        match cancel_until(&worker, &ended) {
            Canceled::Ended(started, calls) => {
                println!(
                    "OBSERVATION T314 U3: the start ended after {calls} cancel calls: {started:?}"
                );
                assert_eq!(
                    started,
                    Err(crate::spawn::SpawnError::OwnershipFailed),
                    "a cancel ends the start, and no process starts"
                );
            }
            Canceled::CallWaits => {
                let released = Instant::now();
                drop(oplock);
                let started = ended.recv_timeout(CLOSE_WAIT);
                println!(
                    "OBSERVATION T314 U3: a cancel call waited, and the start ended {:?} after the holder let go: {started:?}",
                    released.elapsed()
                );
                assert!(
                    started.is_ok(),
                    "the start ends within 5 s after the holder lets go"
                );
            }
            Canceled::NoEnd => panic!("30 cancel calls returned, and the start did not end"),
        }
    }

    // ---- T314: the other frames as walks (contract §6 "Walks") ----

    /// A harness whose walks have a 2 s deadline. The test binary acts as Git.
    fn short_harness() -> Harness {
        Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        )
    }

    /// A workspace whose Git is an own copy of the test binary, so a hold or an oplock on it stays in this test.
    fn copied_workspace(harness: &Harness, name: &str) -> (Workspace, PathBuf) {
        let program = git_copy(harness, &format!("{name}-git"));
        let worktree = harness.fixture.path(name);
        std::fs::create_dir_all(worktree.join(".git")).expect("worktree");
        let git = harness.register_git(&program);
        let repository = harness.register_repository(&git, &worktree);
        (
            Workspace {
                git,
                repository,
                worktree,
            },
            program,
        )
    }

    /// Sends `body` and checks that the frame reader returns at once. A second request then gets its reply.
    fn reader_stays_free(harness: &Harness, body: Value, free: &Workspace) {
        assert!(
            harness.send_within(body, CLOSE_WAIT),
            "the frame reader never waits on the open"
        );
        let other = uuid();
        harness.send(json!({
            "type": "identity", "callId": other, "operationId": uuid(), "contextKind": "registeredOperation",
            "gitInstallationId": free.git, "repositoryId": free.repository, "paths": [free.worktree],
        }));
        assert!(
            harness
                .wait_reply(CLOSE_WAIT, |v| v["callId"] == other.as_str())
                .is_some(),
            "a second request gets its reply meanwhile"
        );
    }

    fn deadline_reply(kind: &str, call: &str) -> Value {
        json!({ "type": kind, "callId": call, "deadline": "deadline" })
    }

    fn start_deadline(call: &str) -> Value {
        json!({ "type": "exit", "callId": call, "exitCode": null, "activeDescendants": 0, "deadline": "deadline" })
    }

    #[test]
    fn a_run_start_that_waits_on_an_image_open_leaves_the_reader_free_and_replies_deadline() {
        let harness = short_harness();
        let (workspace, program) = copied_workspace(&harness, "repo");
        let (free, _) = copied_workspace(&harness, "free");
        let Some(oplock) = program_oplock(&program) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let (call, operation) = (uuid(), uuid());
        let body = run_body(
            &call,
            &operation,
            &workspace,
            &["sleep", "0"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        );
        reader_stays_free(&harness, body, &free);
        assert!(oplock.broken(WAIT), "the image open waits on the break");
        assert_eq!(harness.reply(&call), start_deadline(&call));
        assert!(
            harness.jobs.job_handle(&operation).is_none(),
            "the start deadline closes the operation Job"
        );
        // Research U3: a cancel ends the start, or the start waits until the holder lets go. The reply never waits for it.
        drop(oplock);
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "the start ends within 5 s after the holder lets go"
        );
        assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
    }

    #[test]
    fn cancel_and_close_job_stop_a_run_start_with_an_exit_reply_and_never_wait_on_the_open() {
        let harness = Harness::child();
        let (workspace, program) = copied_workspace(&harness, "repo");
        let Some(oplock) = program_oplock(&program) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let stopped = |call: &str| json!({ "type": "exit", "callId": call, "exitCode": null, "activeDescendants": 0 });
        let (canceled, closed, operation) = (uuid(), uuid(), uuid());
        assert!(
            harness.send_within(
                run_body(
                    &canceled,
                    &uuid(),
                    &workspace,
                    &["sleep", "0"],
                    "read",
                    json!({ "deadlineMs": 30_000 }),
                ),
                CLOSE_WAIT
            ),
            "the frame reader never waits on the open"
        );
        assert!(oplock.broken(WAIT), "the image open waits on the break");
        assert!(
            harness.send_within(json!({ "type": "cancel", "callId": canceled }), CLOSE_WAIT),
            "cancel never waits on the open (T314 D7)"
        );
        assert_eq!(harness.reply(&canceled), stopped(&canceled));
        harness.send(run_body(
            &closed,
            &operation,
            &workspace,
            &["sleep", "0"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        ));
        assert!(
            harness.send_within(
                json!({ "type": "closeJob", "operationId": operation }),
                CLOSE_WAIT
            ),
            "closeJob never waits on the open (T314 D7)"
        );
        assert_eq!(harness.reply(&closed), stopped(&closed));
        // Research U3: a cancel ends each start, or a start waits until the holder lets go. No reply waits for it.
        drop(oplock);
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "both starts end within 5 s after the holder lets go"
        );
        assert_eq!(harness.replies_for(&canceled).len(), 1, "one reply");
        assert_eq!(harness.replies_for(&closed).len(), 1, "one reply");
    }

    /// T392, contract §6 "Walks": a `stop` never stops a `run` start. The shell drops it, and the start goes on.
    #[test]
    fn a_stop_during_a_run_start_changes_nothing() {
        let harness = Harness::child();
        let (workspace, program) = copied_workspace(&harness, "repo");
        let Some(oplock) = program_oplock(&program) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        assert!(
            harness.send_within(
                run_body(
                    &call,
                    &uuid(),
                    &workspace,
                    &["sleep", "0"],
                    "read",
                    json!({ "deadlineMs": 30_000 }),
                ),
                CLOSE_WAIT
            ),
            "the frame reader never waits on the open"
        );
        assert!(oplock.broken(WAIT), "the image open waits on the break");
        assert!(
            harness.send_within(json!({ "type": "stop", "callId": call }), CLOSE_WAIT),
            "stop never waits on the open"
        );
        assert!(
            harness.replies_for(&call).is_empty(),
            "the dropped stop has no reply"
        );
        drop(oplock);
        let exit = harness.exit(&call, WAIT).expect("exit").1;
        assert_eq!(
            (exit["exitCode"].clone(), exit["activeDescendants"].clone()),
            (json!(0), json!(0)),
            "the start went on, and the process exited by itself"
        );
    }

    #[test]
    fn a_run_revalidation_that_waits_leaves_the_reader_free_and_replies_deadline() {
        let harness = short_harness();
        let (workspace, program) = copied_workspace(&harness, "repo");
        let (free, _) = copied_workspace(&harness, "free");
        let hold = Hold::new(&program);
        let call = uuid();
        let body = run_body(
            &call,
            &uuid(),
            &workspace,
            &["sleep", "0"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        );
        reader_stays_free(&harness, body, &free);
        assert!(hold.waiting(1, WAIT), "the Git identity read waits");
        assert_eq!(harness.reply(&call), start_deadline(&call));
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "CancelSynchronousIo ends the held open"
        );
        drop(hold);
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "the walk thread ends"
        );
        assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
    }

    #[test]
    fn input_that_comes_before_the_process_start_waits_for_the_start() {
        let harness = Harness::child();
        let (workspace, program) = copied_workspace(&harness, "repo");
        let hold = Hold::new(&program);
        let call = uuid();
        let mut body = run_body(
            &call,
            &uuid(),
            &workspace,
            &["slow-stdin", "0"],
            "read",
            json!({ "deadlineMs": 30_000 }),
        );
        body["inputBytes"] = json!(2 * CHUNK_BYTES);
        assert!(
            harness.send_within(body, CLOSE_WAIT),
            "the frame reader never waits on the open"
        );
        assert!(hold.waiting(1, WAIT), "the start waits");
        let chunk = encode(&vec![b'i'; CHUNK_BYTES]);
        for _ in 0..2 {
            harness.send(json!({ "type": "input", "callId": call, "data": chunk }));
        }
        drop(hold);
        assert_eq!(
            harness.output_line(&call, "stdout", "STDIN"),
            (2 * CHUNK_BYTES).to_string(),
            "the queued chunks reach the child"
        );
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        let written = harness
            .replies_for(&call)
            .iter()
            .filter(|(_, v)| v["type"] == "inputWritten")
            .count();
        assert_eq!(written, 2, "one inputWritten per chunk");
    }

    #[test]
    fn a_lingering_count_whose_open_waits_leaves_the_reader_free_and_replies_deadline() {
        let harness = short_harness();
        let (workspace, _) = copied_workspace(&harness, "repo");
        let (free, _) = copied_workspace(&harness, "free");
        let common = workspace.worktree.join(".git");
        let hold = Hold::new(&common);
        let call = uuid();
        let body = json!({ "type": "lingeringCount", "callId": call, "operationId": uuid(), "commonDirectory": common });
        reader_stays_free(&harness, body, &free);
        assert!(hold.waiting(1, WAIT), "the identity read waits");
        assert_eq!(
            harness.reply(&call),
            deadline_reply("lingeringCount", &call)
        );
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "CancelSynchronousIo ends the held open"
        );
        drop(hold);
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "the walk thread ends"
        );
        assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
    }

    #[test]
    fn a_lingering_count_ignores_cancel_and_close_job() {
        let harness = Harness::child();
        let (workspace, _) = copied_workspace(&harness, "repo");
        let common = workspace.worktree.join(".git");
        let hold = Hold::new(&common);
        let (call, operation) = (uuid(), uuid());
        assert!(
            harness.send_within(
                json!({ "type": "lingeringCount", "callId": call, "operationId": operation, "commonDirectory": common }),
                CLOSE_WAIT
            ),
            "the frame reader never waits on the open"
        );
        assert!(hold.waiting(1, WAIT), "the identity read waits");
        harness.send(json!({ "type": "cancel", "callId": call }));
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        drop(hold);
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "lingeringCount", "callId": call, "count": 0 }),
            "only its reply ends it (T314 D3)"
        );
    }

    #[test]
    fn a_register_whose_revalidation_waits_replies_deadline_and_destroys_the_context() {
        let harness = short_harness();
        let (free, program) = copied_workspace(&harness, "free");
        let worktree = harness.fixture.path("repo");
        std::fs::create_dir_all(worktree.join(".git")).expect("worktree");
        let now = Instant::now();
        let discovery = harness
            .contexts
            .create(ContextKind::RepositoryDiscovery, &worktree, now)
            .expect("discovery context");
        let hold = Hold::new(&worktree);
        let call = uuid();
        let git_directory = worktree.join(".git");
        let body = json!({
            "type": "register", "callId": call, "operationId": uuid(), "bootstrapId": discovery, "gitInstallationId": free.git,
            "repositoryId": uuid(), "worktreeRoot": worktree, "gitDirectory": git_directory, "commonDirectory": git_directory,
        });
        reader_stays_free(&harness, body, &free);
        assert!(hold.waiting(1, WAIT), "the context identity read waits");
        assert_eq!(harness.reply(&call), deadline_reply("register", &call));
        assert!(
            harness.contexts.get(&discovery, now).is_err(),
            "the deadline destroys the context"
        );
        drop(hold);

        // The Git form of a startup context.
        let startup = harness
            .contexts
            .create_startup(&program, Instant::now())
            .expect("startup context");
        let hold = Hold::new(&program);
        let call = uuid();
        let body = json!({ "type": "register", "callId": call, "operationId": uuid(), "bootstrapId": startup, "gitInstallationId": uuid(), "version": "2.55.0.windows.3", "digest": DIGEST, "confirm": false });
        reader_stays_free(&harness, body, &free);
        assert!(hold.waiting(1, WAIT), "the Git identity read waits");
        assert_eq!(harness.reply(&call), deadline_reply("register", &call));
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "CancelSynchronousIo ends the held open"
        );
        assert!(
            harness.contexts.get(&startup, Instant::now()).is_err(),
            "the deadline destroys the context"
        );
    }

    /// Waits for two replies. Returns how many replies `ok` accepts, and the other replies.
    fn split_replies(
        harness: &Harness,
        calls: [&str; 2],
        ok: impl Fn(&Value) -> bool,
    ) -> (usize, Vec<Value>) {
        let replies = calls.map(|call| harness.reply(call));
        let succeeded = replies.iter().filter(|reply| ok(reply)).count();
        let others = replies.into_iter().filter(|reply| !ok(reply)).collect();
        (succeeded, others)
    }

    #[test]
    fn two_register_frames_on_one_context_bind_it_once() {
        let harness = Harness::child();
        let (free, _) = copied_workspace(&harness, "free");
        let worktree = harness.fixture.path("repo");
        std::fs::create_dir_all(worktree.join(".git")).expect("worktree");
        let discovery = harness
            .contexts
            .create(ContextKind::RepositoryDiscovery, &worktree, Instant::now())
            .expect("discovery context");
        let hold = Hold::new(&worktree);
        let (operation, git_directory) = (uuid(), worktree.join(".git"));
        let calls = [uuid(), uuid()];
        for call in &calls {
            let body = json!({
                "type": "register", "callId": call, "operationId": operation, "bootstrapId": discovery, "gitInstallationId": free.git,
                "repositoryId": uuid(), "worktreeRoot": worktree, "gitDirectory": git_directory, "commonDirectory": git_directory,
            });
            assert!(
                harness.send_within(body, CLOSE_WAIT),
                "the reader stays free"
            );
        }
        assert!(hold.waiting(2, WAIT), "both identity reads wait");
        drop(hold);
        let (approved, others) = split_replies(&harness, [&calls[0], &calls[1]], |reply| {
            reply["result"] == "approved"
        });
        assert_eq!(approved, 1, "one context binds one repository ID");
        assert_eq!(others[0]["code"], "UNKNOWN_TARGET", "{others:?}");
    }

    #[test]
    fn one_git_probe_context_serves_either_register_or_resolve_git() {
        let harness = Harness::child();
        let program = git_copy(&harness, "Git\\cmd");
        let resolved = git_copy(&harness, "Git\\core");
        let startup = harness
            .contexts
            .create_startup(&program, Instant::now())
            .expect("startup context");
        let (held, held_resolved) = (Hold::new(&program), Hold::new(&resolved));
        let (operation, register, resolve) = (uuid(), uuid(), uuid());
        let bodies = [
            json!({ "type": "register", "callId": register, "operationId": operation, "bootstrapId": startup, "gitInstallationId": uuid(), "version": "2.55.0.windows.3", "digest": DIGEST, "confirm": false }),
            json!({ "type": "resolveGit", "callId": resolve, "operationId": operation, "bootstrapId": startup, "executablePath": resolved }),
        ];
        for body in bodies {
            assert!(
                harness.send_within(body, CLOSE_WAIT),
                "the reader stays free"
            );
        }
        assert!(
            held.waiting(1, WAIT) && held_resolved.waiting(1, WAIT),
            "both reads wait"
        );
        drop((held, held_resolved));
        let (used, others) = split_replies(&harness, [&register, &resolve], |reply| {
            reply["result"] == "approved" || reply["bootstrapId"].is_string()
        });
        assert_eq!(used, 1, "one frame uses the context");
        assert_eq!(others[0]["code"], "UNKNOWN_TARGET", "{others:?}");
    }

    #[test]
    fn a_git_confirmation_of_an_older_session_shows_no_dialog() {
        let harness = Harness::child();
        let (shown, dialogs) = mpsc::channel();
        let shown = Mutex::new(shown);
        harness
            .requests
            .set_git_confirmation(Box::new(move |_, _, _| {
                let _ = shown.lock().expect("shown").send(());
                Registered::Declined
            }));
        let generation = harness.requests.current();
        harness.requests.service_exited();
        let program = test_exe();
        let proposal = ConfirmedGit {
            selected_path: program.clone(),
            executable_path: program.clone(),
            version: "2.55.0.windows.3".to_string(),
            digest: DIGEST.to_string(),
        };
        let identity = read_identity(&program).expect("identity");
        harness
            .requests
            .confirm_git(proposal.clone(), identity, &uuid(), &uuid(), generation);
        harness.requests.confirm_git(
            proposal,
            identity,
            &uuid(),
            &uuid(),
            harness.requests.current(),
        );
        dialogs.recv_timeout(WAIT).expect("the current dialog");
        assert!(
            dialogs.recv_timeout(Duration::from_secs(1)).is_err(),
            "the walk of the older session shows no dialog (T314 review fix 4)"
        );
    }

    #[test]
    fn a_resolve_git_finish_of_an_older_session_keeps_the_first_context_and_binds_nothing() {
        let harness = Harness::child();
        let wrapper = git_copy(&harness, "cmd");
        let resolved = git_copy(&harness, "git-core");
        let now = Instant::now();
        let candidate = harness
            .contexts
            .create(ContextKind::GitProbe, &wrapper, now)
            .expect("context");
        let generation = harness.requests.current();
        harness.requests.service_exited();
        let (operation, call) = (uuid(), uuid());
        let moved = Moved {
            bootstrap_id: &candidate,
            operation_id: &operation,
            resolved: &resolved,
            now,
        };
        let identity = read_identity(&resolved).ok();
        assert_eq!(
            harness
                .requests
                .resolve_finish(generation, &moved, identity, &call),
            None
        );
        assert!(
            harness.contexts.get(&candidate, now).is_ok(),
            "the first context stays (T314 review fix 5)"
        );
        assert!(harness.requests.state().owners.is_empty(), "no new owner");
    }

    #[test]
    fn a_wsl_reread_finish_of_an_older_session_binds_nothing() {
        let harness = Harness::child();
        let discovery = harness
            .contexts
            .create(
                ContextKind::RepositoryDiscovery,
                Path::new(WSL_PATH),
                Instant::now(),
            )
            .expect("pending WSL context");
        let generation = harness.requests.current();
        harness.requests.service_exited();
        let git_directory = PathBuf::from(format!(r"{WSL_PATH}\.git"));
        let repository = Repository {
            worktree_root: PathBuf::from(WSL_PATH),
            git_directory: git_directory.clone(),
            git_identity: PhysicalIdentity::Wsl(wsl_git_directory()),
            common_directory: git_directory,
            git_installation_id: uuid(),
        };
        let (repository_id, call) = (uuid(), uuid());
        // The same identity and a live context: only the generation check refuses the bind (review S3).
        assert_eq!(
            harness.requests.bind_wsl(
                generation,
                &discovery,
                &repository_id,
                Some(repository),
                &call
            ),
            None
        );
        let state = harness.requests.state();
        assert!(
            state.repositories.is_empty() && state.issued.is_empty(),
            "a reread of an older session binds nothing"
        );
    }

    #[test]
    fn a_resolve_git_whose_open_waits_replies_deadline_and_keeps_the_first_context() {
        let harness = short_harness();
        let (free, _) = copied_workspace(&harness, "free");
        let wrapper = git_copy(&harness, "cmd");
        let resolved = git_copy(&harness, "git-core");
        let now = Instant::now();
        let candidate = harness
            .contexts
            .create(ContextKind::GitProbe, &wrapper, now)
            .expect("context");
        let hold = Hold::new(&resolved);
        let call = uuid();
        let body = json!({ "type": "resolveGit", "callId": call, "operationId": uuid(), "bootstrapId": candidate, "executablePath": resolved });
        reader_stays_free(&harness, body, &free);
        assert!(hold.waiting(1, WAIT), "the resolved identity read waits");
        assert_eq!(harness.reply(&call), deadline_reply("resolveGit", &call));
        assert!(
            harness.contexts.get(&candidate, now).is_ok(),
            "the first context stays"
        );
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "CancelSynchronousIo ends the held open"
        );
        drop(hold);
        assert!(
            eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0),
            "the walk thread ends"
        );
        assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
    }

    #[test]
    fn a_wsl_anchor_start_never_holds_the_supervisor_lock() {
        let harness = Harness::child();
        let program = git_copy(&harness, "anchor");
        let Some(oplock) = program_oplock(&program) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let operation = uuid();
        harness.jobs.open(&operation).expect("open");
        let command = wsl::Command {
            program: program.clone(),
            arguments: crate::jobs::tests::child_arguments(&["sleep", "60000"]),
            environment: std::env::vars_os().collect(),
            stdin: wsl::Stdin::Open,
        };
        let (done, started) = mpsc::channel();
        {
            let (jobs, operation, directory) = (
                Arc::clone(&harness.jobs),
                operation.clone(),
                harness.fixture.0.clone(),
            );
            std::thread::spawn(move || {
                let _ = done.send(jobs.start_anchor(&operation, &command, &directory));
            });
        }
        assert!(
            oplock.broken(WAIT),
            "the anchor image open waits on the break"
        );
        let (closed, close_done) = mpsc::channel();
        {
            let (jobs, operation) = (Arc::clone(&harness.jobs), operation.clone());
            std::thread::spawn(move || {
                jobs.close(&operation);
                let _ = closed.send(());
            });
        }
        assert!(
            close_done.recv_timeout(CLOSE_WAIT).is_ok(),
            "close does not wait for the anchor start (T314 D7)"
        );
        drop(oplock);
        assert_eq!(
            started.recv_timeout(WAIT).expect("the start returns"),
            Err(crate::spawn::SpawnError::OwnershipFailed),
            "an anchor that finds its Job closed ends"
        );
    }

    // ---- Terminal input and console variants (contract §6 "Console and input", plan.md F11, research.md R14 S17) ----

    fn search_path(name: &str) -> Option<PathBuf> {
        std::env::split_paths(&std::env::var_os("PATH")?)
            .map(|dir| dir.join(name))
            .find(|p| p.is_file())
    }

    pub(crate) fn find_git() -> Option<PathBuf> {
        let found = std::env::var_os("ARBARETO_TEST_GIT")
            .map(PathBuf::from)
            .filter(|p| p.is_file())
            .or_else(|| search_path("git.exe"));
        match &found {
            Some(git) => println!("GIT {}", git.display()),
            None => println!("SKIP: Git executable absent"),
        }
        found
    }

    fn find_program(name: &str, system: &str) -> Option<PathBuf> {
        let root = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        let found = Some(root.join(system))
            .filter(|p| p.is_file())
            .or_else(|| search_path(name));
        if found.is_none() {
            println!("SKIP: {name} absent");
        }
        found
    }

    /// The service environment of the Git tests. HOME and the global configuration point into the owned fixture.
    fn owned_environment(home: &Path) -> Vec<(OsString, OsString)> {
        let redirected = ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "EMAIL"];
        let mut environment: Vec<(OsString, OsString)> = std::env::vars_os()
            .filter(|(k, _)| {
                let name = k.to_string_lossy().to_ascii_uppercase();
                !name.starts_with("GIT_") && !redirected.contains(&name.as_str())
            })
            .collect();
        for (k, v) in [
            ("HOME", home.to_path_buf()),
            ("USERPROFILE", home.to_path_buf()),
            ("XDG_CONFIG_HOME", home.join(".config")),
            ("GIT_CONFIG_GLOBAL", home.join(".gitconfig")),
            ("GIT_CONFIG_NOSYSTEM", PathBuf::from("1")),
        ] {
            environment.push((OsString::from(k), v.into_os_string()));
        }
        environment
    }

    /// Runs a fixture command with a bound. Returns its exit status and output.
    fn run_fixture(command: &mut Command, timeout: Duration) -> (i32, String) {
        let mut child = command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn fixture command");
        let mut stdout = child.stdout.take().expect("stdout");
        let mut stderr = child.stderr.take().expect("stderr");
        let out = std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stdout.read_to_string(&mut text);
            text
        });
        let err = std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        });
        let deadline = Instant::now() + timeout;
        let status = loop {
            if let Some(status) = child.try_wait().expect("try_wait") {
                break status;
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                panic!("fixture command exceeded {timeout:?}: {command:?}");
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        (
            status.code().unwrap_or(-1),
            format!(
                "{}{}",
                out.join().unwrap_or_default(),
                err.join().unwrap_or_default()
            ),
        )
    }

    struct GitFixture {
        harness: Harness,
        git: PathBuf,
        environment: Vec<(OsString, OsString)>,
        repository: PathBuf,
        workspace: Workspace,
    }

    impl GitFixture {
        /// Builds an owned repository with one staged file and the `pre-commit` hook that `hook` writes.
        fn new(git: PathBuf, hook: impl FnOnce(&Fixture) -> String) -> GitFixture {
            let fixture = Fixture::new();
            let home = fixture.path("home");
            let environment = owned_environment(&home);
            let harness = Harness::new(
                fixture,
                Vec::new(),
                environment.clone(),
                Duration::from_millis(WALK_DEADLINE_MS),
            );
            let hook = hook(&harness.fixture);
            std::fs::create_dir_all(home.join(".config")).expect("home");
            std::fs::write(
                home.join(".gitconfig"),
                "[user]\n\tname = Arbareto Fixture\n\temail = fixture@arbareto.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[credential]\n\thelper =\n",
            )
            .expect("global configuration");
            let repository = harness.fixture.path("repo");
            std::fs::create_dir(&repository).expect("repository folder");
            let fixture_git = |args: &[&str]| {
                let mut command = Command::new(&git);
                command
                    .args(args)
                    .current_dir(&repository)
                    .env_clear()
                    .envs(environment.iter().map(|(k, v)| (k, v)));
                run_fixture(&mut command, WAIT)
            };
            assert_eq!(fixture_git(&["init", "--quiet"]).0, 0, "git init");
            std::fs::write(repository.join("a.txt"), "a\n").expect("file");
            assert_eq!(fixture_git(&["add", "a.txt"]).0, 0, "git add");
            std::fs::write(
                repository.join(".git").join("hooks").join("pre-commit"),
                &hook,
            )
            .expect("hook");
            let git_id = harness.register_git(&git);
            let repository_id = harness.register_repository(&git_id, &repository);
            let workspace = Workspace {
                git: git_id,
                repository: repository_id,
                worktree: repository.clone(),
            };
            GitFixture {
                harness,
                git,
                environment,
                repository,
                workspace,
            }
        }

        fn commit(&self, operation: &str, deadline_ms: u64) -> String {
            self.harness.started(operation, &self.workspace);
            let call = uuid();
            let mut body = run_body(
                &call,
                operation,
                &self.workspace,
                &["commit", "--quiet", "--file=-"],
                "mutation",
                json!({ "deadlineMs": deadline_ms, "stallMs": STALL_MS }),
            );
            body["input"] = json!(encode(b"Fixture commit\n"));
            self.harness.send(body);
            call
        }

        /// Runs the fixture Git in `directory` with the owned environment.
        fn git(&self, directory: &Path, args: &[&str], timeout: Duration) -> (i32, String) {
            let mut command = Command::new(&self.git);
            command
                .args(args)
                .current_dir(directory)
                .env_clear()
                .envs(self.environment.iter().map(|(k, v)| (k, v)));
            run_fixture(&mut command, timeout)
        }

        fn no_commit_exists(&self) -> bool {
            self.git(
                &self.repository,
                &["rev-parse", "--verify", "-q", "HEAD"],
                WAIT,
            )
            .0 != 0
        }
    }

    fn sh_path(path: &Path) -> String {
        path.to_string_lossy().replace('\\', "/")
    }

    /// A commit whose hook waits on input ends with a non-zero exit within 10 s. No commit exists.
    fn assert_hook_fails_fast(variant: &str, wait: &str) {
        let Some(git) = find_git() else { return };
        let fixture = GitFixture::new(git, |_| {
            format!("#!/bin/sh\necho \"HOOK {variant}\" >&2\n{wait}\n")
        });
        let start = Instant::now();
        let call = fixture.commit(&uuid(), REGISTERED_DEADLINE_MS);
        let (arrived, exit) = fixture
            .harness
            .exit(&call, Duration::from_secs(10))
            .unwrap_or_else(|| panic!("{variant}: no exit within 10 s"));
        println!(
            "OBSERVATION T027: {variant} hook commit ended after {} ms",
            arrived.duration_since(start).as_millis()
        );
        assert!(
            exit["exitCode"].as_u64().is_some_and(|code| code != 0),
            "{variant}: a non-zero exit code: {exit}"
        );
        assert!(
            String::from_utf8_lossy(&fixture.harness.output(&call, "stderr"))
                .contains(&format!("HOOK {variant}")),
            "{variant}: the hook output reaches stderr"
        );
        assert!(fixture.no_commit_exists(), "{variant}: no commit exists");
    }

    #[test]
    fn a_hook_that_reads_the_terminal_fails_the_commit_within_10_seconds() {
        assert_hook_fails_fast("tty", "read -r line < /dev/tty");
    }

    #[test]
    fn a_hook_that_asks_for_credentials_fails_the_commit_within_10_seconds() {
        assert_hook_fails_fast(
            "credential",
            "printf 'protocol=https\\nhost=example.invalid\\n\\n' | git credential fill",
        );
    }

    #[test]
    fn a_hook_that_sleeps_20_seconds_proves_that_the_10_second_bound_can_fail() {
        let Some(git) = find_git() else { return };
        let fixture = GitFixture::new(git, |_| {
            "#!/bin/sh\necho \"HOOK sleep\" >&2\nsleep 20\n".to_string()
        });
        let call = fixture.commit(&uuid(), REGISTERED_DEADLINE_MS);
        assert!(
            fixture
                .harness
                .exit(&call, Duration::from_secs(10))
                .is_none(),
            "the control hook is still running after 10 s"
        );
        fixture
            .harness
            .send(json!({ "type": "cancel", "callId": call }));
        assert_eq!(
            fixture
                .harness
                .exit(&call, CLOSE_BOUND)
                .expect("cancel ends the control")
                .1["exitCode"],
            Value::Null
        );
        assert!(fixture.no_commit_exists());
    }

    /// A commit whose hook waits on a hidden console ends at a 5-second deadline with every descendant.
    fn assert_console_wait_ends_at_the_deadline(
        variant: &str,
        program: &Path,
        hook_line: impl FnOnce(&Fixture) -> String,
    ) {
        let program = read_identity(program).expect("program identity");
        let Some(git) = find_git() else { return };
        let fixture = GitFixture::new(git, |root| {
            format!(
                "#!/bin/sh\necho \"HOOK {variant}\" >&2\n{}\n",
                hook_line(root)
            )
        });
        let operation = uuid();
        let start = Instant::now();
        let call = fixture.commit(&operation, 5_000);
        assert!(
            eventually(WAIT, || fixture
                .harness
                .jobs
                .process_ids(&operation)
                .into_iter()
                .any(|pid| image_identity(pid) == Some(program))),
            "{variant}: the waiting program runs in the Job"
        );
        let processes: Vec<Proc> = fixture
            .harness
            .jobs
            .process_ids(&operation)
            .into_iter()
            .filter_map(Proc::try_open)
            .collect();
        assert!(
            !processes.is_empty(),
            "{variant}: the Job holds the commit processes"
        );
        let (arrived, exit) = fixture
            .harness
            .exit(&call, Duration::from_secs(10))
            .expect("exit at the deadline");
        let elapsed = arrived.duration_since(start);
        println!(
            "OBSERVATION T027: {variant} console wait ended after {} ms",
            elapsed.as_millis()
        );
        assert!(
            elapsed >= Duration::from_millis(4_500) && elapsed < Duration::from_secs(8),
            "{variant}: the commit ends at the deadline"
        );
        assert_eq!(exit["deadline"], "deadline", "{variant}");
        assert_eq!(
            exit["exitCode"],
            Value::Null,
            "{variant}: the Job close ended the commit"
        );
        for process in &processes {
            assert!(
                process.exits_within(Duration::from_secs(1)),
                "{variant}: process {} remains",
                process.pid
            );
        }
        assert!(fixture.no_commit_exists(), "{variant}: no commit exists");
    }

    #[test]
    fn a_hook_that_reads_a_secure_console_string_ends_at_the_commit_deadline() {
        let Some(powershell) = find_program(
            "powershell.exe",
            r"System32\WindowsPowerShell\v1.0\powershell.exe",
        ) else {
            return;
        };
        assert_console_wait_ends_at_the_deadline("powershell", &powershell, |_| {
            format!(
                "'{}' -NoProfile -Command \"Read-Host -AsSecureString x\"",
                sh_path(&powershell)
            )
        });
    }

    #[test]
    fn a_hook_that_waits_for_an_ssh_key_passphrase_ends_at_the_commit_deadline() {
        let Some(keygen) = find_program("ssh-keygen.exe", r"System32\OpenSSH\ssh-keygen.exe")
        else {
            return;
        };
        assert_console_wait_ends_at_the_deadline("ssh-keygen", &keygen, |root| {
            format!(
                "'{}' -y -f '{}'",
                sh_path(&keygen),
                sh_path(&passphrase_key(&keygen, root))
            )
        });
    }

    /// The file identity of the image of a process. The query handle never ends the process.
    fn image_identity(pid: u32) -> Option<crate::bootstrap::Identity> {
        use std::os::windows::ffi::OsStringExt;
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows::Win32::System::Threading::{
            OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
            QueryFullProcessImageNameW,
        };
        // SAFETY: the call returns a new handle or fails.
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
        // SAFETY: OpenProcess returned a new handle that nothing else owns.
        let handle = unsafe { OwnedHandle::from_raw_handle(handle.0) };
        let mut buffer = vec![0u16; 32_768];
        let mut size = buffer.len() as u32;
        // SAFETY: `buffer` holds `size` UTF-16 units, and `handle` stays open for the call.
        unsafe {
            QueryFullProcessImageNameW(
                HANDLE(handle.as_raw_handle()),
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buffer.as_mut_ptr()),
                &mut size,
            )
        }
        .ok()?;
        read_identity(&PathBuf::from(OsString::from_wide(
            &buffer[..size as usize],
        )))
        .ok()
    }

    /// Generates a passphrase key under the owned root, as plan.md F11 and F30 do.
    fn passphrase_key(keygen: &Path, root: &Fixture) -> PathBuf {
        let key = root.path("key");
        let mut command = Command::new(keygen);
        command
            .args([
                "-q",
                "-t",
                "ed25519",
                "-N",
                "arbareto-passphrase",
                "-C",
                "fixture",
                "-f",
            ])
            .arg(&key);
        assert_eq!(
            run_fixture(&mut command, WAIT).0,
            0,
            "generate a passphrase key under the owned root"
        );
        key
    }

    // ---- T225: real activity cases (contract §6 "Activity and stall notice", §12 "Deadlines and Cancel", research.md R14) ----

    fn find_openssh() -> Option<PathBuf> {
        let found = find_program("ssh-keygen.exe", r"System32\OpenSSH\ssh-keygen.exe");
        if found.is_none() {
            println!("SKIP: openssh");
        }
        found
    }

    /// An idle Git sends one `stalled` event 15 to 17 seconds after its last activity. Cancel then closes the Job with every process.
    fn assert_stall_then_close(
        fixture: &GitFixture,
        variant: &str,
        operation: &str,
        call: &str,
        sent: Instant,
    ) {
        let harness = &fixture.harness;
        let mut io = LastIo::new(sent);
        let (stalled_at, stalled) = loop {
            io.read(&harness.jobs, operation);
            let ended = harness.wait_reply(Duration::from_millis(50), |v| {
                v["callId"] == call && (v["type"] == "activity" || v["type"] == "exit")
            });
            if let Some(ended) = ended {
                break ended;
            }
            assert!(
                sent.elapsed() < Duration::from_secs(30),
                "{variant}: no activity event within 30 s"
            );
        };
        assert_eq!(
            stalled,
            json!({ "type": "activity", "callId": call, "state": "stalled" }),
            "{variant}"
        );
        let most = stalled_at - io.before;
        let least = stalled_at - harness.last_activity(call, stalled_at, &io);
        println!(
            "OBSERVATION T225: {variant} sent stalled {} to {} ms after its last activity, {} ms after the send",
            least.as_millis(),
            most.as_millis(),
            (stalled_at - sent).as_millis()
        );
        assert!(
            most >= Duration::from_secs(15) && least < Duration::from_secs(17),
            "{variant}: {least:?} to {most:?} after the last activity"
        );
        let processes: Vec<Proc> = harness
            .jobs
            .process_ids(operation)
            .into_iter()
            .filter_map(Proc::try_open)
            .collect();
        assert!(
            !processes.is_empty(),
            "{variant}: the Job holds the waiting processes"
        );
        harness.send(json!({ "type": "cancel", "callId": call }));
        let exit = harness
            .exit(call, CLOSE_BOUND)
            .unwrap_or_else(|| panic!("{variant}: cancel ends the run"))
            .1;
        assert_eq!(
            exit["exitCode"],
            Value::Null,
            "{variant}: the Job close ended Git"
        );
        for process in &processes {
            assert!(
                process.exits_within(CLOSE_BOUND),
                "{variant}: process {} remains",
                process.pid
            );
        }
        let activity = harness
            .replies_for(call)
            .iter()
            .filter(|(_, v)| v["type"] == "activity")
            .count();
        assert_eq!(activity, 1, "{variant}: stalled goes out once");
    }

    /// Plan.md F11: the `ssh-keygen` console variant of a commit hook.
    #[test]
    fn a_commit_hook_that_waits_on_ssh_keygen_sends_stalled_after_15_seconds() {
        let (Some(keygen), Some(git)) = (find_openssh(), find_git()) else {
            return;
        };
        let fixture = GitFixture::new(git, |root| {
            format!(
                "#!/bin/sh\necho \"HOOK ssh-keygen\" >&2\n'{}' -y -f '{}'\n",
                sh_path(&keygen),
                sh_path(&passphrase_key(&keygen, root))
            )
        });
        let operation = uuid();
        let sent = Instant::now();
        let call = fixture.commit(&operation, 30_000);
        assert_stall_then_close(&fixture, "F11 commit", &operation, &call, sent);
        assert!(
            String::from_utf8_lossy(&fixture.harness.output(&call, "stderr"))
                .contains("HOOK ssh-keygen"),
            "the hook ran"
        );
        assert!(fixture.no_commit_exists());
    }

    /// Plan.md F30 "stall" (research.md R14 S24): `core.sshCommand` runs `ssh-keygen -y` on a passphrase key.
    /// `sleep` makes the last process start late, as a loaded PC does.
    /// The trailing `#` comments out the arguments that Git appends.
    #[test]
    fn a_network_fetch_whose_ssh_command_waits_on_ssh_keygen_sends_stalled_after_15_seconds() {
        let (Some(keygen), Some(git)) = (find_openssh(), find_git()) else {
            return;
        };
        let fixture = GitFixture::new(git, |_| "#!/bin/sh\n".to_string());
        let key = passphrase_key(&keygen, &fixture.harness.fixture);
        let command = format!(
            "sleep 3; '{}' -y -f '{}' #",
            sh_path(&keygen),
            sh_path(&key)
        );
        for args in [
            ["config", "remote.origin.url", "ssh://localhost/x.git"],
            ["config", "core.sshCommand", &command],
        ] {
            assert_eq!(
                fixture.git(&fixture.repository, &args, WAIT).0,
                0,
                "{args:?}"
            );
        }
        let operation = uuid();
        fixture.harness.started(&operation, &fixture.workspace);
        let call = uuid();
        let sent = Instant::now();
        fixture.harness.send(run_body(
            &call,
            &operation,
            &fixture.workspace,
            &["fetch", "origin"],
            "network",
            network_limits(INACTIVITY_MS, 60_000),
        ));
        assert_stall_then_close(&fixture, "F30 fetch", &operation, &call, sent);
    }

    const BIG_BYTES: usize = 300_000_000;
    const SLOW_FETCH_INACTIVITY_MS: u64 = 2_000;

    /// Writes pseudo-random bytes in 1 MiB chunks, so the data never sits in memory. zlib cannot compress them.
    fn write_incompressible(path: &Path, bytes: usize) {
        let mut file = std::fs::File::create(path).expect("big file");
        let mut chunk = vec![0u8; 1 << 20];
        let mut state = 0x9E37_79B9_7F4A_7C15u64;
        let mut left = bytes;
        while left > 0 {
            for word in chunk.as_chunks_mut::<8>().0 {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                *word = state.to_le_bytes();
            }
            let n = left.min(chunk.len());
            file.write_all(&chunk[..n]).expect("write the big file");
            left -= n;
        }
    }

    /// T225 `slow-fetch`: a silent fetch of a 300 MB blob over local transport changes its Job I/O sum, so a 2-second inactivity limit never fires.
    #[test]
    fn a_silent_300_mb_fetch_stays_active_under_a_2_second_inactivity_limit() {
        let Some(git) = find_git() else { return };
        let fixture = GitFixture::new(git, |_| "#!/bin/sh\n".to_string());
        let remote = fixture.harness.fixture.path("remote");
        std::fs::create_dir(&remote).expect("remote folder");
        let long = Duration::from_secs(300);
        assert_eq!(fixture.git(&remote, &["init", "--quiet"], WAIT).0, 0);
        // As plan.md F30: the remote stores the blob without compression.
        assert_eq!(
            fixture
                .git(&remote, &["config", "core.compression", "0"], WAIT)
                .0,
            0
        );
        write_incompressible(&remote.join("big.bin"), BIG_BYTES);
        assert_eq!(
            fixture.git(&remote, &["add", "big.bin"], long).0,
            0,
            "git add"
        );
        assert_eq!(
            fixture
                .git(&remote, &["commit", "--quiet", "-m", "big"], long)
                .0,
            0,
            "git commit"
        );
        let url = remote.to_string_lossy().into_owned();
        // The `network` policy sets `GIT_PROTOCOL_FROM_USER=0`, which blocks `file` without this key, as in plan.md F27 to F30.
        for args in [
            &["remote", "add", "origin", &url][..],
            &["config", "protocol.file.allow", "always"],
        ] {
            assert_eq!(
                fixture.git(&fixture.repository, args, WAIT).0,
                0,
                "{args:?}"
            );
        }
        let operation = uuid();
        fixture.harness.started(&operation, &fixture.workspace);
        let call = uuid();
        let sent = Instant::now();
        fixture.harness.send(run_body(
            &call,
            &operation,
            &fixture.workspace,
            &["fetch", "-q", "origin"],
            "network",
            network_limits(SLOW_FETCH_INACTIVITY_MS, 600_000),
        ));
        let mut sums = Vec::new();
        let (at, exit) = loop {
            if let Some(found) = fixture.harness.exit(&call, Duration::from_secs(1)) {
                break found;
            }
            sums.push(fixture.harness.jobs.io_sum(&operation));
            assert!(
                sent.elapsed() < Duration::from_secs(620),
                "the fetch ends at its ceiling"
            );
        };
        let elapsed = at - sent;
        println!(
            "OBSERVATION T225: slow-fetch exit {exit} after {} ms, Job I/O sum each second {sums:?}",
            elapsed.as_millis()
        );
        assert!(
            exit.get("deadline").is_none(),
            "no false inactivity end: {exit}"
        );
        assert_eq!(
            exit["exitCode"],
            0,
            "{}",
            String::from_utf8_lossy(&fixture.harness.output(&call, "stderr"))
        );
        let replies = fixture.harness.replies_for(&call);
        assert!(
            !replies
                .iter()
                .any(|(_, v)| v["type"] == "output" || v["type"] == "activity"),
            "a silent fetch sends no output byte and no activity event"
        );
        if elapsed < Duration::from_millis(SLOW_FETCH_INACTIVITY_MS) {
            println!("SKIP: slow-fetch: the fetch ended within {SLOW_FETCH_INACTIVITY_MS} ms");
            return;
        }
        let (code, size) = fixture.git(
            &fixture.repository,
            &["cat-file", "-s", "FETCH_HEAD:big.bin"],
            WAIT,
        );
        assert_eq!((code, size.trim()), (0, BIG_BYTES.to_string().as_str()));
    }
    // ---- Feature 003: the PuTTY pair, `pageant`, and `terminal` (contract Δ6, T027) ----

    use crate::putty::tests::{installed, plink_settings, sandbox};
    use crate::settings::{KeyFile, SyncSettings};

    /// The shell settings that a test changes while the requests read them.
    fn sync_settings(harness: &Harness, settings: SyncSettings) -> Arc<Mutex<SyncSettings>> {
        let shared = Arc::new(Mutex::new(settings));
        let read = Arc::clone(&shared);
        harness
            .requests
            .set_sync_settings(Box::new(move || read.lock().expect("settings").clone()));
        shared
    }

    /// The child harness without an inherited SSH variable, so each value comes from the shell.
    fn ssh_free_harness() -> Harness {
        let environment = std::env::vars_os()
            .filter(|(name, _)| {
                !["GIT_SSH", "GIT_SSH_COMMAND", "GIT_SSH_VARIANT"]
                    .iter()
                    .any(|ssh| crate::env_sanitize::name_is(name, ssh))
            })
            .collect();
        Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            environment,
            Duration::from_millis(WALK_DEADLINE_MS),
        )
    }

    /// The `ENV` line of a run of the `env` child mode.
    fn ssh_variables(
        harness: &Harness,
        operation: &str,
        workspace: &Workspace,
        policy: &str,
    ) -> Value {
        let limits = match policy {
            "read" | "mutation" | "search" => json!({ "deadlineMs": 30_000 }),
            _ => network_limits(30_000, 60_000),
        };
        let call = uuid();
        harness.send(run_body(
            &call,
            operation,
            workspace,
            &["env", "GIT_SSH_COMMAND", "GIT_SSH_VARIANT"],
            policy,
            limits,
        ));
        let line = harness.output_line(&call, "stdout", "ENV");
        assert_eq!(
            harness.exit(&call, WAIT).expect("exit").1["exitCode"],
            0,
            "{policy}"
        );
        serde_json::from_str(&line).expect("ENV JSON")
    }

    #[test]
    fn only_a_remote_run_on_a_windows_context_gets_the_putty_pair_and_only_under_plink() {
        let harness = ssh_free_harness();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::Fetch, &workspace);
        let plink = harness.fixture.path(r"it's PuTTY\plink.exe");
        let settings = sync_settings(&harness, plink_settings(&plink));
        let none = json!({ "GIT_SSH_COMMAND": null, "GIT_SSH_VARIANT": null });
        let quoted = format!(
            "'{}' -batch",
            plink.to_str().expect("path").replace('\'', r"'\''")
        );
        assert_eq!(
            ssh_variables(&harness, &operation, &workspace, "remote"),
            json!({ "GIT_SSH_COMMAND": quoted, "GIT_SSH_VARIANT": "plink" })
        );
        for policy in ["read", "mutation", "network", "integrate", "search"] {
            assert_eq!(
                ssh_variables(&harness, &operation, &workspace, policy),
                none,
                "{policy}"
            );
        }
        *settings.lock().expect("settings") = SyncSettings::default();
        assert_eq!(
            ssh_variables(&harness, &operation, &workspace, "remote"),
            none,
            "Git's own configuration"
        );
    }

    /// Feature 027 spec Q8 and FR-011: a background run never gets the PuTTY pair, also under plink.
    #[test]
    fn a_background_run_gets_no_putty_pair_under_plink() {
        let harness = ssh_free_harness();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::BackgroundFetch, &workspace);
        let plink = harness.fixture.path("plink.exe");
        sync_settings(&harness, plink_settings(&plink));
        assert_eq!(
            ssh_variables(&harness, &operation, &workspace, "background"),
            json!({ "GIT_SSH_COMMAND": null, "GIT_SSH_VARIANT": null })
        );
    }

    #[test]
    fn a_wsl_remote_run_gets_no_putty_variable() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let plink = wsl.harness.fixture.path("plink.exe");
        sync_settings(&wsl.harness, plink_settings(&plink));
        let operation = uuid();
        let common = wsl::WslIdentity {
            guid: WSL_GUID.to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "4243".to_string(),
        };
        wsl.harness.requests.tag(
            &operation,
            Mutation::Fetch,
            crate::bootstrap::PhysicalIdentity::Wsl(common),
        );
        let before = wsl.host.commands().len();
        let call = uuid();
        wsl.harness.send(json!({
            "type": "run", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
            "gitInstallationId": git, "repositoryId": repository, "arguments": ["--no-lazy-fetch", "fetch", "--", "origin"],
            "environmentPolicy": "remote", "limits": network_limits(30_000, 60_000),
        }));
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED")
        );
        let launched = wsl.host.commands();
        assert_eq!(launched.len(), before + 2, "the anchor and the Git process");
        for command in &launched[before..] {
            assert!(
                !command.environment.iter().any(|(name, _)| {
                    ["GIT_SSH_COMMAND", "GIT_SSH_VARIANT"]
                        .iter()
                        .any(|ssh| crate::env_sanitize::name_is(name, ssh))
                }),
                "{:?}",
                command.environment
            );
            assert!(!command.arguments.iter().any(|a| a.contains("plink")));
        }
    }

    fn pageant_remote(call: &str, operation: &str, repository: &str, remote: &str) -> Value {
        json!({ "type": "pageant", "callId": call, "operationId": operation, "repositoryId": repository, "remote": remote })
    }

    fn pageant_clone(call: &str, operation: &str, clone: &str) -> Value {
        json!({ "type": "pageant", "callId": call, "operationId": operation, "cloneId": clone })
    }

    fn pageant_result(call: &str, result: &str) -> Value {
        json!({ "type": "pageant", "callId": call, "result": result })
    }

    #[test]
    fn with_git_a_pageant_request_replies_git_and_starts_no_process() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (clone, _) = harness.contexts.create_clone(
            &harness.fixture.path("clone"),
            "ssh://example.test/a.git",
            None,
            Instant::now(),
        );
        let operation = uuid();
        for body in [
            pageant_remote(&uuid(), &operation, &workspace.repository, "origin"),
            pageant_clone(&uuid(), &uuid(), &clone),
        ] {
            let call = body["callId"].as_str().expect("call").to_string();
            harness.send(body);
            assert_eq!(harness.reply(&call), pageant_result(&call, "git"));
        }
        assert_eq!(
            harness.jobs.active_processes(&operation).unwrap_or(0),
            0,
            "no process"
        );
    }

    #[test]
    fn under_plink_a_missing_plink_gives_missing_and_without_a_saved_key_the_reply_is_none() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        // O-8: a repository-controlled key file is only a proposal.
        std::fs::write(
            workspace.worktree.join(".git").join("config"),
            "[remote \"origin\"]\n\tputtykeyfile = C:/keys/repository.ppk\n",
        )
        .expect("repository configuration");
        let missing = harness.fixture.path("gone").join("plink.exe");
        let settings = sync_settings(&harness, plink_settings(&missing));
        let (clone, _) = harness.contexts.create_clone(
            &harness.fixture.path("clone"),
            "ssh://example.test/a.git",
            None,
            Instant::now(),
        );
        let failed = |call: &str| json!({ "type": "pageant", "callId": call, "result": "failed", "reason": "missing", "program": "plink", "path": missing });
        let call = uuid();
        harness.send(pageant_remote(
            &call,
            &uuid(),
            &workspace.repository,
            "origin",
        ));
        assert_eq!(harness.reply(&call), failed(&call));
        let clone_operation = uuid();
        let call = uuid();
        harness.send(pageant_clone(&call, &clone_operation, &clone));
        assert_eq!(harness.reply(&call), failed(&call));
        let Some(folder) = installed() else {
            return;
        };
        let key = identity_key(&workspace.worktree);
        *settings.lock().expect("settings") = SyncSettings {
            remote_key_files: vec![KeyFile {
                worktree_key: key,
                remote: "upstream".to_string(),
                path: harness.fixture.path("upstream.ppk"),
            }],
            ..plink_settings(&folder.join("plink.exe"))
        };
        for body in [
            pageant_remote(&uuid(), &uuid(), &workspace.repository, "origin"),
            pageant_clone(&uuid(), &clone_operation, &clone),
        ] {
            let call = body["callId"].as_str().expect("call").to_string();
            harness.send(body);
            assert_eq!(harness.reply(&call), pageant_result(&call, "none"));
        }
    }

    /// Contract §3 "Worktree key" of the worktree root, from its `FileIdInfo` identity.
    fn identity_key(worktree: &Path) -> String {
        let identity = read_identity(worktree).expect("identity");
        let mut bytes = identity.volume_serial.to_be_bytes().to_vec();
        bytes.extend_from_slice(&identity.file_id);
        crate::settings::hex(&crate::settings::sha256(&bytes))
    }

    #[test]
    fn a_saved_key_goes_to_a_real_pageant_only_in_sandbox() {
        if !sandbox() {
            return;
        }
        let Some(folder) = installed() else {
            return;
        };
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        sync_settings(
            &harness,
            SyncSettings {
                remote_key_files: vec![KeyFile {
                    worktree_key: identity_key(&workspace.worktree),
                    remote: "origin".to_string(),
                    path: harness.fixture.path("missing.ppk"),
                }],
                ..plink_settings(&folder.join("plink.exe"))
            },
        );
        let call = uuid();
        harness.send(pageant_remote(
            &call,
            &uuid(),
            &workspace.repository,
            "origin",
        ));
        let reply = harness
            .wait_reply(Duration::from_secs(40), |v| v["callId"] == call.as_str())
            .expect("reply")
            .1;
        assert_eq!(
            reply,
            json!({ "type": "pageant", "callId": call, "result": "failed", "reason": "key-unreadable", "program": "pageant", "path": harness.fixture.path("missing.ppk") })
        );
    }

    #[test]
    fn a_wsl_pageant_target_gets_invalid_request_and_an_unknown_one_unknown_target() {
        let wsl = wsl_harness(true);
        let (_, repository) = wsl_repository(&wsl);
        sync_settings(
            &wsl.harness,
            plink_settings(&wsl.harness.fixture.path("plink.exe")),
        );
        let (wsl_clone, _) = wsl.harness.contexts.create_clone(
            Path::new(r"\\wsl.localhost\Ubuntu-24.04\home\u\new"),
            "ssh://example.test/a.git",
            None,
            Instant::now(),
        );
        let (_, discovery) = wsl.harness.contexts.create_clone(
            &wsl.harness.fixture.path("clone"),
            "ssh://example.test/a.git",
            None,
            Instant::now(),
        );
        let before = wsl.host.commands().len();
        for (body, code) in [
            (
                pageant_remote(&uuid(), &uuid(), &repository, "origin"),
                "INVALID_REQUEST",
            ),
            (
                pageant_clone(&uuid(), &uuid(), &wsl_clone),
                "INVALID_REQUEST",
            ),
            (
                pageant_remote(&uuid(), &uuid(), &uuid(), "origin"),
                "UNKNOWN_TARGET",
            ),
            (pageant_clone(&uuid(), &uuid(), &uuid()), "UNKNOWN_TARGET"),
            (
                pageant_clone(&uuid(), &uuid(), &discovery),
                "UNKNOWN_TARGET",
            ),
        ] {
            let call = body["callId"].as_str().expect("call").to_string();
            wsl.harness.send(body);
            assert_eq!(wsl.harness.reply(&call), refused(&call, code));
        }
        assert_eq!(wsl.host.commands().len(), before, "no WSL process");
    }

    type Terminals = Arc<Mutex<Vec<crate::putty::Terminal>>>;

    /// Records each terminal start instead of a console.
    fn record_terminals(harness: &Harness) -> Terminals {
        let started: Terminals = Arc::default();
        let record = Arc::clone(&started);
        harness
            .requests
            .set_terminal_start(Box::new(move |terminal| {
                record.lock().expect("terminals").push(terminal.clone());
                Ok(())
            }));
        started
    }

    fn terminal_body(call: &str, git: &str, repository: Option<&str>, target: &str) -> Value {
        let mut body = json!({ "type": "terminal", "callId": call, "operationId": uuid(), "gitInstallationId": git, "target": target });
        if let Some(repository) = repository {
            body["repositoryId"] = json!(repository);
        }
        body
    }

    fn variable(terminal: &crate::putty::Terminal, name: &str) -> Option<String> {
        terminal
            .environment
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.to_string_lossy().into_owned())
    }

    #[test]
    fn a_terminal_takes_the_git_and_the_worktree_from_the_registrations_and_an_unregistered_pair_is_refused()
     {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let other = harness.child_workspace("other");
        let started = record_terminals(&harness);
        let missing = harness.fixture.path("plink.exe");
        let settings = sync_settings(&harness, SyncSettings::default());
        let call = uuid();
        harness.send(terminal_body(
            &call,
            &workspace.git,
            Some(&workspace.repository),
            "origin",
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "Git's own configuration"
        );
        *settings.lock().expect("settings") = plink_settings(&missing);
        for (body, code) in [
            (
                terminal_body(&uuid(), &uuid(), None, "https://example.test/a.git"),
                "UNKNOWN_TARGET",
            ),
            (
                terminal_body(&uuid(), &workspace.git, Some(&uuid()), "origin"),
                "UNKNOWN_TARGET",
            ),
            (
                terminal_body(&uuid(), &workspace.git, Some(&other.repository), "origin"),
                "UNKNOWN_TARGET",
            ),
        ] {
            let call = body["callId"].as_str().expect("call").to_string();
            harness.send(body);
            assert_eq!(harness.reply(&call), refused(&call, code));
        }
        let call = uuid();
        harness.send(terminal_body(
            &call,
            &workspace.git,
            None,
            "https://example.test/a.git",
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "terminal", "callId": call, "result": "failed", "reason": "missing", "program": "plink", "path": missing })
        );
        assert!(started.lock().expect("terminals").is_empty(), "no console");
        let Some(folder) = installed() else {
            return;
        };
        *settings.lock().expect("settings") = plink_settings(&folder.join("plink.exe"));
        let call = uuid();
        harness.send(terminal_body(
            &call,
            &workspace.git,
            Some(&workspace.repository),
            "origin",
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "terminal", "callId": call, "result": "started" })
        );
        let call = uuid();
        harness.send(terminal_body(
            &call,
            &other.git,
            None,
            "https://example.test/a.git",
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "terminal", "callId": call, "result": "started" })
        );
        let started = started.lock().expect("terminals");
        assert_eq!(started.len(), 2);
        assert_eq!(
            variable(&started[0], "ARBARETO_GIT"),
            test_exe().to_str().map(String::from)
        );
        assert_eq!(
            variable(&started[0], "ARBARETO_DIR"),
            workspace.worktree.to_str().map(String::from)
        );
        assert_eq!(
            variable(&started[0], "ARBARETO_TARGET").as_deref(),
            Some("origin")
        );
        assert_eq!(
            variable(&started[1], "ARBARETO_DIR").as_deref(),
            Some(""),
            "a clone target"
        );
        assert_eq!(
            started[1].arguments,
            [
                "-NoProfile",
                "-NoExit",
                "-Command",
                crate::putty::TERMINAL_SCRIPT
            ]
        );
    }

    #[test]
    fn a_terminal_for_a_wsl_git_is_refused_and_starts_no_console() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let started = record_terminals(&wsl.harness);
        sync_settings(&wsl.harness, plink_settings(&test_exe()));
        for body in [
            terminal_body(&uuid(), &git, Some(&repository), "origin"),
            terminal_body(&uuid(), &git, None, "https://example.test/a.git"),
        ] {
            let call = body["callId"].as_str().expect("call").to_string();
            wsl.harness.send(body);
            assert_eq!(wsl.harness.reply(&call), refused(&call, "UNKNOWN_TARGET"));
        }
        assert!(started.lock().expect("terminals").is_empty());
    }

    // ---- Feature 003: the clone contexts and `destinationFacts` (contract Δ3, Δ6, T028) ----

    const CLONE_URL: &str = "https://example.test/team/repo.git";

    fn clone_arguments(url: &str, destination: &str) -> Value {
        json!([
            "--no-lazy-fetch",
            "clone",
            "--progress",
            "--no-recurse-submodules",
            "--",
            url,
            destination
        ])
    }

    fn clone_run(call: &str, operation: &str, clone: &str, git: &str, arguments: Value) -> Value {
        json!({
            "type": "run", "callId": call, "operationId": operation, "contextKind": "clone", "cloneId": clone,
            "gitInstallationId": git, "arguments": arguments, "environmentPolicy": "remote",
            "limits": network_limits(30_000, 60_000),
        })
    }

    fn destination_facts(harness: &Harness, operation: &str, clone: &str) -> Value {
        let call = uuid();
        harness.send(json!({ "type": "destinationFacts", "callId": call, "operationId": operation, "cloneId": clone }));
        harness.reply(&call)
    }

    fn discovery_identity(
        harness: &Harness,
        operation: &str,
        bootstrap: &str,
        git: &str,
        path: &Path,
    ) -> Value {
        let call = uuid();
        harness.send(json!({
            "type": "identity", "callId": call, "operationId": operation, "contextKind": "repositoryDiscovery",
            "bootstrapId": bootstrap, "gitInstallationId": git, "paths": [path],
        }));
        harness.reply(&call)
    }

    #[test]
    fn a_clone_run_admits_only_the_fixed_array_with_the_bound_destination_last() {
        let harness = Harness::child();
        let git = harness.register_git(&test_exe());
        let destination = harness.fixture.path(r"clones\it's repo");
        let text = destination.to_str().expect("path").to_string();
        let (clone, bootstrap) =
            harness
                .contexts
                .create_clone(&destination, CLONE_URL, None, Instant::now());
        let operation = uuid();
        let base = |call: &str| {
            clone_run(
                call,
                &operation,
                &clone,
                &git,
                clone_arguments(CLONE_URL, &text),
            )
        };
        let other = harness
            .fixture
            .path("other")
            .to_str()
            .expect("path")
            .to_string();
        let cases: Vec<(&str, Edit)> = vec![
            (
                "another URL",
                set(
                    "arguments",
                    clone_arguments("https://example.test/b.git", &text),
                ),
            ),
            (
                "another destination",
                set("arguments", clone_arguments(CLONE_URL, &other)),
            ),
            (
                "an extra argument",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "clone",
                        "--progress",
                        "--no-recurse-submodules",
                        "--depth=1",
                        "--",
                        CLONE_URL,
                        text
                    ]),
                ),
            ),
            (
                "no end of options",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "clone",
                        "--progress",
                        "--no-recurse-submodules",
                        CLONE_URL,
                        text
                    ]),
                ),
            ),
            (
                "recursion",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "clone",
                        "--progress",
                        "--recurse-submodules",
                        "--",
                        CLONE_URL,
                        text
                    ]),
                ),
            ),
            ("policy network", set("environmentPolicy", json!("network"))),
            (
                "policy read",
                both(
                    set("environmentPolicy", json!("read")),
                    set("limits", json!({ "deadlineMs": 30_000 })),
                ),
            ),
            (
                "deadline limits",
                set(
                    "limits",
                    json!({ "deadlineMs": 30_000, "stallMs": STALL_MS }),
                ),
            ),
        ];
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
        let cases: Vec<(&str, Edit)> = vec![
            ("the discovery context", set("cloneId", json!(bootstrap))),
            ("an unknown context", set("cloneId", json!(uuid()))),
            (
                "an unregistered Git",
                set("gitInstallationId", json!(uuid())),
            ),
        ];
        expect_refusals(&harness, base, cases, "UNKNOWN_TARGET");
        assert!(!destination.exists(), "no clone ran");
        let call = uuid();
        harness.send(base(&call));
        let report: Value =
            serde_json::from_str(&harness.output_line(&call, "stdout", "CLONE")).expect("CLONE");
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        assert_eq!(
            report["args"],
            json!([
                "--progress",
                "--no-recurse-submodules",
                "--",
                CLONE_URL,
                text
            ])
        );
        assert_eq!(
            report["cwd"],
            json!(harness.requests.config.launch_directory),
            "the application-owned launch folder"
        );
        assert!(destination.join(".git").is_dir());
    }

    #[test]
    fn a_clone_run_under_plink_gets_the_putty_pair() {
        let harness = ssh_free_harness();
        let git = harness.register_git(&test_exe());
        let plink = harness.fixture.path("plink.exe");
        sync_settings(&harness, plink_settings(&plink));
        let destination = harness.fixture.path("clone");
        let text = destination.to_str().expect("path").to_string();
        let (clone, _) =
            harness
                .contexts
                .create_clone(&destination, CLONE_URL, None, Instant::now());
        let call = uuid();
        harness.send(clone_run(
            &call,
            &uuid(),
            &clone,
            &git,
            clone_arguments(CLONE_URL, &text),
        ));
        let report: Value =
            serde_json::from_str(&harness.output_line(&call, "stdout", "CLONE")).expect("CLONE");
        assert_eq!(
            report["sshCommand"],
            format!("'{}' -batch", plink.display())
        );
        assert_eq!(report["sshVariant"], "plink");
    }

    #[test]
    fn the_discovery_context_of_a_clone_binds_the_destination_identity_only_after_exit_0() {
        let harness = Harness::child();
        let git = harness.register_git(&test_exe());
        let destination = harness.fixture.path("new");
        let text = destination.to_str().expect("path").to_string();
        let (clone, bootstrap) =
            harness
                .contexts
                .create_clone(&destination, CLONE_URL, None, Instant::now());
        let operation = uuid();
        let unknown = |reply: Value, name: &str| {
            assert_eq!(reply["type"], "refused", "{name}: {reply}");
            assert_eq!(reply["code"], "UNKNOWN_TARGET", "{name}");
        };
        unknown(
            discovery_identity(&harness, &operation, &bootstrap, &git, &destination),
            "before the clone",
        );
        let call = uuid();
        harness.send(json!({
            "type": "run", "callId": call, "operationId": operation, "contextKind": "repositoryDiscovery",
            "bootstrapId": bootstrap, "gitInstallationId": git, "arguments": ["--no-lazy-fetch", "rev-parse", "--is-bare-repository"],
            "environmentPolicy": "probe", "limits": { "deadlineMs": 30_000 },
        }));
        unknown(harness.reply(&call), "a discovery run");
        let call = uuid();
        let failed = "https://example.test/fail.git";
        harness.contexts.destroy(&clone);
        let (clone, bootstrap) =
            harness
                .contexts
                .create_clone(&destination, failed, None, Instant::now());
        harness.send(clone_run(
            &call,
            &operation,
            &clone,
            &git,
            clone_arguments(failed, &text),
        ));
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 128);
        std::fs::create_dir_all(&destination).expect("a folder after a failed clone");
        unknown(
            discovery_identity(&harness, &operation, &bootstrap, &git, &destination),
            "after exit 128",
        );
        std::fs::remove_dir(&destination).expect("remove");
        let (clone, bootstrap) =
            harness
                .contexts
                .create_clone(&destination, CLONE_URL, None, Instant::now());
        let call = uuid();
        harness.send(clone_run(
            &call,
            &operation,
            &clone,
            &git,
            clone_arguments(CLONE_URL, &text),
        ));
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        let identity = discovery_identity(&harness, &operation, &bootstrap, &git, &destination);
        assert_eq!(identity["type"], "identity", "{identity}");
        assert_eq!(
            harness
                .contexts
                .get(&bootstrap, Instant::now())
                .expect("context")
                .identity,
            ContextIdentity::Windows(read_identity(&destination).expect("identity"))
        );
    }

    #[test]
    fn while_the_clone_operation_owns_them_the_clone_contexts_stay_valid_after_60_s() {
        let harness = Harness::child();
        let running = Arc::new(crate::close::Running::default());
        harness.requests.set_running(Arc::clone(&running));
        let destination = harness.fixture.path(r"absent\new");
        let early = Instant::now()
            .checked_sub(Duration::from_millis(59_000))
            .expect("an uptime above 59 s");
        let (clone, bootstrap) =
            harness
                .contexts
                .create_clone(&destination, CLONE_URL, None, early);
        let (idle_clone, idle_bootstrap) =
            harness
                .contexts
                .create_clone(&destination, CLONE_URL, None, early);
        let operation = uuid();
        let call = uuid();
        harness.send(json!({ "type": "wslDistros", "callId": call, "operationId": operation, "bootstrapId": bootstrap }));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "wslDistros", "callId": call, "path": destination }),
            "the destination path of the clone"
        );
        assert_eq!(running.mutations(), [crate::close::Mutation::Clone]);
        std::thread::sleep(Duration::from_millis(1500));
        let reply = destination_facts(&harness, &operation, &clone);
        assert_eq!(reply["result"], "absent", "{reply}");
        let call = uuid();
        harness.send(json!({ "type": "wslDistros", "callId": call, "operationId": operation, "bootstrapId": bootstrap }));
        assert_eq!(harness.reply(&call)["path"], json!(destination));
        // Another operation owns neither context.
        let reply = destination_facts(&harness, &uuid(), &clone);
        assert_eq!(
            reply,
            refused(reply["callId"].as_str().expect("call"), "UNKNOWN_TARGET")
        );
        // The 60 s lifetime applies before the first request.
        let reply = destination_facts(&harness, &uuid(), &idle_clone);
        assert_eq!(reply["code"], "UNKNOWN_TARGET", "{reply}");
        let call = uuid();
        harness.send(json!({ "type": "wslDistros", "callId": call, "operationId": uuid(), "bootstrapId": idle_bootstrap }));
        assert_eq!(harness.reply(&call), refused(&call, "UNKNOWN_TARGET"));
        // The operation end releases both contexts and the clone name.
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        assert!(eventually(WAIT, || running.mutations().is_empty()));
        assert!(harness.contexts.get(&clone, Instant::now()).is_err());
        assert!(harness.contexts.get(&bootstrap, Instant::now()).is_err());
    }

    #[test]
    fn destination_facts_reads_only_the_bound_path_from_os_facts() {
        let harness = Harness::child();
        let fixture = &harness.fixture;
        let empty = fixture.path("empty");
        std::fs::create_dir(&empty).expect("folder");
        let full = fixture.path("full");
        std::fs::create_dir_all(full.join("sub")).expect("folder");
        let file = fixture.path("file");
        std::fs::write(&file, "x").expect("file");
        let mut cases = vec![
            (fixture.path("absent"), "absent"),
            (fixture.path(r"absent\below"), "absent"),
            (empty.clone(), "empty"),
            (full, "not-empty"),
            (file.clone(), "file"),
        ];
        let junction = fixture.path("junction");
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&junction)
            .arg(&empty)
            .stdout(std::process::Stdio::null())
            .status()
            .is_ok_and(|status| status.success());
        if made {
            cases.push((junction, "other"));
        } else {
            println!(
                "SKIP destinationFacts junction: missing capability ntfs-junction (unverified)"
            );
        }
        let link = fixture.path("link");
        if std::os::windows::fs::symlink_dir(&empty, &link).is_ok() {
            cases.push((link, "other"));
        } else {
            println!("SKIP destinationFacts symlink: missing capability symlink (unverified)");
        }
        for (path, expected) in cases {
            let (clone, _) = harness
                .contexts
                .create_clone(&path, CLONE_URL, None, Instant::now());
            let reply = destination_facts(&harness, &uuid(), &clone);
            let call = reply["callId"].as_str().expect("call").to_string();
            assert_eq!(
                reply,
                json!({ "type": "destinationFacts", "callId": call, "result": expected }),
                "{}",
                path.display()
            );
        }
        let (_, bootstrap) = harness
            .contexts
            .create_clone(&file, CLONE_URL, None, Instant::now());
        for id in [bootstrap, uuid()] {
            let reply = destination_facts(&harness, &uuid(), &id);
            assert_eq!(reply["code"], "UNKNOWN_TARGET", "{reply}");
        }
        for (os, code) in [
            (5, "access-denied"),
            (32, "sharing-violation"),
            (1117, "io-error"),
            (87, "other-error"),
        ] {
            assert_eq!(
                destination_error(&std::io::Error::from_raw_os_error(os)),
                Destination::Error(code),
                "{os}"
            );
        }
    }

    #[test]
    fn a_wsl_clone_binds_its_git_without_an_identity_and_checks_the_destination_with_the_destination_mode()
     {
        let wsl = wsl_harness(true);
        let destination = r"\\wsl.localhost\Ubuntu-24.04\home\u\new";
        let (clone, bootstrap) = wsl.harness.contexts.create_clone(
            Path::new(destination),
            CLONE_URL,
            None,
            Instant::now(),
        );
        let operation = uuid();
        wsl.host.push(
            0,
            wsl_probe_output(&[("selfs", ""), ("selino", ""), ("selstat", "absent")]).as_bytes(),
        );
        assert_eq!(wsl.probe(&operation, &bootstrap)["exitCode"], 0);
        assert_eq!(
            wsl.harness
                .requests
                .state()
                .wsl_bound
                .get(&bootstrap)
                .map(|bound| bound.identity.clone()),
            Some(None),
            "the Git facts bind without the destination identity"
        );
        let git = uuid();
        assert_eq!(
            wsl.register_git(&operation, &bootstrap, &git)["result"],
            "approved"
        );
        let before = wsl.host.commands().len();
        wsl.host.push(0, b"Sabsent\0");
        assert_eq!(
            destination_facts(&wsl.harness, &operation, &clone)["result"],
            "absent"
        );
        let check = wsl.host.commands()[before].clone();
        assert!(
            check
                .arguments
                .windows(2)
                .any(|pair| pair == ["--", "destination"]),
            "{:?}",
            check.arguments
        );
        assert!(matches!(&check.stdin, wsl::Stdin::Bytes(bytes) if bytes == b"/home/u/new\0"));
        let reply = discovery_identity(
            &wsl.harness,
            &operation,
            &bootstrap,
            &git,
            Path::new(destination),
        );
        assert_eq!(reply["code"], "UNKNOWN_TARGET", "before the clone: {reply}");
        // The clone runs through the wrapper in `remote` mode with `-C /` and the Linux destination last.
        *wsl.host.child.lock().expect("child") = Some((
            Arc::clone(&wsl.harness.jobs),
            vec!["emit".to_string(), "S".to_string(), "0".to_string()],
        ));
        let before = wsl.host.commands().len();
        let call = uuid();
        wsl.harness.send(clone_run(
            &call,
            &operation,
            &clone,
            &git,
            clone_arguments(CLONE_URL, "/home/u/new"),
        ));
        let exit = wsl
            .harness
            .wait_reply(WAIT, |v| {
                v["callId"] == call.as_str() && (v["type"] == "exit" || v["type"] == "refused")
            })
            .expect("end")
            .1;
        assert_eq!(exit["exitCode"], 0, "{exit}");
        let installation = wsl.harness.requests.state().wsl_bound[&bootstrap]
            .installation
            .clone();
        let base = wsl.harness.requests.config.base_environment.clone();
        let launched: Vec<Vec<String>> = wsl.host.commands()[before..]
            .iter()
            .map(|command| command.arguments.clone())
            .collect();
        let arguments: Vec<String> = clone_arguments(CLONE_URL, "/home/u/new")
            .as_array()
            .expect("array")
            .iter()
            .map(|a| a.as_str().expect("text").to_string())
            .collect();
        let unit = wsl::unit_name(&operation, 2).expect("unit");
        let git_command = wsl::git_command(
            &installation,
            wsl::Mode::Remote,
            &unit,
            None,
            "/",
            &arguments,
            &base,
            wsl::Stdin::Closed,
        )
        .expect("command");
        assert_eq!(
            launched,
            vec![
                wsl::anchor_command(&installation, &operation, &base)
                    .expect("anchor")
                    .arguments,
                git_command.arguments
            ]
        );
        // After exit 0, one more probe binds the destination identity.
        wsl.host.push(0, wsl_probe_output(&[]).as_bytes());
        assert_eq!(wsl.probe(&operation, &bootstrap)["exitCode"], 0);
        assert_eq!(
            wsl.harness.requests.state().wsl_bound[&bootstrap]
                .identity
                .as_ref()
                .map(|identity| identity.inode.clone()),
            Some("4242".to_string())
        );
        assert_eq!(
            wsl.probe(&operation, &bootstrap)["code"],
            "INVALID_REQUEST",
            "the identity binds once"
        );
    }

    // ---- Feature 004 (contract Δ6, Δ7, Δ11, Δ14) ----

    fn ceiling(ms: u64) -> Value {
        json!({ "ceilingMs": ms })
    }

    /// Feature 004 contract Δ6: `mergetool` serves only kind `workbench` with action `mergetool`, takes only the ceiling limits,
    /// and gives the child a closed stdin pipe.
    #[test]
    fn mergetool_runs_need_a_mergetool_operation_the_ceiling_limits_and_a_closed_stdin() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (tool, switch, commit) = (uuid(), uuid(), uuid());
        harness.started_as(&tool, Mutation::MergeTool, &workspace);
        harness.started_as(&switch, Mutation::Switch, &workspace);
        harness.started_as(&commit, Mutation::Commit, &workspace);
        let base = |call: &str| {
            run_body(
                call,
                &tool,
                &workspace,
                &["slow-stdin", "0"],
                "mergetool",
                ceiling(60_000),
            )
        };
        let call = uuid();
        harness.send(base(&call));
        assert_eq!(
            harness.output_line(&call, "stdout", "STDIN"),
            "0",
            "a closed stdin pipe"
        );
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        let cases: Vec<(&str, Edit)> = vec![
            ("network limits", set("limits", network_limits(1000, 1000))),
            (
                "deadline limits",
                set("limits", json!({ "deadlineMs": 30_000 })),
            ),
            (
                "a ceiling above 4 h",
                set("limits", ceiling(CEILING_MS + 1)),
            ),
            ("a ceiling of 0", set("limits", ceiling(0))),
            (
                "a ceiling with an inactivity limit",
                set("limits", json!({ "ceilingMs": 1000, "inactivityMs": 1000 })),
            ),
            (
                "a ceiling with a stall notice",
                set("limits", json!({ "ceilingMs": 1000, "stallMs": STALL_MS })),
            ),
            ("inline input", set("input", json!(encode(b"a")))),
            ("streamed input", set("inputBytes", json!(1))),
            (
                "the ceiling limits with integrate",
                set("environmentPolicy", json!("integrate")),
            ),
            (
                "the ceiling limits with read",
                set("environmentPolicy", json!("read")),
            ),
            ("a switch operation", set("operationId", json!(switch))),
            ("a commit operation", set("operationId", json!(commit))),
            ("before started", set("operationId", json!(uuid()))),
        ];
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
    }

    /// Feature 004 contract Δ5 and Δ6: the `mergetool` limits are the ceiling only, so no inactivity limit and no stall notice apply.
    #[test]
    fn the_mergetool_limits_are_the_ceiling_alone_and_the_ceiling_ends_the_run() {
        let limits = run_limits(
            Limits::Ceiling(CEILING_MS),
            Kind::Registered,
            EnvironmentPolicy::Mergetool,
            false,
        )
        .expect("mergetool limits");
        assert_eq!(limits.wait, Duration::from_millis(CEILING_MS));
        assert_eq!(limits.expiry, ExitDeadline::Ceiling);
        assert!(limits.stall.is_none(), "no stall notice");
        assert!(limits.inactivity.is_none(), "no inactivity limit");
        for policy in [
            EnvironmentPolicy::Read,
            EnvironmentPolicy::Mutation,
            EnvironmentPolicy::Network,
            EnvironmentPolicy::Search,
            EnvironmentPolicy::Remote,
            EnvironmentPolicy::Integrate,
            EnvironmentPolicy::Background,
        ] {
            assert!(
                run_limits(Limits::Ceiling(1000), Kind::Registered, policy, false).is_err(),
                "{policy}"
            );
        }
        for limits in [
            Limits::Network(1000, 1000, STALL_MS as f64),
            Limits::Deadline(1000, None),
        ] {
            assert!(
                run_limits(
                    limits,
                    Kind::Registered,
                    EnvironmentPolicy::Mergetool,
                    false
                )
                .is_err()
            );
        }
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::MergeTool, &workspace);
        let call = uuid();
        let sent = Instant::now();
        harness.send(run_body(
            &call,
            &operation,
            &workspace,
            &["sleep", "60000"],
            "mergetool",
            ceiling(1000),
        ));
        let (at, exit) = harness.exit(&call, WAIT).expect("exit");
        assert_eq!(exit["deadline"], "ceiling", "{exit}");
        assert_eq!(exit["exitCode"], Value::Null);
        assert!(at.duration_since(sent) >= Duration::from_millis(1000));
    }

    fn rebase_body(
        call: &str,
        operation: &str,
        workspace: &Workspace,
        mode: &[&str],
        plan: &str,
    ) -> Value {
        let limits = network_limits(30_000, 60_000);
        let mut body = run_body(call, operation, workspace, mode, "rebase", limits);
        body["planId"] = json!(plan);
        body
    }

    fn rebase_plan_of(harness: &Harness, workspace: &Workspace, id: &str) -> PathBuf {
        let git_directory = workspace.worktree.join(".git");
        write_plan(
            &harness.fixture.path("launch"),
            id,
            git_directory.to_str().expect("path"),
        )
    }

    /// Feature 023 plan.md D13: the child gets the plan folder of the shell and the fixed editor values.
    /// The plan stays held while Git runs, and it is free at the `exit` reply, because the service then removes it.
    #[test]
    fn a_rebase_run_gets_the_plan_folder_and_holds_it_until_the_exit() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (operation, id) = (uuid(), uuid());
        harness.started_as(&operation, Mutation::InteractiveRebase, &workspace);
        let plan = rebase_plan_of(&harness, &workspace, &id);
        let names = [
            "env",
            "ARBARETO_REBASE_PLAN",
            "GIT_EDITOR",
            "GIT_SEQUENCE_EDITOR",
            "GIT_TERMINAL_PROMPT",
        ];
        let call = uuid();
        harness.send(rebase_body(&call, &operation, &workspace, &names, &id));
        let line = harness.output_line(&call, "stdout", "ENV");
        assert_eq!(
            serde_json::from_str::<Value>(&line).expect("ENV JSON"),
            json!({
                "ARBARETO_REBASE_PLAN": plan.to_str().expect("path").replace('\\', "/"),
                "GIT_EDITOR": r#"sh "$ARBARETO_REBASE_PLAN/editor.sh" message"#,
                "GIT_SEQUENCE_EDITOR": r#"sh "$ARBARETO_REBASE_PLAN/editor.sh" todo"#,
                "GIT_TERMINAL_PROMPT": "0",
            })
        );
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        assert!(plan.join("editor.sh").is_file());

        let call = uuid();
        harness.send(rebase_body(
            &call,
            &operation,
            &workspace,
            &["sleep", "60000"],
            &id,
        ));
        harness.output_line(&call, "stdout", "PID");
        let away = harness.fixture.path("away");
        assert!(
            std::fs::rename(&plan, &away).is_err(),
            "held while Git runs"
        );
        harness.send(json!({ "type": "cancel", "callId": call }));
        harness.exit(&call, WAIT).expect("exit");
        std::fs::remove_dir_all(&plan).expect("free at the exit reply");
    }

    /// Feature 023 plan.md D13: `rebase` serves only the action `interactive-rebase` and the kind `sync`.
    #[test]
    fn rebase_runs_fit_an_interactive_rebase_and_a_sync_and_nothing_else() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let id = uuid();
        rebase_plan_of(&harness, &workspace, &id);
        for (mutation, fits) in [
            (Mutation::InteractiveRebase, true),
            (Mutation::Continue, true),
            (Mutation::Skip, true),
            (Mutation::Abort, true),
            (Mutation::BackgroundFetch, false),
            (Mutation::Rebase, false),
            (Mutation::MergeTool, false),
            (Mutation::StageFiles, false),
            (Mutation::Commit, false),
        ] {
            let (call, operation) = (uuid(), uuid());
            harness.started_as(&operation, mutation, &workspace);
            harness.send(rebase_body(
                &call,
                &operation,
                &workspace,
                &["emit", "x", "0"],
                &id,
            ));
            let reply = harness
                .wait_reply(WAIT, |v| v["callId"] == call && v["type"] != "output")
                .expect("reply")
                .1;
            assert_eq!(
                reply["type"],
                if fits { "exit" } else { "refused" },
                "{mutation:?}"
            );
        }
        let call = uuid();
        harness.send(rebase_body(
            &call,
            &uuid(),
            &workspace,
            &["emit", "x", "0"],
            &id,
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "no started frame"
        );
    }

    /// Feature 023 plan.md D13: the frame names a plan only by its ID, and a refused plan starts nothing.
    #[test]
    fn a_rebase_run_that_breaks_a_plan_rule_is_refused() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let other = harness.child_workspace("other");
        let (operation, id, foreign, linked) = (uuid(), uuid(), uuid(), uuid());
        harness.started_as(&operation, Mutation::InteractiveRebase, &workspace);
        let plan = rebase_plan_of(&harness, &workspace, &id);
        rebase_plan_of(&harness, &other, &foreign);
        assert!(junction(&plan.with_file_name(&linked), &plan), "junction");
        let candidate = workspace
            .worktree
            .join(".git")
            .join("arbareto-candidate-0001");
        let policy = |name: &'static str| set("environmentPolicy", json!(name));
        let read = |name| both(policy(name), set("limits", json!({ "deadlineMs": 30_000 })));
        let mut cases = vec![
            ("no planId", remove("planId")),
            ("integrate with a planId", policy("integrate")),
            ("remote with a planId", policy("remote")),
            ("read with a planId", read("read")),
            ("mutation with a planId", read("mutation")),
            (
                "a plan of another repository",
                set("planId", json!(foreign)),
            ),
            ("a missing plan", set("planId", json!(uuid()))),
            ("a junction as the plan", set("planId", json!(linked))),
            ("a planId that is no string", set("planId", json!(5))),
            ("a script", set("script", json!("matchingProbe"))),
            ("a program field", set("program", json!("C:/evil.exe"))),
            (
                "an environment field",
                set("environment", json!({ "GIT_EDITOR": "evil" })),
            ),
            ("the mergetool limits", set("limits", ceiling(1000))),
            (
                "a deadline alone",
                set("limits", json!({ "deadlineMs": 30_000 })),
            ),
            (
                "an index file",
                both(
                    set("transactionId", json!(uuid())),
                    set("indexFile", json!(candidate)),
                ),
            ),
        ];
        cases.extend(
            crate::rebase_plan::tests::bad_ids(&id)
                .into_iter()
                .map(|bad| ("a bad planId", set("planId", json!(bad)))),
        );
        let base = |call: &str| rebase_body(call, &operation, &workspace, &["emit", "x", "0"], &id);
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
        assert!(
            !plan.join("editor.sh").exists(),
            "no refused run wrote a program"
        );
        let call = uuid();
        harness.send(base(&call));
        assert_eq!(harness.exit(&call, WAIT).expect("control").1["exitCode"], 0);
    }

    /// Feature 023 plan.md D11: the Windows record must name the WSL repository, and the wrapper gets only the plan ID. No program goes to the Windows side.
    #[test]
    fn a_wsl_rebase_run_needs_the_record_of_its_repository_and_sends_the_plan_id() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let (operation, id, call) = (uuid(), uuid(), uuid());
        let launch = wsl.harness.fixture.path("launch");
        write_plan(&launch, &id, &format!(r"{WSL_PATH}\.git"));
        wsl.harness.requests.tag(
            &operation,
            Mutation::InteractiveRebase,
            crate::bootstrap::PhysicalIdentity::Wsl(wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4243".to_string(),
            }),
        );
        let before = wsl.host.commands().len();
        let send = |call: &str, plan: &str| {
            wsl.harness.send(json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "registeredOperation",
                "gitInstallationId": git, "repositoryId": repository, "arguments": ["--no-lazy-fetch", "rebase", "--continue"],
                "environmentPolicy": "rebase", "planId": plan, "limits": network_limits(30_000, 60_000),
            }));
        };
        let foreign = uuid();
        write_plan(
            &launch,
            &foreign,
            r"\\wsl.localhost\Ubuntu\home\u\other\.git",
        );
        for plan in [foreign, uuid()] {
            let call = uuid();
            send(&call, &plan);
            assert_eq!(wsl.harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        }
        assert_eq!(wsl.host.commands().len(), before);
        send(&call, &id);
        // `ScriptHost` records the command and starts nothing.
        assert_eq!(
            wsl.harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED")
        );
        let sent = wsl.host.commands().last().expect("rebase").clone();
        let at = sent
            .arguments
            .iter()
            .position(|argument| *argument == id)
            .expect("the plan ID");
        assert!(sent.arguments[..at].contains(&"rebase".to_string()));
        assert_eq!(sent.arguments[at + 2..at + 4], ["--no-lazy-fetch", "-C"]);
        assert_eq!(sent.arguments[at + 5..], ["rebase", "--continue"]);
        assert!(
            !launch
                .join("rebase-plans")
                .join(&id)
                .join("editor.sh")
                .exists(),
            "no program on the Windows side"
        );
    }

    /// Feature 020 contract Δ6: `template` names no file. The shell sends the worktree root and the approved Git to its own text.
    #[test]
    fn the_template_mode_runs_its_own_text_with_the_expected_path_and_maps_each_file_state() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let big = "x".repeat(65_536);
        let error = json!({ "kind": "error", "component": 0, "code": "other-error" });
        let state = |refused: &str| json!({ "kind": "template", "path": "/home/u/\u{457} t", "refused": refused });
        let record = |rest: &str| format!("Stemplate\x0012\0/home/u/\u{457} t{rest}").into_bytes();
        for (records, expected) in [
            (
                record("data\x003\0a\0\n"),
                json!({ "kind": "template", "path": "/home/u/\u{457} t", "bytes": "YQAK" }),
            ),
            (
                record("data\x000\0"),
                json!({ "kind": "template", "path": "/home/u/\u{457} t", "bytes": "" }),
            ),
            (
                record(&format!("data\x0065536\0{big}")),
                json!({ "kind": "template", "path": "/home/u/\u{457} t", "bytes": encode(big.as_bytes()) }),
            ),
            (record("missing\0"), state("missing")),
            (record("not-file\0"), state("not-file")),
            (record("too-large\0"), state("too-large")),
            (record("access-denied\0"), state("access-denied")),
            (record("io-error\0"), state("io-error")),
            (record("other-error\0"), state("other-error")),
            (b"Sabsent\0".to_vec(), json!({ "kind": "absent" })),
            (
                b"Serror\x000\0io-error\0".to_vec(),
                json!({ "kind": "error", "component": 0, "code": "io-error" }),
            ),
            // Broken records: no path, a path that is no UTF-8, bytes above the bound, short bytes, an unknown state, trailing bytes, and another mode.
            (b"Stemplate\x000\0missing\0".to_vec(), error.clone()),
            (b"Stemplate\x001\0\xffmissing\0".to_vec(), error.clone()),
            (record(&format!("data\x0065537\0{big}x")), error.clone()),
            (record("data\x003\0ab"), error.clone()),
            (record("gone\0"), error.clone()),
            (record("missing\0missing\0"), error.clone()),
            (b"StoolFile\x001\0".to_vec(), error.clone()),
        ] {
            wsl.host.push(0, &records);
            let call = uuid();
            wsl.harness.send(wsl_files_body(
                &call,
                &git,
                &repository,
                json!({ "mode": "template", "expected": "../\u{457} t" }),
            ));
            assert_eq!(wsl.harness.reply(&call)["results"], json!([expected]));
            let probe = wsl.host.commands().last().expect("Perl text").clone();
            assert!(probe.arguments.ends_with(&[
                "/usr/bin/perl".to_string(),
                "-e".to_string(),
                wsl::texts().template.clone(),
                "--".to_string(),
                "/home/u/repo".to_string(),
                "/usr/bin/git".to_string(),
                "../\u{457} t".to_string(),
            ]));
            assert!(matches!(probe.stdin, wsl::Stdin::Closed));
        }
        let before = wsl.host.commands().len();
        for extra in [
            json!({ "mode": "template" }),
            json!({ "mode": "template", "expected": "" }),
            json!({ "mode": "template", "expected": "/a\0b" }),
            json!({ "mode": "template", "expected": "x".repeat(4_097) }),
            json!({ "mode": "template", "expected": "/home/u/t", "path": "/home/u/t" }),
            json!({ "mode": "template", "expected": "/home/u/t", "bound": "COMPARED_RAW_VERSION_BYTES" }),
        ] {
            let call = uuid();
            wsl.harness
                .send(wsl_files_body(&call, &git, &repository, extra));
            assert_eq!(wsl.harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        }
        assert_eq!(wsl.host.commands().len(), before);
    }

    /// Feature 023 contract Δ6: the plan modes send the plan ID and the files. The shell adds `editor.sh` first.
    #[test]
    fn the_rebase_plan_modes_run_their_own_text_and_a_file_outside_the_list_is_refused() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let id = uuid();
        let message = format!("messages/{}", "b".repeat(40));
        let write = |files: Value| json!({ "mode": "rebasePlan", "planId": id, "files": files });
        let file = |name: &str, data: &[u8]| json!({ "name": name, "bytes": encode(data) });
        let program: Value =
            serde_json::from_str(include_str!("../../src/contracts/rebase-editor.json"))
                .expect("JSON");
        let program: String = program["program"]
            .as_array()
            .expect("program")
            .iter()
            .map(|line| format!("{}\n", line.as_str().expect("line")))
            .collect();
        let mut stdin = format!(
            "{id}\x003\x00editor.sh\x00{}\x00{program}id\x003\x00a\x00\n{message}\x000\x00",
            program.len()
        );
        for (fields, input, records, expected) in [
            (
                write(json!([file("id", b"a\0\n"), file(&message, b"")])),
                std::mem::take(&mut stdin),
                "Swritten\014\0/home/u/\u{457} x/y",
                json!({ "kind": "written", "folder": "/home/u/\u{457} x/y" }),
            ),
            (
                json!({ "mode": "rebasePlanRemove", "planId": id }),
                format!("{id}\x00"),
                "Sremoved\0",
                json!({ "kind": "removed" }),
            ),
            (
                json!({ "mode": "rebasePlanRemove", "planId": id }),
                format!("{id}\x00"),
                "Sabsent\0",
                json!({ "kind": "absent" }),
            ),
            (
                json!({ "mode": "rebasePlanRemove", "planId": id }),
                format!("{id}\x00"),
                "Swritten\0",
                json!({ "kind": "error", "component": 0, "code": "other-error" }),
            ),
            (
                write(json!([file("id", b"")])),
                format!(
                    "{id}\x002\x00editor.sh\x00{}\x00{program}id\x000\x00",
                    program.len()
                ),
                "Serror\x000\0access-denied\0",
                json!({ "kind": "error", "component": 0, "code": "access-denied" }),
            ),
        ] {
            wsl.host.push(0, records.as_bytes());
            let call = uuid();
            let mode = fields["mode"].as_str().expect("mode").to_string();
            wsl.harness
                .send(wsl_files_body(&call, &git, &repository, fields));
            assert_eq!(wsl.harness.reply(&call)["results"], json!([expected]));
            let probe = wsl.host.commands().last().expect("Perl text").clone();
            assert!(probe.arguments.ends_with(&[
                wsl::texts().rebase_plan.clone(),
                "--".to_string(),
                mode
            ]));
            assert_eq!(stdin_of(&probe), input.into_bytes());
        }
        let before = wsl.host.commands().len();
        let one = json!([file("id", b"x")]);
        let mut cases = vec![
            write(json!([])),
            write(json!([{ "name": "id", "bytes": "***" }])),
            write(json!([{ "name": "id", "bytes": "eA==", "path": "/x" }])),
            write(json!([
                file("todo", &vec![b'x'; 5 << 20]),
                file("id", &vec![b'x'; 5 << 20])
            ])),
        ];
        for name in [
            "editor.sh",
            "meta.json",
            "result",
            "",
            "..",
            "../id",
            "/id",
            "commands",
            "commands/..",
            "messages/x",
            "id\0",
            "id\n",
            "ID",
        ] {
            cases.push(write(json!([file(name, b"x")])));
        }
        for bad in crate::rebase_plan::tests::bad_ids(&id) {
            cases.push(json!({ "mode": "rebasePlan", "planId": bad, "files": one }));
            cases.push(json!({ "mode": "rebasePlanRemove", "planId": bad }));
        }
        for fields in cases {
            let call = uuid();
            let name = fields.to_string().chars().take(120).collect::<String>();
            wsl.harness
                .send(wsl_files_body(&call, &git, &repository, fields));
            assert_eq!(
                wsl.harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{name}"
            );
        }
        assert_eq!(
            wsl.host.commands().len(),
            before,
            "no refused request started a process"
        );
    }

    /// Feature 013 plan.md D3: `difftool` takes the `mergetool` limits, the ceiling alone, and no deadline or network limits.
    #[test]
    fn the_difftool_limits_are_the_ceiling_alone() {
        let limits = run_limits(
            Limits::Ceiling(CEILING_MS),
            Kind::Registered,
            EnvironmentPolicy::Difftool,
            false,
        )
        .expect("difftool limits");
        assert_eq!(limits.wait, Duration::from_millis(CEILING_MS));
        assert_eq!(limits.expiry, ExitDeadline::Ceiling);
        assert!(limits.stall.is_none(), "no stall notice");
        assert!(limits.inactivity.is_none(), "no inactivity limit");
        for limits in [
            Limits::Ceiling(CEILING_MS + 1),
            Limits::Network(1000, 1000, STALL_MS as f64),
            Limits::Deadline(1000, None),
        ] {
            assert!(
                run_limits(limits, Kind::Registered, EnvironmentPolicy::Difftool, false).is_err()
            );
        }
    }

    /// Feature 004 contract Δ6 and Δ14: `integrate` fits an operation of kind `sync`, `workbench`, or `applyFiles`.
    /// `remote` still fits only kind `sync`.
    #[test]
    fn integrate_runs_fit_sync_workbench_and_apply_files_operations() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let fits = [
            (uuid(), Mutation::Fetch),
            (uuid(), Mutation::Switch),
            (uuid(), Mutation::MergeTool),
            (uuid(), Mutation::StageFiles),
            (uuid(), Mutation::UnstageFiles),
        ];
        for (operation, mutation) in &fits {
            harness.started_as(operation, *mutation, &workspace);
            let call = uuid();
            harness.send(run_body(
                &call,
                operation,
                &workspace,
                &["sleep", "10"],
                "integrate",
                network_limits(30_000, 60_000),
            ));
            assert_eq!(
                harness.exit(&call, WAIT).expect("exit").1["exitCode"],
                0,
                "{mutation:?}"
            );
        }
        let (commit, submodules, file) = (uuid(), uuid(), uuid());
        harness.started_as(&commit, Mutation::Commit, &workspace);
        harness.started_as(&submodules, Mutation::UpdateSubmodules, &workspace);
        harness.started_as(&file, Mutation::FileStaging, &workspace);
        let base = |call: &str| {
            run_body(
                call,
                &commit,
                &workspace,
                &["sleep", "10"],
                "integrate",
                network_limits(30_000, 60_000),
            )
        };
        let cases: Vec<(&str, Edit)> = vec![
            ("a commit operation", remove("transactionId")),
            (
                "an updateSubmodules operation",
                set("operationId", json!(submodules)),
            ),
            ("an applyFile operation", set("operationId", json!(file))),
            (
                "remote for a workbench operation",
                both(
                    set("operationId", json!(fits[1].0)),
                    set("environmentPolicy", json!("remote")),
                ),
            ),
            (
                "remote for an applyFiles operation",
                both(
                    set("operationId", json!(fits[3].0)),
                    set("environmentPolicy", json!("remote")),
                ),
            ),
        ];
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
    }

    fn global_config_run(
        call: &str,
        operation: &str,
        git: &str,
        arguments: Value,
        policy: &str,
        limits: Value,
    ) -> Value {
        json!({
            "type": "run", "callId": call, "operationId": operation, "contextKind": "globalConfig",
            "gitInstallationId": git, "arguments": arguments, "environmentPolicy": policy, "limits": limits,
        })
    }

    /// Feature 004 contract Δ6: the `globalConfig` context admits only the listing under `read`, and `config set` and
    /// `config unset` of the global file under `integrate`.
    #[test]
    fn a_global_config_run_admits_only_its_three_arrays() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let git = workspace.git.clone();
        let (read, save) = (uuid(), uuid());
        harness.started_as(&save, Mutation::SaveGitSettings, &workspace);
        let list = json!([
            "--no-lazy-fetch",
            "--no-optional-locks",
            "--literal-pathspecs",
            "config",
            "list",
            "--show-scope",
            "--show-origin",
            "-z"
        ]);
        let set_key = json!([
            "--no-lazy-fetch",
            "config",
            "set",
            "--global",
            "--",
            "pull.rebase",
            "true"
        ]);
        let unset_key = json!([
            "--no-lazy-fetch",
            "config",
            "unset",
            "--global",
            "--",
            "pull.rebase"
        ]);
        for (operation, arguments, policy, limits) in [
            (&read, &list, "read", json!({ "deadlineMs": 30_000 })),
            (&save, &set_key, "integrate", network_limits(30_000, 60_000)),
            (
                &save,
                &unset_key,
                "integrate",
                network_limits(30_000, 60_000),
            ),
        ] {
            let call = uuid();
            harness.send(global_config_run(
                &call,
                operation,
                &git,
                arguments.clone(),
                policy,
                limits,
            ));
            assert!(
                harness.exit(&call, WAIT).is_some(),
                "the shell started {arguments}"
            );
        }
        let base = |call: &str| {
            global_config_run(
                call,
                &save,
                &git,
                set_key.clone(),
                "integrate",
                network_limits(1000, 1000),
            )
        };
        let cases: Vec<(&str, Edit)> = vec![
            (
                "a local write",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "config",
                        "set",
                        "--local",
                        "--",
                        "pull.rebase",
                        "true"
                    ]),
                ),
            ),
            (
                "no end of options",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "config",
                        "set",
                        "--global",
                        "pull.rebase",
                        "true"
                    ]),
                ),
            ),
            (
                "an extra item",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "config",
                        "set",
                        "--global",
                        "--",
                        "pull.rebase",
                        "true",
                        "x"
                    ]),
                ),
            ),
            (
                "unset with a value",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "config",
                        "unset",
                        "--global",
                        "--",
                        "pull.rebase",
                        "true"
                    ]),
                ),
            ),
            (
                "another command",
                set("arguments", json!(["--no-lazy-fetch", "status"])),
            ),
            (
                "a listing without -z",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "--no-optional-locks",
                        "--literal-pathspecs",
                        "config",
                        "list",
                        "--show-scope",
                        "--show-origin"
                    ]),
                ),
            ),
            (
                "the listing under integrate",
                set("arguments", list.clone()),
            ),
            (
                "a write under read",
                both(
                    set("environmentPolicy", json!("read")),
                    set("limits", json!({ "deadlineMs": 30_000 })),
                ),
            ),
            (
                "a write under mutation",
                both(
                    set("environmentPolicy", json!("mutation")),
                    set("limits", json!({ "deadlineMs": 30_000 })),
                ),
            ),
            ("a write before started", set("operationId", json!(uuid()))),
            (
                "a repository",
                set("repositoryId", json!(workspace.repository)),
            ),
        ];
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
        let cases: Vec<(&str, Edit)> = vec![(
            "an unregistered Git",
            set("gitInstallationId", json!(uuid())),
        )];
        expect_refusals(&harness, base, cases, "UNKNOWN_TARGET");
    }

    /// Feature 006 contract Δ6 and Δ11: a WSL Git runs the three `globalConfig` arrays through the wrapper with `-C /`.
    /// It has no Git identity. The listing runs in mode `read`. The writes run in mode `integrate`, after the anchor.
    /// `WSLENV` stays empty. Every other array still gets `INVALID_REQUEST`. A Windows Git keeps the launch folder.
    #[test]
    fn a_wsl_global_config_run_binds_no_identity_and_runs_at_the_distro_root_in_the_mode_of_its_array()
     {
        let mut environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        environment.push(("WSLENV".into(), "GIT_CONFIG_GLOBAL/p".into()));
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            environment,
            Duration::from_millis(WALK_DEADLINE_MS),
        );
        let wsl = wsl_harness_with(true, harness);
        let (_, _, git) = bound_wsl(&wsl);
        let installation = match wsl.harness.requests.state().gits.get(&git) {
            Some(Git::Wsl(installation)) => installation.clone(),
            _ => panic!("WSL Git"),
        };
        let saves = [uuid(), uuid()];
        for save in &saves {
            let common = wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4243".to_string(),
            };
            wsl.harness.requests.tag(
                save,
                Mutation::SaveGitSettings,
                crate::bootstrap::PhysicalIdentity::Wsl(common),
            );
        }
        let strings =
            |items: &[&str]| -> Vec<String> { items.iter().map(|a| a.to_string()).collect() };
        let list = strings(&[
            "--no-lazy-fetch",
            "--no-optional-locks",
            "--literal-pathspecs",
            "config",
            "list",
            "--show-scope",
            "--show-origin",
            "-z",
        ]);
        let set_key = strings(&[
            "--no-lazy-fetch",
            "config",
            "set",
            "--global",
            "--",
            "pull.rebase",
            "true",
        ]);
        let unset_key = strings(&[
            "--no-lazy-fetch",
            "config",
            "unset",
            "--global",
            "--",
            "pull.rebase",
        ]);
        let base = wsl.harness.requests.config.base_environment.clone();
        let read = uuid();
        for (operation, arguments, policy, mode, limits) in [
            (
                &read,
                &list,
                "read",
                wsl::Mode::Read,
                json!({ "deadlineMs": 30_000 }),
            ),
            (
                &saves[0],
                &set_key,
                "integrate",
                wsl::Mode::Integrate,
                network_limits(30_000, 60_000),
            ),
            (
                &saves[1],
                &unset_key,
                "integrate",
                wsl::Mode::Integrate,
                network_limits(30_000, 60_000),
            ),
        ] {
            let before = wsl.host.commands().len();
            let call = uuid();
            wsl.harness.send(global_config_run(
                &call,
                operation,
                &git,
                json!(arguments),
                policy,
                limits,
            ));
            assert_eq!(
                wsl.harness.reply(&call),
                refused(&call, "PROCESS_OWNERSHIP_FAILED"),
                "the script host starts nothing: {arguments:?}"
            );
            let launched = wsl.host.commands()[before..].to_vec();
            let unit = wsl::unit_name(operation, 1).expect("unit");
            let git_command = wsl::git_command(
                &installation,
                mode,
                &unit,
                None,
                "/",
                arguments,
                &base,
                wsl::Stdin::Closed,
            )
            .expect("command");
            let mut expected = Vec::new();
            if policy == "integrate" {
                let anchor = wsl::anchor_command(&installation, operation, &base).expect("anchor");
                expected.push(anchor.arguments);
            }
            expected.push(git_command.arguments);
            let arguments_of: Vec<Vec<String>> = launched
                .iter()
                .map(|command| command.arguments.clone())
                .collect();
            assert_eq!(arguments_of, expected, "{arguments:?}");
            let process = launched.last().expect("Git process");
            let mut rooted = strings(&["--no-lazy-fetch", "-C", "/"]);
            rooted.extend(arguments[1..].iter().cloned());
            assert!(
                process
                    .arguments
                    .windows(rooted.len())
                    .any(|items| items == rooted.as_slice()),
                "{:?}",
                process.arguments
            );
            assert_eq!(process.program, wsl::wsl_program());
            let wslenv: Vec<&OsString> = process
                .environment
                .iter()
                .filter(|(name, _)| name.eq_ignore_ascii_case("WSLENV"))
                .map(|(_, value)| value)
                .collect();
            assert_eq!(wslenv, [&OsString::new()], "{arguments:?}");
        }
        let before = wsl.host.commands().len();
        let refused_base = |call: &str| {
            global_config_run(
                call,
                &saves[0],
                &git,
                json!(set_key),
                "integrate",
                network_limits(1000, 1000),
            )
        };
        let cases: Vec<(&str, Edit)> = vec![
            (
                "a local write",
                set(
                    "arguments",
                    json!([
                        "--no-lazy-fetch",
                        "config",
                        "set",
                        "--local",
                        "--",
                        "pull.rebase",
                        "true"
                    ]),
                ),
            ),
            (
                "another command",
                set("arguments", json!(["--no-lazy-fetch", "status"])),
            ),
            ("the listing under integrate", set("arguments", json!(list))),
            (
                "a write under read",
                both(
                    set("environmentPolicy", json!("read")),
                    set("limits", json!({ "deadlineMs": 30_000 })),
                ),
            ),
            ("a write before started", set("operationId", json!(uuid()))),
        ];
        expect_refusals(&wsl.harness, refused_base, cases, "INVALID_REQUEST");
        assert_eq!(
            wsl.host.commands().len(),
            before,
            "no refused array starts a process"
        );
        // The targets: the WSL Git at the distro root without an identity, and a Windows Git in the launch folder.
        let windows = wsl.harness.register_git(&test_exe());
        let requests = &wsl.harness.requests;
        let mut state = requests.state();
        let target = requests
            .target(
                &mut state,
                [None, Some(&git), None],
                Kind::GlobalConfig,
                &uuid(),
            )
            .expect("WSL target");
        assert_eq!(
            (
                target.program,
                target.git_identity.is_none(),
                target
                    .wsl
                    .map(|(installation, directory)| (installation.guid, directory)),
            ),
            (
                wsl::wsl_program(),
                true,
                Some((WSL_GUID.to_string(), "/".to_string()))
            )
        );
        let target = requests
            .target(
                &mut state,
                [None, Some(&windows), None],
                Kind::GlobalConfig,
                &uuid(),
            )
            .expect("Windows target");
        assert_eq!(
            (
                target.program,
                target.current_dir,
                target.git_identity.is_some(),
                target.wsl.is_none(),
            ),
            (
                test_exe(),
                requests.config.launch_directory.clone(),
                true,
                true
            )
        );
    }

    /// Feature 004 contract Δ3 `worktreeAdd` `track`: the exact `--track -b` form with a remote-tracking start.
    #[test]
    fn worktree_add_fits_admits_the_track_form_only_exactly() {
        let path = r"D:\src\wt";
        let owned = |items: &[&str]| {
            items
                .iter()
                .map(|item| item.to_string())
                .collect::<Vec<_>>()
        };
        let track = [
            "--no-lazy-fetch",
            "worktree",
            "add",
            "--track",
            "-b",
            "topic",
            "--",
            path,
            "refs/remotes/origin/topic",
        ];
        assert!(worktree_add_fits(&owned(&track), path));
        assert!(!worktree_add_fits(&owned(&track), r"D:\src\other"));
        for start in [
            "refs/heads/topic",
            "origin/topic",
            "refs/remotes/",
            "0123456789abcdef0123456789abcdef01234567",
        ] {
            let mut items = track;
            items[8] = start;
            assert!(!worktree_add_fits(&owned(&items), path), "{start}");
        }
        let no_end = owned(&[&track[..6], &track[7..]].concat());
        assert!(!worktree_add_fits(&no_end, path));
        let extra = owned(&[&track[..], &["x"]].concat());
        assert!(!worktree_add_fits(&extra, path));
        let option = owned(&[&track[..3], &["--force"], &track[3..]].concat());
        assert!(!worktree_add_fits(&option, path));
        let no_name = owned(&[&track[..5], &track[6..]].concat());
        assert!(!worktree_add_fits(&no_name, path));
        let swapped = owned(&[&track[..3], &["-b", "--track"], &track[5..]].concat());
        assert!(!worktree_add_fits(&swapped, path));
    }

    fn worktree_add_run(
        call: &str,
        operation: &str,
        workspace: &Workspace,
        bootstrap: &str,
        arguments: Value,
    ) -> Value {
        json!({
            "type": "run", "callId": call, "operationId": operation, "contextKind": "worktreeAdd",
            "gitInstallationId": workspace.git, "repositoryId": workspace.repository, "bootstrapId": bootstrap,
            "arguments": arguments, "environmentPolicy": "integrate", "limits": network_limits(30_000, 60_000),
        })
    }

    /// Feature 004 contract Δ6: a `worktreeAdd` context admits only the two `worktree add` forms with its bound path in Git's form.
    #[test]
    fn a_worktree_add_run_admits_only_its_bound_path_in_the_two_forms() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let path = harness.fixture.path(r"worktrees\it's wt");
        let text = path.to_str().expect("path").to_string();
        let bound =
            harness
                .contexts
                .create_worktree_add(&path, &workspace.repository, Instant::now());
        let operation = uuid();
        harness.started_as(&operation, Mutation::AddWorktree, &workspace);
        let oid = "0123456789abcdef0123456789abcdef01234567";
        let existing = json!(["--no-lazy-fetch", "worktree", "add", "--", text, "topic"]);
        let new = json!([
            "--no-lazy-fetch",
            "worktree",
            "add",
            "-b",
            "wt",
            "--",
            text,
            oid
        ]);
        let other = harness
            .fixture
            .path("other")
            .to_str()
            .expect("path")
            .to_string();
        let base =
            |call: &str| worktree_add_run(call, &operation, &workspace, &bound, existing.clone());
        let arguments = |items: Value| set("arguments", items);
        let cases: Vec<(&str, Edit)> = vec![
            (
                "another path",
                arguments(json!([
                    "--no-lazy-fetch",
                    "worktree",
                    "add",
                    "--",
                    other,
                    "topic"
                ])),
            ),
            (
                "the path with forward slashes",
                arguments(json!([
                    "--no-lazy-fetch",
                    "worktree",
                    "add",
                    "--",
                    text.replace('\\', "/"),
                    "topic"
                ])),
            ),
            (
                "an option",
                arguments(json!([
                    "--no-lazy-fetch",
                    "worktree",
                    "add",
                    "--force",
                    "--",
                    text,
                    "topic"
                ])),
            ),
            (
                "no end of options",
                arguments(json!(["--no-lazy-fetch", "worktree", "add", text, "topic"])),
            ),
            (
                "no commit",
                arguments(json!(["--no-lazy-fetch", "worktree", "add", "--", text])),
            ),
            (
                "an extra item",
                arguments(json!([
                    "--no-lazy-fetch",
                    "worktree",
                    "add",
                    "--",
                    text,
                    "topic",
                    "x"
                ])),
            ),
            (
                "-b without a name",
                arguments(json!([
                    "--no-lazy-fetch",
                    "worktree",
                    "add",
                    "-b",
                    "--",
                    text,
                    oid
                ])),
            ),
            (
                "another command",
                arguments(json!(["--no-lazy-fetch", "worktree", "remove", "--", text])),
            ),
            (
                "policy read",
                both(
                    set("environmentPolicy", json!("read")),
                    set("limits", json!({ "deadlineMs": 30_000 })),
                ),
            ),
            (
                "policy mutation",
                both(
                    set("environmentPolicy", json!("mutation")),
                    set("limits", json!({ "deadlineMs": 30_000 })),
                ),
            ),
            ("before started", set("operationId", json!(uuid()))),
        ];
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
        let discovery = harness
            .contexts
            .create(
                ContextKind::RepositoryDiscovery,
                &workspace.worktree,
                Instant::now(),
            )
            .expect("discovery context");
        let second = harness.fixture.path("second");
        std::fs::create_dir_all(second.join(".git")).expect("second repository");
        let second = harness.register_repository(&workspace.git, &second);
        let cases: Vec<(&str, Edit)> = vec![
            ("an unknown context", set("bootstrapId", json!(uuid()))),
            ("a discovery context", set("bootstrapId", json!(discovery))),
            ("another repository", set("repositoryId", json!(second))),
            (
                "an unregistered Git",
                set("gitInstallationId", json!(uuid())),
            ),
        ];
        expect_refusals(&harness, base, cases, "UNKNOWN_TARGET");
        // Contract Δ6: a registered run never runs `worktree add` or `clone`. The Git command follows the global options of Git 2.55 `git.c` `handle_options`.
        let registered = |call: &str| {
            run_body(
                call,
                &operation,
                &workspace,
                &["status"],
                "integrate",
                network_limits(30_000, 60_000),
            )
        };
        let cases: Vec<(&str, Edit)> = vec![
            (
                "a registered worktree add",
                arguments(json!([
                    "--no-lazy-fetch",
                    "worktree",
                    "add",
                    "--",
                    other,
                    "topic"
                ])),
            ),
            (
                "a registered worktree add after global options",
                arguments(json!([
                    "--no-lazy-fetch",
                    "--no-optional-locks",
                    "-c",
                    "core.x=y",
                    "-C",
                    text,
                    "--git-dir=.git",
                    "worktree",
                    "add",
                    "-b",
                    "wt",
                    "--",
                    other,
                    oid
                ])),
            ),
            (
                "a registered clone",
                arguments(json!([
                    "--no-lazy-fetch",
                    "clone",
                    "--",
                    "https://example.test/a.git",
                    other
                ])),
            ),
            (
                "a registered clone under read",
                both(
                    both(
                        set("environmentPolicy", json!("read")),
                        set("limits", json!({ "deadlineMs": 30_000 })),
                    ),
                    arguments(json!([
                        "--no-lazy-fetch",
                        "--literal-pathspecs",
                        "clone",
                        "--",
                        text,
                        other
                    ])),
                ),
            ),
        ];
        expect_refusals(&harness, registered, cases, "INVALID_REQUEST");
        // The value of `-C` is no command, so this run is `git add` in a folder named `worktree`.
        for items in [
            json!(["--no-lazy-fetch", "-C", "worktree", "add", "--", "x"]),
            json!(["--no-lazy-fetch", "worktree", "list", "--porcelain", "-z"]),
        ] {
            let call = uuid();
            let mut body = registered(&call);
            body["arguments"] = items.clone();
            harness.send(body);
            assert!(
                harness.exit(&call, WAIT).is_some(),
                "the shell started {items}"
            );
        }
        // A refused run keeps the binding. An admitted run consumes it, so a second run of that binding starts nothing.
        assert!(harness.contexts.get(&bound, Instant::now()).is_ok());
        for arguments in [&existing, &new] {
            let bound =
                harness
                    .contexts
                    .create_worktree_add(&path, &workspace.repository, Instant::now());
            let call = uuid();
            harness.send(worktree_add_run(
                &call,
                &operation,
                &workspace,
                &bound,
                arguments.clone(),
            ));
            assert!(
                harness.exit(&call, WAIT).is_some(),
                "the shell started {arguments}"
            );
            assert!(
                harness.contexts.get(&bound, Instant::now()).is_err(),
                "the run consumed its binding"
            );
            let again = uuid();
            harness.send(worktree_add_run(
                &again,
                &operation,
                &workspace,
                &bound,
                arguments.clone(),
            ));
            assert_eq!(harness.reply(&again), refused(&again, "UNKNOWN_TARGET"));
        }
    }

    /// Feature 004 contract Δ6: `destinationFacts` of a `worktreeAdd` binding reads its path for the review and the run operation.
    #[test]
    fn destination_facts_of_a_worktree_add_binding_read_its_path_for_each_operation() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let path = harness.fixture.path("wt");
        let bound =
            harness
                .contexts
                .create_worktree_add(&path, &workspace.repository, Instant::now());
        let facts = |operation: &str, id: &str| {
            let call = uuid();
            harness.send(json!({ "type": "destinationFacts", "callId": call, "operationId": operation, "bootstrapId": id }));
            harness.reply(&call)
        };
        let (review, run) = (uuid(), uuid());
        assert_eq!(facts(&review, &bound)["result"], "absent");
        std::fs::create_dir(&path).expect("folder");
        assert_eq!(
            facts(&run, &bound)["result"],
            "empty",
            "the review and the run share the binding"
        );
        std::fs::write(path.join("x"), "x").expect("file");
        assert_eq!(facts(&review, &bound)["result"], "not-empty");
        let (clone, discovery) =
            harness
                .contexts
                .create_clone(&path, CLONE_URL, None, Instant::now());
        for id in [clone, discovery, uuid()] {
            assert_eq!(facts(&uuid(), &id)["code"], "UNKNOWN_TARGET", "{id}");
        }
        let call = uuid();
        harness.send(json!({ "type": "destinationFacts", "callId": call, "operationId": uuid(), "cloneId": bound }));
        assert_eq!(
            harness.reply(&call)["code"],
            "UNKNOWN_TARGET",
            "a worktreeAdd binding is no clone context"
        );
        harness.send(json!({ "type": "release", "repositoryId": workspace.repository }));
        assert_eq!(
            facts(&uuid(), &bound)["code"],
            "UNKNOWN_TARGET",
            "a released repository"
        );
        assert!(
            harness.contexts.get(&bound, Instant::now()).is_err(),
            "the release ends the binding"
        );
    }

    /// Feature 005 contract Δ6 and Δ15: `fileAppend` goes. Its frame gets INVALID_REQUEST, also under the Save marker of its target,
    /// and nothing writes. typify drops the `type` const, so the generated type reads these fields as `fileReplace`.
    /// Only the `type` match of `dispatch` refuses the frame. The same fields with `type` `fileReplace` write the file.
    #[test]
    fn a_file_append_frame_gets_invalid_request_and_writes_nothing() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let git = workspace.worktree.join(".git");
        std::fs::create_dir_all(git.join("info")).expect("info");
        let (gitignore, exclude) = (uuid(), uuid());
        harness.started_as(&gitignore, Mutation::SaveGitignore, &workspace);
        harness.started_as(&exclude, Mutation::SaveExclude, &workspace);
        let ignore_file = workspace.worktree.join(".gitignore");
        let exclude_file = git.join("info").join("exclude");
        let base = |call: &str| {
            json!({
                "type": "fileAppend", "callId": call, "operationId": gitignore, "repositoryId": workspace.repository,
                "target": "gitignore", "path": ignore_file, "expected": "absent", "bytes": encode(b"/a\n"),
            })
        };
        let cases: Vec<(&str, Edit)> = vec![
            (
                "the Save .gitignore marker",
                set("target", json!("gitignore")),
            ),
            (
                "the Save info/exclude marker",
                both(
                    both(
                        set("operationId", json!(exclude)),
                        set("target", json!("exclude")),
                    ),
                    set("path", json!(exclude_file)),
                ),
            ),
        ];
        expect_refusals(&harness, base, cases, "INVALID_REQUEST");
        assert!(!ignore_file.exists(), "no .gitignore");
        assert!(!exclude_file.exists(), "no info/exclude");
        let call = uuid();
        let mut replace = base(&call);
        replace["type"] = json!("fileReplace");
        harness.send(replace);
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "fileReplace", "callId": call, "result": "replaced" })
        );
        assert_eq!(std::fs::read(&ignore_file).expect("read"), b"/a\n");
    }

    type Shown = Arc<Mutex<Vec<PathBuf>>>;

    /// Records each path that the shell would show in Explorer, and answers `shown`.
    fn record_reveals(harness: &Harness, shown: bool) -> Shown {
        let paths: Shown = Arc::default();
        let record = Arc::clone(&paths);
        harness.requests.set_reveal(Box::new(move |path: &Path| {
            record.lock().expect("shown").push(path.to_path_buf());
            shown
        }));
        paths
    }

    fn reveal_body(call: &str, repository: &str, path: &Path) -> Value {
        json!({ "type": "reveal", "callId": call, "operationId": uuid(), "repositoryId": repository, "path": path })
    }

    /// Feature 004 contract Δ3 `revealPath`: the shell shows an entry that the walk finds below the worktree root.
    /// Every other path, and a failed show, gives `UNKNOWN_TARGET`.
    #[test]
    fn a_reveal_shows_only_an_existing_entry_below_the_worktree_root() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let shown = record_reveals(&harness, true);
        let source = workspace.worktree.join("src");
        let file = source.join("a.ts");
        std::fs::create_dir_all(&source).expect("src");
        std::fs::write(&file, "x").expect("file");
        let reveal = |path: &Path| {
            let call = uuid();
            harness.send(reveal_body(&call, &workspace.repository, path));
            (call.clone(), harness.reply(&call))
        };
        for path in [&file, &source] {
            let (call, reply) = reveal(path);
            assert_eq!(reply, json!({ "type": "reveal", "callId": call }));
        }
        assert_eq!(
            *shown.lock().expect("shown"),
            vec![file.clone(), source.clone()]
        );
        let outside = harness.fixture.path("outside");
        std::fs::create_dir_all(&outside).expect("outside");
        std::fs::write(outside.join("a.ts"), "x").expect("outside file");
        // Feature 005 contract Δ6 (D5): a walk that finds no entry replies `absent`, not `refused`.
        let (call, reply) = reveal(&workspace.worktree.join("absent.ts"));
        assert_eq!(
            reply,
            json!({ "type": "reveal", "callId": call, "result": "absent" }),
            "an absent entry replies absent"
        );
        let mut paths = vec![
            outside.join("a.ts"),
            workspace.worktree.clone(),
            source.join("..").join("..").join("outside").join("a.ts"),
        ];
        if junction(&workspace.worktree.join("linked"), &outside) {
            paths.push(workspace.worktree.join("linked").join("a.ts"));
        } else {
            println!("SKIP reveal junction: missing capability ntfs-junction (unverified)");
        }
        for path in paths {
            let (call, reply) = reveal(&path);
            assert_eq!(
                reply,
                refused(&call, "UNKNOWN_TARGET"),
                "{}",
                path.display()
            );
        }
        assert_eq!(
            shown.lock().expect("shown").len(),
            2,
            "no refused path showed"
        );
        let call = uuid();
        harness.send(reveal_body(
            &call,
            &workspace.repository,
            Path::new(r"src\a.ts"),
        ));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        let call = uuid();
        harness.send(reveal_body(&call, &uuid(), &file));
        assert_eq!(harness.reply(&call), refused(&call, "UNKNOWN_TARGET"));

        let failing = Harness::child();
        let other = failing.child_workspace("repo");
        record_reveals(&failing, false);
        std::fs::write(other.worktree.join("a.ts"), "x").expect("file");
        let call = uuid();
        failing.send(reveal_body(
            &call,
            &other.repository,
            &other.worktree.join("a.ts"),
        ));
        assert_eq!(
            failing.reply(&call),
            refused(&call, "UNKNOWN_TARGET"),
            "a failed show"
        );
    }

    /// Feature 004 contract Δ11: a WSL path takes the §11 file facts walk, and the shell shows its UNC form.
    #[test]
    fn a_wsl_reveal_walks_through_the_distro_and_shows_the_unc_path() {
        let wsl = wsl_harness(true);
        let (_git, repository) = wsl_repository(&wsl);
        let shown = record_reveals(&wsl.harness, true);
        let path = PathBuf::from(format!(r"{WSL_PATH}\src\a.ts"));
        wsl.host
            .push(0, b"Sfile\x001\x001000000000\x000\x000\x00none\0");
        let call = uuid();
        wsl.harness.send(reveal_body(&call, &repository, &path));
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "reveal", "callId": call })
        );
        assert_eq!(*shown.lock().expect("shown"), vec![path.clone()]);
        let probe = wsl.host.commands().last().expect("Perl probe").clone();
        assert_eq!(stdin_of(&probe), b"0\x002\x00src\x00a.ts\x00");
        wsl.host.push(0, b"Sabsent\0");
        let call = uuid();
        wsl.harness.send(reveal_body(&call, &repository, &path));
        // Feature 005 contract Δ6 (D5): a WSL walk that finds no entry replies `absent`.
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "reveal", "callId": call, "result": "absent" })
        );
        assert_eq!(shown.lock().expect("shown").len(), 1);
    }

    /// Feature 004 contract Δ6: the `destinationFacts` reply of a `worktreeAdd` binding gives the bound path in Git's form.
    /// The run that takes that text byte for byte passes the admission check. A clone reply gives no path.
    #[test]
    fn the_destination_facts_path_of_a_worktree_add_binding_is_the_path_item_of_its_run() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let path = harness.fixture.path(r"worktrees\it's wt");
        let bound =
            harness
                .contexts
                .create_worktree_add(&path, &workspace.repository, Instant::now());
        let call = uuid();
        harness.send(json!({ "type": "destinationFacts", "callId": call, "operationId": uuid(), "bootstrapId": bound }));
        let reply = harness.reply(&call);
        assert_eq!(
            reply,
            json!({ "type": "destinationFacts", "callId": call, "result": "absent", "path": path.to_str().expect("path") })
        );
        assert!(
            typed::<schema::process_reply::ProcessReply>(&reply).is_some(),
            "{reply}"
        );
        let operation = uuid();
        harness.started_as(&operation, Mutation::AddWorktree, &workspace);
        let run = uuid();
        harness.send(worktree_add_run(
            &run,
            &operation,
            &workspace,
            &bound,
            json!([
                "--no-lazy-fetch",
                "worktree",
                "add",
                "--",
                reply["path"],
                "topic"
            ]),
        ));
        assert!(
            harness.exit(&run, WAIT).is_some(),
            "the shell started the run"
        );
        assert!(
            harness.contexts.get(&bound, Instant::now()).is_err(),
            "the admitted run consumed the binding"
        );
        let (clone, _) = harness
            .contexts
            .create_clone(&path, CLONE_URL, None, Instant::now());
        let reply = destination_facts(&harness, &uuid(), &clone);
        assert_eq!(reply.get("path"), None, "{reply}");
    }

    /// Feature 004 contract Δ6 and Δ11: for a WSL Git, Git's form of the bound path is its Linux path.
    #[test]
    fn a_wsl_worktree_add_binding_replies_its_linux_path_and_its_run_takes_that_path() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let path = PathBuf::from(format!(r"{WSL_PATH}-wt"));
        let bound = wsl
            .harness
            .contexts
            .create_worktree_add(&path, &repository, Instant::now());
        wsl.host.push(0, b"Sabsent\0");
        let call = uuid();
        wsl.harness.send(json!({ "type": "destinationFacts", "callId": call, "operationId": uuid(), "bootstrapId": bound }));
        assert_eq!(
            wsl.harness.reply(&call),
            json!({ "type": "destinationFacts", "callId": call, "result": "absent", "path": "/home/u/repo-wt" })
        );
        let probe = wsl
            .host
            .commands()
            .last()
            .expect("destination mode")
            .clone();
        assert_eq!(stdin_of(&probe), b"/home/u/repo-wt\0");
        let operation = uuid();
        wsl.harness.requests.tag(
            &operation,
            Mutation::AddWorktree,
            PhysicalIdentity::Wsl(wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4242".to_string(),
            }),
        );
        let run = uuid();
        wsl.harness.send(json!({
            "type": "run", "callId": run, "operationId": operation, "contextKind": "worktreeAdd",
            "gitInstallationId": git, "repositoryId": repository, "bootstrapId": bound,
            "arguments": ["--no-lazy-fetch", "worktree", "add", "--", "/home/u/repo-wt", "topic"],
            "environmentPolicy": "integrate", "limits": network_limits(30_000, 60_000),
        }));
        let reply = wsl
            .harness
            .wait_reply(WAIT, |v| {
                v["callId"] == run.as_str() && (v["type"] == "exit" || v["type"] == "refused")
            })
            .expect("run reply")
            .1;
        assert_ne!(reply["code"], "INVALID_REQUEST", "{reply}");
        assert!(
            wsl.harness.contexts.get(&bound, Instant::now()).is_err(),
            "the admission check passed and consumed the binding"
        );
    }

    /// Feature 005 contract Δ3 and plan.md D14: a registered `read` run admits each History and blame array of the service.
    /// The shell keeps no per-command list for a registered run. It refuses an array without `--no-lazy-fetch` first,
    /// and one that runs `clone` or `worktree add` after the global options (`runs_bound_command`).
    #[test]
    fn a_registered_read_run_admits_the_005_history_and_blame_arrays() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (base, oid, empty) = (
            "b".repeat(40),
            "a".repeat(40),
            "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
        );
        let arrays: Vec<Vec<&str>> = vec![
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "diff-tree",
                "-r",
                "-z",
                "--raw",
                "-M",
                "-l1000",
                &base,
                &oid,
            ],
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "diff-tree",
                "-p",
                "--no-textconv",
                "--no-ext-diff",
                "--no-relative",
                "--src-prefix=a/",
                "--dst-prefix=b/",
                "--ignore-submodules=dirty",
                "-M",
                "-l1000",
                &base,
                &oid,
                "--",
                "a.ts",
            ],
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "diff-tree",
                "--numstat",
                "-z",
                "--no-textconv",
                "--no-ext-diff",
                "--no-relative",
                "--ignore-submodules=dirty",
                "-M",
                "-l1000",
                &base,
                &oid,
                "--",
                "a.ts",
            ],
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "ls-tree",
                "-z",
                "-l",
                "--full-tree",
                &oid,
                "--",
                "a.ts",
            ],
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "diff",
                "--numstat",
                "-z",
                "--no-textconv",
                "--no-ext-diff",
                "--no-relative",
                "--no-renames",
                empty,
                &oid,
                "--",
                "a.ts",
            ],
            vec!["--no-optional-locks", "cat-file", "blob", &oid],
            vec![
                "--no-optional-locks",
                "config",
                "get",
                "--all",
                "--type=path",
                "-z",
                "blame.ignoreRevsFile",
            ],
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "blame",
                "--incremental",
                "--no-textconv",
                "--encoding=none",
                &oid,
                "--",
                "a.ts",
            ],
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "blame",
                "--incremental",
                "--no-textconv",
                "--encoding=none",
                "--ignore-revs-file=",
                &oid,
                "--",
                "a.ts",
            ],
            vec![
                "--no-optional-locks",
                "--literal-pathspecs",
                "-c",
                "blame.markIgnoredLines=true",
                "-c",
                "blame.markUnblamableLines=true",
                "blame",
                "--porcelain",
                "--no-textconv",
                "--encoding=none",
                &oid,
                "--",
                "a.ts",
            ],
            vec![
                "--no-optional-locks",
                "diff",
                "-U0",
                "--inter-hunk-context=0",
                "--no-textconv",
                "--no-ext-diff",
                "--no-color",
                &base,
                &oid,
            ],
        ];
        let limits = json!({ "deadlineMs": 30_000 });
        let outcome = |body: Value| {
            let call = body["callId"].as_str().expect("call").to_string();
            harness.send(body);
            harness
                .wait_reply(WAIT, |v| {
                    v["callId"] == call.as_str() && (v["type"] == "exit" || v["type"] == "refused")
                })
                .expect("a run reply")
                .1
        };
        for array in &arrays {
            let call = uuid();
            let admitted = outcome(run_body(
                &call,
                &uuid(),
                &workspace,
                array,
                "read",
                limits.clone(),
            ));
            assert_eq!(admitted["type"], "exit", "{array:?}: {admitted}");
            // The near miss: the same array without `--no-lazy-fetch` first.
            let call = uuid();
            let mut near = run_body(&call, &uuid(), &workspace, array, "read", limits.clone());
            near["arguments"] = json!(array);
            assert_eq!(
                outcome(near),
                refused(&call, "INVALID_REQUEST"),
                "{array:?}"
            );
        }
        // The near miss of the blame form: a bound command after the same `-c` options.
        let call = uuid();
        let bound = [
            "-c",
            "blame.markIgnoredLines=true",
            "worktree",
            "add",
            "--",
            "x",
            "main",
        ];
        assert_eq!(
            outcome(run_body(&call, &uuid(), &workspace, &bound, "read", limits)),
            refused(&call, "INVALID_REQUEST")
        );
    }

    /// Feature 005 contract Δ3 and Δ10: a registered `read` run admits the `readSubmoduleChange` and `readSubmoduleWork` arrays.
    /// Each runs inside the submodule as `-C <worktree> --git-dir=.git`. The near miss runs `worktree add` after that form.
    #[test]
    fn a_registered_read_run_admits_the_005_submodule_change_and_work_arrays() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (old, new) = ("b".repeat(40), "a".repeat(40));
        let at = ["--no-optional-locks", "-C", "lib/core", "--git-dir=.git"];
        let range = format!("{old}...{new}");
        let (commit, include, exclude) =
            (format!("{new}^{{commit}}"), new.clone(), format!("^{old}"));
        let tails: Vec<Vec<&str>> = vec![
            vec!["rev-parse", "--show-toplevel"],
            vec!["rev-parse", "--verify", "-q", "HEAD"],
            vec!["cat-file", "-e", &commit],
            vec!["rev-list", "--left-right", "--count", &range],
            vec![
                "log",
                "-z",
                "--no-show-signature",
                "--no-color",
                "--encoding=UTF-8",
                "--format=%H%x00%s",
                "--max-count=50",
                &include,
                &exclude,
            ],
            vec!["config", "list", "--show-scope", "--show-origin", "-z"],
            vec![
                "status",
                "--porcelain=v2",
                "-z",
                "--untracked-files=normal",
                "--ignore-submodules=dirty",
            ],
        ];
        let limits = json!({ "deadlineMs": 30_000 });
        let outcome = |body: Value| {
            let call = body["callId"].as_str().expect("call").to_string();
            harness.send(body);
            harness
                .wait_reply(WAIT, |v| {
                    v["callId"] == call.as_str() && (v["type"] == "exit" || v["type"] == "refused")
                })
                .expect("a run reply")
                .1
        };
        for tail in &tails {
            let array: Vec<&str> = at.iter().copied().chain(tail.iter().copied()).collect();
            let call = uuid();
            let admitted = outcome(run_body(
                &call,
                &uuid(),
                &workspace,
                &array,
                "read",
                limits.clone(),
            ));
            assert_eq!(admitted["type"], "exit", "{array:?}: {admitted}");
        }
        let call = uuid();
        let bound: Vec<&str> = at
            .iter()
            .copied()
            .chain(["worktree", "add", "--", "x", "main"])
            .collect();
        assert_eq!(
            outcome(run_body(&call, &uuid(), &workspace, &bound, "read", limits)),
            refused(&call, "INVALID_REQUEST")
        );
    }

    // ---- Feature 005 contract Δ6 `fileDelete`, `fileReplace`, `shadow` ----

    fn file_fact_of(bytes: &[u8], path: &Path) -> Value {
        use std::os::windows::fs::MetadataExt;
        let meta = std::fs::symlink_metadata(path).expect("metadata");
        json!({
            "kind": "file",
            "size": bytes.len(),
            "lastWrite": (meta.last_write_time() as i64).to_string(),
            "digest": crate::settings::hex(&crate::settings::sha256(bytes)),
        })
    }

    fn file_delete_body(
        call: &str,
        operation: &str,
        repository: &str,
        mode: &str,
        entries: Value,
        folders: Value,
    ) -> Value {
        json!({
            "type": "fileDelete", "callId": call, "operationId": operation, "repositoryId": repository,
            "mode": mode, "entries": entries, "folders": folders,
        })
    }

    /// Contract Δ6: a permanent delete removes a checked file, but only under a `delete-files` marker.
    #[test]
    fn a_file_delete_removes_a_checked_file_only_with_the_delete_marker() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let file = workspace.worktree.join("build.log");
        std::fs::write(&file, b"log\n").expect("file");
        let entries = json!([{ "path": file.to_str().expect("path"), "expected": file_fact_of(b"log\n", &file) }]);
        let commit = uuid();
        harness.started_as(&commit, Mutation::Commit, &workspace);
        let call = uuid();
        harness.send(file_delete_body(
            &call,
            &commit,
            &workspace.repository,
            "permanent",
            entries.clone(),
            json!([]),
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "no delete-files marker"
        );
        assert!(file.exists());
        let operation = uuid();
        harness.started_as(&operation, Mutation::DeleteFiles, &workspace);
        let call = uuid();
        harness.send(file_delete_body(
            &call,
            &operation,
            &workspace.repository,
            "permanent",
            entries,
            json!([]),
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "fileDelete", "callId": call, "entries": [{ "result": "deleted" }], "folders": [] })
        );
        assert!(!file.exists(), "the checked file went");
    }

    /// Feature 025 contract Δ6: the tree mode checks the folder identity below the named root. An empty folder never enters the Recycle Bin.
    #[test]
    fn a_leftovers_delete_removes_only_the_folder_with_the_reviewed_identity() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::SubmoduleLeftovers, &workspace);
        let modules = workspace.worktree.join(".git").join("modules");
        for (root, folder) in [
            ("worktree", workspace.worktree.join("lib")),
            ("gitDirectory", modules.join("lib")),
        ] {
            std::fs::create_dir_all(&folder).expect("folder");
            let path = folder.to_str().expect("path");
            let (volume, file) = read_identity(&folder).expect("identity").hex();
            let send = |file: &str| {
                let call = uuid();
                let mut body = file_delete_body(
                    &call,
                    &operation,
                    &workspace.repository,
                    "recycle",
                    json!([]),
                    json!([path]),
                );
                body["tree"] = json!({ "root": root, "path": path, "identity": { "volumeSerial": volume, "fileId": file } });
                harness.send(body);
                (harness.reply(&call), call)
            };
            let answer = |call: &str, result: &str| json!({ "type": "fileDelete", "callId": call, "entries": [], "folders": [{ "result": result }] });
            let (reply, call) = send(&"0".repeat(32));
            assert_eq!(reply, answer(&call, "kept"), "{root}: another identity");
            assert!(folder.exists());
            let (reply, call) = send(&file);
            assert_eq!(reply, answer(&call, "removed"), "{root}");
            assert!(!folder.exists());
        }
        assert!(modules.exists());
    }

    /// Feature 012 contract Δ6: `permanent` also passes under `revert-files`; `recycle` keeps `delete-files` only.
    #[test]
    fn a_file_delete_permanent_passes_under_the_revert_files_marker() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let file = workspace.worktree.join("added.txt");
        std::fs::write(&file, b"added\n").expect("file");
        let entries = json!([{ "path": file.to_str().expect("path"), "expected": file_fact_of(b"added\n", &file) }]);
        for (mutation, mode) in [
            (Mutation::RevertLines, "permanent"),
            (Mutation::RevertFiles, "recycle"),
        ] {
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let call = uuid();
            harness.send(file_delete_body(
                &call,
                &operation,
                &workspace.repository,
                mode,
                entries.clone(),
                json!([]),
            ));
            assert_eq!(
                harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{mutation:?} {mode}"
            );
            assert!(file.exists());
        }
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertFiles, &workspace);
        let call = uuid();
        harness.send(file_delete_body(
            &call,
            &operation,
            &workspace.repository,
            "permanent",
            entries,
            json!([]),
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "fileDelete", "callId": call, "entries": [{ "result": "deleted" }], "folders": [] })
        );
        assert!(!file.exists(), "the checked file went");
    }

    /// Contract Δ6: a `recycle` path of 260 or more UTF-16 units refuses before any walk (plan.md D6, N10).
    #[test]
    fn a_recycle_of_a_long_path_is_refused() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::DeleteFiles, &workspace);
        let long = workspace.worktree.join("a".repeat(250));
        assert!(long.as_os_str().encode_wide().count() >= 260);
        let entries = json!([{ "path": long.to_str().expect("path"), "expected": { "kind": "file", "size": 0, "lastWrite": "0" } }]);
        let call = uuid();
        harness.send(file_delete_body(
            &call,
            &operation,
            &workspace.repository,
            "recycle",
            entries,
            json!([]),
        ));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
    }

    fn file_replace_body(
        call: &str,
        operation: &str,
        repository: &str,
        target: &str,
        path: &str,
        expected: Value,
        bytes: &[u8],
    ) -> Value {
        json!({
            "type": "fileReplace", "callId": call, "operationId": operation, "repositoryId": repository,
            "target": target, "path": path, "expected": expected, "bytes": encode(bytes),
        })
    }

    /// Contract Δ6: a replace rewrites `.gitignore` atomically, but only under a `ignore-save-gitignore` marker.
    #[test]
    fn a_file_replace_rewrites_the_gitignore_only_with_the_save_marker() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let gitignore = workspace.worktree.join(".gitignore");
        std::fs::write(&gitignore, b"/old\n").expect("gitignore");
        let expected = json!({ "size": 5, "sha256": crate::settings::hex(&crate::settings::sha256(b"/old\n")) });
        let commit = uuid();
        harness.started_as(&commit, Mutation::Commit, &workspace);
        let call = uuid();
        harness.send(file_replace_body(
            &call,
            &commit,
            &workspace.repository,
            "gitignore",
            gitignore.to_str().expect("path"),
            expected.clone(),
            b"/new\n",
        ));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        assert_eq!(std::fs::read(&gitignore).expect("read"), b"/old\n");
        let operation = uuid();
        harness.started_as(&operation, Mutation::SaveGitignore, &workspace);
        let call = uuid();
        harness.send(file_replace_body(
            &call,
            &operation,
            &workspace.repository,
            "gitignore",
            gitignore.to_str().expect("path"),
            expected,
            b"/new\n",
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "fileReplace", "callId": call, "result": "replaced" })
        );
        assert_eq!(std::fs::read(&gitignore).expect("read"), b"/new\n");
    }

    /// Contract Δ6 `shadow`: a create makes the two repositories, and `closeJob` removes the folder (plan.md D9, D14).
    #[test]
    fn a_shadow_create_makes_two_repositories_and_close_job_removes_it() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let call = uuid();
        harness.send(json!({ "type": "shadow", "callId": call, "operationId": operation, "repositoryId": workspace.repository, "op": "create" }));
        let reply = harness.reply(&call);
        assert_eq!(reply["type"], "shadow");
        assert!(
            reply["shadowId"].as_str().is_some_and(is_identifier),
            "{reply}"
        );
        let preview = harness.fixture.path("launch").join("preview");
        let folders: Vec<_> = std::fs::read_dir(&preview)
            .expect("preview")
            .filter_map(Result::ok)
            .collect();
        assert_eq!(folders.len(), 1, "one shadow folder");
        let folder = folders[0].path();
        assert!(folder.join("s").is_dir() && folder.join("c").is_dir());
        harness.send(json!({ "type": "closeJob", "operationId": operation }));
        // The removal runs on its own thread after the state lock.
        assert!(
            eventually(CLOSE_WAIT, || !folder.exists()),
            "closeJob removes the shadow folder"
        );
    }

    /// Plan.md D14: the shadow create removes a leftover folder after it releases the state lock.
    /// A batch oplock on a file in the leftover holds the removal, and the reply still comes.
    #[test]
    fn a_shadow_create_replies_while_a_leftover_removal_waits() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let me = shadow::self_identity();
        let leftover = harness
            .fixture
            .path("launch")
            .join(shadow::PREVIEW)
            .join(shadow::folder_name(me.0, me.1).expect("name"));
        std::fs::create_dir_all(&leftover).expect("leftover");
        let held = leftover.join("held.txt");
        std::fs::write(&held, b"x").expect("held file");
        let Some(oplock) = Oplock::request(&held) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        let reply = std::thread::scope(|scope| {
            // A removal under the state lock would hold this send until the oplock goes.
            scope.spawn(|| {
                harness.send(json!({ "type": "shadow", "callId": call, "operationId": uuid(), "repositoryId": workspace.repository, "op": "create" }));
            });
            let reply = harness.wait_reply(WAIT, |v| v["callId"] == call.as_str());
            drop(oplock);
            reply
        });
        let reply = reply
            .map(|(_, reply)| reply)
            .expect("the reply comes while the removal waits");
        assert!(
            reply["shadowId"].as_str().is_some_and(is_identifier),
            "{reply}"
        );
        assert!(
            eventually(CLOSE_WAIT, || !leftover.exists()),
            "the leftover goes"
        );
    }

    /// Feature 005 contract Δ6, Δ11: a WSL shadow run takes the cwd `/tmp/<shadow>/<s|c>`, `--git-dir=.git`, and the shadow index
    /// in mode `read`. Its arrays are the Windows arrays without `-c core.longpaths=true`.
    #[test]
    fn a_wsl_ignore_preview_run_takes_the_shadow_folder_and_the_shadow_index() {
        let wsl = wsl_harness(true);
        let (git, repository) = wsl_repository(&wsl);
        let operation = uuid();
        // The sweep lists no folder, then `scratch create` makes the folder.
        wsl.host.push(0, b"Sswept\0");
        wsl.host.push(0, b"Screated\0");
        let call = uuid();
        wsl.harness.send(json!({ "type": "shadow", "callId": call, "operationId": operation, "repositoryId": repository, "op": "create" }));
        let shadow_id = wsl.harness.reply(&call)["shadowId"]
            .as_str()
            .expect("shadowId")
            .to_string();
        let name = match &wsl.harness.requests.state().shadows[&shadow_id].folder {
            ShadowFolder::Wsl(_, name) => name.clone(),
            ShadowFolder::Windows(_) => panic!("a WSL shadow"),
        };
        let run = |arguments: &[&str]| {
            let call = uuid();
            wsl.harness.send(json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "ignorePreview",
                "gitInstallationId": git, "shadowId": shadow_id, "shadowRepository": "c", "shadowIndex": "exclude",
                "arguments": arguments, "environmentPolicy": "read", "limits": { "deadlineMs": 30_000 },
            }));
            wsl.harness
                .wait_reply(WAIT, |v| {
                    v["callId"] == call.as_str() && (v["type"] == "exit" || v["type"] == "refused")
                })
                .expect("the last reply")
                .1
        };
        let before = wsl.host.commands().len();
        let windows_form = [
            "--no-lazy-fetch",
            "-c",
            "core.longpaths=true",
            "hash-object",
            "-w",
            "--no-filters",
            "--stdin-paths",
        ];
        assert_eq!(
            run(&windows_form)["code"],
            "INVALID_REQUEST",
            "a WSL shadow takes no core.longpaths"
        );
        assert_eq!(
            wsl.host.commands().len(),
            before,
            "a refused run starts nothing"
        );
        // Without a test child, the host records the command and starts nothing, so the run ends refused.
        let init = ["--no-lazy-fetch", "init", "-q", "--template="];
        assert_eq!(run(&init)["code"], "PROCESS_OWNERSHIP_FAILED");
        let commands = wsl.host.commands();
        let launched = &commands.last().expect("the Git command").arguments;
        let folder = format!("/tmp/{name}/c");
        let tail: Vec<String> = [
            "--no-lazy-fetch",
            "-C",
            &folder,
            "--git-dir=.git",
            "init",
            "-q",
            "--template=",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert!(launched.ends_with(&tail), "{launched:?}");
        assert!(
            launched.contains(&format!("{folder}/.git/exclude.index")),
            "{launched:?}"
        );
        assert!(launched.contains(&"read".to_string()), "{launched:?}");
    }

    /// Contract Δ6: an `ignorePreview` run refuses an unbound `shadowId` and an `indexFile` field (plan.md D9).
    #[test]
    fn an_ignore_preview_run_refuses_an_unbound_shadow_and_an_index_file() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let run = |fields: Value| {
            let call = uuid();
            let mut body = json!({
                "type": "run", "callId": call, "operationId": uuid(), "contextKind": "ignorePreview",
                "gitInstallationId": workspace.git, "shadowId": uuid(), "shadowRepository": "c", "shadowIndex": "index",
                "arguments": ["--no-lazy-fetch", "init", "-q", "--template="],
                "environmentPolicy": "read", "limits": { "deadlineMs": 30_000 },
            });
            body.as_object_mut()
                .expect("body")
                .extend(fields.as_object().expect("fields").clone());
            harness.send(body);
            harness.reply(&call)["code"].as_str().map(str::to_string)
        };
        assert_eq!(
            run(json!({})),
            Some("UNKNOWN_TARGET".to_string()),
            "an unbound shadow"
        );
        let index = workspace.worktree.join(".git").join("arbareto-candidate-x");
        assert_eq!(
            run(json!({ "indexFile": index.to_str().expect("path") })),
            Some("INVALID_REQUEST".to_string()),
            "an indexFile field"
        );
    }

    /// Contract Δ6: a stop before the delete phase replies `stopped`, and nothing changes.
    /// Without the stop, the same held walk deletes and replies the entry results.
    #[test]
    fn a_stop_before_the_file_delete_finish_replies_stopped_and_deletes_nothing() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::DeleteFiles, &workspace);
        let file = workspace.worktree.join("build.log");
        for stop in [true, false] {
            std::fs::write(&file, b"log\n").expect("file");
            let entries = json!([{ "path": file.to_str().expect("path"), "expected": file_fact_of(b"log\n", &file) }]);
            let Some(oplock) = Oplock::request(&file) else {
                println!("{SKIP_OPLOCK}");
                return;
            };
            let call = uuid();
            harness.send(file_delete_body(
                &call,
                &operation,
                &workspace.repository,
                "permanent",
                entries,
                json!([]),
            ));
            assert!(
                oplock.broken(WAIT),
                "the target open of the walk waits on the oplock break"
            );
            // The seam: the state lock holds the watchdog after the check of the walk ends.
            let state = harness.requests.state();
            drop(oplock);
            assert!(eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0));
            assert!(eventually(CLOSE_WAIT, || harness
                .requests
                .unsent_walk_events()
                == 0));
            if stop {
                // `cancel` sends exactly this event under the state lock.
                let _ = state.walks[call.as_str()].events.send(WalkEvent::Stop);
            }
            drop(state);
            let expected = if stop {
                json!({ "type": "fileDelete", "callId": call, "result": "stopped" })
            } else {
                json!({ "type": "fileDelete", "callId": call, "entries": [{ "result": "deleted" }], "folders": [] })
            };
            assert_eq!(harness.reply(&call), expected);
            assert!(eventually(CLOSE_WAIT, || harness
                .requests
                .active_watchdogs()
                == 0));
            assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
            assert_eq!(file.exists(), stop, "stop {stop}");
        }
    }

    /// Contract Δ6 (plan.md D10): the Windows replace checks the target inside the walk and writes in the finish.
    /// A deadline during the check replies `stopped`, and nothing is written.
    #[test]
    fn a_deadline_before_the_file_replace_write_replies_stopped_and_writes_nothing() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::SaveGitignore, &workspace);
        let gitignore = workspace.worktree.join(".gitignore");
        std::fs::write(&gitignore, b"/old\n").expect("gitignore");
        let Some(oplock) = Oplock::request(&gitignore) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        harness.send(file_replace_body(
            &call,
            &operation,
            &workspace.repository,
            "gitignore",
            gitignore.to_str().expect("path"),
            json!({ "size": 5, "sha256": crate::settings::hex(&crate::settings::sha256(b"/old\n")) }),
            b"/new\n",
        ));
        assert!(
            oplock.broken(WAIT),
            "the target open waits on the oplock break"
        );
        let reply = harness.wait_reply(WAIT, |v| v["callId"] == call.as_str());
        drop(oplock);
        assert_eq!(
            reply.map(|(_, reply)| reply),
            Some(json!({ "type": "fileReplace", "callId": call, "result": "stopped" })),
            "the deadline reply comes while the check waits"
        );
        assert!(eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0));
        assert!(eventually(CLOSE_WAIT, || harness
            .requests
            .active_watchdogs()
            == 0));
        assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
        assert_eq!(
            std::fs::read(&gitignore).expect("read"),
            b"/old\n",
            "nothing was written"
        );
    }

    // ---- Feature 008 T012: `fileReplace` `working`, `tempRemove`, and `fileFacts` `detail` and `stream` (contract Δ6) ----

    /// The `expected` and `facts` of a Windows target, as a `fileFacts` read with `digest`, `detail`, and `stream` gives them.
    fn working_facts(root: &Path, names: &[&str]) -> (Value, Value) {
        let names: Vec<String> = names.iter().map(|name| name.to_string()).collect();
        let read = file_facts::Read {
            detail: true,
            stream: true,
            content: false,
            large: false,
        };
        let facts = file_facts::walk_read(
            [root, root, root],
            true,
            read,
            &[(0, names)],
            &AtomicBool::new(false),
            &|_| {},
        );
        let fact = json!(facts[0]);
        let expected = json!({ "size": fact["size"], "sha256": fact["digest"] });
        let mut bound = expected.clone();
        for key in [
            "attributes",
            "links",
            "owner",
            "group",
            "dacl",
            "creationTime",
        ] {
            bound[key] = fact[key].clone();
        }
        (expected, bound)
    }

    fn working_body(
        call: &str,
        operation: &str,
        repository: &str,
        path: &Path,
        state: Option<(Value, Value)>,
        content: Value,
    ) -> Value {
        let absent = state.is_none();
        let (expected, facts) = state.unwrap_or((json!("absent"), json!("absent")));
        let mut body = json!({
            "type": "fileReplace", "callId": call, "operationId": operation, "repositoryId": repository,
            "target": "working", "path": path.to_str().expect("path"), "expected": expected, "facts": facts,
        });
        // Contract Δ6 `gitMode`: exactly an absent target carries the Git mode of its index entry.
        if absent {
            body["gitMode"] = json!("100644");
        }
        body.as_object_mut()
            .expect("body")
            .extend(content.as_object().expect("content").clone());
        body
    }

    fn replaced(call: &str) -> Value {
        json!({ "type": "fileReplace", "callId": call, "result": "replaced" })
    }

    /// Contract Δ6: a `working` path outside the worktree root, with a first component `.git` in any ASCII case, or inside the
    /// Git directory gives `INVALID_REQUEST`, and nothing changes.
    #[test]
    fn a_working_replace_refuses_a_path_outside_the_worktree_a_dot_git_component_and_the_git_directory()
     {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertLines, &workspace);
        let outside = harness.fixture.path("outside.txt");
        std::fs::write(&outside, b"old\n").expect("outside");
        std::fs::write(workspace.worktree.join(".git").join("config"), b"old\n").expect("config");
        let git = workspace.worktree.join(".git");
        for path in [
            outside.clone(),
            git.join("config"),
            workspace.worktree.join(".GIT").join("config"),
            workspace.worktree.join(".Git").join("new"),
            workspace.worktree.clone(),
        ] {
            let call = uuid();
            harness.send(working_body(
                &call,
                &operation,
                &workspace.repository,
                &path,
                None,
                json!({ "bytes": encode(b"new\n") }),
            ));
            assert_eq!(
                harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{}",
                path.display()
            );
        }
        assert_eq!(std::fs::read(&outside).expect("read"), b"old\n");
        assert_eq!(std::fs::read(git.join("config")).expect("read"), b"old\n");
        assert!(!git.join("new").exists());
        // A Git directory inside the worktree under another name.
        let worktree = harness.fixture.path("separate");
        let store = worktree.join("store");
        std::fs::create_dir_all(&store).expect("store");
        std::fs::write(store.join("config"), b"old\n").expect("config");
        let roots = [
            worktree.to_str().expect("root"),
            store.to_str().expect("store"),
            store.to_str().expect("store"),
        ];
        let separate = register_roots(&harness, roots);
        let operation = uuid();
        harness.requests.tag(
            &operation,
            Mutation::RevertFiles,
            PhysicalIdentity::Windows(read_identity(&store).expect("identity")),
        );
        let call = uuid();
        harness.send(working_body(
            &call,
            &operation,
            &separate.repository,
            &store.join("config"),
            Some(working_facts(&worktree, &["store", "config"])),
            json!({ "bytes": encode(b"new\n") }),
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "a path in the Git directory"
        );
        assert_eq!(std::fs::read(store.join("config")).expect("read"), b"old\n");
        // The same frame for a path below the worktree root replaces.
        std::fs::write(worktree.join("a.txt"), b"old\n").expect("file");
        let call = uuid();
        harness.send(working_body(
            &call,
            &operation,
            &separate.repository,
            &worktree.join("a.txt"),
            Some(working_facts(&worktree, &["a.txt"])),
            json!({ "bytes": encode(b"new\n") }),
        ));
        assert_eq!(harness.reply(&call), replaced(&call));
    }

    /// Contract Δ6: only a `started` marker of a revert action may write a working file.
    #[test]
    fn a_working_replace_needs_a_started_revert_marker() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let file = workspace.worktree.join("a.txt");
        std::fs::write(&file, b"old\n").expect("file");
        let send = |operation: &str| {
            let call = uuid();
            let state = working_facts(&workspace.worktree, &["a.txt"]);
            harness.send(working_body(
                &call,
                operation,
                &workspace.repository,
                &file,
                Some(state),
                json!({ "bytes": encode(b"new\n") }),
            ));
            (call.clone(), harness.reply(&call))
        };
        let (call, reply) = send(&uuid());
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "no marker");
        for mutation in [
            Mutation::Commit,
            Mutation::SaveGitignore,
            Mutation::DeleteFiles,
            // Feature 010 contract Δ3: these steps run only Git.
            Mutation::Reset,
            Mutation::CreateTag,
            Mutation::CherryPick,
            Mutation::RevertCommit,
        ] {
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let (call, reply) = send(&operation);
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{mutation:?}");
        }
        assert_eq!(std::fs::read(&file).expect("read"), b"old\n");
        for mutation in [
            Mutation::RevertLines,
            Mutation::RevertFiles,
            Mutation::RevertUnstaged,
        ] {
            std::fs::write(&file, b"old\n").expect("file");
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let (call, reply) = send(&operation);
            assert_eq!(reply, replaced(&call), "{mutation:?}");
            assert_eq!(std::fs::read(&file).expect("read"), b"new\n");
        }
    }

    /// Contract Δ5 and Δ6: the bytes of a line revert stay within `REVERT_FILE_BYTES`. The missing folders come back in the reply.
    #[test]
    fn a_working_replace_refuses_bytes_above_the_bound_and_names_its_created_folders() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertFiles, &workspace);
        let file = workspace.worktree.join("a").join("b").join("n.txt");
        let call = uuid();
        let big = encode(&vec![b'x'; crate::schema::REVERT_FILE_BYTES + 1]);
        harness.send(working_body(
            &call,
            &operation,
            &workspace.repository,
            &file,
            None,
            json!({ "bytes": big, "folders": ["a", "b"] }),
        ));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        assert!(!workspace.worktree.join("a").exists());
        let call = uuid();
        harness.send(working_body(
            &call,
            &operation,
            &workspace.repository,
            &file,
            None,
            json!({ "bytes": encode(b"new\n"), "folders": ["a", "c"] }),
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "folders that are not the path folders"
        );
        let call = uuid();
        harness.send(working_body(
            &call,
            &operation,
            &workspace.repository,
            &file,
            None,
            json!({ "bytes": encode(b"new\n"), "folders": ["a", "b"] }),
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "fileReplace", "callId": call, "result": "replaced", "folders": ["a", "b"] })
        );
        assert_eq!(std::fs::read(&file).expect("read"), b"new\n");
    }

    /// Contract Δ6 `source` through the shell: Git's temporary file copies over the target, and the source goes.
    #[test]
    fn a_working_replace_from_a_source_copies_the_git_temporary_file() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertUnstaged, &workspace);
        let file = workspace.worktree.join("a.txt");
        std::fs::write(&file, b"old\n").expect("file");
        let temp = workspace.worktree.join(".merge_file_t012pr");
        std::fs::write(&temp, b"from git\n").expect("temp");
        let source = json!({ "source": { "name": ".merge_file_t012pr", "size": 9, "sha256": crate::settings::hex(&crate::settings::sha256(b"from git\n")) } });
        let call = uuid();
        harness.send(working_body(
            &call,
            &operation,
            &workspace.repository,
            &file,
            Some(working_facts(&workspace.worktree, &["a.txt"])),
            source,
        ));
        assert_eq!(harness.reply(&call), replaced(&call));
        assert_eq!(std::fs::read(&file).expect("read"), b"from git\n");
        assert!(!temp.exists(), "the source goes");
    }

    /// Contract Δ6 (batch 1 review): a `.git` source name, an absent target without `gitMode`, and `gitMode` with a present target
    /// give `INVALID_REQUEST`. A failed write names its created folders, and a `replaced` reply names a source that stays.
    #[test]
    fn a_working_replace_refuses_the_git_mode_rules_and_names_its_effects_in_the_reply() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertFiles, &workspace);
        let sha = |bytes: &[u8]| crate::settings::hex(&crate::settings::sha256(bytes));
        let file = workspace.worktree.join("a.txt");
        std::fs::write(&file, b"old\n").expect("file");
        let send = |body: Value| {
            let call = body["callId"].as_str().expect("call").to_string();
            harness.send(body);
            (call.clone(), harness.reply(&call))
        };
        for name in [".git", ".GIT"] {
            let call = uuid();
            let (_, reply) = send(working_body(
                &call,
                &operation,
                &workspace.repository,
                &file,
                Some(working_facts(&workspace.worktree, &["a.txt"])),
                json!({ "source": { "name": name, "size": 0, "sha256": sha(b"") } }),
            ));
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{name}");
        }
        assert!(
            workspace.worktree.join(".git").is_dir(),
            "the Git directory stays"
        );
        let call = uuid();
        let mut body = working_body(
            &call,
            &operation,
            &workspace.repository,
            &workspace.worktree.join("n.txt"),
            None,
            json!({ "bytes": encode(b"x") }),
        );
        body.as_object_mut().expect("body").remove("gitMode");
        assert_eq!(
            send(body).1,
            refused(&call, "INVALID_REQUEST"),
            "an absent target without gitMode"
        );
        let call = uuid();
        let mut body = working_body(
            &call,
            &operation,
            &workspace.repository,
            &file,
            Some(working_facts(&workspace.worktree, &["a.txt"])),
            json!({ "bytes": encode(b"x") }),
        );
        body["gitMode"] = json!("100644");
        assert_eq!(
            send(body).1,
            refused(&call, "INVALID_REQUEST"),
            "gitMode with a present target"
        );
        assert_eq!(std::fs::read(&file).expect("read"), b"old\n");
        // A source with another digest fails after the folders exist. The folders come back, and the unproven source stays.
        std::fs::write(workspace.worktree.join(".merge_file_pr1"), b"bytes\n").expect("temp");
        let call = uuid();
        let (_, reply) = send(working_body(
            &call,
            &operation,
            &workspace.repository,
            &workspace.worktree.join("x").join("y").join("n.txt"),
            None,
            json!({ "source": { "name": ".merge_file_pr1", "size": 6, "sha256": sha(b"other\n") }, "folders": ["x", "y"] }),
        ));
        assert_eq!(
            reply,
            json!({ "type": "fileReplace", "callId": call, "result": "stale", "folders": ["x", "y"] })
        );
        assert!(workspace.worktree.join(".merge_file_pr1").exists());
        // A matched read-only source copies, but its delete fails, so it stays.
        let kept = workspace.worktree.join(".merge_file_pr2");
        std::fs::write(&kept, b"from git\n").expect("temp");
        let mut permissions = std::fs::metadata(&kept).expect("metadata").permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&kept, permissions.clone()).expect("read-only");
        let call = uuid();
        let (_, reply) = send(working_body(
            &call,
            &operation,
            &workspace.repository,
            &file,
            Some(working_facts(&workspace.worktree, &["a.txt"])),
            json!({ "source": { "name": ".merge_file_pr2", "size": 9, "sha256": sha(b"from git\n") } }),
        ));
        assert_eq!(
            reply,
            json!({ "type": "fileReplace", "callId": call, "result": "replaced", "source": "kept" })
        );
        assert_eq!(std::fs::read(&file).expect("read"), b"from git\n");
        assert!(kept.exists());
        #[allow(
            clippy::permissions_set_readonly_false,
            reason = "the fixture cleanup removes the file"
        )]
        permissions.set_readonly(false);
        std::fs::set_permissions(&kept, permissions).expect("writable");
    }

    /// Contract Δ6 `tempRemove` (batch 1 review): a deadline before the delete replies `stopped`, and the file stays.
    /// A `.git` name gives `INVALID_REQUEST`.
    #[test]
    fn a_deadline_before_the_temp_remove_delete_replies_stopped_and_a_dot_git_name_refuses() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertFiles, &workspace);
        let sha = crate::settings::hex(&crate::settings::sha256(b"bytes\n"));
        let body = |call: &str, name: &str| json!({ "type": "tempRemove", "callId": call, "operationId": operation, "repositoryId": workspace.repository, "name": name, "expected": { "size": 6, "sha256": sha } });
        for name in [".git", ".Git"] {
            let call = uuid();
            harness.send(body(&call, name));
            assert_eq!(
                harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{name}"
            );
        }
        assert!(workspace.worktree.join(".git").is_dir());
        let temp = workspace.worktree.join(".merge_file_t012st");
        std::fs::write(&temp, b"bytes\n").expect("temp");
        let Some(oplock) = Oplock::request(&temp) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        harness.send(body(&call, ".merge_file_t012st"));
        assert!(
            oplock.broken(WAIT),
            "the digest open waits on the oplock break"
        );
        let reply = harness.wait_reply(WAIT, |v| v["callId"] == call.as_str());
        drop(oplock);
        assert_eq!(
            reply.map(|(_, reply)| reply),
            Some(json!({ "type": "tempRemove", "callId": call, "result": "stopped" }))
        );
        assert!(eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0));
        assert!(temp.exists(), "nothing removed");
    }

    /// Contract Δ6 (plan.md D8): the Windows `working` replace checks inside the walk and writes in the finish.
    /// A deadline during the check replies `stopped`, and nothing is written.
    #[test]
    fn a_deadline_before_the_working_write_replies_stopped_and_writes_nothing() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertLines, &workspace);
        let file = workspace.worktree.join("a.txt");
        std::fs::write(&file, b"old\n").expect("file");
        let state = working_facts(&workspace.worktree, &["a.txt"]);
        let Some(oplock) = Oplock::request(&file) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        harness.send(working_body(
            &call,
            &operation,
            &workspace.repository,
            &file,
            Some(state),
            json!({ "bytes": encode(b"new\n") }),
        ));
        assert!(
            oplock.broken(WAIT),
            "the target open waits on the oplock break"
        );
        let reply = harness.wait_reply(WAIT, |v| v["callId"] == call.as_str());
        drop(oplock);
        assert_eq!(
            reply.map(|(_, reply)| reply),
            Some(json!({ "type": "fileReplace", "callId": call, "result": "stopped" }))
        );
        assert!(eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0));
        assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
        assert_eq!(std::fs::read(&file).expect("read"), b"old\n");
    }

    /// Contract Δ6 `tempRemove`: under a revert marker, one Git temporary file in the worktree root goes only with equal facts.
    #[test]
    fn a_temp_remove_needs_a_revert_marker_and_removes_only_matching_bytes() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let temp = workspace.worktree.join(".merge_file_t012rm");
        std::fs::write(&temp, b"bytes\n").expect("temp");
        let sha = crate::settings::hex(&crate::settings::sha256(b"bytes\n"));
        let send = |operation: &str, name: &str, sha: &str| {
            let call = uuid();
            harness.send(json!({ "type": "tempRemove", "callId": call, "operationId": operation, "repositoryId": workspace.repository, "name": name, "expected": { "size": 6, "sha256": sha } }));
            (call.clone(), harness.reply(&call))
        };
        let commit = uuid();
        harness.started_as(&commit, Mutation::Commit, &workspace);
        let (call, reply) = send(&commit, ".merge_file_t012rm", &sha);
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "another marker");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertFiles, &workspace);
        let (call, reply) = send(&operation, "a\\b", &sha);
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "two components");
        let result = |call: &str, result: &str| json!({ "type": "tempRemove", "callId": call, "result": result });
        let (call, reply) = send(&operation, ".merge_file_t012rm", &"0".repeat(64));
        assert_eq!(reply, result(&call, "stale"));
        assert!(temp.exists());
        let (call, reply) = send(&operation, ".merge_file_t012rm", &sha);
        assert_eq!(reply, result(&call, "removed"));
        assert!(!temp.exists());
        let (call, reply) = send(&operation, ".merge_file_t012rm", &sha);
        assert_eq!(reply, result(&call, "absent"));
    }

    // ---- 001 T424: `indexPublish` (contract §6 "Index publication") ----

    fn index_publish_body(
        call: &str,
        operation: &str,
        repository: &str,
        lock: &(String, String),
    ) -> Value {
        json!({ "type": "indexPublish", "callId": call, "operationId": operation, "repositoryId": repository, "lock": { "volumeSerial": lock.0, "fileId": lock.1 } })
    }

    /// Writes `index` and the owned `index.lock` in the Git directory of `workspace`. Returns the folder and the lock identity.
    fn index_and_lock(workspace: &Workspace) -> (PathBuf, (String, String)) {
        let git = workspace.worktree.join(".git");
        std::fs::write(git.join("index"), b"old\n").expect("index");
        std::fs::write(git.join("index.lock"), b"new\n").expect("lock");
        let lock = read_identity(&git.join("index.lock"))
            .expect("lock identity")
            .hex();
        (git, lock)
    }

    fn index_unchanged(git: &Path, lock: &(String, String)) {
        assert_eq!(std::fs::read(git.join("index")).expect("index"), b"old\n");
        assert_eq!(
            read_identity(&git.join("index.lock"))
                .expect("lock identity")
                .hex(),
            *lock
        );
    }

    /// Contract §6 "Index publication": each index action and each revert action publishes, so none of their flows gets a refusal.
    /// The index then has the file ID of the former lock.
    #[test]
    fn an_index_publish_under_each_index_marker_replaces_the_index_with_the_lock() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        for mutation in [
            Mutation::HunkStaging,
            Mutation::HunkUnstaging,
            Mutation::FileStaging,
            Mutation::FileUnstaging,
            Mutation::MarkResolved,
            Mutation::StageFiles,
            Mutation::UnstageFiles,
            Mutation::RevertLines,
            Mutation::RevertFiles,
            Mutation::RevertUnstaged,
            // Feature 013 contract Δ2 (T015 note of T044).
            Mutation::RenameFile,
            Mutation::StopTracking,
        ] {
            let (git, lock) = index_and_lock(&workspace);
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let call = uuid();
            harness.send(index_publish_body(
                &call,
                &operation,
                &workspace.repository,
                &lock,
            ));
            assert_eq!(
                harness.reply(&call),
                json!({ "type": "indexPublish", "callId": call, "result": "published" }),
                "{mutation:?}"
            );
            assert_eq!(
                read_identity(&git.join("index"))
                    .expect("index identity")
                    .hex(),
                lock,
                "{mutation:?}"
            );
            assert_eq!(std::fs::read(git.join("index")).expect("index"), b"new\n");
            assert!(!git.join("index.lock").exists(), "{mutation:?}");
        }
    }

    /// Contract §6 "Index publication": another marker or none, an unbound repository, a WSL root, or an inactive operation
    /// gets a refusal, and the index and the lock stay.
    #[test]
    fn an_index_publish_refuses_another_marker_an_unbound_repository_a_wsl_root_and_an_inactive_operation()
     {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (git, lock) = index_and_lock(&workspace);
        let send = |operation: &str, repository: &str| {
            let call = uuid();
            harness.send(index_publish_body(&call, operation, repository, &lock));
            (call.clone(), harness.reply(&call))
        };
        let (call, reply) = send(&uuid(), &workspace.repository);
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "no marker");
        for mutation in [
            Mutation::Commit,
            Mutation::SaveGitignore,
            Mutation::DeleteFiles,
            Mutation::Reset,
            Mutation::Switch,
            // Feature 013: a workbench action that publishes no index.
            Mutation::MergeTool,
        ] {
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let (call, reply) = send(&operation, &workspace.repository);
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{mutation:?}");
        }
        let operation = uuid();
        harness.started_as(&operation, Mutation::HunkStaging, &workspace);
        let (call, reply) = send(&operation, &uuid());
        assert_eq!(
            reply,
            refused(&call, "UNKNOWN_TARGET"),
            "an unbound repository"
        );
        let root = r"\\wsl.localhost\Arbareto-No-Distro\home\u\repo";
        let git_directory = format!(r"{root}\.git");
        let wsl_roots = register_roots(&harness, [root, &git_directory, &git_directory]);
        let (call, reply) = send(&operation, &wsl_roots.repository);
        assert_eq!(
            reply,
            refused(&call, "INVALID_REQUEST"),
            "a Windows Git with WSL roots"
        );
        let inactive = uuid();
        harness.started_as(&inactive, Mutation::HunkStaging, &workspace);
        harness.send(json!({ "type": "closeJob", "operationId": inactive }));
        let (call, reply) = send(&inactive, &workspace.repository);
        assert_eq!(
            reply,
            refused(&call, "UNKNOWN_TARGET"),
            "an inactive operation"
        );
        harness.send(json!({ "type": "release", "repositoryId": workspace.repository }));
        let (call, reply) = send(&operation, &workspace.repository);
        assert_eq!(
            reply,
            refused(&call, "UNKNOWN_TARGET"),
            "a released repository"
        );
        index_unchanged(&git, &lock);
    }

    /// Contract §6 "Index publication": a WSL Git gets `INVALID_REQUEST` under an index marker, and no WSL process starts.
    #[test]
    fn an_index_publish_refuses_a_wsl_git() {
        let wsl = wsl_harness(true);
        let (_, repository) = wsl_repository(&wsl);
        let operation = uuid();
        wsl.harness.requests.tag(
            &operation,
            Mutation::HunkStaging,
            crate::bootstrap::PhysicalIdentity::Wsl(wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4243".to_string(),
            }),
        );
        let before = wsl.host.commands().len();
        let call = uuid();
        let lock = ("0".repeat(15) + "1", "0".repeat(31) + "1");
        wsl.harness
            .send(index_publish_body(&call, &operation, &repository, &lock));
        assert_eq!(wsl.harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        assert_eq!(wsl.host.commands().len(), before, "no WSL process");
    }

    /// Contract §6 "Walks": the lock check runs in the walk and the rename in the finish.
    /// A deadline during the check replies `deadline`, and nothing is renamed.
    #[test]
    fn a_deadline_before_the_index_publish_rename_replies_deadline_and_renames_nothing() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::HunkStaging, &workspace);
        let (git, lock) = index_and_lock(&workspace);
        let Some(oplock) = Oplock::request(&git.join("index.lock")) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        harness.send(index_publish_body(
            &call,
            &operation,
            &workspace.repository,
            &lock,
        ));
        assert!(
            oplock.broken(WAIT),
            "the lock open with DELETE waits on the oplock break"
        );
        let reply = harness.wait_reply(WAIT, |v| v["callId"] == call.as_str());
        drop(oplock);
        assert_eq!(
            reply.map(|(_, reply)| reply),
            Some(json!({ "type": "indexPublish", "callId": call, "deadline": "deadline" }))
        );
        assert!(eventually(CLOSE_WAIT, || harness.requests.active_walks() == 0));
        assert_eq!(harness.replies_for(&call).len(), 1, "one reply");
        index_unchanged(&git, &lock);
    }

    /// Contract §6 "Walks": a service exit during the lock check stops the walk, so the finish never renames.
    /// Only the generation moves here: the `Stop` of `service_exited` cancels the open, so the check would not pass.
    #[test]
    fn a_service_exit_before_the_index_publish_rename_renames_nothing() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::HunkStaging, &workspace);
        let (git, lock) = index_and_lock(&workspace);
        let Some(oplock) = Oplock::request(&git.join("index.lock")) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        harness.send(index_publish_body(
            &call,
            &operation,
            &workspace.repository,
            &lock,
        ));
        assert!(
            oplock.broken(WAIT),
            "the lock open with DELETE waits on the oplock break"
        );
        harness.requests.generation.fetch_add(1, Ordering::SeqCst);
        drop(oplock);
        assert!(harness.settled(), "every thread of the shell side ended");
        assert!(
            harness.replies_for(&call).is_empty(),
            "a stopped walk gets no reply"
        );
        index_unchanged(&git, &lock);
    }

    /// Contract Δ6 `fileFacts`: `detail` adds the replace facts, and `stream` digests a 40 MiB file without the 1 MiB bound.
    /// A review asks for `stream` with `detail`, and a run under its revert marker (orchestrator decision 2026-10-31).
    #[test]
    fn a_file_facts_detail_adds_the_replace_facts_and_a_stream_needs_detail_or_a_revert_marker() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let data: Vec<u8> = (0..40usize << 20).map(|i| (i % 253) as u8).collect();
        std::fs::write(workspace.worktree.join("big.bin"), &data).expect("big");
        let send = |operation: &str, read: Value| {
            let call = uuid();
            let mut body = file_facts_body(
                &call,
                &workspace,
                json!([{ "root": "worktreeRoot", "path": ["big.bin"] }]),
            );
            body["operationId"] = json!(operation);
            body.as_object_mut()
                .expect("body")
                .extend(read.as_object().expect("read").clone());
            harness.send(body);
            (call.clone(), harness.reply(&call))
        };
        let (call, reply) = send(&uuid(), json!({ "stream": true }));
        assert_eq!(
            reply,
            refused(&call, "INVALID_REQUEST"),
            "stream without detail and without a revert marker"
        );
        let digest = crate::settings::hex(&crate::settings::sha256(&data));
        let (_, reply) = send(&uuid(), json!({ "stream": true, "detail": true }));
        assert_eq!(
            reply["facts"][0]["digest"], digest,
            "stream with detail: {reply}"
        );
        let (_, reply) = send(&uuid(), json!({ "detail": true }));
        let fact = &reply["facts"][0];
        assert_eq!(fact["bound"], "file-bytes", "{reply}");
        assert_eq!(fact["links"], 1, "{reply}");
        for key in ["owner", "group", "dacl", "creationTime"] {
            assert!(
                fact[key].as_str().is_some_and(|text| !text.is_empty()),
                "{key}: {reply}"
            );
        }
        assert!(fact["attributes"].is_u64(), "{reply}");
        assert!(
            fact["owner"].as_str().is_some_and(|t| t.starts_with("O:"))
                && fact["dacl"].as_str().is_some_and(|t| t.starts_with("D:")),
            "{reply}"
        );
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertFiles, &workspace);
        let (_, reply) = send(&operation, json!({ "stream": true }));
        assert_eq!(
            reply["facts"][0]["digest"], digest,
            "stream under a revert marker: {reply}"
        );
        assert!(reply["facts"][0].get("bound").is_none());
    }

    /// Contract Δ3 and Δ6: a streamed digest gets the walk deadline plus 1 s for each started 64 MiB.
    /// The oplock holds the data open past the 2 s walk deadline, and the reply still gives the facts.
    #[test]
    fn a_streamed_file_facts_walk_gets_the_size_rule_deadline() {
        let harness = Harness::new(
            Fixture::new(),
            CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
            std::env::vars_os().collect(),
            Duration::from_secs(2),
        );
        let workspace = harness.child_workspace("repo");
        let file = workspace.worktree.join("large.bin");
        // 192 MiB and 1 byte start four 64 MiB parts, so the deadline is 6 s.
        std::fs::File::create(&file)
            .expect("large")
            .set_len((192 << 20) + 1)
            .expect("size");
        let operation = uuid();
        harness.started_as(&operation, Mutation::RevertUnstaged, &workspace);
        let Some(oplock) = Oplock::request(&file) else {
            println!("{SKIP_OPLOCK}");
            return;
        };
        let call = uuid();
        let mut body = file_facts_body(
            &call,
            &workspace,
            json!([{ "root": "worktreeRoot", "path": ["large.bin"] }]),
        );
        body["operationId"] = json!(operation);
        body["stream"] = json!(true);
        let sent = Instant::now();
        harness.send(body);
        assert!(
            oplock.broken(WAIT),
            "the data open waits on the oplock break"
        );
        std::thread::sleep(Duration::from_secs(3));
        drop(oplock);
        let reply = harness.reply(&call);
        assert!(
            sent.elapsed() > Duration::from_secs(2),
            "the reply comes after the walk deadline"
        );
        assert!(reply["facts"][0]["digest"].is_string(), "{reply}");
    }

    /// Contract Δ3 and Δ6 (orchestrator decision 2026-10-31): only the exact `checkout-index --temp` array of a registered operation
    /// takes a deadline above `REGISTERED_DEADLINE_MS`. Each other array keeps the cap.
    #[test]
    fn only_the_exact_checkout_index_temp_array_takes_a_deadline_above_the_registered_cap() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let run = |mode: &[&str]| {
            let call = uuid();
            let limits = json!({ "deadlineMs": REGISTERED_DEADLINE_MS * 10 });
            harness.send(run_body(
                &call, &operation, &workspace, mode, "read", limits,
            ));
            call
        };
        for other in [
            &["checkout-index", "--temp", "-z", "--stdin"][..],
            &["checkout-index", "--temp", "--stdin", "-z", "--prefix=x/"],
            &["checkout-index", "--temp", "--stdin"],
            &["status"],
        ] {
            let call = run(other);
            assert_eq!(
                harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{other:?}"
            );
        }
        let call = run(&["checkout-index", "--temp", "--stdin", "-z"]);
        let (_, exit) = harness.exit(&call, WAIT).expect("the run starts and ends");
        assert_eq!(exit["type"], "exit", "{exit}");
        assert!(
            harness
                .replies_for(&call)
                .iter()
                .all(|(_, reply)| reply["type"] != "refused"),
            "the exact array is not refused"
        );
    }

    fn wsl_common_identity() -> PhysicalIdentity {
        PhysicalIdentity::Wsl(wsl::WslIdentity {
            guid: WSL_GUID.to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "4242".to_string(),
        })
    }

    fn wsl_delete_body(call: &str, operation: &str, repository: &str) -> Value {
        let entries = json!([{ "path": format!(r"{WSL_PATH}\build.log"), "expected": { "kind": "file", "size": 4, "lastWrite": "1" } }]);
        file_delete_body(call, operation, repository, "permanent", entries, json!([]))
    }

    /// Feature 005 contract Δ6 and Δ11: the WSL `delete` and `replace` processes change files inside the walk.
    /// So a cancel or a deadline replies `interrupted`, and the service reads the workspace again.
    #[test]
    fn a_stopped_or_late_wsl_file_delete_or_replace_replies_interrupted() {
        for deadline in [false, true] {
            let harness = Harness::new(
                Fixture::new(),
                CHILD_PREFIX.iter().map(|s| s.to_string()).collect(),
                std::env::vars_os().collect(),
                Duration::from_secs(if deadline { 2 } else { 60 }),
            );
            let wsl = wsl_harness_with(true, harness);
            let (_git, repository) = slow_wsl_repository(&wsl);
            for kind in ["fileDelete", "fileReplace"] {
                let operation = uuid();
                let mutation = if kind == "fileDelete" {
                    Mutation::DeleteFiles
                } else {
                    Mutation::SaveGitignore
                };
                wsl.harness
                    .requests
                    .tag(&operation, mutation, wsl_common_identity());
                let call = uuid();
                wsl.harness.send(if kind == "fileDelete" {
                    wsl_delete_body(&call, &operation, &repository)
                } else {
                    let path = format!(r"{WSL_PATH}\.gitignore");
                    file_replace_body(
                        &call,
                        &operation,
                        &repository,
                        "gitignore",
                        &path,
                        json!("absent"),
                        b"/x\n",
                    )
                });
                assert!(
                    walk_child_started(&wsl, &operation),
                    "{kind}: the child runs"
                );
                if !deadline {
                    wsl.harness
                        .send(json!({ "type": "cancel", "callId": call }));
                }
                assert_eq!(
                    wsl.harness.reply(&call),
                    json!({ "type": kind, "callId": call, "result": "interrupted" }),
                    "{kind}, deadline {deadline}"
                );
                assert!(eventually(CLOSE_WAIT, || wsl
                    .harness
                    .requests
                    .active_watchdogs()
                    == 0));
                assert_eq!(wsl.harness.replies_for(&call).len(), 1, "one reply");
            }
        }
    }

    /// Feature 005 contract Δ11: a WSL `delete` output that ends early or a non-zero exit status gives `interrupted`.
    /// A complete output gives the entry results.
    #[test]
    fn a_broken_wsl_delete_output_replies_interrupted() {
        let wsl = wsl_harness(true);
        let (_git, repository) = wsl_repository(&wsl);
        for (exit, stdout, expected) in [
            (
                0,
                &b"Sdeleted\0"[..],
                json!({ "entries": [{ "result": "deleted" }], "folders": [] }),
            ),
            (3, &b"Sdeleted\0"[..], json!({ "result": "interrupted" })),
            (0, &b"S"[..], json!({ "result": "interrupted" })),
        ] {
            let operation = uuid();
            wsl.harness
                .requests
                .tag(&operation, Mutation::DeleteFiles, wsl_common_identity());
            wsl.host.push(exit, stdout);
            let call = uuid();
            wsl.harness
                .send(wsl_delete_body(&call, &operation, &repository));
            let mut want = json!({ "type": "fileDelete", "callId": call });
            want.as_object_mut()
                .expect("reply")
                .extend(expected.as_object().expect("fields").clone());
            assert_eq!(wsl.harness.reply(&call), want, "exit {exit}, {stdout:?}");
        }
    }

    /// Feature 025 contract Δ6: the WSL route sends the depth and the inode of the tree folder.
    #[test]
    fn a_wsl_leftovers_delete_sends_the_inode_of_the_reviewed_folder() {
        let wsl = wsl_harness(true);
        let (_git, repository) = wsl_repository(&wsl);
        let send = |guid: &str| {
            let operation = uuid();
            wsl.harness.requests.tag(
                &operation,
                Mutation::SubmoduleLeftovers,
                wsl_common_identity(),
            );
            let call = uuid();
            let folder = format!(r"{WSL_PATH}\libs\new");
            let entries = json!([{ "path": format!(r"{folder}\a.txt"), "expected": { "kind": "file", "size": 4, "lastWrite": "1" } }]);
            let mut body = file_delete_body(
                &call,
                &operation,
                &repository,
                "permanent",
                entries,
                json!([]),
            );
            body["tree"] = json!({ "root": "worktree", "path": folder, "identity": { "distroGuid": guid, "fileSystemId": "fedc9aa3bd65bc57", "inode": "4242" } });
            wsl.harness.send(body);
            (wsl.harness.reply(&call), call)
        };
        let before = wsl.host.commands().len();
        let (reply, call) = send("{8f51b15e-5f05-4b6d-8d78-5765530f558a}");
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "another distro");
        assert_eq!(wsl.host.commands().len(), before);
        wsl.host.push(0, b"Sstale\0");
        let (reply, call) = send(WSL_GUID);
        assert_eq!(
            reply,
            json!({ "type": "fileDelete", "callId": call, "entries": [{ "result": "stale" }], "folders": [] })
        );
        let command = wsl.host.commands().last().expect("Perl text").clone();
        let wsl::Stdin::Bytes(stdin) = &command.stdin else {
            panic!("stdin bytes")
        };
        assert_eq!(
            stdin.as_slice(),
            b"1\x002\x004242\x000\x003\x00libs\x00new\x00a.txt\x00file\x004\x001\x00-\x000\x00"
        );
    }

    fn files_below(path: &Path) -> usize {
        std::fs::read_dir(path).map_or(0, |entries| {
            entries
                .filter_map(Result::ok)
                .map(|entry| {
                    let path = entry.path();
                    if path.is_dir() { files_below(&path) } else { 1 }
                })
                .sum()
        })
    }

    /// F15 (research.md R17): a shadow `checkout-index` of a path of 260 or more UTF-16 units, with an owned configuration
    /// file of `scope` that holds `core.longpaths=false`. Returns the exit code of `checkout-index`.
    fn long_shadow_checkout(git: &Path, scope: &str) -> Value {
        let fixture = Fixture::new();
        let home = fixture.path("home");
        std::fs::create_dir_all(home.join(".config")).expect("home");
        let mut environment = owned_environment(&home);
        let longpaths_false = "[core]\n\tlongpaths = false\n";
        let global = if scope == "global" {
            longpaths_false
        } else {
            ""
        };
        std::fs::write(home.join(".gitconfig"), global).expect("global configuration");
        if scope == "system" {
            let system = fixture.path("system.gitconfig");
            std::fs::write(&system, longpaths_false).expect("system configuration");
            environment.retain(|(name, _)| name.as_os_str() != "GIT_CONFIG_NOSYSTEM");
            environment.push(("GIT_CONFIG_SYSTEM".into(), system.into_os_string()));
        }
        let harness = Harness::new(
            fixture,
            Vec::new(),
            environment.clone(),
            Duration::from_millis(WALK_DEADLINE_MS),
        );
        let repository = harness.fixture.path("repo");
        std::fs::create_dir(&repository).expect("repository folder");
        let mut init = Command::new(git);
        init.args(["init", "--quiet"])
            .current_dir(&repository)
            .env_clear()
            .envs(environment.iter().map(|(k, v)| (k, v)));
        assert_eq!(run_fixture(&mut init, WAIT).0, 0, "git init");
        let git_id = harness.register_git(git);
        let repository_id = harness.register_repository(&git_id, &repository);
        let (operation, call) = (uuid(), uuid());
        harness.send(json!({ "type": "shadow", "callId": call, "operationId": operation, "repositoryId": repository_id, "op": "create" }));
        let shadow_id = harness.reply(&call)["shadowId"]
            .as_str()
            .expect("shadowId")
            .to_string();
        let run = |arguments: &[&str], input: &[u8]| {
            let call = uuid();
            let mut body = json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "ignorePreview",
                "gitInstallationId": git_id, "shadowId": shadow_id, "shadowRepository": "s", "shadowIndex": "index",
                "arguments": arguments, "environmentPolicy": "read", "limits": { "deadlineMs": 30_000 },
            });
            if !input.is_empty() {
                body["input"] = json!(encode(input));
            }
            harness.send(body);
            let exit = harness.exit(&call, WAIT).expect("exit").1["exitCode"].clone();
            let stdout = String::from_utf8(harness.output(&call, "stdout")).expect("UTF-8");
            (exit, stdout)
        };
        let init = ["--no-lazy-fetch", "init", "-q", "--template="];
        assert_eq!(run(&init, b"").0, json!(0));
        let hash = [
            "--no-lazy-fetch",
            "hash-object",
            "-w",
            "--no-filters",
            "--stdin",
        ];
        let (exit, oid) = run(&hash, b"x\n");
        assert_eq!(exit, json!(0));
        let long = format!("{}/{}/f.txt", "d".repeat(120), "e".repeat(120));
        let entry = format!("100644 {}\t{long}\0", oid.trim());
        let update = ["--no-lazy-fetch", "update-index", "-z", "--index-info"];
        assert_eq!(run(&update, entry.as_bytes()).0, json!(0));
        let checkout = [
            "--no-lazy-fetch",
            "-c",
            "core.longpaths=true",
            "-c",
            "core.autocrlf=false",
            "-c",
            "core.eol=lf",
            "checkout-index",
            "-a",
            "-f",
        ];
        let exit = run(&checkout, b"").0;
        let shadow = std::fs::read_dir(harness.fixture.path("launch").join(shadow::PREVIEW))
            .expect("preview")
            .filter_map(Result::ok)
            .next()
            .expect("the shadow folder")
            .path()
            .join("s");
        let target = shadow.join(&long);
        assert!(
            target.as_os_str().encode_wide().count() >= 260,
            "a long path"
        );
        println!("OBSERVATION F15: {scope} core.longpaths=false gives checkout-index exit {exit}");
        if exit == json!(0) {
            assert_eq!(std::fs::read(&target).expect("checked out"), b"x\n");
        }
        exit
    }

    /// F15: a global `core.longpaths=false` never reaches the shadow, so `-c core.longpaths=true` decides.
    #[test]
    fn a_global_core_longpaths_false_never_reaches_a_long_shadow_checkout() {
        let Some(git) = find_git() else {
            return;
        };
        assert_eq!(long_shadow_checkout(&git, "global"), json!(0));
    }

    /// F15: a system-scope `core.longpaths=false` never reaches the shadow either.
    #[test]
    fn a_system_core_longpaths_false_never_reaches_a_long_shadow_checkout() {
        let Some(git) = find_git() else {
            return;
        };
        assert_eq!(long_shadow_checkout(&git, "system"), json!(0));
    }

    /// Feature 005 contract Δ6: an `ignorePreview` run sets `GIT_DIR` to `<cwd>/.git`.
    /// So Git never uses a repository above the shadow folder, here one in the launch directory.
    #[test]
    fn an_ignore_preview_run_never_uses_a_repository_above_the_shadow_folder() {
        let Some(git) = find_git() else {
            return;
        };
        let fixture = GitFixture::new(git, |_| "#!/bin/sh\nexit 0\n".to_string());
        let launch = fixture.harness.fixture.path("launch");
        assert_eq!(
            fixture.git(&launch, &["init", "--quiet"], WAIT).0,
            0,
            "the outer repository"
        );
        let outer = launch.join(".git").join("objects");
        let before = files_below(&outer);
        let (operation, call) = (uuid(), uuid());
        fixture.harness.send(json!({ "type": "shadow", "callId": call, "operationId": operation, "repositoryId": fixture.workspace.repository, "op": "create" }));
        let shadow_id = fixture.harness.reply(&call)["shadowId"]
            .as_str()
            .expect("shadowId")
            .to_string();
        let run = |arguments: &[&str], input: &[u8]| {
            let call = uuid();
            let mut body = json!({
                "type": "run", "callId": call, "operationId": operation, "contextKind": "ignorePreview",
                "gitInstallationId": fixture.workspace.git, "shadowId": shadow_id, "shadowRepository": "s", "shadowIndex": "index",
                "arguments": arguments, "environmentPolicy": "read", "limits": { "deadlineMs": 30_000 },
            });
            if !input.is_empty() {
                body["input"] = json!(encode(input));
            }
            fixture.harness.send(body);
            let exit = fixture.harness.exit(&call, WAIT).expect("exit").1["exitCode"].clone();
            let stdout = String::from_utf8(fixture.harness.output(&call, "stdout")).expect("UTF-8");
            (exit, stdout)
        };
        let hash = [
            "--no-lazy-fetch",
            "hash-object",
            "-w",
            "--no-filters",
            "--stdin",
        ];
        assert_ne!(
            run(&hash, b"probe\n").0,
            json!(0),
            "no repository at <cwd>/.git before init"
        );
        assert_eq!(
            files_below(&outer),
            before,
            "no object above the shadow folder"
        );
        assert_eq!(
            run(&["--no-lazy-fetch", "init", "-q", "--template="], b"").0,
            json!(0)
        );
        let shadow = std::fs::read_dir(launch.join("preview"))
            .expect("preview")
            .filter_map(Result::ok)
            .next()
            .expect("the shadow folder")
            .path()
            .join("s");
        // Git `guess_repository_type`: `git init` with `GIT_DIR` set makes a bare repository unless `GIT_DIR` is `.git` or ends in `/.git`.
        let bare = fixture.git(&shadow, &["config", "--get", "core.bare"], WAIT);
        assert_eq!(
            bare,
            (0, "false\n".to_string()),
            "the shadow repository has a work tree"
        );
        let (exit, oid) = run(&hash, b"probe\n");
        assert_eq!(exit, json!(0));
        assert_eq!(
            files_below(&outer),
            before,
            "the object goes into the shadow repository"
        );
        assert!(files_below(&shadow.join(".git").join("objects")) > 0);
        let entry = format!("100644 {}\tkeep.txt\0", oid.trim());
        let update = ["--no-lazy-fetch", "update-index", "-z", "--index-info"];
        assert_eq!(run(&update, entry.as_bytes()).0, json!(0));
        let checkout = [
            "--no-lazy-fetch",
            "-c",
            "core.longpaths=true",
            "-c",
            "core.autocrlf=false",
            "-c",
            "core.eol=lf",
            "checkout-index",
            "-a",
            "-f",
        ];
        assert_eq!(
            run(&checkout, b"").0,
            json!(0),
            "checkout-index needs a work tree"
        );
        let after = fixture.git(&shadow, &["config", "--get", "core.worktree"], WAIT);
        assert_eq!(after.0, 1, "no run writes core.worktree: {after:?}");
        assert_eq!(
            std::fs::read(shadow.join("keep.txt")).expect("checked out"),
            b"probe\n"
        );
    }

    // ---- Feature 013 T044: `shellOpen`, `fileMove`, the `difftool` policy, and the revisions cleanup (contract Δ4) ----

    type Launches = Arc<Mutex<Vec<(PathBuf, frame::ShellOpenVerb)>>>;

    /// Records each launch and answers the value of `answer` at that time.
    fn record_launches(harness: &Harness, answer: &Arc<Mutex<Launched>>) -> Launches {
        let launches: Launches = Arc::default();
        let (record, answer) = (Arc::clone(&launches), Arc::clone(answer));
        harness
            .requests
            .set_shell_launch(Box::new(move |path: &Path, verb| {
                record
                    .lock()
                    .expect("launches")
                    .push((path.to_path_buf(), verb));
                *answer.lock().expect("answer")
            }));
        launches
    }

    fn shell_open_body(call: &str, repository: Option<&str>, path: &Path, verb: &str) -> Value {
        let mut body = json!({ "type": "shellOpen", "callId": call, "operationId": uuid(), "path": path, "verb": verb });
        if let Some(repository) = repository {
            body["repositoryId"] = json!(repository);
        }
        body
    }

    fn shell_open_reply(call: &str, fields: Value) -> Value {
        let mut reply = json!({ "type": "shellOpen", "callId": call });
        reply
            .as_object_mut()
            .expect("object")
            .extend(fields.as_object().expect("fields").clone());
        reply
    }

    /// Spec FR-026 and plan.md D5: `shellOpen` walks as reveal does. Only a file below the root reaches the launch.
    #[test]
    fn a_shell_open_walks_as_reveal_does_and_launches_only_a_file() {
        use frame::ShellOpenVerb as V;
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let answer = Arc::new(Mutex::new(Launched::Opened));
        let launches = record_launches(&harness, &answer);
        let source = workspace.worktree.join("src");
        let file = source.join("a.ts");
        std::fs::create_dir_all(&source).expect("src");
        std::fs::write(&file, "x").expect("file");
        let outside = harness.fixture.path("outside");
        std::fs::create_dir_all(&outside).expect("outside");
        std::fs::write(outside.join("a.ts"), "x").expect("outside file");
        let open = |path: &Path, verb: &str| {
            let call = uuid();
            harness.send(shell_open_body(
                &call,
                Some(&workspace.repository),
                path,
                verb,
            ));
            (call.clone(), harness.reply(&call))
        };
        for verb in ["open", "openWith", "edit"] {
            let (call, reply) = open(&file, verb);
            assert_eq!(
                reply,
                shell_open_reply(&call, json!({ "result": "opened" })),
                "{verb}"
            );
        }
        assert_eq!(
            *launches.lock().expect("launches"),
            vec![
                (file.clone(), V::Open),
                (file.clone(), V::OpenWith),
                (file.clone(), V::Edit)
            ]
        );
        let refusal = |reason: &str| json!({ "result": "refused", "reason": reason });
        let mut cases = vec![
            (source.clone(), refusal("folder")),
            (
                workspace.worktree.join("absent.ts"),
                json!({ "result": "absent" }),
            ),
        ];
        if junction(&workspace.worktree.join("linked"), &outside) {
            cases.push((workspace.worktree.join("linked"), refusal("link")));
            cases.push((
                workspace.worktree.join("linked").join("a.ts"),
                refusal("path"),
            ));
        } else {
            println!("SKIP shellOpen junction: missing capability ntfs-junction (unverified)");
        }
        let (tagged_folder, tagged_file) = (
            workspace.worktree.join("tagged"),
            workspace.worktree.join("tagged.txt"),
        );
        std::fs::create_dir(&tagged_folder).expect("tagged folder");
        std::fs::write(&tagged_file, "t").expect("tagged file");
        let tagged = crate::file_facts::tests::set_private_tag(&tagged_folder)
            && crate::file_facts::tests::set_private_tag(&tagged_file);
        if tagged {
            cases.push((tagged_folder.join("x.txt"), refusal("path")));
        } else {
            println!(
                "SKIP shellOpen private reparse tag: missing capability reparse-tag (unverified)"
            );
        }
        for (path, fields) in cases {
            let (call, reply) = open(&path, "open");
            assert_eq!(reply, shell_open_reply(&call, fields), "{}", path.display());
        }
        for path in [outside.join("a.ts"), workspace.worktree.clone()] {
            let (call, reply) = open(&path, "open");
            assert_eq!(
                reply,
                refused(&call, "UNKNOWN_TARGET"),
                "{}",
                path.display()
            );
        }
        assert_eq!(
            launches.lock().expect("launches").len(),
            3,
            "no refused path launched"
        );
        // Spec FR-026: a tag without the name-surrogate bit at the final component gets the fact of its type.
        if tagged {
            let (call, reply) = open(&tagged_file, "open");
            assert_eq!(
                reply,
                shell_open_reply(&call, json!({ "result": "opened" }))
            );
            assert_eq!(
                launches.lock().expect("launches").last(),
                Some(&(tagged_file.clone(), V::Open))
            );
        }
        for (launched, fields) in [
            (Launched::Canceled, json!({ "result": "canceled" })),
            (Launched::Dangerous, refusal("dangerous")),
            (Launched::NoEditVerb, refusal("no-edit-verb")),
            (
                Launched::Failed(0x8007_04C7),
                json!({ "result": "failed", "hresult": 0x8007_04C7u32 }),
            ),
        ] {
            *answer.lock().expect("answer") = launched;
            let (call, reply) = open(&file, "open");
            assert_eq!(reply, shell_open_reply(&call, fields), "{launched:?}");
        }
        let call = uuid();
        harness.send(shell_open_body(
            &call,
            Some(&workspace.repository),
            Path::new(r"src\a.ts"),
            "open",
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "a relative path"
        );
        let call = uuid();
        harness.send(shell_open_body(
            &call,
            Some(&workspace.repository),
            &file,
            "run",
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "contract Δ8: an unknown verb"
        );
        let call = uuid();
        harness.send(shell_open_body(&call, Some(&uuid()), &file, "open"));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "UNKNOWN_TARGET"),
            "an unknown repository"
        );
    }

    /// Plan.md D6: without a launch, or without a held session, `shellOpen` refuses before the walk.
    /// A held session gives the revisions root of that session only. A service exit ends it.
    #[test]
    fn a_shell_open_needs_a_launch_and_a_held_session_for_a_revision_copy() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        std::fs::write(workspace.worktree.join("a.txt"), "x").expect("file");
        let call = uuid();
        harness.send(shell_open_body(
            &call,
            Some(&workspace.repository),
            &workspace.worktree.join("a.txt"),
            "open",
        ));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "PROCESS_OWNERSHIP_FAILED"),
            "no launch"
        );
        let launches = record_launches(&harness, &Arc::new(Mutex::new(Launched::Opened)));
        let revisions = harness.requests.config.launch_directory.join(REVISIONS);
        let (session, other) = (uuid(), uuid());
        let copy = revisions.join(&session).join(uuid()).join("a.txt");
        let foreign = revisions.join(&other).join(uuid()).join("a.txt");
        for path in [&copy, &foreign] {
            std::fs::create_dir_all(path.parent().expect("folder")).expect("copy folder");
            std::fs::write(path, "v").expect("copy");
        }
        let open = |path: &Path| {
            let call = uuid();
            harness.send(shell_open_body(&call, None, path, "open"));
            (call.clone(), harness.reply(&call))
        };
        let (call, reply) = open(&copy);
        assert_eq!(reply, refused(&call, "UNKNOWN_TARGET"), "no session");
        harness.requests.set_session(&session);
        let (call, reply) = open(&copy);
        assert_eq!(
            reply,
            shell_open_reply(&call, json!({ "result": "opened" }))
        );
        let (call, reply) = open(&foreign);
        assert_eq!(reply, refused(&call, "UNKNOWN_TARGET"), "another session");
        harness.requests.service_exited();
        let (call, reply) = open(&copy);
        assert_eq!(reply, refused(&call, "UNKNOWN_TARGET"), "an ended session");
        assert_eq!(
            *launches.lock().expect("launches"),
            vec![(copy, frame::ShellOpenVerb::Open)]
        );
    }

    /// Feature 013 T037 and T040: the registered `open_file::launch` refuses a dangerous type below the worktree root
    /// and below the revisions folder, with no `ShellExecuteExW` and no `SHOpenWithDialog` call. Edit still launches.
    #[test]
    fn the_open_file_launch_refuses_a_dangerous_type_below_both_roots() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let win32 = Arc::new(crate::open_file::tests::Recorder {
            dangerous: true,
            ..crate::open_file::tests::Recorder::new()
        });
        let shell = Arc::clone(&win32);
        harness
            .requests
            .set_shell_launch(Box::new(move |path: &Path, verb| {
                crate::open_file::launch(&*shell, 0, path, verb)
            }));
        let session = uuid();
        harness.requests.set_session(&session);
        let working = workspace.worktree.join("run.bat");
        let copy = harness
            .requests
            .config
            .launch_directory
            .join(REVISIONS)
            .join(&session)
            .join(uuid())
            .join("run.bat");
        std::fs::create_dir_all(copy.parent().expect("folder")).expect("copy folder");
        for path in [&working, &copy] {
            std::fs::write(path, "@echo off\r\n").expect("file");
        }
        for (repository, path) in [
            (Some(workspace.repository.as_str()), &working),
            (None, &copy),
        ] {
            for verb in ["open", "openWith"] {
                let call = uuid();
                harness.send(shell_open_body(&call, repository, path, verb));
                assert_eq!(
                    harness.reply(&call),
                    shell_open_reply(&call, json!({ "result": "refused", "reason": "dangerous" })),
                    "{verb} {}",
                    path.display()
                );
            }
        }
        let call = uuid();
        harness.send(shell_open_body(
            &call,
            Some(&workspace.repository),
            &working,
            "edit",
        ));
        assert_eq!(
            harness.reply(&call),
            shell_open_reply(&call, json!({ "result": "opened" }))
        );
        let steps = win32.steps();
        assert_eq!(
            steps
                .iter()
                .filter(|step| step.starts_with("ShellExecuteExW")
                    || step.starts_with("SHOpenWithDialog"))
                .count(),
            1,
            "only Edit launches: {steps:?}"
        );
        harness.requests.service_exited();
    }

    // ---- Feature 013 T038: the Save as frames `saveOpen`, `saveWrite`, and `saveClose` (contract Δ4) ----

    fn save_open_body(call: &str, operation: &str, workspace: &Workspace, place: Value) -> Value {
        let git = workspace.worktree.join(".git");
        let mut body = json!({
            "type": "saveOpen", "callId": call, "operationId": operation, "repositoryId": workspace.repository,
            "repository": { "worktreeRoot": workspace.worktree, "gitDirectory": git, "commonDirectory": git },
        });
        body.as_object_mut()
            .expect("object")
            .extend(place.as_object().expect("place").clone());
        body
    }

    /// Sends one frame and returns its reply without `callId`.
    fn save(harness: &Harness, body: Value) -> Value {
        let call = body["callId"].as_str().expect("call").to_string();
        harness.send(body);
        let mut reply = harness.reply(&call);
        reply.as_object_mut().expect("object").remove("callId");
        reply
    }

    fn save_write(
        harness: &Harness,
        operation: &str,
        item: usize,
        data: &[u8],
        end: bool,
    ) -> Value {
        save(
            harness,
            json!({ "type": "saveWrite", "callId": uuid(), "operationId": operation, "item": item, "data": encode_base64(data), "end": end }),
        )
    }

    fn save_close(harness: &Harness, operation: &str, end: &str) -> Value {
        save(
            harness,
            json!({ "type": "saveClose", "callId": uuid(), "operationId": operation, "end": end }),
        )
    }

    fn ready() -> Value {
        json!({ "type": "saveOpen", "result": "ready" })
    }

    fn written() -> Value {
        json!({ "type": "saveWrite", "result": "written" })
    }

    fn closed(result: &str, count: usize) -> Value {
        json!({ "type": "saveClose", "result": result, "count": count })
    }

    /// Contract Δ4: each frame gets exactly one reply before the next frame. The writes go below the chosen folder.
    #[test]
    fn a_save_writes_one_file_or_several_files_and_replies_to_each_frame() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let out = harness.fixture.path("out");
        std::fs::create_dir_all(&out).expect("out");
        std::fs::write(out.join("a.txt"), "old").expect("target");
        let operation = uuid();
        let body = save_open_body(
            &uuid(),
            &operation,
            &workspace,
            json!({ "target": out.join("a.txt") }),
        );
        assert_eq!(save(&harness, body), ready());
        assert_eq!(
            save_write(&harness, &operation, 0, b"hello ", false),
            written()
        );
        assert_eq!(std::fs::read(out.join("a.txt")).expect("target"), b"old");
        assert_eq!(
            save_write(&harness, &operation, 0, b"world", true),
            written()
        );
        assert_eq!(save_close(&harness, &operation, "done"), closed("saved", 1));
        assert_eq!(
            std::fs::read(out.join("a.txt")).expect("target"),
            b"hello world"
        );
        let several = harness.fixture.path("several");
        std::fs::create_dir_all(&several).expect("several");
        let operation = uuid();
        let body = save_open_body(
            &uuid(),
            &operation,
            &workspace,
            json!({ "folder": several, "items": [["a.txt"], ["sub", "b.txt"]] }),
        );
        assert_eq!(save(&harness, body), ready());
        assert_eq!(
            save_write(&harness, &operation, 0, b"", true),
            written(),
            "an empty file"
        );
        assert_eq!(save_write(&harness, &operation, 1, b"b", true), written());
        assert_eq!(save_close(&harness, &operation, "done"), closed("saved", 2));
        assert_eq!(std::fs::read(several.join("a.txt")).expect("a"), b"");
        assert_eq!(
            std::fs::read(several.join("sub").join("b.txt")).expect("b"),
            b"b"
        );
    }

    /// Contract Δ4: after a `refused` reply to `saveOpen` or `saveWrite`, `saveClose cancel` gives `removed` with the count.
    #[test]
    fn a_refusal_or_a_limit_ends_the_action_and_save_close_cancel_counts_what_it_removed() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        let body = save_open_body(
            &uuid(),
            &operation,
            &workspace,
            json!({ "target": workspace.worktree.join("a.txt") }),
        );
        assert_eq!(
            save(&harness, body),
            json!({ "type": "saveOpen", "result": "refused", "reason": "in-repository" })
        );
        assert_eq!(
            save_close(&harness, &operation, "cancel"),
            closed("removed", 0)
        );
        let out = harness.fixture.path("out");
        std::fs::create_dir_all(&out).expect("out");
        let operation = uuid();
        let body = save_open_body(
            &uuid(),
            &operation,
            &workspace,
            json!({ "folder": out, "items": [["sub", "a.txt"], ["b.txt"]] }),
        );
        assert_eq!(save(&harness, body), ready());
        assert_eq!(save_write(&harness, &operation, 0, b"a", true), written());
        assert_eq!(
            save_write(
                &harness,
                &operation,
                1,
                &vec![0; save_as::FRAME_BYTES + 1],
                false
            ),
            json!({ "type": "saveWrite", "result": "refused", "reason": "limit" })
        );
        assert_eq!(
            std::fs::read_dir(&out).expect("out").count(),
            0,
            "removed at once"
        );
        assert_eq!(
            save_close(&harness, &operation, "cancel"),
            closed("removed", 2)
        );
        std::fs::write(out.join("b.txt"), "x").expect("existing");
        let operation = uuid();
        let body = save_open_body(
            &uuid(),
            &operation,
            &workspace,
            json!({ "folder": out, "items": [["a.txt"], ["b.txt"]] }),
        );
        assert_eq!(
            save(&harness, body),
            json!({ "type": "saveOpen", "result": "refused", "reason": "exists", "paths": [encode_base64(b"b.txt")], "more": 0 })
        );
        assert_eq!(
            save_close(&harness, &operation, "cancel"),
            closed("removed", 0)
        );
        assert_eq!(std::fs::read(out.join("b.txt")).expect("kept"), b"x");
    }

    /// Plan.md D7 (T089): an existing folder that the write opens in the worktree refuses that `saveWrite` with
    /// `in-repository`. The shell removes what the action created, and `saveClose cancel` counts it.
    /// Windows refuses to rename a folder that holds a created file, so the chosen folder moves before the first write.
    #[test]
    fn a_layout_folder_in_the_worktree_at_write_time_refuses_the_write_and_removes_the_created_files()
     {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let out = harness.fixture.path("out");
        std::fs::create_dir_all(out.join("sub")).expect("sub");
        let operation = uuid();
        let body = save_open_body(
            &uuid(),
            &operation,
            &workspace,
            json!({ "folder": out, "items": [["a.txt"], ["sub", "b.txt"]] }),
        );
        assert_eq!(save(&harness, body), ready());
        let inside = workspace.worktree.join("out");
        std::fs::rename(&out, &inside).expect("the open folder moves into the worktree");
        // The kept handle of the chosen folder takes the write (plan.md D7).
        assert_eq!(save_write(&harness, &operation, 0, b"a", true), written());
        assert_eq!(
            save_write(&harness, &operation, 1, b"b", true),
            json!({ "type": "saveWrite", "result": "refused", "reason": "in-repository" })
        );
        assert_eq!(
            save_close(&harness, &operation, "cancel"),
            closed("removed", 1)
        );
        let left: Vec<String> = std::fs::read_dir(&inside)
            .expect("inside")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(left, ["sub"]);
        assert_eq!(
            std::fs::read_dir(inside.join("sub")).expect("sub").count(),
            0
        );
    }

    /// Contract Δ4: a `closeJob` of the operation and a service exit remove every file and empty folder of the action.
    #[test]
    fn close_job_and_a_service_exit_remove_what_the_action_created() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let (first, second) = (
            harness.fixture.path("first"),
            harness.fixture.path("second"),
        );
        for (folder, end) in [(&first, "closeJob"), (&second, "service exit")] {
            std::fs::create_dir_all(folder).expect("folder");
            let operation = uuid();
            let body = save_open_body(
                &uuid(),
                &operation,
                &workspace,
                json!({ "folder": folder, "items": [["sub", "a.txt"], ["b.txt"]] }),
            );
            assert_eq!(save(&harness, body), ready(), "{end}");
            assert_eq!(
                save_write(&harness, &operation, 0, b"a", true),
                written(),
                "{end}"
            );
            assert_eq!(
                save_write(&harness, &operation, 1, b"b", false),
                written(),
                "{end}"
            );
            assert!(folder.join("sub").join("a.txt").exists() && folder.join("b.txt").exists());
            if end == "closeJob" {
                harness.send(json!({ "type": "closeJob", "operationId": operation }));
            } else {
                harness.requests.service_exited();
            }
            assert!(
                eventually(WAIT, || std::fs::read_dir(folder)
                    .is_ok_and(|mut entries| entries.next().is_none())),
                "{end}: every created file and folder goes"
            );
        }
    }

    /// The field rules: a registered repository with its own folders, one action per operation, and frames after `saveOpen`.
    #[test]
    fn a_save_frame_outside_its_rules_is_refused_before_any_file_access() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let out = harness.fixture.path("out");
        std::fs::create_dir_all(&out).expect("out");
        let place = json!({ "target": out.join("a.txt") });
        let call = uuid();
        let mut unknown = save_open_body(&call, &uuid(), &workspace, place.clone());
        unknown["repositoryId"] = json!(uuid());
        harness.send(unknown);
        assert_eq!(harness.reply(&call), refused(&call, "UNKNOWN_TARGET"));
        let call = uuid();
        let mut other = save_open_body(&call, &uuid(), &workspace, place.clone());
        other["repository"]["commonDirectory"] = json!(out);
        harness.send(other);
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "another common directory"
        );
        // Contract Δ4 `items`: 2 to `SAVE_FILES_PER_ACTION` arrays of at least one name. typify drops both bounds.
        let names = |count: usize| -> Vec<Value> {
            (0..count)
                .map(|index| json!([format!("f{index}.txt")]))
                .collect()
        };
        for (items, case) in [
            (json!([[], ["a.txt"]]), "an empty item"),
            (json!(names(1_001)), "1,001 items"),
        ] {
            let call = uuid();
            harness.send(save_open_body(
                &call,
                &uuid(),
                &workspace,
                json!({ "folder": out, "items": items }),
            ));
            assert_eq!(
                harness.reply(&call),
                refused(&call, "INVALID_REQUEST"),
                "{case}"
            );
        }
        let operation = uuid();
        let call = uuid();
        harness.send(json!({ "type": "saveWrite", "callId": call, "operationId": operation, "item": 0, "data": "", "end": true }));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "no saveOpen"
        );
        assert_eq!(
            save(
                &harness,
                save_open_body(&uuid(), &operation, &workspace, place.clone())
            ),
            ready()
        );
        let call = uuid();
        harness.send(save_open_body(&call, &operation, &workspace, place));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "a second saveOpen"
        );
        // The schema permits an empty `data` only in an `end` frame.
        let call = uuid();
        harness.send(json!({ "type": "saveWrite", "callId": call, "operationId": operation, "item": 0, "data": "", "end": false }));
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "an empty frame without end"
        );
        assert_eq!(
            save_close(&harness, &operation, "cancel"),
            closed("removed", 0)
        );
        assert_eq!(std::fs::read_dir(&out).expect("out").count(), 0);
    }

    /// Contract Δ4: the cleanup removes the folder of each session whose mutex it can take, an abandoned one included.
    /// It keeps a held session, a folder with another name, and, after the hold ends, it removes that session too.
    #[test]
    fn the_revisions_cleanup_removes_a_folder_whose_mutex_it_can_take_and_keeps_a_held_one() {
        let harness = Harness::child();
        let revisions = harness.requests.config.launch_directory.join(REVISIONS);
        let (ended, abandoned, held) = (uuid(), uuid(), uuid());
        for name in [
            ended.as_str(),
            abandoned.as_str(),
            held.as_str(),
            "not-a-session",
        ] {
            let folder = revisions.join(name).join(uuid());
            std::fs::create_dir_all(&folder).expect("revision folder");
            std::fs::write(folder.join("a.txt"), "v").expect("revision copy");
        }
        // A thread that ends while it owns a mutex abandons it, as a shell process that ended does.
        let name = revisions_mutex(&abandoned);
        std::thread::spawn(move || {
            crate::settings::take_mutex(&name)
                .expect("take")
                .expect("free");
        })
        .join()
        .expect("abandoning thread");
        harness.requests.set_session(&held);
        harness.requests.remove_ended_revisions();
        assert!(!revisions.join(&ended).exists(), "an ended session");
        assert!(!revisions.join(&abandoned).exists(), "an abandoned mutex");
        assert!(revisions.join(&held).exists(), "a held session");
        assert!(revisions.join("not-a-session").exists(), "another name");
        harness.requests.service_exited();
        let until = Instant::now() + Duration::from_secs(5);
        while revisions.join(&held).exists() && Instant::now() < until {
            harness.requests.remove_ended_revisions();
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            !revisions.join(&held).exists(),
            "the hold ended with the service"
        );
    }

    fn file_move_body(
        call: &str,
        operation: &str,
        repository: &str,
        from: &Path,
        to: &Path,
        identity: &(String, String),
    ) -> Value {
        json!({
            "type": "fileMove", "callId": call, "operationId": operation, "repositoryId": repository,
            "from": from, "to": to, "identity": { "volumeSerial": identity.0, "fileId": identity.1 },
        })
    }

    fn file_move_reply(call: &str, fields: Value) -> Value {
        let mut reply = json!({ "type": "fileMove", "callId": call });
        reply
            .as_object_mut()
            .expect("object")
            .extend(fields.as_object().expect("fields").clone());
        reply
    }

    /// Plan.md D8 step 4: under a `rename-file` marker, the shell moves the checked handle and never replaces a target.
    #[test]
    fn a_file_move_under_rename_file_moves_the_checked_file_without_replace() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let root = &workspace.worktree;
        std::fs::create_dir(root.join("sub")).expect("sub");
        std::fs::write(root.join("a.txt"), b"a").expect("a.txt");
        std::fs::write(root.join("b.txt"), b"b").expect("b.txt");
        let (a, b) = (
            read_identity(&root.join("a.txt")).expect("a").hex(),
            read_identity(&root.join("b.txt")).expect("b").hex(),
        );
        let operation = uuid();
        harness.started_as(&operation, Mutation::RenameFile, &workspace);
        let send = |from: &str, to: &str, identity: &(String, String)| {
            let call = uuid();
            harness.send(file_move_body(
                &call,
                &operation,
                &workspace.repository,
                &root.join(from),
                &root.join(to),
                identity,
            ));
            (call.clone(), harness.reply(&call))
        };
        let refusal = |reason: &str| json!({ "result": "refused", "reason": reason });
        for (from, to, identity, fields) in [
            ("a.txt", "b.txt", &a, refusal("target-exists")),
            ("a.txt", "sub", &a, refusal("target-exists")),
            ("a.txt", "A.txt", &a, refusal("case-only")),
            ("a.txt", "c.txt", &b, refusal("identity")),
            ("absent.txt", "c.txt", &a, refusal("identity")),
            (
                "a.txt",
                r"missing\c.txt",
                &a,
                json!({ "result": "failed", "hresult": 0x8007_0002u32 }),
            ),
        ] {
            let (call, reply) = send(from, to, identity);
            assert_eq!(reply, file_move_reply(&call, fields), "{from} to {to}");
        }
        assert_eq!(std::fs::read(root.join("a.txt")).expect("a.txt"), b"a");
        assert_eq!(std::fs::read(root.join("b.txt")).expect("b.txt"), b"b");
        assert_eq!(read_identity(&root.join("b.txt")).expect("b").hex(), b);
        assert!(!root.join("c.txt").exists());
        let (call, reply) = send("a.txt", r"sub\c.txt", &a);
        assert_eq!(reply, file_move_reply(&call, json!({ "result": "moved" })));
        assert!(!root.join("a.txt").exists());
        assert_eq!(
            read_identity(&root.join("sub").join("c.txt"))
                .expect("moved")
                .hex(),
            a
        );
    }

    /// Contract Δ4 `fileMove`: only a `rename-file` marker, a Windows repository, and two paths below the worktree root
    /// outside the Git folder pass. Each refusal moves nothing.
    #[test]
    fn a_file_move_refuses_another_marker_a_wsl_root_and_a_path_outside_the_worktree_or_in_the_git_folder()
     {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let root = &workspace.worktree;
        std::fs::write(root.join("a.txt"), b"a").expect("a.txt");
        std::fs::write(root.join(".git").join("x"), b"x").expect(".git/x");
        let outside = harness.fixture.path("outside.txt");
        let a = read_identity(&root.join("a.txt")).expect("a").hex();
        let send = |operation: &str, repository: &str, from: &Path, to: &Path| {
            let call = uuid();
            harness.send(file_move_body(&call, operation, repository, from, to, &a));
            (call.clone(), harness.reply(&call))
        };
        let (from, to) = (root.join("a.txt"), root.join("c.txt"));
        let (call, reply) = send(&uuid(), &workspace.repository, &from, &to);
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "no marker");
        for mutation in [
            Mutation::StopTracking,
            Mutation::RevertFiles,
            Mutation::Commit,
        ] {
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let (call, reply) = send(&operation, &workspace.repository, &from, &to);
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{mutation:?}");
        }
        let operation = uuid();
        harness.started_as(&operation, Mutation::RenameFile, &workspace);
        let (call, reply) = send(&operation, &uuid(), &from, &to);
        assert_eq!(
            reply,
            refused(&call, "UNKNOWN_TARGET"),
            "an unbound repository"
        );
        let wsl_root = r"\\wsl.localhost\Arbareto-No-Distro\home\u\repo";
        let wsl_git = format!(r"{wsl_root}\.git");
        let wsl_roots = register_roots(&harness, [wsl_root, &wsl_git, &wsl_git]);
        let (call, reply) = send(&operation, &wsl_roots.repository, &from, &to);
        assert_eq!(
            reply,
            refused(&call, "INVALID_REQUEST"),
            "a Windows Git with WSL roots"
        );
        for (from, to, case) in [
            (outside.clone(), to.clone(), "a source outside"),
            (from.clone(), outside.clone(), "a target outside"),
            (
                from.clone(),
                root.join(".git").join("y"),
                "a target in .git",
            ),
            (
                from.clone(),
                root.join(".GIT").join("y"),
                "a target in .GIT",
            ),
            (root.join(".git").join("x"), to.clone(), "a source in .git"),
            (from.clone(), PathBuf::from("c.txt"), "a relative target"),
            (from.clone(), root.clone(), "the worktree root"),
        ] {
            let (call, reply) = send(&operation, &workspace.repository, &from, &to);
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{case}");
        }
        let inactive = uuid();
        harness.started_as(&inactive, Mutation::RenameFile, &workspace);
        harness.send(json!({ "type": "closeJob", "operationId": inactive }));
        let (call, reply) = send(&inactive, &workspace.repository, &from, &to);
        assert_eq!(
            reply,
            refused(&call, "UNKNOWN_TARGET"),
            "an inactive operation"
        );
        assert_eq!(std::fs::read(root.join("a.txt")).expect("a.txt"), b"a");
        assert!(!root.join("c.txt").exists() && !root.join(".git").join("y").exists());
    }

    /// Feature 013 plan.md D13: a WSL Git runs the `move` mode with the bound inode and size, and each record maps to
    /// its reply. A broken record leaves the outcome unknown. A request that breaks a field rule starts no process.
    #[test]
    fn a_wsl_file_move_runs_the_move_script_and_maps_each_record() {
        let wsl = wsl_harness(true);
        let (_git, repository) = wsl_repository(&wsl);
        let operation = uuid();
        wsl.harness.requests.tag(
            &operation,
            Mutation::RenameFile,
            PhysicalIdentity::Wsl(wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4242".to_string(),
            }),
        );
        let identity =
            json!({ "distroGuid": WSL_GUID, "fileSystemId": "fedc9aa3bd65bc57", "inode": "77" });
        let send = |to: &str, identity: &Value, size: Option<u64>| {
            let call = uuid();
            let mut body = json!({
                "type": "fileMove", "callId": call, "operationId": operation, "repositoryId": repository,
                "from": format!(r"{WSL_PATH}\sub\a.txt"), "to": format!(r"{WSL_PATH}\{to}"), "identity": identity,
            });
            if let Some(size) = size {
                body["size"] = json!(size);
            }
            wsl.harness.send(body);
            (call.clone(), wsl.harness.reply(&call))
        };
        for (stdout, fields) in [
            (&b"Smoved\0"[..], json!({ "result": "moved" })),
            (b"Sboth-names\0", json!({ "result": "both-names" })),
            (
                b"Srefused\0target-exists\0",
                json!({ "result": "refused", "reason": "target-exists" }),
            ),
            (
                b"Srefused\0identity\0",
                json!({ "result": "refused", "reason": "identity" }),
            ),
            (
                b"Serror\0access-denied\0",
                json!({ "result": "error", "code": "access-denied" }),
            ),
        ] {
            wsl.host.push(0, stdout);
            let (call, reply) = send("b.txt", &identity, Some(5));
            assert_eq!(reply, file_move_reply(&call, fields.clone()), "{fields}");
        }
        let probe = wsl.host.commands().last().expect("move").clone();
        assert_eq!(
            stdin_of(&probe),
            b"77\x005\x002\x00sub\x00a.txt\x001\x00b.txt\x00"
        );
        assert!(probe.arguments.iter().any(|a| a == "move"));
        wsl.host.push(0, b"Smoved");
        let (call, reply) = send("b.txt", &identity, Some(5));
        assert_eq!(reply, refused(&call, "UNKNOWN_TARGET"), "a broken record");
        let count = wsl.host.commands().len();
        let windows = json!({ "volumeSerial": "0".repeat(16), "fileId": "0".repeat(32) });
        let other = json!({ "distroGuid": "{8f51b15e-5f05-4b6d-8d78-5765530f558a}", "fileSystemId": "fedc9aa3bd65bc57", "inode": "77" });
        for (to, identity, size) in [
            ("b.txt", &windows, None),
            ("b.txt", &identity, None),
            ("b.txt", &other, Some(5)),
            (r".git\x", &identity, Some(5)),
        ] {
            let (call, reply) = send(to, identity, size);
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{to} {identity}");
        }
        assert_eq!(
            wsl.host.commands().len(),
            count,
            "no process for a refused field"
        );
    }

    // ---- Feature 022 T013: `keyFiles` (contract Δ5, research.md R7) ----

    /// The shell key file entries behind an injected writer. `fail` makes the write fail, and the entries then stay.
    struct KeyFiles {
        entries: Arc<Mutex<crate::settings::SyncSettings>>,
        fail: Arc<AtomicBool>,
        writes: Arc<AtomicUsize>,
    }

    fn key_files(harness: &Harness, entries: Vec<crate::settings::KeyFile>) -> KeyFiles {
        let files = KeyFiles {
            entries: Arc::new(Mutex::new(crate::settings::SyncSettings {
                remote_key_files: entries,
                ..crate::settings::SyncSettings::default()
            })),
            fail: Arc::new(AtomicBool::new(false)),
            writes: Arc::new(AtomicUsize::new(0)),
        };
        let (entries, fail, writes) = (
            Arc::clone(&files.entries),
            Arc::clone(&files.fail),
            Arc::clone(&files.writes),
        );
        harness
            .requests
            .set_key_files_write(Box::new(move |keys, remote, to| {
                writes.fetch_add(1, Ordering::SeqCst);
                let mut next = entries.lock().expect("entries").clone();
                let count = crate::settings::move_key_files(&mut next, keys, remote, to);
                if fail.load(Ordering::SeqCst) {
                    return None;
                }
                *entries.lock().expect("entries") = next;
                Some(count)
            }));
        files
    }

    fn key_entry(n: u8, remote: &str) -> crate::settings::KeyFile {
        crate::settings::KeyFile {
            worktree_key: format!("{n:064x}"),
            remote: remote.to_string(),
            path: PathBuf::from(format!(r"C:\keys\{n}-{remote}.ppk").replace('/', "-")),
        }
    }

    fn key_files_body(
        call: &str,
        operation: &str,
        repository: &str,
        keys: &[u8],
        remote: &str,
        to: Option<&str>,
    ) -> Value {
        let keys: Vec<String> = keys.iter().map(|n| format!("{n:064x}")).collect();
        json!({
            "type": "keyFiles", "callId": call, "operationId": operation, "repositoryId": repository,
            "worktreeKeys": keys, "remote": remote, "to": to,
        })
    }

    /// Contract Δ5: under a `remote-change` marker, a rename moves the entries of the listed keys and replaces their `to` entries.
    /// A remove deletes them. A failed write replies `failed` and keeps every entry.
    #[test]
    fn key_files_under_remote_change_move_or_delete_the_listed_entries_and_a_failed_write_keeps_them()
     {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let files = key_files(
            &harness,
            vec![
                key_entry(1, "a/b"),
                key_entry(1, "a"),
                key_entry(2, "a"),
                key_entry(3, "a"),
            ],
        );
        let operation = uuid();
        harness.started_as(&operation, Mutation::ChangeRemote, &workspace);
        let send = |keys: &[u8], remote: &str, to: Option<&str>| {
            let call = uuid();
            harness.send(key_files_body(
                &call,
                &operation,
                &workspace.repository,
                keys,
                remote,
                to,
            ));
            (call.clone(), harness.reply(&call))
        };
        let entries = || {
            files
                .entries
                .lock()
                .expect("entries")
                .remote_key_files
                .clone()
        };
        let saved = |call: &str, count: u32| json!({ "type": "keyFiles", "callId": call, "result": "saved", "count": count });
        files.fail.store(true, Ordering::SeqCst);
        let (call, reply) = send(&[1, 2], "a", Some("a/b"));
        assert_eq!(
            reply,
            json!({ "type": "keyFiles", "callId": call, "result": "failed" })
        );
        assert_eq!(
            entries(),
            [
                key_entry(1, "a/b"),
                key_entry(1, "a"),
                key_entry(2, "a"),
                key_entry(3, "a")
            ],
            "a failed write keeps every entry"
        );
        files.fail.store(false, Ordering::SeqCst);
        let (call, reply) = send(&[1, 2], "a", Some("a/b"));
        assert_eq!(reply, saved(&call, 2));
        let moved = |n: u8| crate::settings::KeyFile {
            remote: "a/b".to_string(),
            ..key_entry(n, "a")
        };
        assert_eq!(entries(), [moved(1), moved(2), key_entry(3, "a")]);
        let (call, reply) = send(&[1, 3, 4], "a/b", None);
        assert_eq!(reply, saved(&call, 1), "only the listed key and remote");
        assert_eq!(entries(), [moved(2), key_entry(3, "a")]);
        let (call, reply) = send(&[4], "a", None);
        assert_eq!(reply, saved(&call, 0));
        assert_eq!(files.writes.load(Ordering::SeqCst), 4);
    }

    /// Contract Δ5: without the settings writer the shell writes nothing, so the reply is `failed`.
    #[test]
    fn key_files_without_a_settings_writer_reply_failed() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let operation = uuid();
        harness.started_as(&operation, Mutation::ChangeRemote, &workspace);
        let call = uuid();
        harness.send(key_files_body(
            &call,
            &operation,
            &workspace.repository,
            &[1],
            "a",
            None,
        ));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "keyFiles", "callId": call, "result": "failed" })
        );
    }

    /// Contract Δ5: only a `remote-change` marker, a Windows Git, and no WSL root pass, and the field rules hold.
    /// Each refusal writes nothing.
    #[test]
    fn key_files_refuse_another_marker_a_wsl_repository_an_inactive_operation_and_a_broken_field() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let files = key_files(&harness, vec![key_entry(1, "a")]);
        let send =
            |operation: &str, repository: &str, keys: &[u8], remote: &str, to: Option<&str>| {
                let call = uuid();
                harness.send(key_files_body(
                    &call, operation, repository, keys, remote, to,
                ));
                (call.clone(), harness.reply(&call))
            };
        let repository = workspace.repository.as_str();
        let (call, reply) = send(&uuid(), repository, &[1], "a", None);
        assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "no marker");
        for mutation in [
            Mutation::PruneBranches,
            Mutation::RenameFile,
            Mutation::Commit,
        ] {
            let operation = uuid();
            harness.started_as(&operation, mutation, &workspace);
            let (call, reply) = send(&operation, repository, &[1], "a", None);
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{mutation:?}");
        }
        let operation = uuid();
        harness.started_as(&operation, Mutation::ChangeRemote, &workspace);
        let (call, reply) = send(&operation, &uuid(), &[1], "a", None);
        assert_eq!(
            reply,
            refused(&call, "UNKNOWN_TARGET"),
            "an unbound repository"
        );
        let wsl_root = r"\\wsl.localhost\Arbareto-No-Distro\home\u\repo";
        let wsl_git = format!(r"{wsl_root}\.git");
        let wsl_roots = register_roots(&harness, [wsl_root, &wsl_git, &wsl_git]);
        let (call, reply) = send(&operation, &wsl_roots.repository, &[1], "a", None);
        assert_eq!(
            reply,
            refused(&call, "INVALID_REQUEST"),
            "a Windows Git with WSL roots"
        );
        for (keys, remote, to, case) in [
            (&[][..], "a", None, "no key"),
            (&[1][..], "", None, "an empty remote"),
            (&[1][..], "a", Some(""), "an empty new name"),
            (&[1][..], "a\0b", None, "a NUL in the remote"),
            (&[1][..], "a", Some("b\0c"), "a NUL in the new name"),
        ] {
            let (call, reply) = send(&operation, repository, keys, remote, to);
            assert_eq!(reply, refused(&call, "INVALID_REQUEST"), "{case}");
        }
        let call = uuid();
        let mut body = key_files_body(&call, &operation, repository, &[1], "a", None);
        body["worktreeKeys"] = json!(
            (0..=schema::KEY_FILES_WORKTREES)
                .map(|n| format!("{n:064x}"))
                .collect::<Vec<_>>()
        );
        harness.send(body);
        assert_eq!(
            harness.reply(&call),
            refused(&call, "INVALID_REQUEST"),
            "1,001 keys"
        );
        let inactive = uuid();
        harness.started_as(&inactive, Mutation::ChangeRemote, &workspace);
        harness.send(json!({ "type": "closeJob", "operationId": inactive }));
        let (call, reply) = send(&inactive, repository, &[1], "a", None);
        assert_eq!(
            reply,
            refused(&call, "UNKNOWN_TARGET"),
            "an inactive operation"
        );
        assert_eq!(files.writes.load(Ordering::SeqCst), 0, "no refusal writes");
        assert_eq!(
            files.entries.lock().expect("entries").remote_key_files,
            [key_entry(1, "a")]
        );
    }

    /// Contract Δ5: a WSL Git never has key file entries, so the shell refuses the frame.
    #[test]
    fn key_files_refuse_a_wsl_git() {
        let wsl = wsl_harness(true);
        let (_git, repository) = wsl_repository(&wsl);
        let files = key_files(&wsl.harness, vec![key_entry(1, "a")]);
        let operation = uuid();
        wsl.harness.requests.tag(
            &operation,
            Mutation::ChangeRemote,
            PhysicalIdentity::Wsl(wsl::WslIdentity {
                guid: WSL_GUID.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "4242".to_string(),
            }),
        );
        let call = uuid();
        wsl.harness.send(key_files_body(
            &call,
            &operation,
            &repository,
            &[1],
            "a",
            None,
        ));
        assert_eq!(wsl.harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        assert_eq!(files.writes.load(Ordering::SeqCst), 0);
    }

    /// Feature 013 analyze M3: a WSL `shellOpen` walks through the distro as reveal does, and only a file reaches the
    /// launch, with its UNC path.
    #[test]
    fn a_wsl_shell_open_walks_through_the_distro_and_launches_only_a_file() {
        let wsl = wsl_harness(true);
        let (_git, repository) = wsl_repository(&wsl);
        let answer = Arc::new(Mutex::new(Launched::Opened));
        let launches = record_launches(&wsl.harness, &answer);
        let path = PathBuf::from(format!(r"{WSL_PATH}\src\a.ts"));
        let open = |stdout: &[u8]| {
            wsl.host.push(0, stdout);
            let call = uuid();
            wsl.harness
                .send(shell_open_body(&call, Some(&repository), &path, "open"));
            (call.clone(), wsl.harness.reply(&call))
        };
        let (call, reply) = open(b"Sfile\x001\x001000000000\x000\x000\x00none\0");
        assert_eq!(
            reply,
            shell_open_reply(&call, json!({ "result": "opened" }))
        );
        let probe = wsl.host.commands().last().expect("Perl probe").clone();
        assert_eq!(stdin_of(&probe), b"0\x002\x00src\x00a.ts\x00");
        let refusal = |reason: &str| json!({ "result": "refused", "reason": reason });
        for (stdout, fields) in [
            (&b"Sabsent\0"[..], json!({ "result": "absent" })),
            (b"Sdirectory\x000\0", refusal("folder")),
            (b"Slink\x002\x001\x00x", refusal("link")),
            (b"Slink\x001\x001\x00x", refusal("path")),
            (b"Sother\0", refusal("path")),
        ] {
            let (call, reply) = open(stdout);
            assert_eq!(reply, shell_open_reply(&call, fields.clone()), "{fields}");
        }
        assert_eq!(
            *launches.lock().expect("launches"),
            vec![(path.clone(), frame::ShellOpenVerb::Open)]
        );
    }

    /// Plan.md D13 (T072): a WSL repository takes the distro rule in `save_open`. A Windows folder lies outside it, so
    /// the shell opens no repository folder over the share and starts no distro process.
    #[test]
    fn a_wsl_save_into_a_windows_folder_is_ready_without_a_distro_process() {
        let wsl = wsl_harness(true);
        let (_git, repository) = wsl_repository(&wsl);
        let count = wsl.host.commands().len();
        let out = wsl.harness.fixture.path("wsl-save-out");
        std::fs::create_dir_all(&out).expect("out");
        let (operation, git) = (uuid(), format!(r"{WSL_PATH}\.git"));
        let open = json!({
            "type": "saveOpen", "callId": uuid(), "operationId": operation, "repositoryId": repository,
            "repository": { "worktreeRoot": WSL_PATH, "gitDirectory": git, "commonDirectory": git },
            "target": out.join("a.txt"),
        });
        assert_eq!(
            save(&wsl.harness, open),
            json!({ "type": "saveOpen", "result": "ready" })
        );
        assert_eq!(wsl.host.commands().len(), count, "no distro process");
        let close = json!({ "type": "saveClose", "callId": uuid(), "operationId": operation, "end": "cancel" });
        assert_eq!(
            save(&wsl.harness, close),
            json!({ "type": "saveClose", "result": "removed", "count": 0 })
        );
    }

    /// T093: a `cancel` or `closeJob` sets the stop of the action. A walk that ends stopped sends no `saveOpen` reply
    /// (001 §6 "Walks"), and a later `saveClose cancel` gives `removed` 0.
    #[test]
    fn a_stopped_save_open_sends_no_reply_and_save_close_cancel_removes_nothing() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let out = harness.fixture.path("stopped-save-out");
        std::fs::create_dir_all(out.join("sub")).expect("out");
        let git = workspace.worktree.join(".git");
        let repository = [workspace.worktree.clone(), git.clone(), git];
        let place = save_as::Place::Many(vec![
            vec!["sub".to_string(), "a.txt".to_string()],
            vec!["b.txt".to_string()],
        ]);
        let (open, close) = (uuid(), uuid());
        let (steps, received) = mpsc::channel();
        steps
            .send(SaveStep::Close {
                call_id: close.clone(),
                done: false,
            })
            .expect("queued");
        let generation = harness.requests.current();
        harness.requests.save_worker(
            generation,
            &open,
            &uuid(),
            &out,
            place,
            &repository,
            None,
            &received,
            &AtomicBool::new(true),
        );
        let mut reply = harness.reply(&close);
        reply.as_object_mut().expect("object").remove("callId");
        assert_eq!(reply, closed("removed", 0));
        assert!(
            harness.replies_for(&open).is_empty(),
            "a stopped saveOpen gets no reply"
        );
    }

    /// Feature 013 plan.md D4: `policy_fits` admits `difftool` for a registered run and refuses it for a bootstrap run.
    #[test]
    fn the_difftool_policy_fits_a_registered_run_and_no_bootstrap_run() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo");
        let call = uuid();
        harness.send(run_body(
            &call,
            &uuid(),
            &workspace,
            &["sleep", "10"],
            "difftool",
            ceiling(30_000),
        ));
        assert_eq!(harness.exit(&call, WAIT).expect("exit").1["exitCode"], 0);
        let probe = |call: &str| {
            let bootstrap = harness
                .contexts
                .create(ContextKind::GitProbe, &test_exe(), Instant::now())
                .expect("context");
            json!({
                "type": "run", "callId": call, "operationId": uuid(), "contextKind": "gitProbe", "bootstrapId": bootstrap,
                "arguments": ["version"], "environmentPolicy": "probe", "limits": { "deadlineMs": 30_000 },
            })
        };
        let cases: Vec<(&str, Edit)> = vec![(
            "probe with the difftool policy",
            set("environmentPolicy", json!("difftool")),
        )];
        expect_refusals(&harness, probe, cases, "INVALID_REQUEST");
    }

    /// Feature 013 spec FR-019: the close prompt counts each `difftool` process from its start to its exit. Other runs do not count.
    #[test]
    fn a_difftool_run_counts_as_an_open_diff_tool_until_its_process_exits() {
        let harness = Harness::child();
        let running = Arc::new(crate::close::Running::default());
        harness.requests.set_running(Arc::clone(&running));
        let workspace = harness.child_workspace("repo");
        let (tool, read) = (uuid(), uuid());
        let operations = [uuid(), uuid()];
        harness.send(run_body(
            &tool,
            &operations[0],
            &workspace,
            &["sleep", "60000"],
            "difftool",
            ceiling(120_000),
        ));
        harness.send(run_body(
            &read,
            &operations[1],
            &workspace,
            &["sleep", "60000"],
            "read",
            json!({ "deadlineMs": 120_000 }),
        ));
        assert!(eventually(WAIT, || running.tools() == 1), "one diff tool");
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(running.tools(), 1, "the read run does not count");
        for operation in &operations {
            harness.send(json!({ "type": "closeJob", "operationId": operation }));
        }
        assert!(harness.exit(&tool, WAIT).is_some(), "the tool exits");
        assert!(harness.exit(&read, WAIT).is_some(), "the read exits");
        assert_eq!(running.tools(), 0, "the exit ends the count");
    }

    type ToolStarts = Arc<Mutex<Vec<(TerminalChoice, PathBuf, terminal::Target)>>>;

    /// Records each terminal start, and answers `outcome`.
    fn record_tool_terminals(harness: &Harness, outcome: terminal::Outcome) -> ToolStarts {
        let starts: ToolStarts = Arc::default();
        let record = Arc::clone(&starts);
        harness
            .requests
            .set_terminal_open(Box::new(move |choice, folder, target| {
                let start = (choice, folder.to_path_buf(), target.clone());
                record.lock().expect("starts").push(start);
                outcome.clone()
            }));
        starts
    }

    /// Feature 018 contract Δ2 and T027: `openTerminal` starts the stored choice in a registered worktree root.
    /// Another folder, a WSL form, a program name, or a `gitRoot` starts nothing.
    #[test]
    fn an_open_terminal_request_starts_the_stored_choice_in_a_registered_folder() {
        println!("ORIGIN {}", env!("CARGO_MANIFEST_DIR"));
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo; ї");
        let root = test_exe().ancestors().nth(2).expect("a root").to_path_buf();
        let starts = record_tool_terminals(
            &harness,
            terminal::Outcome::ProgramMissing {
                program: "wt.exe",
                searched: None,
            },
        );
        harness
            .requests
            .set_terminal_choice(Box::new(|| TerminalChoice::GitBash));
        let call = uuid();
        harness.send(json!({ "type": "openTerminal", "callId": call, "folder": workspace.worktree, "kind": "windows" }));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "openTerminal", "callId": call, "result": "programMissing", "program": "wt.exe", "searched": null })
        );
        for (fields, code) in [
            (
                json!({ "folder": workspace.worktree.join("src"), "kind": "windows" }),
                "UNKNOWN_TARGET",
            ),
            (
                json!({ "folder": workspace.worktree, "kind": "windows", "gitRoot": root }),
                "INVALID_REQUEST",
            ),
            (
                json!({ "folder": workspace.worktree, "kind": "wsl", "distro": "Ubuntu", "linuxPath": "/a" }),
                "UNKNOWN_TARGET",
            ),
            (
                json!({ "folder": workspace.worktree, "kind": "windows", "program": "cmd.exe" }),
                "INVALID_REQUEST",
            ),
            (
                json!({ "folder": "repo", "kind": "windows" }),
                "INVALID_REQUEST",
            ),
        ] {
            let (call, mut body) = (uuid(), fields);
            body["type"] = json!("openTerminal");
            body["callId"] = json!(call);
            harness.send(body);
            assert_eq!(harness.reply(&call), refused(&call, code));
        }
        assert_eq!(
            *starts.lock().expect("starts"),
            [(
                TerminalChoice::GitBash,
                workspace.worktree,
                terminal::Target::Windows { git_root: root }
            )]
        );
    }

    #[test]
    fn a_git_file_in_a_drive_root_has_the_drive_as_its_root() {
        for (file, root) in [
            (r"C:\Git\cmd\git.exe", r"C:\Git"),
            (r"C:\bin\git.exe", r"C:\"),
            (r"C:\git.exe", r"C:\"),
        ] {
            assert_eq!(installation_root(Path::new(file)), Path::new(root));
        }
    }

    /// Research R2: the root is two levels above the selected Git file, also when the registered program is another file.
    #[test]
    fn an_open_terminal_request_takes_the_git_root_of_the_selected_file() {
        for confirm in [true, false] {
            let harness = Harness::child();
            let selected = git_copy(&harness, "Git\\cmd");
            let resolved = git_copy(&harness, "Git\\ucrt64\\libexec\\git-core");
            harness
                .requests
                .set_git_confirmation(Box::new(|_, _, _| Registered::Approved));
            let now = Instant::now();
            let context = match confirm {
                true => harness
                    .contexts
                    .create(ContextKind::GitProbe, &selected, now),
                false => harness.contexts.create_startup(&selected, now),
            }
            .expect("context");
            let (operation, call, git) = (uuid(), uuid(), uuid());
            harness.send(json!({ "type": "resolveGit", "callId": call, "operationId": operation, "bootstrapId": context, "executablePath": resolved }));
            let moved = harness.reply(&call)["bootstrapId"].clone();
            let call = uuid();
            harness.send(json!({ "type": "register", "callId": call, "operationId": operation, "bootstrapId": moved, "gitInstallationId": git, "version": "2.56.0.windows.1", "digest": DIGEST, "confirm": confirm }));
            assert_eq!(harness.reply(&call)["result"], "approved");
            let worktree = harness.fixture.path("repo");
            std::fs::create_dir_all(worktree.join(".git")).expect("worktree");
            harness.register_repository(&git, &worktree);
            let starts = record_tool_terminals(&harness, terminal::Outcome::Started);
            let call = uuid();
            harness.send(json!({ "type": "openTerminal", "callId": call, "folder": worktree, "kind": "windows" }));
            assert_eq!(harness.reply(&call)["result"], "started");
            assert_eq!(
                starts.lock().expect("starts")[0].2,
                terminal::Target::Windows {
                    git_root: harness.fixture.path("Git")
                }
            );
        }
    }

    /// Feature 018 contract Δ2: the distro and the Linux path must be the ones of the registration.
    #[test]
    fn an_open_terminal_request_of_a_wsl_repository_names_its_distro_and_linux_path() {
        let wsl = wsl_harness(true);
        wsl_repository(&wsl);
        let starts = record_tool_terminals(&wsl.harness, terminal::Outcome::Started);
        let distro = "Ubuntu-24.04";
        let linux = wsl::linux_path(Path::new(WSL_PATH), distro).expect("a Linux path");
        let send = |distro: &str, linux: &str| {
            let call = uuid();
            wsl.harness.send(json!({ "type": "openTerminal", "callId": call, "folder": WSL_PATH, "kind": "wsl", "distro": distro, "linuxPath": linux }));
            (wsl.harness.reply(&call), call)
        };
        for (distro, path) in [("Other", linux.as_str()), (distro, "/etc")] {
            let (reply, call) = send(distro, path);
            assert_eq!(reply, refused(&call, "UNKNOWN_TARGET"));
        }
        let (reply, call) = send(distro, &linux);
        assert_eq!(
            reply,
            json!({ "type": "openTerminal", "callId": call, "result": "started" })
        );
        let mixed = WSL_PATH.replace('\\', "/");
        let known = wsl
            .harness
            .requests
            .state()
            .git_of(Path::new(&mixed))
            .is_some();
        assert!(known, "the separator is no part of the folder identity");
        assert_eq!(
            *starts.lock().expect("starts"),
            [(
                TerminalChoice::WindowsTerminal,
                PathBuf::from(WSL_PATH),
                terminal::Target::Wsl {
                    distro: distro.to_string(),
                    linux_path: linux
                }
            )]
        );
    }

    /// Feature 018 contract Δ2 and T028: `openFolder` opens only a registered worktree root.
    #[test]
    fn an_open_folder_request_opens_only_a_registered_folder() {
        let harness = Harness::child();
        let workspace = harness.child_workspace("repo; ї");
        let opened: Shown = Arc::default();
        let record = Arc::clone(&opened);
        harness
            .requests
            .set_folder_open(Box::new(move |folder: &Path| {
                record.lock().expect("folders").push(folder.to_path_buf());
                folder_open::Opened::Failed(5)
            }));
        let call = uuid();
        harness.send(json!({ "type": "openFolder", "callId": call, "folder": workspace.worktree }));
        assert_eq!(
            harness.reply(&call),
            json!({ "type": "openFolder", "callId": call, "result": "startFailed", "code": 5 })
        );
        // Git registers `C:/…` and the service sends `C:\…`. The separator is no part of the folder identity.
        let call = uuid();
        let mixed = workspace.worktree.to_string_lossy().replace('\\', "/");
        harness.send(json!({ "type": "openFolder", "callId": call, "folder": mixed }));
        assert_eq!(harness.reply(&call)["result"], "startFailed");
        let call = uuid();
        harness.send(json!({ "type": "openFolder", "callId": call, "folder": harness.fixture.path("other") }));
        assert_eq!(harness.reply(&call), refused(&call, "UNKNOWN_TARGET"));
        assert_eq!(
            *opened.lock().expect("folders"),
            [workspace.worktree.clone(), workspace.worktree]
        );
    }

    /// Feature 027 contract Δ3: `networkFacts` replies with the facts of the read for the bound main window.
    /// A field outside the schema gets `INVALID_REQUEST` and no read.
    #[test]
    fn a_network_facts_request_gets_the_reply_group_of_the_facts() {
        println!("ORIGIN {}", env!("CARGO_MANIFEST_DIR"));
        let harness = Harness::child();
        let injected = Arc::new(Mutex::new(network::Facts::Failed));
        let owners: Arc<Mutex<Vec<Option<isize>>>> = Arc::default();
        let (read, seen) = (Arc::clone(&injected), Arc::clone(&owners));
        let hwnd: isize = 7;
        harness
            .requests
            .set_owner_window(Box::new(move || Some(hwnd)));
        harness.requests.set_network_read(Box::new(move |owner| {
            seen.lock().expect("owners").push(owner);
            *read.lock().expect("facts")
        }));
        let result = network::Facts::Result {
            profile: true,
            cost_type: network::CostType::Fixed,
            roaming: true,
            over_data_limit: false,
            background_restricted: true,
            visible: true,
            minimized: false,
        };
        for (facts, fields) in [
            (
                result,
                json!({ "profile": true, "costType": "fixed", "roaming": true, "overDataLimit": false, "backgroundRestricted": true, "visible": true, "minimized": false }),
            ),
            (network::Facts::Unsupported, json!({ "unsupported": true })),
            (network::Facts::Failed, json!({ "failed": true })),
        ] {
            *injected.lock().expect("facts") = facts;
            let call = uuid();
            harness.send(json!({ "type": "networkFacts", "callId": call }));
            let mut expected = fields;
            expected["type"] = json!("networkFacts");
            expected["callId"] = json!(call);
            assert_eq!(harness.reply(&call), expected);
        }
        let call = uuid();
        harness.send(json!({ "type": "networkFacts", "callId": call, "repositoryId": uuid() }));
        assert_eq!(harness.reply(&call), refused(&call, "INVALID_REQUEST"));
        assert_eq!(*owners.lock().expect("owners"), vec![Some(hwnd); 3]);
    }
}
