// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Data-model §9 and contract §12 "Submodules": the plan, program, row result, and progress types, the progress parser, the output tail, and the remedy commands.

import { z } from "zod";
import { Base64 } from "./channel";
import { ERROR_CODES, type ErrorCode } from "./errors";
import { COMMIT_OUTPUT_TAIL_BYTES, COMMIT_OUTPUT_TAIL_LINES, PROCESS_EXIT_CODE_MAX, SUBMODULE_REVIEW_SUBMODULES } from "./limits";
import { Count, Fingerprint, Identifier, OutputTail, Phase, ProgressFields, Text, TrackState } from "./operations";
import { buildRemedyCommand, type RemedyValue } from "./remedy-command";
import { USER_INFO_END } from "./user-info";

export const SUBMODULE_ACTIONS = ["clone", "reuse", "checkout", "fetch-checkout", "none", "skip"] as const;
export type SubmoduleAction = (typeof SUBMODULE_ACTIONS)[number];

// The reasons of `UNSUPPORTED_SUBMODULE` (contract §12 "Refusals").
export const SUBMODULE_REFUSAL_REASONS = [
  "unsaved-commits",
  "update-mode",
  "clone-interrupted",
  "folder-not-empty",
  "no-url",
  "path",
  "active-value",
  "remote-name",
  // Feature 004 contract Δ12: a scoped review of a nested row whose parent row has no `.git` entry, and of a row outside the active set.
  "parent-not-initialized",
  "inactive",
  "gitdir-config",
  "limit",
] as const;
export type SubmoduleRefusalReason = (typeof SUBMODULE_REFUSAL_REASONS)[number];

// Contract §12 "Refusals during the run": these reasons exist only during the run.
export const SUBMODULE_RUN_REFUSAL_REASONS = ["programs", "changed-after-review"] as const;
export type SubmoduleRunRefusalReason = (typeof SUBMODULE_RUN_REFUSAL_REASONS)[number];

// Feature 004 contract Δ12: the `STALE_REVIEW` reason of an `updateSubmodules` request without `confirmHosts` after a review with host lines.
export const SUBMODULE_STALE_REVIEW_REASONS = ["hosts"] as const;
export type SubmoduleStaleReviewReason = (typeof SUBMODULE_STALE_REVIEW_REASONS)[number];

export const SUBMODULE_ROW_STATES = ["cloned", "moved", "unchanged", "failed", "clone-interrupted", "changed-elsewhere", "refused"] as const;
export type SubmoduleRowState = (typeof SUBMODULE_ROW_STATES)[number];

export const SUBMODULE_PROGRESS_PHASES = ["fetch", "update"] as const;
export type SubmoduleProgressPhase = (typeof SUBMODULE_PROGRESS_PHASES)[number];

// Contract §12 "Update protocol" step 5 "Read failures" and step 6: the reads whose failure ends a row `failed`.
export const SUBMODULE_FAILED_READS = ["check", "remote-get-url", "folder", "clone-check", "level", "url"] as const;
export type SubmoduleFailedRead = (typeof SUBMODULE_FAILED_READS)[number];

const ObjectId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

// Data-model §9 "Plan row". `url` is null for a gitlink without a `.gitmodules` entry (reason `no-url`).
// Feature 025 contract Δ7 `active`: Git `is_submodule_active` for a top-level row. Null: the review reads no exact fact for the row.
export const SubmodulePlanRow = z
  .strictObject({
    rowId: Identifier,
    pathBytes: Base64,
    path: Text,
    name: Text,
    depth: Count,
    parentRowId: Identifier.nullable(),
    url: Text.nullable(),
    head: ObjectId.nullable(),
    target: ObjectId.nullable(),
    remotes: z.array(z.strictObject({ name: Text, url: Text, default: z.boolean() })),
    action: z.enum(SUBMODULE_ACTIONS),
    active: z.boolean().nullable(),
    notes: z.array(Text),
    refusal: z.enum(SUBMODULE_REFUSAL_REASONS).nullable(),
  })
  // A top-level row has no parent row. The plan marks one default remote at most.
  .refine((row) => (row.depth === 0) === (row.parentRowId === null) && row.remotes.filter((remote) => remote.default).length <= 1);
export type SubmodulePlanRow = z.infer<typeof SubmodulePlanRow>;

// Feature 004 data-model §15 and contract Δ12 "Branch marks": the mark of a row that the list review reads as checked out.
// `ref` is the full HEAD ref, and `upstream` is the full upstream ref. `code` names the failed mark read.
export const SubmoduleBranch = z
  .discriminatedUnion("state", [
    z.strictObject({ rowId: Identifier, state: z.literal("detached") }),
    z.strictObject({ rowId: Identifier, state: z.literal("branch"), ref: Text.min(1), upstream: Text.min(1).nullable(), track: TrackState }),
    z.strictObject({ rowId: Identifier, state: z.literal("unread"), ref: Text.min(1), code: z.enum(ERROR_CODES as [ErrorCode, ...ErrorCode[]]) }),
  ])
  // The 003 `TrackingEntry` rule. zod can run a refinement on a value whose fields failed.
  .refine((b) => b.state !== "branch" || (b.upstream === null) === (b.track?.state === "none"));
