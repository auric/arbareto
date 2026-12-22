// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};

use serde_json::Value;
use windows::Win32::UI::WindowsAndMessaging::IDCANCEL;

use crate::dialogs::{Button, Confirmation, Native};
use crate::process_requests::is_identifier;
use crate::schema::mutation_request::{StartedAction, StartedDirection, StartedKind};

/// Escape, Alt+F4, the close button, and Enter on the default return `IDCANCEL`, so Stay open carries that ID.
const STAY_OPEN: i32 = IDCANCEL.0;
/// Custom button IDs stay clear of the common button IDs 1 to 11.
const INTERRUPT: i32 = 100;

const INVALID: &str = "INVALID_REQUEST";
const ENVELOPE_KEYS: [&str; 5] = ["version", "sessionId", "requestId", "operation", "payload"];

/// One close request: a renderer `requestClose` choice (contract §3), or a close of the main window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Request {
    Stay,
    CloseIfIdle,
    InterruptAndClose,
    /// The title-bar close button or Alt+F4 on the main window.
    Window,
}

impl Request {
    /// The renderer envelope of `requestClose`. The shell never forwards it.
    pub fn parse(envelope: &Value) -> Result<Request, &'static str> {
        let fields = envelope.as_object().ok_or(INVALID)?;
        match fields.get("version") {
            None => return Err(INVALID),
            Some(version) if version.as_u64() != Some(1) => return Err("PROTOCOL_VERSION"),
            Some(_) => {}
        }
        let identifier = |key| {
            fields
                .get(key)
                .and_then(Value::as_str)
                .is_some_and(is_identifier)
        };
        let payload = fields
            .get("payload")
            .and_then(Value::as_object)
            .ok_or(INVALID)?;
        if fields.len() != ENVELOPE_KEYS.len()
            || !ENVELOPE_KEYS.iter().all(|key| fields.contains_key(*key))
            || !identifier("sessionId")
            || !identifier("requestId")
            || fields.get("operation").and_then(Value::as_str) != Some("requestClose")
            || payload.len() != 1
        {
            return Err(INVALID);
        }
        match payload.get("choice").and_then(Value::as_str) {
            Some("stay") => Ok(Request::Stay),
            Some("closeIfIdle") => Ok(Request::CloseIfIdle),
            Some("interruptAndClose") => Ok(Request::InterruptAndClose),
            _ => Err(INVALID),
        }
    }
}

/// The result of one close request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    /// A `stay` request. No prompt showed.
    Stay,
    /// The prompt gave any result other than Interrupt and close.
    StayOpen,
    /// The application closes.
    Close,
}

/// One running mutation by its plan.md "Status and fallback texts" mutation name.
/// Feature 003 plan.md D12: a `sync` takes the name of its action, and `integrate` is "Pull".
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Mutation {
    HunkStaging,
    HunkUnstaging,
    FileStaging,
    FileUnstaging,
    MarkResolved,
    Commit,
    UpdateSubmodules,
    Fetch,
    FetchAll,
    Pull,
    Push,
    ForcePush,
    Abort,
    Continue,
    Skip,
    /// Feature 003 plan.md D12: a clone has no `started` frame. The shell names it from its own clone contexts.
    Clone,
    // Feature 004 contract Δ6: kind `workbench` takes the name of its action, and kind `applyFiles` that of its direction.
    Switch,
    CreateBranch,
    RenameBranch,
    DeleteBranch,
    Merge,
    Rebase,
    ChooseOurs,
    ChooseTheirs,
    MergeTool,
    AddWorktree,
    RemoveWorktree,
    PruneWorktrees,
    SaveGitSettings,
    StageFiles,
    UnstageFiles,
    // Feature 005 contract Δ6.
    DeleteFiles,
    SaveGitignore,
    SaveExclude,
    // Feature 008 contract Δ6.
    RevertLines,
    RevertFiles,
    RevertUnstaged,
    // Feature 010 contract Δ6.
    Reset,
    CreateTag,
    CherryPick,
    RevertCommit,
    // Feature 013 contract Δ2.
    RenameFile,
    StopTracking,
    // Feature 011 contract Δ6.
    DeleteRemoteBranch,
    // Feature 015 contract Δ1.
    StashPush,
    StashApply,
    StashPop,
    StashDrop,
    StashBranch,
    // Feature 024 contract Δ3.
    BisectStart,
    BisectMark,
    BisectNext,
    BisectStop,
    // Feature 025 contract Δ1.
    SubmoduleAdd,
    SubmoduleSync,
    SubmoduleInit,
    SubmoduleRemove,
    SubmoduleLeftovers,
    // Feature 022 contract Δ1.
    PruneCheck,
    ChangeRemote,
    PruneBranches,
    /// Feature 027 contract Δ4: a `sync` fetch with `background: true`.
    BackgroundFetch,
    // Feature 017 plan.md D9.
    DeleteTag,
    PushTag,
    DeleteRemoteTag,
    DeleteMergedBranches,
    SetUpstream,
    UnsetUpstream,
    // Feature 023 T058.
    InteractiveRebase,
}

