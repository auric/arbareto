// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 003 plan.md D9: the PuTTY pair, the PuTTY programs in the plink folder, Pageant, PuTTYgen, the connect terminal,
//! and the six shell-only settings operations (contract Δ3, Δ6). Nothing here writes Git configuration,
//! the Windows environment, or the registry (FR-033).

use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use windows::Win32::Foundation::{
    ERROR_IO_PENDING, ERROR_SUCCESS, GENERIC_READ, GENERIC_WRITE, HANDLE, HLOCAL, LocalFree,
    WAIT_OBJECT_0,
};
use windows::Win32::Security::Authentication::Identity::{GetUserNameExA, NameUserPrincipal};
use windows::Win32::Security::Authorization::{GetSecurityInfo, SE_KERNEL_OBJECT};
use windows::Win32::Security::Cryptography::{
    CRYPTPROTECTMEMORY_BLOCK_SIZE, CRYPTPROTECTMEMORY_CROSS_PROCESS, CryptProtectMemory,
};
use windows::Win32::Security::{
    EqualSid, GetTokenInformation, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    TOKEN_QUERY, TOKEN_USER, TokenUser,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileA, FILE_FLAG_OVERLAPPED, FILE_SHARE_NONE, GetDriveTypeW, GetFileVersionInfoSizeW,
    GetFileVersionInfoW, OPEN_EXISTING, ReadFile, VS_FIXEDFILEINFO, VerQueryValueW, WriteFile,
};
use windows::Win32::System::IO::{
    CancelIoEx, GetOverlappedResult, GetOverlappedResultEx, OVERLAPPED,
};
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows::Win32::System::Threading::{
    CREATE_NEW_CONSOLE, CREATE_UNICODE_ENVIRONMENT, CreateEventW, CreateProcessW,
    GetCurrentProcess, GetExitCodeProcess, OpenProcessToken, PROCESS_CREATION_FLAGS,
    PROCESS_INFORMATION, STARTUPINFOW, WaitForSingleObject,
};
use windows::Win32::System::WindowsProgramming::{
    DRIVE_NO_ROOT_DIR, DRIVE_REMOTE, DRIVE_UNKNOWN, GetUserNameA,
};
use windows::core::{HSTRING, PCSTR, PCWSTR, PSTR, PWSTR, w};

use crate::bootstrap::Identity;
use crate::dialogs::{FileKind, Native};
use crate::env_sanitize::name_is;
use crate::ipc::Ended;
use crate::process_requests::{PATH_UNITS, native_path};
use crate::settings::{
    self, KEY_FILE_ENTRIES, KeyFile, PULL_ACTIONS, SshClient, SyncSettings, hex, sha256,
};
use crate::spawn::{SpawnError, command_line, environment_block, null_terminated};

/// Contract Δ5: the Pageant readiness bound.
pub const PAGEANT_READY: Duration = Duration::from_secs(30);

/// O-6: `pageant --encrypted` needs PuTTY 0.75 or later. PuTTY writes `BINARY_VERSION` `0,<minor>,0,0` into the fixed file version.
const MINIMUM_PAGEANT: (u32, u32) = (0, 75);

/// `VS_FIXEDFILEINFO.dwSignature` (Microsoft Learn `VS_FIXEDFILEINFO`).
const FIXED_SIGNATURE: u32 = 0xFEEF_04BD;

/// One poll of the readiness wait. Only `limit` decides `not-ready`.
const SLICE: Duration = Duration::from_millis(100);

/// Contract Δ6 `terminal`: the constant script. The values pass only in the environment.
pub const TERMINAL_SCRIPT: &str = "if ($env:ARBARETO_DIR) { & $env:ARBARETO_GIT --no-lazy-fetch -C $env:ARBARETO_DIR ls-remote --heads -- $env:ARBARETO_TARGET } else { & $env:ARBARETO_GIT --no-lazy-fetch ls-remote --heads -- $env:ARBARETO_TARGET }";

const SSH_COMMAND: &str = "GIT_SSH_COMMAND";
const SSH_VARIANT: &str = "GIT_SSH_VARIANT";
const INVALID: &str = "INVALID_REQUEST";
const UNAVAILABLE: &str = "PUTTY_UNAVAILABLE";

/// Contract Δ9: the programs of `PUTTY_UNAVAILABLE`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Program {
    Plink,
    Pageant,
    Puttygen,
}

impl Program {
    pub fn name(self) -> &'static str {
        match self {
            Program::Plink => "plink",
            Program::Pageant => "pageant",
            Program::Puttygen => "puttygen",
        }
    }
}

/// Contract Δ9: the reasons of `PUTTY_UNAVAILABLE`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    Missing,
    Unreadable,
    Version,
    Exit,
    NotReady,
    KeyUnreadable,
    KeyFormat,
    KeyNotLoaded,
}

impl Reason {
    pub fn name(self) -> &'static str {
        match self {
            Reason::Missing => "missing",
            Reason::Unreadable => "unreadable",
            Reason::Version => "version",
            Reason::Exit => "exit",
            Reason::NotReady => "not-ready",
            Reason::KeyUnreadable => "key-unreadable",
            Reason::KeyFormat => "key-format",
            Reason::KeyNotLoaded => "key-not-loaded",
        }
    }
}

/// Contract Δ9 `PUTTY_UNAVAILABLE` with the program and its path (FR-037).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Unavailable {
    pub reason: Reason,
    pub program: Program,
    pub path: PathBuf,
}

impl Unavailable {
    fn new(reason: Reason, program: Program, path: &Path) -> Unavailable {
        Unavailable {
            reason,
            program,
            path: path.to_path_buf(),
        }
    }

    /// The `PUTTY_UNAVAILABLE` result.
    pub fn result(&self) -> Value {
        json!({ "reason": self.reason.name(), "program": self.program.name(), "path": self.path.to_string_lossy() })
    }
}

impl From<Unavailable> for Ended {
    fn from(unavailable: Unavailable) -> Ended {
        Ended::Failed(UNAVAILABLE, unavailable.result())
    }
}

/// O-7: Pageant and PuTTYgen sit in the plink folder.
pub fn program_path(plink: &Path, program: Program) -> PathBuf {
    match program {
        Program::Plink => plink.to_path_buf(),
        Program::Pageant => plink.with_file_name("pageant.exe"),
        Program::Puttygen => plink.with_file_name("puttygen.exe"),
    }
}

/// FR-037 from an OS fact: a regular file. A not-found error is `missing`. Another error or file type is `unreadable`.
pub fn present(program: Program, path: &Path) -> Result<(), Unavailable> {
    match std::fs::metadata(path) {
        Ok(metadata) if metadata.is_file() => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Err(Unavailable::new(Reason::Missing, program, path))
        }
        _ => Err(Unavailable::new(Reason::Unreadable, program, path)),
    }
}

/// O-6: the major and the minor part of `dwFileVersionMS` are at least 0.75.
pub fn admitted(file_version_ms: u32) -> bool {
    (file_version_ms >> 16, file_version_ms & 0xffff) >= MINIMUM_PAGEANT
}

