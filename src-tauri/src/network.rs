// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 027 data-model §5: the network facts of research R8 and the window state of FR-022.
//! The shell sends facts only. The service decides the pause reason.

/// Feature 027 FR-023 and data-model §1 `available`: only the Windows build has the qualified network-cost fact of research R8.
pub const NETWORK_FACTS: bool = cfg!(windows);

/// Data-model §5 `costType`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CostType {
    Unrestricted,
    Fixed,
    Variable,
    Unknown,
}

/// Data-model §5: the reply group of `networkFacts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Facts {
    Result {
        profile: bool,
        cost_type: CostType,
        roaming: bool,
        over_data_limit: bool,
        background_restricted: bool,
        visible: bool,
        minimized: bool,
    },
    Unsupported,
    Failed,
}

/// The OS state of the main window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Window {
    pub visible: bool,
    pub minimized: bool,
}

impl Window {
    /// Contract Δ3 `windowShown`: visible and not minimized.
    pub fn shown(self) -> bool {
        self.visible && !self.minimized
    }
}

/// Without a main window handle, the window is not visible.
const NO_WINDOW: Window = Window {
    visible: false,
    minimized: false,
};

/// The answers of the research R8 calls.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Connection {
    /// The HRESULT of a failed `GetInternetConnectionProfile`. windows-rs gives a null profile as HRESULT 0.
    ProfileError(i32),
    /// A call on the profile or on its `ConnectionCost` failed.
    CostFailed,
    /// `cost_type` is the `NetworkCostType` value.
    Cost {
        cost_type: i32,
        roaming: bool,
        over_data_limit: bool,
        background_restricted: bool,
    },
}

/// Data-model §5 from the answers. An unknown `NetworkCostType` value gives `Failed`.
pub fn facts(connection: Connection, window: Window) -> Facts {
    let (profile, cost_type, roaming, over_data_limit, background_restricted) = match connection {
        // Microsoft Learn `GetInternetConnectionProfile`: null when no profile has a suitable connection.
        Connection::ProfileError(0) => (false, CostType::Unknown, false, false, false),
        Connection::ProfileError(_) | Connection::CostFailed => return Facts::Failed,
        Connection::Cost {
            cost_type,
            roaming,
            over_data_limit,
            background_restricted,
        } => {
            // The values of `windows::Networking::Connectivity::NetworkCostType`.
            let cost_type = match cost_type {
                0 => CostType::Unknown,
                1 => CostType::Unrestricted,
                2 => CostType::Fixed,
                3 => CostType::Variable,
                _ => return Facts::Failed,
            };
            (
                true,
                cost_type,
                roaming,
                over_data_limit,
                background_restricted,
            )
        }
    };
    Facts::Result {
        profile,
        cost_type,
        roaming,
        over_data_limit,
        background_restricted,
        visible: window.visible,
        minimized: window.minimized,
    }
}

/// Data-model §5 at the time of the call, without a cache. The window state is read after the cost calls.
pub fn read(hwnd: Option<isize>) -> Facts {
    match connection() {
        Some(connection) => facts(connection, window(hwnd)),
        None => Facts::Unsupported,
    }
}

/// `None`: the platform has no qualified network-cost fact (FR-023).
#[cfg(windows)]
fn connection() -> Option<Connection> {
    use windows::Networking::Connectivity::{ConnectionProfile, NetworkInformation};

    fn cost(profile: &ConnectionProfile) -> windows::core::Result<Connection> {
        let cost = profile.GetConnectionCost()?;
        Ok(Connection::Cost {
            cost_type: cost.NetworkCostType()?.0,
            roaming: cost.Roaming()?,
            over_data_limit: cost.OverDataLimit()?,
            background_restricted: cost.BackgroundDataUsageRestricted()?,
        })
    }

    // windows-core joins the MTA when the activation finds no COM apartment (factory_cache.rs), so any thread can call.
    Some(match NetworkInformation::GetInternetConnectionProfile() {
        Ok(profile) => cost(&profile).unwrap_or(Connection::CostFailed),
        Err(error) => Connection::ProfileError(error.code().0),
    })
}

#[cfg(not(windows))]
fn connection() -> Option<Connection> {
    None
}

