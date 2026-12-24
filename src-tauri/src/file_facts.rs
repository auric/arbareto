// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Contract §6 "File facts": the facts of files below the three Git-resolved roots.
//! The walk opens each component relative to its parent handle. It never follows a reparse point below a root.

use std::num::NonZeroU64;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Component, Path, Prefix};
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::Value;

use windows::Wdk::Foundation::OBJECT_ATTRIBUTES;
use windows::Wdk::Storage::FileSystem::{
    FILE_BASIC_INFORMATION, FILE_ID_FULL_DIR_INFORMATION, FILE_INFORMATION_CLASS,
    FILE_INTERNAL_INFORMATION, FILE_OPEN, FILE_OPEN_REPARSE_POINT, FILE_SYNCHRONOUS_IO_NONALERT,
    FileAttributeTagInformation, FileBasicInformation, FileIdFullDirectoryInformation,
    FileInternalInformation, FileNormalizedNameInformation, FileStandardInformation,
    NTCREATEFILE_CREATE_DISPOSITION, NTCREATEFILE_CREATE_OPTIONS, NtCreateFile, NtFsControlFile,
    NtQueryDirectoryFile, NtQueryInformationFile, NtReadFile, SYMLINK_FLAG_RELATIVE,
};
use windows::Wdk::System::SystemServices::FILE_ATTRIBUTE_TAG_INFORMATION;
use windows::Win32::Foundation::{
    ERROR_ACCESS_DENIED, ERROR_FILE_NOT_FOUND, ERROR_INVALID_DATA, ERROR_IO_DEVICE,
    ERROR_PATH_NOT_FOUND, ERROR_SHARING_VIOLATION, ERROR_WRITE_FAULT, HANDLE, HLOCAL, LocalFree,
    NTSTATUS, OBJ_CASE_INSENSITIVE, OBJ_DONT_REPARSE, STATUS_ACCESS_DENIED, STATUS_CANCELLED,
    STATUS_END_OF_FILE, STATUS_INVALID_DEVICE_REQUEST, STATUS_INVALID_INFO_CLASS,
    STATUS_INVALID_PARAMETER, STATUS_IO_DEVICE_ERROR, STATUS_IO_REPARSE_TAG_NOT_HANDLED,
    STATUS_NO_MORE_FILES, STATUS_NO_SUCH_FILE, STATUS_NOT_SUPPORTED, STATUS_OBJECT_NAME_NOT_FOUND,
    STATUS_OBJECT_PATH_NOT_FOUND, STATUS_REPARSE_POINT_ENCOUNTERED, STATUS_SHARING_VIOLATION,
    STATUS_UNSUCCESSFUL, UNICODE_STRING, WIN32_ERROR,
};
use windows::Win32::Security::Authorization::{
    ConvertSecurityDescriptorToStringSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::Cryptography::{
    BCRYPT_HASH_HANDLE, BCRYPT_SHA256_ALG_HANDLE, BCryptCreateHash, BCryptDestroyHash,
    BCryptFinishHash, BCryptHashData,
};
use windows::Win32::Security::{
    DACL_SECURITY_INFORMATION, GROUP_SECURITY_INFORMATION, GetKernelObjectSecurity,
    OBJECT_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
    SECURITY_DESCRIPTOR_RELATIVE,
};
use windows::Win32::Storage::FileSystem::{
    FILE_ACCESS_RIGHTS, FILE_ATTRIBUTE_NORMAL, FILE_DISPOSITION_FLAG_DELETE,
    FILE_DISPOSITION_FLAG_POSIX_SEMANTICS, FILE_DISPOSITION_INFO_EX,
    FILE_DISPOSITION_INFO_EX_FLAGS, FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, FILE_READ_DATA,
    FILE_SHARE_DELETE, FILE_SHARE_MODE, FILE_SHARE_READ, FILE_SHARE_WRITE, FileDispositionInfoEx,
    MAXIMUM_REPARSE_DATA_BUFFER_SIZE, READ_CONTROL, SYNCHRONIZE, SetFileInformationByHandle,
    WriteFile,
};
use windows::Win32::System::IO::IO_STATUS_BLOCK;
use windows::Win32::System::Ioctl::FSCTL_GET_REPARSE_POINT;
use windows::Win32::System::SystemServices::{IO_REPARSE_TAG_MOUNT_POINT, IO_REPARSE_TAG_SYMLINK};
use windows::core::PWSTR;

use crate::bootstrap::open as open_for_identity;
use crate::process_requests::{Code, is_identifier};
use crate::rebase_plan;
use crate::schema::process_reply::{
    FileFactErrorCode, FileFactFileBound, FileFactFileCreationTime, FileFactFileDacl,
    FileFactFileGroup, FileFactFileOwner, FileFactLinkTag, FileFactLinkTarget,
    FileFactsReplyFactsItem as Fact,
};
use crate::schema::process_request::{
    FileFacts, FileFactsFilesItem, FileFactsFilesItemRoot, WslFilesDigestBound,
    WslFilesDigestFilesItemRoot, WslFilesGroup,
};
use crate::schema::reply::{digest as digest_text, error_fact, last_write, link_fact};
use crate::settings::{hex, sha256};
use crate::wsl::{FactEntry, FileBound, FilesRequest};

const INVALID: Code = Code::InvalidRequest;
/// Contract §5 "File facts".
const ENTRIES: usize = 64;
const COMPONENT_UNITS: usize = 255;
/// The digest bound of one file. A `fileDelete` digest binds a file within it (contract Δ5).
pub(crate) const FILE_BYTES: u64 = 1 << 20;
const TOTAL_BYTES: u64 = 8 << 20;
/// Microsoft Learn "Reparse Point Tags": bit 29 is the name surrogate bit (`IsReparseTagNameSurrogate`).
const NAME_SURROGATE: u32 = 0x2000_0000;

pub(crate) struct Request<'a> {
    pub(crate) operation_id: &'a str,
    pub(crate) digest: bool,
    /// The index of the `walk` root and the name components of each entry.
    pub(crate) files: Vec<(usize, Vec<String>)>,
    /// WSL only: `Some` with the shared index hash of `index` (contract §6 "Index digest in a read").
    pub(crate) index: Option<Option<&'a str>>,
    pub(crate) read: Read,
}

/// Feature 008 contract Δ6: the `detail` and `stream` fields of a `fileFacts` request. Feature 005 contract Δ6: `content`, WSL only.
/// Feature 026 contract Δ2: `large` raises the `content` bound to 4 MiB.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Read {
    pub(crate) detail: bool,
    pub(crate) stream: bool,
    pub(crate) content: bool,
    pub(crate) large: bool,
}

/// The fields of a `fileFacts` frame. It reads no file.
pub(crate) fn parse(request: &FileFacts) -> Result<Request<'_>, Code> {
    // typify drops the `contextKind` const, the array bounds, and the `index` rule.
    if request.context_kind != "registeredOperation"
        || !(1..=ENTRIES).contains(&request.files.len())
        || (request.index.is_some() && request.digest)
        // Feature 005 contract Δ6: `content` takes `digest: true` and exactly one entry.
        || (request.content == Some(true) && !(request.digest && request.files.len() == 1))
        || (request.large == Some(true) && request.content != Some(true))
        // Feature 008 contract Δ6: `stream` takes `digest: true` and no `content`.
        || (request.stream == Some(true) && !(request.digest && request.content != Some(true)))
    {
        return Err(INVALID);
    }
    Ok(Request {
        operation_id: &request.operation_id,
        digest: request.digest,
        files: request
            .files
            .iter()
            .map(|file| {
                // Feature 026 contract Δ2: `large` needs `content`, which the shell refuses outside WSL. So its names follow the POSIX rule.
                if request.large == Some(true) {
                    entry(file, is_linux_component)
                } else {
                    entry(file, is_component)
                }
            })
            .collect::<Result<_, _>>()?,
        index: request
            .index
            .as_ref()
            .map(|index| index.shared_index.as_deref().map(String::as_str)),
        read: Read {
            detail: request.detail == Some(true),
            stream: request.stream == Some(true),
            content: request.content == Some(true),
            large: request.large == Some(true),
        },
    })
}

/// Contract §5 "Whole-file stage input": the largest `catFile` size.
const WHOLE_BYTES: i64 = 536_870_912;
/// Contract §6 "Channel frames" `indexFile`: the candidate name prefix.
const CANDIDATE_PREFIX: &str = "arbareto-candidate-";

/// The name components of one entry by the component rule.
fn names<T: std::ops::Deref<Target = String>>(path: &[T]) -> Result<Vec<String>, Code> {
    if path.is_empty() || !path.iter().all(|name| is_component(name)) {
        return Err(INVALID);
    }
    Ok(path.iter().map(|name| name.to_string()).collect())
}

/// One `worktreeRoot` entry of `hashObject` or `catFile`.
fn worktree_entry<T: std::ops::Deref<Target = String>>(
    root: &str,
    path: &[T],
) -> Result<FactEntry, Code> {
    if root != "worktreeRoot" {
        return Err(INVALID);
    }
    Ok(FactEntry {
        root: 0,
        path: names(path)?,
    })
}

/// A candidate name: one component with the candidate prefix, in the Git directory.
fn candidate(name: &str) -> Result<String, Code> {
    if !is_component(name) || !name.starts_with(CANDIDATE_PREFIX) {
        return Err(INVALID);
    }
    Ok(name.to_string())
}

/// The device and inode of a `lock` reply. The pattern keeps the decimal form. The value must fit in 64 bits.
fn lock_identity(device: &str, inode: &str) -> Result<[String; 2], Code> {
    if device.parse::<u64>().is_err() || inode.parse::<u64>().is_err() {
        return Err(INVALID);
    }
    Ok([device.to_string(), inode.to_string()])
}