impl Mutation {
    /// The mutation of a `started` frame (contract §6 "Mutation frames", feature 003 and feature 004 contract Δ6).
    /// `None`: a hunk or file action without a direction, another kind with one, `resolve` outside a file action,
    /// `action` outside kinds `sync` and `workbench`, kind `sync` or `workbench` without an action of its own list,
    /// or kind `applyFiles` without `stage` or `unstage`.
    pub fn of(
        kind: StartedKind,
        direction: Option<StartedDirection>,
        action: Option<StartedAction>,
        background: Option<bool>,
    ) -> Option<Mutation> {
        use StartedAction as A;
        use StartedDirection::{Resolve, Stage, Unstage};
        // Feature 027 contract Δ4: typify reads the `background: true` constant as a `bool`.
        match (background, kind, direction, action) {
            (None, ..) => {}
            (Some(true), StartedKind::Sync, None, Some(A::Fetch)) => {
                return Some(Mutation::BackgroundFetch);
            }
            _ => return None,
        }
        Some(match (kind, direction, action) {
            (StartedKind::ApplyHunk, Some(Stage), None) => Mutation::HunkStaging,
            (StartedKind::ApplyHunk, Some(Unstage), None) => Mutation::HunkUnstaging,
            (StartedKind::ApplyFile, Some(Stage), None) => Mutation::FileStaging,
            (StartedKind::ApplyFile, Some(Unstage), None) => Mutation::FileUnstaging,
            (StartedKind::ApplyFile, Some(Resolve), None) => Mutation::MarkResolved,
            (StartedKind::ApplyFiles, Some(Stage), None) => Mutation::StageFiles,
            (StartedKind::ApplyFiles, Some(Unstage), None) => Mutation::UnstageFiles,
            (StartedKind::Commit, None, None) => Mutation::Commit,
            (StartedKind::UpdateSubmodules, None, None) => Mutation::UpdateSubmodules,
            (StartedKind::Sync, None, Some(action)) => match action {
                A::Fetch => Mutation::Fetch,
                A::FetchAll => Mutation::FetchAll,
                A::Pull | A::Integrate => Mutation::Pull,
                A::Push => Mutation::Push,
                A::ForcePush => Mutation::ForcePush,
                A::Abort => Mutation::Abort,
                A::Continue => Mutation::Continue,
                A::Skip => Mutation::Skip,
                A::DeleteRemoteBranch => Mutation::DeleteRemoteBranch,
                A::PruneCheck => Mutation::PruneCheck,
                A::PushTag => Mutation::PushTag,
                A::DeleteRemoteTag => Mutation::DeleteRemoteTag,
                _ => return None,
            },
            (StartedKind::Workbench, None, Some(action)) => match action {
                A::Switch => Mutation::Switch,
                A::CreateBranch => Mutation::CreateBranch,
                A::RenameBranch => Mutation::RenameBranch,
                A::DeleteBranch => Mutation::DeleteBranch,
                A::Merge => Mutation::Merge,
                A::Rebase => Mutation::Rebase,
                A::ChooseOurs => Mutation::ChooseOurs,
                A::ChooseTheirs => Mutation::ChooseTheirs,
                A::Mergetool => Mutation::MergeTool,
                A::WorktreeAdd => Mutation::AddWorktree,
                A::WorktreeRemove => Mutation::RemoveWorktree,
                A::WorktreePrune => Mutation::PruneWorktrees,
                A::ConfigSave => Mutation::SaveGitSettings,
                A::DeleteFiles => Mutation::DeleteFiles,
                A::IgnoreSaveGitignore => Mutation::SaveGitignore,
                A::IgnoreSaveExclude => Mutation::SaveExclude,
                A::RevertLines => Mutation::RevertLines,
                A::RevertFiles => Mutation::RevertFiles,
                A::RevertUnstaged => Mutation::RevertUnstaged,
                A::Reset => Mutation::Reset,
                A::CreateTag => Mutation::CreateTag,
                A::CherryPick => Mutation::CherryPick,
                A::RevertCommit => Mutation::RevertCommit,
                A::RenameFile => Mutation::RenameFile,
                A::StopTracking => Mutation::StopTracking,
                A::StashPush => Mutation::StashPush,
                A::StashApply => Mutation::StashApply,
                A::StashPop => Mutation::StashPop,
                A::StashDrop => Mutation::StashDrop,
                A::StashBranch => Mutation::StashBranch,
                A::BisectStart => Mutation::BisectStart,
                A::BisectMark => Mutation::BisectMark,
                A::BisectNext => Mutation::BisectNext,
                A::BisectStop => Mutation::BisectStop,
                A::SubmoduleAdd => Mutation::SubmoduleAdd,
                A::SubmoduleSync => Mutation::SubmoduleSync,
                A::SubmoduleInit => Mutation::SubmoduleInit,
                A::SubmoduleRemove => Mutation::SubmoduleRemove,
                A::SubmoduleLeftovers => Mutation::SubmoduleLeftovers,
                A::RemoteChange => Mutation::ChangeRemote,
                A::RemotePrune => Mutation::PruneBranches,
                A::DeleteTag => Mutation::DeleteTag,
                A::DeleteMergedBranches => Mutation::DeleteMergedBranches,
                A::SetUpstream => Mutation::SetUpstream,
                A::UnsetUpstream => Mutation::UnsetUpstream,
                A::InteractiveRebase => Mutation::InteractiveRebase,
                _ => return None,
            },
            _ => return None,
        })
    }

    /// The `started` kind of the mutation. A clone has no `started` frame.
    pub fn kind(self) -> Option<StartedKind> {
        use Mutation as M;
        Some(match self {
            M::HunkStaging | M::HunkUnstaging => StartedKind::ApplyHunk,
            M::FileStaging | M::FileUnstaging | M::MarkResolved => StartedKind::ApplyFile,
            M::Commit => StartedKind::Commit,
            M::UpdateSubmodules => StartedKind::UpdateSubmodules,
            M::Fetch
            | M::FetchAll
            | M::Pull
            | M::Push
            | M::ForcePush
            | M::Abort
            | M::Continue
            | M::Skip
            | M::DeleteRemoteBranch
            | M::PruneCheck
            | M::BackgroundFetch
            | M::PushTag
            | M::DeleteRemoteTag => StartedKind::Sync,
            M::Switch
            | M::CreateBranch
            | M::RenameBranch
            | M::DeleteBranch
            | M::Merge
            | M::Rebase
            | M::ChooseOurs
            | M::ChooseTheirs
            | M::MergeTool
            | M::AddWorktree
            | M::RemoveWorktree
            | M::PruneWorktrees
            | M::SaveGitSettings
            | M::DeleteFiles
            | M::SaveGitignore
            | M::SaveExclude
            | M::RevertLines
            | M::RevertFiles
            | M::RevertUnstaged
            | M::Reset
            | M::CreateTag
            | M::CherryPick
            | M::RevertCommit
            | M::RenameFile
            | M::StopTracking
            | M::StashPush
            | M::StashApply
            | M::StashPop
            | M::StashDrop
            | M::StashBranch
            | M::BisectStart
            | M::BisectMark
            | M::BisectNext
            | M::BisectStop
            | M::SubmoduleAdd
            | M::SubmoduleSync
            | M::SubmoduleInit
            | M::SubmoduleRemove
            | M::SubmoduleLeftovers
            | M::ChangeRemote
            | M::PruneBranches
            | M::DeleteTag
            | M::DeleteMergedBranches
            | M::SetUpstream
            | M::UnsetUpstream
            | M::InteractiveRebase => StartedKind::Workbench,
            M::StageFiles | M::UnstageFiles => StartedKind::ApplyFiles,
            M::Clone => return None,
        })
    }

