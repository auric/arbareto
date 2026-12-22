// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 018 plan.md D8, contract Δ3 and Δ4, and data-model §4: the shell side of the update check.
//! The shell decides `skipped` before any service call. The service never reads the setting.

use std::sync::{Mutex, MutexGuard};

use serde_json::{Value, json};

/// Contract Δ3 `setUpdateCheck`: a `local` build has no release channel (spec FR-031).
pub const UNAVAILABLE_LOCAL_BUILD: &str = "UNAVAILABLE_LOCAL_BUILD";
const INVALID: &str = "INVALID_REQUEST";
/// `CARGO_PKG_REPOSITORY` names the release repository under this prefix.
const GITHUB: &str = "https://github.com/";
/// Contract Δ4: the `owner` and `repository` bound.
const NAME_BYTES: usize = 100;
/// Contract Δ4 `VERSION_CHARS`.
const VERSION_BYTES: usize = 32;

/// What `checkForUpdate` does.
#[derive(Debug, PartialEq)]
pub enum Step {
    /// The renderer gets this data-model §4 value. The shell writes no service frame.
    Answer(Value),
    /// The shell forwards this contract Δ4 payload to the service.
    Forward(Value),
}

/// The data-model §4 value of one application start.
#[derive(Debug)]
struct State {
    started: bool,
    status: Value,
}

#[derive(Debug)]
pub struct Status(Mutex<State>);

impl Default for Status {
    fn default() -> Status {
        Status(Mutex::new(State {
            started: false,
            status: json!({ "result": "notChecked" }),
        }))
    }
}

impl Status {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The `readUpdateStatus` result.
    pub fn read(&self) -> Value {
        self.state().status.clone()
    }

    /// Spec FR-034: the version of a kept `available` result. The `tag` release link opens only this version.
    pub fn available(&self) -> Option<String> {
        let state = self.state();
        (state.status["result"] == "available")
            .then(|| state.status["version"].as_str().map(str::to_string))
            .flatten()
    }

    /// Spec FR-031 and FR-032: the `checkForUpdate` step for a build of `channel`, `repository`, and `version`.
    /// Only the first call of an application start can forward. Later calls answer the kept value.
    pub fn begin(
        &self,
        channel: &str,
        enabled: bool,
        repository: &str,
        version: &str,
    ) -> Result<Step, &'static str> {
        let mut state = self.state();
        if state.started {
            return Ok(Step::Answer(state.status.clone()));
        }
        state.started = true;
        // `build_channel.rs` admits only `local` and `preview`.
        let reason = if channel != "preview" {
            "local"
        } else if !enabled {
            "off"
        } else {
            let forward = request(repository, version);
            state.status = match forward {
                Ok(_) => json!({ "result": "checking" }),
                Err(_) => no_result(),
            };
            return forward.map(Step::Forward);
        };
        state.status = json!({ "result": "skipped", "reason": reason });
        Ok(Step::Answer(state.status.clone()))
    }

    /// Keeps the result of a `succeeded` service response for About (spec FR-035). Any other response is `NO_RESULT`.
    pub fn finish(&self, response: &Value) {
        let result = &response["result"];
        let known = matches!(
            result["result"].as_str(),
            Some("upToDate" | "available" | "failed")
        );
        self.state().status = if response["state"] == "succeeded" && known {
            result.clone()
        } else {
            no_result()
        };
    }
}

/// Data-model §4, user decision 2026-12-11: the check ended without a service result.
fn no_result() -> Value {
    json!({ "result": "failed", "code": "NO_RESULT" })
}

