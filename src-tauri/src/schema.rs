// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! The serde types that `build.rs` generates with typify from `src/contracts/schemas/` (contract §1 "Schemas").
//! typify drops `const` values and integer ranges, and it counts characters, not UTF-16 units.
//! Each function below adds those checks to the generated type.

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::close::Mutation;
use crate::process_requests::{Code, path};
use crate::settings::{
    BACKGROUND_MINUTES_MAX, BACKGROUND_MINUTES_MIN, FontRefusal, Fonts, TRUST_RECORD_BYTES,
    utc_time,
};
use crate::wsl::WslIdentity;

const INVALID: Code = Code::InvalidRequest;
/// Contract §5 "Submodule review", feature 004 contract Δ12 "Submodule bound": `src/contracts/limits.ts` `SUBMODULE_REVIEW_SUBMODULES`.
const SUBMODULE_PATHS: usize = 1_024;
/// Contract §6 "Channel frames" `limits.deadlineMs`: a WSL distro start probe has at most 60 seconds.
pub const WSL_START_DEADLINE_MS: u64 = 60_000;
/// Feature 003 contract Δ3 `clone`: `src/contracts/limits.ts` `CLONE_URL_BYTES`.
const CLONE_URL_BYTES: usize = 4096;
/// Feature 003 contract Δ2: the counters of the `sync` and `clone` phases.
const SYNC_COUNTERS: [&str; 3] = ["percent", "remoteIndex", "remoteCount"];
/// Feature 004 contract Δ5 "Trust dialog names per kind": `src/contracts/channel.ts` `TRUST_DIALOG_NAMES`.
const TRUST_DIALOG_NAMES: usize = 20;
/// Feature 004 contract Δ5 "Branch name": 255 UTF-8 bytes.
const BRANCH_NAME_BYTES: usize = 255;
/// Feature 004 data-model §1: a local branch lies under this prefix.
const LOCAL_BRANCH_PREFIX: &str = "refs/heads/";
/// Feature 006 contract Δ5: `src/contracts/limits.ts` `SPELLING_LANGUAGES`.
pub(crate) const SPELLING_LANGUAGES: usize = 3;
/// Feature 004 data-model §1: a remote-tracking branch lies under this prefix.
const REMOTE_BRANCH_PREFIX: &str = "refs/remotes/";
/// Feature 008 contract Δ5 `REVERT_FILE_BYTES`: the bytes of one `fileReplace` `working` frame of a line revert.
pub(crate) const REVERT_FILE_BYTES: usize = 2_117_152;
/// Contract §5 `FILE_FACT_ENTRIES`: the most folder names of one `fileReplace` `working` frame.
const REPLACE_FOLDERS: usize = 64;
/// Feature 027 data-model §4 `output`: `src/contracts/limits.ts` `COMMIT_OUTPUT_TAIL_BYTES` and `COMMIT_OUTPUT_TAIL_LINES`.
const OUTPUT_TAIL_BYTES: usize = 16 * 1024;
const OUTPUT_TAIL_LINES: usize = 100;
/// `src/contracts/limits.ts` `SYNC_REMOTES`: the most entries of the event list `failures`.
const SYNC_REMOTES: usize = 256;

macro_rules! generated {
    ($($module:ident),*) => {
        $(
            #[allow(dead_code, clippy::all, clippy::pedantic, reason = "typify output")]
            pub mod $module {
                include!(concat!(env!("OUT_DIR"), "/", stringify!($module), ".rs"));
            }
        )*
    };
}

generated!(
    native_first_envelope,
    mutation_request,
    trust_request,
    trust_record,
    handshake,
    progress,
    wsl_request,
    process_request,
    process_reply,
    mutation_reply,
    trust_reply,
    signal,
    event
);

/// serde also reads a struct from a JSON array, but the schema permits only an object there.
/// So the typed value must encode to the JSON shape of its input. `None`: the value is outside the schema.
pub(crate) fn typed<T: DeserializeOwned + Serialize>(value: &Value) -> Option<T> {
    let typed = T::deserialize(value).ok()?;
    let encoded = serde_json::to_value(&typed).ok()?;
    same_shape(value, &encoded).then_some(typed)
}

/// Equal keys, lengths, and scalars. A number matches any number, because typify reads `version` as `f64`.
fn same_shape(input: &Value, encoded: &Value) -> bool {
    match (input, encoded) {
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, v)| b.get(key).is_some_and(|w| same_shape(v, w)))
        }
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(v, w)| same_shape(v, w))
        }
        (Value::Number(_), Value::Number(_)) => true,
        _ => input == encoded,
    }
}

/// The path rule of contract §6 "Channel frames" for each present key.
fn paths(value: &Value, keys: &[&str]) -> Result<(), Code> {
    keys.iter()
        .filter_map(|key| value.get(*key))
        .try_for_each(|text| path(text).map(drop))
}

/// A native-first renderer envelope (contract §1 step 6). The generated `version` is `f64`, so `1.0` would pass it.
/// The code order follows `src/contracts/envelope.ts` `validateRequest`.
pub fn native_first(
    value: &Value,
) -> Result<native_first_envelope::NativeFirstEnvelope, &'static str> {
    let envelope = match value.get("version") {
        None => return Err("INVALID_REQUEST"),
        Some(version) if version.as_u64() != Some(1) => return Err("PROTOCOL_VERSION"),
        Some(_) => typed(value).ok_or("INVALID_REQUEST")?,
    };
    let payload = &value["payload"];
    let fits = match value["operation"].as_str() {
        // Feature 003 contract Δ3 `clone`. typify counts the characters of the URL, not its bytes.
        Some("clone") => {
            payload["url"].as_str().is_some_and(|url| {
                (1..=CLONE_URL_BYTES).contains(&url.len()) && !url.chars().any(char::is_control)
            }) && paths(payload, &["destination"]).is_ok()
        }
        // Data-model §10: a key file belongs to one worktree and remote. The other targets name neither.
        Some("chooseSyncPath" | "clearSyncPath") => {
            let key = payload["target"] == "remoteKey";
            key == payload.get("worktreeKey").is_some() && key == payload.get("remote").is_some()
        }
        // Feature 004 contract Δ1 and Δ3: typify drops the `action` const, the byte bound of a new or track name, the
        // `refs/heads/` prefix of an existing branch, and the `refs/remotes/` prefix of a track ref.
        Some("reviewWorkbench") => {
            let branch = &payload["branch"];
            let track = &branch["track"];
            let under = |name: &str, prefix: &str| {
                name.strip_prefix(prefix)
                    .is_some_and(|short| !short.is_empty())
            };
            let bytes = |name: &str| (1..=BRANCH_NAME_BYTES).contains(&name.len());
            let named = match (
                branch["new"].as_str(),
                branch["existing"].as_str(),
                track["ref"].as_str().zip(track["name"].as_str()),
            ) {
                (Some(name), None, None) => bytes(name),
                (None, Some(name), None) => under(name, LOCAL_BRANCH_PREFIX),
                (None, None, Some((remote, name))) => {
                    under(remote, REMOTE_BRANCH_PREFIX) && bytes(name)
                }
                _ => false,
            };
            payload["action"] == "worktree-add" && named && paths(payload, &["path"]).is_ok()
        }
        // Feature 005 contract Δ3 `openSubmodule`: each `/` component follows the 001 §6 component rule.
        Some("openSubmodule") => payload["path"]
            .as_str()
            .is_some_and(|path| path.split('/').all(crate::file_facts::is_component)),
        // Feature 027 data-model §1: typify drops the integer range of `minutes`.
        Some("setBackgroundFetch") => payload["minutes"].as_u64().is_some_and(|minutes| {
            (u64::from(BACKGROUND_MINUTES_MIN)..=u64::from(BACKGROUND_MINUTES_MAX))
                .contains(&minutes)
        }),
        // Feature 018 contract Δ3: typify drops the integer range of both sizes. `setFonts` answers a refused name with its reason.
        Some("setFonts") => Fonts::parse(payload) != Err(FontRefusal::Form),
        // Feature 006 data-model §8: typify drops the item bound and the repeat rule of `languages`.
        Some("setSpelling") => payload["languages"].as_array().is_some_and(|ids| {
            ids.len() <= SPELLING_LANGUAGES
                && ids
                    .iter()
                    .enumerate()
                    .all(|(index, id)| !ids[..index].contains(id))
        }),
        // Feature 018 contract Δ3 `saveTextFile`: typify drops the `suggestedName` const and counts characters, not bytes.
        Some("saveTextFile") => {
            payload["suggestedName"] == crate::dialogs::SAVE_TEXT_FILE_NAME
                && payload["text"]
                    .as_str()
                    .is_some_and(|text| text.len() <= crate::dialogs::SAVE_TEXT_FILE_BYTES)
        }
        _ => true,
    };
    if fits {
        Ok(envelope)
    } else {
        Err("INVALID_REQUEST")
    }
}

/// A `mutation` frame body (contract §6 "Mutation frames"). JSON Schema has no rule that ties `direction` or `action` to `kind`.
pub fn mutation_request(
    value: &Value,
) -> Result<mutation_request::MutationRequest, mutation_reply::RefusedCode> {
    let request = typed(value).ok_or(INVALID)?;
    paths(value, &["worktreeRoot", "commonDirectory"])?;
    if let mutation_request::MutationRequest::Started {
        kind,
        direction,
        action,
        background,
        ..
    } = &request
    {
        Mutation::of(*kind, *direction, *action, *background).ok_or(INVALID)?;
    }
    Ok(request)
}

/// A `trust` frame body (contract §6 "Trust frames").
pub fn trust_request(
    value: &Value,
) -> Result<trust_request::TrustRequest, trust_reply::RefusedCode> {
    use trust_request::TrustRequest;
    let invalid = trust_reply::RefusedCode::InvalidRequest;
    let request = typed(value).ok_or(INVALID)?;
    paths(
        value,
        &[
            "worktreeRoot",
            "adminDirectory",
            "commonDirectory",
            "gitSelectedPath",
        ],
    )?;
    match &request {
        // typify drops the `policyVersion: 2` constant, the 20-name bound of each `details` kind, the `more` range, and the `unlisted: true`
        // constant of a hooks item (feature 004 contract Δ5 and Δ6, plan D14).
        TrustRequest::Confirm { .. }
            if value["policyVersion"].as_u64() != Some(2)
                || !value["details"].as_object().is_some_and(|kinds| {
                    kinds.values().all(|kind| {
                        kind["names"]
                            .as_array()
                            .is_some_and(|names| names.len() <= TRUST_DIALOG_NAMES)
                            && kind["more"].as_u64().is_some()
                    })
                })
                || value["details"]["hooks"]["names"]
                    .as_array()
                    .is_some_and(|names| {
                        names.iter().any(|name| {
                            name.get("unlisted")
                                .is_some_and(|unlisted| unlisted != &Value::Bool(true))
                        })
                    }) =>
        {
            Err(invalid)
        }
        TrustRequest::ConfirmRun {
            program_count,
            unchecked_count,
            submodule_paths,
            ..
        } => {
            let unchecked = u64::try_from(*unchecked_count).map_err(|_| invalid)?;
            if unchecked > program_count.get()
                || !(1..=SUBMODULE_PATHS).contains(&submodule_paths.len())
            {
                return Err(invalid);
            }
            value["submodulePaths"]
                .as_array()
                .ok_or(invalid)?
                .iter()
                .try_for_each(|text| path(text).map(drop))?;
            Ok(request)
        }
        _ => Ok(request),
    }
}

/// A WSL `process` request (contract §6 "Channel frames", §11). typify drops the `deadlineMs` range.
pub fn wsl_request(value: &Value) -> Result<wsl_request::WslRequest, Code> {
    use wsl_request::WslRequest;
    let request: WslRequest = typed(value).ok_or(INVALID)?;
    let fits = match &request {
        WslRequest::WslDistros { .. } | WslRequest::Register { .. } => true,
        WslRequest::WslProbe { limits, .. } => limits.deadline_ms.get() <= WSL_START_DEADLINE_MS,
    };
    if fits { Ok(request) } else { Err(INVALID) }
}

/// One record holds one identity form, and a WSL record holds one distro GUID (gaps.md W2).
/// JSON Schema has neither rule nor the 64-bit inode bound, so the shell checks them here.
fn one_identity_form(record: &Value) -> bool {
    let identities = [
        &record["commonIdentity"],
        &record["worktreeIdentity"][0],
        &record["worktreeIdentity"][1],
    ];
    let wsl: Vec<Option<WslIdentity>> = identities.iter().map(|v| WslIdentity::parse(v)).collect();
    let windows = identities.iter().all(|v| v.get("volumeSerial").is_some());
    windows
        || wsl
            .iter()
            .all(|w| w.as_ref().map(|w| &w.guid) == wsl[0].as_ref().map(|w| &w.guid) && w.is_some())
}

/// A stored trust record in the handshake form (contract §7 "Trust approval store"), within 4 KiB of JSON (contract §5).
/// Version 1 has no `policyVersion`. typify drops the `policyVersion: 2` constant of version 2 (feature 004 data-model §10).
pub fn trust_record(value: &Value) -> bool {
    typed::<trust_record::TrustRecord>(value).is_some()
        && value
            .get("policyVersion")
            .is_none_or(|version| version.as_u64() == Some(2))
        && one_identity_form(value)
        && paths(
            value,
            &[
                "commonDirectory",
                "worktreeRoot",
                "gitDirectory",
                "adminDirectory",
                "gitSelectedPath",
            ],
        )
        .is_ok()
        && value["approvedAt"].as_str().and_then(utc_time).is_some()
        && value.to_string().len() <= TRUST_RECORD_BYTES
}

/// The handshake that the shell builds (contract §6 "Startup handshake").
#[cfg(test)]
pub fn handshake(value: &Value) -> Result<handshake::Handshake, Code> {
    if value.get("version").and_then(Value::as_u64) != Some(1) {
        return Err(INVALID);
    }
    typed(value).ok_or(INVALID)
}

/// A progress event with exactly the contract §2 fields and nonnegative counters.
/// Only phase `wsl-starting` carries `distro` (contract §11 "Distro start").
/// Only phases `fetch` and `update` carry `path`, and they always carry it (contract §2).
/// A phase of feature 003 contract Δ2 carries only the counters `percent`, `remoteIndex`, and `remoteCount`.
/// Feature 008 contract Δ6 and Δ10 `fileReplace` `working`: the field rules that typify drops.
/// Exactly one of `bytes` and `source`, the byte bound, the folder count and names, `folders` only with `expected: absent`,
/// and `facts` that bind the size and digest of `expected`. The request handler checks the path rule and the marker action.
pub(crate) fn working_replace(request: &process_request::FileReplace) -> Result<(), Code> {
    use process_request::{FileReplaceExpected as E, FileReplaceFacts as F, FileReplaceTarget};
    let expected = match &request.expected {
        E::String(_) => None,
        E::FileReplaceExpected { sha256, size } => Some((*size, sha256.as_str())),
    };
    let facts = match request.facts.as_ref().ok_or(INVALID)? {
        F::String(_) => None,
        F::WindowsWorkingFacts {
            sha256,
            size,
            creation_time,
            ..
        } => {
            creation_time.parse::<i64>().map_err(|_| INVALID)?;
            Some((*size, sha256.as_str()))
        }
        // typify drops the `xattr` const `false`.
        F::WslWorkingFacts {
            sha256,
            size,
            xattr: false,
            ..
        } => Some((*size, sha256.as_str())),
        F::WslWorkingFacts { .. } => return Err(INVALID),
    };
    // The generated type checks the padded base64 pattern, so the text length gives the byte count.
    let bytes_fit = request.bytes.as_ref().is_none_or(|bytes| {
        let padding = bytes.bytes().rev().take_while(|&b| b == b'=').count();
        (bytes.len() / 4 * 3).saturating_sub(padding) <= REVERT_FILE_BYTES
    });
    let source_fits = request
        .source
        .as_ref()
        .is_none_or(|source| source.size >= 0 && temp_name(&source.name));
    if !matches!(request.target, FileReplaceTarget::Working)
        // Contract Δ6 `gitMode`: exactly an absent target carries the Git mode of its index entry.
        || request.git_mode.is_some() != expected.is_none()
        || request.bytes.is_some() == request.source.is_some()
        || !bytes_fit
        || !source_fits
        || expected != facts
        || expected.is_some_and(|(size, _)| size < 0)
        || request.folders.len() > REPLACE_FOLDERS
        || (!request.folders.is_empty() && expected.is_some())
        || !request
            .folders
            .iter()
            .all(|name| crate::file_facts::is_component(name))
    {
        return Err(INVALID);
    }
    Ok(())
}

