// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

use std::collections::VecDeque;
use std::ffi::OsString;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, Weak, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde_json::{Map, Value, json};
use tauri::{AppHandle, Emitter, Manager};

use crate::bootstrap::{ContextKind, Contexts, PhysicalIdentity};
use crate::close::{self, Decision, Mutation, Owner, Running};
use crate::dialogs::{self, Chosen, Dialogs, Native, Proposal, Registered, WslProposal};
use crate::env_sanitize::sanitize;
use crate::file_facts::{is_component, is_wsl_path};
use crate::framing::{FrameError, read_frame, write_frame};
use crate::ipc::{
    Ended, FrameSink, Ipc, MAIN_WINDOW, NativeFirst, Prepared, ToRenderer, renderer_frame,
};
use crate::jobs::{Job, Supervisor};
use crate::lifecycle::{self, Action, Event, Host};
use crate::links::{self, Launcher};
use crate::network::{self, NETWORK_FACTS};
use crate::process_requests::{
    CHUNK_BYTES, Config, ConfirmedGit, Owned, ProcessRequests, ReplySink, WALK_DEADLINE_MS,
    decode_strict, is_identifier, native_path, path, wait,
};
use crate::putty;
use crate::release_link;
use crate::schema::mutation_reply::RefusedCode as MutationCode;
use crate::schema::mutation_request::MutationRequest;
use crate::schema::trust_reply::ConfirmRunReplyResult;
use crate::schema::{self, reply, trust_request::TrustRequest};
use crate::settings::{
    self, BackgroundFetch, BackgroundRemotes, Confirm, Damaged, FontRefusal, Fonts, KeyFile,
    Marker, Markers, SavedGit, Settings, Spelling, SshClient, Started, StartedReply, SwitchChoice,
    SyncSettings, TerminalChoice, Trust,
};
use crate::spawn::{Input, SpawnRequest, spawn};
use crate::update_check::{self, Step};
use crate::wsl;

/// tauri-build copies `externalBin` next to the application executable without the target triple (tauri-build lib.rs:140-167).
/// The NSIS bundle installs it beside `arbareto.exe` too.
const SIDECAR: &str = "arbareto-git.exe";
/// The contract sets no bound for the handshake reply. A missing reply counts as a failed handshake (contract §2).
const HANDSHAKE_WAIT: Duration = Duration::from_secs(10);
/// The progress event of the main window. Contract §2 names no channel for progress events.
const PROGRESS_EVENT: &str = "operation-progress";
/// Feature 027 contract Δ1: the window event of the `backgroundFetch` event.
const BACKGROUND_FETCH_EVENT: &str = "background-fetch";

const INVALID: &str = "INVALID_REQUEST";
const UNAVAILABLE: &str = "SERVICE_UNAVAILABLE";

/// The native facts of the startup handshake (contract §6 "Startup handshake").
pub struct Facts {
    pub platform_scope: &'static str,
    pub os_build: u32,
    pub webview2_version: String,
}

/// The native settings, recovery markers, and trust records (data-model §1, contract §6 and §7).
pub struct Stores {
    pub settings_path: PathBuf,
    pub settings: Mutex<Settings>,
    /// A frame walk holds a clone until its reply (contract §6 "Walks").
    pub markers: Arc<Markers>,
    pub trust: Arc<Trust>,
    /// The `worktreeKey` of the last succeeded registration. `None` without an open workspace.
    pub current: Mutex<Option<String>>,
    /// The `repositoryId` of that registration. The service keeps the ID while the worktree stays registered.
    pub current_repository: Mutex<Option<String>>,
    /// Lock order: `settings` first, then `key_moves`.
    pub key_moves: Mutex<KeyMoves>,
}

/// The most `keyFiles` moves that the shell keeps. A pick that an older move can overlap refuses.
const KEY_MOVES: usize = 256;

/// The `keyFiles` moves of this shell run (022 contract Δ5): the count of all moves, and the last `KEY_MOVES` worktree keys and old remote names.
#[derive(Default)]
pub struct KeyMoves {
    total: u64,
    recent: VecDeque<(Vec<String>, String)>,
}

impl KeyMoves {
    fn record(&mut self, keys: &[&str], remote: &str) {
        if self.recent.len() == KEY_MOVES {
            self.recent.pop_front();
        }
        let keys = keys.iter().map(|key| key.to_string()).collect();
        self.recent.push_back((keys, remote.to_string()));
        self.total += 1;
    }

    /// True when a move after `since` renamed or removed `remote` for `key`, or when the log no longer holds every move after `since`.
    fn moved(&self, since: u64, key: &str, remote: &str) -> bool {
        let count = self.total - since;
        count > self.recent.len() as u64
            || self
                .recent
                .iter()
                .rev()
                .take(count as usize)
                .any(|(keys, moved)| moved == remote && keys.iter().any(|saved| saved == key))
    }
}

/// Feature 022 contract Δ5 `keyFiles`. The move counts before the write: Git has already renamed or removed the remote.
fn write_key_files(
    stores: &Stores,
    keys: &[&str],
    remote: &str,
    to: Option<&str>,
) -> Option<usize> {
    let mut saved = lock(&stores.settings);
    lock(&stores.key_moves).record(keys, remote);
    settings::save_key_files(&stores.settings_path, &mut saved, keys, remote, to)
}

/// The compiled Git service, its Job, and the frame routes of its pipes (contract §1 and §6).
pub struct Service {
    app: AppHandle,
    pub ipc: Arc<Ipc>,
    requests: Arc<ProcessRequests>,
    jobs: Arc<Supervisor>,
    contexts: Arc<Contexts>,
    dialogs: Arc<Dialogs>,
    stores: OnceLock<Stores>,
    facts: OnceLock<Facts>,
    launch_directory: PathBuf,
    environment: Vec<(OsString, OsString)>,
    /// The frame reader and the exit watch of the last launch. A new launch joins them first.
    threads: Mutex<Vec<JoinHandle<()>>>,
    /// True from a completed handshake to the next service exit. Guarded together with `exits`.
    connected: Mutex<bool>,
    /// The running mutations of `requestClose` (contract §6 "Recovery markers").
    running: Arc<Running>,
    stdin: Arc<Mutex<Option<File>>>,
    job: Mutex<Option<Job>>,
    /// The handshake reply, until `connect` takes it. `None` after a failed launch.
    handshake: Mutex<Option<mpsc::Receiver<Option<String>>>>,
    /// The count of service exits. A dialog result from before an exit changes nothing.
    exits: AtomicU64,
    closing: AtomicBool,
    /// Set before the main window goes, so `RunEvent::Exit` always sees it.
    relaunch: AtomicBool,
    /// Feature 018 data-model §4: the update check result of this application start.
    update: update_check::Status,
    /// Feature 027 contract Δ2: the last `backgroundSettings` signal of this service session.
    background: Mutex<Option<Value>>,
    /// Feature 027 contract Δ3: the last OS read of the main window. True when visible and not minimized.
    shown: AtomicBool,
}

impl Service {
    /// Starts the service process. `connect` sends the startup handshake later (plan.md "Cold-start critical path").
    /// `launch_directory` overrides the app local data folder (`ARBARETO_PROFILE_ROOT`).
    pub fn start(
        app: &AppHandle,
        launch_directory: Option<PathBuf>,
    ) -> Result<Arc<Service>, Box<dyn std::error::Error>> {
        // The application-owned launch directory, never a repository (contract §7).
        let launch_directory = match launch_directory {
            Some(directory) => directory,
            None => app.path().app_local_data_dir()?,
        };
        std::fs::create_dir_all(&launch_directory)?;
        let environment = sanitize(std::env::vars_os().collect());
        let jobs = Supervisor::start()?;
        let contexts = Arc::new(Contexts::new(""));
        let stdin: Arc<Mutex<Option<File>>> = Arc::default();
        let forward: FrameSink = {
            let stdin = Arc::clone(&stdin);
            Arc::new(move |body: String| write(&stdin, &body))
        };
        let replies: ReplySink = {
            let stdin = Arc::clone(&stdin);
            Arc::new(move |body: String| {
                write(&stdin, &body);
            })
        };
        let requests = ProcessRequests::new(
            Config {
                launch_directory: launch_directory.clone(),
                base_environment: environment.clone(),
                argument_prefix: Vec::new(),
                walk_deadline: Duration::from_millis(WALK_DEADLINE_MS),
            },
            Arc::clone(&contexts),
            Arc::clone(&jobs),
            replies,
        );
        // Feature 013 contract Δ4: the shell-start cleanup of ended sessions. A new thread owns no session mutex,
        // and a large removal stays off the cold-start path. A later session of this shell holds its own mutex.
        {
            let requests = Arc::clone(&requests);
            let _ = std::thread::Builder::new().spawn(move || requests.remove_ended_revisions());
        }
        let service = Arc::new(Service {
            app: app.clone(),
            ipc: Arc::new(Ipc::new(forward)),
            requests,
            jobs,
            contexts,
            dialogs: Arc::new(Dialogs::new(app.clone())),
            stores: OnceLock::new(),
            facts: OnceLock::new(),
            launch_directory,
            environment,
            threads: Mutex::default(),
            connected: Mutex::new(false),
            running: Arc::default(),
            stdin,
            job: Mutex::new(None),
            handshake: Mutex::new(None),
            exits: AtomicU64::new(0),
            closing: AtomicBool::new(false),
            relaunch: AtomicBool::new(false),
            update: update_check::Status::default(),
            background: Mutex::new(None),
            shown: AtomicBool::new(false),
        });
        let native: Weak<Service> = Arc::downgrade(&service);
        let native: Weak<dyn NativeFirst> = native;
        service.ipc.set_native(native);
        let me = Arc::downgrade(&service);
        service
            .requests
            .set_git_confirmation(Box::new(move |selected, path, version| {
                me.upgrade().map_or(Registered::Declined, |me| {
                    me.confirm_git(selected, path, version)
                })
            }));
        let me = Arc::downgrade(&service);
        service
            .requests
            .set_wsl_confirmation(Box::new(move |distro, git, version| {
                me.upgrade().is_some_and(|me| {
                    dialogs::confirm_wsl_git(
                        &*me.dialogs,
                        &WslProposal {
                            distro,
                            git,
                            version,
                        },
                    )
                })
            }));
        let me = Arc::downgrade(&service);
        service.requests.set_wsl_store(Box::new(move |git| {
            me.upgrade()
                .as_ref()
                .and_then(|me| me.stores.get())
                .is_some_and(|stores| {
                    let mut saved = lock(&stores.settings);
                    settings::remember_wsl_git(&mut saved, git);
                    settings::save(&stores.settings_path, &saved).is_ok()
                })
        }));
        let me = Arc::downgrade(&service);
        service.requests.set_wsl_saved(Box::new(move || {
            me.upgrade()
                .as_ref()
                .and_then(|me| me.stores.get())
                .map(|stores| lock(&stores.settings).wsl_gits.clone())
                .unwrap_or_default()
        }));
        let me = Arc::downgrade(&service);
        service.requests.set_sync_settings(Box::new(move || {
            me.upgrade()
                .as_ref()
                .and_then(|me| me.stores.get())
                .map(|stores| lock(&stores.settings).sync.clone())
                .unwrap_or_default()
        }));
        let me = Arc::downgrade(&service);
        service.requests.set_terminal_choice(Box::new(move || {
            me.upgrade()
                .as_ref()
                .and_then(|me| me.stores.get())
                .map(|stores| lock(&stores.settings).terminal)
                .unwrap_or_default()
        }));
        let me = Arc::downgrade(&service);
        service
            .requests
            .set_key_files_write(Box::new(move |keys, remote, to| {
                let me = me.upgrade()?;
                write_key_files(me.stores.get()?, keys, remote, to)
            }));
        service.requests.set_running(Arc::clone(&service.running));
        let me = Arc::downgrade(&service);
        service.requests.set_startup_git(Box::new(move |git| {
            if let Some(stores) = me.upgrade().as_ref().and_then(|me| me.stores.get()) {
                save_startup_git(stores, git);
            }
        }));
        service.launch();
        Ok(service)
    }

    /// Starts one service process. False is a failed start.
    /// It runs on no thread of the last launch, because it joins them.
    fn launch(self: &Arc<Self>) -> bool {
        // A late exit cleanup of the last process would clear the pipes and the Job of the new one.
        let threads = std::mem::take(&mut *lock(&self.threads));
        for thread in threads {
            let _ = thread.join();
        }
        let Ok(program) = std::env::current_exe().map(|exe| exe.with_file_name(SIDECAR)) else {
            return false;
        };
        let Ok(job) = Job::create() else {
            return false;
        };
        let Ok(spawned) = spawn(
            &SpawnRequest {
                program: &program,
                arguments: &[],
                environment: &self.environment,
                current_dir: &self.launch_directory,
                wsl: false,
                input: Input::Stream,
            },
            job.handle(),
        ) else {
            return false;
        };
        let process = Owned(spawned.process);
        *lock(&self.job) = Some(job);
        *lock(&self.stdin) = spawned.stdin;

        let mut stderr = spawned.stderr;
        // The shell retains no service stderr byte, which stays within the §5 diagnostic bound.
        std::thread::spawn(move || {
            let mut buffer = vec![0u8; CHUNK_BYTES];
            while matches!(stderr.read(&mut buffer), Ok(read) if read > 0) {}
        });
        let (handshake, reply) = mpsc::channel();
        *lock(&self.handshake) = Some(reply);
        let me = Arc::clone(self);
        let stdout = spawned.stdout;
        let reader = std::thread::spawn(move || me.read(stdout, &handshake));
        let me = Arc::clone(self);
        let watch = std::thread::spawn(move || me.watch(process));
        lock(&self.threads).extend([reader, watch]);
        true
    }

    /// Sends the startup handshake and waits for its reply. An error means that no service session runs (contract §2).
    pub fn connect(self: &Arc<Self>, facts: Facts, stores: Stores) -> Result<(), Event> {
        self.facts.get_or_init(|| facts);
        let stores = self.stores.get_or_init(|| stores);
        // Feature 027 contract Δ4: a set yield event sends `yield` with the `operationId` of the background fetch.
        let me = Arc::downgrade(self);
        stores.markers.set_yield(Box::new(move |operation_id| {
            if let Some(me) = me.upgrade() {
                me.signal(reply::yield_signal(operation_id));
            }
        }));
        self.open_session(false)
    }

    fn open_session(&self, restarted: bool) -> Result<(), Event> {
        let (Some(facts), Some(stores)) = (self.facts.get(), self.stores.get()) else {
            return Err(Event::StartFailed);
        };
        let Some(reply) = lock(&self.handshake).take() else {
            return Err(Event::StartFailed);
        };
        let exits = self.exits.load(Ordering::SeqCst);
        write(
            &self.stdin,
            &handshake_frame(facts, stores, &self.contexts, restarted),
        );
        if let Ok(Some(session_id)) = reply.recv_timeout(HANDSHAKE_WAIT) {
            let mut connected = lock(&self.connected);
            // An exit after the reply already ran its cleanup, so this session never runs.
            if self.exits.load(Ordering::SeqCst) == exits {
                *connected = true;
                self.requests.set_session(&session_id);
                self.ipc.set_session(Some(session_id));
                drop(connected);
                // Feature 027 contract Δ2: each new service session gets the stored values.
                let mut sent = lock(&self.background);
                *sent = None;
                let signal = background_signal(&lock(&stores.settings), NETWORK_FACTS);
                push_background(signal, &mut sent, &|signal| self.signal(signal));
                return Ok(());
            }
        }
        // A failed handshake ends the service. A missing reply ends it here.
        drop(lock(&self.job).take());
        Err(Event::HandshakeFailed)
    }

    /// Shows one lifecycle dialog and runs the action of its result.
    /// Lifecycle dialogs use their own `Dialogs`, so a service exit never cancels them.
    fn act(self: &Arc<Self>, dialog: lifecycle::Dialog) {
        let pressed = Dialogs::new(self.app.clone()).confirm(&lifecycle::confirmation(dialog));
        match lifecycle::action(dialog, pressed) {
            Action::RestartService => {
                lifecycle::restart_service(self);
            }
            Action::ReloadWindow => {
                if let Some(window) = self.app.get_webview_window(MAIN_WINDOW) {
                    let _ = window.reload();
                }
            }
            Action::RestartArbareto => {
                self.end(close::Request::Window, true);
            }
            Action::CloseArbareto => {
                self.end(close::Request::Window, false);
            }
        }
    }

    /// Application close under the close rules (plan.md "Close during mutation").
    /// `relaunch` starts the application again after the close.
    fn end(&self, request: close::Request, relaunch: bool) -> Decision {
        let decision = close::decide(request, &self.running, &*self.dialogs);
        match decision {
            Decision::Close => {
                self.close();
                self.relaunch.store(relaunch, Ordering::SeqCst);
                quit(&self.app);
            }
            Decision::StayOpen => {
                if let Some(window) = self.app.get_webview_window(MAIN_WINDOW) {
                    let _ = window.set_focus();
                }
            }
            Decision::Stay => {}
        }
        decision
    }

    /// Reads the service frames until end-of-file.
    fn read(self: &Arc<Self>, mut stdout: File, handshake: &mpsc::Sender<Option<String>>) {
        loop {
            match read_frame(&mut stdout) {
                Ok(Some(body)) => self.route(&body, handshake),
                Err(FrameError::InvalidUtf8) => {}
                // A length above the frame bound leaves the body unread, so the pipe loses its frame boundary.
                Err(FrameError::FrameLimit) => {
                    drop(lock(&self.job).take());
                    return;
                }
                Ok(None) | Err(_) => return,
            }
        }
    }

    /// Multiplexes the frame kinds of contract §1. No `process`, `mutation`, `trust`, or `handshake` frame reaches the renderer.
    fn route(self: &Arc<Self>, body: &str, handshake: &mpsc::Sender<Option<String>>) {
        match routed(body) {
            Some(Routed::Renderer(ToRenderer::Response(response))) => self.ipc.deliver(response),
            Some(Routed::Renderer(ToRenderer::Progress(progress))) => {
                let _ = self.app.emit_to(MAIN_WINDOW, PROGRESS_EVENT, progress);
            }
            Some(Routed::Renderer(ToRenderer::Event(event))) => {
                let _ = self.app.emit_to(MAIN_WINDOW, BACKGROUND_FETCH_EVENT, event);
            }
            Some(Routed::Process(frame)) => self.requests.handle_frame(&frame),
            Some(Routed::Handshake(frame)) => {
                let _ = handshake.send(session_id(&frame));
            }
            Some(Routed::Mutation(frame)) => self.mutation(&frame),
            Some(Routed::Trust(frame)) => self.trust(&frame),
            None => {}
        }
    }

    /// Writes one `{"kind":"<kind>","<kind>":{…}}` frame.
    fn send(&self, kind: &str, body: Value) {
        let mut frame = Map::new();
        frame.insert("kind".to_string(), json!(kind));
        frame.insert(kind.to_string(), body);
        write(&self.stdin, &Value::Object(frame).to_string());
    }

    /// Feature 027 contract Δ3: a `signal` frame goes only to a service with a completed handshake.
    fn signal(&self, signal: Value) {
        if *lock(&self.connected) {
            self.send("signal", signal);
        }
    }

    /// The `mutation` frames of contract §6 "Channel frames".
    fn mutation(&self, frame: &Value) {
        if let (Some(stores), Some(request)) = (self.stores.get(), body(frame, "mutation"))
            && let Some(reply) = mutation(&stores.markers, &self.running, &self.requests, request)
        {
            self.send("mutation", reply);
        }
    }

    /// The `trust` frames of contract §6 "Channel frames".
    fn trust(self: &Arc<Self>, frame: &Value) {
        let (Some(stores), Some(request)) = (self.stores.get(), body(frame, "trust")) else {
            return;
        };
        let Some(call_id) = call_id(request) else {
            return;
        };
        let fields = request;
        let handled = schema::trust_request(request).map(|request| match request {
            TrustRequest::Confirm {
                worktree_root,
                admin_directory,
                common_directory,
                git_selected_path,
                ..
            } => self.confirm_trust(
                Confirm {
                    worktree_root: PathBuf::from(worktree_root.as_str()),
                    admin_directory: PathBuf::from(admin_directory.as_str()),
                    common_directory: PathBuf::from(common_directory.as_str()),
                    git_selected_path: PathBuf::from(git_selected_path.as_str()),
                    // `trust_request` checked both values against the frame schema.
                    action: fields["action"].as_str().unwrap_or_default().to_string(),
                    details: fields["details"].clone(),
                },
                call_id,
            ),
            TrustRequest::Revoke {
                common_directory, ..
            } => {
                let reply = revoke(
                    &stores.trust,
                    &self.requests,
                    &self.jobs,
                    call_id,
                    Path::new(common_directory.as_str()),
                );
                if let Some(reply) = reply {
                    self.send("trust", reply);
                }
            }
            TrustRequest::ConfirmRun {
                worktree_root,
                submodule_paths,
                program_count,
                unchecked_count,
                ..
            } => {
                let root = PathBuf::from(worktree_root.as_str());
                let paths = submodule_paths.into_iter().map(String::from).collect();
                // `trust_request` refused a negative count.
                let unchecked = u64::try_from(unchecked_count).unwrap_or(0);
                // `trust_request` checked the action against the frame schema.
                let action = fields["action"].as_str().unwrap_or_default().to_string();
                self.confirm_run(root, action, paths, program_count.get(), unchecked, call_id);
            }
        });
        if let Err(code) = handled {
            self.send("trust", reply::trust_refused(call_id, code));
        }
    }

    /// Shows the trust confirmation on its own thread, so the frame reader keeps running.
    /// A service exit closes the dialog as Cancel, and the store then writes and deletes no record (contract §6).
    fn confirm_trust(self: &Arc<Self>, request: Confirm, call_id: &str) {
        let me = Arc::clone(self);
        let call_id = call_id.to_string();
        let exits = self.exits.load(Ordering::SeqCst);
        std::thread::spawn(move || {
            let Some(stores) = me.stores.get() else {
                return;
            };
            let current = || me.exits.load(Ordering::SeqCst) == exits;
            let confirmed = stores.trust.confirm_with(
                &request,
                &|path| me.requests.read_physical_identity(path),
                |request| dialogs::confirm_trust(&*me.dialogs, request) && current(),
            );
            if current() {
                me.send("trust", confirmed.reply(&call_id));
            }
        });
    }

