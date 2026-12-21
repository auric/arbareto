// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 contract Δ3 `listRemotes`, `remote-change`, and `remote-prune`, data-model §1 to §4, research.md R1 to R5, and spec FR-002 to FR-021.
// Only Git's own `remote`, `config`, and `update-ref` commands write. No raw URL leaves this module: every shown URL passes `redactUrlUserInfo`.

import { createHash } from "node:crypto";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, MAX_REMOTES, SYNC_REFS_BYTES, SYNC_REFS_RECORDS, TRUST_INPUT_BYTES } from "../contracts/limits";
import { isWindows } from "../contracts/native-path";
import { redactUrlUserInfo } from "../contracts/submodules";
import type { ErrorCode, RemoteSource } from "../contracts/errors";
import { isRefName } from "./commands";
import { createCollector, RunnerRefusal } from "./git-runner";
import { stepOf, type Fact, type ObserveContext } from "./hunk-publish";
import { readWorktrees, unavailable, type Refused } from "./ref-facts";
import { worktreeKey } from "./registration";
import { plans, pruneApplyArgs, pruneInput } from "./remotes-prune";
import { keyParts, parseConfigListing, urlHelper, type ConfigEntry } from "./trust";
import { ignoreCase } from "./status";
import { refKey } from "./sync-review";
import { conclude, killed, registerWorkbenchAction, type StepEnd, type WorkbenchRun } from "./workbench-review";
import { locate } from "./worktrees";

const L = "--no-lazy-fetch";
const read = (...args: string[]): string[] => [L, "--no-optional-locks", ...args];
const LF = 0x0a;
const OWN_SCOPES: readonly string[] = ["global", "system", "worktree"];

// An argv item cannot hold NUL. The payload schema and the list membership are the callers' checks.
function item(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) throw new TypeError("argument refused");
  return value;
}

// ---- Commands (contract Δ3) ----

export const configListArgs = (): string[] => read("config", "list", "--show-scope", "--show-origin", "-z");
// 004 plan.md D11: the entries of the repository configuration file itself, without included files.
export const localFileArgs = (): string[] => read("config", "list", "--local", "--no-includes", "--show-scope", "--show-origin", "-z");
// The entries of the files of each scope itself, without included files. `editable.source` compares each origin with them.
// Probe on Git 2.56: `--global --no-includes` lists only one global file and `--worktree` prints scope `local`, so no scope option is given.
export const scopeFileArgs = (): string[] => read("config", "list", "--no-includes", "--show-scope", "--show-origin", "-z");
export const refFormatArgs = (): string[] => read("rev-parse", "--show-ref-format");
export const remoteNamesArgs = (): string[] => read("remote");
export const trackingRefsArgs = (): string[] => read("for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)", "refs/remotes/");
// remote.c `valid_remote_name` checks this string with `check_refname_format` (research.md R2).
export const remoteNameCheckArgs = (name: string): string[] => [L, "check-ref-format", `refs/remotes/${item(name)}/test`];

export type RemoteChange =
  | { kind: "add"; name: string; url: string }
  | { kind: "set-url" | "set-push-url"; url: string }
  | { kind: "clear-push-url" | "remove" }
  | { kind: "rename"; name: string }
  | { kind: "push-default"; value: boolean };

// Spec FR-007. `remote` is null only for `add`.
export function remoteChangeArgs(remote: string | null, change: RemoteChange): string[] {
  if (change.kind === "add") return [L, "remote", "add", "--", item(change.name), item(change.url)];
  const r = item(remote ?? "");
  switch (change.kind) {
    case "set-url":
      return [L, "remote", "set-url", "--", r, item(change.url)];
    case "set-push-url":
      return [L, "remote", "set-url", "--push", "--", r, item(change.url)];
    case "clear-push-url":
      return [L, "config", "unset", "--local", "--all", "--", `remote.${r}.pushurl`];
    case "rename":
      return [L, "remote", "rename", "--", r, item(change.name)];
    case "remove":
      return [L, "remote", "remove", "--", r];
    case "push-default":
      return change.value ? [L, "config", "set", "--local", "--", "remote.pushDefault", r] : [L, "config", "unset", "--local", "--", "remote.pushDefault"];
  }
}

