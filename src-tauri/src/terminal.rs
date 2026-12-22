// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 018 plan.md D5 and research R2: Open terminal (contract Δ2 `openTerminal`).
//! The folder of a Windows repository is a working folder or one argument. It never enters a command string (spec FR-013).

use std::ffi::OsString;
use std::os::windows::io::OwnedHandle;
use std::path::{Path, PathBuf};

use windows::Win32::Foundation::{ERROR_FILENAME_EXCED_RANGE, ERROR_INVALID_PARAMETER};
use windows::Win32::System::Threading::{CREATE_NEW_CONSOLE, PROCESS_CREATION_FLAGS};

use crate::folder_open::{Opened, code, fault};
use crate::settings::TerminalChoice;
use crate::spawn::SpawnError;
use crate::{dialogs, putty};

/// The registered repository that the terminal opens in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    /// `git_root`: the folder two levels above the selected Git file (research R2).
    Windows {
        git_root: PathBuf,
    },
    Wsl {
        distro: String,
        linux_path: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Started,
    /// `searched`: the file that must exist. `None`: the search of the PATH folders found no file.
    ProgramMissing {
        program: &'static str,
        searched: Option<PathBuf>,
    },
    FolderMissing,
    /// The folder path or the distro name has a character that can change the command of `program`.
    FolderRefused {
        program: &'static str,
    },
    /// The Win32 error of the failed call.
    StartFailed {
        program: &'static str,
        code: u32,
    },
}

/// One start in a new console, without a shell.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Launch {
    pub program: PathBuf,
    pub arguments: Vec<String>,
    pub current_dir: PathBuf,
}

/// The Windows calls of one start. Tests inject it.
pub trait System {
    /// `SearchPathW` in the folders of PATH only.
    fn search(&self, name: &str) -> Option<PathBuf>;
    /// The error is a Win32 code.
    fn start(&self, launch: &Launch) -> Result<(), u32>;
}

pub struct Windows;

impl System for Windows {
    fn search(&self, name: &str) -> Option<PathBuf> {
        dialogs::search_path(name)
    }

    /// Spec FR-013: the terminal gets the start environment of the shell, with the names that `env_sanitize` removes for the service.
    fn start(&self, launch: &Launch) -> Result<(), u32> {
        start_with(launch, putty::create_free)
    }
}

type Started = Result<windows::core::Result<OwnedHandle>, SpawnError>;

fn start_with(
    launch: &Launch,
    create: impl FnOnce(
        &Path,
        &[String],
        &[(OsString, OsString)],
        &Path,
        PROCESS_CREATION_FLAGS,
    ) -> Started,
) -> Result<(), u32> {
    let environment: Vec<_> = std::env::vars_os().collect();
    match create(
        &launch.program,
        &launch.arguments,
        &environment,
        &launch.current_dir,
        CREATE_NEW_CONSOLE,
    ) {
        Ok(started) => started.map(drop).map_err(|error| code(&error)),
        Err(SpawnError::CommandLineTooLong) => Err(ERROR_FILENAME_EXCED_RANGE.0),
        Err(SpawnError::InvalidArgument | SpawnError::OwnershipFailed) => {
            Err(ERROR_INVALID_PARAMETER.0)
        }
    }
}

/// Starts the program of `choice` in `folder`. A missing program never starts another one (spec FR-012).
/// `system_folder`: `GetSystemDirectoryW`.
pub fn open(
    system: &dyn System,
    system_folder: &Path,
    choice: TerminalChoice,
    folder: &Path,
    target: &Target,
) -> Outcome {
    let program = match (choice, target) {
        (TerminalChoice::WindowsTerminal, _) => "wt.exe",
        (_, Target::Wsl { .. }) => "wsl.exe",
        (TerminalChoice::Pwsh, _) => "pwsh.exe",
        (TerminalChoice::WindowsPowerShell, _) => "powershell.exe",
        (TerminalChoice::GitBash, _) => "git-bash.exe",
    };
    if let Some(program) = refusing_program(program, target) {
        return Outcome::FolderRefused { program };
    }
    match fault(folder) {
        Some(Opened::Failed(code)) => return Outcome::StartFailed { program, code },
        Some(_) => return Outcome::FolderMissing,
        None => {}
    }
    match launch(system, system_folder, program, folder, target) {
        Err(missing) => missing,
        Ok(launch) => match system.start(&launch) {
            Ok(()) => Outcome::Started,
            Err(code) => Outcome::StartFailed { program, code },
        },
    }
}

