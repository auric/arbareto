// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

use std::collections::{HashMap, HashSet};
use std::fs::{File, OpenOptions};
use std::hash::{BuildHasher, RandomState};
use std::io::{self, Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::macros::format_description;
use windows::Win32::Foundation::{
    CloseHandle, GENERIC_READ, GENERIC_WRITE, HANDLE, WAIT_ABANDONED, WAIT_ABANDONED_0,
    WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows::Win32::Security::Cryptography::{
    BCRYPT_SHA256_ALG_HANDLE, BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom, BCryptHash,
};
use windows::Win32::Storage::FileSystem::{
    DELETE, FILE_DISPOSITION_INFO, FILE_RENAME_INFO, FILE_SHARE_READ, FileDispositionInfo,
    FileRenameInfo, SetFileInformationByHandle,
};
use windows::Win32::System::SystemServices::MAXIMUM_WAIT_OBJECTS;
use windows::Win32::System::Threading::{
    CreateEventW, CreateMutexW, INFINITE, ReleaseMutex, SetEvent, WaitForMultipleObjects,
    WaitForSingleObject,
};
use windows::core::HSTRING;

use crate::bootstrap::{Identity, PhysicalIdentity};
use crate::fetch_yield;
use crate::file_facts::is_wsl_path;
use crate::process_requests::{Owned as OwnedHandle, VERSION_BYTES, is_identifier, path};
use crate::schema::mutation_reply::{StartedBusyReason, StartedFailureFailure};
use crate::schema::{self, reply};
use crate::wsl::WslIdentity;

// ---- Settings file (data-model §1) ----

/// The native settings. A missing or invalid entry is `None`, its documented default. This slice has no migration.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Settings {
    pub git: Option<SavedGit>,
    /// The last explicitly opened repository.
    pub last_repository: Option<PathBuf>,
    /// The window bounds in DIPs.
    pub window: Option<Bounds>,
    /// The approved Linux Git of each distro GUID, beside the Windows Git (contract §11 "Git per distro").
    pub wsl_gits: Vec<SavedWslGit>,
    /// Newest `openedAt` first, at most `RECENT_ENTRIES` (contract §3 "Recent repositories").
    pub recent: Vec<RecentEntry>,
    /// Feature 003 data-model §10.
    pub sync: SyncSettings,
    /// Feature 004 data-model §13.
    pub switch_choice: SwitchChoice,
    /// Feature 006 data-model §8.
    pub spelling: Spelling,
    /// Feature 018 data-model §2 `updateCheck`. The default is off.
    pub update_check: bool,
    /// Feature 018 data-model §2 `terminal`.
    pub terminal: TerminalChoice,
    /// Feature 018 data-model §2 `fonts`.
    pub fonts: Fonts,
    /// Feature 027 data-model §1.
    pub background_fetch: BackgroundFetch,
}

/// Feature 027 data-model §1 `backgroundFetchRemotes`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum BackgroundRemotes {
    #[default]
    Default,
    All,
}

impl BackgroundRemotes {
    pub fn text(self) -> &'static str {
        match self {
            BackgroundRemotes::Default => "default",
            BackgroundRemotes::All => "all",
        }
    }
}

/// Feature 027 data-model §1: the global background fetch setting. Never in Git configuration.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BackgroundFetch {
    pub enabled: bool,
    /// `BACKGROUND_MINUTES_MIN` to `BACKGROUND_MINUTES_MAX` (contract Δ7).
    pub minutes: u32,
    pub remotes: BackgroundRemotes,
}

/// Feature 027 contract Δ7, the values of `src/contracts/limits.ts`.
pub const BACKGROUND_MINUTES_MIN: u32 = 5;
pub const BACKGROUND_MINUTES_MAX: u32 = 1_440;
pub const BACKGROUND_MINUTES_DEFAULT: u32 = 15;
pub const BACKGROUND_YIELD_MS: u32 = 5_000;

impl Default for BackgroundFetch {
    fn default() -> BackgroundFetch {
        BackgroundFetch {
            enabled: false,
            minutes: BACKGROUND_MINUTES_DEFAULT,
            remotes: BackgroundRemotes::Default,
        }
    }
}

impl BackgroundFetch {
    /// Data-model §1: `minutes` outside the range gives `INVALID_REQUEST`.
    pub fn new(
        enabled: bool,
        minutes: u32,
        remotes: BackgroundRemotes,
    ) -> Result<BackgroundFetch, &'static str> {
        (BACKGROUND_MINUTES_MIN..=BACKGROUND_MINUTES_MAX)
            .contains(&minutes)
            .then_some(BackgroundFetch {
                enabled,
                minutes,
                remotes,
            })
            .ok_or("INVALID_REQUEST")
    }
}

/// Feature 004 data-model §13 `switchChoice`: the preselected switch choice. `discard` is no stored choice (spec FR-010).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SwitchChoice {
    #[default]
    Keep,
    Stash,
}

impl SwitchChoice {
    pub fn text(self) -> &'static str {
        match self {
            SwitchChoice::Keep => "keep",
            SwitchChoice::Stash => "stash",
        }
    }
}

/// Feature 018 data-model §2 `terminal`: the program of Open terminal. `src/contracts/tools.ts` `TERMINALS` holds the same names.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TerminalChoice {
    #[default]
    WindowsTerminal,
    Pwsh,
    WindowsPowerShell,
    GitBash,
}

impl TerminalChoice {
    const ALL: [TerminalChoice; 4] = [
        TerminalChoice::WindowsTerminal,
        TerminalChoice::Pwsh,
        TerminalChoice::WindowsPowerShell,
        TerminalChoice::GitBash,
    ];

    pub fn text(self) -> &'static str {
        match self {
            TerminalChoice::WindowsTerminal => "windowsTerminal",
            TerminalChoice::Pwsh => "pwsh",
            TerminalChoice::WindowsPowerShell => "windowsPowerShell",
            TerminalChoice::GitBash => "gitBash",
        }
    }

    pub fn parse(value: &Value) -> Option<TerminalChoice> {
        let text = value.as_str()?;
        TerminalChoice::ALL
            .into_iter()
            .find(|choice| choice.text() == text)
    }
}

/// Feature 018 spec FR-017: `src/contracts/font-name.ts` `FONT_SIZE_MIN` and `FONT_SIZE_MAX`.
const FONT_SIZES: std::ops::RangeInclusive<u8> = 10..=20;
/// Feature 018 spec FR-018: `src/contracts/font-name.ts` `FONT_NAME_CHARACTERS`. The count is in code points.
const FONT_NAME_CHARACTERS: usize = 64;

/// Feature 018 data-model §2 `fonts`. `None` is the density size, and the default code font list.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Fonts {
    pub ui_size: Option<u8>,
    pub code_size: Option<u8>,
    pub code_font: Option<String>,
}

/// Why `Fonts::parse` refuses a value (contract Δ3 `setFonts`).
#[derive(Debug, PartialEq, Eq)]
pub enum FontRefusal {
    Form,
    Character(char),
    Length,
    Space,
}

impl Fonts {
    pub fn parse(value: &Value) -> Result<Fonts, FontRefusal> {
        if !has_keys(value, &["uiSize", "codeSize", "codeFont"]) {
            return Err(FontRefusal::Form);
        }
        Ok(Fonts {
            ui_size: font_size(&value["uiSize"])?,
            code_size: font_size(&value["codeSize"])?,
            code_font: font_name(&value["codeFont"])?,
        })
    }

    pub fn to_json(&self) -> Value {
        json!({ "uiSize": self.ui_size, "codeSize": self.code_size, "codeFont": self.code_font })
    }
}

fn font_size(value: &Value) -> Result<Option<u8>, FontRefusal> {
    if value.is_null() {
        return Ok(None);
    }
    value
        .as_u64()
        .and_then(|size| u8::try_from(size).ok())
        .filter(|size| FONT_SIZES.contains(size))
        .map(Some)
        .ok_or(FontRefusal::Form)
}

/// Spec FR-018. `fontNameRefusal` in `src/contracts/font-name.ts` applies the same checks in the same order.
fn font_name(value: &Value) -> Result<Option<String>, FontRefusal> {
    if value.is_null() {
        return Ok(None);
    }
    let name = value.as_str().ok_or(FontRefusal::Form)?;
    let forbidden =
        |c: &char| c.is_control() || matches!(c, '"' | '\\' | ';' | '{' | '}' | '<' | '>');
    if let Some(character) = name.chars().find(forbidden) {
        return Err(FontRefusal::Character(character));
    }
    if !(1..=FONT_NAME_CHARACTERS).contains(&name.chars().count()) {
        return Err(FontRefusal::Length);
    }
    if name.starts_with(' ') || name.ends_with(' ') {
        return Err(FontRefusal::Space);
    }
    Ok(Some(name.to_string()))
}

// ---- Feature 006 language selection and catalog (data-model §1, §2, §8) ----

/// Feature 006 data-model §1: the ID of the `bundled` record.
pub const BUNDLED: &str = "en";
/// Feature 006 data-model §2: `src/contracts/dictionaries.ts` `LANGUAGE_ID_BYTES`.
const LANGUAGE_ID_BYTES: usize = 32;
/// Feature 006 contract Δ5: `src/contracts/limits.ts` `DICTIONARY_LANGUAGE_BYTES`.
pub(crate) const DICTIONARY_LANGUAGE_BYTES: u64 = 12_582_912;
/// Feature 006 contract Δ5: `src/contracts/limits.ts` `DICTIONARY_CATALOG_ENTRIES`.
const DICTIONARY_CATALOG_ENTRIES: usize = 92;
/// Feature 006 data-model §2 `script`: `src/contracts/dictionaries.ts` `DICTIONARY_SCRIPTS`. `bundled` holds `Latin`.
const DICTIONARY_SCRIPTS: [&str; 33] = [
    "Latin",
    "Cyrillic",
    "Greek",
    "Armenian",
    "Hebrew",
    "Arabic",
    "Syriac",
    "Thaana",
    "Georgian",
    "Ethiopic",
    "Cherokee",
    "Canadian_Aboriginal",
    "Mongolian",
    "Tifinagh",
    "Devanagari",
    "Bengali",
    "Gurmukhi",
    "Gujarati",
    "Oriya",
    "Tamil",
    "Telugu",
    "Kannada",
    "Malayalam",
    "Sinhala",
    "Thai",
    "Lao",
    "Tibetan",
    "Myanmar",
    "Khmer",
    "Hangul",
    "Han",
    "Hiragana",
    "Katakana",
];
/// Feature 006 data-model §2: the `licences` forms.
const LICENCE_FORMS: [&[&str]; 4] = [
    &["license"],
    &["licence"],
    &["license", "licence"],
    &["readme.md"],
];

/// Feature 006 data-model §8 `spelling`. The default is also the value of a read failure.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Spelling {
    pub enabled: bool,
    /// 0 to `SPELLING_LANGUAGES` unique IDs in the user's order.
    pub languages: Vec<String>,
}

impl Default for Spelling {
    fn default() -> Spelling {
        Spelling {
            enabled: true,
            languages: vec![BUNDLED.to_string()],
        }
    }
}

impl Spelling {
    /// The data-model §8 form: `enabled`, and at most `SPELLING_LANGUAGES` unique strings. The caller checks the IDs.
    pub fn parse(value: &Value) -> Option<Spelling> {
        let fields = value.as_object().filter(|fields| fields.len() == 2)?;
        let enabled = fields.get("enabled")?.as_bool()?;
        let languages = fields
            .get("languages")?
            .as_array()?
            .iter()
            .map(|id| id.as_str().map(str::to_string))
            .collect::<Option<Vec<String>>>()?;
        let unique = languages
            .iter()
            .enumerate()
            .all(|(at, id)| !languages[..at].contains(id));
        (languages.len() <= schema::SPELLING_LANGUAGES && unique)
            .then_some(Spelling { enabled, languages })
    }

    pub fn to_json(&self) -> Value {
        json!({ "enabled": self.enabled, "languages": self.languages })
    }
}

/// Feature 006 data-model §8: `en` or an ID of the embedded catalog.
pub fn is_spelling_language(id: &str) -> bool {
    id == BUNDLED || catalog().entry(id).is_some()
}

/// Feature 006 data-model §2: the catalog fields that the shell reads.
#[derive(Debug, PartialEq, Eq)]
pub struct Dictionary {
    pub id: String,
    /// The English name, 1 to 64 code points.
    pub name: String,
    /// The URL of `licences[0]` (plan.md D12).
    pub licence_url: String,
}

/// Feature 006 data-model §1: the `bundled` record and the entries in their file order.
#[derive(Debug, PartialEq, Eq)]
pub struct Catalog {
    pub bundled: Dictionary,
    pub entries: Vec<Dictionary>,
}

impl Catalog {
    /// The entry of a catalog ID. `en` has no entry.
    pub fn entry(&self, id: &str) -> Option<&Dictionary> {
        self.entries.iter().find(|entry| entry.id == id)
    }
}

/// Feature 006 contract Δ1: the embedded `src/contracts/dictionaries.json`. A file outside its rules stops the shell start.
pub fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        parse_catalog(include_str!("../../src/contracts/dictionaries.json"))
            .expect("dictionaries.json follows the Catalog rules of data-model §1 and §2")
    })
}

/// The `Catalog` schema of `src/contracts/dictionaries.ts`. `None` when any rule fails.
fn parse_catalog(text: &str) -> Option<Catalog> {
    let file: Value = serde_json::from_str(text).ok()?;
    let source = &file["source"];
    let commit = source["commit"]
        .as_str()
        .filter(|commit| is_hex(commit, 40))?;
    let prefix =
        format!("https://raw.githubusercontent.com/wooorm/dictionaries/{commit}/dictionaries/");
    let package = &file["bundled"]["package"];
    let fits = has_keys(&file, &["version", "source", "bundled", "entries"])
        && file["version"] == 1
        && has_keys(source, &["repository", "commit", "urlPrefix"])
        && source["repository"] == "wooorm/dictionaries"
        && source["urlPrefix"] == prefix.as_str()
        && file["bundled"]["id"] == BUNDLED
        && has_keys(package, &["name", "version"])
        && package["name"] == "dictionary-en"
        && package["version"].is_string();
    if !fits {
        return None;
    }
    let bundled = dictionary(&file["bundled"], &prefix, commit, true)?;
    let entries = file["entries"]
        .as_array()?
        .iter()
        .map(|entry| dictionary(entry, &prefix, commit, false))
        .collect::<Option<Vec<Dictionary>>>()?;
    let mut ids: Vec<&str> = entries.iter().map(|entry| entry.id.as_str()).collect();
    ids.push(BUNDLED);
    ids.sort_unstable();
    let unique = ids.windows(2).all(|pair| pair[0] != pair[1]);
    let ordered = entries
        .windows(2)
        .all(|pair| name_order(&pair[0].name, &pair[1].name).is_le());
    (unique && ordered && entries.len() <= DICTIONARY_CATALOG_ENTRIES)
        .then_some(Catalog { bundled, entries })
}

/// One data-model §2 entry. The `bundled` record also holds `package`.
fn dictionary(entry: &Value, prefix: &str, commit: &str, bundled: bool) -> Option<Dictionary> {
    let mut fields = vec![
        "id", "name", "license", "script", "commit", "files", "licences",
    ];
    if bundled {
        fields.push("package");
    }
    let script = entry["script"].as_str()?;
    let id = entry["id"].as_str().filter(|id| is_language_id(id))?;
    let name = entry["name"]
        .as_str()
        .filter(|name| (1..=64).contains(&name.chars().count()))?;
    let licences = entry["licences"]
        .as_array()?
        .iter()
        .map(Value::as_str)
        .collect::<Option<Vec<&str>>>()?;
    let mut names = Vec::new();
    let mut total = 0;
    for file in entry["files"].as_array()? {
        let file_name = file["name"].as_str()?;
        let size = file["size"]
            .as_u64()
            .filter(|size| (1..=DICTIONARY_LANGUAGE_BYTES).contains(size))?;
        let fits = has_keys(file, &["name", "url", "size", "sha256"])
            && file["url"] == format!("{prefix}{id}/{file_name}").as_str()
            && file["sha256"].as_str().is_some_and(|sha| is_hex(sha, 64));
        if !fits {
            return None;
        }
        names.push(file_name);
        total += size;
    }
    let order: Vec<&str> = ["index.aff", "index.dic"]
        .into_iter()
        .chain(licences.iter().copied())
        .collect();
    let fits = has_keys(entry, &fields)
        && DICTIONARY_SCRIPTS.contains(&script)
        && (!bundled || script == "Latin")
        && entry["license"]
            .as_str()
            .is_some_and(|license| (1..=128).contains(&license.len()))
        && entry["commit"] == commit
        && LICENCE_FORMS.contains(&licences.as_slice())
        && names == order
        && total <= DICTIONARY_LANGUAGE_BYTES;
    fits.then(|| Dictionary {
        id: id.to_string(),
        name: name.to_string(),
        licence_url: format!("{prefix}{id}/{}", licences[0]),
    })
}

/// True for an object with exactly these keys.
pub(crate) fn has_keys(value: &Value, names: &[&str]) -> bool {
    value.as_object().is_some_and(|fields| {
        fields.len() == names.len() && names.iter().all(|name| fields.contains_key(*name))
    })
}

/// Data-model §2 `id`: `^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$`, at most 32 bytes.
pub(crate) fn is_language_id(id: &str) -> bool {
    let mut parts = id.split('-');
    let first = parts.next().unwrap_or_default();
    id.len() <= LANGUAGE_ID_BYTES
        && (2..=3).contains(&first.len())
        && first.bytes().all(|b| b.is_ascii_lowercase())
        && parts.all(|part| {
            (2..=8).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_alphanumeric())
        })
}

/// The 005 `compareNames` order over UTF-8 bytes: the bytes with A to Z folded to a to z, then the raw bytes.
fn name_order(a: &str, b: &str) -> std::cmp::Ordering {
    let folded = |text: &str| -> Vec<u8> { text.bytes().map(|b| b.to_ascii_lowercase()).collect() };
    folded(a)
        .cmp(&folded(b))
        .then_with(|| a.as_bytes().cmp(b.as_bytes()))
}

// ---- Feature 003 shell settings (data-model §10) ----

/// Contract Δ5: at most 256 key file entries.
pub const KEY_FILE_ENTRIES: usize = 256;

/// Data-model §10 `defaultPullAction`. The first value is the default.
pub const PULL_ACTIONS: [&str; 5] = ["pull", "pull-merge", "pull-rebase", "fetch", "fetch-all"];

/// Data-model §10 `sshClient`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SshClient {
    #[default]
    Git,
    Plink,
}

/// One saved PuTTY key file of a worktree and a remote (O-8). The shell never reads the key content.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeyFile {
    pub worktree_key: String,
    pub remote: String,
    pub path: PathBuf,
}

/// Data-model §10. It holds no passphrase, no credential, and no key content.
/// FR-033: `ssh_client` is `Plink` only with a `plink_path`.
#[derive(Clone, Debug, PartialEq)]
pub struct SyncSettings {
    pub ssh_client: SshClient,
    /// One value of `PULL_ACTIONS`.
    pub default_pull_action: &'static str,
    pub plink_path: Option<PathBuf>,
    /// At most `KEY_FILE_ENTRIES`, one for each worktree key and remote.
    pub remote_key_files: Vec<KeyFile>,
    pub default_clone_folder: Option<PathBuf>,
    pub last_clone_parent: Option<PathBuf>,
}

impl Default for SyncSettings {
    fn default() -> SyncSettings {
        SyncSettings {
            ssh_client: SshClient::Git,
            default_pull_action: PULL_ACTIONS[0],
            plink_path: None,
            remote_key_files: Vec::new(),
            default_clone_folder: None,
            last_clone_parent: None,
        }
    }
}

/// Replaces the entry of the same worktree key and remote. A new entry above `KEY_FILE_ENTRIES` gives false.
pub fn set_key_file(sync: &mut SyncSettings, file: KeyFile) -> bool {
    let files = &mut sync.remote_key_files;
    match files
        .iter()
        .position(|saved| saved.worktree_key == file.worktree_key && saved.remote == file.remote)
    {
        Some(at) => files[at] = file,
        None if files.len() < KEY_FILE_ENTRIES => files.push(file),
        None => return false,
    }
    true
}

/// Feature 022 contract Δ5 `keyFiles`: moves (`to` set) or deletes (`to` none) the entries of `remote` for each listed worktree key.
/// A moved entry replaces the entry of its key and `to`, so the count never grows. Gives the number of moved or deleted entries.
pub fn move_key_files(
    sync: &mut SyncSettings,
    worktree_keys: &[&str],
    remote: &str,
    to: Option<&str>,
) -> usize {
    let hit = |file: &KeyFile| {
        file.remote == remote && worktree_keys.contains(&file.worktree_key.as_str())
    };
    let moved: Vec<String> = sync
        .remote_key_files
        .iter()
        .filter(|file| hit(file))
        .map(|file| file.worktree_key.clone())
        .collect();
    sync.remote_key_files.retain_mut(|file| {
        if hit(file) {
            let Some(to) = to else { return false };
            file.remote = to.to_string();
            return true;
        }
        !(to == Some(file.remote.as_str()) && moved.contains(&file.worktree_key))
    });
    moved.len()
}

/// Feature 022 contract Δ5 `keyFiles`: writes a changed copy first, so a failed write keeps every entry. `None`: the write failed.
pub fn save_key_files(
    path: &Path,
    settings: &mut Settings,
    worktree_keys: &[&str],
    remote: &str,
    to: Option<&str>,
) -> Option<usize> {
    save_key_files_with(path, settings, worktree_keys, remote, to, None)
}

fn save_key_files_with(
    path: &Path,
    settings: &mut Settings,
    worktree_keys: &[&str],
    remote: &str,
    to: Option<&str>,
    fault: Fault,
) -> Option<usize> {
    let mut next = settings.clone();
    let count = move_key_files(&mut next.sync, worktree_keys, remote, to);
    save_with(path, &next, fault).ok()?;
    *settings = next;
    Some(count)
}

/// The saved key file of a worktree key and a remote.
pub fn key_file<'a>(sync: &'a SyncSettings, worktree_key: &str, remote: &str) -> Option<&'a Path> {
    sync.remote_key_files
        .iter()
        .find(|saved| saved.worktree_key == worktree_key && saved.remote == remote)
        .map(|saved| saved.path.as_path())
}

/// A remote name of the contract `RemoteName` rule: not empty and without NUL.
fn is_remote(text: &str) -> bool {
    !text.is_empty() && !text.contains('\0')
}

/// More than `KEY_FILE_ENTRIES` entries give none (contract Δ5). An invalid or repeated entry is dropped.
fn key_files(value: &Value) -> Vec<KeyFile> {
    let entries = value.as_array().map(Vec::as_slice).unwrap_or_default();
    if entries.len() > KEY_FILE_ENTRIES {
        return Vec::new();
    }
    let mut files: Vec<KeyFile> = Vec::new();
    for entry in entries {
        let (Some(worktree_key), Some(remote), Some(path)) = (
            entry["worktreeKey"].as_str().filter(|key| is_hex(key, 64)),
            entry["remote"].as_str().filter(|remote| is_remote(remote)),
            entry.get("path").and_then(channel_path),
        ) else {
            continue;
        };
        if !files
            .iter()
            .any(|saved| saved.worktree_key == worktree_key && saved.remote == remote)
        {
            files.push(KeyFile {
                worktree_key: worktree_key.to_string(),
                remote: remote.to_string(),
                path,
            });
        }
    }
    files
}

/// The data-model §10 fields of the settings file. An invalid value gives its default.
fn sync_settings(file: &Map<String, Value>) -> SyncSettings {
    let plink_path = file.get("plinkPath").and_then(channel_path);
    let ssh_client = match file.get("sshClient").and_then(Value::as_str) {
        Some("plink") if plink_path.is_some() => SshClient::Plink,
        _ => SshClient::Git,
    };
    let stored = file.get("defaultPullAction").and_then(Value::as_str);
    SyncSettings {
        ssh_client,
        default_pull_action: PULL_ACTIONS
            .into_iter()
            .find(|action| Some(*action) == stored)
            .unwrap_or(PULL_ACTIONS[0]),
        plink_path,
        remote_key_files: file
            .get("remoteKeyFiles")
            .map(key_files)
            .unwrap_or_default(),
        default_clone_folder: file.get("defaultCloneFolder").and_then(channel_path),
        last_clone_parent: file.get("lastCloneParent").and_then(channel_path),
    }
}

/// Writes each data-model §10 value that differs from its default.
fn save_sync(file: &mut Map<String, Value>, sync: &SyncSettings) -> io::Result<()> {
    if sync.ssh_client == SshClient::Plink {
        file.insert("sshClient".to_string(), json!("plink"));
    }
    if sync.default_pull_action != PULL_ACTIONS[0] {
        file.insert(
            "defaultPullAction".to_string(),
            json!(sync.default_pull_action),
        );
    }
    for (key, path) in [
        ("plinkPath", &sync.plink_path),
        ("defaultCloneFolder", &sync.default_clone_folder),
        ("lastCloneParent", &sync.last_clone_parent),
    ] {
        if let Some(path) = path {
            file.insert(key.to_string(), json!(text(path)?));
        }
    }
    if !sync.remote_key_files.is_empty() {
        let files = sync
            .remote_key_files
            .iter()
            .map(|file| {
                Ok(json!({ "worktreeKey": file.worktree_key, "remote": file.remote, "path": text(&file.path)? }))
            })
            .collect::<io::Result<Vec<Value>>>()?;
        file.insert("remoteKeyFiles".to_string(), Value::Array(files));
    }
    Ok(())
}

/// One approved WSL Git. A later probe with another identity gives `GIT_CHANGED`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SavedWslGit {
    /// The registration key name, such as `{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}`.
    pub guid: String,
    pub distro: String,
    /// The absolute Linux path of the approved Git.
    pub git: String,
    pub version: String,
    /// `<file-system ID>:<inode>:<size>:<modification time>` of the Git file (contract §11 "Git per distro").
    pub identity: String,
}