export type SubmoduleBranch = z.infer<typeof SubmoduleBranch>;

// Data-model §9 "Submodule program": a row ID or a kept Git directory, never both.
const programFields = {
  key: Text,
  scope: Text,
  origin: Text,
  program: Text,
  digest: z.union([Fingerprint, z.enum(["absent", "unchecked"])]),
};
export const SubmoduleProgram = z.union([
  z.strictObject({ rowId: Identifier, ...programFields }).meta({ title: "SubmoduleRowProgram" }),
  z.strictObject({ gitDirectory: Text, ...programFields }).meta({ title: "SubmoduleKeptProgram" }),
]);
export type SubmoduleProgram = z.infer<typeof SubmoduleProgram>;

// A remedy without a command keeps its text (contract §12 "Remedies").
const RowRemedy = z.strictObject({ command: Text.nullable(), text: Text.optional() }).refine((remedy) => remedy.command !== null || remedy.text !== undefined);

// Data-model §9 "Row result" and contract §12 "Reconciliation and outcome".
export const SubmoduleRowResult = z
  .strictObject({
    rowId: Identifier,
    path: Text,
    state: z.enum(SUBMODULE_ROW_STATES),
    oldCommit: ObjectId.nullable(),
    newCommit: ObjectId.nullable(),
    fetched: z.boolean(),
    connected: z.boolean(),
    found: z.boolean(),
    registered: z.boolean(),
    reason: z.enum([...SUBMODULE_REFUSAL_REASONS, ...SUBMODULE_RUN_REFUSAL_REASONS]).optional(),
    text: Text.optional(),
    remedy: RowRemedy.optional(),
    outputTail: OutputTail.optional(),
    // Feature 004 contract Δ12: the Git exit code of the failed step. Null: the step ended without an exit code, such as after a kill.
    exitCode: z.int().min(0).max(PROCESS_EXIT_CODE_MAX).nullable().optional(),
    failedRead: z.enum(SUBMODULE_FAILED_READS).optional(),
    folderPath: Text.optional(),
  })
  .refine((row) => {
    const refused = row.state === "refused";
    if (refused !== (row.reason !== undefined) || (refused && row.text === undefined)) return false;
    if (row.text !== undefined && !refused && row.state !== "clone-interrupted") return false;
    if ((row.state === "clone-interrupted") !== (row.folderPath !== undefined)) return false;
    if (row.state === "moved" && (row.oldCommit === null || row.newCommit === null)) return false;
    // A failed read carries no remedy and no process output.
    if (row.failedRead !== undefined && (row.state !== "failed" || row.remedy !== undefined || row.outputTail !== undefined)) return false;
    if (row.outputTail !== undefined && row.state !== "failed") return false;
    // A failed step carries its output tail and its exit code together.
    if ((row.exitCode !== undefined) !== (row.outputTail !== undefined)) return false;
    return row.remedy === undefined || row.state === "failed" || refused || row.state === "clone-interrupted";
  });
export type SubmoduleRowResult = z.infer<typeof SubmoduleRowResult>;

// Data-model §9 "Progress" and contract §12 "Progress": a contract §2 progress event. No Git text.
// `rowIndex` is the `<i>` of "(<i> of <n>)" and names the row in the ordered row list. An absent `percent` means none.
// `path` is the row path of the row result, also for a found nested row.
export const SubmoduleProgress = ProgressFields.extend({
  phase: Phase.extract(SUBMODULE_PROGRESS_PHASES),
  path: SubmoduleRowResult.shape.path,
  counters: z.strictObject({ rowIndex: Count, rowCount: Count, percent: Count.max(100).optional() }),
  stalled: z.boolean(),
}).refine((event) => event.counters.rowIndex >= 1 && event.counters.rowIndex <= event.counters.rowCount);
export type SubmoduleProgress = z.infer<typeof SubmoduleProgress>;

// Data-model §7 `stallRemedy`. When the contract §4 rule refuses a value, the field holds the text without a command.
export const StallRemedy = z.strictObject({ command: Text.optional(), text: Text });
export type StallRemedy = z.infer<typeof StallRemedy>;

// Git progress.c prints the counter with the untranslated format `"%3u%% (%"PRIuMAX"/%"PRIuMAX")%s"`.
const COUNTER = /(\d+)% \(\d+\/\d+\)/g;

// Contract §12 "Progress". `null` means no counter in the newest segment; the caller then keeps the last percentage.
export function parseSubmoduleProgress(stderr: string): number | null {
  const newest = stderr
    .split(/[\r\n]/)
    .filter((segment) => segment !== "")
    .at(-1);
  if (newest === undefined) return null;
  const last = [...newest.matchAll(COUNTER)].at(-1);
  if (!last) return null;
  const percent = Number(last[1]);
  return percent <= 100 ? percent : null;
}