// ---- URL facts (research.md R5) ----

// The user information of each `scheme://` authority, by the authority rule of `redactUrlUserInfo` (Git `transport_anonymize_url`).
export function userInfos(url: string): string[] {
  const found: string[] = [];
  for (let at = url.indexOf("://"); at >= 0; at = url.indexOf("://", at + 1)) {
    const start = at + 3;
    const slash = url.indexOf("/", start);
    const authority = slash < 0 ? url.slice(start) : url.slice(start, slash);
    const userEnd = authority.lastIndexOf("@");
    if (userEnd >= 0) found.push(authority.slice(0, userEnd));
  }
  return found;
}

// Spec FR-011. RFC 3986 section 3.2.1: a `:` in the user information starts the password.
export function urlRefusal(url: string): "invalid-url" | "credentials-in-url" | null {
  if (url.length === 0 || /[\0\r\n]/.test(url)) return "invalid-url";
  return userInfos(url).some((info) => info.includes(":")) ? "credentials-in-url" : null;
}

export function shownUrl(url: string): { text: string; hasUserInfo: boolean; helper: string | null } {
  const helper = urlHelper(url);
  return { text: helper === null ? redactUrlUserInfo(url) : "", hasUserInfo: userInfos(url).length > 0, helper };
}

// ---- Refspecs (research.md R1) ----

// remote.c `get_local_ref`: the full name of a non-pattern destination.
function localRef(name: string): string {
  if (name.startsWith("refs/")) return name;
  if (name.startsWith("heads/") || name.startsWith("tags/") || name.startsWith("remotes/")) return `refs/${name}`;
  return `refs/heads/${name}`;
}

// refspec.c `parse_refspec` for fetch: a leading `+` forces, a leading `^` negates, and the last `:` splits. Null: no destination.
export function refspecDestination(value: string): string | null {
  let spec = value.startsWith("+") ? value.slice(1) : value;
  if (spec.startsWith("^")) return null;
  const colon = spec.lastIndexOf(":");
  if (colon < 0) return null;
  spec = spec.slice(colon + 1);
  return spec === "" ? null : spec;
}

// refspec.c `match_name_with_pattern` with one `*`, else remote.c `get_local_ref` and an exact compare.
export function matchesDestination(destination: string, ref: string): boolean {
  const star = destination.indexOf("*");
  if (star < 0) return localRef(destination) === ref;
  const prefix = destination.slice(0, star);
  const suffix = destination.slice(star + 1);
  return ref.length >= prefix.length + suffix.length && ref.startsWith(prefix) && ref.endsWith(suffix);
}

// ---- State reads ----

export interface TrackingRef {
  ref: string;
  oid: string;
  symref: string;
}

export interface RemotesState {
  entries: ConfigEntry[];
  // The `--local --no-includes` entries. They decide which entries come from the repository configuration file (spec FR-004).
  localFile: ConfigEntry[];
  // The `scopeFileArgs` entries. Read only when a `remote.<name>.*` entry has scope global, system, or worktree, else empty.
  scopeFiles: ConfigEntry[];
  // `git remote` order.
  names: string[];
  refs: TrackingRef[];
}

async function readBytes(ctx: ObserveContext, args: string[], maxBytes: number, maxRecords?: number): Promise<Fact<Uint8Array>> {
  const out = createCollector({ maxBytes, ...(maxRecords === undefined ? {} : { maxRecords, separator: LF }) });
  const step = await stepOf(ctx, args, out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT" };
  return step.exit.exitCode === 0 ? { value: out.take() } : { code: "GIT_FAILED" };
}

const exact = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// `git remote` prints one name per line. A valid remote name holds no LF (research.md R1).
export function parseNames(bytes: Uint8Array): string[] | null {
  if (bytes.length === 0) return [];
  let text: string;
  try {
    text = exact.decode(bytes);
  } catch {
    return null;
  }
  if (!text.endsWith("\n")) return null;
  const names = text.slice(0, -1).split("\n");
  return names.includes("") ? null : names;
}

// `%(refname) NUL %(objectname) NUL %(symref) LF`. A ref name holds no NUL and no LF (git-check-ref-format(1)).
export function parseTrackingRefs(bytes: Uint8Array): TrackingRef[] | null {
  if (bytes.length === 0) return [];
  let text: string;
  try {
    text = exact.decode(bytes);
  } catch {
    return null;
  }
  if (!text.endsWith("\n")) return null;
  const refs: TrackingRef[] = [];
  for (const line of text.slice(0, -1).split("\n")) {
    const fields = line.split("\0");
    if (fields.length !== 3 || !fields[0]!.startsWith("refs/remotes/") || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(fields[1]!)) return null;
    refs.push({ ref: fields[0]!, oid: fields[1]!, symref: fields[2]! });
  }
  return refs;
}

async function configRead(ctx: ObserveContext, args: string[]): Promise<Fact<ConfigEntry[]>> {
  const out = await readBytes(ctx, args, TRUST_INPUT_BYTES);
  if (!("value" in out)) return out;
  const entries = parseConfigListing(out.value, false);
  return entries === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: entries };
}