/// The fields of a `wslFiles` frame: the operation, Git, and repository IDs, and the checked request. It reads no file.
/// `value` is the frame that `typed` read into `request`, so the ID fields hold valid text.
/// typify drops the `contextKind`, `bound`, and `root` constants, the array bounds, the 64-bit bound of the lock texts, and the candidate rule.
pub(crate) fn wsl_files_request<'a>(
    value: &'a Value,
    request: &WslFilesGroup,
) -> Result<([&'a str; 3], FilesRequest), Code> {
    use WslFilesGroup as G;
    let text = |key: &str| value.get(key).and_then(Value::as_str).ok_or(INVALID);
    if text("contextKind")? != "registeredOperation" {
        return Err(INVALID);
    }
    let ids = [
        text("operationId")?,
        text("gitInstallationId")?,
        text("repositoryId")?,
    ];
    let only =
        |bound: &str, wanted: FileBound| (bound == wanted.name()).then_some(wanted).ok_or(INVALID);
    let files = |mode, bound, entries, fields| FilesRequest {
        mode,
        bound,
        entries,
        fields,
        shared: false,
        files: vec![],
    };
    let request = match request {
        G::Digest {
            bound,
            files: entries,
            ..
        } => {
            let whole = matches!(bound, WslFilesDigestBound::WholeFileStageInputBytes);
            let most = if whole { 1 } else { ENTRIES };
            if !(1..=most).contains(&entries.len()) {
                return Err(INVALID);
            }
            let entries = entries
                .iter()
                .map(|entry| {
                    let root = match entry.root {
                        WslFilesDigestFilesItemRoot::WorktreeRoot => 0,
                        WslFilesDigestFilesItemRoot::GitDirectory => 1,
                        WslFilesDigestFilesItemRoot::CommonDirectory => 2,
                    };
                    Ok(FactEntry {
                        root,
                        path: names(&entry.path)?,
                    })
                })
                .collect::<Result<_, Code>>()?;
            let bound = if whole {
                FileBound::Whole
            } else {
                FileBound::Compared
            };
            files("digest", bound, entries, vec![])
        }
        G::IndexDigest {
            bound,
            shared_index,
            ..
        } => {
            let fields: Vec<String> = shared_index.iter().map(|hash| hash.to_string()).collect();
            let mut request = files(
                "indexDigest",
                only(bound, FileBound::Index)?,
                vec![],
                fields,
            );
            request.shared = shared_index.is_some();
            request
        }
        G::HashObject {
            bound,
            files: [entry],
            ..
        } => {
            let entry = worktree_entry(&entry.root, &entry.path)?;
            files(
                "hashObject",
                only(bound, FileBound::Whole)?,
                vec![entry],
                vec![],
            )
        }
        G::CatFile {
            bound,
            files: [entry],
            oid,
            size,
            ..
        } => {
            if !(0..=WHOLE_BYTES).contains(size) {
                return Err(INVALID);
            }
            let entry = worktree_entry(&entry.root, &entry.path)?;
            let fields = vec![oid.to_string(), size.to_string()];
            files(
                "catFile",
                only(bound, FileBound::Whole)?,
                vec![entry],
                fields,
            )
        }
        G::Lock { bound, token, .. } => files(
            "lock",
            only(bound, FileBound::Index)?,
            vec![],
            vec![token.to_string()],
        ),
        G::Candidate {
            bound,
            candidate: name,
            ..
        } => files(
            "candidate",
            only(bound, FileBound::Index)?,
            vec![],
            vec![candidate(name)?],
        ),
        G::Publish {
            bound,
            candidate: name,
            lock,
            token,
            expected,
            ..
        } => {
            let [device, inode] = lock_identity(&lock.device, &lock.inode)?;
            let fields = vec![
                candidate(name)?,
                device,
                inode,
                token.to_string(),
                expected.to_string(),
            ];
            files("publish", only(bound, FileBound::Index)?, vec![], fields)
        }
        // The lock by the device and inode of its `lock` reply and its token, the lock by its token alone, or a candidate by its expected digest.
        // Perl gets the name, then the device, inode, and token, or the digest. The token-only form sends an empty device and inode.
        G::Remove {
            bound,
            lock,
            token,
            candidate: name,
            expected,
            ..
        } => {
            let fields = match (lock, token, name, expected) {
                (lock, Some(token), None, None) => {
                    let [device, inode] = match lock {
                        Some(lock) => lock_identity(&lock.device, &lock.inode)?,
                        None => [String::new(), String::new()],
                    };
                    vec!["index.lock".to_string(), device, inode, token.to_string()]
                }
                (None, None, Some(name), Some(expected)) => {
                    vec![candidate(name)?, expected.to_string()]
                }
                _ => return Err(INVALID),
            };
            files("remove", only(bound, FileBound::Index)?, vec![], fields)
        }
        // Feature 013 plan.md D13: one Linux name. The mode reads no file bytes, so the first token is the unused compared bound.
        G::Tool { name, .. } => {
            let name = name.to_string();
            if !is_linux_component(&name) {
                return Err(INVALID);
            }
            files("tool", FileBound::Compared, vec![], vec![name])
        }
        // Feature 020 contract Δ6: the expected path is an argument of the text, which only compares it.
        G::Template { expected, .. } => files(
            "template",
            FileBound::Compared,
            vec![],
            vec![expected.to_string()],
        ),
        // Feature 023 contract Δ6: the plan modes have no bound token. The schema pattern admits only the names of the service files.
        G::RebasePlan {
            plan_id,
            files: written,
            ..
        } => {
            let decoded = written
                .iter()
                .map(|file| {
                    let bytes = STANDARD.decode(file.bytes.as_str()).map_err(|_| INVALID)?;
                    Ok((file.name.to_string(), bytes))
                })
                .collect::<Result<Vec<_>, Code>>()?;
            let total: usize = decoded.iter().map(|(_, bytes)| bytes.len()).sum();
            if decoded.is_empty() || total > rebase_plan::PLAN_BYTES {
                return Err(INVALID);
            }
            let id = plan_field(plan_id)?;
            let mut request = files("rebasePlan", FileBound::Compared, vec![], id);
            request.files = decoded;
            request
        }
        G::RebasePlanRemove { plan_id, .. } => {
            let id = plan_field(plan_id)?;
            files("rebasePlanRemove", FileBound::Compared, vec![], id)
        }
    };
    Ok((ids, request))
}

fn plan_field(plan_id: &str) -> Result<Vec<String>, Code> {
    is_identifier(plan_id)
        .then(|| vec![plan_id.to_string()])
        .ok_or(INVALID)
}

/// The index of the `walk` root and the name components of one entry.
fn entry(entry: &FileFactsFilesItem, fits: fn(&str) -> bool) -> Result<(usize, Vec<String>), Code> {
    let root = match entry.root {
        FileFactsFilesItemRoot::WorktreeRoot => 0,
        FileFactsFilesItemRoot::GitDirectory => 1,
        FileFactsFilesItemRoot::CommonDirectory => 2,
    };
    if entry.path.is_empty() || !entry.path.iter().all(|name| fits(name)) {
        return Err(INVALID);
    }
    Ok((
        root,
        entry.path.iter().map(|name| name.to_string()).collect(),
    ))
}

/// The POSIX rule of `isComponent` in `src/contracts/native-path.ts`, within 1 to 255 UTF-16 units.
fn is_linux_component(name: &str) -> bool {
    (1..=COMPONENT_UNITS).contains(&name.encode_utf16().count())
        && !name.contains(['/', '\0'])
        && name != "."
        && name != ".."
}

/// The Windows rule of `isComponent` in `src/contracts/native-path.ts`, within 1 to 255 UTF-16 units.
pub(crate) fn is_component(name: &str) -> bool {
    // A reserved device name decides by the part before the first period, with ASCII letters folded.
    let stem = name.split('.').next().unwrap_or(name).to_ascii_lowercase();
    let numbered = |rest: &str| {
        let mut chars = rest.chars();
        matches!(
            (chars.next(), chars.next()),
            (Some('1'..='9' | '¹' | '²' | '³'), None)
        )
    };
    let reserved = matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || stem
            .strip_prefix("com")
            .or_else(|| stem.strip_prefix("lpt"))
            .is_some_and(numbered);
    (1..=COMPONENT_UNITS).contains(&name.encode_utf16().count())
        && !name.chars().any(|c| c < ' ' || r#"<>:"/\|?*"#.contains(c))
        && !name.ends_with(['.', ' '])
        && !reserved
}

/// Contract §11 "Route": a WSL path is a UNC path on the server `wsl$` or `wsl.localhost` in any letter case.
/// The prefix parser takes `\` and `/` as separators.
pub(crate) fn is_wsl_path(path: &Path) -> bool {
    match path.components().next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::UNC(server, _) => {
                server.eq_ignore_ascii_case("wsl$") || server.eq_ignore_ascii_case("wsl.localhost")
            }
            _ => false,
        },
        _ => false,
    }
}

/// 001 §7 "Inside and outside" by text: the name components of `path` after the components of `root`.
/// A Windows root folds only the ASCII letters `A` to `Z`. A WSL root compares the Linux names exactly.
/// `None`: another prefix, no component after the root, or a component that is `.`, `..`, or breaks the component rule.
pub(crate) fn below(root: &Path, path: &Path) -> Option<Vec<String>> {
    let fold = !is_wsl_path(root);
    let same = |a: &std::ffi::OsStr, b: &std::ffi::OsStr| {
        if fold {
            a.eq_ignore_ascii_case(b)
        } else {
            a == b
        }
    };
    let mut parts = path.components();
    for part in root.components() {
        let equal = match (part, parts.next()?) {
            (Component::Prefix(a), Component::Prefix(b)) => match (a.kind(), b.kind()) {
                (Prefix::Disk(x), Prefix::Disk(y)) => x.eq_ignore_ascii_case(&y),
                (Prefix::UNC(server, share), Prefix::UNC(other_server, other_share)) => {
                    server.eq_ignore_ascii_case(other_server)
                        && share.eq_ignore_ascii_case(other_share)
                }
                _ => false,
            },
            (Component::RootDir, Component::RootDir) => true,
            (Component::Normal(a), Component::Normal(b)) => same(a, b),
            _ => false,
        };
        if !equal {
            return None;
        }
    }
    let names: Vec<String> = parts
        .map(|part| match part {
            Component::Normal(name) => name
                .to_str()
                .filter(|name| is_component(name))
                .map(str::to_string),
            _ => None,
        })
        .collect::<Option<_>>()?;
    (!names.is_empty()).then_some(names)
}

/// One fact per entry, in request order.
/// After `stop` is set, each open, query, and read fails with `STATUS_CANCELLED`, and the shell sends no fact (contract §6 "Walks").
pub(crate) fn walk(
    roots: [&Path; 3],
    digest: bool,
    files: &[(usize, Vec<String>)],
    stop: &AtomicBool,
) -> Vec<Fact> {
    walk_read(roots, digest, Read::default(), files, stop, &|_| {})
}

/// `walk` with the feature 008 `detail` and `stream` reads. `extend` gets the total size of the streamed files before each read.
pub(crate) fn walk_read(
    roots: [&Path; 3],
    digest: bool,
    read: Read,
    files: &[(usize, Vec<String>)],
    stop: &AtomicBool,
    extend: &dyn Fn(u64),
) -> Vec<Fact> {
    // The digested bytes that the request can still take. `None` after the first file that passed the total.
    let mut budget = Some(TOTAL_BYTES);
    let mut streamed = 0u64;
    let mut on_size = |size: u64| {
        streamed = streamed.saturating_add(size);
        extend(streamed);
    };
    let mut reads = Reads {
        digest,
        read,
        budget: &mut budget,
        on_size: &mut on_size,
    };
    files
        .iter()
        .map(|(root, path)| fact(roots[*root], path, &mut reads, stop))
        .collect()
}

/// The read options of one walk and its shared budgets.
struct Reads<'a> {
    digest: bool,
    read: Read,
    budget: &'a mut Option<u64>,
    on_size: &'a mut dyn FnMut(u64),
}

/// `component` counts the components of `path` from 1. Component 0 is the root.
fn fact(root: &Path, path: &[String], reads: &mut Reads, stop: &AtomicBool) -> Fact {
    let digest = reads.digest;
    let (last, middle) = path.split_last().expect("parse gives 1 or more components");
    // The root and each opened component, for the on-disk name check of plan.md D8.
    let mut held = vec![match open_root(root, stop) {
        Ok(handle) => handle,
        Err(status) => return not_opened(status, 0),
    }];
    for (component, name) in (1..).zip(middle) {
        let parent = held.last().expect("the root");
        let next = match open(parent, name, false, false, stop) {
            Ok(handle) => handle,
            Err(status) if is_reparse_point(status) => {
                return reparse_point(parent, name, component, None, stop);
            }
            Err(status) => return not_opened(status, component),
        };
        held.push(next);
    }
    let component = path.len();
    let parent = held.last().expect("the root");
    match open(parent, last, false, false, stop) {
        Ok(handle) => {
            let mut fact = file_fact(&handle, component, reads, stop);
            if let (true, Fact::File { exact_name, .. }) = (reads.read.detail, &mut fact) {
                held.push(handle);
                match exact(&held, path, stop) {
                    Ok(exact) => *exact_name = Some(exact),
                    Err(status) => return error(component, status),
                }
            }
            fact
        }
        Err(status) if is_reparse_point(status) => {
            reparse_point(parent, last, component, Some(digest), stop)
        }
        Err(status) => not_opened(status, component),
    }
}

