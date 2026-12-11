// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

//! Feature 007 plan.md D7 and contracts/release.md §5: the URL of each `openReleaseLink` target.

/// A `local` build has no release.
pub const UNAVAILABLE: &str = "RELEASE_LINK_UNAVAILABLE";
pub const OPEN_FAILED: &str = "RELEASE_LINK_OPEN_FAILED";
const INVALID: &str = "INVALID_REQUEST";

/// Feature 018 spec FR-034 and contract Δ3: the release page of target `tag`.
/// `available` is the version that this start's update check found. Only that version opens.
pub fn tag_url(
    channel: &str,
    repository: &str,
    version: &str,
    available: Option<&str>,
) -> Result<String, &'static str> {
    if !crate::update_check::is_version(version) {
        return Err(INVALID);
    }
    if channel != "preview" || available != Some(version) {
        return Err(UNAVAILABLE);
    }
    Ok(format!("{repository}/releases/tag/v{version}"))
}

/// The URL of `target` for a build of `channel`, `repository` (`CARGO_PKG_REPOSITORY`), `version`, and `commit`.
pub fn url(
    channel: &str,
    repository: &str,
    version: &str,
    commit: &str,
    target: &str,
) -> Result<String, &'static str> {
    let url = match target {
        "hunspell-source" => format!(
            "{repository}/releases/download/v{version}/arbareto-{version}-hunspell-source.tar.gz"
        ),
        "tag-source" => format!("{repository}/tree/{commit}"),
        _ => return Err(INVALID),
    };
    // `build_channel.rs` admits only `local` and `preview`.
    if channel != "preview" {
        return Err(UNAVAILABLE);
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    const REPOSITORY: &str = "https://github.com/auric/arbareto";
    const COMMIT: &str = "c950776a2b4e0c2f6f7e6b1d9a1f3c5e7d9b0a12";

    #[test]
    fn a_preview_build_gives_the_two_contract_urls() {
        assert_eq!(
            url("preview", REPOSITORY, "0.1.0", COMMIT, "hunspell-source").as_deref(),
            Ok(
                "https://github.com/auric/arbareto/releases/download/v0.1.0/arbareto-0.1.0-hunspell-source.tar.gz"
            )
        );
        assert_eq!(
            url("preview", REPOSITORY, "0.1.0", COMMIT, "tag-source").as_deref(),
            Ok("https://github.com/auric/arbareto/tree/c950776a2b4e0c2f6f7e6b1d9a1f3c5e7d9b0a12")
        );
    }

    #[test]
    fn a_local_build_has_no_release_link() {
        for target in ["hunspell-source", "tag-source"] {
            assert_eq!(
                url("local", REPOSITORY, "0.1.0", COMMIT, target),
                Err(UNAVAILABLE),
                "{target}"
            );
        }
    }

    #[test]
    fn the_tag_target_opens_the_release_page_of_a_checked_version() {
        assert_eq!(
            tag_url("preview", REPOSITORY, "0.1.8", Some("0.1.8")).as_deref(),
            Ok("https://github.com/auric/arbareto/releases/tag/v0.1.8")
        );
        assert_eq!(
            tag_url("local", REPOSITORY, "0.1.8", Some("0.1.8")),
            Err(UNAVAILABLE)
        );
        for version in ["", "0.1", "v0.1.8", "0.1.8/../x", "0.1.8?a=b", "01.1.8"] {
            assert_eq!(
                tag_url("preview", REPOSITORY, version, Some(version)),
                Err(INVALID),
                "{version:?}"
            );
        }
    }

    /// Spec FR-034: the link uses the checked tag. Another version, or a start without `available`, opens nothing.
    #[test]
    fn the_tag_target_refuses_a_version_that_the_check_did_not_find() {
        assert_eq!(
            tag_url("preview", REPOSITORY, "0.1.9", Some("0.1.8")),
            Err(UNAVAILABLE)
        );
        assert_eq!(
            tag_url("preview", REPOSITORY, "0.1.8", None),
            Err(UNAVAILABLE)
        );
    }

    #[test]
    fn any_other_target_fails_validation() {
        for channel in ["preview", "local"] {
            for target in [
                "",
                "Tag-Source",
                "hunspell-source ",
                "https://example.test/",
            ] {
                assert_eq!(
                    url(channel, REPOSITORY, "0.1.0", COMMIT, target),
                    Err(INVALID),
                    "{channel} {target:?}"
                );
            }
        }
    }
}