export async function readState(ctx: ObserveContext): Promise<Fact<RemotesState>> {
  const entries = await configRead(ctx, configListArgs());
  if (!("value" in entries)) return entries;
  // Git exits 1 for `--local` when the repository configuration file holds no entry (git-config(1) "EXIT STATUS" does not name it), so an empty file gives no listing.
  const localFile = entries.value.some((e) => e.scope === "local") ? await configRead(ctx, localFileArgs()) : { value: [] };
  if (!("value" in localFile)) return localFile;
  // Such an entry, or the `include.path` entry that reaches it, is in a file of its scope itself, so the listing is not empty.
  const needed = entries.value.some((e) => OWN_SCOPES.includes(e.scope) && partsOf(e)?.section === "remote" && partsOf(e)?.subsection !== null);
  const scopeFiles = needed ? await configRead(ctx, scopeFileArgs()) : { value: [] };
  if (!("value" in scopeFiles)) return scopeFiles;
  const namesOut = await readBytes(ctx, remoteNamesArgs(), TRUST_INPUT_BYTES);
  if (!("value" in namesOut)) return namesOut;
  const names = parseNames(namesOut.value);
  if (names === null) return { code: "MALFORMED_GIT_OUTPUT" };
  const refsOut = await readBytes(ctx, trackingRefsArgs(), SYNC_REFS_BYTES, SYNC_REFS_RECORDS);
  if (!("value" in refsOut)) return refsOut;
  const refs = parseTrackingRefs(refsOut.value);
  if (refs === null) return { code: "MALFORMED_GIT_OUTPUT" };
  return { value: { entries: entries.value, localFile: localFile.value, scopeFiles: scopeFiles.value, names, refs } };
}

// ---- Facts of one remote ----

const partsOf = (e: ConfigEntry) => keyParts(e.key);
const ofRemote = (e: ConfigEntry, name: string) => {
  const p = partsOf(e);
  return p !== null && p.section === "remote" && p.subsection === name;
};
const variableOf = (e: ConfigEntry) => partsOf(e)?.variable ?? "";
const isPushDefault = (e: ConfigEntry) => {
  const p = partsOf(e);
  return p !== null && p.section === "remote" && p.subsection === null && p.variable === "pushdefault";
};
const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
// The entry comes from the repository configuration file itself: the `--local --no-includes` listing holds its origin.
const inLocalFile = (s: RemotesState, e: ConfigEntry) => e.scope === "local" && s.localFile.length > 0 && sameBytes(e.originBytes, s.localFile[0]!.originBytes);

export function entriesOf(s: RemotesState, name: string): ConfigEntry[] {
  return s.entries.filter((e) => ofRemote(e, name));
}

// Local branches whose `branch.<b>.remote` names the remote, in Git order (git-remote(1) "rename", "remove").
export function upstreamOf(s: RemotesState, name: string): string[] {
  const branches: string[] = [];
  for (const e of s.entries) {
    const p = partsOf(e);
    if (p !== null && p.section === "branch" && p.subsection !== null && p.variable === "remote" && e.value === name && !branches.includes(p.subsection)) branches.push(p.subsection);
  }
  return branches;
}