// connect.c `host_end` takes the first `@[` of the whole decoded URL, also after a `/`.
const BRACKET_HOST = /(?:@|%40)(?:\[|%5b)/i;
const AUTHORITY_END = /[/\r\n]/g;

// The place of each user information in `text`. Every redaction and every refusal reads this one rule.
// Each `://` starts its own authority. Git `transport_anonymize_url` ends the authority at `/` only (research R5). A line end also ends it, because the text can be output of several lines.
// `decoded`: Git decodes the URL before it splits it.
export function urlUserInfos(text: string): { start: number; end: number; decoded: boolean }[] {
  const found: { start: number; end: number; decoded: boolean }[] = [];
  let from = 0;
  for (let at = text.indexOf("://"); at >= 0; at = text.indexOf("://", at + 1)) {
    let start = at + 3;
    if (start < from) continue;
    const scheme = text.slice(Math.max(0, at - 5), at);
    // curl also sends the user information after a third slash or a backslash (probe on Git 2.56). Git prints a URL that curl refuses for more slashes.
    if (/(?:https?|ftps?)$/i.test(scheme)) while (text[start] === "/" || text[start] === "\\") start++;
    AUTHORITY_END.lastIndex = start;
    const last = [...text.slice(start, AUTHORITY_END.exec(text)?.index).matchAll(USER_INFO_END)].at(-1);
    let end = last === undefined ? -1 : start + last.index;
    const decoded = /(?:ssh|git)$/.test(scheme);
    if (decoded) {
      // The end of the line and the next `://` bound the search, so other output stays and a hostile value takes linear time.
      const next = text.indexOf("://", start);
      const bracket = /^[^\r\n]*/.exec(text.slice(start, next < 0 ? text.length : next))![0].search(BRACKET_HOST);
      if (bracket >= 0) end = Math.max(end, start + bracket);
    }
    if (end < 0) continue;
    found.push({ start, end, decoded });
    from = end;
  }
  return found;
}

export function redactUrlUserInfo(text: string): string {
  let out = "";
  let from = 0;
  for (const { start, end } of urlUserInfos(text)) {
    out += `${text.slice(from, start)}<redacted>`;
    from = end;
  }
  return out + text.slice(from);
}

// The redaction cannot show this, because `<redacted>@` stays the same.
export const hasUrlUserInfo = (text: string): boolean => urlUserInfos(text).length > 0;

// RFC 3986 section 3.2.1: a `:` in the user information starts the password. A `%3A` is a part of the user name, except where Git decodes first.
export const hasUrlPassword = (text: string): boolean => urlUserInfos(text).some(({ start, end, decoded }) => (decoded ? /:|%3a/i : /:/).test(text.slice(start, end)));

// Feature 004 plan.md D13: the host of a URL. `local` is this computer. `unknown` means that no exact host follows from the URL.
export const SubmoduleHost = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("host"), name: Text }), z.strictObject({ kind: z.literal("local") }), z.strictObject({ kind: z.literal("unknown") })]);
export type SubmoduleHost = z.infer<typeof SubmoduleHost>;

// Contract Δ12 host line: a row whose fetch host differs from the host of its effective `submodule.<name>.url`.
export const SubmoduleHostLine = z.strictObject({ path: Text, fetch: SubmoduleHost, settings: SubmoduleHost });
export type SubmoduleHostLine = z.infer<typeof SubmoduleHostLine>;

const LOCAL_HOST: SubmoduleHost = { kind: "local" };
const UNKNOWN_HOST: SubmoduleHost = { kind: "unknown" };
// transport.c `transport_get`: Git connects to these schemes itself, or through its own `git remote-http`, `remote-https`, `remote-ftp`, and `remote-ftps`.
const HOST_SCHEMES: ReadonlySet<string> = new Set(["ssh", "git+ssh", "ssh+git", "git", "http", "https", "ftp", "ftps"]);
// compat/mingw.c `is_valid_win32_path` with `core.protectNTFS`, the Git for Windows default. A name that this check cannot clear gives no exact host.
const WIN32_NAME = /^(?:\.{1,2}|[^\u0000-\u001f:<>"|?*]*[^\u0000-\u001f:<>"|?* .])$/;
const DOS_DEVICE = /^(?:aux|nul|prn|con|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .:]|$)/i;

// connect.c `url_is_local_not_ssh`. Null: Git can read the drive path as the scp form, and this check cannot tell.
function localPath(url: string, platform: "windows" | "posix"): boolean | null {
  const colon = url.indexOf(":");
  const slash = url.indexOf("/");
  if (colon < 0 || (slash >= 0 && slash < colon)) return true;
  // `win32_has_dos_drive_prefix`: one character of at most four UTF-8 bytes, then `:`.
  const bytes = new TextEncoder().encode(url);
  if (platform !== "windows") return false;
  let i = 1;
  if (bytes[0]! & 0x80) while (i < 4 && (bytes[i] ?? 0) & 0x80) i++;
  if (bytes[i] !== 0x3a) return false;
  const rest = new TextDecoder().decode(bytes.subarray(i + 1));
  return rest.split(/[\\/]/).every((name) => name === "" || (WIN32_NAME.test(name) && !DOS_DEVICE.test(name))) ? true : null;
}

