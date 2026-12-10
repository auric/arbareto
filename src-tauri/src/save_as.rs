// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 013 plan.md D7 and contract Δ4: the shell side of Save as. The shell checks the chosen folder against the
//! repository folders by final path, keeps the folder handle, and writes each file relative to it.

use std::collections::HashSet;
use std::os::windows::io::OwnedHandle;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use windows::Wdk::Storage::FileSystem::{
    FILE_CREATE, FILE_DIRECTORY_FILE, FILE_NON_DIRECTORY_FILE, FILE_OPEN,
    FILE_SYNCHRONOUS_IO_NONALERT,
};
use windows::Win32::Foundation::{
    HANDLE, STATUS_OBJECT_NAME_COLLISION, STATUS_OBJECT_NAME_NOT_FOUND,
    STATUS_OBJECT_PATH_NOT_FOUND,
};
use windows::Win32::Storage::FileSystem::{
    DELETE, FILE_ADD_FILE, FILE_ADD_SUBDIRECTORY, FILE_DISPOSITION_INFO, FILE_LIST_DIRECTORY,
    FILE_NAME_NORMALIZED, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_TRAVERSE,
    FILE_WRITE_DATA, FileDispositionInfo, FlushFileBuffers, GETFINALPATHNAMEBYHANDLE_FLAGS,
    GetFinalPathNameByHandleW, SYNCHRONIZE, SetFileInformationByHandle, VOLUME_NAME_DOS,
    VOLUME_NAME_GUID, WriteFile,
};

use crate::file_facts::{
    create_relative, is_component, open as open_relative, open_root, raw, set_disposition,
};
use crate::file_replace::{posix_rename, status_code, win32_reply_code};
use crate::process_requests::PATH_UNITS;
use crate::schema::process_reply::FileReplaceErrorCode as ErrorCode;

/// Contract Δ4 `saveWrite`: `INLINE_PROCESS_INPUT_BYTES`, the bound of one frame.
pub(crate) const FRAME_BYTES: usize = 65_536;
/// Contract Δ5 `REVISION_FILE_BYTES`: 512 MiB per file.
const REVISION_FILE_BYTES: u64 = 536_870_912;
/// Contract Δ5 `SAVE_TOTAL_BYTES`: 2 GiB per action.
const SAVE_TOTAL_BYTES: u64 = 2_147_483_648;
/// Contract Δ5 `SAVE_FILES_PER_ACTION`: the most items of one action.
pub(crate) const SAVE_FILES_PER_ACTION: usize = 1_000;
/// Contract Δ4 `exists`: `DELETE_CONFIRMATION_PATHS`, the listed targets.
const EXISTING_PATHS: usize = 20;
const BACKSLASH: u16 = b'\\' as u16;

/// The volume name form of one `GetFinalPathNameByHandleW` read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Volume {
    Guid,
    Dos,
}

/// The normalized final paths of one folder (plan.md D7). `None`: that read failed.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Forms {
    pub(crate) guid: Option<Vec<u16>>,
    pub(crate) dos: Option<Vec<u16>>,
}

impl Forms {
    /// The chosen folder: the GUID form, and the DOS form only when the GUID read fails.
    pub(crate) fn chosen(read: impl Fn(Volume) -> Option<Vec<u16>>) -> Forms {
        match read(Volume::Guid) {
            Some(guid) => Forms {
                guid: Some(guid),
                dos: None,
            },
            None => Forms {
                guid: None,
                dos: read(Volume::Dos),
            },
        }
    }

    /// A repository folder: both forms where each read succeeds.
    pub(crate) fn repository(read: impl Fn(Volume) -> Option<Vec<u16>>) -> Forms {
        Forms {
            guid: read(Volume::Guid),
            dos: read(Volume::Dos),
        }
    }

    fn is_empty(&self) -> bool {
        self.guid.is_none() && self.dos.is_none()
    }
}

/// A `saveOpen` refusal (contract Δ4).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Refusal {
    InRepository,
    Unreadable,
    Name,
    /// The first `EXISTING_PATHS` targets, `/`-joined below the folder, and the count of the others.
    Exists {
        paths: Vec<String>,
        more: usize,
    },
}

/// The end of a `saveWrite` other than `written`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum WriteEnd {
    /// A frame, an item, or the action above its byte bound.
    Limit,
    Error(ErrorCode),
    /// The `Rule` check of an existing folder that the write opened: `InRepository` or `Unreadable`.
    Refused(Refusal),
    /// An item out of order. The action stays as it is.
    Invalid,
}

/// Plan.md D7: `unreadable` when a folder has no form, else `in-repository` when a repository final path equals the
/// chosen final path or is a component prefix of it. Only the same form compares, GUID with GUID and DOS with DOS.
pub(crate) fn check(chosen: &Forms, repositories: &[Forms]) -> Result<(), Refusal> {
    if chosen.is_empty() || repositories.iter().any(Forms::is_empty) {
        return Err(Refusal::Unreadable);
    }
    let inside = |root: &Option<Vec<u16>>, path: &Option<Vec<u16>>| matches!((root, path), (Some(root), Some(path)) if below(root, path));
    if repositories
        .iter()
        .any(|root| inside(&root.guid, &chosen.guid) || inside(&root.dos, &chosen.dos))
    {
        return Err(Refusal::InRepository);
    }
    Ok(())
}

/// The repository check of each folder final path: plan.md D7 for a Windows repository, D13 for a WSL repository.
pub(crate) enum Rule<'a> {
    /// The final paths of the worktree root, the Git directory, and the common directory.
    Paths(Vec<Forms>),
    /// The distro of a WSL repository and its check of one Linux path (`canonical`, then the identity probe).
    Wsl {
        distro: &'a str,
        check: &'a dyn Fn(&str) -> Result<(), Refusal>,
    },
}

