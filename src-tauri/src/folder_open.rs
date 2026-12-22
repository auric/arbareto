// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 018 plan.md D5 and research R3: Open in Explorer (contract Δ2 `openFolder`).

use std::os::windows::ffi::OsStrExt;
use std::path::Path;

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, WIN32_ERROR};
use windows::Win32::System::Com::IPersist;
use windows::Win32::UI::Shell::{
    BHID_SFObject, IShellItem, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHCreateItemFromParsingName,
    SHELLEXECUTEINFOW, ShellFSFolder,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{GUID, PCWSTR, w};

use crate::open_file::{self, Win32};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Opened {
    Started,
    FolderMissing,
    /// Explorer shows a system view for this folder, not its files.
    FolderRefused,
    /// The Win32 error of the failed call.
    Failed(u32),
}

/// `None` for a folder. Only the two Win32 codes of an absent path and a non-folder give `FolderMissing`.
/// Every other failure, such as a network error, keeps its code.
pub fn fault(folder: &Path) -> Option<Opened> {
    match std::fs::metadata(folder) {
        Ok(facts) if facts.is_dir() => None,
        Ok(_) => Some(Opened::FolderMissing),
        Err(error) => Some(match error.raw_os_error().map(|code| code as u32) {
            Some(code) if [ERROR_FILE_NOT_FOUND.0, ERROR_PATH_NOT_FOUND.0].contains(&code) => {
                Opened::FolderMissing
            }
            Some(code) => Opened::Failed(code),
            // Only a path with NUL has no system code, and `native_path` refuses it first.
            None => Opened::FolderMissing,
        }),
    }
}

/// The class of the Shell folder object of a NUL-terminated path.
fn class(file: PCWSTR) -> windows::core::Result<GUID> {
    // SAFETY: `file` is NUL-terminated and outlives the call. COM is open on this thread.
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(file, None)?;
        item.BindToHandler::<_, IPersist>(None, &BHID_SFObject)?
            .GetClassID()
    }
}

/// Opens `folder` itself in Explorer.
pub fn open(folder: &Path) -> Opened {
    open_with(&open_file::Shell, class, folder)
}

/// Runs on a new STA thread (the `open_file.rs` pattern).
fn open_with(
    win32: &dyn Win32,
    class: impl Fn(PCWSTR) -> windows::core::Result<GUID> + Sync,
    folder: &Path,
) -> Opened {
    if let Some(fault) = fault(folder) {
        return fault;
    }
    // `join` adds a separator at the end. Without it, a `name.exe` or `name.lnk` beside the folder makes the call fail.
    let file: Vec<u16> = folder
        .join("")
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect();
    std::thread::scope(|scope| {
        scope
            .spawn(|| {
                if let Err(error) = win32.initialize() {
                    return Opened::Failed(code(&error));
                }
                // Explorer shows a system view for `name.{CLSID}` and for a `desktop.ini` with a CLSID, not the files.
                match class(PCWSTR(file.as_ptr())) {
                    Ok(found) if found == ShellFSFolder => {}
                    other => {
                        win32.uninitialize();
                        return other.map_or_else(
                            |error| Opened::Failed(code(&error)),
                            |_| Opened::FolderRefused,
                        );
                    }
                }
                let mut info = SHELLEXECUTEINFOW {
                    cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
                    // Arbareto shows START_FAILED, so Windows shows no message box.
                    fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
                    // `explore` shows the folder itself, not its parent.
                    lpVerb: w!("explore"),
                    lpFile: PCWSTR(file.as_ptr()),
                    nShow: SW_SHOWNORMAL.0,
                    ..Default::default()
                };
                let opened = match win32.execute(&mut info) {
                    Ok(()) => Opened::Started,
                    Err(error) => Opened::Failed(code(&error)),
                };
                win32.uninitialize();
                opened
            })
            .join()
            .expect("the launch thread does not panic")
    })
}