// connect.c `host_end`, `get_host_and_port`, and `get_port` on `[user@]host[:port]`: a host in brackets ends at `]`, and a decimal port or a lone `:` goes.
function authorityHost(authority: string): SubmoduleHost {
  const parts = authority.split("@");
  if (parts.length > 2) return UNKNOWN_HOST;
  let name = parts.at(-1)!;
  if (name.startsWith("[")) {
    const close = name.indexOf("]");
    if (close < 0 || !/^(?::\d*)?$/.test(name.slice(close + 1))) return UNKNOWN_HOST;
    name = name.slice(1, close);
  }
  const colon = name.indexOf(":");
  const port = colon < 0 ? null : name.slice(colon + 1);
  if (port !== null && /^\d*$/.test(port) && (port === "" || Number(port) < 65536)) name = name.slice(0, colon);
  return name === "" ? UNKNOWN_HOST : { kind: "host", name };
}

// git-fetch(1) "GIT URLS" with transport.c `transport_get`, url.c `is_url`, and connect.c `parse_connect_url`. `platform` names the Git that fetches.
export function submoduleUrlHost(url: string, platform: "windows" | "posix"): SubmoduleHost {
  // `<transport>::<address>` runs `git remote-<transport>`. Git refuses `rsync:`.
  if (/^[A-Za-z0-9][A-Za-z0-9+.-]*::/.test(url) || url.startsWith("rsync:")) return UNKNOWN_HOST;
  const scheme = /^([A-Za-z0-9][A-Za-z0-9+.-]*):\/\//.exec(url);
  if (scheme !== null) {
    if (scheme[1] === "file") return LOCAL_HOST;
    if (!HOST_SCHEMES.has(scheme[1]!)) return UNKNOWN_HOST;
    const rest = url.slice(scheme[0].length);
    const slash = rest.indexOf("/");
    // Git decodes `%XX` (url.c `url_decode`), and `host_end` finds `@[` anywhere in the text. Neither gives an exact host here.
    const at = rest.indexOf("@[");
    if (slash < 0 || /[%\\]/.test(rest.slice(0, slash)) || at > slash) return UNKNOWN_HOST;
    return authorityHost(rest.slice(0, slash));
  }
  const local = localPath(url, platform);
  if (local !== false) return local === true ? LOCAL_HOST : UNKNOWN_HOST;
  // The scp form `[user@]host:path`. `host_end`: a host in brackets, also after `user@`, ends at `]`, and the path `:` must follow it.
  const colon = url.indexOf(":");
  const at = url.indexOf("@[");
  if (at > colon) return UNKNOWN_HOST;
  const start = at >= 0 ? at + 1 : 0;
  // Git does not decode this form. A `%` is in no host name, and a token can stand in front of `%40`.
  if (url[start] !== "[") return url.slice(0, colon).includes("%") ? UNKNOWN_HOST : authorityHost(url.slice(0, colon));
  const close = url.indexOf("]", start);
  return close < 0 || url[close + 1] !== ":" ? UNKNOWN_HOST : authorityHost(url.slice(0, close + 1));
}

// RFC 4343: host names compare without regard to ASCII letter case. An unknown host never compares equal.
const asciiLower = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());
export const sameSubmoduleHost = (a: SubmoduleHost, b: SubmoduleHost): boolean =>
  a.kind === "local" ? b.kind === "local" : a.kind === "host" && b.kind === "host" && asciiLower(a.name) === asciiLower(b.name);

const LF = 0x0a;
// ECMA-48 control strings (OSC, DCS, SOS, PM, APC) end at ST or BEL. Their content holds no control character, so no line is lost.
const CONTROL_STRING = /(?:\u001b[\]PX^_]|[\u0090\u0098\u009d\u009e\u009f])[^\u0000-\u001f\u007f-\u009f]*(?:\u0007|\u001b\\|\u009c)/g;
// ECMA-48 control sequences: CSI, parameter bytes, intermediate bytes, and a final byte.
const CONTROL_SEQUENCE = /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g;
// ECMA-35 escape sequences: ESC, intermediate bytes, and a final byte.
const ESCAPE_SEQUENCE = /\u001b[ -/]*[0-~]/g;
// C0 controls except TAB, LF, and CR, then DEL and C1 controls. CR stays for the line rule.
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

// Keeps the end of `text` within the byte bound. Redaction and U+FFFD can lengthen the text after the raw cut.
function boundBytes(text: string, max = COMMIT_OUTPUT_TAIL_BYTES): string {
  if (utf8Bytes(text) <= max) return text;
  // Walk back by code point to the earliest start that fits.
  let size = 0;
  let start = text.length;
  for (const char of Array.from(text).reverse()) {
    const next = size + utf8Bytes(char);
    if (next > max) break;
    size = next;
    start -= char.length;
  }
  const kept = text.slice(start);
  // Whole lines go first. Only a single line that is too long loses its start; its URLs are already redacted.
  const lf = kept.indexOf("\n");
  return start > 0 && text[start - 1] !== "\n" && lf >= 0 && lf < kept.length - 1 ? kept.slice(lf + 1) : kept;
}