/// Feature 008 contract Δ6 `tempRemove`: one name component in the worktree root and a size that typify reads as `i64`.
pub(crate) fn temp_remove(request: &process_request::TempRemove) -> Result<(), Code> {
    if request.expected.size < 0 || !temp_name(&request.name) {
        return Err(INVALID);
    }
    Ok(())
}

/// `src/contracts/limits.ts` `WORKTREE_RECORDS`: the key bound of a `keyFiles` frame (feature 022 contract Δ5).
pub(crate) const KEY_FILES_WORKTREES: usize = 1000;

/// Feature 022 contract Δ5 `keyFiles`: typify drops the key bound. The settings load drops an entry with an empty remote or a NUL.
pub(crate) fn key_files(request: &process_request::KeyFiles) -> Result<(), Code> {
    let name = |text: &str| !text.is_empty() && !text.contains('\0');
    let keys = request.worktree_keys.len();
    if keys == 0
        || keys > KEY_FILES_WORKTREES
        || !name(&request.remote)
        || request.to.as_ref().is_some_and(|to| !name(to))
    {
        return Err(INVALID);
    }
    Ok(())
}

/// Contract Δ6 (batch 1 review): a Git temporary file is one name component, never `.git` in any ASCII case.
fn temp_name(name: &str) -> bool {
    crate::file_facts::is_component(name) && !name.eq_ignore_ascii_case(".git")
}

/// Feature 004 contract Δ2: `stage-files` carries only `fileIndex` and `fileCount`, `config` only `keyIndex` and `keyCount`,
/// and each other feature 004 phase no counter.
pub fn progress(value: &Value) -> bool {
    use progress::ProgressPhase as P;
    typed::<progress::Progress>(value).is_some_and(|event| {
        let allowed: Option<&[&str]> = match event.phase {
            Some(
                P::SyncFetch
                | P::SyncMerge
                | P::SyncRebase
                | P::SyncPush
                | P::SyncContinue
                | P::Clone
                | P::Pageant
                // Feature 010 contract Δ2.
                | P::SyncCherryPick
                | P::SyncRevert,
            ) => Some(&SYNC_COUNTERS),
            // Feature 008 contract Δ2: `revert-files` counts files, and `revert-index` carries no counter.
            Some(P::StageFiles | P::DeleteFiles | P::RevertFiles) => {
                Some(&["fileIndex", "fileCount"])
            }
            // Feature 005 contract Δ2.
            Some(P::Blame) => Some(&["blamed", "total"]),
            Some(P::Config) => Some(&["keyIndex", "keyCount"]),
            // Feature 017 plan.md D5 G34a.
            Some(P::DeleteMergedBranches) => Some(&["branchIndex", "branchCount"]),
            Some(P::Dictionary) => Some(&["received", "total"]),
            // Feature 013 contract Δ2.
            Some(P::Difftool) => Some(&["open"]),
            // Feature 025 contract Δ4.
            Some(P::Integrate) => Some(&["step", "stepCount"]),
            // Feature 019 contract Δ5.
            Some(P::HistoryFind) => Some(&["searched"]),
            Some(
                P::SwitchStash
                | P::SwitchCheckout
                | P::SwitchReapply
                | P::SwitchDrop
                | P::Branch
                | P::Merge
                | P::Rebase
                | P::Resolve
                | P::Mergetool
                | P::Worktree
                | P::IgnoreSave
                | P::Preview
                | P::RevertIndex
                // Feature 010 contract Δ2.
                | P::Reset
                | P::Tag
                | P::CherryPick
                | P::RevertCommit
                // Feature 011 contract Δ2.
                | P::SyncDeleteLocal
                // Feature 015 contract Δ2.
                | P::StashPush
                | P::StashApply
                | P::StashDrop
                // Feature 024 contract Δ3.
                | P::Bisect,
            ) => Some(&[]),
            _ => None,
        };
        event.counters.values().all(|count| *count >= 0)
            && (event.phase == Some(P::WslStarting)) == event.distro.is_some()
            && matches!(event.phase, Some(P::Fetch | P::Update)) == event.path.is_some()
            && allowed.is_none_or(|allowed| {
                event
                    .counters
                    .keys()
                    .all(|key| allowed.contains(&key.as_str()))
            })
    })
}

/// Feature 027 contract Δ1 and data-model §4: the `backgroundFetch` event. typify drops the `type` constant,
/// the date rule of `at`, and the bytes and lines bound of `output`.
pub fn event(value: &Value) -> bool {
    let tail_lines = |tail: &str| {
        if tail.is_empty() {
            0
        } else {
            tail.matches('\n').count() + usize::from(!tail.ends_with('\n'))
        }
    };
    typed::<event::ServiceEvent>(value).is_some_and(|event| {
        value["type"] == "backgroundFetch"
            && value
                .get("changed")
                .is_none_or(|changed| changed.as_u64().is_some())
            && utc_time(&event.at).is_some()
            && event
                .remote
                .as_deref()
                .is_none_or(|remote| !remote.is_empty())
            && event.output.as_deref().is_none_or(|output| {
                output.len() <= OUTPUT_TAIL_BYTES && tail_lines(output) <= OUTPUT_TAIL_LINES
            })
            && failures_valid(value, tail_lines)
            && skipped_valid(value)
    })
}

/// User decision 2026-12-14 (G8): a `fetched` or `failed` end event can carry `skipped` with 1 to `SYNC_REMOTES` entries.
/// A `skipped` end event carries 2 or more, and its top-level `remote`, `reason`, and `value` equal the first entry.
/// Orchestrator default 2026-12-14: only an entry of reason `helper` carries `value`.
fn skipped_valid(value: &Value) -> bool {
    let Some(skipped) = value.get("skipped") else {
        return true;
    };
    let Some(list) = skipped.as_array() else {
        return false;
    };
    !list.is_empty()
        && list.len() <= SYNC_REMOTES
        && list.iter().all(|s| {
            s["remote"]
                .as_str()
                .is_some_and(|remote| !remote.is_empty())
        })
        && list
            .iter()
            .all(|s| s.get("value").is_none() || s["reason"] == "helper")
        && (value["outcome"] == "fetched"
            || value["outcome"] == "failed"
            || (value["outcome"] == "skipped"
                && list.len() >= 2
                && ["remote", "reason", "value"]
                    .iter()
                    .all(|key| value.get(key) == list[0].get(key))))
}

/// User decision 2026-12-14 (G7): only `failed` carries `failures`, with 1 to `SYNC_REMOTES` entries.
/// All outputs together keep the `output` bound. The top-level `remote`, `exitCode`, and `output` equal the first entry.
fn failures_valid(value: &Value, tail_lines: impl Fn(&str) -> usize) -> bool {
    let Some(failures) = value.get("failures") else {
        return value["outcome"] != "failed";
    };
    let Some(list) = failures.as_array() else {
        return false;
    };
    let outputs = || list.iter().map(|f| f["output"].as_str().unwrap_or(""));
    value["outcome"] == "failed"
        && !list.is_empty()
        && list.len() <= SYNC_REMOTES
        && list.iter().all(|f| {
            f["remote"]
                .as_str()
                .is_some_and(|remote| !remote.is_empty())
        })
        && outputs().map(str::len).sum::<usize>() <= OUTPUT_TAIL_BYTES
        && outputs().map(&tail_lines).sum::<usize>() <= OUTPUT_TAIL_LINES
        && ["remote", "exitCode", "output"]
            .iter()
            .all(|key| value.get(key) == list[0].get(key))
}

/// The `process`, `mutation`, and `trust` refused codes are one contract §6 list. typify gives each schema its own enum.
impl From<process_reply::RefusedCode> for mutation_reply::RefusedCode {
    fn from(code: process_reply::RefusedCode) -> Self {
        use process_reply::RefusedCode as P;
        match code {
            P::InvalidRequest => Self::InvalidRequest,
            P::UnknownTarget => Self::UnknownTarget,
            P::GitChanged => Self::GitChanged,
            P::RepositoryUnavailable => Self::RepositoryUnavailable,
            P::ProcessOwnershipFailed => Self::ProcessOwnershipFailed,
        }
    }
}

impl From<process_reply::RefusedCode> for trust_reply::RefusedCode {
    fn from(code: process_reply::RefusedCode) -> Self {
        use process_reply::RefusedCode as P;
        match code {
            P::InvalidRequest => Self::InvalidRequest,
            P::UnknownTarget => Self::UnknownTarget,
            P::GitChanged => Self::GitChanged,
            P::RepositoryUnavailable => Self::RepositoryUnavailable,
            P::ProcessOwnershipFailed => Self::ProcessOwnershipFailed,
        }
    }
}

/// The replies of contract §6 "Process replies", "Recovery markers", and §7 "Trust approval store".
/// typify drops `const` values, so each builder writes them. Each `type` value and each `const` value has one site here.
pub mod reply {
    use std::fmt::Debug;
    use std::str::FromStr;

    use serde::Serialize;
    use serde_json::{Value, json};

    use super::{mutation_reply as m, process_reply as p, trust_reply as t, typed};
    use crate::bootstrap::PhysicalIdentity;
    use crate::network::{CostType, Facts};
    use crate::process_requests::{Destination, encode_base64};
    use crate::putty::Unavailable;
    use crate::settings::{hex, sha256};

    const DEADLINE: &str = "deadline";
    const APPROVED: &str = "approved";
    const DECLINED: &str = "declined";

    /// An ID, a path, or a hex text that the shell built inside its schema rule, such as a call ID that passed `is_identifier`.
    /// A failure is a defect of the shell, never of a request.
    fn field<T: FromStr<Err: Debug>>(text: &str) -> T {
        text.parse()
            .expect("the shell builds each reply field inside its schema rule")
    }

    /// A component number of a fact: at most the entry path length.
    fn count(component: usize) -> i64 {
        i64::try_from(component).expect("a component number fits in i64")
    }

    fn encode(reply: impl Serialize) -> Value {
        serde_json::to_value(reply).expect("a generated reply type encodes to JSON")
    }

    /// Built without the generated `p::Output` type: its base64 pattern check costs about 1 ms for each 64 KiB chunk.
    /// `encode_base64` writes canonical padded base64, and `call_id` passed `is_identifier`.
    /// A test checks this form against `p::Output`.
    pub fn output(call_id: &str, stream: p::OutputStream, base64: &str) -> Value {
        json!({ "type": "output", "callId": call_id, "stream": stream, "data": base64 })
    }

    pub fn input_written(call_id: &str) -> Value {
        encode(p::ProcessReply::InputWritten {
            call_id: field(call_id),
            type_: "inputWritten".into(),
        })
    }

    /// The stall event of contract §6 "Activity and stall notice".
    pub fn activity(call_id: &str, state: p::ActivityState) -> Value {
        encode(p::ProcessReply::Activity {
            call_id: field(call_id),
            state,
            type_: "activity".into(),
        })
    }

    /// `exit_code` and `active_descendants` `None` encode as `null`.
    pub fn exit(
        call_id: &str,
        exit_code: Option<u32>,
        active_descendants: Option<u32>,
        deadline: Option<p::ExitDeadline>,
    ) -> Value {
        encode(p::ProcessReply::Exit {
            active_descendants: active_descendants.map(Into::into),
            call_id: field(call_id),
            deadline,
            exit_code,
            type_: "exit".into(),
        })
    }

    /// The `refused` reply of a `process` frame.
    pub fn refused(call_id: &str, code: p::RefusedCode) -> Value {
        encode(p::ProcessReply::Refused {
            call_id: field(call_id),
            code,
            type_: "refused".into(),
        })
    }

    pub fn identity(call_id: &str, identities: Vec<p::IdentityListIdentitiesItem>) -> Value {
        encode(p::ProcessReply::IdentityGroup(p::IdentityGroup::List {
            call_id: field(call_id),
            identities,
            type_: "identity".into(),
        }))
    }

    pub fn identity_deadline(call_id: &str) -> Value {
        encode(p::ProcessReply::IdentityGroup(p::IdentityGroup::Deadline {
            call_id: field(call_id),
            deadline: DEADLINE.into(),
            type_: "identity".into(),
        }))
    }

    /// One identity of an `identity` reply (contract §6 "Process fields").
    pub fn identity_of(identity: &PhysicalIdentity) -> p::IdentityListIdentitiesItem {
        match identity {
            PhysicalIdentity::Windows(identity) => {
                let (volume_serial, file_id) = identity.hex();
                p::IdentityListIdentitiesItem::FileIdentity {
                    file_id: field(&file_id),
                    volume_serial: field(&volume_serial),
                }
            }
            PhysicalIdentity::Wsl(identity) => p::IdentityListIdentitiesItem::WslIdentity {
                distro_guid: field(&identity.guid),
                file_system_id: field(&identity.file_system_id),
                inode: field(&identity.inode),
            },
        }
    }

    /// An identity entry that holds no identity.
    pub fn identity_refused(
        reason: Option<p::IdentityRefusedReason>,
    ) -> p::IdentityListIdentitiesItem {
        p::IdentityListIdentitiesItem::IdentityRefused {
            code: "UNSUPPORTED_REPOSITORY".into(),
            reason,
        }
    }

    pub fn lingering_count(call_id: &str, count: u32) -> Value {
        encode(p::ProcessReply::LingeringCountGroup(
            p::LingeringCountGroup::Reply {
                call_id: field(call_id),
                count: count.into(),
                type_: "lingeringCount".into(),
            },
        ))
    }

    pub fn lingering_count_deadline(call_id: &str) -> Value {
        encode(p::ProcessReply::LingeringCountGroup(
            p::LingeringCountGroup::Deadline {
                call_id: field(call_id),
                deadline: DEADLINE.into(),
                type_: "lingeringCount".into(),
            },
        ))
    }

    pub fn register(call_id: &str, result: p::RegisterResultResult) -> Value {
        encode(p::ProcessReply::RegisterGroup(p::RegisterGroup::Result {
            call_id: field(call_id),
            result,
            type_: "register".into(),
        }))
    }

    /// A new `gitProbe` context for the picked file.
    pub fn register_another(call_id: &str, bootstrap_id: &str, executable_path: &str) -> Value {
        encode(p::ProcessReply::RegisterGroup(p::RegisterGroup::Another {
            bootstrap_id: field(bootstrap_id),
            call_id: field(call_id),
            executable_path: field(executable_path),
            result: "another".into(),
            type_: "register".into(),
        }))
    }

    pub fn register_deadline(call_id: &str) -> Value {
        encode(p::ProcessReply::RegisterGroup(p::RegisterGroup::Deadline {
            call_id: field(call_id),
            deadline: DEADLINE.into(),
            type_: "register".into(),
        }))
    }

    pub fn resolve_git(call_id: &str, bootstrap_id: &str) -> Value {
        encode(p::ProcessReply::ResolveGitGroup(
            p::ResolveGitGroup::Reply {
                bootstrap_id: field(bootstrap_id),
                call_id: field(call_id),
                type_: "resolveGit".into(),
            },
        ))
    }

    pub fn resolve_git_deadline(call_id: &str) -> Value {
        encode(p::ProcessReply::ResolveGitGroup(
            p::ResolveGitGroup::Deadline {
                call_id: field(call_id),
                deadline: DEADLINE.into(),
                type_: "resolveGit".into(),
            },
        ))
    }

