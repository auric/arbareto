// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! The shell side of contract §11 "WSL repositories": distro checks, `wsl.exe` process requests,
//! the mutation anchor, the bootstrap probe, the identity probe, the `fileFacts` probe, and the `wslFiles` text.
//!
//! The §6 WSL frames (`WslRequest` in `src/contracts/channel.ts`; the double in `tests/git/bun-runner.ts` answers the same shapes):
//! - `wslDistros` with a `repositoryDiscovery` context: the context path, and for a WSL prefix the `distros` facts,
//!   `wsl.exe`, and the saved Git of each listed GUID. The service holds only the bootstrap ID, so it routes that path.
//! - `wslProbe` with that context and a listed `distro`: `probe_command` with the Linux path of the context, deadline at most 60 seconds.
//!   The shell binds the `bind_probe` facts and the context identity once. Output that fails a §11 rule binds nothing.
//! - `register` WSL form: only the context ID, the issued `gitInstallationId`, and `confirm: true`.
//!   The shell issues the ID only from the bound facts. The service never names a Linux program.
//! - `register` repository form in a WSL context: the shell reads the context identity again with `identities` first.
//! - `run`, `identity`, `fileFacts`, and `wslFiles` against a WSL Git: `git_command`, `identities`, `file_facts_command`, and `wsl_files_command`.
//!   A mutation starts its anchor before its first Git process.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::num::NonZeroU64;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use serde_json::Value;
use windows::Win32::Foundation::{ERROR_SUCCESS, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_READ, RRF_RT_REG_DWORD, RRF_RT_REG_SZ, RegCloseKey, RegEnumKeyExW,
    RegGetValueW, RegOpenKeyExW,
};
use windows::Win32::System::SystemInformation::GetSystemWindowsDirectoryW;
use windows::Win32::System::Threading::{
    GetExitCodeProcess, TerminateProcess, WaitForMultipleObjects, WaitForSingleObject,
};
use windows::core::{HSTRING, PWSTR, w};

use crate::file_facts::{Read as FactRead, is_component, is_wsl_path};
use crate::file_replace::IGNORE_TARGET_BYTES;
use crate::jobs::Supervisor;
use crate::process_requests::{
    BOOTSTRAP_DEADLINE_MS, Code, Destination, encode_base64, is_identifier, runs_bound_command,
};
use crate::rebase_plan;
use crate::schema::process_reply::{
    FileFactErrorCode, FileFactFileBound, FileFactFileBytes, FileFactLinkTag, FileFactLinkTarget,
    FileFactsReplyFactsItem as Fact, IdentityRefusedReason, WslExit,
    WslFilesResultsResultsItem as FileResult, WslIndexPart, WslIndexResult,
};
use crate::schema::reply;
use crate::settings::SavedWslGit;
use crate::spawn::{Input, SpawnError, SpawnRequest, Spawned, spawn};

/// Contract §11 "Paths and file access": the identity probes run this fixed path.
pub const STAT: &str = "/usr/bin/stat";
/// gaps.md W3 and W4: the `fileFacts` probe and the identity probe run this fixed path. The bootstrap probe checks it.
pub const PERL: &str = "/usr/bin/perl";
/// Contract §5 "Diagnostic bytes retained": 64 KiB per stream. A list call or a probe prints far less.
pub const RETAINED_BYTES: usize = 64 * 1024;
/// Contract §11 "Distro checks": the list calls use the §5 probe deadline. The identity probes and the anchor answer use it too.
const PROBE_DEADLINE: Duration = Duration::from_millis(BOOTSTRAP_DEADLINE_MS);
const INVALID: Code = Code::InvalidRequest;
/// Feature 005 contract Δ6: `src/contracts/limits.ts` `STATUS_LISTING_BYTES`, the largest `submoduleWork` bound.
const STATUS_LISTING_BYTES: usize = 32 * 1024 * 1024;
/// Feature 005 contract Δ6: `src/contracts/limits.ts` `SUBMODULE_WORK_PAGE`, the most `submoduleWork` targets.
const SUBMODULE_WORK_PAGE: usize = 16;
/// Feature 020 contract Δ6: `src/contracts/limits.ts` `COMMIT_MESSAGE_BYTES`, the most bytes of a commit template.
const TEMPLATE_BYTES: usize = 64 * 1024;
/// The registration key of the WSL distros (contract §11 "Distro checks").
const LXSS: &str = r"Software\Microsoft\Windows\CurrentVersion\Lxss";

/// The texts of `src/contracts/wsl-process.json`. The service and the T206 double read the same file.
pub struct Texts {
    pub wrapper: String,
    pub anchor: String,
    pub probe: String,
    /// gaps.md W4: the identity probe, a `/bin/sh` text with `stat`, `perl`, and the paths as arguments.
    pub identity: String,
    /// Feature 013 contract Δ6: the `/bin/sh` text with the pinned `realpath` and one Linux path as arguments.
    pub canonical: String,
    /// gaps.md W3: the Perl `fileFacts` probe.
    pub file_facts: String,
    /// Contract §6 "WSL file work": the Perl `wslFiles` text.
    pub wsl_files: String,
    /// Feature 023 contract Δ6: the Perl text of the `wslFiles` modes `rebasePlan` and `rebasePlanRemove`.
    pub rebase_plan: String,
    /// Feature 020 contract Δ6: the Perl text of the `wslFiles` mode `template`. Its own text keeps the `wslFiles` command line below its limit.
    pub template: String,
    /// Feature 002 contract Δ3 "Matching probe": the `/bin/sh` probe text with the Git path and the probe arguments.
    pub matching_probe: String,
    /// Feature 005 contract Δ11: the `/bin/sh` text of the two-phase `submoduleWork` script.
    pub submodule_work: String,
    /// Feature 026 contract Δ3 "Grep probe": the `/bin/sh` text of one probe run.
    pub grep_probe: String,
}

pub fn texts() -> &'static Texts {
    static TEXTS: OnceLock<Texts> = OnceLock::new();
    TEXTS.get_or_init(|| {
        let file: Value =
            serde_json::from_str(include_str!("../../src/contracts/wsl-process.json"))
                .expect("wsl-process.json is valid JSON");
        let text = |name: &str| {
            file[name]
                .as_array()
                .expect("a line array")
                .iter()
                .map(|line| line.as_str().expect("a line"))
                .collect::<Vec<_>>()
                .join("\n")
        };
        // The Perl texts start with the shared `perlHead` lines. `tests/wsl/wsl-host.ts` `perlText` joins them the same way.
        let perl = |name: &str| format!("{}\n{}", text("perlHead"), text(name));
        Texts {
            wrapper: text("wrapper"),
            anchor: text("anchor"),
            probe: text("probe"),
            identity: text("identity"),
            canonical: text("canonical"),
            file_facts: perl("fileFacts"),
            wsl_files: perl("wslFiles"),
            rebase_plan: perl("rebasePlan"),
            template: perl("template"),
            matching_probe: text("matchingProbe"),
            submodule_work: text("submoduleWork"),
            grep_probe: text("grepProbe"),
        }
    })
}

/// `%SystemRoot%\System32\wsl.exe`. `GetSystemWindowsDirectoryW` gives `%SystemRoot%` without the process environment.
pub fn wsl_program() -> PathBuf {
    let mut buffer = [0u16; 260];
    // SAFETY: the call writes at most the buffer length and returns the written length or the needed size.
    let length = unsafe { GetSystemWindowsDirectoryW(Some(&mut buffer)) } as usize;
    let windows = if length > 0 && length < buffer.len() {
        PathBuf::from(OsString::from_wide(&buffer[..length]))
    } else {
        PathBuf::new()
    };
    windows.join(r"System32\wsl.exe")
}

/// Contract §11 "Process launch": `WSL_UTF8=1` and an empty `WSLENV`, so no Windows variable reaches Linux.
pub fn environment(base: &[(OsString, OsString)]) -> Vec<(OsString, OsString)> {
    let mut environment: Vec<(OsString, OsString)> = base
        .iter()
        .filter(|(name, _)| {
            !name.eq_ignore_ascii_case("WSL_UTF8") && !name.eq_ignore_ascii_case("WSLENV")
        })
        .cloned()
        .collect();
    environment.push(("WSL_UTF8".into(), "1".into()));
    environment.push(("WSLENV".into(), OsString::new()));
    environment
}

/// The stdin of a `wsl.exe` process (contract §6 "Console and input").
#[derive(Clone, Debug)]
pub enum Stdin {
    Closed,
    Bytes(Vec<u8>),
    /// Only the anchor keeps its stdin open until `ended`.
    Open,
}

/// One `wsl.exe` process. `program` is always `wsl_program()` in the product.
#[derive(Clone, Debug)]
pub struct Command {
    pub program: PathBuf,
    pub arguments: Vec<String>,
    pub environment: Vec<(OsString, OsString)>,
    pub stdin: Stdin,
}

impl Command {
    /// Binds a wrapper command to a registered repository: the wrapper checks the Git directory above `directory`, then sets the ceiling.
    /// Git starts only when that directory has the identity `git_directory`. Otherwise the first stdout byte is `UNBOUND`.
    pub fn bind(mut self, directory: &str, git_directory: &WslIdentity) -> Command {
        let id = format!(
            "{} ef53:{}",
            git_directory.inode, git_directory.file_system_id
        );
        self.arguments
            .splice(HEAD..HEAD, strings(&["bind", STAT, directory, &id]));
        self
    }

    /// `wsl: true` gives `CREATE_NO_WINDOW` (contract §6 "Console and input").
    pub fn spawn_request<'a>(&'a self, current_dir: &'a Path) -> SpawnRequest<'a> {
        SpawnRequest {
            program: &self.program,
            arguments: &self.arguments,
            environment: &self.environment,
            current_dir,
            wsl: true,
            input: match &self.stdin {
                Stdin::Closed => Input::Closed,
                Stdin::Bytes(bytes) => Input::Bytes(bytes),
                Stdin::Open => Input::Stream,
            },
        }
    }
}

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|s| s.to_string()).collect()
}

/// The arguments of `shell_command` before `rest`.
const HEAD: usize = 9;

/// `wsl.exe --distribution <distro> --cd / --exec /bin/sh -c <text> sh <rest>`.
fn shell_command(
    distro: &str,
    text: &str,
    rest: &[&str],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Command {
    let mut arguments = strings(&[
        "--distribution",
        distro,
        "--cd",
        "/",
        "--exec",
        "/bin/sh",
        "-c",
        text,
        "sh",
    ]);
    arguments.extend(strings(rest));
    Command {
        program: wsl_program(),
        arguments,
        environment: environment(base),
        stdin,
    }
}

// ---- Distro checks ----

/// A `WSL_UNAVAILABLE` reason that the shell decides (contract §9).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    WslMissing,
    DistroMissing,
    NotWsl2,
}

/// One `HKCU\...\Lxss\{GUID}` key with its `DistributionName` and `Version`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Key {
    pub guid: String,
    pub name: String,
    pub version: u32,
}

/// The two list calls and the keys of the listed names.
#[derive(Debug)]
pub struct Distros {
    pub listed: Vec<String>,
    pub running: Vec<String>,
    pub keys: Vec<Key>,
}

/// The end of one `wsl.exe` process. `exit_code` is `None` when the process did not end by itself.
pub struct Output {
    pub exit_code: Option<u32>,
    pub stdout: Vec<u8>,
}

/// The end of one process with its own deadline. `deadline`: the deadline ended it, and `output` is `None`.
/// `process`: the open handle and the ID of the started process. While the handle is open, the ID cannot identify another process.
pub struct Ended {
    pub output: Option<Output>,
    pub deadline: bool,
    pub process: Option<(OwnedHandle, u32)>,
}

/// The process and registry calls of this module. Tests inject them.
pub trait Host {
    /// Runs one `wsl.exe` process to its end. `None`: it did not start or did not end within the probe deadline.
    fn run(&self, command: &Command) -> Option<Output>;
    fn keys(&self) -> Vec<Key>;
    /// As `run`, with at most `cap` bytes of stdout and the given deadline. An injected host answers as `run`.
    fn run_until(&self, command: &Command, _cap: usize, _deadline: Duration) -> Ended {
        Ended {
            output: self.run(command),
            deadline: false,
            process: None,
        }
    }
    /// The process of one walk (contract §6 "Walks"): as `run_until`, and the set `stop` Event ends that process at once.
    /// It has no default body, so each host decides how a stop ends its process.
    fn run_walk(&self, command: &Command, cap: usize, deadline: Duration, stop: HANDLE) -> Ended;
    /// Starts one streamed Git process of a `run` (contract §11 "Process launch").
    fn start(&self, _command: &Command) -> Result<Spawned, SpawnError> {
        Err(SpawnError::OwnershipFailed)
    }
    /// Starts the anchor of a mutation before its first Git process (contract §11 "Process ownership").
    fn anchor(&self, _command: &Command) -> Result<(), SpawnError> {
        Err(SpawnError::OwnershipFailed)
    }
}

pub fn list_command(running: bool, base: &[(OsString, OsString)]) -> Command {
    let arguments = if running {
        strings(&["--list", "--running", "--quiet"])
    } else {
        strings(&["--list", "--quiet"])
    };
    Command {
        program: wsl_program(),
        arguments,
        environment: environment(base),
        stdin: Stdin::Closed,
    }
}

/// Strict UTF-8, one name per line (contract §11 "Distro checks"). A name holds no control character.
pub fn parse_list(bytes: &[u8]) -> Option<Vec<String>> {
    let text = std::str::from_utf8(bytes).ok()?;
    let mut names = Vec::new();
    for line in text.split('\n') {
        let name = line.strip_suffix('\r').unwrap_or(line);
        if name.chars().any(char::is_control) {
            return None;
        }
        if !name.is_empty() {
            names.push(name.to_string());
        }
    }
    Some(names)
}

/// The key whose `DistributionName` equals the listed name.
pub fn lookup<'a>(keys: &'a [Key], name: &str) -> Result<&'a Key, Reason> {
    let key = keys
        .iter()
        .find(|key| key.name == name)
        .ok_or(Reason::DistroMissing)?;
    if key.version == 2 {
        Ok(key)
    } else {
        Err(Reason::NotWsl2)
    }
}

/// A missing `wsl.exe` or a failed list call gives `wsl-missing`.
pub fn distros(host: &dyn Host, base: &[(OsString, OsString)]) -> Result<Distros, Reason> {
    let list = |running| {
        host.run(&list_command(running, base))
            .filter(|out| out.exit_code == Some(0))
            .and_then(|out| parse_list(&out.stdout))
            .ok_or(Reason::WslMissing)
    };
    let listed = list(false)?;
    let running = list(true)?;
    let keys = host
        .keys()
        .into_iter()
        .filter(|key| listed.contains(&key.name))
        .collect();
    Ok(Distros {
        listed,
        running,
        keys,
    })
}

// ---- Process launch ----

/// The approved Linux Git of one distro and its helper paths (data-model §1).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Installation {
    pub distro: String,
    pub guid: String,
    pub git: String,
    pub systemd_run: String,
    pub systemctl: String,
    pub setsid: String,
    /// The approved `/usr/bin/sha256sum` target (contract §11 "Git per distro").
    pub sha256sum: String,
    /// Feature 013 contract Δ6: the pinned `/usr/bin/realpath` target. Only the WSL Save as check needs it.
    pub realpath: Option<String>,
    /// The probe fact `noexpand 0`: `systemd-run` accepts `--expand-environment=no` (systemd v254 and later).
    pub noexpand: bool,
}

/// The wrapper `<mode>` (contract §11 "Process launch").
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Probe,
    Read,
    Mutation,
    Network,
    /// Feature 002 contract Δ11: `read` with `LC_ALL=C.UTF-8`.
    Search,
    /// Feature 003 contract Δ11: no export beyond `GIT_TERMINAL_PROMPT=0`.
    Remote,
    /// Feature 003 contract Δ11: `GIT_EDITOR=:`.
    Integrate,
    /// Feature 004 contract Δ11: `GIT_EDITOR=:`.
    Mergetool,
    /// Feature 013 contract Δ6: `GIT_EDITOR=:`.
    Difftool,
    /// Feature 027 contract Δ6: `GCM_INTERACTIVE=never SSH_ASKPASS_REQUIRE=never`.
    Background,
    /// Feature 023 plan.md D11: only `rebase_command` runs it, with the plan ID before the program.
    Rebase,
}

impl Mode {
    fn as_str(self) -> &'static str {
        match self {
            Mode::Probe => "probe",
            Mode::Read => "read",
            Mode::Mutation => "mutation",
            Mode::Network => "network",
            Mode::Search => "search",
            Mode::Remote => "remote",
            Mode::Integrate => "integrate",
            Mode::Mergetool => "mergetool",
            Mode::Difftool => "difftool",
            Mode::Background => "background",
            Mode::Rebase => "rebase",
        }
    }
}

/// The anchor matches `arbareto-<operation ID>-*.scope`, so the ID must hold no glob character.
pub fn unit_name(operation_id: &str, n: u32) -> Result<String, Code> {
    if !is_identifier(operation_id) {
        return Err(INVALID);
    }
    Ok(format!("arbareto-{operation_id}-{n}.scope"))
}

/// Contract §11 "Route": the Linux path of a UNC path in `distro`. Both prefixes, both separators, and the
/// letter case of the prefix and of the distro name do not matter. `wslpath -u` drops empty and `.` segments and resolves `..`.
/// `None`: no WSL path of that distro, or a segment with a character in U+F000 to U+F0FF (reason `wsl-path`).
pub fn linux_path(path: &Path, distro: &str) -> Option<String> {
    let text = path.to_str()?;
    let separator = |c: char| c == '\\' || c == '/';
    let mut chars = text.chars();
    if !(chars.next().is_some_and(separator) && chars.next().is_some_and(separator)) {
        return None;
    }
    let mut parts = chars.as_str().split(separator);
    let server = parts.next()?;
    let named = parts.next()?;
    if !(server.eq_ignore_ascii_case("wsl$") || server.eq_ignore_ascii_case("wsl.localhost"))
        || !named.eq_ignore_ascii_case(distro)
    {
        return None;
    }
    let mut segments: Vec<&str> = Vec::new();
    for segment in parts {
        match segment {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            _ if segment
                .chars()
                .any(|c| ('\u{f000}'..='\u{f0ff}').contains(&c)) =>
            {
                return None;
            }
            _ => segments.push(segment),
        }
    }
    Some(format!("/{}", segments.join("/")))
}

/// Feature 004 contract Δ11 `openWorktree`: the UNC form of an absolute Linux path under the server and distro of `root`.
/// `None`: `root` is no WSL path, or a segment is empty, `.`, `..`, or breaks the Windows component rule or the §11 route.
pub fn unc_path(root: &Path, linux: &str) -> Option<PathBuf> {
    let Some(Component::Prefix(prefix)) = root.components().next() else {
        return None;
    };
    let Prefix::UNC(server, distro) = prefix.kind() else {
        return None;
    };
    let segments: Vec<&str> = linux.strip_prefix('/')?.split('/').collect();
    if !is_wsl_path(root)
        || distro.is_empty()
        || !segments.iter().all(|segment| is_component(segment))
    {
        return None;
    }
    let mut path = format!(r"\\{}\{}", server.to_str()?, distro.to_str()?);
    for segment in segments {
        path.push('\\');
        path.push_str(segment);
    }
    // The §11 route back to Linux also refuses a segment with a character in U+F000 to U+F0FF (reason `wsl-path`).
    let path = PathBuf::from(path);
    (linux_path(&path, distro.to_str()?).as_deref() == Some(linux)).then_some(path)
}

/// The bootstrap Git probe. It runs without the wrapper (contract §11 "Git per distro").
/// gaps.md W1: the one argument is the Linux path of the context, which the shell computes by the §11 "Route" rule.
pub fn probe_command(distro: &str, linux_path: &str, base: &[(OsString, OsString)]) -> Command {
    shell_command(distro, &texts().probe, &[linux_path], base, Stdin::Closed)
}

/// The wrapper writes this byte to stdout inside the started scope, before the program starts (contract §11 "Process launch").
pub const STARTED: u8 = b'S';

/// The wrapper writes this byte instead when the `.git` of a bound run does not name the registered Git directory. Git did not start.
pub const UNBOUND: u8 = b'U';

/// The stdout of a wrapper process after its start byte. `None`: the scope did not start, so the program did not run.
pub fn started(stdout: &[u8]) -> Option<&[u8]> {
    stdout.strip_prefix(&[STARTED])
}

/// One program through the wrapper, in its own scope.
#[allow(clippy::too_many_arguments)]
pub fn wrapped(
    installation: &Installation,
    mode: Mode,
    unit: &str,
    index: Option<&str>,
    program: &str,
    arguments: &[String],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Command {
    let mut rest = vec![
        unit,
        mode.as_str(),
        index.unwrap_or(""),
        &installation.systemd_run,
        &installation.systemctl,
        &installation.setsid,
        if installation.noexpand { "1" } else { "" },
        program,
    ];
    rest.extend(arguments.iter().map(String::as_str));
    shell_command(&installation.distro, &texts().wrapper, &rest, base, stdin)
}

/// A Git process. `arguments` are the service arguments, `--no-lazy-fetch` first. `-C` takes the Linux directory.
/// Only a mutation passes an index file (contract §11 "Process launch").
#[allow(clippy::too_many_arguments)]
pub fn git_command(
    installation: &Installation,
    mode: Mode,
    unit: &str,
    index: Option<&str>,
    directory: &str,
    arguments: &[String],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Result<Command, Code> {
    let [first, rest @ ..] = arguments else {
        return Err(INVALID);
    };
    // A directory that starts with `-` would become a Git option.
    if first != "--no-lazy-fetch"
        || !directory.starts_with('/')
        || (index.is_some() && mode != Mode::Mutation)
        || mode == Mode::Rebase
    {
        return Err(INVALID);
    }
    let mut git = strings(&["--no-lazy-fetch", "-C", directory]);
    git.extend(rest.iter().cloned());
    Ok(wrapped(
        installation,
        mode,
        unit,
        index,
        &installation.git,
        &git,
        base,
        stdin,
    ))
}

/// Feature 023 plan.md D11, D13: a Git process with the policy `rebase`. The wrapper takes the plan ID before the program.
/// It derives the plan folder in the distro, because the shell has no fact of the distro `$HOME`.
pub fn rebase_command(
    installation: &Installation,
    unit: &str,
    plan_id: &str,
    directory: &str,
    arguments: &[String],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Result<Command, Code> {
    let [first, rest @ ..] = arguments else {
        return Err(INVALID);
    };
    if first != "--no-lazy-fetch" || !directory.starts_with('/') || !is_identifier(plan_id) {
        return Err(INVALID);
    }
    let mut git = strings(&[&installation.git, "--no-lazy-fetch", "-C", directory]);
    git.extend(rest.iter().cloned());
    Ok(wrapped(
        installation,
        Mode::Rebase,
        unit,
        None,
        plan_id,
        &git,
        base,
        stdin,
    ))
}

/// Feature 005 contract Δ6, Δ11: one Git process of a WSL shadow repository, in mode `read`, with the cwd `directory`.
/// `--git-dir=.git` sets `GIT_DIR` as on Windows, and the wrapper sets `GIT_INDEX_FILE` to `<directory>/.git/<index>`.
pub fn shadow_command(
    installation: &Installation,
    unit: &str,
    directory: &str,
    index: &str,
    arguments: &[String],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Result<Command, Code> {
    let [first, rest @ ..] = arguments else {
        return Err(INVALID);
    };
    if first != "--no-lazy-fetch" || !directory.starts_with('/') {
        return Err(INVALID);
    }
    let mut git = strings(&["--no-lazy-fetch", "-C", directory, "--git-dir=.git"]);
    git.extend(rest.iter().cloned());
    let index = format!("{directory}/.git/{index}");
    Ok(wrapped(
        installation,
        Mode::Read,
        unit,
        Some(&index),
        &installation.git,
        &git,
        base,
        stdin,
    ))
}

/// Feature 002 contract Δ3 "Matching probe", Δ6: the fixed `matchingProbe` text through the wrapper in mode `search`.
/// `arguments`: the probe folder, the tip, the run length `n`, and one or more runs of `n` items, each with `--no-lazy-fetch` first.
pub fn matching_probe_command(
    installation: &Installation,
    unit: &str,
    arguments: &[String],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Result<Command, Code> {
    let [folder, tip, n, runs @ ..] = arguments else {
        return Err(INVALID);
    };
    // The script evaluates `$(($# % count))`. A bash `/bin/sh` runs a command in an array subscript there, so `n` holds only digits.
    let count = Some(n.as_str())
        .filter(|n| is_decimal(n) && !n.starts_with('0'))
        .and_then(|n| n.parse::<usize>().ok())
        .ok_or(INVALID)?;
    if !owned_probe_folder(folder)
        || tip.len() != 40
        || !is_hex(tip)
        || runs.is_empty()
        || runs.len() % count != 0
        || !runs
            .chunks(count)
            .all(|run| run[0] == "--no-lazy-fetch" && !runs_bound_command(run))
    {
        return Err(INVALID);
    }
    let mut script = strings(&["-c", &texts().matching_probe, "sh", &installation.git]);
    script.extend(arguments.iter().cloned());
    Ok(wrapped(
        installation,
        Mode::Search,
        unit,
        None,
        "/bin/sh",
        &script,
        base,
        stdin,
    ))
}

/// A probe folder of the service. It starts with `/`, so `mkdir`, `git init`, and `-C` never read it as an option.
fn owned_probe_folder(folder: &str) -> bool {
    folder
        .strip_prefix("/tmp/arbareto-probe-")
        .is_some_and(is_identifier)
}

/// Feature 026 contract Δ3 "Grep probe": the fixed `grepProbe` text through the wrapper in mode `search`.
/// `arguments`: the probe folder, then the Git arguments of one run, which name that folder in `--git-dir`.
pub fn grep_probe_command(
    installation: &Installation,
    unit: &str,
    arguments: &[String],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Result<Command, Code> {
    let [folder, first, git_dir, ..] = arguments else {
        return Err(INVALID);
    };
    if !owned_probe_folder(folder)
        || first != "--no-lazy-fetch"
        || git_dir.strip_prefix("--git-dir=") != Some(folder)
        || runs_bound_command(&arguments[1..])
    {
        return Err(INVALID);
    }
    let mut script = strings(&["-c", &texts().grep_probe, "sh", &installation.git]);
    script.extend(arguments.iter().cloned());
    Ok(wrapped(
        installation,
        Mode::Search,
        unit,
        None,
        "/bin/sh",
        &script,
        base,
        stdin,
    ))
}

/// Feature 005 contract Δ3 `readSubmoduleWork` "WSL route", Δ6, Δ11: the fixed `submoduleWork` text through the wrapper in mode `read`.
/// `arguments`: the work folder, the phase `a` or `b`, the output bound, and 1 to 16 absolute targets.
pub fn submodule_work_command(
    installation: &Installation,
    unit: &str,
    arguments: &[String],
    base: &[(OsString, OsString)],
    stdin: Stdin,
) -> Result<Command, Code> {
    let [folder, phase, bound, targets @ ..] = arguments else {
        return Err(INVALID);
    };
    // The script evaluates `$((bound + 1))`. A bash `/bin/sh` runs a command in an array subscript there, so the bound holds only digits.
    let bound = Some(bound.as_str())
        .filter(|n| is_decimal(n) && !n.starts_with('0'))
        .and_then(|n| n.parse::<usize>().ok())
        .filter(|n| *n <= STATUS_LISTING_BYTES);
    // Each target starts with `/`, so `-C` never reads it as an option.
    if !owned_probe_folder(folder)
        || !matches!(phase.as_str(), "a" | "b")
        || bound.is_none()
        || targets.is_empty()
        || targets.len() > SUBMODULE_WORK_PAGE
        || !targets.iter().all(|target| target.starts_with('/'))
    {
        return Err(INVALID);
    }
    let mut script = strings(&["-c", &texts().submodule_work, "sh", &installation.git]);
    script.extend(arguments.iter().cloned());
    Ok(wrapped(
        installation,
        Mode::Read,
        unit,
        None,
        "/bin/sh",
        &script,
        base,
        stdin,
    ))
}

/// The anchor runs without the wrapper and without `setsid` (contract §11 "Process ownership").
pub fn anchor_command(
    installation: &Installation,
    operation_id: &str,
    base: &[(OsString, OsString)],
) -> Result<Command, Code> {
    if !is_identifier(operation_id) {
        return Err(INVALID);
    }
    Ok(shell_command(
        &installation.distro,
        &texts().anchor,
        &[&installation.systemctl, operation_id],
        base,
        Stdin::Open,
    ))
}

// ---- Identity ----

/// A WSL identity: the distro GUID, the `statfs` ID, and the inode. It holds no device number (contract §11).
/// A WSL identity in the canonical form of gaps.md W2: the lowercase braced GUID, the GNU `stat -f %i` hex, and the decimal inode.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct WslIdentity {
    pub guid: String,
    pub file_system_id: String,
    pub inode: String,
}

impl WslIdentity {
    /// The identity reply `{"distroGuid","fileSystemId","inode"}` (gaps.md W2).
    #[cfg(test)]
    pub fn reply(&self) -> Value {
        crate::bootstrap::PhysicalIdentity::Wsl(self.clone()).reply()
    }

    /// The identity text `<distroGuid>:<fileSystemId>:<inode>`.
    pub fn text(&self) -> String {
        format!("{}:{}:{}", self.guid, self.file_system_id, self.inode)
    }

    /// The reply form. Any other text is no identity.
    pub fn parse(value: &Value) -> Option<WslIdentity> {
        let object = value.as_object().filter(|object| object.len() == 3)?;
        let field = |key: &str| object.get(key).and_then(Value::as_str);
        let (guid, id, inode) = (
            field("distroGuid")?,
            field("fileSystemId")?,
            field("inode")?,
        );
        (is_guid(guid) && is_file_system_id(id) && is_inode(inode)).then(|| WslIdentity {
            guid: guid.to_string(),
            file_system_id: id.to_string(),
            inode: inode.to_string(),
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// Every type except `ef53` and `v9fs`, or an ID of 0.
    NoFsUuid,
    /// Type `v9fs`, magic `1021997`: a Windows drive.
    MixedLocation,
    /// Perl `stat` set `ENOENT` or `ENOTDIR` (gaps.md W4).
    Absent,
    /// A failed or malformed probe, as a failed `FileIdInfo` call (contract §6).
    Failed,
    /// An operation ID or a path that the request rules refuse.
    Invalid,
}

impl Refusal {
    /// The `reason` of the identity entry. A failed probe and a refused path carry none, as a failed `FileIdInfo` call.
    pub fn reason(self) -> Option<IdentityRefusedReason> {
        match self {
            Refusal::NoFsUuid => Some(IdentityRefusedReason::NoFsUuid),
            Refusal::MixedLocation => Some(IdentityRefusedReason::MixedLocation),
            Refusal::Absent => Some(IdentityRefusedReason::Absent),
            Refusal::Failed | Refusal::Invalid => None,
        }
    }
}

fn is_hex(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn is_decimal(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())
}

/// The `Lxss` subkey form with `A` to `F` folded to lowercase: braces around 8-4-4-4-12 hex digits (gaps.md W2).
pub fn is_guid(text: &str) -> bool {
    let Some(inner) = text.strip_prefix('{').and_then(|t| t.strip_suffix('}')) else {
        return false;
    };
    let groups: Vec<&str> = inner.split('-').collect();
    groups.len() == 5
        && groups
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(group, length)| group.len() == length && is_hex(group))
}

/// GNU `stat -f %i` prints `f_fsid` with `%jx`, so the canonical text has 1 to 16 digits and no leading zero.
fn is_file_system_id(text: &str) -> bool {
    is_hex(text) && text.len() <= 16 && !text.starts_with('0')
}

/// A 64-bit inode number in decimal without a leading zero.
fn is_inode(text: &str) -> bool {
    is_decimal(text) && !text.starts_with('0') && text.parse::<u64>().is_ok()
}

/// One `stat %i` and `stat -f %t:%i` pair. Only type `ef53` derives its ID from the UUID (research R13 P7).
/// Other text than the canonical form is a failed probe (gaps.md W2).
pub fn classify(guid: &str, inode: &str, file_system: &str) -> Result<WslIdentity, Refusal> {
    let (kind, id) = file_system
        .split_once(':')
        .filter(|(kind, id)| is_hex(kind) && is_hex(id))
        .ok_or(Refusal::Failed)?;
    match kind {
        "1021997" => return Err(Refusal::MixedLocation),
        "ef53" if id.bytes().any(|b| b != b'0') => {}
        _ => return Err(Refusal::NoFsUuid),
    }
    if !is_guid(guid) || !is_file_system_id(id) || !is_inode(inode) {
        return Err(Refusal::Failed);
    }
    Ok(WslIdentity {
        guid: guid.to_string(),
        file_system_id: id.to_string(),
        inode: inode.to_string(),
    })
}

/// One output line of the identity probe: `id <inode> <type>:<ID>`, or the Perl `stat` result `absent` or `fail`.
fn identity_line(guid: &str, line: &str) -> Result<WslIdentity, Refusal> {
    if line == "absent" {
        return Err(Refusal::Absent);
    }
    let mut parts = line.split(' ');
    match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some("id"), Some(inode), Some(file_system), None) => classify(guid, inode, file_system),
        _ => Err(Refusal::Failed),
    }
}

/// gaps.md W4: one identity probe for every path of a request, through the wrapper in `probe` mode, in the unit `n`.
/// A path without a leading slash gets `Invalid` and no process sees it. A failed probe gives `Failed` for each other path.
/// `walk`: the stop Event and the deadline of a walk (contract §6 "Walks"). Without it, the probe deadline applies.
pub fn identities(
    host: &dyn Host,
    installation: &Installation,
    operation_id: &str,
    n: u32,
    paths: &[String],
    base: &[(OsString, OsString)],
    walk: Option<(HANDLE, Duration)>,
) -> Vec<Result<WslIdentity, Refusal>> {
    // A path that starts with `-` would become an option.
    let probed: Vec<&String> = paths.iter().filter(|path| path.starts_with('/')).collect();
    let mut lines: Vec<Result<WslIdentity, Refusal>> = Vec::new();
    if !probed.is_empty() {
        let Ok(unit) = unit_name(operation_id, n) else {
            return paths.iter().map(|_| Err(Refusal::Invalid)).collect();
        };
        let mut arguments = strings(&["-c", &texts().identity, "sh", STAT, PERL]);
        arguments.extend(probed.iter().map(|path| (*path).clone()));
        let command = wrapped(
            installation,
            Mode::Probe,
            &unit,
            None,
            "/bin/sh",
            &arguments,
            base,
            Stdin::Closed,
        );
        let output = match walk {
            Some((stop, deadline)) => {
                host.run_walk(&command, RETAINED_BYTES, deadline, stop)
                    .output
            }
            None => host.run(&command),
        };
        let text = output
            .filter(|out| out.exit_code == Some(0))
            .and_then(|out| String::from_utf8(started(&out.stdout)?.to_vec()).ok());
        let found: Vec<&str> = text
            .as_deref()
            .and_then(|text| text.strip_suffix('\n'))
            .map(|text| text.split('\n').collect())
            .unwrap_or_default();
        lines = if found.len() == probed.len() {
            found
                .iter()
                .map(|line| identity_line(&installation.guid, line))
                .collect()
        } else {
            probed.iter().map(|_| Err(Refusal::Failed)).collect()
        };
    }
    let mut lines = lines.into_iter();
    paths
        .iter()
        .map(|path| {
            if path.starts_with('/') {
                lines.next().unwrap_or(Err(Refusal::Failed))
            } else {
                Err(Refusal::Invalid)
            }
        })
        .collect()
}

/// Feature 013 contract Δ6: the `canonical` text through the wrapper in `probe` mode, in the unit `n`.
/// `Some` only for exit 0 and the whole output `canon <path>` and one line end, with an absolute path.
pub fn canonical(
    host: &dyn Host,
    installation: &Installation,
    operation_id: &str,
    n: u32,
    path: &str,
    base: &[(OsString, OsString)],
) -> Option<String> {
    let realpath = installation.realpath.as_deref()?;
    // A path that starts with `-` would become an option.
    if !path.starts_with('/') {
        return None;
    }
    let unit = unit_name(operation_id, n).ok()?;
    let arguments = strings(&["-c", &texts().canonical, "sh", realpath, path]);
    let command = wrapped(
        installation,
        Mode::Probe,
        &unit,
        None,
        "/bin/sh",
        &arguments,
        base,
        Stdin::Closed,
    );
    let output = host.run(&command).filter(|out| out.exit_code == Some(0))?;
    let text = std::str::from_utf8(started(&output.stdout)?).ok()?;
    let path = text.strip_prefix("canon ")?.strip_suffix('\n')?;
    (path.starts_with('/') && !path.contains(['\n', '\0'])).then(|| path.to_string())
}

/// Plan.md D13: whether one Linux path of the distro lies in the repository. `canonical` resolves it in unit `units[0]`.
/// One identity probe in unit `units[1]` then reads the canonical path, each of its parents, and the three `roots`.
/// `Some(true)`: one of them has the identity of a root. `mixed-location` and `no-fs-uuid` count as no match for that
/// path (001 contracts/operations.md:1663). `None`: no pin, no canonical path, or another failed identity.
pub fn save_check(
    host: &dyn Host,
    installation: &Installation,
    operation_id: &str,
    units: [u32; 2],
    roots: &[String; 3],
    linux: &str,
    base: &[(OsString, OsString)],
) -> Option<bool> {
    let canonical = canonical(host, installation, operation_id, units[0], linux, base)?;
    let mut paths = vec![canonical.clone()];
    let mut at = canonical.as_str();
    while at != "/" {
        at = &at[..at.rfind('/')?.max(1)];
        paths.push(at.to_string());
    }
    let chain = paths.len();
    paths.extend(roots.iter().cloned());
    let found = identities(
        host,
        installation,
        operation_id,
        units[1],
        &paths,
        base,
        None,
    );
    let (chain, roots) = found.split_at(chain);
    let roots: Vec<&WslIdentity> = roots
        .iter()
        .map(|root| root.as_ref().ok())
        .collect::<Option<_>>()?;
    for identity in chain {
        match identity {
            Ok(identity) if roots.contains(&identity) => return Some(true),
            Ok(_) | Err(Refusal::NoFsUuid | Refusal::MixedLocation) => {}
            Err(_) => return None,
        }
    }
    Some(false)
}

/// The identity of the Git file from the probe lines `gitfs` and `gitfile` (contract §11 "Git per distro").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitIdentity {
    pub file_system_id: String,
    pub inode: String,
    pub size: String,
    pub modified: String,
}

/// A Git file without a stable file-system ID gives `GIT_UNSUPPORTED` with reason `no-fs-uuid`.
pub fn git_identity(
    file_system: &str,
    file: &str,
) -> Result<GitIdentity, (&'static str, &'static str)> {
    const REFUSED: (&str, &str) = ("GIT_UNSUPPORTED", "no-fs-uuid");
    let (kind, id) = file_system
        .split_once(':')
        .filter(|(kind, id)| is_hex(kind) && is_hex(id))
        .ok_or(REFUSED)?;
    if kind != "ef53" || id.bytes().all(|b| b == b'0') {
        return Err(REFUSED);
    }
    let parts: Vec<&str> = file.split(':').collect();
    let [inode, size, modified] = parts.as_slice() else {
        return Err(REFUSED);
    };
    if ![inode, size, modified].iter().all(|part| is_decimal(part)) {
        return Err(REFUSED);
    }
    Ok(GitIdentity {
        file_system_id: id.to_string(),
        inode: inode.to_string(),
        size: size.to_string(),
        modified: modified.to_string(),
    })
}

/// The facts that the shell binds from one probe that passes every §11 rule (contract §11 "Git per distro").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bound {
    pub installation: Installation,
    /// The version token of `git version <token>`.
    pub version: String,
    pub git_identity: GitIdentity,
    /// The identity of the context path (gaps.md W1). A clone destination binds it after its clone (feature 003 contract Δ6).
    pub identity: Option<WslIdentity>,
}

/// The programs that the probe of `src/contracts/wsl-process.json` resolves.
const PROBED: [&str; 9] = [
    "git",
    "systemd-run",
    "systemctl",
    "setsid",
    "stat",
    "env",
    "perl",
    "sha256sum",
    "realpath",
];
/// The other line kinds of that probe.
const PROBE_FACTS: [&str; 11] = [
    "pathenv", "osid", "version", "gitfs", "gitfile", "scope", "selfs", "selino", "selstat",
    "noexpand", "verbatim",
];
/// Contract §11 "Git per distro": the Git floor.
const MINIMUM_GIT: [u64; 3] = [2, 55, 0];

/// `<major>.<minor>.<patch>` and a suffix without white space, at least the floor.
fn admitted_version(text: &str) -> Option<&str> {
    let token = text.strip_prefix("git version ")?;
    if token.is_empty() || token.contains(char::is_whitespace) {
        return None;
    }
    let mut parts = token.splitn(3, '.');
    let mut numbers = [0u64; 3];
    for (index, number) in numbers.iter_mut().enumerate() {
        let part = parts.next()?;
        // The patch part can carry a suffix, such as `0.rc1`.
        let digits = if index == 2 {
            &part[..part
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(part.len())]
        } else {
            part
        };
        if !is_decimal(digits) {
            return None;
        }
        *number = digits.parse().ok()?;
    }
    (numbers >= MINIMUM_GIT).then_some(token)
}

/// Parses the probe output and applies the §11 rules. Output that fails a rule binds nothing.
/// Each line kind appears at most once, so a line end inside a value cannot replace a fact.
/// Without `identity`, the facts bind without the context identity (feature 003 contract Δ6: a clone destination).
pub fn bind_probe(distro: &str, guid: &str, output: &[u8], identity: bool) -> Option<Bound> {
    let text = std::str::from_utf8(output).ok()?;
    let mut facts: HashMap<String, &str> = HashMap::new();
    for line in text.strip_suffix('\n')?.split('\n') {
        let (kind, rest) = line.split_once(' ')?;
        let (key, value) = match kind {
            "path" | "magic" => {
                let (name, value) = rest.split_once(' ')?;
                (
                    PROBED.contains(&name).then(|| format!("{kind} {name}"))?,
                    value,
                )
            }
            "absent" => (
                PROBED.contains(&rest).then(|| format!("absent {rest}"))?,
                "",
            ),
            _ => (PROBE_FACTS.contains(&kind).then(|| kind.to_string())?, rest),
        };
        if facts.insert(key, value).is_some() {
            return None;
        }
    }
    // The probe prints `absent` only for a program without `path` and `magic` lines.
    let both = |name: &&str| {
        ["path", "magic"]
            .iter()
            .any(|kind| facts.contains_key(&format!("{kind} {name}")))
    };
    if PROBED
        .iter()
        .any(|name| facts.contains_key(&format!("absent {name}")) && both(name))
    {
        return None;
    }
    // Contract §11: only a file that starts with the ELF magic is a Linux program.
    let program = |name: &str| -> Option<String> {
        let path = *facts.get(&format!("path {name}"))?;
        (path.starts_with('/') && facts.get(&format!("magic {name}")) == Some(&"ELF"))
            .then(|| path.to_string())
    };
    let [
        git,
        systemd_run,
        systemctl,
        setsid,
        stat,
        env,
        perl,
        sha256sum,
        realpath,
    ] = PROBED.map(program);
    // Contract Δ6: `realpath` is no required program. Without it, only the WSL Save as check refuses.
    if stat.is_none()
        || env.is_none()
        || perl.is_none()
        || sha256sum.is_none()
        || facts.get("scope") != Some(&"0")
        // T378: a scope with the wrapper flag rule got each probe argument unchanged.
        || facts.get("verbatim") != Some(&"0")
    {
        return None;
    }
    // T378: `noexpand` is the exit status of `systemd-run --expand-environment=no --version`, a decimal from 0 to 255.
    // It sets the wrapper flag rule. `verbatim` proves the result.
    let noexpand = match *facts.get("noexpand")? {
        "0" => true,
        status
            if is_decimal(status) && !status.starts_with('0') && status.parse::<u8>().is_ok() =>
        {
            false
        }
        _ => return None,
    };
    let version = admitted_version(facts.get("version")?)?.to_string();
    let git_identity = git_identity(facts.get("gitfs")?, facts.get("gitfile")?).ok()?;
    // gaps.md W1: the context identity binds with the Git facts, or nothing binds.
    let identity = if identity {
        if facts.get("selstat") != Some(&"ok") {
            return None;
        }
        Some(classify(guid, facts.get("selino")?, facts.get("selfs")?).ok()?)
    } else {
        None
    };
    Some(Bound {
        installation: Installation {
            distro: distro.to_string(),
            guid: guid.to_string(),
            git: git?,
            systemd_run: systemd_run?,
            systemctl: systemctl?,
            setsid: setsid?,
            sha256sum: sha256sum?,
            realpath,
            noexpand,
        },
        version,
        git_identity,
        identity,
    })
}

// ---- WSL `fileFacts` (gaps.md W3) ----

/// Contract §5 "File facts": 1 MiB per file and 8 MiB per request.
const FACT_FILE_BYTES: usize = 1_048_576;
/// Feature 026 contract Δ2: `BLAME_FILE_BYTES`, the bound of a `large` content read.
const FACT_LARGE_BYTES: usize = 4_194_304;
const FACT_TOTAL_BYTES: usize = 8_388_608;
/// A Linux link text has at most `PATH_MAX` − 1 bytes.
const LINK_TARGET_BYTES: usize = 4_095;
/// The stdout cap of one request after the start byte: the data bytes, and 64 entries of a link text and their record tokens.
pub const FACTS_OUTPUT_BYTES: usize = FACT_TOTAL_BYTES + 64 * (LINK_TARGET_BYTES + 64);
/// The `error` codes of contract §6 "File facts".
const FACT_ERRORS: [&str; 3] = ["access-denied", "io-error", "other-error"];

/// One request entry: the root index (0 worktree root, 1 Git directory, 2 common directory) and the components.
pub struct FactEntry {
    pub root: usize,
    pub path: Vec<String>,
}

/// The Perl probe through the wrapper in `probe` mode. The arguments are the read bits and the three Linux roots.
/// The read bits are `digest` (1) and the feature 008 `detail` (2) and `stream` (4) of contract Δ6.
/// The feature 026 `large` (8) raises the file bound of the text (contract Δ2).
/// A `stream` digest runs inside the distro, so the arguments then hold the approved `sha256sum`.
/// With `index`, they hold the approved `sha256sum` and the shared index hash (contract §6 "Index digest in a read").
/// Stdin holds each entry as its root index, its component count, and its components, each ended by NUL.
#[allow(clippy::too_many_arguments)]
pub fn file_facts_command(
    installation: &Installation,
    unit: &str,
    digest: bool,
    read: FactRead,
    roots: &[String; 3],
    entries: &[FactEntry],
    index: Option<Option<&str>>,
    base: &[(OsString, OsString)],
) -> Command {
    let mut input = Vec::new();
    for entry in entries {
        let head = [entry.root.to_string(), entry.path.len().to_string()];
        for token in head.iter().chain(&entry.path) {
            input.extend_from_slice(token.as_bytes());
            input.push(0);
        }
    }
    let bits = u8::from(digest)
        | u8::from(read.detail) << 1
        | u8::from(read.stream) << 2
        | u8::from(read.large) << 3;
    let mut arguments = strings(&["-e", &texts().file_facts, "--", &bits.to_string()]);
    arguments.extend(roots.iter().cloned());
    if read.stream {
        arguments.push(installation.sha256sum.clone());
    } else if let Some(shared) = index {
        arguments.push(installation.sha256sum.clone());
        arguments.extend(shared.map(str::to_string));
    }
    wrapped(
        installation,
        Mode::Probe,
        unit,
        None,
        PERL,
        &arguments,
        base,
        Stdin::Bytes(input),
    )
}

/// The record grammar: NUL-ended ASCII tokens, and `N` raw bytes after a length token.
struct Records<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Records<'a> {
    fn token(&mut self) -> Option<&'a str> {
        let end = self.at + self.bytes[self.at..].iter().position(|&b| b == 0)?;
        let token = std::str::from_utf8(&self.bytes[self.at..end]).ok()?;
        self.at = end + 1;
        (!token.is_empty() && token.bytes().all(|b| b.is_ascii_graphic())).then_some(token)
    }

    fn number<T: std::str::FromStr>(&mut self) -> Option<T> {
        let text = self.token()?;
        let digits = text.strip_prefix('-').unwrap_or(text);
        (is_decimal(digits) && (digits == "0" || !digits.starts_with('0')) && text != "-0")
            .then(|| text.parse().ok())
            .flatten()
    }

    fn flag(&mut self) -> Option<bool> {
        match self.token()? {
            "1" => Some(true),
            "0" => Some(false),
            _ => None,
        }
    }

    fn raw(&mut self, length: usize) -> Option<&'a [u8]> {
        let end = self
            .at
            .checked_add(length)
            .filter(|&end| end <= self.bytes.len())?;
        let raw = &self.bytes[self.at..end];
        self.at = end;
        Some(raw)
    }
}