// Contract §9 "Commit failure output". `progress` adds the §12 "Output tail" change. `retained` holds the raw stderr bytes of the ring buffer.
// `droppedBefore` is true when bytes were dropped before the buffer. `hide` replaces the values that only the service knows, before each cut of the text.
export function buildSubmoduleOutputTail(retained: Uint8Array, droppedBefore: boolean, mode: "progress" | "plain" = "progress", hide: (text: string, cut: boolean) => string = (text) => text): string {
  let bytes = retained;
  let dropped = droppedBefore;
  if (bytes.length > COMMIT_OUTPUT_TAIL_BYTES) {
    bytes = bytes.subarray(bytes.length - COMMIT_OUTPUT_TAIL_BYTES);
    dropped = true;
  }
  // The first partial line goes, so a URL is never cut at its start.
  if (dropped) {
    const lf = bytes.indexOf(LF);
    bytes = lf < 0 ? new Uint8Array(0) : bytes.subarray(lf + 1);
  }
  const sanitized = hide(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes), dropped)
    .replace(CONTROL_STRING, "")
    .replace(CONTROL_SEQUENCE, "")
    .replace(ESCAPE_SEQUENCE, "")
    .replace(CONTROLS, "")
    .replace(mode === "plain" ? /\r\n?/g : /\r\n/g, "\n");
  // A segment that ends with a lone CR gives way to the text after it.
  const collapsed =
    mode === "plain"
      ? sanitized
      : sanitized
          .split("\n")
          .map((line) =>
            line
              .split("\r")
              .filter((segment) => segment !== "")
              .at(-1) ?? "",
          )
          .join("\n");
  return tailWithin(redactUrlUserInfo(collapsed), COMMIT_OUTPUT_TAIL_LINES, COMMIT_OUTPUT_TAIL_BYTES);
}

// The line and byte cut of §9 "Commit failure output": the last `lines` lines, then the end that fits in `bytes`.
export function tailWithin(text: string, lines: number, bytes: number): string {
  if (lines <= 0) return "";
  const all = text.split("\n");
  const trailing = all.at(-1) === "";
  const body = trailing ? all.slice(0, -1) : all;
  return boundBytes(body.slice(-lines).join("\n") + (trailing && body.length > 0 ? "\n" : ""), bytes);
}

// Contract §12 "Remedies": the text of each step and of the update command.
const FETCH_TEXT = "This command fetches this submodule in a terminal, where Git and SSH can ask for input. Then use Update submodules again.";
const CHECKOUT_TEXT = "This command checks out this submodule in a terminal, where Git can ask for input. Then use Update submodules again.";
const CLONE_TEXT = "This command clones this submodule in a terminal, where Git and SSH can ask for input. Then use Update submodules again.";
const REGISTER_TEXT = "This command registers this submodule in a terminal. Then use Update submodules again.";
const UPDATE_TEXT =
  "This command runs Git's own recursive update without Arbareto's checks. Git can leave submodule commits without a ref. It can overwrite files in reused submodule folders and run a configured update command. Resolve every other refusal first.";

// Contract §11 "Remedy commands". The caller reads the System32 folder.
export interface SubmoduleWslTarget {
  wslExecutable: string;
  distro: string;
}

export type SubmoduleRemedyRequest =
  | { step: "fetch"; gitPath: string; submoduleWorktree: string; wsl?: SubmoduleWslTarget }
  | { step: "fallback-fetch"; gitPath: string; submoduleWorktree: string; remote: string; target: string; wsl?: SubmoduleWslTarget }
  // `nested`: the parent worktree is a submodule worktree.
  | { step: "connect" | "checkout" | "clone" | "register"; gitPath: string; parentWorktree: string; path: string | Uint8Array; nested?: boolean; wsl?: SubmoduleWslTarget };

export interface SubmoduleStepRemedy {
  command: string | null;
  text: string;
}

export interface SubmoduleRemedy {
  command: string | null;
  text?: string;
}

type Source = "review" | "run" | "clone-check";
type Location = { submoduleWorktree: string; gitDirectory?: never } | { gitDirectory: string; submoduleWorktree?: never };

export type SubmoduleRefusalRemedyRequest =
  | { reason: "update-mode"; gitPath: string; parentWorktree: string; path: string | Uint8Array; nested?: boolean; wsl?: SubmoduleWslTarget }
  // A submodule setting names its path. A superproject setting has none.
  | { reason: "gitdir-config"; gitPath: string; parentWorktree: string; path?: string | Uint8Array; nested?: boolean; wsl?: SubmoduleWslTarget }
  | { reason: "limit"; gitPath: string; parentWorktree: string; path?: never; wsl?: SubmoduleWslTarget }
  | ({ reason: "unsaved-commits"; source: Source; gitPath: string; commit: string; wsl?: SubmoduleWslTarget } & Location)
  | {
      reason: "clone-interrupted" | "folder-not-empty" | "no-url" | "path" | "active-value" | "remote-name" | SubmoduleRunRefusalReason;
      gitPath?: string;
      parentWorktree?: string;
      path?: string | Uint8Array;
      wsl?: SubmoduleWslTarget;
    };

const BACKSLASH = 0x5c;
const EQUALS = 0x3d;
const FULL_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const LITERAL = new TextEncoder().encode(":(literal)");
const FETCH_ENV = "$env:GIT_PROTOCOL_FROM_USER";

const bytesOf = (text: string | Uint8Array) => (typeof text === "string" ? new TextEncoder().encode(text) : text);
const literalPath = (path: string | Uint8Array): RemedyValue => {
  const bytes = bytesOf(path);
  const text = new Uint8Array(LITERAL.length + bytes.length);
  text.set(LITERAL);
  text.set(bytes, LITERAL.length);
  return { kind: "path", text };
};