/// The status of a file system that does not implement `FileNormalizedNameInformation`.
/// MS-FSA 2.1.5.12: `STATUS_INVALID_INFO_CLASS` for a class that the object store does not define.
/// MS-FSCC 2.4: `STATUS_INVALID_PARAMETER` for a class that the file system does not support.
/// MS-FSCC 2.4.35 and note 97: `STATUS_NOT_SUPPORTED`. MS-FSCC note 139: `STATUS_INVALID_DEVICE_REQUEST`.
const NO_NORMALIZED_NAME: [NTSTATUS; 4] = [
    STATUS_INVALID_INFO_CLASS,
    STATUS_INVALID_PARAMETER,
    STATUS_NOT_SUPPORTED,
    STATUS_INVALID_DEVICE_REQUEST,
];

/// Plan.md D8: true when an OS fact proves that each component of `path` has its requested name on disk, unit for unit.
/// `held` holds the root and the handle of each component. False when no route proves it.
/// A failed query or open, a file ID that names no file, or a malformed entry gives an error status.
/// The fact is then an unknown and not a letter-case fact (spec FR-038).
fn exact(held: &[OwnedHandle], path: &[String], stop: &AtomicBool) -> Result<bool, NTSTATUS> {
    let first = normalized_name(held.last().expect("the target"), stop);
    #[cfg(test)]
    let first = tests::FIRST_ROUTE.get().map_or(first, Err);
    exact_from(first, held, path, stop)
}

