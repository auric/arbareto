// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 013 plan.md D5: Open, Open with…, and Edit of one file that the `shellOpen` walk found (contract Δ4).

use std::os::windows::ffi::OsStrExt;
use std::path::Path;

use windows::Win32::Foundation::{ERROR_CANCELLED, HWND, S_OK};
use windows::Win32::System::Com::{
    COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
};
use windows::Win32::UI::Shell::{
    ASSOCF_NONE, ASSOCSTR_COMMAND, AssocIsDangerous, AssocQueryStringW, OAIF_EXEC, OPENASINFO,
    PathFindExtensionW, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW, SHOpenWithDialog, ShellExecuteExW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{HRESULT, PCWSTR, PWSTR, w};

use crate::process_requests::{Launched, PATH_UNITS};
use crate::schema::process_request::ShellOpenVerb;

/// The Win32 calls of one launch. `launch` builds every argument, so a test sees what the real calls get.
pub trait Win32: Sync {
    /// `CoInitializeEx` with an STA.
    fn initialize(&self) -> windows::core::Result<()>;
    fn uninitialize(&self);
    /// `AssocIsDangerous` of a NUL-terminated extension.
    fn is_dangerous(&self, extension: &[u16]) -> bool;
    /// The HRESULT of `AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_COMMAND, extension, verb)` with an output buffer.
    fn command(&self, extension: &[u16], verb: PCWSTR) -> HRESULT;
    fn execute(&self, info: &mut SHELLEXECUTEINFOW) -> windows::core::Result<()>;
    fn open_with(&self, owner: HWND, info: &OPENASINFO) -> windows::core::Result<()>;
}

/// The Windows Shell.
pub struct Shell;

impl Win32 for Shell {
    fn initialize(&self) -> windows::core::Result<()> {
        // SAFETY: `launch` calls this first on its own new thread, and it pairs a success with `uninitialize`.
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }.ok()
    }

    fn uninitialize(&self) {
        // SAFETY: `initialize` succeeded on this thread.
        unsafe { CoUninitialize() }
    }

    fn is_dangerous(&self, extension: &[u16]) -> bool {
        // SAFETY: `extension` is NUL-terminated and lives for the call.
        unsafe { AssocIsDangerous(PCWSTR(extension.as_ptr())) }.as_bool()
    }

    fn command(&self, extension: &[u16], verb: PCWSTR) -> HRESULT {
        // A NULL or short buffer gives `S_FALSE` or `E_POINTER`, never `S_OK` (Microsoft Learn `AssocQueryStringW`).
        let mut out = vec![0u16; PATH_UNITS];
        let mut units = out.len() as u32;
        // SAFETY: the strings and the buffer live for the call, and `units` is the buffer length.
        unsafe {
            AssocQueryStringW(
                ASSOCF_NONE,
                ASSOCSTR_COMMAND,
                PCWSTR(extension.as_ptr()),
                verb,
                Some(PWSTR(out.as_mut_ptr())),
                &raw mut units,
            )
        }
    }

    fn execute(&self, info: &mut SHELLEXECUTEINFOW) -> windows::core::Result<()> {
        // SAFETY: `launch` fills `cbSize` and keeps each string of `info` alive for the call.
        unsafe { ShellExecuteExW(info) }
    }

    fn open_with(&self, owner: HWND, info: &OPENASINFO) -> windows::core::Result<()> {
        // SAFETY: `owner` is null or a window handle, and `launch` keeps the file string alive for the call.
        unsafe { SHOpenWithDialog(Some(owner), info) }
    }
}

/// Opens `path` on a new STA thread (the `links.rs` pattern). `owner` is the raw main-window `HWND`.
pub fn launch(win32: &dyn Win32, owner: isize, path: &Path, verb: ShellOpenVerb) -> Launched {
    let file: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // `PathFindExtensionW` takes at most MAX_PATH units, and one name has at most 255.
    let name: Vec<u16> = path
        .file_name()
        .unwrap_or_default()
        .encode_wide()
        .chain([0])
        .collect();
    std::thread::scope(|scope| {
        scope
            .spawn(|| {
                if let Err(error) = win32.initialize() {
                    return Launched::Failed(error.code().0 as u32);
                }
                let launched = run(win32, HWND(owner as _), &file, &name, verb);
                win32.uninitialize();
                launched
            })
            .join()
            .expect("the launch thread does not panic")
    })
}

