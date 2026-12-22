// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 023 plan.md D13: the plan folder `<launch>/rebase-plans/<plan ID>` of a Git run with the policy `rebase`.
//! A frame names a plan only by its ID. The two folders and `editor.sh` stay open without `FILE_SHARE_DELETE` while Git runs,
//! so nothing replaces them between the check and the use. The launch directory comes from the shell, so its own path is trusted.

use std::fs::File;
use std::io::Write;
use std::os::windows::io::OwnedHandle;
use std::path::Path;
use std::sync::OnceLock;
use std::sync::atomic::AtomicBool;

use serde_json::Value;
use windows::Wdk::Storage::FileSystem::{
    FILE_CREATE, FILE_NON_DIRECTORY_FILE, FILE_OPEN, FILE_OPEN_REPARSE_POINT,
    FILE_SYNCHRONOUS_IO_NONALERT,
};
use windows::Win32::Foundation::STATUS_OBJECT_NAME_NOT_FOUND;
use windows::Win32::Storage::FileSystem::{
    DELETE, FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, FILE_WRITE_DATA, SYNCHRONIZE,
};

use crate::file_delete::open_folder;
use crate::file_facts::{create_relative, open_root, raw, read, set_disposition};
use crate::process_requests::{decode_strict, is_identifier};

const PLANS: &str = "rebase-plans";
pub(crate) const PROGRAM: &str = "editor.sh";
/// `src/contracts/limits.ts` `REBASE_PLAN_BYTES`.
pub(crate) const PLAN_BYTES: usize = 8 * 1024 * 1024;

/// The text of `editor.sh`. Only the shell writes it.
pub(crate) fn program() -> &'static str {
    static TEXT: OnceLock<String> = OnceLock::new();
    TEXT.get_or_init(|| {
        let file: Value =
            serde_json::from_str(include_str!("../../src/contracts/rebase-editor.json"))
                .expect("rebase-editor.json is valid JSON");
        file["program"]
            .as_array()
            .expect("a line array")
            .iter()
            .map(|line| format!("{}\n", line.as_str().expect("a line")))
            .collect()
    })
}

/// The value of `ARBARETO_REBASE_PLAN`, with forward slashes for `sh`. `None`: the ID is no lowercase UUID.
pub(crate) fn folder(launch: &Path, plan_id: &str) -> Option<String> {
    let launch = launch.to_str()?.replace('\\', "/");
    is_identifier(plan_id).then(|| format!("{launch}/{PLANS}/{plan_id}"))
}

/// A checked plan. The drop releases it, and the service can then remove the folder.
pub(crate) struct Held {
    _folders: [OwnedHandle; 2],
    _program: Option<File>,
}