/// `first` is the result of the first route. Tests give it a status to reach the second route.
fn exact_from(
    first: Result<Vec<u16>, NTSTATUS>,
    held: &[OwnedHandle],
    path: &[String],
    stop: &AtomicBool,
) -> Result<bool, NTSTATUS> {
    match first {
        Ok(units) => Ok(same_tail(&units, path)),
        Err(status) if NO_NORMALIZED_NAME.contains(&status) => {
            for (at, name) in path.iter().enumerate() {
                if !entry_name(&held[at], name, &held[at + 1], stop)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        Err(status) => Err(status),
    }
}

/// The first route: MS-FSCC 2.4.35 gives each component of the open as its long name, in the letter case stored on disk.
/// MS-FSA 2.1.5.12.30 builds the name from the link chain of the open, so its last components are the entries that the walk opened.
fn normalized_name(handle: &OwnedHandle, stop: &AtomicBool) -> Result<Vec<u16>, NTSTATUS> {
    check(stop)?;
    // `FILE_NAME_INFORMATION`: the name length in bytes, then the name. A path holds at most 32,767 UTF-16 units.
    let mut buffer = vec![0u32; 1 + 32_767usize.div_ceil(2)];
    let mut io = IO_STATUS_BLOCK::default();
    // SAFETY: `handle` is open, and `buffer` is live with the passed size.
    let status = unsafe {
        NtQueryInformationFile(
            raw(handle),
            &raw mut io,
            buffer.as_mut_ptr().cast(),
            (buffer.len() * 4) as u32,
            FileNormalizedNameInformation,
        )
    };
    if status.is_err() {
        return Err(status);
    }
    let length = buffer[0] as usize;
    if !length.is_multiple_of(2) || length > (buffer.len() - 1) * 4 {
        return Err(STATUS_UNSUCCESSFUL);
    }
    // SAFETY: the check above keeps `length / 2` units inside `buffer`, after its first 4 bytes.
    let units =
        unsafe { std::slice::from_raw_parts(buffer.as_ptr().add(1).cast::<u16>(), length / 2) };
    Ok(units.to_vec())
}

/// True when the last components of the absolute name `units` equal `path`, unit for unit.
fn same_tail(units: &[u16], path: &[String]) -> bool {
    let disk: Vec<&[u16]> = units.split(|&unit| unit == u16::from(b'\\')).collect();
    // The name starts with `\`, so the part before it is empty and never a requested component.
    disk.len()
        .checked_sub(path.len())
        .filter(|&start| start > 0)
        .is_some_and(|start| {
            disk[start..]
                .iter()
                .zip(path)
                .all(|(disk, name)| disk.iter().copied().eq(name.encode_utf16()))
        })
}

/// The second route: the directory entries of `parent` that match `name`, bound to `child` by its 64-bit file ID.
/// True only for exactly one entry, with the file ID of `child` and the stored name `name`, unit for unit.
/// The component rule allows no wildcard, so the pattern matches by name (Microsoft Learn `NtQueryDirectoryFile`).
/// Microsoft Learn `FILE_INTERNAL_INFORMATION`: `IndexNumber` equals `FileId` of `FILE_ID_FULL_DIR_INFORMATION`.
/// MS-FSCC 2.1.9: a 64-bit file ID of 0 or all ones names no file.
fn entry_name(
    parent: &OwnedHandle,
    name: &str,
    child: &OwnedHandle,
    stop: &AtomicBool,
) -> Result<bool, NTSTATUS> {
    let id = query::<FILE_INTERNAL_INFORMATION>(child, FileInternalInformation, stop)?.IndexNumber;
    if id == 0 || id == -1 {
        return Err(STATUS_UNSUCCESSFUL);
    }
    // A new handle: the query keeps the pattern of its first call for the handle (Microsoft Learn `NtQueryDirectoryFile`).
    let list = create_relative(
        raw(parent),
        "",
        FILE_LIST_DIRECTORY | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        FILE_OPEN,
        FILE_SYNCHRONOUS_IO_NONALERT,
    )?;
    let mut pattern_units: Vec<u16> = name.encode_utf16().collect();
    // `is_component` keeps the name within 255 units, so the byte length fits a `u16`.
    let length = (pattern_units.len() * 2) as u16;
    let pattern = UNICODE_STRING {
        Length: length,
        MaximumLength: length,
        Buffer: PWSTR(pattern_units.as_mut_ptr()),
    };
    let name_at = std::mem::offset_of!(FILE_ID_FULL_DIR_INFORMATION, FileName);
    let mut entries: Vec<(i64, Vec<u16>)> = Vec::new();
    for restart in std::iter::once(true).chain(std::iter::repeat(false)) {
        check(stop)?;
        // 4 KiB holds at least one entry of a name with 255 units.
        let mut buffer = [0u64; 512];
        let mut io = IO_STATUS_BLOCK::default();
        // SAFETY: `list` is open for synchronous I/O, and `buffer`, `io`, and `pattern` are live locals.
        let status = unsafe {
            NtQueryDirectoryFile(
                raw(&list),
                None,
                None,
                None,
                &raw mut io,
                buffer.as_mut_ptr().cast(),
                size_of_val(&buffer) as u32,
                FileIdFullDirectoryInformation,
                false,
                Some(&raw const pattern),
                restart,
            )
        };
        // MS-FSA 2.1.5.6.3: no match gives `STATUS_NO_SUCH_FILE` on the first call and `STATUS_NO_MORE_FILES` after it.
        if status == STATUS_NO_SUCH_FILE || status == STATUS_NO_MORE_FILES {
            break;
        }
        if status.is_err() {
            return Err(status);
        }
        // SAFETY: `buffer` is live, and the length stays within it.
        let bytes = unsafe {
            std::slice::from_raw_parts(
                buffer.as_ptr().cast::<u8>(),
                io.Information.min(size_of_val(&buffer)),
            )
        };
        let mut at = 0usize;
        loop {
            let field = |offset: usize, size: usize| bytes.get(at + offset..at + offset + size);
            let (Some(next), Some(size), Some(file_id)) = (
                field(0, 4),
                field(
                    std::mem::offset_of!(FILE_ID_FULL_DIR_INFORMATION, FileNameLength),
                    4,
                ),
                field(
                    std::mem::offset_of!(FILE_ID_FULL_DIR_INFORMATION, FileId),
                    8,
                ),
            ) else {
                return Err(STATUS_UNSUCCESSFUL);
            };
            let next = u32::from_le_bytes(next.try_into().expect("4 bytes")) as usize;
            let size = u32::from_le_bytes(size.try_into().expect("4 bytes")) as usize;
            let Some(stored) = field(name_at, size).filter(|_| size.is_multiple_of(2)) else {
                return Err(STATUS_UNSUCCESSFUL);
            };
            entries.push((
                i64::from_le_bytes(file_id.try_into().expect("8 bytes")),
                stored
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|unit| u16::from_le_bytes(*unit))
                    .collect(),
            ));
            if entries.len() > 1 {
                return Ok(false);
            }
            if next == 0 {
                break;
            }
            at += next;
        }
    }
    Ok(matches!(entries.as_slice(), [(file_id, stored)]
        if *file_id == id && stored.iter().copied().eq(name.encode_utf16())))
}

/// Contract §6 "Walks": a stopped walk opens, queries, and reads nothing more.
fn check(stop: &AtomicBool) -> Result<(), NTSTATUS> {
    if stop.load(Ordering::SeqCst) {
        return Err(STATUS_CANCELLED);
    }
    Ok(())
}

/// `OBJ_DONT_REPARSE` stops the open at a reparse point that the I/O manager would follow.
/// A tag that no file system filter handles fails the open with `STATUS_IO_REPARSE_TAG_NOT_HANDLED` (T302).
pub(crate) fn is_reparse_point(status: NTSTATUS) -> bool {
    status == STATUS_REPARSE_POINT_ENCOUNTERED || status == STATUS_IO_REPARSE_TAG_NOT_HANDLED
}

/// Opens a root as the identity request opens a path.
pub(crate) fn open_root(root: &Path, stop: &AtomicBool) -> Result<OwnedHandle, NTSTATUS> {
    check(stop)?;
    open_for_identity(root)
        .map(OwnedHandle::from)
        // Contract §6 "File facts" pairs each of these Win32 errors with its status.
        .map_err(
            |error| match error.raw_os_error().map(|code| WIN32_ERROR(code as u32)) {
                Some(ERROR_FILE_NOT_FOUND) => STATUS_OBJECT_NAME_NOT_FOUND,
                Some(ERROR_PATH_NOT_FOUND) => STATUS_OBJECT_PATH_NOT_FOUND,
                Some(ERROR_ACCESS_DENIED) => STATUS_ACCESS_DENIED,
                Some(ERROR_SHARING_VIOLATION) => STATUS_SHARING_VIOLATION,
                Some(ERROR_IO_DEVICE) => STATUS_IO_DEVICE_ERROR,
                _ => STATUS_UNSUCCESSFUL,
            },
        )
}

pub(crate) fn raw(handle: &OwnedHandle) -> HANDLE {
    HANDLE(handle.as_raw_handle())
}

/// Opens `name` relative to `parent`. `OBJ_DONT_REPARSE` fails the open at each reparse point that the I/O manager would follow.
pub(crate) fn open(
    parent: &OwnedHandle,
    name: &str,
    read: bool,
    reparse_point: bool,
    stop: &AtomicBool,
) -> Result<OwnedHandle, NTSTATUS> {
    check(stop)?;
    let mut access = FILE_READ_ATTRIBUTES | SYNCHRONIZE;
    if read {
        access |= FILE_READ_DATA;
    }
    let mut options = FILE_SYNCHRONOUS_IO_NONALERT;
    if reparse_point {
        options |= FILE_OPEN_REPARSE_POINT;
    }
    create_relative(
        raw(parent),
        name,
        access,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        FILE_OPEN,
        options,
    )
}

/// `NtCreateFile` of `name` relative to `parent`. `OBJ_DONT_REPARSE` fails the open at each reparse point that the I/O manager would follow.
/// `FILE_OPEN_REPARSE_POINT` in `options` opens a final reparse point itself.
pub(crate) fn create_relative(
    parent: HANDLE,
    name: &str,
    access: FILE_ACCESS_RIGHTS,
    share: FILE_SHARE_MODE,
    disposition: NTCREATEFILE_CREATE_DISPOSITION,
    options: NTCREATEFILE_CREATE_OPTIONS,
) -> Result<OwnedHandle, NTSTATUS> {
    let mut units: Vec<u16> = name.encode_utf16().collect();
    // `is_component` keeps the name within 255 units, so the byte length fits a `u16`.
    let length = (units.len() * 2) as u16;
    let object_name = UNICODE_STRING {
        Length: length,
        MaximumLength: length,
        Buffer: PWSTR(units.as_mut_ptr()),
    };
    let attributes = OBJECT_ATTRIBUTES {
        Length: size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: parent,
        ObjectName: &raw const object_name,
        // Win32 file names ignore letter case, and Git opens hooks through Win32.
        Attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
        ..Default::default()
    };
    let mut handle = HANDLE::default();
    let mut io = IO_STATUS_BLOCK::default();
    // SAFETY: each pointer refers to a live local, and the caller keeps `parent` open.
    let status = unsafe {
        NtCreateFile(
            &raw mut handle,
            access,
            &raw const attributes,
            &raw mut io,
            None,
            FILE_ATTRIBUTE_NORMAL,
            share,
            disposition,
            options,
            None,
            0,
        )
    };
    if status.is_err() {
        return Err(status);
    }
    // SAFETY: a successful open returns a new handle that nothing else owns.
    Ok(unsafe { OwnedHandle::from_raw_handle(handle.0) })
}

/// The file-fact code of a Win32 error, as `error_code` maps the status of the same failure.
pub(crate) fn win32_code(error: &windows::core::Error) -> FileFactErrorCode {
    match error.code() {
        code if code == ERROR_ACCESS_DENIED.to_hresult() => FileFactErrorCode::AccessDenied,
        code if code == ERROR_SHARING_VIOLATION.to_hresult() => FileFactErrorCode::SharingViolation,
        code if code == ERROR_IO_DEVICE.to_hresult() => FileFactErrorCode::IoError,
        _ => FileFactErrorCode::OtherError,
    }
}

/// `SetFileInformationByHandle(FileDispositionInfoEx)` with POSIX delete on `handle`. The name goes when the last handle closes.
/// No `FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE`, so a read-only file gives `ERROR_ACCESS_DENIED` (plan.md D7).
pub(crate) fn set_disposition(handle: &OwnedHandle) -> windows::core::Result<()> {
    let info = FILE_DISPOSITION_INFO_EX {
        Flags: FILE_DISPOSITION_INFO_EX_FLAGS(
            FILE_DISPOSITION_FLAG_DELETE.0 | FILE_DISPOSITION_FLAG_POSIX_SEMANTICS.0,
        ),
    };
    // SAFETY: `handle` is open, and `info` is a live local of the passed size.
    unsafe {
        SetFileInformationByHandle(
            raw(handle),
            FileDispositionInfoEx,
            (&raw const info).cast(),
            size_of::<FILE_DISPOSITION_INFO_EX>() as u32,
        )
    }
}

/// `FILE_STANDARD_INFORMATION` with its `BOOLEAN` fields as bytes. A Rust `bool` must hold 0 or 1.
#[repr(C)]
#[derive(Default)]
pub(crate) struct StandardInformation {
    allocation_size: i64,
    pub(crate) end_of_file: i64,
    pub(crate) number_of_links: u32,
    delete_pending: u8,
    directory: u8,
}

/// Reads one information class. `T` must be the structure of `class`.
pub(crate) fn query<T: Default>(
    handle: &OwnedHandle,
    class: FILE_INFORMATION_CLASS,
    stop: &AtomicBool,
) -> Result<T, NTSTATUS> {
    check(stop)?;
    let mut info = T::default();
    let mut io = IO_STATUS_BLOCK::default();
    // SAFETY: `handle` is open, and `info` is a live local of the passed size.
    let status = unsafe {
        NtQueryInformationFile(
            raw(handle),
            &raw mut io,
            (&raw mut info).cast(),
            size_of::<T>() as u32,
            class,
        )
    };
    if status.is_err() {
        return Err(status);
    }
    Ok(info)
}

/// Only `STATUS_OBJECT_NAME_NOT_FOUND` and `STATUS_OBJECT_PATH_NOT_FOUND` mean absent.
fn not_opened(status: NTSTATUS, component: usize) -> Fact {
    match status {
        STATUS_OBJECT_NAME_NOT_FOUND | STATUS_OBJECT_PATH_NOT_FOUND => Fact::Absent,
        _ => error(component, status),
    }
}

/// Contract §6 "File facts": the `error` code of each status.
pub(crate) fn error_code(status: NTSTATUS) -> FileFactErrorCode {
    match status {
        STATUS_ACCESS_DENIED => FileFactErrorCode::AccessDenied,
        STATUS_SHARING_VIOLATION => FileFactErrorCode::SharingViolation,
        STATUS_IO_DEVICE_ERROR => FileFactErrorCode::IoError,
        _ => FileFactErrorCode::OtherError,
    }
}

fn error(component: usize, status: NTSTATUS) -> Fact {
    error_fact(component, error_code(status))
}

/// The fact of a final component that the walk opened with attribute access only.
/// With `digest`, a file within the per-file bound is opened again for its data, and the read takes at most the bound plus one byte.
/// With `stream`, the digest reads the whole file in chunks and has no bound.
fn file_fact(handle: &OwnedHandle, component: usize, reads: &mut Reads, stop: &AtomicBool) -> Fact {
    let standard = match query::<StandardInformation>(handle, FileStandardInformation, stop) {
        Ok(standard) => standard,
        Err(status) => return error(component, status),
    };
    if standard.directory != 0 {
        return Fact::Directory { executable: None };
    }
    let basic = match query::<FILE_BASIC_INFORMATION>(handle, FileBasicInformation, stop) {
        Ok(basic) => basic,
        Err(status) => return error(component, status),
    };
    let (attributes, creation_time, dacl, group, links, owner) = if reads.read.detail {
        match detail(handle, &standard, &basic) {
            Ok(d) => (
                Some(d.attributes),
                Some(d.creation_time),
                Some(d.dacl),
                Some(d.group),
                Some(d.links),
                Some(d.owner),
            ),
            Err(code) => return error_fact(component, code),
        }
    } else {
        Default::default()
    };
    let file = move |digest, bound| Fact::File {
        attributes,
        creation_time,
        dacl,
        exact_name: None,
        gid: None,
        group,
        links,
        mode: None,
        owner,
        uid: None,
        xattr: None,
        own: None,
        bound,
        bytes: None,
        digest,
        executable: None,
        last_write: last_write(basic.LastWriteTime),
        owner_execute: None,
        size: standard.end_of_file,
    };
    if !reads.digest {
        return file(None, None);
    }
    // An empty name relative to the handle opens the same file again, as `ReOpenFile` does.
    if reads.read.stream {
        (reads.on_size)(u64::try_from(standard.end_of_file).unwrap_or(0));
        return match open(handle, "", true, false, stop)
            .and_then(|data| pour(raw(&data), None, stop).map_err(Pour::status))
        {
            Ok((_, sha)) => file(Some(digest_text(&sha)), None),
            Err(status) => error(component, status),
        };
    }
    let data = || {
        open(handle, "", true, false, stop)
            .and_then(|data| read(raw(&data), FILE_BYTES as usize + 1, stop))
    };
    let budget = &mut *reads.budget;
    let bound = match *budget {
        _ if standard.end_of_file as u64 > FILE_BYTES => FileFactFileBound::FileBytes,
        None => FileFactFileBound::TotalBytes,
        Some(left) => match data() {
            Err(status) => return error(component, status),
            Ok(bytes) if bytes.len() as u64 > FILE_BYTES => FileFactFileBound::FileBytes,
            Ok(bytes) if bytes.len() as u64 > left => {
                *budget = None;
                FileFactFileBound::TotalBytes
            }
            Ok(bytes) => {
                *budget = Some(left - bytes.len() as u64);
                return file(Some(digest_text(&hex(&sha256(&bytes)))), None);
            }
        },
    };
    file(None, Some(bound))
}

/// Feature 008 contract Δ6 `detail`: the replace facts of one file.
struct Detail {
    attributes: u32,
    creation_time: FileFactFileCreationTime,
    dacl: FileFactFileDacl,
    group: FileFactFileGroup,
    links: NonZeroU64,
    owner: FileFactFileOwner,
}

/// The `detail` facts of a file under its attribute handle. A second open adds `READ_CONTROL` for the descriptor.
fn detail(
    handle: &OwnedHandle,
    standard: &StandardInformation,
    basic: &FILE_BASIC_INFORMATION,
) -> Result<Detail, FileFactErrorCode> {
    let control = create_relative(
        raw(handle),
        "",
        READ_CONTROL | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        FILE_OPEN,
        FILE_SYNCHRONOUS_IO_NONALERT,
    )
    .map_err(error_code)?;
    let sddl = security(&control)
        .and_then(|descriptor| sddl(&descriptor))
        .map_err(|error| win32_code(&error))?;
    let [owner, group, dacl] = sddl;
    Ok(Detail {
        attributes: basic.FileAttributes,
        creation_time: field_text(&basic.CreationTime.to_string())?,
        dacl: field_text(&dacl)?,
        group: field_text(&group)?,
        links: NonZeroU64::new(u64::from(standard.number_of_links))
            .ok_or(FileFactErrorCode::OtherError)?,
        owner: field_text(&owner)?,
    })
}

/// The schema needs 1 or more units, and a descriptor without a part gives an empty text.
fn field_text<T: std::str::FromStr>(text: &str) -> Result<T, FileFactErrorCode> {
    text.parse().map_err(|_| FileFactErrorCode::OtherError)
}

/// The owner, group, and DACL of a handle with `READ_CONTROL`, as one self-relative descriptor.
pub(crate) fn security(handle: &OwnedHandle) -> windows::core::Result<Vec<u8>> {
    let info =
        (OWNER_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION).0;
    let mut needed = 0u32;
    // SAFETY: a null buffer of length 0 asks for the needed length only. That call fails with ERROR_INSUFFICIENT_BUFFER.
    let _ = unsafe { GetKernelObjectSecurity(raw(handle), info, None, 0, &raw mut needed) };
    let mut buffer = vec![0u8; needed as usize];
    // SAFETY: `buffer` is live with the passed length.
    unsafe {
        GetKernelObjectSecurity(
            raw(handle),
            info,
            Some(PSECURITY_DESCRIPTOR(buffer.as_mut_ptr().cast())),
            needed,
            &raw mut needed,
        )
    }
    // SMB can write back 0 after success. The code ignores the written-back length. MS-DTYP 2.4.6 finds each part by an offset from the start.
    .inspect(|()| {
        #[cfg(test)]
        if let Some(length) = tests::WRITTEN_LENGTH.take() {
            needed = length;
        }
    })?;
    Ok(buffer)
}

/// The SDDL texts of the owner, the group, and the DACL of a self-relative descriptor, in this order.
pub(crate) fn sddl(descriptor: &[u8]) -> windows::core::Result<[String; 3]> {
    if descriptor.len() < size_of::<SECURITY_DESCRIPTOR_RELATIVE>() {
        return Err(ERROR_INVALID_DATA.to_hresult().into());
    }
    let part = |info: OBJECT_SECURITY_INFORMATION| {
        let mut text = PWSTR::null();
        let mut descriptor = descriptor.to_vec();
        // SAFETY: `descriptor` is a live self-relative descriptor, and `text` receives a LocalAlloc buffer.
        unsafe {
            ConvertSecurityDescriptorToStringSecurityDescriptorW(
                PSECURITY_DESCRIPTOR(descriptor.as_mut_ptr().cast()),
                SDDL_REVISION_1,
                info,
                &raw mut text,
                None,
            )
        }?;
        // SAFETY: the call returned a NUL-terminated wide string.
        let read = unsafe { text.to_string() };
        // SAFETY: the buffer came from LocalAlloc, and nothing reads it after this call.
        let _ = unsafe { LocalFree(Some(HLOCAL(text.0.cast()))) };
        read.map_err(|_| windows::core::Error::from(ERROR_INVALID_DATA.to_hresult()))
    };
    Ok([
        part(OWNER_SECURITY_INFORMATION)?,
        part(GROUP_SECURITY_INFORMATION)?,
        part(DACL_SECURITY_INFORMATION)?,
    ])
}

/// A SHA-256 over several inputs through Windows CNG.
pub(crate) struct Sha256(BCRYPT_HASH_HANDLE);

impl Sha256 {
    pub(crate) fn new() -> Sha256 {
        let mut hash = BCRYPT_HASH_HANDLE::default();
        // SAFETY: the pseudo handle needs no open, and CNG allocates the hash object.
        let status =
            unsafe { BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &raw mut hash, None, None, 0) };
        // The SHA-256 pseudo handle exists from Windows 10, so only a memory failure applies.
        assert!(status.is_ok(), "BCryptCreateHash SHA-256: {status:?}");
        Sha256(hash)
    }

    pub(crate) fn update(&mut self, bytes: &[u8]) {
        // SAFETY: `self.0` is a live hash, and `bytes` is a live slice.
        let status = unsafe { BCryptHashData(self.0, bytes, 0) };
        assert!(status.is_ok(), "BCryptHashData: {status:?}");
    }

    /// The digest as 64 lowercase hex digits.
    pub(crate) fn finish(self) -> String {
        let mut digest = [0u8; 32];
        // SAFETY: `self.0` is a live hash, and the output has the SHA-256 size.
        let status = unsafe { BCryptFinishHash(self.0, &mut digest, 0) };
        assert!(status.is_ok(), "BCryptFinishHash: {status:?}");
        hex(&digest)
    }
}

