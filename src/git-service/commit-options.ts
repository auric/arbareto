// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 contract Δ4 to Δ7: `readCommitIdentity`, `readEarlierMessages`, `readCommitTemplate`, and `readFixupTarget` (plan.md D5 to D7, research.md R5 to R7, R11, R12).
// No read runs a repository program, writes Git configuration, or uses the network.

import { constants } from "node:fs";
import { open as fsOpen, type FileHandle } from "node:fs/promises";
import type { ConfigScope } from "../contracts/operations";
import { COMMIT_MESSAGE_BYTES, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, EARLIER_MESSAGES_BYTES, EARLIER_MESSAGES_ENTRIES } from "../contracts/limits";
import { NATIVE, PATH_RULES } from "../contracts/native-path";
import { linuxPathOf } from "../contracts/wsl-route";
import { authorValue, type ChangedResult, type CommitOptions } from "../contracts/commit-options";
import { IDENTITY_KEYS } from "../contracts/envelope";
import { commitIdentArgs, commitTemplateArgs, earlierMessagesArgs, isAncestorArgs, isObjectId } from "./commands";
import { createCollector, type GitRunner, type WslRunner } from "./git-runner";
import { captureHead } from "./history";
import { failureOf, isStop, type Fact, type ObserveContext } from "./hunk-publish";
import { readHandleBounded, runRead, strictUtf8, type ReadTarget } from "./read-steps";
import { environmentValue, lastBool, type ConfigEntry, type ServiceEnvironment, type TrustListing } from "./trust";
import { wslTemplate, type WslContext } from "./wsl-files";

const NUL = 0x00;

export type IdentityKey = (typeof IDENTITY_KEYS)[number];
export type IdentityValue = { name: string; email: string; nameKey: string; emailKey: string } | { missing: "name" | "email" | "both"; keys: IdentityKey[]; unusable?: IdentityKey[] };
export interface CommitIdentity {
  author: IdentityValue;
  committer: IdentityValue;
}

export type OptionsContext = ObserveContext & { runner: GitRunner & Pick<WslRunner, "wslFiles">; environment: ServiceEnvironment };

// The last value of `key`, as for `git config get`. Undefined: no entry. Null: Git cannot use the value (a key without `=`, or bytes that are no valid UTF-8).
function lastValue(entries: readonly ConfigEntry[], key: string): string | null | undefined {
  const last = entries.filter((e) => e.key === key).at(-1);
  if (last === undefined) return undefined;
  return last.value !== null && last.exact ? last.value : null;
}

// Research.md R11 and the T010 probes on Git for Windows 2.56.0 (`ident.c` `fmt_ident`, `ident_default_email`):
// a set `GIT_<ROLE>_*` variable wins, also when empty. A nonempty `<role>.*` key wins over `user.*`. A present `user.*` key wins, also when empty.
// For the email, `ident_default_email` follows `user.email`: a present `author.email` or `committer.email` gives an empty email.
// Otherwise `user.useConfigOnly` refuses, and else a nonempty `EMAIL` variable is used (T010 fix-round probes).
// Git can build a name or an email from the system, so Arbareto refuses that case.
// Git refuses an empty name and uses an empty email as-is. `missing` names the source that blocks Git.
// `environment` is null for a WSL repository: the shell sends an empty `WSLENV`, so no Windows variable reaches a distro Git.
export function identityField(entries: readonly ConfigEntry[], environment: ServiceEnvironment | null, role: "author" | "committer", field: "name" | "email"): { value: string; key: string } | { missing: IdentityKey; unusable?: true } {
  const env = (name: string) => (environment === null ? undefined : environmentValue(environment, name));
  const usable = (value: string, key: IdentityKey) => (value === "" && field === "name" ? { missing: key, unusable: true as const } : { value, key });
  const variable = `GIT_${role.toUpperCase()}_${field.toUpperCase()}` as IdentityKey;
  const fromEnv = env(variable);
  if (fromEnv !== undefined) return usable(fromEnv, variable);
  const ownKey = `${role}.${field}` as IdentityKey;
  const own = lastValue(entries, ownKey);
  if (own === null) return { missing: ownKey, unusable: true };
  if (own !== undefined && own !== "") return { value: own, key: ownKey };
  const userKey = `user.${field}` as IdentityKey;
  const user = lastValue(entries, userKey);
  if (user === null) return { missing: userKey, unusable: true };
  if (user !== undefined) return usable(user, userKey);
  if (field === "name") return { missing: userKey };
  if (lastValue(entries, "author.email") !== undefined || lastValue(entries, "committer.email") !== undefined) return { value: "", key: userKey };
  const configOnly = lastBool(entries, "user.useconfigonly");
  if (configOnly === null || configOnly.value) return { missing: userKey };
  const email = env("EMAIL");
  return email !== undefined && email !== "" ? { value: email, key: "EMAIL" } : { missing: userKey };
}