    /// Shows the `confirmRun` confirmation on its own thread (contract §12 "Trust"). It writes no trust record.
    /// A service exit closes the dialog as Cancel, and its result goes nowhere.
    fn confirm_run(
        self: &Arc<Self>,
        root: PathBuf,
        action: String,
        paths: Vec<String>,
        program_count: u64,
        unchecked_count: u64,
        call_id: &str,
    ) {
        let me = Arc::clone(self);
        let call_id = call_id.to_string();
        let exits = self.exits.load(Ordering::SeqCst);
        std::thread::spawn(move || {
            let current = || me.exits.load(Ordering::SeqCst) == exits;
            let approved = dialogs::confirm_run(
                &*me.dialogs,
                &root,
                &action,
                &paths,
                program_count,
                unchecked_count,
            );
            let result = if approved && current() {
                ConfirmRunReplyResult::Approved
            } else {
                ConfirmRunReplyResult::Declined
            };
            if current() {
                me.send("trust", reply::confirm_run(&call_id, result));
            }
        });
    }

    /// The Git selection confirmation of a `register` request with `confirm: true`.
    /// It names the stored version when the probed file is the saved resolved path (contract §3 "Git proposal").
    fn confirm_git(
        &self,
        selected_path: &Path,
        executable_path: &Path,
        version: &str,
    ) -> Registered {
        let saved = self
            .stores
            .get()
            .and_then(|stores| lock(&stores.settings).git.clone());
        let stored_version = saved
            .as_ref()
            .filter(|git| git.executable_path == executable_path)
            .map(|git| git.version.as_str());
        dialogs::confirm_git(
            &*self.dialogs,
            &Proposal {
                selected_path,
                executable_path,
                version,
                stored_version,
            },
            &self.contexts,
        )
    }

    /// Waits for the service exit. The shell never restarts the service by itself.
    fn watch(self: &Arc<Self>, process: Owned) {
        while !wait(process.0, Duration::from_secs(3600)) {}
        drop(process);
        lock(&self.stdin).take();
        drop(lock(&self.job).take());
        if self.closing.load(Ordering::SeqCst) {
            return;
        }
        // Without a completed handshake, the `connect` caller shows the dialog.
        let connected = {
            let mut connected = lock(&self.connected);
            self.exits.fetch_add(1, Ordering::SeqCst);
            std::mem::take(&mut *connected)
        };
        self.requests.service_exited();
        // The operation Jobs closed, so no mutation counts as running (contract §6 "Recovery markers").
        self.running.service_exited();
        self.dialogs.cancel_open();
        self.contexts.restart("");
        self.ipc.set_session(None);
        let title = release_workspaces(self.stores.get());
        if let Some(window) = self.app.get_webview_window(MAIN_WINDOW) {
            let _ = window.set_title(&title);
        }
        let markers: Vec<Value> = self
            .stores
            .get()
            .map(|stores| {
                stores.markers.service_exited();
                stores
                    .markers
                    .scan()
                    .markers
                    .iter()
                    .map(renderer_marker)
                    .collect()
            })
            .unwrap_or_default();
        let _ = self.app.emit_to(
            MAIN_WINDOW,
            "service-stopped",
            json!({ "markers": markers }),
        );
        if connected {
            lifecycle::handle(self, Event::ServiceExited);
        }
    }

    /// Application close: the operation Jobs, then the lingering Jobs, then the service Job (contract §6 "Lingering Jobs").
    pub fn close(&self) {
        if self.closing.swap(true, Ordering::SeqCst) {
            return;
        }
        close::shut_down(self);
        self.jobs.shutdown();
    }

    /// True when `RunEvent::Exit` must start the application again.
    pub fn relaunch(&self) -> bool {
        self.relaunch.load(Ordering::SeqCst)
    }

    /// Feature 005 plan.md D7: binds the main window handle for the Recycle Bin `SetOwnerWindow`.
    /// Feature 027 contract Δ3: `windowShown` counts changes from the OS window state at this bind.
    pub fn bind_owner_window(&self, hwnd: isize) {
        self.requests.set_owner_window(Box::new(move || Some(hwnd)));
        bind_window(&self.shown, hwnd);
    }

    /// Feature 027 contract Δ3 `windowShown`: `lib.rs` calls it on `Resized` and `Focused(true)` of the main window.
    /// It runs on the event loop thread, and a pipe write can block, so the signal goes out on its own thread.
    pub fn window_changed(self: &Arc<Self>) {
        let window = network::window(self.requests.owner_window());
        push_window(&self.shown, window, &|signal| {
            let me = Arc::clone(self);
            std::thread::spawn(move || me.signal(signal));
        });
    }

    /// Feature 013 contract Δ4 `shellOpen`: registers the Windows launch after the walk.
    pub fn bind_shell_launch(&self, launch: crate::process_requests::ShellLaunch) {
        self.requests.set_shell_launch(launch);
    }
}

/// Ends the event loop through the destruction of the main window.
/// Chromium unregisters its window class at process exit. A live WebView2 window makes this fail with error 1412.
/// `destroy` emits no `CloseRequested`. The loop ends when the last window is gone.
pub fn quit(app: &AppHandle) {
    let destroyed = app
        .get_webview_window(MAIN_WINDOW)
        .is_some_and(|window| window.destroy().is_ok());
    if !destroyed {
        app.exit(0);
    }
}

impl Owner for Service {
    fn close_operation_jobs(&self) {
        self.jobs.service_exited();
    }

    fn close_lingering_jobs(&self) {
        self.jobs.close_all();
    }

    fn close_service_job(&self) {
        drop(lock(&self.job).take());
    }
}

impl Host for Arc<Service> {
    /// The dialog blocks, so it runs on its own thread.
    fn show(&self, dialog: lifecycle::Dialog) {
        let me = Arc::clone(self);
        std::thread::spawn(move || me.act(dialog));
    }

    fn log(&self, entry: &str) {
        eprintln!("{entry}");
    }

    fn start_service(&self) -> bool {
        self.launch()
    }

    fn handshake(&self, restarted: bool) -> bool {
        self.open_session(restarted).is_ok()
    }

    fn send_service_session(&self) {
        let _ = self.app.emit_to(MAIN_WINDOW, "service-session", ());
    }
}

impl NativeFirst for Service {
    fn prepare(&self, operation: &str, payload: &Value) -> Result<Option<Prepared>, Ended> {
        let stores = self.stores.get().ok_or(UNAVAILABLE)?;
        if operation == "checkForUpdate" {
            return check_for_update(stores, &self.update, env!("ARBARETO_RELEASE_CHANNEL"));
        }
        prepare(
            stores,
            &*self.dialogs,
            &self.contexts,
            &self.requests,
            operation,
            payload,
        )
    }

    fn answer(&self, operation: &str, payload: &Value) -> Result<Option<Value>, Ended> {
        // Feature 004 contract Δ3: the picked folder takes the route of the registered worktree root.
        if operation == "chooseWorktreeFolder" {
            let root = payload["repositoryId"]
                .as_str()
                .and_then(|id| self.requests.worktree_root(id));
            let chosen = dialogs::choose_worktree_folder(&*self.dialogs, root.as_deref())?;
            return Ok(chosen.map(|path| json!({ "path": path })));
        }
        if operation == "openLicenceLink" {
            return licence_link(&links::Shell, payload);
        }
        if operation == "openReleaseLink" {
            let available = self.update.available();
            return release_link(
                &links::Shell,
                env!("ARBARETO_RELEASE_CHANNEL"),
                payload,
                available.as_deref(),
            );
        }
        // Feature 018 contract Δ3.
        if operation == "saveTextFile" {
            return dialogs::save_text_file(&*self.dialogs, payload)
                .map(Some)
                .map_err(Into::into);
        }
        if operation == "readUpdateStatus" {
            return Ok(Some(self.update.read()));
        }
        let stores = self.stores.get().ok_or(UNAVAILABLE)?;
        if operation == "setUpdateCheck" {
            return set_update_check(stores, env!("ARBARETO_RELEASE_CHANNEL"), payload);
        }
        native_answer(
            stores,
            &*self.dialogs,
            &self.environment,
            &self.background,
            &|signal| self.signal(signal),
            operation,
            payload,
        )
    }

    fn finish(&self, operation: &str, prepared: &Prepared, response: Value) -> Value {
        if operation == "checkForUpdate" {
            self.update.finish(&response);
            return response;
        }
        let Some(stores) = self.stores.get() else {
            return response;
        };
        let response = finish(
            stores,
            &*self.dialogs,
            &self.requests,
            &self.contexts,
            &links::Shell,
            operation,
            prepared,
            response,
        );
        // plan.md "Service and native shell": each successful registration names the window.
        if let Some(root) = registered_root(operation, &response)
            && let Some(window) = self.app.get_webview_window(MAIN_WINDOW)
        {
            let _ = window.set_title(&window_title(Some(&root)));
        }
        response
    }

    fn request_close(&self, request: close::Request) -> Decision {
        self.end(request, false)
    }
}

/// The startup handshake (contract §6 "Startup handshake"). Each handshake rescans the markers and the records.
fn handshake_frame(facts: &Facts, stores: &Stores, contexts: &Contexts, restarted: bool) -> String {
    let scan = stores.markers.scan();
    let mut handshake = json!({
        "version": 1,
        "restarted": restarted,
        "platformScope": facts.platform_scope,
        "osBuild": facts.os_build,
        "webView2Version": facts.webview2_version,
        "buildIdentity": {
            "version": env!("CARGO_PKG_VERSION"),
            "commit": env!("ARBARETO_BUILD_IDENTITY"),
            "channel": env!("ARBARETO_RELEASE_CHANNEL"),
        },
        "markers": scan.markers.iter().map(Marker::handshake).collect::<Vec<_>>(),
        "unloadedMarkers": scan.unloaded,
        "damagedMarkers": scan.damaged.iter().map(Damaged::handshake).collect::<Vec<_>>(),
        "trustRecords": stores.trust.records(),
    });
    let settings = lock(&stores.settings).clone();
    if let Some(saved_git) = dialogs::startup_context(&settings, contexts, Instant::now()) {
        handshake["savedGit"] = saved_git;
    }
    json!({ "kind": "handshake", "handshake": handshake }).to_string()
}

/// The window title: "<repository name> - Arbareto", and "Arbareto" without a workspace (plan.md "Service and native shell").
/// The name is the last folder name of the worktree root. A WSL UNC root gives the same name without its prefix.
pub fn window_title(worktree_root: Option<&Path>) -> String {
    match worktree_root {
        Some(root) => {
            let name = root.file_name().unwrap_or(root.as_os_str());
            format!("{} - Arbareto", name.to_string_lossy())
        }
        None => "Arbareto".to_string(),
    }
}

/// A service exit releases every workspace: no recent entry is current. Returns the window title without a workspace.
fn release_workspaces(stores: Option<&Stores>) -> String {
    if let Some(stores) = stores {
        *lock(&stores.current) = None;
        *lock(&stores.current_repository) = None;
    }
    window_title(None)
}

/// The `worktreeRoot` of a `succeeded` registration (contract §3 "Recent repositories").
fn registered_root(operation: &str, response: &Value) -> Option<PathBuf> {
    // Feature 003 contract Δ3 `clone`, feature 004 contract Δ3 `openWorktree`, and feature 005 contract Δ3 `openSubmodule` end with the `chooseRepository` result.
    let registers = matches!(
        operation,
        "chooseRepository"
            | "restoreWorkspace"
            | "openRecentRepository"
            | "clone"
            | "openWorktree"
            | "openSubmodule"
    );
    (registers && response["state"] == "succeeded")
        .then(|| path(&response["result"]["worktreeRoot"]).ok())
        .flatten()
}

/// Feature 027 contract Δ2: the native answer, then the `backgroundSettings` signal when one of its four values changed.
fn native_answer(
    stores: &Stores,
    native: &dyn Native,
    environment: &[(OsString, OsString)],
    sent: &Mutex<Option<Value>>,
    write: &dyn Fn(Value),
    operation: &str,
    payload: &Value,
) -> Result<Option<Value>, Ended> {
    let answered = answer(stores, native, environment, operation, payload);
    // `sent` first, so two answers write their signals in the order of their settings reads.
    let mut sent = lock(sent);
    let signal = background_signal(&lock(&stores.settings), NETWORK_FACTS);
    push_background(signal, &mut sent, write);
    answered
}

/// Feature 027 contract Δ2: the `backgroundSettings` signal of the stored values.
/// FR-023: without network facts, the signal sends `enabled: false`, so the service starts no schedule.
fn background_signal(settings: &Settings, available: bool) -> Value {
    let fetch = settings.background_fetch;
    let client = match settings.sync.ssh_client {
        SshClient::Git => "git",
        SshClient::Plink => "plink",
    };
    reply::background_settings(
        fetch.enabled && available,
        fetch.minutes,
        fetch.remotes.text(),
        client,
    )
}

/// Feature 027 contract Δ3: the start state of `push_window`, from the OS window state.
fn bind_window(last: &AtomicBool, hwnd: isize) {
    last.store(network::window(Some(hwnd)).shown(), Ordering::SeqCst);
}

/// Feature 027 contract Δ3: writes `windowShown` only when the window changed from not shown to shown.
fn push_window(last: &AtomicBool, window: network::Window, write: &dyn Fn(Value)) {
    let shown = window.shown();
    if !last.swap(shown, Ordering::SeqCst) && shown {
        write(reply::window_shown());
    }
}

/// Feature 027 contract Δ2: writes `signal` when it differs from the last sent one.
/// The caller holds `sent` over the write, so an older signal never arrives last.
fn push_background(signal: Value, sent: &mut Option<Value>, write: &dyn Fn(Value)) {
    if sent.as_ref() != Some(&signal) {
        write(signal.clone());
        *sent = Some(signal);
    }
}

/// Stores `change` in the settings file, then in memory. A failed save changes neither.
fn save_changed(stores: &Stores, change: impl FnOnce(&mut Settings)) -> Result<(), &'static str> {
    save_locked(stores, &mut lock(&stores.settings), change)
}

/// `save_changed` for a caller that holds the settings lock.
fn save_locked(
    stores: &Stores,
    settings: &mut Settings,
    change: impl FnOnce(&mut Settings),
) -> Result<(), &'static str> {
    let mut next = settings.clone();
    change(&mut next);
    settings::save(&stores.settings_path, &next).map_err(|_| "SETTINGS_NOT_SAVED")?;
    *settings = next;
    Ok(())
}

/// Feature 003 plan.md D12: the title of the `chooseCloneParent` picker.
const CLONE_PARENT_TITLE: &str = "Select the parent folder for the clone";

/// The native answer of `listRecentRepositories` and `removeRecentRepository` (contract §3). No folder check and no process.
/// Feature 003 contract Δ3: the six settings operations. `Ok(None)` is a canceled picker.
/// Feature 004 contract Δ3: `setSwitchChoice` stores data-model §13 `switchChoice` and answers the same settings result.
fn answer(
    stores: &Stores,
    native: &dyn Native,
    environment: &[(OsString, OsString)],
    operation: &str,
    payload: &Value,
) -> Result<Option<Value>, Ended> {
    if operation == "setSwitchChoice" {
        let choice = match payload["choice"].as_str() {
            Some("keep") => SwitchChoice::Keep,
            Some("stash") => SwitchChoice::Stash,
            _ => return Err(INVALID.into()),
        };
        let mut settings = lock(&stores.settings);
        save_locked(stores, &mut settings, |next| next.switch_choice = choice)?;
        return Ok(Some(settings_result(&settings)));
    }
    // Feature 018 contract Δ3 and data-model §2.
    if operation == "readToolSettings" {
        let settings = lock(&stores.settings);
        return Ok(Some(
            json!({ "terminal": settings.terminal.text(), "fonts": settings.fonts.to_json(), "updateCheck": settings.update_check }),
        ));
    }
    if operation == "setTerminal" {
        let terminal = TerminalChoice::parse(&payload["terminal"]).ok_or(INVALID)?;
        save_changed(stores, |settings| settings.terminal = terminal)?;
        return Ok(Some(json!({ "ok": true })));
    }
    if operation == "setFonts" {
        let fonts = Fonts::parse(payload).map_err(|refusal| match refusal {
            FontRefusal::Form => Ended::Rejected(INVALID),
            FontRefusal::Character(character) => {
                Ended::Failed("FONT_NAME_CHARACTER", json!({ "character": character }))
            }
            FontRefusal::Length => Ended::Rejected("FONT_NAME_LENGTH"),
            FontRefusal::Space => Ended::Rejected("FONT_NAME_SPACE"),
        })?;
        save_changed(stores, |settings| settings.fonts = fonts)?;
        return Ok(Some(json!({ "ok": true })));
    }
    // Feature 027 contract Δ2 `setBackgroundFetch`: data-model §1. A value outside its range writes nothing.
    if operation == "setBackgroundFetch" {
        let remotes = match payload["remotes"].as_str() {
            Some("default") => BackgroundRemotes::Default,
            Some("all") => BackgroundRemotes::All,
            _ => return Err(INVALID.into()),
        };
        let minutes = payload["minutes"]
            .as_u64()
            .and_then(|minutes| u32::try_from(minutes).ok())
            .ok_or(INVALID)?;
        let enabled = payload["enabled"].as_bool().ok_or(INVALID)?;
        let fetch = BackgroundFetch::new(enabled, minutes, remotes)?;
        let mut settings = lock(&stores.settings);
        save_locked(stores, &mut settings, |next| next.background_fetch = fetch)?;
        return Ok(Some(settings_result(&settings)));
    }
    // Feature 006 contract Δ3 `setSpelling`: data-model §8 with IDs of `en` and the embedded catalog only.
    if operation == "setSpelling" {
        let spelling = Spelling::parse(payload)
            .filter(|spelling| {
                spelling
                    .languages
                    .iter()
                    .all(|id| settings::is_spelling_language(id))
            })
            .ok_or(INVALID)?;
        let mut settings = lock(&stores.settings);
        save_locked(stores, &mut settings, |next| next.spelling = spelling)?;
        return Ok(Some(settings_result(&settings)));
    }
    // Feature 003 contract Δ3 `chooseCloneParent`. The picker shows without the settings lock.
    if operation == "chooseCloneParent" {
        let chosen = dialogs::choose_folder(native, CLONE_PARENT_TITLE)?;
        return Ok(chosen.map(|path| json!({ "path": path })));
    }
    if !matches!(
        operation,
        "listRecentRepositories" | "removeRecentRepository"
    ) {
        // A picker shows without the settings lock, so no `remote` run waits for it. Only the changed fields go back.
        let (before, since) = {
            let settings = lock(&stores.settings);
            (settings.sync.clone(), lock(&stores.key_moves).total)
        };
        let mut after = before.clone();
        if !putty::settings_operation(&mut after, native, environment, operation, payload)? {
            return Ok(None);
        }
        let mut settings = lock(&stores.settings);
        // 022 contract Δ5: a Rename or Remove of the picked remote ran during the pick, so the picked name is gone.
        let text = |key: &str| payload[key].as_str().unwrap_or_default();
        if operation == "chooseSyncPath"
            && text("target") == "remoteKey"
            && lock(&stores.key_moves).moved(since, text("worktreeKey"), text("remote"))
        {
            return Err("UNKNOWN_TARGET".into());
        }
        if after != before {
            save_locked(stores, &mut settings, |next| {
                merge(&mut next.sync, &before, after)
            })?;
        }
        return Ok(Some(settings_result(&settings)));
    }
    let mut settings = lock(&stores.settings);
    if operation == "removeRecentRepository" {
        let entry_id = payload["entryId"].as_str().ok_or(INVALID)?;
        if settings::recent_root(&settings, entry_id).is_none() {
            return Err("UNKNOWN_TARGET".into());
        }
        save_locked(stores, &mut settings, |next| {
            settings::forget_recent(next, entry_id);
        })?;
    }
    Ok(Some(settings::recent_list(
        &settings,
        lock(&stores.current).as_deref(),
    )))
}

/// Feature 006 contract Δ3 `openLicenceLink`: the URL of `licences[0]` of the embedded catalog entry, or of the `bundled` record.
fn licence_link(launcher: &dyn Launcher, payload: &Value) -> Result<Option<Value>, Ended> {
    let id = payload["language"].as_str().ok_or(INVALID)?;
    let catalog = settings::catalog();
    let dictionary = if id == settings::BUNDLED {
        Some(&catalog.bundled)
    } else {
        catalog.entry(id)
    };
    let url = &dictionary.ok_or(INVALID)?.licence_url;
    if links::open(launcher, url) {
        return Ok(Some(json!({})));
    }
    Err(Ended::Failed(
        "DICTIONARY_UNAVAILABLE",
        json!({ "reason": "link", "url": url }),
    ))
}

/// Feature 018 contract Δ3 `setUpdateCheck`. `channel` is the build channel.
fn set_update_check(
    stores: &Stores,
    channel: &str,
    payload: &Value,
) -> Result<Option<Value>, Ended> {
    let enabled = update_check::set(channel, payload)?;
    save_changed(stores, |settings| settings.update_check = enabled)?;
    Ok(Some(json!({ "ok": true })))
}

/// Feature 018 plan.md D8: the setting and the build channel decide before any service call. `channel` is the build channel.
fn check_for_update(
    stores: &Stores,
    update: &update_check::Status,
    channel: &str,
) -> Result<Option<Prepared>, Ended> {
    let enabled = lock(&stores.settings).update_check;
    match update.begin(
        channel,
        enabled,
        env!("CARGO_PKG_REPOSITORY"),
        env!("CARGO_PKG_VERSION"),
    )? {
        Step::Answer(status) => Err(Ended::Answered(status)),
        Step::Forward(payload) => Ok(Some(Prepared {
            payload,
            path: None,
        })),
    }
}

/// Feature 007 contracts/release.md §5 `openReleaseLink`. `channel` is the build channel.
/// Feature 018: `available` is the version of this start's `available` update result.
fn release_link(
    launcher: &dyn Launcher,
    channel: &str,
    payload: &Value,
    available: Option<&str>,
) -> Result<Option<Value>, Ended> {
    let target = payload["target"].as_str().ok_or(INVALID)?;
    let url = if target == "tag" {
        let version = payload["version"].as_str().ok_or(INVALID)?;
        release_link::tag_url(channel, env!("CARGO_PKG_REPOSITORY"), version, available)?
    } else {
        release_link::url(
            channel,
            env!("CARGO_PKG_REPOSITORY"),
            env!("CARGO_PKG_VERSION"),
            env!("ARBARETO_BUILD_IDENTITY"),
            target,
        )?
    };
    match links::run(launcher, &url) {
        Some(value) if value > 32 => Ok(Some(json!({}))),
        Some(value) => Err(Ended::Failed(
            release_link::OPEN_FAILED,
            json!({ "shellExecuteResult": value }),
        )),
        None => Err(Ended::Failed(release_link::OPEN_FAILED, json!({}))),
    }
}