impl Drop for Sha256 {
    fn drop(&mut self) {
        // SAFETY: `self.0` is a live hash, and nothing uses it after this call.
        let _ = unsafe { BCryptDestroyHash(self.0) };
    }
}

/// The failure of `pour`: a read status, or a write error of the copy.
#[derive(Debug)]
pub(crate) enum Pour {
    Read(NTSTATUS),
    Write(windows::core::Error),
}

impl Pour {
    /// The read status. A copy without `out` has no write error.
    pub(crate) fn status(self) -> NTSTATUS {
        match self {
            Pour::Read(status) => status,
            Pour::Write(_) => STATUS_UNSUCCESSFUL,
        }
    }
}

/// The chunk of one read of `pour`.
const POUR_CHUNK: usize = 1 << 20;

/// Reads a synchronous handle from its position to the end in chunks, and gives the byte count and the SHA-256.
/// With `out`, each chunk is also written to `out`. A stop ends the read with `STATUS_CANCELLED`.
pub(crate) fn pour(
    source: HANDLE,
    out: Option<HANDLE>,
    stop: &AtomicBool,
) -> Result<(u64, String), Pour> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; POUR_CHUNK];
    let mut total = 0u64;
    loop {
        check(stop).map_err(Pour::Read)?;
        let mut io = IO_STATUS_BLOCK::default();
        // SAFETY: the caller keeps the synchronous handle open, and `buffer` has the passed length.
        let status = unsafe {
            NtReadFile(
                source,
                None,
                None,
                None,
                &raw mut io,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                None,
                None,
            )
        };
        if status == STATUS_END_OF_FILE || (status.is_ok() && io.Information == 0) {
            break;
        }
        if status.is_err() {
            return Err(Pour::Read(status));
        }
        let chunk = &buffer[..io.Information];
        hash.update(chunk);
        total += chunk.len() as u64;
        if let Some(out) = out {
            let mut written = 0u32;
            // SAFETY: the caller keeps `out` open, and `chunk` and `written` are live.
            unsafe { WriteFile(out, Some(chunk), Some(&raw mut written), None) }
                .map_err(Pour::Write)?;
            if written as usize != chunk.len() {
                return Err(Pour::Write(windows::core::Error::from(
                    ERROR_WRITE_FAULT.to_hresult(),
                )));
            }
        }
    }
    Ok((total, hash.finish()))
}

/// Reads at most `limit` bytes from the current position of a synchronous handle.
pub(crate) fn read(handle: HANDLE, limit: usize, stop: &AtomicBool) -> Result<Vec<u8>, NTSTATUS> {
    let mut bytes = vec![0u8; limit];
    let mut filled = 0;
    while filled < limit {
        check(stop)?;
        let rest = &mut bytes[filled..];
        let mut io = IO_STATUS_BLOCK::default();
        // SAFETY: the caller keeps the synchronous handle open, and `rest` has the passed length.
        let status = unsafe {
            NtReadFile(
                handle,
                None,
                None,
                None,
                &raw mut io,
                rest.as_mut_ptr().cast(),
                rest.len() as u32,
                None,
                None,
            )
        };
        if status == STATUS_END_OF_FILE || (status.is_ok() && io.Information == 0) {
            break;
        }
        if status.is_err() {
            return Err(status);
        }
        filled += io.Information;
    }
    bytes.truncate(filled);
    Ok(bytes)
}

/// A component whose open stopped at a reparse point. `last` holds `digest` for the final component.
fn reparse_point(
    parent: &OwnedHandle,
    name: &str,
    component: usize,
    last: Option<bool>,
    stop: &AtomicBool,
) -> Fact {
    let handle = match open(parent, name, false, true, stop) {
        Ok(handle) => handle,
        Err(status) => return not_opened(status, component),
    };
    let tag =
        match query::<FILE_ATTRIBUTE_TAG_INFORMATION>(&handle, FileAttributeTagInformation, stop) {
            Ok(info) => info.ReparseTag,
            Err(status) => return error(component, status),
        };
    if tag & NAME_SURROGATE != 0 {
        return link(&handle, tag, component, stop);
    }
    match last {
        None => Fact::Other,
        Some(digest) => {
            let mut reads = Reads {
                digest: false,
                read: Read::default(),
                budget: &mut None,
                on_size: &mut |_| {},
            };
            let fact = file_fact(&handle, component, &mut reads, stop);
            // Logical bytes need an open that follows the reparse point, so a digest is not possible.
            if digest && matches!(fact, Fact::File { .. }) {
                error(component, STATUS_REPARSE_POINT_ENCOUNTERED)
            } else {
                fact
            }
        }
    }
}

/// A name-surrogate reparse point. Only a symlink or a junction with well-formed text carries `target` and `relative`.
fn link(handle: &OwnedHandle, tag: u32, component: usize, stop: &AtomicBool) -> Fact {
    let name = match tag {
        IO_REPARSE_TAG_SYMLINK => FileFactLinkTag::Symlink,
        IO_REPARSE_TAG_MOUNT_POINT => FileFactLinkTag::Junction,
        _ => return link_fact(component, None),
    };
    if let Err(status) = check(stop) {
        return error(component, status);
    }
    let mut data = vec![0u8; MAXIMUM_REPARSE_DATA_BUFFER_SIZE as usize];
    let mut io = IO_STATUS_BLOCK::default();
    // SAFETY: `handle` is open and synchronous, and `data` has the passed length.
    let status = unsafe {
        NtFsControlFile(
            raw(handle),
            None,
            None,
            None,
            &raw mut io,
            FSCTL_GET_REPARSE_POINT,
            None,
            0,
            Some(data.as_mut_ptr().cast()),
            data.len() as u32,
        )
    };
    if status.is_err() {
        return error(component, status);
    }
    data.truncate(io.Information);
    let target = target(&data, tag).and_then(|(target, relative)| {
        FileFactLinkTarget::try_from(target)
            .ok()
            .map(|target| (name, target, relative))
    });
    link_fact(component, target)
}

/// Feature 005 contract Δ6 `fileDelete`: the `SubstituteName` and relative flag of a reparse point under `handle`.
/// `tag` is the `FileAttributeTagInformation` reparse tag. `None` for another tag or a failed read.
pub(crate) fn reparse_target(
    handle: &OwnedHandle,
    tag: u32,
    stop: &AtomicBool,
) -> Option<(String, bool)> {
    check(stop).ok()?;
    let mut data = vec![0u8; MAXIMUM_REPARSE_DATA_BUFFER_SIZE as usize];
    let mut io = IO_STATUS_BLOCK::default();
    // SAFETY: `handle` is open and synchronous, and `data` has the passed length.
    let status = unsafe {
        NtFsControlFile(
            raw(handle),
            None,
            None,
            None,
            &raw mut io,
            FSCTL_GET_REPARSE_POINT,
            None,
            0,
            Some(data.as_mut_ptr().cast()),
            data.len() as u32,
        )
    };
    if status.is_err() {
        return None;
    }
    data.truncate(io.Information);
    target(&data, tag)
}