/// `dwFileVersionMS` of the fixed file version resource. `None`: the file has no readable fixed version.
pub fn file_version(path: &Path) -> Option<u32> {
    let name = HSTRING::from(path.as_os_str());
    // SAFETY: `name` lives for the call.
    let size = unsafe { GetFileVersionInfoSizeW(&name, None) };
    if size == 0 {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    // SAFETY: `data` holds `size` bytes.
    unsafe { GetFileVersionInfoW(&name, None, size, data.as_mut_ptr().cast()) }.ok()?;
    let mut info: *mut core::ffi::c_void = std::ptr::null_mut();
    let mut length = 0u32;
    // SAFETY: `data` holds the version block. On success, `info` points into `data` with `length` bytes.
    let found =
        unsafe { VerQueryValueW(data.as_ptr().cast(), w!("\\"), &mut info, &mut length) }.as_bool();
    if !found || info.is_null() || (length as usize) < size_of::<VS_FIXEDFILEINFO>() {
        return None;
    }
    // SAFETY: `info` points to one `VS_FIXEDFILEINFO` inside `data`, which lives here. The read takes no alignment.
    let fixed = unsafe { info.cast::<VS_FIXEDFILEINFO>().read_unaligned() };
    (fixed.dwSignature == FIXED_SIGNATURE).then_some(fixed.dwFileVersionMS)
}

/// The Pageant check of `chooseSyncPath` and `pageant`: a present file with a readable fixed version of 0.75 or later.
pub fn check_pageant(plink: &Path) -> Result<PathBuf, Unavailable> {
    let path = program_path(plink, Program::Pageant);
    present(Program::Pageant, &path)?;
    match file_version(&path) {
        Some(version) if admitted(version) => Ok(path),
        Some(_) => Err(Unavailable::new(Reason::Version, Program::Pageant, &path)),
        None => Err(Unavailable::new(
            Reason::Unreadable,
            Program::Pageant,
            &path,
        )),
    }
}

/// Contract Δ6: the plink path in POSIX single quotes, U+0027 written as `'\''`. Git runs the command through its shell (connect.c).
pub fn ssh_command(plink: &Path, batch: bool) -> String {
    let quoted = format!("'{}'", plink.to_string_lossy().replace('\'', r"'\''"));
    if batch {
        format!("{quoted} -batch")
    } else {
        quoted
    }
}

/// Sets each name to its value. An inherited value of the same name leaves first. Names match without ASCII case.
fn set(environment: &mut Vec<(OsString, OsString)>, values: &[(&str, OsString)]) {
    environment.retain(|(name, _)| !values.iter().any(|(set, _)| name_is(name, set)));
    environment.extend(
        values
            .iter()
            .map(|(name, value)| (OsString::from(name), value.clone())),
    );
}

/// Contract Δ6: the PuTTY pair of a `remote` run on a Windows context. Only `plink` adds it.
pub fn add_pair(environment: &mut Vec<(OsString, OsString)>, sync: &SyncSettings) {
    if let (SshClient::Plink, Some(plink)) = (sync.ssh_client, &sync.plink_path) {
        set(
            environment,
            &[
                (SSH_COMMAND, ssh_command(plink, true).into()),
                (SSH_VARIANT, "plink".into()),
            ],
        );
    }
}

/// Contract §3 "Worktree key" of a Windows worktree: SHA-256 of the 8 big-endian volume serial bytes, then the 16 file ID bytes.
pub fn worktree_key(identity: &Identity) -> String {
    let mut bytes = identity.volume_serial.to_be_bytes().to_vec();
    bytes.extend_from_slice(&identity.file_id);
    hex(&sha256(&bytes))
}

/// Starts `program` outside every Job of Arbareto, with no inherited handle. The caller owns the process handle.
/// Pageant must keep running after the operation and after Arbareto closes (plan.md D9).
pub fn start_free(
    program: &Path,
    arguments: &[String],
    environment: &[(OsString, OsString)],
    current_dir: &Path,
    console: PROCESS_CREATION_FLAGS,
) -> Result<OwnedHandle, SpawnError> {
    create_free(program, arguments, environment, current_dir, console)?
        .map_err(|_| SpawnError::OwnershipFailed)
}

/// `start_free` with the error of `CreateProcessW` as the inner result (feature 018 `startFailed`).
pub fn create_free(
    program: &Path,
    arguments: &[String],
    environment: &[(OsString, OsString)],
    current_dir: &Path,
    console: PROCESS_CREATION_FLAGS,
) -> Result<windows::core::Result<OwnedHandle>, SpawnError> {
    let mut line = command_line(program, arguments)?;
    let application = null_terminated(program.as_os_str())?;
    let directory = null_terminated(current_dir.as_os_str())?;
    let block = environment_block(environment)?;
    let startup = STARTUPINFOW {
        cb: size_of::<STARTUPINFOW>() as u32,
        ..Default::default()
    };
    let mut info = PROCESS_INFORMATION::default();
    // SAFETY: each string ends with NUL and outlives the call. `line` is writable. The block ends with two NULs.
    let created = unsafe {
        CreateProcessW(
            PCWSTR(application.as_ptr()),
            Some(PWSTR(line.as_mut_ptr())),
            None,
            None,
            false,
            console | CREATE_UNICODE_ENVIRONMENT,
            Some(block.as_ptr().cast()),
            PCWSTR(directory.as_ptr()),
            &startup,
            &mut info,
        )
    };
    if let Err(error) = created {
        return Ok(Err(error));
    }
    // SAFETY: CreateProcessW returned both handles, and this function owns them. The thread handle closes here.
    let (process, _thread) = unsafe {
        (
            OwnedHandle::from_raw_handle(info.hProcess.0),
            OwnedHandle::from_raw_handle(info.hThread.0),
        )
    };
    Ok(Ok(process))
}

/// PuTTY 0.85 sshpubk.c `MAX_KEY_FILE_SIZE`. `lf_load` refuses a larger key file.
const KEY_FILE_BYTES: usize = 262_144 * 4 / 3 + 4096;

/// PuTTY 0.85 sshpubk.c `MAX_KEY_BLOB_LINES`.
const KEY_BLOB_LINES: usize = 262_144 / 48;

/// PuTTY 0.85 pageant.h `AGENT_MAX_MSGLEN`. The named-pipe client refuses a longer length field (windows/agent-client.c).
const AGENT_MESSAGE_BYTES: usize = 262_144;

/// PuTTY 0.85 ssh.h.
const SSH2_AGENTC_REQUEST_IDENTITIES: u8 = 11;
const SSH2_AGENT_IDENTITIES_ANSWER: u8 = 12;

/// One PPK line as PuTTY 0.85 sshpubk.c `read_body` reads it: the value ends at CR or LF.
/// A second CR or LF directly after it belongs to the same line end. Returns the value and the rest.
fn ppk_body(bytes: &[u8]) -> Option<(&[u8], &[u8])> {
    let end = bytes.iter().position(|&b| b == b'\r' || b == b'\n')?;
    let (value, rest) = bytes.split_at(end);
    let rest = &rest[1..];
    let rest = match rest.first() {
        Some(b'\r' | b'\n') => &rest[1..],
        _ => rest,
    };
    Some((value, rest))
}

/// One PPK header line as PuTTY 0.85 sshpubk.c `read_header` reads it: `<name>: `, then the `read_body` value.
/// Returns the name, the value, and the rest.
fn ppk_line(bytes: &[u8]) -> Option<(&[u8], &[u8], &[u8])> {
    let colon = bytes.iter().position(|&b| b == b':')?;
    let (name, rest) = bytes.split_at(colon);
    // `read_header` takes at most 39 name bytes and no CR or LF.
    if name.len() > 39 || name.iter().any(|&b| b == b'\r' || b == b'\n') {
        return None;
    }
    let (value, rest) = ppk_body(rest.strip_prefix(b": ")?)?;
    Some((name, value, rest))
}

/// The value of the header line `name`.
fn ppk_field<'a>(bytes: &'a [u8], name: &[u8]) -> Option<(&'a [u8], &'a [u8])> {
    let (found, value, rest) = ppk_line(bytes)?;
    (found == name).then_some((value, rest))
}

/// The key of a PPK file for Pageant (contract Δ6 `pageant`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PpkKey {
    /// `[<key>]` for `Encryption: none`, `["--encrypted", <key>]` for `aes256-cbc`.
    pub arguments: Vec<String>,
    /// The `Public-Lines` blob, the form of each key in the agent identity list.
    pub public_blob: Vec<u8>,
}

/// A drive-letter path on a drive that is not a network drive (`GetDriveTypeW`). Each other form can block an open.
fn local_path(key: &Path) -> bool {
    use std::path::{Component, Prefix};
    let Some(Component::Prefix(prefix)) = key.components().next() else {
        return false;
    };
    let letter = match prefix.kind() {
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => letter,
        _ => return false,
    };
    let root = HSTRING::from(format!("{}:\\", letter as char));
    // SAFETY: `root` lives for the call.
    let kind = unsafe { GetDriveTypeW(&root) };
    kind != DRIVE_REMOTE && kind != DRIVE_UNKNOWN && kind != DRIVE_NO_ROOT_DIR
}

/// Contract Δ6 `pageant`: the Pageant arguments and the public blob of `key`, from the PPK outer layer as PuTTY 0.85
/// sshpubk.c `ppk_load_s` reads it (doc/pubkeyfmt.but). A path that is not a local regular file gives `key-unreadable`.
/// Another file, or a form that PuTTY 0.85 refuses, gives `key-format`. Each other form of the same bytes also gives `key-format`.
pub fn read_ppk(key: &Path) -> Result<PpkKey, Unavailable> {
    use std::io::Read;
    let refused = |reason| Unavailable::new(reason, Program::Pageant, key);
    if !local_path(key) {
        return Err(refused(Reason::KeyUnreadable));
    }
    let file = std::fs::File::open(key).map_err(|_| refused(Reason::KeyUnreadable))?;
    if !file.metadata().is_ok_and(|metadata| metadata.is_file()) {
        return Err(refused(Reason::KeyUnreadable));
    }
    let mut bytes = Vec::new();
    file.take(KEY_FILE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| refused(Reason::KeyUnreadable))?;
    parse_ppk(&bytes, key).ok_or_else(|| refused(Reason::KeyFormat))
}

fn parse_ppk(bytes: &[u8], key: &Path) -> Option<PpkKey> {
    use base64::Engine;
    use base64::engine::{GeneralPurpose, GeneralPurposeConfig};
    if bytes.len() > KEY_FILE_BYTES {
        return None;
    }
    let (name, _, rest) = ppk_line(bytes)?;
    // `ppk_load_s` reads only the format versions 1, 2, and 3.
    if !matches!(
        name,
        b"PuTTY-User-Key-File-1" | b"PuTTY-User-Key-File-2" | b"PuTTY-User-Key-File-3"
    ) {
        return None;
    }
    let (encryption, rest) = ppk_field(rest, b"Encryption")?;
    let encrypted = match encryption {
        b"none" => false,
        b"aes256-cbc" => true,
        _ => return None,
    };
    let (_, rest) = ppk_field(rest, b"Comment")?;
    let (count, mut rest) = ppk_field(rest, b"Public-Lines")?;
    // `userkey_parse_line_counter`: decimal digits only, below `MAX_KEY_BLOB_LINES`.
    if count.is_empty() || !count.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let lines: usize = std::str::from_utf8(count).ok()?.parse().ok()?;
    if lines >= KEY_BLOB_LINES {
        return None;
    }
    // `read_blob`: each line holds at most 64 base64 characters, a multiple of 4, decoded one atom at a time.
    let atoms = GeneralPurpose::new(
        &base64::alphabet::STANDARD,
        GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true),
    );
    let mut public_blob = Vec::new();
    for _ in 0..lines {
        let (line, next) = ppk_body(rest)?;
        if line.len() % 4 != 0 || line.len() > 64 {
            return None;
        }
        for atom in line.chunks(4) {
            public_blob.extend(atoms.decode(atom).ok()?);
        }
        rest = next;
    }
    let path = key.to_string_lossy().into_owned();
    Some(PpkKey {
        arguments: if encrypted {
            vec!["--encrypted".to_string(), path]
        } else {
            vec![path]
        },
        public_blob,
    })
}