const destinationsOf = (s: RemotesState, name: string): string[] =>
  entriesOf(s, name)
    .filter((e) => variableOf(e) === "fetch" && e.value !== null)
    .map((e) => refspecDestination(e.value!))
    .filter((d): d is string => d !== null);

// Research.md R1: the refs that match a fetch refspec destination of the remote, without a symbolic ref.
// builtin/remote.c `rm` keeps a ref that another remote also fetches into, so such a ref counts for no single remote.
export function trackingOf(s: RemotesState, name: string): TrackingRef[] {
  const own = destinationsOf(s, name);
  const others = s.names.filter((n) => n !== name).flatMap((n) => destinationsOf(s, n));
  return s.refs.filter((r) => r.symref === "" && own.some((d) => matchesDestination(d, r.ref)) && !others.some((d) => matchesDestination(d, r.ref)));
}

export type TrackingMap = { prefix: string } | { refused: "custom-destination" | "shared-destination" };

// Data-model §1 `tracking`: a ref under `prefix` is a tracking ref of this remote and of no other one, and the rest of its name is the branch name.
// `custom-destination`: the fetch destinations are not exactly `refs/remotes/<name>/*`, the form that `git remote add` writes.
// `shared-destination`: refspec.c `match_name_with_pattern` lets another remote's destination name a ref under the prefix (builtin/remote.c `rm`).
export function trackingMapOf(s: RemotesState, name: string): TrackingMap {
  const own = `refs/remotes/${name}/*`;
  const fetches = entriesOf(s, name).filter((e) => variableOf(e) === "fetch");
  const destinations = destinationsOf(s, name);
  if (destinations.length === 0 || fetches.some((e) => e.value === null) || destinations.some((d) => d !== own)) return { refused: "custom-destination" };
  const prefix = own.slice(0, -1);
  const others = s.names.filter((n) => n !== name);
  // A legacy remote has no configuration entries, so its destinations are unknown (data-model §2 `legacyNames`).
  if (others.some((n) => entriesOf(s, n).length === 0)) return { refused: "shared-destination" };
  const shared = others
    .flatMap((n) => destinationsOf(s, n))
    .some((d) => {
      const star = d.indexOf("*");
      if (star < 0) return localRef(d).startsWith(prefix);
      const other = d.slice(0, star);
      return other.startsWith(prefix) || prefix.startsWith(other);
    });
  return shared ? { refused: "shared-destination" } : { prefix };
}

function digest(parts: readonly (string | Uint8Array)[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
    hash.update(Uint8Array.of(0));
  }
  return hash.digest("hex");
}

// Data-model §3 config part: the raw entries of the remote, of `remote.pushDefault`, and of each `branch.<b>.remote` that names it.
export function configToken(s: RemotesState, name: string): string {
  const parts: (string | Uint8Array)[] = [name];
  for (const e of s.entries) {
    const p = partsOf(e);
    const branchRemote = p !== null && p.section === "branch" && p.variable === "remote" && e.value === name;
    if (ofRemote(e, name) || isPushDefault(e) || branchRemote) parts.push(e.scope, e.originBytes, e.keyValueBytes);
  }
  return digest(parts);
}

// Data-model §3 ref part, with the symbolic refs: Remove deletes them, and Rename moves them.
export function refsToken(s: RemotesState, name: string): string {
  const destinations = destinationsOf(s, name);
  return digest(s.refs.filter((r) => destinations.some((d) => matchesDestination(d, r.ref))).flatMap((r) => [r.ref, r.oid, r.symref]));
}

export type ReadOnly = { reason: "remote-outside-repository-config"; source: RemoteSource } | { reason: "legacy-remote" };

// 022 plan.md "Texts approved with text pack 3" `editable.source`, from the scope and the origin of the first entry outside the repository configuration file, in Git order.
function sourceOf(s: RemotesState, e: ConfigEntry): RemoteSource {
  if (e.scope === "local") return "include";
  if (e.scope !== "global" && e.scope !== "system" && e.scope !== "worktree") return "other";
  return s.scopeFiles.some((f) => f.scope === e.scope && sameBytes(f.originBytes, e.originBytes)) ? e.scope : "include";
}