// Contract §12 "Review reads": the same form as the service commands. Plain discovery from an invalid `.git` entry reaches the parent repository.
const IN_SUBMODULE = "-C {worktree} --git-dir=.git";
const parentAt = (nested: boolean | undefined) => (nested ? "-C {parent} --git-dir=.git" : "-C {parent}");

// `git` is the template for the Git program with its first argument `--no-lazy-fetch`. The values hold no form for paths; this function adds it.
function build(gitArguments: string, values: Record<string, RemedyValue>, wsl: SubmoduleWslTarget | undefined, fetch: boolean): string | null {
  const form = wsl ? "linux" : "windows";
  const formed: Record<string, RemedyValue> = {};
  for (const [name, value] of Object.entries(values)) {
    const pathKind = value.kind === "gitPath" || value.kind === "worktreeRoot" || value.kind === "submoduleWorktree" || value.kind === "gitDirectory";
    formed[name] = pathKind ? { ...value, form } : value;
  }
  let template: string;
  if (wsl) {
    formed.distro = { kind: "distroName", text: wsl.distro };
    // Contract §11: no value after `--distribution` may hold U+005C.
    if (Object.values(formed).some((value) => bytesOf(value.text).includes(BACKSLASH))) return null;
    // Contract §11: `env` reads an argument with U+003D as an assignment, so such a Git path gives no fetch command.
    if (fetch && bytesOf(formed.git!.text).includes(EQUALS)) return null;
    formed.wsl = { kind: "wslExecutable", text: wsl.wslExecutable, form: "windows" };
    template = `& {wsl} --distribution {distro} --cd / --exec ${fetch ? "/usr/bin/env GIT_PROTOCOL_FROM_USER=0 " : ""}{git} --no-lazy-fetch ${gitArguments}`;
  } else if (fetch) {
    // `$p` stays local to the script block. `finally` restores the earlier value.
    template = `& { $p = ${FETCH_ENV}; ${FETCH_ENV} = '0'; try { & {git} --no-lazy-fetch ${gitArguments} } finally { ${FETCH_ENV} = $p } }`;
  } else {
    template = `& {git} --no-lazy-fetch ${gitArguments}`;
  }
  return buildRemedyCommand(template, formed).command;
}

// Contract §12 "Remedies": the command of a failed step or of a step that shows the stall notice. No step command passes `--recursive`.
export function buildSubmoduleRemedy(request: SubmoduleRemedyRequest): SubmoduleStepRemedy {
  const git: RemedyValue = { kind: "gitPath", text: request.gitPath };
  switch (request.step) {
    case "fetch":
    case "fallback-fetch": {
      const values: Record<string, RemedyValue> = { git, worktree: { kind: "submoduleWorktree", text: request.submoduleWorktree } };
      let fetchArguments = `${IN_SUBMODULE} fetch --no-recurse-submodules`;
      if (request.step === "fallback-fetch") {
        if (!FULL_OBJECT_ID.test(request.target)) return { command: null, text: FETCH_TEXT };
        values.remote = { kind: "remoteName", text: request.remote };
        values.target = { kind: "commitId", text: request.target };
        // `--` keeps the remote name literal (probe S31).
        fetchArguments += " -- {remote} {target}";
      }
      return { command: build(fetchArguments, values, request.wsl, true), text: FETCH_TEXT };
    }
    case "connect":
    case "checkout":
    case "clone":
    case "register": {
      const values = { git, parent: { kind: "worktreeRoot", text: request.parentWorktree } as RemedyValue, path: literalPath(request.path) };
      const [subcommand, text] =
        request.step === "register"
          ? ["submodule init", REGISTER_TEXT]
          : request.step === "clone"
            ? ["submodule update --init", CLONE_TEXT]
            : ["submodule update --init --no-fetch", CHECKOUT_TEXT];
      return { command: build(`${parentAt(request.nested)} ${subcommand} -- {path}`, values, request.wsl, false), text };
    }
  }
}

// Contract §12 "Refusals" and "Remedies". `null`: the reason has no command, or the clone check found the folder.
export function buildRefusalRemedy(request: SubmoduleRefusalRemedyRequest): SubmoduleRemedy | null {
  switch (request.reason) {
    case "update-mode":
    case "gitdir-config":
    case "limit": {
      const values: Record<string, RemedyValue> = {
        git: { kind: "gitPath", text: request.gitPath },
        parent: { kind: "worktreeRoot", text: request.parentWorktree },
      };
      let updateArguments = `${parentAt(request.reason !== "limit" && request.nested)} submodule update --init --recursive`;
      if (request.path !== undefined) {
        values.path = literalPath(request.path);
        updateArguments += " -- {path}";
      }
      return { command: build(updateArguments, values, request.wsl, false), text: UPDATE_TEXT };
    }
    case "unsaved-commits": {
      // Contract §12 "Update protocol" step 5: no review read the found Git directory, so its programs are unlisted.
      if (request.source === "clone-check") return null;
      if (!FULL_OBJECT_ID.test(request.commit)) throw new Error("unsaved-commits remedy needs a full commit ID");
      const values: Record<string, RemedyValue> = {
        git: { kind: "gitPath", text: request.gitPath },
        branch: { kind: "branchName", text: `arbareto-saved-${request.commit.slice(0, 12)}` },
        commit: { kind: "commitId", text: request.commit },
      };
      let where: string;
      if (request.gitDirectory !== undefined) {
        values.directory = { kind: "gitDirectory", text: request.gitDirectory };
        where = "--git-dir={directory} --work-tree={directory}";
      } else {
        values.worktree = { kind: "submoduleWorktree", text: request.submoduleWorktree };
        where = IN_SUBMODULE;
      }
      // The refusal text carries the instruction, so a refused value leaves no remedy.
      const command = build(`${where} branch {branch} {commit}`, values, request.wsl, false);
      return command === null ? null : { command };
    }
    default:
      return null;
  }
}