/// The name of the Pageant named pipe in the ANSI code page, without NUL (PuTTY 0.85 windows/utils/agent_named_pipe_name.c):
/// `\\.\pipe\pageant.<user>.<hex SHA-256 of the SSH string of CryptProtectMemory("Pageant")>`.
pub fn agent_pipe_name() -> Option<Vec<u8>> {
    let mut name = b"\\\\.\\pipe\\pageant.".to_vec();
    name.extend(user_name()?);
    name.push(b'.');
    // `capi_obfuscate_string`: "Pageant" and its NUL, padded with NULs to the protect block size.
    let mut data = [0u8; CRYPTPROTECTMEMORY_BLOCK_SIZE as usize];
    data[..7].copy_from_slice(b"Pageant");
    // SAFETY: `data` holds the passed size. PuTTY ignores a failure of this call, so this code ignores it too.
    let _ = unsafe {
        CryptProtectMemory(
            data.as_mut_ptr().cast(),
            data.len() as u32,
            CRYPTPROTECTMEMORY_CROSS_PROCESS,
        )
    };
    let mut string = (data.len() as u32).to_be_bytes().to_vec();
    string.extend_from_slice(&data);
    name.extend(hex(&sha256(&string)).into_bytes());
    Some(name)
}

/// PuTTY 0.85 windows/utils/get_username.c: the user principal name up to `@`, else the local user name, in the ANSI code page.
fn user_name() -> Option<Vec<u8>> {
    let text =
        |buffer: &[u8]| -> Vec<u8> { buffer.iter().take_while(|&&b| b != 0).copied().collect() };
    let mut size = 0u32;
    // SAFETY: a null buffer with size 0 asks for the size.
    let _ = unsafe { GetUserNameExA(NameUserPrincipal, None, &mut size) };
    if size > 0 {
        let mut buffer = vec![0u8; size as usize + 1];
        // SAFETY: `buffer` holds `size` bytes and one more.
        if unsafe {
            GetUserNameExA(
                NameUserPrincipal,
                Some(PSTR(buffer.as_mut_ptr())),
                &mut size,
            )
        } {
            let name = text(&buffer);
            return Some(
                name.split(|&b| b == b'@')
                    .next()
                    .unwrap_or_default()
                    .to_vec(),
            );
        }
    }
    // UNLEN + 1 (lmcons.h).
    let mut buffer = vec![0u8; 257];
    let mut size = buffer.len() as u32;
    // SAFETY: `buffer` holds `size` bytes.
    unsafe { GetUserNameA(Some(PSTR(buffer.as_mut_ptr())), &mut size) }.ok()?;
    Some(text(&buffer))
}

/// The SID of the token user of this process, in its `TOKEN_USER` buffer.
fn token_user() -> Option<Vec<u64>> {
    let mut token = HANDLE::default();
    // SAFETY: the pseudo handle needs no close. `token` receives an owned handle.
    unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) }.ok()?;
    // SAFETY: `token` is a fresh handle that this function owns.
    let token = unsafe { OwnedHandle::from_raw_handle(token.0) };
    let mut size = 0u32;
    // SAFETY: a null buffer with size 0 asks for the size.
    let _ = unsafe {
        GetTokenInformation(HANDLE(token.as_raw_handle()), TokenUser, None, 0, &mut size)
    };
    let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
    // SAFETY: `buffer` holds at least `size` bytes, aligned for `TOKEN_USER`.
    unsafe {
        GetTokenInformation(
            HANDLE(token.as_raw_handle()),
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            size,
            &mut size,
        )
    }
    .ok()?;
    Some(buffer)
}

/// PuTTY 0.85 windows/named-pipe-client.c `connect_to_named_pipe`: the pipe owner is the user of this process.
fn owned_by_user(pipe: HANDLE) -> bool {
    let Some(user) = token_user() else {
        return false;
    };
    let mut owner = PSID::default();
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: `pipe` is open. On success, `descriptor` owns the memory that `owner` points into.
    let status = unsafe {
        GetSecurityInfo(
            pipe,
            SE_KERNEL_OBJECT,
            OWNER_SECURITY_INFORMATION,
            Some(&mut owner),
            None,
            None,
            None,
            Some(&mut descriptor),
        )
    };
    if status != ERROR_SUCCESS {
        return false;
    }
    // SAFETY: `user` holds a `TOKEN_USER`, and `owner` points into `descriptor`, which lives until the free below.
    let equal = unsafe { EqualSid((*user.as_ptr().cast::<TOKEN_USER>()).User.Sid, owner) }.is_ok();
    // SAFETY: GetSecurityInfo allocated `descriptor` with LocalAlloc.
    unsafe { LocalFree(Some(HLOCAL(descriptor.0))) };
    equal
}

/// One overlapped transfer on `pipe` that ends by `deadline`. On a late end, the transfer is canceled before its buffer goes.
fn transfer(
    pipe: HANDLE,
    deadline: Instant,
    start: impl FnOnce(*mut OVERLAPPED) -> windows::core::Result<()>,
) -> Option<u32> {
    // SAFETY: the event is new and owned below.
    let event = unsafe { CreateEventW(None, true, false, PCWSTR::null()) }.ok()?;
    // SAFETY: CreateEventW returned a fresh handle.
    let event = unsafe { OwnedHandle::from_raw_handle(event.0) };
    let mut overlapped = OVERLAPPED {
        hEvent: HANDLE(event.as_raw_handle()),
        ..Default::default()
    };
    match start(&mut overlapped) {
        Ok(()) => {}
        Err(error) if error.code() == ERROR_IO_PENDING.to_hresult() => {}
        Err(_) => return None,
    }
    let left = deadline
        .saturating_duration_since(Instant::now())
        .as_millis();
    let mut count = 0u32;
    // SAFETY: `overlapped` and the caller's buffer live until the transfer ends here.
    let done = unsafe {
        GetOverlappedResultEx(
            pipe,
            &overlapped,
            &mut count,
            left.min(u32::MAX as u128 - 1) as u32,
            false,
        )
    };
    if done.is_ok() {
        return Some(count);
    }
    // SAFETY: as above. The wait returns after the cancel, so the buffer is free again.
    unsafe {
        let _ = CancelIoEx(pipe, Some(&overlapped));
        let _ = GetOverlappedResult(pipe, &overlapped, &mut count, true);
    }
    None
}

fn read_exact(pipe: HANDLE, deadline: Instant, buffer: &mut [u8]) -> Option<()> {
    let mut done = 0;
    while done < buffer.len() {
        let part = &mut buffer[done..];
        // SAFETY: `transfer` keeps `part` borrowed until the read ends.
        let count = transfer(pipe, deadline, |overlapped| unsafe {
            ReadFile(pipe, Some(part), None, Some(overlapped))
        })?;
        if count == 0 {
            return None;
        }
        done += count as usize;
    }
    Some(())
}

/// The SSH agent identity list on the named pipe `pipe` (PuTTY 0.85 pageant.c `list_keys`), by `deadline`.
/// `None`: no pipe owned by this user, no answer in time, or no well-formed `SSH2_AGENT_IDENTITIES_ANSWER`.
pub fn agent_identities(pipe: &[u8], deadline: Instant) -> Option<Vec<Vec<u8>>> {
    let mut name = pipe.to_vec();
    name.push(0);
    // SAFETY: `name` ends with NUL and lives for the call.
    let handle = unsafe {
        CreateFileA(
            PCSTR(name.as_ptr()),
            (GENERIC_READ | GENERIC_WRITE).0,
            FILE_SHARE_NONE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            None,
        )
    }
    .ok()?;
    // SAFETY: CreateFileA returned a fresh handle.
    let handle = unsafe { OwnedHandle::from_raw_handle(handle.0) };
    let pipe = HANDLE(handle.as_raw_handle());
    if !owned_by_user(pipe) {
        return None;
    }
    let request = [0, 0, 0, 1, SSH2_AGENTC_REQUEST_IDENTITIES];
    // SAFETY: `request` lives until the write ends.
    let written = transfer(pipe, deadline, |overlapped| unsafe {
        WriteFile(pipe, Some(&request), None, Some(overlapped))
    })?;
    if written as usize != request.len() {
        return None;
    }
    let mut length = [0u8; 4];
    read_exact(pipe, deadline, &mut length)?;
    let length = u32::from_be_bytes(length) as usize;
    if length > AGENT_MESSAGE_BYTES {
        return None;
    }
    let mut message = vec![0u8; length];
    read_exact(pipe, deadline, &mut message)?;
    parse_identities(&message)
}

/// `SSH2_AGENT_IDENTITIES_ANSWER`: a count, then each key blob and comment as SSH strings, with nothing after them.
fn parse_identities(message: &[u8]) -> Option<Vec<Vec<u8>>> {
    fn take<'a>(bytes: &mut &'a [u8], count: usize) -> Option<&'a [u8]> {
        let (head, rest) = bytes.split_at_checked(count)?;
        *bytes = rest;
        Some(head)
    }
    fn string<'a>(bytes: &mut &'a [u8]) -> Option<&'a [u8]> {
        let length = u32::from_be_bytes(take(bytes, 4)?.try_into().ok()?) as usize;
        take(bytes, length)
    }
    let mut rest = message;
    if take(&mut rest, 1)? != [SSH2_AGENT_IDENTITIES_ANSWER] {
        return None;
    }
    let count = u32::from_be_bytes(take(&mut rest, 4)?.try_into().ok()?);
    let mut keys = Vec::new();
    for _ in 0..count {
        keys.push(string(&mut rest)?.to_vec());
        string(&mut rest)?;
    }
    rest.is_empty().then_some(keys)
}