export function identityOf(entries: readonly ConfigEntry[], environment: ServiceEnvironment | null): CommitIdentity {
  const of = (role: "author" | "committer"): IdentityValue => {
    const name = identityField(entries, environment, role, "name");
    const email = identityField(entries, environment, role, "email");
    if ("value" in name && "value" in email) return { name: name.value, email: email.value, nameKey: name.key, emailKey: email.key };
    const blocked = [name, email].filter((f) => "missing" in f);
    const unusable = blocked.filter((f) => f.unusable).map((f) => f.missing);
    return { missing: blocked.length === 2 ? "both" : "missing" in name ? "name" : "email", keys: blocked.map((f) => f.missing), ...(unusable.length === 0 ? {} : { unusable }) };
  };
  return { author: of("author"), committer: of("committer") };
}

// Contract Δ4 to Δ7: the 001 `reads` gate on the trust listing. An input-limited listing can miss the last value of a key.
async function gated(ctx: ObserveContext): Promise<Fact<TrustListing>> {
  const listed = await ctx.trust.listTrust({ operationId: ctx.operationId, signal: ctx.signal, workspace: ctx.workspace });
  if (!listed.ok) return "stop" in listed ? { stop: listed.stop } : failureOf(listed.code);
  const gate = ctx.trust.gate(ctx.workspace, listed.listing, ctx.installation, "reads");
  if (gate !== null) return { code: gate };
  return listed.listing.inputLimited ? failureOf("OUTPUT_LIMIT") : { value: listed.listing };
}

const environmentOf = (ctx: OptionsContext) => (ctx.workspace.wsl === undefined ? ctx.environment : null);

// Contract Δ4.
export async function readCommitIdentity(ctx: OptionsContext): Promise<Fact<CommitIdentity>> {
  const listing = await gated(ctx);
  return "value" in listing ? { value: identityOf(listing.value.entries, environmentOf(ctx)) } : listing;
}

// One read-policy step with bounded stdout. `limited`: the bound stopped Git, so its exit status proves nothing.
async function step(ctx: ReadTarget & { runner: GitRunner }, args: string[], maxBytes: number): Promise<Fact<{ exitCode: number | null; bytes: Uint8Array; limited: boolean }>> {
  const out = createCollector({ maxBytes });
  const ran = await runRead(ctx.runner, ctx, args, out);
  if (ctx.signal.aborted) return { stop: "canceled" };
  if ("refused" in ran) return failureOf(ran.refused);
  if (ran.exit.deadline !== undefined) return { stop: "deadline" };
  if (ran.exit.diagnosticLimit) return failureOf("OUTPUT_LIMIT");
  return { value: { exitCode: ran.exit.exitCode, bytes: out.take(), limited: out.limited } };
}

// NUL-terminated fields. Null: the bytes do not end with NUL.
function fields(bytes: Uint8Array): Uint8Array[] | null {
  if (bytes.length === 0) return [];
  if (bytes[bytes.length - 1] !== NUL) return null;
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; ) {
    const end = bytes.indexOf(NUL, at);
    out.push(bytes.subarray(at, end));
    at = end + 1;
  }
  return out;
}

export interface EarlierMessages {
  state: "listed" | "unborn" | "noIdentity";
  entries: { oid: string; text: string }[];
  scanned: number;
  partial: boolean;
  excluded: number;
  keys?: [IdentityKey];
}

