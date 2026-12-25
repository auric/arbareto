// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 plan.md D3 to D7: the `submodule-add`, `submodule-remove`, `submodule-sync`, `submodule-init`, and `submodule-leftovers` actions (research.md R1 to R8, data-model §1 to §6).
// git-submodule(1) defines no exit codes, so fresh reads decide each outcome (spec FR-004). No step passes a force option. Add passes no `-c` value.
// The 004 submodule reviewer gives the active fact and the 001 FR-050 program list. Its reads inside a submodule load no index.

import { lstat, readdir } from "node:fs/promises";
import { FILE_FACT_COMPONENT_UNITS, IDENTITY_PATHS, MULTI_FILE_ACTION_FILES, STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS, SUBMODULE_GITMODULES_BYTES, TRUST_INPUT_BYTES } from "../contracts/limits";
import { hasUrlPassword, redactUrlUserInfo, REMOVE_IGNORED_PATHS, urlUserInfos, type SubmoduleManageReason, type SubmoduleRowFacts, type SubmoduleSyncRow } from "../contracts/submodules";
import { compareKeys, treeKey } from "../contracts/tree-order";
import { isWindowsComponent } from "../contracts/windows-name";
import {
  activeSetArgs,
  gitmodulesListArgs,
  hintIgnoreArgs,
  indexEntryArgs,
  isObjectId,
  manageStatusArgs,
  storedRepositoryArgs,
  submoduleAddArgs,
  submoduleAddTargetArgs,
  submoduleDeinitArgs,
  submoduleGitDirArgs,
  submoduleGitmodulesFileArgs,
  submoduleHeadOidArgs,
  submoduleIgnoredArgs,
  submoduleIndexArgs,
  submoduleRegisterArgs,
  submoduleRemoveStatusArgs,
  submoduleRmArgs,
  submoduleSettingsRemoveArgs,
  submoduleSyncArgs,
  submoduleTreeArgs,
  submoduleUnpushedArgs,
  type SubmoduleLocation,
} from "./commands";
import { treeRecords } from "./blame";
import { expectedOf, factsOf, fileOutcome, MAX_PATH, sendDelete, type DeleteOrder } from "./file-delete";
import { identitiesOf } from "./file-move";
import { createCollector } from "./git-runner";
import { stepOf, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { isWindows, NATIVE, PATH_RULES } from "../contracts/native-path";
import type { ErrorCode } from "../contracts/errors";
import type { OperationEvent } from "../contracts/outcome";
import { sameIdentity, type PhysicalIdentity } from "./identity";
import { unavailable, type Refused } from "./ref-facts";
import type { Head, IndexEntry } from "./snapshot";
import { parseIndexListing } from "./status";
import { displayPath } from "./status-parser";
import { statusProgram } from "./submodule-change";
import { defaultRemote, SubmoduleUrlError } from "./submodule-remote";
import { confirmPrograms } from "./submodule-update";
import { componentsOf, parseGitmodules, pathForms, setsGitdir, UPDATE_MODES, type Gitmodules, type Observed, type PathForms, type ProgramEntry } from "./submodule-review";
import { keyParts, parseConfigListing, parseMaybeBool, requestFacts, type ConfigEntry } from "./trust";
import { branchNameCheckArgs, localConfigArgs } from "./workbench-commands";
import { statusRecords } from "./workbench-parsers";
import { conclude, registerWorkbenchAction, type Common, type Observation, type StepEnd, type WorkbenchContext } from "./workbench-review";

type Index = Omit<IndexEntry, "intentToAdd">[];
type Ended = Refused | Failure | Stop;

// A read or check that ends the observation or a fresh read.
class End {
  constructor(readonly value: Ended) {}
}
const refuse = (reason: SubmoduleManageReason, extra: Record<string, unknown> = {}): never => {
  throw new End({ refused: "UNSUPPORTED_SUBMODULE", result: { reason, ...extra } });
};
async function caught<T>(work: () => Promise<T>): Promise<T | Ended> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof End) return error.value;
    throw error;
  }
}
const ended = (value: unknown): value is Ended => typeof value === "object" && value !== null && ("refused" in value || "code" in value || "stop" in value);

const NUL = 0x00;
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
const bytesOf = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));
const sha256 = (value: unknown) => new Bun.CryptoHasher("sha256").update(value instanceof Uint8Array ? value : JSON.stringify(value)).digest("hex");
const fromLatin1 = (text: string): string | null => {
  try {
    return strict.decode(Buffer.from(text, "latin1"));
  } catch {
    return null;
  }
};

// ---- Reads ----

type Out = { code: number | null; out: Uint8Array };