export function readOnlyOf(s: RemotesState, name: string): ReadOnly | null {
  const own = entriesOf(s, name);
  if (own.length === 0) return { reason: "legacy-remote" };
  const outside = own.find((e) => !inLocalFile(s, e));
  return outside === undefined ? null : { reason: "remote-outside-repository-config", source: sourceOf(s, outside) };
}

// builtin/remote.c `mv`: Git rewrites a fetch value only when it holds `:refs/remotes/<old>/` (research.md R3).
export function renameBlocked(s: RemotesState, name: string): boolean {
  return entriesOf(s, name).some((e) => variableOf(e) === "fetch" && (e.value === null || !e.value.includes(`:refs/remotes/${name}/`)));
}

// Spec FR-012: N = M + "/" + text or M = N + "/" + text. For Rename, M can also be the remote itself.
// builtin/remote.c `mv` renames the config section first. A ref name conflict then leaves half a rename.
export function overlaps(names: readonly string[], name: string): boolean {
  return names.some((m) => name.startsWith(`${m}/`) || m.startsWith(`${name}/`));
}

// Spec FR-012: true when a case-insensitive file system can store both names at one path.
// NTFS compares names as binary UTF-16 units, except for case (Microsoft Learn "Handling Sorting in Your Applications", `CompareStringOrdinal`), so the lengths must be equal.
// Only ASCII letters fold here. A non-ASCII unit against another unit is undecided and counts as true.
// shortcut: Windows only. A file system that also folds names of different lengths needs another rule before macOS support.
export function samePath(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase())) as [string, string];
  return x.length === y.length && x.split("").every((c, i) => c === y[i] || c > "\x7f" || y[i]! > "\x7f");
}

// Spec FR-012: the refs that stop Git's Rename halfway, or that Git adopts without a message. The `files` backend locks a ref at its path.
function renameConflict(s: RemotesState, refFormat: string, from: string, to: string): "remote-name-case" | "remote-refs-exist" | null {
  const same = refFormat === "files" && ignoreCase(s.entries) ? samePath : (a: string, b: string) => a === b;
  if (same(from, to)) return "remote-name-case";
  const wanted = to.split("/");
  // A ref at, below, or above the new name.
  const taken = s.refs.some((r) => {
    const parts = r.ref.slice("refs/remotes/".length).split("/");
    const depth = Math.min(parts.length, wanted.length);
    return same(parts.slice(0, depth).join("/"), wanted.slice(0, depth).join("/"));
  });
  return taken ? "remote-refs-exist" : null;
}

const pushDefaults = (s: RemotesState) => s.entries.filter(isPushDefault);
const localPushDefaults = (s: RemotesState) => pushDefaults(s).filter((e) => inLocalFile(s, e));

// ---- View (data-model §1 and §2) ----

export function viewOf(s: RemotesState) {
  const all = pushDefaults(s);
  const last = all.at(-1);
  const local = localPushDefaults(s);
  const rewriteRules = s.entries.filter((e) => {
    const p = partsOf(e);
    return p !== null && p.section === "url" && (p.variable === "insteadof" || p.variable === "pushinsteadof");
  }).length;
  const legacyNames = s.names.filter((n) => entriesOf(s, n).length === 0);
  const base = { rewriteRules, pushDefaultMultiple: local.length > 1 ? local.map((e) => redactUrlUserInfo(e.value ?? "")) : [], legacyNames: legacyNames.slice(0, MAX_REMOTES) };
  if (s.names.length > MAX_REMOTES) return { rows: [], overBound: { count: s.names.length }, ...base };
  const urls = (name: string, variable: string) =>
    entriesOf(s, name)
      .filter((e) => variableOf(e) === variable)
      .map((e) => ({ ...shownUrl(e.value ?? ""), scope: e.scope }));
  const rows = s.names.map((name) => {
    const readOnly = readOnlyOf(s, name);
    return {
      name,
      fetchUrls: urls(name, "url"),
      pushUrls: urls(name, "pushurl"),
      trackingCount: trackingOf(s, name).length,
      tracking: trackingMapOf(s, name),
      pushDefault: all.filter((e) => e.value === name).map((e) => ({ scope: e.scope, effective: e === last })),
      editable: readOnly ?? (true as const),
      renameBlocked: renameBlocked(s, name) ? ("custom-fetch-refspec" as const) : null,
      token: configToken(s, name),
    };
  });
  return { rows, overBound: null, ...base };
}