    /// `index` only for a WSL request with `index` (contract §6 "Index digest in a read").
    pub fn file_facts(
        call_id: &str,
        facts: Vec<p::FileFactsReplyFactsItem>,
        index: Option<p::WslIndexResult>,
    ) -> Value {
        encode(p::ProcessReply::FileFactsGroup(p::FileFactsGroup::Reply {
            call_id: field(call_id),
            facts,
            index,
            type_: "fileFacts".into(),
        }))
    }

    pub fn file_facts_deadline(call_id: &str) -> Value {
        encode(p::ProcessReply::FileFactsGroup(
            p::FileFactsGroup::Deadline {
                call_id: field(call_id),
                deadline: DEADLINE.into(),
                type_: "fileFacts".into(),
            },
        ))
    }

    /// A `link` fact. Only a `symlink` or a `junction` holds `target` and `relative`.
    pub fn link_fact(
        component: usize,
        target: Option<(p::FileFactLinkTag, p::FileFactLinkTarget, bool)>,
    ) -> p::FileFactsReplyFactsItem {
        let component = count(component);
        match target {
            Some((tag, target, relative)) => p::FileFactsReplyFactsItem::Link {
                component,
                relative: Some(relative),
                tag,
                target: Some(target),
            },
            None => p::FileFactsReplyFactsItem::Link {
                component,
                relative: None,
                tag: p::FileFactLinkTag::Other,
                target: None,
            },
        }
    }

    /// An `error` fact.
    pub fn error_fact(component: usize, code: p::FileFactErrorCode) -> p::FileFactsReplyFactsItem {
        p::FileFactsReplyFactsItem::Error {
            code,
            component: count(component),
        }
    }

    /// The `lastWrite` text of a `file` fact: a signed 64-bit integer in decimal.
    pub fn last_write(stamp: i64) -> p::FileFactFileLastWrite {
        field(&stamp.to_string())
    }

    /// The `digest` of a `file` fact: 64 lowercase hex digits.
    pub fn digest(hex: &str) -> p::FileFactFileDigest {
        field(hex)
    }

    // ---- `wslFiles` (contract §6 "WSL file work") ----

    pub fn wsl_files(call_id: &str, results: Vec<p::WslFilesResultsResultsItem>) -> Value {
        encode(p::ProcessReply::WslFilesReplyGroup(
            p::WslFilesReplyGroup::Results {
                call_id: field(call_id),
                results,
                type_: "wslFiles".into(),
            },
        ))
    }

    pub fn wsl_files_deadline(call_id: &str) -> Value {
        encode(p::ProcessReply::WslFilesReplyGroup(
            p::WslFilesReplyGroup::Deadline {
                call_id: field(call_id),
                deadline: DEADLINE.into(),
                type_: "wslFiles".into(),
            },
        ))
    }

    /// `code` is one of the POSIX codes of contract §6 "File facts".
    pub fn wsl_error(component: usize, code: &str) -> p::WslFilesResultsResultsItem {
        p::WslFilesResultsResultsItem::Error {
            code: field(code),
            component: count(component),
        }
    }

    /// A link at `component`. Only a final link holds its raw target and the SHA-256 of it.
    pub fn wsl_link(component: usize, target: Option<&[u8]>) -> p::WslFilesResultsResultsItem {
        p::WslFilesResultsResultsItem::Link {
            component: count(component),
            sha256: target.map(|bytes| field(&hex(&sha256(bytes)))),
            target_bytes: target.map(|bytes| field(&encode_base64(bytes))),
        }
    }

    /// Feature 023 contract Δ6: the written plan with its Linux folder. `None`: the schema refuses the text.
    pub fn wsl_written(folder: &str) -> Option<p::WslFilesResultsResultsItem> {
        Some(p::WslFilesResultsResultsItem::Written {
            folder: folder.parse().ok()?,
        })
    }

    /// Feature 020 contract Δ6: the file bytes or the refusal of the file at `path`. `None`: the schema refuses the path.
    pub fn wsl_template(
        path: &str,
        file: Result<&[u8], &str>,
    ) -> Option<p::WslFilesResultsResultsItem> {
        Some(p::WslFilesResultsResultsItem::Template {
            bytes: file.ok().map(|bytes| field(&encode_base64(bytes))),
            path: path.parse().ok()?,
            refused: file.err().map(field),
        })
    }

    /// A `digest` file: its SHA-256, or the bound name above the bound.
    pub fn wsl_file(
        size: i64,
        changed: bool,
        digest: Result<&str, &str>,
    ) -> p::WslFilesResultsResultsItem {
        p::WslFilesResultsResultsItem::File {
            bound: digest.err().map(field),
            changed,
            sha256: digest.ok().map(field),
            size,
        }
    }

    pub fn wsl_object(
        size: i64,
        sha256: &str,
        oid: Option<&str>,
        git_exit: p::WslExit,
        hash_exit: p::WslExit,
    ) -> p::WslFilesResultsResultsItem {
        p::WslFilesResultsResultsItem::Object {
            git_exit,
            hash_exit,
            oid: oid.map(field),
            sha256: field(sha256),
            size,
        }
    }

    pub fn wsl_blob(
        size: i64,
        sha256: &str,
        over: bool,
        git_exit: p::WslExit,
        hash_exit: p::WslExit,
    ) -> p::WslFilesResultsResultsItem {
        p::WslFilesResultsResultsItem::Blob {
            git_exit,
            hash_exit,
            over,
            sha256: field(sha256),
            size,
        }
    }

    pub fn wsl_lock(device: u64, inode: u64) -> p::WslFilesResultsResultsItem {
        p::WslFilesResultsResultsItem::Lock {
            device: field(&device.to_string()),
            inode: field(&inode.to_string()),
        }
    }

    /// The index and the candidate: each its size, SHA-256, and `st_mtime` in whole seconds.
    pub fn wsl_candidate(
        index: (i64, String, i64),
        candidate: (i64, String, i64),
    ) -> p::WslFilesResultsResultsItem {
        let copy = |(size, sha256, mtime): (i64, String, i64)| p::WslCopy {
            mtime: field(&mtime.to_string()),
            sha256: field(&sha256),
            size,
        };
        p::WslFilesResultsResultsItem::Candidate {
            candidate: copy(candidate),
            index: copy(index),
        }
    }

    pub fn wsl_published(size: i64, sha256: &str) -> p::WslFilesResultsResultsItem {
        p::WslFilesResultsResultsItem::Published {
            sha256: field(sha256),
            size,
        }
    }

    pub fn index_digest(size: i64, sha256: &str) -> p::WslIndexPart {
        p::WslIndexPart::Digest {
            sha256: field(sha256),
            size,
        }
    }

    pub fn index_error(code: &str) -> p::WslIndexPart {
        p::WslIndexPart::Error { code: field(code) }
    }

    /// The `index` of a failed probe.
    pub fn index_failed(component: usize, code: &str) -> p::WslIndexResult {
        p::WslIndexResult::Error {
            code: field(code),
            component: count(component),
        }
    }

    /// The reply holds the context path alone for a path without a WSL prefix.
    /// Feature 003 contract Δ6 `destinationFacts`. Feature 004 contract Δ6: the reply to the `worktreeAdd` form adds
    /// `path`, the bound path in Git's form for the route.
    pub fn destination_facts(call_id: &str, facts: Destination, path: Option<&str>) -> Value {
        use p::DestinationFactsResultResult as R;
        let result = match facts {
            Destination::Absent => Ok(R::Absent),
            Destination::Empty => Ok(R::Empty),
            Destination::NotEmpty => Ok(R::NotEmpty),
            Destination::File => Ok(R::File),
            Destination::Other => Ok(R::Other),
            Destination::Error(code) => Err(code),
        };
        let mut reply = encode(p::ProcessReply::DestinationFactsGroup(match result {
            Ok(result) => p::DestinationFactsGroup::Result {
                call_id: field(call_id),
                result,
                type_: "destinationFacts".into(),
            },
            Err(code) => p::DestinationFactsGroup::Error {
                call_id: field(call_id),
                code: field(code),
                result: "error".into(),
                type_: "destinationFacts".into(),
            },
        }));
        if let Some(path) = path {
            reply["path"] = json!(path);
        }
        reply
    }

    /// Feature 003 contract Δ6 `pageant`: `git`, `none`, or `ready`.
    pub fn pageant(call_id: &str, result: p::PageantResultResult) -> Value {
        encode(p::ProcessReply::PageantReplyGroup(
            p::PageantReplyGroup::Result {
                call_id: field(call_id),
                result,
                type_: "pageant".into(),
            },
        ))
    }

    /// Feature 003 contract Δ6 `pageant` with contract Δ9 `PUTTY_UNAVAILABLE`.
    pub fn pageant_failed(call_id: &str, failed: &Unavailable) -> Value {
        encode(p::ProcessReply::PageantReplyGroup(
            p::PageantReplyGroup::Failed {
                call_id: field(call_id),
                path: field(&failed.path.to_string_lossy()),
                program: field(failed.program.name()),
                reason: field(failed.reason.name()),
                result: "failed".into(),
                type_: "pageant".into(),
            },
        ))
    }

    /// Feature 005 contract Δ6 `fileDelete`: one result per entry and per folder, in request order.
    pub fn file_delete(
        call_id: &str,
        entries: &[crate::file_delete::EntryResult],
        folders: &[crate::file_delete::FolderResult],
    ) -> Value {
        use crate::file_delete::{EntryResult as E, FolderResult as F};
        use p::DeleteEntryResultResult as R;
        use p::DeleteFolderResultResult as D;
        use p::{FileDeleteResultsEntriesItem as Entry, FileDeleteResultsFoldersItem as Folder};
        let entries = entries
            .iter()
            .map(|entry| match entry {
                E::Deleted => Entry::Result { result: R::Deleted },
                E::Stale => Entry::Result { result: R::Stale },
                E::Absent => Entry::Result { result: R::Absent },
                E::NotRegular => Entry::Result {
                    result: R::NotRegular,
                },
                E::Stopped => Entry::Result { result: R::Stopped },
                E::Recycled(path) => Entry::Recycled {
                    recycled_path: field(path),
                    result: "recycled".to_string(),
                },
                E::Kept(hresult) => Entry::Kept {
                    hresult: *hresult,
                    result: "kept".to_string(),
                },
                E::Error(code) => Entry::Error {
                    code: field(&code.to_string()),
                    result: "error".to_string(),
                },
            })
            .collect();
        let folders = folders
            .iter()
            .map(|folder| match folder {
                F::Removed => Folder::Result { result: D::Removed },
                F::Kept => Folder::Result { result: D::Kept },
                F::Absent => Folder::Result { result: D::Absent },
                F::NotRegular => Folder::Result {
                    result: D::NotRegular,
                },
                F::Error(code) => Folder::Error {
                    code: field(&code.to_string()),
                    result: "error".to_string(),
                },
            })
            .collect();
        encode(p::ProcessReply::FileDeleteGroup(
            p::FileDeleteGroup::Results {
                call_id: field(call_id),
                entries,
                folders,
                type_: "fileDelete".to_string(),
            },
        ))
    }

    /// Feature 005 contract Δ6: a Windows `fileDelete` walk that stopped or passed its deadline before the delete phase changed nothing.
    pub fn file_delete_stopped(call_id: &str) -> Value {
        file_delete_ended(call_id, p::FileDeleteEndedResult::Stopped)
    }

    /// Feature 005 contract Δ6: a WSL `fileDelete` that stopped, passed its deadline, or broke its output. The outcome is unknown.
    pub fn file_delete_interrupted(call_id: &str) -> Value {
        file_delete_ended(call_id, p::FileDeleteEndedResult::Interrupted)
    }

    fn file_delete_ended(call_id: &str, result: p::FileDeleteEndedResult) -> Value {
        encode(p::ProcessReply::FileDeleteGroup(
            p::FileDeleteGroup::Ended {
                call_id: field(call_id),
                result,
                type_: "fileDelete".to_string(),
            },
        ))
    }

    /// Feature 005 contract Δ6 `fileReplace`: `replaced`, `stale`, `stopped`, `interrupted`, `refused not-regular`, or `error`.
    /// Feature 008 contract Δ6: `replaced` with the created `folders`, and the other refusals.
    pub fn file_replace(call_id: &str, result: crate::file_replace::ReplaceResult) -> Value {
        use crate::file_replace::ReplaceResult as V;
        use p::FileReplaceGroup as G;
        use p::FileReplaceResultResult as R;
        let type_ = "fileReplace".to_string();
        let plain = |result: R| G::Result {
            call_id: field(call_id),
            result,
            type_: type_.clone(),
        };
        let refusal = |reason| G::Refused {
            call_id: field(call_id),
            folders: Vec::new(),
            reason,
            result: "refused".to_string(),
            type_: type_.clone(),
        };
        encode(p::ProcessReply::FileReplaceGroup(match result {
            V::Replaced => plain(R::Replaced),
            V::Stale => plain(R::Stale),
            V::Stopped => plain(R::Stopped),
            V::Interrupted => plain(R::Interrupted),
            V::NotRegular => refusal(p::FileReplaceRefusedReason::NotRegular),
            V::Refused(reason) => refusal(reason),
            V::Error(code) => G::Error {
                call_id: field(call_id),
                code,
                folders: Vec::new(),
                result: "error".to_string(),
                type_,
            },
            // Contract Δ6: a path inside the Git directory by identity is an invalid request.
            V::Invalid => return refused(call_id, p::RefusedCode::InvalidRequest),
        }))
    }

    /// Feature 008 contract Δ6 `fileReplace` `working`: the result with the created folders and the source that stays.
    /// `stopped` and `interrupted` carry no folders: a stop comes before the write, and a WSL stop leaves them unknown.
    pub fn file_replace_written(call_id: &str, written: &crate::file_replace::Written) -> Value {
        use crate::file_replace::ReplaceResult as V;
        use p::FileReplaceGroup as G;
        let folders = written.folders.as_slice();
        let type_ = || "fileReplace".to_string();
        let reply = match &written.result {
            V::Replaced if written.source_kept => G::ReplacedSourceKept {
                call_id: field(call_id),
                folders: names(folders),
                result: "replaced".to_string(),
                source: p::FileReplaceReplacedSourceKeptSource::Kept,
                type_: type_(),
            },
            V::Replaced if !written.folders.is_empty() => G::ReplacedFolders {
                call_id: field(call_id),
                folders: names(folders),
                result: "replaced".to_string(),
                type_: type_(),
            },
            V::Stale if !written.folders.is_empty() => G::StaleFolders {
                call_id: field(call_id),
                folders: names(folders),
                result: "stale".to_string(),
                type_: type_(),
            },
            V::NotRegular | V::Refused(_) if !written.folders.is_empty() => G::Refused {
                call_id: field(call_id),
                folders: names(folders),
                reason: match &written.result {
                    V::Refused(reason) => *reason,
                    _ => p::FileReplaceRefusedReason::NotRegular,
                },
                result: "refused".to_string(),
                type_: type_(),
            },
            V::Error(code) if !written.folders.is_empty() => G::Error {
                call_id: field(call_id),
                code: *code,
                folders: names(folders),
                result: "error".to_string(),
                type_: type_(),
            },
            result => return file_replace(call_id, result.clone()),
        };
        encode(p::ProcessReply::FileReplaceGroup(reply))
    }

    /// The folder names of a reply, each in its generated type.
    fn names<T: FromStr<Err: Debug>>(folders: &[String]) -> Vec<T> {
        folders.iter().map(|name| field(name)).collect()
    }

    /// Feature 008 contract Δ6 `tempRemove`: `removed`, `stale`, `absent`, or `error`.
    pub fn temp_remove(call_id: &str, result: crate::file_replace::TempResult) -> Value {
        use crate::file_replace::TempResult as V;
        use p::TempRemoveGroup as G;
        use p::TempRemoveResultResult as R;
        let type_ = "tempRemove".to_string();
        let plain = |result: R| G::Result {
            call_id: field(call_id),
            result,
            type_: type_.clone(),
        };
        encode(p::ProcessReply::TempRemoveGroup(match result {
            V::Removed => plain(R::Removed),
            V::Stale => plain(R::Stale),
            V::Absent => plain(R::Absent),
            V::Stopped => plain(R::Stopped),
            V::Interrupted => plain(R::Interrupted),
            V::Error(code) => G::Error {
                call_id: field(call_id),
                code: field(&code.to_string()),
                result: "error".to_string(),
                type_,
            },
        }))
    }

