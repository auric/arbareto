// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 006 plan.md D12: `openLicenceLink` opens a catalog URL in the default browser.
//! Feature 018 plan.md D6: the URL check of `openPullRequest`.

use windows::Win32::System::Com::{
    COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{HSTRING, PCWSTR, w};

/// The Shell calls of one link. The tests inject a launcher that records each call.
pub trait Launcher: Sync {
    /// `CoInitializeEx`. False when the call fails.
    fn initialize(&self) -> bool;
    /// The return value of `ShellExecuteW`.
    fn execute(&self, url: &str) -> isize;
    fn uninitialize(&self);
}

/// The Windows Shell.
pub struct Shell;

impl Launcher for Shell {
    fn initialize(&self) -> bool {
        // SAFETY: `open` calls this first on its own new thread, and it pairs a success with `uninitialize`.
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }.is_ok()
    }

    fn execute(&self, url: &str) -> isize {
        // SAFETY: the strings live for the call. The return value is no handle (Microsoft Learn `ShellExecuteW`).
        let opened = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                &HSTRING::from(url),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        opened.0 as isize
    }

    fn uninitialize(&self) {
        // SAFETY: `initialize` succeeded on this thread.
        unsafe { CoUninitialize() }
    }
}

/// Feature 018 plan.md D6: the shell opens only `https://github.com/<owner>/<repo>/compare/<base>...<branch>?quick_pull=1`.
pub fn is_pull_request_url(url: &str) -> bool {
    let Some(path) = url
        .strip_prefix("https://github.com/")
        .and_then(|rest| rest.strip_suffix("?quick_pull=1"))
    else {
        return false;
    };
    let parts: Vec<&str> = path.splitn(4, '/').collect();
    let [_, _, "compare", branches] = parts[..] else {
        return false;
    };
    branches
        .split_once("...")
        .is_some_and(|(base, branch)| !base.is_empty() && !branch.is_empty())
        && path.split('/').all(is_segment)
}

/// RFC 3986 unreserved characters and `%` with two uppercase hex digits. A browser resolves a dot segment, also as `%2E`, to another page.
fn is_segment(segment: &str) -> bool {
    let mut escapes = segment.split('%');
    let plain = |text: &str| {
        text.bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._~".contains(&byte))
    };
    let hex = |byte: &u8| matches!(byte, b'0'..=b'9' | b'A'..=b'F');
    !matches!(segment.replace("%2E", ".").as_str(), "" | "." | "..")
        && escapes.next().is_some_and(plain)
        && escapes.all(|text| {
            plain(text)
                && text
                    .as_bytes()
                    .get(..2)
                    .is_some_and(|digits| digits.iter().all(hex))
        })
}

/// Opens `url` on a new thread with COM initialized, as Microsoft Learn `ShellExecuteW` asks.
/// True when `ShellExecuteW` returned a value above 32.
pub fn open(launcher: &dyn Launcher, url: &str) -> bool {
    run(launcher, url).is_some_and(|value| value > 32)
}