export type RemotesView = ReturnType<typeof viewOf>;

// Contract Δ3 `listRemotes`. The reads run no repository program (research.md R6), so no trust gate applies.
export async function listRemotes(ctx: ObserveContext): Promise<Fact<RemotesView>> {
  const s = await readState(ctx);
  return "value" in s ? { value: viewOf(s.value) } : s;
}

// ---- remote-change (contract Δ3 `remote-change`) ----

type ChangePayload = { action: "remote-change"; remote?: string; token?: string; change: RemoteChange };

interface ChangeBound {
  // The names of `git remote`, the config token, and the ref token of the target.
  names: string[];
  config: string;
  refs: string;
}

const stale = (): Refused => ({ refused: "STALE_REVIEW", result: { reason: "stale-remote" } });

async function nameRefusal(ctx: ObserveContext, s: RemotesState, name: string): Promise<Fact<null> | Refused> {
  if (s.names.includes(name)) return unavailable("remote-exists");
  if (overlaps(s.names, name)) return unavailable("remote-name-overlap");
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, remoteNameCheckArgs(name), out);
  if (!("exit" in step)) return step;
  // git-check-ref-format(1): exit 0 only for an acceptable name. `isRefName` keeps the argv rule of `commands.ts`.
  return step.exit.exitCode === 0 && isRefName(`refs/remotes/${name}/test`) ? { value: null } : unavailable("invalid-remote-name");
}

