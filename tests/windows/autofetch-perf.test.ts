// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T044 (SC-003, SC-004, probe P6) and T045 (SC-006, plan.md "Budgets") in the packaged app copy.
// T044: 20 yields in one instance and 20 across two app copies. Each yield must start the user fetch within 5 s and give no BUSY.
// After each yield the ref listing of the renderer must equal Git's own listing (SC-004).
// T045: renderer long tasks, line latency, gate reads, yield median, and service memory of the schedule. A missed budget stays a failure.
// The service keeps the time of the last network facts request in its command log (T062), so the case asserts the 50 ms budget.
// Control: wait 60 ms in `seams.networkFacts` (src/git-service/background-fetch.ts `backgroundSeams`); the network facts assertion turns red.
// The remote is the loopback HTTP server of tests/support/http-remote.ts. Its pause switch holds the background fetch, so a yield always finds it running.
// Production has no clock seam: each attempt comes one interval (5 minutes) after the last fetch end. The two yield cases take about 2 hours each.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBackgroundSchedule } from "../../src/git-service/background-fetch";
import { BACKGROUND_MINUTES_MIN } from "../../src/contracts/limits";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { fixtureGitPath, GIT } from "../git/git-binary";
import { HTTP_PASSWORD, HTTP_USER, nativeEnv } from "../git/remote-fixtures";
import { printOrigin } from "../origin";
import { startHttpRemote, type HttpRemote } from "../support/http-remote";
import { ACTION_WAIT_MS, appendGlobal, appGate, ATTEMPT_MS, backgroundFetchArgv, backgroundOn, END_MS, inTree, isEnd, js, lineChanges, longTasks, readLog, recordArgv, START_MS, subcommandOf, tapped, useApps, waitEvent, type CommandRecord, type Session, type StartOptions } from "./autofetch-app";
import { PROBE_TIMEOUT_MS, processRecords, type ProcessRecord } from "./installed-app";
import { seen, startPoller, type Sample } from "./process-poller";

printOrigin("./autofetch-app.ts", import.meta.dir);
printOrigin("../../src/git-service/background-fetch.ts", import.meta.dir);

const TASK = "T044";
const BUDGET = "T045";
const YIELDS = 20;
const PLAIN = 3;
// plan.md "Budgets".
const YIELD_HARD_MS = 5_000;
const YIELD_MEDIAN_MS = 500;
const LINE_MS = 100;
const GATE_MS = 300;
const FACTS_MS = 50;
const LONG_TASK_MS = 50;
const SCHEDULE_BYTES = 64 * 1024;
const YIELD_MS = ATTEMPT_MS + 3 * ACTION_WAIT_MS;
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