/// Feature 018 contract Δ3 `openPullRequest`: opens the URL of a `reviewPullRequest` answer and marks the result `opened`.
/// A refusal and any other state pass unchanged. A URL that fails the check opens nothing and does not reach the renderer.
fn open_pull_request(launcher: &dyn Launcher, mut response: Value) -> Value {
    if response["state"] != "succeeded" || response["result"].get("url").is_none() {
        return response;
    }
    let started = response["result"]["url"]
        .as_str()
        .filter(|url| links::is_pull_request_url(url))
        .and_then(|url| links::run(launcher, url));
    if started.is_some_and(|value| value > 32) {
        response["result"]["result"] = json!("opened");
        return response;
    }
    response["state"] = json!("failed");
    response["code"] = json!("START_FAILED");
    response["result"] = started.map_or(json!({}), |value| json!({ "code": value }));
    response
}

/// The `readSyncSettings` result (feature 003 contract Δ3) with `switchChoice` (feature 004 contract Δ14) and `spelling` (feature 006 contract Δ12).
/// Feature 027 contract Δ2 adds `backgroundFetch`.
fn settings_result(settings: &Settings) -> Value {
    let mut result = putty::settings_result(&settings.sync);
    result["switchChoice"] = json!(settings.switch_choice.text());
    result["spelling"] = settings.spelling.to_json();
    let fetch = settings.background_fetch;
    result["backgroundFetch"] = json!({
        "enabled": fetch.enabled,
        "minutes": fetch.minutes,
        "remotes": fetch.remotes.text(),
        "available": NETWORK_FACTS,
    });
    result
}

/// Writes each field that `after` changed from `before` into `current`.
fn merge(current: &mut SyncSettings, before: &SyncSettings, after: SyncSettings) {
    if after.ssh_client != before.ssh_client {
        current.ssh_client = after.ssh_client;
    }
    if after.default_pull_action != before.default_pull_action {
        current.default_pull_action = after.default_pull_action;
    }
    if after.plink_path != before.plink_path {
        current.plink_path = after.plink_path;
    }
    // Only the changed entries go back. A `keyFiles` move during an open picker keeps its entries.
    let same = |a: &KeyFile, b: &KeyFile| a.worktree_key == b.worktree_key && a.remote == b.remote;
    for file in &before.remote_key_files {
        if !after.remote_key_files.iter().any(|kept| same(kept, file)) {
            current.remote_key_files.retain(|saved| !same(saved, file));
        }
    }
    for file in after.remote_key_files {
        if !before.remote_key_files.contains(&file) {
            settings::set_key_file(current, file);
        }
    }
    if after.default_clone_folder != before.default_clone_folder {
        current.default_clone_folder = after.default_clone_folder;
    }
    if after.last_clone_parent != before.last_clone_parent {
        current.last_clone_parent = after.last_clone_parent;
    }
}

/// Feature 005 contract Δ3 `openSubmodule`: `path` joined under `root`. Each `/` component follows the 001 §6 rule.
/// A WSL root takes the §11 UNC form of the joined Linux path. `None` is an invalid path.
fn submodule_path(root: &Path, text: &str) -> Option<PathBuf> {
    if !text.split('/').all(is_component) {
        return None;
    }
    if !is_wsl_path(root) {
        let joined = text
            .split('/')
            .fold(root.to_path_buf(), |path, part| path.join(part));
        return native_path(joined.to_str()?).ok();
    }
    let Some(Component::Prefix(prefix)) = root.components().next() else {
        return None;
    };
    let Prefix::UNC(_, distro) = prefix.kind() else {
        return None;
    };
    let linux = wsl::linux_path(root, distro.to_str()?)?;
    wsl::unc_path(root, &format!("{}/{text}", linux.trim_end_matches('/')))
}

/// The native step before the forward (contract §3). `Ok(None)` is a canceled dialog.
fn prepare(
    stores: &Stores,
    native: &dyn Native,
    contexts: &Contexts,
    requests: &ProcessRequests,
    operation: &str,
    payload: &Value,
) -> Result<Option<Prepared>, Ended> {
    let now = Instant::now();
    let chosen = match operation {
        // Feature 004 contract Δ3 `openWorktree`: the record path of a WSL repository is a Linux path,
        // which maps by the §11 route under the UNC prefix of the repository. The service gets only the IDs.
        "openWorktree" => {
            let repository_id = payload["repositoryId"].as_str().ok_or(INVALID)?;
            let text = payload["path"].as_str().ok_or(INVALID)?;
            let root = requests
                .worktree_root(repository_id)
                .ok_or("UNKNOWN_TARGET")?;
            let path = if is_wsl_path(&root) {
                wsl::unc_path(&root, text).ok_or(INVALID)?
            } else {
                native_path(text).map_err(|_| INVALID)?
            };
            let bootstrap_id = contexts.create(ContextKind::RepositoryDiscovery, &path, now)?;
            return Ok(Some(Prepared {
                payload: json!({ "repositoryId": repository_id, "bootstrapId": bootstrap_id }),
                path: Some(path),
            }));
        }
        // Feature 005 contract Δ3 and Δ6 `openSubmodule`: as `openWorktree`, with the joined path. The service also gets `path`.
        "openSubmodule" => {
            let repository_id = payload["repositoryId"].as_str().ok_or(INVALID)?;
            let text = payload["path"].as_str().ok_or(INVALID)?;
            let root = requests
                .worktree_root(repository_id)
                .ok_or("UNKNOWN_TARGET")?;
            let path = submodule_path(&root, text).ok_or(INVALID)?;
            let bootstrap_id = contexts.create(ContextKind::RepositoryDiscovery, &path, now)?;
            return Ok(Some(Prepared {
                payload: json!({ "repositoryId": repository_id, "bootstrapId": bootstrap_id, "path": text }),
                path: Some(path),
            }));
        }
        // Feature 018 contract Δ3: the payload names only the branch, and the service checks its name.
        "openPullRequest" => {
            return Ok(Some(Prepared {
                payload: payload.clone(),
                path: None,
            }));
        }
        // Feature 004 contract Δ1 and Δ6: the `worktree-add` review binds its path and the envelope `repositoryId`.
        // The service gets the action, the branch, and the `bootstrapId` without the path.
        "reviewWorkbench" => {
            let repository_id = payload["repositoryId"].as_str().ok_or(INVALID)?;
            let path =
                native_path(payload["path"].as_str().ok_or(INVALID)?).map_err(|_| INVALID)?;
            let bootstrap_id = contexts.create_worktree_add(&path, repository_id, now);
            return Ok(Some(Prepared {
                payload: json!({ "action": payload["action"], "branch": payload["branch"], "bootstrapId": bootstrap_id }),
                path: Some(path),
            }));
        }
        "chooseGit" => {
            let saved = lock(&stores.settings).git.clone();
            dialogs::choose_git(native, saved.as_ref(), contexts)
        }
        "chooseRepository" => dialogs::choose_repository(native, contexts),
        "restoreWorkspace" => {
            let settings = lock(&stores.settings).clone();
            dialogs::restore_workspace(&settings, contexts, now)
        }
        "dismissRecoveryMarker" => {
            let marker_id = payload["markerId"].as_str().ok_or(INVALID)?;
            // Without a context, the service allows the dismissal without discovery (contract §6 "Dismissal").
            let bootstrap_id = match stores.markers.get(marker_id) {
                Some(marker) => dialogs::dismissal_context(&marker, contexts, now)?,
                None if stores.markers.damaged(marker_id).is_some() => None,
                None => return Err("UNKNOWN_TARGET".into()),
            };
            let payload = match bootstrap_id {
                Some(bootstrap_id) => json!({ "markerId": marker_id, "bootstrapId": bootstrap_id }),
                None => json!({ "markerId": marker_id }),
            };
            return Ok(Some(Prepared {
                payload,
                path: None,
            }));
        }
        "openRecentRepository" => {
            let entry_id = payload["entryId"].as_str().ok_or(INVALID)?;
            let root =
                settings::recent_root(&lock(&stores.settings), entry_id).ok_or("UNKNOWN_TARGET")?;
            dialogs::open_recent(root, contexts, now)
        }
        // Feature 006 contract Δ3 `importDictionary`: the service gets the catalog ID and the picked folder.
        "importDictionary" => {
            let language = payload["language"].as_str().ok_or(INVALID)?;
            let entry = settings::catalog().entry(language).ok_or(INVALID)?;
            let title = format!("Choose the folder with the {} dictionary files", entry.name);
            // The service reads a WSL folder through its UNC path (feature 006 plan.md D6), so no route rule applies.
            let Some(folder) = dialogs::choose_folder(native, &title)? else {
                return Ok(None);
            };
            return Ok(Some(Prepared {
                payload: json!({ "language": language, "folder": folder }),
                path: None,
            }));
        }
        // Feature 013 contract Δ3 `saveFiles`: the shell shows its dialog. The renderer sends no path.
        // The service gets `target` for one file or `folder` for several files.
        "saveFiles" => {
            let files = payload["fileIds"].as_array().ok_or(INVALID)?.len();
            // Main-session decision of 2026-11-29 (plan.md D7): a `defaultName` outside the component rule presets nothing.
            let name = payload["defaultName"]
                .as_str()
                .filter(|name| crate::file_facts::is_component(name))
                .unwrap_or("");
            let Some(path) = dialogs::choose_save_target(native, files, name)? else {
                return Ok(None);
            };
            let mut forwarded = json!({ "repositoryId": payload["repositoryId"], "changesId": payload["changesId"], "fileIds": payload["fileIds"] });
            forwarded[if files == 1 { "target" } else { "folder" }] = json!(path);
            return Ok(Some(Prepared {
                payload: forwarded,
                path: None,
            }));
        }
        // Feature 003 contract Δ3 `clone`: the service payload holds no path.
        "clone" => {
            let Some(cloned) = dialogs::choose_clone(native, contexts, payload)? else {
                return Ok(None);
            };
            let payload = json!({ "url": payload["url"], "bootstrapId": cloned.bootstrap_id, "cloneId": cloned.clone_id });
            return Ok(Some(Prepared {
                payload,
                path: Some(cloned.destination),
            }));
        }
        _ => return Err(UNAVAILABLE.into()),
    };
    let (bootstrap_id, path) = match chosen {
        Chosen::Canceled => return Ok(None),
        Chosen::Refused(code) => return Err(code.into()),
        // Contract §9: the absent refusal of a recent entry. It starts no Git process.
        Chosen::Absent(root) => {
            let path = root.to_string_lossy();
            return Err(Ended::Failed(
                "REPOSITORY_UNAVAILABLE",
                json!({
                    "reason": "absent",
                    "path": path,
                    "text": format!("Arbareto cannot find this folder: {path}."),
                    "remedy": { "text": "Remove it from the list, or open the folder from its new place." },
                }),
            ));
        }
        Chosen::Context { bootstrap_id, path } => (bootstrap_id, path),
    };
    let payload = if operation == "chooseGit" {
        json!({ "bootstrapId": bootstrap_id, "executablePath": path.to_string_lossy() })
    } else {
        json!({ "bootstrapId": bootstrap_id })
    };
    Ok(Some(Prepared {
        payload,
        path: Some(path),
    }))
}

/// The native step after the service response. It returns the response for the renderer.
#[allow(clippy::too_many_arguments)]
fn finish(
    stores: &Stores,
    native: &dyn Native,
    requests: &ProcessRequests,
    contexts: &Contexts,
    launcher: &dyn Launcher,
    operation: &str,
    prepared: &Prepared,
    response: Value,
) -> Value {
    // Feature 004 contract Δ6: the review result binds its `worktreeAdd` context to the `workbenchToken`, or ends it.
    if operation == "reviewWorkbench"
        && let Some(bootstrap_id) = prepared.payload["bootstrapId"].as_str()
    {
        let token = response["state"] == "succeeded"
            && response["result"]["workbenchToken"]
                .as_str()
                .is_some_and(is_identifier);
        contexts.bind_review(bootstrap_id, token, Instant::now());
    }
    let wsl_unsaved = prepared.payload["bootstrapId"]
        .as_str()
        .is_some_and(|id| requests.take_wsl_unsaved(id));
    if response["state"] != "succeeded" {
        return response;
    }
    remember(stores, operation, &response);
    let mut response = response;
    // The memory holds the WSL Git, so a later save can store it.
    if wsl_unsaved
        && registered_root(operation, &response).is_some()
        && settings::save(&stores.settings_path, &lock(&stores.settings)).is_err()
    {
        response["result"]["gitSaveFailed"] = json!(true);
    }
    match operation {
        "chooseGit" => {
            if !save_git(stores, requests, &response["result"]) {
                response["result"]["gitSaveFailed"] = json!(true);
            }
            response
        }
        // Feature 003 contract Δ3 `clone` shell finish: the parent of the destination that the user confirmed.
        "clone" => {
            if let Some(parent) = prepared.path.as_deref().and_then(Path::parent) {
                let mut settings = lock(&stores.settings);
                settings.sync.last_clone_parent = Some(parent.to_path_buf());
                let _ = settings::save(&stores.settings_path, &settings);
            }
            response
        }
        // Data-model §1: the settings keep the last explicitly opened repository, from the native context.
        "chooseRepository" | "openRecentRepository" | "openWorktree" | "openSubmodule" => {
            if let Some(path) = &prepared.path {
                let mut settings = lock(&stores.settings);
                settings.last_repository = Some(path.clone());
                let _ = settings::save(&stores.settings_path, &settings);
            }
            response
        }
        // Contract §6 "Dismissal": the confirmation follows an allowed service result.
        "dismissRecoveryMarker" => {
            let marker_id = prepared.payload["markerId"].as_str().unwrap_or_default();
            let mut accepted = false;
            let dismissed = if stores.markers.damaged(marker_id).is_some() {
                stores.markers.dismiss_damaged(marker_id, |damaged| {
                    accepted = dialogs::confirm_damaged_dismissal(native, damaged);
                    accepted
                })
            } else {
                stores.markers.dismiss(marker_id, |marker| {
                    accepted = dialogs::confirm_dismissal(native, marker);
                    accepted
                })
            };
            if dismissed {
                return response;
            }
            let (state, code) = if accepted {
                ("failed", "RECOVERY_MARKER_FAILED")
            } else {
                ("canceled", "CANCELED")
            };
            let mut answer = response;
            if let Some(fields) = answer.as_object_mut() {
                fields.remove("result");
                fields.insert("state".to_string(), json!(state));
                fields.insert("code".to_string(), json!(code));
            }
            answer
        }
        // Feature 018 contract Δ3: an answer for a repository that is no longer open starts no browser.
        "openPullRequest" => {
            let open = lock(&stores.current_repository).clone();
            if open.is_some() && open.as_deref() == prepared.payload["repositoryId"].as_str() {
                return open_pull_request(launcher, response);
            }
            if let Some(fields) = response.as_object_mut() {
                fields.remove("result");
                fields.insert("state".to_string(), json!("canceled"));
                fields.insert("code".to_string(), json!("CANCELED"));
            }
            response
        }
        _ => response,
    }
}

/// Stores the recent entry of a `succeeded` registration: the result root and key, and `openedAt` from the shell clock.
/// A result without a valid key stores nothing.
fn remember(stores: &Stores, operation: &str, response: &Value) {
    let Some(root) = registered_root(operation, response) else {
        return;
    };
    let Some(key) = response["result"]["worktreeKey"]
        .as_str()
        .filter(|key| settings::is_hex(key, 64))
    else {
        return;
    };
    *lock(&stores.current) = Some(key.to_string());
    *lock(&stores.current_repository) = response["result"]["repositoryId"]
        .as_str()
        .map(str::to_string);
    let Ok(opened_at) = settings::utc_now() else {
        return;
    };
    let mut settings = lock(&stores.settings);
    settings::remember_recent(&mut settings, root, key.to_string(), opened_at);
    let _ = settings::save(&stores.settings_path, &settings);
}

/// Persists the Git selection after the service success and Use this Git (data-model §1). False for a failed save.
fn save_git(stores: &Stores, requests: &ProcessRequests, result: &Value) -> bool {
    result["gitInstallationId"]
        .as_str()
        .and_then(|git_id| requests.take_confirmed_git(git_id))
        .is_none_or(|confirmed| store_git(stores, confirmed))
}

/// Persists the Git that a startup context registered (contract §6 "Startup contexts").
/// It keeps the saved selected path. An unchanged Git writes nothing.
fn save_startup_git(stores: &Stores, git: ConfirmedGit) {
    let saved = lock(&stores.settings).git.clone();
    let unchanged = saved.is_some_and(|saved| {
        (saved.executable_path, saved.version, saved.digest)
            == (
                git.executable_path.clone(),
                git.version.clone(),
                git.digest.clone(),
            )
    });
    if !unchanged {
        store_git(stores, git);
    }
}

/// The memory takes the Git also after a failed save, because the service already uses it. False for a failed save.
fn store_git(stores: &Stores, git: ConfirmedGit) -> bool {
    let mut settings = lock(&stores.settings);
    settings.git = Some(SavedGit {
        selected_path: git.selected_path,
        executable_path: git.executable_path,
        version: git.version,
        digest: git.digest,
    });
    settings::save(&stores.settings_path, &settings).is_ok()
}

/// The `mutation` frames of contract §6 "Channel frames". Returns the reply. `ended` and `resolved` get none.
/// The walk of `started` sends its reply later (contract §6 "Walks").
fn mutation(
    markers: &Arc<Markers>,
    running: &Arc<Running>,
    requests: &ProcessRequests,
    request: &Value,
) -> Option<Value> {
    let call_id = call_id(request);
    let handled = schema::mutation_request(request).and_then(|request| match request {
        MutationRequest::Started {
            operation_id,
            kind,
            direction,
            action,
            background,
            worktree_root,
            common_directory,
            ..
        } => {
            let call_id = call_id.ok_or(MutationCode::InvalidRequest)?;
            let mutation = Mutation::of(kind, direction, action, background)
                .ok_or(MutationCode::InvalidRequest)?;
            let common = PathBuf::from(common_directory.as_str());
            // A service exit after the frame read changes the epoch, and the late finish then takes no mutex.
            let epoch = markers.epoch();
            let (markers, running, call) = (
                Arc::clone(markers),
                Arc::clone(running),
                call_id.to_string(),
            );
            let (operation, kind) = (operation_id.to_string(), kind.to_string());
            let worktree = PathBuf::from(worktree_root.as_str());
            requests.frame_walk(
                "mutation",
                reply::started_deadline,
                call_id,
                &operation_id,
                common.clone(),
                move |requests, identity| {
                    let started = Started {
                        operation_id: &operation,
                        kind: &kind,
                        worktree_root: &worktree,
                        common_directory: &common,
                        background: mutation == Mutation::BackgroundFetch,
                    };
                    let (reply, marked) = self::started(
                        &markers, requests, &started, mutation, &call, epoch, identity,
                    );
                    if marked {
                        running.started(&operation, mutation);
                    }
                    reply
                },
            )?;
            Ok(None)
        }
        MutationRequest::Ended {
            operation_id,
            end_processes,
        } => {
            requests.ended(&operation_id, end_processes)?;
            markers.ended(&operation_id);
            running.ended(&operation_id);
            Ok(None)
        }
        MutationRequest::Resolved { marker_id } => {
            markers.resolved(&marker_id);
            Ok(None)
        }
    });
    match (handled, call_id) {
        (Ok(reply), _) => reply,
        (Err(code), Some(call_id)) => Some(reply::mutation_refused(call_id, code)),
        (Err(_), None) => None,
    }
}

/// The `trust` frame `revoke` (contract §7 "Trust approval store"). Returns the reply, or `None` when its walk sends it later.
fn revoke(
    trust: &Arc<Trust>,
    requests: &ProcessRequests,
    jobs: &Arc<Supervisor>,
    call_id: &str,
    common_directory: &Path,
) -> Option<Value> {
    // The path match needs no identity, so it comes before the walk (contract §6 "Walks").
    trust.revoke_path(common_directory);
    if !requests.identity_read_needed(common_directory, |guid| trust.holds_guid(guid)) {
        return Some(reply::revoke(call_id, 0));
    }
    let (trust, jobs, call) = (Arc::clone(trust), Arc::clone(jobs), call_id.to_string());
    let walked = requests.frame_walk(
        "trust",
        reply::revoke_deadline,
        call_id,
        "",
        common_directory.to_path_buf(),
        move |_, identity| {
            let ended = trust.revoke_identity(identity.as_ref(), |tag| jobs.revoke(tag));
            reply::revoke(&call, ended)
        },
    );
    walked
        .err()
        .map(|code| reply::trust_refused(call_id, code.into()))
}

/// Replies only after the marker file is flushed, or with the failure class (contract §6 "Recovery markers").
/// True when the reply carries a marker ID.
fn started(
    markers: &Markers,
    requests: &ProcessRequests,
    started: &Started,
    mutation: Mutation,
    call_id: &str,
    epoch: u64,
    identity: Option<PhysicalIdentity>,
) -> (Value, bool) {
    let reply = markers.started_with(started, epoch, &|_| identity.clone());
    // The tag is the identity that named the mutex (contract §6 "Lingering Jobs").
    let marked = if let StartedReply::Marker { identity, .. } = &reply {
        requests.tag(started.operation_id, mutation, identity.clone());
        true
    } else {
        false
    };
    (reply.reply(call_id), marked)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Writes one frame. A failed write closes the service stdin. False means that the service did not get the whole frame.
fn write(stdin: &Mutex<Option<File>>, body: &str) -> bool {
    let mut stdin = lock(stdin);
    let Some(pipe) = stdin.as_mut() else {
        return false;
    };
    let written = write_frame(pipe, body).is_ok();
    if !written {
        *stdin = None;
    }
    written
}

/// A service frame body after one strict decode, by its contract §1 kind.
#[derive(Debug, PartialEq)]
enum Routed {
    Renderer(ToRenderer),
    Process(Value),
    Handshake(Value),
    Mutation(Value),
    Trust(Value),
}

fn routed(body: &str) -> Option<Routed> {
    let frame = decode_strict(body)?;
    match frame.get("kind").and_then(Value::as_str) {
        Some("public") => renderer_frame(frame).map(Routed::Renderer),
        Some("process") => Some(Routed::Process(frame)),
        Some("handshake") => Some(Routed::Handshake(frame)),
        Some("mutation") => Some(Routed::Mutation(frame)),
        Some("trust") => Some(Routed::Trust(frame)),
        _ => None,
    }
}

/// The reply `{"kind":"handshake","handshake":{"sessionId":"<ID>"}}`. A failure reply gives `None`.
fn session_id(frame: &Value) -> Option<String> {
    let reply = frame.get("handshake")?.as_object()?;
    let session_id = reply.get("sessionId")?.as_str()?;
    (frame.as_object()?.len() == 2 && reply.len() == 1 && is_identifier(session_id))
        .then(|| session_id.to_string())
}

/// The inner object of a `{"kind":"<kind>","<kind>":{…}}` frame.
fn body<'a>(frame: &'a Value, kind: &str) -> Option<&'a Value> {
    if frame.as_object()?.len() != 2 {
        return None;
    }
    frame.get(kind).filter(|body| body.is_object())
}