/// The program that can read the WSL name or path as another command (spec FR-013). `wsl.exe` reads both for each choice,
/// so another choice helps only when the answer is `wt.exe`. Neither program has a safe escape for these characters.
/// `wt.exe` expands `%NAME%` and splits at `;`. A profile with `elevate: true` drops `\;` and splits a second time
/// (`ConptyConnection.cpp`, `NewTerminalArgs::ToCommandline`). `wsl.exe` splits at a space and a tab, reads quotes only
/// after `--cd`, and gives the rest to the shell of the distro (`WslClient.cpp`).
fn refusing_program(program: &str, target: &Target) -> Option<&'static str> {
    let Target::Wsl { distro, linux_path } = target else {
        return None;
    };
    // The names that WSL registers (`LxssUserSession.cpp`).
    let name = |c: char| c.is_ascii_alphanumeric() || "._-".contains(c);
    if distro.is_empty()
        || !distro.chars().all(name)
        || linux_path.contains(|c: char| matches!(c, '"' | '\\') || c.is_control())
    {
        return Some("wsl.exe");
    }
    (program == "wt.exe" && linux_path.contains(['%', ';'])).then_some("wt.exe")
}

fn launch(
    system: &dyn System,
    system_folder: &Path,
    program: &'static str,
    folder: &Path,
    target: &Target,
) -> Result<Launch, Outcome> {
    // An App Execution Alias is a reparse point, so a PATH hit gets no regular-file check.
    let searched = |program| {
        system.search(program).ok_or(Outcome::ProgramMissing {
            program,
            searched: None,
        })
    };
    let fixed = |program, path: PathBuf| match path.is_file() {
        true => Ok(path),
        false => Err(Outcome::ProgramMissing {
            program,
            searched: Some(path),
        }),
    };
    let path = match program {
        "powershell.exe" => fixed(
            program,
            system_folder.join(r"WindowsPowerShell\v1.0\powershell.exe"),
        ),
        "wsl.exe" => fixed(program, system_folder.join(program)),
        "git-bash.exe" => match target {
            Target::Windows { git_root } => fixed(program, git_root.join(program)),
            Target::Wsl { .. } => unreachable!("a WSL repository starts wt.exe or wsl.exe"),
        },
        _ => searched(program),
    }?;
    let (arguments, current_dir) = match target {
        Target::Windows { .. } => {
            let arguments = match program {
                // `.` is the working folder of `wt.exe`, also when a Windows Terminal window is open.
                "wt.exe" => vec!["-d".to_string(), ".".to_string()],
                // Git for Windows `git-wrapper.c` takes `--cd=<folder>`.
                "git-bash.exe" => vec![format!("--cd={}", folder.to_string_lossy())],
                _ => Vec::new(),
            };
            (arguments, folder.to_path_buf())
        }
        Target::Wsl { distro, linux_path } => {
            let mut arguments = vec![
                "--distribution".to_string(),
                distro.clone(),
                "--cd".to_string(),
                linux_path.clone(),
            ];
            if program == "wt.exe" {
                let wsl = fixed("wsl.exe", system_folder.join("wsl.exe"))?;
                arguments.insert(0, wsl.to_string_lossy().into_owned());
            }
            // `--cd` carries the folder.
            (arguments, system_folder.to_path_buf())
        }
    };
    Ok(Launch {
        program: path,
        arguments,
        current_dir,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::cell::RefCell;

    use crate::jobs::tests::Fixture;
    use crate::spawn::command_line;

    /// Records each search and start. `found` is the answer of each PATH search.
    struct Recorder {
        found: bool,
        result: Result<(), u32>,
        searches: RefCell<Vec<String>>,
        starts: RefCell<Vec<Launch>>,
    }

    impl Recorder {
        fn new() -> Recorder {
            Recorder {
                found: true,
                result: Ok(()),
                searches: RefCell::default(),
                starts: RefCell::default(),
            }
        }
    }

    impl System for Recorder {
        fn search(&self, name: &str) -> Option<PathBuf> {
            self.searches.borrow_mut().push(name.to_string());
            self.found.then(|| Path::new(r"C:\on path").join(name))
        }

        fn start(&self, launch: &Launch) -> Result<(), u32> {
            self.starts.borrow_mut().push(launch.clone());
            self.result
        }
    }

    /// A system folder and a Git installation root that hold each fixed program.
    struct Pc {
        fixture: Fixture,
        system: PathBuf,
        git_root: PathBuf,
    }

    impl Pc {
        fn new() -> Pc {
            let fixture = Fixture::new();
            let system = fixture.path("System32");
            let git_root = fixture.path("Git root");
            for file in [
                system.join(r"WindowsPowerShell\v1.0\powershell.exe"),
                system.join("wsl.exe"),
                git_root.join("git-bash.exe"),
            ] {
                std::fs::create_dir_all(file.parent().expect("parent")).expect("folder");
                std::fs::write(&file, b"").expect("file");
            }
            Pc {
                fixture,
                system,
                git_root,
            }
        }

        fn folder(&self, name: &str) -> PathBuf {
            let folder = self.fixture.path(name);
            std::fs::create_dir_all(&folder).expect("folder");
            folder
        }

        fn windows(&self) -> Target {
            Target::Windows {
                git_root: self.git_root.clone(),
            }
        }

        fn open(
            &self,
            system: &Recorder,
            choice: TerminalChoice,
            folder: &Path,
            target: &Target,
        ) -> Outcome {
            open(system, &self.system, choice, folder, target)
        }
    }

    fn line(launch: &Launch) -> String {
        let line = command_line(&launch.program, &launch.arguments).expect("a command line");
        String::from_utf16(&line[..line.len() - 1]).expect("UTF-16")
    }

    /// Spec FR-013. Windows Terminal quotes an argument only for a space and expands `%NAME%` later (`AppCommandlineArgs.cpp`,
    /// `ConptyConnection.cpp`). `wsl.exe` splits at a space or a tab and gives the rest to the shell of the distro (`WslClient.cpp`).
    #[test]
    fn a_character_that_can_change_the_command_starts_nothing() {
        let pc = Pc::new();
        let folder = pc.folder("unc");
        let terminal = TerminalChoice::WindowsTerminal;
        let direct = TerminalChoice::GitBash;
        let paths = [
            ("/home/me/x%CommonProgramFiles%", true),
            ("/home/me/100%", true),
            ("/home/me/a;calc.exe", true),
            ("/home/me/a b;c", true),
            ("/home/me/a\tb", false),
            ("/home/me/a\nb", false),
            ("/home/me/a\u{7f}b", false),
            ("/home/me/a\u{85}b", false),
            ("/home/me/a\"b", false),
            ("/home/me/a b\\", false),
            ("/home/me/a\\;b", false),
        ];
        let distros = ["a b", "a%b", "a\"b", "a;b", "a\tb", "a\\", "[a,b]", "Ї", ""];
        let refused = |choice, distro: &str, path: &str, program| {
            let target = Target::Wsl {
                distro: distro.to_string(),
                linux_path: path.to_string(),
            };
            let system = Recorder::new();
            let outcome = pc.open(&system, choice, &folder, &target);
            match program {
                Some(program) => {
                    assert_eq!(outcome, Outcome::FolderRefused { program }, "{target:?}");
                    assert!(system.searches.borrow().is_empty());
                    assert!(system.starts.borrow().is_empty());
                }
                None => assert_eq!(outcome, Outcome::Started, "{target:?}"),
            }
        };
        for (path, direct_starts) in paths {
            let program = (!direct_starts).then_some("wsl.exe");
            refused(terminal, "Ubuntu-26.04", path, program.or(Some("wt.exe")));
            refused(direct, "Ubuntu-26.04", path, program);
        }
        for distro in distros {
            refused(terminal, distro, "/a", Some("wsl.exe"));
            refused(direct, distro, "/a", Some("wsl.exe"));
        }
        for path in ["/", "/a b c", "/$(x)`y`&|<>^!'~*?[z]#", "/Київ 日本"] {
            refused(terminal, "Ubuntu_26.04-x", path, None);
            refused(direct, "Ubuntu_26.04-x", path, None);
        }
    }

    /// Spec FR-013: the terminal gets a new console and every variable of the shell process.
    #[test]
    fn a_start_gives_the_new_console_and_the_complete_environment() {
        let launch = Launch {
            program: PathBuf::from(r"C:\on path\pwsh.exe"),
            arguments: vec!["-d".to_string(), "a b".to_string()],
            current_dir: PathBuf::from(r"C:\repo; ї"),
        };
        let seen = RefCell::new(Vec::new());
        let result = start_with(
            &launch,
            |program, arguments, environment, current_dir, console| {
                seen.borrow_mut().push((
                    program.to_path_buf(),
                    arguments.to_vec(),
                    environment.to_vec(),
                    current_dir.to_path_buf(),
                    console,
                ));
                Ok(Err(windows::Win32::Foundation::ERROR_FILE_NOT_FOUND.into()))
            },
        );
        assert_eq!(result, Err(2));
        assert_eq!(
            seen.into_inner(),
            [(
                launch.program,
                launch.arguments,
                std::env::vars_os().collect(),
                launch.current_dir,
                CREATE_NEW_CONSOLE,
            )]
        );
    }

    const FOLDERS: [&str; 4] = ["plain", "with space; semi", "it's & 100%", "Київ 日本 é"];

    /// Spec FR-011 and FR-013, research R2: the program, the arguments, and the working folder of each choice.
    #[test]
    fn each_choice_starts_its_program_in_the_folder() {
        println!("ORIGIN {}", env!("CARGO_MANIFEST_DIR"));
        let pc = Pc::new();
        for name in FOLDERS {
            let folder = pc.folder(name);
            let bash = format!("--cd={}", folder.display());
            for (choice, program, arguments) in [
                (
                    TerminalChoice::WindowsTerminal,
                    PathBuf::from(r"C:\on path\wt.exe"),
                    vec!["-d", "."],
                ),
                (
                    TerminalChoice::Pwsh,
                    PathBuf::from(r"C:\on path\pwsh.exe"),
                    vec![],
                ),
                (
                    TerminalChoice::WindowsPowerShell,
                    pc.system.join(r"WindowsPowerShell\v1.0\powershell.exe"),
                    vec![],
                ),
                (
                    TerminalChoice::GitBash,
                    pc.git_root.join("git-bash.exe"),
                    vec![bash.as_str()],
                ),
            ] {
                let system = Recorder::new();
                assert_eq!(
                    pc.open(&system, choice, &folder, &pc.windows()),
                    Outcome::Started
                );
                let starts = system.starts.borrow();
                assert_eq!(
                    *starts,
                    [Launch {
                        program,
                        arguments: arguments.iter().map(|a| a.to_string()).collect(),
                        current_dir: folder.clone(),
                    }],
                    "{choice:?}"
                );
                // Only Git Bash gets the folder as text, and it is one whole argument.
                if choice != TerminalChoice::GitBash {
                    let line = line(&starts[0]);
                    assert!(!line.contains(name), "{line}");
                }
            }
        }
    }

    /// Spec FR-014 and research R2: `wsl.exe` in a new console, or as the command of Windows Terminal.
    #[test]
    fn a_wsl_repository_starts_the_shell_of_its_distro() {
        let pc = Pc::new();
        let folder = pc.folder("unc");
        let target = Target::Wsl {
            distro: "Ubuntu-26.04".to_string(),
            linux_path: "/home/me/a b;c/Київ".to_string(),
        };
        for choice in [
            TerminalChoice::Pwsh,
            TerminalChoice::WindowsPowerShell,
            TerminalChoice::GitBash,
        ] {
            let system = Recorder::new();
            assert_eq!(pc.open(&system, choice, &folder, &target), Outcome::Started);
            let starts = system.starts.borrow();
            assert_eq!(starts[0].program, pc.system.join("wsl.exe"));
            assert_eq!(
                starts[0].arguments,
                [
                    "--distribution",
                    "Ubuntu-26.04",
                    "--cd",
                    "/home/me/a b;c/Київ"
                ]
            );
            assert_eq!(starts[0].current_dir, pc.system);
            assert!(system.searches.borrow().is_empty());
        }
        let target = Target::Wsl {
            distro: "Ubuntu-26.04".to_string(),
            linux_path: "/home/me/a b/Київ".to_string(),
        };
        let system = Recorder::new();
        assert_eq!(
            pc.open(&system, TerminalChoice::WindowsTerminal, &folder, &target),
            Outcome::Started
        );
        assert_eq!(
            line(&system.starts.borrow()[0]),
            format!(
                r#""C:\on path\wt.exe" {} --distribution Ubuntu-26.04 --cd "/home/me/a b/Київ""#,
                pc.system.join("wsl.exe").display()
            )
        );
        assert_eq!(*system.searches.borrow(), ["wt.exe"]);
    }

    /// Spec FR-012: a missing program names its search, and no other program starts.
    #[test]
    fn a_missing_program_names_its_search_and_starts_nothing() {
        let pc = Pc::new();
        let folder = pc.folder("repo");
        let empty = pc.folder("empty");
        let bare = Target::Windows {
            git_root: empty.clone(),
        };
        let wsl = Target::Wsl {
            distro: "Ubuntu-26.04".to_string(),
            linux_path: "/home/me/repo".to_string(),
        };
        // A folder with the program name is no program.
        std::fs::create_dir(empty.join("git-bash.exe")).expect("folder");
        for (choice, target, found, program, searched) in [
            (
                TerminalChoice::WindowsTerminal,
                &bare,
                false,
                "wt.exe",
                None,
            ),
            (TerminalChoice::Pwsh, &bare, false, "pwsh.exe", None),
            (
                TerminalChoice::WindowsPowerShell,
                &bare,
                true,
                "powershell.exe",
                Some(empty.join(r"WindowsPowerShell\v1.0\powershell.exe")),
            ),
            (
                TerminalChoice::GitBash,
                &bare,
                true,
                "git-bash.exe",
                Some(empty.join("git-bash.exe")),
            ),
            (TerminalChoice::WindowsTerminal, &wsl, false, "wt.exe", None),
            (
                TerminalChoice::WindowsTerminal,
                &wsl,
                true,
                "wsl.exe",
                Some(empty.join("wsl.exe")),
            ),
            (
                TerminalChoice::Pwsh,
                &wsl,
                true,
                "wsl.exe",
                Some(empty.join("wsl.exe")),
            ),
        ] {
            let system = Recorder {
                found,
                ..Recorder::new()
            };
            assert_eq!(
                open(&system, &empty, choice, &folder, target),
                Outcome::ProgramMissing { program, searched },
                "{choice:?}"
            );
            assert!(system.starts.borrow().is_empty(), "{choice:?}");
        }
    }

    /// Contract Δ2: an absent folder starts no search. A failed start keeps its Win32 code.
    #[test]
    fn a_missing_folder_and_a_failed_start_are_typed() {
        let pc = Pc::new();
        let system = Recorder {
            result: Err(5),
            ..Recorder::new()
        };
        let choice = TerminalChoice::WindowsTerminal;
        assert_eq!(
            pc.open(&system, choice, &pc.fixture.path("absent"), &pc.windows()),
            Outcome::FolderMissing
        );
        assert!(system.searches.borrow().is_empty());
        assert_eq!(
            pc.open(&system, choice, &pc.folder("repo"), &pc.windows()),
            Outcome::StartFailed {
                program: "wt.exe",
                code: 5
            }
        );
    }

    /// The real start of a file that is no program gives the code of `CreateProcessW`, and no process starts.
    #[test]
    fn a_real_start_reports_the_win32_code() {
        let pc = Pc::new();
        let launch = |program: PathBuf| Launch {
            program,
            arguments: Vec::new(),
            current_dir: pc.fixture.path(""),
        };
        assert_eq!(
            Windows.start(&launch(pc.fixture.path("absent.exe"))),
            Err(windows::Win32::Foundation::ERROR_FILE_NOT_FOUND.0)
        );
        assert_eq!(Windows.search("arbareto-absent-program.exe"), None);
    }
}