/// Contract Δ4: the service payload from the build facts. The renderer payload never reaches it.
/// Only a `preview` build forwards, so `preview` is always true (spec FR-031 and FR-033).
fn request(repository: &str, version: &str) -> Result<Value, &'static str> {
    let mut parts = repository.strip_prefix(GITHUB).ok_or(INVALID)?.split('/');
    let (Some(owner), Some(name), None) = (parts.next(), parts.next(), parts.next()) else {
        return Err(INVALID);
    };
    if !is_name(owner) || !is_name(name) || !is_version(version) {
        return Err(INVALID);
    }
    Ok(json!({
        "owner": owner,
        "repository": name,
        "version": version,
        "preview": true,
    }))
}

/// Contract Δ4 `^[A-Za-z0-9_.-]{1,100}$`.
fn is_name(text: &str) -> bool {
    (1..=NAME_BYTES).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

/// Spec FR-033: three decimal parts without leading zeros, within the contract length.
pub fn is_version(text: &str) -> bool {
    let parts: Vec<&str> = text.split('.').collect();
    text.len() <= VERSION_BYTES
        && parts.len() == 3
        && parts.iter().all(|part| {
            !part.is_empty()
                && part.bytes().all(|b| b.is_ascii_digit())
                && (part.len() == 1 || !part.starts_with('0'))
        })
}

/// Contract Δ3 `setUpdateCheck`: the new setting value. A `local` build refuses every value (spec FR-031).
pub fn set(channel: &str, payload: &Value) -> Result<bool, &'static str> {
    let enabled = payload["enabled"].as_bool().ok_or(INVALID)?;
    if channel != "preview" {
        return Err(UNAVAILABLE_LOCAL_BUILD);
    }
    Ok(enabled)
}

#[cfg(test)]
mod tests {
    use super::*;

    const REPOSITORY: &str = "https://github.com/auric/arbareto";

    fn skipped(reason: &str) -> Step {
        Step::Answer(json!({ "result": "skipped", "reason": reason }))
    }

    #[test]
    fn a_new_start_reads_not_checked() {
        assert_eq!(Status::default().read(), json!({ "result": "notChecked" }));
    }

    #[test]
    fn the_setting_off_skips_without_a_service_call() {
        let status = Status::default();
        assert_eq!(
            status.begin("preview", false, REPOSITORY, "0.1.7"),
            Ok(skipped("off"))
        );
        assert_eq!(
            status.read(),
            json!({ "result": "skipped", "reason": "off" })
        );
    }

    #[test]
    fn a_local_build_skips_without_a_service_call_also_with_the_setting_on() {
        for enabled in [false, true] {
            let status = Status::default();
            assert_eq!(
                status.begin("local", enabled, REPOSITORY, "0.1.7"),
                Ok(skipped("local")),
                "{enabled}"
            );
        }
    }

    #[test]
    fn the_setting_on_forwards_the_build_facts() {
        let status = Status::default();
        assert_eq!(
            status.begin("preview", true, REPOSITORY, "0.1.7"),
            Ok(Step::Forward(json!({
                "owner": "auric",
                "repository": "arbareto",
                "version": "0.1.7",
                "preview": true,
            })))
        );
        assert_eq!(status.read(), json!({ "result": "checking" }));
    }

    #[test]
    fn one_check_per_start() {
        let status = Status::default();
        assert!(matches!(
            status.begin("preview", true, REPOSITORY, "0.1.7"),
            Ok(Step::Forward(_))
        ));
        // A second call before the response answers the kept value and forwards nothing.
        assert_eq!(
            status.begin("preview", true, REPOSITORY, "0.1.7"),
            Ok(Step::Answer(json!({ "result": "checking" })))
        );
        let available = json!({ "result": "available", "version": "0.1.8" });
        status.finish(&json!({ "requestId": "r", "state": "succeeded", "result": available }));
        assert_eq!(status.read(), available);
        assert_eq!(
            status.begin("preview", true, REPOSITORY, "0.1.7"),
            Ok(Step::Answer(available))
        );
        let skipped_start = Status::default();
        assert_eq!(
            skipped_start.begin("preview", false, REPOSITORY, "0.1.7"),
            Ok(skipped("off"))
        );
        assert_eq!(
            skipped_start.begin("preview", true, REPOSITORY, "0.1.7"),
            Ok(skipped("off"))
        );
    }