    /// Contract Δ6 `tempRemove`: a Windows stop or deadline comes before the delete, so nothing was removed.
    pub fn temp_remove_stopped(call_id: &str) -> Value {
        temp_remove(call_id, crate::file_replace::TempResult::Stopped)
    }

    /// Contract Δ6 `tempRemove`: a WSL stop, deadline, or broken output leaves the outcome unknown.
    pub fn temp_remove_interrupted(call_id: &str) -> Value {
        temp_remove(call_id, crate::file_replace::TempResult::Interrupted)
    }

    /// Feature 005 contract Δ6: a stop or a deadline of a Windows `fileReplace` walk before the write.
    pub fn file_replace_stopped(call_id: &str) -> Value {
        file_replace(call_id, crate::file_replace::ReplaceResult::Stopped)
    }

    /// Feature 005 contract Δ6: a stop or a deadline of a WSL `fileReplace` walk that could have written.
    pub fn file_replace_interrupted(call_id: &str) -> Value {
        file_replace(call_id, crate::file_replace::ReplaceResult::Interrupted)
    }

    /// 001 contract §6 "Index publication": `published`, `notOwned`, or `error` with the code of the failed step.
    /// `check_index` and `IndexChecked::publish` give no other result.
    pub fn index_publish(call_id: &str, result: crate::file_replace::ReplaceResult) -> Value {
        use crate::file_replace::ReplaceResult as V;
        use p::IndexPublishGroup as G;
        use p::IndexPublishResultResult as R;
        let type_ = "indexPublish".to_string();
        let plain = |result: R| G::Result {
            call_id: field(call_id),
            result,
            type_: type_.clone(),
        };
        let error = |code: p::FileReplaceErrorCode| G::Error {
            call_id: field(call_id),
            code: field(&code.to_string()),
            result: "error".to_string(),
            type_: type_.clone(),
        };
        encode(p::ProcessReply::IndexPublishGroup(match result {
            V::Replaced => plain(R::Published),
            V::Stale | V::NotRegular => plain(R::NotOwned),
            V::Error(code) => error(code),
            _ => error(p::FileReplaceErrorCode::OtherError),
        }))
    }

    /// 001 contract §6 "Walks": the deadline of the check walk. The shell renamed nothing.
    pub fn index_publish_deadline(call_id: &str) -> Value {
        encode(p::ProcessReply::IndexPublishGroup(
            p::IndexPublishGroup::Deadline {
                call_id: field(call_id),
                deadline: DEADLINE.into(),
                type_: "indexPublish".into(),
            },
        ))
    }

    /// Feature 005 contract Δ6 `shadow`: the bound shadow folder of one preview operation.
    pub fn shadow(call_id: &str, shadow_id: &str) -> Value {
        encode(p::ProcessReply::ShadowGroup(p::ShadowGroup::Created {
            call_id: field(call_id),
            shadow_id: field(shadow_id),
            type_: "shadow".to_string(),
        }))
    }

    /// Feature 005 contract Δ6 `shadow`: a failed create.
    pub fn shadow_error(call_id: &str, code: p::FileFactErrorCode) -> Value {
        encode(p::ProcessReply::ShadowGroup(p::ShadowGroup::Error {
            call_id: field(call_id),
            code: field(&code.to_string()),
            result: "error".to_string(),
            type_: "shadow".to_string(),
        }))
    }

    /// Feature 005 contract Δ6: the `reveal` walk found no entry. The service maps it to `UNKNOWN_TARGET` reason `absent`.
    pub fn reveal_absent(call_id: &str) -> Value {
        encode(p::ProcessReply::RevealAbsent {
            call_id: field(call_id),
            result: p::RevealAbsentResult::Absent,
            type_: "reveal".to_string(),
        })
    }

    /// Feature 004 contract Δ3 `revealPath`: Explorer shows the path.
    pub fn reveal(call_id: &str) -> Value {
        encode(p::ProcessReply::RevealReply {
            call_id: field(call_id),
            type_: "reveal".into(),
        })
    }

    fn shell_open_result(call_id: &str, result: p::ShellOpenResultResult) -> Value {
        encode(p::ProcessReply::ShellOpenGroup(p::ShellOpenGroup::Result {
            call_id: field(call_id),
            result,
            type_: "shellOpen".into(),
        }))
    }

    /// Feature 013 contract Δ4 `shellOpen`: the walk found no entry.
    pub fn shell_open_absent(call_id: &str) -> Value {
        shell_open_result(call_id, p::ShellOpenResultResult::Absent)
    }

    /// Feature 013 contract Δ4 `shellOpen`: a refusal of the walk or of the launch.
    pub fn shell_open_refused(call_id: &str, reason: p::ShellOpenRefusedReason) -> Value {
        encode(p::ProcessReply::ShellOpenGroup(
            p::ShellOpenGroup::Refused {
                call_id: field(call_id),
                reason,
                result: "refused".into(),
                type_: "shellOpen".into(),
            },
        ))
    }

    /// Feature 013 contract Δ4 `shellOpen`: the end of the launch.
    pub fn shell_open(call_id: &str, launched: crate::process_requests::Launched) -> Value {
        use crate::process_requests::Launched as L;
        use p::ShellOpenRefusedReason as R;
        match launched {
            L::Opened => shell_open_result(call_id, p::ShellOpenResultResult::Opened),
            L::Canceled => shell_open_result(call_id, p::ShellOpenResultResult::Canceled),
            L::Dangerous => shell_open_refused(call_id, R::Dangerous),
            L::NoEditVerb => shell_open_refused(call_id, R::NoEditVerb),
            L::Failed(hresult) => {
                encode(p::ProcessReply::ShellOpenGroup(p::ShellOpenGroup::Failed {
                    call_id: field(call_id),
                    hresult,
                    result: "failed".into(),
                    type_: "shellOpen".into(),
                }))
            }
        }
    }

    /// Feature 013 contract Δ4 `fileMove`. A Git folder on a path is a field refusal, not a reply reason.
    pub fn file_move(call_id: &str, result: crate::file_replace::MoveResult) -> Value {
        use crate::file_replace::MoveResult as V;
        use p::FileMoveRefusedReason as R;
        let reason = |reason| p::FileMoveGroup::Refused {
            call_id: field(call_id),
            reason,
            type_: "fileMove".into(),
        };
        encode(p::ProcessReply::FileMoveGroup(match result {
            V::Moved => p::FileMoveGroup::Moved {
                call_id: field(call_id),
                type_: "fileMove".into(),
            },
            V::TargetExists => reason(R::TargetExists),
            V::Identity => reason(R::Identity),
            V::CaseOnly => reason(R::CaseOnly),
            V::Failed(hresult) => p::FileMoveGroup::Failed {
                call_id: field(call_id),
                hresult,
                type_: "fileMove".into(),
            },
            V::Invalid => return refused(call_id, p::RefusedCode::InvalidRequest),
        }))
    }

    /// Feature 022 contract Δ5 `keyFiles`: `saved` with the number of moved or deleted entries, or `failed` (`None`).
    pub fn key_files(call_id: &str, saved: Option<usize>) -> Value {
        encode(p::ProcessReply::KeyFilesGroup(match saved {
            Some(number) => p::KeyFilesGroup::Saved {
                call_id: field(call_id),
                count: count(number),
                type_: "keyFiles".into(),
            },
            None => p::KeyFilesGroup::Failed {
                call_id: field(call_id),
                type_: "keyFiles".into(),
            },
        }))
    }

    /// Feature 013 contract Δ4 "WSL move script": the reply of the `move` record. `None`: the process ended without a
    /// record, so the outcome is unknown. It gets the frame of the walk deadline, and a fresh read decides.
    pub fn file_move_wsl(call_id: &str, moved: Option<crate::wsl::Moved>) -> Value {
        use crate::wsl::Moved as M;
        use p::FileMoveRefusedReason as R;
        let reason = |reason| p::FileMoveGroup::Refused {
            call_id: field(call_id),
            reason,
            type_: "fileMove".into(),
        };
        encode(p::ProcessReply::FileMoveGroup(match moved {
            Some(M::Moved) => p::FileMoveGroup::Moved {
                call_id: field(call_id),
                type_: "fileMove".into(),
            },
            Some(M::TargetExists) => reason(R::TargetExists),
            Some(M::Identity) => reason(R::Identity),
            Some(M::BothNames) => p::FileMoveGroup::BothNames {
                call_id: field(call_id),
                type_: "fileMove".into(),
            },
            Some(M::Error(code)) => p::FileMoveGroup::Error {
                call_id: field(call_id),
                code: field(code),
                type_: "fileMove".into(),
            },
            None => return refused(call_id, p::RefusedCode::UnknownTarget),
        }))
    }

    /// Feature 013 contract Δ4 `saveOpen`: `ready`, or a refusal of the checks before any write.
    pub fn save_open(call_id: &str, opened: Result<(), &crate::save_as::Refusal>) -> Value {
        use crate::save_as::Refusal as F;
        use p::SaveOpenRefusedReason as R;
        let refused = |reason| p::SaveOpenGroup::Refused {
            call_id: field(call_id),
            reason,
            result: "refused".into(),
            type_: "saveOpen".into(),
        };
        encode(p::ProcessReply::SaveOpenGroup(match opened {
            Ok(()) => p::SaveOpenGroup::Ready {
                call_id: field(call_id),
                result: p::SaveOpenReadyResult::Ready,
                type_: "saveOpen".into(),
            },
            Err(F::InRepository) => refused(R::InRepository),
            Err(F::Unreadable) => refused(R::Unreadable),
            Err(F::Name) => refused(R::Name),
            Err(F::Exists { paths, more }) => p::SaveOpenGroup::Exists {
                call_id: field(call_id),
                more: count(*more),
                paths: paths
                    .iter()
                    .map(|path| field(&encode_base64(path.as_bytes())))
                    .collect(),
                reason: p::SaveOpenExistsReason::Exists,
                result: "refused".into(),
                type_: "saveOpen".into(),
            },
        }))
    }

    /// Feature 013 contract Δ4 `saveWrite`: `written`, `limit`, the plan.md D7 check of an opened folder, or the error code of the failed write.
    pub fn save_write(call_id: &str, written: Result<(), crate::save_as::WriteEnd>) -> Value {
        use crate::save_as::{Refusal as F, WriteEnd as E};
        use p::SaveWriteRefusedReason as R;
        let declined = |reason| p::SaveWriteGroup::Refused {
            call_id: field(call_id),
            reason,
            type_: "saveWrite".into(),
        };
        encode(p::ProcessReply::SaveWriteGroup(match written {
            Ok(()) => p::SaveWriteGroup::Written {
                call_id: field(call_id),
                type_: "saveWrite".into(),
            },
            Err(E::Limit) => declined(R::Limit),
            Err(E::Refused(F::InRepository)) => declined(R::InRepository),
            // `Rule::check` gives only `InRepository` and `Unreadable`.
            Err(E::Refused(F::Unreadable | F::Name | F::Exists { .. })) => declined(R::Unreadable),
            Err(E::Error(code)) => p::SaveWriteGroup::Error {
                call_id: field(call_id),
                code: field(&code.to_string()),
                type_: "saveWrite".into(),
            },
            Err(E::Invalid) => return refused(call_id, p::RefusedCode::InvalidRequest),
        }))
    }

    /// Feature 013 contract Δ4 `saveClose`: `saved` with the saved files, or `removed` with the removed files and folders.
    pub fn save_close(call_id: &str, saved: bool, number: usize) -> Value {
        encode(p::ProcessReply::SaveCloseReply {
            call_id: field(call_id),
            count: count(number),
            result: if saved {
                p::SaveCloseReplyResult::Saved
            } else {
                p::SaveCloseReplyResult::Removed
            },
            type_: "saveClose".into(),
        })
    }

    /// Feature 003 contract Δ6 `terminal`: the console started.
    pub fn terminal_started(call_id: &str) -> Value {
        encode(p::ProcessReply::TerminalGroup(p::TerminalGroup::Started {
            call_id: field(call_id),
            type_: "terminal".into(),
        }))
    }

    /// Feature 003 contract Δ6 `terminal` with contract Δ9 `PUTTY_UNAVAILABLE`. typify tags this group by `result`.
    pub fn terminal_failed(call_id: &str, failed: &Unavailable) -> Value {
        encode(p::ProcessReply::TerminalGroup(p::TerminalGroup::Failed {
            call_id: field(call_id),
            path: field(&failed.path.to_string_lossy()),
            program: field(failed.program.name()),
            reason: field(failed.reason.name()),
            type_: "terminal".into(),
        }))
    }

    /// Feature 018 contract Δ2 `openTerminal`.
    pub fn open_terminal(call_id: &str, outcome: &crate::terminal::Outcome) -> Value {
        use crate::terminal::Outcome as O;
        let ended = |result| p::OpenTerminalGroup::Ended {
            call_id: field(call_id),
            result,
            type_: "openTerminal".into(),
        };
        encode(p::ProcessReply::OpenTerminalGroup(match outcome {
            O::Started => ended(p::OpenTerminalEndedResult::Started),
            O::FolderMissing => ended(p::OpenTerminalEndedResult::FolderMissing),
            O::ProgramMissing { program, searched } => p::OpenTerminalGroup::ProgramMissing {
                call_id: field(call_id),
                program: field(program),
                result: "programMissing".into(),
                searched: searched.as_ref().map(|path| field(&path.to_string_lossy())),
                type_: "openTerminal".into(),
            },
            O::FolderRefused { program } => p::OpenTerminalGroup::FolderRefused {
                call_id: field(call_id),
                program: field(program),
                result: "folderRefused".into(),
                type_: "openTerminal".into(),
            },
            O::StartFailed { program, code } => p::OpenTerminalGroup::StartFailed {
                call_id: field(call_id),
                code: (*code).into(),
                program: field(program),
                result: "startFailed".into(),
                type_: "openTerminal".into(),
            },
        }))
    }

    /// Feature 018 contract Δ2 `openFolder`.
    pub fn open_folder(call_id: &str, opened: &crate::folder_open::Opened) -> Value {
        use crate::folder_open::Opened as O;
        let ended = |result| p::OpenFolderGroup::Ended {
            call_id: field(call_id),
            result,
            type_: "openFolder".into(),
        };
        encode(p::ProcessReply::OpenFolderGroup(match opened {
            O::Started => ended(p::OpenFolderEndedResult::Started),
            O::FolderMissing => ended(p::OpenFolderEndedResult::FolderMissing),
            O::FolderRefused => ended(p::OpenFolderEndedResult::FolderRefused),
            O::Failed(code) => p::OpenFolderGroup::StartFailed {
                call_id: field(call_id),
                code: (*code).into(),
                result: "startFailed".into(),
                type_: "openFolder".into(),
            },
        }))
    }

    pub fn wsl_distros_path(call_id: &str, path: &str) -> Value {
        encode(p::ProcessReply::WslDistrosGroup(p::WslDistrosGroup::Path {
            call_id: field(call_id),
            path: field(path),
            type_: "wslDistros".into(),
        }))
    }

    /// Each list entry passed the contract §11 "Distro checks" of `wsl.rs`.
    pub fn wsl_distros_facts(
        call_id: &str,
        path: &str,
        wsl_executable: &str,
        listed: &[String],
        running: &[String],
        keys: Vec<p::WslDistrosFactsKeysItem>,
        saved: Vec<p::WslDistrosFactsSavedItem>,
    ) -> Value {
        encode(p::ProcessReply::WslDistrosGroup(
            p::WslDistrosGroup::Facts {
                call_id: field(call_id),
                keys,
                listed: listed.iter().map(|name| field(name)).collect(),
                path: field(path),
                running: running.iter().map(|name| field(name)).collect(),
                saved,
                type_: "wslDistros".into(),
                wsl_executable: field(wsl_executable),
            },
        ))
    }