// The review data and the refusals of spec FR-008 to FR-016 and FR-023.
export async function observeChange(ctx: ObserveContext, p: ChangePayload): Promise<{ bound: ChangeBound; plan: Record<string, unknown> } | Refused | Exclude<Fact<never>, { value: never }>> {
  const state = await readState(ctx);
  if (!("value" in state)) return state;
  const s = state.value;
  if (s.names.length > MAX_REMOTES) return unavailable("limit");
  const c = p.change;
  if ("url" in c) {
    const refused = urlRefusal(c.url);
    if (refused !== null) return unavailable(refused);
  }
  const target = c.kind === "add" ? c.name : p.remote!;
  const facts = { upstreamOf: upstreamOf(s, target), otherPushDefault: [] as string[], pushDefault: false };
  if (c.kind === "add") {
    const checked = await nameRefusal(ctx, s, c.name);
    if (!("value" in checked)) return checked;
  } else {
    if (!s.names.includes(target)) return unavailable("remote-missing");
    if (p.token !== configToken(s, target)) return stale();
    const readOnly = readOnlyOf(s, target);
    if (readOnly !== null) return unavailable(readOnly.reason, readOnly.reason === "legacy-remote" ? {} : { source: readOnly.source });
    const own = entriesOf(s, target);
    if (c.kind === "set-url" && own.filter((e) => variableOf(e) === "url").length > 1) return unavailable("multiple-values");
    if ((c.kind === "set-push-url" || c.kind === "clear-push-url") && own.filter((e) => variableOf(e) === "pushurl").length > 1) return unavailable("multiple-values");
    if (c.kind === "rename") {
      if (renameBlocked(s, target)) return unavailable("custom-fetch-refspec");
      const checked = await nameRefusal(ctx, s, c.name);
      if (!("value" in checked)) return checked;
      // `git refs migrate` can change the format after the registration.
      const format = await readBytes(ctx, refFormatArgs(), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
      if (!("value" in format)) return format;
      const conflict = renameConflict(s, Buffer.from(format.value).toString("latin1").trim(), target, c.name);
      if (conflict !== null) return unavailable(conflict);
    }
    const local = localPushDefaults(s);
    if (c.kind === "push-default") {
      if (local.length > 1) return unavailable("multiple-values");
      // "Stop using" applies only to a repository value that names this remote.
      if (!c.value && local[0]?.value !== target) return stale();
    }
    facts.pushDefault = local.some((e) => e.value === target);
    facts.otherPushDefault = pushDefaults(s)
      .filter((e) => e.value === target && !inLocalFile(s, e))
      .map((e) => e.scope);
  }
  const bound: ChangeBound = { names: s.names, config: configToken(s, target), refs: refsToken(s, target) };
  const plan = {
    kind: c.kind,
    remote: target,
    ...(c.kind === "rename" ? { name: c.name } : {}),
    ...("url" in c ? { url: shownUrl(c.url) } : {}),
    trackingCount: c.kind === "add" ? 0 : trackingOf(s, target).length,
    ...facts,
  };
  return { bound, plan };
}

// Spec FR-010: the documented exit codes. git-remote(1) "EXIT STATUS": 2 no such remote, 3 remote exists. git-config(1): 5 key absent.
export function exitReason(change: RemoteChange, exitCode: number): "remote-missing" | "remote-exists" | "stale-remote" | null {
  const configCommand = change.kind === "clear-push-url" || change.kind === "push-default";
  if (configCommand) return exitCode === 5 ? "stale-remote" : null;
  return exitCode === 2 ? "remote-missing" : exitCode === 3 ? "remote-exists" : null;
}

// The configuration facts that the change intends, from the re-read (spec FR-010).
function intended(s: RemotesState, remote: string, c: RemoteChange): boolean {
  const values = (name: string, variable: string) =>
    entriesOf(s, name)
      .filter((e) => variableOf(e) === variable)
      .map((e) => e.value);
  switch (c.kind) {
    case "add":
      return s.names.includes(c.name) && Bun.deepEquals(values(c.name, "url"), [c.url]);
    case "set-url":
      return Bun.deepEquals(values(remote, "url"), [c.url]);
    case "set-push-url":
      return Bun.deepEquals(values(remote, "pushurl"), [c.url]);
    case "clear-push-url":
      return values(remote, "pushurl").length === 0;
    case "rename":
      return !s.names.includes(remote) && s.names.includes(c.name);
    case "remove":
      return !s.names.includes(remote);
    case "push-default":
      return Bun.deepEquals(
        localPushDefaults(s).map((e) => e.value),
        c.value ? [remote] : [],
      );
  }
}

// Research.md R7: the 003 `remoteKeyFiles` entries of every listed worktree follow the remote. A missing worktree folder has no key, so its entries stay.
// Null: the shell saved the entries. Else the typed cause, and the shell kept the old entries.
async function moveKeyFiles(r: WorkbenchRun, remote: string, to: string | null): Promise<"save-failed" | ErrorCode | null> {
  const list = await readWorktrees(r.q);
  if (!("value" in list)) return "code" in list ? list.code : list.stop === "canceled" ? "CANCELED" : "DEADLINE";
  const ids = await locate(r.q, list.value.records.filter((w) => !w.bare));
  if (!("value" in ids)) return "code" in ids ? ids.code : ids.stop === "canceled" ? "CANCELED" : "DEADLINE";
  const worktreeKeys = [...new Set(ids.value.flatMap((id) => (id === "absent" ? [] : [worktreeKey(id)])))];
  if (worktreeKeys.length === 0) return null;
  try {
    const reply = await r.keyFiles({ operationId: r.ctx.operationId, repositoryId: r.ctx.workspace.repositoryId, worktreeKeys, remote, to });
    return reply.result === "saved" ? null : "save-failed";
  } catch (error) {
    if (!(error instanceof RunnerRefusal)) throw error;
    return error.code;
  }
}

async function settleChange(r: WorkbenchRun, p: ChangePayload, b: ChangeBound, end: StepEnd): Promise<void> {
  const action = "remote-change";
  const settled = await r.reconcile([end]);
  if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action });
  const after = await readState(r.q);
  if (!("value" in after)) return r.unknown(after, { action });
  const s = after.value;
  const c = p.change;
  const target = c.kind === "add" ? c.name : p.remote!;
  const view = viewOf(s);
  const safe = { ...end, outputTail: redactUrlUserInfo(end.outputTail) };
  const changed = !Bun.deepEquals(s.names, b.names) || configToken(s, target) !== b.config || refsToken(s, target) !== b.refs;
  const code = end.exit?.exitCode;
  const reason = code === null || code === undefined || code === 0 ? null : exitReason(c, code);
  // git-remote(1) and git-config(1) give these codes before any write. A changed re-read is then an external change.
  if (reason !== null && !killed([end])) {
    return r.finish({ type: "no-effects", observed: "failed", code: "STALE_REVIEW" }, { action, view, reason, ...(safe.outputTail === "" ? {} : { outputTail: safe.outputTail }) });
  }
  const meant = intended(s, p.remote ?? "", c);
  // Data-model §6: only after Git exit 0 and a re-read that shows the new state. Spec FR-024: a WSL or non-Windows repository has no key file.
  const keyFiles = code === 0 && meant && (c.kind === "rename" || c.kind === "remove") && isWindows && r.ctx.workspace.wsl === undefined ? await moveKeyFiles(r, p.remote!, c.kind === "rename" ? c.name : null) : null;
  conclude(r, { done: code === 0, intended: meant && keyFiles === null, changed, canceled: settled.canceled, failed: code === 0 ? null : safe }, { action, view, ...(keyFiles === null ? {} : { keyFiles }) });
}

