// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 002 plan.md P3, P5, D2, D3, and D5. Contract Δ3 `openHistory`, `loadHistory`, `readHistoryRows`, `searchHistory`, and `closeHistory`, Δ5 bounds, Δ8 freshness.
// Data-model §1 history view, §2 captured ref set, §5 history row, §6 message search. One view per service session.

import type { RefEntry, ServiceRequest } from "../contracts/envelope";
import type { ErrorCode, HistoryChangedReason, HistoryOutputLimitReason, UnsupportedFilterTextReason } from "../contracts/errors";
import { filterText } from "../contracts/filter-text";
import {
  FILTER_TEXT_BYTES,
  HISTORY_FILTER_PATH_BYTES,
  HISTORY_FIND_DEADLINE_MS,
  HISTORY_FIND_PAGE_ROWS,
  HISTORY_FIND_PAGE_ROWS_MAX,
  HISTORY_REVISION_DEADLINE_MS,
  HISTORY_REVISION_OUTPUT_BYTES,
  HISTORY_COMMIT_OBJECT_BYTES,
  HISTORY_LOAD_MARGIN,
  HISTORY_PAGE_BYTES,
  HISTORY_PROCESS_DEADLINE_MS,
  HISTORY_PROGRESS_EVENTS_PER_SECOND,
  HISTORY_TEXT_DEADLINE_MS,
  REF_LISTING_BYTES,
  REF_LISTING_RECORDS,
  SHALLOW_METADATA_BYTES,
} from "../contracts/limits";
import { MATCHING_PROBE_RUNS } from "../contracts/matching-probe";
import { DATE_PROBE_COMMITS, DATE_PROBE_RUNS, DATE_PROBE_STREAM, DATE_PROBE_TIP, HEADER_PROBE_COMMITS, HEADER_PROBE_RUNS, HEADER_PROBE_STREAM, HEADER_PROBE_TIP, probeMatches, type NavProbeRun } from "../contracts/nav-probes";
import { NATIVE } from "../contracts/native-path";
import { buildRemedyCommand } from "../contracts/remedy-command";
import { isWindows } from "../contracts/native-path";
import { windowsPathspecRefusal } from "../contracts/pathspec-name";
import { repoPathRefusal } from "../contracts/repo-path";
import { batchCommandArgs, historyLoadArgs, historyRefsArgs, historySearchArgs, isObjectId, replaceRefsArgs, peelCommitArgs, resolveRevisionArgs, topologyPathArgs, type ObjectFormat, type SearchFields } from "./commands";
import { createCollector, exitKind, firstEnd, isChannelPath, isDeadlineStop, RunnerRefusal, type Collector, type GitExit, type GitRunner } from "./git-runner";
import { captureHead, checkFailedRead, CLOSED, commitTextOf, DAMAGED_STORE_REMEDY, isStop, readShallow, readStep, sharedListing, small, subjectTextOf, type HistoryReaderOptions, type Shallow, type Stop } from "./history";
import { HistoryLayout } from "./history-layout";
import { HEADER_BYTES, readHeaders, type CommitObject } from "./history-parser";
import { MATCHING_REMEDY, matchStream, probeFields, probeMatching, SearchMerge, type ProbeRun } from "./history-search";
import { HistoryTopology, type TopologyFailure } from "./history-topology";
import type { DiagnosticCause } from "./log";
import type { OperationRegistry } from "./operations";
import { contextOf, encodedBytes, latin1, readBounded, runRead } from "./read-steps";
import { parseHistoryRefs, type BisectLabel } from "./refs-parser";
import type { Workspace } from "./registration";
import type { Head, ReadInstallation } from "./snapshot";
import { hasPromisor, OBJECT_MISSING_REMEDY } from "./status";
import type { Trust, TrustListing } from "./trust";
import { onlyReachedArgs } from "./workbench-commands";

type Request<K extends ServiceRequest["operation"]> = Extract<ServiceRequest, { operation: K }>;
type ProcessTarget = { operationId: string; signal: AbortSignal; workspace: Workspace };
export type OpenTarget = ProcessTarget & { installation: ReadInstallation; generation: number };

// The outcome forms that `session.ts` turns into registry events. `closed`: a load that a Job close ended (001 contract §6 "Process replies").
export type ViewOutcome = { result: "succeeded" | "limited" | "failed"; code?: ErrorCode; value?: unknown; closed?: true } | { result: "canceled"; value?: unknown } | { result: "deadline"; value?: unknown };

type ViewReason = HistoryChangedReason | HistoryOutputLimitReason | "object-missing" | "REF_LISTING_RECORDS" | "REF_LISTING_BYTES";
type Remedy = { text: string; command: string | null };
type Stale = { code: ErrorCode; reason?: ViewReason; remedy?: Remedy };
type Label = { kind: RefEntry["kind"] | BisectLabel["kind"]; name: string; invalidUtf8: boolean };
// Data-model §2 `fingerprint`: the SHA-256 of each file or `absent`, and the SHA-256 of the `refs/replace/` records.
type Fingerprint = { shallow: string; grafts: string; replace: string };

export interface HistoryViewsOptions {
  runner: GitRunner;
  trust: Trust;
  listingTuple: HistoryReaderOptions["listingTuple"];
  markUnavailable(repositoryId: string): void;
  registry: OperationRegistry;
  // Contract Δ5 `HISTORY_VIEW_COMMITS`. Only tests set a lower value.
  viewCommits: number;
  // Contract Δ3 "Matching probe": the probe commits that each run must list. Only tests set other sets.
  probeRuns?: readonly ProbeRun[];
  // Feature 019 plan.md D6 and D7: the header and date probe runs. Only tests set other runs.
  headerRuns?: readonly NavProbeRun[];
  dateRuns?: readonly NavProbeRun[];
  reject(requestId: string, code: ErrorCode): void;
  // Feature 005 contract Δ8: called once when a view ends, so the retained commit listing of that view goes.
  onRelease?: (viewId: string) => void;
}

// Data-model §6: the one search of a view. Its `operationId` is the `searchId` (contract Δ2).
interface Search {
  operationId: string;
  merge: SearchMerge;
  running: boolean;
  // Settles when the operation ends.
  done: Promise<void>;
  // Merges the rows that the view serves into the match order.
  update(): void;
  // The session log cause of the operation (contract §7).
  cause?: DiagnosticCause;
}

interface View {
  viewId: string;
  workspace: Workspace;
  installation: ReadInstallation;
  scope: "all" | "current" | "selected";
  // Feature 019 contract Δ1.
  firstParent: boolean;
  // Feature 019 plan.md D7: the date probe answer of this view.
  dateProbe: "pass" | "mismatch" | null;
  generation: number;
  head: Head;
  labels: Map<string, Label[]>;
  starts: string[];
  paths: { shallow: string; grafts: string };
  fingerprint: Fingerprint;
  shallow: Shallow;
  listing: TrustListing;
  topology: HistoryTopology;
  // Feature 015 plan.md D9 step 3: W and the other starts of the capture, until the reads of step 2 set the topology filter.
  stash: { oid: string; others: string[] } | null;
  layout: HistoryLayout;
  // The rows that the view serves. They passed the fingerprint check of their load (contract Δ3 `loadHistory`).
  rows: number;
  complete: boolean;
  limit: HistoryOutputLimitReason | null;
  stale: Stale | null;
  load: string | null;
  text: string | null;
  search: Search | null;
  // Feature 019 contract Δ5: the running `findHistoryRow`. A newer one cancels it.
  find: string | null;
  operations: Set<string>;
  waiters: Set<() => void>;
  released: boolean;
}

// Feature 019 contract Δ1: the namespaces of a `selected` item, by record kind (refs-parser.ts KINDS).
const REF_PREFIX = { branch: "refs/heads/", remote: "refs/remotes/", tag: "refs/tags/" } as const;
const LF = 0x0a;
const NUL = 0x00;
const ABSENT = "absent";
// Contract Δ3 `loadHistory`: the read-ahead below the last needed row.
const MARGIN = 2 * HISTORY_LOAD_MARGIN;
const PROGRESS_MS = 1000 / HISTORY_PROGRESS_EVENTS_PER_SECOND;
const HEX: Record<ObjectFormat, RegExp> = { sha1: /^[0-9a-f]{40}$/, sha256: /^[0-9a-f]{64}$/ };
// gitdoc git-cat-file "BATCH OUTPUT": `<oid> SP <type> SP <size>`, or `<oid> SP missing`.
const FOUND = /^([0-9a-f]+) commit (0|[1-9][0-9]*)$/;
const MISSING = /^([0-9a-f]+) missing$/;
const DEADLINE_TEXT = "Git did not finish this history read before its deadline. A commit-graph file makes the read faster. Run this command in a terminal to write one, then load the history again.";

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const failed = (code: ErrorCode, value: object = {}): ViewOutcome => ({ result: "failed", code, value });
// Contract Δ8 condition 4. A probe step only gives a diagnostic `OUTPUT_LIMIT`.
const STALE_PROBE_CODES: ReadonlySet<ErrorCode> = new Set<ErrorCode>(["MALFORMED_GIT_OUTPUT", "GIT_FAILED", "OUTPUT_LIMIT"]);
// Contract Δ3: Git gets the start points on stdin, one per line.
const startInput = (starts: readonly string[]) => (starts.length === 0 ? {} : { input: new TextEncoder().encode(starts.map((oid) => `${oid}\n`).join("")) });
// Feature 014 data-model §1, the service layer: the `RepoPath` form and the bytes of each path, then the repeats and the total bytes.
// Contract Δ3 "Path names": on a native Windows route, a path that Git for Windows reads as path syntax gives `path` too.
function pathRefusal(paths: readonly string[], nativeWindows: boolean): UnsupportedFilterTextReason | null {
  let total = 0;
  for (const path of paths) {
    const refused = repoPathRefusal(path);
    if (refused !== null) return refused;
    if (nativeWindows && windowsPathspecRefusal(path)) return "path";
    total += new TextEncoder().encode(path).length;
  }
  if (new Set(paths).size !== paths.length) return "path-repeat";
  return total > HISTORY_FILTER_PATH_BYTES ? "length" : null;
}