/// Contract Δ6 `pageant`: the wait for the key in the agent identity list, polled until `limit`.
/// A non-zero or unreadable exit status gives `exit`. The blob in the list gives `Ok`. Exit status 0 and then a list
/// without the blob gives `key-not-loaded`. Each other state at `limit` gives `not-ready`. The process keeps running.
pub fn await_key(process: HANDLE, pipe: &[u8], blob: &[u8], limit: Duration) -> Result<(), Reason> {
    let deadline = Instant::now() + limit;
    loop {
        // SAFETY: the caller keeps `process` open for the call.
        let exited = unsafe { WaitForSingleObject(process, 0) } == WAIT_OBJECT_0;
        if exited {
            let mut code = 1u32;
            // SAFETY: as above, and `code` is a live local.
            let read = unsafe { GetExitCodeProcess(process, &mut code) }.is_ok();
            if !read || code != 0 {
                return Err(Reason::Exit);
            }
        }
        match agent_identities(pipe, deadline) {
            Some(keys) if keys.iter().any(|key| key == blob) => return Ok(()),
            Some(_) if exited => return Err(Reason::KeyNotLoaded),
            _ => {}
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(Reason::NotReady);
        }
        if exited {
            // The handle of an ended process stays signaled, so a wait on it returns at once.
            std::thread::sleep(left.min(SLICE));
        } else {
            // SAFETY: as above.
            let _ = unsafe { WaitForSingleObject(process, left.min(SLICE).as_millis() as u32) };
        }
    }
}

/// Starts `pageant.exe` with the arguments of `key` outside every Job. The caller owns the process handle.
pub fn spawn_pageant(
    path: &Path,
    key: &PpkKey,
    base: &[(OsString, OsString)],
) -> Result<OwnedHandle, Unavailable> {
    let folder = path.parent().unwrap_or(path);
    start_free(
        path,
        &key.arguments,
        base,
        folder,
        PROCESS_CREATION_FLAGS(0),
    )
    .map_err(|_| Unavailable::new(Reason::Unreadable, Program::Pageant, path))
}

/// Contract Δ6 `pageant`: the key read, the start, then the wait for the key in the agent identity list.
/// The process keeps running when the handle closes, also after a refusal.
pub fn start_pageant(
    plink: &Path,
    key: &Path,
    base: &[(OsString, OsString)],
    limit: Duration,
) -> Result<OwnedHandle, Unavailable> {
    let path = check_pageant(plink)?;
    let ppk = read_ppk(key)?;
    let failed = |reason| Unavailable::new(reason, Program::Pageant, &path);
    let pipe = agent_pipe_name().ok_or_else(|| failed(Reason::NotReady))?;
    let process = spawn_pageant(&path, &ppk, base)?;
    await_key(
        HANDLE(process.as_raw_handle()),
        &pipe,
        &ppk.public_blob,
        limit,
    )
    .map_err(|reason| match reason {
        Reason::KeyNotLoaded => Unavailable::new(reason, Program::Pageant, key),
        _ => failed(reason),
    })?;
    Ok(process)
}

/// The program, the arguments, and the environment of the connect terminal (contract Δ6 `terminal`).
#[derive(Clone, Debug, PartialEq)]
pub struct Terminal {
    pub program: PathBuf,
    pub arguments: Vec<String>,
    pub environment: Vec<(OsString, OsString)>,
}

/// Windows PowerShell 5.1 from the system folder with `-NoProfile -NoExit` and the constant script.
/// Each value passes only in the environment, so no value lands on the command line. `GIT_SSH_COMMAND` holds no `-batch`.
pub fn terminal(
    system: &Path,
    base: &[(OsString, OsString)],
    git: &Path,
    directory: Option<&Path>,
    target: &str,
    plink: &Path,
) -> Terminal {
    let mut environment = base.to_vec();
    set(
        &mut environment,
        &[
            ("ARBARETO_GIT", git.as_os_str().to_owned()),
            (
                "ARBARETO_DIR",
                directory.map_or_else(OsString::new, |d| d.as_os_str().to_owned()),
            ),
            ("ARBARETO_TARGET", target.into()),
            (SSH_COMMAND, ssh_command(plink, false).into()),
            (SSH_VARIANT, "plink".into()),
        ],
    );
    Terminal {
        program: system.join(r"WindowsPowerShell\v1.0\powershell.exe"),
        arguments: ["-NoProfile", "-NoExit", "-Command", TERMINAL_SCRIPT]
            .map(String::from)
            .to_vec(),
        environment,
    }
}

/// Starts the terminal in a new console, outside every Job.
pub fn start_terminal(terminal: &Terminal, current_dir: &Path) -> Result<(), SpawnError> {
    start_free(
        &terminal.program,
        &terminal.arguments,
        &terminal.environment,
        current_dir,
        CREATE_NEW_CONSOLE,
    )
    .map(drop)
}

/// The system folder (`GetSystemDirectoryW`).
pub fn system_folder() -> Option<PathBuf> {
    let mut buffer = vec![0u16; PATH_UNITS + 1];
    // SAFETY: the call writes at most the slice length.
    let length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
    (length > 0 && length < buffer.len())
        .then(|| PathBuf::from(OsString::from_wide(&buffer[..length])))
}

/// The `readSyncSettings` result: data-model §10 with `programs` (contract Δ3).
pub fn settings_result(sync: &SyncSettings) -> Value {
    let text = |path: &Option<PathBuf>| {
        path.as_ref()
            .map(|path| path.to_string_lossy().into_owned())
    };
    let programs: Vec<Value> = sync
        .plink_path
        .iter()
        .flat_map(|plink| {
            [Program::Plink, Program::Pageant, Program::Puttygen].map(|program| {
                let path = program_path(plink, program);
                json!({ "program": program.name(), "path": path.to_string_lossy(), "present": present(program, &path).is_ok() })
            })
        })
        .collect();
    let files: Vec<Value> = sync
        .remote_key_files
        .iter()
        .map(|file| json!({ "worktreeKey": file.worktree_key, "remote": file.remote, "path": file.path.to_string_lossy() }))
        .collect();
    json!({
        "sshClient": match sync.ssh_client { SshClient::Git => "git", SshClient::Plink => "plink" },
        "defaultPullAction": sync.default_pull_action,
        "plinkPath": text(&sync.plink_path),
        "programs": programs,
        "remoteKeyFiles": files,
        "defaultCloneFolder": text(&sync.default_clone_folder),
        "lastCloneParent": text(&sync.last_clone_parent),
    })
}

/// A picked path that a channel path can hold. A failed picker call is a refusal, not a Cancel (contract §3).
fn picked(pick: Result<Option<PathBuf>, &'static str>) -> Result<Option<PathBuf>, Ended> {
    match pick? {
        None => Ok(None),
        Some(path) if path.to_str().is_some_and(|text| native_path(text).is_ok()) => Ok(Some(path)),
        Some(_) => Err(INVALID.into()),
    }
}