registerWorkbenchAction<"remote-change", ChangeBound>("remote-change", {
  observe: (ctx, p) => observeChange(ctx, p as ChangePayload),
  started: () => "remote-change",
  // The reconciliation reads the configuration and the refs again. Research.md R6: only Rename and Remove run a hook, and they need workbench trust.
  observeBefore: false,
  async run(r, p, b) {
    const payload = p as ChangePayload;
    const c = payload.change;
    const end = await r.step(remoteChangeArgs(payload.remote ?? null, c), "config", { hideStallCommand: "url" in c && userInfos(c.url).length > 0 });
    await settleChange(r, payload, b, end);
  },
});

type PrunePayload = { action: "remote-prune"; planId: string; count: number };
interface PruneBound {
  planId: string;
}

registerWorkbenchAction<"remote-prune", PruneBound>("remote-prune", {
  async observe(ctx, p) {
    const payload = p as PrunePayload;
    const plan = plans.get(payload.planId);
    if (plan === undefined || plan.repositoryId !== ctx.workspace.repositoryId) return { refused: "UNKNOWN_TARGET", result: { reason: "absent" } };
    if (plan.candidates.length !== payload.count) return { refused: "INVALID_REQUEST" };
    return { bound: { planId: payload.planId }, plan: { remote: plan.remote, count: plan.candidates.length } };
  },
  started: () => "remote-prune",
  async run(r, p) {
    const action = "remote-prune";
    const plan = plans.get((p as PrunePayload).planId)!;
    plans.delete((p as PrunePayload).planId);
    const end = await r.step(pruneApplyArgs(), "branch", { input: pruneInput(plan.candidates) });
    const settled = await r.reconcile([end]);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action });
    const after = await readState(r.q);
    if (!("value" in after)) return r.unknown(after, { action });
    const now = new Map(after.value.refs.map((t) => [t.ref, t.oid]));
    const view = viewOf(after.value);
    const code = end.exit?.exitCode;
    const exited = code !== null && code !== undefined;
    // A nonzero exit can follow some deletions: refs/files-backend.c `files_transaction_finish` stops at the first loose ref that it cannot unlink.
    // `deleted` then counts each missing ref that had its old object ID in the read before the run.
    // Limit: it includes a ref that another program deletes between that read and Git's lock. Git gives no documented signal for its own deletions.
    const deleted = plan.candidates.filter((c) => !now.has(c.ref) && (code === 0 || r.before.refs.oids.get(refKey(c.ref)) === c.oldOid)).length;
    // The re-read shows a candidate that moved or went after the check (spec FR-021).
    if (exited && code !== 0 && deleted === 0 && plan.candidates.some((c) => now.get(c.ref) !== c.oldOid)) {
      return r.finish({ type: "no-effects", observed: "failed", code: "STALE_REVIEW" }, { action, deleted, view, reason: "prune-stale" });
    }
    conclude(r, { done: code === 0, intended: deleted === plan.candidates.length, changed: deleted > 0, canceled: settled.canceled, failed: code === 0 ? null : { ...end, outputTail: redactUrlUserInfo(end.outputTail) } }, { action, deleted, view });
  },
});