// Contract Δ3 capture step 2: the records of `historyRefsArgs` or `replaceRefsArgs`. A limited collector stops the process.
async function readRecords(runner: GitRunner, t: ProcessTarget, args: string[]): Promise<NonNullable<ReturnType<typeof parseHistoryRefs>> | Stop | { limit: "REF_LISTING_RECORDS" | "REF_LISTING_BYTES" }> {
  const out = createCollector({ maxBytes: REF_LISTING_BYTES, maxRecords: REF_LISTING_RECORDS, separator: LF });
  const exit = await readStep(runner, t, args, out);
  if (isStop(exit)) return exit;
  const bytes = out.take();
  // Contract §5: the first reached bound wins, also over a later Git failure. The kept bytes hold every record that the record bound let pass (`refs.ts`).
  if (out.limited) return { limit: bytes.filter((byte) => byte === LF).length >= REF_LISTING_RECORDS ? "REF_LISTING_RECORDS" : "REF_LISTING_BYTES" };
  if (exit.exitCode !== 0) return { failed: "GIT_FAILED" };
  return parseHistoryRefs(bytes, t.workspace.objectFormat) ?? { failed: "MALFORMED_GIT_OUTPUT" };
}

// Contract Δ3 capture step 3: two LF-ended paths, relative to the worktree root, where Git ran.
export async function topologyPaths(runner: GitRunner, t: ProcessTarget): Promise<{ shallow: string; grafts: string } | Stop> {
  const out = small();
  const exit = await readStep(runner, t, topologyPathArgs(), out);
  if (isStop(exit)) return exit;
  if (exit.exitCode !== 0) return { failed: "GIT_FAILED" };
  let text = "";
  try {
    if (!out.limited) text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(out.take());
  } catch {
    return { failed: "MALFORMED_GIT_OUTPUT" };
  }
  const lines = text.split("\n");
  if (lines.length !== 3 || lines[2] !== "" || lines.slice(0, 2).some((l) => l === "")) return { failed: "MALFORMED_GIT_OUTPUT" };
  const [shallow, grafts] = lines.slice(0, 2).map((line) => NATIVE.path.resolve(t.workspace.worktreeRoot, line)) as [string, string];
  if (!isChannelPath(shallow) || !isChannelPath(grafts)) return { failed: "MALFORMED_GIT_OUTPUT" };
  return { shallow, grafts };
}

// The file part of the topology fingerprint. Both files use the 4 MiB bound (contract Δ3 capture step 3).
async function fileFingerprint(paths: { shallow: string; grafts: string }, objectFormat: ObjectFormat): Promise<{ shallow: Shallow; grafts: string } | Stop> {
  const [shallow, grafts] = await Promise.all([readShallow(paths.shallow, objectFormat), readBounded(paths.grafts, SHALLOW_METADATA_BYTES)]);
  if (isStop(shallow)) return shallow;
  // shortcut: the contract gives no view reason for a topology file above 4 MiB, so the refusal is OUTPUT_LIMIT without a reason. Add a reason when the contract names one.
  if (shallow.kind === "over" || grafts === "over") return { failed: "OUTPUT_LIMIT" };
  if (grafts === "unavailable") return { failed: "REPOSITORY_UNAVAILABLE" };
  return { shallow, grafts: grafts === "absent" ? ABSENT : sha256(grafts) };
}

const shallowDigest = (shallow: Shallow) => (shallow.kind === "file" ? shallow.fingerprint : ABSENT);

// Feature 015 plan.md D9 step 8: a reach read that exited nonzero.
const EXITED = { exited: true } as const;
type ReadEnd = Stop | typeof EXITED;

// Feature 015 plan.md D9 step 2: parents 2 and 3 of W that no start in `others`, parent 1 of W, or the other candidate parent reaches.
// `others`: the commits of every ref but `refs/stash`, and HEAD.
async function hiddenParents(runner: GitRunner, t: ProcessTarget, stash: { oid: string; others: readonly string[] }): Promise<string[] | ReadEnd> {
  const tail = stash.others.map((s) => `^${s}\n`).join("");
  const reads = await Promise.all(
    [2, 3].map(async (k): Promise<string | null | ReadEnd> => {
      const reached = small();
      // `--ignore-missing` drops each `W^k` and `^W^j` that does not resolve.
      const input = new TextEncoder().encode(`${stash.oid}^${k}\n^${stash.oid}^1\n^${stash.oid}^${k === 2 ? 3 : 2}\n${tail}`);
      // A read step that throws is a failed read, as at the replace check. Both reads end before the result.
      const step = await readStep(runner, t, onlyReachedArgs(), reached, input).catch((): Stop => ({ failed: "GIT_FAILED" }));
      if (isStop(step)) return step;
      if (step.exitCode !== 0) return EXITED;
      const answer = reached.limited ? null : latin1(reached.take());
      if (answer === "") return null;
      // `W^k` is the only positive start, so `--topo-order -n 1` prints parent k unless another start reaches it.
      const oid = answer?.endsWith("\n") ? answer.slice(0, -1) : null;
      return oid !== null && isObjectId(oid, t.workspace.objectFormat) ? oid : { failed: "MALFORMED_GIT_OUTPUT" };
    }),
  );
  const end = firstEnd(reads.map((r) => (typeof r === "object" && r !== null ? r : null)), isDeadlineStop, (r) => r === CLOSED);
  return end ?? reads.filter((r): r is string => typeof r === "string");
}

// A streamed `cat-file --batch-command -Z` answer with one `contents <oid>` command per OID (gitdoc git-cat-file "-Z").
// Content above HISTORY_COMMIT_OBJECT_BYTES is counted but not kept. A malformed answer stops the process through `limited`.
export const objectStream = (oids: readonly string[], objectFormat: ObjectFormat) => decodedStream(oids, objectFormat, commitTextOf);

// `decode` gives the answer of one commit, or null for a malformed one.
// Feature 019 contract Δ5: the `decode` of a find gives true for a match. A full block of HISTORY_FIND_PAGE_ROWS answers with a match ends the read, so no later commit can fail it.
function decodedStream<T>(oids: readonly string[], objectFormat: ObjectFormat, decode: (object: Pick<CommitObject, "content" | "encoding">) => T | null) {
  const answers: (T | "large" | "missing")[] = [];
  let broken = false;
  let enough = false;
  let header: number[] = [];
  let size = -1;
  let filled = 0;
  let content: Uint8Array | null = null;
  let bytes = 0;
  const fail = () => {
    broken = true;
  };
  const add = (answer: T | "large" | "missing") => {
    answers.push(answer);
    enough = answers.length < oids.length && answers.length % HISTORY_FIND_PAGE_ROWS === 0 && (answers as unknown[]).includes(true);
  };
  const onHeader = () => {
    const text = Buffer.from(header).toString("latin1");
    header = [];
    const oid = oids[answers.length];
    const missing = MISSING.exec(text);
    if (missing !== null) {
      if (missing[1] !== oid) return fail();
      add("missing");
      return;
    }
    const found = FOUND.exec(text);
    if (found === null || found[1] !== oid) return fail();
    size = Number(found[2]);
    filled = 0;
    content = size <= HISTORY_COMMIT_OBJECT_BYTES ? new Uint8Array(size) : null;
  };
  const onContent = () => {
    if (content === null) add("large");
    else {
      const headers = readHeaders(content, HEX[objectFormat]);
      const answer = headers === null ? null : decode({ content, encoding: headers.encoding });
      if (answer === null) return fail();
      add(answer);
    }
    size = -1;
    content = null;
  };
  return {
    push(chunk: Uint8Array): void {
      bytes += chunk.length;
      for (let at = 0; at < chunk.length && !broken && !enough; ) {
        if (answers.length === oids.length) return fail();
        if (size < 0) {
          const nul = chunk.indexOf(NUL, at);
          const end = nul === -1 ? chunk.length : nul;
          for (let i = at; i < end; i++) header.push(chunk[i]!);
          if (header.length > HEADER_BYTES) return fail();
          at = end;
          if (nul !== -1) {
            at++;
            onHeader();
          }
        } else if (filled < size) {
          const take = Math.min(size - filled, chunk.length - at);
          content?.set(chunk.subarray(at, at + take), filled);
          filled += take;
          at += take;
        } else {
          if (chunk[at] !== NUL) return fail();
          at++;
          onContent();
        }
      }
    },
    get bytes() {
      return bytes;
    },
    records: 0,
    get limited() {
      return broken || enough;
    },
    get enough() {
      return enough;
    },
    // The answers in request order, or the failure. Every OID needs one answer, and no partial record may remain. After `enough`, the later answers are absent.
    result(): (T | "large" | "missing")[] | "MALFORMED_GIT_OUTPUT" {
      if (enough) return answers;
      if (broken || answers.length !== oids.length || size >= 0 || header.length > 0) return "MALFORMED_GIT_OUTPUT";
      return answers;
    },
  };
}