impl Rule<'_> {
    /// The final paths of one folder that this rule compares. Plan.md D13 selects by the DOS form, so it always reads it.
    pub(crate) fn read(&self, read: impl Fn(Volume) -> Option<Vec<u16>>) -> Forms {
        match self {
            Rule::Paths(_) => Forms::chosen(read),
            Rule::Wsl { .. } => Forms {
                guid: None,
                dos: read(Volume::Dos),
            },
        }
    }

    pub(crate) fn check(&self, folder: &Forms) -> Result<(), Refusal> {
        match self {
            Rule::Paths(repositories) => check(folder, repositories),
            // Plan.md D13: only a DOS final path on the share of the distro selects the distro check. Any other lies outside.
            Rule::Wsl { distro, check } => {
                match folder.dos.as_deref().map(|dos| share_path(dos, distro)) {
                    Some(Some(Some(linux))) => check(&linux),
                    Some(None) => Ok(()),
                    Some(Some(None)) | None => Err(Refusal::Unreadable),
                }
            }
        }
    }
}

/// A DOS final path on the share of `distro`: `None` for another path, `Some(None)` for a share path without an exact
/// Linux path (`wsl::linux_path`). `GetFinalPathNameByHandleW` gives a share path as `\\?\UNC\<server>\<share>\…`.
pub(crate) fn share_path(dos: &[u16], distro: &str) -> Option<Option<String>> {
    const UNC: &str = r"\\?\UNC\";
    let text = String::from_utf16_lossy(dos);
    let mut parts = text.strip_prefix(UNC)?.splitn(3, '\\');
    let (server, share) = (parts.next()?, parts.next()?);
    let wsl = server.eq_ignore_ascii_case("wsl$") || server.eq_ignore_ascii_case("wsl.localhost");
    if !wsl || !share.eq_ignore_ascii_case(distro) {
        return None;
    }
    let exact = String::from_utf16(dos).ok();
    Some(exact.and_then(|text| {
        crate::wsl::linux_path(Path::new(&format!(r"\\{}", &text[UNC.len()..])), distro)
    }))
}

/// `path` equals `root` or lies below it at a component boundary. The compare is exact, by UTF-16 code units.
fn below(root: &[u16], path: &[u16]) -> bool {
    path.starts_with(root)
        && (path.len() == root.len()
            || root.last() == Some(&BACKSLASH)
            || path[root.len()] == BACKSLASH)
}

/// `GetFinalPathNameByHandleW` with `FILE_NAME_NORMALIZED` and one volume form. `None`: the read failed.
fn final_path(handle: &OwnedHandle, volume: Volume) -> Option<Vec<u16>> {
    let form = match volume {
        Volume::Guid => VOLUME_NAME_GUID,
        Volume::Dos => VOLUME_NAME_DOS,
    };
    let mut buffer = vec![0u16; PATH_UNITS + 1];
    let flags = GETFINALPATHNAMEBYHANDLE_FLAGS(FILE_NAME_NORMALIZED.0 | form.0);
    // SAFETY: `handle` is open, and the buffer length is its slice length.
    let length = unsafe { GetFinalPathNameByHandleW(raw(handle), &mut buffer, flags) } as usize;
    // A length at or above the buffer size is the size that the call needs.
    (length > 0 && length < buffer.len()).then(|| buffer[..length].to_vec())
}

/// Where the action writes: one target name in the chosen folder, or 2 or more component arrays below it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Place {
    One(String),
    Many(Vec<Vec<String>>),
}

/// One Save as action from `ready` to its end. Its drop removes every file and folder that it created.
pub(crate) struct Save<'a> {
    /// The chosen folder. It stays open until the action ends, and every write is relative to it.
    folder: OwnedHandle,
    place: Place,
    /// The check of `saveOpen`. The write runs it again on each existing folder that it opens.
    rule: Rule<'a>,
    /// `REVISION_FILE_BYTES` and `SAVE_TOTAL_BYTES`. Tests lower them.
    bounds: [u64; 2],
    /// The files and folders that this action created, in creation order. The last one is the file of an open item.
    created: Vec<OwnedHandle>,
    /// The item of the next frame.
    next: usize,
    /// True between the first frame of an item and its `end` frame.
    writing: bool,
    item_bytes: u64,
    total_bytes: u64,
}