/// Use this Git replaces the entry of the same distro GUID.
pub fn remember_wsl_git(settings: &mut Settings, git: SavedWslGit) {
    settings.wsl_gits.retain(|saved| saved.guid != git.guid);
    settings.wsl_gits.push(git);
}

#[cfg_attr(
    not(test),
    expect(dead_code, reason = "wslDistros reads the saved WSL Gits as a list")
)]
pub fn saved_wsl_git<'a>(settings: &'a Settings, guid: &str) -> Option<&'a SavedWslGit> {
    settings.wsl_gits.iter().find(|saved| saved.guid == guid)
}

// ---- Recent repositories (contract §3 "Recent repositories", data-model §2) ----

/// Contract §5 "Recent repositories".
pub const RECENT_ENTRIES: usize = 20;

/// One recent repository entry. The file never stores `entry_id`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecentEntry {
    pub entry_id: String,
    /// The `worktreeRoot` of the registration result. It is no identity.
    pub worktree_root: PathBuf,
    pub worktree_key: String,
    /// A contract UTC time from the shell clock.
    pub opened_at: String,
}

/// An opaque contract §2 identifier: 128 keyed SipHash bits of an issue count. `RandomState` takes its keys from the OS random source.
fn entry_id() -> String {
    static KEYS: OnceLock<RandomState> = OnceLock::new();
    static ISSUED: AtomicU64 = AtomicU64::new(0);
    let issued = ISSUED.fetch_add(1, Ordering::Relaxed);
    let keys = KEYS.get_or_init(RandomState::new);
    let mut bytes = [0u8; 16];
    bytes[..8].copy_from_slice(&keys.hash_one((issued, 0u8)).to_le_bytes());
    bytes[8..].copy_from_slice(&keys.hash_one((issued, 1u8)).to_le_bytes());
    uuid::Builder::from_random_bytes(bytes)
        .into_uuid()
        .hyphenated()
        .to_string()
}

/// Newest `openedAt` first. A repeated key keeps its newest entry. Above `RECENT_ENTRIES`, the oldest `openedAt` goes.
fn order_recent(entries: &mut Vec<RecentEntry>) {
    entries.sort_by(|a, b| utc_time(&b.opened_at).cmp(&utc_time(&a.opened_at)));
    let mut seen = HashSet::new();
    entries.retain(|entry| seen.insert(entry.worktree_key.clone()));
    entries.truncate(RECENT_ENTRIES);
}

/// Stores one successful registration. The entry of the same `worktree_key` goes first, so the path text is no identity.
pub fn remember_recent(
    settings: &mut Settings,
    worktree_root: PathBuf,
    worktree_key: String,
    opened_at: String,
) {
    settings
        .recent
        .retain(|entry| entry.worktree_key != worktree_key);
    settings.recent.push(RecentEntry {
        entry_id: entry_id(),
        worktree_root,
        worktree_key,
        opened_at,
    });
    order_recent(&mut settings.recent);
}

/// Removes the entry of `entry_id`. False for an unknown, removed, or replaced ID.
pub fn forget_recent(settings: &mut Settings, entry_id: &str) -> bool {
    let before = settings.recent.len();
    settings.recent.retain(|entry| entry.entry_id != entry_id);
    settings.recent.len() != before
}

/// The stored root of `entry_id`.
pub fn recent_root(settings: &Settings, entry_id: &str) -> Option<PathBuf> {
    settings
        .recent
        .iter()
        .find(|entry| entry.entry_id == entry_id)
        .map(|entry| entry.worktree_root.clone())
}

/// The `listRecentRepositories` result. It reads no folder and starts no process.
/// `current` is the `worktreeKey` of the open workspace. The path text is no identity.
pub fn recent_list(settings: &Settings, current: Option<&str>) -> Value {
    let entries: Vec<Value> = settings
        .recent
        .iter()
        .map(|entry| {
            json!({
                "entryId": entry.entry_id,
                "path": entry.worktree_root.to_string_lossy(),
                "location": location(&entry.worktree_root),
                "openedAt": entry.opened_at,
                "current": current == Some(entry.worktree_key.as_str()),
            })
        })
        .collect();
    json!({ "entries": entries })
}

/// Contract §11 "Route": the segment after the WSL prefix names the distro. The stored root holds the listed spelling.
fn location(path: &Path) -> Value {
    if is_wsl_path(path)
        && let Some(Component::Prefix(prefix)) = path.components().next()
        && let Prefix::UNC(_, distro) = prefix.kind()
    {
        return json!({ "kind": "wsl", "distro": distro.to_string_lossy() });
    }
    json!({ "kind": "native" })
}

fn recent_entries(value: &Value) -> Vec<RecentEntry> {
    let mut entries: Vec<RecentEntry> = value
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|entry| {
            Some(RecentEntry {
                worktree_root: channel_path(entry.get("worktreeRoot")?)?,
                worktree_key: entry["worktreeKey"]
                    .as_str()
                    .filter(|key| is_hex(key, 64))?
                    .to_string(),
                opened_at: entry["openedAt"]
                    .as_str()
                    .filter(|time| utc_time(time).is_some())?
                    .to_string(),
                entry_id: entry_id(),
            })
        })
        .collect();
    order_recent(&mut entries);
    entries
}

fn is_version(text: &str) -> bool {
    text.len() <= VERSION_BYTES && text.bytes().all(|b| (0x20..0x7f).contains(&b))
}

/// The registry form of a GUID: braces around 8, 4, 4, 4, and 12 hex digits.
fn is_guid(text: &str) -> bool {
    let Some(inner) = text.strip_prefix('{').and_then(|t| t.strip_suffix('}')) else {
        return false;
    };
    let groups: Vec<&str> = inner.split('-').collect();
    groups.len() == 5
        && groups.iter().zip([8, 4, 4, 4, 12]).all(|(group, length)| {
            group.len() == length && group.bytes().all(|b| b.is_ascii_hexdigit())
        })
}

fn is_git_identity(text: &str) -> bool {
    let parts: Vec<&str> = text.split(':').collect();
    let digits = |part: &str, hex: bool| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_digit() || (hex && matches!(b, b'a'..=b'f')))
    };
    parts.len() == 4 && digits(parts[0], true) && parts[1..].iter().all(|part| digits(part, false))
}

fn saved_wsl_gits(value: &Value) -> Vec<SavedWslGit> {
    let mut gits: Vec<SavedWslGit> = Vec::new();
    for entry in value.as_array().map(Vec::as_slice).unwrap_or_default() {
        let text = |key: &str| entry[key].as_str();
        let (Some(guid), Some(distro), Some(git), Some(version), Some(identity)) = (
            text("guid"),
            text("distro"),
            text("git"),
            text("version"),
            text("identity"),
        ) else {
            continue;
        };
        let valid = is_guid(guid)
            && !distro.is_empty()
            && !distro.chars().any(char::is_control)
            && git.starts_with('/')
            && !git.chars().any(char::is_control)
            && is_version(version)
            && is_git_identity(identity);
        if valid && !gits.iter().any(|saved| saved.guid == guid) {
            gits.push(SavedWslGit {
                guid: guid.to_string(),
                distro: distro.to_string(),
                git: git.to_string(),
                version: version.to_string(),
                identity: identity.to_string(),
            });
        }
    }
    gits
}

/// The selected Git. Unknown or invalid values give no saved Git.
#[derive(Clone, Debug, PartialEq)]
pub struct SavedGit {
    /// The absolute path that the user selected, such as the Git for Windows wrapper `cmd\git.exe`.
    pub selected_path: PathBuf,
    /// The absolute path of the file that runs: `git.exe` in the folder that `--exec-path` printed (contract §3 "Git proposal").
    pub executable_path: PathBuf,
    /// The approved parsed version text: printable ASCII, at most 64 bytes (contract §6 "Context rules").
    pub version: String,
    /// The SHA-256 of the executable: 64 lowercase hex digits.
    pub digest: String,
}

/// A rectangle in DIPs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// The native minimum window size (plan.md "Chosen layout, sizes, and DPI").
pub const MINIMUM_SIZE: (i32, i32) = (720, 480);

/// The size without stored bounds: the normal measurement workspace (plan.md "Chosen layout, sizes, and DPI").
pub const DEFAULT_SIZE: (i32, i32) = (1280, 800);

/// The work area cannot fit `MINIMUM_SIZE`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InsufficientWorkArea;

/// Reads the settings file. A missing, unreadable, or unparseable file gives `Settings::default()`.
pub fn load(path: &Path) -> Settings {
    let file = std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    let Some(Value::Object(file)) = file else {
        return Settings::default();
    };
    Settings {
        git: file.get("git").and_then(saved_git),
        last_repository: file.get("lastRepository").and_then(channel_path),
        window: file.get("window").and_then(bounds),
        wsl_gits: file.get("wslGits").map(saved_wsl_gits).unwrap_or_default(),
        recent: file
            .get("recentRepositories")
            .map(recent_entries)
            .unwrap_or_default(),
        sync: sync_settings(&file),
        switch_choice: match file.get("switchChoice").and_then(Value::as_str) {
            Some("stash") => SwitchChoice::Stash,
            _ => SwitchChoice::Keep,
        },
        // Feature 006 data-model §8: an ID that left the catalog drops at load.
        spelling: file
            .get("spelling")
            .and_then(Spelling::parse)
            .map(|mut spelling| {
                spelling.languages.retain(|id| is_spelling_language(id));
                spelling
            })
            .unwrap_or_default(),
        update_check: file.get("updateCheck").and_then(Value::as_bool) == Some(true),
        terminal: file
            .get("terminal")
            .and_then(TerminalChoice::parse)
            .unwrap_or_default(),
        fonts: file.get("fonts").map(stored_fonts).unwrap_or_default(),
        background_fetch: background_fetch(&file),
    }
}

/// Feature 018 data-model §2: each missing or invalid entry reads as its default.
fn stored_fonts(value: &Value) -> Fonts {
    Fonts {
        ui_size: font_size(&value["uiSize"]).unwrap_or_default(),
        code_size: font_size(&value["codeSize"]).unwrap_or_default(),
        code_font: font_name(&value["codeFont"]).unwrap_or_default(),
    }
}

/// Feature 027 data-model §1: each missing field or unknown value reads as its default.
fn background_fetch(file: &Map<String, Value>) -> BackgroundFetch {
    let default = BackgroundFetch::default();
    let minutes = file
        .get("backgroundFetchMinutes")
        .and_then(Value::as_u64)
        .and_then(|minutes| u32::try_from(minutes).ok())
        .and_then(|minutes| BackgroundFetch::new(false, minutes, default.remotes).ok())
        .map_or(default.minutes, |fetch| fetch.minutes);
    BackgroundFetch {
        enabled: file
            .get("backgroundFetch")
            .and_then(Value::as_bool)
            .unwrap_or(default.enabled),
        minutes,
        remotes: match file.get("backgroundFetchRemotes").and_then(Value::as_str) {
            Some("all") => BackgroundRemotes::All,
            _ => BackgroundRemotes::Default,
        },
    }
}

fn saved_git(value: &Value) -> Option<SavedGit> {
    let version = value["version"]
        .as_str()
        .filter(|version| is_version(version))?;
    let digest = value["digest"]
        .as_str()
        .filter(|digest| is_hex(digest, 64))?;
    let executable_path = channel_path(&value["executablePath"])?;
    // A file from before `selectedPath` existed holds only the resolved path.
    let selected_path = match value.get("selectedPath") {
        Some(selected) => channel_path(selected)?,
        None => executable_path.clone(),
    };
    Some(SavedGit {
        selected_path,
        executable_path,
        version: version.to_string(),
        digest: digest.to_string(),
    })
}

fn bounds(value: &Value) -> Option<Bounds> {
    let number = |key: &str| value[key].as_i64().and_then(|n| i32::try_from(n).ok());
    Some(Bounds {
        x: number("x")?,
        y: number("y")?,
        width: number("width")?,
        height: number("height")?,
    })
}

/// Replaces the whole file. A failed write leaves the previous file.
pub fn save(path: &Path, settings: &Settings) -> std::io::Result<()> {
    save_with(path, settings, None)
}

fn save_with(path: &Path, settings: &Settings, fault: Fault) -> io::Result<()> {
    let mut file = Map::new();
    if let Some(git) = &settings.git {
        file.insert(
            "git".to_string(),
            json!({
                "selectedPath": text(&git.selected_path)?,
                "executablePath": text(&git.executable_path)?,
                "version": git.version,
                "digest": git.digest,
            }),
        );
    }
    if let Some(repository) = &settings.last_repository {
        file.insert("lastRepository".to_string(), json!(text(repository)?));
    }
    if settings.switch_choice != SwitchChoice::Keep {
        file.insert(
            "switchChoice".to_string(),
            json!(settings.switch_choice.text()),
        );
    }
    if settings.spelling != Spelling::default() {
        file.insert("spelling".to_string(), settings.spelling.to_json());
    }
    if settings.update_check {
        file.insert("updateCheck".to_string(), json!(true));
    }
    if settings.terminal != TerminalChoice::default() {
        file.insert("terminal".to_string(), json!(settings.terminal.text()));
    }
    if settings.fonts != Fonts::default() {
        file.insert("fonts".to_string(), settings.fonts.to_json());
    }
    let (fetch, default) = (settings.background_fetch, BackgroundFetch::default());
    if fetch.enabled != default.enabled {
        file.insert("backgroundFetch".to_string(), json!(fetch.enabled));
    }
    if fetch.minutes != default.minutes {
        file.insert("backgroundFetchMinutes".to_string(), json!(fetch.minutes));
    }
    if fetch.remotes != default.remotes {
        file.insert(
            "backgroundFetchRemotes".to_string(),
            json!(fetch.remotes.text()),
        );
    }
    if let Some(window) = settings.window {
        file.insert(
            "window".to_string(),
            json!({ "x": window.x, "y": window.y, "width": window.width, "height": window.height }),
        );
    }
    if !settings.wsl_gits.is_empty() {
        let gits: Vec<Value> = settings
            .wsl_gits
            .iter()
            .map(|git| {
                json!({
                    "guid": git.guid,
                    "distro": git.distro,
                    "git": git.git,
                    "version": git.version,
                    "identity": git.identity,
                })
            })
            .collect();
        file.insert("wslGits".to_string(), Value::Array(gits));
    }
    if !settings.recent.is_empty() {
        let recent = settings
            .recent
            .iter()
            .map(|entry| {
                Ok(json!({
                    "worktreeRoot": text(&entry.worktree_root)?,
                    "worktreeKey": entry.worktree_key,
                    "openedAt": entry.opened_at,
                }))
            })
            .collect::<io::Result<Vec<Value>>>()?;
        file.insert("recentRepositories".to_string(), Value::Array(recent));
    }
    save_sync(&mut file, &settings.sync)?;
    write_file(
        path,
        Value::Object(file).to_string().as_bytes(),
        true,
        fault,
    )
    .map(drop)
}

/// Clamps the stored bounds, or `DEFAULT_SIZE` without them, into `work_area` (plan.md "Chosen layout, sizes, and DPI").
pub fn clamp(stored: Option<Bounds>, work_area: Bounds) -> Result<Bounds, InsufficientWorkArea> {
    let (minimum_width, minimum_height) = MINIMUM_SIZE;
    if work_area.width < minimum_width || work_area.height < minimum_height {
        return Err(InsufficientWorkArea);
    }
    let placed = match stored {
        Some(stored) => Bounds {
            width: stored.width.clamp(minimum_width, work_area.width),
            height: stored.height.clamp(minimum_height, work_area.height),
            ..stored
        },
        None => {
            let width = DEFAULT_SIZE.0.min(work_area.width);
            let height = DEFAULT_SIZE.1.min(work_area.height);
            Bounds {
                x: work_area.x + (work_area.width - width) / 2,
                y: work_area.y + (work_area.height - height) / 2,
                width,
                height,
            }
        }
    };
    Ok(Bounds {
        x: placed
            .x
            .clamp(work_area.x, work_area.x + work_area.width - placed.width),
        y: placed
            .y
            .clamp(work_area.y, work_area.y + work_area.height - placed.height),
        ..placed
    })
}

// ---- Injected write faults ----

/// The write step that an injected fault fails.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Write,
    Flush,
}

type Fault = Option<(Stage, i32)>;

fn inject(fault: Fault, stage: Stage) -> io::Result<()> {
    match fault {
        Some((at, os_error)) if at == stage => Err(io::Error::from_raw_os_error(os_error)),
        _ => Ok(()),
    }
}

// ---- File writes ----

/// Writes `bytes` to a new temporary file beside `target`, flushes it, and renames it to `target` through the same handle.
/// The returned handle shares only reading, so no other process can delete, rename, or write the file while it is open.
/// On failure, the temporary file goes and `target` stays unchanged.
fn write_file(target: &Path, bytes: &[u8], replace: bool, fault: Fault) -> io::Result<File> {
    // ponytail: a crash between create and rename leaves the `.tmp` file; no scan reads it.
    let temporary = target.with_file_name(format!("{}.tmp", random_id()?));
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .access_mode(GENERIC_READ.0 | GENERIC_WRITE.0 | DELETE.0)
        .share_mode(FILE_SHARE_READ.0)
        .open(&temporary)?;
    let written = inject(fault, Stage::Write)
        .and_then(|()| file.write_all(bytes))
        .and_then(|()| inject(fault, Stage::Flush))
        .and_then(|()| file.sync_all())
        .and_then(|()| rename(&file, target, replace));
    match written {
        Ok(()) => Ok(file),
        Err(error) => {
            let _ = delete(&file);
            Err(error)
        }
    }
}

/// Renames the open file. Its handle needs `DELETE` access.
fn rename(file: &File, target: &Path, replace: bool) -> io::Result<()> {
    let name: Vec<u16> = std::path::absolute(target)?
        .as_os_str()
        .encode_wide()
        .collect();
    let name_bytes = name.len() * size_of::<u16>();
    let size = size_of::<FILE_RENAME_INFO>() + name_bytes;
    // `u64` units give the structure its 8-byte alignment.
    let mut buffer = vec![0u64; size.div_ceil(size_of::<u64>())];
    let info = buffer.as_mut_ptr().cast::<FILE_RENAME_INFO>();
    // SAFETY: `buffer` is zeroed, aligned, and holds the structure and the name. The handle stays open for the call.
    unsafe {
        (*info).Anonymous.ReplaceIfExists = replace;
        (*info).FileNameLength = name_bytes as u32;
        std::ptr::copy_nonoverlapping(
            name.as_ptr(),
            (&raw mut (*info).FileName).cast::<u16>(),
            name.len(),
        );
        SetFileInformationByHandle(
            HANDLE(file.as_raw_handle()),
            FileRenameInfo,
            info.cast_const().cast(),
            (buffer.len() * size_of::<u64>()) as u32,
        )
    }
    .map_err(io::Error::other)
}

/// Marks the open file for deletion. The file goes when its last handle closes. The handle needs `DELETE` access.
fn delete(file: &File) -> io::Result<()> {
    let info = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: `info` is a live local of the passed size, and the handle stays open for the call.
    unsafe {
        SetFileInformationByHandle(
            HANDLE(file.as_raw_handle()),
            FileDispositionInfo,
            (&raw const info).cast(),
            size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    }
    .map_err(io::Error::other)
}

/// Opens an existing file without sharing, as contract §6 "Recovery markers" requires, and reads at most `limit` + 1 bytes.
fn open_exclusive(path: &Path, limit: usize) -> io::Result<(File, Vec<u8>)> {
    let file = OpenOptions::new()
        .read(true)
        .access_mode(GENERIC_READ.0 | DELETE.0)
        .share_mode(0)
        .open(path)?;
    let mut bytes = Vec::new();
    (&file).take(limit as u64 + 1).read_to_end(&mut bytes)?;
    Ok((file, bytes))
}

/// Reads at most `limit` + 1 bytes with full sharing.
fn read_bounded(path: &Path, limit: usize) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The `.json` files of `folder`. A missing folder has none.
fn json_files(folder: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let stem = name.strip_suffix(".json")?.to_string();
            Some((stem, entry.path()))
        })
        .collect()
}

/// The failure class of contract §6 "Channel frames".
fn failure_class(error: &io::Error) -> StartedFailureFailure {
    match error.kind() {
        io::ErrorKind::StorageFull => StartedFailureFailure::DiskFull,
        io::ErrorKind::PermissionDenied => StartedFailureFailure::AccessDenied,
        _ => StartedFailureFailure::Other,
    }
}

fn text(path: &Path) -> io::Result<&str> {
    path.to_str()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))
}

// ---- Shared value rules ----

pub(crate) fn is_hex(text: &str, digits: usize) -> bool {
    text.len() == digits
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A channel path (contract §6 "Channel frames"), with the rule of every path key in a channel frame.
fn channel_path(value: &Value) -> Option<PathBuf> {
    path(value).ok()
}

/// An identity reply (contract §6 "Process fields").
fn identity(value: &Value) -> Option<Identity> {
    let object = value.as_object().filter(|object| object.len() == 2)?;
    let serial = object
        .get("volumeSerial")?
        .as_str()
        .filter(|serial| is_hex(serial, 16))?;
    let id = object.get("fileId")?.as_str().filter(|id| is_hex(id, 32))?;
    let mut file_id = [0; 16];
    for (i, byte) in file_id.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&id[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(Identity {
        volume_serial: u64::from_str_radix(serial, 16).ok()?,
        file_id,
    })
}

/// A Windows or a WSL identity reply (gaps.md W2).
fn physical_identity(value: &Value) -> Option<PhysicalIdentity> {
    identity(value)
        .map(PhysicalIdentity::Windows)
        .or_else(|| WslIdentity::parse(value).map(PhysicalIdentity::Wsl))
}

/// Reads the identity of a frame path. The product reads a WSL path through the identity probe of its registered repository.
pub type IdentityReader<'a> = &'a dyn Fn(&Path) -> Option<PhysicalIdentity>;

/// A UTC time in RFC 3339 form, as `src/contracts/channel.ts` `UtcTime` checks it. Returns the sort key.
pub(crate) fn utc_time(text: &str) -> Option<(&str, u32)> {
    let b = text.as_bytes();
    if b.len() < 20
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let number = |at: usize, digits: usize| -> Option<u32> {
        let part = &b[at..at + digits];
        part.iter()
            .all(u8::is_ascii_digit)
            .then(|| part.iter().fold(0, |n, d| n * 10 + u32::from(d - b'0')))
    };
    let (year, month, day) = (number(0, 4)?, number(5, 2)?, number(8, 2)?);
    let (hour, minute, second) = (number(11, 2)?, number(14, 2)?, number(17, 2)?);
    let nanos = match text[19..].strip_suffix('Z')? {
        "" => 0,
        fraction => {
            let digits = fraction.strip_prefix('.')?;
            if digits.is_empty() || !digits.bytes().all(|d| d.is_ascii_digit()) {
                return None;
            }
            let kept = &digits[..digits.len().min(9)];
            kept.parse::<u32>().ok()? * 10u32.pow(9 - kept.len() as u32)
        }
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    // `Date.UTC` maps the years 0 to 99 to 1900 to 1999, so the service refuses them. RFC 3339 §5.6 permits the leap second 60.
    let valid = year >= 100
        && (1..=12).contains(&month)
        && (1..=days[month as usize - 1]).contains(&day)
        && hour < 24
        && minute < 60
        && second <= 60;
    valid.then_some((&text[..19], nanos))
}

/// The current UTC time in RFC 3339 form with nanoseconds.
pub(crate) fn utc_now() -> io::Result<String> {
    utc_from(SystemTime::now())
}

/// `OffsetDateTime::now_utc()` panics outside the `time` year range. `from_unix_timestamp_nanos` returns an error.
fn utc_from(clock: SystemTime) -> io::Result<String> {
    let nanos = match clock.duration_since(UNIX_EPOCH) {
        Ok(after) => after.as_nanos() as i128,
        Err(before) => -(before.duration().as_nanos() as i128),
    };
    let invalid = |error| io::Error::new(io::ErrorKind::InvalidData, error);
    OffsetDateTime::from_unix_timestamp_nanos(nanos)
        .map_err(|error| invalid(time::Error::from(error)))?
        .format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:9]Z"
        ))
        .map_err(|error| invalid(time::Error::from(error)))
}

/// The SHA-256 of `bytes` through Windows CNG.
pub(crate) fn sha256(bytes: &[u8]) -> [u8; 32] {
    let mut digest = [0; 32];
    // SAFETY: the pseudo handle needs no open or close, and both slices are live.
    let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, bytes, &mut digest) };
    // The SHA-256 pseudo handle exists from Windows 10, and the output has the SHA-256 size, so no failure applies.
    assert!(status.is_ok(), "BCryptHash SHA-256: {status:?}");
    digest
}