    pub fn wsl_distros_key(guid: &str, name: &str, version: u32) -> p::WslDistrosFactsKeysItem {
        p::WslDistrosFactsKeysItem {
            guid: field(guid),
            name: field(name),
            version: version.into(),
        }
    }

    pub fn wsl_distros_saved(
        guid: &str,
        distro: &str,
        git: &str,
        version: &str,
        git_identity: &str,
    ) -> p::WslDistrosFactsSavedItem {
        p::WslDistrosFactsSavedItem {
            distro: field(distro),
            git: field(git),
            git_identity: field(git_identity),
            guid: field(guid),
            version: field(version),
        }
    }

    /// Contract §11 "Distro checks": a missing `wsl.exe` or a failed list call.
    pub fn wsl_distros_unavailable(call_id: &str, path: &str) -> Value {
        encode(p::ProcessReply::WslDistrosGroup(
            p::WslDistrosGroup::Unavailable {
                call_id: field(call_id),
                code: "WSL_UNAVAILABLE".into(),
                path: field(path),
                reason: "wsl-missing".into(),
                type_: "wslDistros".into(),
            },
        ))
    }

    pub fn started_marker(call_id: &str, marker_id: &str) -> Value {
        encode(m::MutationReply::StartedGroup(m::StartedGroup::Marker {
            call_id: field(call_id),
            marker_id: field(marker_id),
            type_: "started".into(),
        }))
    }

    /// Feature 027 contract Δ4: reason `yield` after a yield wait of `BACKGROUND_YIELD_MS`.
    pub fn started_busy(call_id: &str, reason: Option<m::StartedBusyReason>) -> Value {
        encode(m::MutationReply::StartedGroup(m::StartedGroup::Busy {
            busy: true,
            call_id: field(call_id),
            reason,
            type_: "started".into(),
        }))
    }

    /// Feature 027 contract Δ4: the `yield` signal with the `operationId` of the background fetch.
    pub fn yield_signal(operation_id: &str) -> Value {
        json!({ "type": "yield", "operationId": operation_id })
    }

    /// Feature 027 contract Δ2 and Δ3: the `backgroundSettings` signal. `remotes` and `ssh_client` are contract enum texts.
    pub fn background_settings(
        enabled: bool,
        minutes: u32,
        remotes: &str,
        ssh_client: &str,
    ) -> Value {
        json!({ "type": "backgroundSettings", "enabled": enabled, "minutes": minutes, "remotes": remotes, "sshClient": ssh_client })
    }

    /// Feature 027 contract Δ3: the `windowShown` signal.
    pub fn window_shown() -> Value {
        json!({ "type": "windowShown" })
    }

    /// Feature 027 contract Δ3 `networkFacts`: the reply group of data-model §5.
    /// typify drops the `const: true` of `unsupported` and `failed`, so the builder sets both.
    pub fn network_facts(call_id: &str, facts: Facts) -> Value {
        encode(p::ProcessReply::NetworkFactsGroup(match facts {
            Facts::Result {
                profile,
                cost_type,
                roaming,
                over_data_limit,
                background_restricted,
                visible,
                minimized,
            } => p::NetworkFactsGroup::Result {
                background_restricted,
                call_id: field(call_id),
                cost_type: match cost_type {
                    CostType::Unrestricted => p::NetworkFactsResultCostType::Unrestricted,
                    CostType::Fixed => p::NetworkFactsResultCostType::Fixed,
                    CostType::Variable => p::NetworkFactsResultCostType::Variable,
                    CostType::Unknown => p::NetworkFactsResultCostType::Unknown,
                },
                minimized,
                over_data_limit,
                profile,
                roaming,
                type_: "networkFacts".into(),
                visible,
            },
            Facts::Unsupported => p::NetworkFactsGroup::Unsupported {
                call_id: field(call_id),
                type_: "networkFacts".into(),
                unsupported: true,
            },
            Facts::Failed => p::NetworkFactsGroup::Failed {
                call_id: field(call_id),
                failed: true,
                type_: "networkFacts".into(),
            },
        }))
    }

    /// `folder` is the `recovery` folder.
    pub fn started_failure(
        call_id: &str,
        failure: m::StartedFailureFailure,
        folder: &str,
    ) -> Value {
        encode(m::MutationReply::StartedGroup(m::StartedGroup::Failure {
            call_id: field(call_id),
            failure,
            folder: field(folder),
            type_: "started".into(),
        }))
    }

    pub fn started_deadline(call_id: &str) -> Value {
        encode(m::MutationReply::StartedGroup(m::StartedGroup::Deadline {
            call_id: field(call_id),
            deadline: DEADLINE.into(),
            type_: "started".into(),
        }))
    }

    pub fn mutation_refused(call_id: &str, code: m::RefusedCode) -> Value {
        encode(m::MutationReply::Refused {
            call_id: field(call_id),
            code,
            type_: "refused".into(),
        })
    }

    pub fn confirm_declined(call_id: &str) -> Value {
        encode(t::TrustReply::ConfirmGroup(t::ConfirmGroup::Declined {
            call_id: field(call_id),
            result: DECLINED.into(),
            type_: "confirm".into(),
        }))
    }

    /// `stored: false`: the approval holds for the session only.
    pub fn confirm_session(call_id: &str) -> Value {
        encode(t::TrustReply::ConfirmGroup(t::ConfirmGroup::Session {
            call_id: field(call_id),
            result: APPROVED.into(),
            stored: false,
            type_: "confirm".into(),
        }))
    }

    /// `record` passed `schema::trust_record` before the store wrote it.
    /// The reply carries the stored form, because typify encodes the `policyVersion` constant as a float.
    pub fn confirm_stored(call_id: &str, record: &Value) -> Value {
        let mut built = encode(t::TrustReply::ConfirmGroup(t::ConfirmGroup::Stored {
            call_id: field(call_id),
            record: typed(record).expect("a stored trust record passed its schema check"),
            result: APPROVED.into(),
            stored: true,
            type_: "confirm".into(),
        }));
        built["record"] = record.clone();
        built
    }

    pub fn confirm_run(call_id: &str, result: t::ConfirmRunReplyResult) -> Value {
        encode(t::TrustReply::ConfirmRunReply {
            call_id: field(call_id),
            result,
            type_: "confirmRun".into(),
        })
    }

    pub fn revoke(call_id: &str, ended_processes: u32) -> Value {
        encode(t::TrustReply::RevokeGroup(t::RevokeGroup::Reply {
            call_id: field(call_id),
            ended_processes: ended_processes.into(),
            type_: "revoke".into(),
        }))
    }

    pub fn revoke_deadline(call_id: &str) -> Value {
        encode(t::TrustReply::RevokeGroup(t::RevokeGroup::Deadline {
            call_id: field(call_id),
            deadline: DEADLINE.into(),
            type_: "revoke".into(),
        }))
    }