/// `IsWindowVisible` and `IsIconic` of the main window.
#[cfg(windows)]
pub fn window(hwnd: Option<isize>) -> Window {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{IsIconic, IsWindowVisible};

    let Some(hwnd) = hwnd else {
        return NO_WINDOW;
    };
    let hwnd = HWND(hwnd as _);
    // SAFETY: both calls only read the state of the handle.
    unsafe {
        Window {
            visible: IsWindowVisible(hwnd).as_bool(),
            minimized: IsIconic(hwnd).as_bool(),
        }
    }
}

#[cfg(not(windows))]
pub fn window(_hwnd: Option<isize>) -> Window {
    NO_WINDOW
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHOWN: Window = Window {
        visible: true,
        minimized: false,
    };

    fn cost(cost_type: i32) -> Connection {
        Connection::Cost {
            cost_type,
            roaming: false,
            over_data_limit: false,
            background_restricted: false,
        }
    }

    fn result(profile: bool, cost_type: CostType) -> Facts {
        Facts::Result {
            profile,
            cost_type,
            roaming: false,
            over_data_limit: false,
            background_restricted: false,
            visible: true,
            minimized: false,
        }
    }

    #[test]
    fn each_cost_type_maps_to_its_contract_value() {
        #[cfg(windows)]
        {
            use windows::Networking::Connectivity::NetworkCostType as Raw;
            assert_eq!(
                [
                    Raw::Unknown.0,
                    Raw::Unrestricted.0,
                    Raw::Fixed.0,
                    Raw::Variable.0
                ],
                [0, 1, 2, 3]
            );
        }
        for (raw, cost_type) in [
            (0, CostType::Unknown),
            (1, CostType::Unrestricted),
            (2, CostType::Fixed),
            (3, CostType::Variable),
        ] {
            assert_eq!(facts(cost(raw), SHOWN), result(true, cost_type), "{raw}");
        }
    }

    #[test]
    fn an_unknown_cost_type_value_gives_failed() {
        for raw in [-1, 4, i32::MAX] {
            assert_eq!(facts(cost(raw), SHOWN), Facts::Failed, "{raw}");
        }
    }

    /// windows-core 0.62.2 `type.rs` `from_abi` gives a null interface as `Error::empty()`, whose `code()` is HRESULT 0.
    #[test]
    fn a_null_profile_gives_profile_false_and_cost_unknown() {
        #[cfg(windows)]
        {
            use windows::Networking::Connectivity::ConnectionProfile;
            // SAFETY: a null pointer is the null ABI value of an interface.
            let null = unsafe {
                <ConnectionProfile as windows::core::Type<ConnectionProfile>>::from_abi(
                    std::ptr::null_mut(),
                )
            };
            assert_eq!(null.map(drop).map_err(|error| error.code().0), Err(0));
        }
        assert_eq!(
            facts(Connection::ProfileError(0), SHOWN),
            result(false, CostType::Unknown)
        );
    }

    #[test]
    fn another_error_gives_failed() {
        // E_FAIL.
        let failed = 0x8000_4005_u32 as i32;
        for connection in [Connection::ProfileError(failed), Connection::CostFailed] {
            assert_eq!(facts(connection, SHOWN), Facts::Failed, "{connection:?}");
        }
    }

    #[test]
    fn the_three_flags_pass_through() {
        for (roaming, over_data_limit, background_restricted) in [
            (true, false, false),
            (false, true, false),
            (false, false, true),
        ] {
            let connection = Connection::Cost {
                cost_type: 1,
                roaming,
                over_data_limit,
                background_restricted,
            };
            assert_eq!(
                facts(connection, SHOWN),
                Facts::Result {
                    profile: true,
                    cost_type: CostType::Unrestricted,
                    roaming,
                    over_data_limit,
                    background_restricted,
                    visible: true,
                    minimized: false,
                }
            );
        }
    }

    #[test]
    fn no_window_reads_not_visible() {
        assert_eq!(window(None), NO_WINDOW);
        assert!(!window(None).shown());
        assert_eq!(
            facts(cost(1), window(None)),
            Facts::Result {
                profile: true,
                cost_type: CostType::Unrestricted,
                roaming: false,
                over_data_limit: false,
                background_restricted: false,
                visible: false,
                minimized: false,
            }
        );
    }

    /// The real Windows calls run here. They read only local OS state.
    #[test]
    fn read_gives_unsupported_only_without_network_facts() {
        assert_eq!(read(None) == Facts::Unsupported, !NETWORK_FACTS);
    }
}