// FILETIME (100 ns since 1601-01-01) to Unix epoch milliseconds.
const epochMs = (created: string) => Number(BigInt(created) / 10_000n) - 11_644_473_600_000;
const median = (values: number[]) => {
  const s = values.toSorted((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const same = (a: ProcessRecord, b: ProcessRecord) => a.pid === b.pid && a.created === b.created;
// One page call reads the state of the button and clicks it. `reason` is the text that `aria-describedby` names.
type Click = { disabled: string | null; reason: string };
const FETCH_CLICK = `(() => {
  const b = document.querySelector('[data-sync-slot=fetch] button');
  const state = { disabled: b.getAttribute('aria-disabled'), reason: (b.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ') };
  b.click();
  return state;
})()`;
const SHOWN = `(() => { const text = (s) => document.querySelector(s)?.textContent.trim().slice(0, 1000) ?? null; return { footer: text('[data-slot=status-region] footer'), notices: text('[data-slot=notice-band]') }; })()`;

// Contract §3 `RefEntry` kinds by the ref namespace of git-for-each-ref(1).
function gitListing(repo: string): string[] {
  const kinds: [string, string][] = [["refs/heads/", "branch"], ["refs/remotes/", "remote"], ["refs/tags/", "tag"]];
  return fixtureGit(GIT!, repo, ["for-each-ref", "--format=%(refname)%00%(objectname)"])
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => {
      const [ref, oid] = l.split("\0") as [string, string];
      if (ref === "refs/stash") return `stash stash ${oid}`;
      const kind = kinds.find(([prefix]) => ref.startsWith(prefix));
      if (kind === undefined) throw new Error(`unexpected ref ${ref}`);
      return `${kind[1]} ${ref.slice(kind[0].length)} ${oid}`;
    })
    .toSorted();
}

// One served bare repository, one seed that adds commits, and one clone that the app opens. The clone fetches over HTTP with the `store` helper.
function remoteFixture(label: string) {
  const project = fixtureDir(`${label}-served`);
  const origin = join(project, "origin.git");
  fixtureGit(GIT!, project, ["init", "-q", "--bare", "-b", "main", "origin.git"]);
  const seed = fixtureDir(`${label}-seed`);
  fixtureGit(GIT!, seed, ["init", "-q", "-b", "main"]);
  let n = 0;
  const advance = () => {
    fixtureGit(GIT!, seed, ["commit", "-q", "--allow-empty", "-m", `c${++n}`]);
    fixtureGit(GIT!, seed, ["push", "-q", origin, "main"]);
  };
  advance();
  const repo = join(fixtureDir(label), "work");
  fixtureGit(GIT!, fixtureDir(label), ["clone", "-q", origin, "work"]);
  const server = startHttpRemote({ git: fixtureGitPath(GIT!), projectRoot: project, user: HTTP_USER, password: HTTP_PASSWORD, env: nativeEnv() });
  fixtureGit(GIT!, repo, ["remote", "set-url", "origin", `${server.url}/origin.git`]);
  // git-credential-store(1): `~/.git-credentials` under the owned HOME. gitcredentials(7): the empty value resets the helper list.
  const prepare: StartOptions["prepare"] = (env) => {
    appendGlobal(env, "[credential]\n\thelper =\n\thelper = store\n");
    writeFileSync(join(env.set.HOME, ".git-credentials"), `http://${HTTP_USER}:${HTTP_PASSWORD}@${server.hostname}:${server.port}\n`);
  };
  return { repo, server, advance, prepare };
}

type Yield = { n: number; ms: number; code: string | null };

// Names the last step that the click reached, from the calls after it, and prints the facts. `from` is the count of calls before the click.
async function lostFetch(n: number, s: Session, click: Click, clickedAt: number, from: number, samples: Sample[]): Promise<string> {
  type Reply = { state: string; code?: string };
  const print = (what: string, value: unknown) =>
    console.log(`DIAGNOSIS ${TASK} yield ${n} ${what}: ${JSON.stringify(value, (key, v) => (key === "syncReviewToken" ? "(token)" : v))?.replaceAll(HTTP_PASSWORD, "(password)")}`);
  const calls = s.ipc.calls().slice(from);
  const first = async (command: string) => {
    let last: Reply | null = null;
    const own = calls.filter((c) => c.command === command);
    for (const call of own) {
      last = call.end === null ? null : await s.ipc.body<Reply>(call);
      print(command, { afterClickMs: Math.round(call.wall * 1000 - clickedAt), reply: last });
    }
    return { sent: own.length > 0, reply: last };
  };
  print("click", { at: new Date(clickedAt).toISOString(), ...click });
  print("calls after the click", calls.map((c) => [c.command, Math.round(c.wall * 1000 - clickedAt), c.end === null ? "no reply" : Math.round((c.end - c.sent) * 1000)]));
  const review = await first("review_sync");
  const sync = await first("sync");
  print("page", await s.c.evaluate(SHOWN));
  const last = samples.at(-1);
  print("last process sample", last === undefined ? null : new Date(epochMs(last.time.toString())).toISOString());
  const after = samples.filter((x) => epochMs(x.time.toString()) >= clickedAt);
  print("git.exe since the click", seen(after, () => true));
  if (!review.sent) return click.disabled === "true" ? `click on a disabled button (${click.reason})` : "no review_sync";
  if (review.reply === null) return "review_sync without a reply";
  if (review.reply.state !== "succeeded") return `refused review: ${review.reply.state} ${review.reply.code ?? ""}`;
  if (!sync.sent) return "accepted review but no sync";
  if (sync.reply !== null && sync.reply.state !== "succeeded") return `sync refused: ${sync.reply.state} ${sync.reply.code ?? ""}`;
  return `sync accepted but no process seen (${sync.reply === null ? "no reply yet" : "succeeded"})`;
}

// One yield: the background fetch of `holder` waits at the paused server, and the user selects Fetch in `actor`.
// The start time is the CDP send time of the `sync` call. The end time is the CIM creation time of the user `git fetch` process.
async function yieldOnce(n: number, holder: Session, actor: Session, server: HttpRemote, repo: string): Promise<Yield> {
  server.pause();
  const poller = await startPoller("git.exe", YIELD_MS, PROBE_TIMEOUT_MS);
  try {
    const from = (await tapped(holder.c)).length;
    await waitEvent(holder.c, `yield ${n} running`, from, (e) => e.outcome === "running", ATTEMPT_MS);
    const base = processRecords();
    const backgroundProc = await poller.until((samples) => seen(samples, (r, s) => inTree(holder.app.pid, base, s.records, r) && backgroundFetchArgv(recordArgv(r)))[0] ?? null, ACTION_WAIT_MS);
    const before = seen(poller.samples(), () => true);
    const syncs = actor.ipc.calls().filter((c) => c.command === "sync").length;
    const replies = actor.ipc.finished("sync").length;
    const callsBefore = actor.ipc.calls().length;
    const clickedAt = Date.now();
    const click = await actor.c.evaluate<Click>(FETCH_CLICK);
    const userProc = await poller
      .until(
        (samples) => seen(samples, (r, s) => inTree(actor.app.pid, base, s.records, r) && !before.some((b) => same(b, r)) && subcommandOf(recordArgv(r)) === "fetch" && !backgroundFetchArgv(recordArgv(r)))[0] ?? null,
        YIELD_HARD_MS + ACTION_WAIT_MS,
      )
      .catch(async (error: unknown) => {
        throw new Error(`yield ${n}: ${await lostFetch(n, actor, click, clickedAt, callsBefore, poller.samples())}`, { cause: error });
      });
    const call = actor.ipc.calls().filter((c) => c.command === "sync")[syncs];
    if (call === undefined) throw new Error(`yield ${n}: the user Fetch sent no sync call`);
    server.resume();
    const [reply] = (await actor.ipc.wait("sync", replies + 1, ACTION_WAIT_MS)).slice(-1);
    const body = await actor.ipc.body<{ state: string; code?: string }>(reply!);
    const stopped = await waitEvent(holder.c, `yield ${n} end`, from, isEnd, ACTION_WAIT_MS);
    const ms = epochMs(userProc.created!) - call.wall * 1000;
    console.log(`OBSERVATION ${TASK} yield ${n} ${holder === actor ? "same" : "cross"}: click at ${new Date(clickedAt).toISOString()}, ${Math.round(ms)} ms, sync ${body.state} ${body.code ?? ""}, background ${stopped.payload.outcome}, background PID ${backgroundProc.pid}`);
    expect(body.code).not.toBe("BUSY");
    expect(stopped.payload.outcome).toBe("stopped");
    expect(ms).toBeLessThan(YIELD_HARD_MS);
    // SC-004: the next ref listing of the renderer equals Git's own listing. A newer `readRefs` cancels an older one (contract §5 "Pending reads"), so the first listing that succeeds counts.
    type Listed = { state: string; code?: string; result?: { refs: { kind: string; name: string; objectId: string }[] } };
    const syncEnd = call.end!;
    const read = new Set<string>();
    let listed: Listed | null = null;
    for (const end = performance.now() + ACTION_WAIT_MS; listed === null; await Bun.sleep(50)) {
      const next = actor.ipc.calls().find((c) => c.command === "read_refs" && c.sent > syncEnd && c.end !== null && !read.has(c.requestId));
      if (next !== undefined) {
        read.add(next.requestId);
        const r = await actor.ipc.body<Listed>(next);
        if (r.state === "succeeded") listed = r;
        else console.log(`OBSERVATION ${TASK} yield ${n}: read_refs ${r.state} ${r.code ?? ""}, sent ${Math.round((next.sent - syncEnd) * 1000)} ms after the sync reply, took ${Math.round((next.end! - next.sent) * 1000)} ms`);
      }
      if (listed === null && performance.now() >= end) throw new Error(`yield ${n}: no read_refs after the sync reply succeeded within ${ACTION_WAIT_MS} ms (${read.size} replies)`);
    }
    expect(listed.result!.refs.map((r) => `${r.kind} ${r.name} ${r.objectId}`).toSorted()).toEqual(gitListing(repo));
    return { n, ms, code: body.code ?? null };
  } finally {
    server.resume();
    poller.stop();
  }
}

function yieldSummary(kind: string, yields: Yield[]): void {
  const within = yields.filter((y) => y.ms < YIELD_HARD_MS).length;
  console.log(`OBSERVATION ${TASK} ${kind}: ${within} of ${yields.length} within ${YIELD_HARD_MS} ms, median ${Math.round(median(yields.map((y) => y.ms)))} ms, max ${Math.round(Math.max(...yields.map((y) => y.ms)))} ms`);
  expect(within).toBe(YIELDS);
  expect(median(yields.map((y) => y.ms))).toBeLessThanOrEqual(YIELD_MEDIAN_MS);
}

// The command log records of the last background attempt: the first gate read, the background fetch, and the fetch before it.
function attemptRecords(log: CommandRecord[]) {
  const i = log.findLastIndex((r) => r.policy === "background" && r.arguments.includes("fetch"));
  if (i === -1) throw new Error(`no background fetch in the command log: ${js(log.slice(-10))}`);
  const fetch = log[i]!;
  const g = log.slice(0, i).findLastIndex((r) => r.arguments.includes("--show-scope"));
  const previous = log.slice(0, g).findLast((r) => r.arguments.includes("fetch") && r.durationMs !== null);
  return { fetch, gate: g === -1 ? null : log[g]!, previous: previous ?? null };
}

describe("SC-003, SC-004, SC-006: yields and budgets", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  // Data-model §2: the schedule keeps one entry per window. The case measures the heap growth of 1,000 armed schedules.
  test("service memory: one armed schedule takes at most 64 KiB", () => {
    const COUNT = 1000;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const setTimer = (run: () => void, ms: number) => {
      const t = setTimeout(run, ms);
      timers.push(t);
      return () => clearTimeout(t);
    };
    const make = () => {
      const s = createBackgroundSchedule({ now: () => performance.now(), setTimer, attempt: async () => "done" as const });
      s.configure({ enabled: true, minutes: BACKGROUND_MINUTES_MIN, remotes: "all", sshClient: "git" });
      s.setTarget(crypto.randomUUID());
      return s;
    };
    Bun.gc(true);
    const before = process.memoryUsage().heapUsed;
    const kept = Array.from({ length: COUNT }, make);
    Bun.gc(true);
    const per = (process.memoryUsage().heapUsed - before) / COUNT;
    for (const t of timers) clearTimeout(t);
    console.log(`OBSERVATION ${BUDGET} schedule memory: ${Math.round(per)} bytes per schedule over ${kept.length}`);
    expect(per).toBeLessThanOrEqual(SCHEDULE_BYTES);
  });

  kase(
    `SC-003 in one instance: ${YIELDS} yields; then ${PLAIN} plain attempts for the line, gate, long-task, and network-facts budgets`,
    async () => {
      const f = remoteFixture("t044-same");
      try {
        const s = await apps.start(gate.installed!, "t044-same", f.repo, { settings: backgroundOn(), prepare: f.prepare });
        const yields: Yield[] = [];
        for (let n = 1; n <= YIELDS; n++) yields.push(await yieldOnce(n, s, s, f.server, f.repo));
        yieldSummary("same instance", yields);

        for (let k = 1; k <= PLAIN; k++) {
          f.advance();
          const from = (await tapped(s.c)).length;
          const running = await waitEvent(s.c, `plain ${k} running`, from, (e) => e.outcome === "running", ATTEMPT_MS);
          const end = await waitEvent(s.c, `plain ${k} end`, from, isEnd, ACTION_WAIT_MS);
          expect(end.payload.outcome).toBe("fetched");
          const lines = await lineChanges(s.c);
          const shown = lines.find((l) => l.t >= end.t && l.line?.outcome === "fetched");
          if (shown === undefined) throw new Error(`plain ${k}: the line did not show the fetched outcome: ${js(lines.slice(-5))}`);
          const log = await readLog(s.c);
          const { fetch, gate: first, previous } = attemptRecords(log.records);
          const fetchEnd = fetch.startedAt + fetch.durationMs!;
          // The page performance clock drifts from the system clock. Each span uses one clock only.
          const lineMs = end.wall - fetchEnd + (shown.t - end.t);
          const rereadMs = Date.parse(end.payload.at) - fetchEnd;
          const gateMs = first === null ? null : fetch.startedAt - first.startedAt;
          // The request of this attempt starts after the last fetch and ends before the first gate read, so an older time cannot pass.
          const facts = log.networkFacts;
          expect(facts !== undefined && previous !== null && first !== null && facts.startedAt > previous.startedAt && facts.startedAt <= first.startedAt).toBe(true);
          const factsMs = facts!.durationMs;
          const long = (await longTasks(s.c)).filter((t) => t.start >= running.t && t.start <= shown.t);
          console.log(`OBSERVATION ${BUDGET} plain ${k}: line ${Math.round(lineMs)} ms, re-read ${rereadMs} ms, gate reads ${gateMs} ms, network facts ${factsMs} ms, long tasks ${js(long)}`);
          expect(lineMs).toBeLessThanOrEqual(LINE_MS);
          expect(gateMs).not.toBeNull();
          expect(gateMs!).toBeLessThanOrEqual(GATE_MS);
          expect(factsMs).toBeLessThanOrEqual(FACTS_MS);
          expect(long.filter((t) => t.duration > LONG_TASK_MS)).toEqual([]);
        }
        await apps.end(s);
      } finally {
        await f.server.stop();
      }
    },
    START_MS + YIELDS * YIELD_MS + PLAIN * ATTEMPT_MS + END_MS,
  );

  kase(
    `SC-003 and probe P6 across two app copies: ${YIELDS} yields`,
    async () => {
      const f = remoteFixture("t044-cross");
      try {
        const holder = await apps.start(gate.installed!, "t044-holder", f.repo, { settings: backgroundOn(), prepare: f.prepare });
        const actor = await apps.start(gate.installed!, "t044-actor", f.repo, { settings: { backgroundFetch: false }, prepare: f.prepare, second: true });
        const yields: Yield[] = [];
        for (let n = 1; n <= YIELDS; n++) yields.push(await yieldOnce(n, holder, actor, f.server, f.repo));
        yieldSummary("P6 two instances", yields);
        await apps.end(actor);
        await apps.end(holder);
      } finally {
        await f.server.stop();
      }
    },
    2 * START_MS + YIELDS * YIELD_MS + 2 * END_MS,
  );
});