/// Checks the plan of the repository with `git_directory`, writes `editor.sh`, and holds both. `None`: a refused plan, and no handle stays open.
/// Without `program`, the folder is the Windows record of a WSL plan. Its program lies in the distro (plan.md D11).
pub(crate) fn hold(
    launch: &Path,
    plan_id: &str,
    git_directory: &Path,
    program: bool,
    stop: &AtomicBool,
) -> Option<Held> {
    if !is_identifier(plan_id) {
        return None;
    }
    let root = open_root(launch, stop).ok()?;
    // Each open is relative to its parent handle and fails at a reparse point.
    let plans = open_folder(raw(&root), PLANS, false, stop).ok()?;
    let folder = open_folder(raw(&plans), plan_id, false, stop).ok()?;
    let share = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
    let options = FILE_SYNCHRONOUS_IO_NONALERT | FILE_NON_DIRECTORY_FILE;

    // The service registers the same `gitDirectory` text that it writes to `meta.json`.
    let access = FILE_READ_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE;
    let meta = create_relative(raw(&folder), "meta.json", access, share, FILE_OPEN, options);
    let bytes = read(raw(&meta.ok()?), PLAN_BYTES + 1, stop).ok()?;
    if bytes.len() > PLAN_BYTES {
        return None;
    }
    let meta = decode_strict(std::str::from_utf8(&bytes).ok()?)?;
    if meta["planId"].as_str()? != plan_id
        || meta["gitDirectory"].as_str()? != git_directory.to_str()?
    {
        return None;
    }

    if !program {
        return Some(Held {
            _folders: [plans, folder],
            _program: None,
        });
    }

    // A delete and a new file, so no write goes through a link or a hard link of that name.
    let access = DELETE | FILE_READ_ATTRIBUTES | SYNCHRONIZE;
    let link = options | FILE_OPEN_REPARSE_POINT;
    match create_relative(raw(&folder), PROGRAM, access, share, FILE_OPEN, link) {
        Ok(old) => set_disposition(&old).ok()?,
        Err(STATUS_OBJECT_NAME_NOT_FOUND) => {}
        Err(_) => return None,
    }
    let access = FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE;
    let created = create_relative(
        raw(&folder),
        PROGRAM,
        access,
        FILE_SHARE_READ,
        FILE_CREATE,
        options,
    );
    let mut file = File::from(created.ok()?);
    file.write_all(self::program().as_bytes()).ok()?;
    Some(Held {
        _folders: [plans, folder],
        _program: Some(file),
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use std::path::PathBuf;
    use std::process::Command;

    use serde_json::json;

    use super::*;
    use crate::jobs::tests::Fixture;
    use crate::process_requests::tests::{find_git, junction};

    const ID: &str = "0f0f0f0f-0000-4000-8000-0000000000aa";
    const GIT_DIRECTORY: &str = r"C:\repo\.git";

    /// Writes a plan folder as the service writes it, without `editor.sh`.
    pub(crate) fn write_plan(launch: &Path, id: &str, git_directory: &str) -> PathBuf {
        let folder = launch.join("rebase-plans").join(id);
        std::fs::create_dir_all(folder.join("messages")).expect("plan folder");
        let meta = json!({ "planId": id, "gitDirectory": git_directory, "rows": [], "wsl": null });
        std::fs::write(folder.join("meta.json"), meta.to_string()).expect("meta.json");
        folder
    }

    fn try_hold(launch: &Path, id: &str) -> Option<Held> {
        hold(
            launch,
            id,
            Path::new(GIT_DIRECTORY),
            true,
            &AtomicBool::new(false),
        )
    }

    fn program() -> String {
        let file: serde_json::Value =
            serde_json::from_str(include_str!("../../src/contracts/rebase-editor.json"))
                .expect("rebase-editor.json");
        let lines = file["program"].as_array().expect("program");
        lines
            .iter()
            .map(|line| format!("{}\n", line.as_str().expect("line")))
            .collect()
    }

    /// Each value that is no lowercase UUID. The last component of each path form is a valid plan ID.
    pub(crate) fn bad_ids(id: &str) -> Vec<String> {
        assert_ne!(id.to_uppercase(), id, "the ID needs a letter");
        vec![
            String::new(),
            ".".into(),
            "..".into(),
            format!(r"..\{id}"),
            format!("../rebase-plans/{id}"),
            format!(r"{id}\.."),
            format!(r"{id}\..\{id}"),
            format!(r"\\server\share\{id}"),
            format!("C:{id}"),
            format!(r"C:\{id}"),
            format!(r"\\?\C:\{id}"),
            format!(r"\\.\{id}"),
            id.to_uppercase(),
            format!("{{{id}}}"),
            format!("{id}\0"),
            format!("{id}\0.x"),
            format!("{id}\n"),
            format!("{id}."),
            format!("{id} "),
            format!("{id}::$DATA"),
            id[..35].into(),
        ]
    }

    #[test]
    fn the_folder_comes_from_the_launch_directory_and_a_uuid_only() {
        let launch = Path::new(r"C:\Users\u\AppData\Local\Arbareto");
        assert_eq!(
            folder(launch, ID),
            Some(format!(
                "C:/Users/u/AppData/Local/Arbareto/rebase-plans/{ID}"
            ))
        );
        let fixture = Fixture::new();
        write_plan(&fixture.0, ID, GIT_DIRECTORY);
        for id in bad_ids(ID) {
            assert_eq!(folder(launch, &id), None, "{id:?}");
            assert!(try_hold(&fixture.0, &id).is_none(), "{id:?}");
        }
        assert!(
            try_hold(&fixture.0, ID).is_some(),
            "control: the plan itself"
        );
    }

    #[test]
    fn a_held_plan_has_the_shell_program_and_a_file_of_that_name_is_replaced() {
        let fixture = Fixture::new();
        let plan = write_plan(&fixture.0, ID, GIT_DIRECTORY);
        let outside = fixture.path("outside.sh");
        std::fs::write(&outside, "evil").expect("outside");
        // A hard link: the replace must not write through it.
        std::fs::hard_link(&outside, plan.join("editor.sh")).expect("hard link");
        for _ in 0..2 {
            let held = try_hold(&fixture.0, ID).expect("held");
            assert_eq!(
                std::fs::read_to_string(plan.join("editor.sh")).expect("editor.sh"),
                program()
            );
            drop(held);
        }
        assert_eq!(std::fs::read_to_string(&outside).expect("outside"), "evil");
    }

    /// `INTERACTIVE_REBASE_COMMITS` rows with SHA-256 IDs, as the service writes them.
    #[test]
    fn a_plan_of_a_thousand_sha256_commits_is_held() {
        let fixture = Fixture::new();
        let plan = write_plan(&fixture.0, ID, GIT_DIRECTORY);
        let row = json!({ "oid": "f".repeat(64), "action": "fixup-c" });
        let meta = json!({ "planId": ID, "gitDirectory": GIT_DIRECTORY, "rows": vec![row; 1_000] })
            .to_string();
        assert!(meta.len() > 64 * 1024);
        std::fs::write(plan.join("meta.json"), meta).expect("meta.json");
        assert!(try_hold(&fixture.0, ID).is_some());
    }

    #[test]
    fn a_missing_plan_a_file_and_a_folder_as_the_program_are_refused() {
        let fixture = Fixture::new();
        assert!(try_hold(&fixture.0, ID).is_none(), "no plan root");
        let plans = fixture.path("rebase-plans");
        std::fs::create_dir(&plans).expect("plan root");
        assert!(try_hold(&fixture.0, ID).is_none(), "no plan folder");
        std::fs::write(plans.join(ID), "x").expect("file");
        assert!(try_hold(&fixture.0, ID).is_none(), "a file");
        std::fs::remove_file(plans.join(ID)).expect("remove");
        let plan = write_plan(&fixture.0, ID, GIT_DIRECTORY);
        std::fs::create_dir(plan.join("editor.sh")).expect("folder");
        assert!(try_hold(&fixture.0, ID).is_none(), "a folder as editor.sh");
        std::fs::remove_dir(plan.join("editor.sh")).expect("remove");
        assert!(
            try_hold(&fixture.0, ID).is_some(),
            "control: the plan itself"
        );
    }

    #[test]
    fn a_link_as_the_plan_folder_or_as_its_parent_is_refused() {
        let fixture = Fixture::new();
        let outside = fixture.path("outside");
        let target = write_plan(&outside, ID, GIT_DIRECTORY);
        assert!(
            try_hold(&outside, ID).is_some(),
            "control: the target itself"
        );
        std::fs::remove_file(target.join("editor.sh")).expect("remove");
        let plans = fixture.path("rebase-plans");
        type Link = fn(&Path, &Path) -> bool;
        let symlink: Link = |link, target| std::os::windows::fs::symlink_dir(target, link).is_ok();
        for (kind, link) in [("junction", junction as Link), ("symlink", symlink)] {
            std::fs::create_dir(&plans).expect("plan root");
            if !link(&plans.join(ID), &target) {
                std::fs::remove_dir(&plans).expect("remove");
                println!("SKIP rebase plan {kind}: missing capability (unverified)");
                continue;
            }
            assert!(try_hold(&fixture.0, ID).is_none(), "{kind} as the plan");
            std::fs::remove_dir(plans.join(ID)).expect("remove");
            std::fs::remove_dir(&plans).expect("remove");
            assert!(link(&plans, &outside.join("rebase-plans")), "{kind}");
            assert!(try_hold(&fixture.0, ID).is_none(), "{kind} as the parent");
            std::fs::remove_dir(&plans).expect("remove");
        }
        assert!(!target.join("editor.sh").exists(), "nothing went through");
    }

    #[test]
    fn a_plan_of_another_repository_or_without_its_own_record_is_refused() {
        let fixture = Fixture::new();
        let plan = write_plan(&fixture.0, ID, r"C:\other\.git");
        assert!(try_hold(&fixture.0, ID).is_none(), "another repository");
        let meta = plan.join("meta.json");
        let other = ID.replace("aa", "bb");
        for text in [
            json!({ "planId": other, "gitDirectory": GIT_DIRECTORY }).to_string(),
            json!({ "gitDirectory": GIT_DIRECTORY }).to_string(),
            json!({ "planId": ID }).to_string(),
            format!(
                "{{\"gitDirectory\":\"C:/x\",{}",
                &json!({ "planId": ID, "gitDirectory": GIT_DIRECTORY }).to_string()[1..]
            ),
            "{".into(),
            String::new(),
        ] {
            std::fs::write(&meta, &text).expect("meta.json");
            assert!(try_hold(&fixture.0, ID).is_none(), "{text}");
        }
        std::fs::remove_file(&meta).expect("remove");
        assert!(try_hold(&fixture.0, ID).is_none(), "no meta.json");
        assert!(
            !plan.join("editor.sh").exists(),
            "no program in a refused plan"
        );
        write_plan(&fixture.0, ID, GIT_DIRECTORY);
        assert!(
            try_hold(&fixture.0, ID).is_some(),
            "control: the own record"
        );
    }

    /// The use follows the check while the handles are open, so nothing can put another plan or program in between.
    #[test]
    fn a_held_plan_and_its_program_cannot_be_replaced_until_the_drop() {
        let fixture = Fixture::new();
        let plan = write_plan(&fixture.0, ID, GIT_DIRECTORY);
        let (plans, away) = (fixture.path("rebase-plans"), fixture.path("away"));
        let editor = plan.join("editor.sh");
        let held = try_hold(&fixture.0, ID).expect("held");
        assert!(std::fs::rename(&plan, &away).is_err(), "the plan");
        assert!(std::fs::rename(&plans, &away).is_err(), "the plan root");
        assert!(std::fs::write(&editor, "evil").is_err(), "a write");
        assert!(std::fs::remove_file(&editor).is_err(), "a delete");
        assert!(std::fs::rename(&editor, &away).is_err(), "a rename");
        let own = plan.join("own.sh");
        std::fs::write(&own, "evil").expect("another file");
        assert!(std::fs::rename(&own, &editor).is_err(), "a replace");
        std::fs::write(plan.join("result"), "ok\n").expect("the program writes its result");
        assert_eq!(std::fs::read_to_string(&editor).expect("read"), program());
        drop(held);
        std::fs::rename(&plan, &away).expect("control: free after the drop");
    }

    /// Git runs the editor through its own `sh`, which must open the held file.
    #[test]
    fn the_sh_of_git_reads_the_held_program() {
        let Some(git) = find_git() else { return };
        let fixture = Fixture::new();
        write_plan(&fixture.0, ID, GIT_DIRECTORY);
        let held = try_hold(&fixture.0, ID).expect("held");
        let text = r#"alias.x=!sh -n "$ARBARETO_REBASE_PLAN/editor.sh" && cat "$ARBARETO_REBASE_PLAN/editor.sh""#;
        let output = Command::new(git)
            .args(["-c", text, "x"])
            .current_dir(&fixture.0)
            .env(
                "ARBARETO_REBASE_PLAN",
                folder(&fixture.0, ID).expect("folder"),
            )
            .output()
            .expect("git");
        assert_eq!(
            (
                output.status.code(),
                String::from_utf8_lossy(&output.stdout).into_owned()
            ),
            (Some(0), program()),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        drop(held);
    }
}