    fn name(self) -> &'static str {
        match self {
            Mutation::HunkStaging => "Hunk staging",
            Mutation::HunkUnstaging => "Hunk unstaging",
            Mutation::FileStaging => "File staging",
            Mutation::FileUnstaging => "File unstaging",
            Mutation::MarkResolved => "Mark resolved",
            Mutation::Commit => "Commit",
            Mutation::UpdateSubmodules => "Update submodules",
            Mutation::Fetch => "Fetch",
            Mutation::FetchAll => "Fetch all remotes",
            Mutation::Pull => "Pull",
            Mutation::Push => "Push",
            Mutation::ForcePush => "Force push with lease",
            Mutation::Abort => "Abort",
            Mutation::Continue => "Continue",
            Mutation::Skip => "Skip",
            Mutation::Clone => "Clone",
            Mutation::Switch => "Switch",
            Mutation::CreateBranch => "Create branch",
            Mutation::RenameBranch => "Rename branch",
            Mutation::DeleteBranch => "Delete branch",
            Mutation::Merge => "Merge",
            Mutation::Rebase => "Rebase",
            Mutation::ChooseOurs => "Choose ours",
            Mutation::ChooseTheirs => "Choose theirs",
            Mutation::MergeTool => "Merge tool",
            Mutation::AddWorktree => "Add worktree",
            Mutation::RemoveWorktree => "Remove worktree",
            Mutation::PruneWorktrees => "Prune worktrees",
            Mutation::SaveGitSettings => "Save Git settings",
            Mutation::StageFiles => "Stage files",
            Mutation::UnstageFiles => "Unstage files",
            Mutation::DeleteFiles => "Delete files",
            Mutation::SaveGitignore => "Save .gitignore",
            Mutation::SaveExclude => "Save info/exclude",
            Mutation::RevertLines => "Revert lines",
            Mutation::RevertFiles => "Revert files",
            Mutation::RevertUnstaged => "Revert unstaged changes",
            Mutation::Reset => "Reset",
            Mutation::CreateTag => "Create tag",
            Mutation::CherryPick => "Cherry-pick",
            Mutation::RevertCommit => "Revert commit",
            Mutation::RenameFile => "Rename file",
            Mutation::StopTracking => "Stop tracking",
            Mutation::DeleteRemoteBranch => "Delete remote branch",
            Mutation::StashPush => "Stash changes",
            Mutation::StashApply => "Apply stash",
            Mutation::StashPop => "Pop stash",
            Mutation::StashDrop => "Drop stash",
            Mutation::StashBranch => "Create branch from stash",
            // Feature 024 plan.md D11. A `bisect-mark` frame does not name its mark, and D11 has no text for all marks.
            Mutation::BisectStart => "Start bisect",
            Mutation::BisectMark => "Mark commit",
            Mutation::BisectNext => "Check out next commit",
            Mutation::BisectStop => "Stop bisect",
            // Feature 025 plan.md "Texts" closeNames.
            Mutation::SubmoduleAdd => "Add submodule",
            Mutation::SubmoduleSync => "Synchronize submodule URLs",
            Mutation::SubmoduleInit => "Initialize submodule",
            Mutation::SubmoduleRemove => "Remove submodule",
            Mutation::SubmoduleLeftovers => "Remove leftovers",
            Mutation::PruneCheck => "Prune",
            Mutation::ChangeRemote => "Change remote",
            Mutation::PruneBranches => "Prune branches",
            Mutation::BackgroundFetch => "Background fetch",
            // Feature 017 plan.md D12: G8a, G1 and G3 without the ellipsis, G33d, and G51a.
            Mutation::DeleteTag => "Delete tag",
            Mutation::PushTag => "Push tag",
            Mutation::DeleteRemoteTag => "Delete tag on remote",
            Mutation::DeleteMergedBranches => "Delete branches",
            Mutation::SetUpstream => "Set upstream",
            Mutation::UnsetUpstream => "Remove upstream",
            Mutation::InteractiveRebase => "Interactive rebase",
        }
    }
}

/// The mutations from their `started` reply with a marker ID to `ended` (contract §6 "Recovery markers").
/// A clone counts from the first request that owns its contexts to its `closeJob` (feature 003 contract Δ6).
/// Lingering Jobs never enter it.
/// Feature 013 spec FR-019: the `git difftool` runs that the shell started and that did not exit, by call ID.
#[derive(Default)]
pub struct Running(Mutex<HashMap<String, Mutation>>, Mutex<HashSet<String>>);

impl Running {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Mutation>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn tools_lock(&self) -> MutexGuard<'_, HashSet<String>> {
        self.1
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn started(&self, operation_id: &str, mutation: Mutation) {
        self.lock().insert(operation_id.to_string(), mutation);
    }

    pub fn ended(&self, operation_id: &str) {
        self.lock().remove(operation_id);
    }

    /// A `run` with the `difftool` environment policy started its process.
    pub fn tool_started(&self, call_id: &str) {
        self.tools_lock().insert(call_id.to_string());
    }

    /// The process of a `run` exited. A call that is no diff tool changes nothing.
    pub fn tool_exited(&self, call_id: &str) {
        self.tools_lock().remove(call_id);
    }

    /// The open diff tools of the close prompt.
    pub fn tools(&self) -> usize {
        self.tools_lock().len()
    }