/// The feature 008 `detail` facts of a WSL file (data-model §3 `working`): the whole `st_mode`, `st_uid`, `st_gid`, `st_nlink`, and `xattr`.
/// `own` is `st_uid == $>` in the distro, the rule of the `replace` owner check (plan.md D9).
struct Detail {
    mode: u32,
    uid: u32,
    gid: u32,
    links: NonZeroU64,
    xattr: bool,
    own: bool,
}

fn detail_record(records: &mut Records) -> Option<Detail> {
    Some(Detail {
        mode: records.number()?,
        uid: records.number()?,
        gid: records.number()?,
        links: records
            .number::<u64>()
            .filter(|&n| n < (1 << 53))
            .and_then(NonZeroU64::new)?,
        xattr: records.flag()?,
        own: records.flag()?,
    })
}

/// One fact of contract §6 "File facts" from one record. `total` counts the digested bytes of the request.
/// With `read.stream`, the record carries the SHA-256 of the distro and no file bytes (contract Δ6, Δ11).
fn fact(
    records: &mut Records,
    components: usize,
    digest: bool,
    read: FactRead,
    total: &mut usize,
) -> Option<Fact> {
    Some(match records.token()? {
        "absent" => Fact::Absent,
        "other" => Fact::Other,
        "directory" => Fact::Directory {
            executable: Some(records.flag()?),
        },
        "link" => {
            let component: usize = records.number()?;
            let length: usize = records.number()?;
            if !(1..=components).contains(&component) || !(1..=LINK_TARGET_BYTES).contains(&length)
            {
                return None;
            }
            match std::str::from_utf8(records.raw(length)?) {
                // A target outside the `Text` rule is malformed output.
                Ok(target) => {
                    let relative = !target.starts_with('/');
                    let target = FileFactLinkTarget::try_from(target).ok()?;
                    reply::link_fact(
                        component,
                        Some((FileFactLinkTag::Symlink, target, relative)),
                    )
                }
                Err(_) => reply::link_fact(component, None),
            }
        }
        "file" => {
            let size: u64 = records.number().filter(|&size| size < (1 << 53))?;
            // Perl `lstat` gives `st_mtime` in seconds only.
            let modified: i64 = records.number()?;
            let last_write = modified.checked_mul(1_000_000_000)?;
            let (owner, executable) = (records.flag()?, records.flag()?);
            let detail = if read.detail {
                Some(detail_record(records)?)
            } else {
                None
            };
            let bounded = digest && !read.stream;
            let (bound, digested, bytes) = match (records.token()?, digest) {
                ("none", false) => (None, None, None),
                ("sha256", true) if read.stream => {
                    (None, Some(reply::digest(&hex64(records)?)), None)
                }
                ("file-bytes", true) if bounded => (Some(FileFactFileBound::FileBytes), None, None),
                ("total-bytes", true) if bounded => {
                    (Some(FileFactFileBound::TotalBytes), None, None)
                }
                ("data", true) if bounded => {
                    let bound = if read.large {
                        FACT_LARGE_BYTES
                    } else {
                        FACT_FILE_BYTES
                    };
                    let length: usize = records.number().filter(|&n| n <= bound)?;
                    *total = total
                        .checked_add(length)
                        .filter(|&n| n <= FACT_TOTAL_BYTES)?;
                    let data = records.raw(length)?;
                    let sha256 = crate::settings::sha256(data);
                    // Feature 005 contract Δ6 `content`: the same bytes that the digest takes.
                    let bytes = if read.content {
                        Some(FileFactFileBytes::try_from(encode_base64(data)).ok()?)
                    } else {
                        None
                    };
                    (
                        None,
                        Some(reply::digest(&crate::settings::hex(&sha256))),
                        bytes,
                    )
                }
                _ => return None,
            };
            Fact::File {
                attributes: None,
                creation_time: None,
                dacl: None,
                exact_name: None,
                gid: detail.as_ref().map(|d| d.gid),
                group: None,
                links: detail.as_ref().map(|d| d.links),
                mode: detail.as_ref().map(|d| d.mode),
                owner: None,
                uid: detail.as_ref().map(|d| d.uid),
                xattr: detail.as_ref().map(|d| d.xattr),
                own: detail.as_ref().map(|d| d.own),
                bound,
                bytes,
                digest: digested,
                executable: Some(executable),
                last_write: reply::last_write(last_write),
                owner_execute: Some(owner),
                size: i64::try_from(size).ok()?,
            }
        }
        "error" => {
            let component: usize = records.number().filter(|&c| c <= components)?;
            let code = records.token().filter(|code| FACT_ERRORS.contains(code))?;
            let code = code.parse::<FileFactErrorCode>().ok()?;
            reply::error_fact(component, code)
        }
        _ => return None,
    })
}

/// Maps the probe output to one fact per entry, and with `index` (`Some(shared)`) to the index result after them.
/// A failed check, an exit status other than 0, no start byte, or output past the cap gives each entry and the index `error`
/// with component 0 and code `other-error` (gaps.md W3). The shell never parses stderr.
pub fn file_facts_reply(
    output: Option<Output>,
    entries: &[FactEntry],
    digest: bool,
    read: FactRead,
    index: Option<bool>,
) -> (Vec<Fact>, Option<WslIndexResult>) {
    parse_file_facts(output, entries, digest, read, index).unwrap_or_else(|| {
        let facts = entries
            .iter()
            .map(|_| reply::error_fact(0, FileFactErrorCode::OtherError))
            .collect();
        (facts, index.map(|_| reply::index_failed(0, "other-error")))
    })
}

/// The facts of a full probe reply. `None`: a failed check, an exit status other than 0, no start byte, or output past the cap.
pub fn parse_file_facts(
    output: Option<Output>,
    entries: &[FactEntry],
    digest: bool,
    read: FactRead,
    index: Option<bool>,
) -> Option<(Vec<Fact>, Option<WslIndexResult>)> {
    output
        .filter(|out| out.exit_code == Some(0))
        .and_then(|out| {
            let bytes = started(&out.stdout).filter(|bytes| bytes.len() <= FACTS_OUTPUT_BYTES)?;
            let mut records = Records { bytes, at: 0 };
            let mut total = 0;
            let facts: Vec<Fact> = entries
                .iter()
                .map(|entry| fact(&mut records, entry.path.len(), digest, read, &mut total))
                .collect::<Option<_>>()?;
            let found = match index {
                Some(shared) => {
                    let kind = records.token()?;
                    Some(index_record(&mut records, kind, shared)?)
                }
                None => None,
            };
            (records.at == bytes.len()).then_some((facts, found))
        })
}

// ---- WSL `wslFiles` (contract §6 "WSL file work") ----

/// The §5 bound of a `wslFiles` request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileBound {
    Compared,
    Whole,
    Index,
}

impl FileBound {
    pub fn name(self) -> &'static str {
        match self {
            FileBound::Compared => "COMPARED_RAW_VERSION_BYTES",
            FileBound::Whole => "WHOLE_FILE_STAGE_INPUT_BYTES",
            FileBound::Index => "MUTATION_RAW_INDEX_BYTES",
        }
    }

    /// Contract §5: the byte value of the bound.
    fn bytes(self) -> u64 {
        match self {
            FileBound::Compared => 1_048_576,
            FileBound::Whole => 536_870_912,
            FileBound::Index => 67_108_864,
        }
    }
}

/// The stdout cap of one `wslFiles` request after the start byte: 64 link texts and their record tokens.
pub const WSL_FILES_OUTPUT_BYTES: usize = 64 * (LINK_TARGET_BYTES + 256);

/// One checked `wslFiles` request. `entries` hold the walked entries, and `fields` the mode fields after them, in stdin order.
pub struct FilesRequest {
    pub mode: &'static str,
    pub bound: FileBound,
    pub entries: Vec<FactEntry>,
    pub fields: Vec<String>,
    /// `indexDigest` with `sharedIndex`: the result holds a shared part.
    pub shared: bool,
    /// Feature 023 contract Δ6: the plan files of `rebasePlan`, without `editor.sh`. `fields` holds the plan ID.
    pub files: Vec<(String, Vec<u8>)>,
}

/// The Perl text through the wrapper in `probe` mode. The arguments are the mode, the three Linux roots, the approved Git, and the approved `sha256sum`.
/// Stdin holds the bound in bytes, the entries, and the mode fields, each ended by NUL.
pub fn wsl_files_command(
    installation: &Installation,
    unit: &str,
    roots: &[String; 3],
    request: &FilesRequest,
    base: &[(OsString, OsString)],
) -> Command {
    if matches!(request.mode, "rebasePlan" | "rebasePlanRemove") {
        return plan_command(installation, unit, request, base);
    }
    if request.mode == "template" {
        return wrapped(
            installation,
            Mode::Probe,
            unit,
            None,
            PERL,
            &[
                strings(&["-e", &texts().template, "--", &roots[0], &installation.git]),
                request.fields.clone(),
            ]
            .concat(),
            base,
            Stdin::Closed,
        );
    }
    let mut tokens = vec![request.bound.bytes().to_string()];
    for entry in &request.entries {
        tokens.push(entry.root.to_string());
        tokens.push(entry.path.len().to_string());
        tokens.extend(entry.path.iter().cloned());
    }
    tokens.extend(request.fields.iter().cloned());
    let mut input = Vec::new();
    for token in &tokens {
        input.extend_from_slice(token.as_bytes());
        input.push(0);
    }
    let mut arguments = strings(&["-e", &texts().wsl_files, "--", request.mode]);
    arguments.extend(roots.iter().cloned());
    arguments.push(installation.git.clone());
    arguments.push(installation.sha256sum.clone());
    wrapped(
        installation,
        Mode::Probe,
        unit,
        None,
        PERL,
        &arguments,
        base,
        Stdin::Bytes(input),
    )
}

/// Feature 023 contract Δ6: the `rebasePlan` text through the wrapper in `probe` mode. The one argument is the mode.
/// Stdin holds the plan ID. For a write, the file count follows, then the name, the size, and the raw bytes of each file.
/// The first file is `editor.sh` of the shell.
fn plan_command(
    installation: &Installation,
    unit: &str,
    request: &FilesRequest,
    base: &[(OsString, OsString)],
) -> Command {
    let mut input = Vec::new();
    let mut token = |text: &str, raw: &[u8]| {
        input.extend_from_slice(text.as_bytes());
        input.push(0);
        input.extend_from_slice(raw);
    };
    for field in &request.fields {
        token(field, b"");
    }
    if request.mode == "rebasePlan" {
        token(&(request.files.len() + 1).to_string(), b"");
        token(rebase_plan::PROGRAM, b"");
        let program = rebase_plan::program().as_bytes();
        token(&program.len().to_string(), program);
        for (name, bytes) in &request.files {
            token(name, b"");
            token(&bytes.len().to_string(), bytes);
        }
    }
    wrapped(
        installation,
        Mode::Probe,
        unit,
        None,
        PERL,
        &strings(&["-e", &texts().rebase_plan, "--", request.mode]),
        base,
        Stdin::Bytes(input),
    )
}

fn hex64(records: &mut Records) -> Option<String> {
    let text = records.token()?;
    (text.len() == 64 && is_hex(text)).then(|| text.to_string())
}

fn safe_size(records: &mut Records) -> Option<i64> {
    records
        .number::<i64>()
        .filter(|&n| (0..(1 << 53)).contains(&n))
}

fn code_token(records: &mut Records) -> Option<&'static str> {
    let code = records.token()?;
    FACT_ERRORS.iter().copied().find(|&known| known == code)
}

fn error_result(records: &mut Records, components: usize) -> Option<FileResult> {
    let component: usize = records.number().filter(|&c| c <= components)?;
    let code = code_token(records)?;
    Some(reply::wsl_error(component, code))
}

/// `exit <n>` or `signal <n>`: `$?` after `close` (perlvar).
fn exit_form(records: &mut Records) -> Option<WslExit> {
    let form = records.token()?;
    let n: u64 = records.number()?;
    match form {
        "exit" => Some(WslExit::ExitCode(u8::try_from(n).ok()?)),
        "signal" if (1..=127).contains(&n) => Some(WslExit::Signal(NonZeroU64::new(n)?)),
        _ => None,
    }
}

fn index_part(records: &mut Records) -> Option<WslIndexPart> {
    Some(match records.token()? {
        "absent" => WslIndexPart::Absent,
        "bound" => WslIndexPart::Bound,
        "digest" => {
            let size = safe_size(records)?;
            reply::index_digest(size, &hex64(records)?)
        }
        "error" => reply::index_error(code_token(records)?),
        _ => return None,
    })
}

/// The `index` record of `indexDigest` and of a `fileFacts` request with `index`. `kind` is its first token.
fn index_record(records: &mut Records, kind: &str, shared: bool) -> Option<WslIndexResult> {
    match kind {
        "error" => {
            let component: usize = records.number().filter(|&c| c == 0)?;
            Some(reply::index_failed(component, code_token(records)?))
        }
        "index" => {
            let index = index_part(records)?;
            let shared = if shared {
                Some(index_part(records)?)
            } else {
                None
            };
            Some(WslIndexResult::Index {
                index,
                shared_index: shared,
            })
        }
        _ => None,
    }
}

/// One result of a walked entry: a fact kind, or a file with its digest or the bound name.
fn entry_result(
    records: &mut Records,
    kind: &str,
    components: usize,
    bound: &str,
) -> Option<FileResult> {
    Some(match kind {
        "absent" => FileResult::Absent,
        "other" => FileResult::Other,
        "directory" => FileResult::Directory,
        "error" => return error_result(records, components),
        "link" => {
            let component: usize = records.number()?;
            let length: usize = records.number()?;
            if !(1..=components).contains(&component) || !(1..=LINK_TARGET_BYTES).contains(&length)
            {
                return None;
            }
            let target = records.raw(length)?;
            reply::wsl_link(component, (component == components).then_some(target))
        }
        "file" => {
            let size = safe_size(records)?;
            let changed = records.flag()?;
            match records.token()? {
                "bound" => reply::wsl_file(size, changed, Err(bound)),
                "sha256" => reply::wsl_file(size, changed, Ok(&hex64(records)?)),
                _ => return None,
            }
        }
        _ => return None,
    })
}

/// One record of a mode (contract §6 "WSL file work"). `None`: the record breaks its form.
fn files_result(records: &mut Records, request: &FilesRequest, at: usize) -> Option<FileResult> {
    let kind = records.token()?;
    let components = request.entries.get(at).map_or(0, |entry| entry.path.len());
    match (request.mode, kind) {
        ("digest", _) => entry_result(records, kind, components, request.bound.name()),
        ("hashObject", "object") => {
            let size = safe_size(records)?;
            let sha256 = hex64(records)?;
            let oid = records.token()?;
            let oid = match oid {
                "none" => None,
                _ if (oid.len() == 40 || oid.len() == 64) && is_hex(oid) => Some(oid),
                _ => return None,
            };
            let (git, hash) = (exit_form(records)?, exit_form(records)?);
            Some(reply::wsl_object(size, &sha256, oid, git, hash))
        }
        // A file result of `hashObject` holds only the bound.
        ("hashObject", _) => entry_result(records, kind, components, request.bound.name())
            .filter(|result| !matches!(result, FileResult::File { bound: None, .. })),
        ("catFile", "blob") => {
            let size = safe_size(records)?;
            let sha256 = hex64(records)?;
            let over = records.flag()?;
            let (git, hash) = (exit_form(records)?, exit_form(records)?);
            Some(reply::wsl_blob(size, &sha256, over, git, hash))
        }
        ("indexDigest", _) => match index_record(records, kind, request.shared)? {
            WslIndexResult::Index {
                index,
                shared_index,
            } => Some(FileResult::Index {
                index,
                shared_index,
            }),
            WslIndexResult::Error { code, component } => Some(reply::wsl_error(
                usize::try_from(component).ok()?,
                &code.to_string(),
            )),
        },
        ("lock", "lock") => {
            let device: u64 = records.number()?;
            let inode: u64 = records.number()?;
            Some(reply::wsl_lock(device, inode))
        }
        ("lock", "locked") => Some(FileResult::Locked),
        ("candidate", "candidate") => {
            let mut copy = || -> Option<(i64, String, i64)> {
                Some((safe_size(records)?, hex64(records)?, records.number()?))
            };
            let (index, candidate) = (copy()?, copy()?);
            Some(reply::wsl_candidate(index, candidate))
        }
        ("candidate", "absent") => Some(FileResult::Absent),
        ("candidate", "bound") => Some(FileResult::Bound),
        ("publish", "published") => {
            let size = safe_size(records)?;
            Some(reply::wsl_published(size, &hex64(records)?))
        }
        ("publish", "mismatch") => Some(FileResult::Mismatch),
        ("publish" | "remove", "notOwned") => Some(FileResult::NotOwned),
        ("remove", "removed") => Some(FileResult::Removed),
        ("tool", "toolFile") => Some(FileResult::ToolFile {
            regular: records.flag()?,
        }),
        ("template", "template") => {
            let length = records.number()?;
            let path = std::str::from_utf8(records.raw(length)?).ok()?;
            let file = match records.token()? {
                "data" => {
                    let length = records.number().filter(|&n| n <= TEMPLATE_BYTES)?;
                    Ok(records.raw(length)?)
                }
                state @ ("missing" | "not-file" | "too-large" | "access-denied" | "io-error"
                | "other-error") => Err(state),
                _ => return None,
            };
            reply::wsl_template(path, file)
        }
        ("template", "absent") => Some(FileResult::Absent),
        ("rebasePlan", "written") => {
            let length: usize = records.number()?;
            if !(1..=LINK_TARGET_BYTES).contains(&length) {
                return None;
            }
            reply::wsl_written(std::str::from_utf8(records.raw(length)?).ok()?)
        }
        ("rebasePlanRemove", "removed") => Some(FileResult::Removed),
        ("rebasePlanRemove", "absent") => Some(FileResult::Absent),
        (_, "error") => error_result(records, 0),
        _ => None,
    }
}

/// One result per `digest` entry, or one result for another mode. A failed check, an exit status other than 0, no start byte,
/// or output past the cap gives each result `error` with component 0 and code `other-error` (contract §6 "WSL file work").
/// The shell never parses stderr.
pub fn wsl_files_reply(output: Option<Output>, request: &FilesRequest) -> Vec<FileResult> {
    let count = if request.mode == "digest" {
        request.entries.len()
    } else {
        1
    };
    let parsed = output
        .filter(|out| out.exit_code == Some(0))
        .and_then(|out| {
            let bytes =
                started(&out.stdout).filter(|bytes| bytes.len() <= WSL_FILES_OUTPUT_BYTES)?;
            let mut records = Records { bytes, at: 0 };
            let results: Option<Vec<FileResult>> = (0..count)
                .map(|at| files_result(&mut records, request, at))
                .collect();
            results.filter(|_| records.at == bytes.len())
        });
    parsed.unwrap_or_else(|| {
        (0..count)
            .map(|_| reply::wsl_error(0, "other-error"))
            .collect()
    })
}

// ---- Feature 003 `destinationFacts` (contract Δ6, Δ11) ----

/// The stdout cap of a `destination` check after the start byte: one record of a kind or of an error code.
pub const DESTINATION_OUTPUT_BYTES: usize = 64;

/// The `wslFiles` text in mode `destination` through the wrapper in `probe` mode: `lstat`, then one `readdir` entry check.
/// The mode reads no root, so the roots are `/`. Stdin holds the Linux path of the destination, ended by NUL.
pub fn destination_command(
    installation: &Installation,
    unit: &str,
    linux: &str,
    base: &[(OsString, OsString)],
) -> Command {
    let mut input = linux.as_bytes().to_vec();
    input.push(0);
    let mut arguments = strings(&["-e", &texts().wsl_files, "--", "destination", "/", "/", "/"]);
    arguments.push(installation.git.clone());
    arguments.push(installation.sha256sum.clone());
    wrapped(
        installation,
        Mode::Probe,
        unit,
        None,
        PERL,
        &arguments,
        base,
        Stdin::Bytes(input),
    )
}

/// The one record of mode `destination`. A failed check, an exit status other than 0, no start byte,
/// or another form gives `error` with `other-error`, as for each `wslFiles` mode. The shell never parses stderr.
pub fn destination_reply(output: Option<Output>) -> Destination {
    let parsed = output
        .filter(|out| out.exit_code == Some(0))
        .and_then(|out| {
            let bytes =
                started(&out.stdout).filter(|bytes| bytes.len() <= DESTINATION_OUTPUT_BYTES)?;
            let mut records = Records { bytes, at: 0 };
            let facts = match records.token()? {
                "absent" => Destination::Absent,
                "empty" => Destination::Empty,
                "not-empty" => Destination::NotEmpty,
                "file" => Destination::File,
                "other" => Destination::Other,
                "error" => {
                    records
                        .number::<usize>()
                        .filter(|&component| component == 0)?;
                    Destination::Error(code_token(&mut records)?)
                }
                _ => return None,
            };
            (records.at == bytes.len()).then_some(facts)
        });
    parsed.unwrap_or(Destination::Error("other-error"))
}

// ---- Feature 005 `fileDelete`, `fileReplace`, shadow scratch (contract Δ6, Δ11) ----

/// The stdout cap of a `delete` or `replace` request after the start byte: one short record per entry and folder.
pub const DELETE_OUTPUT_BYTES: usize = 64 * (64 + 64);
/// The stdout cap of a `scratch` request: `created`/`removed`, or the `sweep` names of the distro user.
pub const SCRATCH_OUTPUT_BYTES: usize = 64 * (LINK_TARGET_BYTES + 64);