impl<'a> Save<'a> {
    /// Contract Δ4 `saveOpen`: the checks before any write. `repository` holds the worktree root, the Git directory,
    /// and the common directory. Each open follows links and junctions, as a write through the path would.
    /// `wsl`: the distro rule of a WSL repository (plan.md D13), which replaces the final paths of `repository`.
    /// A set `stop` fails each later open of the walk, so no later folder runs the rule.
    pub(crate) fn open_for(
        folder: &Path,
        place: Place,
        repository: &[PathBuf; 3],
        wsl: Option<(&'a str, &'a dyn Fn(&str) -> Result<(), Refusal>)>,
        stop: &AtomicBool,
    ) -> Result<Save<'a>, Refusal> {
        let handle = open_root(folder, stop).map_err(|_| Refusal::Unreadable)?;
        let rule = match wsl {
            Some((distro, check)) => Rule::Wsl { distro, check },
            None => {
                let mut repositories = Vec::new();
                for path in repository {
                    let opened = open_root(path, stop).map_err(|_| Refusal::Unreadable)?;
                    repositories.push(Forms::repository(|volume| final_path(&opened, volume)));
                }
                Rule::Paths(repositories)
            }
        };
        rule.check(&rule.read(|volume| final_path(&handle, volume)))?;
        match &place {
            Place::One(name) if !is_component(name) => return Err(Refusal::Name),
            Place::One(_) => {}
            Place::Many(items) => {
                if items.iter().flatten().any(|name| !is_component(name)) {
                    return Err(Refusal::Name);
                }
                // Spec FR-032: the layout names come from the repository, so each existing folder on the way passes D7 too.
                let mut checked = HashSet::new();
                for item in items {
                    check_walk(&handle, item, &rule, &mut checked, stop)?;
                }
                let existing: Vec<String> = items
                    .iter()
                    .filter(|item| exists(&handle, item, stop))
                    .map(|item| item.join("/"))
                    .collect();
                if !existing.is_empty() {
                    let more = existing.len().saturating_sub(EXISTING_PATHS);
                    return Err(Refusal::Exists {
                        paths: existing.into_iter().take(EXISTING_PATHS).collect(),
                        more,
                    });
                }
            }
        }
        Ok(Save {
            folder: handle,
            place,
            rule,
            bounds: [REVISION_FILE_BYTES, SAVE_TOTAL_BYTES],
            created: Vec::new(),
            next: 0,
            writing: false,
            item_bytes: 0,
            total_bytes: 0,
        })
    }

    /// The D7 check of a Windows repository.
    #[cfg(test)]
    pub(crate) fn open(
        folder: &Path,
        place: Place,
        repository: &[PathBuf; 3],
    ) -> Result<Save<'a>, Refusal> {
        Self::open_for(folder, place, repository, None, &AtomicBool::new(false))
    }

    fn count(&self) -> usize {
        match &self.place {
            Place::One(_) => 1,
            Place::Many(items) => items.len(),
        }
    }

    /// Contract Δ4 `saveWrite`. The first frame of an item creates its file. The `end` frame flushes it, and for one
    /// file renames the temporary file over the target. The caller removes the created files after `Limit` or `Error`.
    pub(crate) fn write(&mut self, item: usize, data: &[u8], end: bool) -> Result<(), WriteEnd> {
        if item != self.next || item >= self.count() {
            return Err(WriteEnd::Invalid);
        }
        let size = data.len() as u64;
        let item_bytes = if self.writing { self.item_bytes } else { 0 };
        if data.len() > FRAME_BYTES
            || item_bytes + size > self.bounds[0]
            || self.total_bytes + size > self.bounds[1]
        {
            return Err(WriteEnd::Limit);
        }
        if !self.writing {
            self.create(item)?;
            self.writing = true;
            self.item_bytes = 0;
        }
        let file = self.created.last().expect("an open item has its file");
        write_all(file, data)?;
        self.item_bytes += size;
        self.total_bytes += size;
        if !end {
            return Ok(());
        }
        // SAFETY: `file` is open with write access.
        unsafe { FlushFileBuffers(raw(file)) }
            .map_err(|error| WriteEnd::Error(win32_reply_code(&error)))?;
        if let Place::One(name) = &self.place {
            // The Save dialog asked before it returned an existing target (`FOS_OVERWRITEPROMPT`).
            let status = posix_rename(&self.folder, file, name, true);
            if status.is_err() {
                return Err(WriteEnd::Error(status_code(status)));
            }
            // The temporary file now carries the target name, so no cleanup may remove it.
            self.created.clear();
        }
        self.writing = false;
        self.next += 1;
        Ok(())
    }

    /// Creates the file of `item` with create-new. Several files create each missing folder through the no-reparse walk.
    fn create(&mut self, item: usize) -> Result<(), WriteEnd> {
        let failed = |status| WriteEnd::Error(status_code(status));
        let (parent, name) = match &self.place {
            Place::One(_) => {
                let id = crate::settings::random_id()
                    .map_err(|_| WriteEnd::Error(ErrorCode::OtherError))?;
                // The name has a fixed length of 51 units, so a target name of up to 255 units still saves.
                (raw(&self.folder), format!(".{id}.arbareto-save"))
            }
            Place::Many(items) => {
                let (last, middle) = items[item].split_last().expect("an item has a name");
                let mut parent = raw(&self.folder);
                // Folders that existed before this action stay open for the walk, and no cleanup removes them.
                let mut existing = Vec::new();
                for folder in middle {
                    let held = match create_folder(parent, folder, FILE_CREATE) {
                        Ok(created) => {
                            self.created.push(created);
                            self.created.last().expect("pushed")
                        }
                        Err(STATUS_OBJECT_NAME_COLLISION) => {
                            let opened =
                                create_folder(parent, folder, FILE_OPEN).map_err(failed)?;
                            // Plan.md D7: the folder handle that the write uses passes the `saveOpen` check again.
                            self.rule
                                .check(&self.rule.read(|volume| final_path(&opened, volume)))
                                .map_err(WriteEnd::Refused)?;
                            existing.push(opened);
                            existing.last().expect("pushed")
                        }
                        Err(status) => return Err(failed(status)),
                    };
                    parent = raw(held);
                }
                let file = create_file(parent, last).map_err(failed)?;
                self.created.push(file);
                return Ok(());
            }
        };
        let file = create_file(parent, &name).map_err(failed)?;
        self.created.push(file);
        Ok(())
    }

    /// Contract Δ4 `saveClose`: `done` after the last item keeps the files and gives `(true, saved)`.
    /// Every other end removes what the action created and gives `(false, removed)`.
    pub(crate) fn close(mut self, done: bool) -> (bool, usize) {
        if done && !self.writing && self.next == self.count() {
            self.created.clear();
            return (true, self.next);
        }
        (false, self.remove())
    }

    /// Removes the created files and the created folders that are empty, newest first, and counts them.
    /// A POSIX delete frees the name while another process holds the file. A file system without it gets the
    /// classic delete-on-close mark. Each handle closes right after its mark, so a folder is empty when its turn comes.
    pub(crate) fn remove(&mut self) -> usize {
        let mut removed = 0;
        while let Some(handle) = self.created.pop() {
            let info = FILE_DISPOSITION_INFO { DeleteFile: true };
            let marked = set_disposition(&handle).is_ok()
                // SAFETY: `handle` is open with `DELETE` access, and `info` is a live local of the passed size.
                || unsafe {
                    SetFileInformationByHandle(
                        raw(&handle),
                        FileDispositionInfo,
                        (&raw const info).cast(),
                        size_of::<FILE_DISPOSITION_INFO>() as u32,
                    )
                }
                .is_ok();
            removed += usize::from(marked);
        }
        removed
    }

    #[cfg(test)]
    pub(crate) fn bound(&mut self, item: u64, total: u64) {
        self.bounds = [item, total];
    }
}