    /// After a service exit, once the operation Jobs close. `ended` never arrives then.
    pub fn service_exited(&self) {
        self.lock().clear();
        self.tools_lock().clear();
    }

    /// The running mutations, sorted and without repeats.
    /// Feature 027 contract Δ4: a background fetch does not join the close confirmation list.
    pub fn mutations(&self) -> Vec<Mutation> {
        let mut mutations: Vec<Mutation> = self
            .lock()
            .values()
            .copied()
            .filter(|mutation| *mutation != Mutation::BackgroundFetch)
            .collect();
        mutations.sort();
        mutations.dedup();
        mutations
    }
}

/// The native close prompt for the running mutations (plan.md "Close during mutation").
pub fn prompt(mutations: &[Mutation]) -> Confirmation {
    let names: Vec<&str> = mutations.iter().map(|mutation| mutation.name()).collect();
    let (names, verb, object) = match names.as_slice() {
        [one] => (one.to_string(), "is", "it"),
        [first @ .., last] => (format!("{} and {last}", first.join(", ")), "are", "them"),
        [] => (String::new(), "is", "it"),
    };
    Confirmation {
        instruction: None,
        details: None,
        text: format!(
            "{names} {verb} running. Arbareto cannot guarantee a rollback if you interrupt {object}. The repository can keep a part of the change."
        ),
        buttons: vec![
            Button {
                id: INTERRUPT,
                label: "Interrupt and close",
            },
            Button {
                id: STAY_OPEN,
                label: "Stay open",
            },
        ],
        default_button: STAY_OPEN,
        accept_button: INTERRUPT,
        shield: false,
    }
}

/// Feature 013 spec FR-019: the diff tool line of the close prompt. The spec text has no singular form.
fn tools_line(tools: usize) -> String {
    format!("{tools} diff tools are open. Save your changes in them first.")
}

/// Feature 013 spec FR-019: the mutation prompt with the diff tool line, or the diff tool prompt alone.
pub fn tools_prompt(mutations: &[Mutation], tools: usize) -> Confirmation {
    if !mutations.is_empty() {
        let mut confirmation = prompt(mutations);
        if tools > 0 {
            confirmation.text = format!("{}\n\n{}", confirmation.text, tools_line(tools));
        }
        return confirmation;
    }
    Confirmation {
        instruction: None,
        details: None,
        text: tools_line(tools),
        buttons: vec![
            Button {
                id: INTERRUPT,
                label: "Close tools and exit",
            },
            Button {
                id: STAY_OPEN,
                label: "Stay open",
            },
        ],
        default_button: STAY_OPEN,
        accept_button: INTERRUPT,
        shield: false,
    }
}

/// Decides one close request. Only the accept button ID closes during a running mutation or with open diff tools.
pub fn decide(request: Request, running: &Running, native: &dyn Native) -> Decision {
    if request == Request::Stay {
        return Decision::Stay;
    }
    let (mutations, tools) = (running.mutations(), running.tools());
    if mutations.is_empty() && tools == 0 {
        return Decision::Close;
    }
    if native.confirm(&tools_prompt(&mutations, tools)) == Some(INTERRUPT) {
        Decision::Close
    } else {
        Decision::StayOpen
    }
}

/// The owned Jobs that an application close ends (contract §6 "Lingering Jobs").
pub trait Owner {
    fn close_operation_jobs(&self);
    fn close_lingering_jobs(&self);
    fn close_service_job(&self);
}