    pub fn trust_refused(call_id: &str, code: t::RefusedCode) -> Value {
        encode(t::TrustReply::Refused {
            call_id: field(call_id),
            code,
            type_: "refused".into(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::path::Path;

    use serde_json::json;

    use crate::bootstrap::{Identity, PhysicalIdentity};
    use crate::process_requests::decode_strict;

    /// The golden vector file form of `tests/contracts/vectors.test.ts`.
    #[derive(serde::Deserialize)]
    struct Vector {
        schema: String,
        text: String,
        expected: String,
    }

    /// The `platform` value of the vectors that run on this host.
    const HOST_PLATFORM: &str = if cfg!(windows) { "windows" } else { "posix" };

    /// Whether the vector file runs on this host. serde reads `null` as an absent `Option`, so the raw value decides.
    fn runs_here(file: &str, path: &Path) -> bool {
        let file: Value = serde_json::from_str(file).expect("vector form");
        match file.get("platform") {
            None => true,
            Some(Value::String(platform)) if platform == HOST_PLATFORM => true,
            Some(Value::String(platform)) if platform == "windows" || platform == "posix" => false,
            Some(other) => panic!("{}: unknown platform {other}", path.display()),
        }
    }

    /// The vector schemas that the shell reads into no generated type. The renderer and the service check them.
    /// The shell writes process, mutation, and trust replies and never reads them. It reads only the `requestId` of a response.
    /// The shell forwards the registration, trust, workspace, entries, history, reference, operation, sync review, sync, clone, branch, worktree, Git settings, and workbench results in `Response.result` and reads no field of them.
    /// The shell writes the settings result of the shell-only settings operations and never reads it.
    /// The same holds for the `chooseWorktreeFolder` and `chooseCloneParent` result.
    const NOT_READ: [&str; 66] = [
        "service-envelope",
        "open-recent-repository-result",
        "recent-repositories-result",
        "process-reply",
        "mutation-reply",
        "trust-reply",
        "renderer-envelope",
        "response",
        "registration-result",
        "read-trust-result",
        "approve-trust-result",
        "revoke-trust-result",
        "read-workspace-result",
        "read-entries-result",
        "open-history-result",
        "load-history-result",
        "read-history-rows-result",
        "search-history-result",
        "read-refs-result",
        "read-comparison-result",
        "operation-result",
        "review-sync-result",
        "sync-settings-result",
        "sync-result",
        "clone-result",
        // Feature 013 contract Δ7. The shell forwards these results and never reads them.
        "open-difftool-result",
        "open-file-result",
        "save-files-result",
        // Feature 004 contract Δ10.
        "read-branches-result",
        "read-worktrees-result",
        "read-git-settings-result",
        "review-workbench-result",
        "run-workbench-result",
        "choose-worktree-folder-result",
        "review-commit-result",
        // Feature 005 contract Δ10.
        "read-commit-changes-result",
        "read-commit-file-result",
        "read-blame-result",
        "read-ignore-file-result",
        "preview-ignore-result",
        "open-submodule-result",
        "reveal-path-result",
        "read-submodule-change-result",
        "read-submodule-work-result",
        // Feature 006 contract Δ10. The shell writes the `openLicenceLink` result and never reads it.
        "list-dictionaries-result",
        "dictionary-run-result",
        "remove-dictionary-result",
        "open-licence-link-result",
        // Feature 007 contracts/release.md §5. The shell writes the `openReleaseLink` result and never reads it.
        "open-release-link-result",
        // Feature 014 contract Δ10.
        "read-tree-result",
        "read-tree-file-result",
        // Feature 015 contract Δ1.
        "read-stashes-result",
        // Feature 018 contract Δ1 and Δ3. The shell writes the `saveTextFile` result and never reads it.
        "read-command-log-result",
        "save-text-file-result",
        // Feature 020 contract Δ4 to Δ7.
        "read-commit-identity-result",
        "read-earlier-messages-result",
        "read-commit-template-result",
        "read-fixup-target-result",
        // Feature 023 contract Δ1.
        "read-rebase-range-result",
        // Feature 022 contract Δ3.
        "list-remotes-result",
        // Feature 027 contract Δ3. The shell writes signals and never reads them.
        "signal",
        // Feature 019 contract Δ3 and Δ5.
        "resolve-revision-result",
        "find-history-row-result",
        // Feature 026 contract Δ1, Δ2.
        "search-files-result",
        "read-working-file-result",
        // Feature 016 contract Δ3.
        "read-compare-changes-result",
    ];

    /// The result of the shell code path for one vector. `None`: the shell reads no value of that schema.
    fn check(schema: &str, text: &str) -> Option<String> {
        let ok = |checked: Result<(), String>| {
            checked.map_or_else(|code| code, |()| "valid".to_string())
        };
        let text_of = |code: &dyn std::fmt::Display| code.to_string();
        let strict = |text: &str| decode_strict(text).ok_or(INVALID.to_string());
        let valid = |valid: bool| {
            if valid {
                Ok(())
            } else {
                Err(INVALID.to_string())
            }
        };
        Some(ok(match schema {
            "native-first-envelope" => strict(text).and_then(|value| {
                native_first(&value)
                    .map(drop)
                    .map_err(|code| text_of(&code))
            }),
            "mutation-request" => strict(text).and_then(|value| {
                mutation_request(&value)
                    .map(drop)
                    .map_err(|code| text_of(&code))
            }),
            "trust-request" => strict(text).and_then(|value| {
                trust_request(&value)
                    .map(drop)
                    .map_err(|code| text_of(&code))
            }),
            "trust-record" => strict(text).and_then(|value| valid(trust_record(&value))),
            "handshake" => strict(text)
                .and_then(|value| handshake(&value).map(drop).map_err(|code| text_of(&code))),
            "progress" => strict(text).and_then(|value| valid(progress(&value))),
            // Feature 027 contract Δ1: `renderer_message` reads the event through `event`.
            "event" => strict(text).and_then(|value| valid(event(&value))),
            "wsl-request" => strict(text)
                .and_then(|value| wsl_request(&value).map(drop).map_err(|code| text_of(&code))),
            // `ProcessRequests::dispatch` reads the `type` value, then its generated type (contract §6 "Channel frames").
            // Feature 003 contract Δ10: the `run`, `pageant`, `destinationFacts`, and `terminal` vectors check the generated type.
            // T030 and T031 add the handlers of the `clone` context and the new requests. T392 adds the `stop` vectors.
            // Feature 005 contract Δ15: `dispatch` has no `fileAppend` branch, so its vector gets no check here.
            // `process_requests::tests::a_file_append_frame_gets_invalid_request_and_writes_nothing` sends it through `dispatch`.
            // 001 T424: `indexPublish` reads only its generated type before the state checks.
            "process-request" => match strict(text) {
                Ok(value)
                    if matches!(
                        value["type"].as_str(),
                        Some(
                            "run"
                                | "stop"
                                | "pageant"
                                | "destinationFacts"
                                | "terminal"
                                | "shadow"
                                | "indexPublish"
                                | "networkFacts"
                        )
                    ) =>
                {
                    // Feature 008 contract Δ3 and Δ6: only the `checkout-index --temp` array takes a deadline above the cap.
                    let deadline = value["limits"]["deadlineMs"].as_u64();
                    let capped = deadline.is_none_or(|ms| {
                        ms <= crate::process_requests::REGISTERED_DEADLINE_MS
                            || value["arguments"] == json!(crate::process_requests::CHECKOUT_TEMP)
                    });
                    valid(typed::<process_request::ProcessRequest>(&value).is_some() && capped)
                }
                // Feature 008 contract Δ10: the field rules of `working_replace` and `temp_remove`.
                Ok(value) if value["type"] == "fileReplace" && value["target"] == "working" => {
                    typed(&value)
                        .ok_or(INVALID)
                        .and_then(|request| working_replace(&request))
                        .map_err(|code| text_of(&code))
                }
                Ok(value) if value["type"] == "keyFiles" => typed(&value)
                    .ok_or(INVALID)
                    .and_then(|request| key_files(&request))
                    .map_err(|code| text_of(&code)),
                Ok(value) if value["type"] == "tempRemove" => typed(&value)
                    .ok_or(INVALID)
                    .and_then(|request| temp_remove(&request))
                    .map_err(|code| text_of(&code)),
                // Feature 005 contract Δ6: the field rules of `file_delete::parse` and `file_replace::parse`.
                Ok(value) if value["type"] == "fileDelete" => typed(&value)
                    .ok_or(INVALID)
                    .and_then(|request| crate::file_delete::parse(&request).map(drop))
                    .map_err(|code| text_of(&code)),
                Ok(value) if value["type"] == "fileReplace" => typed(&value)
                    .ok_or(INVALID)
                    .and_then(|request| crate::file_replace::parse(&request).map(drop))
                    .map_err(|code| text_of(&code)),
                Ok(value) if value["type"] == "fileFacts" => typed(&value)
                    .ok_or(INVALID)
                    .and_then(|request| crate::file_facts::parse(&request).map(drop))
                    .map_err(|code| text_of(&code)),
                Ok(value) if value["type"] == "wslFiles" => typed(&value)
                    .ok_or(INVALID)
                    .and_then(|request| {
                        crate::file_facts::wsl_files_request(&value, &request).map(drop)
                    })
                    .map_err(|code| text_of(&code)),
                // Feature 004 contract Δ6: the field rules of `ProcessRequests::dispatch` for `reveal`.
                Ok(value) if value["type"] == "reveal" => typed::<process_request::Reveal>(&value)
                    .ok_or(INVALID)
                    .and_then(|request| path(&json!(request.path.as_str())).map(drop))
                    .map_err(|code| text_of(&code)),
                _ => return None,
            },
            // Feature 006 contract Δ1: the shell reads the chunk of a `succeeded` response. A refusal reaches the renderer unread.
            "read-dictionary-result" => match strict(text) {
                Ok(value) if value.get("reason").is_some() => return None,
                value => {
                    value.and_then(|value| valid(crate::ipc::dictionary_chunk(&value).is_some()))
                }
            },
            other if NOT_READ.contains(&other) => return None,
            other => panic!("unknown vector schema {other}"),
        }))
    }

    #[test]
    fn the_golden_vectors_give_their_expected_results_in_the_shell() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/vectors");
        println!("ORIGIN {}", root.display());
        let mut checked = 0;
        let mut wrong = Vec::new();
        for kind in ["valid", "invalid"] {
            for entry in std::fs::read_dir(root.join(kind)).expect("vector folder") {
                let path = entry.expect("entry").path();
                let text = std::fs::read_to_string(&path).expect("vector file");
                let vector: Vector = serde_json::from_str(&text).expect("vector form");
                assert_eq!(
                    vector.expected == "valid",
                    kind == "valid",
                    "{}",
                    path.display()
                );
                if !runs_here(&text, &path) {
                    continue;
                }
                let Some(result) = check(&vector.schema, &vector.text) else {
                    continue;
                };
                checked += 1;
                if result != vector.expected {
                    wrong.push(format!(
                        "{}: {result}, expected {}",
                        path.display(),
                        vector.expected
                    ));
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
        // Feature 004 T017 adds 25 vectors, and `fileAppend` and `reveal` add 3 (contract Δ10).
        // T057 replaces 5 `confirm` vectors with 8 version 2 vectors and adds 4 version 2 record vectors (contract Δ6).
        // The `unlisted` hooks item of plan D14 adds 2 `confirm` vectors.
        // WP23 adds 2 `confirm` vectors for the `repository` action (contract Δ6).
        // T094 adds 3 `native-first-envelope` vectors for `chooseWorktreeFolder` (contract Δ3).
        // Feature 006 T010 adds 11 `native-first-envelope` vectors and 2 `progress` vectors (contract Δ10).
        // T392 adds 2 `stop` vectors.
        // Feature 005 T002 adds 15 shell-read vectors. The batch 0 review adds the 5 `fileDelete`, 2 `shadow`, and 3 `ignorePreview` vectors.
        // T013 adds the 4 `fileReplace` vectors (valid present and absent, an over-bound size, and a relative path).
        // The WP3 review adds the `fileDelete` digest above 1 MiB.
        // T057 removes the 2 `fileAppend` vectors from this check and adds the 2 `started` vectors of the 004 ignore actions.
        // The batch 3 review adds the `progress` vector of the removed phase `ignore`.
        // Feature 004 T127 adds 2 `native-first-envelope` vectors for the `track` branch form (contract Δ3).
        // Feature 006 T061 adds the 5 `read-dictionary-result` chunk vectors, 2 of them new (contract Δ1).
        // Feature 007 T011 adds the 2 `handshake` vectors of a `signing` key and a `release` channel.
        // Feature 007 T013 adds 3 `native-first-envelope` vectors for `openReleaseLink` (contracts/release.md §5).
        // Feature 008 T006 adds 4 `mutation-request`, 4 `progress`, 9 `fileReplace`, 2 `tempRemove`, and 2 `fileFacts` vectors (contract Δ10).
        // WP4 adds the 2 `run` vectors of the size rule. The batch 1 gaps add 4 `fileReplace` and 1 `tempRemove` request vectors.
        // Feature 004 T159 adds the 2 `confirmRun` vectors of the 1,024-path bound (contract Δ12 "Submodule bound").
        // Feature 010 T003 adds 5 `mutation-request` and 8 `progress` vectors (contract Δ10).
        // Feature 005 T115 adds the 2 `run` vectors of the `script` value `submoduleWork` (contract Δ10).
        // 001 T424 adds the 3 `indexPublish` request vectors (contract §6 "Index publication").
        // Feature 013 T015 adds 2 `native-first-envelope`, 1 `mutation-request`, and 1 `run` vector (contract Δ8).
        // Feature 015 T022 adds 1 `mutation-request` and 2 `progress` vectors (contract Δ1, Δ2).
        // Feature 018 T018 adds 2 `native-first-envelope` vectors for `saveTextFile` (contract Δ3).
        // Feature 025 T047 adds 4 `confirmRun` vectors of the `action` field (contract Δ4).
        // Feature 022 T013 adds 5 `keyFiles` request vectors (contract Δ5).
        // Feature 027 T011 adds 4 `native-first-envelope`, 3 `mutation-request`, 2 `networkFacts`, and 5 `event` vectors (contract Δ1 to Δ4).
        // Feature 017 T009 and T029 add 2 `mutation-request` and 2 `progress` vectors (contract Δ1, Δ2, plan.md D5).
        // Feature 027 G7 and G8 add 3 `event` vectors of the list `failures` and 4 of the list `skipped` (user decisions 2026-12-14).
        // A `skipped` entry with a helper `value` and a refused `value: null` add 2 `event` vectors (orchestrator default 2026-12-14).
        // Feature 018 T011 adds 3 vectors of the terminal and the tool settings (contract Δ2, Δ3).
        // Feature 003 T102 adds 2 `native-first-envelope` vectors for `chooseCloneParent` (contract Δ3).
        // Feature 018 T031 adds 2 `native-first-envelope` vectors for `setFonts` (contract Δ3).
        // Feature 026 T022 and T024 add 1 `run` vector of the `script` value `grepProbe` and 2 `fileFacts` vectors of the field `large` (contract Δ2, Δ3).
        // Feature 026 T040 adds 2 `fileFacts` vectors of the Linux names of a `large` request (contract Δ2).
        assert_eq!(
            checked,
            if cfg!(windows) { 343 } else { 338 },
            "shell-read vectors"
        );
    }

    /// Each reply builder of `reply` against the wire form of its variant: a golden vector where one exists, else the contract §6 or §7 form.
    #[test]
    fn each_reply_builder_gives_the_wire_form_of_its_variant() {
        use process_reply::{
            ActivityState, ExitDeadline, FileFactErrorCode, FileFactLinkTag,
            FileFactsReplyFactsItem as Fact, IdentityRefusedReason, OutputStream,
            RegisterResultResult, WslExit, WslFilesResultsResultsItem as WslFile,
        };
        use trust_reply::ConfirmRunReplyResult;

        use crate::network::{CostType, Facts};

        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/vectors/valid");
        println!("ORIGIN {}", root.display());
        let vector = |name: &str| -> Value {
            let path = root.join(name);
            let text = std::fs::read_to_string(&path).expect("vector file");
            let vector: Vector = serde_json::from_str(&text).expect("vector form");
            serde_json::from_str(&vector.text).expect("vector text")
        };
        let call = "0f0f0f0f-0000-4000-8000-000000000001";
        let other = "0f0f0f0f-0000-4000-8000-000000000002";
        let deadline = |kind: &str| json!({ "type": kind, "callId": call, "deadline": "deadline" });
        let windows = PhysicalIdentity::Windows(Identity {
            volume_serial: 0xab,
            file_id: [0x11; 16],
        });
        let wsl = PhysicalIdentity::Wsl(WslIdentity {
            guid: "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}".to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "43750".to_string(),
        });
        let record = json!({
            "policyVersion": 2,
            "commonDirectory": "C:\\repo\\.git",
            "commonIdentity": windows.reply(),
            "worktreeRoot": "C:\\repo",
            "adminDirectory": "C:\\repo\\.git",
            "worktreeIdentity": [windows.reply(), windows.reply()],
            "gitSelectedPath": "C:\\Git\\cmd\\git.exe",
            "approvedAt": "2026-10-07T10:00:00Z",
        });
        assert!(trust_record(&record), "{record}");
        let facts = vec![
            Fact::File {
                attributes: None,
                creation_time: None,
                dacl: None,
                exact_name: None,
                gid: None,
                group: None,
                links: None,
                mode: None,
                owner: None,
                uid: None,
                xattr: None,
                own: None,
                bound: None,
                bytes: None,
                digest: Some(reply::digest(&"a".repeat(64))),
                executable: None,
                last_write: reply::last_write(133_700_000_000_000_000),
                owner_execute: None,
                size: 12,
            },
            Fact::Directory { executable: None },
            reply::link_fact(
                1,
                Some((
                    FileFactLinkTag::Symlink,
                    "../../scripts/h.sh".try_into().expect("link text"),
                    true,
                )),
            ),
            Fact::Absent,
            Fact::Other,
            reply::error_fact(1, FileFactErrorCode::AccessDenied),
        ];
        // Feature 027: the `networkFacts` vectors use this call ID.
        let network_call = "0f0f0f0f-0000-4000-8000-000000000003";
        let offline = Facts::Result {
            profile: false,
            cost_type: CostType::Unknown,
            roaming: false,
            over_data_limit: false,
            background_restricted: false,
            visible: true,
            minimized: false,
        };
        let cases = [
            (
                reply::output(call, OutputStream::Stderr, "YWJj"),
                json!({ "type": "output", "callId": call, "stream": "stderr", "data": "YWJj" }),
            ),
            (
                reply::input_written(call),
                json!({ "type": "inputWritten", "callId": call }),
            ),
            (
                reply::exit(
                    "0f0f0f0f-0000-4000-8000-000000000003",
                    Some(4_294_967_295),
                    Some(0),
                    None,
                ),
                vector("process-exit-largest-code.json"),
            ),
            (
                reply::exit(call, None, Some(2), Some(ExitDeadline::Deadline)),
                json!({ "type": "exit", "callId": call, "exitCode": null, "activeDescendants": 2, "deadline": "deadline" }),
            ),
            (
                reply::exit(call, None, Some(0), Some(ExitDeadline::Inactivity)),
                json!({ "type": "exit", "callId": call, "exitCode": null, "activeDescendants": 0, "deadline": "inactivity" }),
            ),
            (
                reply::exit(call, Some(0), None, None),
                json!({ "type": "exit", "callId": call, "exitCode": 0, "activeDescendants": null }),
            ),
            (
                reply::activity(call, ActivityState::Stalled),
                json!({ "type": "activity", "callId": call, "state": "stalled" }),
            ),
            (
                reply::activity(call, ActivityState::Active),
                json!({ "type": "activity", "callId": call, "state": "active" }),
            ),
            (
                reply::refused(call, Code::GitChanged),
                json!({ "type": "refused", "callId": call, "code": "GIT_CHANGED" }),
            ),
            (
                reply::identity(
                    call,
                    vec![
                        reply::identity_of(&windows),
                        reply::identity_of(&wsl),
                        reply::identity_refused(Some(IdentityRefusedReason::NoFsUuid)),
                        reply::identity_refused(None),
                    ],
                ),
                json!({ "type": "identity", "callId": call, "identities": [
                    { "volumeSerial": "00000000000000ab", "fileId": "11".repeat(16) },
                    { "distroGuid": "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}", "fileSystemId": "fedc9aa3bd65bc57", "inode": "43750" },
                    { "code": "UNSUPPORTED_REPOSITORY", "reason": "no-fs-uuid" },
                    { "code": "UNSUPPORTED_REPOSITORY" },
                ] }),
            ),
            (
                reply::identity_deadline(call),
                vector("identity-reply-deadline.json"),
            ),
            (
                reply::lingering_count(call, 3),
                json!({ "type": "lingeringCount", "callId": call, "count": 3 }),
            ),
            (
                reply::lingering_count_deadline(call),
                vector("lingering-count-reply-deadline.json"),
            ),
            (
                reply::index_publish(call, crate::file_replace::ReplaceResult::Replaced),
                vector("process-reply-index-publish-published.json"),
            ),
            (
                reply::index_publish(call, crate::file_replace::ReplaceResult::Stale),
                vector("process-reply-index-publish-not-owned.json"),
            ),
            (
                reply::index_publish(call, crate::file_replace::ReplaceResult::NotRegular),
                vector("process-reply-index-publish-not-owned.json"),
            ),
            (
                reply::index_publish(
                    call,
                    crate::file_replace::ReplaceResult::Error(
                        process_reply::FileReplaceErrorCode::SharingViolation,
                    ),
                ),
                vector("process-reply-index-publish-error.json"),
            ),
            (
                reply::index_publish(call, crate::file_replace::ReplaceResult::Stopped),
                json!({ "type": "indexPublish", "callId": call, "result": "error", "code": "other-error" }),
            ),
            (
                reply::index_publish_deadline(call),
                vector("process-reply-index-publish-deadline.json"),
            ),
            (
                reply::register(call, RegisterResultResult::Approved),
                json!({ "type": "register", "callId": call, "result": "approved" }),
            ),
            (
                reply::register(call, RegisterResultResult::Declined),
                json!({ "type": "register", "callId": call, "result": "declined" }),
            ),
            (
                reply::register_another(call, other, "C:\\Git\\bin\\git.exe"),
                json!({ "type": "register", "callId": call, "result": "another", "bootstrapId": other, "executablePath": "C:\\Git\\bin\\git.exe" }),
            ),
            (
                reply::register_deadline(call),
                vector("register-reply-deadline.json"),
            ),
            (
                reply::resolve_git(call, other),
                json!({ "type": "resolveGit", "callId": call, "bootstrapId": other }),
            ),
            (
                reply::resolve_git_deadline(call),
                vector("resolve-git-reply-deadline.json"),
            ),
            (
                reply::file_facts(call, facts, None),
                vector("file-facts-reply.json"),
            ),
            (
                reply::file_facts(
                    "0f0f0f0f-0000-4000-8000-000000000001",
                    vec![Fact::Absent],
                    Some(process_reply::WslIndexResult::Index {
                        index: reply::index_digest(104, &"a".repeat(64)),
                        shared_index: Some(process_reply::WslIndexPart::Bound),
                    }),
                ),
                vector("file-facts-reply-index.json"),
            ),
            (
                reply::wsl_files(
                    call,
                    vec![
                        reply::wsl_file(3, false, Ok(&"a".repeat(64))),
                        reply::wsl_file(1_048_577, true, Err("COMPARED_RAW_VERSION_BYTES")),
                        reply::wsl_link(1, Some(&[0xff])),
                        reply::wsl_link(1, None),
                        WslFile::Directory,
                        WslFile::Absent,
                        WslFile::Other,
                        reply::wsl_error(2, "access-denied"),
                    ],
                ),
                vector("wsl-files-reply.json"),
            ),
            (
                reply::wsl_files(
                    call,
                    vec![
                        WslFile::Index {
                            index: reply::index_digest(104, &"a".repeat(64)),
                            shared_index: Some(process_reply::WslIndexPart::Absent),
                        },
                        reply::wsl_object(
                            12,
                            &"a".repeat(64),
                            Some(&"b".repeat(40)),
                            WslExit::ExitCode(0),
                            WslExit::ExitCode(0),
                        ),
                        reply::wsl_blob(
                            1,
                            &"a".repeat(64),
                            true,
                            WslExit::Signal(std::num::NonZeroU64::new(13).expect("13")),
                            WslExit::ExitCode(0),
                        ),
                        reply::wsl_lock(2112, 57001),
                        WslFile::Locked,
                        reply::wsl_candidate(
                            (104, "a".repeat(64), 1_791_410_531),
                            (104, "a".repeat(64), 1_791_410_531),
                        ),
                        WslFile::Bound,
                        reply::wsl_published(104, &"a".repeat(64)),
                        WslFile::Mismatch,
                        WslFile::NotOwned,
                        WslFile::Removed,
                    ],
                ),
                vector("wsl-files-reply-modes.json"),
            ),
            (
                reply::wsl_files_deadline(call),
                vector("wsl-files-reply-deadline.json"),
            ),
            (
                reply::file_facts_deadline(call),
                vector("file-facts-reply-deadline.json"),
            ),
            (
                reply::wsl_distros_path(call, "C:\\repo"),
                json!({ "type": "wslDistros", "callId": call, "path": "C:\\repo" }),
            ),
            (
                reply::wsl_distros_facts(
                    call,
                    "\\\\wsl.localhost\\Ubuntu\\r",
                    "C:\\Windows\\system32\\wsl.exe",
                    &["Ubuntu".to_string()],
                    &[],
                    vec![reply::wsl_distros_key(
                        "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}",
                        "Ubuntu",
                        2,
                    )],
                    vec![reply::wsl_distros_saved(
                        "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}",
                        "Ubuntu",
                        "/usr/bin/git",
                        "2.55.0",
                        "fedc9aa3bd65bc57:43750:4066232:1751487822",
                    )],
                ),
                json!({
                    "type": "wslDistros", "callId": call, "path": "\\\\wsl.localhost\\Ubuntu\\r",
                    "wslExecutable": "C:\\Windows\\system32\\wsl.exe", "listed": ["Ubuntu"], "running": [],
                    "keys": [{ "guid": "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}", "name": "Ubuntu", "version": 2 }],
                    "saved": [{ "guid": "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}", "distro": "Ubuntu", "git": "/usr/bin/git", "version": "2.55.0", "gitIdentity": "fedc9aa3bd65bc57:43750:4066232:1751487822" }],
                }),
            ),
            (
                reply::wsl_distros_unavailable(call, "\\\\wsl$\\Ubuntu\\r"),
                json!({ "type": "wslDistros", "callId": call, "path": "\\\\wsl$\\Ubuntu\\r", "code": "WSL_UNAVAILABLE", "reason": "wsl-missing" }),
            ),
            (
                reply::started_marker(call, other),
                json!({ "type": "started", "callId": call, "markerId": other }),
            ),
            (
                reply::started_busy(call, None),
                json!({ "type": "started", "callId": call, "busy": true }),
            ),
            (
                reply::started_busy(
                    "0f0f0f0f-0000-4000-8000-000000000003",
                    Some(mutation_reply::StartedBusyReason::Yield),
                ),
                vector("background-started-reply-busy-yield.json"),
            ),
            (
                reply::yield_signal("0f0f0f0f-0000-4000-8000-000000000004"),
                vector("background-signal-yield.json"),
            ),
            (
                reply::background_settings(true, 15, "all", "plink"),
                json!({ "type": "backgroundSettings", "enabled": true, "minutes": 15, "remotes": "all", "sshClient": "plink" }),
            ),
            (
                reply::network_facts(network_call, offline),
                vector("background-network-facts-reply.json"),
            ),
            (
                reply::network_facts(network_call, Facts::Unsupported),
                vector("background-network-facts-reply-unsupported.json"),
            ),
            (
                reply::network_facts(network_call, Facts::Failed),
                vector("background-network-facts-reply-failed.json"),
            ),
            (
                reply::window_shown(),
                vector("background-signal-window-shown.json"),
            ),
            (
                reply::started_failure(
                    call,
                    mutation_reply::StartedFailureFailure::DiskFull,
                    "C:\\data\\recovery",
                ),
                json!({ "type": "started", "callId": call, "failure": "disk-full", "folder": "C:\\data\\recovery" }),
            ),
            (
                reply::started_deadline(call),
                vector("started-reply-deadline.json"),
            ),
            (
                reply::mutation_refused(call, mutation_reply::RefusedCode::InvalidRequest),
                json!({ "type": "refused", "callId": call, "code": "INVALID_REQUEST" }),
            ),
            (
                reply::confirm_declined(call),
                json!({ "type": "confirm", "callId": call, "result": "declined" }),
            ),
            (
                reply::confirm_session(call),
                json!({ "type": "confirm", "callId": call, "result": "approved", "stored": false }),
            ),
            (
                reply::confirm_stored(call, &record),
                json!({ "type": "confirm", "callId": call, "result": "approved", "stored": true, "record": record }),
            ),
            (
                reply::confirm_run(call, ConfirmRunReplyResult::Declined),
                json!({ "type": "confirmRun", "callId": call, "result": "declined" }),
            ),
            (
                reply::revoke(call, 4),
                json!({ "type": "revoke", "callId": call, "endedProcesses": 4 }),
            ),
            (
                reply::revoke_deadline(call),
                vector("revoke-reply-deadline.json"),
            ),
            (
                reply::trust_refused(call, trust_reply::RefusedCode::ProcessOwnershipFailed),
                json!({ "type": "refused", "callId": call, "code": "PROCESS_OWNERSHIP_FAILED" }),
            ),
        ];
        // `reply::output` builds its form by hand, so the generated `Output` type checks it here.
        for data in ["YWJj", "YQ==", "YWI="] {
            let built = reply::output(call, OutputStream::Stdout, data);
            assert!(typed::<process_reply::Output>(&built).is_some(), "{built}");
        }
        // Feature 027: `reply::background_settings` builds its form by hand, so the generated signal type checks it here.
        for (enabled, minutes, remotes, client) in
            [(false, 5, "default", "git"), (true, 1_440, "all", "plink")]
        {
            let built = reply::background_settings(enabled, minutes, remotes, client);
            assert!(typed::<signal::ShellSignal>(&built).is_some(), "{built}");
        }
        let built = reply::yield_signal(call);
        assert!(typed::<signal::ShellSignal>(&built).is_some(), "{built}");
        let built = reply::window_shown();
        assert!(typed::<signal::ShellSignal>(&built).is_some(), "{built}");
        // Feature 027 contract Δ3: each `networkFacts` reply reads through the generated reply group.
        let metered = Facts::Result {
            profile: true,
            cost_type: CostType::Fixed,
            roaming: true,
            over_data_limit: true,
            background_restricted: true,
            visible: false,
            minimized: true,
        };
        for facts in [offline, metered, Facts::Unsupported, Facts::Failed] {
            let built = reply::network_facts(call, facts);
            assert!(
                typed::<process_reply::NetworkFactsGroup>(&built).is_some(),
                "{built}"
            );
        }
        // Feature 018 contract Δ2: each `openTerminal` and `openFolder` reply equals its vector.
        {
            use crate::folder_open::Opened;
            use crate::terminal::Outcome;
            let git = std::path::PathBuf::from("C:\\Program Files\\Git\\git-bash.exe");
            for (outcome, name) in [
                (Outcome::Started, "started"),
                (
                    Outcome::ProgramMissing {
                        program: "wt.exe",
                        searched: None,
                    },
                    "program-missing",
                ),
                (
                    Outcome::ProgramMissing {
                        program: "git-bash.exe",
                        searched: Some(git),
                    },
                    "program-missing-file",
                ),
                (Outcome::FolderRefused { program: "wt.exe" }, "refused"),
                (
                    Outcome::StartFailed {
                        program: "pwsh.exe",
                        code: 5,
                    },
                    "start-failed",
                ),
            ] {
                let expected = vector(&format!("tools-reply-open-terminal-{name}.json"));
                assert_eq!(reply::open_terminal(call, &outcome), expected);
            }
            for (opened, name) in [
                (Opened::FolderMissing, "missing"),
                (Opened::FolderRefused, "refused"),
                (Opened::Failed(5), "start-failed"),
            ] {
                let expected = vector(&format!("tools-reply-open-folder-{name}.json"));
                assert_eq!(reply::open_folder(call, &opened), expected);
            }
        }
        assert_eq!(deadline("identity"), vector("identity-reply-deadline.json"));
        for (built, expected) in cases {
            assert!(
                same_shape(&expected, &built) && built == expected,
                "{built} != {expected}"
            );
        }
    }

    #[test]
    fn a_reply_group_reads_through_its_generated_type() {
        let deadline = json!({ "type": "identity", "callId": "0f0f0f0f-0000-4000-8000-000000000001", "deadline": "deadline" });
        assert!(typed::<process_reply::IdentityGroup>(&deadline).is_some());
        // Feature 003 contract Δ6: the `pageant` reply `git`. T030 builds it and checks the builder against this vector.
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/vectors/valid/process-reply-pageant-git.json");
        let vector: Vector =
            serde_json::from_str(&std::fs::read_to_string(path).expect("vector file"))
                .expect("vector form");
        let git: Value = serde_json::from_str(&vector.text).expect("vector text");
        assert!(
            typed::<process_reply::ProcessReply>(&git).is_some(),
            "{git}"
        );
        let mut other = git.clone();
        other["result"] = json!("plink");
        assert!(typed::<process_reply::ProcessReply>(&other).is_none());
    }

    /// Feature 003 contract Δ2, Δ3, and Δ6: the rules that the JSON Schema files cannot hold (001 §1).
    #[test]
    fn the_feature_003_rules_outside_json_schema_are_checked_in_rust() {
        let envelope = |operation: &str, payload: Value| json!({ "version": 1, "sessionId": "0f0f0f0f-0000-4000-8000-0000000000aa", "requestId": "0f0f0f0f-0000-4000-8000-000000000001", "operation": operation, "payload": payload });
        let fits =
            |operation: &str, payload: Value| native_first(&envelope(operation, payload)).is_ok();

        // `clone`: 1 to 4,096 UTF-8 bytes, no control character (Unicode category Cc), and a channel path.
        let url = |bytes: usize| {
            let head = "https://example.test/";
            let wide = (bytes - head.len()) / 2;
            format!(
                "{head}{}{}",
                "\u{e9}".repeat(wide),
                "a".repeat(bytes - head.len() - 2 * wide)
            )
        };
        assert_eq!(url(4096).len(), 4096);
        assert!(
            url(4097).chars().count() < 4096,
            "within the character count of typify"
        );
        let clone = |url: &str, destination: &str| json!({ "url": url, "destination": destination, "keyFile": "picked" });
        assert!(fits("clone", clone(&url(4096), "//host/src/tool")));
        for (name, payload) in [
            ("4,097 bytes", clone(&url(4097), "//host/src/tool")),
            ("empty", clone("", "//host/src/tool")),
            ("LF", clone("https://example.test/a\nb", "//host/src/tool")),
            (
                "DEL",
                clone("https://example.test/a\u{7f}", "//host/src/tool"),
            ),
            (
                "NEL",
                clone("https://example.test/a\u{85}", "//host/src/tool"),
            ),
            (
                "a relative destination",
                clone("https://example.test/a", "src\\tool"),
            ),
        ] {
            assert!(!fits("clone", payload), "{name}");
        }

        // `chooseSyncPath` and `clearSyncPath`: `worktreeKey` and `remote` exactly when `target` is `remoteKey`.
        let key = "a".repeat(64);
        for operation in ["chooseSyncPath", "clearSyncPath"] {
            for payload in [
                json!({ "target": "plink" }),
                json!({ "target": "cloneFolder" }),
                json!({ "target": "remoteKey", "worktreeKey": key, "remote": "origin" }),
            ] {
                assert!(fits(operation, payload.clone()), "{operation} {payload}");
            }
            for payload in [
                json!({ "target": "remoteKey" }),
                json!({ "target": "remoteKey", "worktreeKey": key }),
                json!({ "target": "remoteKey", "remote": "origin" }),
                json!({ "target": "plink", "worktreeKey": key }),
                json!({ "target": "cloneFolder", "remote": "origin" }),
                json!({ "target": "plink", "worktreeKey": key, "remote": "origin" }),
            ] {
                assert!(!fits(operation, payload.clone()), "{operation} {payload}");
            }
        }

        // A progress event of a sync phase holds no counter other than `percent`, `remoteIndex`, and `remoteCount`.
        let event = |phase: &str, counters: Value| json!({ "requestId": "0f0f0f0f-0000-4000-8000-000000000001", "operationId": "0f0f0f0f-0000-4000-8000-000000000004", "state": "running", "phase": phase, "counters": counters, "stalled": false });
        for phase in [
            "sync-fetch",
            "sync-merge",
            "sync-rebase",
            "sync-push",
            "sync-continue",
            "clone",
            "pageant",
            // Feature 010 contract Δ2.
            "sync-cherry-pick",
            "sync-revert",
        ] {
            assert!(progress(&event(phase, json!({}))), "{phase}");
            assert!(
                progress(&event(
                    phase,
                    json!({ "percent": 40, "remoteIndex": 1, "remoteCount": 2 })
                )),
                "{phase}"
            );
            for other in ["objects", "index", "Percent"] {
                assert!(
                    !progress(&event(phase, json!({ other: 1 }))),
                    "{phase} {other}"
                );
            }
        }
        assert!(progress(&event("history-load", json!({ "objects": 1 }))));

        // `direction` `resolve` only with kind `applyFile`. `action` only and always with kind `sync`.
        let started = |fields: Value| {
            let mut frame = json!({ "type": "started", "callId": "0f0f0f0f-0000-4000-8000-000000000003", "operationId": "0f0f0f0f-0000-4000-8000-000000000004", "repositoryId": "0f0f0f0f-0000-4000-8000-000000000005", "worktreeRoot": "//host/repo", "commonDirectory": "//host/repo/.git" });
            frame
                .as_object_mut()
                .expect("object")
                .extend(fields.as_object().expect("fields").clone());
            mutation_request(&frame).is_ok()
        };
        for action in [
            "fetch",
            "fetch-all",
            "pull",
            "integrate",
            "push",
            "force-push",
            "abort",
            "continue",
            "skip",
            // Feature 011 contract Δ6.
            "delete-remote-branch",
            // Feature 022 contract Δ1.
            "prune-check",
            // Feature 017 contract Δ2.
            "push-tag",
            "delete-remote-tag",
        ] {
            assert!(
                started(json!({ "kind": "sync", "action": action })),
                "{action}"
            );
            assert!(
                !started(json!({ "kind": "sync", "action": action, "direction": "stage" })),
                "{action}"
            );
            assert!(
                !started(json!({ "kind": "commit", "action": action })),
                "{action}"
            );
            assert!(
                !started(json!({ "kind": "applyFile", "direction": "resolve", "action": action })),
                "{action}"
            );
        }
        assert!(started(
            json!({ "kind": "applyFile", "direction": "resolve" })
        ));
        for fields in [
            json!({ "kind": "sync" }),
            json!({ "kind": "sync", "direction": "resolve" }),
            json!({ "kind": "applyHunk", "direction": "resolve" }),
            json!({ "kind": "updateSubmodules", "direction": "resolve" }),
            json!({ "kind": "updateSubmodules", "action": "fetch" }),
        ] {
            assert!(!started(fields.clone()), "{fields}");
        }
    }

    /// Feature 004 contract Δ1, Δ2, and Δ6: the rules that the JSON Schema files cannot hold (001 §1).
    #[test]
    fn the_feature_004_rules_outside_json_schema_are_checked_in_rust() {
        let envelope = |operation: &str, payload: Value| json!({ "version": 1, "sessionId": "0f0f0f0f-0000-4000-8000-0000000000aa", "requestId": "0f0f0f0f-0000-4000-8000-000000000001", "operation": operation, "repositoryId": "0f0f0f0f-0000-4000-8000-000000000005", "repositoryGeneration": 3, "payload": payload });
        let oid = "0123456789abcdef0123456789abcdef01234567";
        let add = |branch: Value, path: &str| {
            native_first(&envelope(
                "reviewWorkbench",
                json!({ "action": "worktree-add", "branch": branch, "path": path }),
            ))
            .is_ok()
        };
        // The `worktree-add` path takes the path rule, a new branch 1 to 255 UTF-8 bytes, and an existing branch a name under `refs/heads/`.
        assert!(add(
            json!({ "existing": "refs/heads/topic" }),
            "C:\\src\\wt"
        ));
        assert!(add(
            json!({ "existing": "refs/heads/a/b" }),
            "//host/src/wt"
        ));
        assert!(add(
            json!({ "new": "a".repeat(255), "start": oid }),
            "C:\\src\\wt"
        ));
        assert!(add(
            json!({ "new": "\u{e9}".repeat(127), "start": oid }),
            "C:\\src\\wt"
        ));
        for (name, branch, path) in [
            (
                "a relative path",
                json!({ "existing": "refs/heads/topic" }),
                "src\\wt",
            ),
            (
                "a device path",
                json!({ "existing": "refs/heads/topic" }),
                "\\\\.\\pipe\\x",
            ),
            (
                "an empty path",
                json!({ "existing": "refs/heads/topic" }),
                "",
            ),
            (
                "256 bytes",
                json!({ "new": "\u{e9}".repeat(128), "start": oid }),
                "C:\\src\\wt",
            ),
            (
                "an empty name",
                json!({ "new": "", "start": oid }),
                "C:\\src\\wt",
            ),
            (
                "a tag",
                json!({ "existing": "refs/tags/v1" }),
                "C:\\src\\wt",
            ),
            (
                "the prefix alone",
                json!({ "existing": "refs/heads/" }),
                "C:\\src\\wt",
            ),
            (
                "a short name",
                json!({ "existing": "topic" }),
                "C:\\src\\wt",
            ),
        ] {
            assert!(!add(branch, path), "{name}");
        }
        // typify drops the `action` const of the native-first review.
        let other = envelope(
            "reviewWorkbench",
            json!({ "action": "worktree-remove", "branch": { "existing": "refs/heads/topic" }, "path": "C:\\src\\wt" }),
        );
        assert_eq!(native_first(&other).map(drop), Err("INVALID_REQUEST"));

        // Each feature 004 phase carries only its own counters.
        let event = |phase: &str, counters: Value| json!({ "requestId": "0f0f0f0f-0000-4000-8000-000000000001", "operationId": "0f0f0f0f-0000-4000-8000-000000000004", "state": "running", "phase": phase, "counters": counters, "stalled": false });
        let bare = [
            "switch-stash",
            "switch-checkout",
            "switch-reapply",
            "switch-drop",
            "branch",
            "merge",
            "rebase",
            "resolve",
            "mergetool",
            "worktree",
            // Feature 010 contract Δ2.
            "reset",
            "tag",
            "cherry-pick",
            "revert-commit",
            // Feature 011 contract Δ2.
            "sync-delete-local",
            // Feature 015 contract Δ2.
            "stash-push",
            "stash-apply",
            "stash-drop",
            // Feature 024 contract Δ3.
            "bisect",
        ];
        for phase in bare {
            assert!(progress(&event(phase, json!({}))), "{phase}");
            for counter in ["percent", "fileIndex", "keyIndex", "objects"] {
                assert!(
                    !progress(&event(phase, json!({ counter: 1 }))),
                    "{phase} {counter}"
                );
            }
        }
        for (phase, own, foreign) in [
            ("stage-files", ["fileIndex", "fileCount"], "keyIndex"),
            ("config", ["keyIndex", "keyCount"], "fileIndex"),
            // Feature 025 contract Δ4.
            ("integrate", ["step", "stepCount"], "fileIndex"),
            // Feature 017 plan.md D5 G34a.
            (
                "delete-merged-branches",
                ["branchIndex", "branchCount"],
                "fileIndex",
            ),
        ] {
            assert!(progress(&event(phase, json!({}))), "{phase}");
            assert!(
                progress(&event(phase, json!({ own[0]: 1, own[1]: 2 }))),
                "{phase}"
            );
            for counter in [foreign, "percent", "objects"] {
                assert!(
                    !progress(&event(phase, json!({ counter: 1 }))),
                    "{phase} {counter}"
                );
            }
        }

        // Kind `workbench` carries one workbench action, and kind `applyFiles` carries `stage` or `unstage`.
        let started = |fields: Value| {
            let mut frame = json!({ "type": "started", "callId": "0f0f0f0f-0000-4000-8000-000000000003", "operationId": "0f0f0f0f-0000-4000-8000-000000000004", "repositoryId": "0f0f0f0f-0000-4000-8000-000000000005", "worktreeRoot": "//host/repo", "commonDirectory": "//host/repo/.git" });
            frame
                .as_object_mut()
                .expect("object")
                .extend(fields.as_object().expect("fields").clone());
            mutation_request(&frame).is_ok()
        };
        for action in [
            "switch",
            "create-branch",
            "rename-branch",
            "delete-branch",
            "merge",
            "rebase",
            "choose-ours",
            "choose-theirs",
            "mergetool",
            "worktree-add",
            "worktree-remove",
            "worktree-prune",
            "config-save",
            // Feature 010 contract Δ1.
            "reset",
            "create-tag",
            "cherry-pick",
            "revert-commit",
            // Feature 015 contract Δ1.
            "stash-push",
            "stash-apply",
            "stash-pop",
            "stash-drop",
            "stash-branch",
            // Feature 024 contract Δ3.
            "bisect-start",
            "bisect-mark",
            "bisect-next",
            "bisect-stop",
            // Feature 025 contract Δ1.
            "submodule-add",
            "submodule-sync",
            "submodule-init",
            "submodule-remove",
            "submodule-leftovers",
            // Feature 022 contract Δ1.
            "remote-change",
            "remote-prune",
            // Feature 017 contract Δ1.
            "delete-tag",
            "delete-merged-branches",
            "set-upstream",
            "unset-upstream",
        ] {
            assert!(
                started(json!({ "kind": "workbench", "action": action })),
                "{action}"
            );
            assert!(
                !started(json!({ "kind": "sync", "action": action })),
                "{action}"
            );
            assert!(
                !started(json!({ "kind": "applyFiles", "direction": "stage", "action": action })),
                "{action}"
            );
        }
        for direction in ["stage", "unstage"] {
            assert!(started(
                json!({ "kind": "applyFiles", "direction": direction })
            ));
        }
        for fields in [
            json!({ "kind": "workbench" }),
            json!({ "kind": "workbench", "action": "fetch" }),
            json!({ "kind": "workbench", "action": "switch", "direction": "stage" }),
            json!({ "kind": "applyFiles" }),
            json!({ "kind": "applyFiles", "direction": "resolve" }),
            // Feature 005 contract Δ2: the 004 ignore actions go.
            json!({ "kind": "workbench", "action": "ignore-gitignore" }),
            json!({ "kind": "workbench", "action": "ignore-exclude" }),
        ] {
            assert!(!started(fields.clone()), "{fields}");
        }
    }

    /// Feature 004 contract Δ6: the `reveal` reply in its wire form. Feature 005 contract Δ15: the `fileAppend` reply goes.
    #[test]
    fn the_reveal_reply_has_its_wire_form_and_no_file_append_reply_parses() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/vectors");
        let vector = |name: &str| -> Value {
            let text = std::fs::read_to_string(root.join(name)).expect("vector file");
            let vector: Vector = serde_json::from_str(&text).expect("vector form");
            serde_json::from_str(&vector.text).expect("vector text")
        };
        let call = "0f0f0f0f-0000-4000-8000-000000000001";
        let built = reply::reveal(call);
        assert_eq!(built, vector("valid/process-reply-reveal.json"));
        assert!(
            typed::<process_reply::ProcessReply>(&built).is_some(),
            "{built}"
        );
        let appended = vector("invalid/process-reply-file-append.json");
        assert!(
            typed::<process_reply::ProcessReply>(&appended).is_none(),
            "{appended}"
        );
    }

    /// Feature 004 contract Δ6: the `destinationFacts` reply to the `worktreeAdd` form carries `path`, and the clone reply none.
    #[test]
    fn the_worktree_add_destination_facts_reply_carries_its_path() {
        use crate::process_requests::Destination;
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/vectors/valid");
        let text =
            std::fs::read_to_string(root.join("process-reply-destination-facts-worktree-add.json"))
                .expect("vector file");
        let vector: Vector = serde_json::from_str(&text).expect("vector form");
        let expected: Value = serde_json::from_str(&vector.text).expect("vector text");
        let call = "0f0f0f0f-0000-4000-8000-000000000001";
        let built = reply::destination_facts(call, Destination::Absent, Some("/home/u/repo-wt"));
        assert_eq!(built, expected);
        let error = reply::destination_facts(call, Destination::Error("io-error"), Some("C:\\wt"));
        assert_eq!(
            error,
            json!({ "type": "destinationFacts", "callId": call, "result": "error", "code": "io-error", "path": "C:\\wt" })
        );
        let clone = reply::destination_facts(call, Destination::Empty, None);
        assert_eq!(
            clone,
            json!({ "type": "destinationFacts", "callId": call, "result": "empty" })
        );
        for built in [built, error, clone] {
            assert!(
                typed::<process_reply::ProcessReply>(&built).is_some(),
                "{built}"
            );
        }
    }

    /// Feature 008 contract Δ5, Δ6, and Δ10: the frame rules that no golden vector holds, because 2 MiB is too large for a vector file.
    #[test]
    fn the_feature_008_frame_rules_outside_json_schema_are_checked_in_rust() {
        use base64::Engine;
        let b64 = |len: usize| base64::engine::general_purpose::STANDARD.encode(vec![0_u8; len]);
        let digest = "a".repeat(64);
        let frame = |fields: Value| {
            let mut value = json!({
                "type": "fileReplace",
                "callId": "0f0f0f0f-0000-4000-8000-000000000001",
                "operationId": "0f0f0f0f-0000-4000-8000-000000000004",
                "repositoryId": "0f0f0f0f-0000-4000-8000-000000000005",
                "target": "working",
                "path": "//host/repo/a.txt",
                "expected": "absent",
                "facts": "absent",
            });
            value
                .as_object_mut()
                .expect("object")
                .extend(fields.as_object().expect("object").clone());
            // Contract Δ6 `gitMode`: an absent target carries the Git mode of its index entry.
            if value["expected"] == "absent" && value.get("gitMode").is_none() {
                value["gitMode"] = json!("100644");
            }
            value
        };
        let working = |fields: Value| {
            typed::<process_request::FileReplace>(&frame(fields))
                .ok_or(INVALID)
                .and_then(|request| working_replace(&request))
        };
        assert_eq!(working(json!({ "bytes": b64(REVERT_FILE_BYTES) })), Ok(()));
        assert_eq!(
            working(json!({ "bytes": b64(REVERT_FILE_BYTES + 1) })),
            Err(INVALID)
        );
        for text in ["eAo", "eA=o", "e===", "eAo*"] {
            assert_eq!(working(json!({ "bytes": text })), Err(INVALID), "{text}");
        }
        let folders = |count: usize| (0..count).map(|i| format!("d{i}")).collect::<Vec<_>>();
        let source = json!({ "name": ".merge_file_a1B2c3", "size": 40, "sha256": digest });
        assert_eq!(
            working(json!({ "source": source, "folders": folders(64) })),
            Ok(())
        );
        assert_eq!(
            working(json!({ "source": source, "folders": folders(65) })),
            Err(INVALID)
        );
        assert_eq!(
            working(json!({ "source": { "name": "..", "size": 40, "sha256": digest } })),
            Err(INVALID)
        );
        assert_eq!(
            working(json!({ "source": { "name": ".merge_file_x", "size": -1, "sha256": digest } })),
            Err(INVALID)
        );
        let windows = json!({ "size": 12, "sha256": digest, "attributes": 32, "links": 1, "owner": "S-1-5-18", "group": "S-1-5-18", "dacl": "D:(A;;FA;;;SY)", "creationTime": "1" });
        let present = json!({ "size": 12, "sha256": digest });
        assert_eq!(
            working(json!({ "expected": present, "facts": windows, "bytes": "" })),
            Ok(())
        );
        assert_eq!(
            working(
                json!({ "expected": present, "facts": windows, "bytes": "", "folders": ["d"] })
            ),
            Err(INVALID)
        );
        assert_eq!(
            working(json!({ "expected": present, "facts": "absent", "bytes": "" })),
            Err(INVALID)
        );
        let mut far = windows.clone();
        far["creationTime"] = json!("9999999999999999999");
        assert_eq!(
            working(json!({ "expected": present, "facts": far, "bytes": "" })),
            Err(INVALID)
        );
        let wsl = json!({ "size": 12, "sha256": digest, "mode": 33188, "uid": 0, "gid": 0, "links": 1, "xattr": true });
        assert_eq!(
            working(json!({ "expected": present, "facts": wsl, "bytes": "" })),
            Err(INVALID)
        );
        // Only the ignore targets reach `file_replace::parse`, and they take no `working` field.
        let parsed = |value: Value| {
            typed::<process_request::FileReplace>(&value)
                .ok_or(INVALID)
                .and_then(|request| crate::file_replace::parse(&request).map(drop))
        };
        let ignore = |fields: Value| {
            let mut value =
                frame(json!({ "target": "gitignore", "path": "//host/repo/.gitignore" }));
            let object = value.as_object_mut().expect("object");
            object.remove("facts");
            object.extend(fields.as_object().expect("object").clone());
            value
        };
        assert_eq!(parsed(frame(json!({ "bytes": "" }))), Err(INVALID));
        assert_eq!(parsed(ignore(json!({ "bytes": "" }))), Ok(()));
        assert_eq!(
            parsed(ignore(json!({ "bytes": "", "source": source }))),
            Err(INVALID)
        );
        assert_eq!(
            parsed(ignore(json!({ "bytes": "", "facts": "absent" }))),
            Err(INVALID)
        );
        let remove = |name: &str, size: i64| {
            typed::<process_request::TempRemove>(&json!({
                "type": "tempRemove",
                "callId": "0f0f0f0f-0000-4000-8000-000000000001",
                "operationId": "0f0f0f0f-0000-4000-8000-000000000004",
                "repositoryId": "0f0f0f0f-0000-4000-8000-000000000005",
                "name": name,
                "expected": { "size": size, "sha256": digest },
            }))
            .ok_or(INVALID)
            .and_then(|request| temp_remove(&request))
        };
        assert_eq!(remove(".merge_file_a1B2c3", 40), Ok(()));
        assert_eq!(remove("a/b", 40), Err(INVALID));
        assert_eq!(remove(".merge_file_a1B2c3", -1), Err(INVALID));
    }

    #[test]
    #[should_panic(expected = "unknown platform null")]
    fn a_vector_with_a_null_platform_is_refused() {
        runs_here(r#"{"platform":null}"#, Path::new("null-platform.json"));
    }

    #[test]
    fn a_native_first_renderer_payload_with_any_other_field_is_refused() {
        let envelope = |operation: &str, payload: Value| json!({ "version": 1, "sessionId": "0f0f0f0f-0000-4000-8000-0000000000aa", "requestId": "0f0f0f0f-0000-4000-8000-000000000001", "operation": operation, "payload": payload });
        for operation in ["chooseGit", "chooseRepository", "restoreWorkspace"] {
            assert!(
                native_first(&envelope(operation, json!({}))).is_ok(),
                "{operation}"
            );
            for payload in [
                json!({ "executablePath": "C:\\Git\\cmd\\git.exe" }),
                json!({ "path": "C:\\repo" }),
                json!({ "fingerprint": "a".repeat(64) }),
                json!([]),
                json!(null),
            ] {
                assert_eq!(
                    native_first(&envelope(operation, payload.clone())).map(drop),
                    Err("INVALID_REQUEST"),
                    "{operation} {payload}"
                );
            }
        }
        let marker_id = "0f0f0f0f-0000-4000-8000-000000000002";
        assert!(
            native_first(&envelope(
                "dismissRecoveryMarker",
                json!({ "markerId": marker_id })
            ))
            .is_ok()
        );
        for payload in [
            json!({ "markerId": marker_id, "worktreeRoot": "C:\\elsewhere" }),
            json!({ "markerId": marker_id, "bootstrapId": marker_id }),
            json!({}),
        ] {
            assert_eq!(
                native_first(&envelope("dismissRecoveryMarker", payload.clone())).map(drop),
                Err("INVALID_REQUEST"),
                "{payload}"
            );
        }
    }
}