impl Drop for Save<'_> {
    fn drop(&mut self) {
        self.remove();
    }
}

fn create_folder(
    parent: HANDLE,
    name: &str,
    disposition: windows::Wdk::Storage::FileSystem::NTCREATEFILE_CREATE_DISPOSITION,
) -> Result<OwnedHandle, windows::Win32::Foundation::NTSTATUS> {
    create_relative(
        parent,
        name,
        DELETE
            | FILE_LIST_DIRECTORY
            | FILE_ADD_FILE
            | FILE_ADD_SUBDIRECTORY
            | FILE_TRAVERSE
            | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        disposition,
        FILE_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT,
    )
}

fn create_file(
    parent: HANDLE,
    name: &str,
) -> Result<OwnedHandle, windows::Win32::Foundation::NTSTATUS> {
    create_relative(
        parent,
        name,
        DELETE | FILE_WRITE_DATA | SYNCHRONIZE,
        FILE_SHARE_READ,
        FILE_CREATE,
        FILE_NON_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT,
    )
}

/// One synchronous `WriteFile` of the whole frame.
fn write_all(file: &OwnedHandle, data: &[u8]) -> Result<(), WriteEnd> {
    if data.is_empty() {
        return Ok(());
    }
    let mut written = 0u32;
    // SAFETY: `file` is open with write access, and `data` and `written` are live locals.
    unsafe { WriteFile(raw(file), Some(data), Some(&raw mut written), None) }
        .map_err(|error| WriteEnd::Error(win32_reply_code(&error)))?;
    if written as usize != data.len() {
        return Err(WriteEnd::Error(ErrorCode::OtherError));
    }
    Ok(())
}

/// The D7 or D13 check of each folder that the no-reparse walk below `folder` opens on the way to `item`.
/// The walk stops at the first absent folder, because the write creates the rest. Any other failed open refuses.
/// `checked` holds the layout paths that passed in this `saveOpen`; only the rule check of such a path is skipped.
fn check_walk<'p>(
    folder: &OwnedHandle,
    item: &'p [String],
    rule: &Rule<'_>,
    checked: &mut HashSet<&'p [String]>,
    stop: &AtomicBool,
) -> Result<(), Refusal> {
    let (_, middle) = item.split_last().expect("an item has a name");
    let mut parent: Option<OwnedHandle> = None;
    for (depth, name) in middle.iter().enumerate() {
        let next = match open_relative(parent.as_ref().unwrap_or(folder), name, false, false, stop)
        {
            Ok(next) => next,
            Err(STATUS_OBJECT_NAME_NOT_FOUND | STATUS_OBJECT_PATH_NOT_FOUND) => return Ok(()),
            Err(_) => return Err(Refusal::Unreadable),
        };
        if !checked.contains(&middle[..=depth]) {
            rule.check(&rule.read(|volume| final_path(&next, volume)))?;
            checked.insert(&middle[..=depth]);
        }
        parent = Some(next);
    }
    Ok(())
}