/// The review fact of one WSL delete entry (contract Δ6). A WSL link is a symlink with a target.
pub enum WslDeleteExpected {
    /// `last_write` is `st_mtime` in whole nanoseconds, as the `fileFacts` fact gives it.
    File {
        size: u64,
        last_write: i64,
        digest: Option<String>,
    },
    Link {
        target: String,
    },
}

/// One WSL delete entry: the root index, the path components, and the review fact.
pub struct WslDeleteEntry {
    pub root: usize,
    pub path: Vec<String>,
    pub expected: WslDeleteExpected,
}

/// The `wslFiles` text in mode `delete` through the wrapper. Stdin holds the entries then the folders.
/// Feature 025 contract Δ6: `tree` is the component count and the inode of the reviewed folder. Another inode there deletes nothing.
pub fn delete_command(
    installation: &Installation,
    unit: &str,
    roots: &[String; 3],
    entries: &[WslDeleteEntry],
    folders: &[(usize, Vec<String>)],
    tree: Option<(usize, &str)>,
    base: &[(OsString, OsString)],
) -> Command {
    let (depth, inode) = tree.unwrap_or((0, "-"));
    let mut tokens: Vec<String> = vec![
        entries.len().to_string(),
        depth.to_string(),
        inode.to_string(),
    ];
    for entry in entries {
        tokens.push(entry.root.to_string());
        tokens.push(entry.path.len().to_string());
        tokens.extend(entry.path.iter().cloned());
        match &entry.expected {
            WslDeleteExpected::File {
                size,
                last_write,
                digest,
            } => {
                tokens.push("file".to_string());
                tokens.push(size.to_string());
                tokens.push(last_write.to_string());
                tokens.push(digest.clone().unwrap_or_else(|| "-".to_string()));
            }
            WslDeleteExpected::Link { target } => {
                tokens.push("link".to_string());
                tokens.push(target.clone());
            }
        }
    }
    tokens.push(folders.len().to_string());
    for (root, path) in folders {
        tokens.push(root.to_string());
        tokens.push(path.len().to_string());
        tokens.extend(path.iter().cloned());
    }
    files_perl(installation, unit, "delete", roots, tokens, base)
}

/// One `delete` reply: a result per entry in order, then a result per folder.
/// The process unlinks inside the walk, so an exit status other than 0, no start byte, or another form gives `None`:
/// the outcome is unknown, and the request replies `interrupted` (contract Δ6, Δ11).
pub fn delete_reply(
    output: Option<Output>,
    entries: usize,
    folders: usize,
) -> Option<(
    Vec<crate::file_delete::EntryResult>,
    Vec<crate::file_delete::FolderResult>,
)> {
    use crate::file_delete::{EntryResult as E, FolderResult as F};
    let out = output.filter(|out| out.exit_code == Some(0))?;
    let bytes = started(&out.stdout).filter(|b| b.len() <= DELETE_OUTPUT_BYTES)?;
    let mut records = Records { bytes, at: 0 };
    let entry_results: Vec<E> = (0..entries)
        .map(|_| delete_entry_record(&mut records))
        .collect::<Option<_>>()?;
    let folder_results: Vec<F> = (0..folders)
        .map(|_| delete_folder_record(&mut records))
        .collect::<Option<_>>()?;
    (records.at == bytes.len()).then_some((entry_results, folder_results))
}

fn delete_entry_record(records: &mut Records) -> Option<crate::file_delete::EntryResult> {
    use crate::file_delete::EntryResult as E;
    Some(match records.token()? {
        "deleted" => E::Deleted,
        "stale" => E::Stale,
        "absent" => E::Absent,
        "not-regular" => E::NotRegular,
        "error" => E::Error(code_token(records)?.parse().ok()?),
        _ => return None,
    })
}

fn delete_folder_record(records: &mut Records) -> Option<crate::file_delete::FolderResult> {
    use crate::file_delete::FolderResult as F;
    Some(match records.token()? {
        "removed" => F::Removed,
        "kept" => F::Kept,
        "absent" => F::Absent,
        "not-regular" => F::NotRegular,
        "error" => F::Error(code_token(records)?.parse().ok()?),
        _ => return None,
    })
}

/// One WSL replace: the target path, the expected state, and the new bytes.
pub struct WslReplace {
    pub root: usize,
    pub path: Vec<String>,
    /// `None` is `absent`.
    pub expected: Option<(u64, String)>,
    pub bytes: Vec<u8>,
}

/// The `wslFiles` text in mode `replace` through the wrapper (plan.md D10). Stdin holds the path, the expected state, and the bytes in hex.
pub fn replace_command(
    installation: &Installation,
    unit: &str,
    roots: &[String; 3],
    replace: &WslReplace,
    base: &[(OsString, OsString)],
) -> Command {
    let mut tokens: Vec<String> = vec![
        IGNORE_TARGET_BYTES.to_string(),
        replace.root.to_string(),
        replace.path.len().to_string(),
    ];
    tokens.extend(replace.path.iter().cloned());
    match &replace.expected {
        None => tokens.push("absent".to_string()),
        Some((size, sha256)) => {
            tokens.push("present".to_string());
            tokens.push(size.to_string());
            tokens.push(sha256.clone());
        }
    }
    tokens.push(crate::settings::hex(&replace.bytes));
    files_perl(installation, unit, "replace", roots, tokens, base)
}

/// One `replace` reply: `replaced`, `stale`, `refused not-regular`, or `error`.
/// The process can rename before it ends, so an exit status other than 0, no start byte, or another form gives `interrupted` (contract Δ6).
pub fn replace_reply(output: Option<Output>) -> crate::file_replace::ReplaceResult {
    use crate::file_replace::ReplaceResult as R;
    let parsed = output
        .filter(|out| out.exit_code == Some(0))
        .and_then(|out| {
            let bytes = started(&out.stdout).filter(|b| b.len() <= DELETE_OUTPUT_BYTES)?;
            let mut records = Records { bytes, at: 0 };
            let result = match records.token()? {
                "replaced" => R::Replaced,
                "stale" => R::Stale,
                "refused" => R::NotRegular,
                "error" => R::Error(code_token(&mut records)?.parse().ok()?),
                _ => return None,
            };
            (records.at == bytes.len()).then_some(result)
        });
    parsed.unwrap_or(R::Interrupted)
}

/// Feature 008 contract Δ11: one WSL `working` replace below the worktree root (root index 0, plan.md D9).
pub struct WslWorking {
    pub path: Vec<String>,
    /// `None` is `absent`.
    pub present: Option<(u64, String, crate::file_replace::WslFacts)>,
    /// The missing folders below the deepest existing folder, top first.
    pub folders: Vec<String>,
    /// Contract Δ6 `gitMode` of an absent target: true for `100755`.
    pub executable: bool,
    pub content: crate::file_replace::Content,
}

/// The `wslFiles` text in mode `replace` for the `working` target. Stdin holds the path, `working`, the state, the folders, and the content:
/// the bytes in hex, or the name, size, and SHA-256 of Git's temporary file in the worktree root.
pub fn working_command(
    installation: &Installation,
    unit: &str,
    roots: &[String; 3],
    working: &WslWorking,
    base: &[(OsString, OsString)],
) -> Command {
    use crate::file_replace::Content;
    let mut tokens: Vec<String> = vec![
        "0".to_string(),
        "0".to_string(),
        working.path.len().to_string(),
    ];
    tokens.extend(working.path.iter().cloned());
    tokens.push("working".to_string());
    match &working.present {
        None => tokens.extend([
            "absent".to_string(),
            if working.executable {
                "100755"
            } else {
                "100644"
            }
            .to_string(),
        ]),
        Some((size, sha256, facts)) => tokens.extend([
            "present".to_string(),
            size.to_string(),
            sha256.clone(),
            facts.mode.to_string(),
            facts.uid.to_string(),
            facts.gid.to_string(),
            facts.links.to_string(),
        ]),
    }
    tokens.push(working.folders.len().to_string());
    tokens.extend(working.folders.iter().cloned());
    match &working.content {
        Content::Bytes(bytes) => tokens.extend(["bytes".to_string(), crate::settings::hex(bytes)]),
        Content::Source(source) => tokens.extend([
            "source".to_string(),
            source.name.clone(),
            source.size.to_string(),
            source.sha256.clone(),
        ]),
    }
    files_perl(installation, unit, "replace", roots, tokens, base)
}

/// One `working` reply: the result, the reason or code, the count of the created folders, and for `replaced` the source state
/// (`none`, `removed`, or `kept`). The created folders are the first ones of `folders`. `replaced` created all of them.
/// The process can rename before it ends, so an exit status other than 0, no start byte, or another form gives `interrupted`.
pub fn working_reply(output: Option<Output>, folders: &[String]) -> crate::file_replace::Written {
    use crate::file_replace::{ReplaceResult as R, Written};
    use crate::schema::process_reply::FileReplaceRefusedReason as Reason;
    let parsed = output
        .filter(|out| out.exit_code == Some(0))
        .and_then(|out| {
            let bytes = started(&out.stdout).filter(|b| b.len() <= DELETE_OUTPUT_BYTES)?;
            let mut records = Records { bytes, at: 0 };
            let result = match records.token()? {
                "replaced" => R::Replaced,
                "stale" => R::Stale,
                "invalid" => R::Invalid,
                "refused" => match records.token()? {
                    "not-regular" => R::NotRegular,
                    "hard-link" => R::Refused(Reason::HardLink),
                    "owner" => R::Refused(Reason::Owner),
                    "xattr" => R::Refused(Reason::Xattr),
                    _ => return None,
                },
                "error" => R::Error(code_token(&mut records)?.parse().ok()?),
                _ => return None,
            };
            let made: usize = records.number().filter(|&n| n <= folders.len())?;
            // A walk refusal comes before any folder, and `replaced` created every folder.
            if (result == R::Invalid && made != 0)
                || (result == R::Replaced && made != folders.len())
            {
                return None;
            }
            let source_kept = match result {
                R::Replaced => match records.token()? {
                    "none" | "removed" => false,
                    "kept" => true,
                    _ => return None,
                },
                _ => false,
            };
            (records.at == bytes.len()).then(|| Written {
                result,
                folders: folders[..made].to_vec(),
                source_kept,
            })
        });
    parsed.unwrap_or(R::Interrupted.into())
}

/// Feature 008 contract Δ11 `tempRemove`: the name, the size, and the SHA-256 of Git's temporary file on stdin.
pub fn temp_remove_command(
    installation: &Installation,
    unit: &str,
    roots: &[String; 3],
    name: &str,
    (size, sha256): (u64, &str),
    base: &[(OsString, OsString)],
) -> Command {
    let tokens = vec![name.to_string(), size.to_string(), sha256.to_string()];
    files_perl(installation, unit, "tempRemove", roots, tokens, base)
}

/// One `tempRemove` reply: `removed`, `stale`, `absent`, or `error <code>`.
/// The process can unlink before it ends, so an exit status other than 0, no start byte, or another form gives `interrupted`.
pub fn temp_remove_reply(output: Option<Output>) -> crate::file_replace::TempResult {
    use crate::file_replace::TempResult as T;
    let parsed = output
        .filter(|out| out.exit_code == Some(0))
        .and_then(|out| {
            let bytes = started(&out.stdout).filter(|b| b.len() <= DELETE_OUTPUT_BYTES)?;
            let mut records = Records { bytes, at: 0 };
            let result = match records.token()? {
                "removed" => T::Removed,
                "stale" => T::Stale,
                "absent" => T::Absent,
                "error" => T::Error(code_token(&mut records)?.parse().ok()?),
                _ => return None,
            };
            (records.at == bytes.len()).then_some(result)
        });
    parsed.unwrap_or(T::Interrupted)
}

/// The shadow scratch operation of a WSL workspace (contract Δ11).
pub enum Scratch {
    /// Makes `/tmp/<name>` and its shadow repository folders `s` and `c` with `mkdir` mode 0700.
    Create(String),
    /// Removes `/tmp/<name>` depth-first, only below the `arbareto-preview-` prefix.
    Remove(String),
    /// Lists the `arbareto-preview-*` folders of the distro user.
    Sweep,
}

/// The `wslFiles` text in mode `scratch` through the wrapper (contract Δ11). The mode reads no root, so the roots are `/`.
pub fn scratch_command(
    installation: &Installation,
    unit: &str,
    scratch: &Scratch,
    base: &[(OsString, OsString)],
) -> Command {
    let tokens = match scratch {
        Scratch::Create(name) => vec!["create".to_string(), name.clone()],
        Scratch::Remove(name) => vec!["remove".to_string(), name.clone()],
        Scratch::Sweep => vec!["sweep".to_string()],
    };
    files_perl(
        installation,
        unit,
        "scratch",
        &["/".to_string(), "/".to_string(), "/".to_string()],
        tokens,
        base,
    )
}

/// The result of a `scratch` request.
pub enum ScratchResult {
    Created,
    Removed,
    /// The `arbareto-preview-*` folder names of the distro user.
    Swept(Vec<String>),
    Error(FileFactErrorCode),
}

/// One `scratch` reply.
pub fn scratch_reply(output: Option<Output>, scratch: &Scratch) -> ScratchResult {
    let parsed = output
        .filter(|out| out.exit_code == Some(0))
        .and_then(|out| {
            let bytes = started(&out.stdout).filter(|b| b.len() <= SCRATCH_OUTPUT_BYTES)?;
            let mut records = Records { bytes, at: 0 };
            let result = match (scratch, records.token()?) {
                (Scratch::Create(_), "created") => ScratchResult::Created,
                (Scratch::Remove(_), "removed") => ScratchResult::Removed,
                // `sweep` prints `swept`, then one name per folder.
                (Scratch::Sweep, "swept") => {
                    let mut names = Vec::new();
                    while records.at < bytes.len() {
                        names.push(records.token()?.to_string());
                    }
                    ScratchResult::Swept(names)
                }
                (_, "error") => ScratchResult::Error(code_token(&mut records)?.parse().ok()?),
                _ => return None,
            };
            (records.at == bytes.len()).then_some(result)
        });
    parsed.unwrap_or(ScratchResult::Error(FileFactErrorCode::OtherError))
}

/// The Perl `wslFiles` text in mode `mode` through the wrapper in `probe` mode, with the three Linux roots and `tokens` on stdin.
fn files_perl(
    installation: &Installation,
    unit: &str,
    mode: &str,
    roots: &[String; 3],
    tokens: Vec<String>,
    base: &[(OsString, OsString)],
) -> Command {
    let mut input = Vec::new();
    for token in &tokens {
        input.extend_from_slice(token.as_bytes());
        input.push(0);
    }
    let mut arguments = strings(&["-e", &texts().wsl_files, "--", mode]);
    arguments.extend(roots.iter().cloned());
    arguments.push(installation.git.clone());
    arguments.push(installation.sha256sum.clone());
    wrapped(
        installation,
        Mode::Probe,
        unit,
        None,
        PERL,
        &arguments,
        base,
        Stdin::Bytes(input),
    )
}

// ---- Feature 013 `fileMove` (plan.md D8, D13) ----

/// The stdout cap of a `move` request after the start byte: one short record.
pub const MOVE_OUTPUT_BYTES: usize = 64;

/// The end of one WSL move (contract Δ4 "WSL move script").
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Moved {
    Moved,
    TargetExists,
    Identity,
    /// The link exists, and the old name stays.
    BothNames,
    /// Nothing moved. A code of `FACT_ERRORS`.
    Error(&'static str),
}

/// The `wslFiles` text in mode `move` through the wrapper. Stdin holds the bound inode and size, then the source and the
/// target components below the worktree root.
pub fn move_command(
    installation: &Installation,
    unit: &str,
    roots: &[String; 3],
    from: &[String],
    to: &[String],
    bound: (&str, u64),
    base: &[(OsString, OsString)],
) -> Command {
    let mut tokens = vec![
        bound.0.to_string(),
        bound.1.to_string(),
        from.len().to_string(),
    ];
    tokens.extend(from.iter().cloned());
    tokens.push(to.len().to_string());
    tokens.extend(to.iter().cloned());
    files_perl(installation, unit, "move", roots, tokens, base)
}

/// The one record of mode `move`. The process links and unlinks, so an exit status other than 0, no start byte, or
/// another form gives `None`: the outcome is unknown, and a fresh read decides it. The shell never parses stderr.
pub fn move_reply(output: Option<Output>) -> Option<Moved> {
    let out = output.filter(|out| out.exit_code == Some(0))?;
    let bytes = started(&out.stdout).filter(|b| b.len() <= MOVE_OUTPUT_BYTES)?;
    let mut records = Records { bytes, at: 0 };
    let moved = match records.token()? {
        "moved" => Moved::Moved,
        "both-names" => Moved::BothNames,
        "refused" => match records.token()? {
            "target-exists" => Moved::TargetExists,
            "identity" => Moved::Identity,
            _ => return None,
        },
        "error" => Moved::Error(code_token(&mut records)?),
        _ => return None,
    };
    (records.at == bytes.len()).then_some(moved)
}

// ---- The mutation anchor ----

/// One anchor answer: the process count and the CPU-time sum. `None` in a part is unknown.
pub type Answer = (Option<u32>, Option<u64>);

/// `<count> <CPU-time sum>`, both decimal, or `- -` for an unknown count. A `-` sum is unknown (contract §11 "Process ownership").
pub fn parse_anchor_line(line: &str) -> Option<Answer> {
    if line == "- -" {
        return Some((None, None));
    }
    let (count, sum) = line.split_once(' ')?;
    if !is_decimal(count) {
        return None;
    }
    let sum = match sum {
        "-" => None,
        sum if is_decimal(sum) => Some(sum.parse().ok()?),
        _ => return None,
    };
    Some((Some(count.parse().ok()?), sum))
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// An anchor line holds a decimal count and a decimal sum or `-`: at most 31 bytes. A longer line is malformed, and the reader keeps no more.
const ANCHOR_LINE_BYTES: usize = 64;

/// The answer state of an anchor. It keeps only the last line, so a lingering anchor uses fixed memory.
#[derive(Default)]
struct Answers {
    /// The count of answer lines. `exchange` waits for a change.
    lines: u64,
    /// The newest answer line.
    answer: Option<Answer>,
    /// The newest answer with a known count. An unknown count keeps it (contract §11 "Process ownership").
    last: Option<(u32, Option<u64>)>,
    /// The stdout of the anchor reached end-of-file.
    closed: bool,
    /// Test hook: the largest capacity of the line buffer.
    #[cfg(test)]
    line_capacity: usize,
}

/// The anchor process of one WSL mutation. Its Job holds it, and its stdin stays open until `close`.
/// `exchange` waits up to the probe deadline, so `close` and `last` do not take its lock.
pub struct Anchor {
    process: OwnedHandle,
    /// `process` stays open, so no other process can take this ID.
    pid: u32,
    stdin: Mutex<Option<File>>,
    /// Lets one exchange run at a time.
    exchange: Mutex<()>,
    /// After `close`, the anchor prints one line each second, so `last` is at most 1 second old.
    answers: Arc<(Mutex<Answers>, Condvar)>,
}

impl Anchor {
    pub fn start(command: &Command, job: HANDLE, current_dir: &Path) -> Result<Anchor, SpawnError> {
        let spawned = spawn(&command.spawn_request(current_dir), job)?;
        // SAFETY: `spawn` returned an open process handle that the caller owns.
        let process = unsafe { OwnedHandle::from_raw_handle(spawned.process.0) };
        let pid = spawned.pid;
        let answers = Arc::new((Mutex::new(Answers::default()), Condvar::new()));
        let shared = Arc::clone(&answers);
        let stdout = spawned.stdout;
        std::thread::spawn(move || {
            let (state, changed) = &*shared;
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::with_capacity(ANCHOR_LINE_BYTES);
            let mut malformed = false;
            loop {
                let (used, ends) = match reader.fill_buf() {
                    Ok([]) | Err(_) => break,
                    Ok(bytes) => {
                        let end = bytes.iter().position(|&b| b == b'\n');
                        let part = &bytes[..end.unwrap_or(bytes.len())];
                        if line.len() + part.len() > ANCHOR_LINE_BYTES {
                            malformed = true;
                        }
                        if !malformed {
                            line.extend_from_slice(part);
                        }
                        (end.map_or(bytes.len(), |end| end + 1), end.is_some())
                    }
                };
                reader.consume(used);
                #[cfg(test)]
                {
                    let mut state = lock(state);
                    state.line_capacity = state.line_capacity.max(line.capacity());
                }
                if !ends {
                    continue;
                }
                let text = std::str::from_utf8(&line).ok();
                let answer = text
                    .filter(|_| !malformed)
                    .and_then(|text| parse_anchor_line(text.strip_suffix('\r').unwrap_or(text)));
                if let Some(answer) = answer {
                    let mut state = lock(state);
                    state.lines += 1;
                    state.answer = Some(answer);
                    if let (Some(count), sum) = answer {
                        state.last = Some((count, sum));
                    }
                    changed.notify_all();
                }
                line.clear();
                malformed = false;
            }
            lock(state).closed = true;
            changed.notify_all();
        });
        let mut stderr = spawned.stderr;
        std::thread::spawn(move || std::io::copy(&mut stderr, &mut std::io::sink()));
        Ok(Anchor {
            process,
            pid,
            stdin: Mutex::new(spawned.stdin),
            exchange: Mutex::new(()),
            answers,
        })
    }

    /// Writes one line and waits for its answer. `None`: no new answer came.
    pub fn exchange(&self) -> Option<Answer> {
        let _one = lock(&self.exchange);
        let (state, changed) = &*self.answers;
        let before = lock(state).lines;
        lock(&self.stdin).as_mut()?.write_all(b"\n").ok()?;
        let state = changed
            .wait_timeout_while(lock(state), PROBE_DEADLINE, |s| {
                s.lines == before && !s.closed
            })
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .0;
        if state.lines == before {
            None
        } else {
            state.answer
        }
    }

    pub fn last(&self) -> Option<(u32, Option<u64>)> {
        lock(&self.answers.0).last
    }

    /// Ends an anchor that no Job entry keeps.
    pub fn end(&self) {
        // SAFETY: `process` keeps the handle open for the call.
        let _ = unsafe { TerminateProcess(HANDLE(self.process.as_raw_handle()), 1) };
    }

    /// `ended` closes the stdin of the anchor.
    pub fn close(&self) {
        *lock(&self.stdin) = None;
    }

    #[cfg(test)]
    pub fn running(&self) -> bool {
        // SAFETY: `process` keeps the handle open for the call.
        unsafe { WaitForSingleObject(HANDLE(self.process.as_raw_handle()), 0) != WAIT_OBJECT_0 }
    }

    /// Test hook: the largest capacity of the line buffer, and the count of answer lines.
    #[cfg(test)]
    fn line_facts(&self) -> (usize, u64) {
        let state = lock(&self.answers.0);
        (state.line_capacity, state.lines)
    }
}

/// The anchor state of one WSL mutation (contract §11 "Process ownership").
/// A clone shares the anchor, so a caller can wait for `after_exit` without the lock of its owner.
#[derive(Clone, Default)]
pub struct Mutation {
    anchor: Option<Arc<Anchor>>,
}

impl Mutation {
    /// Starts the anchor before the first execution process of the mutation.
    pub fn before_execution(
        &mut self,
        start: impl FnOnce() -> Result<Anchor, SpawnError>,
    ) -> Result<(), SpawnError> {
        if self.anchor.is_none() {
            self.anchor = Some(Arc::new(start()?));
        }
        Ok(())
    }

    /// A Job with an anchor takes its counts from the anchor, not from the Job accounting.
    pub fn has_anchor(&self) -> bool {
        self.anchor.is_some()
    }

    /// The anchor count after an execution process exits. It becomes `activeDescendants`.
    /// `None`: no anchor, no answer to this exchange, or an unknown count. An earlier answer never replaces it (contract §11).
    pub fn after_exit(&self) -> Option<u32> {
        self.anchor.as_ref()?.exchange()?.0
    }

    /// One anchor line while a tracked process runs. The answer gives the CPU-time sum. `None` is an unknown sample (contract §6).
    pub fn activity_sum(&self) -> Option<u64> {
        self.anchor.as_ref()?.exchange()?.1
    }

    /// The lingering count of a WSL Job is the last anchor count.
    pub fn lingering_count(&self) -> u32 {
        self.last().map_or(0, |(count, _)| count)
    }

    pub fn last(&self) -> Option<(u32, Option<u64>)> {
        self.anchor.as_ref().and_then(|anchor| anchor.last())
    }

    pub fn anchor_pid(&self) -> Option<u32> {
        self.anchor.as_ref().map(|anchor| anchor.pid)
    }

    pub fn ended(&self) {
        if let Some(anchor) = self.anchor.as_ref() {
            anchor.close();
        }
    }

    #[cfg(test)]
    pub fn anchor_running(&self) -> bool {
        self.anchor.as_ref().is_some_and(|anchor| anchor.running())
    }

    /// Test hook: the largest capacity of the line buffer, and the count of answer lines.
    #[cfg(test)]
    pub fn line_facts(&self) -> (usize, u64) {
        self.anchor
            .as_ref()
            .map_or((0, 0), |anchor| anchor.line_facts())
    }
}

// ---- The hosts ----

/// Test host: runs each `wsl.exe` process in one given Job and reads the registration keys.
#[cfg(test)]
pub struct JobHost<'a> {
    pub job: HANDLE,
    pub current_dir: &'a Path,
}

/// Reads at most `cap` bytes and discards the rest until end-of-file, so the writer never blocks.
fn retain(mut pipe: File, cap: usize) -> Arc<Mutex<Vec<u8>>> {
    let kept = Arc::new(Mutex::new(Vec::new()));
    let shared = Arc::clone(&kept);
    std::thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        while let Ok(read) = pipe.read(&mut buffer) {
            if read == 0 {
                break;
            }
            let mut kept = lock(&shared);
            let room = cap.saturating_sub(kept.len());
            kept.extend_from_slice(&buffer[..read.min(room)]);
        }
    });
    kept
}

#[cfg(test)]
impl Host for JobHost<'_> {
    fn run(&self, command: &Command) -> Option<Output> {
        self.run_until(command, RETAINED_BYTES, PROBE_DEADLINE)
            .output
    }

    fn run_until(&self, command: &Command, cap: usize, deadline: Duration) -> Ended {
        let start = || spawn(&command.spawn_request(self.current_dir), self.job);
        start_and_collect(start, cap, deadline, None)
    }

    fn run_walk(&self, command: &Command, cap: usize, deadline: Duration, stop: HANDLE) -> Ended {
        let start = || spawn(&command.spawn_request(self.current_dir), self.job);
        start_and_collect(start, cap, deadline, Some(stop))
    }

    fn keys(&self) -> Vec<Key> {
        read_keys()
    }
}

/// Runs each `wsl.exe` process in the Job of one operation. The Job lock covers only the start.
pub struct OperationHost {
    pub jobs: Arc<Supervisor>,
    pub operation_id: String,
    pub current_dir: PathBuf,
}

impl Host for OperationHost {
    fn run(&self, command: &Command) -> Option<Output> {
        self.run_until(command, RETAINED_BYTES, PROBE_DEADLINE)
            .output
    }

    fn run_until(&self, command: &Command, cap: usize, deadline: Duration) -> Ended {
        start_and_collect(|| self.start(command), cap, deadline, None)
    }

    fn run_walk(&self, command: &Command, cap: usize, deadline: Duration, stop: HANDLE) -> Ended {
        start_and_collect(|| self.start(command), cap, deadline, Some(stop))
    }

    fn keys(&self) -> Vec<Key> {
        read_keys()
    }

    fn start(&self, command: &Command) -> Result<Spawned, SpawnError> {
        let request = command.spawn_request(&self.current_dir);
        self.jobs
            .with_job(&self.operation_id, |job| spawn(&request, job))
            .unwrap_or(Err(SpawnError::OwnershipFailed))
    }

    fn anchor(&self, command: &Command) -> Result<(), SpawnError> {
        self.jobs
            .start_anchor(&self.operation_id, command, &self.current_dir)
    }
}

/// Contract §6 `wslDistros`: the list results, the keys of the listed names, `wsl.exe`, and the saved Git of each listed GUID.
/// A missing `wsl.exe` or a failed list call gives `WSL_UNAVAILABLE` with reason `wsl-missing` (contract §11 "Distro checks").
/// `path` is the context path. Each name passed `parse_list`, and each saved Git passed the settings checks.
pub fn distros_reply(
    call_id: &str,
    path: &str,
    facts: Result<Distros, Reason>,
    saved: &[SavedWslGit],
) -> Value {
    let (Ok(facts), Some(program)) = (facts, wsl_program().to_str().map(str::to_string)) else {
        return reply::wsl_distros_unavailable(call_id, path);
    };
    let keys = facts
        .keys
        .iter()
        .map(|key| reply::wsl_distros_key(&key.guid, &key.name, key.version))
        .collect();
    let saved = saved
        .iter()
        .filter(|git| facts.keys.iter().any(|key| key.guid == git.guid))
        .map(|git| {
            reply::wsl_distros_saved(
                &git.guid,
                &git.distro,
                &git.git,
                &git.version,
                &git.identity,
            )
        })
        .collect();
    reply::wsl_distros_facts(
        call_id,
        path,
        &program,
        &facts.listed,
        &facts.running,
        keys,
        saved,
    )
}

/// A process that did not start or did not end, without output.
const NO_OUTPUT: Ended = Ended {
    output: None,
    deadline: false,
    process: None,
};

/// Starts one `wsl.exe` with `start` and collects it. A walk whose stop Event is already set starts no process (contract §6 "Walks").
fn start_and_collect(
    start: impl FnOnce() -> Result<Spawned, SpawnError>,
    cap: usize,
    deadline: Duration,
    stop: Option<HANDLE>,
) -> Ended {
    // SAFETY: the caller keeps the Event open for the call.
    if stop.is_some_and(|stop| unsafe { WaitForSingleObject(stop, 0) } == WAIT_OBJECT_0) {
        return NO_OUTPUT;
    }
    start().map_or(NO_OUTPUT, |spawned| collect(spawned, cap, deadline, stop))
}

/// Waits for one `wsl.exe` process within the probe deadline and keeps at most `cap` bytes of its stdout.
/// A set `stop` Event ends the process as the deadline does. It ends only this `wsl.exe`, never its Job (contract §6 "Walks").
pub(crate) fn collect(
    spawned: Spawned,
    cap: usize,
    deadline: Duration,
    stop: Option<HANDLE>,
) -> Ended {
    // SAFETY: `spawn` returned an open process handle that this call owns.
    let process = unsafe { OwnedHandle::from_raw_handle(spawned.process.0) };
    let handle = HANDLE(process.as_raw_handle());
    let started = Instant::now();
    let stdout = retain(spawned.stdout, cap);
    let _stderr = retain(spawned.stderr, RETAINED_BYTES);
    let wait_ms = u32::try_from(deadline.as_millis()).unwrap_or(u32::MAX - 1);
    let waited = match stop {
        // SAFETY: `process` and the caller keep both handles open for the call.
        Some(stop) => unsafe { WaitForMultipleObjects(&[handle, stop], false, wait_ms) },
        // SAFETY: `process` keeps the handle open for the call.
        None => unsafe { WaitForSingleObject(handle, wait_ms) },
    };
    if waited != WAIT_OBJECT_0 {
        // The trap of the wrapper ends the scope when `wsl.exe` ends (contract §11 "Process launch").
        // SAFETY: `process` keeps the handle open for the call.
        let _ = unsafe { TerminateProcess(handle, 1) };
        return Ended {
            output: None,
            deadline: waited == WAIT_TIMEOUT,
            process: Some((process, spawned.pid)),
        };
    }
    let mut code = 0u32;
    // SAFETY: `process` keeps the handle open, and `code` is a live local.
    if unsafe { GetExitCodeProcess(handle, &mut code) }.is_err() {
        return Ended {
            output: None,
            deadline: false,
            process: Some((process, spawned.pid)),
        };
    }
    // The pipe ends when `wsl.exe` ends. The probe deadline bounds the wait for the last bytes. A set stop Event ends the wait.
    while Arc::strong_count(&stdout) > 1 && started.elapsed() < deadline + PROBE_DEADLINE {
        match stop {
            // SAFETY: the caller keeps the Event open for the call.
            Some(stop) if unsafe { WaitForSingleObject(stop, 10) } == WAIT_OBJECT_0 => {
                return NO_OUTPUT;
            }
            Some(_) => {}
            None => std::thread::sleep(Duration::from_millis(10)),
        }
    }
    let stdout = lock(&stdout).clone();
    Ended {
        output: Some(Output {
            exit_code: Some(code),
            stdout,
        }),
        deadline: false,
        process: Some((process, spawned.pid)),
    }
}

/// The subkeys of `HKCU\...\Lxss` with a `DistributionName` string and a `Version` number.
fn read_keys() -> Vec<Key> {
    let mut lxss = HKEY::default();
    // SAFETY: `lxss` receives the opened key, and the call below closes it.
    if unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            &HSTRING::from(LXSS),
            Some(0),
            KEY_READ,
            &mut lxss,
        )
    } != ERROR_SUCCESS
    {
        return Vec::new();
    }
    let mut keys = Vec::new();
    for index in 0.. {
        // A key name has at most 255 characters (Microsoft Learn "Registry element size limits").
        let mut name = [0u16; 256];
        let mut length = name.len() as u32;
        // SAFETY: `name` holds `length` units, and `lxss` is open.
        let status = unsafe {
            RegEnumKeyExW(
                lxss,
                index,
                Some(PWSTR(name.as_mut_ptr())),
                &mut length,
                None,
                None,
                None,
                None,
            )
        };
        if status != ERROR_SUCCESS {
            break;
        }
        // Registry key names ignore letter case, so folding `A` to `F` is exact. Another name form is no distro key (gaps.md W2).
        let Ok(key) = String::from_utf16(&name[..length as usize]) else {
            continue;
        };
        let guid = key.to_ascii_lowercase();
        if !is_guid(&guid) {
            continue;
        }
        if let (Some(name), Some(version)) = (string_value(lxss, &guid), version_value(lxss, &guid))
        {
            keys.push(Key {
                guid,
                name,
                version,
            });
        }
    }
    // SAFETY: `lxss` is open and closed once.
    let _ = unsafe { RegCloseKey(lxss) };
    keys
}

fn string_value(lxss: HKEY, guid: &str) -> Option<String> {
    let subkey = HSTRING::from(guid);
    let mut size = 0u32;
    // SAFETY: a size query without a buffer.
    let status = unsafe {
        RegGetValueW(
            lxss,
            &subkey,
            w!("DistributionName"),
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&raw mut size),
        )
    };
    if status != ERROR_SUCCESS || size < 2 {
        return None;
    }
    let mut buffer = vec![0u16; (size as usize).div_ceil(2)];
    // SAFETY: `buffer` holds `size` bytes.
    let status = unsafe {
        RegGetValueW(
            lxss,
            &subkey,
            w!("DistributionName"),
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&raw mut size),
        )
    };
    if status != ERROR_SUCCESS {
        return None;
    }
    // `RRF_RT_REG_SZ` ends the string with a null unit.
    let units = &buffer[..(size as usize / 2).saturating_sub(1)];
    String::from_utf16(units).ok()
}

