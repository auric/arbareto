// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// This module loads no zod, so the renderer can use it.

// Contract §7 "URL user information": the marks that end the user information. `%40` counts as `@`, because connect.c `parse_connect_url` decodes an `ssh://` or `git://` URL before it reads the host.
// Git decodes once, so `%2540` gives no host. The text in front can still be a secret, so it counts too. Only after `[<IPv6 address>` it is the valid zone 40 (RFC 6874).
export const USER_INFO_END = /@|%40|(?<!(?:^|@|%40)\[[\da-f:.]+)%(?:25)+40/gi;

// Feature 018 contract Δ6. Git `Documentation/config/http.adoc` gives the `http.proxy` form `[protocol://][user[:password]@]proxyhost[:port][/path]`.
// Each mark counts, also after a `/`, because Git also takes a malformed value. Git decodes `u:pw%40host` and signs in with it (probe on Git 2.56).
// Only an RFC 3986 section 3.1 scheme before `://` stays. Every other value starts with its authority.
export function proxyUserInfo(value: string): { start: number; end: number } | null {
  const start = /^(?:[a-z][a-z0-9+.-]*:\/\/)?/i.exec(value)![0].length;
  const last = [...value.slice(start).matchAll(USER_INFO_END)].at(-1);
  return last === undefined ? null : { start, end: start + last.index };
}
export function redactProxy(value: string): string {
  const found = proxyUserInfo(value);
  return found === null ? value : `${value.slice(0, found.start)}<redacted>${value.slice(found.end)}`;
}
export const proxyHasUserInfo = (value: string | null): boolean => value !== null && proxyUserInfo(value) !== null;