// ---- Feature 025 contract Δ2 to Δ5 and data-model §1 to §5 ----

// Contract "Refusal reasons" and plan.md "Texts": the `UNSUPPORTED_SUBMODULE` reasons of the 025 review values.
// Spec FR-011 to FR-013 input reasons come first. `active` is the Initialize refusal of an active row.
export const SUBMODULE_MANAGE_REASONS = [
  "url-control",
  "url-option",
  "url-password",
  "url-user-info",
  "path",
  "path-name",
  "path-link",
  "branch",
  "gitmodules-changed",
  "tracked",
  "inside-submodule",
  "ignored",
  "folder-not-empty",
  "kept-git-folder",
  "name-taken",
  "staged",
  "moved",
  "local-changes",
  "unpushed",
  "no-entry",
  "nested",
  "git-directory",
  "gitdir-config",
  "update-mode",
  "limit",
  "inactive",
  "active",
  // Remove: a status read inside the submodule can start a command of `core.fsmonitor` or a clean filter before the FR-050 confirmation (research.md R3).
  "programs",
  // Add: any entry at the path (spec edge case "existing folder").
  "folder-exists",
  // Initialize, Remove, and Sync: `submodule.<name>.active` holds no boolean, so Git dies.
  "active-value",
  // Sync: the `branch.<name>.remote` settings of a submodule make Git die (research.md R5).
  "remote-config",
] as const;
export type SubmoduleManageReason = (typeof SUBMODULE_MANAGE_REASONS)[number];

// Spec FR-011: 1 to 2,048 bytes of UTF-8. The review checks the other URL rules (FR-011, plan.md "Texts").
export const SUBMODULE_URL_BYTES = 2_048;
export const SubmoduleUrl = Text.refine((url) => utf8Bytes(url) >= 1 && utf8Bytes(url) <= SUBMODULE_URL_BYTES);
// Spec FR-022: the confirmation names the first 20 ignored files.
export const REMOVE_IGNORED_PATHS = 20;

// The review refusal value. `count` goes with `unpushed`, `part` with `path-name`, and `folder` with `kept-git-folder`.
// `branch` goes only with `remote-config`: the `<name>` of the value-less `branch.<name>.remote` key.
export const SubmoduleManageRefusal = z
  .strictObject({ reason: z.enum(SUBMODULE_MANAGE_REASONS), path: Text.optional(), name: Text.optional(), count: Count.optional(), part: Text.optional(), folder: Text.optional(), branch: Text.min(1).optional() })
  .refine(
    (r) =>
      (r.count !== undefined) === (r.reason === "unpushed") &&
      (r.part !== undefined) === (r.reason === "path-name") &&
      (r.folder !== undefined) === (r.reason === "kept-git-folder") &&
      (r.branch === undefined || r.reason === "remote-config"),
  )
  .meta({ title: "SubmoduleManageRefusal" });

// Data-model §1. URLs pass `redactUrlUserInfo`.
export const SubmoduleRowFacts = z
  .strictObject({
    path: Text.min(1),
    name: Text.min(1),
    gitlink: ObjectId,
    active: z.boolean(),
    checkedOut: z.boolean(),
    storedRepository: Text.min(1).nullable(),
    urlModules: Text.nullable(),
    urlSettings: Text.nullable(),
  })
  .meta({ title: "SubmoduleRowFacts" });
export type SubmoduleRowFacts = z.infer<typeof SubmoduleRowFacts>;

// Data-model §2. `recordedAbsent` names the folders that leftovers can remove (plan.md D7).
export const SubmoduleAddPlan = z
  .strictObject({ path: Text.min(1), relativeUrl: z.boolean(), storedRepository: Text.min(1), recordedAbsent: z.array(z.enum(["folder", "stored-repository"])).max(2) })
  .meta({ title: "SubmoduleAddPlan" });
// Data-model §3. `steps` holds step 1 only for a checked-out row.
export const SubmoduleRemovePlan = z
  .strictObject({
    row: SubmoduleRowFacts,
    ignored: z.strictObject({ count: Count, paths: z.array(Text.min(1)).max(REMOVE_IGNORED_PATHS) }).meta({ title: "SubmoduleIgnoredFiles" }),
    programs: z.array(SubmoduleProgram),
    steps: z.array(z.int().min(1).max(3)).min(2).max(3),
    // The repository settings hold a `submodule.<name>` section, so step 3 has work.
    section: z.boolean(),
  })
  .meta({ title: "SubmoduleRemovePlan" });