fn version_value(lxss: HKEY, guid: &str) -> Option<u32> {
    let mut value = 0u32;
    let mut size = size_of::<u32>() as u32;
    // SAFETY: `value` holds `size` bytes.
    let status = unsafe {
        RegGetValueW(
            lxss,
            &HSTRING::from(guid),
            w!("Version"),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut value).cast()),
            Some(&raw mut size),
        )
    };
    (status == ERROR_SUCCESS).then_some(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::cell::RefCell;
    use std::collections::VecDeque;
    use std::ffi::OsString;
    use std::io::{BufRead, Write};
    use std::path::{Path, PathBuf};
    use std::time::{Duration, Instant};

    use serde_json::{Value, json};
    use windows::Win32::System::Threading::{CREATE_NO_WINDOW, DETACHED_PROCESS};

    use crate::jobs::tests::{Fixture, eventually, start_child, test_exe, wait_file};
    use crate::jobs::{Job, Supervisor};
    use crate::spawn::{Input, creation_flags};

    /// The facts of `super::file_facts_reply` in their wire form.
    fn file_facts_reply(output: Option<Output>, entries: &[FactEntry], digest: bool) -> Vec<Value> {
        read_reply(output, entries, digest, FactRead::default())
    }

    /// The facts of `super::file_facts_reply` with the feature 008 `detail` and `stream` reads.
    fn read_reply(
        output: Option<Output>,
        entries: &[FactEntry],
        digest: bool,
        read: FactRead,
    ) -> Vec<Value> {
        let (facts, index) = super::file_facts_reply(output, entries, digest, read, None);
        assert!(index.is_none());
        facts.iter().map(|fact| json!(fact)).collect()
    }

    const OPERATION: &str = "0f0f0f0f-0000-4000-8000-0000000000aa";
    const GUID: &str = "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}";
    const OTHER_GUID: &str = "{8f51b15e-5f05-4b6d-8d78-5765530f558a}";
    const WAIT: Duration = Duration::from_secs(10);

    fn installation() -> Installation {
        Installation {
            distro: "Ubuntu-24.04".to_string(),
            guid: GUID.to_string(),
            git: "/usr/local/bin/git".to_string(),
            systemd_run: "/usr/bin/systemd-run".to_string(),
            systemctl: "/usr/bin/systemctl".to_string(),
            setsid: "/usr/bin/setsid".to_string(),
            sha256sum: "/usr/bin/sha256sum".to_string(),
            realpath: Some("/usr/bin/realpath".to_string()),
            noexpand: true,
        }
    }

    fn base() -> Vec<(OsString, OsString)> {
        [
            ("Path", r"C:\Windows\system32"),
            ("SystemRoot", r"C:\Windows"),
            ("wslenv", "GIT_TRACE/u:GIT_DIR/up"),
            ("Wsl_Utf8", "0"),
            ("GIT_TRACE", "1"),
        ]
        .iter()
        .map(|(name, value)| (OsString::from(name), OsString::from(value)))
        .collect()
    }

    fn strings(values: &[&str]) -> Vec<String> {
        values.iter().map(|s| s.to_string()).collect()
    }

    /// A text of `src/contracts/wsl-process.json`, read here without `texts()`.
    fn json_text(name: &str) -> String {
        let file: Value =
            serde_json::from_str(include_str!("../../src/contracts/wsl-process.json"))
                .expect("JSON");
        file[name]
            .as_array()
            .expect("lines")
            .iter()
            .map(|line| line.as_str().expect("line"))
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn output(exit_code: u32, stdout: &str) -> Option<Output> {
        Some(Output {
            exit_code: Some(exit_code),
            stdout: stdout.as_bytes().to_vec(),
        })
    }

    /// Feature 003 contract Δ6 and Δ11: the Perl text in mode `destination` gets the Linux path on stdin, and the shell reads one record.
    #[test]
    fn the_destination_mode_takes_the_path_on_stdin_and_a_broken_reply_gives_other_error() {
        let command = destination_command(
            &installation(),
            &unit_name(OPERATION, 3).expect("unit"),
            "/home/u/new repo",
            &base(),
        );
        let start = command
            .arguments
            .iter()
            .position(|argument| argument == "-e")
            .expect("Perl text");
        assert_eq!(
            command.arguments[start + 2..],
            [
                "--",
                "destination",
                "/",
                "/",
                "/",
                "/usr/local/bin/git",
                "/usr/bin/sha256sum"
            ]
        );
        assert!(command.arguments.contains(&PERL.to_string()));
        assert!(matches!(&command.stdin, Stdin::Bytes(bytes) if bytes == b"/home/u/new repo\0"));
        for (stdout, expected) in [
            ("Sabsent\0", Destination::Absent),
            ("Sempty\0", Destination::Empty),
            ("Snot-empty\0", Destination::NotEmpty),
            ("Sfile\0", Destination::File),
            ("Sother\0", Destination::Other),
            (
                "Serror\x000\0access-denied\0",
                Destination::Error("access-denied"),
            ),
            ("Serror\x000\0io-error\0", Destination::Error("io-error")),
        ] {
            assert_eq!(destination_reply(output(0, stdout)), expected, "{stdout:?}");
        }
        let other = Destination::Error("other-error");
        for stdout in [
            "absent\0",
            "Sabsent",
            "Sabsent\0empty\0",
            "Sdirectory\0",
            "Serror\x001\0access-denied\0",
            "Serror\x000\0sharing-violation\0",
        ] {
            assert_eq!(destination_reply(output(0, stdout)), other, "{stdout:?}");
        }
        assert_eq!(destination_reply(output(3, "Sempty\0")), other, "exit 3");
        assert_eq!(destination_reply(None), other, "no end");
    }

    fn stdin_bytes(command: &Command) -> Vec<u8> {
        match &command.stdin {
            Stdin::Bytes(bytes) => bytes.clone(),
            other => panic!("stdin bytes, not {other:?}"),
        }
    }

    /// The arguments after the Perl text: `--`, the mode, the three roots, the Git, and `sha256sum`.
    fn perl_tail(command: &Command) -> Vec<String> {
        let start = command
            .arguments
            .iter()
            .position(|argument| argument == "-e")
            .expect("Perl text");
        assert_eq!(command.arguments[start + 1], texts().wsl_files);
        command.arguments[start + 2..].to_vec()
    }

    /// Feature 005 contract Δ11: mode `delete` gets the entries with their review facts, then the folders, and reads one record each.
    #[test]
    fn the_delete_mode_takes_the_entries_and_folders_on_stdin_and_reads_one_record_each() {
        use crate::file_delete::{EntryResult as E, FolderResult as F};
        use crate::schema::process_reply::FileFactErrorCode as C;
        let roots = [
            "/home/u/repo".to_string(),
            "/home/u/repo/.git".to_string(),
            "/home/u/repo/.git".to_string(),
        ];
        let unit = unit_name(OPERATION, 3).expect("unit");
        let entries = [
            WslDeleteEntry {
                root: 0,
                path: strings(&["build.log"]),
                expected: WslDeleteExpected::File {
                    size: 4,
                    last_write: 1_000_000_000,
                    digest: Some("a".repeat(64)),
                },
            },
            WslDeleteEntry {
                root: 0,
                path: strings(&["big.bin"]),
                expected: WslDeleteExpected::File {
                    size: 2_000_000,
                    last_write: 7_000_000_000,
                    digest: None,
                },
            },
            WslDeleteEntry {
                root: 0,
                path: strings(&["src", "ln"]),
                expected: WslDeleteExpected::Link {
                    target: "../out".to_string(),
                },
            },
        ];
        let folders = [(0usize, strings(&["a", "b"])), (0usize, strings(&["a"]))];
        let command = delete_command(
            &installation(),
            &unit,
            &roots,
            &entries,
            &folders,
            None,
            &base(),
        );
        assert_eq!(
            perl_tail(&command),
            strings(&[
                "--",
                "delete",
                "/home/u/repo",
                "/home/u/repo/.git",
                "/home/u/repo/.git",
                "/usr/local/bin/git",
                "/usr/bin/sha256sum"
            ])
        );
        assert_eq!(
            stdin_bytes(&command),
            format!(
                "3\x000\x00-\x000\x001\x00build.log\x00file\x004\x001000000000\x00{}\x00\
                 0\x001\x00big.bin\x00file\x002000000\x007000000000\x00-\x00\
                 0\x002\x00src\x00ln\x00link\x00../out\x00\
                 2\x000\x002\x00a\x00b\x000\x001\x00a\x00",
                "a".repeat(64)
            )
            .into_bytes()
        );
        assert_eq!(
            delete_reply(
                output(0, "Sdeleted\0stale\0error\0access-denied\0removed\0kept\0"),
                3,
                2
            ),
            Some((
                vec![E::Deleted, E::Stale, E::Error(C::AccessDenied)],
                vec![F::Removed, F::Kept]
            ))
        );
        // A broken output gives an unknown outcome.
        for stdout in [
            "Sdeleted\0",
            "deleted\0removed\0",
            "Sdeleted\0gone\0",
            "Sdeleted\0removed\0extra\0",
        ] {
            assert_eq!(delete_reply(output(0, stdout), 1, 1), None, "{stdout:?}");
        }
        assert_eq!(
            delete_reply(output(3, "Sdeleted\0removed\0"), 1, 1),
            None,
            "exit 3"
        );
        assert_eq!(delete_reply(None, 1, 1), None, "no output");
    }

    /// Feature 005 contract Δ11: mode `replace` gets the bound, the path, the expected state, and the bytes in hex.
    #[test]
    fn the_replace_mode_takes_the_expected_state_and_the_bytes_on_stdin() {
        use crate::file_replace::ReplaceResult as R;
        use crate::schema::process_reply::FileReplaceErrorCode as C;
        let roots = [
            "/home/u/repo".to_string(),
            "/home/u/repo/.git".to_string(),
            "/home/u/repo/.git".to_string(),
        ];
        let unit = unit_name(OPERATION, 3).expect("unit");
        let present = WslReplace {
            root: 2,
            path: strings(&["info", "exclude"]),
            expected: Some((12, "a".repeat(64))),
            bytes: b"/x\n".to_vec(),
        };
        let command = replace_command(&installation(), &unit, &roots, &present, &base());
        assert_eq!(perl_tail(&command)[1], "replace");
        assert_eq!(
            stdin_bytes(&command),
            format!(
                "1048576\x002\x002\x00info\x00exclude\x00present\x0012\x00{}\x002f780a\x00",
                "a".repeat(64)
            )
            .into_bytes()
        );
        let absent = WslReplace {
            root: 0,
            path: strings(&[".gitignore"]),
            expected: None,
            bytes: Vec::new(),
        };
        let command = replace_command(&installation(), &unit, &roots, &absent, &base());
        assert_eq!(
            stdin_bytes(&command),
            b"1048576\x000\x001\x00.gitignore\x00absent\x00\x00"
        );
        for (stdout, expected) in [
            ("Sreplaced\0", R::Replaced),
            ("Sstale\0", R::Stale),
            ("Srefused\0", R::NotRegular),
            ("Serror\0io-error\0", R::Error(C::IoError)),
        ] {
            assert_eq!(replace_reply(output(0, stdout)), expected, "{stdout:?}");
        }
        // The process can rename before a broken output, so the outcome is unknown.
        for stdout in [
            "replaced\0",
            "Sreplaced\0stale\0",
            "Serror\0sharing-violation\0",
            "S",
        ] {
            assert_eq!(
                replace_reply(output(0, stdout)),
                R::Interrupted,
                "{stdout:?}"
            );
        }
        assert_eq!(
            replace_reply(output(3, "Sreplaced\0")),
            R::Interrupted,
            "exit 3"
        );
        assert_eq!(replace_reply(None), R::Interrupted, "no output");
    }

    /// Feature 008 T016 (contract Δ11, plan.md D9): mode `replace` takes the `working` target with its facts, `gitMode`, folders,
    /// and content. Each reply counts the created folders, and `replaced` names the state of the source. Each other form, a reason
    /// outside the list, or another count gives `interrupted`.
    #[test]
    fn the_replace_mode_takes_the_working_target_and_counts_the_created_folders() {
        use crate::file_replace::{Content, ReplaceResult as R, Source, Written, WslFacts};
        use crate::schema::process_reply::{
            FileReplaceErrorCode as C, FileReplaceRefusedReason as Reason,
        };
        let roots = [
            "/home/u/repo".to_string(),
            "/home/u/repo/.git".to_string(),
            "/home/u/repo/.git".to_string(),
        ];
        let unit = unit_name(OPERATION, 4).expect("unit");
        // The whole `st_mode` of a set-group-ID file: S_IFREG | 02755.
        let facts = WslFacts {
            mode: 0o102755,
            uid: 1000,
            gid: 4,
            links: 1,
        };
        let present = WslWorking {
            path: strings(&["src", "a.txt"]),
            present: Some((4, "a".repeat(64), facts)),
            folders: Vec::new(),
            executable: false,
            content: Content::Bytes(b"new\n".to_vec()),
        };
        let command = working_command(&installation(), &unit, &roots, &present, &base());
        assert_eq!(perl_tail(&command)[1], "replace");
        assert_eq!(
            stdin_bytes(&command),
            format!(
                "0\x000\x002\x00src\x00a.txt\x00working\x00present\x004\x00{}\x0034285\x001000\x004\x001\x000\x00bytes\x006e65770a\x00",
                "a".repeat(64)
            )
            .into_bytes()
        );
        let absent = WslWorking {
            path: strings(&["a", "b", "n.txt"]),
            present: None,
            folders: strings(&["a", "b"]),
            executable: true,
            content: Content::Source(Source {
                name: ".merge_file_x".to_string(),
                size: 9,
                sha256: "b".repeat(64),
            }),
        };
        let command = working_command(&installation(), &unit, &roots, &absent, &base());
        assert_eq!(
            stdin_bytes(&command),
            format!(
                "0\x000\x003\x00a\x00b\x00n.txt\x00working\x00absent\x00100755\x002\x00a\x00b\x00source\x00.merge_file_x\x009\x00{}\x00",
                "b".repeat(64)
            )
            .into_bytes()
        );
        let folders = strings(&["a", "b"]);
        let written = |result: R, made: usize, source_kept: bool| Written {
            result,
            folders: folders[..made].to_vec(),
            source_kept,
        };
        for (stdout, expected) in [
            ("Sreplaced\x002\0removed\0", written(R::Replaced, 2, false)),
            ("Sreplaced\x002\0none\0", written(R::Replaced, 2, false)),
            ("Sreplaced\x002\0kept\0", written(R::Replaced, 2, true)),
            ("Sstale\x001\0", written(R::Stale, 1, false)),
            ("Sstale\x000\0", written(R::Stale, 0, false)),
            (
                "Srefused\0not-regular\x000\0",
                written(R::NotRegular, 0, false),
            ),
            (
                "Srefused\0hard-link\x000\0",
                written(R::Refused(Reason::HardLink), 0, false),
            ),
            (
                "Srefused\0owner\x002\0",
                written(R::Refused(Reason::Owner), 2, false),
            ),
            (
                "Srefused\0xattr\x000\0",
                written(R::Refused(Reason::Xattr), 0, false),
            ),
            (
                "Serror\0io-error\x001\0",
                written(R::Error(C::IoError), 1, false),
            ),
            ("Sinvalid\x000\0", written(R::Invalid, 0, false)),
        ] {
            assert_eq!(
                working_reply(output(0, stdout), &folders),
                expected,
                "{stdout:?}"
            );
        }
        let interrupted = written(R::Interrupted, 0, false);
        for stdout in [
            "Sreplaced\x002\0",
            "Sreplaced\x001\0removed\0",
            "Sreplaced\x002\0lost\0",
            "Sstale\0",
            "Sstale\x003\0",
            "Srefused\0security\x000\0",
            "Srefused\0read-only\x000\0",
            "Serror\0sharing-violation\x000\0",
            "Sinvalid\x001\0",
        ] {
            assert_eq!(
                working_reply(output(0, stdout), &folders),
                interrupted,
                "{stdout:?}"
            );
        }
        assert_eq!(
            working_reply(output(3, "Sreplaced\x002\0none\0"), &folders),
            interrupted
        );
    }

    /// Feature 008 contract Δ11: mode `tempRemove` takes the name, the size, and the SHA-256 on stdin.
    #[test]
    fn the_temp_remove_mode_takes_the_name_and_the_expected_facts() {
        use crate::file_replace::TempResult as T;
        use crate::schema::process_reply::FileReplaceErrorCode as C;
        let roots = [
            "/home/u/repo".to_string(),
            "/home/u/repo/.git".to_string(),
            "/home/u/repo/.git".to_string(),
        ];
        let unit = unit_name(OPERATION, 5).expect("unit");
        let sha = "c".repeat(64);
        let command = temp_remove_command(
            &installation(),
            &unit,
            &roots,
            ".merge_file_x",
            (9, &sha),
            &base(),
        );
        assert_eq!(perl_tail(&command)[1], "tempRemove");
        assert_eq!(
            stdin_bytes(&command),
            format!(".merge_file_x\x009\x00{sha}\x00").into_bytes()
        );
        for (stdout, expected) in [
            ("Sremoved\0", T::Removed),
            ("Sstale\0", T::Stale),
            ("Sabsent\0", T::Absent),
            ("Serror\0access-denied\0", T::Error(C::AccessDenied)),
            ("Sremoved\0stale\0", T::Interrupted),
            ("removed\0", T::Interrupted),
        ] {
            assert_eq!(temp_remove_reply(output(0, stdout)), expected, "{stdout:?}");
        }
        assert_eq!(
            temp_remove_reply(None),
            T::Interrupted,
            "no output: the outcome is unknown"
        );
    }

    /// Feature 005 contract Δ11: mode `scratch` gets its operation and the folder name, and `sweep` lists the names after `swept`.
    #[test]
    fn the_scratch_mode_creates_removes_and_sweeps_by_name() {
        let unit = unit_name(OPERATION, 3).expect("unit");
        let name = "arbareto-preview-1-2-0123456789abcdef".to_string();
        let create = scratch_command(
            &installation(),
            &unit,
            &Scratch::Create(name.clone()),
            &base(),
        );
        assert_eq!(
            perl_tail(&create),
            strings(&[
                "--",
                "scratch",
                "/",
                "/",
                "/",
                "/usr/local/bin/git",
                "/usr/bin/sha256sum"
            ])
        );
        assert_eq!(
            stdin_bytes(&create),
            format!("create\0{name}\0").into_bytes()
        );
        let remove = scratch_command(
            &installation(),
            &unit,
            &Scratch::Remove(name.clone()),
            &base(),
        );
        assert_eq!(
            stdin_bytes(&remove),
            format!("remove\0{name}\0").into_bytes()
        );
        let sweep = scratch_command(&installation(), &unit, &Scratch::Sweep, &base());
        assert_eq!(stdin_bytes(&sweep), b"sweep\0");
        assert!(matches!(
            scratch_reply(output(0, "Screated\0"), &Scratch::Create(name.clone())),
            ScratchResult::Created
        ));
        assert!(matches!(
            scratch_reply(output(0, "Sremoved\0"), &Scratch::Remove(name.clone())),
            ScratchResult::Removed
        ));
        assert!(matches!(
            scratch_reply(output(0, &format!("Sswept\0{name}\0")), &Scratch::Sweep),
            ScratchResult::Swept(names) if names == vec![name.clone()]
        ));
        assert!(matches!(
            scratch_reply(output(0, "Sswept\0"), &Scratch::Sweep),
            ScratchResult::Swept(names) if names.is_empty()
        ));
        assert!(matches!(
            scratch_reply(
                output(0, "Serror\0access-denied\0"),
                &Scratch::Create(name.clone())
            ),
            ScratchResult::Error(crate::schema::process_reply::FileFactErrorCode::AccessDenied)
        ));
        for stdout in ["created\0", "Sremoved\0", "Screated\0extra\0"] {
            assert!(
                matches!(
                    scratch_reply(output(0, stdout), &Scratch::Create(name.clone())),
                    ScratchResult::Error(
                        crate::schema::process_reply::FileFactErrorCode::OtherError
                    )
                ),
                "{stdout:?}"
            );
        }
    }

    /// Feature 004 contract Δ11 `openWorktree`: a Linux record path maps to the UNC form under the server and distro of the root.
    #[test]
    fn a_linux_worktree_path_maps_under_the_unc_prefix_of_its_repository() {
        let root = Path::new(r"\\wsl.localhost\Ubuntu-24.04\home\u\repo");
        assert_eq!(
            unc_path(root, "/home/u/repo-wt"),
            Some(PathBuf::from(
                r"\\wsl.localhost\Ubuntu-24.04\home\u\repo-wt"
            ))
        );
        assert_eq!(
            unc_path(Path::new(r"\\WSL$\ubuntu-24.04\r"), "/srv/a b/c"),
            Some(PathBuf::from(r"\\WSL$\ubuntu-24.04\srv\a b\c"))
        );
        for linux in [
            "",
            "/",
            "home/u/wt",
            "/home//wt",
            "/home/./wt",
            "/home/../wt",
            "/home/u/",
            r"/home/a\b",
            "/home/a:b",
            "/home/a\u{f03a}b",
        ] {
            assert_eq!(unc_path(root, linux), None, "{linux:?}");
        }
        for root in [r"C:\repo", r"\\host\share\repo", r"\\wsl.localhost"] {
            assert_eq!(unc_path(Path::new(root), "/home/u/wt"), None, "{root}");
        }
        let mapped = unc_path(root, "/home/u/wt").expect("mapped");
        assert_eq!(
            linux_path(&mapped, "Ubuntu-24.04").as_deref(),
            Some("/home/u/wt")
        );
    }

    /// Answers each `run` with the next scripted output and records the command.
    struct FakeHost {
        outputs: RefCell<VecDeque<Option<Output>>>,
        commands: RefCell<Vec<Command>>,
        keys: Vec<Key>,
    }

    impl FakeHost {
        fn new(outputs: Vec<Option<Output>>, keys: Vec<Key>) -> FakeHost {
            FakeHost {
                outputs: RefCell::new(outputs.into()),
                commands: RefCell::new(Vec::new()),
                keys,
            }
        }
    }

    impl Host for FakeHost {
        fn run(&self, command: &Command) -> Option<Output> {
            self.commands.borrow_mut().push(command.clone());
            self.outputs
                .borrow_mut()
                .pop_front()
                .expect("scripted output")
        }

        fn keys(&self) -> Vec<Key> {
            self.keys.clone()
        }

        fn run_walk(
            &self,
            command: &Command,
            _cap: usize,
            _deadline: Duration,
            _stop: HANDLE,
        ) -> Ended {
            Ended {
                output: self.run(command),
                deadline: false,
                process: None,
            }
        }
    }

    fn key(guid: &str, name: &str, version: u32) -> Key {
        Key {
            guid: guid.to_string(),
            name: name.to_string(),
            version,
        }
    }

    fn values<'a>(environment: &'a [(OsString, OsString)], name: &str) -> Vec<&'a OsString> {
        environment
            .iter()
            .filter(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v)
            .collect()
    }

    fn every_kind_of_command() -> Vec<Command> {
        let inst = installation();
        let read = strings(&["--no-lazy-fetch", "status"]);
        vec![
            list_command(false, &base()),
            list_command(true, &base()),
            probe_command("Ubuntu-24.04", "/home/user/r a$b", &base()),
            git_command(
                &inst,
                Mode::Read,
                "arbareto-x-1.scope",
                None,
                "/r",
                &read,
                &base(),
                Stdin::Closed,
            )
            .expect("read"),
            git_command(
                &inst,
                Mode::Remote,
                "arbareto-x-3.scope",
                None,
                "/r",
                &read,
                &base(),
                Stdin::Closed,
            )
            .expect("remote"),
            git_command(
                &inst,
                Mode::Integrate,
                "arbareto-x-4.scope",
                None,
                "/r",
                &read,
                &base(),
                Stdin::Closed,
            )
            .expect("integrate"),
            wrapped(
                &inst,
                Mode::Probe,
                "arbareto-x-2.scope",
                None,
                STAT,
                &strings(&["--dereference", "--format=%i", "/"]),
                &base(),
                Stdin::Closed,
            ),
            anchor_command(&inst, OPERATION, &base()).expect("anchor"),
        ]
    }

    // ---- T205: distro checks ----

    #[test]
    fn the_list_parser_accepts_strict_utf8_only() {
        assert_eq!(
            parse_list(b"Ubuntu-24.04\r\nUbuntu\r\n"),
            Some(strings(&["Ubuntu-24.04", "Ubuntu"]))
        );
        assert_eq!(parse_list(b"Debian\n"), Some(strings(&["Debian"])));
        assert_eq!(
            parse_list("Ubuntu-\u{e9}\r\n".as_bytes()),
            Some(strings(&["Ubuntu-\u{e9}"]))
        );
        assert_eq!(parse_list(b""), Some(Vec::new()));
        // Research R13 P3: without WSL_UTF8=1, wsl.exe printed UTF-16LE.
        let utf16: Vec<u8> = "\u{feff}Ubuntu\r\n"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert_eq!(parse_list(&utf16), None);
        let no_bom: Vec<u8> = "Ubuntu\r\n"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert_eq!(parse_list(&no_bom), None, "NUL is no name character");
        assert_eq!(parse_list(b"Ubu\xc3\x28ntu\r\n"), None);
        assert_eq!(parse_list(b"Ubuntu\xff\r\n"), None);
    }

    #[test]
    fn the_registry_lookup_finds_the_guid_and_version_of_the_listed_name() {
        let keys = vec![key(GUID, "Ubuntu-24.04", 2), key(OTHER_GUID, "Legacy", 1)];
        assert_eq!(lookup(&keys, "Ubuntu-24.04"), Ok(&keys[0]));
        assert_eq!(lookup(&keys, "Legacy"), Err(Reason::NotWsl2));
        assert_eq!(lookup(&keys, "ubuntu-24.04"), Err(Reason::DistroMissing));
        assert_eq!(lookup(&keys, "Fedora"), Err(Reason::DistroMissing));
    }

    #[test]
    fn the_distro_facts_come_from_the_two_list_calls_and_the_registration_keys() {
        let keys = vec![key(GUID, "Ubuntu-24.04", 2), key(OTHER_GUID, "Ubuntu", 2)];
        let host = FakeHost::new(
            vec![
                output(0, "Ubuntu-24.04\r\nUbuntu\r\n"),
                output(0, "Ubuntu-24.04\r\n"),
            ],
            keys.clone(),
        );
        let facts = distros(&host, &base()).expect("facts");
        assert_eq!(facts.listed, strings(&["Ubuntu-24.04", "Ubuntu"]));
        assert_eq!(facts.running, strings(&["Ubuntu-24.04"]));
        assert_eq!(facts.keys, keys);
        let commands = host.commands.borrow();
        assert_eq!(commands[0].arguments, strings(&["--list", "--quiet"]));
        assert_eq!(
            commands[1].arguments,
            strings(&["--list", "--running", "--quiet"])
        );
        assert!(
            commands
                .iter()
                .all(|c| !c.arguments.iter().any(|a| a == "--verbose"))
        );
    }

    #[test]
    fn a_missing_wsl_exe_or_a_failed_list_call_gives_wsl_missing() {
        let keys = vec![key(GUID, "Ubuntu-24.04", 2)];
        let cases = [
            vec![None],
            vec![output(1, "")],
            vec![Some(Output {
                exit_code: None,
                stdout: Vec::new(),
            })],
            vec![output(0, "Ubuntu-24.04\r\n"), None],
            vec![output(0, "Ubuntu-24.04\r\n"), output(4294967295, "")],
            vec![output(0, "Ubu\u{0}ntu\r\n")],
        ];
        for outputs in cases {
            let host = FakeHost::new(outputs, keys.clone());
            assert_eq!(
                distros(&host, &base()).err(),
                Some(Reason::WslMissing),
                "{:?}",
                host.commands.borrow().len()
            );
        }
    }

    // ---- T212 decision W9: the stop Event of a walk ----

    /// A manual-reset Event without a name, owned by the caller.
    fn walk_event() -> OwnedHandle {
        // SAFETY: no name and no security attributes. The returned handle is open and owned.
        let event =
            unsafe { windows::Win32::System::Threading::CreateEventW(None, true, false, None) }
                .expect("event");
        // SAFETY: `CreateEventW` returned an open handle that nothing else owns.
        unsafe { OwnedHandle::from_raw_handle(event.0) }
    }

    fn set(event: &OwnedHandle) {
        // SAFETY: `event` keeps the handle open for the call.
        unsafe { windows::Win32::System::Threading::SetEvent(HANDLE(event.as_raw_handle())) }
            .expect("set event");
    }

    /// Review V1: after `wsl.exe` ends, a set stop Event also ends the wait for the last stdout bytes.
    #[test]
    fn a_set_stop_ends_the_wait_for_stdout_after_the_process_ended() {
        use std::os::windows::io::IntoRawHandle;
        let child = std::process::Command::new(test_exe())
            .args(crate::jobs::tests::child_arguments(&["sleep", "0"]))
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("child");
        // The writers stay open, so the readers never see end-of-file.
        let (stdout, _stdout_writer) = std::io::pipe().expect("pipe");
        let (stderr, _stderr_writer) = std::io::pipe().expect("pipe");
        let spawned = Spawned {
            process: HANDLE(child.into_raw_handle()),
            pid: 0,
            stdin: None,
            stdout: File::from(OwnedHandle::from(stdout)),
            stderr: File::from(OwnedHandle::from(stderr)),
        };
        let event = walk_event();
        let stop = HANDLE(event.as_raw_handle());
        let started = Instant::now();
        let ended = std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(500));
                set(&event);
            });
            collect(spawned, 64, Duration::from_secs(5), Some(stop))
        });
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "the stop ends the stdout wait: {:?}",
            started.elapsed()
        );
        assert!(ended.output.is_none(), "a stopped walk keeps no output");
    }

    /// Review S3: a walk whose stop Event is already set starts no `wsl.exe`.
    #[test]
    fn a_walk_with_a_set_stop_starts_no_process() {
        let job = Job::create().expect("Job");
        let directory = std::env::temp_dir();
        let host = JobHost {
            job: job.handle(),
            current_dir: &directory,
        };
        let command = Command {
            program: test_exe(),
            arguments: crate::jobs::tests::child_arguments(&["sleep", "60000"]),
            environment: std::env::vars_os().collect(),
            stdin: Stdin::Closed,
        };
        let event = walk_event();
        set(&event);
        let ended = host.run_walk(
            &command,
            64,
            Duration::from_secs(5),
            HANDLE(event.as_raw_handle()),
        );
        assert!(ended.output.is_none());
        assert_eq!(
            job.total_processes().expect("accounting"),
            0,
            "no process started"
        );
    }

    // ---- T205: process launch ----

    #[test]
    fn each_wsl_exe_process_gets_utf8_an_empty_wslenv_no_window_and_the_system32_program() {
        let system_root = std::env::var_os("SystemRoot").expect("SystemRoot");
        let expected = Path::new(&system_root).join(r"System32\wsl.exe");
        assert!(
            wsl_program()
                .as_os_str()
                .eq_ignore_ascii_case(expected.as_os_str()),
            "{:?}",
            wsl_program()
        );
        let directory = std::env::temp_dir();
        for command in every_kind_of_command() {
            assert_eq!(command.program, wsl_program());
            let environment = &command.environment;
            assert_eq!(values(environment, "WSL_UTF8"), [&OsString::from("1")]);
            assert_eq!(values(environment, "WSLENV"), [&OsString::new()]);
            assert_eq!(
                values(environment, "SystemRoot"),
                [&OsString::from(r"C:\Windows")]
            );
            assert_eq!(values(environment, "GIT_TRACE"), [&OsString::from("1")]);
            let request = command.spawn_request(&directory);
            assert_eq!(request.program, wsl_program().as_path());
            assert!(request.wsl, "a wsl.exe request");
            let flags = creation_flags(request.wsl);
            assert!(flags.contains(CREATE_NO_WINDOW), "CREATE_NO_WINDOW");
            assert!(!flags.contains(DETACHED_PROCESS), "no DETACHED_PROCESS");
        }
    }

    #[test]
    fn the_array_starts_with_the_distribution_and_the_wrapper_text_equals_the_contract_file() {
        let command = git_command(
            &installation(),
            Mode::Read,
            "arbareto-op-1.scope",
            None,
            "/home/user/r a$b",
            &strings(&["--no-lazy-fetch", "status", "--porcelain=v2"]),
            &base(),
            Stdin::Closed,
        )
        .expect("read");
        let wrapper = json_text("wrapper");
        let expected = [
            "--distribution",
            "Ubuntu-24.04",
            "--cd",
            "/",
            "--exec",
            "/bin/sh",
            "-c",
            wrapper.as_str(),
            "sh",
            "arbareto-op-1.scope",
            "read",
            "",
            "/usr/bin/systemd-run",
            "/usr/bin/systemctl",
            "/usr/bin/setsid",
            "1",
            "/usr/local/bin/git",
            "--no-lazy-fetch",
            "-C",
            "/home/user/r a$b",
            "status",
            "--porcelain=v2",
        ];
        assert_eq!(command.arguments, strings(&expected));
        assert_eq!(texts().wrapper, wrapper);
        assert_eq!(texts().anchor, json_text("anchor"));
        assert_eq!(texts().probe, json_text("probe"));
        // T378: a `systemd-run` without `--expand-environment=no` gets an empty `noexp`.
        let older = Installation {
            noexpand: false,
            ..installation()
        };
        let command = git_command(
            &older,
            Mode::Read,
            "arbareto-op-1.scope",
            None,
            "/r",
            &strings(&["--no-lazy-fetch", "status"]),
            &base(),
            Stdin::Closed,
        )
        .expect("read");
        assert_eq!(
            command.arguments[14..17],
            strings(&["/usr/bin/setsid", "", "/usr/local/bin/git"])
        );
    }

    /// Feature 002 contract Δ11: the wrapper mode `search` sets `LC_ALL=C.UTF-8`.
    /// The fixed script `matchingProbe` exists in the contract file.
    #[test]
    fn the_search_mode_sets_a_c_utf8_locale_and_the_matching_probe_script_exists() {
        let wrapper = json_text("wrapper");
        let lines: Vec<&str> = wrapper.lines().collect();
        assert!(
            lines.contains(&"search) export LC_ALL=C.UTF-8 ;;"),
            "{wrapper}"
        );
        let probe = json_text("matchingProbe");
        let lines: Vec<&str> = probe.lines().collect();
        assert_eq!(lines.first(), Some(&"git=$1 dir=$2 tip=$3 count=$4"));
        assert!(lines.contains(&"trap 'rm -rf -- \"$dir\"' EXIT"), "{probe}");
    }

    const PROBE_DIR: &str = "/tmp/arbareto-probe-0f0f0f0f-0000-4000-8000-0000000000aa";
    const PROBE_TIP: &str = "0123456789abcdef0123456789abcdef01234567";

    /// The folder, the tip, the run length 2, and two runs of 2 items.
    fn probe_arguments() -> Vec<String> {
        strings(&[
            PROBE_DIR,
            PROBE_TIP,
            "2",
            "--no-lazy-fetch",
            "--grep=a",
            "--no-lazy-fetch",
            "--grep=b",
        ])
    }

    /// Feature 002 contract Δ3 "Matching probe": the shell runs the fixed script through the wrapper in mode `search`.
    #[test]
    fn the_matching_probe_runs_the_contract_script_with_the_approved_git_in_search_mode() {
        let input = b"blob\nmark :1\n".to_vec();
        let command = matching_probe_command(
            &installation(),
            "arbareto-op-1.scope",
            &probe_arguments(),
            &base(),
            Stdin::Bytes(input.clone()),
        )
        .expect("probe");
        let (wrapper, probe) = (json_text("wrapper"), json_text("matchingProbe"));
        let mut expected = strings(&[
            "--distribution",
            "Ubuntu-24.04",
            "--cd",
            "/",
            "--exec",
            "/bin/sh",
            "-c",
            &wrapper,
            "sh",
            "arbareto-op-1.scope",
            "search",
            "",
            "/usr/bin/systemd-run",
            "/usr/bin/systemctl",
            "/usr/bin/setsid",
            "1",
            "/bin/sh",
            "-c",
            &probe,
            "sh",
            "/usr/local/bin/git",
        ]);
        expected.extend(probe_arguments());
        assert_eq!(command.arguments, expected);
        assert_eq!(texts().matching_probe, probe);
        assert_eq!(command.environment, environment(&base()));
        let Stdin::Bytes(bytes) = &command.stdin else {
            panic!("stdin bytes");
        };
        assert_eq!(bytes.as_slice(), input.as_slice());
    }

    /// Feature 002 contract Δ6: each broken probe argument is refused, so no process sees it.
    #[test]
    fn the_matching_probe_refuses_each_broken_argument() {
        let edit = |at: usize, value: &str| {
            let mut arguments = probe_arguments();
            arguments[at] = value.to_string();
            arguments
        };
        let run_length = |n: &str| {
            strings(&[
                PROBE_DIR,
                PROBE_TIP,
                n,
                "--no-lazy-fetch",
                "--no-lazy-fetch",
            ])
        };
        let cases = [
            ("no arguments", Vec::new()),
            (
                "no runs and no run length",
                strings(&[PROBE_DIR, PROBE_TIP]),
            ),
            (
                "another folder",
                edit(
                    0,
                    "/tmp/arbareto-other-0f0f0f0f-0000-4000-8000-0000000000aa",
                ),
            ),
            (
                "a folder without the leading slash",
                edit(0, &PROBE_DIR[1..]),
            ),
            (
                "an uppercase folder ID",
                edit(
                    0,
                    "/tmp/arbareto-probe-0F0F0F0F-0000-4000-8000-0000000000AA",
                ),
            ),
            (
                "a folder below the probe folder",
                edit(0, &format!("{PROBE_DIR}/x")),
            ),
            ("a folder without an ID", edit(0, "/tmp/arbareto-probe-")),
            ("a short tip", edit(1, &PROBE_TIP[..39])),
            ("an uppercase tip", edit(1, &PROBE_TIP.to_uppercase())),
            ("a SHA-256 tip", edit(1, &"a".repeat(64))),
            (
                "a tip with a non-hex digit",
                edit(1, &format!("{}g", &PROBE_TIP[..39])),
            ),
            ("run length 0", strings(&[PROBE_DIR, PROBE_TIP, "0"])),
            ("run length 01", run_length("01")),
            ("run length +2", edit(2, "+2")),
            ("run length a[$(id)]", edit(2, "a[$(id)]")),
            ("run length 1 with runs of 2", edit(2, "1")),
            ("run length 3 with runs of 2", edit(2, "3")),
            ("an incomplete run", {
                let mut arguments = probe_arguments();
                arguments.push("--no-lazy-fetch".to_string());
                arguments
            }),
            ("one item too many", {
                let mut arguments = probe_arguments();
                arguments.push("--grep=c".to_string());
                arguments
            }),
            (
                "a first run without --no-lazy-fetch first",
                edit(3, "--grep=a"),
            ),
            (
                "a second run without --no-lazy-fetch first",
                edit(5, "--grep=b"),
            ),
            (
                "clone",
                strings(&[
                    PROBE_DIR,
                    PROBE_TIP,
                    "4",
                    "--no-lazy-fetch",
                    "clone",
                    "/a",
                    "/b",
                ]),
            ),
            (
                "worktree add in the second run",
                strings(&[
                    PROBE_DIR,
                    PROBE_TIP,
                    "4",
                    "--no-lazy-fetch",
                    "rev-list",
                    "--stdin",
                    "--all",
                    "--no-lazy-fetch",
                    "worktree",
                    "add",
                    "/b",
                ]),
            ),
        ];
        for (name, arguments) in cases {
            assert_eq!(
                matching_probe_command(
                    &installation(),
                    "arbareto-op-1.scope",
                    &arguments,
                    &base(),
                    Stdin::Closed
                )
                .err(),
                Some(INVALID),
                "{name}"
            );
        }
        assert!(
            matching_probe_command(
                &installation(),
                "arbareto-op-1.scope",
                &run_length("1"),
                &base(),
                Stdin::Closed
            )
            .is_ok(),
            "run length 1"
        );
        // Feature 019 contract Δ2: one or more runs of one length.
        for runs in [1, 3] {
            let mut arguments = strings(&[PROBE_DIR, PROBE_TIP, "2"]);
            for _ in 0..runs {
                arguments.extend(strings(&["--no-lazy-fetch", "--stdin"]));
            }
            let command = matching_probe_command(
                &installation(),
                "arbareto-op-1.scope",
                &arguments,
                &base(),
                Stdin::Closed,
            );
            assert!(command.is_ok(), "{runs} runs of 2");
        }
    }

    /// Feature 026 contract Δ3 "Grep probe": the fixed script through the wrapper in mode `search`, and each broken argument is refused.
    #[test]
    fn the_grep_probe_runs_the_contract_script_in_search_mode_and_refuses_each_broken_argument() {
        let git_dir = format!("--git-dir={PROBE_DIR}");
        let arguments = strings(&[PROBE_DIR, "--no-lazy-fetch", &git_dir, "grep", "-e", "є"]);
        let run = |arguments: &[String]| {
            grep_probe_command(
                &installation(),
                "arbareto-op-1.scope",
                arguments,
                &base(),
                Stdin::Closed,
            )
        };
        let command = run(&arguments).expect("probe");
        let probe = json_text("grepProbe");
        let at = command.arguments.len() - arguments.len();
        assert_eq!(command.arguments[at..], arguments);
        assert_eq!(
            command.arguments[at - 5..at],
            strings(&["/bin/sh", "-c", &probe, "sh", "/usr/local/bin/git"])
        );
        assert_eq!(command.arguments[10], "search");
        for line in [
            "mkdir -- \"$dir\" || exit 125",
            "trap 'rm -rf -- \"$dir\"' EXIT",
        ] {
            assert!(probe.lines().any(|l| l == line), "{line}");
        }
        let edit = |at: usize, value: &str| {
            let mut arguments = arguments.clone();
            arguments[at] = value.to_string();
            arguments
        };
        let cases = [
            ("no arguments", Vec::new()),
            ("no Git arguments", arguments[..1].to_vec()),
            ("no --git-dir", arguments[..2].to_vec()),
            ("another folder", edit(0, "/tmp/other")),
            (
                "a folder below the probe folder",
                edit(0, &format!("{PROBE_DIR}/x")),
            ),
            ("no --no-lazy-fetch first", edit(1, "--no-optional-locks")),
            ("another --git-dir", edit(2, "--git-dir=/home/u/r/.git")),
            (
                "clone",
                strings(&[PROBE_DIR, "--no-lazy-fetch", &git_dir, "clone", "/a", "/b"]),
            ),
            (
                "worktree add",
                strings(&[
                    PROBE_DIR,
                    "--no-lazy-fetch",
                    &git_dir,
                    "worktree",
                    "add",
                    "/b",
                ]),
            ),
        ];
        for (name, arguments) in cases {
            assert_eq!(run(&arguments).err(), Some(INVALID), "{name}");
        }
    }

    /// The folder, phase `a`, the bound `TRUST_INPUT_BYTES`, and two targets.
    fn work_arguments() -> Vec<String> {
        strings(&[
            PROBE_DIR,
            "a",
            "4194304",
            "/home/u/r/m/000",
            "/home/u/r/m/001",
        ])
    }

    /// Feature 005 contract Δ3 `readSubmoduleWork` "WSL route", Δ6, Δ11: the fixed script through the wrapper in mode `read`.
    #[test]
    fn the_submodule_work_script_runs_with_the_approved_git_in_read_mode() {
        let command = submodule_work_command(
            &installation(),
            "arbareto-op-1.scope",
            &work_arguments(),
            &base(),
            Stdin::Closed,
        )
        .expect("work");
        let (wrapper, work) = (json_text("wrapper"), json_text("submoduleWork"));
        let mut expected = strings(&[
            "--distribution",
            "Ubuntu-24.04",
            "--cd",
            "/",
            "--exec",
            "/bin/sh",
            "-c",
            &wrapper,
            "sh",
            "arbareto-op-1.scope",
            "read",
            "",
            "/usr/bin/systemd-run",
            "/usr/bin/systemctl",
            "/usr/bin/setsid",
            "1",
            "/bin/sh",
            "-c",
            &work,
            "sh",
            "/usr/local/bin/git",
        ]);
        expected.extend(work_arguments());
        assert_eq!(command.arguments, expected);
        assert_eq!(texts().submodule_work, work);
        assert_eq!(command.environment, environment(&base()));
        assert!(matches!(command.stdin, Stdin::Closed));
        let lines: Vec<&str> = work.lines().collect();
        assert_eq!(lines.first(), Some(&"git=$1 dir=$2 phase=$3 bound=$4"));
        for line in [
            "umask 077",
            "mkdir -- \"$dir\" || exit 1",
            "trap 'rm -rf -- \"$dir\"' EXIT",
        ] {
            assert!(lines.contains(&line), "{line}");
        }
    }

    /// Feature 005 contract Δ6: each broken `submoduleWork` argument is refused, so no process sees it.
    #[test]
    fn the_submodule_work_command_refuses_each_broken_argument() {
        let edit = |at: usize, value: &str| {
            let mut arguments = work_arguments();
            arguments[at] = value.to_string();
            arguments
        };
        let targets = |count: usize| {
            let mut arguments = strings(&[PROBE_DIR, "b", "1"]);
            arguments.extend((0..count).map(|i| format!("/home/u/r/m/{i:03}")));
            arguments
        };
        let cases = [
            ("no arguments", Vec::new()),
            ("no targets", strings(&[PROBE_DIR, "a", "1"])),
            (
                "another folder",
                edit(
                    0,
                    "/tmp/arbareto-other-0f0f0f0f-0000-4000-8000-0000000000aa",
                ),
            ),
            (
                "a folder without the leading slash",
                edit(0, &PROBE_DIR[1..]),
            ),
            (
                "an uppercase folder ID",
                edit(
                    0,
                    "/tmp/arbareto-probe-0F0F0F0F-0000-4000-8000-0000000000AA",
                ),
            ),
            (
                "a folder below the probe folder",
                edit(0, &format!("{PROBE_DIR}/x")),
            ),
            ("phase c", edit(1, "c")),
            ("phase A", edit(1, "A")),
            ("an empty phase", edit(1, "")),
            ("phase ab", edit(1, "ab")),
            ("bound 01", edit(2, "01")),
            ("bound 0", edit(2, "0")),
            ("bound +1", edit(2, "+1")),
            ("an empty bound", edit(2, "")),
            ("bound a[$(id)]", edit(2, "a[$(id)]")),
            ("a bound above STATUS_LISTING_BYTES", edit(2, "33554433")),
            ("a bound of 30 digits", edit(2, &"1".repeat(30))),
            ("17 targets", targets(17)),
            ("a relative target", edit(3, "home/u/r/m/000")),
            ("a target that is an option", edit(4, "-C")),
            ("an empty target", edit(4, "")),
        ];
        for (name, arguments) in cases {
            assert_eq!(
                submodule_work_command(
                    &installation(),
                    "arbareto-op-1.scope",
                    &arguments,
                    &base(),
                    Stdin::Closed
                )
                .err(),
                Some(INVALID),
                "{name}"
            );
        }
        for (name, arguments) in [
            ("bound 1", edit(2, "1")),
            ("bound STATUS_LISTING_BYTES", edit(2, "33554432")),
            ("phase b", edit(1, "b")),
            ("one target", targets(1)),
            ("16 targets", targets(16)),
        ] {
            assert!(
                submodule_work_command(
                    &installation(),
                    "arbareto-op-1.scope",
                    &arguments,
                    &base(),
                    Stdin::Closed
                )
                .is_ok(),
                "{name}"
            );
        }
    }

    #[test]
    fn every_mode_passes_the_setsid_path_and_only_a_mutation_passes_an_index_file() {
        let inst = installation();
        let arguments = strings(&["--no-lazy-fetch", "status"]);
        for (mode, name) in [
            (Mode::Probe, "probe"),
            (Mode::Read, "read"),
            (Mode::Mutation, "mutation"),
            (Mode::Network, "network"),
            (Mode::Search, "search"),
            (Mode::Remote, "remote"),
            (Mode::Integrate, "integrate"),
            (Mode::Mergetool, "mergetool"),
            (Mode::Difftool, "difftool"),
            (Mode::Background, "background"),
        ] {
            let command = git_command(
                &inst,
                mode,
                "arbareto-op-3.scope",
                None,
                "/r",
                &arguments,
                &base(),
                Stdin::Closed,
            )
            .expect("command");
            assert_eq!(command.arguments[10], name);
            assert_eq!(command.arguments[11], "");
            assert_eq!(command.arguments[14], "/usr/bin/setsid");
            assert_eq!(command.arguments[15], "1", "noexp");
        }
        let index = "/r/.git/arbareto-candidate-1";
        let mutation = git_command(
            &inst,
            Mode::Mutation,
            "arbareto-op-4.scope",
            Some(index),
            "/r",
            &arguments,
            &base(),
            Stdin::Closed,
        )
        .expect("mutation");
        assert_eq!(mutation.arguments[11], index);
        for mode in [
            Mode::Probe,
            Mode::Read,
            Mode::Network,
            Mode::Search,
            Mode::Remote,
            Mode::Integrate,
            Mode::Mergetool,
            Mode::Background,
        ] {
            assert_eq!(
                git_command(
                    &inst,
                    mode,
                    "arbareto-op-5.scope",
                    Some(index),
                    "/r",
                    &arguments,
                    &base(),
                    Stdin::Closed
                )
                .err(),
                Some(INVALID)
            );
        }
    }

    /// Feature 023 plan.md D11: the wrapper takes the plan ID and derives the folder in the distro, because the shell does not know `$HOME`.
    #[test]
    fn a_rebase_command_passes_a_checked_plan_id_before_git_and_no_other_command_uses_the_mode() {
        let arguments = strings(&["--no-lazy-fetch", "rebase", "--continue"]);
        let rebase = |plan: &str, directory: &str, arguments: &[String]| {
            rebase_command(
                &installation(),
                "arbareto-op-3.scope",
                plan,
                directory,
                arguments,
                &base(),
                Stdin::Closed,
            )
        };
        let command = rebase(OPERATION, "/r", &arguments).expect("command");
        assert_eq!(command.arguments[10], "rebase");
        assert_eq!(command.arguments[11], "", "no index");
        assert_eq!(
            command.arguments[16..],
            strings(&[
                OPERATION,
                "/usr/local/bin/git",
                "--no-lazy-fetch",
                "-C",
                "/r",
                "rebase",
                "--continue"
            ])
        );
        let upper = OPERATION.to_uppercase();
        let (nul, newline) = (format!("{OPERATION}\0"), format!("{OPERATION}\n"));
        let (up, slash) = (format!("../{OPERATION}"), format!("{OPERATION}/.."));
        let absolute = format!("/home/u/.local/state/arbareto/rebase-plans/{OPERATION}");
        for plan in [
            "", "..", "-x", &upper, &nul, &newline, &up, &slash, &absolute,
        ] {
            assert_eq!(
                rebase(plan, "/r", &arguments).err(),
                Some(INVALID),
                "{plan:?}"
            );
        }
        assert_eq!(rebase(OPERATION, "-x", &arguments).err(), Some(INVALID));
        assert_eq!(
            rebase(OPERATION, "/r", &arguments[1..]).err(),
            Some(INVALID)
        );
        let plain = git_command(
            &installation(),
            Mode::Rebase,
            "arbareto-op-3.scope",
            None,
            "/r",
            &arguments,
            &base(),
            Stdin::Closed,
        );
        assert_eq!(plain.err(), Some(INVALID), "a rebase without a plan");
    }

    /// Contract §6 "Repository binding": the binding comes before the unit name, and it holds the identity text of the wrapper compare.
    #[test]
    fn a_bound_command_names_its_directory_and_the_registered_git_directory() {
        let arguments = strings(&["--no-lazy-fetch", "status"]);
        let command = git_command(
            &installation(),
            Mode::Read,
            "arbareto-op-1.scope",
            None,
            "/r",
            &arguments,
            &base(),
            Stdin::Closed,
        )
        .expect("command");
        let identity = WslIdentity {
            guid: GUID.to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "42".to_string(),
        };
        let plain = command.arguments.clone();
        let bound = command.bind("/r", &identity).arguments;
        assert_eq!(bound[..9], plain[..9]);
        assert_eq!(
            bound[9..13],
            ["bind", "/usr/bin/stat", "/r", "42 ef53:fedc9aa3bd65bc57"]
        );
        assert_eq!(bound[13..], plain[9..]);
        assert_eq!(bound[13], "arbareto-op-1.scope");
    }

    #[test]
    fn the_wrapper_sets_no_prompt_and_runs_setsid_wait_inside_the_scope_in_every_mode() {
        let wrapper = json_text("wrapper");
        let lines: Vec<&str> = wrapper.lines().collect();
        let case = lines
            .iter()
            .position(|l| l.starts_with("case $mode in"))
            .expect("mode case");
        let esac = lines.iter().position(|l| *l == "esac").expect("esac");
        let prompt = lines
            .iter()
            .position(|l| *l == "export GIT_TERMINAL_PROMPT=0")
            .expect("GIT_TERMINAL_PROMPT=0");
        assert!(prompt < case, "outside the mode branches");
        // The optional binding comes first, and then the seven fixed arguments.
        assert_eq!(lines[0], "if [ \"$1\" = bind ]; then");
        let bound = lines.iter().position(|l| *l == "fi").expect("fi");
        assert_eq!(
            lines[bound + 1..bound + 3],
            [
                "unit=$1 mode=$2 index=$3 run=$4 ctl=$5 setsid=$6 noexp=$7",
                "shift 7"
            ]
        );
        let scope = lines
            .iter()
            .position(|l| l.contains("--user --scope"))
            .expect("scope line");
        assert!(scope > esac, "outside the mode branches");
        // T378: `--expand-environment=no` only with `noexp`. T377: the start byte goes to fd 4 inside the scope after `setsid`.
        // `systemd-run` and `setsid` write their stdout to stderr, so no other byte comes before it.
        assert_eq!(
            lines[scope],
            r#""$run" --user --scope --quiet --collect ${noexp:+--expand-environment=no} --unit="$unit" -- "$setsid" --wait /bin/sh -c 'printf S >&4 && exec "$@" >&4 4>&-' sh "$@" <&3 3<&- 4>&1 >&2 &"#
        );
        assert_eq!(STARTED, b'S');
        assert!(lines.contains(&"wait $!"));
        assert!(lines.contains(&"trap 'end; exit 129' HUP"));
        assert!(lines.contains(&"probe) export LC_ALL=C ;;"));
        assert!(lines.contains(&"network) export GIT_PROTOCOL_FROM_USER=0 ;;"));
        // Feature 003 contract Δ11: `remote` exports nothing more, and `integrate` exports `GIT_EDITOR=:`.
        assert!(lines.contains(&"read | mutation | remote) ;;"));
        assert!(lines.contains(&"integrate) export GIT_EDITOR=: ;;"));
        // Feature 004 contract Δ11: `mergetool` exports `GIT_EDITOR=:`.
        assert!(lines.contains(&"mergetool) export GIT_EDITOR=: ;;"));
        assert!(lines.contains(&"case $mode in probe | read | search) end ;; esac"));
        assert!(
            !json_text("anchor").contains("setsid"),
            "no setsid in the anchor"
        );
        let probe = json_text("probe");
        assert!(
            !probe.contains("findmnt"),
            "the Git probe starts no findmnt"
        );
        assert!(
            !probe.contains("--wait"),
            "the Git probe runs without the wrapper"
        );
    }

    #[test]
    fn for_git_no_lazy_fetch_is_the_first_program_argument_and_c_follows() {
        let inst = installation();
        let command = git_command(
            &inst,
            Mode::Mutation,
            "arbareto-op-1.scope",
            None,
            "/home/user/r",
            &strings(&["--no-lazy-fetch", "commit", "--quiet", "--file=-"]),
            &base(),
            Stdin::Bytes(b"message".to_vec()),
        )
        .expect("mutation");
        let program = command
            .arguments
            .iter()
            .position(|a| a == "/usr/local/bin/git")
            .expect("program");
        assert_eq!(
            command.arguments[program + 1..],
            strings(&[
                "--no-lazy-fetch",
                "-C",
                "/home/user/r",
                "commit",
                "--quiet",
                "--file=-"
            ])
        );
        for arguments in [strings(&["status"]), strings(&[]), strings(&["-C", "/x"])] {
            assert_eq!(
                git_command(
                    &inst,
                    Mode::Read,
                    "arbareto-op-2.scope",
                    None,
                    "/r",
                    &arguments,
                    &base(),
                    Stdin::Closed
                )
                .err(),
                Some(INVALID)
            );
        }
    }

    #[test]
    fn each_wrapper_process_closes_stdin_after_its_input_and_the_anchor_keeps_it_open() {
        let inst = installation();
        let arguments = strings(&["--no-lazy-fetch", "status"]);
        let directory = std::env::temp_dir();
        let with_input = git_command(
            &inst,
            Mode::Read,
            "arbareto-op-1.scope",
            None,
            "/r",
            &arguments,
            &base(),
            Stdin::Bytes(b"input".to_vec()),
        )
        .expect("read");
        assert!(matches!(
            with_input.spawn_request(&directory).input,
            Input::Bytes(b"input")
        ));
        let without = git_command(
            &inst,
            Mode::Read,
            "arbareto-op-2.scope",
            None,
            "/r",
            &arguments,
            &base(),
            Stdin::Closed,
        )
        .expect("read");
        assert!(matches!(
            without.spawn_request(&directory).input,
            Input::Closed
        ));
        let anchor = anchor_command(&inst, OPERATION, &base()).expect("anchor");
        assert!(matches!(
            anchor.spawn_request(&directory).input,
            Input::Stream
        ));
        let probe = probe_command("Ubuntu-24.04", "/home/user/r a$b", &base());
        assert!(matches!(
            probe.spawn_request(&directory).input,
            Input::Closed
        ));
    }

    #[test]
    fn the_unit_name_counts_the_processes_of_the_operation() {
        assert_eq!(
            unit_name(OPERATION, 1),
            Ok(format!("arbareto-{OPERATION}-1.scope"))
        );
        assert_eq!(
            unit_name(OPERATION, 27),
            Ok(format!("arbareto-{OPERATION}-27.scope"))
        );
    }

    #[test]
    fn the_unit_name_the_anchor_and_the_identity_refuse_an_operation_id_that_is_not_an_identifier()
    {
        let inst = installation();
        for operation in [
            "*",
            "0f0f0f0f-0000-4000-8000-0000000000a*",
            "0F0F0F0F-0000-4000-8000-0000000000AA",
            "--all",
            "",
        ] {
            assert_eq!(unit_name(operation, 1), Err(INVALID), "{operation:?}");
            assert!(
                matches!(anchor_command(&inst, operation, &base()), Err(INVALID)),
                "{operation:?}"
            );
            let host = FakeHost::new(Vec::new(), Vec::new());
            assert_eq!(
                identities(&host, &inst, operation, 1, &strings(&["/r"]), &base(), None),
                vec![Err(Refusal::Invalid)],
                "{operation:?}"
            );
            assert!(host.commands.borrow().is_empty());
        }
    }

    // ---- T205: the anchor ----

    #[test]
    fn the_anchor_runs_without_the_wrapper_and_answers_each_line_with_the_count_and_the_io_sum() {
        let command = anchor_command(&installation(), OPERATION, &base()).expect("anchor");
        let anchor = json_text("anchor");
        assert_eq!(
            command.arguments,
            strings(&[
                "--distribution",
                "Ubuntu-24.04",
                "--cd",
                "/",
                "--exec",
                "/bin/sh",
                "-c",
                anchor.as_str(),
                "sh",
                "/usr/bin/systemctl",
                OPERATION
            ])
        );
        for needle in [
            "arbareto-$2-*.scope",
            "--signal=SIGKILL",
            "HUP",
            "cgroup.procs",
            "cpu.stat",
            "usage_usec",
            "sleep 1",
            "count=-",
        ] {
            assert!(anchor.contains(needle), "{needle}");
        }
        assert_eq!(parse_anchor_line("3 35440"), Some((Some(3), Some(35440))));
        assert_eq!(parse_anchor_line("0 0"), Some((Some(0), Some(0))));
        assert_eq!(
            parse_anchor_line("2 -"),
            Some((Some(2), None)),
            "an unknown sum"
        );
        assert_eq!(
            parse_anchor_line("- -"),
            Some((None, None)),
            "an unknown count"
        );
        assert_eq!(
            parse_anchor_line("1 18446744073709551615"),
            Some((Some(1), Some(u64::MAX)))
        );
        for line in [
            "", "3", "3 ", "a b", "3 4 5", "-1 2", "1 -2", " 1 2", "1  2", "- 2", "- - ", " - -",
            "-  -", "--", "1 --", "1 - ", "1 2-",
        ] {
            assert_eq!(parse_anchor_line(line), None, "{line:?}");
        }
    }

    /// libtest runs only `anchor_child_entry`. Its arguments follow the final `--`.
    const ANCHOR_CHILD: [&str; 6] = [
        "wsl::tests::anchor_child_entry",
        "--exact",
        "--ignored",
        "--nocapture",
        "--test-threads=1",
        "--",
    ];

    /// The lines that the stand-in anchor prints after `ended` while it lingers.
    const LINGER_LINES: u64 = 1000;

    /// The long line of the stand-in anchor: 1 MiB of `x`, then `3 999` and a 300 ms pause before its line end.
    /// A reader that restarts a line at each 64-byte cap would read `3 999` as an answer.
    const LONG_LINE_BYTES: usize = 1 << 20;

    /// A stand-in anchor: each stdin line gets `<lines read> <lines read * 100>`.
    /// At end-of-file, it writes the line count to the file argument, prints `0 0`, and exits.
    /// With a second file argument, it first lingers: it prints `<lines read> <i>` for `i` from 1 to `LINGER_LINES`.
    /// Then it waits until that file exists, for at most 60 seconds.
    /// With a third argument `long`, it lingers with one `LONG_LINE` line in place of those lines.
    /// With a third argument `banner`, it prints `banner text` and a 300 ms pause before its answer to the second stdin line.
    /// With a third argument `constant`, each answer holds the sum 500. With `unknown`, each answer holds the sum `-`.
    /// With `unknown-count`, each answer is `- -`. With `once`, it exits after its first answer.
    /// A second argument `-` means no release file.
    #[test]
    #[ignore = "child process entry for re-executed tests"]
    fn anchor_child_entry() {
        let args: Vec<String> = std::env::args().collect();
        let Some(split) = args.iter().position(|a| a == "--") else {
            return;
        };
        let Some(file) = args.get(split + 1) else {
            return;
        };
        let release = args.get(split + 2).filter(|a| *a != "-").map(PathBuf::from);
        let mode = args.get(split + 3).map(String::as_str);
        let long = mode == Some("long");
        let mut out = std::io::stdout();
        // libtest prints the test name without a line end before this output.
        let _ = writeln!(out);
        let mut lines = 0u64;
        for line in std::io::stdin().lock().lines() {
            if line.is_err() {
                break;
            }
            lines += 1;
            if mode == Some("banner") && lines == 2 {
                let _ = writeln!(out, "banner text");
                let _ = out.flush();
                std::thread::sleep(Duration::from_millis(300));
            }
            if mode == Some("late") && lines == 1 {
                std::thread::sleep(Duration::from_secs(2));
            }
            let answer = match mode {
                Some("constant") => format!("{lines} 500"),
                Some("unknown") => format!("{lines} -"),
                Some("unknown-count") => "- -".to_string(),
                _ => format!("{lines} {}", lines * 100),
            };
            let _ = writeln!(out, "{answer}");
            let _ = out.flush();
            if mode == Some("once") {
                std::process::exit(0);
            }
        }
        std::fs::write(file, lines.to_string()).expect("write line count");
        if let Some(release) = release {
            if long {
                let _ = out.write_all(&vec![b'x'; LONG_LINE_BYTES]);
                let _ = out.write_all(b"3 999");
                let _ = out.flush();
                std::thread::sleep(Duration::from_millis(300));
                let _ = writeln!(out);
                let _ = writeln!(out, "{lines} 777");
            } else {
                for i in 1..=LINGER_LINES {
                    let _ = writeln!(out, "{lines} {i}");
                }
            }
            let _ = out.flush();
            let deadline = Instant::now() + Duration::from_secs(60);
            while !release.exists() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        let _ = writeln!(out, "0 0");
        let _ = out.flush();
        std::process::exit(0);
    }

    fn stand_in_anchor(file: &Path, release: Option<&Path>) -> Command {
        let mut arguments: Vec<String> = ANCHOR_CHILD.iter().map(|s| s.to_string()).collect();
        arguments.push(file.to_string_lossy().into_owned());
        arguments.extend(release.map(|path| path.to_string_lossy().into_owned()));
        let mut command = anchor_command(&installation(), OPERATION, &base()).expect("anchor");
        command.program = test_exe();
        command.arguments = arguments;
        command.environment = std::env::vars_os().collect();
        command
    }

    // ---- T225, T228: activity of a WSL Job (contract §6 "Activity and stall notice") ----

    /// A WSL Job takes its activity sum only from the anchor. A Job child changes the Job `IO_COUNTERS` every 100 ms.
    /// With a constant anchor sum, the tracker still stalls. With a changing or an unknown anchor sum, it never stalls.
    /// A first answer after more than the stall time is only the base, so it is no stall.
    /// The anchor gets one line each second while the process is tracked.
    #[test]
    fn a_wsl_job_takes_its_activity_only_from_one_anchor_line_each_second() {
        use crate::jobs::Tracker;
        use crate::jobs::tests::{kinds, recorder};

        let fixture = Fixture::new();
        let directory = std::env::temp_dir();
        for (mode, stalls) in [
            ("constant", true),
            ("count", false),
            ("unknown", false),
            ("late", false),
        ] {
            let supervisor = Supervisor::start().expect("supervisor");
            supervisor.open(OPERATION).expect("open");
            let lines_file = fixture.path(&format!("lines-{mode}"));
            let mut anchor = stand_in_anchor(&lines_file, None);
            anchor.arguments.extend(["-".to_string(), mode.to_string()]);
            supervisor
                .start_anchor(OPERATION, &anchor, &directory)
                .expect("anchor");
            let io_file = fixture.path(&format!("io-{mode}"));
            let mut child = start_child(&["io", &io_file.to_string_lossy(), "0", "100", "60"]);
            supervisor
                .assign(OPERATION, child.handle())
                .expect("assign");
            let (events, sink) = recorder();
            let tracker = Tracker::new(
                Duration::from_millis(1500),
                Some(Duration::from_secs(60)),
                sink,
            );
            assert!(supervisor.track(OPERATION, &tracker));
            // The sample thread exchanges one anchor line before each sample. So four answers follow three finished samples.
            assert!(
                eventually(WAIT, || supervisor.anchor_answers(OPERATION) >= 4),
                "{mode}: four anchor answers"
            );
            let expected: &[crate::jobs::Event] = if stalls {
                &[crate::jobs::Event::Stalled]
            } else {
                &[]
            };
            assert_eq!(kinds(&events), expected, "{mode}");
            supervisor.untrack(OPERATION, &tracker);
            supervisor.ended(OPERATION, false);
            let lines = wait_file(&lines_file, "", WAIT).expect("the anchor ends after ended");
            let lines: u64 = lines.parse().expect("line count");
            assert!((3..=5).contains(&lines), "{mode}: {lines} anchor lines");
            supervisor.close(OPERATION);
            let _ = child.child.wait();
            supervisor.shutdown();
        }
    }

    #[test]
    fn a_mutation_of_three_git_processes_keeps_the_anchor_from_before_the_first_process_until_ended()
     {
        let fixture = Fixture::new();
        let lines_file = fixture.path("lines");
        let job = Job::create().expect("Job");
        let directory = std::env::temp_dir();
        let mut mutation = Mutation::default();
        let mut starts = 0;
        assert_eq!(mutation.lingering_count(), 0);
        for n in 1..=3u32 {
            mutation
                .before_execution(|| {
                    starts += 1;
                    Anchor::start(
                        &stand_in_anchor(&lines_file, None),
                        job.handle(),
                        &directory,
                    )
                })
                .expect("anchor");
            assert!(
                mutation.anchor_running(),
                "the anchor runs before process {n}"
            );
            // An injected Git process in the same Job: the test binary in its child sleep mode.
            let git = crate::jobs::tests::start_child(&["sleep", "50"]);
            job.assign(git.handle()).expect("assign");
            let mut git = git;
            let _ = git.child.wait();
            assert!(
                mutation.anchor_running(),
                "the anchor runs after process {n}"
            );
            assert_eq!(
                mutation.after_exit(),
                Some(n),
                "the count after process {n}"
            );
            assert_eq!(mutation.lingering_count(), n);
        }
        assert_eq!(starts, 1, "one anchor for the mutation");
        assert!(!lines_file.exists(), "stdin stays open until ended");
        assert!(mutation.anchor_running());
        mutation.ended();
        let deadline = Instant::now() + WAIT;
        while mutation.anchor_running() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(!mutation.anchor_running(), "the anchor ends after ended");
        assert_eq!(
            std::fs::read_to_string(&lines_file).expect("line count"),
            "3"
        );
        let deadline = Instant::now() + WAIT;
        while mutation.lingering_count() != 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(mutation.lingering_count(), 0, "the last anchor count");
    }

    #[test]
    fn a_mutation_without_an_anchor_reports_no_count_and_a_failed_start_is_refused() {
        let mut mutation = Mutation::default();
        assert_eq!(mutation.after_exit(), None);
        let mut missing = stand_in_anchor(Path::new("unused"), None);
        missing.program = PathBuf::from(r"C:\arbareto-absent\wsl.exe");
        let job = Job::create().expect("Job");
        let directory = std::env::temp_dir();
        assert!(
            mutation
                .before_execution(|| Anchor::start(&missing, job.handle(), &directory))
                .is_err()
        );
        assert!(!mutation.anchor_running());
        mutation.ended();
    }

    /// T116 B3-1, contract §11 "Process ownership": only the answer to the line after the exit counts.
    #[test]
    fn after_exit_without_a_new_answer_or_with_an_unknown_count_gives_no_count() {
        let fixture = Fixture::new();
        let job = Job::create().expect("Job");
        let directory = std::env::temp_dir();
        let start = |mode: &str| {
            let mut command = stand_in_anchor(&fixture.path(&format!("lines-{mode}")), None);
            command
                .arguments
                .extend(["-".to_string(), mode.to_string()]);
            let mut mutation = Mutation::default();
            mutation
                .before_execution(|| Anchor::start(&command, job.handle(), &directory))
                .expect("anchor");
            mutation
        };
        // The stdout of this anchor ends after its first answer, so no later answer can come.
        let once = start("once");
        assert_eq!(once.after_exit(), Some(1));
        let asked = Instant::now();
        assert_eq!(once.after_exit(), None, "the earlier answer never counts");
        assert!(
            asked.elapsed() < PROBE_DEADLINE,
            "the end of stdout ends the wait"
        );
        assert_eq!(once.lingering_count(), 1, "the last known count");
        let unknown = start("unknown-count");
        assert_eq!(unknown.after_exit(), None, "the answer `- -`");
        assert_eq!(unknown.activity_sum(), None, "an unknown sample");
        assert_eq!(unknown.lingering_count(), 0, "no known count");
        unknown.ended();
        assert!(
            eventually(WAIT, || !unknown.anchor_running()),
            "the anchor exits"
        );
    }

    // ---- T211: the anchor in the operation Job ----

    fn wsl_tag() -> crate::bootstrap::PhysicalIdentity {
        crate::bootstrap::PhysicalIdentity::Wsl(WslIdentity {
            guid: GUID.to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "2".to_string(),
        })
    }

    /// A WSL mutation Job with its anchor and three injected Git processes.
    /// After each exit, the Job holds the anchor and its console host, so the Job accounting would give 2.
    fn three_git_processes(supervisor: &Supervisor, anchor: &Command) {
        let directory = std::env::temp_dir();
        supervisor.open(OPERATION).expect("open");
        supervisor.tag(OPERATION, wsl_tag());
        for n in 1..=3u32 {
            supervisor
                .start_anchor(OPERATION, anchor, &directory)
                .expect("anchor");
            let mut git = start_child(&["sleep", "50"]);
            supervisor.assign(OPERATION, git.handle()).expect("assign");
            let _ = git.child.wait();
            // One anchor answers every line, so its count reaches 3.
            assert_eq!(
                supervisor.active_processes(OPERATION),
                Some(n),
                "activeDescendants after process {n}"
            );
        }
    }

    #[test]
    fn a_wsl_mutation_job_takes_active_descendants_and_the_lingering_count_from_its_anchor() {
        let fixture = Fixture::new();
        let lines_file = fixture.path("lines");
        let release = fixture.path("release");
        let supervisor = Supervisor::start().expect("start");
        three_git_processes(&supervisor, &stand_in_anchor(&lines_file, Some(&release)));
        assert!(!lines_file.exists(), "stdin stays open until ended");
        assert_eq!(
            supervisor.lingering_count(&wsl_tag()),
            0,
            "no lingering Job"
        );
        supervisor.ended(OPERATION, false);
        assert_eq!(
            wait_file(&lines_file, "3", WAIT).as_deref(),
            Some("3"),
            "ended closes the stdin of the anchor"
        );
        assert!(supervisor.is_lingering(OPERATION), "the anchor counts 3");
        assert_eq!(
            supervisor.lingering_count(&wsl_tag()),
            3,
            "the last anchor count"
        );
        std::fs::write(&release, "").expect("release");
        assert!(
            eventually(WAIT, || supervisor.job_handle(OPERATION).is_none()),
            "the anchor exits at count 0, and the empty Job closes"
        );
        assert_eq!(supervisor.lingering_count(&wsl_tag()), 0);
        supervisor.shutdown();
    }

    #[test]
    fn revoke_reports_the_last_anchor_count_and_closes_the_wsl_job() {
        let fixture = Fixture::new();
        let lines_file = fixture.path("lines");
        let never = fixture.path("never");
        let supervisor = Supervisor::start().expect("start");
        three_git_processes(&supervisor, &stand_in_anchor(&lines_file, Some(&never)));
        supervisor.ended(OPERATION, false);
        wait_file(&lines_file, "3", WAIT).expect("ended closes the stdin of the anchor");
        assert_eq!(supervisor.revoke(&wsl_tag()), 3);
        assert!(
            supervisor.job_handle(OPERATION).is_none(),
            "revoke closes the Job"
        );
        supervisor.shutdown();
    }

    #[test]
    fn after_ended_a_lingering_anchor_keeps_only_its_last_line() {
        let fixture = Fixture::new();
        let lines_file = fixture.path("lines");
        let release = fixture.path("release");
        let job = Job::create().expect("Job");
        let directory = std::env::temp_dir();
        let mut mutation = Mutation::default();
        mutation
            .before_execution(|| {
                Anchor::start(
                    &stand_in_anchor(&lines_file, Some(&release)),
                    job.handle(),
                    &directory,
                )
            })
            .expect("anchor");
        for n in 1..=3u32 {
            assert_eq!(mutation.after_exit(), Some(n));
        }
        mutation.ended();
        // The stream keeps its order, so the last lingering line arrives after every other line.
        assert!(
            eventually(WAIT, || mutation.last() == Some((3, Some(LINGER_LINES)))),
            "the anchor printed {LINGER_LINES} lines after ended: {:?}",
            mutation.last()
        );
        assert_eq!(mutation.lingering_count(), 3, "the last anchor count");
        std::fs::write(&release, "").expect("release");
        assert!(
            eventually(WAIT, || !mutation.anchor_running()),
            "the anchor exits"
        );
        assert!(eventually(WAIT, || mutation.lingering_count() == 0));
    }

    #[test]
    fn an_anchor_line_above_the_cap_is_dropped_and_the_next_line_is_read() {
        let fixture = Fixture::new();
        let lines_file = fixture.path("lines");
        let release = fixture.path("release");
        let mut command = stand_in_anchor(&lines_file, Some(&release));
        command.arguments.push("long".to_string());
        let job = Job::create().expect("Job");
        let directory = std::env::temp_dir();
        let mut mutation = Mutation::default();
        mutation
            .before_execution(|| Anchor::start(&command, job.handle(), &directory))
            .expect("anchor");
        for n in 1..=3u32 {
            assert_eq!(mutation.after_exit(), Some(n));
        }
        mutation.ended();
        assert!(
            eventually(WAIT, || mutation.last() == Some((3, Some(777)))),
            "the line after the long line is read: {:?}",
            mutation.last()
        );
        let (capacity, answers) = mutation.line_facts();
        assert!(
            capacity <= ANCHOR_LINE_BYTES,
            "the line buffer stays at most {ANCHOR_LINE_BYTES} bytes: {capacity}"
        );
        assert_eq!(answers, 4, "the long line gives no answer");
        std::fs::write(&release, "").expect("release");
        assert!(
            eventually(WAIT, || !mutation.anchor_running()),
            "the anchor exits"
        );
    }

    #[test]
    fn an_exchange_skips_a_malformed_line_and_returns_its_own_answer() {
        let fixture = Fixture::new();
        let lines_file = fixture.path("lines");
        let release = fixture.path("release");
        let mut command = stand_in_anchor(&lines_file, Some(&release));
        command.arguments.push("banner".to_string());
        let job = Job::create().expect("Job");
        let directory = std::env::temp_dir();
        let mut mutation = Mutation::default();
        mutation
            .before_execution(|| Anchor::start(&command, job.handle(), &directory))
            .expect("anchor");
        assert_eq!(mutation.after_exit(), Some(1));
        let anchor = mutation.anchor.clone().expect("anchor");
        let start = Instant::now();
        let answer = anchor.exchange();
        let elapsed = start.elapsed();
        assert_eq!(
            answer,
            Some((Some(2), Some(200))),
            "the answer after the banner line"
        );
        assert!(
            elapsed < Duration::from_secs(2),
            "the answer ends the exchange: {elapsed:?}"
        );
        assert_eq!(mutation.after_exit(), Some(3), "the counts stay in step");
        mutation.ended();
        std::fs::write(&release, "").expect("release");
        assert!(
            eventually(WAIT, || !mutation.anchor_running()),
            "the anchor exits"
        );
    }

    // ---- Feature 013 `canonical` and `move` (contract Δ4, Δ6) ----

    /// Contract Δ6: `canonical` gives a path only for exit 0 and exactly one `canon` line with an absolute path.
    #[test]
    fn canonical_takes_only_one_canon_line_with_an_absolute_path() {
        let inst = installation();
        let run = |out: Option<Output>| {
            let host = FakeHost::new(vec![out], Vec::new());
            let found = canonical(&host, &inst, OPERATION, 3, "/home/u/wt/", &base());
            (found, host.commands.borrow().clone())
        };
        let (found, commands) = run(output(0, "Scanon /home/u/wt\n"));
        assert_eq!(found.as_deref(), Some("/home/u/wt"));
        let arguments = strings(&[
            "-c",
            &json_text("canonical"),
            "sh",
            "/usr/bin/realpath",
            "/home/u/wt/",
        ]);
        let expected = wrapped(
            &inst,
            Mode::Probe,
            &unit_name(OPERATION, 3).expect("unit"),
            None,
            "/bin/sh",
            &arguments,
            &base(),
            Stdin::Closed,
        );
        assert_eq!(commands[0].arguments, expected.arguments);
        for text in [
            "Scanon /a\ncanon /b\n",
            "Scanon /a",
            "Scanon a\n",
            "Scanon \n",
            "Scanon /a\0b\n",
            "S/a\n",
            "canon /a\n",
        ] {
            assert_eq!(run(output(0, text)).0, None, "{text:?}");
        }
        assert_eq!(run(output(1, "Scanon /a\n")).0, None);
        assert_eq!(run(None).0, None);
        // Without the pin, or for a path that would become an option, no process starts.
        let host = FakeHost::new(Vec::new(), Vec::new());
        let unpinned = Installation {
            realpath: None,
            ..installation()
        };
        assert_eq!(
            canonical(&host, &unpinned, OPERATION, 3, "/a", &base()),
            None
        );
        assert_eq!(canonical(&host, &inst, OPERATION, 3, "-a", &base()), None);
        assert!(host.commands.borrow().is_empty());
    }

    /// Plan.md D13: one identity probe reads the canonical path, each parent, and then the three roots.
    /// A root identity anywhere in the chain is a match; `no-fs-uuid` and `mixed-location` are no match for their path.
    #[test]
    fn the_save_check_compares_the_canonical_path_and_its_parents_with_the_roots() {
        let inst = installation();
        let roots: [String; 3] = strings(&["/w/lw", "/w/wt/.git/worktrees/lw", "/w/wt/.git"])
            .try_into()
            .expect("roots");
        let id = |inode: &str| format!("id {inode} ef53:fedc9aa3bd65bc57\n");
        let tail = format!("{}{}{}", id("10"), id("11"), id("12"));
        let check = |canon: Option<Output>, chain: &str| {
            let probe = output(0, &format!("S{chain}{tail}"));
            let host = FakeHost::new(vec![canon, probe], Vec::new());
            let found = save_check(
                &host,
                &inst,
                OPERATION,
                [4, 5],
                &roots,
                "/w/lw/sub/",
                &base(),
            );
            (found, host.commands.borrow().clone())
        };
        let canon = || output(0, "Scanon /w/lw/sub\n");
        let (found, commands) = check(canon(), &[id("20"), id("10"), id("3"), id("2")].concat());
        assert_eq!(found, Some(true));
        let probed: Vec<&str> = commands[1]
            .arguments
            .iter()
            .rev()
            .take(7)
            .rev()
            .map(String::as_str)
            .collect();
        assert_eq!(
            probed,
            [
                "/w/lw/sub",
                "/w/lw",
                "/w",
                "/",
                "/w/lw",
                "/w/wt/.git/worktrees/lw",
                "/w/wt/.git"
            ]
        );
        assert!(
            commands[1]
                .arguments
                .contains(&unit_name(OPERATION, 5).expect("unit"))
        );
        let outside = [id("20"), id("21"), id("3"), id("2")].concat();
        assert_eq!(check(canon(), &outside).0, Some(false));
        // A tmpfs below the worktree root: no match for the path itself, and its parent matches.
        let tmpfs = [
            "id 30 1021994:abc\n".to_string(),
            id("10"),
            id("3"),
            id("2"),
        ]
        .concat();
        assert_eq!(check(canon(), &tmpfs).0, Some(true));
        let windows = [
            "id 31 1021997:abc\n".to_string(),
            id("21"),
            id("3"),
            id("2"),
        ]
        .concat();
        assert_eq!(check(canon(), &windows).0, Some(false));
        for broken in [
            ["absent\n".to_string(), id("21"), id("3"), id("2")].concat(),
            [id("20"), "fail\n".to_string(), id("3"), id("2")].concat(),
            [id("20"), id("21"), id("3")].concat(),
        ] {
            assert_eq!(check(canon(), &broken).0, None, "{broken:?}");
        }
        // A root without an identity, and a failed `canonical`, give no answer.
        let host = FakeHost::new(
            vec![
                canon(),
                output(0, &format!("S{outside}absent\n{}{}", id("11"), id("12"))),
            ],
            Vec::new(),
        );
        assert_eq!(
            save_check(&host, &inst, OPERATION, [4, 5], &roots, "/w/x", &base()),
            None
        );
        let host = FakeHost::new(vec![output(1, "S")], Vec::new());
        assert_eq!(
            save_check(&host, &inst, OPERATION, [4, 5], &roots, "/w/x", &base()),
            None
        );
        assert_eq!(
            host.commands.borrow().len(),
            1,
            "no identity probe after a failed canonical"
        );
    }

    /// Contract Δ6: the probe pins `realpath` as it pins `stat`, but no §11 rule needs it.
    #[test]
    fn the_probe_pins_an_elf_realpath_and_binds_without_one() {
        let elf = [
            ("path realpath", Some("/usr/bin/realpath")),
            ("magic realpath", Some("ELF")),
        ];
        let pinned = bound(&elf).expect("bound").installation.realpath;
        assert_eq!(pinned.as_deref(), Some("/usr/bin/realpath"));
        for change in [
            vec![("absent", Some("realpath"))],
            vec![elf[0], ("magic realpath", Some("MZ"))],
            vec![elf[0], ("magic realpath", Some("-"))],
        ] {
            let found = bound(&change).expect("bound without a pin");
            assert_eq!(found.installation.realpath, None, "{change:?}");
            assert_eq!(found.version, "2.55.0");
        }
        // As for each probed program, an `absent` line beside a `path` line binds nothing.
        assert!(bound(&[elf[0], elf[1], ("absent", Some("realpath"))]).is_none());
    }

    /// Contract Δ4 "WSL move script": the stdin tokens of mode `move` and its one record.
    #[test]
    fn the_move_command_sends_the_bound_and_both_paths_and_the_reply_takes_one_record() {
        let roots: [String; 3] = strings(&["/home/u/wt", "/home/u/wt/.git", "/home/u/wt/.git"])
            .try_into()
            .expect("roots");
        let command = move_command(
            &installation(),
            "arbareto-op-1.scope",
            &roots,
            &strings(&["a", "b.txt"]),
            &strings(&["c.txt"]),
            ("4242", 7),
            &base(),
        );
        let mode = command
            .arguments
            .iter()
            .position(|a| a == "--")
            .expect("--");
        assert_eq!(command.arguments[mode + 1], "move");
        let Stdin::Bytes(input) = &command.stdin else {
            panic!("stdin bytes");
        };
        assert_eq!(
            input.as_slice(),
            b"4242\x007\x002\x00a\x00b.txt\x001\x00c.txt\x00"
        );
        let reply = |code, text: &str| move_reply(output(code, text));
        assert_eq!(reply(0, "Smoved\0"), Some(Moved::Moved));
        assert_eq!(reply(0, "Sboth-names\0"), Some(Moved::BothNames));
        assert_eq!(
            reply(0, "Srefused\0target-exists\0"),
            Some(Moved::TargetExists)
        );
        assert_eq!(reply(0, "Srefused\0identity\0"), Some(Moved::Identity));
        assert_eq!(
            reply(0, "Serror\0access-denied\0"),
            Some(Moved::Error("access-denied"))
        );
        for text in [
            "Smoved\0moved\0",
            "Srefused\0case-only\0",
            "Serror\0disk-full\0",
            "Smoved",
            "moved\0",
        ] {
            assert_eq!(reply(0, text), None, "{text:?}");
        }
        assert_eq!(reply(1, "Smoved\0"), None);
    }

    // ---- Identity requests (gaps.md W2 and W4) ----

    #[test]
    fn the_identity_request_runs_one_probe_for_all_paths_and_returns_no_device_number() {
        let host = FakeHost::new(
            vec![output(
                0,
                "Sid 123456 ef53:fedc9aa3bd65bc57\nabsent\nfail\nid 7 1021997:abc\n",
            )],
            Vec::new(),
        );
        let inst = installation();
        let paths = strings(&["/home/user/r a$b", "/gone", "/denied", "/mnt/c/r"]);
        let found = identities(&host, &inst, OPERATION, 7, &paths, &base(), None);
        assert_eq!(
            found[0].as_ref().expect("identity").reply(),
            json!({ "distroGuid": GUID, "fileSystemId": "fedc9aa3bd65bc57", "inode": "123456" })
        );
        assert_eq!(
            found[1..].to_vec(),
            vec![
                Err(Refusal::Absent),
                Err(Refusal::Failed),
                Err(Refusal::MixedLocation)
            ]
        );
        let commands = host.commands.borrow();
        assert_eq!(commands.len(), 1, "one wsl.exe start for the request");
        let mut arguments = strings(&["-c", &json_text("identity"), "sh", STAT, PERL]);
        arguments.extend(paths.iter().cloned());
        let expected = wrapped(
            &inst,
            Mode::Probe,
            &unit_name(OPERATION, 7).expect("unit"),
            None,
            "/bin/sh",
            &arguments,
            &base(),
            Stdin::Closed,
        );
        assert_eq!(commands[0].arguments, expected.arguments);
        assert!(
            commands
                .iter()
                .flat_map(|c| &c.arguments)
                .all(|a| !a.contains("%d") && !a.contains("%D"))
        );
    }

    #[test]
    fn only_type_ef53_with_a_nonzero_id_in_the_canonical_form_gives_an_identity() {
        assert!(classify(GUID, "2", "ef53:fedc9aa3bd65bc57").is_ok());
        assert!(classify(GUID, "18446744073709551615", "ef53:1").is_ok());
        assert_eq!(
            classify(GUID, "2", "1021997:100000000").err(),
            Some(Refusal::MixedLocation)
        );
        for file_system in [
            "1021994:abc",
            "58465342:fd00",
            "9123683e:1",
            "ef53:0",
            "ef53:0000000000000000",
        ] {
            assert_eq!(
                classify(GUID, "2", file_system).err(),
                Some(Refusal::NoFsUuid),
                "{file_system}"
            );
        }
        let upper = GUID.to_ascii_uppercase();
        for (guid, inode, file_system) in [
            (GUID, "", "ef53:1"),
            (GUID, "x", "ef53:1"),
            (GUID, "0", "ef53:1"),
            (GUID, "018", "ef53:1"),
            (GUID, "18446744073709551616", "ef53:1"),
            (GUID, "2", ""),
            (GUID, "2", "ef53"),
            (GUID, "2", "ef53:xyz"),
            (GUID, "2", "ef53:0fedc9aa3bd65bc57"),
            (GUID, "2", "ef53:fedc9aa3bd65bc57a"),
            (upper.as_str(), "2", "ef53:1"),
            ("c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00", "2", "ef53:1"),
        ] {
            assert_eq!(
                classify(guid, inode, file_system).err(),
                Some(Refusal::Failed),
                "{guid} {inode} {file_system}"
            );
        }
        let entry = |refusal: Refusal| json!(reply::identity_refused(refusal.reason()));
        assert_eq!(
            entry(Refusal::NoFsUuid),
            json!({ "code": "UNSUPPORTED_REPOSITORY", "reason": "no-fs-uuid" })
        );
        assert_eq!(
            entry(Refusal::MixedLocation),
            json!({ "code": "UNSUPPORTED_REPOSITORY", "reason": "mixed-location" })
        );
        assert_eq!(
            entry(Refusal::Absent),
            json!({ "code": "UNSUPPORTED_REPOSITORY", "reason": "absent" })
        );
        assert_eq!(
            entry(Refusal::Failed),
            json!({ "code": "UNSUPPORTED_REPOSITORY" })
        );
    }

    #[test]
    fn a_failed_identity_probe_refuses_every_path() {
        let inst = installation();
        let paths = strings(&["/r", "/s"]);
        for outputs in [
            vec![None],
            vec![output(1, "Sid 2 ef53:1\nid 3 ef53:1\n")],
            vec![output(0, "Sid 2 ef53:1\n")],
            vec![output(0, "Sid 2 ef53:1\nid 3 ef53:1\nid 4 ef53:1\n")],
            vec![output(0, "Sid 2 ef53:1\nid 3 ef53:1")],
            // T377: without the start byte, the scope did not start.
            vec![output(0, "id 2 ef53:1\nid 3 ef53:1\n")],
            vec![output(0, "")],
        ] {
            let host = FakeHost::new(outputs, Vec::new());
            assert_eq!(
                identities(&host, &inst, OPERATION, 1, &paths, &base(), None),
                vec![Err(Refusal::Failed), Err(Refusal::Failed)]
            );
        }
        // A malformed line fails only its own path.
        let host = FakeHost::new(
            vec![output(0, "Sid 2 ef53:1\nid 3 ef53:1 extra\n")],
            Vec::new(),
        );
        let found = identities(&host, &inst, OPERATION, 1, &paths, &base(), None);
        assert!(found[0].is_ok());
        assert_eq!(found[1], Err(Refusal::Failed));
    }

    #[test]
    fn a_directory_or_an_identity_path_without_a_leading_slash_is_refused_before_any_process() {
        let inst = installation();
        let arguments = strings(&["--no-lazy-fetch", "status"]);
        for directory in ["-x", "r", "", "--version", "\\r", "~/r"] {
            assert_eq!(
                git_command(
                    &inst,
                    Mode::Read,
                    "arbareto-op-1.scope",
                    None,
                    directory,
                    &arguments,
                    &base(),
                    Stdin::Closed
                )
                .err(),
                Some(INVALID),
                "{directory:?}"
            );
            let host = FakeHost::new(Vec::new(), Vec::new());
            assert_eq!(
                identities(
                    &host,
                    &inst,
                    OPERATION,
                    1,
                    &strings(&[directory]),
                    &base(),
                    None
                ),
                vec![Err(Refusal::Invalid)],
                "{directory:?}"
            );
            assert!(
                host.commands.borrow().is_empty(),
                "no probe for {directory:?}"
            );
        }
        // An identity reply carries a refused path as a failed probe.
        assert_eq!(
            json!(reply::identity_refused(Refusal::Invalid.reason())),
            json!({ "code": "UNSUPPORTED_REPOSITORY" })
        );
    }

    // ---- The `fileFacts` probe (gaps.md W3) ----

    fn entries(paths: &[(usize, &[&str])]) -> Vec<FactEntry> {
        paths
            .iter()
            .map(|(root, path)| FactEntry {
                root: *root,
                path: strings(path),
            })
            .collect()
    }

    /// The records after the start byte of the wrapper.
    fn facts_output(bytes: &[u8]) -> Option<Output> {
        Some(Output {
            exit_code: Some(0),
            stdout: [&[STARTED][..], bytes].concat(),
        })
    }

    #[test]
    fn the_file_facts_command_runs_perl_through_the_wrapper_with_the_entries_on_stdin() {
        let inst = installation();
        let roots = [
            "/home/u/r".to_string(),
            "/home/u/r/.git".to_string(),
            "/home/u/r/.git".to_string(),
        ];
        let command = file_facts_command(
            &inst,
            "arbareto-x-3.scope",
            true,
            FactRead::default(),
            &roots,
            &entries(&[(1, &["hooks", "pre-commit"]), (0, &["a b"])]),
            None,
            &base(),
        );
        let perl = format!("{}\n{}", json_text("perlHead"), json_text("fileFacts"));
        let mut arguments = strings(&["-e", &perl, "--", "1"]);
        arguments.extend(roots.iter().cloned());
        let expected = wrapped(
            &inst,
            Mode::Probe,
            "arbareto-x-3.scope",
            None,
            PERL,
            &arguments,
            &base(),
            Stdin::Closed,
        );
        assert_eq!(command.arguments, expected.arguments);
        let Stdin::Bytes(input) = &command.stdin else {
            panic!("stdin bytes");
        };
        assert_eq!(
            input.as_slice(),
            b"1\x002\x00hooks\x00pre-commit\x000\x001\x00a b\x00"
        );
    }

    #[test]
    fn each_record_maps_to_its_fact_and_the_shell_computes_each_digest() {
        let mut out = Vec::new();
        out.extend_from_slice(b"absent\0other\0directory\x001\0");
        out.extend_from_slice(b"link\x002\x009\0plain.txt");
        out.extend_from_slice(b"link\x001\x002\0/x");
        out.extend_from_slice(b"link\x001\x001\0\xff");
        out.extend_from_slice(b"file\x006\x00-2\x001\x000\x00data\x006\0plain\n");
        out.extend_from_slice(b"file\x002097152\x001751487822\x000\x000\x00file-bytes\0");
        out.extend_from_slice(b"error\x000\x00access-denied\0");
        let list = entries(&[
            (0, &["a"]),
            (0, &["b"]),
            (0, &["c"]),
            (0, &["d", "e"]),
            (0, &["f"]),
            (0, &["g"]),
            (0, &["h"]),
            (0, &["i"]),
            (2, &["j"]),
        ]);
        let facts = file_facts_reply(facts_output(&out), &list, true);
        assert_eq!(
            facts,
            vec![
                json!({ "kind": "absent" }),
                json!({ "kind": "other" }),
                json!({ "kind": "directory", "executable": true }),
                json!({ "kind": "link", "component": 2, "tag": "symlink", "target": "plain.txt", "relative": true }),
                json!({ "kind": "link", "component": 1, "tag": "symlink", "target": "/x", "relative": false }),
                json!({ "kind": "link", "component": 1, "tag": "other" }),
                json!({ "kind": "file", "size": 6, "lastWrite": "-2000000000", "executable": false, "ownerExecute": true,
                    "digest": crate::settings::hex(&crate::settings::sha256(b"plain\n")) }),
                json!({ "kind": "file", "size": 2097152, "lastWrite": "1751487822000000000", "executable": false, "ownerExecute": false, "bound": "file-bytes" }),
                json!({ "kind": "error", "component": 0, "code": "access-denied" }),
            ]
        );
        let without = file_facts_reply(
            facts_output(b"file\x006\x001\x000\x001\x00none\0"),
            &entries(&[(0, &["a"])]),
            false,
        );
        assert_eq!(
            without,
            vec![
                json!({ "kind": "file", "size": 6, "lastWrite": "1000000000", "executable": true, "ownerExecute": false })
            ]
        );
    }

    #[test]
    fn a_probe_output_that_breaks_a_check_gives_each_entry_other_error() {
        let one = entries(&[(0, &["a"])]);
        let failed = vec![json!({ "kind": "error", "component": 0, "code": "other-error" })];
        let mut big = b"file\x001\x001\x000\x000\x00data\x001048577\0".to_vec();
        big.resize(big.len() + 1_048_577, b'a');
        let overflow = format!("file\x001\x00{}\x000\x000\x00none\0", i64::MAX);
        for (output, digest) in [
            (None, false),
            (
                Some(Output {
                    exit_code: Some(3),
                    stdout: b"absent\0".to_vec(),
                }),
                false,
            ),
            (
                Some(Output {
                    exit_code: Some(255),
                    stdout: b"absent\0".to_vec(),
                }),
                false,
            ),
            (facts_output(b"absent\0absent\0"), false),
            (facts_output(b"absent\0trailing"), false),
            (facts_output(b"absent"), false),
            (facts_output(b""), false),
            (facts_output(b"link\x002\x001\0x"), false),
            (facts_output(b"link\x001\x004096\0x"), false),
            (facts_output(b"error\x002\x00io-error\0"), false),
            (facts_output(b"error\x000\x00EACCES\0"), false),
            (
                facts_output(b"file\x001\x001\x000\x000\x00data\x001\0a"),
                false,
            ),
            (facts_output(b"file\x001\x001\x000\x000\x00none\0"), true),
            (facts_output(b"file\x001\x0001\x000\x000\x00none\0"), false),
            (facts_output(b"directory\x002\0"), false),
            (facts_output(overflow.as_bytes()), false),
            (facts_output(&big), true),
            // A link text has at least one byte.
            (facts_output(b"link\x001\x000\0"), false),
            // Output past the cap.
            (facts_output(&vec![0; FACTS_OUTPUT_BYTES + 1]), false),
            // T377: a valid record without the start byte.
            (
                Some(Output {
                    exit_code: Some(0),
                    stdout: b"absent\0".to_vec(),
                }),
                false,
            ),
        ] {
            assert_eq!(file_facts_reply(output, &one, digest), failed);
        }
        // A data length above the file bound fails before it counts toward the total, so the sum cannot overflow.
        let two = entries(&[(0, &["a"]), (0, &["b"])]);
        let huge = format!(
            "file\x001\x001\x000\x000\x00data\x001\0afile\x001\x001\x000\x000\x00data\x00{}\0",
            usize::MAX
        );
        assert_eq!(
            file_facts_reply(facts_output(huge.as_bytes()), &two, true),
            vec![json!({ "kind": "error", "component": 0, "code": "other-error" }); 2]
        );
        // The data of one request stays within 8 MiB in request order.
        let nine = entries(&[
            (0, &["1"]),
            (0, &["2"]),
            (0, &["3"]),
            (0, &["4"]),
            (0, &["5"]),
            (0, &["6"]),
            (0, &["7"]),
            (0, &["8"]),
            (0, &["9"]),
        ]);
        let mut sum = Vec::new();
        for _ in 0..9 {
            sum.extend_from_slice(b"file\x001048576\x001\x000\x000\x00data\x001048576\0");
            sum.resize(sum.len() + 1_048_576, 0);
        }
        assert_eq!(
            file_facts_reply(facts_output(&sum), &nine, true),
            vec![json!({ "kind": "error", "component": 0, "code": "other-error" }); 9]
        );
    }

    // ---- Feature 008 T055: `fileFacts` `detail` and `stream` on the WSL route (contract Δ6, data-model §3) ----

    /// The first Perl argument holds `digest` (1), `detail` (2), and `stream` (4). A stream passes the approved `sha256sum`,
    /// because the digest runs inside the distro.
    #[test]
    fn the_file_facts_command_sets_the_detail_and_stream_bits_and_a_stream_passes_sha256sum() {
        let inst = installation();
        let roots = [
            "/home/u/r".to_string(),
            "/home/u/r/.git".to_string(),
            "/home/u/r/.git".to_string(),
        ];
        for (digest, detail, stream, large, flag) in [
            (false, false, false, false, "0"),
            (true, false, false, false, "1"),
            (false, true, false, false, "2"),
            (true, true, false, false, "3"),
            (true, false, true, false, "5"),
            (true, true, true, false, "7"),
            (true, false, false, true, "9"),
        ] {
            let command = file_facts_command(
                &inst,
                "arbareto-x-3.scope",
                digest,
                FactRead {
                    detail,
                    stream,
                    content: large,
                    large,
                },
                &roots,
                &entries(&[(0, &["a"])]),
                None,
                &base(),
            );
            let mut tail = strings(&["--", flag]);
            tail.extend(roots.iter().cloned());
            if stream {
                tail.push(inst.sha256sum.clone());
            }
            assert!(
                command.arguments.ends_with(&tail),
                "{flag}: {:?}",
                command.arguments
            );
        }
    }

    /// Data-model §3 `working` on WSL: `mode` is the whole `st_mode`, then `uid`, `gid`, `links`, `xattr`, and `own` (`st_uid` equals the effective uid).
    /// A stream record carries the SHA-256 of the distro and no file bytes. Each other form gives `other-error`.
    #[test]
    fn a_detail_record_adds_the_wsl_facts_and_a_stream_record_carries_the_distro_digest() {
        let one = entries(&[(0, &["a"])]);
        let detail = FactRead {
            detail: true,
            stream: false,
            content: false,
            large: false,
        };
        let stream = FactRead {
            detail: false,
            stream: true,
            content: false,
            large: false,
        };
        let both = FactRead {
            detail: true,
            stream: true,
            content: false,
            large: false,
        };
        let hex = "ab".repeat(32);
        let file = json!({ "kind": "file", "size": 6, "lastWrite": "1000000000", "executable": false, "ownerExecute": false });
        let with = |fields: Value| {
            let mut fact = file.clone();
            fact.as_object_mut()
                .expect("fact")
                .extend(fields.as_object().expect("fields").clone());
            vec![fact]
        };
        let ids = json!({ "mode": 33188, "uid": 1000, "gid": 1000, "links": 2, "xattr": true, "own": true });
        assert_eq!(
            read_reply(
                facts_output(
                    b"file\x006\x001\x000\x000\x0033188\x001000\x001000\x002\x001\x001\x00none\0"
                ),
                &one,
                false,
                detail
            ),
            with(ids.clone())
        );
        let digest = crate::settings::hex(&crate::settings::sha256(b"plain\n"));
        assert_eq!(
            read_reply(
                facts_output(
                    b"file\x006\x001\x000\x000\x0033261\x000\x004\x001\x000\x000\x00data\x006\0plain\n"
                ),
                &one,
                true,
                detail
            ),
            with(
                json!({ "mode": 33261, "uid": 0, "gid": 4, "links": 1, "xattr": false, "own": false, "digest": digest })
            )
        );
        let streamed = format!("file\x006\x001\x000\x000\x00sha256\x00{hex}\0");
        assert_eq!(
            read_reply(facts_output(streamed.as_bytes()), &one, true, stream),
            with(json!({ "digest": hex }))
        );
        let all = format!(
            "file\x006\x001\x000\x000\x0033188\x001000\x001000\x002\x001\x001\x00sha256\x00{hex}\0"
        );
        let mut expected = ids.clone();
        expected["digest"] = json!(hex);
        assert_eq!(
            read_reply(facts_output(all.as_bytes()), &one, true, both),
            with(expected)
        );
        // A folder and a missing file get no detail.
        assert_eq!(
            read_reply(facts_output(b"directory\x001\0"), &one, true, both),
            vec![json!({ "kind": "directory", "executable": true })]
        );

        let failed = vec![json!({ "kind": "error", "component": 0, "code": "other-error" })];
        let upper = format!(
            "file\x006\x001\x000\x000\x00sha256\x00{}\0",
            hex.to_uppercase()
        );
        let short = format!("file\x006\x001\x000\x000\x00sha256\x00{}\0", &hex[1..]);
        let plain = format!("file\x006\x001\x000\x000\x00sha256\x00{hex}\0");
        for (output, digest, read) in [
            // The detail tokens are missing.
            (
                b"file\x006\x001\x000\x000\x00none\0".to_vec(),
                false,
                detail,
            ),
            // A link count of 0.
            (
                b"file\x006\x001\x000\x000\x0033188\x001000\x001000\x000\x000\x00none\0".to_vec(),
                false,
                detail,
            ),
            // A negative uid.
            (
                b"file\x006\x001\x000\x000\x0033188\x00-1\x001000\x001\x000\x00none\0".to_vec(),
                false,
                detail,
            ),
            // A mode above 32 bits.
            (
                b"file\x006\x001\x000\x000\x004294967296\x001000\x001000\x001\x000\x00none\0"
                    .to_vec(),
                false,
                detail,
            ),
            // `xattr` is no flag.
            (
                b"file\x006\x001\x000\x000\x0033188\x001000\x001000\x001\x002\x001\x00none\0"
                    .to_vec(),
                false,
                detail,
            ),
            // The `own` token is missing.
            (
                b"file\x006\x001\x000\x000\x0033188\x001000\x001000\x001\x000\x00none\0".to_vec(),
                false,
                detail,
            ),
            // `own` is no flag.
            (
                b"file\x006\x001\x000\x000\x0033188\x001000\x001000\x001\x000\x002\x00none\0"
                    .to_vec(),
                false,
                detail,
            ),
            // Detail tokens that the request did not ask for.
            (
                b"file\x006\x001\x000\x000\x0033188\x001000\x001000\x001\x000\x001\x00none\0"
                    .to_vec(),
                false,
                FactRead::default(),
            ),
            // A stream takes no file bytes.
            (
                b"file\x006\x001\x000\x000\x00data\x006\0plain\n".to_vec(),
                true,
                stream,
            ),
            // A bounded digest takes no distro digest.
            (plain.into_bytes(), true, FactRead::default()),
            (upper.into_bytes(), true, stream),
            (short.into_bytes(), true, stream),
            // A stream has no bound.
            (
                b"file\x006\x001\x000\x000\x00file-bytes\0".to_vec(),
                true,
                stream,
            ),
        ] {
            assert_eq!(
                read_reply(facts_output(&output), &one, digest, read),
                failed,
                "{}",
                String::from_utf8_lossy(&output)
            );
        }
    }

    /// The record of one file with `data`, and with the detail tokens of a 0100644 file for `read.detail`.
    fn data_record(data: &[u8], read: FactRead) -> Vec<u8> {
        let mut out = format!("file\x00{}\x001\x000\x000\x00", data.len()).into_bytes();
        if read.detail {
            out.extend_from_slice(b"33188\x001000\x001000\x001\x000\x001\x00");
        }
        out.extend_from_slice(format!("data\x00{}\0", data.len()).as_bytes());
        out.extend_from_slice(data);
        out
    }

    /// The decoded `bytes` and the `digest` of a fact.
    fn content_of(fact: &Value) -> (Option<Vec<u8>>, Value) {
        use base64::Engine;
        let bytes = fact["bytes"].as_str().map(|text| {
            base64::engine::general_purpose::STANDARD
                .decode(text)
                .expect("base64")
        });
        (bytes, fact["digest"].clone())
    }

    /// Feature 005 contract Δ6 `content`: the `file` fact adds the base64 of the same `data` bytes that the digest takes.
    /// An empty file and a file at the 1 MiB bound carry their bytes, also with `detail` (the WSL `revert-lines` read).
    /// A file above the bound carries none, and a read without `content` carries none.
    #[test]
    fn a_content_read_carries_the_data_bytes_that_the_digest_takes() {
        let one = entries(&[(0, &["a"])]);
        let content = FactRead {
            content: true,
            large: false,
            ..FactRead::default()
        };
        let lines = FactRead {
            detail: true,
            ..content
        };
        let full: Vec<u8> = (0..FACT_FILE_BYTES).map(|i| (i % 251) as u8).collect();
        for (data, read) in [
            (b"plain\n".to_vec(), content),
            (Vec::new(), content),
            (full, content),
            ((0..=255u8).collect(), lines),
        ] {
            let fact = &read_reply(facts_output(&data_record(&data, read)), &one, true, read)[0];
            let digest = crate::settings::hex(&crate::settings::sha256(&data));
            assert_eq!(
                content_of(fact),
                (Some(data.clone()), json!(digest)),
                "{} bytes",
                data.len()
            );
        }
        let above = read_reply(
            facts_output(b"file\x001048577\x001\x000\x000\x00file-bytes\0"),
            &one,
            true,
            content,
        );
        assert_eq!(
            above,
            vec![
                json!({ "kind": "file", "size": 1048577, "lastWrite": "1000000000", "executable": false, "ownerExecute": false, "bound": "file-bytes" })
            ]
        );
        // Feature 026 contract Δ2: only `large` takes more than 1 MiB, up to 4 MiB.
        let large = FactRead {
            large: true,
            ..content
        };
        for (length, read, taken) in [
            (4_194_304, large, true),
            (4_194_305, large, false),
            (1_048_577, content, false),
        ] {
            let data = vec![b'x'; length];
            let facts = read_reply(facts_output(&data_record(&data, read)), &one, true, read);
            assert_eq!(content_of(&facts[0]).0.is_some(), taken, "{length} bytes");
        }
        let plain = read_reply(
            facts_output(&data_record(b"plain\n", FactRead::default())),
            &one,
            true,
            FactRead::default(),
        );
        assert_eq!(content_of(&plain[0]).0, None);
    }

    // ---- T205: the Git probe ----

    #[test]
    fn the_git_probe_runs_the_contract_text_without_the_wrapper() {
        let probe = json_text("probe");
        assert_eq!(
            probe_command("Ubuntu-24.04", "/home/user/r a$b", &base()).arguments,
            strings(&[
                "--distribution",
                "Ubuntu-24.04",
                "--cd",
                "/",
                "--exec",
                "/bin/sh",
                "-c",
                probe.as_str(),
                "sh",
                "/home/user/r a$b"
            ])
        );
        for needle in [
            "export LC_ALL=C",
            "sel=$1",
            "command -v",
            "readlink -f",
            "head -c 4",
            r"elf=$(printf '\177ELF')",
            "if b=$(head -c 4 -- \"$p\" 2>/dev/null); then",
            "m=?",
            "--version",
            "/usr/bin/stat",
            "/usr/bin/env",
            "/usr/bin/perl",
            "--dereference --file-system --format=%t:%i",
            "--dereference --format=%i:%s:%Y",
            "--user --scope",
        ] {
            assert!(probe.contains(needle), "{needle}");
        }
        // T378: `noexpand` sets the wrapper flag rule. One scope with that rule then proves that the arguments arrive unchanged.
        let lines: Vec<&str> = probe.lines().map(str::trim_start).collect();
        for line in [
            "\"$run\" --expand-environment=no --version >/dev/null 2>&1",
            "noexpand=$?",
            "printf 'noexpand %s\\n' \"$noexpand\"",
            "[ \"$noexpand\" = 0 ] && noexp=1 || noexp=",
            r##""$run" --user --scope --quiet --collect ${noexp:+--expand-environment=no} -- /bin/sh -c 'd=$(printf "\044"); [ "$#" = 3 ] && [ "$1" = "a$d{HOME}" ] && [ "$2" = "b$d$d" ] && [ "$3" = "$d"HOME ]; printf "verbatim %s\n" "$?"' sh 'a${HOME}' 'b$$' '$HOME' 2>/dev/null"##,
        ] {
            assert!(lines.contains(&line), "{line}");
        }
        // An expansion changes `${NAME}` and `$$` in every argument. The scoped text holds neither, so it compares against unchanged texts.
        let scoped = lines
            .iter()
            .find(|line| line.contains("verbatim"))
            .and_then(|line| line.split('\'').nth(1))
            .expect("the scoped text");
        assert!(!scoped.contains("${") && !scoped.contains("$$"), "{scoped}");
        assert!(!probe.contains("--no-lazy-fetch"), "contract §7 exception");
    }

    #[test]
    fn a_git_file_without_a_stable_file_system_id_gives_git_unsupported_no_fs_uuid() {
        assert_eq!(
            git_identity("ef53:fedc9aa3bd65bc57", "43750:4066232:1751487822"),
            Ok(GitIdentity {
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "43750".to_string(),
                size: "4066232".to_string(),
                modified: "1751487822".to_string(),
            })
        );
        for (file_system, file) in [
            ("1021997:100000000", "1:2:3"),
            ("1021994:abc", "1:2:3"),
            ("ef53:0", "1:2:3"),
            ("", "1:2:3"),
            ("ef53:1", ""),
            ("ef53:1", "1:2"),
        ] {
            assert_eq!(
                git_identity(file_system, file),
                Err(("GIT_UNSUPPORTED", "no-fs-uuid")),
                "{file_system} {file}"
            );
        }
    }

    // ---- Reference distro checks. They skip without WSL. ----

    /// A skipped check passes in libtest, so it prints the fixed line `SKIP <capability>` with the `tests/wsl` capability name.
    /// libtest shows that line only with `--nocapture`. The batch check runs
    /// `cargo test --locked --manifest-path src-tauri/Cargo.toml -- wsl::tests::the_real --nocapture --test-threads=1`
    /// and counts the lines that match `^SKIP `.
    fn skip(capability: &str) {
        // libtest can print the test name without a line end before this output.
        println!("\nSKIP {capability}");
    }

    /// The host Job and the distro of the WSL tests (test harness rules: `ARBARETO_WSL_DISTRO` or the default distro).
    struct Reference {
        job: Job,
        directory: PathBuf,
        distro: String,
    }

    impl Reference {
        fn host(&self) -> JobHost<'_> {
            JobHost {
                job: self.job.handle(),
                current_dir: &self.directory,
            }
        }
    }

    fn reference() -> Option<Reference> {
        if !wsl_program().is_file() {
            skip("wsl");
            return None;
        }
        let reference = Reference {
            job: Job::create().expect("Job"),
            directory: std::env::temp_dir(),
            distro: String::new(),
        };
        let distro = match std::env::var("ARBARETO_WSL_DISTRO") {
            Ok(distro) => distro,
            Err(_) => {
                let mut command = list_command(false, &std::env::vars_os().collect::<Vec<_>>());
                command.arguments = strings(&["--exec", "/usr/bin/printenv", "WSL_DISTRO_NAME"]);
                let found = reference
                    .host()
                    .run(&command)
                    .filter(|o| o.exit_code == Some(0));
                match found {
                    Some(o) => String::from_utf8(o.stdout)
                        .expect("UTF-8")
                        .trim()
                        .to_string(),
                    None => {
                        skip("wsl2-distro");
                        return None;
                    }
                }
            }
        };
        Some(Reference {
            distro,
            ..reference
        })
    }

    fn probe_fact<'a>(output: &'a str, prefix: &str) -> Option<&'a str> {
        output.lines().find_map(|line| line.strip_prefix(prefix))
    }

    /// The reference installation from the real Git probe. `None` skips with a capability name.
    fn probed(reference: &Reference) -> Option<Installation> {
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let out = reference
            .host()
            .run(&probe_command(&reference.distro, "/", &environment))
            .expect("probe ran");
        assert_eq!(out.exit_code, Some(0), "probe exit");
        let text = String::from_utf8(out.stdout).expect("UTF-8");
        println!(
            "OBSERVATION T205: probe of {} {:?}",
            reference.distro,
            text.lines()
                .filter(|l| !l.starts_with("pathenv "))
                .collect::<Vec<_>>()
        );
        if probe_fact(&text, "scope ") != Some("0") {
            skip("systemd-user-manager");
            return None;
        }
        let Some(setsid) = probe_fact(&text, "path setsid ") else {
            skip("setsid");
            return None;
        };
        Some(Installation {
            distro: reference.distro.clone(),
            guid: GUID.to_string(),
            git: probe_fact(&text, "path git ")
                .unwrap_or("/usr/bin/git")
                .to_string(),
            systemd_run: probe_fact(&text, "path systemd-run ")
                .expect("systemd-run")
                .to_string(),
            systemctl: probe_fact(&text, "path systemctl ")
                .expect("systemctl")
                .to_string(),
            setsid: setsid.to_string(),
            sha256sum: probe_fact(&text, "path sha256sum ")
                .expect("sha256sum")
                .to_string(),
            realpath: probe_fact(&text, "path realpath ").map(str::to_string),
            noexpand: probe_fact(&text, "noexpand ") == Some("0"),
        })
    }

    // ---- The `wslDistros` reply (contract §6 "Channel frames") ----

    fn saved_git(guid: &str) -> SavedWslGit {
        SavedWslGit {
            guid: guid.to_string(),
            distro: "Ubuntu-24.04".to_string(),
            git: "/usr/bin/git".to_string(),
            version: "2.55.0".to_string(),
            identity: "fedc9aa3bd65bc57:43750:4066232:1751487822".to_string(),
        }
    }

    #[test]
    fn the_wsl_distros_reply_holds_the_lists_the_keys_wsl_exe_and_only_the_saved_git_of_a_listed_guid()
     {
        let path = json!({ "type": "wslDistros", "callId": OPERATION, "path": r"\\wsl.localhost\Ubuntu-24.04\home\u\r" });
        let facts = Distros {
            listed: vec!["Ubuntu-24.04".to_string(), "Debian".to_string()],
            running: vec!["Debian".to_string()],
            keys: vec![Key {
                guid: GUID.to_string(),
                name: "Ubuntu-24.04".to_string(),
                version: 2,
            }],
        };
        let text = path["path"].as_str().expect("path");
        let reply = distros_reply(
            OPERATION,
            text,
            Ok(facts),
            &[saved_git(GUID), saved_git(OTHER_GUID)],
        );
        let mut expected = path.clone();
        expected["wslExecutable"] = json!(wsl_program().to_str().expect("UTF-8"));
        expected["listed"] = json!(["Ubuntu-24.04", "Debian"]);
        expected["running"] = json!(["Debian"]);
        expected["keys"] = json!([{ "guid": GUID, "name": "Ubuntu-24.04", "version": 2 }]);
        expected["saved"] = json!([{ "guid": GUID, "distro": "Ubuntu-24.04", "git": "/usr/bin/git", "version": "2.55.0", "gitIdentity": "fedc9aa3bd65bc57:43750:4066232:1751487822" }]);
        assert_eq!(reply, expected);
        let refused = distros_reply(OPERATION, text, Err(Reason::WslMissing), &[saved_git(GUID)]);
        let mut expected = path.clone();
        expected["code"] = json!("WSL_UNAVAILABLE");
        expected["reason"] = json!("wsl-missing");
        assert_eq!(refused, expected);
    }

    // ---- The Git probe parse (contract §11 "Git per distro") ----

    /// The reference distro output of the `src/contracts/wsl-process.json` probe on 2026-10-06, with Git 2.55.0.
    /// T412: each program file starts with the ELF magic.
    fn probe_output(change: &[(&str, Option<&str>)]) -> String {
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
            ("pathenv", "/usr/local/bin:/usr/bin:/mnt/c/Windows/system32"),
            ("osid", "ubuntu"),
            ("version", "git version 2.55.0"),
            ("gitfs", "ef53:fedc9aa3bd65bc57"),
            ("gitfile", "43750:4066232:1751487822"),
            ("selfs", "ef53:fedc9aa3bd65bc57"),
            ("selino", "123456"),
            ("selstat", "ok"),
            ("scope", "0"),
            ("noexpand", "0"),
            ("verbatim", "0"),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        for (key, value) in change {
            match value {
                Some(value) => match lines.iter_mut().find(|(k, _)| k == key) {
                    Some(line) => line.1 = value.to_string(),
                    None => lines.push((key.to_string(), value.to_string())),
                },
                None => lines.retain(|(k, _)| k != key),
            }
        }
        lines.iter().map(|(k, v)| format!("{k} {v}\n")).collect()
    }

    fn bound(change: &[(&str, Option<&str>)]) -> Option<Bound> {
        bind_probe("Ubuntu-24.04", GUID, probe_output(change).as_bytes(), true)
    }

    #[test]
    fn a_probe_that_passes_every_section_11_rule_binds_the_installation_version_and_git_identity() {
        let bound = bound(&[]).expect("bound");
        assert_eq!(
            bound.installation,
            Installation {
                distro: "Ubuntu-24.04".to_string(),
                guid: GUID.to_string(),
                git: "/usr/bin/git".to_string(),
                systemd_run: "/usr/bin/systemd-run".to_string(),
                systemctl: "/usr/bin/systemctl".to_string(),
                setsid: "/usr/bin/setsid".to_string(),
                sha256sum: "/usr/bin/sha256sum".to_string(),
                realpath: None,
                noexpand: true,
            }
        );
        assert_eq!(bound.version, "2.55.0");
        // T378: a `systemd-run` that rejects `--expand-environment=no` exits with a status other than 0.
        for status in ["1", "2", "255"] {
            let found = self::bound(&[("noexpand", Some(status))]).expect(status);
            assert!(!found.installation.noexpand, "{status}");
        }
        assert_eq!(
            bound.git_identity,
            GitIdentity {
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: "43750".to_string(),
                size: "4066232".to_string(),
                modified: "1751487822".to_string(),
            }
        );
    }

    #[test]
    fn the_probe_parse_accepts_an_osid_line_in_any_os_release_form_and_without_one() {
        for osid in [
            Some("ubuntu"),
            Some("\"ubuntu\""),
            Some("debian"),
            Some(""),
            None,
        ] {
            assert!(bound(&[("osid", osid)]).is_some(), "{osid:?}");
        }
    }

    // T412: the ELF magic decides. The path prefix and the version text do not.
    #[test]
    fn elf_programs_under_mnt_and_a_windows_version_text_with_the_elf_magic_bind() {
        let found = bound(&[
            ("path git", Some("/mnt/tools/bin/git")),
            ("path stat", Some("/mnt/tools/bin/stat")),
            ("path perl", Some("/mnt/tools/bin/perl")),
            ("version", Some("git version 2.55.0.windows.3")),
        ])
        .expect("bound");
        assert_eq!(found.installation.git, "/mnt/tools/bin/git");
        assert_eq!(found.version, "2.55.0.windows.3");
    }

    #[test]
    fn a_probe_that_fails_a_section_11_rule_binds_nothing() {
        let refused: &[&[(&str, Option<&str>)]] = &[
            &[("path git", None)],
            &[("path setsid", None)],
            &[("path stat", None)],
            &[("path env", None)],
            &[("path systemctl", None)],
            &[("magic git", Some("MZ"))],
            &[("magic setsid", Some("MZ"))],
            // T412: a file without the ELF magic, such as a script, and an unknown magic.
            &[("magic git", Some("-"))],
            &[("magic systemd-run", Some("-"))],
            &[("magic systemctl", Some("-"))],
            &[("magic setsid", Some("-"))],
            &[("magic perl", Some("-"))],
            &[("magic systemd-run", Some("MZ"))],
            &[("magic systemctl", Some("MZ"))],
            &[("magic git", Some("elf"))],
            // T412: `head` failed, so the probe read no bytes.
            &[("magic git", Some("?"))],
            &[("magic stat", Some("?"))],
            &[("path systemd-run", Some("relative/systemd-run"))],
            &[("scope", Some("1"))],
            &[("scope", None)],
            &[("version", Some("git version 2.43.0"))],
            &[("version", Some("git version 2.54.0.windows.1"))],
            &[("version", Some("git version two"))],
            &[("gitfs", Some("1021994:9a8b7c6d5e4f3021"))],
            &[("gitfile", None)],
            &[("unknown", Some("line"))],
            &[("osid", Some("ubuntu\nversion git version 9.0.0"))],
            // gaps.md W1: the context path lines.
            &[("selfs", None)],
            &[("selfs", Some("ef53"))],
            &[("selfs", Some("EF53:fedc9aa3bd65bc57"))],
            &[("selfs", Some("ef53:0fedc9aa3bd65bc57"))],
            &[("selino", None)],
            &[("selino", Some("0042"))],
            &[("selino", Some("18446744073709551616"))],
            &[("selstat", Some("error"))],
            &[("selstat", Some("absent"))],
            &[("selstat", None)],
            // gaps.md W3: `/usr/bin/perl`.
            &[("path perl", None)],
            &[("magic perl", Some("MZ"))],
            // T325: `/usr/bin/sha256sum` (contract §11 "Git per distro").
            &[("path sha256sum", None)],
            &[("magic sha256sum", Some("MZ"))],
            &[("magic sha256sum", Some("-"))],
            &[("absent", Some("sha256sum"))],
            // T225: `/usr/bin/stat` and `/usr/bin/env`. The service maps each to `no-coreutils` (contract §11 "Git per distro").
            &[("magic stat", Some("MZ"))],
            &[("magic stat", Some("-"))],
            &[
                ("path stat", None),
                ("magic stat", None),
                ("absent", Some("stat")),
            ],
            &[("magic env", Some("MZ"))],
            &[("magic env", Some("-"))],
            &[
                ("path env", None),
                ("magic env", None),
                ("absent", Some("env")),
            ],
            // T378: a missing or malformed `noexpand` fact. `$?` is a decimal from 0 to 255.
            &[("noexpand", None)],
            &[("noexpand", Some(""))],
            &[("noexpand", Some("00"))],
            &[("noexpand", Some("01"))],
            &[("noexpand", Some("-1"))],
            &[("noexpand", Some("256"))],
            &[("noexpand", Some("0 "))],
            &[("noexpand", Some("yes"))],
            // T378: the probe scope changed an argument, or the verdict is missing or malformed.
            &[("verbatim", Some("1"))],
            &[("verbatim", None)],
            &[("verbatim", Some(""))],
            &[("verbatim", Some("00"))],
            &[("verbatim", Some("2"))],
            &[("verbatim", Some("0 "))],
            &[("verbatim", Some("yes"))],
            // A program is either absent or found, never both.
            &[("absent", Some("perl"))],
            &[("absent", Some("git"))],
            &[("path setsid", None), ("absent", Some("setsid"))],
        ];
        for change in refused.iter().copied() {
            assert!(bound(change).is_none(), "{change:?}");
        }
        // A repeated line binds nothing, so an embedded line end cannot replace a fact.
        let doubled = format!("{}version git version 3.0.0\n", probe_output(&[]));
        assert!(bind_probe("Ubuntu-24.04", GUID, doubled.as_bytes(), true).is_none());
        // Strict UTF-8 (contract §11 "Distro checks").
        let mut bytes = probe_output(&[]).into_bytes();
        bytes.extend_from_slice(b"osid \xff\n");
        assert!(bind_probe("Ubuntu-24.04", GUID, &bytes, true).is_none());
    }

    #[test]
    fn the_real_list_calls_decode_as_utf8_and_each_listed_name_has_a_wsl2_key() {
        let Some(reference) = reference() else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let facts = distros(&reference.host(), &environment).expect("distro facts");
        println!(
            "OBSERVATION T205: listed {:?}, running {:?}",
            facts.listed, facts.running
        );
        assert!(facts.listed.contains(&reference.distro));
        let key = lookup(&facts.keys, &reference.distro).expect("WSL2 key");
        assert!(
            key.guid.starts_with('{') && key.guid.ends_with('}'),
            "{}",
            key.guid
        );
    }

    #[test]
    fn the_real_identity_of_the_distro_root_is_ef53_with_inode_2() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = "0f0f0f0f-0000-4000-8000-0000000000bb";
        let found = identities(
            &reference.host(),
            &inst,
            operation,
            1,
            &strings(&["/"]),
            &environment,
            None,
        );
        match found[0].clone() {
            Ok(found) => {
                println!("OBSERVATION T212: identity of / {}", found.reply());
                assert_eq!(found.inode, "2");
            }
            Err(Refusal::NoFsUuid) => skip("wsl-fixture-fs-id"),
            Err(other) => panic!("identity refused: {other:?}"),
        }
    }

    #[test]
    fn the_real_anchor_counts_a_lingering_child_and_the_job_close_ends_its_scope() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8000-{:012x}", std::process::id());
        let job = Job::create().expect("Job");
        let mut mutation = Mutation::default();
        mutation
            .before_execution(|| {
                Anchor::start(
                    &anchor_command(&inst, &operation, &environment).expect("anchor"),
                    job.handle(),
                    &reference.directory,
                )
            })
            .expect("anchor");
        let host = JobHost {
            job: job.handle(),
            current_dir: &reference.directory,
        };
        let child = wrapped(
            &inst,
            Mode::Mutation,
            &unit_name(&operation, 1).expect("unit"),
            None,
            "/bin/sh",
            &strings(&["-c", "sleep 60 & echo started"]),
            &environment,
            Stdin::Closed,
        );
        let out = host.run(&child).expect("mutation process");
        assert_eq!(out.exit_code, Some(0));
        assert_eq!(out.stdout, b"Sstarted\n");
        let count = mutation.after_exit();
        println!(
            "OBSERVATION T205: anchor count after the process exit {count:?}, last {:?}",
            mutation.last()
        );
        assert_eq!(count, Some(1), "the lingering sleep");
        drop(job);
        // Contract §11 "Process ownership": the Job close ends the scopes within 1 second (P1). The check allows 5 seconds.
        assert_eq!(
            units_left(&reference, &inst, &operation),
            "",
            "no scope of the operation remains"
        );
    }

    /// One real WSL mutation in a supervised Job: the anchor, one wrapped `/bin/sh -c <script>`, and the anchor count.
    /// Returns the image names in the Job after the mutation exit. The `wslhost.exe` of the anchor can join later.
    fn real_mutation(
        supervisor: &Arc<Supervisor>,
        reference: &Reference,
        inst: &Installation,
        operation: &str,
        script: &str,
    ) -> (Vec<String>, Option<u32>) {
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        supervisor.open(operation).expect("open");
        supervisor.tag(operation, wsl_tag());
        supervisor
            .start_anchor(
                operation,
                &anchor_command(inst, operation, &environment).expect("anchor"),
                &reference.directory,
            )
            .expect("anchor");
        let host = OperationHost {
            jobs: Arc::clone(supervisor),
            operation_id: operation.to_string(),
            current_dir: reference.directory.clone(),
        };
        let command = wrapped(
            inst,
            Mode::Mutation,
            &unit_name(operation, 1).expect("unit"),
            None,
            "/bin/sh",
            &strings(&["-c", script]),
            &environment,
            Stdin::Closed,
        );
        let Ended {
            output, deadline, ..
        } = host.run_until(&command, RETAINED_BYTES, PROBE_DEADLINE);
        let out = output.unwrap_or_else(|| panic!("mutation process: deadline {deadline}"));
        assert_eq!(
            out.exit_code,
            Some(0),
            "mutation exit: deadline {deadline} stdout {:?}",
            String::from_utf8_lossy(&out.stdout)
        );
        let images = job_images(supervisor, operation);
        (images, supervisor.active_descendants(operation, None))
    }

    /// The image names in the Job of an operation now.
    fn job_images(supervisor: &Supervisor, operation: &str) -> Vec<String> {
        supervisor
            .process_ids(operation)
            .into_iter()
            .filter_map(crate::spawn::tests::image_name)
            .collect()
    }

    /// T387, contract §11 "Process ownership": `wslhost.exe` joins the Job of each `wsl.exe`.
    /// A mutation with no Linux descendant leaves no lingering Job.
    #[test]
    fn the_real_wsl_job_holds_wslhost_and_a_plain_mutation_leaves_no_lingering_job() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let supervisor = Supervisor::start().expect("supervisor");
        let operations: Vec<String> = (0..10u32)
            .map(|n| format!("0f0f0f0f-0000-4000-8002-{:08x}{n:04x}", std::process::id()))
            .collect();
        for operation in &operations {
            let (mut images, count) =
                real_mutation(&supervisor, &reference, &inst, operation, "exec /bin/true");
            // `wsl.exe` starts `wslhost.exe` after the Linux process. The one of the anchor stays until the anchor ends.
            let joined = eventually(WAIT, || {
                images = job_images(&supervisor, operation);
                images
                    .iter()
                    .any(|image| image.eq_ignore_ascii_case("wslhost.exe"))
            });
            assert!(
                joined,
                "wslhost.exe in the Job while the anchor runs: {images:?}"
            );
            assert_eq!(count, Some(0), "no Linux descendant");
            supervisor.ended(operation, false);
        }
        let settled = eventually(WAIT, || {
            operations.iter().all(|operation| {
                !supervisor.is_lingering(operation) && supervisor.job_handle(operation).is_none()
            })
        });
        let left: Vec<&String> = operations
            .iter()
            .filter(|operation| supervisor.job_handle(operation).is_some())
            .collect();
        assert!(settled, "Jobs left after 10 s: {left:?}");
        assert_eq!(supervisor.lingering_count(&wsl_tag()), 0, "the Job count");
        supervisor.shutdown();
    }

    /// T387, contract §11 "Process ownership": a Linux process outside the operation scopes keeps the relay and its `wslhost.exe`.
    /// The anchor counts 0, but the lingering count also counts the Windows processes of the Job.
    #[test]
    fn the_real_lingering_count_counts_the_windows_processes_of_a_wsl_job() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let supervisor = Supervisor::start().expect("supervisor");
        let operation = format!("0f0f0f0f-0000-4000-8003-{:012x}", std::process::id());
        let script = format!(
            "{} --user --scope --quiet /bin/sleep {LINGER_SECONDS} </dev/null >/dev/null 2>&1 &",
            inst.systemd_run
        );
        let started = Instant::now();
        let (images, count) = real_mutation(&supervisor, &reference, &inst, &operation, &script);
        println!(
            "OBSERVATION T387: mutation returned after {:?}, anchor count {count:?}, Job images {images:?}",
            started.elapsed()
        );
        // The shell returns before `systemd-run` moves the background job into its own scope.
        let mut last = count;
        let outside = eventually(PREMISE_WAIT, || {
            last = supervisor.active_descendants(&operation, None);
            last == Some(0)
        });
        assert!(
            outside,
            "the sleep runs outside the operation scopes within {PREMISE_WAIT:?}: first {count:?}, last {last:?}"
        );
        supervisor.ended(&operation, false);
        let held = supervisor.process_ids(&operation).len();
        let count = supervisor.lingering_count(&wsl_tag());
        println!("OBSERVATION T387: Job holds {held} processes, lingering count {count}");
        assert!(
            supervisor.is_lingering(&operation),
            "the relay keeps wslhost.exe in the Job"
        );
        assert!(
            count > 0,
            "the lingering count of a Job with {held} processes"
        );
        assert!(
            supervisor.revoke(&wsl_tag()) > 0,
            "revoke reports the Windows processes"
        );
        supervisor.shutdown();
    }

    /// The sleep outlives the mutation run, the anchor exit, and the checks.
    const LINGER_SECONDS: u64 = 10;

    /// The bound for the sleep to leave the operation scopes. It stays well below `LINGER_SECONDS`.
    const PREMISE_WAIT: Duration = Duration::from_secs(5);

    /// The units `arbareto-<operation>-*` that the user manager lists now.
    fn units(reference: &Reference, inst: &Installation, operation: &str) -> String {
        let mut command = list_command(false, &std::env::vars_os().collect::<Vec<_>>());
        command.arguments = strings(&[
            "--distribution",
            reference.distro.as_str(),
            "--cd",
            "/",
            "--exec",
            inst.systemctl.as_str(),
            "--user",
            "list-units",
            "--all",
            "--no-legend",
            "--plain",
            format!("arbareto-{operation}-*").as_str(),
        ]);
        let out = reference.host().run(&command).expect("list-units");
        String::from_utf8(out.stdout)
            .expect("UTF-8")
            .trim()
            .to_string()
    }

    /// The units `arbareto-<operation>-*` that remain after at most 5 seconds.
    fn units_left(reference: &Reference, inst: &Installation, operation: &str) -> String {
        let list = || units(reference, inst, operation);
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut left = list();
        while !left.is_empty() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(200));
            left = list();
        }
        left
    }

    /// T377, contract §11 "Process launch": the wrapper writes the start byte only inside a started scope.
    /// A failed `systemd-run` and a unit name in use start no scope, so stdout holds no byte.
    #[test]
    fn the_real_wrapper_writes_the_start_byte_only_inside_a_started_scope() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8001-{:012x}", std::process::id());
        let host = reference.host();
        let run = |installation: &Installation, mode: Mode, n: u32, script: &str| {
            let unit = unit_name(&operation, n).expect("unit");
            let arguments = strings(&["-c", script]);
            let command = wrapped(
                installation,
                mode,
                &unit,
                None,
                "/bin/sh",
                &arguments,
                &environment,
                Stdin::Closed,
            );
            host.run(&command).expect("wrapper process")
        };
        let control = run(&inst, Mode::Read, 1, "printf out; exit 3");
        assert_eq!(control.exit_code, Some(3), "control exit");
        assert_eq!(control.stdout, b"Sout", "control stdout");

        let failed = Installation {
            systemd_run: "/usr/bin/false".to_string(),
            ..inst.clone()
        };
        let out = run(&failed, Mode::Read, 2, "printf out");
        println!(
            "OBSERVATION T377: systemd-run /usr/bin/false: exit {:?}",
            out.exit_code
        );
        assert_eq!(out.stdout, b"", "a failed systemd-run gives no start byte");

        // A mutation scope with a lingering child stays active. The `read` wrapper of the reused name ends that scope after its failed start.
        let held = run(&inst, Mode::Mutation, 3, "sleep 30 & printf held");
        assert_eq!(held.stdout, b"Sheld", "the held scope");
        let reused = run(&inst, Mode::Read, 3, "printf out");
        println!(
            "OBSERVATION T377: a reused active unit: exit {:?}",
            reused.exit_code
        );
        assert_eq!(reused.stdout, b"", "a unit name in use gives no start byte");
        assert_eq!(
            units_left(&reference, &inst, &operation),
            "",
            "no scope of the operation remains"
        );
    }

    /// T392, contract §6 `stop`: the shell ends the `wsl.exe` of one `run` and keeps the Job open.
    /// The wrapper trap ends only the scope of that run. The other scope of the operation stays until the Job closes.
    #[test]
    fn the_real_stop_of_one_wsl_exe_ends_only_its_scope() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8007-{:012x}", std::process::id());
        let job = Job::create().expect("Job");
        let names: Vec<String> = (1..=2)
            .map(|n| unit_name(&operation, n).expect("unit"))
            .collect();
        let runs: Vec<(OwnedHandle, Arc<Mutex<Vec<u8>>>)> = names
            .iter()
            .map(|unit| {
                let command = wrapped(
                    &inst,
                    Mode::Read,
                    unit,
                    None,
                    "/bin/sh",
                    &strings(&["-c", "sleep 60 & sleep 60"]),
                    &environment,
                    Stdin::Closed,
                );
                let spawned = spawn(&command.spawn_request(&reference.directory), job.handle())
                    .expect("wsl.exe start");
                let _stderr = retain(spawned.stderr, RETAINED_BYTES);
                // SAFETY: `spawn` returned an open process handle that this test owns.
                let process = unsafe { OwnedHandle::from_raw_handle(spawned.process.0) };
                (process, retain(spawned.stdout, RETAINED_BYTES))
            })
            .collect();
        for (n, (_, stdout)) in runs.iter().enumerate() {
            assert!(
                eventually(WAIT, || lock(stdout).first() == Some(&b'S')),
                "the start byte of scope {}",
                n + 1
            );
        }
        let before = units(&reference, &inst, &operation);
        assert!(
            names.iter().all(|name| before.contains(name.as_str())),
            "both scopes run: {before:?}"
        );
        let stopped = HANDLE(runs[0].0.as_raw_handle());
        // SAFETY: `runs` keeps the process handle open for the calls.
        unsafe { TerminateProcess(stopped, 1) }.expect("TerminateProcess");
        // SAFETY: as above.
        let ended = unsafe { WaitForSingleObject(stopped, 5_000) } == WAIT_OBJECT_0;
        assert!(ended, "the stopped wsl.exe ends");
        let mut left = String::new();
        let gone = eventually(PREMISE_WAIT, || {
            left = units(&reference, &inst, &operation);
            !left.contains(names[0].as_str())
        });
        println!("OBSERVATION T392: units after the stop of scope 1: {left:?}");
        assert!(
            gone,
            "the trap ends scope 1 within {PREMISE_WAIT:?}: {left:?}"
        );
        assert!(
            left.contains(names[1].as_str()),
            "scope 2 of the same operation stays: {left:?}"
        );
        drop(job);
        assert_eq!(
            units_left(&reference, &inst, &operation),
            "",
            "the Job close ends the other scope"
        );
    }

    /// The `/bin/sh` script `script` with `arguments` in the reference distro, outside any scope.
    fn distro_sh(reference: &Reference, script: &str, arguments: &[&str]) -> Option<Output> {
        let mut command = list_command(false, &std::env::vars_os().collect::<Vec<_>>());
        command.arguments = strings(&[
            "--distribution",
            reference.distro.as_str(),
            "--cd",
            "/",
            "--exec",
            "/bin/sh",
            "-c",
            script,
            "sh",
        ]);
        command.arguments.extend(strings(arguments));
        reference.host().run(&command)
    }

    /// The `test -d /proc/<pid>` exit, 0 or 1, and field 22 of `/proc/<pid>/stat` after exit 0. Any other result panics.
    fn proc_stat(reference: &Reference, pid: &str) -> (u32, Option<String>) {
        let dir = || match distro_sh(reference, "test -d \"/proc/$1\"", &[pid])
            .expect("proc shell")
            .exit_code
        {
            Some(code @ (0 | 1)) => code,
            other => panic!("test -d /proc/{pid} exit {other:?}"),
        };
        if dir() == 1 {
            return (1, None);
        }
        let out = distro_sh(reference, "cat \"/proc/$1/stat\"", &[pid]).expect("stat shell");
        if out.exit_code != Some(0) {
            // The process can end between the two reads. Only an absent directory means gone.
            assert_eq!(dir(), 1, "cat /proc/{pid}/stat exit {:?}", out.exit_code);
            return (1, None);
        }
        let text = String::from_utf8(out.stdout).expect("UTF-8");
        // The command name in field 2 can hold `)` and spaces.
        let (_, rest) = text.rsplit_once(')').expect("stat record");
        let start = rest.split_whitespace().nth(19).expect("stat field 22");
        (0, Some(start.to_string()))
    }

    /// The control group of `unit`, and the PID and start time of its only `/usr/bin/perl` process.
    fn perl_of(
        reference: &Reference,
        systemctl: &str,
        unit: &str,
    ) -> Option<(String, String, String)> {
        let script = "cg=$(\"$1\" --user show --property=ControlGroup --value -- \"$2\") || exit 3\n\
            case $cg in /?*) ;; *) exit 4 ;; esac\n\
            printf '%s\\0' \"$cg\"\n\
            while read -r p; do\n\
            t=$(head -z -n 1 \"/proc/$p/cmdline\" 2>/dev/null | tr -d '\\0')\n\
            printf '%s\\0%s\\0' \"$p\" \"$t\"\n\
            done < \"/sys/fs/cgroup$cg/cgroup.procs\"";
        let out = distro_sh(reference, script, &[systemctl, unit])?;
        if out.exit_code != Some(0) {
            return None;
        }
        let text = String::from_utf8(out.stdout).ok()?;
        let mut tokens = text.split_terminator('\0');
        let cg = tokens.next()?.to_string();
        let rest: Vec<&str> = tokens.collect();
        let perls: Vec<&str> = rest
            .as_chunks::<2>()
            .0
            .iter()
            .filter(|[_, program]| *program == PERL)
            .map(|[pid, _]| *pid)
            .collect();
        let [pid] = perls[..] else {
            return None;
        };
        let start = proc_stat(reference, pid).1?;
        Some((cg, pid.to_string(), start))
    }

    /// T088: kills the scopes of the operation and removes the fixture root, also after a failed assertion.
    struct T088Cleanup<'a> {
        reference: &'a Reference,
        systemctl: String,
        operation: String,
        root: String,
        inst: &'a Installation,
    }

    impl Drop for T088Cleanup<'_> {
        fn drop(&mut self) {
            let kill = "\"$1\" --user kill --signal=SIGKILL -- \"arbareto-$2-*.scope\"";
            let killed = distro_sh(self.reference, kill, &[&self.systemctl, &self.operation]);
            println!(
                "OBSERVATION T088 cleanup kill exit {:?}",
                killed.map(|out| out.exit_code)
            );
            let left = units_left(self.reference, self.inst, &self.operation);
            let removed = distro_sh(self.reference, "rm -rf -- \"$1\"", &[&self.root])
                .map(|out| out.exit_code);
            println!("OBSERVATION T088 cleanup units {left:?} rm exit {removed:?}");
            if !std::thread::panicking() {
                assert_eq!(left, "", "no scope of the operation remains");
                assert_eq!(removed, Some(Some(0)), "the fixture root is removed");
            }
        }
    }

    /// Feature 008 T088, 001 contract §6 `stop`: the stop of a `fileFacts` walk ends its `wsl.exe`. The wrapper trap then ends the Perl reader.
    /// A `stream` digest of a 64 GiB sparse file holds Perl. With `systemctl` as `/bin/true`, the trap ends nothing, and Perl runs on.
    #[test]
    fn the_real_stop_of_a_file_facts_walk_ends_its_perl_reader() {
        println!("OBSERVATION T088 origin {}", env!("CARGO_MANIFEST_DIR"));
        let Some(reference) = reference() else {
            return;
        };
        if reference.distro != "Ubuntu-26.04" {
            skip("ubuntu-26.04");
            return;
        }
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let pid = std::process::id();
        let operation = format!("0f0f0f0f-0000-4000-8088-{pid:012x}");
        let root = format!("/tmp/arbareto-t088-{pid}");
        let _cleanup = T088Cleanup {
            reference: &reference,
            systemctl: inst.systemctl.clone(),
            operation: operation.clone(),
            root: root.clone(),
            inst: &inst,
        };
        let made = distro_sh(
            &reference,
            "mkdir -p -- \"$1\" && truncate -s 64G -- \"$1/big\"",
            &[&root],
        )
        .expect("fixture shell");
        assert_eq!(made.exit_code, Some(0), "the fixture");
        let roots = [root.clone(), format!("{root}/.git"), format!("{root}/.git")];
        let list = entries(&[(0, &["big"][..])]);
        // Revert reads with `digest` and `stream` (`src/git-service/revert.ts`).
        let read = FactRead {
            stream: true,
            ..FactRead::default()
        };
        let stopped_walk = |installation: &Installation, n: u32, case: &str| {
            let unit = unit_name(&operation, n).expect("unit");
            let command = file_facts_command(
                installation,
                &unit,
                true,
                read,
                &roots,
                &list,
                None,
                &environment,
            );
            let event = walk_event();
            let (found, ended) = std::thread::scope(|s| {
                let walker = s.spawn(|| {
                    reference.host().run_walk(
                        &command,
                        FACTS_OUTPUT_BYTES + 2,
                        Duration::from_secs(120),
                        HANDLE(event.as_raw_handle()),
                    )
                });
                let mut found = None;
                eventually(Duration::from_secs(10), || {
                    found = perl_of(&reference, &inst.systemctl, &unit);
                    found.is_some()
                });
                set(&event);
                (found, walker.join().expect("walk thread"))
            });
            let joined = Instant::now();
            let (cg, perl, start) = found
                .unwrap_or_else(|| panic!("{case}: the Perl reader of {unit} runs within 10 s"));
            println!(
                "OBSERVATION T088 case={case} unit={unit} cgroup={cg} perl={perl} start={start}"
            );
            assert!(
                ended.output.is_none() && !ended.deadline,
                "{case}: the stop gives no output and no deadline"
            );
            [0, 1, 5]
                .into_iter()
                .map(|at| {
                    let due = joined + Duration::from_secs(at);
                    std::thread::sleep(due.saturating_duration_since(Instant::now()));
                    let exists = distro_sh(&reference, "test -d \"/sys/fs/cgroup$1\"", &[&cg])
                        .expect("cgroup check")
                        .exit_code;
                    let (dir, now) = proc_stat(&reference, &perl);
                    let alive = now.as_deref() == Some(start.as_str());
                    let state = if alive { "alive" } else { "gone" };
                    let exit = exists.map_or_else(|| "none".to_string(), |code| code.to_string());
                    println!(
                        "OBSERVATION T088 case={case} t={at} cgroup={exit} perl={state} dir={dir} start={now:?}"
                    );
                    (exists, alive)
                })
                .collect::<Vec<_>>()
        };
        let main = stopped_walk(&inst, 1, "main");
        let inert = Installation {
            systemctl: "/bin/true".into(),
            ..inst.clone()
        };
        let control = stopped_walk(&inert, 2, "control");
        assert_eq!(
            main[2],
            (Some(1), false),
            "main: at 5 s the cgroup is absent and Perl is gone"
        );
        assert_eq!(
            control[2],
            (Some(0), true),
            "control: at 5 s the cgroup exists and Perl runs"
        );
    }

    /// Feature 003 contract Δ11: mode `destination` runs `lstat` on the path, then reads one directory entry.
    #[test]
    fn the_real_destination_mode_reads_the_entry_then_one_child() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8005-{:012x}", std::process::id());
        let host = reference.host();
        let root = format!("/tmp/arbareto-destination-{}", std::process::id());
        let shell = |n: u32, script: &str| {
            let unit = unit_name(&operation, n).expect("unit");
            let arguments = strings(&["-c", script, "sh", &root]);
            let command = wrapped(
                &inst,
                Mode::Read,
                &unit,
                None,
                "/bin/sh",
                &arguments,
                &environment,
                Stdin::Closed,
            );
            host.run(&command).expect("shell").exit_code
        };
        let made = "rm -rf -- \"$1\" && mkdir -p -- \"$1/empty\" \"$1/full/sub\" && : > \"$1/file\" && ln -s empty \"$1/link\"";
        assert_eq!(shell(1, made), Some(0));
        for (n, (name, expected)) in [
            ("absent", Destination::Absent),
            ("empty", Destination::Empty),
            ("full", Destination::NotEmpty),
            ("file", Destination::File),
            ("link", Destination::Other),
        ]
        .into_iter()
        .enumerate()
        {
            let unit = unit_name(&operation, 2 + n as u32).expect("unit");
            let command =
                destination_command(&inst, &unit, &format!("{root}/{name}"), &environment);
            let ended = host.run_until(&command, DESTINATION_OUTPUT_BYTES + 2, PROBE_DEADLINE);
            let exit = ended.output.as_ref().map(|out| out.exit_code);
            let stdout = ended
                .output
                .as_ref()
                .map(|out| String::from_utf8_lossy(&out.stdout).into_owned());
            assert_eq!(
                destination_reply(ended.output),
                expected,
                "{name}: deadline {} exit {exit:?} stdout {stdout:?}",
                ended.deadline
            );
        }
        assert_eq!(shell(9, "rm -rf -- \"$1\""), Some(0));
    }

    /// Feature 013 plan.md D13 on the real share: the shell opens each chosen folder, selects the distro rule from its DOS
    /// final path, and `canonical` and the identity probe decide. The fixtures live in an owned folder of the distro home,
    /// because only `ef53` gives a root identity. The tmpfs case mounts as the distro root and skips without it.
    /// The test writes into the distro and mounts as root, so it runs only in the distro of `ARBARETO_WSL_DISTRO` (T091).
    #[test]
    fn the_real_save_as_check_selects_the_distro_rule_and_refuses_the_repository_folders() {
        use crate::save_as::{Place, Refusal as F, Save, WriteEnd};
        use std::sync::atomic::{AtomicBool, Ordering};
        /// Runs its step once: at `done`, or at its drop, also on a panic.
        struct Undo<S: FnMut() -> bool>(Option<S>);
        impl<S: FnMut() -> bool> Undo<S> {
            fn done(mut self) -> bool {
                self.0.take().is_some_and(|mut step| step())
            }
        }
        impl<S: FnMut() -> bool> Drop for Undo<S> {
            fn drop(&mut self) {
                if let Some(mut step) = self.0.take() {
                    step();
                }
            }
        }
        if std::env::var_os("ARBARETO_WSL_DISTRO").is_none() {
            skip("named-test-distro");
            return;
        }
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        if inst.realpath.is_none() {
            skip("realpath");
            return;
        }
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8013-{:012x}", std::process::id());
        let host = reference.host();
        let n = std::cell::Cell::new(0u32);
        let unit = || {
            n.set(n.get() + 1);
            n.get()
        };
        let shell = |script: &str, args: &[&str]| -> Option<Vec<u8>> {
            let mut arguments = strings(&["-c", script, "sh"]);
            arguments.extend(strings(args));
            let unit = unit_name(&operation, unit()).expect("unit");
            let command = wrapped(
                &inst,
                Mode::Read,
                &unit,
                None,
                "/bin/sh",
                &arguments,
                &environment,
                Stdin::Closed,
            );
            let out = host.run(&command).filter(|out| out.exit_code == Some(0))?;
            started(&out.stdout).map(<[u8]>::to_vec)
        };
        let as_root = |program: &str, args: &[&str]| {
            let mut arguments = strings(&["--distribution", &reference.distro, "--user", "root"]);
            arguments.extend(strings(&["--cd", "/", "--exec", program]));
            arguments.extend(strings(args));
            let command = Command {
                program: wsl_program(),
                arguments,
                environment: environment.clone(),
                stdin: Stdin::Closed,
            };
            host.run(&command).and_then(|out| out.exit_code) == Some(0)
        };
        let home =
            String::from_utf8(shell("printf %s \"$HOME\"", &[]).expect("home")).expect("UTF-8");
        let root = format!("{home}/arbareto-save-{}", std::process::id());
        let made = concat!(
            "set -e; r=$1 git=$2; rm -rf -- \"$r\"; mkdir -p -- \"$r\"; cd -- \"$r\"; ",
            "export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1; \"$git\" init -q wt; ",
            "\"$git\" -C wt -c user.name=a -c user.email=a@a commit -q --allow-empty -m a; ",
            "\"$git\" -C wt worktree add -q ../lw; mkdir lw/sub lw/mnt other; ln -s lw rel; ln -s \"$r/lw\" abs; ",
            "mkdir -p other/d/e moving/sub staying/sub leaving/sub"
        );
        // The guards drop in reverse order, so an unmount runs before this removal.
        let cleanup = Undo(Some(|| shell("rm -rf -- \"$1\"", &[&root]).is_some()));
        assert!(shell(made, &[&root, &inst.git]).is_some(), "fixture");
        let share = format!(r"\\wsl.localhost\{}", reference.distro);
        let unc = |linux: &str| PathBuf::from(format!("{share}{}", linux.replace('/', r"\")));
        let roots: [String; 3] = [
            format!("{root}/lw"),
            format!("{root}/wt/.git/worktrees/lw"),
            format!("{root}/wt/.git"),
        ];
        let repository = roots.clone().map(|path| unc(&path));
        let check = |installation: &Installation, linux: &str| {
            let units = [unit(), unit()];
            match save_check(
                &host,
                installation,
                &operation,
                units,
                &roots,
                linux,
                &environment,
            ) {
                Some(false) => Ok(()),
                Some(true) => Err(F::InRepository),
                None => Err(F::Unreadable),
            }
        };
        let open_in = |installation: &Installation, folder: &Path, place: Place| {
            let check = |linux: &str| check(installation, linux);
            let wsl: Option<(&str, &dyn Fn(&str) -> Result<(), F>)> =
                Some((installation.distro.as_str(), &check));
            Save::open_for(folder, place, &repository, wsl, &AtomicBool::new(false)).err()
        };
        let open = |installation: &Installation, folder: &Path| {
            open_in(installation, folder, Place::One("a.txt".to_string()))
        };
        let temp = std::env::temp_dir();
        let mut found: Vec<(String, Option<F>, Option<F>)> = Vec::new();
        let mut symlinks: Vec<(String, bool)> = Vec::new();
        let inside = Some(F::InRepository);
        for (name, expected) in [
            ("lw", inside.clone()),
            ("lw/sub", inside.clone()),
            ("wt/.git/worktrees/lw", inside.clone()),
            ("wt/.git", inside.clone()),
            ("wt/.git/refs", inside.clone()),
            ("wt", None),
            ("other", None),
            // P11: Windows does not open a path through a distro symlink.
            ("rel", Some(F::Unreadable)),
            ("abs", Some(F::Unreadable)),
        ] {
            let units = n.get();
            let got = open(&inst, &unc(&format!("{root}/{name}")));
            found.push((name.to_string(), got, expected));
            // A path that Windows does not open runs no `canonical` and no identity script.
            symlinks.push((name.to_string(), n.get() == units));
        }
        found.push(("windows".to_string(), open(&inst, &temp), None));
        // T089: the layout walk on the share. An absent folder passes, and an existing Git directory refuses.
        let layout = |first: &[&str]| {
            Place::Many(vec![
                first.iter().map(|name| name.to_string()).collect(),
                vec!["b.txt".to_string()],
            ])
        };
        found.push((
            "other layout absent".to_string(),
            open_in(
                &inst,
                &unc(&format!("{root}/other")),
                layout(&["new", "a.txt"]),
            ),
            None,
        ));
        found.push((
            "wt layout .git".to_string(),
            open_in(
                &inst,
                &unc(&format!("{root}/wt")),
                layout(&[".git", "new", "a.txt"]),
            ),
            inside.clone(),
        ));
        // T093: one rule check per layout folder path. `stop_at` sets the stop in that check, as `cancel` or `closeJob` does.
        let counted = |stop_at: Option<u32>| {
            let (calls, stop) = (std::cell::Cell::new(0u32), AtomicBool::new(false));
            let check = |linux: &str| {
                calls.set(calls.get() + 1);
                if stop_at == Some(calls.get()) {
                    stop.store(true, Ordering::SeqCst);
                }
                check(&inst, linux)
            };
            let wsl: Option<(&str, &dyn Fn(&str) -> Result<(), F>)> =
                Some((inst.distro.as_str(), &check));
            let items = [&["d", "a.txt"][..], &["d", "b.txt"], &["d", "e", "c.txt"]];
            let place = Place::Many(
                items
                    .iter()
                    .map(|item| item.iter().map(|name| name.to_string()).collect())
                    .collect(),
            );
            let folder = unc(&format!("{root}/other"));
            let got = Save::open_for(&folder, place, &repository, wsl, &stop).err();
            (got, calls.get())
        };
        let dedupe = counted(None);
        let stopped = counted(Some(2));
        // T096: the write runs the `Rule::Wsl` check again on each existing folder that it opens. The chosen folder moves
        // into the worktree over the share after `saveOpen`, while the action holds its handle.
        // The twin: the same layout into an existing share folder that does not move writes both files.
        let staying = {
            let place = Place::Many(vec![
                vec!["sub".to_string(), "a.txt".to_string()],
                vec!["b.txt".to_string()],
            ]);
            let check = |linux: &str| check(&inst, linux);
            let wsl: Option<(&str, &dyn Fn(&str) -> Result<(), F>)> =
                Some((inst.distro.as_str(), &check));
            let folder = unc(&format!("{root}/staying"));
            let stop = AtomicBool::new(false);
            let mut save = Save::open_for(&folder, place, &repository, wsl, &stop).expect("ready");
            let written = [save.write(0, b"a", true), save.write(1, b"b", true)];
            (written, save.remove())
        };
        let move_to = |from: &str, to: &str| {
            let place = Place::Many(vec![
                vec!["sub".to_string(), "a.txt".to_string()],
                vec!["b.txt".to_string()],
            ]);
            let check = |linux: &str| check(&inst, linux);
            let wsl: Option<(&str, &dyn Fn(&str) -> Result<(), F>)> =
                Some((inst.distro.as_str(), &check));
            let folder = unc(&format!("{root}/{from}"));
            let stop = AtomicBool::new(false);
            let mut save = Save::open_for(&folder, place, &repository, wsl, &stop).expect("ready");
            // A move inside the distro fails the relative open of the write with STATUS_OBJECT_PATH_NOT_FOUND (research R8).
            std::fs::rename(&folder, unc(&format!("{root}/{to}"))).expect("move over the share");
            let written = save.write(0, b"a", true);
            let removed = save.remove();
            drop(save);
            let left = shell("find \"$1/$2\" -mindepth 1 -printf '%P\n'", &[&root, to])
                .map(|out| String::from_utf8_lossy(&out).into_owned());
            (written, removed, left)
        };
        let moved = move_to("moving", "lw/moved");
        let left_out = move_to("leaving", "other/left");
        let unpinned = Installation {
            realpath: None,
            ..inst.clone()
        };
        let sub = unc(&format!("{root}/lw/sub"));
        found.push((
            "unpinned".to_string(),
            open(&unpinned, &sub),
            Some(F::Unreadable),
        ));
        found.push(("unpinned windows".to_string(), open(&unpinned, &temp), None));
        // P11: a Windows directory symlink to the share root resolves to the share root. The link lives in a test-owned
        // folder, and its guard removes the link itself before the folder goes.
        let owned = crate::jobs::tests::Fixture::new();
        let link = owned.path("share");
        match std::os::windows::fs::symlink_dir(format!(r"{share}\"), &link) {
            Ok(()) => {
                let unlink = Undo(Some(|| std::fs::remove_dir(&link).is_ok()));
                let below = link.join(
                    format!("{root}/lw")
                        .trim_start_matches('/')
                        .replace('/', r"\"),
                );
                found.push((
                    "windows symlink".to_string(),
                    open(&inst, &below),
                    inside.clone(),
                ));
                assert!(unlink.done(), "remove the symlink");
            }
            Err(error) => {
                println!("OBSERVATION T070: windows symlink not created: {error}");
                skip("windows-symlink");
            }
        }
        // 001 contracts/operations.md:1663: a tmpfs below the worktree root is no match itself, and its parents compare.
        let mount = format!("{root}/lw/mnt");
        if as_root("/usr/bin/mount", &["-t", "tmpfs", "tmpfs", &mount]) {
            let unmount = Undo(Some(|| as_root("/usr/bin/umount", &[&mount])));
            found.push((
                "tmpfs".to_string(),
                open(&inst, &unc(&mount)),
                inside.clone(),
            ));
            assert!(unmount.done(), "umount");
        } else {
            skip("distro-root");
        }
        assert!(cleanup.done(), "cleanup");
        for (name, got, expected) in &found {
            println!("OBSERVATION T070: save-as {name} {got:?}");
            assert_eq!(got, expected, "{name}");
        }
        println!("OBSERVATION T093: save-as dedupe {dedupe:?} stopped {stopped:?}");
        assert_eq!(
            dedupe,
            (None, 3),
            "the chosen folder, d, and d/e run one check each"
        );
        assert_eq!(
            stopped,
            (Some(F::Unreadable), 2),
            "the stop fails the next open"
        );
        println!(
            "OBSERVATION T096: save-as staying {staying:?} moved {moved:?} outside {left_out:?}"
        );
        assert_eq!(
            staying,
            ([Ok(()), Ok(())], 2),
            "an existing share folder takes the write"
        );
        assert!(
            matches!(
                moved.0,
                Err(WriteEnd::Refused(F::InRepository | F::Unreadable))
            ),
            "the write refuses the moved folder"
        );
        assert_eq!(
            left_out,
            (
                Err(WriteEnd::Refused(F::Unreadable)),
                0,
                Some("sub\n".to_string())
            ),
            "a move outside the repository also fails closed"
        );
        assert_eq!(
            (moved.1, moved.2.as_deref()),
            (0, Some("sub\n")),
            "nothing is written"
        );
        let quiet: Vec<&(String, bool)> = symlinks
            .iter()
            .filter(|(name, _)| name == "rel" || name == "abs")
            .collect();
        assert_eq!(
            quiet,
            [&("rel".to_string(), true), &("abs".to_string(), true)],
            "no distro script for a distro symlink"
        );
    }

    /// Feature 005 contract Δ6 `content` through the real wrapper and Perl text: the reply bytes equal the bytes of the distro file.
    /// An empty file, all 256 byte values, and a file at the 1 MiB bound carry their bytes. One byte more gives `file-bytes` and no bytes.
    #[test]
    fn the_real_content_read_gives_the_bytes_of_the_distro_file() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8117-{:012x}", std::process::id());
        let host = reference.host();
        let root = format!("/tmp/arbareto-content-{}", std::process::id());
        let mut n = 0;
        let mut unit = || {
            n += 1;
            unit_name(&operation, n).expect("unit")
        };
        let shell = |unit: &str, script: &str, input: Vec<u8>| {
            let arguments = strings(&["-c", script, "sh", &root]);
            let command = wrapped(
                &inst,
                Mode::Read,
                unit,
                None,
                "/bin/sh",
                &arguments,
                &environment,
                Stdin::Bytes(input),
            );
            host.run(&command).expect("shell").exit_code
        };
        let full: Vec<u8> = (0..FACT_FILE_BYTES).map(|i| (i % 251) as u8).collect();
        let cases: Vec<(&str, Vec<u8>)> = vec![
            ("empty", Vec::new()),
            ("bytes", (0..=255u8).collect()),
            ("full", full.clone()),
            ("over", [full.as_slice(), b"x"].concat()),
        ];
        for (name, data) in &cases {
            let script = format!("mkdir -p -- \"$1\" && cat > \"$1/{name}\"");
            assert_eq!(shell(&unit(), &script, data.clone()), Some(0), "{name}");
        }
        let roots = [root.clone(), format!("{root}/.git"), format!("{root}/.git")];
        let read = FactRead {
            content: true,
            large: false,
            ..FactRead::default()
        };
        let mut found = Vec::new();
        for (name, _) in &cases {
            let list = entries(&[(0, &[*name][..])]);
            let command = file_facts_command(
                &inst,
                &unit(),
                true,
                read,
                &roots,
                &list,
                None,
                &environment,
            );
            let ended = host.run_until(&command, FACTS_OUTPUT_BYTES + 2, PROBE_DEADLINE);
            found.push(read_reply(ended.output, &list, true, read).remove(0));
        }
        assert_eq!(shell(&unit(), "rm -rf -- \"$1\"", Vec::new()), Some(0));
        for ((name, data), fact) in cases.iter().zip(&found) {
            if data.len() > FACT_FILE_BYTES {
                assert_eq!(
                    (&fact["bound"], content_of(fact).0),
                    (&json!("file-bytes"), None),
                    "{name}"
                );
            } else {
                let digest = crate::settings::hex(&crate::settings::sha256(data));
                assert_eq!(
                    content_of(fact),
                    (Some(data.clone()), json!(digest)),
                    "{name}"
                );
            }
        }
    }

    /// Feature 005 contract Δ6, Δ11: the shadow commands make a repository with a work tree in `<shadow>/s`, check out an
    /// index entry there, and never use the repository above the shadow folder.
    #[test]
    fn the_real_shadow_commands_init_a_work_tree_and_never_use_a_repository_above() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8008-{:012x}", std::process::id());
        let host = reference.host();
        let name = format!("arbareto-preview-real-{}", std::process::id());
        let root = format!("/tmp/{name}");
        let folder = format!("{root}/s");
        let n = std::cell::Cell::new(0);
        let unit = || {
            n.set(n.get() + 1);
            unit_name(&operation, n.get()).expect("unit")
        };
        let shell = |script: &str| {
            let arguments = strings(&["-c", script, "sh", &root, &inst.git]);
            let command = wrapped(
                &inst,
                Mode::Read,
                &unit(),
                None,
                "/bin/sh",
                &arguments,
                &environment,
                Stdin::Closed,
            );
            host.run(&command).expect("shell").exit_code
        };
        let git = |arguments: &[&str], input: &[u8]| {
            let stdin = if input.is_empty() {
                Stdin::Closed
            } else {
                Stdin::Bytes(input.to_vec())
            };
            let command = shadow_command(
                &inst,
                &unit(),
                &folder,
                "index",
                &strings(arguments),
                &environment,
                stdin,
            )
            .expect("shadow command");
            let out = host
                .run_until(&command, 4096, PROBE_DEADLINE)
                .output
                .expect("output");
            let stdout =
                started(&out.stdout).map(|bytes| String::from_utf8_lossy(bytes).into_owned());
            (out.exit_code, stdout.unwrap_or_default())
        };
        let scratch = |scratch: &Scratch| {
            let command = scratch_command(&inst, &unit(), scratch, &environment);
            let ended = host.run_until(&command, SCRATCH_OUTPUT_BYTES + 2, PROBE_DEADLINE);
            scratch_reply(ended.output, scratch)
        };
        assert_eq!(shell("rm -rf -- \"$1\""), Some(0));
        assert!(matches!(
            scratch(&Scratch::Create(name.clone())),
            ScratchResult::Created
        ));
        // `scratch create` makes `s` and `c`. An outer repository lies directly above them.
        let made = "test -d \"$1/s\" && test -d \"$1/c\" && \"$2\" init -q -- \"$1\"";
        assert_eq!(shell(made), Some(0));
        let outer_empty = "test -z \"$(find \"$1/.git/objects\" -type f)\"";
        let hash = [
            "--no-lazy-fetch",
            "hash-object",
            "-w",
            "--no-filters",
            "--stdin",
        ];
        assert_ne!(
            git(&hash, b"probe\n").0,
            Some(0),
            "no repository at <cwd>/.git before init"
        );
        assert_eq!(
            shell(outer_empty),
            Some(0),
            "no object above the shadow folder"
        );
        assert_eq!(
            git(&["--no-lazy-fetch", "init", "-q", "--template="], b"").0,
            Some(0)
        );
        let work_tree = "test \"$(\"$2\" --git-dir=\"$1/s/.git\" config --get core.bare)\" = false";
        assert_eq!(shell(work_tree), Some(0), "core.bare is false");
        let (exit, oid) = git(&hash, b"probe\n");
        assert_eq!(exit, Some(0));
        let entry = format!("100644 {}\tkeep.txt\0", oid.trim());
        let update = ["--no-lazy-fetch", "update-index", "-z", "--index-info"];
        assert_eq!(git(&update, entry.as_bytes()).0, Some(0));
        let checkout = [
            "--no-lazy-fetch",
            "-c",
            "core.autocrlf=false",
            "-c",
            "core.eol=lf",
            "checkout-index",
            "-a",
            "-f",
        ];
        assert_eq!(
            git(&checkout, b"").0,
            Some(0),
            "checkout-index has a work tree"
        );
        let checked = "test \"$(cat \"$1/s/keep.txt\")\" = probe";
        assert_eq!(shell(checked), Some(0), "the checked-out bytes");
        assert_eq!(
            shell(outer_empty),
            Some(0),
            "the outer repository stays empty"
        );
        assert!(matches!(
            scratch(&Scratch::Remove(name.clone())),
            ScratchResult::Removed
        ));
        assert_eq!(
            shell("test ! -e \"$1\""),
            Some(0),
            "scratch remove deletes the whole folder"
        );
    }

    /// T378: systemd 258 and later expand `${NAME}`, `$$`, and a whole `$NAME` argument of a `--scope` command, and drop an unset one.
    /// With `noexp`, the program gets each argument unchanged. Ubuntu-26.04 has systemd 259, and Ubuntu-24.04 has systemd 255.
    #[test]
    fn the_real_wrapper_passes_dollar_arguments_unchanged() {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8002-{:012x}", std::process::id());
        let dollars = ["a${HOME}", "b$$", "$HOME", "$ARBARETO_UNSET", "c$HOME"];
        let mut arguments = strings(&["-c", "printf '%s\\n' \"$#\" \"$@\"", "sh"]);
        arguments.extend(strings(&dollars));
        let command = wrapped(
            &inst,
            Mode::Read,
            &unit_name(&operation, 1).expect("unit"),
            None,
            "/bin/sh",
            &arguments,
            &environment,
            Stdin::Closed,
        );
        let out = reference.host().run(&command).expect("wrapper process");
        let text = String::from_utf8(out.stdout).expect("UTF-8");
        println!(
            "OBSERVATION T378: {} noexpand {}: {text:?}",
            reference.distro, inst.noexpand
        );
        assert_eq!(out.exit_code, Some(0));
        assert_eq!(
            text,
            format!("S{}\n{}\n", dollars.len(), dollars.join("\n"))
        );
    }

    /// T378: the bootstrap probe prints `verbatim 0` only when its scope with the wrapper flag rule got each argument unchanged.
    /// Only `verbatim 0` binds. Ubuntu-24.04 holds Git 2.43.0, so the Git floor refuses its probe.
    #[test]
    fn the_real_probe_proves_that_scope_arguments_arrive_unchanged() {
        let Some(reference) = reference() else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let out = reference
            .host()
            .run(&probe_command(&reference.distro, "/", &environment))
            .expect("probe ran");
        assert_eq!(out.exit_code, Some(0), "probe exit");
        let text = String::from_utf8(out.stdout.clone()).expect("UTF-8");
        if probe_fact(&text, "scope ") != Some("0") {
            skip("systemd-user-manager");
            return;
        }
        let verbatim = probe_fact(&text, "verbatim ");
        let admitted = probe_fact(&text, "version ")
            .and_then(admitted_version)
            .is_some();
        let binds = bind_probe(&reference.distro, GUID, &out.stdout, true).is_some();
        println!(
            "OBSERVATION T378: {} noexpand {:?}, verbatim {verbatim:?}, Git admitted {admitted}, binds {binds}",
            reference.distro,
            probe_fact(&text, "noexpand ")
        );
        assert_eq!(verbatim, Some("0"));
        assert_eq!(binds, admitted, "only the Git floor refuses this probe");
    }

    /// T116 B3-2, contract §11 "Process ownership": the real anchor text with a failing `systemctl`, and with a shell
    /// function in its place. The anchor calls `"$ctl"`, so a function of that name answers for `systemctl`.
    /// `/root` exists, and the test user cannot read `/root/cgroup.procs` (EACCES, or ENOENT as root).
    #[test]
    fn the_real_anchor_prints_an_unknown_count_for_a_failed_listing_or_an_unreadable_cgroup_procs()
    {
        let Some(reference) = reference() else {
            return;
        };
        let Some(inst) = probed(&reference) else {
            return;
        };
        let environment: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let operation = format!("0f0f0f0f-0000-4000-8006-{:012x}", std::process::id());
        let cases: [(&str, Option<&str>, Answer); 3] = [
            ("/usr/bin/false", None, (None, None)),
            (
                "stub",
                Some("stub() { echo /../../../root; }"),
                (None, None),
            ),
            (
                "stub",
                Some("stub() { echo /arbareto-absent-cgroup; }"),
                (Some(0), Some(0)),
            ),
        ];
        for (systemctl, stub, expected) in cases {
            let installation = Installation {
                systemctl: systemctl.to_string(),
                ..inst.clone()
            };
            let mut command =
                anchor_command(&installation, &operation, &environment).expect("anchor");
            if let Some(stub) = stub {
                let text = command
                    .arguments
                    .iter_mut()
                    .find(|argument| **argument == texts().anchor)
                    .expect("the anchor text");
                *text = format!("{stub}\n{text}");
            }
            let job = Job::create().expect("Job");
            let anchor =
                Anchor::start(&command, job.handle(), &reference.directory).expect("anchor");
            assert_eq!(anchor.exchange(), Some(expected), "{systemctl} {stub:?}");
            drop(job);
        }
    }
}