/// The six shell-only settings operations (contract Δ3). `Ok(false)`: a canceled picker changed nothing.
/// `base` is the environment of a started PuTTYgen.
pub fn settings_operation(
    sync: &mut SyncSettings,
    native: &dyn Native,
    base: &[(OsString, OsString)],
    operation: &str,
    payload: &Value,
) -> Result<bool, Ended> {
    let text = |key: &str| payload[key].as_str().ok_or(Ended::Rejected(INVALID));
    match (operation, payload["target"].as_str()) {
        ("readSyncSettings", None) => {}
        ("setSshClient", None) => match text("kind")? {
            "git" => sync.ssh_client = SshClient::Git,
            // FR-033: the user selects the plink program first.
            "plink" if sync.plink_path.is_some() => sync.ssh_client = SshClient::Plink,
            _ => return Err(INVALID.into()),
        },
        ("setDefaultPullAction", None) => {
            let action = text("action")?;
            sync.default_pull_action = PULL_ACTIONS
                .into_iter()
                .find(|known| *known == action)
                .ok_or(Ended::Rejected(INVALID))?;
        }
        ("chooseSyncPath", Some("plink")) => {
            let Some(plink) = picked(native.pick_file(FileKind::Plink))? else {
                return Ok(false);
            };
            check_pageant(&plink)?;
            sync.plink_path = Some(plink);
        }
        ("chooseSyncPath", Some("remoteKey")) => {
            let (worktree_key, remote) = (text("worktreeKey")?, text("remote")?);
            let known = settings::key_file(sync, worktree_key, remote).is_some();
            if !known && sync.remote_key_files.len() >= KEY_FILE_ENTRIES {
                return Err(INVALID.into());
            }
            let Some(path) = picked(native.pick_file(FileKind::Key))? else {
                return Ok(false);
            };
            settings::set_key_file(
                sync,
                KeyFile {
                    worktree_key: worktree_key.to_string(),
                    remote: remote.to_string(),
                    path,
                },
            );
        }
        ("chooseSyncPath", Some("cloneFolder")) => {
            let Some(folder) = picked(native.pick_folder())? else {
                return Ok(false);
            };
            sync.default_clone_folder = Some(folder);
        }
        // FR-033: `plink` keeps its program.
        ("clearSyncPath", Some("plink")) if sync.ssh_client == SshClient::Plink => {
            return Err(INVALID.into());
        }
        ("clearSyncPath", Some("plink")) => sync.plink_path = None,
        ("clearSyncPath", Some("remoteKey")) => {
            let (worktree_key, remote) = (text("worktreeKey")?, text("remote")?);
            sync.remote_key_files
                .retain(|file| file.worktree_key != worktree_key || file.remote != remote);
        }
        ("clearSyncPath", Some("cloneFolder")) => sync.default_clone_folder = None,
        ("launchPuttygen", None) => {
            let plink = sync.plink_path.as_deref().ok_or(Ended::Rejected(INVALID))?;
            let path = program_path(plink, Program::Puttygen);
            present(Program::Puttygen, &path)?;
            let folder = path.parent().unwrap_or(&path);
            start_free(&path, &[], base, folder, PROCESS_CREATION_FLAGS(0))
                .map_err(|_| Unavailable::new(Reason::Unreadable, Program::Puttygen, &path))?;
        }
        _ => return Err(INVALID.into()),
    }
    Ok(true)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    use std::os::windows::io::AsRawHandle;
    use std::time::Instant;

    use serde_json::json;
    use windows::Win32::Foundation::WAIT_TIMEOUT;
    use windows::Win32::System::JobObjects::IsProcessInJob;
    use windows::Win32::System::Threading::{
        DETACHED_PROCESS, TerminateProcess, WaitForSingleObject,
    };
    use windows::core::BOOL;

    use crate::dialogs::tests::Fake;
    use crate::jobs::Supervisor;
    use crate::jobs::tests::{Fixture, child_arguments, test_exe};
    use crate::settings::{KEY_FILE_ENTRIES, KeyFile, SshClient, hex, sha256};
    use crate::spawn::command_line;

    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    /// Feature 003 tasks.md capability `putty`: `ARBARETO_TEST_PUTTY_DIR` holds `plink.exe`, `pageant.exe`, and `puttygen.exe`.
    pub(crate) fn installed() -> Option<PathBuf> {
        let folder = std::env::var_os("ARBARETO_TEST_PUTTY_DIR").map(PathBuf::from);
        let found = folder.filter(|folder| {
            ["plink.exe", "pageant.exe", "puttygen.exe"]
                .iter()
                .all(|name| folder.join(name).is_file())
        });
        if found.is_none() {
            println!(
                "\nSKIP putty: ARBARETO_TEST_PUTTY_DIR does not hold plink.exe, pageant.exe, and puttygen.exe (unverified)"
            );
        }
        found
    }

    /// Feature 003 plan.md P0.3: a case that starts plink, Pageant, or PuTTYgen runs only in Windows Sandbox.
    pub(crate) fn sandbox() -> bool {
        let inside = std::env::var_os("ARBARETO_SANDBOX").is_some_and(|value| value == "1");
        if !inside {
            println!(
                "\nSKIP sandbox: set ARBARETO_SANDBOX=1 only inside Windows Sandbox (unverified)"
            );
        }
        inside
    }

    pub(crate) fn plink_settings(plink: &Path) -> SyncSettings {
        SyncSettings {
            ssh_client: SshClient::Plink,
            plink_path: Some(plink.to_path_buf()),
            ..SyncSettings::default()
        }
    }

    fn pairs(values: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        values
            .iter()
            .map(|(name, value)| (OsString::from(name), OsString::from(value)))
            .collect()
    }

    fn operate(
        sync: &mut SyncSettings,
        native: &Fake,
        operation: &str,
        payload: Value,
    ) -> Result<bool, Ended> {
        settings_operation(sync, native, &[], operation, &payload)
    }

    fn refused(code: &'static str) -> Result<bool, Ended> {
        Err(Ended::Rejected(code))
    }

    fn unavailable(reason: &str, program: &str, path: &Path) -> Result<bool, Ended> {
        Err(Ended::Failed(
            "PUTTY_UNAVAILABLE",
            json!({ "reason": reason, "program": program, "path": path }),
        ))
    }

    // ---- The PuTTY pair (contract Δ6) ----

    #[test]
    fn the_plink_command_is_the_path_in_posix_single_quotes_then_batch() {
        let plink = Path::new(r"C:\Program Files\it's PuTTY\plink.exe");
        assert_eq!(
            ssh_command(plink, true),
            r"'C:\Program Files\it'\''s PuTTY\plink.exe' -batch"
        );
        assert_eq!(
            ssh_command(plink, false),
            r"'C:\Program Files\it'\''s PuTTY\plink.exe'"
        );
    }

    #[test]
    fn only_plink_adds_the_pair_and_the_pair_replaces_an_inherited_value() {
        let base = pairs(&[
            ("git_ssh_command", "ssh -i C:/keys/id"),
            ("Git_Ssh_Variant", "ssh"),
            ("PATH", r"C:\bin"),
        ]);
        let mut git = base.clone();
        add_pair(&mut git, &SyncSettings::default());
        assert_eq!(git, base, "Git's own configuration adds nothing");
        let mut environment = base.clone();
        add_pair(
            &mut environment,
            &plink_settings(Path::new(r"C:\PuTTY 0.85\plink.exe")),
        );
        assert_eq!(
            environment,
            pairs(&[
                ("PATH", r"C:\bin"),
                ("GIT_SSH_COMMAND", r"'C:\PuTTY 0.85\plink.exe' -batch"),
                ("GIT_SSH_VARIANT", "plink"),
            ])
        );
    }

    // ---- The programs (FR-037, O-6, O-7) ----

    #[test]
    fn pageant_and_puttygen_resolve_in_the_plink_folder() {
        let plink = Path::new(r"D:\tools\putty 0.85\PLINK.EXE");
        assert_eq!(program_path(plink, Program::Plink), plink);
        assert_eq!(
            program_path(plink, Program::Pageant),
            Path::new(r"D:\tools\putty 0.85\pageant.exe")
        );
        assert_eq!(
            program_path(plink, Program::Puttygen),
            Path::new(r"D:\tools\putty 0.85\puttygen.exe")
        );
    }

    #[test]
    fn a_missing_program_gives_missing_and_another_file_type_gives_unreadable_with_the_program_and_the_path()
     {
        let fixture = Fixture::new();
        let missing = fixture.path("plink.exe");
        let refusal = present(Program::Plink, &missing).expect_err("missing");
        assert_eq!(
            refusal.result(),
            json!({ "reason": "missing", "program": "plink", "path": missing })
        );
        let folder = fixture.path("pageant.exe");
        std::fs::create_dir(&folder).expect("folder");
        assert_eq!(
            present(Program::Pageant, &folder)
                .expect_err("a folder")
                .result(),
            json!({ "reason": "unreadable", "program": "pageant", "path": folder })
        );
        let parent = fixture.path(r"gone\puttygen.exe");
        assert_eq!(
            present(Program::Puttygen, &parent).map_err(|refusal| refusal.reason),
            Err(Reason::Missing)
        );
        assert_eq!(present(Program::Plink, &test_exe()), Ok(()));
    }

    #[test]
    fn pageant_needs_a_fixed_file_version_of_0_75_or_later() {
        assert!(!admitted(0x0000_004a), "0.74");
        assert!(admitted(0x0000_004b), "0.75");
        assert!(admitted(0x0000_0055), "0.85");
        assert!(admitted(0x0001_0000), "1.0");
        let fixture = Fixture::new();
        let pageant = fixture.path("pageant.exe");
        std::fs::write(&pageant, "no version resource").expect("file");
        assert_eq!(
            check_pageant(&fixture.path("plink.exe")).map_err(|refusal| refusal.result()),
            Err(json!({ "reason": "unreadable", "program": "pageant", "path": pageant }))
        );
        let Some(folder) = installed() else {
            return;
        };
        let version = file_version(&folder.join("pageant.exe")).expect("a fixed file version");
        assert!(admitted(version), "{version:#x}");
        assert_eq!(
            check_pageant(&folder.join("plink.exe")),
            Ok(folder.join("pageant.exe"))
        );
    }

    // ---- Pageant start and wait (contract Δ6 `pageant`) ----

    /// Starts `program` in a child `mode` as `start_pageant` starts Pageant. `DETACHED_PROCESS` keeps its lines off the test console.
    fn free_child(program: &Path, mode: &[&str]) -> OwnedHandle {
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        start_free(
            program,
            &child_arguments(mode),
            &environment,
            &std::env::temp_dir(),
            DETACHED_PROCESS,
        )
        .expect("start outside every Job")
    }

    fn raw(process: &OwnedHandle) -> HANDLE {
        HANDLE(process.as_raw_handle())
    }

    fn in_job(process: &OwnedHandle, job: HANDLE) -> bool {
        let mut member = BOOL(0);
        unsafe { IsProcessInJob(raw(process), Some(job), &mut member) }.expect("IsProcessInJob");
        member.as_bool()
    }

    fn end(process: &OwnedHandle) {
        let _ = unsafe { TerminateProcess(raw(process), 1) };
    }

    /// An SSH string (RFC 4251 section 5).
    fn ssh_string(data: &[u8]) -> Vec<u8> {
        let mut out = (data.len() as u32).to_be_bytes().to_vec();
        out.extend_from_slice(data);
        out
    }

    /// An `SSH2_AGENT_IDENTITIES_ANSWER` message with its length.
    fn identities(keys: &[&[u8]]) -> Vec<u8> {
        let mut body = vec![12];
        body.extend((keys.len() as u32).to_be_bytes());
        for key in keys {
            body.extend(ssh_string(key));
            body.extend(ssh_string(b"comment"));
        }
        let mut message = (body.len() as u32).to_be_bytes().to_vec();
        message.extend(body);
        message
    }

    /// A fake SSH agent on a named pipe of this test user. Each connection gets `answer` after the 5 request bytes.
    /// `None` keeps the connection open with no answer. Drop ends the server thread.
    struct FakeAgent {
        name: Vec<u8>,
        stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
        connections: std::sync::Arc<std::sync::atomic::AtomicU32>,
        thread: Option<std::thread::JoinHandle<()>>,
    }

    impl FakeAgent {
        fn start(answer: Option<Vec<u8>>) -> FakeAgent {
            use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
            use windows::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
            use windows::Win32::System::Pipes::{
                ConnectNamedPipe, CreateNamedPipeA, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE,
                PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
            };
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let name = format!(
                r"\\.\pipe\arbareto-test-agent-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::SeqCst)
            )
            .into_bytes();
            let stop = std::sync::Arc::new(AtomicBool::new(false));
            let connections = std::sync::Arc::new(AtomicU32::new(0));
            let (server_name, server_stop, server_connections) =
                (name.clone(), stop.clone(), connections.clone());
            let (ready_send, ready) = std::sync::mpsc::channel();
            let thread = std::thread::spawn(move || {
                use windows::Win32::Security::{
                    InitializeSecurityDescriptor, SECURITY_ATTRIBUTES, SECURITY_DESCRIPTOR,
                    SetSecurityDescriptorOwner,
                };
                use windows::Win32::System::SystemServices::SECURITY_DESCRIPTOR_REVISION;
                let mut text = server_name;
                text.push(0);
                // An elevated token owns new objects through BUILTIN\Administrators. Pageant sets the user SID as owner (PuTTY 0.85 windows/utils/security.c).
                let user = token_user().expect("token user");
                let mut descriptor = SECURITY_DESCRIPTOR::default();
                let pointer =
                    PSECURITY_DESCRIPTOR((&mut descriptor as *mut SECURITY_DESCRIPTOR).cast());
                // SAFETY: `descriptor` and `user` live until the thread ends. `user` holds a `TOKEN_USER`.
                unsafe {
                    InitializeSecurityDescriptor(pointer, SECURITY_DESCRIPTOR_REVISION)
                        .expect("descriptor");
                    SetSecurityDescriptorOwner(
                        pointer,
                        Some((*user.as_ptr().cast::<TOKEN_USER>()).User.Sid),
                        false,
                    )
                    .expect("owner");
                }
                let attributes = SECURITY_ATTRIBUTES {
                    nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                    lpSecurityDescriptor: pointer.0,
                    bInheritHandle: false.into(),
                };
                loop {
                    let pipe = unsafe {
                        CreateNamedPipeA(
                            PCSTR(text.as_ptr()),
                            PIPE_ACCESS_DUPLEX,
                            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                            PIPE_UNLIMITED_INSTANCES,
                            4096,
                            4096,
                            0,
                            Some(&attributes),
                        )
                    }
                    .expect("CreateNamedPipeA");
                    let pipe = unsafe { OwnedHandle::from_raw_handle(pipe.0) };
                    let _ = ready_send.send(());
                    let _ = unsafe { ConnectNamedPipe(raw(&pipe), None) };
                    if server_stop.load(Ordering::SeqCst) {
                        return;
                    }
                    server_connections.fetch_add(1, Ordering::SeqCst);
                    let mut request = [0u8; 5];
                    let mut count = 0u32;
                    let _ =
                        unsafe { ReadFile(raw(&pipe), Some(&mut request), Some(&mut count), None) };
                    if let Some(answer) = &answer {
                        let _ = unsafe { WriteFile(raw(&pipe), Some(answer), None, None) };
                    }
                    // The read ends when the client closes its handle.
                    let mut rest = [0u8; 1];
                    let _ = unsafe { ReadFile(raw(&pipe), Some(&mut rest), None, None) };
                }
            });
            ready.recv().expect("pipe instance");
            FakeAgent {
                name,
                stop,
                connections,
                thread: Some(thread),
            }
        }
    }

    impl Drop for FakeAgent {
        fn drop(&mut self) {
            self.stop.store(true, std::sync::atomic::Ordering::SeqCst);
            let mut text = self.name.clone();
            text.push(0);
            let _ = unsafe {
                CreateFileA(
                    PCSTR(text.as_ptr()),
                    (GENERIC_READ | GENERIC_WRITE).0,
                    FILE_SHARE_NONE,
                    None,
                    OPEN_EXISTING,
                    Default::default(),
                    None,
                )
            }
            .map(|handle| unsafe { OwnedHandle::from_raw_handle(handle.0) });
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    const BLOB: &[u8] = b"\0\0\0\x0bssh-ed25519\0\0\0\x20abcdefghijklmnopqrstuvwxyz012345";

    #[test]
    fn the_key_wait_needs_the_blob_in_the_agent_list_and_bounds_each_other_state() {
        let jobs = Supervisor::start().expect("supervisor");
        jobs.open("op-free").expect("open");
        let job = jobs.job_handle("op-free").expect("Job");
        let running = free_child(&test_exe(), &["sleep", "20000"]);
        assert!(!in_job(&running, job), "outside the operation Job");
        let short = Duration::from_millis(700);
        let listed = FakeAgent::start(Some(identities(&[b"other", BLOB])));
        assert_eq!(
            await_key(raw(&running), &listed.name, BLOB, PAGEANT_READY),
            Ok(())
        );
        let exited = free_child(&test_exe(), &["emit", "", "0"]);
        let absent = FakeAgent::start(Some(identities(&[b"other"])));
        assert_eq!(
            await_key(raw(&exited), &absent.name, BLOB, PAGEANT_READY),
            Err(Reason::KeyNotLoaded),
            "exit status 0 and a list without the key"
        );
        // A running Pageant can still add the key, so a list without it waits for the limit.
        let start = Instant::now();
        assert_eq!(
            await_key(raw(&running), &absent.name, BLOB, short),
            Err(Reason::NotReady)
        );
        assert!(start.elapsed() >= short);
        let silent = FakeAgent::start(None);
        let start = Instant::now();
        assert_eq!(
            await_key(raw(&running), &silent.name, BLOB, short),
            Err(Reason::NotReady)
        );
        assert!(
            start.elapsed() < Duration::from_secs(10),
            "the read ends at the limit"
        );
        // After an exit, each attempt waits one SLICE: at most limit / SLICE full waits, one partial wait, and one attempt more.
        let malformed = FakeAgent::start(Some(vec![0, 0, 0, 1, 99]));
        assert_eq!(
            await_key(raw(&exited), &malformed.name, BLOB, short),
            Err(Reason::NotReady)
        );
        let bound = (short.as_millis() / SLICE.as_millis()) as u32 + 2;
        let seen = malformed
            .connections
            .load(std::sync::atomic::Ordering::SeqCst);
        assert!(seen <= bound, "{seen} connections, bound {bound}");
        // windows/agent-client.c: a length field up to `AGENT_MAX_MSGLEN` is read, and a longer one is refused.
        let fixed = 1 + 4 + (4 + BLOB.len() + 4 + 7) + (4 + 4 + 7);
        let padding = vec![0u8; AGENT_MESSAGE_BYTES - fixed];
        let largest = FakeAgent::start(Some(identities(&[BLOB, &padding])));
        assert_eq!(
            u32::from_be_bytes(identities(&[BLOB, &padding])[..4].try_into().unwrap()) as usize,
            AGENT_MESSAGE_BYTES
        );
        assert_eq!(
            await_key(raw(&running), &largest.name, BLOB, PAGEANT_READY),
            Ok(())
        );
        let padding = vec![0u8; AGENT_MESSAGE_BYTES - fixed + 1];
        let large = FakeAgent::start(Some(identities(&[BLOB, &padding])));
        assert_eq!(
            await_key(raw(&exited), &large.name, BLOB, short),
            Err(Reason::NotReady)
        );
        let missing = b"\\\\.\\pipe\\arbareto-test-agent-none".to_vec();
        assert_eq!(
            await_key(raw(&running), &missing, BLOB, short),
            Err(Reason::NotReady)
        );
        let failed = free_child(&test_exe(), &["emit", "", "3"]);
        assert_eq!(
            unsafe { WaitForSingleObject(raw(&failed), 10_000) },
            WAIT_OBJECT_0
        );
        assert_eq!(
            await_key(raw(&failed), &listed.name, BLOB, short),
            Err(Reason::Exit)
        );
        end(&running);
        jobs.close_all();
        jobs.shutdown();
    }

    #[test]
    fn the_agent_pipe_name_follows_putty_agent_named_pipe_name() {
        let name = agent_pipe_name().expect("pipe name");
        let text = String::from_utf8(name).expect("ASCII user name on the test host");
        let rest = text.strip_prefix(r"\\.\pipe\pageant.").expect("prefix");
        let (user, digest) = rest.rsplit_once('.').expect("two parts");
        assert!(!user.is_empty() && !user.contains('@'), "{user}");
        assert_eq!(digest.len(), 64);
        assert!(
            digest
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
        assert_eq!(
            agent_pipe_name().map(String::from_utf8),
            Some(Ok(text)),
            "stable"
        );
    }

    /// RFC 8032 section 7.1 test 1 public key: a valid Ed25519 point.
    const ED25519_PUBLIC: [u8; 32] = [
        0xd7, 0x5a, 0x98, 0x01, 0x82, 0xb1, 0x0a, 0xb7, 0xd5, 0x4b, 0xfe, 0xd3, 0xc9, 0x64, 0x07,
        0x3a, 0x0e, 0xe1, 0x72, 0xf3, 0xda, 0xa6, 0x23, 0x25, 0xaf, 0x02, 0x1a, 0x68, 0xf7, 0x07,
        0x51, 0x1a,
    ];

    /// A PPK version 2 file of the RFC 8032 public key with `encryption` and a MAC of zeros, which never matches.
    fn ppk_text(encryption: &str) -> (String, Vec<u8>) {
        use base64::Engine;
        let mut blob = ssh_string(b"ssh-ed25519");
        blob.extend(ssh_string(&ED25519_PUBLIC));
        let text = base64::engine::general_purpose::STANDARD.encode(&blob);
        let private = base64::engine::general_purpose::STANDARD.encode(ssh_string(&[7u8; 32]));
        let (first, second) = text.split_at(64);
        let file = format!(
            "PuTTY-User-Key-File-2: ssh-ed25519\nEncryption: {encryption}\nComment: c\nPublic-Lines: 2\n{first}\n{second}\nPrivate-Lines: 1\n{private}\nPrivate-MAC: {}\n",
            "0".repeat(40)
        );
        (file, blob)
    }

    #[test]
    fn the_ppk_header_decides_encrypted_and_another_file_is_refused_with_the_key_path() {
        let fixture = Fixture::new();
        let refusal = |reason: &str, key: &Path| {
            Err(json!({ "reason": reason, "program": "pageant", "path": key }))
        };
        let read = |key: &Path| read_ppk(key).map_err(|refusal| refusal.result());
        let missing = fixture.path("missing.ppk");
        assert_eq!(read(&missing), refusal("key-unreadable", &missing));
        let folder = fixture.path("folder.ppk");
        std::fs::create_dir(&folder).expect("folder");
        assert_eq!(read(&folder), refusal("key-unreadable", &folder));
        let device = fixture.path("NUL");
        assert_eq!(
            read(&device),
            refusal("key-unreadable", &device),
            "a device, not a file"
        );
        let key = |name: &str, text: &str| {
            let path = fixture.path(name);
            std::fs::write(&path, text).expect("key file");
            path
        };
        let (plain_text, blob) = ppk_text("none");
        let plain = key("plain.ppk", &plain_text);
        let text = |path: &Path| path.to_string_lossy().into_owned();
        assert_eq!(
            read_ppk(&plain),
            Ok(PpkKey {
                arguments: vec![text(&plain)],
                public_blob: blob.clone()
            })
        );
        let unc = PathBuf::from(format!(r"\\.\{}", text(&plain).replace('/', r"\")));
        assert_eq!(
            read(&unc),
            refusal("key-unreadable", &unc),
            "a device namespace path"
        );
        let crlf = key("crlf.ppk", &plain_text.replace('\n', "\r\n"));
        assert_eq!(read_ppk(&crlf).map(|k| k.public_blob), Ok(blob.clone()));
        let cr = key("cr.ppk", &plain_text.replace('\n', "\r"));
        assert_eq!(read_ppk(&cr).map(|k| k.public_blob), Ok(blob.clone()));
        let sealed = key("sealed.ppk", &ppk_text("aes256-cbc").0);
        assert_eq!(
            read_ppk(&sealed).map(|k| k.arguments),
            Ok(vec!["--encrypted".to_string(), text(&sealed)])
        );
        let v3 = key("v3.ppk", &plain_text.replace("File-2:", "File-3:"));
        assert!(read_ppk(&v3).is_ok());
        let long_name = format!("{}: x\n", "N".repeat(39));
        for (name, content) in [
            (
                "openssh",
                "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n".to_string(),
            ),
            ("empty", String::new()),
            ("bom", format!("\u{feff}{plain_text}")),
            ("version-4", plain_text.replace("File-2:", "File-4:")),
            ("version-0", plain_text.replace("File-2:", "File-0:")),
            (
                "aes128",
                plain_text.replace("Encryption: none", "Encryption: aes128-ctr"),
            ),
            ("no-space", plain_text.replace("File-2: ", "File-2:")),
            (
                "no-encryption",
                plain_text.replace("Encryption: none", "Cipher: none"),
            ),
            ("no-comment", plain_text.replace("Comment: c\n", "")),
            (
                "short-blob",
                plain_text.replace("Public-Lines: 2", "Public-Lines: 3"),
            ),
            (
                "bad-count",
                plain_text.replace("Public-Lines: 2", "Public-Lines: +2"),
            ),
            (
                "bad-base64",
                plain_text.replace("Public-Lines: 2\n", "Public-Lines: 2\n!"),
            ),
            ("40-byte-name", format!("{}0: x\n", "N".repeat(39))),
            ("39-byte-name", long_name),
            (
                "too-large",
                format!("{plain_text}{}", "x".repeat(KEY_FILE_BYTES)),
            ),
        ] {
            let path = key(name, &content);
            assert_eq!(read(&path), refusal("key-format", &path), "{name}");
        }
        // `read_body`: a blank line after a value belongs to the same line end.
        let blank = key(
            "blank.ppk",
            &plain_text.replace("Encryption: none\n", "Encryption: none\n\n"),
        );
        assert_eq!(read_ppk(&blank).map(|k| k.public_blob), Ok(blob));
        // The 39-byte name passes the name rule and fails only at the version.
        assert_eq!(
            ppk_line(format!("{}: x\n", "N".repeat(39)).as_bytes()).map(|l| l.0.len()),
            Some(39)
        );
        assert_eq!(
            ppk_line(format!("{}: x\n", "N".repeat(40)).as_bytes()),
            None
        );
    }

    #[test]
    fn a_real_pageant_lists_an_encrypted_key_and_a_key_with_a_bad_mac_never_gives_ready() {
        if !sandbox() {
            return;
        }
        let Some(folder) = installed() else {
            return;
        };
        let fixture = Fixture::new();
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let plink = folder.join("plink.exe");
        let pageant = folder.join("pageant.exe");
        let missing = fixture.path("missing.ppk");
        assert_eq!(
            start_pageant(&plink, &missing, &environment, PAGEANT_READY)
                .err()
                .map(|refusal| refusal.result()),
            Some(json!({ "reason": "key-unreadable", "program": "pageant", "path": missing }))
        );
        let pipe = agent_pipe_name().expect("pipe name");
        // PuTTY 0.85 sshpubk.c `ppk_load_s` checks the MAC of a cleartext key. Pageant shows a box and adds nothing.
        let broken = fixture.path("bad-mac.ppk");
        std::fs::write(&broken, ppk_text("none").0).expect("key file");
        let ppk = read_ppk(&broken).expect("PPK form");
        let agent = spawn_pageant(&pageant, &ppk, &environment).expect("start");
        let start = Instant::now();
        let waited = await_key(raw(&agent), &pipe, &ppk.public_blob, PAGEANT_READY);
        println!(
            "OBSERVATION bad MAC: {waited:?} after {:?}",
            start.elapsed()
        );
        assert_eq!(waited, Err(Reason::NotReady));
        end(&agent);
        let _ = unsafe { WaitForSingleObject(raw(&agent), 10_000) };
        // pageant.c `EXT_ADD_PPK` reads only the public part of an encrypted key, and `list_keys` lists it.
        let sealed = fixture.path("sealed.ppk");
        std::fs::write(&sealed, ppk_text("aes256-cbc").0).expect("key file");
        let agent = start_pageant(&plink, &sealed, &environment, PAGEANT_READY)
            .expect("the encrypted key is in the agent list");
        assert_eq!(
            unsafe { WaitForSingleObject(raw(&agent), 0) },
            WAIT_TIMEOUT,
            "Pageant keeps running"
        );
        end(&agent);
    }

    // ---- Connect in a terminal (contract Δ6 `terminal`) ----

    #[test]
    fn the_terminal_passes_each_value_only_in_its_environment() {
        assert_eq!(
            TERMINAL_SCRIPT,
            "if ($env:ARBARETO_DIR) { & $env:ARBARETO_GIT --no-lazy-fetch -C $env:ARBARETO_DIR ls-remote --heads -- $env:ARBARETO_TARGET } else { & $env:ARBARETO_GIT --no-lazy-fetch ls-remote --heads -- $env:ARBARETO_TARGET }",
            "the contract Δ6 script"
        );
        let system = Path::new(r"C:\Windows\System32");
        let base = pairs(&[
            ("PATH", r"C:\bin"),
            ("arbareto_dir", r"C:\stale"),
            ("GIT_SSH_COMMAND", "ssh"),
        ]);
        let git = Path::new(r"C:\Program Files\Git\mingw64\bin\git.exe");
        let plink = Path::new(r"C:\Program Files\PuTTY\plink.exe");
        let target = "ssh://git@example.test:2222/team/repo.git";
        let worktree = Path::new(r"C:\src\it's repo");
        let opened = terminal(system, &base, git, Some(worktree), target, plink);
        assert_eq!(
            opened.program,
            Path::new(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe")
        );
        assert_eq!(
            opened.arguments,
            ["-NoProfile", "-NoExit", "-Command", TERMINAL_SCRIPT]
        );
        let line = String::from_utf16(
            &command_line(&opened.program, &opened.arguments).expect("command line"),
        )
        .expect("UTF-16");
        for value in [
            r"C:\Program Files\Git",
            r"C:\src",
            "example.test",
            "PuTTY",
            "-batch",
        ] {
            assert!(!line.contains(value), "{value} on the command line");
        }
        assert_eq!(
            opened.environment,
            pairs(&[
                ("PATH", r"C:\bin"),
                ("ARBARETO_GIT", r"C:\Program Files\Git\mingw64\bin\git.exe"),
                ("ARBARETO_DIR", r"C:\src\it's repo"),
                ("ARBARETO_TARGET", target),
                ("GIT_SSH_COMMAND", r"'C:\Program Files\PuTTY\plink.exe'"),
                ("GIT_SSH_VARIANT", "plink"),
            ])
        );
        let clone = terminal(system, &base, git, None, target, plink);
        let directory: Vec<&OsString> = clone
            .environment
            .iter()
            .filter(|(name, _)| name == "ARBARETO_DIR")
            .map(|(_, value)| value)
            .collect();
        assert_eq!(directory, [&OsString::new()], "empty without repositoryId");
    }

    #[test]
    fn the_terminal_runs_windows_powershell_from_the_system_folder() {
        let system = system_folder().expect("system folder");
        assert!(
            system.join("kernel32.dll").is_file(),
            "{}",
            system.display()
        );
        if !sandbox() {
            return;
        }
        let Some(folder) = installed() else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let opened = terminal(
            &system,
            &environment,
            &test_exe(),
            None,
            "origin",
            &folder.join("plink.exe"),
        );
        assert_eq!(start_terminal(&opened, &std::env::temp_dir()), Ok(()));
    }

    // ---- The settings operations (contract Δ3, data-model §10) ----

    #[test]
    fn the_default_pull_action_is_pull_and_each_action_round_trips() {
        let mut sync = SyncSettings::default();
        let native = Fake::default();
        assert_eq!(settings_result(&sync)["defaultPullAction"], "pull");
        for action in ["pull-merge", "pull-rebase", "fetch", "fetch-all", "pull"] {
            assert_eq!(
                operate(
                    &mut sync,
                    &native,
                    "setDefaultPullAction",
                    json!({ "action": action })
                ),
                Ok(true)
            );
            assert_eq!(settings_result(&sync)["defaultPullAction"], action);
        }
        assert_eq!(
            operate(
                &mut sync,
                &native,
                "setDefaultPullAction",
                json!({ "action": "rebase" })
            ),
            refused("INVALID_REQUEST")
        );
        assert!(native.calls().is_empty(), "no picker");
    }

    #[test]
    fn plink_needs_its_program_first_and_keeps_it_while_selected() {
        let mut sync = SyncSettings::default();
        let native = Fake::default();
        let plink = json!({ "kind": "plink" });
        assert_eq!(
            operate(&mut sync, &native, "setSshClient", plink.clone()),
            refused("INVALID_REQUEST")
        );
        assert_eq!(sync.ssh_client, SshClient::Git);
        let path = PathBuf::from(r"C:\PuTTY\plink.exe");
        sync.plink_path = Some(path.clone());
        assert_eq!(operate(&mut sync, &native, "setSshClient", plink), Ok(true));
        assert_eq!(settings_result(&sync)["sshClient"], "plink");
        let clear = json!({ "target": "plink" });
        assert_eq!(
            operate(&mut sync, &native, "clearSyncPath", clear.clone()),
            refused("INVALID_REQUEST")
        );
        assert_eq!(sync.plink_path, Some(path));
        assert_eq!(
            operate(&mut sync, &native, "setSshClient", json!({ "kind": "git" })),
            Ok(true)
        );
        assert_eq!(
            operate(&mut sync, &native, "clearSyncPath", clear),
            Ok(true)
        );
        assert_eq!(settings_result(&sync)["plinkPath"], Value::Null);
        assert_eq!(settings_result(&sync)["programs"], json!([]));
    }

    #[test]
    fn choosing_plink_reads_the_pageant_version_before_it_stores_the_path() {
        let fixture = Fixture::new();
        let target = json!({ "target": "plink" });
        let mut sync = SyncSettings::default();
        let lone = Fake {
            file: Some(fixture.path("plink.exe")),
            ..Fake::default()
        };
        assert_eq!(
            operate(&mut sync, &lone, "chooseSyncPath", target.clone()),
            unavailable("missing", "pageant", &fixture.path("pageant.exe"))
        );
        assert_eq!(lone.calls(), ["pick_file plink"]);
        assert_eq!(sync.plink_path, None, "nothing stored");
        assert_eq!(
            operate(
                &mut sync,
                &Fake::default(),
                "chooseSyncPath",
                target.clone()
            ),
            Ok(false),
            "a canceled picker"
        );
        let broken = Fake {
            pick_failure: Some("PICKER_FAILED"),
            ..Fake::default()
        };
        assert_eq!(
            operate(&mut sync, &broken, "chooseSyncPath", target.clone()),
            refused("PICKER_FAILED")
        );
        let Some(folder) = installed() else {
            return;
        };
        let picked = Fake {
            file: Some(folder.join("plink.exe")),
            ..Fake::default()
        };
        assert_eq!(
            operate(&mut sync, &picked, "chooseSyncPath", target),
            Ok(true)
        );
        let result = settings_result(&sync);
        assert_eq!(result["plinkPath"], json!(folder.join("plink.exe")));
        assert_eq!(
            result["programs"],
            json!([
                { "program": "plink", "path": folder.join("plink.exe"), "present": true },
                { "program": "pageant", "path": folder.join("pageant.exe"), "present": true },
                { "program": "puttygen", "path": folder.join("puttygen.exe"), "present": true },
            ])
        );
    }

    #[test]
    fn a_key_file_belongs_to_one_worktree_and_remote_and_a_257th_is_refused_before_the_picker() {
        let fixture = Fixture::new();
        let mut sync = SyncSettings::default();
        let native = Fake {
            file: Some(fixture.path("id.ppk")),
            ..Fake::default()
        };
        let key = |n: usize| format!("{n:064x}");
        for n in 0..KEY_FILE_ENTRIES {
            let payload =
                json!({ "target": "remoteKey", "worktreeKey": key(n), "remote": "origin" });
            assert_eq!(
                operate(&mut sync, &native, "chooseSyncPath", payload),
                Ok(true)
            );
        }
        let again = json!({ "target": "remoteKey", "worktreeKey": key(0), "remote": "origin" });
        assert_eq!(
            operate(&mut sync, &native, "chooseSyncPath", again.clone()),
            Ok(true),
            "the same pair replaces its entry"
        );
        assert_eq!(sync.remote_key_files.len(), KEY_FILE_ENTRIES);
        let picks = native.calls().len();
        let another = json!({ "target": "remoteKey", "worktreeKey": key(0), "remote": "upstream" });
        assert_eq!(
            operate(&mut sync, &native, "chooseSyncPath", another),
            refused("INVALID_REQUEST")
        );
        assert_eq!(native.calls().len(), picks, "no picker for a refused entry");
        assert_eq!(
            operate(&mut sync, &native, "clearSyncPath", again),
            Ok(true)
        );
        assert_eq!(sync.remote_key_files.len(), KEY_FILE_ENTRIES - 1);
        assert_eq!(
            settings_result(&sync)["remoteKeyFiles"][0],
            json!({ "worktreeKey": key(1), "remote": "origin", "path": fixture.path("id.ppk") })
        );
    }

    #[test]
    fn the_settings_hold_only_the_data_model_fields_and_programs_from_os_facts() {
        let fixture = Fixture::new();
        let plink = fixture.path("plink.exe");
        std::fs::write(fixture.path("puttygen.exe"), "a file").expect("file");
        let folder = fixture.path("folder");
        let mut sync = SyncSettings {
            default_pull_action: "fetch-all",
            remote_key_files: vec![KeyFile {
                worktree_key: KEY.to_string(),
                remote: "origin".to_string(),
                path: fixture.path("id.ppk"),
            }],
            last_clone_parent: Some(fixture.path("clones")),
            ..plink_settings(&plink)
        };
        let picked = Fake {
            folder: Some(folder.clone()),
            ..Fake::default()
        };
        assert_eq!(
            operate(
                &mut sync,
                &picked,
                "chooseSyncPath",
                json!({ "target": "cloneFolder" })
            ),
            Ok(true)
        );
        assert_eq!(picked.calls(), ["pick_folder"]);
        assert_eq!(
            operate(&mut sync, &Fake::default(), "readSyncSettings", json!({})),
            Ok(true)
        );
        assert_eq!(
            settings_result(&sync),
            json!({
                "sshClient": "plink",
                "defaultPullAction": "fetch-all",
                "plinkPath": plink,
                "programs": [
                    { "program": "plink", "path": plink, "present": false },
                    { "program": "pageant", "path": fixture.path("pageant.exe"), "present": false },
                    { "program": "puttygen", "path": fixture.path("puttygen.exe"), "present": true },
                ],
                "remoteKeyFiles": [{ "worktreeKey": KEY, "remote": "origin", "path": fixture.path("id.ppk") }],
                "defaultCloneFolder": folder,
                "lastCloneParent": fixture.path("clones"),
            })
        );
        assert_eq!(
            operate(
                &mut sync,
                &Fake::default(),
                "clearSyncPath",
                json!({ "target": "cloneFolder" })
            ),
            Ok(true)
        );
        assert_eq!(sync.default_clone_folder, None);
    }

    #[test]
    fn launch_puttygen_refuses_a_missing_puttygen_and_starts_it_only_in_sandbox() {
        let fixture = Fixture::new();
        let native = Fake::default();
        let mut sync = SyncSettings::default();
        assert_eq!(
            operate(&mut sync, &native, "launchPuttygen", json!({})),
            refused("INVALID_REQUEST"),
            "no plink folder"
        );
        sync.plink_path = Some(fixture.path("plink.exe"));
        assert_eq!(
            operate(&mut sync, &native, "launchPuttygen", json!({})),
            unavailable("missing", "puttygen", &fixture.path("puttygen.exe"))
        );
        if !sandbox() {
            return;
        }
        let Some(folder) = installed() else {
            return;
        };
        sync.plink_path = Some(folder.join("plink.exe"));
        assert_eq!(
            operate(&mut sync, &native, "launchPuttygen", json!({})),
            Ok(true)
        );
    }

    #[test]
    fn the_worktree_key_hashes_the_big_endian_volume_serial_then_the_file_id() {
        let identity = Identity {
            volume_serial: 0x0102_0304_0506_0708,
            file_id: [0xaa; 16],
        };
        let mut bytes = vec![1, 2, 3, 4, 5, 6, 7, 8];
        bytes.extend([0xaa; 16]);
        assert_eq!(worktree_key(&identity), hex(&sha256(&bytes)));
        assert_ne!(
            worktree_key(&identity),
            hex(&sha256(identity_text(&identity).as_bytes())),
            "the hash input is bytes, not the hex text"
        );
    }

    fn identity_text(identity: &Identity) -> String {
        crate::bootstrap::PhysicalIdentity::Windows(*identity).text()
    }
}