// Data-model §4. A checked-out row names the remote that Git changes.
export const SUBMODULE_SYNC_STATES = ["change", "same", "inactive", "relative"] as const;
export const SubmoduleSyncRow = z
  .strictObject({
    path: Text.min(1),
    urlModules: Text.nullable(),
    urlSettings: Text.nullable(),
    remote: z.strictObject({ name: Text.min(1), url: Text.nullable() }).meta({ title: "SubmoduleSyncRemote" }).nullable(),
    state: z.enum(SUBMODULE_SYNC_STATES),
  })
  .meta({ title: "SubmoduleSyncRow" });
export type SubmoduleSyncRow = z.infer<typeof SubmoduleSyncRow>;
export const SubmoduleSyncPlan = z
  .strictObject({ rows: z.array(SubmoduleSyncRow).max(SUBMODULE_REVIEW_SUBMODULES), programs: z.array(SubmoduleProgram) })
  .meta({ title: "SubmoduleSyncPlan" });
// Data-model §5: the values that Git writes. `update` is null when `.gitmodules` sets no update mode.
export const SubmoduleInitPlan = z
  .strictObject({ row: SubmoduleRowFacts, values: z.strictObject({ url: Text, update: Text.nullable() }) })
  .meta({ title: "SubmoduleInitPlan" });
// Data-model §6. The review binds the identity of each folder and the facts of each file.
const LeftoverFolder = { kind: z.enum(["folder", "stored-repository"]), path: Text.min(1) };
export const SubmoduleLeftoversPlan = z
  .strictObject({ folders: z.array(z.strictObject({ ...LeftoverFolder, fileCount: Count }).meta({ title: "SubmoduleLeftoverFolder" })).min(1).max(2), wsl: z.boolean() })
  .meta({ title: "SubmoduleLeftoversPlan" });

const ExitCode = z.int().min(0).max(PROCESS_EXIT_CODE_MAX).nullable();
// Contract Δ5. Each part comes from a fresh read (spec FR-018). `nested`: the new submodule has submodules (spec FR-017).
export const SubmoduleAddRun = z
  .strictObject({
    action: z.literal("submodule-add"),
    added: z.boolean(),
    parts: z.strictObject({ storedRepository: z.boolean(), folder: z.boolean(), modulesSection: z.boolean(), indexEntry: z.boolean(), settingsSection: z.boolean() }).meta({ title: "SubmoduleAddParts" }),
    nested: z.boolean(),
    exitCode: ExitCode.optional(),
    // The user cancelled the run. Only the cancel flag of the operation sets it.
    canceled: z.literal(true).optional(),
    // The service keeps a leftovers record of this run, so a `submodule-leftovers` review of its token can find a folder (plan.md D7).
    leftovers: z.literal(true).optional(),
    outputTail: OutputTail.optional(),
  })
  .meta({ title: "SubmoduleAddRun" });
// Each fact comes from a fresh read. `files` counts the outcomes of 005 data-model §5. `parts` names what stays (spec FR-019).
export const SubmoduleLeftoversRun = z
  .strictObject({
    action: z.literal("submodule-leftovers"),
    folders: z.array(z.strictObject({ ...LeftoverFolder, removed: z.boolean() }).meta({ title: "SubmoduleLeftoverResult" })).min(1).max(2),
    files: z.array(z.strictObject({ outcome: z.enum(["recycled", "deleted", "kept", "changed", "absent", "not-regular", "error", "stopped"]), count: z.int().positive() }).meta({ title: "SubmoduleLeftoverFiles" })).max(8),
    parts: z.strictObject({ modulesSection: z.boolean(), indexEntry: z.boolean(), settingsSection: z.boolean() }).meta({ title: "SubmoduleLeftoverParts" }),
  })
  .meta({ title: "SubmoduleLeftoversRun" });
// Data-model §3 "Result". `command` is the copyable command of a step that is not done. `stale`: a bound fact changed before a later step.
export const SubmoduleRemoveStep = z
  .strictObject({ step: z.int().min(1).max(3), state: z.enum(["done", "not-done", "unknown"]), exitCode: ExitCode.optional(), outputTail: OutputTail.optional(), command: Text.nullable().optional() })
  .meta({ title: "SubmoduleRemoveStep" });
export const SubmoduleRemoveRun = z
  .strictObject({ action: z.literal("submodule-remove"), steps: z.array(SubmoduleRemoveStep).min(2).max(3), stale: z.literal(true).optional(), outputTail: OutputTail.optional() })
  .meta({ title: "SubmoduleRemoveRun" });
export const SubmoduleSyncRun = z
  .strictObject({
    action: z.literal("submodule-sync"),
    changes: z.array(z.strictObject({ path: Text.min(1), where: z.enum(["settings", "remote"]), remote: Text.min(1).optional(), old: Text.nullable(), new: Text.nullable() }).meta({ title: "SubmoduleSyncChange" })),
    outputTail: OutputTail.optional(),
  })
  .meta({ title: "SubmoduleSyncRun" });
export const SubmoduleInitRun = z
  .strictObject({ action: z.literal("submodule-init"), values: z.strictObject({ active: Text.nullable(), url: Text.nullable(), update: Text.nullable() }), outputTail: OutputTail.optional() })
  .meta({ title: "SubmoduleInitRun" });