/// Plan.md D5 and research R6.5. Only `HRESULT_FROM_WIN32(ERROR_CANCELLED)` is Cancel (decision T037, research R8).
fn run(
    win32: &dyn Win32,
    owner: HWND,
    file: &[u16],
    name: &[u16],
    verb: ShellOpenVerb,
) -> Launched {
    // SAFETY: `name` is NUL-terminated, and the result points into it.
    let found = unsafe { PathFindExtensionW(PCWSTR(name.as_ptr())) };
    // SAFETY: the result points to a NUL-terminated tail of `name`, which lives here.
    let extension: Vec<u16> = unsafe { found.as_wide() }
        .iter()
        .copied()
        .chain([0])
        .collect();
    let edit = match verb {
        ShellOpenVerb::Edit => {
            if win32.command(&extension, w!("edit")) != S_OK {
                return Launched::NoEditVerb;
            }
            w!("edit")
        }
        ShellOpenVerb::Open | ShellOpenVerb::OpenWith => {
            if win32.is_dangerous(&extension) {
                return Launched::Dangerous;
            }
            PCWSTR::null()
        }
    };
    let result = if verb == ShellOpenVerb::OpenWith {
        let info = OPENASINFO {
            pcszFile: PCWSTR(file.as_ptr()),
            pcszClass: PCWSTR::null(),
            oaifInFlags: OAIF_EXEC,
        };
        win32.open_with(owner, &info)
    } else {
        // Spec FR-027: no `SEE_MASK_NOZONECHECKS`, and no repository folder as the working folder.
        let mut info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOASYNC,
            hwnd: owner,
            lpVerb: edit,
            lpFile: PCWSTR(file.as_ptr()),
            lpDirectory: PCWSTR::null(),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        win32.execute(&mut info)
    };
    match result {
        Ok(()) => Launched::Opened,
        Err(error) if error.code() == ERROR_CANCELLED.to_hresult() => Launched::Canceled,
        Err(error) => Launched::Failed(error.code().0 as u32),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::thread::ThreadId;

    use windows::Win32::Foundation::{E_FAIL, E_POINTER, ERROR_FILE_NOT_FOUND, S_FALSE};
    use windows::Win32::UI::Shell::SEE_MASK_NOZONECHECKS;

    /// `HRESULT_FROM_WIN32(ERROR_CANCELLED)`.
    const CANCELED: u32 = 0x8007_04C7;
    /// Probe P5 (research R8): the missing-verb HRESULT of `AssocQueryStringW` on the reference PC.
    const NO_VERB: u32 = 0x8007_0483;

    fn text(pointer: PCWSTR) -> Option<String> {
        // SAFETY: each pointer that `run` passes is null or a live NUL-terminated string.
        (!pointer.is_null()).then(|| String::from_utf16_lossy(unsafe { pointer.as_wide() }))
    }

    /// Records each call with its thread. The answers are fixed per fake.
    pub(crate) struct Recorder {
        pub(crate) initialized: Result<(), u32>,
        pub(crate) dangerous: bool,
        pub(crate) command: HRESULT,
        /// The result of `execute` and `open_with`. `Err` holds an HRESULT.
        pub(crate) result: Result<(), u32>,
        pub(crate) calls: Mutex<Vec<(String, ThreadId)>>,
    }

    impl Recorder {
        pub(crate) fn new() -> Recorder {
            Recorder {
                initialized: Ok(()),
                dangerous: false,
                command: S_OK,
                result: Ok(()),
                calls: Mutex::new(Vec::new()),
            }
        }

        pub(crate) fn steps(&self) -> Vec<String> {
            let calls = self.calls.lock().expect("calls");
            calls.iter().map(|(step, _)| step.clone()).collect()
        }

        fn record(&self, step: String) {
            let thread = std::thread::current().id();
            self.calls.lock().expect("calls").push((step, thread));
        }

        fn answer(&self) -> windows::core::Result<()> {
            self.result
                .map_err(|code| windows::core::Error::from_hresult(HRESULT(code as i32)))
        }
    }

    impl Win32 for Recorder {
        fn initialize(&self) -> windows::core::Result<()> {
            self.record("CoInitializeEx".to_string());
            self.initialized
                .map_err(|code| windows::core::Error::from_hresult(HRESULT(code as i32)))
        }

        fn uninitialize(&self) {
            self.record("CoUninitialize".to_string());
        }

        fn is_dangerous(&self, extension: &[u16]) -> bool {
            assert_eq!(extension.last(), Some(&0), "NUL-terminated");
            let extension = String::from_utf16_lossy(&extension[..extension.len() - 1]);
            self.record(format!("AssocIsDangerous {extension}"));
            self.dangerous
        }

        fn command(&self, extension: &[u16], verb: PCWSTR) -> HRESULT {
            let extension = String::from_utf16_lossy(&extension[..extension.len() - 1]);
            self.record(format!(
                "AssocQueryStringW {extension} {}",
                text(verb).expect("a verb")
            ));
            self.command
        }

        fn execute(&self, info: &mut SHELLEXECUTEINFOW) -> windows::core::Result<()> {
            assert_eq!(info.cbSize as usize, size_of::<SHELLEXECUTEINFOW>());
            self.record(format!(
                "ShellExecuteExW mask=0x{:X} verb={:?} directory={:?} parameters={:?} file={}",
                info.fMask,
                text(info.lpVerb),
                text(info.lpDirectory),
                text(info.lpParameters),
                text(info.lpFile).expect("a file")
            ));
            self.answer()
        }

        fn open_with(&self, _owner: HWND, info: &OPENASINFO) -> windows::core::Result<()> {
            self.record(format!(
                "SHOpenWithDialog flags=0x{:X} class={:?} file={}",
                info.oaifInFlags.0,
                text(info.pcszClass),
                text(info.pcszFile).expect("a file")
            ));
            self.answer()
        }
    }

    fn file(name: &str) -> PathBuf {
        PathBuf::from(r"C:\work\repo\src").join(name)
    }

    fn execute_step(path: &Path, verb: Option<&str>) -> String {
        format!(
            "ShellExecuteExW mask=0x100 verb={:?} directory=None parameters=None file={}",
            verb,
            path.display()
        )
    }

    /// Spec FR-024 and research R6.5: a dangerous type starts nothing for Open and Open with…, below either root.
    #[test]
    fn a_dangerous_type_makes_no_shell_execute_and_no_open_with_call() {
        for root in [r"C:\work\repo", r"C:\launch\revisions\session\copy"] {
            let path = Path::new(root).join("run.bat");
            for verb in [ShellOpenVerb::Open, ShellOpenVerb::OpenWith] {
                let win32 = Recorder {
                    dangerous: true,
                    ..Recorder::new()
                };
                assert_eq!(
                    launch(&win32, 0, &path, verb),
                    Launched::Dangerous,
                    "{verb:?}"
                );
                assert_eq!(
                    win32.steps(),
                    ["CoInitializeEx", "AssocIsDangerous .bat", "CoUninitialize"],
                    "{verb:?}"
                );
            }
        }
    }

    /// Spec FR-025 and probe P5: Edit asks only for the edit verb. A dangerous type keeps Edit.
    #[test]
    fn edit_launches_the_edit_verb_and_never_asks_assoc_is_dangerous() {
        let path = file("run.bat");
        let win32 = Recorder {
            dangerous: true,
            ..Recorder::new()
        };
        assert_eq!(
            launch(&win32, 0, &path, ShellOpenVerb::Edit),
            Launched::Opened
        );
        assert_eq!(
            win32.steps(),
            [
                "CoInitializeEx".to_string(),
                "AssocQueryStringW .bat edit".to_string(),
                execute_step(&path, Some("edit")),
                "CoUninitialize".to_string()
            ]
        );
    }

    /// Plan.md D5: only `S_OK` launches Edit. There is no fallback to Open.
    #[test]
    fn a_missing_edit_verb_refuses_no_edit_verb_and_starts_nothing() {
        let path = file("page.hta");
        for command in [HRESULT(NO_VERB as i32), S_FALSE, E_POINTER, E_FAIL] {
            let win32 = Recorder {
                command,
                ..Recorder::new()
            };
            assert_eq!(
                launch(&win32, 0, &path, ShellOpenVerb::Edit),
                Launched::NoEditVerb,
                "{command:?}"
            );
            assert_eq!(
                win32.steps(),
                [
                    "CoInitializeEx",
                    "AssocQueryStringW .hta edit",
                    "CoUninitialize"
                ],
                "{command:?}"
            );
        }
    }

    /// Spec FR-027 and plan.md D5: the default verb for Open, "edit" for Edit, no zone-check bypass, and no working folder.
    #[test]
    fn open_uses_the_default_verb_with_zone_checks_on_and_no_working_folder() {
        let path = file("notes.txt");
        let win32 = Recorder::new();
        assert_eq!(
            launch(&win32, 0, &path, ShellOpenVerb::Open),
            Launched::Opened
        );
        assert_eq!(
            win32.steps(),
            [
                "CoInitializeEx".to_string(),
                "AssocIsDangerous .txt".to_string(),
                execute_step(&path, None),
                "CoUninitialize".to_string()
            ]
        );
        for verb in [ShellOpenVerb::Open, ShellOpenVerb::Edit] {
            let win32 = Recorder::new();
            launch(&win32, 0, &path, verb);
            let steps = win32.steps();
            let execute = steps
                .iter()
                .find(|step| step.starts_with("ShellExecuteExW"))
                .expect("one execute");
            let mask = u32::from_str_radix(
                execute
                    .split(' ')
                    .nth(1)
                    .and_then(|field| field.strip_prefix("mask=0x"))
                    .expect("a mask"),
                16,
            )
            .expect("hex");
            assert_eq!(mask & SEE_MASK_NOZONECHECKS, 0, "{verb:?}");
            assert_eq!(mask, SEE_MASK_NOASYNC, "{verb:?}");
            assert!(execute.contains("directory=None"), "{verb:?}");
        }
    }

    /// Research A3: only `OAIF_EXEC` opens the file after the choice.
    #[test]
    fn open_with_passes_oaif_exec_and_the_file_only() {
        let path = file("notes.txt");
        let win32 = Recorder::new();
        assert_eq!(
            launch(&win32, 0, &path, ShellOpenVerb::OpenWith),
            Launched::Opened
        );
        assert_eq!(
            win32.steps(),
            [
                "CoInitializeEx".to_string(),
                "AssocIsDangerous .txt".to_string(),
                format!(
                    "SHOpenWithDialog flags=0x4 class=None file={}",
                    path.display()
                ),
                "CoUninitialize".to_string()
            ]
        );
    }

    /// Decision T037 (research R8): `0x800704C7` gives `canceled`, and every other failure gives `failed{hresult}`.
    /// `SHOpenWithDialog` does not document its Cancel code, so this mapping stays unverified for it (probe P6).
    #[test]
    fn the_cancel_hresult_gives_canceled_and_every_other_failure_gives_failed() {
        let path = file("notes.txt");
        for verb in [
            ShellOpenVerb::Open,
            ShellOpenVerb::OpenWith,
            ShellOpenVerb::Edit,
        ] {
            for (code, launched) in [
                (CANCELED, Launched::Canceled),
                (
                    ERROR_FILE_NOT_FOUND.to_hresult().0 as u32,
                    Launched::Failed(0x8007_0002),
                ),
                (E_FAIL.0 as u32, Launched::Failed(0x8000_4005)),
            ] {
                let win32 = Recorder {
                    result: Err(code),
                    ..Recorder::new()
                };
                assert_eq!(
                    launch(&win32, 0, &path, verb),
                    launched,
                    "{verb:?} 0x{code:08X}"
                );
            }
        }
    }

    /// The `links.rs` pattern: COM on a dedicated thread, between initialize and uninitialize. A failed initialize starts nothing.
    #[test]
    fn a_launch_runs_on_its_own_com_thread_and_a_failed_initialize_starts_nothing() {
        let path = file("notes.txt");
        let win32 = Recorder::new();
        launch(&win32, 0, &path, ShellOpenVerb::Open);
        let calls = win32.calls.lock().expect("calls");
        let thread = calls[0].1;
        assert!(calls.iter().all(|(_, id)| *id == thread), "one thread");
        assert_ne!(thread, std::thread::current().id(), "a dedicated thread");
        drop(calls);
        let win32 = Recorder {
            initialized: Err(0x8001_0106),
            ..Recorder::new()
        };
        assert_eq!(
            launch(&win32, 0, &path, ShellOpenVerb::Open),
            Launched::Failed(0x8001_0106)
        );
        assert_eq!(win32.steps(), ["CoInitializeEx"]);
    }

    /// `PathFindExtensionW` reads the last name, so a path above MAX_PATH units still gives its extension.
    #[test]
    fn the_extension_comes_from_the_last_name_of_a_long_path() {
        let long = Path::new(r"C:\work")
            .join("d".repeat(250))
            .join("e".repeat(250));
        for (name, extension) in [
            ("run.BAT", ".BAT"),
            ("archive.tar.gz", ".gz"),
            ("Makefile", ""),
        ] {
            let win32 = Recorder::new();
            launch(&win32, 0, &long.join(name), ShellOpenVerb::Open);
            assert_eq!(
                win32.steps()[1],
                format!("AssocIsDangerous {extension}"),
                "{name}"
            );
        }
    }
}