fn call_id(request: &Value) -> Option<&str> {
    request
        .get("callId")
        .and_then(Value::as_str)
        .filter(|id| is_identifier(id))
}

/// The renderer form of a marker: exactly `markerId`, `kind`, `startedAt`, and `worktreeRoot` (contract §3 `getEnvironment`).
fn renderer_marker(marker: &Marker) -> Value {
    json!({
        "markerId": marker.marker_id,
        "kind": marker.kind,
        "startedAt": marker.started_at,
        "worktreeRoot": marker.worktree_root.to_string_lossy(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::bootstrap::tests::Hold;
    use crate::dialogs::tests::{Fake, Press};
    use crate::jobs::tests::{Fixture, eventually};
    use crate::links::tests::Recorder;
    use crate::process_requests::tests::uuid;

    const CALL: &str = "0f0f0f0f-0000-4000-8000-0000000000cc";
    const REPOSITORY: &str = "0f0f0f0f-0000-4000-8000-0000000000dd";
    const FIRST: &str = "0f0f0f0f-0000-4000-8000-0000000000e1";
    const SECOND: &str = "0f0f0f0f-0000-4000-8000-0000000000e2";
    const THIRD: &str = "0f0f0f0f-0000-4000-8000-0000000000e3";

    /// A key file picker that a `keyFiles` move overlaps: the move runs while the dialog is open.
    struct MoveDuringPick<'a> {
        fake: Fake,
        stores: &'a Stores,
        remote: &'a str,
        to: Option<&'a str>,
    }

    impl Native for MoveDuringPick<'_> {
        fn pick_executable(&self) -> Result<Option<PathBuf>, &'static str> {
            self.fake.pick_executable()
        }
        fn pick_folder(&self) -> Result<Option<PathBuf>, &'static str> {
            self.fake.pick_folder()
        }
        fn pick_parent_folder(&self) -> Result<Option<PathBuf>, &'static str> {
            self.fake.pick_parent_folder()
        }
        fn pick_titled_folder(&self, title: &str) -> Result<Option<PathBuf>, &'static str> {
            assert!(
                self.stores.settings.try_lock().is_ok(),
                "the settings lock is free while the picker is open"
            );
            self.fake.pick_titled_folder(title)
        }
        fn pick_file(&self, kind: dialogs::FileKind) -> Result<Option<PathBuf>, &'static str> {
            let key = "k".repeat(64);
            assert!(write_key_files(self.stores, &[key.as_str()], self.remote, self.to).is_some());
            self.fake.pick_file(kind)
        }
        fn pick_save_file(&self, name: &str) -> Result<Option<PathBuf>, &'static str> {
            self.fake.pick_save_file(name)
        }
        fn confirm(&self, confirmation: &dialogs::Confirmation) -> Option<i32> {
            self.fake.confirm(confirmation)
        }
        fn search_path(&self) -> Option<PathBuf> {
            self.fake.search_path()
        }
        fn program_files(&self) -> Option<PathBuf> {
            self.fake.program_files()
        }
    }

    #[test]
    fn a_key_file_pick_refuses_when_its_remote_is_renamed_or_removed_during_the_pick() {
        let fixture = Fixture::new();
        let stores = Stores {
            settings_path: fixture.path("settings.json"),
            settings: Mutex::new(Settings::default()),
            markers: Arc::new(Markers::open(&fixture.path("recovery"))),
            trust: Arc::new(Trust::open(&fixture.path("trust"))),
            current: Mutex::new(None),
            current_repository: Mutex::new(None),
            key_moves: Mutex::default(),
        };
        let key = "k".repeat(64);
        let pick = |remote: &str, moved: &str, to: Option<&str>| {
            let native = MoveDuringPick {
                fake: Fake {
                    file: Some(PathBuf::from(r"C:\keys\new.ppk")),
                    ..Fake::default()
                },
                stores: &stores,
                remote: moved,
                to,
            };
            let payload = json!({ "target": "remoteKey", "worktreeKey": key, "remote": remote });
            answer(&stores, &native, &[], "chooseSyncPath", &payload)
        };
        let saved = |stores: &Stores| lock(&stores.settings).sync.remote_key_files.clone();
        // A Rename of `origin` to `upstream` during the pick: the pick writes no entry under the old name.
        assert!(matches!(
            pick("origin", "origin", Some("upstream")),
            Err(Ended::Rejected("UNKNOWN_TARGET"))
        ));
        assert_eq!(saved(&stores), Vec::<KeyFile>::new());
        // A Remove of `origin` during the pick refuses the same way.
        assert!(matches!(
            pick("origin", "origin", None),
            Err(Ended::Rejected("UNKNOWN_TARGET"))
        ));
        // A move of another remote leaves the pick of `fork` in place.
        assert!(pick("fork", "origin", Some("upstream")).is_ok());
        assert_eq!(
            saved(&stores)
                .iter()
                .map(|file| file.remote.as_str())
                .collect::<Vec<_>>(),
            ["fork"]
        );
    }

    #[test]
    fn key_moves_cover_each_move_after_the_snapshot_and_refuse_past_the_bound() {
        let mut moves = KeyMoves::default();
        moves.record(&["a"], "origin");
        assert!(!moves.moved(1, "a", "origin"));
        assert!(moves.moved(0, "a", "origin"));
        assert!(!moves.moved(0, "b", "origin"));
        for _ in 0..KEY_MOVES {
            moves.record(&["b"], "fork");
        }
        // The log lost the `origin` move, so a pick from before it cannot be checked.
        assert!(moves.moved(0, "c", "other"));
        assert!(!moves.moved(1, "c", "other"));
    }

    #[test]
    fn merge_keeps_a_key_file_move_during_an_open_picker() {
        let file = |remote: &str, path: &str| KeyFile {
            worktree_key: "k".repeat(64),
            remote: remote.to_string(),
            path: PathBuf::from(path),
        };
        let mut current = SyncSettings {
            remote_key_files: vec![file("origin", "a.ppk"), file("fork", "b.ppk")],
            ..SyncSettings::default()
        };
        // The picker of `fork` opens on this copy.
        let before = current.clone();
        let mut after = before.clone();
        assert!(settings::set_key_file(&mut after, file("fork", "c.ppk")));
        // A rename of `origin` to `upstream` moves its entry while the picker is open.
        let worktree_key = "k".repeat(64);
        assert_eq!(
            settings::move_key_files(
                &mut current,
                &[worktree_key.as_str()],
                "origin",
                Some("upstream")
            ),
            1
        );
        merge(&mut current, &before, after);
        assert_eq!(
            current.remote_key_files,
            vec![file("upstream", "a.ppk"), file("fork", "c.ppk")]
        );
        // A stale clear of `fork` removes only `fork`.
        let before = SyncSettings {
            remote_key_files: vec![file("origin", "a.ppk"), file("fork", "c.ppk")],
            ..SyncSettings::default()
        };
        let mut after = before.clone();
        after
            .remote_key_files
            .retain(|saved| saved.remote != "fork");
        merge(&mut current, &before, after);
        assert_eq!(current.remote_key_files, vec![file("upstream", "a.ppk")]);
    }

    /// The frames that the process requests of a test shell send.
    type Sent = Arc<(Mutex<Vec<Value>>, std::sync::Condvar)>;

    /// The native stores, contexts, and process requests of one test shell. The fixture folder drops last.
    struct Shell {
        stores: Stores,
        contexts: Arc<Contexts>,
        requests: Arc<ProcessRequests>,
        jobs: Arc<Supervisor>,
        running: Arc<Running>,
        sent: Sent,
        launcher: Recorder,
        fixture: Fixture,
    }

    impl Shell {
        fn new() -> Shell {
            Shell::with_deadline(Duration::from_millis(WALK_DEADLINE_MS))
        }

        fn with_deadline(walk_deadline: Duration) -> Shell {
            let fixture = Fixture::new();
            let launch_directory = fixture.path("launch");
            std::fs::create_dir_all(&launch_directory).expect("launch directory");
            let contexts = Arc::new(Contexts::new(""));
            let jobs = Supervisor::start().expect("start the supervisor");
            let sent: Sent = Arc::default();
            let sink: ReplySink = {
                let sent = Arc::clone(&sent);
                Arc::new(move |body: String| {
                    let (list, changed) = &*sent;
                    list.lock()
                        .expect("sent")
                        .push(serde_json::from_str(&body).expect("frame"));
                    changed.notify_all();
                })
            };
            let requests = ProcessRequests::new(
                Config {
                    launch_directory,
                    base_environment: Vec::new(),
                    argument_prefix: Vec::new(),
                    walk_deadline,
                },
                Arc::clone(&contexts),
                Arc::clone(&jobs),
                sink,
            );
            Shell {
                stores: Stores {
                    settings_path: fixture.path("settings.json"),
                    settings: Mutex::new(Settings::default()),
                    markers: Arc::new(Markers::open(&fixture.path("recovery"))),
                    trust: Arc::new(Trust::open(&fixture.path("trust"))),
                    current: Mutex::new(None),
                    current_repository: Mutex::new(None),
                    key_moves: Mutex::default(),
                },
                contexts,
                requests,
                jobs,
                running: Arc::default(),
                sent,
                launcher: Recorder::returning(42),
                fixture,
            }
        }

        /// Takes the first sent frame for `call`. `None` after 10 s.
        fn take_sent(&self, call: &str) -> Option<Value> {
            let (list, changed) = &*self.sent;
            let deadline = Instant::now() + Duration::from_secs(10);
            let mut list = list.lock().expect("sent");
            loop {
                let found = list.iter().position(|frame| {
                    frame
                        .as_object()
                        .and_then(|frame| frame.values().find_map(|v| v.get("callId")))
                        == Some(&json!(call))
                });
                if let Some(at) = found {
                    return Some(list.remove(at));
                }
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return None;
                }
                list = changed.wait_timeout(list, left).expect("sent").0;
            }
        }

        /// The reply body of a frame handler: its return value, or the frame that a walk sends later.
        fn answer(&self, kind: &str, call: &str, returned: Option<Value>) -> Option<Value> {
            returned.or_else(|| self.take_sent(call).map(|frame| frame[kind].clone()))
        }

        fn folder(&self, name: &str) -> PathBuf {
            let path = self.fixture.path(name);
            std::fs::create_dir_all(&path).expect("folder");
            path
        }

        fn prepare(
            &self,
            native: &Fake,
            operation: &str,
            payload: Value,
        ) -> Result<Option<Prepared>, Ended> {
            prepare(
                &self.stores,
                native,
                &self.contexts,
                &self.requests,
                operation,
                &payload,
            )
        }

        fn finish(
            &self,
            native: &Fake,
            operation: &str,
            prepared: &Prepared,
            response: Value,
        ) -> Value {
            finish(
                &self.stores,
                native,
                &self.requests,
                &self.contexts,
                &self.launcher,
                operation,
                prepared,
                response,
            )
        }

        fn mutation(&self, request: Value) -> Option<Value> {
            mutation(
                &self.stores.markers,
                &self.running,
                &self.requests,
                &request,
            )
        }

        fn started(&self, operation: &str, worktree: &Path) -> Option<Value> {
            let returned = self.mutation(started_frame(CALL, operation, worktree));
            self.answer("mutation", CALL, returned)
        }

        fn ended(&self, operation: &str) -> Option<Value> {
            self.mutation(
                json!({ "type": "ended", "operationId": operation, "endProcesses": false }),
            )
        }

        fn marker_files(&self) -> usize {
            std::fs::read_dir(self.fixture.path("recovery"))
                .expect("recovery folder")
                .count()
        }
    }

    impl Drop for Shell {
        fn drop(&mut self) {
            self.jobs.close_all();
            self.jobs.shutdown();
        }
    }

    #[test]
    fn a_refused_identity_read_rejects_with_its_code_and_a_canceled_picker_cancels() {
        let shell = Shell::new();
        let deleted = shell.fixture.path("deleted-after-pick");
        let picked = Fake {
            folder: Some(deleted.clone()),
            ..Fake::default()
        };
        assert_eq!(
            shell.prepare(&picked, "chooseRepository", json!({})),
            Err(Ended::Rejected("UNSUPPORTED_REPOSITORY"))
        );
        lock(&shell.stores.settings).last_repository = Some(deleted);
        assert_eq!(
            shell.prepare(&Fake::default(), "restoreWorkspace", json!({})),
            Err(Ended::Rejected("UNSUPPORTED_REPOSITORY")),
            "a deleted last repository"
        );
        assert_eq!(
            shell.prepare(&Fake::default(), "chooseRepository", json!({})),
            Ok(None),
            "a canceled picker"
        );
        let failed = Fake {
            pick_failure: Some(dialogs::PICKER_FAILED),
            ..Fake::default()
        };
        assert_eq!(
            shell.prepare(&failed, "chooseRepository", json!({})),
            Err(Ended::Rejected("PICKER_FAILED")),
            "a failed picker call"
        );
        let repository = shell.folder("repo");
        let picked = Fake {
            folder: Some(repository.clone()),
            ..Fake::default()
        };
        let prepared = shell
            .prepare(&picked, "chooseRepository", json!({}))
            .expect("prepare")
            .expect("a context");
        let bootstrap_id = prepared.payload["bootstrapId"]
            .as_str()
            .expect("bootstrapId");
        assert_eq!(prepared.payload, json!({ "bootstrapId": bootstrap_id }));
        assert_eq!(prepared.path, Some(repository));
    }

    #[test]
    fn a_startup_registration_saves_the_new_resolved_file_version_and_digest_and_keeps_the_selected_path()
     {
        let shell = Shell::new();
        let wrapper = shell.folder("Git\\cmd").join("git.exe");
        std::fs::write(&wrapper, "wrapper").expect("wrapper");
        let old = shell
            .fixture
            .path("Git\\mingw64\\libexec\\git-core\\git.exe");
        let new = shell
            .fixture
            .path("Git\\ucrt64\\libexec\\git-core\\git.exe");
        let (old_digest, new_digest) = ("a".repeat(64), "b".repeat(64));
        lock(&shell.stores.settings).git = Some(SavedGit {
            selected_path: wrapper.clone(),
            executable_path: old,
            version: "2.55.0.windows.3".to_string(),
            digest: old_digest,
        });
        let upgraded = ConfirmedGit {
            selected_path: wrapper.clone(),
            executable_path: new.clone(),
            version: "2.56.0.windows.1".to_string(),
            digest: new_digest.clone(),
        };
        save_startup_git(&shell.stores, upgraded.clone());
        let expected = SavedGit {
            selected_path: wrapper.clone(),
            executable_path: new.clone(),
            version: "2.56.0.windows.1".to_string(),
            digest: new_digest.clone(),
        };
        assert_eq!(
            settings::load(&shell.stores.settings_path).git,
            Some(expected.clone())
        );
        assert_eq!(lock(&shell.stores.settings).git, Some(expected));
        // The next handshake carries the saved fields, so the next start reports no update.
        let saved = dialogs::startup_context(
            &lock(&shell.stores.settings).clone(),
            &shell.contexts,
            Instant::now(),
        )
        .expect("savedGit");
        assert_eq!(
            (
                &saved["selectedPath"],
                &saved["executablePath"],
                &saved["version"],
                &saved["digest"]
            ),
            (
                &json!(wrapper),
                &json!(new),
                &json!("2.56.0.windows.1"),
                &json!(new_digest)
            )
        );
        // An unchanged Git writes nothing.
        std::fs::remove_file(&shell.stores.settings_path).expect("remove settings");
        save_startup_git(&shell.stores, upgraded);
        assert!(
            !shell.stores.settings_path.exists(),
            "an unchanged Git writes no file"
        );
    }

    #[test]
    fn a_successful_choose_repository_saves_the_native_context_path() {
        let shell = Shell::new();
        let repository = shell.folder("repo");
        let picked = Fake {
            folder: Some(repository.clone()),
            ..Fake::default()
        };
        let prepared = shell
            .prepare(&picked, "chooseRepository", json!({}))
            .expect("prepare")
            .expect("a context");
        let failed =
            json!({ "requestId": CALL, "state": "failed", "code": "REPOSITORY_UNAVAILABLE" });
        assert_eq!(
            shell.finish(&picked, "chooseRepository", &prepared, failed.clone()),
            failed
        );
        assert_eq!(
            settings::load(&shell.stores.settings_path).last_repository,
            None,
            "a failed result saves nothing"
        );
        // The service result never names the path that the shell saves.
        let succeeded = json!({ "requestId": CALL, "state": "succeeded", "result": { "repositoryId": REPOSITORY, "worktreeRoot": "C:\\elsewhere" } });
        assert_eq!(
            shell.finish(&picked, "chooseRepository", &prepared, succeeded.clone()),
            succeeded
        );
        assert_eq!(
            lock(&shell.stores.settings).last_repository,
            Some(repository.clone())
        );
        assert_eq!(
            settings::load(&shell.stores.settings_path).last_repository,
            Some(repository),
            "the settings file holds the path"
        );
    }

    // ---- Recent repositories (contract §3 "Recent repositories") ----

    /// The answer of a recent-list operation, as the 001 tests read it.
    fn recent_answer(
        stores: &Stores,
        operation: &str,
        payload: &Value,
    ) -> Result<Value, &'static str> {
        match answer(stores, &Fake::default(), &[], operation, payload) {
            Ok(Some(result)) => Ok(result),
            Err(Ended::Rejected(code)) => Err(code),
            other => panic!("{other:?}"),
        }
    }

    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn registered(root: &str, key: &str) -> Value {
        json!({ "requestId": CALL, "state": "succeeded", "result": { "repositoryId": REPOSITORY, "generation": 0, "worktreeKey": key, "worktreeRoot": root } })
    }

    impl Shell {
        fn recent(&self) -> Vec<(PathBuf, String)> {
            lock(&self.stores.settings)
                .recent
                .iter()
                .map(|entry| (entry.worktree_root.clone(), entry.worktree_key.clone()))
                .collect()
        }

        fn entry_id(&self, at: usize) -> String {
            lock(&self.stores.settings).recent[at].entry_id.clone()
        }

        fn remember(&self, root: &Path, key: &str) {
            let mut settings = lock(&self.stores.settings);
            settings::remember_recent(
                &mut settings,
                root.to_path_buf(),
                key.to_string(),
                "2026-10-11T10:00:00.000000000Z".to_string(),
            );
        }
    }

    #[test]
    fn each_successful_registration_stores_the_result_root_and_key_and_a_failure_stores_nothing() {
        let shell = Shell::new();
        let repository = shell.folder("repo");
        let picked = Fake {
            folder: Some(repository.clone()),
            ..Fake::default()
        };
        let prepared = shell
            .prepare(&picked, "chooseRepository", json!({}))
            .expect("prepare")
            .expect("a context");
        let failed =
            json!({ "requestId": CALL, "state": "failed", "code": "REPOSITORY_UNAVAILABLE" });
        shell.finish(&picked, "chooseRepository", &prepared, failed);
        assert_eq!(shell.recent(), [], "a failed result stores nothing");
        // The service result supplies the Git-resolved root, which can differ from the picked folder.
        let resolved = "C:\\resolved\\repo";
        let response = registered(resolved, KEY);
        assert_eq!(
            shell.finish(&picked, "chooseRepository", &prepared, response.clone()),
            response
        );
        assert_eq!(shell.recent(), [(PathBuf::from(resolved), KEY.to_string())]);
        let first = shell.entry_id(0);
        let saved = settings::load(&shell.stores.settings_path);
        assert_eq!(
            saved
                .recent
                .iter()
                .map(|e| (e.worktree_root.clone(), e.worktree_key.clone()))
                .collect::<Vec<_>>(),
            shell.recent(),
            "the settings file holds the entry"
        );
        assert!(settings::utc_time(&saved.recent[0].opened_at).is_some());
        // `restoreWorkspace` of the same worktree replaces the entry.
        lock(&shell.stores.settings).last_repository = Some(repository.clone());
        let restored = shell
            .prepare(&Fake::default(), "restoreWorkspace", json!({}))
            .expect("prepare")
            .expect("a context");
        shell.finish(
            &Fake::default(),
            "restoreWorkspace",
            &restored,
            registered(resolved, KEY),
        );
        assert_eq!(shell.recent(), [(PathBuf::from(resolved), KEY.to_string())]);
        assert_ne!(shell.entry_id(0), first, "a replaced entry gets a new ID");
    }

    #[test]
    fn an_open_forwards_a_discovery_context_of_the_stored_root_and_refreshes_its_entry() {
        let shell = Shell::new();
        let repository = shell.folder("repo");
        shell.remember(&repository, KEY);
        let entry_id = shell.entry_id(0);
        let open = json!({ "entryId": entry_id });
        let prepared = shell
            .prepare(&Fake::default(), "openRecentRepository", open.clone())
            .expect("prepare")
            .expect("a context");
        let bootstrap_id = prepared.payload["bootstrapId"]
            .as_str()
            .expect("bootstrapId")
            .to_string();
        assert_eq!(prepared.payload, json!({ "bootstrapId": bootstrap_id }));
        assert_eq!(prepared.path, Some(repository.clone()));
        let context = shell
            .contexts
            .get(&bootstrap_id, Instant::now())
            .expect("live context");
        assert_eq!(
            (context.kind, context.path),
            (
                crate::bootstrap::ContextKind::RepositoryDiscovery,
                repository.clone()
            )
        );
        let root = repository.to_string_lossy().to_string();
        shell.finish(
            &Fake::default(),
            "openRecentRepository",
            &prepared,
            registered(&root, KEY),
        );
        assert_eq!(shell.recent(), [(repository.clone(), KEY.to_string())]);
        assert_eq!(
            lock(&shell.stores.settings).last_repository,
            Some(repository),
            "an open from the list is an explicit open"
        );
        assert_eq!(
            shell.prepare(&Fake::default(), "openRecentRepository", open),
            Err(Ended::Rejected("UNKNOWN_TARGET")),
            "the ID of the replaced entry"
        );
    }

    #[test]
    fn an_open_of_an_unknown_entry_or_a_not_found_windows_folder_forwards_nothing() {
        let shell = Shell::new();
        assert_eq!(
            shell.prepare(
                &Fake::default(),
                "openRecentRepository",
                json!({ "entryId": "0f0f0f0f-0000-4000-8000-0000000000ff" })
            ),
            Err(Ended::Rejected("UNKNOWN_TARGET"))
        );
        let gone = shell.fixture.path("gone");
        shell.remember(&gone, KEY);
        let path = gone.to_string_lossy().to_string();
        assert_eq!(
            shell.prepare(
                &Fake::default(),
                "openRecentRepository",
                json!({ "entryId": shell.entry_id(0) })
            ),
            Err(Ended::Failed(
                "REPOSITORY_UNAVAILABLE",
                json!({
                    "reason": "absent",
                    "path": path,
                    "text": format!("Arbareto cannot find this folder: {path}."),
                    "remedy": { "text": "Remove it from the list, or open the folder from its new place." },
                })
            ))
        );
        assert_eq!(shell.recent().len(), 1, "a failed open keeps the entry");
    }

    /// No WSL process runs: the context of a WSL root reads no identity (gaps.md W1).
    #[test]
    fn an_open_of_a_wsl_entry_starts_no_process_at_context_creation() {
        let shell = Shell::new();
        let root = PathBuf::from(r"\\wsl.localhost\NoSuchDistro-T343\home\me\repo");
        shell.remember(&root, KEY);
        let prepared = shell
            .prepare(
                &Fake::default(),
                "openRecentRepository",
                json!({ "entryId": shell.entry_id(0) }),
            )
            .expect("prepare")
            .expect("a context");
        assert_eq!(prepared.path, Some(root));
        assert!(
            shell.sent.0.lock().expect("sent").is_empty(),
            "no process frame"
        );
    }

    /// A service exit releases every workspace: no entry is current, and the title names no repository.
    #[test]
    fn a_service_exit_clears_the_current_key_and_gives_the_title_without_a_workspace() {
        let shell = Shell::new();
        let repository = shell.folder("repo");
        shell.remember(&repository, KEY);
        *lock(&shell.stores.current) = Some(KEY.to_string());
        let current = || {
            recent_answer(&shell.stores, "listRecentRepositories", &json!({})).expect("list")["entries"][0]
                ["current"]
                .clone()
        };
        assert_eq!(current(), json!(true));
        assert_eq!(release_workspaces(Some(&shell.stores)), "Arbareto");
        assert_eq!(*lock(&shell.stores.current), None);
        assert_eq!(current(), json!(false));
        assert_eq!(
            release_workspaces(None),
            "Arbareto",
            "an exit before connect"
        );
    }

    /// Contract §3 `listRecentRepositories`: `current` comes from the key of the last succeeded registration.
    #[test]
    fn the_list_marks_the_entry_of_the_open_workspace_by_its_key_not_its_path_text() {
        let shell = Shell::new();
        let other = "f".repeat(64);
        let repository = shell.folder("repo");
        shell.remember(&shell.folder("other"), &other);
        let picked = Fake {
            folder: Some(repository.clone()),
            ..Fake::default()
        };
        let prepared = shell
            .prepare(&picked, "chooseRepository", json!({}))
            .expect("prepare")
            .expect("a context");
        let root = repository.to_string_lossy().replace('\\', "/");
        shell.finish(
            &picked,
            "chooseRepository",
            &prepared,
            registered(&root, KEY),
        );
        let currents = || -> Vec<(String, Value)> {
            let list =
                recent_answer(&shell.stores, "listRecentRepositories", &json!({})).expect("list");
            list["entries"]
                .as_array()
                .expect("entries")
                .iter()
                .map(|e| {
                    (
                        e["path"].as_str().expect("path").to_string(),
                        e["current"].clone(),
                    )
                })
                .filter(|(_, current)| *current == json!(true))
                .collect()
        };
        assert_eq!(currents(), [(root.clone(), json!(true))], "only one entry");
        // A failed registration keeps the open workspace.
        let failed =
            json!({ "requestId": CALL, "state": "failed", "code": "REPOSITORY_UNAVAILABLE" });
        shell.finish(&picked, "chooseRepository", &prepared, failed);
        assert_eq!(currents(), [(root.clone(), json!(true))]);
        // The same folder under another path text keeps its key, so it stays current.
        let backslashes = root.replace('/', "\\");
        shell.finish(
            &picked,
            "chooseRepository",
            &prepared,
            registered(&backslashes, KEY),
        );
        assert_eq!(currents(), [(backslashes, json!(true))]);
        assert_eq!(shell.recent().len(), 2);
    }

    #[test]
    fn the_list_and_a_removal_answer_natively_and_a_removal_changes_no_repository_file() {
        let shell = Shell::new();
        let repository = shell.folder("repo");
        std::fs::write(repository.join("file.txt"), "keep").expect("file");
        shell.remember(&repository, KEY);
        let list =
            recent_answer(&shell.stores, "listRecentRepositories", &json!({})).expect("list");
        assert_eq!(
            list,
            settings::recent_list(&lock(&shell.stores.settings), None)
        );
        assert_eq!(list["entries"].as_array().map(Vec::len), Some(1));
        assert_eq!(
            list["entries"][0]["current"],
            json!(false),
            "no open workspace"
        );
        let unknown = json!({ "entryId": "0f0f0f0f-0000-4000-8000-0000000000ff" });
        assert_eq!(
            recent_answer(&shell.stores, "removeRecentRepository", &unknown),
            Err("UNKNOWN_TARGET")
        );
        let entry_id = shell.entry_id(0);
        let removed = recent_answer(
            &shell.stores,
            "removeRecentRepository",
            &json!({ "entryId": entry_id }),
        )
        .expect("remove");
        assert_eq!(removed, json!({ "entries": [] }));
        assert_eq!(
            std::fs::read_to_string(repository.join("file.txt")).expect("file"),
            "keep"
        );
        assert_eq!(
            std::fs::read_dir(&repository).expect("folder").count(),
            1,
            "the repository folder is unchanged"
        );
        assert_eq!(settings::load(&shell.stores.settings_path).recent, []);
        assert_eq!(
            recent_answer(
                &shell.stores,
                "removeRecentRepository",
                &json!({ "entryId": entry_id })
            ),
            Err("UNKNOWN_TARGET"),
            "the ID of a removed entry"
        );
    }

    #[test]
    fn the_title_names_the_last_folder_of_the_worktree_root() {
        assert_eq!(
            window_title(Some(Path::new(r"C:\src\arbareto"))),
            "arbareto - Arbareto"
        );
        // A Windows root in the form that Git prints.
        assert_eq!(
            window_title(Some(Path::new("C:/src/arbareto"))),
            "arbareto - Arbareto"
        );
        assert_eq!(
            window_title(Some(Path::new(
                r"\\wsl.localhost\Ubuntu-24.04\home\me\repo"
            ))),
            "repo - Arbareto"
        );
        assert_eq!(
            window_title(Some(Path::new(r"\\wsl$\Ubuntu\home\me\repo"))),
            "repo - Arbareto"
        );
        assert_eq!(window_title(None), "Arbareto");
    }

    #[test]
    fn a_dismissal_of_a_deleted_repository_forwards_only_the_marker_id() {
        let shell = Shell::new();
        let worktree = shell.folder("repo");
        shell.folder("repo\\.git");
        let reply = shell.started(FIRST, &worktree).expect("started reply");
        let marker_id = reply["markerId"].as_str().expect("markerId").to_string();
        assert_eq!(shell.ended(FIRST), None);
        let dismiss = json!({ "markerId": marker_id });
        let prepared = shell
            .prepare(&Fake::default(), "dismissRecoveryMarker", dismiss.clone())
            .expect("prepare")
            .expect("payload");
        assert!(
            prepared.payload["bootstrapId"].is_string(),
            "an existing repository gets a discovery context"
        );
        std::fs::remove_dir_all(&worktree).expect("delete the repository");
        let prepared = shell
            .prepare(&Fake::default(), "dismissRecoveryMarker", dismiss.clone())
            .expect("prepare")
            .expect("payload");
        assert_eq!(
            prepared,
            Prepared {
                payload: dismiss,
                path: None
            }
        );
        let allowed = json!({ "requestId": CALL, "state": "succeeded", "result": {} });
        let native = Fake::pressing(&[Press::Label("Dismiss")]);
        assert_eq!(
            shell.finish(&native, "dismissRecoveryMarker", &prepared, allowed.clone()),
            allowed
        );
        assert_eq!(shell.marker_files(), 0, "Dismiss deletes the marker file");
    }

    #[test]
    fn the_handshake_lists_damaged_markers_apart_from_the_unloaded_count() {
        let shell = Shell::new();
        std::fs::write(shell.folder("recovery").join("broken.json"), "{").expect("write");
        let facts = Facts {
            platform_scope: "other",
            os_build: 26200,
            webview2_version: "154.0.4258.53".to_string(),
        };
        let frame: Value = serde_json::from_str(&handshake_frame(
            &facts,
            &shell.stores,
            &shell.contexts,
            false,
        ))
        .expect("JSON");
        let handshake = &frame["handshake"];
        let mut keys: Vec<&str> = handshake
            .as_object()
            .expect("object")
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "buildIdentity",
                "damagedMarkers",
                "markers",
                "osBuild",
                "platformScope",
                "restarted",
                "trustRecords",
                "unloadedMarkers",
                "version",
                "webView2Version"
            ]
        );
        assert_eq!(handshake["markers"], json!([]));
        assert_eq!(handshake["unloadedMarkers"], json!(0));
        let damaged = handshake["damagedMarkers"].as_array().expect("array");
        assert_eq!(damaged.len(), 1);
        assert_eq!(damaged[0]["fileName"], json!("broken.json"));
        assert!(damaged[0]["markerId"].as_str().is_some_and(is_identifier));
        assert_eq!(damaged[0].as_object().map(|fields| fields.len()), Some(2));
    }

    #[test]
    fn the_handshake_frame_fits_the_generated_handshake_type() {
        let shell = Shell::new();
        std::fs::write(shell.folder("recovery").join("broken.json"), "{").expect("write");
        let facts = Facts {
            platform_scope: "qualification-target",
            os_build: 26200,
            webview2_version: "154.0.4258.53".to_string(),
        };
        for restarted in [false, true] {
            let frame: Value = serde_json::from_str(&handshake_frame(
                &facts,
                &shell.stores,
                &shell.contexts,
                restarted,
            ))
            .expect("JSON");
            assert_eq!(
                crate::schema::handshake(&frame["handshake"]).map(drop),
                Ok(())
            );
            assert_eq!(frame["handshake"]["restarted"], json!(restarted));
        }
    }

    #[test]
    fn the_restarted_handshake_carries_the_markers_and_a_new_saved_git_context() {
        let shell = Shell::new();
        std::fs::write(shell.folder("recovery").join("broken.json"), "{").expect("write");
        let git = shell.fixture.path("git.exe");
        std::fs::write(&git, "").expect("git file");
        lock(&shell.stores.settings).git = Some(SavedGit {
            selected_path: git.clone(),
            executable_path: git,
            version: "2.55.0.windows.1".to_string(),
            digest: "0".repeat(64),
        });
        let facts = Facts {
            platform_scope: "qualification-target",
            os_build: 26200,
            webview2_version: "154.0.4258.53".to_string(),
        };
        let frame = |restarted| -> Value {
            serde_json::from_str(&handshake_frame(
                &facts,
                &shell.stores,
                &shell.contexts,
                restarted,
            ))
            .expect("JSON")
        };
        let first = frame(false);
        let restarted = frame(true)["handshake"].clone();
        assert_eq!(restarted["restarted"], json!(true));
        assert_eq!(
            restarted["damagedMarkers"].as_array().map(Vec::len),
            Some(1)
        );
        let first_id = first["handshake"]["savedGit"]["bootstrapId"].as_str();
        let restarted_id = restarted["savedGit"]["bootstrapId"].as_str();
        assert!(restarted_id.is_some_and(is_identifier), "{restarted}");
        assert_ne!(first_id, restarted_id, "a new startup context");
    }

    #[test]
    fn a_damaged_marker_dismissal_forwards_only_the_marker_id_and_deletes_after_dismiss() {
        let shell = Shell::new();
        std::fs::write(shell.folder("recovery").join("broken.json"), "{").expect("write");
        let marker_id = shell.stores.markers.scan().damaged[0].marker_id.clone();
        let dismiss = json!({ "markerId": marker_id });
        let prepared = shell
            .prepare(&Fake::default(), "dismissRecoveryMarker", dismiss.clone())
            .expect("prepare")
            .expect("payload");
        assert_eq!(
            prepared,
            Prepared {
                payload: dismiss,
                path: None
            }
        );
        let allowed = json!({ "requestId": CALL, "state": "succeeded", "result": {} });
        assert_eq!(
            shell.finish(
                &Fake::pressing(&[Press::Label("Cancel")]),
                "dismissRecoveryMarker",
                &prepared,
                allowed.clone()
            ),
            json!({ "requestId": CALL, "state": "canceled", "code": "CANCELED" })
        );
        assert_eq!(shell.marker_files(), 1, "Cancel keeps the file");
        let native = Fake::pressing(&[Press::Label("Dismiss")]);
        assert_eq!(
            shell.finish(&native, "dismissRecoveryMarker", &prepared, allowed.clone()),
            allowed
        );
        assert_eq!(shell.marker_files(), 0, "Dismiss deletes the file");
    }

    #[test]
    fn a_started_frame_without_a_readable_identity_gets_failure_other_and_starts_nothing() {
        let shell = Shell::new();
        assert_eq!(
            shell.started(FIRST, &shell.fixture.path("gone")),
            Some(
                json!({ "type": "started", "callId": CALL, "failure": "other", "folder": shell.fixture.path("recovery") })
            )
        );
        assert_eq!(shell.marker_files(), 0, "no marker");
        assert_eq!(
            shell.requests.ended(FIRST, false),
            Err(crate::process_requests::Code::InvalidRequest),
            "no started mutation"
        );
    }

    #[test]
    fn a_mutation_counts_as_running_from_its_marker_reply_to_ended() {
        let shell = Shell::new();
        assert!(shell.started(FIRST, &shell.fixture.path("gone")).is_some());
        assert!(shell.running.mutations().is_empty(), "a failure reply");
        let worktree = shell.folder("repo");
        shell.folder("repo\\.git");
        assert!(shell.started(SECOND, &worktree).expect("reply")["markerId"].is_string());
        assert_eq!(shell.running.mutations(), [Mutation::Commit]);
        assert_eq!(
            shell.started(THIRD, &worktree),
            Some(json!({ "type": "started", "callId": CALL, "busy": true }))
        );
        assert_eq!(shell.ended(THIRD), None);
        assert_eq!(
            shell.running.mutations(),
            [Mutation::Commit],
            "a busy reply"
        );
        assert_eq!(shell.ended(SECOND), None);
        assert!(shell.running.mutations().is_empty(), "ended");
    }

    /// Feature 027 contract Δ4: `background: true` fits only a `sync` fetch. The run takes its marker but no close prompt entry.
    #[test]
    fn a_background_fetch_takes_a_marker_and_stays_out_of_the_close_list() {
        let shell = Shell::new();
        let worktree = shell.folder("repo");
        shell.folder("repo\\.git");
        let mut frame = started_frame(CALL, FIRST, &worktree);
        frame["background"] = json!(true);
        assert_eq!(
            shell.mutation(frame.clone()),
            Some(reply::mutation_refused(CALL, MutationCode::InvalidRequest)),
            "kind commit"
        );
        frame["kind"] = json!("sync");
        frame["action"] = json!("fetch");
        frame["background"] = json!(false);
        assert_eq!(
            shell.mutation(frame.clone()),
            Some(reply::mutation_refused(CALL, MutationCode::InvalidRequest)),
            "background false"
        );
        frame["background"] = json!(true);
        let returned = shell.mutation(frame);
        assert!(shell.answer("mutation", CALL, returned).expect("reply")["markerId"].is_string());
        assert!(shell.running.mutations().is_empty());
        assert_eq!(shell.ended(FIRST), None);
    }

    /// Feature 027 contract Δ4: a background `started` frame keeps the yield event.
    /// A user take of another instance sets it, the frame owner gets one `yield`, and the take follows the release.
    #[test]
    fn a_background_started_frame_yields_once_to_a_user_take_of_another_instance() {
        let shell = Shell::new();
        let worktree = shell.folder("repo");
        let common = shell.folder("repo\\.git");
        let (sender, yields) = mpsc::channel();
        shell
            .stores
            .markers
            .set_yield(Box::new(move |operation_id| {
                let _ = sender.send(operation_id.to_string());
            }));
        let mut frame = started_frame(CALL, FIRST, &worktree);
        frame["kind"] = json!("sync");
        frame["action"] = json!("fetch");
        frame["background"] = json!(true);
        let returned = shell.mutation(frame);
        assert!(shell.answer("mutation", CALL, returned).expect("reply")["markerId"].is_string());
        let other = Markers::open(&shell.folder("other"));
        let identity = |path: &Path| {
            crate::bootstrap::read_identity(path)
                .ok()
                .map(PhysicalIdentity::Windows)
        };
        let (reply, (yielded, yields)) = std::thread::scope(|scope| {
            let holder = &shell;
            let service = scope.spawn(move || {
                let yielded = yields.recv_timeout(Duration::from_secs(10)).expect("yield");
                assert_eq!(holder.ended(&yielded), None);
                (yielded, yields)
            });
            let started = Started {
                operation_id: SECOND,
                kind: "commit",
                worktree_root: &worktree,
                common_directory: &common,
                background: false,
            };
            let reply = other.started_with(&started, other.epoch(), &identity);
            (reply, service.join().expect("service"))
        });
        assert_eq!(yielded, FIRST);
        assert!(matches!(reply, StartedReply::Marker { .. }), "{reply:?}");
        assert_eq!(yields.try_iter().count(), 0, "one yield");
        other.ended(SECOND);
    }

    /// T339 (d): the close prompt names an unstage by the direction of the `started` frame (contract §6 "Mutation frames").
    #[test]
    fn a_hunk_action_counts_as_running_with_its_direction_and_needs_one() {
        let shell = Shell::new();
        let worktree = shell.folder("repo");
        shell.folder("repo\\.git");
        let mut frame = started_frame(CALL, FIRST, &worktree);
        frame["kind"] = json!("applyHunk");
        assert_eq!(
            shell.mutation(frame.clone()),
            Some(reply::mutation_refused(CALL, MutationCode::InvalidRequest)),
            "no direction"
        );
        frame["direction"] = json!("unstage");
        let returned = shell.mutation(frame);
        assert!(shell.answer("mutation", CALL, returned).expect("reply")["markerId"].is_string());
        assert_eq!(shell.running.mutations(), [Mutation::HunkUnstaging]);
    }

    #[test]
    fn only_an_ended_frame_after_a_marker_reply_releases_the_mutex() {
        let shell = Shell::new();
        let worktree = shell.folder("repo");
        shell.folder("repo\\.git");
        let busy = Some(json!({ "type": "started", "callId": CALL, "busy": true }));
        assert!(shell.started(FIRST, &worktree).expect("reply")["markerId"].is_string());
        assert_eq!(shell.started(SECOND, &worktree), busy, "the mutex is held");
        assert_eq!(shell.ended(SECOND), None);
        assert_eq!(
            shell.started(THIRD, &worktree),
            busy,
            "a busy mutation ends nothing"
        );
        assert_eq!(shell.ended(FIRST), None);
        assert!(
            shell.started(THIRD, &worktree).expect("reply")["markerId"].is_string(),
            "ended released the mutex"
        );
    }

    fn started_frame(call: &str, operation: &str, worktree: &Path) -> Value {
        json!({
            "type": "started", "callId": call, "operationId": operation, "repositoryId": REPOSITORY,
            "kind": "commit", "worktreeRoot": worktree, "commonDirectory": worktree.join(".git"),
        })
    }

    /// Runs `handler` on another thread. False when it still runs after 5 s. The hold then goes, so the thread ends.
    fn returns_at_once<T: Send>(
        hold: &mut Option<Hold>,
        handler: impl FnOnce() -> T + Send,
    ) -> (bool, T) {
        std::thread::scope(|scope| {
            let handle = scope.spawn(handler);
            let returned = eventually(Duration::from_secs(5), || handle.is_finished());
            if !returned {
                hold.take();
            }
            (returned, handle.join().expect("handler"))
        })
    }

    #[test]
    fn a_started_frame_whose_open_waits_never_blocks_the_reader_and_replies_deadline() {
        let shell = Shell::with_deadline(Duration::from_secs(2));
        let worktree = shell.folder("repo");
        let common = shell.folder("repo\\.git");
        let mut hold = Some(Hold::new(&common));
        let call = uuid();
        let (returned, reply) = returns_at_once(&mut hold, || {
            shell.mutation(started_frame(&call, FIRST, &worktree))
        });
        assert!(returned, "the frame reader never waits on the open");
        assert_eq!(reply, None, "the walk sends the reply");
        assert_eq!(
            shell.take_sent(&call),
            Some(
                json!({ "kind": "mutation", "mutation": { "type": "started", "callId": call, "deadline": "deadline" } })
            )
        );
        assert_eq!(shell.marker_files(), 0, "no marker");
        drop(hold);
        assert!(
            shell.started(SECOND, &worktree).expect("reply")["markerId"].is_string(),
            "the deadline took no mutex"
        );
    }

    /// Writes a stored trust record of the worktree with that common directory.
    fn approve(shell: &Shell, worktree: &Path, admin_directory: &Path, common: &Path) {
        let confirmed = shell.stores.trust.confirm_with(
            &Confirm {
                worktree_root: worktree.to_path_buf(),
                admin_directory: admin_directory.to_path_buf(),
                common_directory: common.to_path_buf(),
                git_selected_path: shell.fixture.path("git.exe"),
                action: "commit".to_string(),
                details: json!({}),
            },
            &crate::bootstrap::native_identity,
            |_| true,
        );
        assert!(
            matches!(confirmed, settings::Confirmed::Approved { record: Some(_) }),
            "stored"
        );
    }

    #[test]
    fn a_revoke_frame_deletes_the_path_records_at_once_and_replies_deadline_while_its_open_waits() {
        let shell = Shell::with_deadline(Duration::from_secs(2));
        let main = shell.folder("main");
        let common = shell.folder("main\\.git");
        let link = shell.fixture.path("link");
        assert!(
            crate::process_requests::tests::junction(&link, &common),
            "junction"
        );
        let linked = shell.folder("linked");
        let linked_git = shell.folder("linked\\gitdir");
        approve(&shell, &main, &common, &common);
        approve(&shell, &linked, &linked_git, &link);
        assert_eq!(shell.stores.trust.records().len(), 2);
        let mut hold = Some(Hold::new(&common));
        let call = uuid();
        let (returned, reply) = returns_at_once(&mut hold, || {
            revoke(
                &shell.stores.trust,
                &shell.requests,
                &shell.jobs,
                &call,
                &common,
            )
        });
        assert!(returned, "the frame reader never waits on the open");
        assert_eq!(reply, None, "the walk sends the reply");
        assert_eq!(
            shell.stores.trust.records().len(),
            1,
            "the record with that path goes before the walk"
        );
        assert_eq!(
            shell.take_sent(&call),
            Some(
                json!({ "kind": "trust", "trust": { "type": "revoke", "callId": call, "deadline": "deadline" } })
            )
        );
        assert_eq!(
            shell.stores.trust.records().len(),
            1,
            "the record with only that identity stays at the deadline"
        );
        drop(hold);
        let again = uuid();
        let returned = revoke(
            &shell.stores.trust,
            &shell.requests,
            &shell.jobs,
            &again,
            &common,
        );
        assert_eq!(
            shell.answer("trust", &again, returned),
            Some(json!({ "type": "revoke", "callId": again, "endedProcesses": 0 }))
        );
        assert!(
            shell.stores.trust.records().is_empty(),
            "the identity match goes"
        );
    }
    // ---- Feature 003: the shell-only settings and the clone native step (T027, T028) ----

    /// Every file below `folder` with its bytes, except `settings.json`.
    fn files(folder: &Path) -> Vec<(PathBuf, Vec<u8>)> {
        let mut found = Vec::new();
        for entry in std::fs::read_dir(folder).expect("folder").flatten() {
            let path = entry.path();
            if path.is_dir() {
                found.extend(files(&path));
            } else if path.file_name() != Some(std::ffi::OsStr::new("settings.json")) {
                found.push((path.clone(), std::fs::read(&path).expect("bytes")));
            }
        }
        found.sort();
        found
    }

    /// The re-executed test process sees only owned configuration homes. So a handler that writes Git configuration cannot reach the files of the user.
    const CONFIG_HOME: &str = "ARBARETO_T098_HOME";

    #[test]
    fn set_default_pull_action_writes_only_the_settings_file_and_no_git_configuration() {
        if let Some(home) = std::env::var_os(CONFIG_HOME) {
            return default_pull_action_keeps_configuration(Path::new(&home));
        }
        let fixture = Fixture::new();
        let home = fixture.path("home");
        let repo = home.join("repo");
        std::fs::create_dir_all(&repo).expect("repo");
        let mut command = std::process::Command::new(std::env::current_exe().expect("test binary"));
        // An inherited `GIT_DIR` or `GIT_CONFIG_*` would send the writes of the fixture Git to a repository of the user.
        for (name, _) in std::env::vars_os() {
            if crate::env_sanitize::name_starts_with(&name, "GIT_") {
                command.env_remove(name);
            }
        }
        let mut child = command
            .args([
                "--exact",
                "service::tests::set_default_pull_action_writes_only_the_settings_file_and_no_git_configuration",
                "--nocapture",
            ])
            .current_dir(&repo)
            .env(CONFIG_HOME, &home)
            .env("HOME", &home)
            .env("USERPROFILE", &home)
            .env("XDG_CONFIG_HOME", home.join("xdg"))
            .env("GIT_CONFIG_SYSTEM", home.join("system.gitconfig"))
            .env("GIT_CONFIG_GLOBAL", home.join("global.gitconfig"))
            .spawn()
            .expect("start the test process");
        let mut status = None;
        eventually(Duration::from_secs(60), || {
            status = child.try_wait().expect("status");
            status.is_some()
        });
        if status.is_none() {
            child.kill().expect("end the test process");
            child.wait().expect("the end of the test process");
        }
        assert!(status.is_some_and(|status| status.success()), "{status:?}");
        // libtest exits with 0 when `--exact` matches no test.
        assert!(home.join("done").is_file(), "the child ran no check");
    }

    /// FR-056: the configuration files of each scope keep their bytes, and an absent file stays absent.
    fn default_pull_action_keeps_configuration(home: &Path) {
        let shell = Shell::new();
        let repo = home.join("repo");
        let program = std::env::var_os("ARBARETO_TEST_GIT").unwrap_or_else(|| "git".into());
        let git = |arguments: &[&str]| -> Option<Vec<u8>> {
            let output = match std::process::Command::new(&program)
                .arg("-C")
                .arg(&repo)
                .args(arguments)
                .output()
            {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    println!("SKIP: Git executable absent");
                    return None;
                }
                output => output.expect("git"),
            };
            assert!(output.status.success(), "{arguments:?}: {output:?}");
            Some(output.stdout)
        };
        for (path, text) in [
            ("system.gitconfig", "[core]\n\tlongpaths = true\n"),
            ("global.gitconfig", "[pull]\n\trebase = false\n"),
            (".gitconfig", "[pull]\n\trebase = true\n"),
            (r"xdg\git\config", "[pull]\n\tff = only\n"),
        ] {
            let path = home.join(path);
            std::fs::create_dir_all(path.parent().expect("parent")).expect("folder");
            std::fs::write(path, text).expect("configuration");
        }
        if git(&["init", "-q"]).is_some() {
            git(&["config", "extensions.worktreeConfig", "true"]);
            git(&["config", "--worktree", "core.quotePath", "false"]);
            let listed = git(&["config", "list", "--show-scope", "--show-origin", "-z"])
                .map(|bytes| String::from_utf8(bytes).expect("UTF-8"))
                .expect("list");
            let owned: Vec<PathBuf> = files(home)
                .iter()
                .map(|(path, _)| std::fs::canonicalize(path).expect("owned file"))
                .collect();
            let mut found = std::collections::BTreeSet::new();
            let fields: Vec<&str> = listed.split_terminator('\0').collect();
            for entry in fields.chunks(3) {
                // Git gives the origin of a repository file relative to the `-C` folder.
                let path = repo.join(entry[1].strip_prefix("file:").expect("a file origin"));
                let path = std::fs::canonicalize(path).expect("origin");
                assert!(owned.contains(&path), "{} is not owned", path.display());
                found.insert((entry[0], path));
            }
            let scopes: Vec<&str> = found.iter().map(|(scope, _)| *scope).collect();
            assert_eq!(scopes, ["global", "local", "system", "worktree"]);
        } else {
            std::fs::create_dir(repo.join(".git")).expect("folder");
            std::fs::write(repo.join(r".git\config"), "[core]\n\tbare = false\n").expect("local");
        }
        let before = files(home);
        let settings_files = files(&shell.fixture.0);
        for action in settings::PULL_ACTIONS {
            let answered = answer(
                &shell.stores,
                &Fake::default(),
                &[],
                "setDefaultPullAction",
                &json!({ "action": action }),
            );
            assert_eq!(
                answered.map(|result| result.map(|settings| settings["defaultPullAction"].clone())),
                Ok(Some(json!(action)))
            );
            assert_eq!(
                settings::load(&shell.stores.settings_path)
                    .sync
                    .default_pull_action,
                action
            );
            assert!(
                files(home) == before,
                "{action}: a Git configuration file changed"
            );
        }
        assert_eq!(
            files(&shell.fixture.0),
            settings_files,
            "no other file changed"
        );
        std::fs::write(home.join("done"), "").expect("marker");
    }

    #[test]
    fn the_settings_operations_answer_natively_and_a_canceled_picker_cancels() {
        let shell = Shell::new();
        let read = answer(
            &shell.stores,
            &Fake::default(),
            &[],
            "readSyncSettings",
            &json!({}),
        );
        assert_eq!(
            read,
            Ok(Some(json!({
                "sshClient": "git", "defaultPullAction": "pull", "switchChoice": "keep", "plinkPath": null, "programs": [],
                "remoteKeyFiles": [], "defaultCloneFolder": null, "lastCloneParent": null,
                "spelling": { "enabled": true, "languages": ["en"] },
                "backgroundFetch": { "enabled": false, "minutes": 15, "remotes": "default", "available": NETWORK_FACTS },
            })))
        );
        assert_eq!(
            answer(
                &shell.stores,
                &Fake::default(),
                &[],
                "chooseSyncPath",
                &json!({ "target": "cloneFolder" })
            ),
            Ok(None)
        );
        assert!(
            !shell.stores.settings_path.exists(),
            "a cancel writes nothing"
        );
        let folder = shell.folder("clones");
        let picked = Fake {
            folder: Some(folder.clone()),
            ..Fake::default()
        };
        let chosen = answer(
            &shell.stores,
            &picked,
            &[],
            "chooseSyncPath",
            &json!({ "target": "cloneFolder" }),
        );
        assert_eq!(
            chosen.map(|result| result.map(|settings| settings["defaultCloneFolder"].clone())),
            Ok(Some(json!(folder)))
        );
        assert_eq!(
            settings::load(&shell.stores.settings_path)
                .sync
                .default_clone_folder,
            Some(folder)
        );
    }

    /// Contract Δ3 `chooseCloneParent`: the picker shows without the settings lock, and the answer stores nothing.
    #[test]
    fn the_clone_parent_picker_holds_no_settings_lock_and_stores_nothing() {
        let shell = Shell::new();
        let choose = |native: &dyn Native| {
            answer(&shell.stores, native, &[], "chooseCloneParent", &json!({}))
        };
        for folder in [r"D:\src", r"\\wsl.localhost\Ubuntu\home\u"] {
            let native = MoveDuringPick {
                fake: Fake {
                    folder: Some(PathBuf::from(folder)),
                    ..Fake::default()
                },
                stores: &shell.stores,
                remote: "",
                to: None,
            };
            assert_eq!(choose(&native), Ok(Some(json!({ "path": folder }))));
            assert_eq!(native.fake.calls(), ["pick_titled_folder"]);
            assert_eq!(
                *native.fake.titles.borrow(),
                ["Select the parent folder for the clone"]
            );
        }
        assert_eq!(choose(&Fake::default()), Ok(None));
        let refused = Fake {
            folder: Some(PathBuf::from(r"\\?\D:\src")),
            ..Fake::default()
        };
        assert_eq!(choose(&refused), Err(INVALID.into()));
        assert!(!shell.stores.settings_path.exists(), "nothing is stored");
    }

    // ---- Feature 004 native steps (contract Δ1, Δ3, data-model §13) ----

    /// Registers the test binary as Git and `root` as a repository in the process requests of `shell`. Returns the `repositoryId`.
    fn register_repository(shell: &Shell, root: &Path) -> String {
        let send = |mut body: Value| -> Value {
            let call = uuid();
            body["type"] = json!("register");
            body["callId"] = json!(call);
            body["operationId"] = json!(uuid());
            shell
                .requests
                .handle(&json!({ "kind": "process", "process": body }).to_string());
            shell.take_sent(&call).expect("register reply")["process"].clone()
        };
        let git = uuid();
        let startup = shell
            .contexts
            .create_startup(&crate::jobs::tests::test_exe(), Instant::now())
            .expect("startup context");
        let reply = send(
            json!({ "bootstrapId": startup, "gitInstallationId": git, "version": "2.55.0.windows.3", "digest": KEY, "confirm": false }),
        );
        assert_eq!(reply["result"], "approved", "{reply}");
        let discovery = shell
            .contexts
            .create(ContextKind::RepositoryDiscovery, root, Instant::now())
            .expect("discovery context");
        let repository = uuid();
        let git_directory = root.join(".git");
        let reply = send(
            json!({ "bootstrapId": discovery, "gitInstallationId": git, "repositoryId": repository, "worktreeRoot": root, "gitDirectory": git_directory, "commonDirectory": git_directory }),
        );
        assert_eq!(reply["result"], "approved", "{reply}");
        repository
    }

    /// Feature 004 contract Δ3 `openWorktree`: the native step binds a discovery context for the record path,
    /// by the Windows rules for a Windows repository, and forwards only the IDs. A registration names the window.
    #[test]
    fn open_worktree_binds_a_discovery_context_for_the_record_path_and_forwards_only_the_ids() {
        let shell = Shell::new();
        let root = shell.folder(r"repo\.git");
        let root = root.parent().expect("worktree root").to_path_buf();
        let linked = shell.folder("repo-wt");
        let repository = register_repository(&shell, &root);
        let prepared = shell
            .prepare(
                &Fake::default(),
                "openWorktree",
                json!({ "repositoryId": repository, "path": linked }),
            )
            .expect("bound")
            .expect("context");
        let payload = prepared.payload.as_object().expect("payload");
        let mut keys: Vec<&String> = payload.keys().collect();
        keys.sort();
        assert_eq!(keys, ["bootstrapId", "repositoryId"], "no path");
        assert_eq!(payload["repositoryId"], json!(repository));
        let context = shell
            .contexts
            .get(payload["bootstrapId"].as_str().expect("ID"), Instant::now())
            .expect("context");
        assert_eq!(
            (context.kind, context.path),
            (ContextKind::RepositoryDiscovery, linked.clone())
        );
        assert_eq!(prepared.path, Some(linked.clone()));
        assert!(registered_root("openWorktree", &registered("C:/repo-wt", KEY)).is_some());
        for (payload, code) in [
            (
                json!({ "repositoryId": repository, "path": "/home/u/repo-wt" }),
                "INVALID_REQUEST",
            ),
            (
                json!({ "repositoryId": repository, "path": "repo-wt" }),
                "INVALID_REQUEST",
            ),
            (
                json!({ "repositoryId": uuid(), "path": linked }),
                "UNKNOWN_TARGET",
            ),
            (
                json!({ "repositoryId": repository, "path": shell.fixture.path("absent") }),
                "UNSUPPORTED_REPOSITORY",
            ),
        ] {
            assert_eq!(
                shell.prepare(&Fake::default(), "openWorktree", payload.clone()),
                Err(Ended::Rejected(code)),
                "{payload}"
            );
        }
    }

    /// Feature 005 contract Δ3 and Δ6 `openSubmodule`: the native step joins `path` under the worktree root,
    /// binds a discovery context for the joined path, and forwards the IDs and the path. A registration stores a recent entry.
    #[test]
    fn open_submodule_binds_a_discovery_context_for_the_joined_path_and_forwards_the_ids_and_path()
    {
        let shell = Shell::new();
        let core = shell.folder(r"repo\lib\core");
        let root = core
            .parent()
            .and_then(Path::parent)
            .expect("worktree root")
            .to_path_buf();
        shell.folder(r"repo\.git");
        let repository = register_repository(&shell, &root);
        let prepared = shell
            .prepare(
                &Fake::default(),
                "openSubmodule",
                json!({ "repositoryId": repository, "path": "lib/core" }),
            )
            .expect("bound")
            .expect("context");
        let payload = prepared.payload.as_object().expect("payload");
        let mut keys: Vec<&String> = payload.keys().collect();
        keys.sort();
        assert_eq!(keys, ["bootstrapId", "path", "repositoryId"]);
        assert_eq!(payload["repositoryId"], json!(repository));
        assert_eq!(payload["path"], json!("lib/core"));
        let context = shell
            .contexts
            .get(payload["bootstrapId"].as_str().expect("ID"), Instant::now())
            .expect("context");
        assert_eq!(
            (context.kind, context.path),
            (ContextKind::RepositoryDiscovery, root.join(r"lib\core"))
        );
        assert_eq!(prepared.path, Some(root.join(r"lib\core")));
        assert!(registered_root("openSubmodule", &registered(r"C:\repo\lib\core", KEY)).is_some());
        for (payload, code) in [
            (
                json!({ "repositoryId": uuid(), "path": "lib/core" }),
                "UNKNOWN_TARGET",
            ),
            (
                json!({ "repositoryId": repository, "path": "lib/../core" }),
                "INVALID_REQUEST",
            ),
            (
                json!({ "repositoryId": repository, "path": "lib//core" }),
                "INVALID_REQUEST",
            ),
        ] {
            assert_eq!(
                shell.prepare(&Fake::default(), "openSubmodule", payload.clone()),
                Err(Ended::Rejected(code)),
                "{payload}"
            );
        }
    }

    /// Contract §11 "Route": a WSL worktree root joins the submodule path in the UNC form of the joined Linux path.
    #[test]
    fn a_wsl_submodule_path_joins_in_the_unc_form_of_the_linux_path() {
        let root = Path::new(r"\\wsl.localhost\Ubuntu-26.04\home\u\repo");
        assert_eq!(
            submodule_path(root, "lib/core"),
            Some(PathBuf::from(
                r"\\wsl.localhost\Ubuntu-26.04\home\u\repo\lib\core"
            ))
        );
        assert_eq!(
            submodule_path(root, "lib/core")
                .and_then(|path| wsl::linux_path(&path, "Ubuntu-26.04")),
            Some("/home/u/repo/lib/core".to_string())
        );
        for text in ["lib/../core", "lib//core", "./lib", "lib/\u{f001}"] {
            assert_eq!(submodule_path(root, text), None, "{text}");
        }
    }

    /// Feature 004 contract Δ1 and Δ6: the `worktree-add` review binds the path and the repository to a `worktreeAdd`
    /// context, and the service gets the action, the branch, and the `bootstrapId` without the path.
    #[test]
    fn the_worktree_add_review_binds_the_path_and_forwards_the_bootstrap_id_without_the_path() {
        let shell = Shell::new();
        let path = shell.fixture.path(r"worktrees\wt");
        let branch = json!({ "new": "wt", "start": "0123456789abcdef0123456789abcdef01234567" });
        let prepared = shell
            .prepare(
                &Fake::default(),
                "reviewWorkbench",
                json!({ "action": "worktree-add", "branch": branch, "path": path, "repositoryId": REPOSITORY }),
            )
            .expect("bound")
            .expect("context");
        let payload = prepared.payload.as_object().expect("payload");
        let mut keys: Vec<&String> = payload.keys().collect();
        keys.sort();
        assert_eq!(keys, ["action", "bootstrapId", "branch"], "no path");
        assert_eq!(payload["action"], "worktree-add");
        assert_eq!(payload["branch"], branch);
        let context = shell
            .contexts
            .get(payload["bootstrapId"].as_str().expect("ID"), Instant::now())
            .expect("context");
        assert_eq!(
            (context.kind, context.path, context.repository.as_deref()),
            (ContextKind::WorktreeAdd, path.clone(), Some(REPOSITORY))
        );
        assert_eq!(prepared.path, Some(path.clone()));
        assert_eq!(
            shell.prepare(
                &Fake::default(),
                "reviewWorkbench",
                json!({ "action": "worktree-add", "branch": branch, "path": "wt", "repositoryId": REPOSITORY }),
            ),
            Err(Ended::Rejected("INVALID_REQUEST")),
            "a relative path"
        );
        // The review result binds the context to the `workbenchToken`. A result without a token ends it.
        let review = || {
            shell
                .prepare(
                    &Fake::default(),
                    "reviewWorkbench",
                    json!({ "action": "worktree-add", "branch": branch, "path": path, "repositoryId": REPOSITORY }),
                )
                .expect("bound")
                .expect("context")
        };
        let id = |prepared: &Prepared| {
            prepared.payload["bootstrapId"]
                .as_str()
                .expect("ID")
                .to_string()
        };
        let first = id(&prepared);
        let second = review();
        assert!(
            shell.contexts.get(&first, Instant::now()).is_err(),
            "a new review of the repository replaces the binding"
        );
        let issued = json!({ "requestId": CALL, "state": "succeeded", "result": { "action": "worktree-add", "plan": {}, "workbenchToken": FIRST } });
        let reviewed = Instant::now();
        assert_eq!(
            shell.finish(&Fake::default(), "reviewWorkbench", &second, issued.clone()),
            issued
        );
        let context = shell
            .contexts
            .get(&id(&second), reviewed)
            .expect("bound to its token");
        assert!(context.expires_at >= reviewed + crate::bootstrap::REVIEW_TOKEN_LIFETIME);
        for response in [
            json!({ "requestId": CALL, "state": "rejected", "code": "WORKBENCH_UNAVAILABLE" }),
            json!({ "requestId": CALL, "state": "succeeded", "result": { "action": "worktree-add", "plan": {} } }),
            json!({ "requestId": CALL, "state": "unknown", "code": "STATE_UNKNOWN" }),
        ] {
            let prepared = review();
            assert_eq!(
                shell.finish(
                    &Fake::default(),
                    "reviewWorkbench",
                    &prepared,
                    response.clone()
                ),
                response
            );
            assert!(
                shell.contexts.get(&id(&prepared), Instant::now()).is_err(),
                "{response}"
            );
        }
    }

    /// Feature 004 data-model §13 and contract Δ14: `setSwitchChoice` stores `keep` or `stash`.
    /// It answers the `readSyncSettings` result, and that result carries the stored choice.
    #[test]
    fn set_switch_choice_stores_the_choice_and_answers_the_settings_result() {
        let shell = Shell::new();
        for choice in ["stash", "keep"] {
            let set = answer(
                &shell.stores,
                &Fake::default(),
                &[],
                "setSwitchChoice",
                &json!({ "choice": choice }),
            );
            let read = answer(
                &shell.stores,
                &Fake::default(),
                &[],
                "readSyncSettings",
                &json!({}),
            );
            assert_eq!(set, read);
            let read = read.expect("answer").expect("settings");
            assert_eq!(
                (
                    read["switchChoice"].clone(),
                    read["defaultPullAction"].clone()
                ),
                (json!(choice), json!("pull"))
            );
            assert_eq!(
                settings::load(&shell.stores.settings_path)
                    .switch_choice
                    .text(),
                choice
            );
        }
        assert_eq!(
            answer(
                &shell.stores,
                &Fake::default(),
                &[],
                "setSwitchChoice",
                &json!({ "choice": "discard" })
            ),
            Err(Ended::Rejected("INVALID_REQUEST"))
        );
    }

    /// Feature 018 contract Δ3 and T029: `setTerminal` stores one of the four choices, and `readToolSettings` answers data-model §2.
    #[test]
    fn set_terminal_stores_the_choice_that_read_tool_settings_answers() {
        println!("ORIGIN {}", env!("CARGO_MANIFEST_DIR"));
        let shell = Shell::new();
        let send = |operation: &str, payload: Value| {
            answer(&shell.stores, &Fake::default(), &[], operation, &payload)
        };
        assert_eq!(
            send("readToolSettings", json!({})),
            Ok(Some(
                json!({ "terminal": "windowsTerminal", "fonts": settings::Fonts::default().to_json(), "updateCheck": false })
            ))
        );
        for terminal in ["pwsh", "windowsPowerShell", "gitBash", "windowsTerminal"] {
            assert_eq!(
                send("setTerminal", json!({ "terminal": terminal })),
                Ok(Some(json!({ "ok": true })))
            );
            assert_eq!(
                send("readToolSettings", json!({})),
                Ok(Some(
                    json!({ "terminal": terminal, "fonts": settings::Fonts::default().to_json(), "updateCheck": false })
                ))
            );
            let stored = settings::load(&shell.stores.settings_path).terminal;
            assert_eq!(stored.text(), terminal);
        }
        for payload in [json!({ "terminal": "cmd.exe" }), json!({})] {
            assert_eq!(
                send("setTerminal", payload),
                Err(Ended::Rejected("INVALID_REQUEST"))
            );
        }
    }

    /// A choice that the settings file does not hold is no choice. A folder at the file path makes the save fail.
    #[test]
    fn a_failed_save_refuses_the_terminal_and_the_update_choice_and_keeps_the_old_ones() {
        let shell = Shell::new();
        let _ = std::fs::remove_file(&shell.stores.settings_path);
        std::fs::create_dir_all(&shell.stores.settings_path).expect("folder");
        let send = |operation: &str, payload: Value| {
            answer(&shell.stores, &Fake::default(), &[], operation, &payload)
        };
        assert_eq!(
            send("setTerminal", json!({ "terminal": "pwsh" })),
            Err(Ended::Rejected("SETTINGS_NOT_SAVED"))
        );
        assert_eq!(
            set_update_check(&shell.stores, "preview", &json!({ "enabled": true })),
            Err(Ended::Rejected("SETTINGS_NOT_SAVED"))
        );
        assert_eq!(
            send("readToolSettings", json!({})),
            Ok(Some(
                json!({ "terminal": "windowsTerminal", "fonts": settings::Fonts::default().to_json(), "updateCheck": false })
            ))
        );
    }

    /// Feature 018 T031, spec FR-018 and FR-020: `setFonts` stores the whole entry. A refusal and a failed save change nothing.
    #[test]
    fn set_fonts_stores_the_fonts_and_a_refusal_or_a_failed_save_keeps_the_old_ones() {
        println!("ORIGIN {}", env!("CARGO_MANIFEST_DIR"));
        let shell = Shell::new();
        let send = |operation: &str, payload: Value| {
            answer(&shell.stores, &Fake::default(), &[], operation, &payload)
        };
        let named = |name: &str| json!({ "uiSize": 14, "codeSize": 20, "codeFont": name });
        assert_eq!(
            send("setFonts", named("JetBrains Mono")),
            Ok(Some(json!({ "ok": true })))
        );
        let before = std::fs::read(&shell.stores.settings_path).expect("settings");
        for (payload, ended) in [
            (
                named("Mono; Bold}"),
                Ended::Failed("FONT_NAME_CHARACTER", json!({ "character": ";" })),
            ),
            (named(""), Ended::Rejected("FONT_NAME_LENGTH")),
            (named(" Mono"), Ended::Rejected("FONT_NAME_SPACE")),
            (
                json!({ "uiSize": 9, "codeSize": null, "codeFont": null }),
                Ended::Rejected("INVALID_REQUEST"),
            ),
            (json!({ "uiSize": 12 }), Ended::Rejected("INVALID_REQUEST")),
        ] {
            assert_eq!(send("setFonts", payload.clone()), Err(ended), "{payload}");
        }
        assert_eq!(
            std::fs::read(&shell.stores.settings_path).expect("settings"),
            before
        );
        std::fs::remove_file(&shell.stores.settings_path).expect("remove");
        std::fs::create_dir_all(&shell.stores.settings_path).expect("folder");
        assert_eq!(
            send(
                "setFonts",
                json!({ "uiSize": null, "codeSize": null, "codeFont": null })
            ),
            Err(Ended::Rejected("SETTINGS_NOT_SAVED"))
        );
        let read = send("readToolSettings", json!({}))
            .expect("answer")
            .expect("settings");
        assert_eq!(read["fonts"], named("JetBrains Mono"));
    }

    /// A failed save answers the failure, sends no signal, and keeps the old values in memory.
    #[test]
    fn a_failed_save_refuses_each_app_setting_and_keeps_the_old_ones() {
        println!("ORIGIN {}", env!("CARGO_MANIFEST_DIR"));
        let shell = Shell::new();
        settings::remember_recent(
            &mut lock(&shell.stores.settings),
            PathBuf::from("C:\\repo"),
            "a".repeat(64),
            settings::utc_now().expect("clock"),
        );
        let before = lock(&shell.stores.settings).clone();
        // A folder at the file path makes the save fail.
        let _ = std::fs::remove_file(&shell.stores.settings_path);
        std::fs::create_dir_all(&shell.stores.settings_path).expect("folder");
        let sent = Mutex::new(Some(background_signal(&before, NETWORK_FACTS)));
        let (frames, write) = recorder();
        let send = |operation: &str, payload: Value| {
            native_answer(
                &shell.stores,
                &Fake::default(),
                &[],
                &sent,
                &write,
                operation,
                &payload,
            )
        };
        let recent = send("listRecentRepositories", json!({}))
            .expect("answer")
            .expect("list");
        for (operation, payload) in [
            ("setSwitchChoice", json!({ "choice": "stash" })),
            (
                "setBackgroundFetch",
                json!({ "enabled": true, "minutes": 30, "remotes": "all" }),
            ),
            ("setSpelling", json!({ "enabled": false, "languages": [] })),
            ("setDefaultPullAction", json!({ "action": "pull-rebase" })),
            (
                "removeRecentRepository",
                json!({ "entryId": recent["entries"][0]["entryId"] }),
            ),
        ] {
            assert_eq!(
                send(operation, payload),
                Err(Ended::Rejected("SETTINGS_NOT_SAVED")),
                "{operation}"
            );
            assert_eq!(*lock(&shell.stores.settings), before, "{operation}");
        }
        assert!(frames.lock().expect("signals").is_empty());
    }

    /// A folder at the file path makes each save fail.
    fn block_settings(shell: &Shell) {
        let _ = std::fs::remove_file(&shell.stores.settings_path);
        std::fs::create_dir_all(&shell.stores.settings_path).expect("folder");
    }

    /// 001 contract §3 `chooseGit`: the Git stays in use, and the result names the failed save.
    #[test]
    fn a_chosen_git_that_is_not_saved_stays_in_use_and_the_result_says_so() {
        let shell = Shell::new();
        let prepared = Prepared {
            payload: json!({ "bootstrapId": CALL }),
            path: None,
        };
        let response = json!({ "requestId": CALL, "state": "succeeded", "result": { "gitInstallationId": FIRST } });
        let choose = |path: &str| {
            shell.requests.insert_confirmed(
                FIRST,
                ConfirmedGit {
                    selected_path: path.into(),
                    executable_path: path.into(),
                    version: "2.55.0.windows.3".to_string(),
                    digest: "a".repeat(64),
                },
            );
            shell.finish(&Fake::default(), "chooseGit", &prepared, response.clone())
        };
        assert_eq!(choose(r"C:\a\git.exe"), response);
        block_settings(&shell);
        assert_eq!(
            choose(r"C:\b\git.exe")["result"],
            json!({ "gitInstallationId": FIRST, "gitSaveFailed": true })
        );
        let git = lock(&shell.stores.settings).git.clone().expect("in use");
        assert_eq!(git.selected_path, PathBuf::from(r"C:\b\git.exe"));
    }

    /// 001 contract §3 `chooseRepository`: only the registration that asked for the WSL Git names the failed save.
    #[test]
    fn a_wsl_git_that_is_not_saved_marks_the_registration_of_its_context_once() {
        let shell = Shell::new();
        let prepared = Prepared {
            payload: json!({ "bootstrapId": CALL }),
            path: None,
        };
        let finish = || {
            shell.finish(
                &Fake::default(),
                "openRecentRepository",
                &prepared,
                registered(r"\\wsl.localhost\Ubuntu\src", KEY),
            )["result"]["gitSaveFailed"]
                .clone()
        };
        shell.requests.mark_wsl_unsaved(CALL);
        assert_eq!(finish(), Value::Null, "a later save stored the choice");
        block_settings(&shell);
        assert_eq!(finish(), Value::Null, "no Git choice");
        shell.requests.mark_wsl_unsaved(CALL);
        assert_eq!(finish(), true);
        assert_eq!(finish(), Value::Null, "once");
    }

    // ---- Feature 027 native steps (contract Δ2, data-model §1) ----

    /// Feature 027 contract Δ2: `setBackgroundFetch` stores data-model §1 and answers the `readSyncSettings` result.
    /// `minutes` 4 or 1,441, or unknown remotes, give `INVALID_REQUEST` and write nothing.
    #[test]
    fn set_background_fetch_stores_the_setting_and_answers_the_settings_result() {
        let shell = Shell::new();
        let send = |operation: &str, payload: Value| {
            answer(&shell.stores, &Fake::default(), &[], operation, &payload)
        };
        let read = send("readSyncSettings", json!({}))
            .expect("answer")
            .expect("settings");
        assert_eq!(
            read["backgroundFetch"],
            json!({ "enabled": false, "minutes": 15, "remotes": "default", "available": NETWORK_FACTS })
        );
        let set = send(
            "setBackgroundFetch",
            json!({ "enabled": true, "minutes": 1_440, "remotes": "all" }),
        );
        assert_eq!(set, send("readSyncSettings", json!({})));
        assert_eq!(
            set.expect("answer").expect("settings")["backgroundFetch"],
            json!({ "enabled": true, "minutes": 1_440, "remotes": "all", "available": NETWORK_FACTS })
        );
        let stored = settings::load(&shell.stores.settings_path).background_fetch;
        assert_eq!(
            stored,
            BackgroundFetch::new(true, 1_440, BackgroundRemotes::All).expect("valid")
        );
        for payload in [
            json!({ "enabled": false, "minutes": 4, "remotes": "default" }),
            json!({ "enabled": false, "minutes": 1_441, "remotes": "default" }),
            json!({ "enabled": false, "minutes": 15, "remotes": "origin" }),
            json!({ "enabled": false, "minutes": 15 }),
            json!({ "enabled": "no", "minutes": 15, "remotes": "default" }),
        ] {
            assert_eq!(
                send("setBackgroundFetch", payload.clone()),
                Err(Ended::Rejected("INVALID_REQUEST")),
                "{payload}"
            );
            assert_eq!(
                settings::load(&shell.stores.settings_path).background_fetch,
                stored,
                "{payload}"
            );
        }
    }

    /// The signals that `push_background` writes.
    fn recorder() -> (Arc<Mutex<Vec<Value>>>, impl Fn(Value)) {
        let frames: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink = Arc::clone(&frames);
        (frames, move |signal| {
            sink.lock().expect("signals").push(signal);
        })
    }

    /// Feature 027 contract Δ2: a new session gets one signal. `setBackgroundFetch` sends one signal for each change.
    /// `setSpelling` and an unchanged value send none.
    #[test]
    fn a_session_and_each_background_fetch_change_send_one_signal_and_other_settings_none() {
        let shell = Shell::new();
        let sent = Mutex::new(None);
        let (frames, write) = recorder();
        // `open_session` clears `sent` first.
        let signal = background_signal(&lock(&shell.stores.settings), NETWORK_FACTS);
        push_background(signal, &mut lock(&sent), &write);
        assert_eq!(
            *frames.lock().expect("signals"),
            vec![
                json!({ "type": "backgroundSettings", "enabled": false, "minutes": 15, "remotes": "default", "sshClient": "git" })
            ]
        );
        let set = |operation: &str, payload: Value| {
            native_answer(
                &shell.stores,
                &Fake::default(),
                &[],
                &sent,
                &write,
                operation,
                &payload,
            )
            .expect("answer");
        };
        let on = json!({ "enabled": true, "minutes": 30, "remotes": "all" });
        set("setBackgroundFetch", on.clone());
        set("setBackgroundFetch", on);
        set("setSpelling", json!({ "enabled": false, "languages": [] }));
        set("readSyncSettings", json!({}));
        assert_eq!(
            frames.lock().expect("signals")[1..],
            [
                json!({ "type": "backgroundSettings", "enabled": true, "minutes": 30, "remotes": "all", "sshClient": "git" })
            ]
        );
        // A refused value sends nothing.
        assert!(
            native_answer(
                &shell.stores,
                &Fake::default(),
                &[],
                &sent,
                &write,
                "setBackgroundFetch",
                &json!({ "enabled": true, "minutes": 4, "remotes": "all" }),
            )
            .is_err()
        );
        assert_eq!(frames.lock().expect("signals").len(), 2);
    }

    /// Feature 027 contract Δ2 and contract gap G3: `setSshClient` sends a signal with the new `sshClient`.
    #[test]
    fn set_ssh_client_sends_one_signal_with_the_new_ssh_client() {
        let shell = Shell::new();
        lock(&shell.stores.settings).sync.plink_path = Some(shell.fixture.path("plink.exe"));
        let sent = Mutex::new(None);
        let (frames, write) = recorder();
        let signal = background_signal(&lock(&shell.stores.settings), NETWORK_FACTS);
        push_background(signal, &mut lock(&sent), &write);
        native_answer(
            &shell.stores,
            &Fake::default(),
            &[],
            &sent,
            &write,
            "setSshClient",
            &json!({ "kind": "plink" }),
        )
        .expect("answer");
        let frames = frames.lock().expect("signals");
        assert_eq!(frames.len(), 2, "{frames:?}");
        assert_eq!(frames[1]["sshClient"], json!("plink"));
    }

    /// Feature 027 FR-023: a build without a qualified network-cost fact sends `enabled: false`.
    #[test]
    fn an_unavailable_build_sends_enabled_false() {
        let mut settings = Settings::default();
        settings.background_fetch =
            BackgroundFetch::new(true, 30, BackgroundRemotes::All).expect("valid");
        assert_eq!(
            background_signal(&settings, false),
            json!({ "type": "backgroundSettings", "enabled": false, "minutes": 30, "remotes": "all", "sshClient": "git" })
        );
        assert_eq!(background_signal(&settings, true)["enabled"], json!(true));
    }

    /// Feature 027 contract Δ3: `windowShown` goes out only when the window changed from not shown to shown.
    #[test]
    fn a_restore_sends_one_window_shown_and_a_minimize_sends_none() {
        let shown = AtomicBool::new(true);
        let (frames, write) = recorder();
        let minimized = network::Window {
            visible: true,
            minimized: true,
        };
        let restored = network::Window {
            visible: true,
            minimized: false,
        };
        push_window(&shown, minimized, &write);
        assert!(
            frames.lock().expect("signals").is_empty(),
            "a minimize sends none"
        );
        push_window(&shown, restored, &write);
        push_window(&shown, restored, &write);
        assert_eq!(
            *frames.lock().expect("signals"),
            vec![json!({ "type": "windowShown" })]
        );
    }

    /// Feature 027 T055: the desktop window is visible and never minimized, and the null handle names no window.
    #[cfg(windows)]
    #[test]
    fn the_bind_reads_the_start_state_so_a_shown_window_sends_no_window_shown() {
        use windows::Win32::UI::WindowsAndMessaging::GetDesktopWindow;

        // SAFETY: the call takes no argument and only returns a handle.
        let desktop = unsafe { GetDesktopWindow() }.0 as isize;
        let restored = network::Window {
            visible: true,
            minimized: false,
        };
        for (hwnd, start, signals) in [(desktop, false, 0), (0, true, 1)] {
            let shown = AtomicBool::new(start);
            let (frames, write) = recorder();
            bind_window(&shown, hwnd);
            push_window(&shown, restored, &write);
            assert_eq!(frames.lock().expect("signals").len(), signals);
        }
    }

    // ---- Feature 006 native steps (contract Δ3, Δ12, data-model §8) ----

    /// Feature 006 contract Δ3 and Δ12: `setSpelling` stores the selection and answers the `readSyncSettings` result,
    /// which carries `spelling`. More than 3 languages, a repeat, or an ID outside `en` and the catalog gets `INVALID_REQUEST`.
    #[test]
    fn set_spelling_stores_the_selection_and_answers_the_settings_result() {
        let shell = Shell::new();
        let send = |operation: &str, payload: Value| {
            answer(&shell.stores, &Fake::default(), &[], operation, &payload)
        };
        for spelling in [
            json!({ "enabled": false, "languages": ["uk", "en"] }),
            json!({ "enabled": true, "languages": [] }),
        ] {
            let set = send("setSpelling", spelling.clone());
            assert_eq!(set, send("readSyncSettings", json!({})));
            let set = set.expect("answer").expect("settings");
            assert_eq!(
                (set["spelling"].clone(), set["switchChoice"].clone()),
                (spelling.clone(), json!("keep"))
            );
            assert_eq!(
                settings::load(&shell.stores.settings_path)
                    .spelling
                    .to_json(),
                spelling
            );
        }
        for payload in [
            json!({ "enabled": true, "languages": ["xx-Gone"] }),
            json!({ "enabled": true, "languages": ["EN"] }),
            json!({ "enabled": true, "languages": ["en", "uk", "de", "fr"] }),
            json!({ "enabled": true, "languages": ["uk", "uk"] }),
            json!({ "enabled": true }),
        ] {
            assert_eq!(
                send("setSpelling", payload.clone()),
                Err(Ended::Rejected("INVALID_REQUEST")),
                "{payload}"
            );
        }
        assert_eq!(
            settings::load(&shell.stores.settings_path)
                .spelling
                .to_json(),
            json!({ "enabled": true, "languages": [] }),
            "a refusal writes nothing"
        );
    }

    /// Feature 013 contract Δ3 `saveFiles`: the shell adds `target` from the Save dialog for one file, or `folder` from
    /// the folder dialog for several files. Cancel cancels, and a dialog failure gets `PICKER_FAILED`.
    #[test]
    fn save_files_forwards_the_target_or_the_folder_of_its_own_dialog() {
        let shell = Shell::new();
        let out = shell.folder("out");
        let target = out.join("a.txt");
        let payload = |count: usize| {
            let ids: Vec<String> = (0..count).map(|index| format!("f{index}")).collect();
            json!({ "repositoryId": "0f0f0f0f-0000-4000-8000-000000000001", "changesId": "0f0f0f0f-0000-4000-8000-000000000002", "fileIds": ids })
        };
        let one = Fake {
            save: Some(target.clone()),
            ..Fake::default()
        };
        let mut forwarded = payload(1);
        forwarded["target"] = json!(target);
        assert_eq!(
            shell.prepare(&one, "saveFiles", payload(1)),
            Ok(Some(Prepared {
                payload: forwarded,
                path: None,
            }))
        );
        assert_eq!(one.calls(), ["pick_save_file"]);
        let several = Fake {
            folder: Some(out.clone()),
            ..Fake::default()
        };
        let mut forwarded = payload(2);
        forwarded["folder"] = json!(out);
        assert_eq!(
            shell.prepare(&several, "saveFiles", payload(2)),
            Ok(Some(Prepared {
                payload: forwarded,
                path: None,
            }))
        );
        assert_eq!(several.calls(), ["pick_titled_folder"]);
        assert_eq!(
            shell.prepare(&Fake::default(), "saveFiles", payload(1)),
            Ok(None),
            "Cancel"
        );
        let failed = Fake {
            pick_failure: Some(dialogs::PICKER_FAILED),
            ..Fake::default()
        };
        assert_eq!(
            shell.prepare(&failed, "saveFiles", payload(2)),
            Err(Ended::Rejected("PICKER_FAILED"))
        );
    }

    /// Main-session decision of 2026-11-29 (plan.md D7): `defaultName` presets the Save dialog only when it passes the
    /// component rule. The dialog result is the target, and the service never gets the name.
    #[test]
    fn save_files_presets_a_valid_default_name_and_ignores_an_invalid_one() {
        let shell = Shell::new();
        let target = shell.folder("out").join("chosen.txt");
        let long = "x".repeat(256);
        for (name, preset) in [
            ("notes.txt", "notes.txt"),
            ("a:b.txt", ""),
            (r"sub\a.txt", ""),
            ("sub/a.txt", ""),
            ("CON", ""),
            ("trail.", ""),
            (long.as_str(), ""),
        ] {
            let native = Fake {
                save: Some(target.clone()),
                ..Fake::default()
            };
            let payload = json!({ "repositoryId": "0f0f0f0f-0000-4000-8000-000000000001", "changesId": "0f0f0f0f-0000-4000-8000-000000000002", "fileIds": ["f0"], "defaultName": name });
            let forwarded = json!({ "repositoryId": "0f0f0f0f-0000-4000-8000-000000000001", "changesId": "0f0f0f0f-0000-4000-8000-000000000002", "fileIds": ["f0"], "target": target });
            assert_eq!(
                shell.prepare(&native, "saveFiles", payload),
                Ok(Some(Prepared {
                    payload: forwarded,
                    path: None,
                })),
                "{name}"
            );
            assert_eq!(*native.names.borrow(), [preset], "{name}");
        }
    }

    /// Feature 006 contract Δ3 `importDictionary`: the shell checks the ID against the embedded catalog before the picker.
    /// The service gets the ID and the picked folder. Cancel cancels, and a picker failure gets `PICKER_FAILED`.
    #[test]
    fn import_dictionary_checks_the_id_before_the_picker_and_forwards_the_picked_folder() {
        let shell = Shell::new();
        let folder = shell.folder("uk");
        let picked = Fake {
            folder: Some(folder.clone()),
            ..Fake::default()
        };
        let import = |native: &Fake, language: &str| {
            shell.prepare(native, "importDictionary", json!({ "language": language }))
        };
        assert_eq!(
            import(&picked, "uk"),
            Ok(Some(Prepared {
                payload: json!({ "language": "uk", "folder": folder }),
                path: None,
            }))
        );
        assert_eq!(
            *picked.titles.borrow(),
            ["Choose the folder with the Ukrainian dictionary files"]
        );
        for language in ["xx-Gone", "en"] {
            let native = Fake {
                folder: Some(folder.clone()),
                ..Fake::default()
            };
            assert_eq!(
                import(&native, language),
                Err(Ended::Rejected("INVALID_REQUEST")),
                "{language}"
            );
            assert!(native.calls().is_empty(), "no picker for {language}");
        }
        assert_eq!(import(&Fake::default(), "uk"), Ok(None), "Cancel");
        let failed = Fake {
            pick_failure: Some(dialogs::PICKER_FAILED),
            ..Fake::default()
        };
        assert_eq!(import(&failed, "uk"), Err(Ended::Rejected("PICKER_FAILED")));
    }

    /// Feature 006 contract Δ3 `openLicenceLink`: the URL of `licences[0]` of the catalog entry, or of the `bundled` record.
    /// A return value of 32 or less fails with reason `link` and the URL. An unknown ID opens nothing.
    #[test]
    fn open_licence_link_opens_the_catalog_url_and_a_failed_call_names_it() {
        let prefix = "https://raw.githubusercontent.com/wooorm/dictionaries/8cfea406b505e4d7df52d5a19bce525df98c54ab/dictionaries/";
        for (language, file) in [
            ("en", "en/license"),
            ("uk", "uk/license"),
            ("oc", "oc/license"),
            ("eu", "eu/readme.md"),
        ] {
            let launcher = Recorder::returning(42);
            assert_eq!(
                licence_link(&launcher, &json!({ "language": language })),
                Ok(Some(json!({}))),
                "{language}"
            );
            assert_eq!(
                launcher.steps(),
                [
                    "CoInitializeEx".to_string(),
                    format!("ShellExecuteW {prefix}{file}"),
                    "CoUninitialize".to_string()
                ]
            );
        }
        let launcher = Recorder::returning(32);
        assert_eq!(
            licence_link(&launcher, &json!({ "language": "uk" })),
            Err(Ended::Failed(
                "DICTIONARY_UNAVAILABLE",
                json!({ "reason": "link", "url": format!("{prefix}uk/license") })
            ))
        );
        for language in ["xx-Gone", "EN"] {
            let launcher = Recorder::returning(42);
            assert_eq!(
                licence_link(&launcher, &json!({ "language": language })),
                Err(Ended::Rejected("INVALID_REQUEST")),
                "{language}"
            );
            assert!(launcher.steps().is_empty(), "{language}");
        }
    }

    /// Feature 018 T041, spec FR-028 and FR-029: the launcher gets exactly the URL of the service answer.
    #[test]
    fn open_pull_request_opens_only_the_checked_url_of_the_service() {
        let url = "https://github.com/o/r/compare/main...feature/a%23b?quick_pull=1";
        let answer = |url: Value| json!({ "requestId": "r", "operationId": "o", "state": "succeeded", "result": { "url": url, "remote": "origin", "pushUrlCount": 2 } });
        let launcher = Recorder::returning(42);
        assert_eq!(
            open_pull_request(&launcher, answer(json!(url))),
            json!({ "requestId": "r", "operationId": "o", "state": "succeeded", "result": { "result": "opened", "url": url, "remote": "origin", "pushUrlCount": 2 } })
        );
        assert_eq!(
            launcher.steps(),
            [
                "CoInitializeEx".to_string(),
                format!("ShellExecuteW {url}"),
                "CoUninitialize".to_string()
            ]
        );
        // A bad URL opens nothing, and no part of it reaches the renderer.
        for bad in [
            json!("https://user:token@github.com/o/r"),
            json!("https://gitlab.com/o/r"),
            json!("file:///C:/x.exe"),
            json!(7),
            json!(null),
        ] {
            let launcher = Recorder::returning(42);
            assert_eq!(
                open_pull_request(&launcher, answer(bad.clone())),
                json!({ "requestId": "r", "operationId": "o", "state": "failed", "code": "START_FAILED", "result": {} }),
                "{bad}"
            );
            assert!(launcher.steps().is_empty(), "{bad}");
        }
        // Microsoft Learn `ShellExecuteW`: a value of 32 or less is an error.
        for returned in [32, 2, 0] {
            let launcher = Recorder::returning(returned);
            assert_eq!(
                open_pull_request(&launcher, answer(json!(url))),
                json!({ "requestId": "r", "operationId": "o", "state": "failed", "code": "START_FAILED", "result": { "code": returned } })
            );
        }
    }

    /// Feature 018 T041: the answer of the open repository starts the browser one time. An answer that comes after another
    /// repository opened, or after a service exit, starts nothing, and its URL does not reach the renderer.
    #[test]
    fn open_pull_request_starts_once_and_only_for_the_open_repository() {
        const OTHER: &str = "0f0f0f0f-0000-4000-8000-0000000000ee";
        let url = "https://github.com/o/r/compare/main...topic?quick_pull=1";
        let answer = || json!({ "requestId": CALL, "operationId": "o", "state": "succeeded", "result": { "url": url, "remote": "origin", "pushUrlCount": 1 } });
        let canceled = json!({ "requestId": CALL, "operationId": "o", "state": "canceled", "code": "CANCELED" });
        let shell = Shell::new();
        let native = Fake::default();
        let open = |repository_id: &str| {
            let mut opened = registered("C:\\repo", KEY);
            opened["result"]["repositoryId"] = json!(repository_id);
            let prepared = Prepared {
                payload: json!({}),
                path: None,
            };
            shell.finish(&native, "restoreWorkspace", &prepared, opened);
        };
        let payload = json!({ "repositoryId": REPOSITORY, "branch": "topic" });
        let prepared = shell
            .prepare(&native, "openPullRequest", payload.clone())
            .expect("prepare")
            .expect("prepared");
        assert_eq!(
            prepared,
            Prepared {
                payload,
                path: None
            }
        );
        let finish = || shell.finish(&native, "openPullRequest", &prepared, answer());
        let starts = || {
            let steps = shell.launcher.steps();
            steps
                .iter()
                .filter(|step| step.starts_with("ShellExecuteW"))
                .count()
        };
        assert_eq!(finish(), canceled, "no open repository");
        open(REPOSITORY);
        assert_eq!(starts(), 0);
        assert_eq!(finish()["result"]["result"], "opened");
        assert_eq!(starts(), 1);
        // The key is the same, so only the `repositoryId` decides.
        open(OTHER);
        assert_eq!(finish(), canceled, "another repository");
        open(REPOSITORY);
        release_workspaces(Some(&shell.stores));
        assert_eq!(finish(), canceled, "a service exit");
        assert_eq!(starts(), 1);
    }

    /// Feature 018 T041: a refusal and each other state pass unchanged, and nothing opens.
    #[test]
    fn open_pull_request_passes_each_other_answer_unchanged() {
        let url = "https://github.com/o/r/compare/main...topic?quick_pull=1";
        for response in [
            json!({ "requestId": "r", "state": "succeeded", "result": { "code": "UNKNOWN_HOST", "remote": "origin", "host": "gitlab.com" } }),
            json!({ "requestId": "r", "state": "succeeded" }),
            json!({ "requestId": "r", "state": "rejected", "code": "BUSY" }),
            json!({ "requestId": "r", "state": "failed", "code": "GIT_FAILED", "result": { "url": url } }),
            json!({ "requestId": "r", "state": "unknown", "code": "STATE_UNKNOWN" }),
        ] {
            let launcher = Recorder::returning(42);
            assert_eq!(
                open_pull_request(&launcher, response.clone()),
                response,
                "{response}"
            );
            assert!(launcher.steps().is_empty(), "{response}");
        }
    }

    /// Feature 007 contracts/release.md §5 `openReleaseLink`: a preview build opens the URL of the target.
    /// A `ShellExecuteW` value of 32 or less fails with that value. A local build and an unknown target open nothing.
    #[test]
    fn open_release_link_opens_the_target_url_of_a_preview_build_only() {
        let repository = env!("CARGO_PKG_REPOSITORY");
        let version = env!("CARGO_PKG_VERSION");
        for (target, url) in [
            (
                "hunspell-source",
                format!(
                    "{repository}/releases/download/v{version}/arbareto-{version}-hunspell-source.tar.gz"
                ),
            ),
            (
                "tag-source",
                format!("{repository}/tree/{}", env!("ARBARETO_BUILD_IDENTITY")),
            ),
        ] {
            let launcher = Recorder::returning(42);
            assert_eq!(
                release_link(&launcher, "preview", &json!({ "target": target }), None),
                Ok(Some(json!({}))),
                "{target}"
            );
            assert_eq!(
                launcher.steps(),
                [
                    "CoInitializeEx".to_string(),
                    format!("ShellExecuteW {url}"),
                    "CoUninitialize".to_string()
                ]
            );
        }
        // Feature 018 spec FR-034: the `tag` target opens the release page of the checked version.
        let launcher = Recorder::returning(42);
        assert_eq!(
            release_link(
                &launcher,
                "preview",
                &json!({ "target": "tag", "version": "0.1.8" }),
                Some("0.1.8")
            ),
            Ok(Some(json!({})))
        );
        // Spec FR-034: only the version that this start's check found opens.
        for available in [None, Some("0.1.9")] {
            let launcher = Recorder::returning(42);
            assert_eq!(
                release_link(
                    &launcher,
                    "preview",
                    &json!({ "target": "tag", "version": "0.1.8" }),
                    available
                ),
                Err(Ended::Rejected("RELEASE_LINK_UNAVAILABLE")),
                "{available:?}"
            );
            assert!(launcher.steps().is_empty(), "{available:?}");
        }
        assert_eq!(
            launcher.steps()[1],
            format!("ShellExecuteW {repository}/releases/tag/v0.1.8")
        );
        for returned in [32, 2, 0] {
            let launcher = Recorder::returning(returned);
            assert_eq!(
                release_link(
                    &launcher,
                    "preview",
                    &json!({ "target": "tag-source" }),
                    None
                ),
                Err(Ended::Failed(
                    "RELEASE_LINK_OPEN_FAILED",
                    json!({ "shellExecuteResult": returned })
                )),
                "{returned}"
            );
        }
        let launcher = Recorder {
            initialized: false,
            ..Recorder::returning(42)
        };
        assert_eq!(
            release_link(
                &launcher,
                "preview",
                &json!({ "target": "tag-source" }),
                None
            ),
            Err(Ended::Failed("RELEASE_LINK_OPEN_FAILED", json!({})))
        );
        for (channel, payload, code) in [
            (
                "local",
                json!({ "target": "hunspell-source" }),
                "RELEASE_LINK_UNAVAILABLE",
            ),
            (
                "local",
                json!({ "target": "tag-source" }),
                "RELEASE_LINK_UNAVAILABLE",
            ),
            ("preview", json!({ "target": "other" }), "INVALID_REQUEST"),
            ("preview", json!({}), "INVALID_REQUEST"),
            // Feature 018 contract Δ3: the `tag` target needs a checked version.
            (
                "local",
                json!({ "target": "tag", "version": "0.1.8" }),
                "RELEASE_LINK_UNAVAILABLE",
            ),
            ("preview", json!({ "target": "tag" }), "INVALID_REQUEST"),
            (
                "preview",
                json!({ "target": "tag", "version": "0.1.8/../../x" }),
                "INVALID_REQUEST",
            ),
        ] {
            let launcher = Recorder::returning(42);
            assert_eq!(
                release_link(&launcher, channel, &payload, Some("0.1.8")),
                Err(Ended::Rejected(code)),
                "{channel} {payload}"
            );
            assert!(launcher.steps().is_empty(), "{channel} {payload}");
        }
    }

    /// Feature 018 plan.md D8 and T047: the stored setting off answers `skipped off` before any forward.
    #[test]
    fn check_for_update_with_the_stored_setting_off_answers_skipped_off() {
        let shell = Shell::new();
        let update = update_check::Status::default();
        assert_eq!(
            check_for_update(&shell.stores, &update, "preview"),
            Err(Ended::Answered(
                json!({ "result": "skipped", "reason": "off" })
            ))
        );
    }

    /// The `checkForUpdate` steps of `Service` for a build of `channel`.
    struct UpdateSteps {
        shell: Shell,
        update: update_check::Status,
        channel: &'static str,
    }

    impl NativeFirst for UpdateSteps {
        fn prepare(&self, operation: &str, _: &Value) -> Result<Option<Prepared>, Ended> {
            assert_eq!(operation, "checkForUpdate");
            check_for_update(&self.shell.stores, &self.update, self.channel)
        }

        fn answer(&self, _: &str, _: &Value) -> Result<Option<Value>, Ended> {
            unreachable!("checkForUpdate is no native answer")
        }

        fn finish(&self, _: &str, _: &Prepared, response: Value) -> Value {
            self.update.finish(&response);
            response
        }

        fn request_close(&self, _: close::Request) -> Decision {
            unreachable!("no close request")
        }
    }

    /// Sends one `checkForUpdate` through the renderer route. It returns the service frames and the status for About.
    fn update_frames(channel: &'static str, enabled: bool, sent: bool) -> (usize, Value) {
        let steps = Arc::new(UpdateSteps {
            shell: Shell::new(),
            update: update_check::Status::default(),
            channel,
        });
        lock(&steps.shell.stores.settings).update_check = enabled;
        let frames = Arc::new(Mutex::new(0));
        let counted = Arc::clone(&frames);
        let ipc = Ipc::new(Arc::new(move |_| {
            *counted.lock().expect("frames") += 1;
            sent
        }));
        let id = "11111111-1111-4111-8111-111111111111";
        ipc.set_session(Some(id.to_string()));
        let native: std::sync::Weak<UpdateSteps> = Arc::downgrade(&steps);
        ipc.set_native(native);
        let request = json!({ "version": 1, "sessionId": id, "requestId": id, "operation": "checkForUpdate", "payload": {} });
        let body = tauri::ipc::InvokeBody::Raw(request.to_string().into_bytes());
        ipc.handle(
            MAIN_WINDOW,
            "http://tauri.localhost/",
            &body,
            "checkForUpdate",
        );
        let count = *frames.lock().expect("frames");
        (count, steps.update.read())
    }

    /// Feature 018 spec FR-030, FR-031, and SC-008: only the service sends the request, and it gets no frame.
    #[test]
    fn no_update_request_leaves_the_app_while_the_option_is_off_or_the_build_is_local() {
        assert!(!Settings::default().update_check, "off by default");
        assert_eq!(
            update_frames("preview", false, true),
            (0, json!({ "result": "skipped", "reason": "off" }))
        );
        assert_eq!(
            update_frames("local", true, true),
            (0, json!({ "result": "skipped", "reason": "local" }))
        );
        // The same route writes one frame when the option is on.
        assert_eq!(
            update_frames("preview", true, true),
            (1, json!({ "result": "checking" }))
        );
    }

    /// Feature 018 data-model §4, user decision 2026-12-11.
    #[test]
    fn a_failed_forward_is_a_check_without_a_result() {
        assert_eq!(
            update_frames("preview", true, false),
            (1, json!({ "result": "failed", "code": "NO_RESULT" }))
        );
    }

    /// Feature 018 contract Δ4 and T047: the stored setting on forwards the build repository and version of a preview build.
    #[test]
    fn check_for_update_with_the_stored_setting_on_forwards_the_build_facts() {
        let shell = Shell::new();
        lock(&shell.stores.settings).update_check = true;
        let update = update_check::Status::default();
        let (owner, name) = env!("CARGO_PKG_REPOSITORY")
            .strip_prefix("https://github.com/")
            .and_then(|rest| rest.split_once('/'))
            .expect("repository");
        assert_eq!(
            check_for_update(&shell.stores, &update, "preview"),
            Ok(Some(Prepared {
                payload: json!({ "owner": owner, "repository": name, "version": env!("CARGO_PKG_VERSION"), "preview": true }),
                path: None,
            }))
        );
        assert_eq!(
            check_for_update(&shell.stores, &update_check::Status::default(), "local"),
            Err(Ended::Answered(
                json!({ "result": "skipped", "reason": "local" })
            ))
        );
    }

    #[test]
    fn a_clone_forwards_only_the_url_and_the_context_ids_and_a_success_stores_the_recent_entry_and_the_last_clone_parent()
     {
        let shell = Shell::new();
        let destination = shell.fixture.path(r"clones\repo");
        let url = "https://example.test/team/repo.git";
        let prepared = shell
            .prepare(
                &Fake::default(),
                "clone",
                json!({ "url": url, "destination": destination, "keyFile": "none" }),
            )
            .expect("checked")
            .expect("contexts");
        let payload = prepared.payload.as_object().expect("payload");
        let mut keys: Vec<&String> = payload.keys().collect();
        keys.sort();
        assert_eq!(keys, ["bootstrapId", "cloneId", "url"], "no path");
        assert_eq!(payload["url"], url);
        let now = Instant::now();
        let id = |key: &str| payload[key].as_str().expect("ID").to_string();
        let discovery = shell
            .contexts
            .get(&id("bootstrapId"), now)
            .expect("discovery");
        let clone = shell.contexts.get(&id("cloneId"), now).expect("clone");
        assert_eq!(
            (discovery.kind, clone.kind),
            (
                crate::bootstrap::ContextKind::RepositoryDiscovery,
                crate::bootstrap::ContextKind::Clone
            )
        );
        assert_eq!(
            (discovery.path, clone.path),
            (destination.clone(), destination.clone())
        );
        assert_eq!(prepared.path, Some(destination.clone()));
        let failed = json!({ "requestId": CALL, "state": "failed", "code": "GIT_FAILED" });
        assert_eq!(
            shell.finish(&Fake::default(), "clone", &prepared, failed.clone()),
            failed
        );
        assert_eq!(shell.recent(), []);
        assert_eq!(lock(&shell.stores.settings).sync.last_clone_parent, None);
        let root = destination.to_str().expect("path").replace('\\', "/");
        let response = registered(&root, KEY);
        assert_eq!(
            shell.finish(&Fake::default(), "clone", &prepared, response.clone()),
            response
        );
        assert_eq!(shell.recent(), [(PathBuf::from(&root), KEY.to_string())]);
        let saved = settings::load(&shell.stores.settings_path);
        assert_eq!(
            saved.sync.last_clone_parent,
            Some(shell.fixture.path("clones"))
        );
        assert_eq!(saved.recent.len(), 1);
        assert_eq!(
            saved.last_repository, None,
            "a clone is no open of a chosen folder"
        );
    }

    #[test]
    fn a_clone_with_a_destination_outside_the_path_rules_is_rejected_before_any_dialog() {
        let shell = Shell::new();
        let native = Fake::default();
        assert_eq!(
            shell.prepare(
                &native,
                "clone",
                json!({ "url": "https://example.test/a.git", "destination": r"\\?\C:\src\a", "keyFile": "picked" }),
            ),
            Err(Ended::Rejected("INVALID_REQUEST"))
        );
        assert!(native.calls().is_empty());
    }

    /// The routing before the single decode: the renderer check, the kind match, and `handle` each decoded the body.
    fn routed_by_three_decodes(body: &str) -> Option<Routed> {
        if let Some(message) = crate::ipc::renderer_message(body) {
            return Some(Routed::Renderer(message));
        }
        let frame = decode_strict(body)?;
        match frame.get("kind").and_then(Value::as_str) {
            Some("process") => decode_strict(body).map(Routed::Process),
            Some("handshake") => Some(Routed::Handshake(frame)),
            Some("mutation") => Some(Routed::Mutation(frame)),
            Some("trust") => Some(Routed::Trust(frame)),
            _ => None,
        }
    }

    #[test]
    fn one_strict_decode_routes_each_frame_like_three_decodes() {
        let response = json!({ "requestId": CALL, "state": "succeeded", "result": {} });
        let progress = json!({ "requestId": CALL, "operationId": CALL, "state": "running", "counters": {}, "stalled": false });
        let output = json!({ "kind": "process", "process": { "type": "output", "callId": CALL, "stream": "stdout", "data": "YQ==" } });
        let mut frames = vec![
            json!({ "kind": "public", "response": response }).to_string(),
            json!({ "kind": "public", "progress": progress }).to_string(),
            json!({ "kind": "public", "progress": { "requestId": CALL } }).to_string(),
            json!({ "kind": "public", "response": response, "extra": 1 }).to_string(),
            json!({ "kind": "public", "response": [] }).to_string(),
            output.to_string(),
            json!({ "kind": "handshake", "handshake": { "sessionId": CALL } }).to_string(),
            json!({ "kind": "mutation", "mutation": { "type": "started", "callId": CALL, "markerId": CALL } }).to_string(),
            json!({ "kind": "trust", "trust": { "type": "revoke", "callId": CALL, "endedProcesses": 0 } }).to_string(),
            json!({ "kind": "other" }).to_string(),
            "[1,2]".to_string(),
            "not JSON".to_string(),
            r#"{"kind":"process","kind":"process"}"#.to_string(),
            format!("{output} x"),
            format!("{}{}", "[".repeat(17), "]".repeat(17)),
            r#"{"kind":"process","process":{"type":"run","callId":"\ud800"}}"#.to_string(),
            r#"{"kind":"\udc00x","process":{}}"#.to_string(),
            r#"{"kind":"public","progress":{"requestId":"\ud800A"}}"#.to_string(),
            r#"{"\ud800":"process"}"#.to_string(),
        ];
        frames.push(format!(
            r#"{{"kind":"public","response":{{"text":"\ud800","requestId":"{CALL}"}}}}"#
        ));
        for frame in &frames {
            assert_eq!(routed(frame), routed_by_three_decodes(frame), "{frame}");
        }
        assert_eq!(
            routed(r#"{"kind":"process","process":{"type":"run","callId":"\ud800"}}"#),
            Some(Routed::Process(
                json!({ "kind": "process", "process": { "type": "run", "callId": null } })
            )),
            "a lone surrogate decodes to null"
        );
        assert_eq!(
            routed(&frames[19]),
            Some(Routed::Renderer(ToRenderer::Response(
                json!({ "text": null, "requestId": CALL })
            )))
        );
        for refused in [2, 3, 4, 9, 10, 11, 12, 13, 14, 16, 17, 18] {
            assert_eq!(routed(&frames[refused]), None, "{}", frames[refused]);
        }
    }
}
