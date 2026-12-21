// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 018 plan.md D5 and research R3: Open in Explorer (contract Δ2 `openFolder`).
//! Probe P4 (tasks.md T009) has no host run yet: `explore` of a UNC folder and of a `\\wsl.localhost\` folder is unproven.

use std::os::windows::ffi::OsStrExt;
use std::path::Path;

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, WIN32_ERROR};
use windows::Win32::UI::Shell::{SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{PCWSTR, w};

use crate::open_file::Win32;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Opened {
    Started,
    FolderMissing,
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

/// Opens `folder` itself in Explorer, on a new STA thread (the `open_file.rs` pattern).
pub fn open(win32: &dyn Win32, folder: &Path) -> Opened {
    if let Some(fault) = fault(folder) {
        return fault;
    }
    let file: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    std::thread::scope(|scope| {
        scope
            .spawn(|| {
                if let Err(error) = win32.initialize() {
                    return Opened::Failed(code(&error));
                }
                let mut info = SHELLEXECUTEINFOW {
                    cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
                    // Arbareto shows START_FAILED, so Windows shows no message box.
                    fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
                    // Probe P4: `explore` shows the folder itself, not its parent.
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
                        "ShellExecuteExW mask=0x500 verb=Some(\"explore\") directory=None parameters=None file={}",
                        folder.display()
                    ),
                    "CoUninitialize".to_string(),
                ]
            );
        }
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