export function createHistoryViews({
  runner,
  trust,
  listingTuple,
  markUnavailable,
  registry,
  viewCommits,
  probeRuns = MATCHING_PROBE_RUNS,
  headerRuns = HEADER_PROBE_RUNS,
  dateRuns = DATE_PROBE_RUNS,
  reject,
  onRelease,
}: HistoryViewsOptions) {
  let current: View | null = null;
  // Contract Δ3: the probe runs before the first search of each `gitInstallationId` in a service session. A failed probe gives no answer to keep.
  const probes = new Map<string, "pass" | "mismatch">();

  const notify = (view: View) => {
    for (const waiter of [...view.waiters]) waiter();
  };
  // Resolves at the next change of the view or at the abort.
  const change = (view: View, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        view.waiters.delete(done);
        signal.removeEventListener("abort", done);
        resolve();
      };
      view.waiters.add(done);
      signal.addEventListener("abort", done, { once: true });
    });

  // Contract Δ3: a new `openHistory` and `closeHistory` release the view. Its running operations end `canceled`.
  function release(view: View | null): void {
    if (view === null || view.released) return;
    view.released = true;
    if (current === view) current = null;
    for (const operationId of [...view.operations]) registry.cancel(operationId);
    notify(view);
    onRelease?.(view.viewId);
  }

  const find = (repositoryId: string, viewId: string): View | null => (current !== null && current.viewId === viewId && current.workspace.repositoryId === repositoryId ? current : null);

  const stale = (view: View, value: Stale): Stale => {
    view.stale ??= value;
    notify(view);
    return view.stale;
  };

  // Contract §7 "Missing objects": a missing object without a promisor remote means a damaged store.
  // `known` false: no check named a missing object, so a repository without a promisor remote gives GIT_FAILED (feature 014 contract Δ3).
  async function missing(view: View, t: ProcessTarget, known = true): Promise<Stale | "canceled" | "deadline"> {
    const w = view.workspace;
    const promisor = await hasPromisor(view.listing.entries, w, (paths) => runner.identities(t.operationId, contextOf(w), paths, t.signal));
    if (t.signal.aborted || promisor === "canceled") return "canceled";
    if (promisor === "deadline") return "deadline";
    if (promisor === "unknown" || (!promisor && !known)) return { code: "GIT_FAILED" };
    if (!promisor) {
      markUnavailable(w.repositoryId);
      return { code: "REPOSITORY_UNAVAILABLE", remedy: { text: DAMAGED_STORE_REMEDY, command: null } };
    }
    return { code: "OBJECT_MISSING", reason: "object-missing", remedy: { text: OBJECT_MISSING_REMEDY, command: null } };
  }

  // Contract Δ3 `loadHistory` `DEADLINE`: the 001 commit-graph remedy with the selected Git path. A WSL view has no Windows command form.
  function deadlineRemedy(view: View): Remedy {
    const git = view.installation.selectedPath;
    if (view.workspace.wsl !== undefined || git === null) return { text: DEADLINE_TEXT, command: null };
    const built = buildRemedyCommand("& {git} --no-lazy-fetch -C {root} commit-graph write --reachable", {
      git: { kind: "gitPath", text: git, form: "windows" },
      root: { kind: "worktreeRoot", text: view.workspace.worktreeRoot, form: "windows" },
    });
    return { text: DEADLINE_TEXT, command: built.command };
  }

  const refusalOf = (s: Stale) => ({ ...(s.reason === undefined ? {} : { reason: s.reason }), ...(s.remedy === undefined ? {} : { remedy: s.remedy }) });

  // Contract §7 read gate with the listing of `openHistory`. A revoked or changed trust refuses each later view read, as it refuses a 001 read.
  const gateOf = (view: View) => trust.gate(view.workspace, view.listing, view.installation, "reads");

  // The capture steps of contract Δ3 `openHistory`. They run beside the trust listing.
  async function capture(t: ProcessTarget) {
    const [head, records, paths] = await Promise.all([captureHead(runner, t), readRecords(runner, t, historyRefsArgs()), topologyPaths(runner, t)]);
    if (t.signal.aborted) return { stop: "canceled" } as Stop;
    // 001 contract §5 "Deadline outcomes": a capture step at its deadline closes the Job of the other capture steps.
    if (isStop(head) || isStop(records) || "limit" in records || isStop(paths)) return firstEnd([head, records, paths].map((r) => (isStop(r) || "limit" in r ? r : null)), isDeadlineStop, (r) => r === CLOSED)!;
    const files = await fileFingerprint(paths, t.workspace.objectFormat);
    if (isStop(files)) return files;
    return { head, records, paths, files };
  }

  // Commits the rows that this load compared or appended, after its fingerprint check passed, and steps the layout.
  // The topology can hold more rows from an earlier load whose check did not finish (contract Δ3 `loadHistory`).
  function commit(view: View): void {
    const rows = Math.max(view.rows, view.topology.compared);
    if (view.released || view.rows === rows) return;
    view.rows = rows;
    view.layout.extend(view.rows);
    if (view.search?.running) view.search.update();
    notify(view);
  }

  // Contract Δ3: a nonzero Git exit runs the 001 `checkFailedRead` steps. `value` adds the fields of the operation result.
  async function failedRead(view: View, t: ProcessTarget, value: (extra?: object) => object): Promise<ViewOutcome> {
    const check = await checkFailedRead(runner, t, { anchors: view.starts, shallow: view.shallow, named: view.topology.knownOids(), objects: [], failedStep: "rev-list" });
    if (isStop(check)) {
      if ("failed" in check) return failed(check.failed, value(refusalOf(stale(view, { code: check.failed }))));
      return check.stop === "deadline" ? { result: "deadline", value: value({ remedy: deadlineRemedy(view) }) } : { result: "canceled", value: value() };
    }
    const found = await missing(view, t);
    if (found === "canceled") return { result: "canceled", value: value() };
    if (found === "deadline") return { result: "deadline", value: value({ remedy: deadlineRemedy(view) }) };
    const s = stale(view, found);
    return failed(s.code, value(refusalOf(s)));
  }

  // Feature 014 data-model §2: a failed path walk ends only its search, by the 001 §7 promisor rule. The view stays fresh.
  async function failedWalk(view: View, t: ProcessTarget): Promise<ViewOutcome> {
    const found = await missing(view, t, false);
    if (found === "canceled") return { result: "canceled" };
    if (found === "deadline") return { result: "deadline", value: { remedy: deadlineRemedy(view) } };
    return failed(found.code, refusalOf(found));
  }

  // Feature 015 plan.md D9 step 8: a failed reach read ends the load or search as a failed walk step does.
  async function lostRead(view: View, t: ProcessTarget, end: ReadEnd, value: (extra?: object) => object, closed: () => ViewOutcome): Promise<ViewOutcome> {
    if ("exited" in end) return failedRead(view, t, value);
    if (end === CLOSED) return closed();
    if ("stop" in end) return end.stop === "deadline" ? { result: "deadline", value: value({ remedy: deadlineRemedy(view) }) } : { result: "canceled", value: value() };
    // Contract Δ8 condition 4. A runner refusal leaves the view fresh.
    return STALE_PROBE_CODES.has(end.failed) ? failed(end.failed, value(refusalOf(stale(view, { code: end.failed })))) : failed(end.failed, value());
  }

  // Feature 015 plan.md D9 step 3: runs the reads and sets the filter for the life of the view. Null: the filter is set.
  async function readFilter(view: View, t: ProcessTarget): Promise<ReadEnd | null> {
    const read = await hiddenParents(runner, t, view.stash!);
    if (!Array.isArray(read)) return read;
    view.topology.setStashFilter({ stash: view.stash!.oid, hidden: read });
    view.stash = null;
    return null;
  }

  // Contract Δ3 `loadHistory` and plan.md D2. `quiet`: the load of a search, whose progress the search sends.
  async function runLoad(view: View, need: Request<"loadHistory">["payload"]["need"], t: ProcessTarget, quiet = false): Promise<ViewOutcome> {
    const value = (extra: object = {}) => ({ rows: view.rows, complete: view.complete, ...extra });
    // 001 contract §6 "Process replies": a Job close leaves no cause, so the view stays fresh and no object check runs.
    const closed = (): ViewOutcome => ({ result: "failed", code: "GIT_FAILED", value: value(), closed: true });
    const gate = gateOf(view);
    if (gate !== null) return failed(gate, value());
    if (view.stale !== null) return failed(view.stale.code, value(refusalOf(view.stale)));
    if (view.limit !== null) return { result: "limited", code: "OUTPUT_LIMIT", value: value({ reason: view.limit }) };
    if (view.complete) return { result: "succeeded", value: value() };

    const { topology, workspace } = view;
    const held = topology.rows;
    const target = "oid" in need ? topology.rowOf(need.oid) : -1;
    let stop = "row" in need ? Math.max(need.row + 1 + MARGIN, 2 * held) : "end" in need || target < 0 ? Infinity : Math.max(target + 1 + MARGIN, 2 * held);
    let watch = "oid" in need && target < 0 ? need.oid : null;
    // A piece of this size holds at most MARGIN + 1 lines, so the stop row of a watched OID lies after the piece that streams it.
    const piece = (MARGIN + 1) * (workspace.objectFormat === "sha1" ? 41 : 65);

    // Contract Δ3 and Δ8: the topology files are read again before the Git start. A change starts no view process.
    const files = await fileFingerprint(view.paths, workspace.objectFormat);
    if (t.signal.aborted || view.released) return { result: "canceled", value: value() };
    if (isStop(files)) {
      if ("failed" in files) return failed(files.failed, value(refusalOf(stale(view, { code: files.failed }))));
      return { result: "canceled", value: value() };
    }
    const topologyChanged = () => failed("HISTORY_CHANGED", value(refusalOf(stale(view, { code: "HISTORY_CHANGED", reason: "topology" }))));
    if (shallowDigest(files.shallow) !== view.fingerprint.shallow || files.grafts !== view.fingerprint.grafts) return topologyChanged();
    // Feature 015 plan.md D9 step 3: only a stop row below the view bound runs the reads beside the walk.
    const beside = view.stash !== null && stop < viewCommits;

    // The replace records are read beside the Git start, in the Job of this load. A process `cancel` closes that Job, so the load waits for this check first.
    const fingerprint = (async (): Promise<"same" | "changed" | Stop> => {
      const records = await readRecords(runner, t, replaceRefsArgs());
      if (isStop(records)) return records;
      if ("limit" in records) return { failed: "OUTPUT_LIMIT" };
      return records.replaceDigest === view.fingerprint.replace ? "same" : "changed";
    })().catch((): Stop => ({ failed: "GIT_FAILED" }));
    let verified = false;
    void fingerprint.then((r) => {
      verified = r === "same";
      if (verified) commit(view);
    });

    const call = new AbortController();
    const abortCall = () => call.abort();
    t.signal.addEventListener("abort", abortCall, { once: true });
    const endAfterCheck = () => void fingerprint.finally(abortCall);
    let failure: TopologyFailure | null = null;
    // `stop`: the stop row. `bound`: the view bound with no byte after it yet. `over`: a byte after the view bound.
    let ended: "stop" | "bound" | "over" | null = null;
    let lastProgress = 0;
    let streamedBytes = 0;
    topology.beginStep();
    const parse = (chunk: Uint8Array): void => {
      if (failure !== null || ended === "stop" || ended === "over") return;
      if (ended === "bound") {
        if (chunk.length === 0) return;
        ended = "over";
        return endAfterCheck();
      }
      const size = watch === null ? chunk.length : piece;
      for (let at = 0; at < chunk.length; at += size) {
        const limit = Math.min(stop, viewCommits);
        failure = topology.push(chunk.subarray(at, at + size), limit);
        if (failure !== null) return endAfterCheck();
        if (watch !== null) {
          const row = topology.rowOf(watch);
          if (row >= 0) {
            stop = Math.max(row + 1 + MARGIN, 2 * held);
            watch = null;
          }
        }
        // The held rows count only after their re-read. A stop row at the view bound is the bound.
        if (topology.compared >= Math.min(stop, viewCommits)) {
          ended = stop < viewCommits ? "stop" : topology.rest || at + size < chunk.length ? "over" : "bound";
          if (ended !== "bound") endAfterCheck();
          break;
        }
      }
      if (verified) commit(view);
      const now = performance.now();
      if (!quiet && now - lastProgress >= PROGRESS_MS && registry.get(t.operationId)?.state === "running") {
        lastProgress = now;
        registry.progress(t.operationId, "history-load", { rows: view.rows });
      }
    };
    // Feature 015 plan.md D9 step 3: copies of the frames that arrive before the filter, up to stop row + 2 complete lines.
    // Plan.md O-23 leaves frame reuse by the runner open. At most 2 lines are hidden, so the bound holds the stop row.
    let frames: Uint8Array[] | null = beside ? [] : null;
    let lines = 0;
    // A full collector stops only the walk (001 contract §6 "Byte caps"). A run `cancel` would close the Job of the reads too.
    let full = false;
    const stdout: Collector = {
      push(chunk: Uint8Array): void {
        streamedBytes += chunk.length;
        if (frames === null) return parse(chunk);
        if (full) return;
        let end = chunk.length;
        for (let at = chunk.indexOf(LF); at !== -1; at = chunk.indexOf(LF, at + 1)) {
          if (++lines < stop + 2) continue;
          end = at + 1;
          full = true;
          break;
        }
        frames.push(chunk.slice(0, end));
      },
      get bytes() {
        return streamedBytes;
      },
      records: 0,
      get limited() {
        return full;
      },
    };
    const reads = beside
      ? readFilter(view, { ...t, signal: call.signal })
          .then((end): ReadEnd | null => {
            if (end !== null) {
              full = true;
              endAfterCheck();
              return end;
            }
            const held = frames!;
            frames = full ? [] : null;
            for (const frame of held) parse(frame);
            return null;
          })
          .catch((): ReadEnd => {
            // A filter or replay step that throws fails the load. No rejection stays unhandled, and no later frame parses after the gap.
            full = true;
            frames = [];
            endAfterCheck();
            return { failed: "GIT_FAILED" };
          })
      : null;
    let lost: ReadEnd | null = null;
    // Feature 015 plan.md D9 step 4: a hidden stash parent never becomes a row, so a load for it walks nothing.
    let hiddenTarget = false;

    let exit: GitExit | null = null;
    let refused: ErrorCode | null = null;
    try {
      // Feature 015 plan.md D9 step 3: every other load runs the reads before the Git start.
      if (view.stash !== null && !beside) lost = await readFilter(view, { ...t, signal: call.signal });
      hiddenTarget = lost === null && "oid" in need && topology.isHidden(topology.intern(need.oid));
      if (lost === null && !hiddenTarget)
        exit = await runner.run({
          operationId: t.operationId,
          context: contextOf(workspace),
          arguments: historyLoadArgs(view.firstParent),
          ...startInput(view.starts),
          environmentPolicy: "read",
          limits: { deadlineMs: HISTORY_PROCESS_DEADLINE_MS },
          stdout,
          stderr: small(),
          signal: call.signal,
        });
    } catch (error) {
      if (error instanceof RunnerRefusal) refused = error.code;
      else if (!call.signal.aborted) throw error;
    } finally {
      // The walk can exit before the reads end, so the replay runs before the exit handling.
      if (reads !== null) lost = await reads;
      t.signal.removeEventListener("abort", abortCall);
    }
    const checked = await fingerprint;
    if (checked === "same") commit(view);

    if (t.signal.aborted || view.released) return { result: "canceled", value: value() };
    if (refused !== null) return failed(refused, value());
    // The replace check ended at a Job close, so the fingerprint is unknown and no row passes. Only a `rev-list` deadline gives another result.
    if (checked === CLOSED) return exit?.deadline !== undefined || isDeadlineStop(lost) ? { result: "deadline", value: value({ remedy: deadlineRemedy(view) }) } : closed();
    if (checked === "changed") return topologyChanged();
    // Feature 015 plan.md D9 step 8. 001 contract §5 "Deadline outcomes": a deadline of the walk or the replace read closes the Job of the reads.
    if (lost !== null) return exit?.deadline !== undefined || isDeadlineStop(checked) ? { result: "deadline", value: value({ remedy: deadlineRemedy(view) }) } : lostRead(view, t, lost, value, closed);
    if (isStop(checked)) {
      if ("failed" in checked) return failed(checked.failed, value(refusalOf(stale(view, { code: checked.failed }))));
      if (checked.stop === "deadline") return { result: "deadline", value: value({ remedy: deadlineRemedy(view) }) };
      return { result: "canceled", value: value() };
    }
    if (hiddenTarget) return { result: "succeeded", value: value() };
    // `push` sets the failure inside the collector, so the type needs the widened form.
    const parseFailure = failure as TopologyFailure | null;
    if (parseFailure !== null) {
      if (parseFailure.code === "OUTPUT_LIMIT") {
        view.limit = parseFailure.reason;
        notify(view);
        return { result: "limited", code: "OUTPUT_LIMIT", value: value({ reason: parseFailure.reason }) };
      }
      const s = stale(view, parseFailure.code === "HISTORY_CHANGED" ? { code: parseFailure.code, reason: parseFailure.reason } : { code: parseFailure.code });
      return failed(s.code, value(refusalOf(s)));
    }
    // Contract Δ3: at the stop row the service ignores the exit code.
    if (ended === "stop") return { result: "succeeded", value: value() };
    if (ended === "over") {
      view.limit = "HISTORY_VIEW_COMMITS";
      notify(view);
      return { result: "limited", code: "OUTPUT_LIMIT", value: value({ reason: "HISTORY_VIEW_COMMITS" }) };
    }
    if (exit === null) return { result: "canceled", value: value() };
    if (exit.deadline !== undefined) return { result: "deadline", value: value({ remedy: deadlineRemedy(view) }) };
    if (exit.diagnosticLimit) return failed("OUTPUT_LIMIT", value(refusalOf(stale(view, { code: "OUTPUT_LIMIT" }))));
    if (exitKind(exit, "read", stdout) === "jobClosed") return closed();
    if (exit.exitCode === 0) {
      const end = topology.end();
      if (end !== null) {
        const s = stale(view, end.code === "HISTORY_CHANGED" ? { code: end.code, reason: end.reason } : { code: end.code });
        return failed(s.code, value(refusalOf(s)));
      }
      view.complete = true;
      notify(view);
      return { result: "succeeded", value: value() };
    }
    // Contract Δ3: a nonzero exit before the stop row runs the 001 `checkFailedRead` steps.
    return failedRead(view, t, value);
  }

  // Contract Δ3 `searchHistory` and Δ8: the topology fingerprint check of `loadHistory`, before any search process.
  async function fingerprintCheck(view: View, t: ProcessTarget): Promise<ViewOutcome | null> {
    const files = await fileFingerprint(view.paths, view.workspace.objectFormat);
    if (t.signal.aborted || view.released) return { result: "canceled" };
    if (isStop(files)) return "failed" in files ? failed(files.failed, refusalOf(stale(view, { code: files.failed }))) : { result: "canceled" };
    const changed = () => failed("HISTORY_CHANGED", refusalOf(stale(view, { code: "HISTORY_CHANGED", reason: "topology" })));
    if (shallowDigest(files.shallow) !== view.fingerprint.shallow || files.grafts !== view.fingerprint.grafts) return changed();
    const records = await readRecords(runner, t, replaceRefsArgs());
    if (t.signal.aborted || view.released) return { result: "canceled" };
    if ("limit" in records) return failed("OUTPUT_LIMIT", refusalOf(stale(view, { code: "OUTPUT_LIMIT" })));
    if (isStop(records)) {
      if ("failed" in records) return failed(records.failed, refusalOf(stale(view, { code: records.failed })));
      return records.stop === "deadline" ? { result: "deadline" } : { result: "canceled" };
    }
    return records.replaceDigest === view.fingerprint.replace ? null : changed();
  }

  // Contract Δ3 "Matching probe" and spec FR-025: a search runs only after the probe of its Git installation passed.
  // A failed probe step gives its own code, and no answer to keep. Only a mismatch gives SEARCH_UNSUPPORTED.
  async function matching(view: View, s: Search, t: ProcessTarget): Promise<ViewOutcome | null> {
    const unsupported = (text: string) => failed("SEARCH_UNSUPPORTED", { reason: "matching", remedy: { text, command: null } });
    const key = view.installation.gitInstallationId;
    const result = probes.get(key) ?? (await probeMatching(runner, t, probeRuns, () => (s.cause = "probe-folder-remove")));
    if (isStop(result)) {
      if (!("failed" in result)) return result.stop === "deadline" ? { result: "deadline" } : { result: "canceled" };
      // Contract Δ8 condition 4. A runner refusal leaves the view fresh, as in `runLoad`. The failure is not cached.
      const code = result.failed;
      return STALE_PROBE_CODES.has(code) ? failed(code, refusalOf(stale(view, { code }))) : failed(code);
    }
    probes.set(key, result);
    return result === "pass" ? null : unsupported(MATCHING_REMEDY);
  }

  // Feature 019 plan.md D6 and D7: a header or date probe step. A failed step gives its own code, as in `matching`.
  function probeStop(view: View, result: Exclude<Awaited<ReturnType<typeof probeFields>>, "pass" | "mismatch">): ViewOutcome {
    if (!("failed" in result)) return result.stop === "deadline" ? { result: "deadline" } : { result: "canceled" };
    const code = result.failed;
    return STALE_PROBE_CODES.has(code) ? failed(code, refusalOf(stale(view, { code }))) : failed(code);
  }
  const navProbe = (commits: typeof HEADER_PROBE_COMMITS, runs: readonly NavProbeRun[]) => runs.map((run) => ({ ...run, oids: probeMatches(commits, run) }));

  // Plan.md D6: the header cases run once per `gitInstallationId`, as the 002 matching probe does.
  async function headerProbe(view: View, s: Search, t: ProcessTarget): Promise<ViewOutcome | null> {
    const key = `${view.installation.gitInstallationId}\0header`;
    const result =
      probes.get(key) ??
      (await probeFields(runner, t, { stream: HEADER_PROBE_STREAM, tip: HEADER_PROBE_TIP, runs: navProbe(HEADER_PROBE_COMMITS, headerRuns) }, () => (s.cause = "probe-folder-remove")));
    if (isStop(result)) return probeStop(view, result);
    probes.set(key, result);
    return result === "pass" ? null : failed("SEARCH_UNSUPPORTED", { reason: "matching", remedy: { text: MATCHING_REMEDY, command: null } });
  }

  // Contract Δ4: the date probe runs before the first date search of each view. The view stays fresh on DATE_FILTER_UNSUPPORTED.
  async function dateProbe(view: View, s: Search, t: ProcessTarget): Promise<ViewOutcome | null> {
    const result = view.dateProbe ?? (await probeFields(runner, t, { stream: DATE_PROBE_STREAM, tip: DATE_PROBE_TIP, runs: navProbe(DATE_PROBE_COMMITS, dateRuns) }, () => (s.cause = "probe-folder-remove")));
    if (isStop(result)) return probeStop(view, result);
    view.dateProbe = result;
    return result === "pass" ? null : failed("DATE_FILTER_UNSUPPORTED");
  }

  // Contract Δ3 `searchHistory`. A search on an incomplete view loads it to the end inside the search operation (plan.md D4, D5).
  // Feature 014 data-model §3: `filterPaths` holds the checked paths of this search, or null for a text search.
  async function runSearch(view: View, s: Search, text: string | null, filterPaths: readonly string[] | null, fields: SearchFields, previous: Search | null, t: ProcessTarget): Promise<ViewOutcome> {
    // One load runs per view, so an older search ends first.
    if (previous !== null) await previous.done;
    if (t.signal.aborted || view.released) return { result: "canceled" };
    const gate = gateOf(view);
    if (gate !== null) return failed(gate);
    if (view.stale !== null) return failed(view.stale.code, refusalOf(view.stale));
    if (view.limit !== null) return { result: "limited", code: "OUTPUT_LIMIT", value: { reason: view.limit } };
    // Feature 014 contract Δ3: the matching probe runs only when text is present. Feature 019 contract Δ2: also with author or committer text.
    const header = fields.author !== undefined || fields.committer !== undefined;
    const dated = fields.since !== undefined || fields.until !== undefined;
    const refused =
      (await fingerprintCheck(view, t)) ??
      (text === null && !header ? null : await matching(view, s, t)) ??
      (header ? await headerProbe(view, s, t) : null) ??
      (dated ? await dateProbe(view, s, t) : null);
    if (refused !== null) return refused;
    if (t.signal.aborted || view.released) return { result: "canceled" };
    // Feature 015 plan.md D9 steps 3 and 7: the filter is known before the grep stream.
    const lost = view.stash === null ? null : await readFilter(view, t);
    if (t.signal.aborted || view.released || (lost !== null && "stop" in lost && lost.stop === "canceled")) return { result: "canceled" };
    if (lost !== null) return lostRead(view, t, lost, (extra = {}) => extra, () => failed("GIT_FAILED"));

    const call = new AbortController();
    const abortCall = () => call.abort();
    t.signal.addEventListener("abort", abortCall, { once: true });
    // The side whose failure ended the other side decides the outcome.
    let stopper: "search" | "load" | null = null;
    const stop = (side: "search" | "load") => {
      stopper ??= side;
      call.abort();
    };
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const send = () => {
      timer = null;
      last = performance.now();
      if (registry.get(t.operationId)?.state === "running") registry.progress(t.operationId, "history-search", { matches: s.merge.count, settled: s.merge.settled });
    };
    // Contract Δ5: at most HISTORY_PROGRESS_EVENTS_PER_SECOND events. A held event follows at the end of the interval.
    const progress = () => {
      if (timer !== null) return;
      const wait = last + PROGRESS_MS - performance.now();
      if (wait <= 0) send();
      else timer = setTimeout(send, wait);
    };
    s.update = () => {
      s.merge.advance(view.rows);
      if (s.merge.broken || s.merge.malformed) stop("search");
      progress();
      notify(view);
    };
    const lines = matchStream(view.workspace.objectFormat, (oid) => s.merge.add(oid, view.rows));
    const stdout: Collector = {
      push(chunk: Uint8Array): void {
        lines.push(chunk);
        if (lines.limited) stop("search");
        s.update();
      },
      get bytes() {
        return lines.bytes;
      },
      records: 0,
      get limited() {
        return lines.limited || s.merge.broken || s.merge.malformed;
      },
    };
    // 001 contract §6 "Process replies": a Job close leaves no cause, so a closed side stops no other side.
    const jobClosed = (exit: GitExit | ErrorCode | null) => typeof exit === "object" && exit !== null && exitKind(exit, "search", stdout) === "jobClosed";
    const searching = (async (): Promise<GitExit | ErrorCode | null> => {
      try {
        return await runner.run({
          operationId: t.operationId,
          context: contextOf(view.workspace),
          arguments: historySearchArgs(text, filterPaths, fields, view.firstParent),
          ...startInput(view.starts),
          environmentPolicy: "search",
          limits: { deadlineMs: HISTORY_PROCESS_DEADLINE_MS },
          stdout,
          stderr: small(),
          signal: call.signal,
        });
      } catch (error) {
        if (error instanceof RunnerRefusal) return error.code;
        if (call.signal.aborted) return null;
        throw error;
      }
    })().then((exit) => {
      if (jobClosed(exit)) return exit;
      if (exit === null || typeof exit === "string" || exit.exitCode !== 0 || exit.deadline !== undefined || exit.diagnosticLimit || lines.malformed) stop("search");
      else {
        s.merge.endStream(view.rows);
        s.update();
      }
      return exit;
    });
    const loading = view.complete
      ? Promise.resolve(null)
      : (async () => {
          view.load = t.operationId;
          try {
            const outcome = await runLoad(view, { end: true }, { ...t, signal: call.signal }, true);
            if (outcome.result !== "succeeded" && !(outcome.result === "failed" && outcome.closed)) stop("load");
            return outcome;
          } finally {
            if (view.load === t.operationId) view.load = null;
          }
        })();
    let exit: GitExit | ErrorCode | null;
    let loaded: ViewOutcome | null;
    try {
      [exit, loaded] = await Promise.all([searching, loading]);
    } finally {
      t.signal.removeEventListener("abort", abortCall);
      if (timer !== null) clearTimeout(timer);
      // A side that throws leaves the other side running, and the load holds `view.load` until it returns.
      call.abort();
      await Promise.allSettled([searching, loading]);
    }

    if (t.signal.aborted || view.released) return { result: "canceled" };
    // 001 contract §5 "Deadline outcomes": a deadline of either side closes the Job of the other side, so it decides first.
    if ((typeof exit === "object" && exit?.deadline !== undefined) || loaded?.result === "deadline") return { result: "deadline", value: { remedy: deadlineRemedy(view) } };
    if (stopper === "load" && loaded !== null) {
      // The search result holds only the refusal fields of the load result.
      const v = ("value" in loaded ? loaded.value : undefined) as { reason?: ViewReason; remedy?: Remedy } | undefined;
      return { ...loaded, value: { ...(v?.reason === undefined ? {} : { reason: v.reason }), ...(v?.remedy === undefined ? {} : { remedy: v.remedy }) } };
    }
    // A break of the match order makes the view stale, as a re-read difference does (contract Δ8 condition 3).
    const orderBroken = () => failed("HISTORY_CHANGED", refusalOf(stale(view, { code: "HISTORY_CHANGED", reason: "order" })));
    if (s.merge.broken) return orderBroken();
    // Feature 014 spec FR-015: a repeated match makes the view stale, as malformed output does.
    if (s.merge.malformed) return failed("MALFORMED_GIT_OUTPUT", refusalOf(stale(view, { code: "MALFORMED_GIT_OUTPUT" })));
    // A Job close cuts the stream, so a partial last line is no malformed output.
    if (jobClosed(exit)) return failed("GIT_FAILED");
    if (lines.malformed) return failed("MALFORMED_GIT_OUTPUT", refusalOf(stale(view, { code: "MALFORMED_GIT_OUTPUT" })));
    if (exit === null) return { result: "canceled" };
    if (typeof exit === "string") return failed(exit);
    if (exit.diagnosticLimit) return failed("OUTPUT_LIMIT", refusalOf(stale(view, { code: "OUTPUT_LIMIT" })));
    if (exit.exitCode !== 0) return filterPaths === null ? failedRead(view, t, (extra = {}) => extra) : failedWalk(view, t);
    // A load that a Job close ended did not complete, so the match set is unknown.
    if (loaded?.result === "failed" && loaded.closed) return failed("GIT_FAILED");
    // Contract Δ3 "Merge into the view": when the load completes, the queue must be empty.
    if (s.merge.waiting > 0) return orderBroken();
    return { result: "succeeded", value: { matches: s.merge.count, shallow: view.shallow.kind === "file" } };
  }

  // Contract Δ3 `readHistoryRows` with `searchId`. Filter mode counts matches, and `from` of `at: {match}` is an inclusive view row.
  function resolveSearch(view: View, m: SearchMerge, at: Request<"readHistoryRows">["payload"]["at"], count: number, filter: boolean): number | "none" | "unknown" {
    if ("match" in at) {
      const q = m.matchTarget(at.match, at.from);
      return typeof q === "number" && !filter ? m.rowOf(q) : q;
    }
    if (!filter) return resolve(view, at, count);
    if ("row" in at) return at.row < m.count ? at.row : m.final ? "none" : "unknown";
    if ("oid" in at) {
      const row = view.topology.rowOf(at.oid);
      if (row >= 0 && row < m.known) {
        const q = m.seqOf(row);
        return q >= 0 ? q : "none";
      }
      return m.final ? "none" : "unknown";
    }
    return m.final ? (m.count === 0 ? "none" : Math.max(0, m.count - count)) : "unknown";
  }

  // Contract Δ3 `readHistoryRows` target resolution. A number is the first row.
  function resolve(view: View, at: Request<"readHistoryRows">["payload"]["at"], count: number): number | "none" | "unknown" {
    if ("row" in at) return at.row < view.rows ? at.row : view.complete ? "none" : "unknown";
    if ("oid" in at) {
      const row = view.topology.rowOf(at.oid);
      // Feature 015 plan.md D9 step 4: a hidden stash parent never becomes a row.
      return row >= 0 && row < view.rows ? row : view.complete || view.topology.isHidden(view.topology.intern(at.oid)) ? "none" : "unknown";
    }
    if ("end" in at) return view.complete ? (view.rows === 0 ? "none" : Math.max(0, view.rows - count)) : "unknown";
    return "unknown";
  }

  // The text of `oids` from one `cat-file --batch-command -Z` (contract Δ3).
  // `findMs`: the deadline of a find read (feature 019 contract Δ5). Git then buffers its output, so each block and the end of the input need a `flush`.
  async function readText<T>(view: View, t: ProcessTarget, oids: readonly string[], decode: (object: Pick<CommitObject, "content" | "encoding">) => T | null, findMs?: number): Promise<(T | "large")[] | ViewOutcome> {
    const stream = decodedStream(oids, view.workspace.objectFormat, decode);
    const flush = (i: number) => (findMs !== undefined && ((i + 1) % HISTORY_FIND_PAGE_ROWS === 0 || i === oids.length - 1) ? "flush\0" : "");
    let exit: GitExit;
    try {
      exit = await runner.run({
        operationId: t.operationId,
        context: contextOf(view.workspace),
        arguments: batchCommandArgs(findMs !== undefined),
        input: new TextEncoder().encode(oids.map((oid, i) => `contents ${oid}\0${flush(i)}`).join("")),
        environmentPolicy: "read",
        limits: { deadlineMs: findMs ?? HISTORY_TEXT_DEADLINE_MS },
        stdout: stream,
        stderr: small(),
        signal: t.signal,
      });
    } catch (error) {
      if (t.signal.aborted) return { result: "canceled" };
      if (error instanceof RunnerRefusal) return failed(error.code);
      throw error;
    }
    if (t.signal.aborted) return { result: "canceled" };
    if (exit.deadline !== undefined) return { result: "deadline" };
    if (exit.diagnosticLimit) return failed("OUTPUT_LIMIT", refusalOf(stale(view, { code: "OUTPUT_LIMIT" })));
    const answers = stream.result();
    if (answers !== "MALFORMED_GIT_OUTPUT" && answers.includes("missing")) {
      const found = await missing(view, t);
      if (found === "canceled") return { result: "canceled" };
      if (found === "deadline") return { result: "deadline" };
      return failed(found.code, refusalOf(stale(view, found)));
    }
    if (answers === "MALFORMED_GIT_OUTPUT" || (exit.exitCode !== 0 && !stream.enough)) {
      const code: ErrorCode = exit.exitCode !== 0 && !stream.limited ? "GIT_FAILED" : "MALFORMED_GIT_OUTPUT";
      return failed(code, refusalOf(stale(view, { code })));
    }
    return answers as (T | "large")[];
  }

  // `s` is the search of `searchId`. In filter mode, `index` and the list count matches (contract Δ3).
  async function serveRows(view: View, p: Request<"readHistoryRows">["payload"], t: ProcessTarget, s: Search | null): Promise<ViewOutcome> {
    const filter = p.mode === "filter" ? s : null;
    const state = () => ({ rowCount: view.rows, lanes: filter === null ? view.layout.lanes : filter.merge.layout.lanes, complete: view.complete });
    const gate = gateOf(view);
    if (gate !== null) return failed(gate);
    let start: number;
    for (;;) {
      if (t.signal.aborted || view.released) return { result: "canceled" };
      // The search ended without success, so its matches are gone (contract Δ3).
      if (s !== null && view.search !== s) return { result: "canceled" };
      const target = s === null ? resolve(view, p.at, p.count) : resolveSearch(view, s.merge, p.at, p.count, filter !== null);
      if (typeof target === "number") {
        start = target;
        break;
      }
      // Contract Δ3: while the target is unknown and a load or search of the view runs, the request waits.
      if (target === "none" || (view.load === null && view.search?.running !== true)) return { result: "succeeded", value: withBytes({ target, ...state() }) };
      await change(view, t.signal);
    }
    const end = Math.min(start + p.count, filter === null ? view.rows : filter.merge.count);
    const rowAt = (i: number) => (filter === null ? start + i : filter.merge.rowOf(start + i));
    const { topology, layout } = view;
    const oids = Array.from({ length: end - start }, (_, i) => topology.oid(rowAt(i)));
    const cells = filter === null ? layout.cellsOf({ start, end }) : filter.merge.cells(start, end);
    const text = p.text === "none" ? null : await readText(view, t, oids, commitTextOf);
    if (text !== null && !Array.isArray(text)) return text;
    const head = view.head.state === "unborn" ? null : view.head.oid;
    const rows = oids.map((oid, i) => {
      const index = rowAt(i);
      const row: Record<string, unknown> = { index: start + i, oid, parents: topology.rawParents(index), cell: cells[i], labels: view.labels.get(oid) ?? [], checkout: oid === head };
      if (filter !== null && cells[i] !== null) Object.assign(row, filter.merge.reducedRow(start + i));
      if (s !== null) row.match = filter !== null || s.merge.stateOf(index);
      const found = text?.[i];
      if (found === "large") row.textLimit = true;
      else if (found !== undefined) {
        const { subject, author, date, encoding, invalidUtf8, body, bodyCut, committer, committerDate } = found;
        Object.assign(row, { subject, author, date, encoding, invalidUtf8 });
        // shortcut: `children` has no Δ5 bound. HISTORY_PAGE_BYTES cuts a details row above the result bound. Add a bound when the contract names one.
        if (p.text === "details") Object.assign(row, { body, bodyCut, committer, committerDate, children: topology.childRows(index).map((r) => topology.oid(r)) });
      }
      return row;
    });
    // Contract Δ3: the result stays within HISTORY_PAGE_BYTES. Each row adds its bytes and one comma.
    const base = encodedBytes(withBytes({ target: "found", rows: [], cut: false, ...state() }));
    let size = base;
    let kept = 0;
    for (const row of rows) {
      const next = size + encodedBytes(row) + (kept > 0 ? 1 : 0);
      if (next > HISTORY_PAGE_BYTES) break;
      size = next;
      kept++;
    }
    return { result: "succeeded", value: withBytes({ target: "found", rows: rows.slice(0, kept), cut: kept < rows.length, ...state() }) };
  }

  // Feature 019 contract Δ5: the subject prefix search over rows `from` onward in `direction`, then from the other end, up to `from`.
  async function findRows(view: View, p: Request<"findHistoryRow">["payload"], count: number, filter: Search | null, t: ProcessTarget): Promise<ViewOutcome> {
    const gate = gateOf(view);
    if (gate !== null) return failed(gate);
    if (view.stale !== null) return failed(view.stale.code, refusalOf(view.stale));
    const prefix = p.prefix.toLowerCase();
    const step = p.direction === "down" ? 1 : -1;
    // The k-th visited index. An index that passes the end of the list wraps to the other end.
    const indexAt = (k: number) => (((p.from + step * k) % count) + count) % count;
    const wrappedAt = (k: number) => (step === 1 ? p.from + k >= count : p.from - k < 0);
    // Contract Δ5: a row above HISTORY_COMMIT_OBJECT_BYTES has no subject, so it never matches.
    const isMatch = (object: Pick<CommitObject, "content">) => subjectTextOf(object)?.toLowerCase().startsWith(prefix) ?? null;
    let searched = 0;
    let last = 0;
    let size = HISTORY_FIND_PAGE_ROWS;
    const started = performance.now();
    while (searched < count) {
      if (t.signal.aborted || view.released) return { result: "canceled" };
      const left = HISTORY_FIND_DEADLINE_MS - (performance.now() - started);
      if (left < 0) return { result: "deadline" };
      const page = Array.from({ length: Math.min(size, count - searched) }, (_, i) => indexAt(searched + i));
      const rows = filter === null ? page : page.map((q) => filter.merge.rowOf(q));
      const answers = await readText(view, t, rows.map((row) => view.topology.oid(row)), isMatch, Math.max(1, Math.floor(left)));
      if (!Array.isArray(answers)) return answers;
      // The search of a filter-mode list ended without success, or a newer search replaced it, so its matches are gone (contract Δ3).
      if (filter !== null && view.search !== filter) return { result: "canceled" };
      const at = answers.indexOf(true);
      if (at !== -1) return { result: "succeeded", value: { target: "found", row: page[at]!, wrapped: wrappedAt(searched + at) } };
      searched += page.length;
      size = Math.min(size * 4, HISTORY_FIND_PAGE_ROWS_MAX);
      if (performance.now() - last >= PROGRESS_MS && registry.get(t.operationId)?.state === "running") {
        last = performance.now();
        registry.progress(t.operationId, "history-find", { searched });
      }
    }
    return { result: "succeeded", value: { target: "none", searched, complete: filter === null ? view.complete : filter.merge.final } };
  }

  // `bytes` is the encoded size of the result that holds it.
  function withBytes<T extends object>(result: T): T & { bytes: number } {
    const plain = encodedBytes({ ...result, bytes: 0 }) - 1;
    let bytes = plain + 1;
    for (let i = 0; i < 3; i++) bytes = plain + String(bytes).length;
    return { ...result, bytes };
  }

  // Ends the operation of `request` with `outcome`, as the read rows of data-model §7 do. `cause` goes to the session log entry.
  function finish(view: View | null, operationId: string, outcome: ViewOutcome, cause?: DiagnosticCause): void {
    view?.operations.delete(operationId);
    if (view?.load === operationId) view.load = null;
    if (view?.text === operationId) view.text = null;
    if (view?.find === operationId) view.find = null;
    if (view !== null) notify(view);
    const value = "value" in outcome ? outcome.value : undefined;
    if (registry.get(operationId)?.state === "cancel-requested") return void registry.apply(operationId, { type: "processes-stopped" }, value, cause);
    if (outcome.result === "canceled") {
      registry.apply(operationId, { type: "cancel" });
      return void registry.apply(operationId, { type: "processes-stopped" }, value, cause);
    }
    if (outcome.result === "deadline") return void registry.apply(operationId, { type: "read-deadline" }, value, cause);
    registry.apply(operationId, { type: "read-complete", result: outcome.result, ...(outcome.code === undefined ? {} : { code: outcome.code }) }, value, cause);
  }

  return {
    // Contract Δ3 `openHistory`, inside its read slot. No captured data leaves before the read gate passes.
    async open(t: OpenTarget, options: Request<"openHistory">["payload"]): Promise<ViewOutcome> {
      const { scope } = options;
      const firstParent = options.firstParent ?? false;
      release(current);
      const steps = new AbortController();
      const stopSteps = () => steps.abort();
      t.signal.addEventListener("abort", stopSteps, { once: true });
      if (t.signal.aborted) steps.abort();
      try {
        const pending = capture({ operationId: t.operationId, signal: steps.signal, workspace: t.workspace });
        pending.catch(() => {});
        const listed = await sharedListing({ trust, listingTuple }, t);
        const gate = listed.ok ? trust.gate(t.workspace, listed.listing, t.installation, "reads") : null;
        if (!listed.ok || gate !== null) {
          // 001 contract §7 "Held history steps": a refused gate ends the held steps. A listing code keeps them, so their deadline stays visible.
          if (listed.ok || "stop" in listed) steps.abort();
          const held = await pending.catch(() => null);
          if (t.signal.aborted) return { result: "canceled" };
          if (listed.ok) return failed(gate!);
          if ("stop" in listed) return { result: listed.stop };
          // 001 contract §5 "Deadline outcomes": a held step at its deadline closes the Job of the listing processes.
          if (isDeadlineStop(held)) return { result: "deadline" };
          return failed(listed.code, listed.text === undefined ? {} : { remedy: { text: listed.text, command: null } });
        }
        const captured = await pending;
        if (t.signal.aborted) return { result: "canceled" };
        if ("limit" in captured) return { result: "limited", code: "OUTPUT_LIMIT", value: { reason: captured.limit } };
        if (isStop(captured)) return "stop" in captured ? { result: captured.stop } : failed(captured.failed);
        const { head, records, paths, files } = captured;
        const labels = new Map<string, Label[]>();
        const commits = new Set<string>();
        for (const ref of records.refs) {
          if (ref.commitId === null) continue;
          commits.add(ref.commitId);
          // Spec FR-050: a symbolic ref gives no label.
          if (ref.symref !== null) continue;
          const list = labels.get(ref.commitId) ?? [];
          list.push({ kind: ref.kind, name: ref.name, invalidUtf8: ref.invalidUtf8 });
          labels.set(ref.commitId, list);
        }
        // Feature 024 contract Δ4: a bisect label adds no start point and no `stash.others` entry.
        for (const mark of records.bisect) {
          const list = labels.get(mark.commitId) ?? [];
          list.push({ kind: mark.kind, name: mark.name, invalidUtf8: false });
          labels.set(mark.commitId, list);
        }
        const tip = head.state === "unborn" ? [] : [head.oid];
        // Feature 019 contract Δ1: the `selected` start points are the commits of the records with an equal full name. No HEAD OID is added.
        const selected = options.scope === "selected" ? options.refs : null;
        // A name with bytes that are no valid UTF-8 has lossy text, so it equals no item.
        const fullName = (ref: (typeof records.refs)[number]) => (ref.invalidUtf8 || !(ref.kind in REF_PREFIX) ? null : `${REF_PREFIX[ref.kind as keyof typeof REF_PREFIX]}${ref.name}`);
        const wanted = new Set(selected);
        const named = selected === null ? [] : records.refs.filter((ref) => wanted.has(fullName(ref) ?? ""));
        const found = new Set(named.map(fullName));
        const missingRefs = selected === null ? [] : selected.filter((name) => !found.has(name));
        const chosen = selected === null ? null : named.flatMap((ref) => (ref.commitId === null ? [] : [ref.commitId]));
        // Contract Δ3 "Start points": ascending lowercase hex.
        const starts = [...new Set(chosen ?? (scope === "all" ? [...commits, ...tip] : tip))].sort();
        // Feature 015 plan.md D9 step 3: scope `current` has no filter. The first load or search runs the reads.
        // Feature 019 research.md R2: a first-parent walk never reaches the stash parents 2 and 3 through the stash ref, so it needs no filter.
        const w = scope === "all" && !firstParent ? (records.refs.find((ref) => ref.kind === "stash")?.commitId ?? null) : null;
        let stash: View["stash"] = null;
        if (w !== null) {
          const others = new Set(tip);
          for (const ref of records.refs) if (ref.kind !== "stash" && ref.commitId !== null) others.add(ref.commitId);
          stash = { oid: w, others: [...others] };
        }
        const topology = new HistoryTopology(t.workspace.objectFormat, firstParent);
        const view: View = {
          viewId: crypto.randomUUID(),
          workspace: t.workspace,
          installation: t.installation,
          scope,
          firstParent,
          dateProbe: null,
          generation: t.generation,
          head,
          labels,
          starts,
          paths,
          fingerprint: { shallow: shallowDigest(files.shallow), grafts: files.grafts, replace: records.replaceDigest },
          shallow: files.shallow,
          listing: listed.listing,
          topology,
          stash,
          layout: new HistoryLayout((i) => {
            const oid = topology.oid(i);
            return { oid, parents: topology.parents(i), shallow: files.shallow.kind === "file" && files.shallow.commits.has(oid) };
          }),
          rows: 0,
          complete: false,
          limit: null,
          stale: null,
          load: null,
          text: null,
          search: null,
          find: null,
          operations: new Set(),
          waiters: new Set(),
          released: false,
        };
        release(current);
        current = view;
        return {
          result: "succeeded",
          value: { viewId: view.viewId, scope, generation: t.generation, head, startCount: starts.length, refsDigest: records.refsDigest, shallow: files.shallow.kind === "file", firstParent, missingRefs },
        };
      } finally {
        t.signal.removeEventListener("abort", stopSteps);
      }
    },

    // Contract Δ3 `loadHistory`. It takes no read slot. One load runs per view.
    load(request: Request<"loadHistory">): void {
      const { viewId, need } = request.payload;
      const view = find(request.repositoryId, viewId);
      if (view === null) return reject(request.requestId, "UNKNOWN_TARGET");
      if ("oid" in need && !isObjectId(need.oid, view.workspace.objectFormat)) return reject(request.requestId, "INVALID_REQUEST");
      // Contract Δ3: a load while a load or a search of the view runs gives BUSY.
      if (view.load !== null || view.search?.running === true) return reject(request.requestId, "BUSY");
      const { operationId, signal } = registry.start("loadHistory", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      view.load = operationId;
      view.operations.add(operationId);
      runLoad(view, need, { operationId, signal, workspace: view.workspace }).then(
        (outcome) => finish(view, operationId, outcome),
        () => finish(view, operationId, failed("GIT_FAILED", { rows: view.rows, complete: view.complete })),
      );
    },

    // Contract Δ3 `readHistoryRows`. A newer text read cancels an unfinished one of the same view (001 §5 "Pending reads").
    rows(request: Request<"readHistoryRows">): void {
      const p = request.payload;
      const view = find(request.repositoryId, p.viewId);
      if (view === null) return reject(request.requestId, "UNKNOWN_TARGET");
      // Contract Δ3: an ended or unknown `searchId` gives UNKNOWN_TARGET.
      const search = p.searchId === undefined ? null : view.search;
      if (p.searchId !== undefined && search?.operationId !== p.searchId) return reject(request.requestId, "UNKNOWN_TARGET");
      // Contract Δ3: `at: {match}` needs the matches of one search, so it requires `searchId`.
      if ("match" in p.at && search === null) return reject(request.requestId, "INVALID_REQUEST");
      if ("oid" in p.at && !isObjectId(p.at.oid, view.workspace.objectFormat)) return reject(request.requestId, "INVALID_REQUEST");
      const { operationId, signal } = registry.start("readHistoryRows", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      view.operations.add(operationId);
      if (p.text !== "none") {
        if (view.text !== null) registry.cancel(view.text);
        view.text = operationId;
      }
      serveRows(view, p, { operationId, signal, workspace: view.workspace }, search).then(
        (outcome) => finish(view, operationId, outcome),
        () => finish(view, operationId, failed("GIT_FAILED")),
      );
    },

    // Contract Δ3 `searchHistory`. It takes no read slot. A new search of the view cancels the old one (spec FR-030).
    search(request: Request<"searchHistory">): void {
      const { text, paths, author, committer, since, until } = request.payload;
      const view = find(request.repositoryId, request.payload.viewId);
      if (view === null) return reject(request.requestId, "UNKNOWN_TARGET");
      const previous = view.search?.running === true ? view.search : null;
      // Contract Δ3: a search while a load of the view runs gives BUSY. The load of an older search ends with that search.
      if (view.load !== null && view.load !== previous?.operationId) return reject(request.requestId, "BUSY");
      const { operationId, signal } = registry.start("searchHistory", request.requestId);
      // Spec SC-009 and feature 014 FR-004: the text and path checks run before any Git process. The refusal carries the reason only (contract Δ9).
      const checked = text === undefined ? null : filterText(text, FILTER_TEXT_BYTES);
      if (checked !== null && checked.kind !== "search") return void registry.apply(operationId, { type: "invalid-approval", code: "UNSUPPORTED_FILTER_TEXT" }, checked.kind === "refused" ? { reason: checked.reason } : {});
      const refusedPath = paths === undefined ? null : pathRefusal(paths, isWindows && view.workspace.wsl === undefined);
      if (refusedPath !== null) return void registry.apply(operationId, { type: "invalid-approval", code: "UNSUPPORTED_FILTER_TEXT" }, { reason: refusedPath });
      // Feature 019 contract Δ2: the 002 text checks for each header field, with the field name.
      const fields: SearchFields = {};
      for (const field of ["author", "committer"] as const) {
        const value = request.payload[field];
        if (value === undefined) continue;
        const header = filterText(value, FILTER_TEXT_BYTES);
        if (header.kind === "refused") return void registry.apply(operationId, { type: "invalid-approval", code: "UNSUPPORTED_FILTER_TEXT" }, { reason: header.reason, field });
        if (header.kind === "search") fields[field] = header.text;
      }
      if (since !== undefined && until !== undefined && since > until) return void registry.apply(operationId, { type: "invalid-approval", code: "UNSUPPORTED_FILTER_TEXT" }, { reason: "date-range" });
      if (since !== undefined) fields.since = since;
      if (until !== undefined) fields.until = until;
      registry.apply(operationId, { type: "valid-read" });
      if (previous !== null) registry.cancel(previous.operationId);
      let settle = () => {};
      const shallow = view.shallow;
      const s: Search = {
        operationId,
        // Feature 019 research.md R4: `--since-as-filter` drops commits before the date-order sort, so a date search uses the unordered merge.
        merge: new SearchMerge(view.topology, (oid) => shallow.kind === "file" && shallow.commits.has(oid), viewCommits, paths !== undefined || since !== undefined || until !== undefined),
        running: true,
        done: new Promise((resolve) => (settle = resolve)),
        update: () => {},
      };
      view.search = s;
      view.operations.add(operationId);
      const end = (outcome: ViewOutcome) => {
        s.running = false;
        if (outcome.result !== "succeeded" && view.search === s) view.search = null;
        settle();
        finish(view, operationId, outcome, s.cause);
      };
      runSearch(view, s, checked === null ? null : checked.text, paths ?? null, fields, previous, { operationId, signal, workspace: view.workspace }).then(end, () => end(failed("GIT_FAILED")));
    },

    // Feature 019 contract Δ3 `resolveRevision`, inside its read slot, after the `reads` trust gate. The text checks ran before.
    async resolveRevision(t: OpenTarget, text: string): Promise<ViewOutcome> {
      const listed = await sharedListing({ trust, listingTuple }, t);
      if (!listed.ok) return "stop" in listed ? { result: listed.stop } : failed(listed.code, listed.text === undefined ? {} : { remedy: { text: listed.text, command: null } });
      const gate = trust.gate(t.workspace, listed.listing, t.installation, "reads");
      if (gate !== null) return failed(gate);
      // Plan.md D2: step 1 resolves the text to one ID. Step 2 peels that exact ID to a commit.
      let oid = "";
      for (const args of [resolveRevisionArgs(text), null]) {
        const out = createCollector({ maxBytes: HISTORY_REVISION_OUTPUT_BYTES });
        const step = await runRead(runner, t, args ?? peelCommitArgs(oid), out, undefined, HISTORY_REVISION_DEADLINE_MS);
        if (t.signal.aborted) return { result: "canceled" };
        if ("refused" in step) return failed(step.refused);
        if (step.exit.deadline !== undefined) return { result: "deadline" };
        if (step.exit.diagnosticLimit) return failed("OUTPUT_LIMIT");
        // A process without an exit code ended by a Job close, not by Git.
        if (step.exit.exitCode === null) return failed("GIT_FAILED");
        // Research.md R1: git-rev-parse(1) defines only zero and non-zero for `--verify -q`.
        if (step.exit.exitCode !== 0) return failed("REVISION_NOT_RESOLVED");
        const line = out.limited ? null : /^(\^?)([0-9a-f]+)\n$/.exec(latin1(out.take()));
        if (line === null || !isObjectId(line[2]!, t.workspace.objectFormat)) return failed("MALFORMED_GIT_OUTPUT");
        // gitrevisions(7): `^<rev>` excludes commits. Git prints it as `^<oid>` with exit 0, and it names no commit to go to.
        if (line[1] === "^") return failed("REVISION_NOT_RESOLVED");
        oid = line[2]!;
      }
      return { result: "succeeded", value: { oid } };
    },

    // Feature 019 contract Δ5 `findHistoryRow`. It takes no read slot. A newer find of the view cancels the older one.
    findRow(request: Request<"findHistoryRow">): void {
      const p = request.payload;
      const view = find(request.repositoryId, p.viewId);
      if (view === null) return reject(request.requestId, "UNKNOWN_TARGET");
      // Contract Δ3 (002): an ended or unknown `searchId` gives UNKNOWN_TARGET.
      const s = p.searchId === undefined ? null : view.search;
      if (p.searchId !== undefined && s?.operationId !== p.searchId) return reject(request.requestId, "UNKNOWN_TARGET");
      const filter = p.mode === "filter" ? s : null;
      // The rows that the list holds when the find starts (spec "Edge Cases": later rows stay out).
      const count = filter === null ? view.rows : filter.merge.count;
      if (p.from >= count) return reject(request.requestId, "INVALID_REQUEST");
      const { operationId, signal } = registry.start("findHistoryRow", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      if (view.find !== null) registry.cancel(view.find);
      view.find = operationId;
      view.operations.add(operationId);
      findRows(view, p, count, filter, { operationId, signal, workspace: view.workspace }).then(
        (outcome) => finish(view, operationId, outcome),
        () => finish(view, operationId, failed("GIT_FAILED")),
      );
    },

    // Contract Δ3 `closeHistory`: it ends the operations of the view and frees its memory.
    close(request: Request<"closeHistory">): void {
      const view = find(request.repositoryId, request.payload.viewId);
      if (view === null) return reject(request.requestId, "UNKNOWN_TARGET");
      release(view);
      const { operationId } = registry.start("closeHistory", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      finish(null, operationId, { result: "succeeded" });
    },

    // Feature 005 contract Δ3 `readCommitChanges` "Target": a served row of the current view. The parents come in Git order from the
    // view topology, and the view shallow set decides `shallow` (plan.md D3 step 1). Null for another view, a released view, or no row.
    commitTarget(repositoryId: string, viewId: string, oid: string): { parents: string[]; shallow: boolean } | null {
      const view = find(repositoryId, viewId);
      if (view === null || !isObjectId(oid, view.workspace.objectFormat)) return null;
      const row = view.topology.rowOf(oid);
      if (row < 0 || row >= view.rows) return null;
      return { parents: view.topology.rawParents(row), shallow: view.shallow.kind === "file" && view.shallow.commits.has(oid) };
    },

    // A workspace release ends its view.
    releaseRepository(repositoryId: string): void {
      if (current?.workspace.repositoryId === repositoryId) release(current);
    },
  };
}

export type HistoryViews = ReturnType<typeof createHistoryViews>;