/// The `ShellExecuteW` return value of `open`. `None` when `CoInitializeEx` fails or the thread panics.
pub fn run(launcher: &dyn Launcher, url: &str) -> Option<isize> {
    std::thread::scope(|scope| {
        scope
            .spawn(|| {
                if !launcher.initialize() {
                    return None;
                }
                let value = launcher.execute(url);
                launcher.uninitialize();
                Some(value)
            })
            .join()
            .unwrap_or(None)
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    use std::sync::Mutex;
    use std::thread::ThreadId;

    /// Records each call with its thread. `execute` returns `returned`.
    pub(crate) struct Recorder {
        pub(crate) initialized: bool,
        pub(crate) returned: isize,
        pub(crate) calls: Mutex<Vec<(String, ThreadId)>>,
    }

    impl Recorder {
        pub(crate) fn returning(returned: isize) -> Recorder {
            Recorder {
                initialized: true,
                returned,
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
    }

    impl Launcher for Recorder {
        fn initialize(&self) -> bool {
            self.record("CoInitializeEx".to_string());
            self.initialized
        }

        fn execute(&self, url: &str) -> isize {
            self.record(format!("ShellExecuteW {url}"));
            self.returned
        }

        fn uninitialize(&self) {
            self.record("CoUninitialize".to_string());
        }
    }

    /// Feature 018 T041 and spec FR-029.
    #[test]
    fn a_pull_request_url_has_the_exact_host_prefix_and_only_the_allowed_characters() {
        for url in [
            "https://github.com/o/r/compare/main...topic?quick_pull=1",
            "https://github.com/o/r/compare/main...feature/a%23b%20c_~?quick_pull=1",
            "https://github.com/o.x/.github/compare/release/1.0...%D0%9A?quick_pull=1",
        ] {
            assert!(is_pull_request_url(url), "{url}");
        }
        for url in [
            "",
            "https://github.com/",
            "https://github.com/o/r/releases/download/v1/a.exe",
            "https://github.com/o/r/releases/download/v1/a.exe?quick_pull=1",
            "https://github.com/login",
            "https://github.com/login?return_to=%2Fo%2Fr%2Fcompare%2Fmain...topic?quick_pull=1",
            "https://github.com/login/oauth/authorize?quick_pull=1",
            "https://github.com/o/r/compare/main...topic",
            "https://github.com/o/r/compare/main...topic?quick_pull=1x",
            "https://github.com/o/r/compare/main...topic?a=1?quick_pull=1",
            "https://github.com/o/r/compare/main...topic?quick_pull=1?quick_pull=1",
            "https://github.com/o/r/compare/main..topic?quick_pull=1",
            "https://github.com/o/r/compare/...topic?quick_pull=1",
            "https://github.com/o/r/compare/main...?quick_pull=1",
            "https://github.com/o/r/compare/?quick_pull=1",
            "https://github.com/o/r/compare?quick_pull=1",
            "https://github.com//r/compare/main...topic?quick_pull=1",
            "https://github.com/o//compare/main...topic?quick_pull=1",
            "https://github.com/o/r/compare/main...a//b?quick_pull=1",
            "https://github.com/o/r/compare/main...a%2?quick_pull=1",
            "https://github.com/o/r/compare/main...a%zz?quick_pull=1",
            "https://github.com/o/r/compare/main...a%2f?quick_pull=1",
            // A browser resolves a dot segment, also as `%2E` (WHATWG URL "double-dot URL path segment").
            "https://github.com/o/r/compare/../releases/download/v1/a...exe?quick_pull=1",
            "https://github.com/o/r/compare/a...b/%2E%2E/%2E%2E/%2E%2E/%2E%2E/login?quick_pull=1",
            "https://github.com/o/r/compare/a...b/.%2E/x?quick_pull=1",
            "https://github.com/o/r/compare/a...b/./x?quick_pull=1",
            "https://github.com/../r/compare/main...topic?quick_pull=1",
            "https://github.com/o/%2E/compare/main...topic?quick_pull=1",
            "https://github.com",
            "http://github.com/o/r/compare/main...topic?quick_pull=1",
            "HTTPS://github.com/o/r",
            "https://github.com.evil.example/o/r",
            "https://github.com:443/o/r",
            "https://user:token@github.com/o/r",
            "https://github.com/o/r@x",
            "https://gitlab.com/o/r",
            "file:///C:/Windows/System32/calc.exe",
            "C:\\Windows\\System32\\calc.exe",
            "https://github.com/o/r\\..",
            "https://github.com/o/r compare",
            "https://github.com/o/r\"x",
            "https://github.com/o/r#x",
            "https://github.com/o/r&x",
            "https://github.com/o/r\n",
            "https://github.com/o/r\0",
            "https://github.com/o/Київ",
            " https://github.com/o/r",
        ] {
            assert!(!is_pull_request_url(url), "{url:?}");
        }
    }

    const URL: &str = "https://raw.githubusercontent.com/wooorm/dictionaries/8cfea406b505e4d7df52d5a19bce525df98c54ab/dictionaries/uk/license";

    /// Microsoft Learn `ShellExecuteW`: COM is initialized on the calling thread before the call. A value above 32 is success.
    #[test]
    fn a_link_opens_on_its_own_thread_between_the_com_initialize_and_uninitialize() {
        for (returned, opened) in [(33, true), (42, true), (32, false), (2, false), (0, false)] {
            let launcher = Recorder::returning(returned);
            assert_eq!(open(&launcher, URL), opened, "{returned}");
            assert_eq!(
                launcher.steps(),
                [
                    "CoInitializeEx".to_string(),
                    format!("ShellExecuteW {URL}"),
                    "CoUninitialize".to_string()
                ],
                "{returned}"
            );
            let calls = launcher.calls.lock().expect("calls");
            let thread = calls[0].1;
            assert!(calls.iter().all(|(_, id)| *id == thread), "one thread");
            assert_ne!(thread, std::thread::current().id(), "a dedicated thread");
        }
    }

    #[test]
    fn a_failed_com_initialize_opens_nothing() {
        let launcher = Recorder {
            initialized: false,
            ..Recorder::returning(42)
        };
        assert!(!open(&launcher, URL));
        assert_eq!(launcher.steps(), ["CoInitializeEx"]);
    }
}