// Git 2.55.0 rejects a `commit -F` message of only these characters (contract §5 `CommitMessage`). Such a text cannot go into the editor as a message.
const BLANK = /^[ \t\n\r]*$/;

// Contract Δ5 and plan.md D6. Research.md R5: three NUL-terminated fields for each commit. At the 4 MiB bound only complete records count.
export async function readEarlierMessages(ctx: OptionsContext): Promise<Fact<EarlierMessages>> {
  const none = { entries: [], scanned: 0, partial: false, excluded: 0 };
  const listing = await gated(ctx);
  if (!("value" in listing)) return listing;
  const head = await captureHead(ctx.runner, ctx);
  if (isStop(head)) return head;
  if ("failed" in head) return failureOf(head.failed);
  if (head.state === "unborn") return { value: { state: "unborn", ...none } };
  const author = identityField(listing.value.entries, environmentOf(ctx), "author", "email");
  if ("missing" in author) return { value: { state: "noIdentity", ...none, keys: [author.missing] } };
  const email = Buffer.from(author.value, "utf8");

  const read = await step(ctx, earlierMessagesArgs(), EARLIER_MESSAGES_BYTES);
  if (!("value" in read)) return read;
  let bytes = read.value.bytes;
  if (read.value.limited) {
    // Keep the complete records only: every third NUL ends one.
    let count = 0;
    let end = 0;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === NUL && ++count % 3 === 0) end = i + 1;
    bytes = bytes.subarray(0, end);
  } else if (read.value.exitCode !== 0) return { code: "GIT_FAILED" };
  const parts = fields(bytes);
  if (parts === null || parts.length % 3 !== 0) return { code: "MALFORMED_GIT_OUTPUT" };
  const entries: { oid: string; text: string }[] = [];
  const seen = new Set<string>();
  let excluded = 0;
  for (let i = 0; i < parts.length; i += 3) {
    const oid = Buffer.from(parts[i]!).toString("latin1");
    if (!isObjectId(oid, ctx.workspace.objectFormat)) return { code: "MALFORMED_GIT_OUTPUT" };
    if (entries.length === EARLIER_MESSAGES_ENTRIES || Buffer.compare(parts[i + 1]!, email) !== 0) continue;
    const raw = parts[i + 2]!;
    let text: string;
    try {
      if (raw.length > COMMIT_MESSAGE_BYTES) throw new RangeError("message bound");
      text = strictUtf8.decode(raw);
    } catch {
      excluded++;
      continue;
    }
    if (BLANK.test(text) || seen.has(text)) continue;
    seen.add(text);
    entries.push({ oid, text });
  }
  return { value: { state: "listed", entries, scanned: parts.length / 3, partial: read.value.limited, excluded } };
}

export type TemplateValue =
  | { state: "unset" }
  | { state: "repositoryScoped"; path: string; scope: ConfigScope }
  | { state: "loaded"; path: string; scope: ConfigScope; origin: string; text: string }
  | { state: "refused"; path: string; scope: ConfigScope; reason: "TEMPLATE_MISSING" | "TEMPLATE_NOT_FILE" | "TEMPLATE_TOO_LARGE" | "TEMPLATE_NOT_TEXT" | "TEMPLATE_READ_FAILED"; errno?: string };

// FR-025 and FR-028: only the user's own scopes load without the explicit action. `submodule` and `unknown` are no user scope.
const OWN_SCOPES: readonly string[] = ["global", "system", "command"];
const SCOPES: readonly string[] = ["system", "global", "local", "worktree", "command", "submodule", "unknown"];
// Contract Δ6 `ShownPath`.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export type TemplateOpener = (path: string) => Promise<FileHandle>;
const openTemplate: TemplateOpener = (path) => fsOpen(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));

type TemplateFile = { text: string } | { reason: Extract<TemplateValue, { state: "refused" }>["reason"]; errno?: string };

function templateText(bytes: Uint8Array): TemplateFile {
  try {
    const text = strictUtf8.decode(bytes);
    return text.includes("\0") ? { reason: "TEMPLATE_NOT_TEXT" } : { text };
  } catch {
    return { reason: "TEMPLATE_NOT_TEXT" };
  }
}