    #[test]
    fn available_gives_only_the_version_of_a_kept_available_result() {
        let status = Status::default();
        assert_eq!(status.available(), None);
        status.finish(&json!({ "state": "succeeded", "result": { "result": "upToDate" } }));
        assert_eq!(status.available(), None);
        let status = Status::default();
        status.finish(&json!({ "state": "succeeded", "result": { "result": "available", "version": "0.1.8" } }));
        assert_eq!(status.available().as_deref(), Some("0.1.8"));
        let skipped = Status::default();
        let _ = skipped.begin("preview", false, REPOSITORY, "0.1.7");
        assert_eq!(skipped.available(), None);
    }

    #[test]
    fn a_check_without_a_service_result_is_a_failed_check() {
        for response in [
            json!({ "state": "rejected", "code": "INVALID_REQUEST" }),
            json!({ "state": "unknown", "code": "STATE_UNKNOWN" }),
            json!({ "state": "succeeded", "result": { "result": "skipped", "reason": "off" } }),
            json!({ "state": "succeeded" }),
        ] {
            let status = Status::default();
            status.finish(&response);
            assert_eq!(
                status.read(),
                json!({ "result": "failed", "code": "NO_RESULT" }),
                "{response}"
            );
        }
        let failed = json!({ "result": "failed", "code": "HTTP_STATUS", "status": 403 });
        let status = Status::default();
        status.finish(&json!({ "state": "succeeded", "result": failed }));
        assert_eq!(status.read(), failed);
    }

    #[test]
    fn the_build_repository_and_version_give_a_contract_payload() {
        assert!(request(env!("CARGO_PKG_REPOSITORY"), env!("CARGO_PKG_VERSION")).is_ok());
    }

    #[test]
    fn a_build_fact_outside_the_contract_forwards_nothing() {
        for (repository, version) in [
            ("https://gitlab.com/auric/arbareto", "0.1.7"),
            ("https://github.com/auric", "0.1.7"),
            ("https://github.com/auric/arbareto/", "0.1.7"),
            ("https://github.com/auric/arbareto/x", "0.1.7"),
            ("https://github.com/a%2fb/arbareto", "0.1.7"),
            (REPOSITORY, "0.1.7-rc1"),
            (REPOSITORY, "01.1.7"),
            (REPOSITORY, "0.1"),
        ] {
            let status = Status::default();
            assert_eq!(
                status.begin("preview", true, repository, version),
                Err(INVALID),
                "{repository} {version}"
            );
            assert_eq!(
                status.read(),
                json!({ "result": "failed", "code": "NO_RESULT" })
            );
        }
    }

    #[test]
    fn set_update_check_refuses_a_local_build() {
        assert_eq!(set("preview", &json!({ "enabled": true })), Ok(true));
        assert_eq!(set("preview", &json!({ "enabled": false })), Ok(false));
        for enabled in [true, false] {
            assert_eq!(
                set("local", &json!({ "enabled": enabled })),
                Err(UNAVAILABLE_LOCAL_BUILD)
            );
        }
        assert_eq!(set("preview", &json!({ "enabled": "yes" })), Err(INVALID));
    }

    #[test]
    fn the_version_rule_matches_spec_fr_033() {
        for good in ["0.0.0", "0.1.7", "10.20.30"] {
            assert!(is_version(good), "{good}");
        }
        for bad in [
            "", "0.1", "0.1.7.1", "01.1.7", "0.01.7", "v0.1.7", "0.1.7 ", "0.1.x", "١.٢.٣",
        ] {
            assert!(!is_version(bad), "{bad}");
        }
        assert!(is_version(&format!("0.0.{}", "1".repeat(28))));
        assert!(!is_version(&format!("0.0.{}", "1".repeat(29))));
    }
}