/// A random UUID-shaped version 4 identifier from the system RNG.
pub(crate) fn random_id() -> io::Result<String> {
    let mut bytes = [0u8; 16];
    // SAFETY: `bytes` is a live local.
    let status = unsafe { BCryptGenRandom(None, &mut bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
    if status.is_err() {
        return Err(io::Error::other(format!("BCryptGenRandom: {status:?}")));
    }
    Ok(uuid::Builder::from_random_bytes(bytes)
        .into_uuid()
        .hyphenated()
        .to_string())
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

// ---- Recovery markers (contract §6 "Recovery markers") ----

/// At most 4 KiB per marker file (contract §5).
pub const MARKER_BYTES: usize = 4096;
/// At most 64 markers per handshake (contract §5).
pub const MARKER_LIMIT: usize = 64;

/// The marker kinds of contract §6, as `src/contracts/operations.ts` `MutationKind` lists them.
/// Feature 004 contract Δ6: a `runWorkbench` marker has kind `workbench`, so the kinds are no longer the `MUTATIONS` names.
pub(crate) const MUTATIONS: [&str; 7] = [
    "applyHunk",
    "applyFile",
    "commit",
    "updateSubmodules",
    "sync",
    "workbench",
    "applyFiles",
];

/// One recovery marker. Its file is `<markerId>.json` in the `recovery` folder and holds the handshake form.
#[derive(Clone, Debug, PartialEq)]
pub struct Marker {
    pub marker_id: String,
    /// One marker kind of `MUTATIONS`.
    pub kind: String,
    /// A UTC time in RFC 3339 form.
    pub started_at: String,
    pub worktree_root: PathBuf,
    pub common_directory: PathBuf,
    pub common_identity: PhysicalIdentity,
}

impl Marker {
    /// The handshake form: exactly `markerId`, `kind`, `startedAt`, `worktreeRoot`, `commonDirectory`, and `commonIdentity`.
    pub fn handshake(&self) -> Value {
        json!({
            "markerId": self.marker_id,
            "kind": self.kind,
            "startedAt": self.started_at,
            "worktreeRoot": self.worktree_root.to_string_lossy(),
            "commonDirectory": self.common_directory.to_string_lossy(),
            "commonIdentity": self.common_identity.reply(),
        })
    }

    /// The handshake form as `src/contracts/channel.ts` `Marker` checks it. Another value would fail the whole handshake.
    fn parse(value: &Value) -> Option<Marker> {
        let object = value.as_object().filter(|object| object.len() == 6)?;
        let field = |key: &str| object.get(key).and_then(Value::as_str);
        Some(Marker {
            marker_id: field("markerId")
                .filter(|id| is_identifier(id))?
                .to_string(),
            kind: field("kind")
                .filter(|kind| MUTATIONS.contains(kind))?
                .to_string(),
            started_at: field("startedAt")
                .filter(|time| utc_time(time).is_some())?
                .to_string(),
            worktree_root: channel_path(object.get("worktreeRoot")?)?,
            common_directory: channel_path(object.get("commonDirectory")?)?,
            common_identity: physical_identity(object.get("commonIdentity")?)?,
        })
    }
}

/// A marker file that the scan cannot load (contract §6 "Damaged markers").
#[derive(Clone, Debug, PartialEq)]
pub struct Damaged {
    /// Issued by the shell. The file name need not hold an ID.
    pub marker_id: String,
    pub file_name: String,
}

impl Damaged {
    /// The handshake form: exactly `markerId` and `fileName`.
    pub fn handshake(&self) -> Value {
        json!({ "markerId": self.marker_id, "fileName": self.file_name })
    }
}

/// The `started` mutation frame (contract §6 "Channel frames").
pub struct Started<'a> {
    pub operation_id: &'a str,
    pub kind: &'a str,
    pub worktree_root: &'a Path,
    pub common_directory: &'a Path,
    /// Feature 027 contract Δ4: a background fetch. Only it creates the yield event, and it never sets one.
    pub background: bool,
}

#[derive(Debug, PartialEq)]
pub enum StartedReply {
    /// `identity` is the common-directory identity that named the mutex.
    Marker {
        marker_id: String,
        identity: PhysicalIdentity,
    },
    /// Feature 027 contract Δ4: reason `yield` after a yield wait of `BACKGROUND_YIELD_MS`.
    Busy { reason: Option<StartedBusyReason> },
    /// `folder` is the `recovery` folder.
    Failure {
        failure: StartedFailureFailure,
        folder: PathBuf,
    },
}

impl StartedReply {
    pub fn reply(&self, call_id: &str) -> Value {
        match self {
            StartedReply::Marker { marker_id, .. } => reply::started_marker(call_id, marker_id),
            StartedReply::Busy { reason } => reply::started_busy(call_id, *reason),
            StartedReply::Failure { failure, folder } => {
                reply::started_failure(call_id, *failure, &folder.to_string_lossy())
            }
        }
    }
}

/// The markers of one handshake scan.
#[derive(Debug, PartialEq)]
pub struct Scan {
    pub markers: Vec<Marker>,
    /// The marker files above the 64-marker limit. A nonzero count is the limit result.
    pub unloaded: u32,
    /// At most 64, in file-name order.
    pub damaged: Vec<Damaged>,
}

/// The name `Local\Arbareto-mutation-<SHA-256 of the identity>` (contract §6 "Recovery markers").
pub fn mutex_name(identity: &PhysicalIdentity) -> String {
    format!("Local\\Arbareto-mutation-{}", mutex_suffix(identity))
}

/// Feature 027 contract Δ4: the yield event name takes this suffix of the mutex name.
fn mutex_suffix(identity: &PhysicalIdentity) -> String {
    hex(&sha256(identity.text().as_bytes()))
}

enum Taken {
    Yes,
    Busy,
    /// Feature 027 contract Δ4: the background fetch of another instance kept the mutex for the whole yield wait.
    YieldTimeout,
    Failed,
}

enum Command {
    Take {
        operation_id: String,
        name: String,
        /// Feature 027 contract Δ4: the name of the yield event.
        event: String,
        background: bool,
        reply: Sender<Taken>,
    },
    /// `None` releases every held mutex and fails every yield wait.
    Release {
        operation_id: Option<String>,
        done: Sender<()>,
    },
}

/// Feature 027 contract Δ4: gets the `operationId` of the background fetch whose yield event another instance set.
/// Each call runs on a new thread, so a blocked sink stops no take and no release.
pub type YieldSink = Box<dyn Fn(&str) + Send + Sync>;

/// A mutex that the mutex thread owns.
struct Held {
    name: String,
    mutex: HANDLE,
    /// Feature 027 contract Δ4: the yield event of a background fetch. It closes after the mutex release.
    event: Option<OwnedHandle>,
    /// True until the yield event fires once.
    watched: bool,
}

/// Feature 027 contract Δ4: a user take that set the yield event of another instance and now waits for the mutex.
struct Waiting {
    operation_id: String,
    name: String,
    mutex: HANDLE,
    until: Instant,
    reply: Sender<Taken>,
}

/// The state of the mutex thread.
struct Mutexes {
    held: HashMap<String, Held>,
    waiting: Vec<Waiting>,
    yielded: Arc<OnceLock<YieldSink>>,
    yield_wait: Duration,
}

impl Mutexes {
    fn command(&mut self, command: Command) {
        match command {
            Command::Take {
                operation_id,
                name,
                event,
                background,
                reply,
            } => self.take(
                operation_id,
                name,
                &event,
                background,
                reply,
                fetch_yield::set,
            ),
            Command::Release { operation_id, done } => {
                self.release(operation_id);
                let _ = done.send(());
            }
        }
    }

    /// One wait covers the wake event, each waiting mutex, and each watched yield event.
    fn room(&self) -> bool {
        let watched = self.held.values().filter(|held| held.watched).count();
        1 + self.waiting.len() + watched < MAXIMUM_WAIT_OBJECTS as usize
    }

    /// `set` is `fetch_yield::set`. Tests pass a wrapper.
    fn take(
        &mut self,
        operation_id: String,
        name: String,
        event: &str,
        background: bool,
        reply: Sender<Taken>,
        set: impl FnOnce(&str) -> bool,
    ) {
        // This thread owns a held mutex already, and a second wait would succeed at once.
        let held = self.held.contains_key(&operation_id)
            || self.held.values().any(|held| held.name == name)
            || self
                .waiting
                .iter()
                .any(|waiting| waiting.operation_id == operation_id || waiting.name == name);
        let taken = if held {
            Taken::Busy
        } else if background {
            // Contract Δ4: the event comes before the take. A failed take drops the event, so it closes.
            // A full wait set cannot watch the event. An event that exists already belongs to another instance.
            match self.room().then(|| fetch_yield::create(event)) {
                None | Some(Ok(None)) => Taken::Busy,
                Some(Err(())) => Taken::Failed,
                Some(Ok(Some(event))) => match take_mutex(&name) {
                    Ok(Some(mutex)) => {
                        self.hold(operation_id, name, mutex, Some(event));
                        Taken::Yes
                    }
                    Ok(None) => Taken::Busy,
                    Err(()) => Taken::Failed,
                },
            }
        } else {
            match open_mutex(&name) {
                Err(()) => Taken::Failed,
                Ok(mutex) => {
                    let mut taken = try_take(mutex);
                    if taken == Ok(false) && self.room() {
                        // Contract Δ4: only a background fetch keeps the event open.
                        if set(event) {
                            let until = Instant::now() + self.yield_wait;
                            self.waiting.push(Waiting {
                                operation_id,
                                name,
                                mutex,
                                until,
                                reply,
                            });
                            return;
                        }
                        // Contract Δ4: the holder releases the mutex before it closes the event, so the mutex can be free now.
                        taken = try_take(mutex);
                    }
                    match taken {
                        Ok(true) => {
                            self.hold(operation_id, name, mutex, None);
                            Taken::Yes
                        }
                        Ok(false) => {
                            close_handle(mutex);
                            Taken::Busy
                        }
                        Err(()) => {
                            close_handle(mutex);
                            Taken::Failed
                        }
                    }
                }
            }
        };
        let _ = reply.send(taken);
    }

    fn hold(
        &mut self,
        operation_id: String,
        name: String,
        mutex: HANDLE,
        event: Option<OwnedHandle>,
    ) {
        let watched = event.is_some();
        let held = Held {
            name,
            mutex,
            event,
            watched,
        };
        self.held.insert(operation_id, held);
    }

    fn release(&mut self, operation_id: Option<String>) {
        let released: Vec<String> = match operation_id {
            Some(operation_id) => vec![operation_id],
            None => {
                self.fail_waiting();
                self.held.keys().cloned().collect()
            }
        };
        for operation_id in released {
            if let Some(held) = self.held.remove(&operation_id) {
                // Contract Δ4: the mutex release comes before the event close.
                release_mutex(held.mutex);
                drop(held.event);
            }
        }
    }

    fn fail_waiting(&mut self) {
        for waiting in self.waiting.drain(..) {
            close_handle(waiting.mutex);
            let _ = waiting.reply.send(Taken::Failed);
        }
    }

    /// One wait for the wake event, a waiting mutex, a watched yield event, or the end of the next yield wait.
    /// False when the wait fails.
    fn wait(&mut self, wake: HANDLE) -> bool {
        let now = Instant::now();
        let (expired, waiting) = std::mem::take(&mut self.waiting)
            .into_iter()
            .partition(|waiting| waiting.until <= now);
        self.waiting = waiting;
        for waiting in expired {
            close_handle(waiting.mutex);
            let _ = waiting.reply.send(Taken::YieldTimeout);
        }
        let watched: Vec<(String, HANDLE)> = self
            .held
            .iter()
            .filter(|(_, held)| held.watched)
            .filter_map(|(id, held)| held.event.as_ref().map(|event| (id.clone(), event.0)))
            .collect();
        let mut handles = vec![wake];
        handles.extend(self.waiting.iter().map(|waiting| waiting.mutex));
        handles.extend(watched.iter().map(|(_, event)| *event));
        // Each `until` lies after `now`, so the rounded-up time-out is at least 1 ms. Only the expiry above replies `YieldTimeout`.
        let timeout = self
            .waiting
            .iter()
            .map(|waiting| waiting.until)
            .min()
            .map_or(INFINITE, |until| {
                let left = until
                    .saturating_duration_since(now)
                    .as_micros()
                    .div_ceil(1_000);
                u32::try_from(left).unwrap_or(INFINITE - 1)
            });
        // SAFETY: each handle stays open until the wait returns, and no handle repeats.
        let woke = unsafe { WaitForMultipleObjects(&handles, false, timeout) };
        let count = handles.len() as u32;
        // Only a mutex gives `WAIT_ABANDONED_0 + n`, and an abandoned mutex counts as taken.
        let index = [WAIT_OBJECT_0, WAIT_ABANDONED_0]
            .into_iter()
            .find_map(|base| woke.0.checked_sub(base.0).filter(|n| *n < count));
        match index.map(|n| n as usize) {
            Some(0) => {}
            Some(n) if n <= self.waiting.len() => {
                let waiting = self.waiting.remove(n - 1);
                self.hold(waiting.operation_id, waiting.name, waiting.mutex, None);
                let _ = waiting.reply.send(Taken::Yes);
            }
            Some(n) => {
                let operation_id = watched[n - 1 - self.waiting.len()].0.clone();
                // A manual-reset event stays set, so the wait drops it after one `yield`.
                if let Some(held) = self.held.get_mut(&operation_id) {
                    held.watched = false;
                }
                // The sink can block on a pipe write. A failed spawn loses the `yield`, and the asker gets reason `yield`.
                let yielded = Arc::clone(&self.yielded);
                let _ = std::thread::Builder::new().spawn(move || {
                    if let Some(yielded) = yielded.get() {
                        yielded(&operation_id);
                    }
                });
            }
            None => return woke == WAIT_TIMEOUT,
        }
        true
    }
}

/// A Windows mutex belongs to the thread that takes it, so this one thread takes and releases every mutex.
/// Feature 027 contract Δ4: its one wait also covers the yield waits and the yield events, so no command waits behind a yield.
fn mutex_thread(commands: Receiver<Command>, wake: Arc<OwnedHandle>, mut mutexes: Mutexes) {
    loop {
        let command = match commands.try_recv() {
            Ok(command) => command,
            Err(TryRecvError::Empty) => {
                if mutexes.wait(wake.0) {
                    continue;
                }
                // A failed wait takes nothing. The waits and the watches end, and the next command wakes the thread.
                mutexes.fail_waiting();
                mutexes
                    .held
                    .values_mut()
                    .for_each(|held| held.watched = false);
                match commands.recv() {
                    Ok(command) => command,
                    Err(_) => break,
                }
            }
            Err(TryRecvError::Disconnected) => break,
        };
        mutexes.command(command);
    }
    mutexes.release(None);
}

/// Takes the named mutex without waiting. `WAIT_ABANDONED` counts as taken. `Ok(None)` means that another owner holds it.
pub(crate) fn take_mutex(name: &str) -> Result<Option<HANDLE>, ()> {
    let handle = open_mutex(name)?;
    match try_take(handle) {
        Ok(true) => Ok(Some(handle)),
        taken => {
            close_handle(handle);
            taken.map(|_| None)
        }
    }
}

fn open_mutex(name: &str) -> Result<HANDLE, ()> {
    // SAFETY: the name is a live HSTRING for the call.
    unsafe { CreateMutexW(None, false, &HSTRING::from(name)) }.map_err(drop)
}

/// A wait without a time-out. `WAIT_ABANDONED` counts as taken. `Ok(false)` means that another owner holds the mutex.
fn try_take(handle: HANDLE) -> Result<bool, ()> {
    // SAFETY: `handle` is a live mutex handle.
    let wait = unsafe { WaitForSingleObject(handle, 0) };
    if wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED {
        Ok(true)
    } else if wait == WAIT_TIMEOUT {
        Ok(false)
    } else {
        Err(())
    }
}

fn close_handle(handle: HANDLE) {
    // SAFETY: the caller owns `handle`, and this thread does not own the mutex.
    let _ = unsafe { CloseHandle(handle) };
}

pub(crate) fn release_mutex(handle: HANDLE) {
    // SAFETY: this thread owns the mutex, and `handle` is live until the close.
    unsafe {
        let _ = ReleaseMutex(handle);
        let _ = CloseHandle(handle);
    }
}

/// A marker file that this shell owns. The open handle denies delete sharing (contract §6 "Recovery markers").
struct Owned {
    file: File,
    marker: Marker,
}

struct MarkerState {
    owned: HashMap<String, Owned>,
    /// Keyed by the shell-issued `markerId`. The open handle denies delete sharing, as for an owned marker.
    damaged: HashMap<String, (Damaged, File)>,
    fault: Fault,
}

/// The marker store of the `recovery` folder. One dedicated thread takes and releases every mutex.
pub struct Markers {
    folder: PathBuf,
    state: Mutex<MarkerState>,
    /// The count of service exits. A `started` of an older epoch takes no mutex. Its lock orders each take before or after a release of every mutex.
    epoch: Mutex<u64>,
    /// The command queue of the mutex thread and its wake event. Each queued command sets the event.
    mutexes: Option<(Sender<Command>, Arc<OwnedHandle>)>,
    yielded: Arc<OnceLock<YieldSink>>,
    thread: Option<JoinHandle<()>>,
}

impl Markers {
    /// Creates the folder when it is absent.
    pub fn open(folder: &Path) -> Markers {
        Markers::open_with(folder, Duration::from_millis(BACKGROUND_YIELD_MS.into()))
    }

    /// `yield_wait` bounds each yield wait (contract Δ4). Tests pass a shorter bound.
    fn open_with(folder: &Path, yield_wait: Duration) -> Markers {
        let _ = std::fs::create_dir_all(folder);
        let yielded: Arc<OnceLock<YieldSink>> = Arc::default();
        // SAFETY: an auto-reset event without a name and without security attributes.
        let wake = unsafe { CreateEventW(None, false, false, None) }.ok();
        // Without the wake event, no mutex thread runs, and each take fails.
        let (mutexes, thread) = match wake.map(|wake| Arc::new(OwnedHandle(wake))) {
            Some(wake) => {
                let (sender, receiver) = mpsc::channel();
                let (thread_wake, yielded) = (Arc::clone(&wake), Arc::clone(&yielded));
                let thread = std::thread::spawn(move || {
                    let mutexes = Mutexes {
                        held: HashMap::new(),
                        waiting: Vec::new(),
                        yielded,
                        yield_wait,
                    };
                    mutex_thread(receiver, thread_wake, mutexes)
                });
                (Some((sender, wake)), Some(thread))
            }
            None => (None, None),
        };
        Markers {
            folder: folder.to_path_buf(),
            state: Mutex::new(MarkerState {
                owned: HashMap::new(),
                damaged: HashMap::new(),
                fault: None,
            }),
            epoch: Mutex::new(0),
            mutexes,
            yielded,
            thread,
        }
    }

    /// Feature 027 contract Δ4: the sink of the `yield` signal. Only the first call sets it.
    pub fn set_yield(&self, yielded: YieldSink) {
        let _ = self.yielded.set(yielded);
    }

    /// Queues one command. Without a mutex thread, the command drops, and its reply channel closes.
    fn send(&self, command: Command) {
        if let Some((sender, wake)) = &self.mutexes
            && sender.send(command).is_ok()
        {
            // SAFETY: `wake` stays open while its Arc lives.
            let _ = unsafe { SetEvent(wake.0) };
        }
    }

    fn release(&self, operation_id: Option<&str>) {
        let (done, released) = mpsc::channel();
        self.send(Command::Release {
            operation_id: operation_id.map(str::to_string),
            done,
        });
        let _ = released.recv();
    }

    /// The epoch of the current service session.
    pub fn epoch(&self) -> u64 {
        *lock(&self.epoch)
    }

    pub fn started_with(
        &self,
        request: &Started,
        epoch: u64,
        read: IdentityReader,
    ) -> StartedReply {
        let failure = |failure| StartedReply::Failure {
            failure,
            folder: self.folder.clone(),
        };
        let Some(identity) = read(request.common_directory) else {
            return failure(StartedFailureFailure::Other);
        };
        let (reply, taken) = mpsc::channel();
        {
            let current = lock(&self.epoch);
            // A service exit came after the frame read. Its release of every mutex ran, so a take now would stay held.
            if *current != epoch {
                return failure(StartedFailureFailure::Other);
            }
            self.send(Command::Take {
                operation_id: request.operation_id.to_string(),
                name: mutex_name(&identity),
                event: fetch_yield::event_name(&mutex_suffix(&identity)),
                background: request.background,
                reply,
            });
        }
        // Feature 027 contract Δ4: a yield wait lasts up to `BACKGROUND_YIELD_MS`, so the epoch lock stays free during it.
        match taken.recv().unwrap_or(Taken::Failed) {
            Taken::Yes => {}
            Taken::Busy => return StartedReply::Busy { reason: None },
            Taken::YieldTimeout => {
                return StartedReply::Busy {
                    reason: Some(StartedBusyReason::Yield),
                };
            }
            Taken::Failed => return failure(StartedFailureFailure::Other),
        }
        match self.write(request, identity.clone()) {
            Ok(marker_id) => StartedReply::Marker {
                marker_id,
                identity,
            },
            Err(error) => {
                self.release(Some(request.operation_id));
                failure(failure_class(&error))
            }
        }
    }

    fn write(&self, request: &Started, identity: PhysicalIdentity) -> io::Result<String> {
        let marker = Marker {
            marker_id: random_id()?,
            kind: request.kind.to_string(),
            started_at: utc_now()?,
            worktree_root: request.worktree_root.to_path_buf(),
            common_directory: request.common_directory.to_path_buf(),
            common_identity: identity,
        };
        let form = marker.handshake();
        let bytes = form.to_string().into_bytes();
        // The next scan would list a marker that it cannot load as damaged (contract §6 "Damaged markers").
        if bytes.len() > MARKER_BYTES || Marker::parse(&form).as_ref() != Some(&marker) {
            return Err(io::Error::from(io::ErrorKind::InvalidData));
        }
        let mut state = lock(&self.state);
        let target = self.folder.join(format!("{}.json", marker.marker_id));
        let file = write_file(&target, &bytes, false, state.fault.take())?;
        let marker_id = marker.marker_id.clone();
        state
            .owned
            .insert(marker_id.clone(), Owned { file, marker });
        Ok(marker_id)
    }

    /// Releases the mutex of the operation. The marker file stays.
    pub fn ended(&self, operation_id: &str) {
        self.release(Some(operation_id));
    }

    /// Releases every mutex after a service exit, when the operation Jobs close. The marker files stay.
    pub fn service_exited(&self) {
        let (done, released) = mpsc::channel();
        {
            let mut epoch = lock(&self.epoch);
            *epoch += 1;
            self.send(Command::Release {
                operation_id: None,
                done,
            });
        }
        let _ = released.recv();
    }

    /// Deletes the marker file.
    pub fn resolved(&self, marker_id: &str) {
        let mut state = lock(&self.state);
        if let Some(owned) = state.owned.remove(marker_id)
            && delete(&owned.file).is_err()
        {
            state.owned.insert(marker_id.to_string(), owned);
        }
    }

    /// Rescans the folder. Takes ownership of each file that no running instance holds.
    pub fn scan(&self) -> Scan {
        let mut state = lock(&self.state);
        let mut unloaded = 0;
        let mut found = HashSet::new();
        let mut files = json_files(&self.folder);
        // File-name order decides which 64 damaged files the scan lists.
        files.sort_by(|a, b| a.1.cmp(&b.1));
        for (stem, path) in files {
            let file_name = format!("{stem}.json");
            if state.owned.contains_key(&stem)
                || state
                    .damaged
                    .values()
                    .any(|(damaged, _)| damaged.file_name == file_name)
            {
                continue;
            }
            // A sharing violation means that a running instance owns the file. Another failure skips the file until the next scan.
            let Ok((file, bytes)) = open_exclusive(&path, MARKER_BYTES) else {
                continue;
            };
            let marker = (bytes.len() <= MARKER_BYTES)
                .then(|| serde_json::from_slice::<Value>(&bytes).ok())
                .flatten()
                .and_then(|value| Marker::parse(&value))
                .filter(|marker| marker.marker_id == stem);
            match marker {
                Some(marker) => {
                    found.insert(stem.clone());
                    state.owned.insert(stem, Owned { file, marker });
                }
                None if state.damaged.len() < MARKER_LIMIT => {
                    if let Ok(marker_id) = random_id() {
                        let damaged = Damaged {
                            marker_id: marker_id.clone(),
                            file_name,
                        };
                        state.damaged.insert(marker_id, (damaged, file));
                    }
                }
                // Above 64 damaged files, the handle closes, and a later scan lists the file.
                None => {}
            }
        }
        let mut markers: Vec<Marker> = state
            .owned
            .values()
            .map(|owned| owned.marker.clone())
            .collect();
        markers.sort_by(|a, b| {
            (utc_time(&a.started_at), &a.marker_id).cmp(&(utc_time(&b.started_at), &b.marker_id))
        });
        // Above the limit, the shell loads the 64 oldest markers (contract §5).
        for newer in markers.split_off(markers.len().min(MARKER_LIMIT)) {
            unloaded += 1;
            if found.contains(&newer.marker_id) {
                state.owned.remove(&newer.marker_id);
            }
        }
        let mut damaged: Vec<Damaged> = state
            .damaged
            .values()
            .map(|(damaged, _)| damaged.clone())
            .collect();
        damaged.sort_by(|a, b| a.file_name.cmp(&b.file_name));
        Scan {
            markers,
            unloaded,
            damaged,
        }
    }

    /// The damaged marker with this ID.
    pub fn damaged(&self, marker_id: &str) -> Option<Damaged> {
        lock(&self.state)
            .damaged
            .get(marker_id)
            .map(|(damaged, _)| damaged.clone())
    }

    /// Deletes the damaged file only when `confirm` accepts. Returns true when the file is deleted.
    pub fn dismiss_damaged(&self, marker_id: &str, confirm: impl FnOnce(&Damaged) -> bool) -> bool {
        let Some(damaged) = self.damaged(marker_id) else {
            return false;
        };
        // The confirmation is a native dialog, so the store stays unlocked while it shows.
        if !confirm(&damaged) {
            return false;
        }
        let mut state = lock(&self.state);
        let Some((damaged, file)) = state.damaged.remove(marker_id) else {
            return false;
        };
        if delete(&file).is_ok() {
            return true;
        }
        state.damaged.insert(marker_id.to_string(), (damaged, file));
        false
    }

    /// The owned marker with this ID.
    pub fn get(&self, marker_id: &str) -> Option<Marker> {
        lock(&self.state)
            .owned
            .get(marker_id)
            .map(|owned| owned.marker.clone())
    }

    /// Deletes the marker file only when `confirm` accepts. Returns true when the file is deleted.
    pub fn dismiss(&self, marker_id: &str, confirm: impl FnOnce(&Marker) -> bool) -> bool {
        let Some(marker) = lock(&self.state)
            .owned
            .get(marker_id)
            .map(|owned| owned.marker.clone())
        else {
            return false;
        };
        // The confirmation is a native dialog, so the store stays unlocked while it shows.
        if !confirm(&marker) {
            return false;
        }
        let mut state = lock(&self.state);
        let Some(owned) = state.owned.remove(marker_id) else {
            return false;
        };
        if delete(&owned.file).is_ok() {
            return true;
        }
        state.owned.insert(marker_id.to_string(), owned);
        false
    }

    /// Fails the next marker write at `stage` with the OS error code `os_error`.
    #[cfg_attr(not(test), expect(dead_code, reason = "test hook"))]
    pub fn fail_next(&self, stage: Stage, os_error: i32) {
        lock(&self.state).fault = Some((stage, os_error));
    }
}

impl Drop for Markers {
    fn drop(&mut self) {
        // The closed queue ends the mutex thread. The thread releases each held mutex and fails each yield wait.
        if let Some((sender, wake)) = self.mutexes.take() {
            drop(sender);
            // SAFETY: `wake` stays open while its Arc lives.
            let _ = unsafe { SetEvent(wake.0) };
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

// ---- Trust records (contract §7 "Trust approval store") ----

/// At most 4 KiB per record (contract §5).
pub const TRUST_RECORD_BYTES: usize = 4096;
/// At most 256 records. A new record above 256 replaces the oldest (contract §5).
pub const TRUST_RECORD_LIMIT: usize = 256;

/// The `confirm` trust frame version 2 (feature 004 contract Δ6).
#[derive(Clone, Debug, PartialEq)]
pub struct Confirm {
    pub worktree_root: PathBuf,
    pub admin_directory: PathBuf,
    pub common_directory: PathBuf,
    pub git_selected_path: PathBuf,
    /// One contract Δ6 action, such as `commit`.
    pub action: String,
    /// The `details` object that `schema::trust_request` checked.
    pub details: Value,
}

#[derive(Debug, PartialEq)]
pub enum Confirmed {
    /// `record` is the stored record in the handshake form. `None` means `stored: false`.
    Approved {
        record: Option<Value>,
    },
    Declined,
}

impl Confirmed {
    pub fn reply(&self, call_id: &str) -> Value {
        match self {
            Confirmed::Approved {
                record: Some(record),
            } => reply::confirm_stored(call_id, record),
            Confirmed::Approved { record: None } => reply::confirm_session(call_id),
            Confirmed::Declined => reply::confirm_declined(call_id),
        }
    }
}

/// One stored record. `stem` is its file name without `.json`.
struct Record {
    stem: String,
    value: Value,
}

impl Record {
    fn order(&self) -> (Option<(&str, u32)>, &str) {
        (
            self.value["approvedAt"].as_str().and_then(utc_time),
            &self.stem,
        )
    }
}

/// The common-directory identity and the worktree identity of one `confirm` frame, in the record form.
struct Identities {
    common: Value,
    worktree: Value,
    /// The record file name: the SHA-256 of the three identity texts.
    stem: String,
}

impl Identities {
    fn read(request: &Confirm, read: IdentityReader) -> Option<Identities> {
        let common = read(&request.common_directory)?;
        let root = read(&request.worktree_root)?;
        let admin = read(&request.admin_directory)?;
        let key = [&common, &root, &admin].map(PhysicalIdentity::text);
        Some(Identities {
            common: common.reply(),
            worktree: json!([root.reply(), admin.reply()]),
            stem: hex(&sha256(key.concat().as_bytes())),
        })
    }
}

/// A record of the same worktree: both identities match, or both paths match (contract §7 "Trust approval store").
/// A version 1 record holds the same fields, so a new approval replaces it (feature 004 plan.md O-5).
fn same_worktree(record: &Value, request: &Confirm, identities: Option<&Identities>) -> bool {
    let paths = record["commonDirectory"].as_str() == request.common_directory.to_str()
        && record["worktreeRoot"].as_str() == request.worktree_root.to_str();
    paths
        || identities.is_some_and(|ids| {
            record["commonIdentity"] == ids.common && record["worktreeIdentity"] == ids.worktree
        })
}

/// Loads every valid record of version 1 or 2, oldest first. Above the limit, it keeps the newest records.
/// Feature 004 plan.md O-5: the service gives a version 1 record `changed`, so it asks once.
fn load_records(folder: &Path) -> Vec<Record> {
    let mut records: Vec<Record> = json_files(folder)
        .into_iter()
        .filter_map(|(stem, path)| {
            let bytes = read_bounded(&path, TRUST_RECORD_BYTES)
                .ok()
                .filter(|bytes| bytes.len() <= TRUST_RECORD_BYTES)?;
            let value: Value = serde_json::from_slice(&bytes).ok()?;
            schema::trust_record(&value).then_some(Record { stem, value })
        })
        .collect();
    records.sort_by(|a, b| a.order().cmp(&b.order()));
    let excess = records.len().saturating_sub(TRUST_RECORD_LIMIT);
    records.drain(..excess);
    records
}

struct TrustState {
    /// Oldest first.
    records: Vec<Record>,
    fault: Fault,
}

/// The record store of the `trust` folder.
pub struct Trust {
    folder: PathBuf,
    state: Mutex<TrustState>,
}

impl Trust {
    /// Creates the folder when it is absent.
    pub fn open(folder: &Path) -> Trust {
        let _ = std::fs::create_dir_all(folder);
        Trust {
            folder: folder.to_path_buf(),
            state: Mutex::new(TrustState {
                records: load_records(folder),
                fault: None,
            }),
        }
    }

    fn path(&self, stem: &str) -> PathBuf {
        self.folder.join(format!("{stem}.json"))
    }

    /// Deletes each record that `matches` selects. A record whose file stays also stays in the store.
    fn remove(&self, state: &mut TrustState, matches: impl Fn(&Record) -> bool) {
        state.records.retain(|record| {
            !matches(record) || std::fs::remove_file(self.path(&record.stem)).is_err()
        });
    }

    /// Shows the confirmation through `accept`, then writes the version 2 record.
    pub fn confirm_with(
        &self,
        request: &Confirm,
        read: IdentityReader,
        accept: impl FnOnce(&Confirm) -> bool,
    ) -> Confirmed {
        if !accept(request) {
            return Confirmed::Declined;
        }
        let identities = Identities::read(request, read);
        let mut state = lock(&self.state);
        let record = identities
            .as_ref()
            .and_then(|identities| self.store(&mut state, request, identities));
        Confirmed::Approved { record }
    }

    /// Writes the record, then deletes the other records of the same worktree. `None` leaves the stored records unchanged.
    fn store(
        &self,
        state: &mut TrustState,
        request: &Confirm,
        identities: &Identities,
    ) -> Option<Value> {
        // Feature 004 data-model §10: no fingerprint and no program digest.
        let record = json!({
            "policyVersion": 2,
            "commonDirectory": request.common_directory.to_str()?,
            "commonIdentity": identities.common,
            "worktreeRoot": request.worktree_root.to_str()?,
            "adminDirectory": request.admin_directory.to_str()?,
            "worktreeIdentity": identities.worktree,
            "gitSelectedPath": request.git_selected_path.to_str()?,
            "approvedAt": utc_now().ok()?,
        });
        let bytes = record.to_string().into_bytes();
        // A record above 4 KiB gets the reply of a failed write: the approval holds for the session only.
        if !schema::trust_record(&record) {
            return None;
        }
        let fault = state.fault.take();
        write_file(&self.path(&identities.stem), &bytes, true, fault).ok()?;
        state.records.retain(|old| old.stem != identities.stem);
        self.remove(state, |old| {
            same_worktree(&old.value, request, Some(identities))
        });
        state.records.push(Record {
            stem: identities.stem.clone(),
            value: record.clone(),
        });
        while state.records.len() > TRUST_RECORD_LIMIT {
            let oldest = state.records.remove(0);
            let _ = std::fs::remove_file(self.path(&oldest.stem));
        }
        Some(record)
    }

    /// Deletes the records whose common-directory path equals `common_directory`. This part of a revoke needs no identity.
    pub fn revoke_path(&self, common_directory: &Path) {
        let mut state = lock(&self.state);
        self.remove(&mut state, |record| {
            record.value["commonDirectory"].as_str() == common_directory.to_str()
        });
    }

    /// Deletes the records of every worktree with that common-directory identity.
    /// `close` closes the lingering Jobs with that identity tag and returns the ended process count. No identity gives 0.
    pub fn revoke_identity(
        &self,
        identity: Option<&PhysicalIdentity>,
        close: impl FnOnce(&PhysicalIdentity) -> u32,
    ) -> u32 {
        let Some(identity) = identity else {
            return 0;
        };
        let common = identity.reply();
        {
            let mut state = lock(&self.state);
            self.remove(&mut state, |record| {
                record.value["commonIdentity"] == common
            });
        }
        close(identity)
    }

    /// True when a record has a WSL common-directory identity with this distro GUID (T314 D4).
    pub fn holds_guid(&self, guid: &str) -> bool {
        lock(&self.state)
            .records
            .iter()
            .any(|record| record.value["commonIdentity"]["distroGuid"] == guid)
    }

    /// Every record in the handshake form. Each call rereads the folder, so records of other instances also appear.
    pub fn records(&self) -> Vec<Value> {
        let mut state = lock(&self.state);
        state.records = load_records(&self.folder);
        state
            .records
            .iter()
            .map(|record| record.value.clone())
            .collect()
    }

    /// Fails the next record write at `stage` with the OS error code `os_error`.
    #[cfg_attr(not(test), expect(dead_code, reason = "test hook"))]
    pub fn fail_next(&self, stage: Stage, os_error: i32) {
        lock(&self.state).fault = Some((stage, os_error));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::ffi::OsString;
    use std::io::{BufRead, Write};
    use std::os::windows::fs::OpenOptionsExt;
    use std::process::{Command, Stdio};

    use serde_json::json;
    use windows::Win32::Foundation::{CloseHandle, WAIT_ABANDONED, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{
        CreateMutexW, EVENT_MODIFY_STATE, OpenEventW, ReleaseMutex, WaitForSingleObject,
    };
    use windows::core::HSTRING;

    use crate::bootstrap::{native_identity, read_identity};
    use crate::jobs::tests::{Fixture, Lines, Started as Child, WAIT, exits_within, test_exe};
    use crate::process_requests::is_identifier;

    const DIGEST: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const FINGERPRINT: &str = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    const GIT_PATH: &str = "C:\\Program Files\\Git\\cmd\\git.exe";

    // Win32 error codes (winerror.h). Rust std maps 39 and 112 to `StorageFull` and 5 to `PermissionDenied`.
    const ERROR_ACCESS_DENIED: i32 = 5;
    const ERROR_HANDLE_DISK_FULL: i32 = 39;
    const ERROR_INVALID_PARAMETER: i32 = 87;
    const ERROR_DISK_FULL: i32 = 112;

    // ---- Re-executed child ----

    const CHILD_PREFIX: [&str; 6] = [
        "settings::tests::child_entry",
        "--exact",
        "--ignored",
        "--nocapture",
        "--test-threads=1",
        "--",
    ];

    fn start(mode: &[&str]) -> Child {
        let mut child = Command::new(test_exe())
            .args(CHILD_PREFIX.iter().chain(mode))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn child");
        let stdin = child.stdin.take();
        let lines = Lines::new(child.stdout.take().expect("stdout"));
        Child {
            child,
            stdin,
            lines,
        }
    }

    fn print_line(line: &str) {
        let mut stdout = std::io::stdout();
        writeln!(stdout, "{line}").expect("stdout");
        stdout.flush().expect("flush");
    }

    /// Takes the mutex without waiting. Returns true for `WAIT_OBJECT_0` and `WAIT_ABANDONED`.
    fn take(name: &str) -> Option<windows::Win32::Foundation::HANDLE> {
        // SAFETY: the name is a live HSTRING.
        let handle = unsafe { CreateMutexW(None, false, &HSTRING::from(name)) }.expect("mutex");
        // SAFETY: `handle` is a live mutex handle.
        let wait = unsafe { WaitForSingleObject(handle, 0) };
        if wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED {
            Some(handle)
        } else {
            // SAFETY: `handle` is live and owned here.
            unsafe { CloseHandle(handle) }.expect("close");
            None
        }
    }

    /// True when another thread can take the mutex now. The probe thread releases it again.
    fn mutex_is_free(name: &str) -> bool {
        let name = name.to_string();
        std::thread::spawn(move || {
            take(&name).is_some_and(|handle| {
                // SAFETY: this thread owns the mutex, and `handle` is live.
                unsafe { ReleaseMutex(handle) }.expect("release");
                unsafe { CloseHandle(handle) }.expect("close");
                true
            })
        })
        .join()
        .expect("probe thread")
    }

    fn run_child(mode: &str, args: &[String]) -> ! {
        match mode {
            // mutex <name> <hold|exit>: takes the mutex without waiting. `exit` ends without a release.
            "mutex" => {
                let taken = take(&args[0]).is_some();
                print_line(&format!("MUTEX {}", if taken { "taken" } else { "busy" }));
                if args[1] == "hold" {
                    let mut line = String::new();
                    let _ = std::io::stdin().lock().read_line(&mut line);
                }
            }
            // holder <mutex> <event>: a background holder of feature 027 contract Δ4. A set event ends it without a release.
            "holder" => {
                let event = fetch_yield::create(&args[1])
                    .expect("event")
                    .expect("a new event");
                let taken = take(&args[0]).is_some();
                print_line(&format!("HOLDER {}", if taken { "taken" } else { "busy" }));
                // SAFETY: `event` stays open for the call.
                let wait = unsafe { WaitForSingleObject(event.0, WAIT.as_millis() as u32) };
                print_line(&format!(
                    "HOLDER {}",
                    if wait == WAIT_OBJECT_0 {
                        "set"
                    } else {
                        "timeout"
                    }
                ));
            }
            // file <path>: opens the file without sharing and holds it.
            "file" => {
                let _file = std::fs::OpenOptions::new()
                    .read(true)
                    .share_mode(0)
                    .open(&args[0])
                    .expect("open without sharing");
                print_line("FILE open");
                let mut line = String::new();
                let _ = std::io::stdin().lock().read_line(&mut line);
            }
            _ => panic!("unknown child mode {mode}"),
        }
        std::process::exit(0)
    }

    #[test]
    #[ignore = "child process entry for re-executed tests"]
    fn child_entry() {
        let args: Vec<OsString> = std::env::args_os().collect();
        let Some(split) = args.iter().position(|a| a == "--") else {
            return;
        };
        let payload: Vec<String> = args[split + 1..]
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        let Some((mode, rest)) = payload.split_first() else {
            return;
        };
        run_child(mode, rest)
    }

    // ---- Helpers ----

    fn folder(fixture: &Fixture, name: &str) -> PathBuf {
        let path = fixture.path(name);
        std::fs::create_dir_all(&path).expect("create folder");
        path
    }

    fn entries(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = match std::fs::read_dir(folder) {
            Ok(read) => read
                .map(|entry| {
                    entry
                        .expect("entry")
                        .file_name()
                        .to_string_lossy()
                        .into_owned()
                })
                .collect(),
            Err(_) => Vec::new(),
        };
        names.sort();
        names
    }

    fn keys(value: &Value) -> Vec<String> {
        let mut keys: Vec<String> = value.as_object().expect("object").keys().cloned().collect();
        keys.sort();
        keys
    }

    fn sorted(names: &[&str]) -> Vec<String> {
        let mut names: Vec<String> = names.iter().map(|s| s.to_string()).collect();
        names.sort();
        names
    }

    fn identity_reply(path: &Path) -> Value {
        read_identity(path).expect("identity").reply()
    }

    // ---- Settings file ----

    fn full_settings(fixture: &Fixture) -> Settings {
        Settings {
            git: Some(SavedGit {
                selected_path: fixture.path("cmd\\git.exe"),
                executable_path: fixture.path("git.exe"),
                version: "2.55.0.windows.3".to_string(),
                digest: DIGEST.to_string(),
            }),
            last_repository: Some(fixture.path("repo")),
            window: Some(Bounds {
                x: 40,
                y: 30,
                width: 1280,
                height: 800,
            }),
            wsl_gits: Vec::new(),
            recent: Vec::new(),
            sync: Default::default(),
            switch_choice: Default::default(),
            spelling: Default::default(),
            update_check: false,
            terminal: TerminalChoice::default(),
            fonts: Fonts::default(),
            background_fetch: Default::default(),
        }
    }

    /// The file form: `git` with `selectedPath`, `executablePath`, `version`, and `digest`; `lastRepository`; `window` with `x`, `y`, `width`, and `height`.
    fn settings_json(fixture: &Fixture) -> Value {
        json!({
            "git": {
                "selectedPath": fixture.path("cmd\\git.exe"),
                "executablePath": fixture.path("git.exe"),
                "version": "2.55.0.windows.3",
                "digest": DIGEST,
            },
            "lastRepository": fixture.path("repo"),
            "window": { "x": 40, "y": 30, "width": 1280, "height": 800 },
        })
    }

    #[test]
    fn saved_settings_load_with_the_git_digest_the_last_repository_and_the_window_bounds() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let settings = full_settings(&fixture);
        save(&path, &settings).expect("save");
        assert_eq!(load(&path), settings);
    }

    #[test]
    fn the_file_form_holds_the_documented_keys() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        std::fs::write(&path, settings_json(&fixture).to_string()).expect("write");
        assert_eq!(load(&path), full_settings(&fixture));
    }

    #[test]
    fn the_saved_git_round_trips_the_selected_path_beside_the_resolved_path() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        save(&path, &full_settings(&fixture)).expect("save");
        let file: Value =
            serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
        assert_eq!(file["git"], settings_json(&fixture)["git"]);
        assert_eq!(load(&path), full_settings(&fixture));
    }

    #[test]
    fn a_git_entry_without_a_selected_path_loads_with_the_resolved_path_as_the_selected_path() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let mut file = settings_json(&fixture);
        file["git"]
            .as_object_mut()
            .expect("git")
            .remove("selectedPath");
        std::fs::write(&path, file.to_string()).expect("write");
        let git = load(&path).git.expect("saved Git");
        assert_eq!(git.selected_path, fixture.path("git.exe"));
        assert_eq!(git.executable_path, fixture.path("git.exe"));
    }

    const WSL_GUID: &str = "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}";
    const OTHER_WSL_GUID: &str = "{8f51b15e-5f05-4b6d-8d78-5765530f558a}";

    fn wsl_git(guid: &str, git: &str) -> SavedWslGit {
        SavedWslGit {
            guid: guid.to_string(),
            distro: "Ubuntu-24.04".to_string(),
            git: git.to_string(),
            version: "2.55.0".to_string(),
            identity: "fedc9aa3bd65bc57:43750:4066232:1751487822".to_string(),
        }
    }

    #[test]
    fn the_approved_wsl_git_of_each_distro_guid_round_trips() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let settings = Settings {
            wsl_gits: vec![
                wsl_git(WSL_GUID, "/usr/local/bin/git"),
                wsl_git(OTHER_WSL_GUID, "/opt/git a$b/bin/git"),
            ],
            ..full_settings(&fixture)
        };
        save(&path, &settings).expect("save");
        assert_eq!(load(&path), settings);
        let file: Value =
            serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
        assert_eq!(
            file["wslGits"][0],
            json!({
                "guid": WSL_GUID,
                "distro": "Ubuntu-24.04",
                "git": "/usr/local/bin/git",
                "version": "2.55.0",
                "identity": "fedc9aa3bd65bc57:43750:4066232:1751487822",
            })
        );
        assert_eq!(
            file["git"],
            settings_json(&fixture)["git"],
            "beside the Windows Git"
        );
    }

    #[test]
    fn approving_a_wsl_git_replaces_only_the_entry_of_its_guid() {
        let mut settings = Settings::default();
        remember_wsl_git(&mut settings, wsl_git(WSL_GUID, "/usr/bin/git"));
        remember_wsl_git(&mut settings, wsl_git(OTHER_WSL_GUID, "/usr/bin/git"));
        remember_wsl_git(&mut settings, wsl_git(WSL_GUID, "/usr/local/bin/git"));
        assert_eq!(
            settings.wsl_gits,
            [
                wsl_git(OTHER_WSL_GUID, "/usr/bin/git"),
                wsl_git(WSL_GUID, "/usr/local/bin/git")
            ]
        );
        assert_eq!(
            saved_wsl_git(&settings, WSL_GUID),
            Some(&wsl_git(WSL_GUID, "/usr/local/bin/git"))
        );
        assert_eq!(
            saved_wsl_git(&settings, "{00000000-0000-4000-8000-000000000000}"),
            None
        );
    }

    #[test]
    fn an_invalid_wsl_git_entry_is_dropped_and_the_other_entries_stay() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let valid = json!({
            "guid": OTHER_WSL_GUID,
            "distro": "Ubuntu",
            "git": "/usr/bin/git",
            "version": "2.55.0",
            "identity": "fedc9aa3bd65bc57:1:2:3",
        });
        let cases: [(&str, Value); 12] = [
            ("guid", json!("c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00")),
            ("guid", json!("{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea0}")),
            ("distro", json!("")),
            ("distro", json!("Ubu\u{1}ntu")),
            ("git", json!("usr/bin/git")),
            ("git", json!("/usr/bin/g\u{0}it")),
            // `dialogs.rs` prints the path into the confirmation.
            ("git", json!("/usr/bin/g\u{1b}it")),
            ("git", json!("/usr/bin/git\nUse this Git")),
            ("git", json!("/usr/bin/g\u{85}it")),
            ("version", json!("2".repeat(65))),
            ("identity", json!("fedc9aa3bd65bc57:1:2")),
            ("identity", json!("xyz:1:2:3")),
        ];
        for (field, value) in cases {
            let mut entry = valid.clone();
            entry["guid"] = json!(WSL_GUID);
            entry[field] = value.clone();
            let mut file = settings_json(&fixture);
            file["wslGits"] = json!([entry, valid]);
            std::fs::write(&path, file.to_string()).expect("write");
            let loaded = load(&path);
            assert_eq!(loaded.wsl_gits.len(), 1, "{field} {value}");
            assert_eq!(loaded.wsl_gits[0].guid, OTHER_WSL_GUID);
            assert_eq!(
                loaded.git,
                full_settings(&fixture).git,
                "the Windows Git stays"
            );
        }
        let mut file = settings_json(&fixture);
        file["wslGits"] = json!([valid, valid]);
        std::fs::write(&path, file.to_string()).expect("write");
        assert_eq!(load(&path).wsl_gits.len(), 1, "one entry for each GUID");
    }

    #[test]
    fn a_missing_or_unparseable_file_gives_the_defaults() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        assert_eq!(load(&path), Settings::default(), "missing");
        for text in ["", "{", "not json", "[]", "null", "\"text\""] {
            std::fs::write(&path, text).expect("write");
            assert_eq!(load(&path), Settings::default(), "{text:?}");
        }
    }

    #[test]
    fn an_invalid_git_entry_gives_no_saved_git_and_keeps_the_other_settings() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let cases: [(&str, &str, Value); 10] = [
            (
                "an uppercase digest",
                "digest",
                json!(DIGEST.to_uppercase()),
            ),
            ("a 63-digit digest", "digest", json!(&DIGEST[1..])),
            (
                "a non-hex digest",
                "digest",
                json!(DIGEST.replace('a', "g")),
            ),
            ("a relative path", "executablePath", json!("git.exe")),
            ("a version above 64 bytes", "version", json!("2".repeat(65))),
            (
                "a version with a control byte",
                "version",
                json!("2.55.0\u{1}"),
            ),
            ("a number path", "executablePath", json!(7)),
            ("a relative selected path", "selectedPath", json!("git.exe")),
            ("a number selected path", "selectedPath", json!(7)),
            (
                "a device selected path",
                "selectedPath",
                json!(r"\\.\pipe\git.exe"),
            ),
        ];
        for (name, key, value) in cases {
            let mut file = settings_json(&fixture);
            file["git"][key] = value;
            std::fs::write(&path, file.to_string()).expect("write");
            let loaded = load(&path);
            assert_eq!(loaded.git, None, "{name}");
            assert_eq!(loaded.last_repository, Some(fixture.path("repo")), "{name}");
            assert_eq!(loaded.window, full_settings(&fixture).window, "{name}");
        }
    }

    #[test]
    fn an_invalid_last_repository_or_window_uses_its_default() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let mut file = settings_json(&fixture);
        file["lastRepository"] = json!("relative\\repo");
        file["window"]["width"] = json!("wide");
        std::fs::write(&path, file.to_string()).expect("write");
        let loaded = load(&path);
        assert_eq!(loaded.last_repository, None);
        assert_eq!(loaded.window, None);
        assert_eq!(loaded.git, full_settings(&fixture).git);
    }

    #[test]
    fn an_unknown_key_is_ignored() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let mut file = settings_json(&fixture);
        file["futureSetting"] = json!({ "any": true });
        std::fs::write(&path, file.to_string()).expect("write");
        assert_eq!(load(&path), full_settings(&fixture));
    }

    // ---- Feature 003 shell settings (data-model §10) ----

    fn full_sync(fixture: &Fixture) -> SyncSettings {
        let key = |worktree_key: &str, remote: &str, name: &str| KeyFile {
            worktree_key: worktree_key.to_string(),
            remote: remote.to_string(),
            path: fixture.path(name),
        };
        SyncSettings {
            ssh_client: SshClient::Plink,
            default_pull_action: "pull-rebase",
            plink_path: Some(fixture.path("it's PuTTY\\plink.exe")),
            remote_key_files: vec![
                key(DIGEST, "origin", "keys\\origin.ppk"),
                key(DIGEST, "team/upstream", "keys\\upstream.ppk"),
                key(FINGERPRINT, "origin", "keys\\other.ppk"),
            ],
            default_clone_folder: Some(fixture.path("src")),
            last_clone_parent: Some(fixture.path("src\\team")),
        }
    }

    #[test]
    fn the_sync_settings_round_trip_and_the_file_holds_no_passphrase_field() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let settings = Settings {
            sync: full_sync(&fixture),
            ..full_settings(&fixture)
        };
        save(&path, &settings).expect("save");
        assert_eq!(load(&path), settings);
        let file: Value =
            serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
        assert_eq!(
            keys(&file),
            sorted(&[
                "git",
                "lastRepository",
                "window",
                "sshClient",
                "defaultPullAction",
                "plinkPath",
                "remoteKeyFiles",
                "defaultCloneFolder",
                "lastCloneParent",
            ])
        );
        assert_eq!(
            file["remoteKeyFiles"][1],
            json!({ "worktreeKey": DIGEST, "remote": "team/upstream", "path": fixture.path("keys\\upstream.ppk") })
        );
        save(&path, &full_settings(&fixture)).expect("save");
        let defaults = load(&path).sync;
        assert_eq!(defaults, SyncSettings::default());
        assert_eq!(
            (defaults.ssh_client, defaults.default_pull_action),
            (SshClient::Git, "pull")
        );
    }

    #[test]
    fn each_pull_action_round_trips_and_an_invalid_sync_value_gives_its_default() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        for action in PULL_ACTIONS {
            let mut settings = Settings::default();
            settings.sync.default_pull_action = action;
            save(&path, &settings).expect("save");
            assert_eq!(load(&path).sync.default_pull_action, action);
        }
        let plink = fixture.path("plink.exe");
        for (file, expected) in [
            (json!({ "sshClient": "plink" }), SyncSettings::default()),
            (
                json!({ "sshClient": "putty", "plinkPath": plink, "defaultPullAction": "rebase" }),
                SyncSettings {
                    plink_path: Some(plink.clone()),
                    ..SyncSettings::default()
                },
            ),
            (
                json!({ "plinkPath": "plink.exe", "defaultCloneFolder": 7, "lastCloneParent": "\\\\?\\C:\\src" }),
                SyncSettings::default(),
            ),
        ] {
            std::fs::write(&path, file.to_string()).expect("write");
            assert_eq!(load(&path).sync, expected, "{file}");
        }
    }

    /// Feature 027 data-model §1: the defaults, and the minutes range of contract Δ7.
    #[test]
    fn the_background_fetch_defaults_and_minutes_range() {
        assert_eq!(
            Settings::default().background_fetch,
            BackgroundFetch {
                enabled: false,
                minutes: 15,
                remotes: BackgroundRemotes::Default
            }
        );
        for minutes in [0, 4, 1_441, u32::MAX] {
            assert_eq!(
                BackgroundFetch::new(true, minutes, BackgroundRemotes::All),
                Err("INVALID_REQUEST"),
                "{minutes}"
            );
        }
        for minutes in [5, 15, 1_440] {
            assert_eq!(
                BackgroundFetch::new(true, minutes, BackgroundRemotes::All)
                    .map(|fetch| fetch.minutes),
                Ok(minutes)
            );
        }
    }

    /// Feature 027 data-model §1: a missing field reads as its default. An unknown value of a known field reads as the default,
    /// and only the next save writes the field back. The default writes nothing.
    #[test]
    fn the_background_fetch_fields_round_trip_and_an_unknown_value_reads_as_the_default() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let set = BackgroundFetch::new(true, 1_440, BackgroundRemotes::All).expect("valid");
        save(
            &path,
            &Settings {
                background_fetch: set,
                ..Settings::default()
            },
        )
        .expect("save");
        let file: Value =
            serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
        assert_eq!(file["backgroundFetch"], json!(true));
        assert_eq!(file["backgroundFetchMinutes"], json!(1_440));
        assert_eq!(file["backgroundFetchRemotes"], json!("all"));
        assert_eq!(load(&path).background_fetch, set);
        for (file, expected) in [
            (json!({}), BackgroundFetch::default()),
            (
                json!({ "backgroundFetch": true }),
                BackgroundFetch {
                    enabled: true,
                    ..BackgroundFetch::default()
                },
            ),
            (
                json!({ "backgroundFetchMinutes": 5, "backgroundFetchRemotes": "all" }),
                BackgroundFetch {
                    minutes: 5,
                    remotes: BackgroundRemotes::All,
                    ..BackgroundFetch::default()
                },
            ),
            (
                json!({ "backgroundFetch": "yes", "backgroundFetchMinutes": 4, "backgroundFetchRemotes": "some" }),
                BackgroundFetch::default(),
            ),
            (
                json!({ "backgroundFetch": 1, "backgroundFetchMinutes": 1_441, "backgroundFetchRemotes": "All" }),
                BackgroundFetch::default(),
            ),
            (
                json!({ "backgroundFetchMinutes": 15.5, "backgroundFetchRemotes": null }),
                BackgroundFetch::default(),
            ),
            (
                json!({ "backgroundFetchMinutes": "30" }),
                BackgroundFetch::default(),
            ),
        ] {
            std::fs::write(&path, file.to_string()).expect("write");
            assert_eq!(load(&path).background_fetch, expected, "{file}");
        }
        let unknown = json!({ "backgroundFetchMinutes": 4 }).to_string();
        std::fs::write(&path, &unknown).expect("write");
        let loaded = load(&path);
        assert_eq!(
            std::fs::read_to_string(&path).expect("read"),
            unknown,
            "a load writes nothing"
        );
        save(&path, &loaded).expect("save");
        let file: Value =
            serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
        assert_eq!(
            file.get("backgroundFetchMinutes"),
            None,
            "the default writes nothing"
        );
        assert_eq!(file.get("backgroundFetch"), None);
        assert_eq!(file.get("backgroundFetchRemotes"), None);
    }

    /// Feature 004 data-model §13: `switchChoice` is `keep` or `stash`. Any other value reads as `keep`, and `keep` writes nothing.
    #[test]
    fn the_switch_choice_round_trips_and_any_other_value_reads_as_keep() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        for choice in [SwitchChoice::Keep, SwitchChoice::Stash] {
            let settings = Settings {
                switch_choice: choice,
                ..Settings::default()
            };
            save(&path, &settings).expect("save");
            assert_eq!(load(&path).switch_choice, choice);
            let file: Value =
                serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
            let stored = file.get("switchChoice").cloned();
            assert_eq!(
                stored,
                (choice == SwitchChoice::Stash).then(|| json!("stash")),
                "{choice:?}"
            );
            assert_eq!(
                choice.text(),
                if choice == SwitchChoice::Stash {
                    "stash"
                } else {
                    "keep"
                }
            );
        }
        assert_eq!(Settings::default().switch_choice, SwitchChoice::Keep);
        for value in [
            json!("keep"),
            json!("discard"),
            json!("Stash"),
            json!(""),
            json!(1),
            json!(null),
        ] {
            std::fs::write(&path, json!({ "switchChoice": value }).to_string()).expect("write");
            assert_eq!(load(&path).switch_choice, SwitchChoice::Keep, "{value}");
        }
    }

    // ---- Feature 006 language selection and catalog (data-model §1, §2, §8) ----

    /// Feature 018 data-model §2 and T029: a missing or unknown `terminal` reads as `windowsTerminal`. The default writes no key.
    #[test]
    fn the_terminal_setting_defaults_to_windows_terminal_and_round_trips() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let default = TerminalChoice::WindowsTerminal;
        assert_eq!(load(&path).terminal, default, "missing file");
        for (text, terminal) in [
            ("windowsTerminal", default),
            ("pwsh", TerminalChoice::Pwsh),
            ("windowsPowerShell", TerminalChoice::WindowsPowerShell),
            ("gitBash", TerminalChoice::GitBash),
        ] {
            assert_eq!(TerminalChoice::parse(&json!(text)), Some(terminal));
            let settings = Settings {
                terminal,
                ..Settings::default()
            };
            save(&path, &settings).expect("save");
            assert_eq!(load(&path).terminal, terminal);
            let file: Value =
                serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
            assert_eq!(
                file.get("terminal").cloned(),
                (terminal != default).then(|| json!(text))
            );
        }
        for value in [json!(null), json!("cmd.exe"), json!("GitBash"), json!(1)] {
            std::fs::write(&path, json!({ "terminal": value }).to_string()).expect("write");
            assert_eq!(load(&path).terminal, default, "{value}");
        }
    }

    /// Feature 018 spec FR-018: the shell and `fontNameRefusal` give the same answer for each vector.
    #[test]
    fn a_font_name_gives_the_answer_of_the_shared_vectors() {
        let vectors: Value =
            serde_json::from_str(include_str!("../../tests/vectors/font-names.json"))
                .expect("vectors");
        for vector in vectors.as_array().expect("array") {
            let answer = match font_name(&vector["name"]) {
                Ok(name) => {
                    assert_eq!(json!(name), vector["name"]);
                    json!(null)
                }
                Err(FontRefusal::Character(character)) => {
                    json!({ "code": "FONT_NAME_CHARACTER", "character": character })
                }
                Err(FontRefusal::Length) => json!({ "code": "FONT_NAME_LENGTH" }),
                Err(FontRefusal::Space) => json!({ "code": "FONT_NAME_SPACE" }),
                Err(FontRefusal::Form) => json!("form"),
            };
            assert_eq!(answer, vector["refusal"], "{vector}");
        }
    }

    /// Feature 018 data-model §2, spec FR-017 and FR-020: the fonts round-trip. The default writes no key.
    /// Each missing or invalid stored entry reads as its default, and the other entries stay.
    #[test]
    fn the_fonts_setting_round_trips_and_an_invalid_entry_reads_as_its_default() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        assert_eq!(load(&path).fonts, Fonts::default(), "missing file");
        for (ui_size, code_size, code_font) in [
            (None, None, None),
            (Some(10), None, None),
            (None, Some(20), None),
            (Some(20), Some(10), Some("JetBrains Mono".to_string())),
        ] {
            let fonts = Fonts {
                ui_size,
                code_size,
                code_font,
            };
            assert_eq!(Fonts::parse(&fonts.to_json()), Ok(fonts.clone()));
            let settings = Settings {
                fonts: fonts.clone(),
                ..Settings::default()
            };
            save(&path, &settings).expect("save");
            assert_eq!(load(&path).fonts, fonts);
            let file: Value =
                serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
            assert_eq!(
                file.get("fonts").cloned(),
                (fonts != Fonts::default()).then(|| fonts.to_json())
            );
        }
        for size in [json!(9), json!(21), json!(12.5), json!("12"), json!(-12)] {
            let value = json!({ "uiSize": size, "codeSize": null, "codeFont": null });
            assert_eq!(Fonts::parse(&value), Err(FontRefusal::Form), "{value}");
            let stored = json!({ "fonts": { "uiSize": size, "codeSize": 15, "codeFont": "a;b" } });
            std::fs::write(&path, stored.to_string()).expect("write");
            let expected = Fonts {
                code_size: Some(15),
                ..Fonts::default()
            };
            assert_eq!(load(&path).fonts, expected, "{stored}");
        }
        std::fs::write(&path, r#"{ "fonts": 1 }"#).expect("write");
        assert_eq!(load(&path).fonts, Fonts::default());
    }

    /// Feature 018 data-model §2 and T047: `updateCheck` defaults to false. Only `true` reads as on. The default writes no key.
    #[test]
    fn the_update_check_setting_defaults_to_false_and_round_trips() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        assert!(!Settings::default().update_check);
        assert!(!load(&path).update_check, "missing file");
        for stored in [true, false] {
            let settings = Settings {
                update_check: stored,
                ..Settings::default()
            };
            save(&path, &settings).expect("save");
            assert_eq!(load(&path).update_check, stored);
            let file: Value =
                serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
            assert_eq!(
                file.get("updateCheck").cloned(),
                stored.then_some(json!(true))
            );
        }
        for value in [
            json!(null),
            json!("true"),
            json!(1),
            json!({}),
            json!(false),
        ] {
            std::fs::write(&path, json!({ "updateCheck": value }).to_string()).expect("write");
            assert!(!load(&path).update_check, "{value}");
        }
    }

    fn spelling(enabled: bool, languages: &[&str]) -> Spelling {
        Spelling {
            enabled,
            languages: languages.iter().map(|id| id.to_string()).collect(),
        }
    }

    /// Data-model §8: the selection round-trips with its order. The default and a read failure give `{enabled: true, languages: ["en"]}`.
    /// The default writes no key.
    #[test]
    fn the_spelling_setting_round_trips_and_a_read_failure_gives_the_default() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        assert_eq!(Settings::default().spelling, spelling(true, &["en"]));
        for stored in [
            spelling(false, &["uk", "en"]),
            spelling(true, &[]),
            spelling(true, &["oc", "uk", "de"]),
            spelling(true, &["en"]),
        ] {
            let settings = Settings {
                spelling: stored.clone(),
                ..Settings::default()
            };
            save(&path, &settings).expect("save");
            assert_eq!(load(&path).spelling, stored);
            let file: Value =
                serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
            let expected = (stored != Spelling::default())
                .then(|| json!({ "enabled": stored.enabled, "languages": stored.languages }));
            assert_eq!(file.get("spelling").cloned(), expected, "{stored:?}");
        }
        for value in [
            json!(null),
            json!("en"),
            json!([]),
            json!({}),
            json!({ "enabled": "yes", "languages": ["uk"] }),
            json!({ "enabled": false }),
            json!({ "enabled": false, "languages": "uk" }),
            json!({ "enabled": false, "languages": ["uk", "de", "fr", "oc"] }),
            json!({ "enabled": false, "languages": ["uk", "uk"] }),
            json!({ "enabled": false, "languages": ["uk", 1] }),
            json!({ "enabled": false, "languages": ["uk"], "order": [] }),
        ] {
            std::fs::write(&path, json!({ "spelling": value }).to_string()).expect("write");
            assert_eq!(load(&path).spelling, Spelling::default(), "{value}");
        }
        std::fs::write(&path, "{").expect("write");
        assert_eq!(
            load(&path).spelling,
            Spelling::default(),
            "an unreadable file"
        );
    }

    /// Data-model §8 and spec FR-017: at load, each ID that is not `en` and not a catalog ID drops, and the order stays.
    #[test]
    fn at_load_an_id_outside_the_catalog_drops_and_the_order_stays() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let file =
            json!({ "spelling": { "enabled": false, "languages": ["uk", "xx-Gone", "en"] } });
        std::fs::write(&path, file.to_string()).expect("write");
        assert_eq!(load(&path).spelling, spelling(false, &["uk", "en"]));
        let file = json!({ "spelling": { "enabled": true, "languages": ["EN", "../uk"] } });
        std::fs::write(&path, file.to_string()).expect("write");
        assert_eq!(load(&path).spelling, spelling(true, &[]));
        for (id, known) in [
            ("en", true),
            ("uk", true),
            ("ca-valencia", true),
            ("xx-Gone", false),
            ("EN", false),
            ("", false),
        ] {
            assert_eq!(is_spelling_language(id), known, "{id}");
        }
    }

    /// Rewrites the ID of a catalog entry and the URLs of its files.
    fn set_id(entry: &mut Value, prefix: &str, id: &str) {
        entry["id"] = json!(id);
        for file in entry["files"].as_array_mut().expect("files") {
            let name = file["name"].as_str().expect("name").to_string();
            file["url"] = json!(format!("{prefix}{id}/{name}"));
        }
    }

    /// Contract Δ1 and data-model §1, §2: the embedded catalog follows the `Catalog` rules, and each broken rule refuses the file.
    #[test]
    fn the_embedded_catalog_follows_the_catalog_rules_and_each_broken_rule_refuses_it() {
        let text = include_str!("../../src/contracts/dictionaries.json");
        let file: Value = serde_json::from_str(text).expect("JSON");
        assert_eq!(parse_catalog(text).as_ref(), Some(catalog()));
        let prefix = "https://raw.githubusercontent.com/wooorm/dictionaries/8cfea406b505e4d7df52d5a19bce525df98c54ab/dictionaries/";
        let dictionary = |id: &str, name: &str, licence: &str| Dictionary {
            id: id.to_string(),
            name: name.to_string(),
            licence_url: format!("{prefix}{id}/{licence}"),
        };
        assert_eq!(catalog().bundled, dictionary("en", "English", "license"));
        assert_eq!(
            catalog().entries.len(),
            file["entries"].as_array().expect("entries").len()
        );
        for (id, name, licence) in [
            ("uk", "Ukrainian", "license"),
            ("oc", "Occitan", "license"),
            ("eu", "Basque", "readme.md"),
        ] {
            assert_eq!(
                catalog().entry(id),
                Some(&dictionary(id, name, licence)),
                "{id}"
            );
        }
        assert_eq!(catalog().entry("en"), None, "en is no entry");

        type Edit = Box<dyn Fn(&mut Value)>;
        let first =
            |edit: fn(&mut Value)| -> Edit { Box::new(move |file| edit(&mut file["entries"][0])) };
        let id = |id: &'static str| -> Edit {
            Box::new(move |file| set_id(&mut file["entries"][0], prefix, id))
        };
        let refused: Vec<(&str, Edit)> = vec![
            ("version 2", Box::new(|file| file["version"] = json!(2))),
            ("a field more", Box::new(|file| file["extra"] = json!(1))),
            (
                "another repository",
                Box::new(|file| file["source"]["repository"] = json!("someone/dictionaries")),
            ),
            (
                "an upper-case commit",
                Box::new(|file| {
                    file["source"]["commit"] = json!("8CFEA406B505E4D7DF52D5A19BCE525DF98C54AB")
                }),
            ),
            (
                "a prefix of another commit",
                Box::new(|file| {
                    file["source"]["urlPrefix"] = json!(format!(
                        "https://raw.githubusercontent.com/wooorm/dictionaries/{}/dictionaries/",
                        "0".repeat(40)
                    ))
                }),
            ),
            (
                "another bundled ID",
                Box::new(move |file| set_id(&mut file["bundled"], prefix, "de")),
            ),
            (
                "another bundled package",
                Box::new(|file| file["bundled"]["package"]["name"] = json!("dictionary-de")),
            ),
            (
                "a bundled record without its package",
                Box::new(|file| {
                    file["bundled"]
                        .as_object_mut()
                        .expect("bundled")
                        .remove("package");
                }),
            ),
            (
                "an entry field more",
                first(|entry| entry["extra"] = json!(1)),
            ),
            (
                "an entry without its licence value",
                first(|entry| {
                    entry.as_object_mut().expect("entry").remove("license");
                }),
            ),
            (
                "an entry without its Script",
                first(|entry| {
                    entry.as_object_mut().expect("entry").remove("script");
                }),
            ),
            (
                "the Script Common",
                first(|entry| entry["script"] = json!("Common")),
            ),
            (
                "a Script code instead of its name",
                first(|entry| entry["script"] = json!("Latn")),
            ),
            (
                "a bundled Script other than Latin",
                Box::new(|file| file["bundled"]["script"] = json!("Cyrillic")),
            ),
            ("an upper-case ID", id("UK")),
            ("a one-letter ID", id("u")),
            ("a four-letter ID", id("ukra")),
            ("a one-letter subtag", id("uk-x")),
            ("a subtag of 9 letters", id("uk-abcdefghi")),
            ("an underscore", id("uk_UA")),
            ("an ID of 33 bytes", id("uk-abcdefgh-abcdefgh-abcdefgh-abc")),
            ("an empty name", first(|entry| entry["name"] = json!(""))),
            (
                "a name of 65 code points",
                first(|entry| entry["name"] = json!("a".repeat(65))),
            ),
            (
                "an empty licence value",
                first(|entry| entry["license"] = json!("")),
            ),
            (
                "a licence value of 129 bytes",
                first(|entry| entry["license"] = json!("x".repeat(129))),
            ),
            (
                "an entry of another commit",
                first(|entry| entry["commit"] = json!("0".repeat(40))),
            ),
            (
                "a file URL of another host",
                first(|entry| entry["files"][0]["url"] = json!("https://example.test/index.aff")),
            ),
            (
                "an http URL",
                first(|entry| {
                    let url = entry["files"][2]["url"]
                        .as_str()
                        .expect("url")
                        .replacen("https:", "http:", 1);
                    entry["files"][2]["url"] = json!(url);
                }),
            ),
            (
                "a file of 0 bytes",
                first(|entry| entry["files"][0]["size"] = json!(0)),
            ),
            (
                "a file above 12 MiB",
                first(|entry| entry["files"][1]["size"] = json!(12_582_913)),
            ),
            (
                "files above 12 MiB together",
                first(|entry| entry["files"][1]["size"] = json!(12_582_912)),
            ),
            (
                "a fractional size",
                first(|entry| entry["files"][0]["size"] = json!(10.5)),
            ),
            (
                "a short SHA-256",
                first(|entry| entry["files"][0]["sha256"] = json!("abc")),
            ),
            (
                "an upper-case SHA-256",
                first(|entry| entry["files"][0]["sha256"] = json!("A".repeat(64))),
            ),
            (
                "a file field more",
                first(|entry| entry["files"][0]["extra"] = json!(1)),
            ),
            (
                "swapped files",
                first(|entry| entry["files"].as_array_mut().expect("files").swap(0, 1)),
            ),
            (
                "a licence document missing from the files",
                first(|entry| entry["licences"] = json!(["licence"])),
            ),
            (
                "a licence form outside the list",
                first(|entry| entry["licences"] = json!(["license", "license"])),
            ),
            (
                "no licence document",
                first(|entry| {
                    entry["licences"] = json!([]);
                    entry["files"].as_array_mut().expect("files").truncate(2);
                }),
            ),
            (
                "a repeated ID",
                Box::new(|file| {
                    let entries = file["entries"].as_array_mut().expect("entries");
                    entries[1] = entries[0].clone();
                }),
            ),
            ("an en entry", id("en")),
            (
                "names out of order",
                Box::new(|file| file["entries"].as_array_mut().expect("entries").swap(0, 1)),
            ),
        ];
        for (name, edit) in refused {
            let mut broken = file.clone();
            edit(&mut broken);
            assert_eq!(parse_catalog(&broken.to_string()), None, "{name}");
        }
        let accepted: Vec<(&str, Edit)> = vec![
            ("an ID of 32 bytes", id("uk-abcdefgh-abcdefgh-abcdefgh-ab")),
            (
                "a name of 64 code points",
                first(|entry| entry["name"] = json!("a".repeat(64))),
            ),
            (
                "a licence value of 128 bytes",
                first(|entry| entry["license"] = json!("x".repeat(128))),
            ),
        ];
        for (name, edit) in accepted {
            let mut edited = file.clone();
            edit(&mut edited);
            assert!(parse_catalog(&edited.to_string()).is_some(), "{name}");
        }
        // Contract Δ5: at most 92 entries.
        for (count, fits) in [(92, true), (93, false)] {
            let mut bounded = file.clone();
            let template = file["entries"][0].clone();
            let entries: Vec<Value> = (0..count)
                .map(|n| {
                    let mut entry = template.clone();
                    set_id(&mut entry, prefix, &format!("aa-x{n:03}"));
                    entry["name"] = json!(format!("N{n:03}"));
                    entry
                })
                .collect();
            bounded["entries"] = json!(entries);
            assert_eq!(
                parse_catalog(&bounded.to_string()).is_some(),
                fits,
                "{count}"
            );
        }
    }

    #[test]
    fn more_than_256_key_files_load_as_none_and_an_invalid_or_repeated_entry_is_dropped() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let entry = |n: usize, remote: &str| json!({ "worktreeKey": format!("{n:064x}"), "remote": remote, "path": fixture.path("id.ppk") });
        let full: Vec<Value> = (0..KEY_FILE_ENTRIES).map(|n| entry(n, "origin")).collect();
        std::fs::write(&path, json!({ "remoteKeyFiles": full }).to_string()).expect("write");
        assert_eq!(load(&path).sync.remote_key_files.len(), KEY_FILE_ENTRIES);
        let over: Vec<Value> = (0..=KEY_FILE_ENTRIES).map(|n| entry(n, "origin")).collect();
        std::fs::write(&path, json!({ "remoteKeyFiles": over }).to_string()).expect("write");
        assert!(load(&path).sync.remote_key_files.is_empty(), "257 entries");
        let mixed = json!({ "remoteKeyFiles": [
            entry(1, "origin"),
            entry(1, ""),
            { "worktreeKey": "ABC", "remote": "origin", "path": fixture.path("id.ppk") },
            { "worktreeKey": format!("{:064x}", 2), "remote": "origin", "path": "id.ppk" },
            { "worktreeKey": format!("{:064x}", 1), "remote": "origin", "path": fixture.path("later.ppk") },
            entry(3, "team/upstream"),
        ] });
        std::fs::write(&path, mixed.to_string()).expect("write");
        assert_eq!(
            load(&path).sync.remote_key_files,
            vec![
                KeyFile {
                    worktree_key: format!("{:064x}", 1),
                    remote: "origin".to_string(),
                    path: fixture.path("id.ppk"),
                },
                KeyFile {
                    worktree_key: format!("{:064x}", 3),
                    remote: "team/upstream".to_string(),
                    path: fixture.path("id.ppk"),
                },
            ]
        );
    }

    #[test]
    fn a_key_file_replaces_the_entry_of_its_pair_and_a_257th_pair_is_refused() {
        let mut sync = SyncSettings::default();
        let file = |n: usize, remote: &str, name: &str| KeyFile {
            worktree_key: format!("{n:064x}"),
            remote: remote.to_string(),
            path: PathBuf::from(format!("C:\\keys\\{name}.ppk")),
        };
        for n in 0..KEY_FILE_ENTRIES {
            assert!(set_key_file(&mut sync, file(n, "origin", "a")));
        }
        assert!(
            set_key_file(&mut sync, file(7, "origin", "b")),
            "a replacement"
        );
        assert_eq!(
            key_file(&sync, &format!("{:064x}", 7), "origin"),
            Some(Path::new("C:\\keys\\b.ppk"))
        );
        assert!(
            !set_key_file(&mut sync, file(7, "upstream", "c")),
            "a new pair above 256"
        );
        assert_eq!(sync.remote_key_files.len(), KEY_FILE_ENTRIES);
        assert_eq!(key_file(&sync, &format!("{:064x}", 7), "upstream"), None);
    }

    fn key_entry(n: usize, remote: &str, name: &str) -> KeyFile {
        KeyFile {
            worktree_key: format!("{n:064x}"),
            remote: remote.to_string(),
            path: PathBuf::from(format!("C:\\keys\\{name}.ppk")),
        }
    }

    /// Feature 022 contract Δ5: a rename moves the listed keys and replaces their `to` entries. Other keys and remotes stay.
    #[test]
    fn a_key_file_move_replaces_the_new_name_of_each_moved_key_and_a_remove_deletes_only_listed_keys()
     {
        let entries = vec![
            key_entry(1, "a/b", "old-new"),
            key_entry(1, "a", "one"),
            key_entry(2, "a", "two"),
            key_entry(2, "c", "c"),
            key_entry(3, "a", "three"),
            key_entry(3, "a/b", "kept"),
        ];
        let (one, two) = (format!("{:064x}", 1), format!("{:064x}", 2));
        let mut sync = SyncSettings {
            remote_key_files: entries.clone(),
            ..SyncSettings::default()
        };
        assert_eq!(
            move_key_files(&mut sync, &[&one, &two], "a", Some("a/b")),
            2
        );
        assert_eq!(
            sync.remote_key_files,
            [
                key_entry(1, "a/b", "one"),
                key_entry(2, "a/b", "two"),
                key_entry(2, "c", "c"),
                key_entry(3, "a", "three"),
                key_entry(3, "a/b", "kept"),
            ]
        );
        let mut sync = SyncSettings {
            remote_key_files: entries.clone(),
            ..SyncSettings::default()
        };
        assert_eq!(move_key_files(&mut sync, &[&one, &two], "a", None), 2);
        assert_eq!(
            sync.remote_key_files,
            [
                key_entry(1, "a/b", "old-new"),
                key_entry(2, "c", "c"),
                key_entry(3, "a", "three"),
                key_entry(3, "a/b", "kept"),
            ]
        );
        assert_eq!(move_key_files(&mut sync, &[&one], "absent", Some("a")), 0);
        assert_eq!(sync.remote_key_files.len(), 4, "no hit keeps every entry");
    }

    /// Feature 022 contract Δ5: a failed settings write keeps the entries in memory and on disk. A good write saves them.
    #[test]
    fn a_failed_key_file_write_keeps_every_entry_and_a_good_write_saves_the_move() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let mut settings = Settings::default();
        settings.sync.remote_key_files = vec![key_entry(1, "a", "one"), key_entry(1, "b", "b")];
        save(&path, &settings).expect("save");
        let (bytes, before) = (std::fs::read(&path).expect("read"), settings.clone());
        let key = format!("{:064x}", 1);
        for stage in [Stage::Write, Stage::Flush] {
            let fault = Some((stage, ERROR_DISK_FULL));
            assert_eq!(
                save_key_files_with(&path, &mut settings, &[&key], "a", Some("b"), fault),
                None,
                "{stage:?}"
            );
            assert_eq!(settings, before, "{stage:?}");
            assert_eq!(std::fs::read(&path).expect("read"), bytes, "{stage:?}");
        }
        assert_eq!(
            save_key_files(&path, &mut settings, &[&key], "a", Some("b")),
            Some(1)
        );
        assert_eq!(settings.sync.remote_key_files, [key_entry(1, "b", "one")]);
        assert_eq!(
            load(&path).sync.remote_key_files,
            [key_entry(1, "b", "one")]
        );
    }

    #[test]
    fn each_write_replaces_the_whole_file_and_leaves_no_temporary_file() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        std::fs::write(&path, "x".repeat(64 * 1024)).expect("write");
        let settings = full_settings(&fixture);
        save(&path, &settings).expect("save");
        assert_eq!(load(&path), settings);
        let cleared = Settings {
            git: None,
            ..settings
        };
        save(&path, &cleared).expect("save");
        assert_eq!(load(&path), cleared, "a cleared entry does not survive");
        assert_eq!(entries(&fixture.0), ["settings.json"]);
    }

    #[test]
    fn a_failed_write_leaves_the_previous_file_and_no_temporary_file() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let previous = full_settings(&fixture);
        save(&path, &previous).expect("save");
        let bytes = std::fs::read(&path).expect("read");
        let writable = std::fs::metadata(&path).expect("metadata").permissions();
        let mut read_only = writable.clone();
        read_only.set_readonly(true);
        std::fs::set_permissions(&path, read_only).expect("read-only");
        let result = save(&path, &Settings::default());
        std::fs::set_permissions(&path, writable).expect("writable");
        assert!(result.is_err(), "a read-only file refuses the replacement");
        assert_eq!(std::fs::read(&path).expect("read"), bytes);
        assert_eq!(entries(&fixture.0), ["settings.json"]);
    }

    // ---- Recent repositories (contract §3 "Recent repositories") ----

    fn key(n: usize) -> String {
        format!("{n:064x}")
    }

    fn at(minute: usize) -> String {
        format!("2026-10-11T10:{minute:02}:00.000000000Z")
    }

    fn recent_keys(settings: &Settings) -> Vec<String> {
        settings
            .recent
            .iter()
            .map(|entry| entry.worktree_key.clone())
            .collect()
    }

    #[test]
    fn a_registration_stores_the_root_the_key_and_the_time_and_a_load_issues_new_entry_ids() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let mut settings = full_settings(&fixture);
        remember_recent(&mut settings, fixture.path("repo"), key(1), at(1));
        save(&path, &settings).expect("save");
        let file: Value =
            serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
        assert_eq!(
            file["recentRepositories"],
            json!([{ "worktreeRoot": fixture.path("repo"), "worktreeKey": key(1), "openedAt": at(1) }]),
            "the file stores no entry ID"
        );
        let loaded = load(&path);
        let [entry] = loaded.recent.as_slice() else {
            panic!("one entry: {:?}", loaded.recent);
        };
        assert_eq!(
            (&entry.worktree_root, &entry.worktree_key, &entry.opened_at),
            (&fixture.path("repo"), &key(1), &at(1))
        );
        assert!(is_identifier(&entry.entry_id), "{}", entry.entry_id);
        assert_ne!(entry.entry_id, settings.recent[0].entry_id);
        assert_eq!(
            loaded.last_repository, settings.last_repository,
            "the last repository stays"
        );
    }

    #[test]
    fn one_worktree_key_keeps_one_entry_and_entry_21_removes_the_oldest() {
        let mut settings = Settings::default();
        for n in 0..20 {
            remember_recent(
                &mut settings,
                PathBuf::from(format!("C:\\repo{n}")),
                key(n),
                at(n),
            );
        }
        let oldest = settings.recent.last().expect("entry").entry_id.clone();
        let replaced = settings.recent[14].entry_id.clone();
        assert_eq!(settings.recent[14].worktree_key, key(5));
        // The other WSL prefix of one folder gives the same key (contract §3 "Worktree key").
        let wsl = PathBuf::from(r"\\wsl$\Ubuntu\home\me\repo5");
        remember_recent(&mut settings, wsl.clone(), key(5), at(30));
        assert_eq!(settings.recent.len(), 20, "a replacement adds no entry");
        assert_eq!(
            (
                &settings.recent[0].worktree_root,
                &settings.recent[0].worktree_key
            ),
            (&wsl, &key(5))
        );
        assert_eq!(
            recent_keys(&settings)
                .iter()
                .filter(|k| **k == key(5))
                .count(),
            1
        );
        assert!(
            !forget_recent(&mut settings, &replaced),
            "the ID of a replaced entry is unknown"
        );
        remember_recent(&mut settings, PathBuf::from("C:\\repo20"), key(20), at(31));
        assert_eq!(settings.recent.len(), 20);
        assert!(
            !recent_keys(&settings).contains(&key(0)),
            "the oldest openedAt goes"
        );
        assert!(
            !forget_recent(&mut settings, &oldest),
            "the ID of a removed entry is unknown"
        );
        let times: Vec<&str> = settings
            .recent
            .iter()
            .map(|e| e.opened_at.as_str())
            .collect();
        let mut newest_first = times.clone();
        newest_first.sort_unstable_by(|a, b| b.cmp(a));
        assert_eq!(times, newest_first);
    }

    #[test]
    fn a_removal_takes_only_that_entry() {
        let mut settings = Settings::default();
        remember_recent(&mut settings, PathBuf::from("C:\\a"), key(1), at(1));
        remember_recent(&mut settings, PathBuf::from("C:\\b"), key(2), at(2));
        let unknown = "0f0f0f0f-0000-4000-8000-0000000000ff";
        assert!(!forget_recent(&mut settings, unknown));
        assert_eq!(recent_keys(&settings), [key(2), key(1)]);
        let first = settings.recent[1].entry_id.clone();
        assert!(forget_recent(&mut settings, &first));
        assert_eq!(recent_keys(&settings), [key(2)]);
    }

    #[test]
    fn the_list_holds_the_stored_root_and_its_route_location_newest_first() {
        let mut settings = Settings::default();
        let wsl = r"\\wsl.localhost\Ubuntu-24.04\home\me\repo";
        remember_recent(&mut settings, PathBuf::from("C:\\src\\repo"), key(1), at(1));
        remember_recent(&mut settings, PathBuf::from(wsl), key(2), at(2));
        let ids: Vec<&str> = settings
            .recent
            .iter()
            .map(|e| e.entry_id.as_str())
            .collect();
        assert_eq!(
            recent_list(&settings, Some(&key(1))),
            json!({ "entries": [
                { "entryId": ids[0], "path": wsl, "location": { "kind": "wsl", "distro": "Ubuntu-24.04" }, "openedAt": at(2), "current": false },
                { "entryId": ids[1], "path": "C:\\src\\repo", "location": { "kind": "native" }, "openedAt": at(1), "current": true },
            ] })
        );
        let currents = |current: Option<&str>| -> Vec<Value> {
            let list = recent_list(&settings, current);
            list["entries"]
                .as_array()
                .expect("entries")
                .iter()
                .map(|e| e["current"].clone())
                .collect()
        };
        assert_eq!(
            currents(None),
            [json!(false), json!(false)],
            "no open workspace"
        );
        assert_eq!(currents(Some(&key(3))), [json!(false), json!(false)]);
        assert_eq!(
            recent_list(&Settings::default(), None),
            json!({ "entries": [] })
        );
    }

    #[test]
    fn invalid_recent_entries_load_without_them_and_a_repeated_key_keeps_the_newest() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        let entry = |root: &str, key: String, opened_at: String| json!({ "worktreeRoot": root, "worktreeKey": key, "openedAt": opened_at });
        let mut file = settings_json(&fixture);
        file["recentRepositories"] = json!([
            entry("C:\\old", key(1), at(1)),
            entry("relative\\repo", key(2), at(2)),
            entry("C:\\upper", key(3).to_uppercase().replace('0', "A"), at(3)),
            entry("C:\\local", key(4), "2026-10-11T10:04:00+02:00".to_string()),
            entry("C:\\new", key(1), at(5)),
            json!("C:\\text"),
        ]);
        std::fs::write(&path, file.to_string()).expect("write");
        let loaded = load(&path);
        let roots: Vec<&Path> = loaded
            .recent
            .iter()
            .map(|e| e.worktree_root.as_path())
            .collect();
        assert_eq!(roots, [Path::new("C:\\new")]);
        assert_eq!(loaded.git, full_settings(&fixture).git);
    }

    // ---- Window bounds ----

    const WORK_AREA: Bounds = Bounds {
        x: 0,
        y: 0,
        width: 1920,
        height: 1040,
    };

    fn bounds(x: i32, y: i32, width: i32, height: i32) -> Bounds {
        Bounds {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn bounds_inside_the_work_area_stay_unchanged() {
        let stored = bounds(100, 50, 1280, 800);
        assert_eq!(clamp(Some(stored), WORK_AREA), Ok(stored));
    }

    #[test]
    fn bounds_larger_than_the_work_area_shrink_to_it() {
        let area = bounds(-1920, 0, 1600, 900);
        assert_eq!(clamp(Some(bounds(-1900, 10, 2400, 1400)), area), Ok(area));
    }

    #[test]
    fn bounds_outside_the_work_area_move_into_it() {
        assert_eq!(
            clamp(Some(bounds(1500, 900, 1280, 800)), WORK_AREA),
            Ok(bounds(640, 240, 1280, 800)),
            "past the right and bottom edges"
        );
        assert_eq!(
            clamp(Some(bounds(-3000, -500, 1280, 800)), WORK_AREA),
            Ok(bounds(0, 0, 1280, 800)),
            "on a display that is gone"
        );
    }

    #[test]
    fn bounds_below_the_native_minimum_grow_to_it() {
        assert_eq!(
            clamp(Some(bounds(10, 10, 300, 200)), WORK_AREA),
            Ok(bounds(10, 10, 720, 480))
        );
    }

    #[test]
    fn without_stored_bounds_the_default_size_fits_into_the_work_area() {
        let placed = clamp(None, WORK_AREA).expect("fits");
        assert_eq!((placed.width, placed.height), DEFAULT_SIZE);
        let small = bounds(100, 0, 1000, 700);
        let placed = clamp(None, small).expect("fits");
        assert_eq!((placed.width, placed.height), (1000, 700));
        assert!(placed.x >= small.x && placed.y >= small.y);
        assert!(placed.x + placed.width <= small.x + small.width);
        assert!(placed.y + placed.height <= small.y + small.height);
    }

    #[test]
    fn a_work_area_that_cannot_fit_720_by_480_is_insufficient() {
        assert_eq!(MINIMUM_SIZE, (720, 480));
        let stored = Some(bounds(0, 0, 1280, 800));
        assert_eq!(
            clamp(stored, bounds(0, 0, 719, 1000)),
            Err(InsufficientWorkArea)
        );
        assert_eq!(
            clamp(stored, bounds(0, 0, 1000, 479)),
            Err(InsufficientWorkArea)
        );
        assert_eq!(
            clamp(None, bounds(0, 0, 719, 479)),
            Err(InsufficientWorkArea)
        );
        assert_eq!(
            clamp(stored, bounds(0, 0, 720, 480)),
            Ok(bounds(0, 0, 720, 480))
        );
    }

    // ---- Recovery markers ----

    struct Repository {
        worktree: PathBuf,
        common: PathBuf,
    }

    fn repository(fixture: &Fixture, name: &str) -> Repository {
        let worktree = folder(fixture, name);
        let common = folder(fixture, &format!("{name}\\.git"));
        Repository { worktree, common }
    }

    fn started<'a>(repository: &'a Repository, operation_id: &'a str) -> Started<'a> {
        Started {
            operation_id,
            kind: "commit",
            worktree_root: &repository.worktree,
            common_directory: &repository.common,
            background: false,
        }
    }

    fn marker_id(reply: StartedReply) -> String {
        match reply {
            StartedReply::Marker { marker_id, .. } => marker_id,
            other => panic!("expected a marker ID, got {other:?}"),
        }
    }

    fn name_of(repository: &Repository) -> String {
        mutex_name(&crate::bootstrap::PhysicalIdentity::Windows(
            read_identity(&repository.common).expect("identity"),
        ))
    }

    /// A marker file in the handshake form, written as another instance would leave it.
    fn write_marker(recovery: &Path, repository: &Repository, n: u32, padding: usize) -> String {
        let id = format!("0f0f0f0f-0000-4000-8000-{n:012}");
        let marker = json!({
            "markerId": id,
            "kind": "applyHunk",
            "startedAt": format!("2026-01-01T00:{:02}:{:02}Z", n / 60, n % 60),
            "worktreeRoot": repository.worktree,
            "commonDirectory": repository.common,
            "commonIdentity": identity_reply(&repository.common),
        });
        let text = format!("{marker}{}", " ".repeat(padding));
        std::fs::write(recovery.join(format!("{id}.json")), text).expect("write marker");
        id
    }

    #[test]
    fn the_mutex_name_is_local_and_holds_a_sha_256_of_the_identity() {
        let first = Identity {
            volume_serial: 1,
            file_id: [2; 16],
        };
        let second = Identity {
            volume_serial: 1,
            file_id: [3; 16],
        };
        let (first, second) = (
            crate::bootstrap::PhysicalIdentity::Windows(first),
            crate::bootstrap::PhysicalIdentity::Windows(second),
        );
        let name = mutex_name(&first);
        let hex = name
            .strip_prefix("Local\\Arbareto-mutation-")
            .expect("the Local prefix");
        assert_eq!(hex.len(), 64);
        assert!(
            hex.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
        assert_eq!(mutex_name(&first), name, "stable");
        assert_ne!(mutex_name(&second), name, "another identity");
    }

    /// gaps.md W2: the identity text and its SHA-256 match the contract vector of the service `worktreeKey`.
    #[test]
    fn the_wsl_identity_text_and_key_match_the_contract_vector() {
        let identity = crate::bootstrap::PhysicalIdentity::Wsl(crate::wsl::WslIdentity {
            guid: "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}".to_string(),
            file_system_id: "fedc9aa3bd65bc57".to_string(),
            inode: "2".to_string(),
        });
        assert_eq!(
            identity.text(),
            "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}:fedc9aa3bd65bc57:2"
        );
        assert_eq!(
            mutex_name(&identity),
            "Local\\Arbareto-mutation-d35b7df970a300771b81b46358abc1283b4307e394398f6097f740d0b6c495f6"
        );
    }

    #[test]
    fn started_writes_one_marker_file_with_the_common_directory_identity() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let id = marker_id(markers.started_with(
            &started(&repository, "op-1"),
            markers.epoch(),
            &native_identity,
        ));
        assert!(is_identifier(&id), "{id}");
        assert_eq!(entries(&recovery), [format!("{id}.json")]);
        let file: Value = serde_json::from_slice(
            &std::fs::read(recovery.join(format!("{id}.json"))).expect("read marker"),
        )
        .expect("marker JSON");
        assert_eq!(
            keys(&file),
            sorted(&[
                "markerId",
                "kind",
                "startedAt",
                "worktreeRoot",
                "commonDirectory",
                "commonIdentity"
            ])
        );
        assert_eq!(file["markerId"], json!(id));
        assert_eq!(file["kind"], json!("commit"));
        assert_eq!(file["worktreeRoot"], json!(repository.worktree));
        assert_eq!(file["commonDirectory"], json!(repository.common));
        assert_eq!(file["commonIdentity"], identity_reply(&repository.common));
        assert!(utc_time(file["startedAt"].as_str().expect("startedAt")).is_some());
        let scan = markers.scan();
        assert_eq!(scan.unloaded, 0);
        assert_eq!(scan.markers.len(), 1);
        assert_eq!(scan.markers[0].handshake(), file);
        assert!(
            std::fs::remove_file(recovery.join(format!("{id}.json"))).is_err(),
            "the shell keeps the file open without delete sharing"
        );
    }

    #[test]
    fn a_mutex_that_another_process_holds_gives_busy_and_no_file() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let holder = start(&["mutex", &name_of(&repository), "hold"]);
        assert_eq!(holder.lines.wait("MUTEX", WAIT), "taken");
        assert_eq!(
            markers.started_with(
                &started(&repository, "op-1"),
                markers.epoch(),
                &native_identity
            ),
            StartedReply::Busy { reason: None }
        );
        assert_eq!(entries(&recovery), Vec::<String>::new());
    }

    #[test]
    fn an_abandoned_mutex_counts_as_taken() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let markers = Markers::open(&fixture.path("recovery"));
        let holder = start(&["mutex", &name_of(&repository), "exit"]);
        assert_eq!(holder.lines.wait("MUTEX", WAIT), "taken");
        assert!(
            exits_within(holder.handle(), WAIT),
            "the holder exits without a release"
        );
        marker_id(markers.started_with(
            &started(&repository, "op-1"),
            markers.epoch(),
            &native_identity,
        ));
    }

    #[test]
    fn ended_releases_the_mutex_and_keeps_the_marker_file() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let name = name_of(&repository);
        let first = marker_id(markers.started_with(
            &started(&repository, "op-1"),
            markers.epoch(),
            &native_identity,
        ));
        assert!(!mutex_is_free(&name), "started holds the mutex");
        markers.ended("op-1");
        assert!(mutex_is_free(&name), "ended releases the mutex");
        assert_eq!(entries(&recovery), [format!("{first}.json")]);
        let second = marker_id(markers.started_with(
            &started(&repository, "op-2"),
            markers.epoch(),
            &native_identity,
        ));
        assert_ne!(first, second);
        markers.ended("op-2");
    }

    #[test]
    fn a_marker_that_a_running_instance_holds_is_skipped_until_it_exits() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = folder(&fixture, "recovery");
        let id = write_marker(&recovery, &repository, 1, 0);
        let path = recovery.join(format!("{id}.json"));
        let holder = start(&["file", &path.to_string_lossy()]);
        assert_eq!(holder.lines.wait("FILE", WAIT), "open");
        let markers = Markers::open(&recovery);
        let scan = markers.scan();
        assert_eq!(
            scan.markers,
            Vec::new(),
            "the running instance owns the file"
        );
        assert_eq!(scan.unloaded, 0);
        drop(holder);
        let scan = markers.scan();
        assert_eq!(scan.markers.len(), 1);
        assert_eq!(scan.markers[0].marker_id, id);
        assert_eq!(scan.markers[0].kind, "applyHunk");
        assert_eq!(scan.markers[0].worktree_root, repository.worktree);
        assert_eq!(scan.markers[0].common_directory, repository.common);
        assert_eq!(
            scan.markers[0].common_identity,
            crate::bootstrap::PhysicalIdentity::Windows(
                read_identity(&repository.common).expect("identity")
            )
        );
        assert!(
            std::fs::remove_file(&path).is_err(),
            "this shell now owns the file"
        );
    }

    #[test]
    fn resolved_deletes_the_marker_file() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let id = marker_id(markers.started_with(
            &started(&repository, "op-1"),
            markers.epoch(),
            &native_identity,
        ));
        markers.ended("op-1");
        markers.resolved(&id);
        assert_eq!(entries(&recovery), Vec::<String>::new());
        assert_eq!(markers.scan().markers, Vec::new());
    }

    #[test]
    fn sixty_five_markers_load_the_64_oldest_and_report_one_unloaded_file() {
        assert_eq!((MARKER_LIMIT, MARKER_BYTES), (64, 4096));
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = folder(&fixture, "recovery");
        let ids: Vec<String> = (0..65)
            .map(|n| write_marker(&recovery, &repository, n, 0))
            .collect();
        let markers = Markers::open(&recovery);
        let scan = markers.scan();
        assert_eq!(scan.unloaded, 1, "the limit result");
        let mut loaded: Vec<String> = scan.markers.iter().map(|m| m.marker_id.clone()).collect();
        loaded.sort();
        assert_eq!(loaded, ids[..64], "the newest marker stays unloaded");
        markers.resolved(&ids[0]);
        let scan = markers.scan();
        assert_eq!(scan.unloaded, 0, "the rescan finds 64 files");
        assert_eq!(scan.markers.len(), 64);
    }

    #[test]
    fn a_marker_above_4_kib_is_damaged_and_not_unloaded() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = folder(&fixture, "recovery");
        let small = write_marker(&recovery, &repository, 1, 0);
        let large = write_marker(&recovery, &repository, 2, MARKER_BYTES);
        let scan = Markers::open(&recovery).scan();
        assert_eq!(scan.unloaded, 0, "a damaged marker is not the limit result");
        assert_eq!(scan.markers.len(), 1);
        assert_eq!(scan.markers[0].marker_id, small);
        assert_eq!(scan.damaged.len(), 1);
        assert_eq!(scan.damaged[0].file_name, format!("{large}.json"));
        assert!(is_identifier(&scan.damaged[0].marker_id));
        assert_eq!(
            scan.damaged[0].handshake(),
            json!({ "markerId": scan.damaged[0].marker_id, "fileName": format!("{large}.json") })
        );
    }

    #[test]
    fn a_damaged_marker_keeps_its_id_and_its_file_in_a_rescan() {
        let fixture = Fixture::new();
        let recovery = folder(&fixture, "recovery");
        std::fs::write(recovery.join("broken.json"), "{").expect("write");
        let markers = Markers::open(&recovery);
        let first = markers.scan().damaged;
        assert_eq!(first.len(), 1);
        assert_eq!(markers.scan().damaged, first, "the same ID in the rescan");
        assert!(
            std::fs::remove_file(recovery.join("broken.json")).is_err(),
            "the shell keeps the damaged file open without delete sharing"
        );
    }

    #[test]
    fn above_64_damaged_files_the_scan_lists_64_in_file_name_order() {
        let fixture = Fixture::new();
        let recovery = folder(&fixture, "recovery");
        let names: Vec<String> = (0..65).map(|n| format!("damaged-{n:02}.json")).collect();
        for name in names.iter().rev() {
            std::fs::write(recovery.join(name), "not JSON").expect("write");
        }
        let markers = Markers::open(&recovery);
        let scan = markers.scan();
        assert_eq!(scan.unloaded, 0);
        let listed: Vec<&str> = scan.damaged.iter().map(|d| d.file_name.as_str()).collect();
        assert_eq!(listed, names[..64]);
        assert!(markers.dismiss_damaged(&scan.damaged[0].marker_id, |_| true));
        let listed: Vec<String> = markers
            .scan()
            .damaged
            .into_iter()
            .map(|d| d.file_name)
            .collect();
        assert_eq!(listed, names[1..], "a dismissal frees a place");
    }

    #[test]
    fn a_damaged_marker_is_deleted_only_after_an_accepted_confirmation() {
        let fixture = Fixture::new();
        let recovery = folder(&fixture, "recovery");
        std::fs::write(recovery.join("broken.json"), "{").expect("write");
        let markers = Markers::open(&recovery);
        let damaged = markers.scan().damaged.remove(0);
        assert_eq!(markers.damaged(&damaged.marker_id), Some(damaged.clone()));
        assert_eq!(markers.get(&damaged.marker_id), None, "not a loaded marker");
        assert!(
            !markers.dismiss_damaged(&damaged.marker_id, |_| false),
            "declined"
        );
        assert_eq!(entries(&recovery), ["broken.json"]);
        let mut shown = None;
        assert!(
            markers.dismiss_damaged(&damaged.marker_id, |shown_damaged| {
                shown = Some(shown_damaged.file_name.clone());
                true
            })
        );
        assert_eq!(shown.as_deref(), Some("broken.json"));
        assert_eq!(entries(&recovery), Vec::<String>::new());
        assert_eq!(markers.damaged(&damaged.marker_id), None);
        assert!(markers.scan().damaged.is_empty());
    }

    #[test]
    fn an_injected_write_or_flush_failure_gives_its_class_and_no_file() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let name = name_of(&repository);
        let cases = [
            (ERROR_DISK_FULL, StartedFailureFailure::DiskFull),
            (ERROR_HANDLE_DISK_FULL, StartedFailureFailure::DiskFull),
            (ERROR_ACCESS_DENIED, StartedFailureFailure::AccessDenied),
            (ERROR_INVALID_PARAMETER, StartedFailureFailure::Other),
        ];
        for stage in [Stage::Write, Stage::Flush] {
            for (os_error, failure) in cases {
                markers.fail_next(stage, os_error);
                assert_eq!(
                    markers.started_with(
                        &started(&repository, "op-1"),
                        markers.epoch(),
                        &native_identity
                    ),
                    StartedReply::Failure {
                        failure,
                        folder: recovery.clone()
                    },
                    "{stage:?} {os_error}"
                );
                assert_eq!(
                    entries(&recovery),
                    Vec::<String>::new(),
                    "{stage:?} {os_error}"
                );
                assert!(mutex_is_free(&name), "a failure releases the mutex");
            }
        }
    }

    #[test]
    fn an_unreadable_common_directory_identity_gives_failure_other() {
        let fixture = Fixture::new();
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let absent = Repository {
            worktree: fixture.path("gone"),
            common: fixture.path("gone\\.git"),
        };
        assert_eq!(
            markers.started_with(&started(&absent, "op-1"), markers.epoch(), &native_identity),
            StartedReply::Failure {
                failure: StartedFailureFailure::Other,
                folder: recovery.clone()
            }
        );
        assert_eq!(entries(&recovery), Vec::<String>::new());
    }

    #[test]
    fn a_started_of_an_older_epoch_takes_no_mutex_and_writes_no_marker() {
        let fixture = Fixture::new();
        let recovery = fixture.path("recovery");
        let repository = repository(&fixture, "repo");
        let markers = Markers::open(&recovery);
        let epoch = markers.epoch();
        markers.service_exited();
        assert_eq!(
            markers.started_with(&started(&repository, "op-1"), epoch, &native_identity),
            StartedReply::Failure {
                failure: StartedFailureFailure::Other,
                folder: recovery.clone()
            },
            "a service exit came after the frame read (T314 review fix 3)"
        );
        assert_eq!(entries(&recovery), Vec::<String>::new(), "no marker");
        marker_id(markers.started_with(
            &started(&repository, "op-2"),
            markers.epoch(),
            &native_identity,
        ));
        markers.ended("op-2");
    }

    #[test]
    fn the_marker_reply_carries_the_identity_that_named_the_mutex() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let markers = Markers::open(&fixture.path("recovery"));
        let StartedReply::Marker { identity, .. } = markers.started_with(
            &started(&repository, "op-1"),
            markers.epoch(),
            &native_identity,
        ) else {
            panic!("expected a marker");
        };
        assert_eq!(
            identity,
            crate::bootstrap::PhysicalIdentity::Windows(
                read_identity(&repository.common).expect("identity")
            )
        );
        assert_eq!(mutex_name(&identity), name_of(&repository));
        markers.ended("op-1");
    }

    #[test]
    fn a_stored_path_with_a_device_prefix_is_refused() {
        for device in [
            r"\\.\pipe\git",
            "//./pipe/git",
            r"\/.\C:\repo",
            r"\\?\C:\repo",
            r"\\?\UNC\server\share\repo",
            r"\\server",
            r"\\server\",
            r"\\.",
        ] {
            assert_eq!(channel_path(&json!(device)), None, "{device}");
        }
        for accepted in [
            r"C:\repo",
            "C:/repo",
            r"\\server\share\repo",
            "//server/share/repo",
        ] {
            assert!(channel_path(&json!(accepted)).is_some(), "{accepted}");
        }
    }

    #[test]
    fn the_started_replies_have_the_contract_shapes() {
        let call = "0f0f0f0f-0000-4000-8000-0000000000aa";
        let marker = "0f0f0f0f-0000-4000-8000-0000000000ab";
        assert_eq!(
            StartedReply::Marker {
                marker_id: marker.to_string(),
                identity: crate::bootstrap::PhysicalIdentity::Windows(Identity {
                    volume_serial: 1,
                    file_id: [2; 16]
                })
            }
            .reply(call),
            json!({ "type": "started", "callId": call, "markerId": marker })
        );
        assert_eq!(
            StartedReply::Busy { reason: None }.reply(call),
            json!({ "type": "started", "callId": call, "busy": true })
        );
        assert_eq!(
            StartedReply::Busy {
                reason: Some(StartedBusyReason::Yield)
            }
            .reply(call),
            json!({ "type": "started", "callId": call, "busy": true, "reason": "yield" })
        );
        assert_eq!(
            StartedReply::Failure {
                failure: StartedFailureFailure::DiskFull,
                folder: PathBuf::from("C:\\data\\recovery")
            }
            .reply(call),
            json!({ "type": "started", "callId": call, "failure": "disk-full", "folder": "C:\\data\\recovery" })
        );
    }

    // ---- Yield event (feature 027 contract Δ4) ----

    fn background<'a>(repository: &'a Repository, operation_id: &'a str) -> Started<'a> {
        Started {
            background: true,
            ..started(repository, operation_id)
        }
    }

    fn event_of(repository: &Repository) -> String {
        fetch_yield::event_name(&mutex_suffix(&crate::bootstrap::PhysicalIdentity::Windows(
            read_identity(&repository.common).expect("identity"),
        )))
    }

    fn started_on(markers: &Markers, request: &Started) -> StartedReply {
        markers.started_with(request, markers.epoch(), &native_identity)
    }

    /// The `operationId` of each `yield` that `markers` sends.
    fn yields(markers: &Markers) -> mpsc::Receiver<String> {
        let (sender, yields) = mpsc::channel();
        markers.set_yield(Box::new(move |operation_id| {
            let _ = sender.send(operation_id.to_string());
        }));
        yields
    }

    const YIELD_BUSY: StartedReply = StartedReply::Busy {
        reason: Some(StartedBusyReason::Yield),
    };
    const PLAIN_BUSY: StartedReply = StartedReply::Busy { reason: None };

    /// T030: only a background fetch keeps the event, from before its take to after its release.
    #[test]
    fn only_a_background_holder_keeps_the_yield_event_and_the_release_closes_it() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let markers = Markers::open(&fixture.path("recovery"));
        let (event, name) = (event_of(&repository), name_of(&repository));
        marker_id(started_on(&markers, &started(&repository, "op-1")));
        assert_eq!(fetch_yield::tests::state(&event), None, "a user holder");
        markers.ended("op-1");
        marker_id(started_on(&markers, &background(&repository, "op-2")));
        assert_eq!(
            fetch_yield::tests::state(&event),
            Some(false),
            "a background holder"
        );
        assert!(!mutex_is_free(&name));
        markers.ended("op-2");
        assert!(mutex_is_free(&name));
        assert_eq!(
            fetch_yield::tests::state(&event),
            None,
            "closed after the release"
        );
    }

    /// T030: a background take that finds the mutex held closes its event and gives plain busy.
    #[test]
    fn a_failed_background_take_closes_its_event_and_gives_plain_busy() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let holder = start(&["mutex", &name_of(&repository), "hold"]);
        assert_eq!(holder.lines.wait("MUTEX", WAIT), "taken");
        assert_eq!(
            started_on(&markers, &background(&repository, "op-1")),
            PLAIN_BUSY
        );
        assert_eq!(fetch_yield::tests::state(&event_of(&repository)), None);
        assert_eq!(entries(&recovery), Vec::<String>::new());
    }

    /// Plan step 6: only a user `started` sets the event. A background take against a background holder gives plain busy.
    #[test]
    fn a_background_take_never_sets_the_yield_event_of_another_instance() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let first = Markers::open(&fixture.path("first"));
        let second = Markers::open(&fixture.path("second"));
        let yields = yields(&first);
        marker_id(started_on(&first, &background(&repository, "op-1")));
        assert_eq!(
            started_on(&second, &background(&repository, "op-2")),
            PLAIN_BUSY
        );
        assert_eq!(
            fetch_yield::tests::state(&event_of(&repository)),
            Some(false),
            "not set"
        );
        first.ended("op-1");
        assert_eq!(yields.try_iter().count(), 0);
    }

    /// T030 and plan step 6: a user holder of another instance has no event, so a user take gets plain busy.
    #[test]
    fn a_user_take_against_a_user_holder_of_another_instance_gives_plain_busy() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let first = Markers::open(&fixture.path("first"));
        let second = Markers::open(&fixture.path("second"));
        marker_id(started_on(&first, &started(&repository, "op-1")));
        assert_eq!(
            started_on(&second, &started(&repository, "op-2")),
            PLAIN_BUSY
        );
        first.ended("op-1");
    }

    /// Plan step 6: a name that this instance holds gives plain busy at once. The event stays unset.
    #[test]
    fn a_name_that_this_instance_holds_gives_plain_busy_without_a_yield() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let markers = Markers::open(&fixture.path("recovery"));
        let yields = yields(&markers);
        marker_id(started_on(&markers, &background(&repository, "op-1")));
        assert_eq!(
            started_on(&markers, &started(&repository, "op-2")),
            PLAIN_BUSY
        );
        assert_eq!(
            fetch_yield::tests::state(&event_of(&repository)),
            Some(false),
            "not set"
        );
        markers.ended("op-1");
        assert_eq!(yields.try_iter().count(), 0);
    }

    /// T030 and T032: a user take sets the event, the holder sends one `yield` with its `operationId`,
    /// and the take gets the mutex after the release.
    #[test]
    fn a_set_yield_event_sends_one_yield_and_the_user_take_follows_the_release() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let holder = Markers::open(&fixture.path("holder"));
        let asker = Markers::open(&fixture.path("asker"));
        let yields = yields(&holder);
        marker_id(started_on(&holder, &background(&repository, "op-1")));
        let (reply, (yielded, yields)) = std::thread::scope(|scope| {
            let holder = &holder;
            // The service of the holder cancels the run. Its `ended` releases the mutex.
            let service = scope.spawn(move || {
                let yielded = yields.recv_timeout(WAIT).expect("yield");
                holder.ended(&yielded);
                (yielded, yields)
            });
            let reply = started_on(&asker, &started(&repository, "op-2"));
            (reply, service.join().expect("service"))
        });
        assert_eq!(yielded, "op-1");
        marker_id(reply);
        assert_eq!(yields.try_iter().count(), 0, "one yield");
        asker.ended("op-2");
    }

    /// 027 T067, the gap of contract Δ4 (2026-12-13): a background take that fails keeps its event open for a moment.
    /// A user take in that moment waits for the user holder. It takes the mutex on a release, else it gets busy with reason `yield`.
    #[test]
    fn a_user_take_during_a_failing_background_take_waits_for_the_user_holder() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let holder = Markers::open(&fixture.path("holder"));
        marker_id(started_on(&holder, &started(&repository, "op-1")));
        // The state between the event and the failed take of a third instance.
        let failing = fetch_yield::create(&event_of(&repository))
            .expect("event")
            .expect("a new event");
        let short = Markers::open_with(&fixture.path("short"), Duration::from_millis(50));
        assert_eq!(
            started_on(&short, &started(&repository, "op-2")),
            YIELD_BUSY
        );
        drop(failing);
        let failing = fetch_yield::create(&event_of(&repository))
            .expect("event")
            .expect("a new event");
        let asker = Markers::open(&fixture.path("asker"));
        let reply = std::thread::scope(|scope| {
            let waiting = scope.spawn(|| started_on(&asker, &started(&repository, "op-3")));
            // `take` sets the event only after it found the mutex held, and a set event always starts the wait.
            let until = Instant::now() + WAIT;
            while fetch_yield::tests::state(&event_of(&repository)) != Some(true) {
                assert!(Instant::now() < until, "the take sets the event");
                std::thread::sleep(Duration::from_millis(1));
            }
            holder.ended("op-1");
            waiting.join().expect("asker")
        });
        marker_id(reply);
        asker.ended("op-3");
        drop(failing);
    }

    /// T032: a yield wait that reaches its bound gives busy with reason `yield`. The asker keeps no mutex and no marker.
    #[test]
    fn a_yield_wait_that_reaches_its_bound_gives_busy_with_reason_yield() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let holder = Markers::open(&fixture.path("holder"));
        let asker = Markers::open_with(&fixture.path("asker"), Duration::from_millis(50));
        let yields = yields(&holder);
        marker_id(started_on(&holder, &background(&repository, "op-1")));
        assert_eq!(
            started_on(&asker, &started(&repository, "op-2")),
            YIELD_BUSY
        );
        assert_eq!(yields.recv_timeout(WAIT), Ok("op-1".to_string()));
        holder.ended("op-1");
        assert_eq!(yields.try_iter().count(), 0, "one yield");
        assert!(
            mutex_is_free(&name_of(&repository)),
            "the asker keeps no mutex"
        );
        assert_eq!(entries(&fixture.path("asker")), Vec::<String>::new());
    }

    /// T030: `WAIT_ABANDONED` counts as taken also at the end of a yield wait.
    #[test]
    fn an_abandoned_mutex_counts_as_taken_after_a_yield_wait() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let markers = Markers::open(&fixture.path("recovery"));
        let holder = start(&["holder", &name_of(&repository), &event_of(&repository)]);
        assert_eq!(holder.lines.wait("HOLDER", WAIT), "taken");
        marker_id(started_on(&markers, &started(&repository, "op-1")));
        assert_eq!(
            holder.lines.wait("HOLDER", WAIT),
            "set",
            "the yield wait ran"
        );
        assert!(
            exits_within(holder.handle(), WAIT),
            "the holder exits without a release"
        );
        markers.ended("op-1");
    }

    /// T032: neither the epoch lock nor a release waits behind a yield wait.
    #[test]
    fn a_yield_wait_blocks_no_epoch_read_and_no_release() {
        let fixture = Fixture::new();
        let (repository, other) = (repository(&fixture, "repo"), repository(&fixture, "other"));
        let holder = Markers::open(&fixture.path("holder"));
        let asker = Markers::open(&fixture.path("asker"));
        let yields = yields(&holder);
        marker_id(started_on(&holder, &background(&repository, "op-1")));
        marker_id(started_on(&asker, &started(&other, "op-3")));
        let reply = std::thread::scope(|scope| {
            let waiting = scope.spawn(|| started_on(&asker, &started(&repository, "op-2")));
            assert_eq!(
                yields.recv_timeout(WAIT),
                Ok("op-1".to_string()),
                "the wait runs"
            );
            let epoch = asker.epoch();
            asker.ended("op-3");
            assert!(mutex_is_free(&name_of(&other)), "the release ran");
            assert!(!waiting.is_finished(), "the yield wait still runs");
            holder.ended("op-1");
            let reply = waiting.join().expect("asker");
            assert_eq!(asker.epoch(), epoch);
            reply
        });
        marker_id(reply);
        asker.ended("op-2");
    }

    /// T032: a service exit fails a yield wait, so a late take never stays held.
    #[test]
    fn a_service_exit_fails_a_yield_wait() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let holder = Markers::open(&fixture.path("holder"));
        let recovery = fixture.path("asker");
        let asker = Markers::open(&recovery);
        let yields = yields(&holder);
        marker_id(started_on(&holder, &background(&repository, "op-1")));
        let reply = std::thread::scope(|scope| {
            let waiting = scope.spawn(|| started_on(&asker, &started(&repository, "op-2")));
            assert_eq!(
                yields.recv_timeout(WAIT),
                Ok("op-1".to_string()),
                "the wait runs"
            );
            asker.service_exited();
            waiting.join().expect("asker")
        });
        assert_eq!(
            reply,
            StartedReply::Failure {
                failure: StartedFailureFailure::Other,
                folder: recovery.clone()
            }
        );
        holder.ended("op-1");
        assert!(
            mutex_is_free(&name_of(&repository)),
            "the asker keeps no mutex"
        );
        assert_eq!(entries(&recovery), Vec::<String>::new());
    }

    /// The close path: a drop with a held background fetch releases the mutex and closes the event.
    #[test]
    fn a_drop_releases_a_background_hold_and_closes_its_event() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let markers = Markers::open(&fixture.path("recovery"));
        marker_id(started_on(&markers, &background(&repository, "op-1")));
        drop(markers);
        assert!(mutex_is_free(&name_of(&repository)));
        assert_eq!(fetch_yield::tests::state(&event_of(&repository)), None);
    }

    /// Contract Δ4: the holder releases the mutex before it closes the event. A set that fails after the release still takes the mutex.
    #[test]
    fn a_failed_set_after_the_holder_release_takes_the_mutex() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let name = name_of(&repository);
        let (held, holding) = mpsc::channel();
        let (release, releasing) = mpsc::channel::<()>();
        let (released, done) = mpsc::channel();
        let holder = {
            let name = name.clone();
            std::thread::spawn(move || {
                let handle = take(&name).expect("taken");
                held.send(()).expect("held");
                let _ = releasing.recv();
                // SAFETY: this thread owns the mutex, and `handle` is live.
                unsafe { ReleaseMutex(handle) }.expect("release");
                unsafe { CloseHandle(handle) }.expect("close");
                released.send(()).expect("released");
            })
        };
        holding
            .recv_timeout(WAIT)
            .expect("the holder takes the mutex");
        let mut mutexes = Mutexes {
            held: HashMap::new(),
            waiting: Vec::new(),
            yielded: Arc::default(),
            yield_wait: WAIT,
        };
        let (reply, taken) = mpsc::channel();
        let event = event_of(&repository);
        mutexes.take(
            "op-1".to_string(),
            name.clone(),
            &event,
            false,
            reply,
            |event| {
                release.send(()).expect("release");
                done.recv_timeout(WAIT).expect("the holder releases");
                fetch_yield::set(event)
            },
        );
        assert!(
            matches!(taken.try_recv(), Ok(Taken::Yes)),
            "the second take wins"
        );
        holder.join().expect("holder");
        assert!(!mutex_is_free(&name), "this thread holds the mutex");
        mutexes.release(None);
        assert!(mutex_is_free(&name));
    }

    /// Contract Δ4 and `CreateEventW` (`ERROR_ALREADY_EXISTS`): an event that another instance keeps open gives plain busy.
    #[test]
    fn a_background_take_that_finds_the_event_open_gives_plain_busy() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let outside = fetch_yield::create(&event_of(&repository))
            .expect("event")
            .expect("a new event");
        assert_eq!(
            started_on(&markers, &background(&repository, "op-1")),
            PLAIN_BUSY
        );
        assert!(mutex_is_free(&name_of(&repository)));
        assert_eq!(entries(&recovery), Vec::<String>::new());
        drop(outside);
        assert_eq!(
            fetch_yield::tests::state(&event_of(&repository)),
            None,
            "the take closed its handle"
        );
    }

    /// The sink runs off the mutex thread, so a blocked sink stops no release.
    #[test]
    fn a_blocked_yield_sink_blocks_no_release() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let holder = Markers::open(&fixture.path("holder"));
        let (called, calls) = mpsc::channel();
        let (unblock, blocked) = mpsc::channel::<()>();
        let blocked = Mutex::new(blocked);
        holder.set_yield(Box::new(move |operation_id| {
            let _ = called.send(operation_id.to_string());
            let _ = lock(&blocked).recv();
        }));
        marker_id(started_on(&holder, &background(&repository, "op-1")));
        assert!(fetch_yield::set(&event_of(&repository)));
        assert_eq!(
            calls.recv_timeout(WAIT),
            Ok("op-1".to_string()),
            "the sink runs"
        );
        let released = std::thread::scope(|scope| {
            let (done, released) = mpsc::channel();
            let holder = &holder;
            scope.spawn(move || {
                holder.ended("op-1");
                let _ = done.send(());
            });
            let released = released.recv_timeout(WAIT);
            drop(unblock);
            released
        });
        assert_eq!(
            released,
            Ok(()),
            "the release ran while the sink was blocked"
        );
        assert!(mutex_is_free(&name_of(&repository)));
    }

    /// One wait covers at most `MAXIMUM_WAIT_OBJECTS` handles, and the wake event takes one.
    /// A full wait set gives a background take plain busy. A user take then sets no event and gives plain busy (001 §6).
    #[test]
    fn a_full_wait_set_gives_plain_busy_and_sets_no_event() {
        let fixture = Fixture::new();
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let other = Markers::open(&fixture.path("other"));
        let yields = yields(&other);
        let room = MAXIMUM_WAIT_OBJECTS as usize - 1;
        let repositories: Vec<Repository> = (0..=room)
            .map(|n| repository(&fixture, &format!("repo-{n}")))
            .collect();
        let ids: Vec<String> = (0..room).map(|n| format!("op-{n}")).collect();
        for (repository, id) in repositories.iter().zip(&ids) {
            marker_id(started_on(&markers, &background(repository, id)));
        }
        let last = &repositories[room];
        assert_eq!(
            started_on(&markers, &background(last, "op-last")),
            PLAIN_BUSY
        );
        assert_eq!(fetch_yield::tests::state(&event_of(last)), None, "no event");
        assert!(mutex_is_free(&name_of(last)));
        assert_eq!(entries(&recovery).len(), room, "no marker");
        marker_id(started_on(&other, &background(last, "op-other")));
        assert_eq!(started_on(&markers, &started(last, "op-user")), PLAIN_BUSY);
        assert_eq!(
            fetch_yield::tests::state(&event_of(last)),
            Some(false),
            "not set"
        );
        other.ended("op-other");
        for id in &ids {
            markers.ended(id);
        }
        assert_eq!(yields.try_iter().count(), 0);
    }

    /// A failed wait takes nothing. Each waiting take fails, and the thread still runs the next command.
    #[test]
    fn a_failed_wait_fails_each_waiting_take_and_the_next_command_runs() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let name = name_of(&repository);
        let holder = Markers::open(&fixture.path("holder"));
        marker_id(started_on(&holder, &background(&repository, "op-1")));
        // A wait handle needs `SYNCHRONIZE`. This handle has only `EVENT_MODIFY_STATE`, so the wait fails.
        let other = fetch_yield::event_name(&random_id().expect("random ID"));
        let event = fetch_yield::create(&other)
            .expect("event")
            .expect("a new event");
        let (first, firsts) = mpsc::channel();
        let (second, seconds) = mpsc::channel();
        // SAFETY: an auto-reset event without a name and without security attributes.
        let wake = Arc::new(OwnedHandle(
            unsafe { CreateEventW(None, false, false, None) }.expect("wake"),
        ));
        let (commands, receiver) = mpsc::channel();
        let thread = {
            let (wake, name, other) = (Arc::clone(&wake), name.clone(), other.clone());
            std::thread::spawn(move || {
                // SAFETY: the name is a live HSTRING for the call.
                let unwaitable = unsafe {
                    OpenEventW(EVENT_MODIFY_STATE, false, &HSTRING::from(other.as_str()))
                }
                .expect("open");
                let until = Instant::now() + WAIT;
                let mutexes = Mutexes {
                    held: HashMap::new(),
                    waiting: vec![
                        Waiting {
                            operation_id: "op-2".to_string(),
                            mutex: open_mutex(&name).expect("mutex"),
                            name,
                            until,
                            reply: first,
                        },
                        Waiting {
                            operation_id: "op-3".to_string(),
                            name: other,
                            mutex: unwaitable,
                            until,
                            reply: second,
                        },
                    ],
                    yielded: Arc::default(),
                    yield_wait: WAIT,
                };
                mutex_thread(receiver, wake, mutexes)
            })
        };
        assert!(matches!(firsts.recv_timeout(WAIT), Ok(Taken::Failed)));
        assert!(matches!(seconds.recv_timeout(WAIT), Ok(Taken::Failed)));
        holder.ended("op-1");
        assert!(mutex_is_free(&name), "the failed take keeps no mutex");
        let (reply, taken) = mpsc::channel();
        commands
            .send(super::Command::Take {
                operation_id: "op-4".to_string(),
                name: name.clone(),
                event: event_of(&repository),
                background: false,
                reply,
            })
            .expect("queue");
        assert!(
            matches!(taken.recv_timeout(WAIT), Ok(Taken::Yes)),
            "the next command runs"
        );
        drop(commands);
        // SAFETY: `wake` stays open while its Arc lives.
        let _ = unsafe { SetEvent(wake.0) };
        thread.join().expect("mutex thread");
        assert!(mutex_is_free(&name), "the thread end releases op-4");
        drop(event);
    }

    /// A Windows mutex is recursive. A second take of a name that this instance waits for gives plain busy at once,
    /// so its wait never takes the mutex again after the first take holds it.
    #[test]
    fn a_second_take_of_a_waiting_name_gives_plain_busy_at_once() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let holder = Markers::open(&fixture.path("holder"));
        let asker = Markers::open_with(&fixture.path("asker"), WAIT);
        let yields = yields(&holder);
        marker_id(started_on(&holder, &background(&repository, "op-1")));
        let reply = std::thread::scope(|scope| {
            let waiting = scope.spawn(|| started_on(&asker, &started(&repository, "op-2")));
            assert_eq!(
                yields.recv_timeout(WAIT),
                Ok("op-1".to_string()),
                "the first take waits"
            );
            assert_eq!(
                started_on(&asker, &started(&repository, "op-3")),
                PLAIN_BUSY
            );
            holder.ended("op-1");
            waiting.join().expect("asker")
        });
        marker_id(reply);
        asker.ended("op-2");
        assert!(mutex_is_free(&name_of(&repository)), "op-3 holds nothing");
    }

    /// One wait holds the waiting takes before the watched events. Each wake maps to its own entry.
    #[test]
    fn one_wait_maps_a_waiting_take_and_two_watched_events_to_their_own_entries() {
        let fixture = Fixture::new();
        let (one, two, three) = (
            repository(&fixture, "one"),
            repository(&fixture, "two"),
            repository(&fixture, "three"),
        );
        let markers = Markers::open_with(&fixture.path("markers"), WAIT);
        let other = Markers::open(&fixture.path("other"));
        let asker = Markers::open_with(&fixture.path("asker"), Duration::from_millis(50));
        let (yields, other_yields) = (yields(&markers), yields(&other));
        marker_id(started_on(&markers, &background(&one, "op-1")));
        marker_id(started_on(&markers, &background(&two, "op-2")));
        marker_id(started_on(&other, &background(&three, "op-9")));
        let reply = std::thread::scope(|scope| {
            let waiting = scope.spawn(|| started_on(&markers, &started(&three, "op-3")));
            assert_eq!(
                other_yields.recv_timeout(WAIT),
                Ok("op-9".to_string()),
                "op-3 waits"
            );
            assert_eq!(started_on(&asker, &started(&two, "op-5")), YIELD_BUSY);
            assert_eq!(yields.recv_timeout(WAIT), Ok("op-2".to_string()));
            assert_eq!(started_on(&asker, &started(&one, "op-4")), YIELD_BUSY);
            assert_eq!(yields.recv_timeout(WAIT), Ok("op-1".to_string()));
            other.ended("op-9");
            waiting.join().expect("waiting take")
        });
        marker_id(reply);
        for id in ["op-1", "op-2", "op-3"] {
            markers.ended(id);
        }
        assert_eq!(yields.try_iter().count(), 0, "one yield each");
    }

    #[test]
    fn a_dismissal_deletes_the_marker_only_after_an_accepted_confirmation() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let id = marker_id(markers.started_with(
            &started(&repository, "op-1"),
            markers.epoch(),
            &native_identity,
        ));
        markers.ended("op-1");
        assert!(!markers.dismiss(&id, |_| false), "declined");
        assert_eq!(entries(&recovery), [format!("{id}.json")]);
        let mut shown = None;
        assert!(markers.dismiss(&id, |marker| {
            shown = Some(marker.worktree_root.clone());
            true
        }));
        assert_eq!(shown, Some(repository.worktree.clone()));
        assert_eq!(entries(&recovery), Vec::<String>::new());
        let mut asked = false;
        assert!(
            !markers.dismiss("0f0f0f0f-0000-4000-8000-0000000000ff", |_| {
                asked = true;
                true
            })
        );
        assert!(!asked, "an unknown marker shows no confirmation");
    }

    // ---- Trust records ----

    struct Worktree {
        root: PathBuf,
        git_directory: PathBuf,
        common: PathBuf,
    }

    /// A main worktree: the Git directory is the common directory.
    fn main_worktree(fixture: &Fixture, name: &str) -> Worktree {
        let repository = repository(fixture, name);
        Worktree {
            root: repository.worktree,
            git_directory: repository.common.clone(),
            common: repository.common,
        }
    }

    /// A linked worktree of `main`: its Git directory is `<common>\worktrees\<name>`.
    fn linked_worktree(fixture: &Fixture, main: &Worktree, name: &str) -> Worktree {
        let git_directory = main.common.join("worktrees").join(name);
        std::fs::create_dir_all(&git_directory).expect("linked Git directory");
        Worktree {
            root: folder(fixture, name),
            git_directory,
            common: main.common.clone(),
        }
    }

    fn confirm(worktree: &Worktree) -> Confirm {
        Confirm {
            worktree_root: worktree.root.clone(),
            admin_directory: worktree.git_directory.clone(),
            common_directory: worktree.common.clone(),
            git_selected_path: PathBuf::from(GIT_PATH),
            action: "commit".to_string(),
            details: json!({}),
        }
    }

    /// The feature 001 record form of `worktree`, with the identities that the shell reads.
    fn version_1_record(worktree: &Worktree) -> Value {
        json!({
            "commonDirectory": worktree.common,
            "commonIdentity": identity_reply(&worktree.common),
            "worktreeRoot": worktree.root,
            "gitDirectory": worktree.git_directory,
            "worktreeIdentity": [identity_reply(&worktree.root), identity_reply(&worktree.git_directory)],
            "configurationFingerprint": FINGERPRINT,
            "approvedAt": "2026-10-07T10:00:00Z",
            "gitSelectedPath": GIT_PATH,
        })
    }

    fn approved(trust: &Trust, request: &Confirm) -> Option<Value> {
        match trust.confirm_with(request, &native_identity, |_| true) {
            Confirmed::Approved { record } => record,
            Confirmed::Declined => panic!("an accepted confirmation approves"),
        }
    }

    fn roots(trust: &Trust) -> Vec<String> {
        let mut roots: Vec<String> = trust
            .records()
            .iter()
            .map(|record| {
                record["worktreeRoot"]
                    .as_str()
                    .expect("worktreeRoot")
                    .to_string()
            })
            .collect();
        roots.sort();
        roots
    }

    fn text(path: &Path) -> String {
        path.to_str().expect("UTF-8 path").to_string()
    }

    #[test]
    fn an_accepted_confirm_writes_one_record_with_only_the_contract_fields() {
        assert_eq!((TRUST_RECORD_BYTES, TRUST_RECORD_LIMIT), (4096, 256));
        let fixture = Fixture::new();
        let worktree = main_worktree(&fixture, "repo");
        let folder = fixture.path("trust");
        let trust = Trust::open(&folder);
        let request = confirm(&worktree);
        let mut shown = None;
        let reply = trust.confirm_with(&request, &native_identity, |shown_request| {
            shown = Some(shown_request.clone());
            true
        });
        assert_eq!(shown, Some(request.clone()));
        let Confirmed::Approved {
            record: Some(record),
        } = reply
        else {
            panic!("expected a stored record, got {reply:?}");
        };
        // Feature 004 data-model §10: no fingerprint and no program digest.
        assert_eq!(
            keys(&record),
            sorted(&[
                "policyVersion",
                "commonDirectory",
                "commonIdentity",
                "worktreeRoot",
                "adminDirectory",
                "worktreeIdentity",
                "gitSelectedPath",
                "approvedAt",
            ])
        );
        assert_eq!(record["policyVersion"], json!(2));
        assert_eq!(record["commonDirectory"], json!(worktree.common));
        assert_eq!(record["commonIdentity"], identity_reply(&worktree.common));
        assert_eq!(record["worktreeRoot"], json!(worktree.root));
        assert_eq!(record["adminDirectory"], json!(worktree.git_directory));
        assert_eq!(
            record["worktreeIdentity"],
            json!([
                identity_reply(&worktree.root),
                identity_reply(&worktree.git_directory)
            ])
        );
        assert_eq!(record["gitSelectedPath"], json!(GIT_PATH));
        assert!(utc_time(record["approvedAt"].as_str().expect("approvedAt")).is_some());
        assert_eq!(trust.records(), vec![record.clone()]);
        let files = entries(&folder);
        assert_eq!(files.len(), 1, "one record file");
        let stored: Value =
            serde_json::from_slice(&std::fs::read(folder.join(&files[0])).expect("read record"))
                .expect("record JSON");
        assert_eq!(
            stored, record,
            "the file holds the handshake form and no other field"
        );
        assert_eq!(
            Trust::open(&folder).records(),
            vec![record],
            "the record round-trips through the folder"
        );
    }

    #[test]
    fn a_version_1_record_loads_and_an_approval_of_its_worktree_replaces_it_with_version_2() {
        let fixture = Fixture::new();
        let main = main_worktree(&fixture, "repo");
        let linked = linked_worktree(&fixture, &main, "linked");
        let folder = fixture.path("trust");
        std::fs::create_dir_all(&folder).expect("trust folder");
        let old = version_1_record(&main);
        let other = version_1_record(&linked);
        assert!(schema::trust_record(&old), "{old}");
        std::fs::write(folder.join("old-main.json"), old.to_string()).expect("version 1 record");
        std::fs::write(folder.join("old-linked.json"), other.to_string())
            .expect("version 1 record");
        // Plan.md O-5: the handshake carries the version 1 records, and the service gives them `changed`.
        let trust = Trust::open(&folder);
        assert_eq!(
            roots(&trust),
            sorted(&[&text(&main.root), &text(&linked.root)])
        );
        let record = approved(&trust, &confirm(&main)).expect("stored");
        assert_eq!(record["policyVersion"], json!(2));
        let mut kept = trust.records();
        kept.sort_by_key(|r| r["worktreeRoot"].as_str().map(str::to_string));
        assert_eq!(
            kept,
            vec![other, record],
            "only the record of the approved worktree changes"
        );
        assert_eq!(
            entries(&folder).len(),
            2,
            "the version 1 file of that worktree is gone"
        );
        assert_eq!(Trust::open(&folder).records().len(), 2);
    }

    #[test]
    fn a_record_of_another_version_or_with_a_fingerprint_beside_version_2_is_refused() {
        let fixture = Fixture::new();
        let worktree = main_worktree(&fixture, "repo");
        let trust = Trust::open(&fixture.path("trust"));
        let record = approved(&trust, &confirm(&worktree)).expect("stored");
        assert!(schema::trust_record(&record));
        let mut later = record.clone();
        later["policyVersion"] = json!(3);
        assert!(!schema::trust_record(&later), "version 3");
        let mut mixed = record.clone();
        mixed["configurationFingerprint"] = json!(FINGERPRINT);
        assert!(!schema::trust_record(&mixed), "a fingerprint");
        let mut renamed = record;
        renamed["gitDirectory"] = renamed["adminDirectory"].take();
        renamed
            .as_object_mut()
            .expect("object")
            .remove("adminDirectory");
        assert!(
            !schema::trust_record(&renamed),
            "gitDirectory with policyVersion 2"
        );
    }

    #[test]
    fn a_declined_confirmation_writes_nothing() {
        let fixture = Fixture::new();
        let worktree = main_worktree(&fixture, "repo");
        let folder = fixture.path("trust");
        let trust = Trust::open(&folder);
        assert_eq!(
            trust.confirm_with(&confirm(&worktree), &native_identity, |_| false),
            Confirmed::Declined
        );
        assert_eq!(trust.records(), Vec::<Value>::new());
        assert_eq!(entries(&folder), Vec::<String>::new());
    }

    #[test]
    fn a_second_approval_of_a_worktree_replaces_its_record() {
        let fixture = Fixture::new();
        let worktree = main_worktree(&fixture, "repo");
        let trust = Trust::open(&fixture.path("trust"));
        approved(&trust, &confirm(&worktree)).expect("stored");
        let second = approved(&trust, &confirm(&worktree)).expect("stored");
        assert_eq!(trust.records(), vec![second]);
    }

    #[test]
    fn a_linked_worktree_adds_a_record_and_keeps_the_first() {
        let fixture = Fixture::new();
        let main = main_worktree(&fixture, "repo");
        let linked = linked_worktree(&fixture, &main, "linked");
        let trust = Trust::open(&fixture.path("trust"));
        approved(&trust, &confirm(&main)).expect("stored");
        approved(&trust, &confirm(&linked)).expect("stored");
        assert_eq!(
            roots(&trust),
            sorted(&[&text(&main.root), &text(&linked.root)])
        );
    }

    #[test]
    fn revoke_deletes_every_worktree_record_of_the_common_directory_and_returns_the_closed_count() {
        let fixture = Fixture::new();
        let main = main_worktree(&fixture, "repo");
        let linked = linked_worktree(&fixture, &main, "linked");
        let other = main_worktree(&fixture, "other");
        let trust = Trust::open(&fixture.path("trust"));
        for worktree in [&main, &linked, &other] {
            approved(&trust, &confirm(worktree)).expect("stored");
        }
        let mut tag = None;
        trust.revoke_path(&main.common);
        let ended = trust.revoke_identity(native_identity(&main.common).as_ref(), |identity| {
            tag = Some(identity.clone());
            3
        });
        assert_eq!(ended, 3, "the reply carries the count of the close by tag");
        assert_eq!(
            tag,
            Some(crate::bootstrap::PhysicalIdentity::Windows(
                read_identity(&main.common).expect("identity")
            ))
        );
        assert_eq!(roots(&trust), [text(&other.root)]);
    }

    #[test]
    fn holds_guid_finds_only_a_record_with_a_wsl_identity_of_that_distro() {
        const DISTRO: &str = "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}";
        let fixture = Fixture::new();
        let trust = Trust::open(&fixture.path("trust"));
        approved(&trust, &confirm(&main_worktree(&fixture, "repo"))).expect("stored");
        assert!(!trust.holds_guid(DISTRO), "a Windows record");
        let wsl = main_worktree(&fixture, "wsl");
        let root = wsl.root.clone();
        let read = move |path: &Path| {
            Some(PhysicalIdentity::Wsl(crate::wsl::WslIdentity {
                guid: DISTRO.to_string(),
                file_system_id: "fedc9aa3bd65bc57".to_string(),
                inode: if path == root { "10" } else { "11" }.to_string(),
            }))
        };
        let confirmed = trust.confirm_with(&confirm(&wsl), &read, |_| true);
        assert!(matches!(confirmed, Confirmed::Approved { record: Some(_) }));
        assert!(trust.holds_guid(DISTRO), "a WSL record of the distro");
        assert!(
            !trust.holds_guid("{00000000-0000-0000-0000-000000000000}"),
            "another distro"
        );
    }

    #[test]
    fn a_revoke_with_an_unreadable_identity_returns_0() {
        let fixture = Fixture::new();
        let main = main_worktree(&fixture, "repo");
        let trust = Trust::open(&fixture.path("trust"));
        approved(&trust, &confirm(&main)).expect("stored");
        let mut closed = false;
        let gone = fixture.path("gone\\.git");
        trust.revoke_path(&gone);
        let ended = trust.revoke_identity(native_identity(&gone).as_ref(), |_| {
            closed = true;
            5
        });
        assert_eq!(ended, 0);
        assert!(!closed, "no tag, no close");
        assert_eq!(trust.records().len(), 1);
    }

    #[test]
    fn a_moved_repository_keeps_its_identity_for_revoke_and_replacement() {
        let fixture = Fixture::new();
        let trust = Trust::open(&fixture.path("trust"));
        let first = main_worktree(&fixture, "repo-a");
        approved(&trust, &confirm(&first)).expect("stored");
        std::fs::rename(&first.root, fixture.path("repo-b")).expect("move within the volume");
        let moved = Worktree {
            root: fixture.path("repo-b"),
            git_directory: fixture.path("repo-b\\.git"),
            common: fixture.path("repo-b\\.git"),
        };
        trust.revoke_path(&moved.common);
        trust.revoke_identity(native_identity(&moved.common).as_ref(), |_| 0);
        assert_eq!(
            trust.records(),
            Vec::<Value>::new(),
            "revoke from the new path"
        );
        approved(&trust, &confirm(&moved)).expect("stored");
        std::fs::rename(&moved.root, fixture.path("repo-c")).expect("move within the volume");
        let again = Worktree {
            root: fixture.path("repo-c"),
            git_directory: fixture.path("repo-c\\.git"),
            common: fixture.path("repo-c\\.git"),
        };
        approved(&trust, &confirm(&again)).expect("stored");
        assert_eq!(
            roots(&trust),
            [text(&again.root)],
            "the new approval replaces the record"
        );
    }

    #[test]
    fn a_257th_record_replaces_the_oldest() {
        let fixture = Fixture::new();
        let main = main_worktree(&fixture, "repo");
        let trust = Trust::open(&fixture.path("trust"));
        let worktrees: Vec<Worktree> = (0..=TRUST_RECORD_LIMIT)
            .map(|n| linked_worktree(&fixture, &main, &format!("w{n:03}")))
            .collect();
        for worktree in &worktrees {
            approved(&trust, &confirm(worktree)).expect("stored");
        }
        let roots = roots(&trust);
        assert_eq!(roots.len(), TRUST_RECORD_LIMIT);
        assert!(
            !roots.contains(&text(&worktrees[0].root)),
            "the oldest record goes"
        );
        assert!(roots.contains(&text(&worktrees[1].root)));
        assert!(roots.contains(&text(&worktrees[TRUST_RECORD_LIMIT].root)));
    }

    #[test]
    fn a_record_above_4_kib_is_refused() {
        let fixture = Fixture::new();
        let mut root = fixture.path("long");
        for _ in 0..21 {
            root.push("d".repeat(200));
        }
        std::fs::create_dir_all(root.join(".git")).expect("long worktree");
        let worktree = Worktree {
            git_directory: root.join(".git"),
            common: root.join(".git"),
            root,
        };
        let folder = fixture.path("trust");
        let trust = Trust::open(&folder);
        assert_eq!(
            approved(&trust, &confirm(&worktree)),
            None,
            "the approval holds for the session only"
        );
        assert_eq!(trust.records(), Vec::<Value>::new());
        assert_eq!(entries(&folder), Vec::<String>::new());
    }

    #[test]
    fn a_failed_record_write_gives_stored_false_and_keeps_the_records() {
        let fixture = Fixture::new();
        let worktree = main_worktree(&fixture, "repo");
        let trust = Trust::open(&fixture.path("trust"));
        let first = approved(&trust, &confirm(&worktree)).expect("stored");
        for stage in [Stage::Write, Stage::Flush] {
            trust.fail_next(stage, ERROR_DISK_FULL);
            assert_eq!(approved(&trust, &confirm(&worktree)), None, "{stage:?}");
            assert_eq!(trust.records(), vec![first.clone()], "{stage:?}");
        }
    }

    #[test]
    fn the_confirm_replies_have_the_contract_shapes() {
        let call = "0f0f0f0f-0000-4000-8000-0000000000bb";
        let identity = json!({ "volumeSerial": "00000000000000ab", "fileId": "11".repeat(16) });
        let record = json!({
            "policyVersion": 2,
            "commonDirectory": "C:\\repo\\.git",
            "commonIdentity": identity,
            "worktreeRoot": "C:\\repo",
            "adminDirectory": "C:\\repo\\.git",
            "worktreeIdentity": [identity, identity],
            "gitSelectedPath": "C:\\Git\\cmd\\git.exe",
            "approvedAt": "2026-10-07T10:00:00Z",
        });
        assert!(schema::trust_record(&record), "{record}");
        assert_eq!(
            Confirmed::Approved {
                record: Some(record.clone())
            }
            .reply(call),
            json!({ "type": "confirm", "callId": call, "result": "approved", "stored": true, "record": record })
        );
        assert_eq!(
            Confirmed::Approved { record: None }.reply(call),
            json!({ "type": "confirm", "callId": call, "result": "approved", "stored": false })
        );
        assert_eq!(
            Confirmed::Declined.reply(call),
            json!({ "type": "confirm", "callId": call, "result": "declined" })
        );
    }

    #[test]
    fn the_handshake_carries_every_record() {
        let fixture = Fixture::new();
        let main = main_worktree(&fixture, "repo");
        let linked = linked_worktree(&fixture, &main, "linked");
        let folder = fixture.path("trust");
        {
            let first = Trust::open(&folder);
            approved(&first, &confirm(&main)).expect("stored");
            approved(&first, &confirm(&linked)).expect("stored");
        }
        let reopened = Trust::open(&folder);
        assert_eq!(
            roots(&reopened),
            sorted(&[&text(&main.root), &text(&linked.root)])
        );
    }

    // ---- Added with T059 ----

    #[test]
    fn an_injected_write_or_flush_failure_leaves_the_previous_settings_file() {
        let fixture = Fixture::new();
        let path = fixture.path("settings.json");
        save(&path, &full_settings(&fixture)).expect("save");
        let bytes = std::fs::read(&path).expect("read");
        for stage in [Stage::Write, Stage::Flush] {
            let result = save_with(&path, &Settings::default(), Some((stage, ERROR_DISK_FULL)));
            assert!(result.is_err(), "{stage:?}");
            assert_eq!(std::fs::read(&path).expect("read"), bytes, "{stage:?}");
            assert_eq!(entries(&fixture.0), ["settings.json"], "{stage:?}");
        }
    }

    #[test]
    fn a_service_exit_releases_every_mutex_and_keeps_the_marker_files() {
        let fixture = Fixture::new();
        let first = repository(&fixture, "repo");
        let second = repository(&fixture, "other");
        let recovery = fixture.path("recovery");
        let markers = Markers::open(&recovery);
        let a = marker_id(markers.started_with(
            &started(&first, "op-1"),
            markers.epoch(),
            &native_identity,
        ));
        let b = marker_id(markers.started_with(
            &started(&second, "op-2"),
            markers.epoch(),
            &native_identity,
        ));
        markers.service_exited();
        assert!(mutex_is_free(&name_of(&first)));
        assert!(mutex_is_free(&name_of(&second)));
        assert_eq!(
            entries(&recovery),
            sorted(&[&format!("{a}.json"), &format!("{b}.json")])
        );
    }

    /// Feature 003 contract Δ2 and Δ6: a `sync` marker loads.
    /// Feature 004 contract Δ6: the marker kinds equal `MutationKind` of `src/contracts/operations.ts`, so `workbench` and `applyFiles` markers load.
    #[test]
    fn the_marker_kinds_equal_the_contract_kinds_and_each_new_kind_loads() {
        let contract = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/contracts/operations.ts"
        ))
        .expect("operations.ts");
        let (list, _) = contract
            .split_once("MutationKind = z.enum([")
            .and_then(|(_, rest)| rest.split_once(']'))
            .expect("MutationKind");
        let names: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
        assert_eq!(names, MUTATIONS);
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = folder(&fixture, "recovery");
        let id = write_marker(&recovery, &repository, 1, 0);
        let path = recovery.join(format!("{id}.json"));
        for kind in ["sync", "workbench", "applyFiles"] {
            let mut marker: Value =
                serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
            marker["kind"] = json!(kind);
            std::fs::write(&path, marker.to_string()).expect("write");
            let scan = Markers::open(&recovery).scan();
            assert_eq!((scan.markers.len(), scan.damaged.len()), (1, 0), "{kind}");
            assert_eq!(scan.markers[0].kind, kind);
            assert_eq!(scan.markers[0].handshake(), marker);
        }
    }

    #[test]
    fn a_marker_that_the_handshake_decoder_refuses_is_damaged() {
        let fixture = Fixture::new();
        let repository = repository(&fixture, "repo");
        let recovery = folder(&fixture, "recovery");
        let id = write_marker(&recovery, &repository, 1, 0);
        let path = recovery.join(format!("{id}.json"));
        let valid: Value =
            serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("JSON");
        let cases: [(&str, &str, Value); 7] = [
            (
                "a markerId that differs from the file name",
                "markerId",
                json!("0f0f0f0f-0000-4000-8000-0000000000ff"),
            ),
            (
                "a day that does not exist",
                "startedAt",
                json!("2026-02-29T00:00:00Z"),
            ),
            ("an offset", "startedAt", json!("2026-01-01T00:00:00+00:00")),
            (
                "a two-digit year",
                "startedAt",
                json!("0099-01-01T00:00:00Z"),
            ),
            ("an unknown kind", "kind", json!("merge")),
            ("a root-relative path", "worktreeRoot", json!("\\repo")),
            (
                "an uppercase identity",
                "commonIdentity",
                json!({ "volumeSerial": "00000000000000AB", "fileId": "0".repeat(32) }),
            ),
        ];
        for (name, key, value) in cases {
            let mut marker = valid.clone();
            marker[key] = value;
            std::fs::write(&path, marker.to_string()).expect("write");
            let scan = Markers::open(&recovery).scan();
            assert_eq!(
                (scan.markers.len(), scan.unloaded, scan.damaged.len()),
                (0, 0, 1),
                "{name}"
            );
        }
    }

    #[test]
    fn utc_now_gives_a_contract_utc_time() {
        let now = utc_now().expect("now");
        assert!(utc_time(&now).is_some(), "{now}");
        assert_eq!((now.len(), &now[19..20]), (30, "."), "{now}");
    }

    #[test]
    fn utc_from_keeps_nine_digits_before_and_after_1970() {
        use std::time::Duration;
        // A Windows `SystemTime` counts 100 ns intervals.
        let cases = [
            (
                UNIX_EPOCH - Duration::from_secs(1),
                "1969-12-31T23:59:59.000000000Z",
            ),
            (
                UNIX_EPOCH - Duration::from_nanos(100),
                "1969-12-31T23:59:59.999999900Z",
            ),
            (
                UNIX_EPOCH + Duration::from_nanos(1_000),
                "1970-01-01T00:00:00.000001000Z",
            ),
            (
                UNIX_EPOCH + Duration::new(951_782_400, 500),
                "2000-02-29T00:00:00.000000500Z",
            ),
        ];
        for (clock, text) in cases {
            assert_eq!(utc_from(clock).expect("format"), text);
            assert!(utc_time(text).is_some(), "{text}");
        }
    }

    #[test]
    fn utc_from_refuses_a_clock_outside_the_year_range() {
        let clock = UNIX_EPOCH + std::time::Duration::from_secs(10_000 * 366 * 86_400);
        let error = utc_from(clock).expect_err("a year after 9999");
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
    }
}
