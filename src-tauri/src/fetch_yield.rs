// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 027 contract Δ4: the named yield event of a background fetch.

use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError, SetLastError, WIN32_ERROR};
use windows::Win32::System::Threading::{CreateEventW, EVENT_MODIFY_STATE, OpenEventW, SetEvent};
use windows::core::HSTRING;

use crate::process_requests::Owned;

/// `Local\Arbareto.FetchYield.<suffix>`, with the suffix of the 001 mutex name.
pub fn event_name(suffix: &str) -> String {
    format!("Local\\Arbareto.FetchYield.{suffix}")
}

/// The holder creates the event before it takes the mutex.
/// `Ok(None)`: the event exists already (`ERROR_ALREADY_EXISTS`), so another instance keeps it open. The handle closes.
pub fn create(name: &str) -> Result<Option<Owned>, ()> {
    let name = HSTRING::from(name);
    // SAFETY: `SetLastError` has no preconditions. `name` is a live HSTRING for the call.
    // A manual-reset event stays set until its last handle closes.
    let created = unsafe {
        SetLastError(WIN32_ERROR(0));
        CreateEventW(None, true, false, &name)
    };
    // SAFETY: no call comes between `CreateEventW` and this read of its last error.
    let existed = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    let event = Owned(created.map_err(drop)?);
    Ok((!existed).then_some(event))
}

/// A user mutation sets the event of the holder. False when no holder has the event open, or when the set fails.
pub fn set(name: &str) -> bool {
    // SAFETY: the name is a live HSTRING for the call.
    let Ok(event) = (unsafe { OpenEventW(EVENT_MODIFY_STATE, false, &HSTRING::from(name)) }) else {
        return false;
    };
    let event = Owned(event);
    // SAFETY: `event` stays open until the drop.
    unsafe { SetEvent(event.0) }.is_ok()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    use windows::Win32::Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{SYNCHRONIZATION_SYNCHRONIZE, WaitForSingleObject};

    /// `Some(true)` when the event is set, `Some(false)` when it is not, `None` when no handle holds it open.
    pub(crate) fn state(name: &str) -> Option<bool> {
        // SAFETY: the name is a live HSTRING for the call.
        let event = Owned(
            unsafe { OpenEventW(SYNCHRONIZATION_SYNCHRONIZE, false, &HSTRING::from(name)) }.ok()?,
        );
        // SAFETY: `event` stays open for the call. A zero wait does not reset a manual-reset event.
        let wait = unsafe { WaitForSingleObject(event.0, 0) };
        assert!(wait == WAIT_OBJECT_0 || wait == WAIT_TIMEOUT, "{wait:?}");
        Some(wait == WAIT_OBJECT_0)
    }

    fn unique() -> String {
        event_name(&crate::settings::random_id().expect("random ID"))
    }

    #[test]
    fn the_event_name_is_local_and_takes_the_mutex_suffix() {
        assert_eq!(event_name("ab12"), "Local\\Arbareto.FetchYield.ab12");
    }

    #[test]
    fn a_set_reaches_only_an_event_that_a_holder_keeps_open() {
        let name = unique();
        assert!(!set(&name), "no holder");
        assert_eq!(state(&name), None);
        let holder = create(&name).expect("event").expect("a new event");
        assert_eq!(state(&name), Some(false), "a new event is not set");
        assert!(set(&name));
        assert_eq!(state(&name), Some(true), "the set stays");
        assert!(
            matches!(create(&name), Ok(None)),
            "an existing event gives ERROR_ALREADY_EXISTS"
        );
        assert_eq!(state(&name), Some(true), "one kernel object");
        drop(holder);
        assert_eq!(state(&name), None, "the last close removes the event");
        assert!(!set(&name));
    }
}