/// `SubstituteName` and the relative flag from `REPARSE_DATA_BUFFER` (Microsoft Learn, MS-FSCC 2.1.2.4 and 2.1.2.5).
/// `None` for another tag, data out of bounds, text that is no well-formed UTF-16, or a NUL.
fn target(data: &[u8], tag: u32) -> Option<(String, bool)> {
    // The 8-byte header holds `ReparseTag` and `ReparseDataLength`.
    let length = data.get(4..6).map(|b| u16::from_le_bytes([b[0], b[1]]))?;
    let data = data.get(..8 + usize::from(length))?;
    let u16_at = |at: usize| {
        data.get(at..at + 2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]))
    };
    let u32_at = |at: usize| {
        data.get(at..at + 4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    };
    if u32_at(0)? != tag {
        return None;
    }
    let (path_buffer, relative) = if tag == IO_REPARSE_TAG_SYMLINK {
        (20, u32_at(16)? & SYMLINK_FLAG_RELATIVE != 0)
    } else {
        (16, false)
    };
    let start = path_buffer + usize::from(u16_at(8)?);
    let (pairs, odd) = data
        .get(start..start + usize::from(u16_at(10)?))?
        .as_chunks::<2>();
    if !odd.is_empty() {
        return None;
    }
    let units: Vec<u16> = pairs.iter().map(|&pair| u16::from_le_bytes(pair)).collect();
    let text = String::from_utf16(&units)
        .ok()
        .filter(|text| !text.contains('\0'))?;
    Some((text, relative))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    use std::io::Seek;
    use std::os::windows::fs::MetadataExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    use serde_json::{Value, json};
    use windows::Win32::Storage::FileSystem::{WOF_PROVIDER_FILE, WofIsExternalFile};
    use windows::core::{BOOL, HSTRING};

    use crate::jobs::tests::Fixture;
    use crate::process_requests::tests::junction;
    use crate::settings::{hex, sha256};

    /// The facts of `super::walk` in their wire form.
    fn walk(
        roots: [&Path; 3],
        digest: bool,
        files: &[(usize, Vec<String>)],
        stop: &AtomicBool,
    ) -> Vec<Value> {
        let facts = super::walk(roots, digest, files, stop);
        facts.iter().map(|fact| json!(fact)).collect()
    }

    /// FIPS 180-2 Appendix B.1: the SHA-256 of "abc".
    pub(crate) const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const MIB: usize = 1 << 20;
    const WORKTREE: usize = 0;
    const GIT: usize = 1;
    /// A stop flag that no test sets.
    static RUN: AtomicBool = AtomicBool::new(false);

    thread_local! {
        /// A status in place of the first route of `exact` on this thread.
        pub(super) static FIRST_ROUTE: std::cell::Cell<Option<NTSTATUS>> = const { std::cell::Cell::new(None) };
        /// The length that the next successful second `GetKernelObjectSecurity` of this thread writes back, as an SMB share gave it.
        pub(super) static WRITTEN_LENGTH: std::cell::Cell<Option<u32>> = const { std::cell::Cell::new(None) };
    }

    /// 008 T090: an SMB server wrote back 0 after a successful second call (008 research.md R15 "SMB descriptor read").
    /// The descriptor keeps the first-call size and gives the SDDL of a normal read.
    #[test]
    fn a_written_back_length_of_0_keeps_the_descriptor() {
        let fixture = Fixture::new();
        let path = fixture.path("file");
        std::fs::write(&path, "abc").expect("file");
        // `GENERIC_READ` of `File::open` includes `READ_CONTROL`.
        let handle = OwnedHandle::from(std::fs::File::open(&path).expect("open"));
        let normal = security(&handle).expect("normal read");
        WRITTEN_LENGTH.set(Some(0));
        let read = security(&handle).expect("read with a written-back 0");
        assert_eq!(read.len(), normal.len(), "the first-call size");
        assert_eq!(
            sddl(&read).expect("sddl"),
            sddl(&normal).expect("normal sddl")
        );
    }

    /// 008 T090: 16 spare zero bytes after a real descriptor give the same SDDL.
    #[test]
    fn spare_bytes_after_the_descriptor_keep_the_sddl() {
        let fixture = Fixture::new();
        let path = fixture.path("file");
        std::fs::write(&path, "abc").expect("file");
        let handle = OwnedHandle::from(std::fs::File::open(&path).expect("open"));
        let normal = security(&handle).expect("normal read");
        let mut longer = normal.clone();
        longer.extend([0u8; 16]);
        assert_eq!(
            sddl(&longer).expect("sddl with spare bytes"),
            sddl(&normal).expect("normal sddl")
        );
    }

    /// 008 T090: a descriptor shorter than the self-relative header gives `ERROR_INVALID_DATA` before the conversion.
    #[test]
    fn a_descriptor_shorter_than_its_header_gives_invalid_data() {
        let invalid = windows::core::Error::from(ERROR_INVALID_DATA.to_hresult());
        for descriptor in [&[][..], &[0u8; 19][..]] {
            assert_eq!(
                sddl(descriptor).expect_err("short descriptor").code(),
                invalid.code(),
                "length {}",
                descriptor.len()
            );
        }
    }

    /// A worktree with `.git/hooks/pre-commit` ("abc"), and a folder outside the roots with its own `pre-commit`.
    struct Repo {
        worktree: PathBuf,
        git: PathBuf,
        outside: PathBuf,
        _fixture: Fixture,
    }

    impl Repo {
        fn new() -> Repo {
            let fixture = Fixture::new();
            let worktree = fixture.path("repo");
            let git = worktree.join(".git");
            std::fs::create_dir_all(git.join("hooks")).expect("hooks");
            std::fs::write(git.join("hooks").join("pre-commit"), "abc").expect("hook");
            let outside = fixture.path("outside");
            std::fs::create_dir(&outside).expect("outside");
            std::fs::write(outside.join("pre-commit"), "outside").expect("outside hook");
            Repo {
                worktree,
                git,
                outside,
                _fixture: fixture,
            }
        }

        fn hook(&self, name: &str) -> PathBuf {
            self.git.join("hooks").join(name)
        }

        fn facts(&self, digest: bool, files: &[(usize, &[&str])]) -> Vec<Value> {
            let files: Vec<(usize, Vec<String>)> = files
                .iter()
                .map(|(root, path)| (*root, path.iter().map(|name| name.to_string()).collect()))
                .collect();
            walk([&self.worktree, &self.git, &self.git], digest, &files, &RUN)
        }
    }

    /// The `file` fact of `path` without `digest` and `bound`, from the Win32 file metadata.
    fn file(path: &Path) -> Value {
        let metadata = std::fs::metadata(path).expect("metadata");
        json!({ "kind": "file", "size": metadata.len(), "lastWrite": metadata.last_write_time().to_string() })
    }

    fn with(mut fact: Value, key: &str, value: Value) -> Value {
        fact[key] = value;
        fact
    }

    #[test]
    fn a_file_gives_its_size_last_write_and_sha256_and_each_other_kind_follows_the_open_result() {
        let repo = Repo::new();
        let hook = repo.hook("pre-commit");
        let digested = with(file(&hook), "digest", json!(ABC));
        assert_eq!(
            repo.facts(
                true,
                &[
                    (GIT, &["hooks", "pre-commit"]),
                    (GIT, &["hooks", "PRE-COMMIT"]),
                    (GIT, &["hooks"]),
                    (GIT, &["hooks", "missing"]),
                    (GIT, &["missing", "pre-commit"]),
                    (GIT, &["hooks", "pre-commit", "x"]),
                ]
            ),
            vec![
                digested.clone(),
                digested,
                json!({ "kind": "directory" }),
                json!({ "kind": "absent" }),
                json!({ "kind": "absent" }),
                json!({ "kind": "absent" }),
            ],
            "Win32 names ignore letter case, and a file as a parent gives STATUS_OBJECT_PATH_NOT_FOUND"
        );
        assert_eq!(
            repo.facts(false, &[(GIT, &["hooks", "pre-commit"])]),
            vec![file(&hook)],
            "digest false reads no file data"
        );
        let gone = repo.worktree.join("gone");
        assert_eq!(
            walk(
                [&gone, &gone, &gone],
                true,
                &[(GIT, vec!["hooks".to_string()])],
                &RUN
            ),
            vec![json!({ "kind": "absent" })],
            "a missing root"
        );
        // CreateFileW refuses `<` with ERROR_INVALID_NAME.
        let invalid = repo.worktree.join("a<b");
        assert_eq!(
            walk(
                [&invalid, &invalid, &invalid],
                true,
                &[(GIT, vec!["hooks".to_string()])],
                &RUN
            ),
            vec![json!({ "kind": "error", "component": 0, "code": "other-error" })],
            "component 0 is the root"
        );
    }

    /// Feature 008 T012 (contract Δ6 `detail`): a `file` fact adds `links`, the `FileBasicInformation` attributes, the creation time,
    /// and the SDDL texts of the owner, group, and DACL. A second link shows in `links`. A folder and a missing file get no detail.
    #[test]
    fn a_detail_read_adds_the_replace_facts_of_a_file() {
        let repo = Repo::new();
        let hook = repo.hook("pre-commit");
        let read = Read {
            detail: true,
            stream: false,
            content: false,
            large: false,
        };
        let facts = |files: &[(usize, &[&str])]| {
            let files: Vec<(usize, Vec<String>)> = files
                .iter()
                .map(|(root, path)| (*root, path.iter().map(|name| name.to_string()).collect()))
                .collect();
            let roots = [
                repo.worktree.as_path(),
                repo.git.as_path(),
                repo.git.as_path(),
            ];
            super::walk_read(roots, true, read, &files, &RUN, &|_| {})
                .iter()
                .map(|fact| json!(fact))
                .collect::<Vec<Value>>()
        };
        let fact = facts(&[(GIT, &["hooks", "pre-commit"])]).remove(0);
        let metadata = std::fs::metadata(&hook).expect("metadata");
        assert_eq!(fact["digest"], ABC);
        assert_eq!(fact["links"], 1);
        assert_eq!(fact["attributes"], metadata.file_attributes());
        assert_eq!(fact["creationTime"], metadata.creation_time().to_string());
        for (key, prefix) in [("owner", "O:"), ("group", "G:"), ("dacl", "D:")] {
            assert!(
                fact[key]
                    .as_str()
                    .is_some_and(|text| text.starts_with(prefix) && text.len() > 2),
                "{key}: {fact}"
            );
        }
        std::fs::hard_link(&hook, repo.outside.join("linked")).expect("hard link");
        assert_eq!(facts(&[(GIT, &["hooks", "pre-commit"])])[0]["links"], 2);
        assert_eq!(
            facts(&[(GIT, &["hooks"]), (GIT, &["hooks", "missing"])]),
            vec![json!({ "kind": "directory" }), json!({ "kind": "absent" })]
        );
    }

    /// Feature 008 T066 (plan.md D8): `exactName` is true only when each component below the root has its requested name on disk.
    /// The open ignores letter case, so a name in another case still gives a `file` fact. A read without `detail` has no `exactName`.
    #[test]
    fn a_detail_read_compares_the_on_disk_name_of_each_component() {
        let repo = Repo::new();
        let roots = [
            repo.worktree.as_path(),
            repo.git.as_path(),
            repo.git.as_path(),
        ];
        let fact = |detail: bool, path: &[&str]| {
            let read = Read {
                detail,
                stream: false,
                content: false,
                large: false,
            };
            let files = vec![(GIT, path.iter().map(|name| name.to_string()).collect())];
            let fact = json!(super::walk_read(roots, true, read, &files, &RUN, &|_| {})[0]);
            (fact["kind"].clone(), fact.get("exactName").cloned())
        };
        let file = json!("file");
        assert_eq!(
            fact(true, &["hooks", "pre-commit"]),
            (file.clone(), Some(json!(true)))
        );
        assert_eq!(
            fact(true, &["hooks", "Pre-commit"]),
            (file.clone(), Some(json!(false))),
            "the last component"
        );
        assert_eq!(
            fact(true, &["Hooks", "pre-commit"]),
            (file.clone(), Some(json!(false))),
            "a folder on the path"
        );
        assert_eq!(fact(false, &["hooks", "Pre-commit"]), (file, None));
    }

    /// The root handle and the handle of each component of `names` below the Git directory.
    fn held(repo: &Repo, names: &[&str]) -> Vec<OwnedHandle> {
        let mut held = vec![open_root(&repo.git, &RUN).expect("root")];
        for name in names {
            let next = open(held.last().expect("root"), name, false, false, &RUN).expect(name);
            held.push(next);
        }
        held
    }

    fn names(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    /// Feature 008 T066 (plan.md D8): each status of `NO_NORMALIZED_NAME` takes the second route, the directory entry under the held parent.
    /// Another status of the first route is an unknown. A rename after the open leaves no entry or an entry of another file.
    #[test]
    fn the_directory_entry_decides_when_the_volume_has_no_normalized_name() {
        let repo = Repo::new();
        for status in NO_NORMALIZED_NAME {
            for (path, expected) in [
                (&["hooks", "pre-commit"], true),
                (&["hooks", "Pre-commit"], false),
                (&["Hooks", "pre-commit"], false),
            ] {
                assert_eq!(
                    exact_from(Err(status), &held(&repo, path), &names(path), &RUN),
                    Ok(expected),
                    "{status:?} {path:?}"
                );
            }
        }
        let path = ["hooks", "pre-commit"];
        assert_eq!(
            exact_from(
                Err(STATUS_ACCESS_DENIED),
                &held(&repo, &path),
                &names(&path),
                &RUN
            ),
            Err(STATUS_ACCESS_DENIED),
            "another status of the first route"
        );
        let opened = held(&repo, &path);
        assert_eq!(
            exact(&opened, &names(&path), &RUN),
            Ok(true),
            "the first route"
        );
        // The walk shares delete access, so a rename succeeds while the handles stay open.
        std::fs::rename(repo.hook("pre-commit"), repo.hook("moved")).expect("rename");
        assert_eq!(
            exact_from(Err(STATUS_NOT_SUPPORTED), &opened, &names(&path), &RUN),
            Ok(false),
            "no entry has the name"
        );
        std::fs::write(repo.hook("pre-commit"), "other").expect("other file");
        assert_eq!(
            exact_from(Err(STATUS_NOT_SUPPORTED), &opened, &names(&path), &RUN),
            Ok(false),
            "the entry of the name is another file"
        );
    }

    /// Feature 008 T075 (spec FR-038 `unreadable`, FR-001): a failed name check gives an `error` fact, not `exactName: false`.
    /// The deny entry for Everyone fails the list open of the second route on the folder `hooks`.
    #[test]
    fn a_failed_name_check_gives_an_error_fact() {
        let repo = Repo::new();
        let roots = [
            repo.worktree.as_path(),
            repo.git.as_path(),
            repo.git.as_path(),
        ];
        let read = Read {
            detail: true,
            stream: false,
            content: false,
            large: false,
        };
        let files = vec![(GIT, names(&["hooks", "pre-commit"]))];
        let fact = || json!(super::walk_read(roots, true, read, &files, &RUN, &|_| {})[0]);
        let denied = json!({ "kind": "error", "component": 2, "code": "access-denied" });
        FIRST_ROUTE.set(Some(STATUS_ACCESS_DENIED));
        assert_eq!(fact(), denied, "the first route fails");
        FIRST_ROUTE.set(Some(STATUS_NOT_SUPPORTED));
        assert_eq!(fact()["exactName"], json!(true), "the second route");
        let _hooks = Denied::new(repo.git.join("hooks"), "RD");
        for status in NO_NORMALIZED_NAME {
            FIRST_ROUTE.set(Some(status));
            assert_eq!(fact(), denied, "{status:?}: the list open fails");
        }
    }

    /// Feature 008 T066 on a real FAT or exFAT volume. `ARBARETO_TEST_FAT_DIR` names an empty folder on that volume.
    #[test]
    fn a_fat_volume_gives_the_on_disk_name_of_a_file() {
        let Some(dir) = std::env::var_os("ARBARETO_TEST_FAT_DIR").map(PathBuf::from) else {
            println!("SKIP FAT on-disk name: missing capability fat-volume (unverified)");
            return;
        };
        let file = dir.join("Login.ts");
        std::fs::write(&file, "abc").expect("FAT file");
        let read = Read {
            detail: true,
            stream: false,
            content: false,
            large: false,
        };
        let exact = |name: &str| {
            let fact = json!(
                super::walk_read(
                    [dir.as_path(), dir.as_path(), dir.as_path()],
                    true,
                    read,
                    &[(WORKTREE, vec![name.to_string()])],
                    &RUN,
                    &|_| {}
                )[0]
            );
            fact.get("exactName").cloned()
        };
        let facts = (exact("Login.ts"), exact("login.ts"));
        std::fs::remove_file(&file).expect("remove FAT file");
        assert_eq!(facts, (Some(json!(true)), Some(json!(false))));
    }

    /// Feature 008 T012 (contract Δ6 `stream`): the digest of a file above `FILE_BYTES` streams in chunks without a bound,
    /// and `extend` gets the total of the streamed sizes before each read.
    #[test]
    fn a_stream_read_digests_a_file_above_the_bound_and_reports_each_size() {
        let repo = Repo::new();
        let data: Vec<u8> = (0..40 * MIB).map(|i| (i % 249) as u8).collect();
        std::fs::write(repo.hook("big"), &data).expect("big");
        let read = Read {
            detail: false,
            stream: true,
            content: false,
            large: false,
        };
        let sizes = std::cell::RefCell::new(Vec::new());
        let files = vec![
            (GIT, vec!["hooks".to_string(), "big".to_string()]),
            (GIT, vec!["hooks".to_string(), "pre-commit".to_string()]),
        ];
        let roots = [
            repo.worktree.as_path(),
            repo.git.as_path(),
            repo.git.as_path(),
        ];
        let facts: Vec<Value> = super::walk_read(roots, true, read, &files, &RUN, &|total| {
            sizes.borrow_mut().push(total)
        })
        .iter()
        .map(|fact| json!(fact))
        .collect();
        assert_eq!(facts[0]["digest"], hex(&sha256(&data)));
        assert!(facts[0].get("bound").is_none(), "{}", facts[0]);
        assert_eq!(facts[1]["digest"], ABC);
        assert_eq!(*sizes.borrow(), vec![40 * MIB as u64, 40 * MIB as u64 + 3]);
    }

    #[test]
    fn the_per_file_bound_comes_first_and_only_files_within_it_count_toward_the_total() {
        let repo = Repo::new();
        let one_mib = vec![b'a'; MIB];
        let mut names = Vec::new();
        let mut write = |name: &str, bytes: &[u8]| {
            std::fs::write(repo.hook(name), bytes).expect("fixture file");
            names.push(name.to_string());
        };
        write("big", &[one_mib.as_slice(), b"a"].concat());
        for n in 0..8 {
            write(&format!("m{n}"), &one_mib);
        }
        write("two-before", &vec![b'a'; 2 * MIB]);
        write("m8", &one_mib);
        write("two-after", &vec![b'a'; 2 * MIB]);
        write("tiny", b"abc");
        let paths: Vec<[&str; 2]> = names.iter().map(|name| ["hooks", name]).collect();
        let files: Vec<(usize, &[&str])> = paths.iter().map(|path| (GIT, &path[..])).collect();

        let bound = |name: &str, bound: &str| with(file(&repo.hook(name)), "bound", json!(bound));
        let mut expected = vec![bound("big", "file-bytes")];
        for n in 0..8 {
            expected.push(with(
                file(&repo.hook(&format!("m{n}"))),
                "digest",
                json!(hex(&sha256(&one_mib))),
            ));
        }
        expected.extend([
            bound("two-before", "file-bytes"),
            bound("m8", "total-bytes"),
            bound("two-after", "file-bytes"),
            bound("tiny", "total-bytes"),
        ]);
        assert_eq!(repo.facts(true, &files), expected);
    }

    /// Adds a deny ACE for Everyone with `rights` (an `icacls` rights list), and removes it on drop.
    struct Denied(PathBuf);

    fn icacls(path: &Path, change: &[&str]) {
        let status = Command::new("icacls")
            .arg(path)
            .args(change)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .expect("start icacls");
        assert!(status.success(), "icacls {change:?}: {status}");
    }

    impl Denied {
        fn new(path: PathBuf, rights: &str) -> Denied {
            icacls(&path, &["/deny", &format!("*S-1-1-0:({rights})")]);
            Denied(path)
        }
    }

    impl Drop for Denied {
        fn drop(&mut self) {
            icacls(&self.0, &["/remove:d", "*S-1-1-0"]);
        }
    }

    #[test]
    fn the_type_comes_from_attribute_access_and_only_a_file_is_opened_for_its_data() {
        let repo = Repo::new();
        std::fs::create_dir(repo.hook("unlisted")).expect("folder");
        std::fs::write(repo.hook("unreadable"), "abc").expect("file");
        let _folder = Denied::new(repo.hook("unlisted"), "RD");
        let _file = Denied::new(repo.hook("unreadable"), "RD");
        assert_eq!(
            repo.facts(
                true,
                &[
                    (GIT, &["hooks", "unlisted"]),
                    (GIT, &["hooks", "unreadable"]),
                ]
            ),
            vec![
                json!({ "kind": "directory" }),
                json!({ "kind": "error", "component": 2, "code": "access-denied" }),
            ],
            "Everyone may not list the folder or read the file"
        );
        assert_eq!(
            repo.facts(false, &[(GIT, &["hooks", "unreadable"])]),
            vec![file(&repo.hook("unreadable"))],
            "digest false needs only attribute access"
        );
    }

    #[test]
    fn the_reader_stops_after_the_bound_plus_one_byte() {
        let fixture = Fixture::new();
        let path = fixture.path("large");
        std::fs::write(&path, vec![b'a'; 2 * MIB]).expect("large file");
        let mut file = std::fs::File::open(&path).expect("open");
        let bytes =
            read(HANDLE(file.as_raw_handle()), FILE_BYTES as usize + 1, &RUN).expect("read");
        assert_eq!(bytes.len(), MIB + 1);
        assert_eq!(
            file.stream_position().expect("position"),
            MIB as u64 + 1,
            "no read past the bound"
        );
    }

    #[test]
    fn a_junction_gives_link_with_its_index_and_target_and_the_walk_stops_there() {
        let repo = Repo::new();
        let scripts = repo.worktree.join("scripts");
        if !junction(&repo.hook("linked"), &repo.outside) || !junction(&scripts, &repo.outside) {
            println!("SKIP junction: missing capability ntfs-junction (unverified)");
            return;
        }
        let link = |component: usize| json!({ "kind": "link", "component": component, "tag": "junction", "target": format!(r"\??\{}", repo.outside.display()), "relative": false });
        assert_eq!(
            repo.facts(
                true,
                &[
                    (GIT, &["hooks", "linked"]),
                    (GIT, &["hooks", "linked", "pre-commit"]),
                    (WORKTREE, &["scripts", "pre-commit"]),
                ]
            ),
            vec![link(2), link(2), link(1)],
            "no target digest"
        );
    }

    #[test]
    fn a_symlink_gives_link_with_its_stored_text_and_a_unc_target_is_never_opened() {
        let repo = Repo::new();
        let share = repo.worktree.join("share");
        if std::os::windows::fs::symlink_dir(r"\\nonexistent.invalid\share", &share).is_err()
            || std::os::windows::fs::symlink_file("pre-commit", repo.hook("relative")).is_err()
        {
            println!("SKIP symlink: missing capability symlink (unverified)");
            return;
        }
        let unc = json!({ "kind": "link", "component": 1, "tag": "symlink", "target": r"\??\UNC\nonexistent.invalid\share", "relative": false });
        assert_eq!(
            repo.facts(
                true,
                &[
                    (WORKTREE, &["share"]),
                    (WORKTREE, &["share", "hooks"]),
                    (GIT, &["hooks", "relative"]),
                ]
            ),
            vec![
                unc.clone(),
                unc,
                json!({ "kind": "link", "component": 2, "tag": "symlink", "target": "pre-commit", "relative": true }),
            ],
            "each fact comes from the link object. An open of the UNC target gives a network status instead."
        );
    }

    /// `WofIsExternalFile` reports the WOF file provider.
    fn is_wof(path: &Path) -> bool {
        let mut external = BOOL(0);
        let mut provider = 0u32;
        // SAFETY: the out pointers are live locals, and no other buffer is passed.
        let read = unsafe {
            WofIsExternalFile(
                &HSTRING::from(path),
                Some(&raw mut external),
                Some(&raw mut provider),
                None,
                None,
            )
        };
        read.is_ok() && external.as_bool() && provider == WOF_PROVIDER_FILE
    }

    #[test]
    fn a_wof_compressed_hook_gives_the_sha256_of_its_logical_bytes() {
        let repo = Repo::new();
        let hook = repo.hook("compressed");
        let bytes = b"#!/bin/sh\nexit 0\n".repeat(4096);
        std::fs::write(&hook, &bytes).expect("hook");
        let compacted = Command::new("compact")
            .args(["/c", "/exe:xpress4k"])
            .arg(&hook)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|status| status.success());
        if !compacted || !is_wof(&hook) {
            println!("SKIP wof: missing capability wof (unverified)");
            return;
        }
        println!(
            "OBSERVATION T302: WofIsExternalFile reports WOF_PROVIDER_FILE for the compact /exe:xpress4k hook"
        );
        assert_eq!(
            repo.facts(true, &[(GIT, &["hooks", "compressed"])]),
            vec![with(file(&hook), "digest", json!(hex(&sha256(&bytes))))]
        );
    }

    #[test]
    fn the_component_rule_is_the_windows_rule_of_native_path() {
        for name in [
            "pre-commit",
            "a.b",
            "é",
            "conx",
            "com0",
            "nul-x",
            ".x",
            "x y",
        ] {
            assert!(is_component(name), "{name}");
        }
        for name in [
            "",
            ".",
            "..",
            r"a\b",
            "a/b",
            "x:y",
            "a<b",
            "a>b",
            "a\"b",
            "a|b",
            "a?b",
            "a*b",
            "nul",
            "NUL",
            "COM1.txt",
            "com¹",
            "LPT9",
            "aux.tar.gz",
            "x.",
            "x ",
            "\u{1}",
            "x\u{1f}",
        ] {
            assert!(!is_component(name), "{name:?}");
        }
    }

    #[test]
    fn a_wsl_path_starts_with_either_wsl_prefix_in_any_letter_case() {
        for path in [
            r"\\wsl$\Ubuntu\repo",
            r"\\WSL.LOCALHOST\Ubuntu\repo",
            "//wsl$/x",
            r"\\wsl.localhost/x",
            r"\\wsl$/Ubuntu/repo",
            r"/\Wsl$\Ubuntu/repo",
            r"//WSL.localhost\Ubuntu\repo",
        ] {
            assert!(is_wsl_path(Path::new(path)), "{path}");
        }
        for path in [
            r"\\server\share\repo",
            "//server/share/repo",
            r"C:\wsl.localhost\repo",
            r"\\wsl.localhost2\x",
            "//wsl$x/Ubuntu",
        ] {
            assert!(!is_wsl_path(Path::new(path)), "{path}");
        }
    }

    /// 001 §7 "Inside and outside" by text: the components after the root components, with ASCII letters folded on Windows only.
    #[test]
    fn a_path_lies_below_a_root_by_its_components() {
        let below = |root: &str, path: &str| super::below(Path::new(root), Path::new(path));
        let names = |names: &[&str]| Some(names.iter().map(|name| name.to_string()).collect());
        assert_eq!(
            below(r"C:\repo", r"C:\repo\.gitignore"),
            names(&[".gitignore"])
        );
        assert_eq!(
            below(r"C:\Repo", r"c:/REPO/src\a.ts"),
            names(&["src", "a.ts"])
        );
        assert_eq!(
            below(r"C:\repo\.git", "C:/repo/.git/info/exclude"),
            names(&["info", "exclude"])
        );
        assert_eq!(below(r"\\Host\Share\r", "//host/share/r/a"), names(&["a"]));
        let wsl = r"\\wsl.localhost\Ubuntu-24.04\home\u\repo";
        assert_eq!(
            below(wsl, r"\\WSL.LOCALHOST\Ubuntu-24.04\home\u\repo\a"),
            names(&["a"])
        );
        for (root, path) in [
            (r"C:\repo", r"C:\repo"),
            (r"C:\repo", r"C:\repository\a"),
            (r"C:\repo", r"D:\repo\a"),
            (r"C:\repo", r"C:\repo\..\x"),
            (r"C:\repo", r"C:\repo\a\..\..\x"),
            (r"C:\repo", r"C:\other\a"),
            (r"C:\repo", r"C:\repo\a:b"),
            (r"C:\repo", r"C:\repo\nul"),
            (r"C:\repo", r"repo\a"),
            (r"\\host\share\r", r"\\host\other\r\a"),
            (wsl, r"\\wsl.localhost\Ubuntu-24.04\home\U\repo\a"),
            (wsl, r"\\wsl.localhost\Ubuntu-24.04\home\u\REPO\a"),
        ] {
            assert_eq!(below(root, path), None, "{root} {path}");
        }
    }

    /// A symbolic link `REPARSE_DATA_BUFFER` (MS-FSCC 2.1.2.4) with `SubstituteName` at `offset`.
    fn symlink_buffer(tag: u32, offset: u16, name: &[u16], data_length: Option<u16>) -> Vec<u8> {
        let path: Vec<u8> = name.iter().flat_map(|unit| unit.to_le_bytes()).collect();
        let length = (name.len() * 2) as u16;
        let data_length = data_length.unwrap_or(12 + offset + length);
        let mut data = Vec::new();
        data.extend(tag.to_le_bytes());
        data.extend(data_length.to_le_bytes());
        data.extend(0u16.to_le_bytes());
        for field in [offset, length, 0, 0] {
            data.extend(field.to_le_bytes());
        }
        data.extend(SYMLINK_FLAG_RELATIVE.to_le_bytes());
        data.extend(vec![0u8; usize::from(offset)]);
        data.extend(path);
        data
    }

    #[test]
    fn crafted_reparse_data_gives_no_target() {
        let name: Vec<u16> = "h.sh".encode_utf16().collect();
        assert_eq!(
            target(
                &symlink_buffer(IO_REPARSE_TAG_SYMLINK, 0, &name, None),
                IO_REPARSE_TAG_SYMLINK
            ),
            Some(("h.sh".to_string(), true)),
            "the well-formed buffer"
        );
        let mut odd = symlink_buffer(IO_REPARSE_TAG_SYMLINK, 0, &name, None);
        odd[10] = 7;
        for (case, data, tag) in [
            (
                "SubstituteNameOffset past ReparseDataLength",
                symlink_buffer(IO_REPARSE_TAG_SYMLINK, 8, &name, Some(12)),
                IO_REPARSE_TAG_SYMLINK,
            ),
            ("an odd SubstituteNameLength", odd, IO_REPARSE_TAG_SYMLINK),
            (
                "a lone surrogate",
                symlink_buffer(IO_REPARSE_TAG_SYMLINK, 0, &[0x68, 0xD800], None),
                IO_REPARSE_TAG_SYMLINK,
            ),
            (
                "an embedded NUL",
                symlink_buffer(IO_REPARSE_TAG_SYMLINK, 0, &[0x68, 0, 0x68], None),
                IO_REPARSE_TAG_SYMLINK,
            ),
            (
                "another tag in the buffer",
                symlink_buffer(IO_REPARSE_TAG_MOUNT_POINT, 0, &name, None),
                IO_REPARSE_TAG_SYMLINK,
            ),
            (
                "a short header",
                vec![0x0c, 0, 0, 0xa0, 4],
                IO_REPARSE_TAG_SYMLINK,
            ),
        ] {
            assert_eq!(target(&data, tag), None, "{case}");
        }
    }

    /// A third-party tag without the name-surrogate bit (Microsoft Learn "Reparse Point Tags").
    const PRIVATE_TAG: u32 = 0x0000_7A5E;

    /// Sets `PRIVATE_TAG` with `FSCTL_SET_REPARSE_POINT` and a `REPARSE_GUID_DATA_BUFFER`. A folder must be empty.
    pub(crate) fn set_private_tag(path: &Path) -> bool {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{
            FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        };
        use windows::Win32::System::IO::DeviceIoControl;
        use windows::Win32::System::Ioctl::FSCTL_SET_REPARSE_POINT;

        let Ok(file) = std::fs::OpenOptions::new()
            .write(true)
            .custom_flags((FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS).0)
            .open(path)
        else {
            return false;
        };
        let payload = [1u8, 2, 3, 4];
        let mut data = Vec::new();
        data.extend(PRIVATE_TAG.to_le_bytes());
        data.extend((payload.len() as u16).to_le_bytes());
        data.extend(0u16.to_le_bytes());
        data.extend(*b"arbareto-fixture");
        data.extend(payload);
        // SAFETY: `file` keeps the handle open, and `data` is a live local of the passed length.
        unsafe {
            DeviceIoControl(
                HANDLE(file.as_raw_handle()),
                FSCTL_SET_REPARSE_POINT,
                Some(data.as_ptr().cast()),
                data.len() as u32,
                None,
                0,
                None,
                None,
            )
        }
        .is_ok()
    }

    #[test]
    fn a_reparse_point_without_the_name_surrogate_bit_gives_other_or_the_fact_of_its_type() {
        let repo = Repo::new();
        let folder = repo.hook("tagged-folder");
        let file_path = repo.hook("tagged-file");
        std::fs::create_dir(&folder).expect("folder");
        std::fs::write(&file_path, "abc").expect("file");
        if !set_private_tag(&folder) || !set_private_tag(&file_path) {
            println!("SKIP private reparse tag: missing capability reparse-tag (unverified)");
            return;
        }
        let metadata = std::fs::symlink_metadata(&file_path).expect("metadata");
        let file_fact = json!({ "kind": "file", "size": 3, "lastWrite": metadata.last_write_time().to_string() });
        let files: &[(usize, &[&str])] = &[
            (GIT, &["hooks", "tagged-folder", "x"]),
            (GIT, &["hooks", "tagged-file", "x"]),
            (GIT, &["hooks", "tagged-folder"]),
            (GIT, &["hooks", "tagged-file"]),
        ];
        assert_eq!(
            repo.facts(true, files),
            vec![
                json!({ "kind": "other" }),
                json!({ "kind": "other" }),
                json!({ "kind": "directory" }),
                json!({ "kind": "error", "component": 2, "code": "other-error" }),
            ],
            "digest true"
        );
        assert_eq!(
            repo.facts(false, &files[2..]),
            vec![json!({ "kind": "directory" }), file_fact],
            "digest false"
        );
    }
}
