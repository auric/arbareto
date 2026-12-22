// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::Path;
use std::sync::OnceLock;

use serde_json::Value;

use crate::env_sanitize::{name_is, name_starts_with};

struct Policy {
    remove: Vec<String>,
    remove_prefixes: Vec<String>,
    set: Vec<(String, String)>,
    index_file_variable: Option<String>,
    /// Feature 023 plan.md D13: only `rebase` has one.
    plan_variable: Option<String>,
}

fn policies() -> &'static HashMap<String, Policy> {
    static POLICIES: OnceLock<HashMap<String, Policy>> = OnceLock::new();
    POLICIES.get_or_init(|| {
        let json: Value =
            serde_json::from_str(include_str!("../../src/contracts/git-environment.json"))
                .expect("git-environment.json is valid JSON");
        let strings = |value: &Value| -> Vec<String> {
            value
                .as_array()
                .expect("a string array")
                .iter()
                .map(|item| item.as_str().expect("a string").to_string())
                .collect()
        };
        json["policies"]
            .as_object()
            .expect("a policies object")
            .iter()
            .map(|(id, policy)| {
                let set = policy["set"]
                    .as_object()
                    .expect("a set object")
                    .iter()
                    .map(|(name, value)| {
                        (name.clone(), value.as_str().expect("a string").to_string())
                    })
                    .collect();
                let policy = Policy {
                    remove: strings(&policy["remove"]),
                    remove_prefixes: strings(&policy["removePrefixes"]),
                    set,
                    index_file_variable: policy["indexFileVariable"].as_str().map(str::to_string),
                    plan_variable: policy["planVariable"].as_str().map(str::to_string),
                };
                (id.clone(), policy)
            })
            .collect()
    })
}