/// Closes the operation Jobs, then the lingering Jobs, then the service Job.
pub fn shut_down(owner: &dyn Owner) {
    owner.close_operation_jobs();
    owner.close_lingering_jobs();
    owner.close_service_job();
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::cell::RefCell;

    use serde_json::json;
    use windows::Win32::UI::WindowsAndMessaging::IDCANCEL;

    use crate::bootstrap::{PhysicalIdentity, read_identity};
    use crate::dialogs::tests::{Fake, Press};
    use crate::jobs::tests::Fixture;
    use crate::settings::{Markers, Started, StartedReply};

    const OPERATION: &str = "0f0f0f0f-0000-4000-8000-000000000001";
    const OTHER: &str = "0f0f0f0f-0000-4000-8000-000000000002";
    const INTERRUPT: &str = "Interrupt and close";
    const STAY_OPEN: &str = "Stay open";

    const CLOSING: [Request; 3] = [
        Request::CloseIfIdle,
        Request::InterruptAndClose,
        Request::Window,
    ];

    /// Enter on the default, Escape, Alt+F4, and the close button, Stay open, an unknown ID, and a call failure.
    const STAYS: [Press; 5] = [
        Press::Default,
        Press::Id(IDCANCEL.0),
        Press::Label(STAY_OPEN),
        Press::Id(0),
        Press::Fail,
    ];

    /// A `Fake` with no scripted press. A prompt panics.
    fn no_prompt() -> Fake {
        Fake::pressing(&[])
    }

    fn running(mutations: &[(&str, Mutation)]) -> Running {
        let running = Running::default();
        for &(operation_id, mutation) in mutations {
            running.started(operation_id, mutation);
        }
        running
    }

    fn envelope(payload: Value) -> Value {
        json!({
            "version": 1,
            "sessionId": "0f0f0f0f-0000-4000-8000-0000000000aa",
            "requestId": "0f0f0f0f-0000-4000-8000-0000000000bb",
            "operation": "requestClose",
            "payload": payload,
        })
    }

    #[derive(Default)]
    struct Recorder(RefCell<Vec<&'static str>>);

    impl Owner for Recorder {
        fn close_operation_jobs(&self) {
            self.0.borrow_mut().push("operation");
        }
        fn close_lingering_jobs(&self) {
            self.0.borrow_mut().push("lingering");
        }
        fn close_service_job(&self) {
            self.0.borrow_mut().push("service");
        }
    }

    #[test]
    fn the_three_choices_parse() {
        for (choice, request) in [
            ("stay", Request::Stay),
            ("closeIfIdle", Request::CloseIfIdle),
            ("interruptAndClose", Request::InterruptAndClose),
        ] {
            assert_eq!(
                Request::parse(&envelope(json!({ "choice": choice }))),
                Ok(request)
            );
        }
    }

    #[test]
    fn another_payload_or_envelope_is_invalid() {
        for payload in [
            json!({}),
            json!({ "choice": "close" }),
            json!({ "choice": "Stay" }),
            json!({ "choice": true }),
            json!({ "choice": "stay", "extra": 1 }),
            json!(["stay"]),
        ] {
            assert_eq!(
                Request::parse(&envelope(payload.clone())),
                Err("INVALID_REQUEST"),
                "{payload}"
            );
        }
        let mut extra = envelope(json!({ "choice": "stay" }));
        extra["repositoryId"] = json!("0f0f0f0f-0000-4000-8000-0000000000cc");
        assert_eq!(Request::parse(&extra), Err("INVALID_REQUEST"));
        let mut session = envelope(json!({ "choice": "stay" }));
        session["sessionId"] = json!("not an id");
        assert_eq!(Request::parse(&session), Err("INVALID_REQUEST"));
    }

    #[test]
    fn another_version_is_a_protocol_error() {
        let mut version = envelope(json!({ "choice": "stay" }));
        version["version"] = json!(2);
        assert_eq!(Request::parse(&version), Err("PROTOCOL_VERSION"));
        version.as_object_mut().expect("object").remove("version");
        assert_eq!(Request::parse(&version), Err("INVALID_REQUEST"));
    }

    #[test]
    fn stay_never_prompts_with_or_without_a_running_mutation() {
        for running in [
            Running::default(),
            running(&[(OPERATION, Mutation::Commit)]),
        ] {
            let native = no_prompt();
            assert_eq!(decide(Request::Stay, &running, &native), Decision::Stay);
            assert!(native.calls.borrow().is_empty(), "no prompt");
        }
    }

    #[test]
    fn without_a_running_mutation_each_close_request_closes_without_the_prompt() {
        for request in CLOSING {
            let native = no_prompt();
            assert_eq!(
                decide(request, &Running::default(), &native),
                Decision::Close,
                "{request:?}"
            );
            assert!(native.calls.borrow().is_empty(), "no prompt");
        }
    }

    #[test]
    fn during_a_mutation_only_the_interrupt_button_closes() {
        for request in CLOSING {
            let running = running(&[(OPERATION, Mutation::Commit)]);
            let native = Fake::pressing(&[Press::Label(INTERRUPT)]);
            assert_eq!(
                decide(request, &running, &native),
                Decision::Close,
                "{request:?}"
            );
            assert_eq!(*native.calls.borrow(), ["confirm"], "one prompt");
        }
    }

    #[test]
    fn during_a_mutation_every_other_prompt_result_stays_open() {
        for request in CLOSING {
            for press in STAYS {
                let running = running(&[(OPERATION, Mutation::UpdateSubmodules)]);
                let native = Fake::pressing(&[press]);
                assert_eq!(
                    decide(request, &running, &native),
                    Decision::StayOpen,
                    "{request:?}"
                );
                assert_eq!(*native.calls.borrow(), ["confirm"], "one prompt");
            }
        }
    }

    #[test]
    fn the_prompt_defaults_to_stay_open_and_escape_gives_stay_open() {
        let prompt = prompt(&[Mutation::Commit]);
        let labels: Vec<&str> = prompt.buttons.iter().map(|button| button.label).collect();
        assert_eq!(labels, [INTERRUPT, STAY_OPEN]);
        let stay_open = prompt.buttons[1].id;
        assert_eq!(prompt.default_button, stay_open);
        assert_eq!(
            stay_open, IDCANCEL.0,
            "Escape, Alt+F4, and the close button"
        );
        assert_eq!(prompt.accept_button, prompt.buttons[0].id);
        assert_ne!(prompt.accept_button, IDCANCEL.0);
    }

    const CLOSE_TOOLS: &str = "Close tools and exit";

    fn tools(calls: &[&str]) -> Running {
        let running = Running::default();
        for call in calls {
            running.tool_started(call);
        }
        running
    }

    /// Feature 013 spec FR-019: with only diff tools open, the prompt names their count. "Stay open" is the default.
    #[test]
    fn with_only_diff_tools_open_the_prompt_names_them_with_close_tools_and_exit_and_stay_open() {
        for (count, text) in [
            (1, "1 diff tools are open. Save your changes in them first."),
            (3, "3 diff tools are open. Save your changes in them first."),
        ] {
            let prompt = tools_prompt(&[], count);
            assert_eq!(prompt.text, text);
            let labels: Vec<&str> = prompt.buttons.iter().map(|button| button.label).collect();
            assert_eq!(labels, [CLOSE_TOOLS, STAY_OPEN]);
            assert_eq!(
                prompt.default_button, IDCANCEL.0,
                "Stay open is the default"
            );
            assert_eq!(prompt.buttons[1].id, IDCANCEL.0);
            assert_eq!(prompt.accept_button, prompt.buttons[0].id);
            assert_eq!(
                (prompt.instruction, prompt.details, prompt.shield),
                (None, None, false)
            );
        }
    }

    /// Feature 013 spec FR-019: a running mutation keeps its prompt and its buttons and gains the diff tool line.
    #[test]
    fn with_a_running_mutation_and_open_diff_tools_the_mutation_prompt_adds_the_line() {
        let alone = prompt(&[Mutation::Commit]);
        let both = tools_prompt(&[Mutation::Commit], 2);
        assert_eq!(
            both.text,
            format!(
                "{}\n\n2 diff tools are open. Save your changes in them first.",
                alone.text
            )
        );
        assert_eq!(both.buttons, alone.buttons);
        assert_eq!(both.default_button, alone.default_button);
        assert_eq!(both.accept_button, alone.accept_button);
        assert_eq!(
            tools_prompt(&[Mutation::Commit], 0),
            alone,
            "no tools, no line"
        );
    }

    /// Feature 013 spec FR-019: open diff tools prompt for each closing request. Only "Close tools and exit" closes.
    #[test]
    fn with_open_diff_tools_only_the_accept_button_closes() {
        for request in CLOSING {
            let running = tools(&[OPERATION]);
            let native = Fake::pressing(&[Press::Label(CLOSE_TOOLS)]);
            assert_eq!(
                decide(request, &running, &native),
                Decision::Close,
                "{request:?}"
            );
            assert_eq!(*native.calls.borrow(), ["confirm"], "one prompt");
            for press in STAYS {
                let native = Fake::pressing(&[press]);
                assert_eq!(
                    decide(request, &running, &native),
                    Decision::StayOpen,
                    "{request:?}"
                );
            }
            let mutation = running;
            mutation.started(OTHER, Mutation::Commit);
            let native = Fake::pressing(&[Press::Label(INTERRUPT)]);
            assert_eq!(
                decide(request, &mutation, &native),
                Decision::Close,
                "{request:?}"
            );
        }
    }

    /// A tool exit and a service exit remove the count. A call that is no diff tool changes nothing.
    #[test]
    fn the_diff_tool_count_follows_each_start_and_exit() {
        let running = tools(&[OPERATION, OTHER]);
        assert_eq!(running.tools(), 2);
        running.tool_exited("0f0f0f0f-0000-4000-8000-000000000003");
        running.tool_exited(OPERATION);
        assert_eq!(running.tools(), 1);
        running.service_exited();
        assert_eq!(running.tools(), 0);
        let native = no_prompt();
        assert_eq!(decide(Request::Window, &running, &native), Decision::Close);
    }

    /// plan.md "Status and fallback texts" and feature 003 plan.md D12: the mutation names.
    #[test]
    fn the_prompt_names_the_operation_and_its_direction_and_the_rollback_limit() {
        use StartedAction as A;
        use StartedDirection::{Resolve, Stage, Unstage};
        for (kind, direction, action, name) in [
            (StartedKind::Commit, None, None, "Commit"),
            (StartedKind::ApplyHunk, Some(Stage), None, "Hunk staging"),
            (
                StartedKind::ApplyHunk,
                Some(Unstage),
                None,
                "Hunk unstaging",
            ),
            (StartedKind::ApplyFile, Some(Stage), None, "File staging"),
            (
                StartedKind::ApplyFile,
                Some(Unstage),
                None,
                "File unstaging",
            ),
            (StartedKind::ApplyFile, Some(Resolve), None, "Mark resolved"),
            (
                StartedKind::UpdateSubmodules,
                None,
                None,
                "Update submodules",
            ),
            (StartedKind::Sync, None, Some(A::Fetch), "Fetch"),
            (
                StartedKind::Sync,
                None,
                Some(A::FetchAll),
                "Fetch all remotes",
            ),
            (StartedKind::Sync, None, Some(A::Pull), "Pull"),
            (StartedKind::Sync, None, Some(A::Integrate), "Pull"),
            (StartedKind::Sync, None, Some(A::Push), "Push"),
            (
                StartedKind::Sync,
                None,
                Some(A::ForcePush),
                "Force push with lease",
            ),
            (StartedKind::Sync, None, Some(A::Abort), "Abort"),
            (StartedKind::Sync, None, Some(A::Continue), "Continue"),
            (StartedKind::Sync, None, Some(A::Skip), "Skip"),
            // Feature 011 contract Δ6 and plan.md D9.
            (
                StartedKind::Sync,
                None,
                Some(A::DeleteRemoteBranch),
                "Delete remote branch",
            ),
            // Feature 022 contract Δ1.
            (StartedKind::Sync, None, Some(A::PruneCheck), "Prune"),
            // Feature 017 plan.md D9 and D12: G1 and G3 without the ellipsis.
            (StartedKind::Sync, None, Some(A::PushTag), "Push tag"),
            (
                StartedKind::Sync,
                None,
                Some(A::DeleteRemoteTag),
                "Delete tag on remote",
            ),
        ] {
            let mutation = Mutation::of(kind, direction, action, None).expect("a valid frame");
            assert_eq!(mutation.kind(), Some(kind), "{name}");
            let text = prompt(&[mutation]).text;
            assert_eq!(
                text,
                format!(
                    "{name} is running. Arbareto cannot guarantee a rollback if you interrupt it. The repository can keep a part of the change."
                )
            );
        }
        let both = prompt(&[Mutation::Commit, Mutation::UpdateSubmodules]).text;
        assert_eq!(
            both,
            "Commit and Update submodules are running. Arbareto cannot guarantee a rollback if you interrupt them. The repository can keep a part of the change."
        );
        let pulls = running(&[
            (
                OPERATION,
                Mutation::of(StartedKind::Sync, None, Some(StartedAction::Pull), None)
                    .expect("pull"),
            ),
            (
                OTHER,
                Mutation::of(
                    StartedKind::Sync,
                    None,
                    Some(StartedAction::Integrate),
                    None,
                )
                .expect("integrate"),
            ),
        ]);
        assert_eq!(
            prompt(&pulls.mutations()).text,
            "Pull is running. Arbareto cannot guarantee a rollback if you interrupt it. The repository can keep a part of the change."
        );
    }

    /// Feature 004 contract Δ6: the close prompt names each `workbench` action and each `applyFiles` direction.
    #[test]
    fn the_prompt_names_each_feature_004_action() {
        use StartedAction as A;
        use StartedDirection::{Stage, Unstage};
        let workbench = [
            (A::Switch, "Switch"),
            (A::CreateBranch, "Create branch"),
            (A::RenameBranch, "Rename branch"),
            (A::DeleteBranch, "Delete branch"),
            (A::Merge, "Merge"),
            (A::Rebase, "Rebase"),
            (A::ChooseOurs, "Choose ours"),
            (A::ChooseTheirs, "Choose theirs"),
            (A::Mergetool, "Merge tool"),
            (A::InteractiveRebase, "Interactive rebase"),
            (A::WorktreeAdd, "Add worktree"),
            (A::WorktreeRemove, "Remove worktree"),
            (A::WorktreePrune, "Prune worktrees"),
            (A::ConfigSave, "Save Git settings"),
            // Feature 005 contract Δ6.
            (A::DeleteFiles, "Delete files"),
            (A::IgnoreSaveGitignore, "Save .gitignore"),
            (A::IgnoreSaveExclude, "Save info/exclude"),
            // Feature 008 contract Δ6.
            (A::RevertLines, "Revert lines"),
            (A::RevertFiles, "Revert files"),
            (A::RevertUnstaged, "Revert unstaged changes"),
            // Feature 010 contract Δ6 and plan.md D11.
            (A::Reset, "Reset"),
            (A::CreateTag, "Create tag"),
            (A::CherryPick, "Cherry-pick"),
            (A::RevertCommit, "Revert commit"),
            // Feature 013 contract Δ2.
            (A::RenameFile, "Rename file"),
            (A::StopTracking, "Stop tracking"),
            // Feature 015 contract Δ1 and plan.md D13.
            (A::StashPush, "Stash changes"),
            (A::StashApply, "Apply stash"),
            (A::StashPop, "Pop stash"),
            (A::StashDrop, "Drop stash"),
            (A::StashBranch, "Create branch from stash"),
            // Feature 024 contract Δ3 and plan.md D11.
            (A::BisectStart, "Start bisect"),
            (A::BisectMark, "Mark commit"),
            (A::BisectNext, "Check out next commit"),
            (A::BisectStop, "Stop bisect"),
            // Feature 025 contract Δ1 and plan.md D8. The names are plan.md "Texts" rows.
            (A::SubmoduleAdd, "Add submodule"),
            (A::SubmoduleSync, "Synchronize submodule URLs"),
            (A::SubmoduleInit, "Initialize submodule"),
            (A::SubmoduleRemove, "Remove submodule"),
            (A::SubmoduleLeftovers, "Remove leftovers"),
            // Feature 022 contract Δ1.
            (A::RemoteChange, "Change remote"),
            (A::RemotePrune, "Prune branches"),
            // Feature 017 plan.md D9 and D12: G8a, G33d, and G51a.
            (A::DeleteTag, "Delete tag"),
            (A::DeleteMergedBranches, "Delete branches"),
            (A::SetUpstream, "Set upstream"),
            (A::UnsetUpstream, "Remove upstream"),
        ];
        let cases = workbench
            .map(|(action, name)| (StartedKind::Workbench, None, Some(action), name))
            .into_iter()
            .chain([
                (StartedKind::ApplyFiles, Some(Stage), None, "Stage files"),
                (
                    StartedKind::ApplyFiles,
                    Some(Unstage),
                    None,
                    "Unstage files",
                ),
            ]);
        for (kind, direction, action, name) in cases {
            let mutation = Mutation::of(kind, direction, action, None).expect("a valid frame");
            assert_eq!(mutation.kind(), Some(kind), "{name}");
            assert_eq!(
                prompt(&[mutation]).text,
                format!(
                    "{name} is running. Arbareto cannot guarantee a rollback if you interrupt it. The repository can keep a part of the change."
                )
            );
        }
        assert_eq!(Mutation::Clone.kind(), None, "a clone has no started frame");
    }

    /// Feature 005 contract Δ2 and Δ6: the actions `ignore-gitignore` and `ignore-exclude` go, so a `started` frame
    /// with one fails the generated type and gets INVALID_REQUEST. The close prompt names neither.
    #[test]
    fn the_004_ignore_actions_are_no_started_action() {
        for action in ["ignore-gitignore", "ignore-exclude"] {
            assert!(
                serde_json::from_value::<StartedAction>(json!(action)).is_err(),
                "{action}"
            );
        }
    }

    /// Feature 004 contract Δ6: a `workbench` frame carries a workbench action, a `sync` frame a sync action,
    /// and an `applyFiles` frame `stage` or `unstage`.
    #[test]
    fn a_feature_004_frame_outside_its_kind_rule_names_no_mutation() {
        use StartedAction as A;
        use StartedDirection::{Resolve, Stage};
        for (kind, direction, action) in [
            (StartedKind::Workbench, None, None),
            (StartedKind::Workbench, None, Some(A::Fetch)),
            (StartedKind::Workbench, Some(Stage), Some(A::Switch)),
            (StartedKind::Sync, None, Some(A::Switch)),
            (StartedKind::Sync, None, Some(A::Mergetool)),
            // Feature 011 plan.md D9.
            (StartedKind::Workbench, None, Some(A::DeleteRemoteBranch)),
            // Feature 022 contract Δ1.
            (StartedKind::Workbench, None, Some(A::PruneCheck)),
            (StartedKind::Sync, None, Some(A::RemoteChange)),
            (StartedKind::Sync, None, Some(A::RemotePrune)),
            (StartedKind::ApplyFiles, None, None),
            (StartedKind::ApplyFiles, Some(Resolve), None),
            (StartedKind::ApplyFiles, Some(Stage), Some(A::Switch)),
            (StartedKind::Commit, None, Some(A::ConfigSave)),
        ] {
            assert_eq!(
                Mutation::of(kind, direction, action, None),
                None,
                "{kind:?} {direction:?} {action:?}"
            );
        }
    }

    /// Feature 003 plan.md D12: a running clone is "Clone", and a running clone with a sync names both.
    #[test]
    fn a_running_clone_is_named_clone() {
        assert_eq!(
            prompt(&running(&[(OPERATION, Mutation::Clone)]).mutations()).text,
            "Clone is running. Arbareto cannot guarantee a rollback if you interrupt it. The repository can keep a part of the change."
        );
        let fetch =
            Mutation::of(StartedKind::Sync, None, Some(StartedAction::Fetch), None).expect("fetch");
        assert_eq!(
            prompt(&running(&[(OPERATION, Mutation::Clone), (OTHER, fetch)]).mutations()).text,
            "Fetch and Clone are running. Arbareto cannot guarantee a rollback if you interrupt them. The repository can keep a part of the change."
        );
    }

    /// Contract §6 "Mutation frames": only a hunk or file action carries a direction, and only a file action takes `resolve`.
    /// Feature 003 contract Δ6: only and always a `sync` frame carries `action`.
    #[test]
    fn a_kind_and_a_direction_that_do_not_match_name_no_mutation() {
        use StartedDirection::{Resolve, Stage, Unstage};
        let fetch = Some(StartedAction::Fetch);
        for (kind, direction, action) in [
            (StartedKind::ApplyHunk, None, None),
            (StartedKind::ApplyFile, None, None),
            (StartedKind::Commit, Some(Stage), None),
            (StartedKind::UpdateSubmodules, Some(Unstage), None),
            (StartedKind::ApplyHunk, Some(Resolve), None),
            (StartedKind::Commit, Some(Resolve), None),
            (StartedKind::Sync, None, None),
            (StartedKind::Sync, Some(Stage), fetch),
            (StartedKind::Sync, Some(Resolve), None),
            (StartedKind::Commit, None, fetch),
            (StartedKind::UpdateSubmodules, None, fetch),
            (StartedKind::ApplyFile, Some(Resolve), fetch),
            (StartedKind::ApplyHunk, Some(Stage), fetch),
        ] {
            assert_eq!(
                Mutation::of(kind, direction, action, None),
                None,
                "{kind:?} {direction:?} {action:?}"
            );
        }
    }

    /// Feature 027 contract Δ4: only a `sync` frame with action `fetch` carries `background: true` (`channel.ts` `directionRule`).
    #[test]
    fn only_a_sync_fetch_with_background_true_names_a_background_fetch() {
        use StartedAction as A;
        let fetch = (StartedKind::Sync, None, Some(A::Fetch));
        assert_eq!(
            Mutation::of(fetch.0, fetch.1, fetch.2, Some(true)),
            Some(Mutation::BackgroundFetch)
        );
        assert_eq!(Mutation::BackgroundFetch.kind(), Some(StartedKind::Sync));
        assert_eq!(Mutation::of(fetch.0, fetch.1, fetch.2, Some(false)), None);
        for (kind, direction, action) in [
            (StartedKind::Sync, None, Some(A::FetchAll)),
            (StartedKind::Sync, None, Some(A::Pull)),
            (StartedKind::Sync, None, Some(A::Push)),
            (StartedKind::Workbench, None, Some(A::Switch)),
            (StartedKind::Commit, None, None),
        ] {
            assert_eq!(
                Mutation::of(kind, direction, action, Some(true)),
                None,
                "{kind:?} {direction:?} {action:?}"
            );
        }
    }

    /// Feature 027 contract Δ4: a background fetch does not join the close confirmation list. A close cancels it.
    #[test]
    fn a_background_fetch_is_not_in_the_close_list() {
        let running = running(&[(OPERATION, Mutation::BackgroundFetch)]);
        assert!(running.mutations().is_empty());
        for request in CLOSING {
            assert_eq!(decide(request, &running, &no_prompt()), Decision::Close);
        }
        running.started(OTHER, Mutation::Fetch);
        assert_eq!(running.mutations(), [Mutation::Fetch]);
    }

    #[test]
    fn the_running_mutations_are_sorted_without_repeats() {
        let running = running(&[
            (OPERATION, Mutation::UpdateSubmodules),
            (OTHER, Mutation::HunkUnstaging),
            (
                "0f0f0f0f-0000-4000-8000-000000000003",
                Mutation::HunkUnstaging,
            ),
            (
                "0f0f0f0f-0000-4000-8000-000000000004",
                Mutation::HunkStaging,
            ),
        ]);
        assert_eq!(
            running.mutations(),
            [
                Mutation::HunkStaging,
                Mutation::HunkUnstaging,
                Mutation::UpdateSubmodules
            ]
        );
        running.ended(OPERATION);
        assert_eq!(
            running.mutations(),
            [Mutation::HunkStaging, Mutation::HunkUnstaging]
        );
    }

    #[test]
    fn with_only_lingering_jobs_close_if_idle_closes_every_job_without_the_prompt() {
        // A Job that outlives `ended` lingers. The mutation still ended.
        let running = running(&[(OPERATION, Mutation::Commit)]);
        running.ended(OPERATION);
        let native = no_prompt();
        assert_eq!(
            decide(Request::CloseIfIdle, &running, &native),
            Decision::Close
        );
        assert!(native.calls.borrow().is_empty(), "no prompt");
        let owner = Recorder::default();
        shut_down(&owner);
        assert!(owner.0.borrow().contains(&"lingering"));
    }

    #[test]
    fn interrupt_and_close_closes_the_operation_then_the_lingering_then_the_service_jobs() {
        let owner = Recorder::default();
        shut_down(&owner);
        assert_eq!(*owner.0.borrow(), ["operation", "lingering", "service"]);
    }

    #[test]
    fn after_a_service_exit_without_ended_close_if_idle_closes_and_the_marker_stays() {
        let fixture = Fixture::new();
        let common = fixture.path("repo/.git");
        std::fs::create_dir_all(&common).expect("common directory");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let identity =
            |path: &std::path::Path| read_identity(path).ok().map(PhysicalIdentity::Windows);
        let reply = markers.started_with(
            &Started {
                operation_id: OPERATION,
                kind: "commit",
                worktree_root: &fixture.path("repo"),
                common_directory: &common,
                background: false,
            },
            markers.epoch(),
            &identity,
        );
        assert!(matches!(reply, StartedReply::Marker { .. }), "{reply:?}");
        let running = running(&[(OPERATION, Mutation::Commit)]);

        // The shell closes the operation Jobs at the exit. Then the registry forgets the mutation.
        markers.service_exited();
        running.service_exited();

        let native = no_prompt();
        assert_eq!(
            decide(Request::CloseIfIdle, &running, &native),
            Decision::Close
        );
        assert!(native.calls.borrow().is_empty(), "no prompt");
        let files = std::fs::read_dir(&recovery).expect("recovery").count();
        assert_eq!(files, 1, "the marker file stays");
    }
}