/// True when the walk below `folder` without a reparse point opens the last name of `item`, a link included.
fn exists(folder: &OwnedHandle, item: &[String], stop: &AtomicBool) -> bool {
    let (last, middle) = item.split_last().expect("an item has a name");
    let mut parent: Option<OwnedHandle> = None;
    for name in middle {
        match open_relative(parent.as_ref().unwrap_or(folder), name, false, false, stop) {
            Ok(next) => parent = Some(next),
            Err(_) => return false,
        }
    }
    open_relative(parent.as_ref().unwrap_or(folder), last, false, true, stop).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::jobs::tests::Fixture;
    use crate::process_requests::tests::junction;

    fn units(text: &str) -> Vec<u16> {
        text.encode_utf16().collect()
    }

    fn guid(text: &str) -> Forms {
        Forms {
            guid: Some(units(text)),
            dos: None,
        }
    }

    fn dos(text: &str) -> Forms {
        Forms {
            guid: None,
            dos: Some(units(text)),
        }
    }

    fn both(guid: &str, dos: &str) -> Forms {
        Forms {
            guid: Some(units(guid)),
            dos: Some(units(dos)),
        }
    }

    const VOLUME: &str = r"\\?\Volume{0f0f0f0f-0000-4000-8000-000000000001}";

    fn on_volume(path: &str) -> String {
        format!("{VOLUME}{path}")
    }

    fn repository() -> [Forms; 3] {
        [
            both(&on_volume(r"\work\repo"), r"\\?\C:\work\repo"),
            both(&on_volume(r"\work\repo\.git"), r"\\?\C:\work\repo\.git"),
            both(&on_volume(r"\work\common.git"), r"\\?\C:\work\common.git"),
        ]
    }

    /// Plan.md D7: a match with the worktree root, a folder below it, the Git directory, or the common directory refuses.
    #[test]
    fn the_worktree_root_a_subfolder_the_git_directory_and_the_common_directory_refuse_in_repository()
     {
        for chosen in [
            r"\work\repo",
            r"\work\repo\src",
            r"\work\repo\.git",
            r"\work\repo\.git\refs",
            r"\work\common.git",
            r"\work\common.git\objects",
        ] {
            assert_eq!(
                check(&guid(&on_volume(chosen)), &repository()),
                Err(Refusal::InRepository),
                "{chosen}"
            );
        }
    }

    /// Plan.md D7: a shared name prefix is no component prefix.
    #[test]
    fn a_folder_that_only_shares_a_name_prefix_passes() {
        for chosen in [
            r"\work\repo2",
            r"\work\repository",
            r"\work",
            r"\work\common.git2",
        ] {
            assert_eq!(
                check(&guid(&on_volume(chosen)), &repository()),
                Ok(()),
                "{chosen}"
            );
        }
        let root = [both(&on_volume(r"\"), r"\\?\C:\")];
        assert_eq!(
            check(&guid(&on_volume(r"\x")), &root),
            Err(Refusal::InRepository),
            "a volume root ends in a separator"
        );
    }

    /// Plan.md D7 and P11: a loopback SMB share has only the DOS form. It compares only with DOS forms of the repository.
    #[test]
    fn a_dos_only_chosen_folder_compares_only_against_dos_forms() {
        let share = r"\\localhost\C$\shared";
        let below_share = [
            both(&on_volume(r"\x"), &format!(r"{share}\repo")),
            dos(&format!(r"{share}\repo\.git")),
            dos(&format!(r"{share}\repo\.git")),
        ];
        assert_eq!(
            check(&dos(&format!(r"{share}\repo\out")), &below_share),
            Err(Refusal::InRepository)
        );
        // The documented known limit: a loopback alias of a local repository has no form in common with it.
        assert_eq!(
            check(&dos(r"\\localhost\C$\work\repo\src"), &repository()),
            Ok(()),
            "loopback alias (plan.md D7 known limit)"
        );
        // GUID and DOS forms never compare: the same text in the other form is no match.
        let guid_only = [
            guid(r"\\?\C:\work\repo"),
            guid(r"\\?\C:\work\repo\.git"),
            guid(r"\\?\C:\work\repo\.git"),
        ];
        assert_eq!(check(&dos(r"\\?\C:\work\repo"), &guid_only), Ok(()));
    }

    /// Plan.md D7: a folder without a readable form refuses `unreadable`.
    #[test]
    fn a_folder_without_a_readable_form_refuses_unreadable() {
        assert_eq!(
            check(&Forms::default(), &repository()),
            Err(Refusal::Unreadable),
            "the chosen folder"
        );
        for index in 0..3 {
            let mut repositories = repository();
            repositories[index] = Forms::default();
            assert_eq!(
                check(&guid(&on_volume(r"\elsewhere")), &repositories),
                Err(Refusal::Unreadable),
                "{index}"
            );
        }
    }

    /// Plan.md D7: the chosen folder reads the DOS form only after a failed GUID read. A repository folder reads both.
    #[test]
    fn a_failed_guid_read_falls_back_to_the_dos_form_for_the_chosen_folder_only() {
        let reads = std::cell::RefCell::new(Vec::new());
        let reader = |answer: [Option<&'static str>; 2]| {
            let reads = &reads;
            move |volume: Volume| -> Option<Vec<u16>> {
                reads.borrow_mut().push(volume);
                answer[usize::from(volume == Volume::Dos)].map(units)
            }
        };
        assert_eq!(Forms::chosen(reader([Some("g"), Some("d")])), guid("g"));
        assert_eq!(reads.take(), [Volume::Guid]);
        assert_eq!(Forms::chosen(reader([None, Some("d")])), dos("d"));
        assert_eq!(reads.take(), [Volume::Guid, Volume::Dos]);
        assert_eq!(Forms::chosen(reader([None, None])), Forms::default());
        reads.take();
        assert_eq!(
            Forms::repository(reader([Some("g"), Some("d")])),
            both("g", "d")
        );
        assert_eq!(reads.take(), [Volume::Guid, Volume::Dos]);
        assert_eq!(Forms::repository(reader([None, Some("d")])), dos("d"));
    }

    /// A real repository layout on a local volume: worktree root, `.git`, and a separate common directory.
    struct Layout {
        fixture: Fixture,
        repository: [PathBuf; 3],
    }

    fn layout() -> Layout {
        let fixture = Fixture::new();
        let root = fixture.path("repo");
        let repository = [root.clone(), root.join(".git"), fixture.path("common.git")];
        for folder in &repository {
            std::fs::create_dir_all(folder).expect("repository folder");
        }
        std::fs::create_dir_all(fixture.path("out")).expect("out");
        Layout {
            fixture,
            repository,
        }
    }

    fn one(name: &str) -> Place {
        Place::One(name.to_string())
    }

    fn many(items: &[&str]) -> Place {
        Place::Many(
            items
                .iter()
                .map(|item| item.split('/').map(str::to_string).collect())
                .collect(),
        )
    }

    fn refusal(result: Result<Save, Refusal>) -> Refusal {
        result.err().expect("a refusal")
    }

    /// Spec FR-032 on real final paths: each repository folder and a folder below it refuse; a sibling with a name prefix passes.
    #[test]
    fn real_final_paths_refuse_the_repository_folders_and_pass_a_sibling() {
        let layout = layout();
        let root = &layout.repository[0];
        std::fs::create_dir_all(root.join("src")).expect("src");
        for folder in [
            root.clone(),
            root.join("src"),
            layout.repository[1].clone(),
            layout.repository[2].clone(),
        ] {
            assert_eq!(
                refusal(Save::open(&folder, one("a.txt"), &layout.repository)),
                Refusal::InRepository,
                "{}",
                folder.display()
            );
        }
        let sibling = layout.fixture.path("repo2");
        std::fs::create_dir_all(&sibling).expect("repo2");
        assert!(Save::open(&sibling, one("a.txt"), &layout.repository).is_ok());
        assert_eq!(
            refusal(Save::open(
                &layout.fixture.path("absent"),
                one("a.txt"),
                &layout.repository
            )),
            Refusal::Unreadable,
            "a failed open of the chosen folder"
        );
        let mut absent = layout.repository.clone();
        absent[2] = layout.fixture.path("absent.git");
        assert_eq!(
            refusal(Save::open(
                &layout.fixture.path("out"),
                one("a.txt"),
                &absent
            )),
            Refusal::Unreadable,
            "a failed open of a repository folder"
        );
    }

    /// Spec FR-032: a junction is never refused as such. Its final path decides.
    #[test]
    fn a_junction_passes_when_its_final_path_lies_outside_and_refuses_when_it_lies_inside() {
        let layout = layout();
        let (inside, outside) = (
            layout.fixture.path("to-repo"),
            layout.fixture.path("to-out"),
        );
        if !junction(&inside, &layout.repository[0])
            || !junction(&outside, &layout.fixture.path("out"))
        {
            println!("SKIP Save as junction: missing capability ntfs-junction (unverified)");
            return;
        }
        assert_eq!(
            refusal(Save::open(&inside, one("a.txt"), &layout.repository)),
            Refusal::InRepository
        );
        assert!(Save::open(&outside, one("a.txt"), &layout.repository).is_ok());
    }

    /// Plan.md D7: one file writes a sibling temporary file and replaces the target only after the complete write.
    #[test]
    fn one_file_writes_a_temporary_sibling_and_replaces_the_target_only_at_the_end() {
        let layout = layout();
        let out = layout.fixture.path("out");
        let target = out.join("a.txt");
        std::fs::write(&target, "old").expect("target");
        let mut save = Save::open(&out, one("a.txt"), &layout.repository).expect("ready");
        save.write(0, b"new ", false).expect("written");
        let names: Vec<String> = std::fs::read_dir(&out)
            .expect("out")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(names.len(), 2, "{names:?}");
        let temp = names
            .iter()
            .find(|name| *name != "a.txt")
            .expect("a temporary file");
        // T092: `.<uuid>.arbareto-save`, 51 units, without the target name.
        assert!(
            temp.starts_with('.') && temp.ends_with(".arbareto-save") && temp.len() == 51,
            "{temp}"
        );
        assert_eq!(
            std::fs::read(&target).expect("target"),
            b"old",
            "unchanged before the end"
        );
        save.write(0, b"bytes", true).expect("written");
        assert_eq!(std::fs::read(&target).expect("target"), b"new bytes");
        assert_eq!(save.close(true), (true, 1));
        assert_eq!(
            std::fs::read_dir(&out).expect("out").count(),
            1,
            "no temporary file"
        );
        assert_eq!(
            std::fs::read(&target).expect("target"),
            b"new bytes",
            "the drop keeps it"
        );
    }

    /// Contract Δ4: a failure in the middle leaves the target unchanged and no temporary file.
    #[test]
    fn a_failure_in_the_middle_leaves_the_target_unchanged_and_no_temporary_file() {
        let layout = layout();
        let out = layout.fixture.path("out");
        let target = out.join("a.txt");
        std::fs::write(&target, "old").expect("target");
        let mut save = Save::open(&out, one("a.txt"), &layout.repository).expect("ready");
        save.bound(4, 1 << 20);
        save.write(0, b"abc", false).expect("written");
        assert_eq!(
            save.write(0, b"de", false),
            Err(WriteEnd::Limit),
            "the item bound"
        );
        assert_eq!(save.close(false), (false, 1));
        assert_eq!(std::fs::read(&target).expect("target"), b"old");
        assert_eq!(std::fs::read_dir(&out).expect("out").count(), 1);
    }

    /// Plan.md D7: the writes go through the kept handle, not through the path. A renamed folder takes the file.
    #[test]
    fn the_chosen_folder_handle_stays_open_and_takes_every_write() {
        let layout = layout();
        let (out, moved) = (layout.fixture.path("out"), layout.fixture.path("moved"));
        let mut save =
            Save::open(&out, many(&["a.txt", "sub/b.txt"]), &layout.repository).expect("ready");
        std::fs::rename(&out, &moved).expect("the folder moves while the handle is open");
        std::fs::create_dir_all(&out).expect("a new folder at the old path");
        save.write(0, b"a", true).expect("written");
        save.write(1, b"b", true).expect("written");
        assert_eq!(save.close(true), (true, 2));
        assert_eq!(std::fs::read(moved.join("a.txt")).expect("a"), b"a");
        assert_eq!(
            std::fs::read(moved.join("sub").join("b.txt")).expect("b"),
            b"b"
        );
        assert_eq!(
            std::fs::read_dir(&out).expect("out").count(),
            0,
            "nothing at the old path"
        );
    }

    /// Spec FR-033: several files keep the layout below the folder. Cancel removes every created file and empty folder.
    #[test]
    fn several_files_keep_the_layout_and_cancel_removes_only_what_the_action_created() {
        let layout = layout();
        let out = layout.fixture.path("out");
        std::fs::create_dir_all(out.join("kept")).expect("kept");
        std::fs::write(out.join("kept").join("old.txt"), "old").expect("old");
        let items = ["kept/new.txt", "deep/er/c.txt", "d.txt"];
        let mut save = Save::open(&out, many(&items), &layout.repository).expect("ready");
        for (index, item) in items.iter().enumerate() {
            save.write(index, item.as_bytes(), true).expect("written");
        }
        for item in items {
            assert_eq!(
                std::fs::read(out.join(item)).expect("written file"),
                item.as_bytes()
            );
        }
        // Created: kept/new.txt, deep, deep/er, deep/er/c.txt, d.txt.
        assert_eq!(save.close(false), (false, 5));
        let mut left: Vec<String> = std::fs::read_dir(&out)
            .expect("out")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        left.sort();
        assert_eq!(left, ["kept"]);
        assert_eq!(
            std::fs::read(out.join("kept").join("old.txt")).expect("old"),
            b"old"
        );
        assert!(!out.join("kept").join("new.txt").exists());
    }

    /// Spec FR-033: a failure to create a file removes every file and empty folder that the action created.
    #[test]
    fn an_injected_create_failure_removes_every_created_file_and_folder() {
        let layout = layout();
        let out = layout.fixture.path("out");
        let mut save =
            Save::open(&out, many(&["new/a.txt", "x/b.txt"]), &layout.repository).expect("ready");
        save.write(0, b"a", true).expect("written");
        // A file takes the folder name of the second item after the check.
        std::fs::write(out.join("x"), "file").expect("blocker");
        assert!(matches!(save.write(1, b"b", true), Err(WriteEnd::Error(_))));
        assert_eq!(save.remove(), 2, "new/a.txt and new");
        assert_eq!(std::fs::read(out.join("x")).expect("blocker"), b"file");
        assert!(!out.join("new").exists());
    }

    /// Every entry below `root`, as sorted relative paths.
    fn listing(root: &Path) -> Vec<PathBuf> {
        let mut found = Vec::new();
        let mut folders = vec![root.to_path_buf()];
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(&folder).expect("folder") {
                let path = entry.expect("entry").path();
                if path.is_dir() {
                    folders.push(path.clone());
                }
                found.push(path.strip_prefix(root).expect("below").to_path_buf());
            }
        }
        found.sort();
        found
    }

    /// Spec FR-032 for several files: the layout walk checks each existing folder against the repository folders
    /// by final path. A bare repository `proj.git` and a worktree `wt` lie in the chosen folder.
    #[test]
    fn a_layout_into_the_common_directory_or_the_worktree_refuses_in_repository_and_creates_nothing()
     {
        let fixture = Fixture::new();
        let chosen = fixture.path("work");
        let common = chosen.join("proj.git");
        let worktree = chosen.join("wt");
        let repository = [
            worktree.clone(),
            common.join("worktrees").join("wt"),
            common.clone(),
        ];
        for folder in [
            &repository[1],
            &common.join("hooks"),
            &worktree.join("src"),
            &chosen.join("docs"),
        ] {
            std::fs::create_dir_all(folder).expect("fixture folder");
        }
        let before = listing(&chosen);
        for items in [
            ["proj.git/hooks/pre-commit", "notes.txt"],
            ["wt/src/a.txt", "notes.txt"],
            ["wt/new/a.txt", "notes.txt"],
        ] {
            assert_eq!(
                refusal(Save::open(&chosen, many(&items), &repository)),
                Refusal::InRepository,
                "{items:?}"
            );
            assert_eq!(listing(&chosen), before, "{items:?}: nothing created");
        }
        let mut save = Save::open(&chosen, many(&["docs/a.txt", "notes.txt"]), &repository)
            .expect("a folder outside the repository passes");
        save.write(0, b"a", true).expect("written");
        assert_eq!(save.close(false), (false, 1));
        assert_eq!(listing(&chosen), before);
    }

    /// Spec FR-033: any existing target refuses the whole action before any write, with the first 20 and a count.
    #[test]
    fn an_existing_target_refuses_exists_with_the_list_before_any_write() {
        let layout = layout();
        let out = layout.fixture.path("out");
        let items: Vec<String> = (0..23)
            .map(|index| format!("sub/f{index:02}.txt"))
            .collect();
        std::fs::create_dir_all(out.join("sub")).expect("sub");
        for item in &items {
            std::fs::write(out.join(item), "x").expect("existing");
        }
        let names: Vec<&str> = items
            .iter()
            .map(String::as_str)
            .chain(["new.txt"])
            .collect();
        assert_eq!(
            refusal(Save::open(&out, many(&names), &layout.repository)),
            Refusal::Exists {
                paths: items[..20].to_vec(),
                more: 3
            }
        );
        assert!(!out.join("new.txt").exists(), "no write");
    }

    /// Spec FR-033: a component that fails the component rule refuses `name` before any write.
    #[test]
    fn a_bad_component_refuses_name() {
        let layout = layout();
        let out = layout.fixture.path("out");
        for place in [one("CON"), one("a:b"), many(&["ok.txt", "sub/trail."])] {
            assert_eq!(
                refusal(Save::open(&out, place.clone(), &layout.repository)),
                Refusal::Name,
                "{place:?}"
            );
        }
        assert_eq!(std::fs::read_dir(&out).expect("out").count(), 0);
    }

    /// Contract Δ4: a frame above 64 KiB and an action above its total bound refuse `limit`. Items come in order.
    #[test]
    fn the_frame_and_total_bounds_give_limit_and_an_item_out_of_order_is_invalid() {
        let layout = layout();
        let out = layout.fixture.path("out");
        let mut save =
            Save::open(&out, many(&["a.txt", "b.txt"]), &layout.repository).expect("ready");
        assert_eq!(
            save.write(1, b"b", true),
            Err(WriteEnd::Invalid),
            "out of order"
        );
        assert_eq!(
            save.write(0, &vec![0; FRAME_BYTES + 1], false),
            Err(WriteEnd::Limit)
        );
        save.write(0, &vec![0; FRAME_BYTES], false)
            .expect("a full frame");
        save.bound(1 << 20, FRAME_BYTES as u64 + 3);
        save.write(0, b"abc", true).expect("written");
        assert_eq!(
            save.write(1, b"d", true),
            Err(WriteEnd::Limit),
            "the action bound"
        );
        assert_eq!(save.close(false), (false, 1), "the complete item goes too");
        assert_eq!(std::fs::read_dir(&out).expect("out").count(), 0);
    }

    /// Plan.md D13 (T087): the distro rule reads only the DOS form of each folder. A folder without it refuses `unreadable`.
    #[test]
    fn the_wsl_rule_reads_the_dos_form_of_each_folder_and_refuses_a_folder_without_it() {
        let checked = std::cell::RefCell::new(Vec::new());
        let check = |linux: &str| {
            checked.borrow_mut().push(linux.to_string());
            Err(Refusal::InRepository)
        };
        let rule = Rule::Wsl {
            distro: "Ubuntu-26.04",
            check: &check,
        };
        let reads = std::cell::RefCell::new(Vec::new());
        let forms = rule.read(|volume| {
            reads.borrow_mut().push(volume);
            Some(units(r"\\?\C:\out"))
        });
        assert_eq!(forms, dos(r"\\?\C:\out"), "a local folder");
        assert_eq!(reads.take(), [Volume::Dos], "no GUID read");
        assert_eq!(
            rule.check(&guid(&on_volume(r"\out"))),
            Err(Refusal::Unreadable),
            "a GUID form alone"
        );
        assert_eq!(rule.check(&Forms::default()), Err(Refusal::Unreadable));
        assert_eq!(
            rule.check(&dos(r"\\?\C:\out")),
            Ok(()),
            "outside the distro"
        );
        assert_eq!(
            rule.check(&dos(r"\\?\UNC\wsl.localhost\Ubuntu-26.04\home\u\repo")),
            Err(Refusal::InRepository)
        );
        assert_eq!(checked.take(), ["/home/u/repo"]);
    }

    /// Spec FR-032 (T089): the layout walk passes only an absent folder. A folder that the walk cannot open refuses `unreadable`.
    #[test]
    fn a_layout_folder_that_the_walk_cannot_open_refuses_unreadable() {
        let layout = layout();
        let out = layout.fixture.path("out");
        let elsewhere = layout.fixture.path("elsewhere");
        std::fs::create_dir_all(&elsewhere).expect("elsewhere");
        if !junction(&out.join("j"), &elsewhere) {
            println!("SKIP Save as layout junction: missing capability ntfs-junction (unverified)");
            return;
        }
        assert_eq!(
            refusal(Save::open(
                &out,
                many(&["j/a.txt", "n.txt"]),
                &layout.repository
            )),
            Refusal::Unreadable,
            "the no-reparse walk stops at the junction"
        );
        assert!(
            Save::open(&out, many(&["new/a.txt", "n.txt"]), &layout.repository).is_ok(),
            "an absent folder"
        );
        assert_eq!(listing(&elsewhere), Vec::<PathBuf>::new());
    }

    /// Plan.md D7 (T089): the write checks each existing folder that it opens, so a chosen folder that moved into the
    /// worktree after `saveOpen` refuses `in-repository`, and nothing is written there.
    #[test]
    fn a_layout_folder_that_moved_into_the_repository_after_the_check_refuses_the_write() {
        let layout = layout();
        let out = layout.fixture.path("out");
        std::fs::create_dir_all(out.join("sub")).expect("sub");
        let mut save =
            Save::open(&out, many(&["sub/a.txt", "b.txt"]), &layout.repository).expect("ready");
        let inside = layout.repository[0].join("out");
        std::fs::rename(&out, &inside).expect("the open folder moves below the worktree root");
        assert_eq!(
            save.write(0, b"a", true),
            Err(WriteEnd::Refused(Refusal::InRepository))
        );
        assert_eq!(save.remove(), 0);
        assert_eq!(listing(&inside), [PathBuf::from("sub")]);
    }

    /// Plan.md D7 (T092): the temporary name has a fixed length, so a one-file target name of 255 units saves.
    #[test]
    fn a_one_file_target_name_of_255_units_saves() {
        let layout = layout();
        let out = layout.fixture.path("out");
        let name = format!("{}.txt", "n".repeat(251));
        let mut save = Save::open(&out, one(&name), &layout.repository).expect("ready");
        save.write(0, b"bytes", true).expect("written");
        assert_eq!(save.close(true), (true, 1));
        assert_eq!(std::fs::read(out.join(&name)).expect("target"), b"bytes");
    }
}