// One read. `listing`: the 001 contract §5 bound "Status or index listing". A reached bound gives `limit` (spec FR-022).
async function git(ctx: ObserveContext, args: string[], o: { listing?: boolean; max?: number; input?: Uint8Array } = {}): Promise<Out> {
  const out = createCollector(o.listing === true ? { maxBytes: STATUS_LISTING_BYTES, maxRecords: STATUS_LISTING_RECORDS, separator: NUL } : { maxBytes: o.max ?? TRUST_INPUT_BYTES });
  const step = await stepOf(ctx, args, out, o.input);
  if (!("exit" in step)) throw new End(step);
  if (out.limited) refuse("limit");
  return { code: step.exit.exitCode, out: out.take() };
}
async function gitOk(ctx: ObserveContext, args: string[], o: { listing?: boolean; max?: number } = {}): Promise<Uint8Array> {
  const r = await git(ctx, args, o);
  if (r.code !== 0) throw new End({ code: "GIT_FAILED" });
  return r.out;
}
// The text of a one-line output that ends with LF.
async function line(ctx: ObserveContext, args: string[]): Promise<string> {
  const text = latin1(await gitOk(ctx, args));
  if (!/^[^\n]+\n$/.test(text)) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  const decoded = fromLatin1(text.slice(0, -1));
  if (decoded === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  return decoded;
}

// Data-model §1 `path`: the whole index, as the 004 update preflight reads it.
async function indexOf(ctx: ObserveContext): Promise<Index> {
  const parsed = parseIndexListing(await gitOk(ctx, indexEntryArgs(), { listing: true }), ctx.workspace.objectFormat);
  if (parsed === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  return parsed;
}
const samePath = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(b);
const gitlinkOf = (index: Index, path: Uint8Array) => index.find((e) => e.stage === 0 && e.mode === "160000" && samePath(e.path, path)) ?? null;

// Research.md R2: the porcelain v2 records of `.gitmodules` and of `path`, as latin1 record strings.
async function recordsOf(ctx: ObserveContext, path?: string): Promise<{ gitmodules: string | null; path: string | null }> {
  const records = statusRecords(await gitOk(ctx, manageStatusArgs(path), { listing: true }), ctx.workspace.objectFormat, true);
  if (records === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  const pathKey = path === undefined ? null : latin1(bytesOf(path));
  return { gitmodules: records.find((r) => r.path === ".gitmodules")?.record ?? null, path: records.find((r) => r.path === pathKey)?.record ?? null };
}
// Spec FR-014 and FR-025 `gitmodules-changed`: an unstaged change (Y other than `.`), a conflict, or an untracked file.
const gitmodulesChanged = (record: string | null) => record !== null && (record[0] !== "1" && record[0] !== "2" ? true : record[3] !== ".");

type FactKind = "file" | "directory" | "absent" | "link" | "other";
// Contract §6 "File facts" below the worktree root. A link on the way gives `link`.
async function factOf(ctx: ObserveContext, names: string[]): Promise<{ kind: FactKind; component?: number }> {
  const reply = await requestFacts(ctx.runner, ctx.operationId, ctx.workspace, false, [{ root: "worktreeRoot", path: names }], ctx.signal);
  if (!Array.isArray(reply)) throw new End("stop" in reply ? { stop: reply.stop } : { code: reply.code });
  const fact = reply[0]!;
  if (fact.kind === "error") throw new End({ code: "REPOSITORY_UNAVAILABLE" });
  return fact.kind === "link" ? { kind: "link", component: fact.component } : { kind: fact.kind };
}

// OS facts of a folder: absent, empty, or the entry count. `native` is the Windows or UNC form.
async function folderEntries(native: string | null): Promise<number | "absent"> {
  if (native === null) throw new End({ code: "REPOSITORY_UNAVAILABLE" });
  try {
    const stat = await lstat(native);
    if (!stat.isDirectory()) return 1;
    return (await readdir(native)).length;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return "absent";
    throw new End({ code: "REPOSITORY_UNAVAILABLE" });
  }
}

// `config --file .gitmodules`. An absent file gives no section.
async function gitmodulesOf(ctx: ObserveContext, location?: SubmoduleLocation): Promise<{ modules: Gitmodules; digest: string | null }> {
  if (location === undefined && (await factOf(ctx, [".gitmodules"])).kind === "absent") return { modules: { byName: new Map(), nameOf: new Map() }, digest: null };
  const r = await git(ctx, location === undefined ? gitmodulesListArgs() : submoduleGitmodulesFileArgs(location), { max: SUBMODULE_GITMODULES_BYTES });
  // git-config(1) "EXIT STATUS" 1: the file is absent or holds no section.
  if (location !== undefined && r.code === 1) return { modules: { byName: new Map(), nameOf: new Map() }, digest: null };
  if (r.code !== 0) throw new End({ code: "GIT_FAILED" });
  const modules = parseGitmodules(r.out);
  if (modules === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  return { modules, digest: sha256(r.out) };
}
// The `.gitmodules` name of a path, its URL, and its update value, as UTF-8 text.
function moduleOf(modules: Gitmodules, path: Uint8Array): { name: string; url: string | null; update: string | null } | null {
  const raw = modules.nameOf.get(latin1(path));
  const name = raw === undefined ? null : fromLatin1(raw);
  if (raw === undefined || name === null) return null;
  const m = modules.byName.get(raw)!;
  return { name, url: m.url === undefined ? null : fromLatin1(m.url), update: m.update === undefined ? null : fromLatin1(m.update) };
}

async function localConfig(ctx: ObserveContext): Promise<ConfigEntry[]> {
  const entries = parseConfigListing(await gitOk(ctx, localConfigArgs()), false, ctx.workspace.repositoryId);
  if (entries === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  return entries;
}
const isKey = (name: string, variable?: string) => (entry: ConfigEntry) => {
  const p = keyParts(entry.key);
  return p !== null && p.section === "submodule" && p.subsection === name && (variable === undefined || p.variable === variable);
};
const lastOf = (entries: readonly ConfigEntry[], match: (e: ConfigEntry) => boolean) => entries.findLast(match)?.value ?? null;
const sectionOf = (entries: readonly ConfigEntry[], name: string) => entries.filter((e) => e.scope === "local" && isKey(name)(e)).map((e) => [e.key, e.value]);

// The 004 contract §12 active set: the gitlinks that the `submodule.active` pathspecs match, by Git's own matcher. Null: the key is unset.
async function activeSetOf(ctx: ObserveContext, config: readonly ConfigEntry[], parentWorktree?: string): Promise<Set<string> | null> {
  if (!config.some((e) => e.key === "submodule.active")) return null;
  const pathspecs = config.filter((e) => e.key === "submodule.active" && e.value !== null && e.value !== "").map((e) => e.value!);
  const active = new Set<string>();
  if (pathspecs.length === 0) return active;
  for (const record of latin1(await gitOk(ctx, activeSetArgs(pathspecs, parentWorktree), { listing: true })).split("\0")) {
    if (record.startsWith("160000 ")) active.add(record.slice(record.indexOf("\t") + 1));
  }
  return active;
}

// Git `submodule.c` `is_submodule_active`: the explicit value wins, then the active set, then a URL in the settings.
// `config_get_bool` dies on a value that is no boolean, so that value refuses.
function gitActive(config: readonly ConfigEntry[], name: string, path: string, set: Set<string> | null): boolean {
  const explicit = config.findLast(isKey(name, "active"));
  if (explicit !== undefined) {
    const value = parseMaybeBool(explicit.value);
    if (value === -1) refuse("active-value");
    return value === 1;
  }
  return set !== null ? set.has(path) : lastOf(config, isKey(name, "url")) !== null;
}

// Research.md R1: the stored repository path that Git names, and whether it exists.
async function storedOf(ctx: ObserveContext, forms: PathForms, name: string): Promise<{ path: string; exists: boolean }> {
  const path = await line(ctx, storedRepositoryArgs(name));
  return { path, exists: (await folderEntries(forms.native(path))) !== "absent" };
}

// The 004 reviewer reads of the superproject, or of one row and its nested rows.
async function reviewed(ctx: WorkbenchContext, head: Head, index: Index, scope: Uint8Array | null, signal = ctx.signal): Promise<Observed> {
  const t = { operationId: ctx.operationId, signal, workspace: ctx.workspace, installation: ctx.installation };
  const read = await ctx.submodules.observe(t, undefined, scope).top({ head, indexEntries: index });
  if ("stop" in read) throw new End({ stop: read.stop });
  if (!("value" in read)) throw new End({ code: read.code });
  return read.value;
}
const programDigest = (entries: readonly ProgramEntry[]) => sha256(entries.map((e) => [e.owner, e.identity, e.program.digest]));

// ---- Input checks (spec FR-011 to FR-013, plan.md "Texts") ----

function urlReason(url: string): SubmoduleManageReason | null {
  if (/\p{Cc}/u.test(url)) return "url-control";
  if (url.startsWith("-")) return "url-option";
  if (hasUrlPassword(url)) return "url-password";
  // Only the first authority is the one that Git connects to. A `<helper>::` prefix can stand before the scheme.
  const at = url.indexOf("://");
  const first = urlUserInfos(url)[0];
  return first !== undefined && /^[/\\]*$/.test(url.slice(at + 3, first.start)) && /(?:^|:)https?$/i.test(url.slice(0, at)) ? "url-user-info" : null;
}
const isRelativeUrl = (url: string) => url.startsWith("./") || url.startsWith("../");

// Spec FR-012: a POSIX path rule in a WSL repository, else the Windows file name rule of 013 FR-028.
function pathReason(path: string, wsl: boolean): { reason: SubmoduleManageReason; part?: string } | null {
  const parts = path.split("/");
  // Git `verify_dotfile` (read-cache.c) folds ASCII case for `.git` on every platform.
  if (parts.some((p) => p === "" || p === "." || p === ".." || PATH_RULES.windows.fold(p) === ".git")) return { reason: "path" };
  const bad = parts.find((p) => (wsl ? false : !isWindowsComponent(p)));
  if (bad !== undefined) return { reason: "path-name", part: bad };
  return componentsOf(bytesOf(path)) === null ? { reason: "path" } : null;
}

// ---- Row facts (data-model §1) ----

interface Row {
  facts: SubmoduleRowFacts;
  pathBytes: Uint8Array;
  components: string[];
  worktree: string;
  dotGit: FactKind;
  link: Pick<IndexEntry, "oid">;
  // The `.gitmodules` URL before redaction, for the fresh check.
  urlModules: string | null;
}

async function rowOf(ctx: WorkbenchContext, forms: PathForms, path: string, index: Index, modules: Gitmodules, config: readonly ConfigEntry[]): Promise<Row> {
  const pathBytes = bytesOf(path);
  const link = gitlinkOf(index, pathBytes);
  if (link === null) throw new End({ code: "UNKNOWN_TARGET" });
  const components = componentsOf(pathBytes) ?? refuse("path");
  const module = moduleOf(modules, pathBytes) ?? refuse("no-entry");
  const worktree = forms.join(forms.root, ...components);
  const dot = await factOf(ctx, [...components, ".git"]);
  // Data-model §1 `checkedOut`: a `.git` file, and Git reads its Git folder.
  const checkedOut = dot.kind === "file" && (await git(ctx, submoduleGitDirArgs({ worktree }))).code === 0;
  const stored = await storedOf(ctx, forms, module.name);
  const urlSettings = lastOf(config, isKey(module.name, "url"));
  // Spec FR-050 (Default, awaiting the user): Git's own active rule decides the row fact.
  const active = gitActive(config, module.name, latin1(pathBytes), await activeSetOf(ctx, config));
  return {
    facts: {
      path,
      name: module.name,
      gitlink: link.oid,
      active,
      checkedOut,
      storedRepository: stored.exists ? stored.path : null,
      urlModules: module.url === null ? null : redactUrlUserInfo(module.url),
      urlSettings: urlSettings === null ? null : redactUrlUserInfo(urlSettings),
    },
    pathBytes,
    components,
    worktree,
    dotGit: dot.kind,
    link,
    urlModules: module.url,
  };
}

// The scoped 004 review of one checked-out row: its refusals of the whole scope and the 001 FR-050 program list.
async function scopedRow(ctx: WorkbenchContext, common: Common, index: Index, pathBytes: Uint8Array): Promise<Observed> {
  const read = await reviewed(ctx, common.head, index, pathBytes);
  if (read.refusals.some((r) => r.reason === "limit")) refuse("limit");
  if (read.refusals.some((r) => r.reason === "gitdir-config")) refuse("gitdir-config");
  return read;
}

// Spec FR-004: a fresh-check refusal means that the facts changed. A stop and any other failure keep their own cause.
const noEffects = (v: Ended): OperationEvent =>
  "stop" in v
    ? v.stop === "canceled"
      ? { type: "no-effects", observed: "canceled" }
      : { type: "no-effects", observed: "failed", code: "DEADLINE" }
    : { type: "no-effects", observed: "failed", code: "refused" in v ? "STALE_SELECTION" : v.code };
const isStale = (v: Ended | null) => v !== null && ("refused" in v || ("code" in v && v.code === "STALE_SELECTION"));

// ---- submodule-init (plan.md D6) ----

interface InitBound {
  row: SubmoduleRowFacts;
  url: string;
  section: unknown[];
}

registerWorkbenchAction<"submodule-init", InitBound>("submodule-init", {
  started: () => "submodule-init",
  observeBefore: false,
  async observe(ctx, p, common): Promise<Observation<InitBound>> {
    return caught(async () => {
      const forms = pathForms(ctx.workspace, ctx.installation);
      if (setsGitdir(common.listing.entries)) refuse("gitdir-config");
      const index = await indexOf(ctx);
      const { modules } = await gitmodulesOf(ctx);
      const module = moduleOf(modules, bytesOf(p.path));
      // 001 FR-049: Git `submodule-config.c` dies on a `!command` or unknown update value.
      if (module?.update != null && !UPDATE_MODES.has(module.update)) refuse("update-mode");
      const row = await rowOf(ctx, forms, p.path, index, modules, common.listing.entries);
      if (row.facts.active) refuse("active");
      if (module?.url == null) refuse("no-entry");
      return {
        bound: { row: row.facts, url: module!.url!, section: sectionOf(common.listing.entries, row.facts.name) },
        plan: { row: row.facts, values: { url: redactUrlUserInfo(module!.url!), update: module!.update } },
      };
    });
  },
  async run(r, p, bound) {
    const forms = pathForms(r.ctx.workspace, r.ctx.installation);
    const end = await r.step(submoduleRegisterArgs(forms.gitRoot, p.path), "integrate", { counters: { step: 1, stepCount: 1 } });
    const settled = await r.reconcile([end]);
    const base = { action: "submodule-init" as const };
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, base);
    const config = await caught(() => localConfig(r.q));
    if (ended(config)) return r.unknown("stop" in config ? config : { code: "code" in config ? config.code : "GIT_FAILED" }, base);
    const name = bound.row.name;
    const value = (variable: string) => {
      const v = lastOf(config, isKey(name, variable));
      return v === null ? null : redactUrlUserInfo(v);
    };
    const values = { active: value("active"), url: value("url"), update: value("update") };
    const done = end.exit?.exitCode === 0 && values.active !== null && parseMaybeBool(values.active) === 1 && values.url !== null;
    const changed = !Bun.deepEquals(sectionOf(config, name), bound.section, true);
    conclude(r, { done, intended: true, changed, canceled: settled.canceled, failed: done ? null : end }, { ...base, values });
  },
});

// ---- submodule-remove (plan.md D4, research.md R3 and R4) ----

interface Inside {
  head: string;
  status: string;
  ignored: { count: number; paths: string[]; digest: string };
}
interface RemoveBound {
  row: SubmoduleRowFacts;
  gitmodules: string | null;
  record: string | null;
  digest: string | null;
  inside: Inside | null;
  programs: string;
  steps: number[];
  // The settings section exists before the run. Without it, step 3 is done from the start.
  section: boolean;
}
type RemoveObserved = { bound: RemoveBound; plan: Record<string, unknown>; row: Row };

// Research.md R3: the checks inside a checked-out submodule. Each read below loads the submodule index, so the caller runs them only without a status program.
async function insideOf(ctx: ObserveContext, row: Row, head: string): Promise<Inside> {
  const location = { worktree: row.worktree };
  // The index comes first: a nested submodule refuses before the status walks into it.
  const index = parseIndexListing(await gitOk(ctx, submoduleIndexArgs(location), { listing: true }), ctx.workspace.objectFormat);
  if (index === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  if (index.some((e) => e.mode === "160000")) refuse("nested");
  // git-update-index(1): Git checks no file with the assume-unchanged or skip-worktree bit, so the status shows no edit of such a file.
  if (index.some((e) => e.assumeUnchanged || e.skipWorktree)) refuse("local-changes");
  const statusBytes = await gitOk(ctx, submoduleRemoveStatusArgs(location), { listing: true });
  const records = statusRecords(statusBytes, ctx.workspace.objectFormat, true);
  if (records === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  if (records.length > 0) refuse("local-changes");
  const count = await line(ctx, submoduleUnpushedArgs(location));
  if (!/^[0-9]+$/.test(count)) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  if (Number(count) > 0) refuse("unpushed", { count: Number(count) });
  const ignoredBytes = await gitOk(ctx, submoduleIgnoredArgs(location), { listing: true });
  if (ignoredBytes.length > 0 && ignoredBytes.at(-1) !== NUL) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  const paths = latin1(ignoredBytes).split("\0").slice(0, -1).map((text) => new Uint8Array(Buffer.from(text, "latin1")));
  const ordered = paths.map((bytes) => ({ bytes, key: treeKey(bytes) })).sort((a, b) => compareKeys(a.key, b.key));
  return { head, status: sha256(statusBytes), ignored: { count: paths.length, paths: ordered.slice(0, REMOVE_IGNORED_PATHS).map((p) => displayPath(p.bytes)), digest: sha256(ignoredBytes) } };
}

async function observeRemove(ctx: WorkbenchContext, path: string, common: Common): Promise<RemoveObserved> {
  const forms = pathForms(ctx.workspace, ctx.installation);
  const records = await recordsOf(ctx, path);
  if (gitmodulesChanged(records.gitmodules)) refuse("gitmodules-changed");
  const index = await indexOf(ctx);
  const pathBytes = bytesOf(path);
  if (index.some((e) => e.stage !== 0 && samePath(e.path, pathBytes))) refuse("staged");
  const { modules, digest } = await gitmodulesOf(ctx);
  const row = await rowOf(ctx, forms, path, index, modules, common.listing.entries);
  // Research.md R3 `staged`: the parent record of the gitlink has X other than `.`.
  if (records.path !== null && records.path[2] !== ".") refuse("staged");
  if (setsGitdir(common.listing.entries)) refuse("gitdir-config");
  if (row.dotGit === "directory") refuse("git-directory");
  if (row.dotGit === "link" || row.dotGit === "other") refuse("path-link");
  let inside: Inside | null = null;
  let programs: ProgramEntry[] = [];
  const scoped = await scopedRow(ctx, common, index, pathBytes);
  if (row.facts.checkedOut) {
    const head = await line(ctx, submoduleHeadOidArgs({ worktree: row.worktree }));
    if (head !== row.link.oid) refuse("moved");
    programs = scoped.programs;
    // 005 contract Δ3 `readSubmoduleWork`: a status read can start these programs, and no confirmation came before the review.
    if (programs.some((e) => statusProgram(e.program.key))) refuse("programs");
    inside = await insideOf(ctx, row, head);
  } else {
    const entries = await folderEntries(forms.native(row.worktree));
    if (entries !== "absent" && entries !== 0) refuse("folder-not-empty");
  }
  const steps = row.facts.checkedOut ? [1, 2, 3] : [2, 3];
  const section = common.listing.entries.some((e) => e.scope === "local" && isKey(row.facts.name)(e));
  const bound: RemoveBound = { row: row.facts, gitmodules: records.gitmodules, record: records.path, digest, inside, programs: programDigest(programs), steps, section };
  const plan = { row: row.facts, ignored: { count: inside?.ignored.count ?? 0, paths: inside?.ignored.paths ?? [] }, programs: programs.map((e) => e.program), steps, section };
  return { bound, plan, row };
}

// Research.md R4 "Step done facts".
async function stepStates(ctx: ObserveContext, bound: RemoveBound, forms: PathForms): Promise<Map<number, "done" | "not-done">> {
  const name = bound.row.name;
  const config = await localConfig(ctx);
  const index = await indexOf(ctx);
  const { modules } = await gitmodulesOf(ctx);
  const components = componentsOf(bytesOf(bound.row.path))!;
  const entries = await folderEntries(forms.native(forms.join(forms.root, ...components)));
  const states = new Map<number, "done" | "not-done">();
  states.set(1, lastOf(config.filter((e) => e.scope === "local"), isKey(name, "url")) === null && (entries === "absent" || entries === 0) ? "done" : "not-done");
  states.set(2, index.every((e) => !samePath(e.path, bytesOf(bound.row.path))) && !modules.byName.has(Buffer.from(name, "utf8").toString("latin1")) ? "done" : "not-done");
  states.set(3, config.some((e) => e.scope === "local" && isKey(name)(e)) ? "not-done" : "done");
  return states;
}

// Plan.md D4: the fresh check before each step. The first step repeats the review. Later steps need the facts that the earlier steps leave.
async function checkBefore(ctx: WorkbenchContext, step: number, bound: RemoveBound, common: Common, forms: PathForms): Promise<"run" | "skip"> {
  if (step === bound.steps[0]) {
    const again = await observeRemove(ctx, bound.row.path, common);
    if (!Bun.deepEquals(again.bound, bound, true)) throw new End({ code: "STALE_SELECTION" });
    return "run";
  }
  const records = await recordsOf(ctx, bound.row.path);
  const index = await indexOf(ctx);
  const { digest } = await gitmodulesOf(ctx);
  if (step === 2) {
    const link = gitlinkOf(index, bytesOf(bound.row.path));
    const entries = await folderEntries(forms.native(forms.join(forms.root, ...componentsOf(bytesOf(bound.row.path))!)));
    // A file in the emptied folder is new, and `git rm` can delete it.
    if (records.gitmodules !== bound.gitmodules || digest !== bound.digest || link?.oid !== bound.row.gitlink || (entries !== "absent" && entries !== 0)) throw new End({ code: "STALE_SELECTION" });
    return "run";
  }
  if (!(await localConfig(ctx)).some((e) => e.scope === "local" && isKey(bound.row.name)(e))) return "skip";
  // Spec FR-005: the confirmation named no settings, so this section is new.
  if (!bound.section) throw new End({ code: "STALE_SELECTION" });
  return "run";
}

const STEP_TEMPLATES: Record<number, string> = {
  1: "& {git} --no-lazy-fetch -C {root} submodule deinit -- {path}",
  2: "& {git} --no-lazy-fetch -C {root} rm -q -- {path}",
  3: "& {git} --no-lazy-fetch -C {root} config --local --remove-section {section}",
};

registerWorkbenchAction<"submodule-remove", RemoveBound>("submodule-remove", {
  started: () => "submodule-remove",
  observeBefore: false,
  async observe(ctx, p, common): Promise<Observation<RemoveBound>> {
    const o = await caught(() => observeRemove(ctx, p.path, common));
    return ended(o) ? o : { bound: o.bound, plan: o.plan };
  },
  async run(r, p, bound) {
    const { ctx, q } = r;
    const forms = pathForms(ctx.workspace, ctx.installation);
    const base = { action: "submodule-remove" as const };
    const commands = (state: Map<number, string>) =>
      bound.steps.map((step) => {
        const s = state.get(step) ?? "unknown";
        const command = s === "done" || (step === 3 && keepSection) ? undefined : r.remedy(STEP_TEMPLATES[step]!, { path: { kind: "argument", text: `:(literal)${p.path}` }, section: { kind: "argument", text: `submodule.${bound.row.name}` } });
        return { step, state: s, ...(command === undefined ? {} : { command }) };
      });
    const ends: StepEnd[] = [];
    let abort: Ended | null = null;
    let declined = false;
    // The refusal before step 3: its command would delete a section that the confirmation did not name.
    let keepSection = false;
    let failed: { step: number; end: StepEnd } | null = null;
    // Spec FR-026: the 001 FR-050 run confirmation after the modal, before step 1. The check before step 1 compares the program list again.
    if (bound.programs !== programDigest([])) {
      const read = await caught(async () => scopedRow(ctx, r.common, await indexOf(ctx), bytesOf(p.path)));
      const answer = ended(read) ? read : await confirmPrograms(ctx.runner, ctx.workspace, ctx.installation, read, "submodule-remove");
      if (typeof answer !== "string") abort = answer;
      else declined = answer === "declined";
    }
    for (const step of declined || abort !== null ? [] : bound.steps) {
      await ctx.submoduleManageCheckpoint?.(step);
      if (ctx.signal.aborted) break;
      const check = await caught(() => checkBefore(ctx, step, bound, r.common, forms));
      if (check === "skip") continue;
      if (check !== "run") {
        abort = check;
        keepSection = step === 3 && isStale(check);
        break;
      }
      const args = step === 1 ? submoduleDeinitArgs(p.path) : step === 2 ? submoduleRmArgs(p.path) : submoduleSettingsRemoveArgs(bound.row.name);
      const end = await r.step(args, "integrate", { counters: { step: bound.steps.indexOf(step) + 1, stepCount: bound.steps.length } });
      ends.push(end);
      if (end.canceled || end.exit?.exitCode !== 0) {
        failed = { step, end };
        break;
      }
    }
    const settled = await r.reconcile(ends);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { ...base, steps: commands(new Map()) });
    const states = await caught(() => stepStates(q, bound, forms));
    const map: Map<number, string> = ended(states) ? new Map() : states;
    const steps = commands(map).map((s) => (failed?.step === s.step && s.state !== "done" && failed.end.exit !== null ? { ...s, exitCode: failed.end.exit.exitCode } : s));
    const result = { ...base, steps, ...(isStale(abort) ? { stale: true as const } : {}) };
    if (ended(states)) return r.unknown("stop" in states ? states : { code: "code" in states ? states.code : "GIT_FAILED" }, result);
    const done = steps.every((s) => s.state === "done");
    const changed = steps.some((s) => s.state === "done" && (s.step !== 3 || bound.section));
    if (!done && !changed && abort !== null) return r.finish(noEffects(abort), result);
    if (!done && !changed && declined) return r.finish({ type: "no-effects", observed: "canceled" }, result);
    conclude(r, { done, intended: true, changed, canceled: settled.canceled, failed: failed?.end ?? null }, result);
  },
});

// ---- submodule-sync (plan.md D5, research.md R5) ----

interface SyncBound {
  rows: SubmoduleSyncRow[];
  raw: string;
  gitmodules: string | null;
  programs: string;
}
// The settings URL and the remote URL of a row before redaction. The plan shows only redacted text.
type RawUrls = Map<string, { settings: string | null; remote: string | null }>;

async function syncRows(ctx: WorkbenchContext, head: Head, scope: string | null, signal = ctx.signal): Promise<{ rows: SubmoduleSyncRow[]; raw: RawUrls; read: Observed; digest: string | null }> {
  const c = { ...ctx, signal };
  const index = await indexOf(c);
  const read = await reviewed(ctx, head, index, scope === null ? null : bytesOf(scope), signal);
  if (read.refusals.some((r) => r.reason === "limit")) refuse("limit");
  if (read.refusals.some((r) => r.reason === "gitdir-config")) refuse("gitdir-config");
  const top = await gitmodulesOf(c);
  const levels = new Map<string | null, { modules: Gitmodules; config: readonly ConfigEntry[]; active: Set<string> | null; activeRow: boolean }>();
  const byId = new Map(read.rows.map((p) => [p.row.rowId, p]));
  const rows: SubmoduleSyncRow[] = [];
  const raw: RawUrls = new Map();
  for (const p of read.rows) {
    const parent = p.row.parentRowId === null ? null : byId.get(p.row.parentRowId)!;
    let level = levels.get(p.row.parentRowId);
    if (level === undefined) {
      const config = parent === null ? read.config : (parent.repo?.entries ?? []);
      const modules = parent === null ? top.modules : (await gitmodulesOf(c, { worktree: parent.worktree })).modules;
      const active = await activeSetOf(c, config, parent?.gitWorktree);
      const activeRow = parent === null ? true : rows.find((r) => r.path === parent.row.path)?.state !== "inactive";
      levels.set(p.row.parentRowId, (level = { modules, config, active, activeRow }));
    }
    const module = moduleOf(level.modules, p.localPath);
    const name = module?.name ?? p.row.name;
    const urlSettings = lastOf(level.config, isKey(name, "url"));
    const isActive = level.activeRow && gitActive(level.config, name, latin1(p.localPath), level.active);
    let remote: { name: string; url: string | null } | null = null;
    if (p.repo !== null && "worktree" in p.repo.location) {
      let remoteName: string;
      try {
        remoteName = defaultRemote({ listing: p.repo.entries, headRef: p.repo.headRef });
      } catch (error) {
        // Git dies on such a remote configuration, so its sync of this row fails.
        if (!(error instanceof SubmoduleUrlError)) throw error;
        refuse("remote-config", { path: p.row.path, ...(error.branch === undefined ? {} : { branch: error.branch }) });
      }
      remote = { name: remoteName!, url: lastOf(p.repo.entries, (e) => e.key === `remote.${remoteName}.url`) };
    }
    const urlModules = module?.url ?? null;
    const shown = (url: string | null) => (url === null ? null : redactUrlUserInfo(url));
    // Raw values decide: two URLs that differ only in the user name redact to the same text.
    const state: SubmoduleSyncRow["state"] = !isActive ? "inactive" : urlModules !== null && isRelativeUrl(urlModules) ? "relative" : urlModules === urlSettings && (remote === null || remote.url === urlModules) ? "same" : "change";
    raw.set(p.row.path, { settings: urlSettings, remote: remote?.url ?? null });
    rows.push({ path: p.row.path, urlModules: shown(urlModules), urlSettings: shown(urlSettings), remote: remote === null ? null : { name: remote.name, url: shown(remote.url) }, state });
  }
  return { rows, raw, read, digest: top.digest };
}

registerWorkbenchAction<"submodule-sync", SyncBound>("submodule-sync", {
  started: () => "submodule-sync",
  observeBefore: false,
  async observe(ctx, p, common): Promise<Observation<SyncBound>> {
    return caught(async () => {
      if (setsGitdir(common.listing.entries)) refuse("gitdir-config");
      const { rows, raw, read, digest } = await syncRows(ctx, common.head, p.path);
      if (p.path !== null && !rows.some((r) => r.path === p.path)) throw new End({ code: "UNKNOWN_TARGET" });
      return { bound: { rows, raw: sha256([...raw]), gitmodules: digest, programs: programDigest(read.programs) }, plan: { rows, programs: read.programs.map((e) => e.program) } };
    });
  },
  async run(r, p, bound) {
    const { ctx, q } = r;
    const base = { action: "submodule-sync" as const };
    const ends: StepEnd[] = [];
    let declined = false;
    let abort: Ended | null = null;
    let before: Awaited<ReturnType<typeof syncRows>> | null = null;
    if (bound.programs !== programDigest([])) {
      const read = await caught(() => syncRows(ctx, r.common.head, p.path));
      const answer = ended(read) ? read : await confirmPrograms(ctx.runner, ctx.workspace, ctx.installation, read.read, "submodule-sync");
      if (typeof answer !== "string") abort = answer;
      else declined = answer === "declined";
      if (!ended(read)) before = read;
    }
    if (!declined && abort === null) {
      await ctx.submoduleManageCheckpoint?.(1);
      const again = await caught(() => syncRows(ctx, r.common.head, p.path));
      if (ended(again)) abort = again;
      else if (!Bun.deepEquals(again.rows, bound.rows, true) || sha256([...again.raw]) !== bound.raw || again.digest !== bound.gitmodules || programDigest(again.read.programs) !== bound.programs) abort = { code: "STALE_SELECTION" };
      else {
        before = again;
        ends.push(await r.step(submoduleSyncArgs(p.path), "integrate", { counters: { step: 1, stepCount: 1 } }));
      }
    }
    // Contract §5: the outcome takes `no-effects` only in `reconciling`, so every end passes `reconcile` first.
    const settled = await r.reconcile(ends);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, base);
    if (abort !== null) return r.finish(noEffects(abort), { ...base, changes: [] });
    const after = await caught(() => syncRows({ ...q }, r.common.head, p.path, q.signal));
    if (ended(after)) return r.unknown("stop" in after ? after : { code: "code" in after ? after.code : "GIT_FAILED" }, base);
    const changes = [];
    for (const row of bound.rows) {
      const was = before!.raw.get(row.path);
      const now = after.raw.get(row.path);
      const shownNow = after.rows.find((a) => a.path === row.path);
      if (was === undefined || now === undefined || shownNow === undefined) continue;
      if (now.settings !== was.settings) changes.push({ path: row.path, where: "settings" as const, old: row.urlSettings, new: shownNow.urlSettings });
      if (row.remote !== null && shownNow.remote !== null && now.remote !== was.remote) changes.push({ path: row.path, where: "remote" as const, remote: shownNow.remote.name, old: row.remote.url, new: shownNow.remote.url });
    }
    if (declined) return r.finish({ type: "no-effects", observed: "canceled" }, { ...base, changes });
    const end = ends[0]!;
    const done = end.exit?.exitCode === 0;
    conclude(r, { done, intended: true, changed: changes.length > 0, canceled: settled.canceled, failed: done ? null : end }, { ...base, changes });
  },
});

// ---- submodule-add (plan.md D3, research.md R1 and R2) ----

interface AddBound {
  gitmodules: string | null;
  digest: string | null;
  stored: string;
}

// The parts of `path` that Remove leftovers never deletes (spec FR-019).
async function keptOf(ctx: ObserveContext, path: string) {
  const pathBytes = bytesOf(path);
  const index = await indexOf(ctx);
  const { modules, digest } = await gitmodulesOf(ctx);
  const config = (await localConfig(ctx)).filter((e) => e.scope === "local");
  // `git submodule add --name` gives the section of this path another name.
  const settings = sectionOf(config, moduleOf(modules, pathBytes)?.name ?? path);
  return { digest, settings, parts: { modulesSection: modules.nameOf.has(latin1(pathBytes)), indexEntry: gitlinkOf(index, pathBytes) !== null, settingsSection: settings.length > 0 } };
}

registerWorkbenchAction<"submodule-add", AddBound>("submodule-add", {
  // Spec FR-011 to FR-013: the input rules come before any Git process.
  precheck(p, w) {
    const url = urlReason(p.url);
    if (url !== null) return { refused: "UNSUPPORTED_SUBMODULE", result: { reason: url } };
    const path = pathReason(p.path, w.wsl !== undefined);
    if (path !== null) return { refused: "UNSUPPORTED_SUBMODULE", result: path };
    if (p.branch !== null && p.branch.startsWith("-")) return { refused: "UNSUPPORTED_SUBMODULE", result: { reason: "branch" } };
    return null;
  },
  started: () => "submodule-add",
  observeBefore: false,
  async observe(ctx, p, common): Promise<Observation<AddBound>> {
    return caught(async () => {
      const forms = pathForms(ctx.workspace, ctx.installation);
      const pathBytes = bytesOf(p.path);
      const components = componentsOf(pathBytes) ?? refuse("path");
      // git-check-ref-format(1): a valid name exits 0. `--branch` prints the name it checked, so an expanded `@{-N}` differs.
      if (p.branch !== null) {
        const r = await git(ctx, branchNameCheckArgs(p.branch));
        if (r.code !== 0 || latin1(r.out) !== `${latin1(bytesOf(p.branch))}\n`) refuse("branch");
      }
      const records = await recordsOf(ctx, p.path);
      if (gitmodulesChanged(records.gitmodules)) refuse("gitmodules-changed");
      const index = await indexOf(ctx);
      const prefix = Buffer.concat([pathBytes, Uint8Array.of(0x2f)]);
      if (index.some((e) => samePath(e.path, pathBytes) || Buffer.from(e.path).subarray(0, prefix.length).equals(prefix))) refuse("tracked");
      const outer = index.find((e) => e.mode === "160000" && pathBytes.length > e.path.length && pathBytes[e.path.length] === 0x2f && samePath(pathBytes.subarray(0, e.path.length), e.path));
      if (outer !== undefined) refuse("inside-submodule", { path: displayPath(outer.path) });
      // git-check-ignore(1) "EXIT STATUS": 0 ignored, 1 not ignored.
      const ignored = await git(ctx, hintIgnoreArgs(), { input: Buffer.concat([pathBytes, Uint8Array.of(NUL)]) });
      if (ignored.code === 0) refuse("ignored");
      if (ignored.code !== 1) throw new End({ code: "GIT_FAILED" });
      const fact = await factOf(ctx, components);
      if (fact.kind === "link") refuse("path-link");
      // Spec edge case "existing folder": Git refuses an existing folder that holds no repository, so the review refuses any existing path.
      if (fact.kind !== "absent") refuse("folder-exists", { path: p.path });
      // Git names the submodule after its path when `--name` is absent (git-submodule(1) "add").
      const stored = await storedOf(ctx, forms, p.path);
      if (stored.exists) refuse("kept-git-folder", { folder: stored.path });
      const { modules, digest } = await gitmodulesOf(ctx);
      if (modules.byName.has(latin1(pathBytes))) refuse("name-taken", { name: p.path });
      if (setsGitdir(common.listing.entries)) refuse("gitdir-config");
      return {
        bound: { gitmodules: records.gitmodules, digest, stored: stored.path },
        plan: { path: p.path, relativeUrl: isRelativeUrl(p.url), storedRepository: stored.path, recordedAbsent: ["folder", "stored-repository"] },
      };
    });
  },
  async run(r, p, bound) {
    const forms = pathForms(r.ctx.workspace, r.ctx.installation);
    const end = await r.step(submoduleAddArgs(p.url, p.path, p.branch), "update", { network: p.path });
    const settled = await r.reconcile([end]);
    const base = { action: "submodule-add" as const };
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, base);
    const fresh = await caught(async () => {
      const q = r.q;
      const pathBytes = bytesOf(p.path);
      const worktree = forms.join(forms.root, ...componentsOf(pathBytes)!);
      const entries = await folderEntries(forms.native(worktree));
      const { parts: kept } = await keptOf(q, p.path);
      const parts = {
        storedRepository: (await folderEntries(forms.native(bound.stored))) !== "absent",
        folder: entries !== "absent" && entries > 0,
        ...kept,
      };
      // Spec FR-017: the 001 FR-053 notice names nested submodules of the new submodule.
      const inner = parts.indexEntry && parts.folder ? parseIndexListing(await gitOk(q, submoduleIndexArgs({ worktree }), { listing: true }), q.workspace.objectFormat) : [];
      if (inner === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
      const nested = inner.some((e) => e.mode === "160000");
      return { parts, nested };
    });
    if (ended(fresh)) return r.unknown("stop" in fresh ? fresh : { code: "code" in fresh ? fresh.code : "GIT_FAILED" }, base);
    const added = end.exit?.exitCode === 0 && fresh.parts.modulesSection && fresh.parts.indexEntry && fresh.parts.settingsSection;
    // The run repeats the review reads, so both folders were absent right before the Git step. Without a started step, a folder at the path is not from this add.
    const state = added || end.exit === null ? null : await caught(async () => {
      const now = await leftoversOf(r.q, p.path, forms, bound.stored);
      await onlyFromAdd(r.q, now, p.branch);
      return now;
    });
    // A state that the reads cannot hold in full, or that holds a foreign name, gives no record, so the action does not exist.
    const leftovers = state !== null && !ended(state) && state.trees.length > 0;
    if (leftovers) r.keep(state satisfies Leftovers);
    const result = { ...base, added, ...(leftovers ? { leftovers: true as const } : {}), parts: fresh.parts, nested: fresh.nested, ...(end.exit === null ? {} : { exitCode: end.exit.exitCode }), ...(settled.canceled ? { canceled: true } : {}) };
    conclude(r, { done: added, intended: true, changed: Object.values(fresh.parts).some(Boolean), canceled: settled.canceled, failed: added ? null : end }, result);
  },
});

// ---- submodule-leftovers (plan.md D7, contract Δ6, research.md R8) ----

type LeftoverKind = "folder" | "stored-repository";
type LeftoverRoot = "worktreeRoot" | "gitDirectory";

// One folder of a failed add. `names` are the components below `root`.
interface LeftoverPart {
  kind: LeftoverKind;
  // The path that the confirmation shows. For a stored repository, it is the path that Git names.
  shown: string;
  root: LeftoverRoot;
  names: string[];
}
interface LeftoverTree extends LeftoverPart {
  identity: PhysicalIdentity;
  // An entry above the digest limit carries its identity and its change time in place of the digest.
  entries: (DeleteOrder["entries"][number] & { identity?: PhysicalIdentity; ctimeNs?: string })[];
  // Deepest first. The last one is the folder itself.
  folders: string[][];
}
// The full state that a failed add left. The add keeps it with its review token. Only this exact state qualifies (spec FR-019).
interface Leftovers {
  path: string;
  stored: string;
  records: Awaited<ReturnType<typeof recordsOf>>;
  kept: Awaited<ReturnType<typeof keptOf>>;
  trees: LeftoverTree[];
}

const nativeOf = (ctx: WorkbenchContext, root: LeftoverRoot) => (names: readonly string[]) => NATIVE.path.join(ctx.workspace[root], ...names);

// Every fact that the record of `path` compares. A stored repository outside `modules` of the Git folder gives no tree.
async function leftoversOf(ctx: WorkbenchContext, path: string, forms: PathForms, stored: string): Promise<Leftovers> {
  const components = componentsOf(bytesOf(path))!;
  const candidates: LeftoverPart[] = [{ kind: "folder", shown: path, root: "worktreeRoot", names: components }];
  const names = ["modules", ...components];
  const native = forms.native(stored);
  if (native !== null && NATIVE.path.normalize(native) === nativeOf(ctx, "gitDirectory")(names)) candidates.push({ kind: "stored-repository", shown: stored, root: "gitDirectory", names });
  const trees: LeftoverTree[] = [];
  for (const c of candidates) {
    const tree = await treeOf(ctx, c);
    if (tree !== null) trees.push(tree);
  }
  if (trees.reduce((n, t) => n + t.entries.length, 0) > MULTI_FILE_ACTION_FILES) throw noLeftovers();
  return { path, stored, records: await recordsOf(ctx, path), kept: await keptOf(ctx, path), trees };
}

// Every name in the folder must come from the commit that the add checks out. Another name can be work of the user, also an ignored file or an empty folder.
// The commit also names the files of a checkout that stopped before Git wrote the index. No commit: no name qualifies.
async function onlyFromAdd(ctx: WorkbenchContext, now: Leftovers, branch: string | null): Promise<void> {
  const tree = now.trees.find((t) => t.kind === "folder");
  if (tree === undefined) return;
  const below = (names: string[]) => names.slice(tree.names.length).join("/");
  // Git writes `.git` as a file. A `.git` folder is not from the add.
  const files = tree.entries.filter((e) => !(e.expected.kind === "file" && below(e.names) === ".git")).map((e) => below(e.names));
  const folders = tree.folders.slice(0, -1).map(below);
  if (files.length + folders.length === 0) return;
  const { objectFormat } = ctx.workspace;
  const at = { gitDir: now.stored };
  const commit = await git(ctx, branch === null ? submoduleHeadOidArgs(at) : submoduleAddTargetArgs(at, branch));
  const oid = latin1(commit.out).replace(/\n$/, "");
  if (commit.code !== 0 || !isObjectId(oid, objectFormat)) throw noLeftovers();
  const known = treeRecords(await gitOk(ctx, submoduleTreeArgs(at, oid, objectFormat), { listing: true }), objectFormat);
  if (known === null) throw new End({ code: "MALFORMED_GIT_OUTPUT" });
  const parents = new Set<string>();
  for (const path of known.keys()) for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) parents.add(path.slice(0, i));
  const key = (path: string) => latin1(bytesOf(path));
  if (!files.every((f) => known.get(key(f)) === "blob") || !folders.every((f) => parents.has(key(f)) || known.get(key(f)) === "commit")) throw noLeftovers();
}

// A state that no record can hold. After the add, it also shows a change.
const noLeftovers = () => new End({ refused: "STALE_SELECTION" });

// Every file, link, and folder below one leftover folder. The shell classifies each name, so no step follows a link. Null: the folder is absent.
async function treeOf(ctx: WorkbenchContext, part: LeftoverPart): Promise<LeftoverTree | null> {
  const native = nativeOf(ctx, part.root);
  const facts = async (paths: string[][], digest: boolean) => {
    const read = await factsOf(ctx, paths, digest, part.root);
    if (!("value" in read)) throw new End(read);
    if (read.value.some((f) => f.kind === "error")) throw new End(unavailable("unreadable"));
    return read.value;
  };
  const top = (await facts([part.names], false))[0]!;
  if (top.kind === "absent") return null;
  if (top.kind !== "directory") throw noLeftovers();
  const identities = async (paths: string[][]) => {
    const read = await identitiesOf(ctx, paths.map(native));
    if (!("value" in read)) throw new End(read);
    return read.value.map((id) => {
      if (id === "absent") throw noLeftovers();
      return id;
    });
  };
  const identity = (await identities([part.names]))[0]!;
  const entries: LeftoverTree["entries"] = [];
  const folders: string[][] = [part.names];
  for (let level = [part.names], total = 0; level.length > 0; ) {
    const children: string[][] = [];
    for (const folder of level) {
      let names: string[];
      try {
        names = await readdir(native(folder));
      } catch {
        throw new End(unavailable("unreadable"));
      }
      if ((total += names.length) > MULTI_FILE_ACTION_FILES) throw noLeftovers();
      if (!names.every((n) => n.length <= FILE_FACT_COMPONENT_UNITS && n.isWellFormed() && NATIVE.isComponent(n))) throw noLeftovers();
      children.push(...names.sort().map((n) => [...folder, n]));
    }
    level = [];
    for (const [i, fact] of (children.length === 0 ? [] : await facts(children, true)).entries()) {
      const names = children[i]!;
      if (fact.kind === "directory") {
        folders.push(names);
        level.push(names);
        continue;
      }
      const expected = expectedOf(fact, names.length);
      if (typeof expected === "string") throw noLeftovers();
      if (ctx.workspace.wsl === undefined && isWindows && native(names).length >= MAX_PATH) throw noLeftovers();
      entries.push({ names, expected });
    }
  }
  const large = entries.filter((e) => e.expected.kind === "file" && e.expected.digest === undefined);
  for (let i = 0; i < large.length; i += IDENTITY_PATHS) {
    const batch = large.slice(i, i + IDENTITY_PATHS);
    for (const [at, id] of (await identities(batch.map((e) => e.names))).entries()) batch[at]!.identity = id;
    // A program can restore the write time after an edit. The change time still shows the edit, also through the WSL share.
    for (const e of batch) {
      try {
        e.ctimeNs = String((await lstat(native(e.names), { bigint: true })).ctimeNs);
      } catch {
        throw new End(unavailable("unreadable"));
      }
    }
  }
  return { ...part, identity, entries, folders: folders.reverse() };
}

registerWorkbenchAction<"submodule-leftovers", Leftovers>("submodule-leftovers", {
  started: () => "submodule-leftovers",
  observeBefore: false,
  async observe(ctx, p): Promise<Observation<Leftovers>> {
    return caught(async () => {
      // Only a failed add keeps a record, and only for the folders that were absent right before its Git step.
      const record = ctx.kept(p.addReviewToken) as Leftovers | undefined;
      if (record === undefined) throw new End({ refused: "UNKNOWN_TARGET" });
      const now = await leftoversOf(ctx, record.path, pathForms(ctx.workspace, ctx.installation), record.stored);
      if (!Bun.deepEquals(now, record, true)) throw new End({ refused: "STALE_SELECTION" });
      return { bound: now, plan: { folders: now.trees.map((t) => ({ kind: t.kind, path: t.shown, fileCount: t.entries.length })), wsl: ctx.workspace.wsl !== undefined } };
    });
  },
  async run(r, _p, bound) {
    const { ctx, q } = r;
    const base = { action: "submodule-leftovers" as const };
    const fileCount = bound.trees.reduce((n, t) => n + t.entries.length, 0);
    const ends: StepEnd[] = [];
    let sent = 0;
    let failed: ErrorCode | null = null;
    const replies = new Map<LeftoverTree, Awaited<ReturnType<typeof sendDelete>>["replies"]>();
    for (const tree of bound.trees) {
      if (ctx.signal.aborted) break;
      const native = nativeOf(ctx, tree.root);
      const now = await identitiesOf(ctx, [native(tree.names)]);
      if (!("value" in now) || now.value[0] === "absent" || !sameIdentity(now.value[0]!, tree.identity)) {
        failed = "STALE_SELECTION";
        break;
      }
      const done = await sendDelete(r, {
        mode: ctx.workspace.wsl === undefined ? "recycle" : "permanent",
        entries: tree.entries,
        folders: tree.folders,
        native,
        tree: { root: tree.root === "worktreeRoot" ? "worktree" : "gitDirectory", path: native(tree.names), identity: tree.identity },
        sent,
        fileCount,
      });
      sent += tree.entries.length;
      replies.set(tree, done.replies);
      ends.push(...done.ends);
      failed ??= done.refused ?? (done.deadline ? "DEADLINE" : done.replies.some((e) => e?.result === "stale" || e?.result === "not-regular") ? "STALE_SELECTION" : null);
      if (failed !== null) break;
    }
    const settled = await r.reconcile(ends);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, base);
    const fresh = await caught(async () => {
      const folders = [];
      const counts = new Map<ReturnType<typeof fileOutcome>["outcome"], number>();
      let changed = false;
      for (const tree of bound.trees) {
        const paths = [tree.names, ...tree.entries.map((e) => e.names), ...tree.folders];
        const facts = await factsOf(q, paths, false, tree.root);
        if (!("value" in facts)) throw new End(facts);
        // An `error` fact cannot tell present from absent.
        if (facts.value.some((f) => f.kind === "error")) throw new End({ code: "GIT_FAILED" });
        changed ||= facts.value.some((f) => f.kind === "absent");
        folders.push({ kind: tree.kind, path: tree.shown, removed: facts.value[0]!.kind === "absent" });
        tree.entries.forEach((_, i) => {
          const { outcome } = fileOutcome("", replies.get(tree)?.[i] ?? null, facts.value[i + 1]!.kind !== "absent");
          counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
        });
      }
      return { folders, changed, files: [...counts].map(([outcome, count]) => ({ outcome, count })), parts: (await keptOf(q, bound.path)).parts };
    });
    if (ended(fresh)) return r.unknown("stop" in fresh ? fresh : { code: "code" in fresh ? fresh.code : "GIT_FAILED" }, base);
    const result = { ...base, folders: fresh.folders, files: fresh.files, parts: fresh.parts };
    if (fresh.folders.every((f) => f.removed)) return r.finish({ type: "intended-effects-confirmed" }, result);
    if (fresh.changed) return r.finish({ type: "failed-with-effects" }, result);
    if (settled.canceled) return r.finish({ type: "no-effects", observed: "canceled" }, result);
    r.finish({ type: "no-effects", observed: "failed", code: failed ?? "GIT_FAILED" }, result);
  },
});