/// The Win32 code of an HRESULT from `HRESULT_FROM_WIN32`. Another HRESULT stays as it is.
pub fn code(error: &windows::core::Error) -> u32 {
    WIN32_ERROR::from_error(error).map_or(error.code().0 as u32, |code| code.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, ERROR_INVALID_NAME};

    use crate::jobs::tests::Fixture;
    use crate::open_file::tests::Recorder;

    fn open(win32: &dyn Win32, folder: &Path) -> Opened {
        open_with(win32, |_| Ok(ShellFSFolder), folder)
    }

    /// The real Shell call. It opens no window.
    fn real_class(file: PCWSTR) -> windows::core::Result<GUID> {
        open_file::Shell.initialize()?;
        let class = class(file);
        open_file::Shell.uninitialize();
        class
    }

    /// Spec FR-015: the verb `explore`, the literal folder, and no parameters. `0x500`: `SEE_MASK_NOASYNC` and `SEE_MASK_FLAG_NO_UI`.
    #[test]
    fn explorer_gets_the_explore_verb_and_the_literal_folder() {
        println!("ORIGIN {}", env!("CARGO_MANIFEST_DIR"));
        let fixture = Fixture::new();
        for name in ["with space; semi", "it's 'quoted' & 100%", "Київ 日本 é"] {
            let folder = fixture.path(name);
            std::fs::create_dir(&folder).expect("folder");
            let win32 = Recorder::new();
            assert_eq!(open(&win32, &folder), Opened::Started);
            assert_eq!(
                win32.steps(),
                [
                    "CoInitializeEx".to_string(),
                    format!(
                        "ShellExecuteExW mask=0x500 verb=Some(\"explore\") directory=None parameters=None file={}\\",
                        folder.display()
                    ),
                    "CoUninitialize".to_string(),
                ]
            );
        }
    }

    /// Explorer shows This PC or the Recycle Bin for `name.{CLSID}`, not the files of the folder. A program or a shortcut
    /// beside the folder changes nothing.
    #[test]
    fn a_folder_of_another_namespace_starts_nothing() {
        let fixture = Fixture::new();
        for file in ["tool.exe", "tool.lnk", "tool.cmd"] {
            std::fs::write(fixture.path(file), b"").expect("file");
        }
        for (name, opened, calls) in [
            ("tool", Opened::Started, 3),
            ("Київ; 100%", Opened::Started, 3),
            // No program registers this class.
            (
                "z.{11111111-2222-3333-4444-555555555555}",
                Opened::Started,
                3,
            ),
            (
                "pc.{20D04FE0-3AEA-1069-A2D8-08002B30309D}",
                Opened::FolderRefused,
                2,
            ),
            (
                "bin.{645FF040-5081-101B-9F08-00AA002F954E}",
                Opened::FolderRefused,
                2,
            ),
        ] {
            let folder = fixture.path(name);
            std::fs::create_dir(&folder).expect("folder");
            let win32 = Recorder::new();
            assert_eq!(open_with(&win32, real_class, &folder), opened, "{name}");
            assert_eq!(win32.steps().len(), calls, "{name}");
        }
        let win32 = Recorder::new();
        let failed = open_with(
            &win32,
            |_| Err(ERROR_ACCESS_DENIED.into()),
            &fixture.path("tool"),
        );
        assert_eq!(failed, Opened::Failed(5));
        assert_eq!(win32.steps(), ["CoInitializeEx", "CoUninitialize"]);
    }

    /// Explorer reads `desktop.ini` only in a read-only or a system folder (Microsoft Learn, "Desktop.ini").
    #[test]
    fn a_desktop_ini_with_a_class_starts_nothing_only_in_a_read_only_folder() {
        let fixture = Fixture::new();
        let opened = [true, false].map(|read_only| {
            let folder = fixture.path(&format!("read-only {read_only}"));
            std::fs::create_dir(&folder).expect("folder");
            let ini = "[.ShellClassInfo]\r\nCLSID={645FF040-5081-101B-9F08-00AA002F954E}\r\n";
            std::fs::write(folder.join("desktop.ini"), ini).expect("desktop.ini");
            let mut attributes = std::fs::metadata(&folder).expect("folder").permissions();
            attributes.set_readonly(read_only);
            std::fs::set_permissions(&folder, attributes.clone()).expect("attribute");
            let opened = open_with(&Recorder::new(), real_class, &folder);
            attributes.set_readonly(false);
            std::fs::set_permissions(&folder, attributes).expect("attribute");
            opened
        });
        assert_eq!(opened, [Opened::FolderRefused, Opened::Started]);
    }

    /// Contract Δ2 `openFolder`: a failed call gives its Win32 error, and COM closes.
    #[test]
    fn a_failed_call_gives_its_win32_error() {
        let fixture = Fixture::new();
        let folder = fixture.path("folder");
        std::fs::create_dir(&folder).expect("folder");
        let denied = ERROR_ACCESS_DENIED.to_hresult().0 as u32;
        let win32 = Recorder {
            result: Err(denied),
            ..Recorder::new()
        };
        assert_eq!(open(&win32, &folder), Opened::Failed(5));
        assert_eq!(win32.steps().last().expect("a step"), "CoUninitialize");
        // `RPC_E_CHANGED_MODE` has no Win32 facility, so the HRESULT stays.
        let win32 = Recorder {
            initialized: Err(0x8001_0106),
            ..Recorder::new()
        };
        assert_eq!(open(&win32, &folder), Opened::Failed(0x8001_0106));
        assert_eq!(win32.steps(), ["CoInitializeEx"]);
    }

    /// Contract Δ2: an absent folder and a file give `folderMissing`. Another stat error keeps its code. No call starts.
    #[test]
    fn a_missing_folder_starts_nothing() {
        let fixture = Fixture::new();
        let file = fixture.path("file.txt");
        std::fs::write(&file, b"x").expect("file");
        let win32 = Recorder::new();
        assert_eq!(open(&win32, &fixture.path("absent")), Opened::FolderMissing);
        assert_eq!(
            open(&win32, &fixture.path("absent").join("below")),
            Opened::FolderMissing
        );
        assert_eq!(open(&win32, &file), Opened::FolderMissing);
        assert_eq!(
            open(&win32, &fixture.path("a\"b")),
            Opened::Failed(ERROR_INVALID_NAME.0)
        );
        assert!(win32.steps().is_empty());
    }
}