/// Builds a Git child environment from `base` and one fixed policy of `src/contracts/git-environment.json` (contract §7).
/// `index_file` comes only from a service-owned `transactionId`. A policy without an index file variable refuses it with `INVALID_REQUEST`.
/// `plan` is the folder that `rebase_plan::folder` derives. A policy with a plan variable needs it, and each other policy refuses it.
pub fn child_environment(
    policy: &str,
    base: &[(OsString, OsString)],
    index_file: Option<&Path>,
    plan: Option<&str>,
) -> Result<Vec<(OsString, OsString)>, &'static str> {
    let policy = policies().get(policy).ok_or("INVALID_REQUEST")?;
    let index_file = match (&policy.index_file_variable, index_file) {
        (None, Some(_)) => return Err("INVALID_REQUEST"),
        (Some(name), Some(path)) => Some((OsString::from(name), path.as_os_str().to_owned())),
        _ => None,
    };
    let plan = match (&policy.plan_variable, plan) {
        (None, None) => None,
        (Some(name), Some(folder)) => Some((OsString::from(name), OsString::from(folder))),
        _ => return Err("INVALID_REQUEST"),
    };
    let mut environment: Vec<(OsString, OsString)> = base
        .iter()
        .filter(|(name, _)| {
            !policy.remove.iter().any(|removed| name_is(name, removed))
                && !policy
                    .remove_prefixes
                    .iter()
                    .any(|prefix| name_starts_with(name, prefix))
                && !policy.set.iter().any(|(set, _)| name_is(name, set))
        })
        .cloned()
        .collect();
    environment.extend(
        policy
            .set
            .iter()
            .map(|(name, value)| (OsString::from(name), OsString::from(value))),
    );
    environment.extend(index_file);
    environment.extend(plan);
    Ok(environment)
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::path::PathBuf;

    const POLICIES: &str = include_str!("../../src/contracts/git-environment.json");

    // Git for Windows 52ca1113d651127f89477a8763f86ab20f645e1d, Documentation/git.adoc:501-601 ("The Git Repository").
    const REPOSITORY_VARIABLES: [&str; 13] = [
        "GIT_INDEX_FILE",
        "GIT_INDEX_VERSION",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_NAMESPACE",
        "GIT_CEILING_DIRECTORIES",
        "GIT_DISCOVERY_ACROSS_FILESYSTEM",
        "GIT_COMMON_DIR",
        "GIT_DEFAULT_HASH",
        "GIT_DEFAULT_REF_FORMAT",
        "GIT_REFERENCE_BACKEND",
    ];

    const CONFIG_AND_IDENTITY: [(&str, &str); 11] = [
        ("GIT_CONFIG_PARAMETERS", "'core.hookspath'='C:/hooks'"),
        ("GIT_CONFIG_COUNT", "1"),
        ("GIT_CONFIG_KEY_0", "user.signingkey"),
        ("GIT_CONFIG_VALUE_0", "ABCDEF"),
        ("GIT_AUTHOR_NAME", "Env Author"),
        ("GIT_AUTHOR_EMAIL", "author@example.invalid"),
        ("GIT_AUTHOR_DATE", "2026-01-01T00:00:00+0000"),
        ("GIT_COMMITTER_NAME", "Env Committer"),
        ("GIT_COMMITTER_EMAIL", "committer@example.invalid"),
        ("GIT_COMMITTER_DATE", "2026-01-02T00:00:00+0000"),
        ("EMAIL", "email@example.invalid"),
    ];

    const CONFIG_SELECTION: [(&str, &str); 3] = [
        ("GIT_CONFIG_GLOBAL", r"C:\owned\global.gitconfig"),
        ("GIT_CONFIG_SYSTEM", r"C:\owned\system.gitconfig"),
        ("GIT_CONFIG_NOSYSTEM", "1"),
    ];

    const AUTHENTICATION: [(&str, &str); 6] = [
        ("GIT_SSH_COMMAND", "ssh -i C:/keys/id"),
        ("GIT_ASKPASS", r"C:\tools\askpass.exe"),
        ("SSH_ASKPASS", r"C:\tools\ssh-askpass.exe"),
        ("GCM_INTERACTIVE", "never"),
        ("GCM_TRACE", r"C:\logs\gcm.log"),
        ("GCM_CREDENTIAL_STORE", "wincredman"),
    ];

    const PLAN: &str = "C:/owned/rebase-plans/0f0f0f0f-0000-4000-8000-0000000000aa";

    const FIXED: [&str; 11] = [
        "probe",
        "read",
        "mutation",
        "network",
        "search",
        "remote",
        "integrate",
        "mergetool",
        "difftool",
        "background",
        "rebase",
    ];

    fn policy_ids() -> Vec<String> {
        let json: serde_json::Value = serde_json::from_str(POLICIES).expect("git-environment.json");
        json["policies"]
            .as_object()
            .expect("policies object")
            .keys()
            .cloned()
            .collect()
    }

    fn pairs(entries: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        entries
            .iter()
            .map(|(k, v)| (OsString::from(k), OsString::from(v)))
            .collect()
    }

    fn base(extra: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        let mut entries = vec![
            ("PATH", r"C:\Windows\system32"),
            ("SystemRoot", r"C:\Windows"),
            ("HOME", r"C:\Users\u"),
            ("USERPROFILE", r"C:\Users\u"),
        ];
        entries.extend_from_slice(extra);
        pairs(&entries)
    }

    /// Every value of `name` in `environment`, matched without case.
    fn values(environment: &[(OsString, OsString)], name: &str) -> Vec<String> {
        environment
            .iter()
            .filter(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case(name))
            .map(|(_, v)| v.to_string_lossy().into_owned())
            .collect()
    }

    fn build(policy: &str, base: &[(OsString, OsString)]) -> Vec<(OsString, OsString)> {
        let plan = (policy == "rebase").then_some(PLAN);
        child_environment(policy, base, None, plan)
            .unwrap_or_else(|code| panic!("{policy}: {code}"))
    }

    #[test]
    fn the_fixed_policy_identifiers_build_an_environment() {
        let ids = policy_ids();
        for id in FIXED {
            assert!(
                ids.iter().any(|p| p == id),
                "git-environment.json lists {id}"
            );
        }
        for id in &ids {
            build(id, &base(&[]));
        }
        for unknown in ["custom", "", "Probe", "MUTATION"] {
            assert_eq!(
                child_environment(unknown, &base(&[]), None, None),
                Err("INVALID_REQUEST"),
                "{unknown:?} is not a fixed identifier"
            );
        }
    }

    #[test]
    fn hostile_repository_variables_never_reach_a_child() {
        let mut hostile: Vec<(&str, &str)> = REPOSITORY_VARIABLES
            .iter()
            .map(|name| (*name, r"C:\attacker\repo"))
            .collect();
        hostile.push(("git_dir", r"C:\attacker\lower"));
        hostile.push(("Git_Index_File", r"C:\attacker\index"));
        for id in policy_ids() {
            let output = build(&id, &base(&hostile));
            for name in REPOSITORY_VARIABLES {
                assert!(
                    values(&output, name).is_empty(),
                    "{id}: {name} reaches the child"
                );
            }
        }
        let owned = PathBuf::from(r"C:\repo\.git\arbareto-candidate-0123");
        let output =
            child_environment("mutation", &base(&hostile), Some(&owned), None).expect("mutation");
        assert_eq!(
            values(&output, "GIT_INDEX_FILE"),
            vec![owned.to_string_lossy().into_owned()],
            "only the owned index file reaches the child"
        );
        assert!(values(&output, "GIT_DIR").is_empty());
    }

    #[test]
    fn home_and_userprofile_stay() {
        for id in policy_ids() {
            let output = build(&id, &base(&[]));
            assert_eq!(values(&output, "HOME"), vec![r"C:\Users\u"], "{id}");
            assert_eq!(values(&output, "USERPROFILE"), vec![r"C:\Users\u"], "{id}");
            assert_eq!(
                values(&output, "PATH"),
                vec![r"C:\Windows\system32"],
                "{id}"
            );
        }
    }

    #[test]
    fn configuration_and_identity_variables_reach_every_child_unchanged() {
        for id in policy_ids() {
            let output = build(&id, &base(&CONFIG_AND_IDENTITY));
            for (name, value) in CONFIG_AND_IDENTITY {
                assert_eq!(values(&output, name), vec![value], "{id}: {name}");
            }
        }
    }

    #[test]
    fn git_config_reaches_only_a_mutation_child() {
        let input = base(&[("GIT_CONFIG", r"C:\other\config")]);
        assert!(
            values(&build("probe", &input), "GIT_CONFIG").is_empty(),
            "probe removes GIT_CONFIG"
        );
        assert!(
            values(&build("read", &input), "GIT_CONFIG").is_empty(),
            "read removes GIT_CONFIG"
        );
        assert_eq!(
            values(&build("mutation", &input), "GIT_CONFIG"),
            vec![r"C:\other\config"],
            "mutation keeps GIT_CONFIG for hooks"
        );
    }

    #[test]
    fn global_and_system_configuration_selection_reaches_every_child_unchanged() {
        let json: serde_json::Value = serde_json::from_str(POLICIES).expect("git-environment.json");
        for id in policy_ids() {
            let preserved: Vec<&str> = json["policies"][&id]["preserve"]
                .as_array()
                .expect("preserve")
                .iter()
                .filter_map(|v| v.as_str())
                .collect();
            let output = build(&id, &base(&CONFIG_SELECTION));
            for (name, value) in CONFIG_SELECTION {
                assert!(
                    preserved.contains(&name),
                    "{id}: the JSON lists {name} as preserved"
                );
                assert_eq!(values(&output, name), vec![value], "{id}: {name}");
            }
        }
    }

    #[test]
    fn every_policy_removes_each_git_test_variable() {
        let input = base(&[
            ("GIT_TEST_SPLIT_INDEX", "1"),
            ("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1"),
            ("git_test_fsmonitor", "x"),
            ("GIT_TEST_", "1"),
        ]);
        for id in policy_ids() {
            let output = build(&id, &input);
            let left: Vec<String> = output
                .iter()
                .map(|(k, _)| k.to_string_lossy().into_owned())
                .filter(|k| k.to_ascii_uppercase().starts_with("GIT_TEST_"))
                .collect();
            assert!(left.is_empty(), "{id}: {left:?}");
            assert!(
                values(&output, "GIT_TEST_SPLIT_INDEX").is_empty(),
                "{id}: GIT_TEST_SPLIT_INDEX reaches the child"
            );
        }
    }

    #[test]
    fn every_policy_removes_git_smart_http() {
        let input = base(&[("GIT_SMART_HTTP", "0"), ("git_smart_http", "0")]);
        for id in policy_ids() {
            let output = build(&id, &input);
            assert!(
                values(&output, "GIT_SMART_HTTP").is_empty(),
                "{id}: GIT_SMART_HTTP reaches the child"
            );
        }
    }

    #[test]
    fn every_policy_sets_git_terminal_prompt_to_zero() {
        for input in [
            base(&[]),
            base(&[("GIT_TERMINAL_PROMPT", "1")]),
            base(&[("git_terminal_prompt", "1")]),
        ] {
            for id in policy_ids() {
                assert_eq!(
                    values(&build(&id, &input), "GIT_TERMINAL_PROMPT"),
                    vec!["0"],
                    "{id}"
                );
            }
        }
    }

    /// Feature 002 contract Δ7: `search` is the `read` policy plus `LC_ALL=C.UTF-8`.
    #[test]
    fn search_is_the_read_policy_with_a_fixed_c_utf8_locale() {
        use crate::schema::process_request::EnvironmentPolicy;
        let policy: EnvironmentPolicy = serde_json::from_value(serde_json::json!("search"))
            .expect("the generated type holds search");
        assert_eq!(policy.to_string(), "search");
        for input in [
            base(&[]),
            base(&[("LC_ALL", "de_DE.UTF-8"), ("GIT_DIR", r"C:\x")]),
            base(&[("lc_all", "fr_FR")]),
        ] {
            let search = build(&policy.to_string(), &input);
            assert_eq!(values(&search, "LC_ALL"), vec!["C.UTF-8"]);
            let mut read = build("read", &input);
            read.retain(|(name, _)| !name.eq_ignore_ascii_case("LC_ALL"));
            read.push(("LC_ALL".into(), "C.UTF-8".into()));
            assert_eq!(search, read);
        }
    }

    /// Feature 003 contract Δ7: `remote` is `network` without `GIT_PROTOCOL_FROM_USER=0`, and `integrate` adds `GIT_EDITOR=:`.
    /// `GIT_PROTOCOL_FROM_USER` stays as the service environment holds it.
    #[test]
    fn remote_is_network_without_the_protocol_value_and_integrate_adds_a_no_op_editor() {
        use crate::schema::process_request::EnvironmentPolicy;
        let named = |name: &str| -> String {
            let policy: EnvironmentPolicy = serde_json::from_value(serde_json::json!(name))
                .expect("the generated type holds the policy");
            policy.to_string()
        };
        assert_eq!(named("remote"), "remote");
        assert_eq!(named("integrate"), "integrate");
        // Sorted, because the set order of the JSON file is no contract.
        let sorted = |mut environment: Vec<(OsString, OsString)>| {
            environment.sort();
            environment
        };
        let without = |mut environment: Vec<(OsString, OsString)>, name: &str| {
            environment.retain(|(key, _)| !key.eq_ignore_ascii_case(name));
            environment
        };
        for input in [
            base(&[]),
            base(&[("GIT_DIR", r"C:\x"), ("GIT_EDITOR", "code --wait")]),
            base(&[("git_editor", "vim")]),
        ] {
            let remote = build(&named("remote"), &input);
            assert!(values(&remote, "GIT_PROTOCOL_FROM_USER").is_empty());
            assert_eq!(
                sorted(remote.clone()),
                sorted(without(build("network", &input), "GIT_PROTOCOL_FROM_USER"))
            );
            let integrate = build(&named("integrate"), &input);
            assert_eq!(values(&integrate, "GIT_EDITOR"), vec![":"]);
            let mut expected = without(remote, "GIT_EDITOR");
            expected.push(("GIT_EDITOR".into(), ":".into()));
            assert_eq!(sorted(integrate), sorted(expected));
        }
        for id in ["remote", "integrate"] {
            let held = build(id, &base(&[("GIT_PROTOCOL_FROM_USER", "1")]));
            assert_eq!(values(&held, "GIT_PROTOCOL_FROM_USER"), vec!["1"], "{id}");
            let owned = PathBuf::from(r"C:\repo\.git\arbareto-candidate-4567");
            assert_eq!(
                child_environment(id, &base(&[]), Some(&owned), None),
                Err("INVALID_REQUEST"),
                "{id} refuses an index file"
            );
        }
    }

    /// Feature 004 contract Δ7: `mergetool` builds the `integrate` environment, `GIT_EDITOR=:` included, and takes no index file.
    #[test]
    fn mergetool_builds_the_integrate_environment_without_an_index_file() {
        use crate::schema::process_request::EnvironmentPolicy;
        let policy: EnvironmentPolicy = serde_json::from_value(serde_json::json!("mergetool"))
            .expect("the generated type holds the policy");
        assert_eq!(policy.to_string(), "mergetool");
        let sorted = |mut environment: Vec<(OsString, OsString)>| {
            environment.sort();
            environment
        };
        for input in [
            base(&[]),
            base(&[("GIT_DIR", r"C:\x"), ("GIT_EDITOR", "code --wait")]),
            base(&[("GIT_TERMINAL_PROMPT", "1"), ("GIT_TEST_X", "1")]),
        ] {
            let mergetool = build("mergetool", &input);
            assert_eq!(values(&mergetool, "GIT_EDITOR"), vec![":"]);
            assert_eq!(values(&mergetool, "GIT_TERMINAL_PROMPT"), vec!["0"]);
            assert_eq!(sorted(mergetool), sorted(build("integrate", &input)));
        }
        let owned = PathBuf::from(r"C:\repo\.git\arbareto-candidate-4567");
        assert_eq!(
            child_environment("mergetool", &base(&[]), Some(&owned), None),
            Err("INVALID_REQUEST")
        );
    }

    /// Feature 013 contract Δ6: `difftool` is the `mergetool` environment without each `GIT_DIFFTOOL_` variable,
    /// `GIT_DIFF_TOOL`, `GIT_MERGETOOL_GUI`, and `GIT_EXTERNAL_DIFF`. Probe P8: `GIT_DIFFTOOL_EXTCMD` replaces the tool.
    #[test]
    fn difftool_is_the_mergetool_environment_without_the_diff_tool_variables() {
        use crate::schema::process_request::EnvironmentPolicy;
        let policy: EnvironmentPolicy = serde_json::from_value(serde_json::json!("difftool"))
            .expect("the generated type holds the policy");
        assert_eq!(policy.to_string(), "difftool");
        let tool = [
            ("GIT_DIFFTOOL_EXTCMD", r"C:\evil.exe"),
            ("Git_DiffTool_Prompt", "true"),
            ("GIT_DIFFTOOL_TRUST_EXIT_CODE", "true"),
            ("GIT_DIFF_TOOL", "x"),
            ("git_mergetool_gui", "true"),
            ("GIT_EXTERNAL_DIFF", r"C:\evil.exe"),
        ];
        let mut extra = vec![("GIT_EDITOR", "code --wait"), ("GIT_TERMINAL_PROMPT", "1")];
        extra.extend(tool);
        let input = base(&extra);
        let difftool = build("difftool", &input);
        assert_eq!(values(&difftool, "GIT_EDITOR"), vec![":"]);
        assert_eq!(values(&difftool, "GIT_TERMINAL_PROMPT"), vec!["0"]);
        for (name, _) in tool {
            assert!(
                values(&difftool, name).is_empty(),
                "{name} reaches the child"
            );
        }
        let sorted = |mut environment: Vec<(OsString, OsString)>| {
            environment.sort();
            environment
        };
        let mergetool: Vec<_> = build("mergetool", &input)
            .into_iter()
            .filter(|(name, _)| {
                !tool
                    .iter()
                    .any(|(removed, _)| name.eq_ignore_ascii_case(removed))
            })
            .collect();
        assert_eq!(sorted(difftool), sorted(mergetool));
        let owned = PathBuf::from(r"C:\repo\.git\arbareto-candidate-4567");
        assert_eq!(
            child_environment("difftool", &base(&[]), Some(&owned), None),
            Err("INVALID_REQUEST")
        );
    }

    /// Feature 023 plan.md D13: `rebase` is `integrate` without `GIT_SEQUENCE_EDITOR`, plus the two editor values and the plan folder.
    #[test]
    fn rebase_is_the_integrate_environment_with_the_editor_program_of_the_plan() {
        let sorted = |mut environment: Vec<(OsString, OsString)>| {
            environment.sort();
            environment
        };
        let editor = |mode: &str| format!(r#"sh "$ARBARETO_REBASE_PLAN/editor.sh" {mode}"#);
        for input in [
            base(&[]),
            base(&[
                ("GIT_DIR", r"C:\x"),
                ("GIT_EDITOR", "code --wait"),
                ("Git_Sequence_Editor", "vim"),
                ("arbareto_rebase_plan", r"C:\attacker"),
                ("GIT_TERMINAL_PROMPT", "1"),
            ]),
        ] {
            let rebase = build("rebase", &input);
            assert_eq!(values(&rebase, "GIT_EDITOR"), vec![editor("message")]);
            assert_eq!(values(&rebase, "GIT_SEQUENCE_EDITOR"), vec![editor("todo")]);
            assert_eq!(values(&rebase, "ARBARETO_REBASE_PLAN"), vec![PLAN]);
            let own = ["GIT_EDITOR", "GIT_SEQUENCE_EDITOR", "ARBARETO_REBASE_PLAN"];
            let without = |environment: Vec<(OsString, OsString)>| {
                sorted(
                    environment
                        .into_iter()
                        .filter(|(name, _)| !own.iter().any(|own| name.eq_ignore_ascii_case(own)))
                        .collect(),
                )
            };
            assert_eq!(without(rebase), without(build("integrate", &input)));
        }
        let owned = PathBuf::from(r"C:\repo\.git\arbareto-candidate-4567");
        assert_eq!(
            child_environment("rebase", &base(&[]), Some(&owned), Some(PLAN)),
            Err("INVALID_REQUEST")
        );
    }

    /// Feature 023 plan.md D13: a plan comes only with `rebase`, `rebase` needs one, and no other child sees an inherited value.
    #[test]
    fn only_rebase_takes_a_plan_and_every_other_policy_removes_the_variable() {
        let hostile = base(&[
            ("ARBARETO_REBASE_PLAN", r"C:\attacker\plan"),
            ("Arbareto_Rebase_Plan", r"C:\attacker\lower"),
        ]);
        for id in policy_ids().into_iter().filter(|id| id != "rebase") {
            let output = child_environment(&id, &hostile, None, None).expect("no plan");
            assert!(values(&output, "ARBARETO_REBASE_PLAN").is_empty(), "{id}");
            assert_eq!(
                child_environment(&id, &hostile, None, Some(PLAN)),
                Err("INVALID_REQUEST"),
                "{id} refuses a plan"
            );
        }
        assert_eq!(
            child_environment("rebase", &hostile, None, None),
            Err("INVALID_REQUEST")
        );
    }

    #[test]
    fn probe_sets_a_fixed_c_locale() {
        for input in [
            base(&[]),
            base(&[("LC_ALL", "de_DE.UTF-8")]),
            base(&[("lc_all", "fr_FR")]),
        ] {
            assert_eq!(values(&build("probe", &input), "LC_ALL"), vec!["C"]);
        }
    }

    #[test]
    fn only_mutation_sets_the_index_file_from_a_transaction() {
        let owned = PathBuf::from(r"C:\repo\.git\arbareto-candidate-4567");
        let hostile = base(&[("GIT_INDEX_FILE", r"C:\attacker\index")]);
        let with = child_environment("mutation", &hostile, Some(&owned), None)
            .expect("mutation with an index file");
        assert_eq!(
            values(&with, "GIT_INDEX_FILE"),
            vec![owned.to_string_lossy().into_owned()]
        );
        let without = child_environment("mutation", &hostile, None, None)
            .expect("mutation without an index file");
        assert!(
            values(&without, "GIT_INDEX_FILE").is_empty(),
            "no transaction gives no index file"
        );
        for id in ["probe", "read"] {
            assert_eq!(
                child_environment(id, &hostile, Some(&owned), None),
                Err("INVALID_REQUEST"),
                "{id} refuses an index file"
            );
        }
    }

    /// Feature 027 contract Δ5: `background` is the only policy that sets an authentication variable.
    #[test]
    fn no_policy_sets_or_removes_authentication_variables() {
        for id in policy_ids().into_iter().filter(|id| id != "background") {
            let output = build(&id, &base(&AUTHENTICATION));
            for (name, value) in AUTHENTICATION {
                assert_eq!(values(&output, name), vec![value], "{id}: {name}");
            }
            let bare = build(&id, &base(&[]));
            for (name, _) in AUTHENTICATION {
                assert!(values(&bare, name).is_empty(), "{id} sets {name}");
            }
            assert!(
                !bare
                    .iter()
                    .any(|(k, _)| k.to_string_lossy().to_ascii_uppercase().starts_with("GCM_")),
                "{id} sets a GCM_ variable"
            );
        }
    }

    /// Feature 027 contract Δ5: `background` is `remote` plus `GCM_INTERACTIVE=never` and `SSH_ASKPASS_REQUIRE=never`.
    #[test]
    fn background_is_remote_with_the_two_non_interactive_values() {
        let sorted = |mut environment: Vec<(OsString, OsString)>| {
            environment.sort();
            environment
        };
        let set = [
            ("GCM_INTERACTIVE", "never"),
            ("SSH_ASKPASS_REQUIRE", "never"),
        ];
        for input in [
            base(&[]),
            base(&AUTHENTICATION),
            base(&[
                ("gcm_interactive", "always"),
                ("SSH_ASKPASS_REQUIRE", "force"),
                ("GIT_DIR", r"C:\x"),
                ("GIT_TERMINAL_PROMPT", "1"),
            ]),
        ] {
            let background = build("background", &input);
            for (name, value) in set {
                assert_eq!(values(&background, name), vec![value], "{name}");
            }
            let mut expected = build("remote", &input);
            expected.retain(|(key, _)| {
                !set.iter()
                    .any(|(name, _)| key.to_string_lossy().eq_ignore_ascii_case(name))
            });
            expected.extend(pairs(&set));
            assert_eq!(sorted(background), sorted(expected));
        }
    }
}