// The shell gives `access-denied` for `EACCES` and `io-error` for `EIO` (`code` of `wsl-process.json`).
const WSL_REFUSALS = {
  missing: { reason: "TEMPLATE_MISSING" },
  "not-file": { reason: "TEMPLATE_NOT_FILE" },
  "too-large": { reason: "TEMPLATE_TOO_LARGE" },
  "access-denied": { reason: "TEMPLATE_READ_FAILED", errno: "EACCES" },
  "io-error": { reason: "TEMPLATE_READ_FAILED", errno: "EIO" },
  "other-error": { reason: "TEMPLATE_READ_FAILED" },
} as const;

export async function wslTemplateFile(ctx: WslContext, value: string): Promise<Fact<TemplateFile>> {
  const read = await wslTemplate(ctx, value);
  if (!("value" in read)) return read;
  const { bytes, refused } = read.value;
  return { value: refused === undefined ? templateText(Buffer.from(bytes!, "base64")) : WSL_REFUSALS[refused] };
}

// Research.md R7 on one handle: the type and the size from `fstat`, a bounded read, then the size again. Git follows a link, so the handle does too.
async function templateFile(path: string, opener: TemplateOpener): Promise<TemplateFile> {
  if (NATIVE.isDevice(path)) return { reason: "TEMPLATE_NOT_FILE" };
  let handle: FileHandle;
  try {
    handle = await opener(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (code === "ENOENT" || code === "ENOTDIR") return { reason: "TEMPLATE_MISSING" };
    if (code === "EISDIR") return { reason: "TEMPLATE_NOT_FILE" };
    return { reason: "TEMPLATE_READ_FAILED", ...(code === "" ? {} : { errno: code.slice(0, 32) }) };
  }
  try {
    const before = await handle.stat();
    if (!before.isFile()) return { reason: "TEMPLATE_NOT_FILE" };
    if (before.size > COMMIT_MESSAGE_BYTES) return { reason: "TEMPLATE_TOO_LARGE" };
    const bytes = await readHandleBounded(handle, COMMIT_MESSAGE_BYTES);
    if (bytes === "over" || (await handle.stat()).size > COMMIT_MESSAGE_BYTES) return { reason: "TEMPLATE_TOO_LARGE" };
    return templateText(bytes);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    return { reason: "TEMPLATE_READ_FAILED", ...(code === "" ? {} : { errno: code.slice(0, 32) }) };
  } finally {
    await handle.close();
  }
}

// Research.md R6: `git commit` runs at the worktree top, so a relative value resolves there. Null: the worktree root has no Linux form.
// POSIX.1-2024 XBD 4.16: `..` after a link leaves the target of the link. So the shown Linux path keeps each `..` of the value.
function templatePath(w: ObserveContext["workspace"], value: string): string | null {
  if (w.wsl === undefined) return NATIVE.path.resolve(w.worktreeRoot, value);
  if (PATH_RULES.posix.isAbsolute(value)) return value;
  const top = linuxPathOf(w.worktreeRoot);
  return top === null ? null : `${top}/${value}`;
}

// Contract Δ6 and plan.md D7. Research.md R6: `config get` exit 1 is an unset key, and exit 0 prints `scope NUL origin NUL value NUL`.
export async function readCommitTemplate(ctx: OptionsContext, load: boolean, opener: TemplateOpener = openTemplate): Promise<Fact<TemplateValue>> {
  const listing = await gated(ctx);
  if (!("value" in listing)) return listing;
  const read = await step(ctx, commitTemplateArgs(), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if (!("value" in read)) return read;
  const { exitCode, bytes, limited } = read.value;
  if (limited) return failureOf("OUTPUT_LIMIT");
  if (exitCode === 1 && bytes.length === 0) return { value: { state: "unset" } };
  if (exitCode !== 0) return { code: "GIT_FAILED" };
  const parts = fields(bytes);
  let text: string[];
  try {
    text = (parts ?? []).map((p) => strictUtf8.decode(p));
  } catch {
    return { code: "MALFORMED_GIT_OUTPUT" };
  }
  if (text.length !== 3 || !SCOPES.includes(text[0]!) || text[2] === "") return { code: "MALFORMED_GIT_OUTPUT" };
  const [scope, origin, value] = text as [ConfigScope, string, string];
  const path = templatePath(ctx.workspace, value);
  if (path === null || CONTROL.test(path) || path.length > 4096) return { code: "WORKBENCH_UNAVAILABLE" };
  // FR-028: the repository can ship the file of a relative value. `--type=path` expanded `~/`, `%(prefix)/`, and one `:(optional)`, so only an absolute value is fixed.
  const fixed = (ctx.workspace.wsl === undefined ? NATIVE : PATH_RULES.posix).isAbsolute(value);
  if (!(OWN_SCOPES.includes(scope) && fixed) && !load) return { value: { state: "repositoryScoped", path, scope } };
  const found = ctx.workspace.wsl === undefined ? { value: await templateFile(path, opener) } : await wslTemplateFile(ctx, value);
  if (!("value" in found)) return found;
  const file = found.value;
  if ("text" in file) return { value: { state: "loaded", path, scope, origin: origin.slice(0, /[\uD800-\uDBFF]/.test(origin[4095] ?? "") ? 4095 : 4096), text: file.text } };
  return { value: { state: "refused", path, scope, ...file } };
}

// Contract Δ7. Git-merge-base(1): exit 0 true, exit 1 false, any other exit an error.
export async function isAncestor(ctx: ReadTarget & { runner: GitRunner }, oid: string): Promise<Fact<boolean>> {
  const read = await step(ctx, isAncestorArgs(oid, ctx.workspace.objectFormat), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if (!("value" in read)) return read;
  const code = read.value.exitCode;
  return code === 0 || code === 1 ? { value: code === 0 } : { code: "GIT_FAILED" };
}

export async function readFixupTarget(ctx: ObserveContext, oid: string): Promise<Fact<{ contained: boolean }>> {
  if (!isObjectId(oid, ctx.workspace.objectFormat)) return { code: "INVALID_REQUEST" };
  const listing = await gated(ctx);
  if (!("value" in listing)) return listing;
  const contained = await isAncestor(ctx, oid);
  return "value" in contained ? { value: { contained: contained.value } } : contained;
}

// Plan.md D4: one read of the new commit. Research.md R2: the output is `an NUL ae NUL cn NUL ce NUL` and the trailer values joined by NUL, then the LF of the format.
// FR-006 compares each trailer with the committer that Git wrote. FR-010 compares the author bytes with the override.
export async function optionCheck(ctx: ReadTarget & { runner: GitRunner }, oid: string, options: CommitOptions): Promise<Fact<ChangedResult[]>> {
  if (options.signoff !== true && options.author === undefined) return { value: [] };
  const read = await step(ctx, commitIdentArgs(oid, ctx.workspace.objectFormat), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if (!("value" in read)) return read;
  const { exitCode, bytes, limited } = read.value;
  if (limited) return failureOf("OUTPUT_LIMIT");
  if (exitCode !== 0) return { code: "GIT_FAILED" };
  let parts: string[];
  try {
    if (bytes[bytes.length - 1] !== 0x0a) throw new RangeError("no format end");
    parts = strictUtf8.decode(bytes.subarray(0, -1)).split("\0");
  } catch {
    return { code: "MALFORMED_GIT_OUTPUT" };
  }
  if (parts.length < 5) return { code: "MALFORMED_GIT_OUTPUT" };
  const [an, ae, cn, ce, ...trailers] = parts as [string, string, string, string, ...string[]];
  const changed: ChangedResult[] = [];
  const signer = `${cn} <${ce}>`;
  if (options.signoff === true && !trailers.includes(signer)) changed.push({ reason: "SIGNOFF_MISSING", expected: signer });
  if (options.author !== undefined && (an !== options.author.name || ae !== options.author.email)) changed.push({ reason: "AUTHOR_DIFFERS", expected: authorValue(options.author), actual: `${an} <${ae}>` });
  return { value: changed };
}
