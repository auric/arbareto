// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T016: the author, committer, and date fields of `searchHistory` through the in-process service (contract Δ2, Δ4; plan.md D5 to D7, D13).
// Spec FR-031 to FR-036, SC-003, SC-004, SC-009, SC-012. The oracle is Git's own `rev-list` with the contract Δ2 argv over the view start points.

import { describe, expect, test } from "bun:test";
import { DATE_PROBE_COMMITS, DATE_PROBE_RUNS, DATE_PROBE_STREAM, DATE_PROBE_TIP, HEADER_PROBE_COMMITS, HEADER_PROBE_RUNS, HEADER_PROBE_STREAM, HEADER_PROBE_TIP, probeMatches } from "../../src/contracts/nav-probes";
import { FILTER_TEXT_BYTES, HISTORY_VIEW_COMMITS } from "../../src/contracts/limits";
import { historySearchArgs } from "../../src/git-service/commands";
import { probeGit } from "../../src/git-service/git-installation";
import type { GitCall } from "../../src/git-service/git-runner";
import { createHistoryViews } from "../../src/git-service/history-view";
import { createSessionLog } from "../../src/git-service/log";
import { createOperationRegistry } from "../../src/git-service/operations";
import { createRegistrations } from "../../src/git-service/registration";
import { createWorkspaceReader } from "../../src/git-service/status";
import { createTrust } from "../../src/git-service/trust";
import { printOrigin } from "../origin";
import { fixtureDir, serviceEnv, useFixtureRoot } from "./fixture-root";
import { pathStream, ORDER_BREAK } from "./history-path-facts";
import { HEADER_COMMITS } from "./history-nav-facts";
import { buildRepo, DATED_COMMITS, FIELD_CASES, type Fields, filterAll, loadAll, navRepo, openNav, repoBytes, revList, searchNav, withService } from "./history-nav-harness";
import { filterRows, git, gitPath, gitText, isProbe, waitFor } from "./history-view-harness";
import type { Service } from "./service-harness";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);
printOrigin("../../src/git-service/commands.ts", import.meta.dir);

useFixtureRoot();
const TIMEOUT_MS = 300_000;
const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];
// 002 spec SC-010: a canceled search stops within one second, and no process of it remains five seconds later.
const CANCEL_MS = 1_000;
const END_MS = 5_000;

// The matches in view order: Git's match set over the view rows, in the order of the full `rev-list --date-order`.
function oracle(repo: string, f: Fields): string[] {
  const args = historySearchArgs(f.text ?? null, f.paths ?? null, { ...(f.author === undefined ? {} : { author: f.author }), ...(f.committer === undefined ? {} : { committer: f.committer }), ...(f.since === undefined ? {} : { since: f.since }), ...(f.until === undefined ? {} : { until: f.until }) });
  // `revList` adds `--stdin` and the start points; drop the argv parts it adds itself.
  const at = args.indexOf("--stdin");
  const set = new Set(revList(repo, [...args.slice(1, at).filter((a) => !READ.includes(a)), ...args.slice(at + 1)]));
  return revList(repo, ["rev-list", "--date-order"]).filter((o) => set.has(o));
}

async function searchCase(service: Service, repositoryId: string, viewId: string, f: Fields): Promise<string[]> {
  const { searchId, response } = await searchNav(service, repositoryId, { viewId, ...f });
  expect({ f, state: response.state, code: response.code }).toEqual({ f, state: "succeeded", code: undefined });
  return (await filterAll(service, repositoryId, viewId, searchId, response.result!.matches!)).map((r) => r.oid);
}

describe("historySearchArgs keeps the 002 and 014 shapes (plan.md D5)", () => {
  test("text only, paths only, and text with paths", () => {
    const TEXT = ["-c", "i18n.logOutputEncoding=UTF-8"];
    const FOLD = ["--fixed-strings", "--regexp-ignore-case"];
    expect(historySearchArgs("fix")).toEqual([...READ, ...TEXT, "rev-list", "--date-order", ...FOLD, "--grep=fix", "--stdin"]);
    expect(historySearchArgs(null, ["p"])).toEqual([...READ, "rev-list", "--date-order", "--stdin", "--", "p"]);
    expect(historySearchArgs("fix", ["p"])).toEqual([...READ, ...TEXT, "rev-list", "--date-order", ...FOLD, "--grep=fix", "--stdin", "--", "p"]);
  });

  test("every field and first parent, in the contract Δ2 item order", () => {
    expect(historySearchArgs("fix", ["p"], { author: "a", committer: "c", since: 5, until: 9 }, true)).toEqual([
      ...READ,
      "-c",
      "i18n.logOutputEncoding=UTF-8",
      "rev-list",
      "--date-order",
      "--first-parent",
      "--fixed-strings",
      "--regexp-ignore-case",
      "--grep=fix",
      "--author=a",
      "--committer=c",
      "--since-as-filter=@5 +0000",
      "--until=@9 +0000",
      "--stdin",
      "--",
      "p",
    ]);
    // Dates alone take no matching items (contract Δ2).
    expect(historySearchArgs(null, null, { since: 0 })).toEqual([...READ, "rev-list", "--date-order", "--since-as-filter=@0 +0000", "--stdin"]);
  });
});

describe("the field searches equal the rev-list oracle (SC-003, SC-004)", () => {
  test(
    "author, committer, dates, each pair, all with text, and the clock skew case",
    async () => {
      const r = navRepo("fields", DATED_COMMITS);
      const before = repoBytes(r.repo);
      await withService("fields", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "all" });
        for (const f of FIELD_CASES) {
          const want = oracle(r.repo, f);
          expect({ f, got: (await searchCase(service, repositoryId, opened.result!.viewId, f)).map(r.label) }).toEqual({ f, got: want.map(r.label) });
        }
        const skew = await searchCase(service, repositoryId, opened.result!.viewId, { since: 1_700_000_800 });
        expect(skew.map(r.label)).toEqual(["d-c", "d-a"]);
        // Each search carries the contract argv.
        const searches = service.runner.calls.filter((c) => !isProbe(c) && c.arguments.includes("rev-list") && !c.arguments.includes("--parents"));
        expect(searches.at(-1)!.arguments).toEqual(historySearchArgs(null, null, { since: 1_700_000_800 }));
      });
      expect(repoBytes(r.repo)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  test(
    "each field with 014 paths",
    async () => {
      const r = buildRepo("fields-paths", pathStream(ORDER_BREAK), ORDER_BREAK);
      await withService("fields-paths", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "all" });
        for (const f of [{ paths: ["p"], author: "fixture" }, { paths: ["p"], committer: "FIXTURE" }, { paths: ["p"], since: 450 }, { paths: ["p"], until: 450 }, { paths: ["p"], author: "nobody" }] as Fields[]) {
          const want = oracle(r.repo, f);
          expect({ f, got: (await searchCase(service, repositoryId, opened.result!.viewId, f)).map(r.label) }).toEqual({ f, got: want.map(r.label) });
        }
      });
    },
    TIMEOUT_MS,
  );
});

describe("probes (plan.md D6, D7, contract Δ4)", () => {
  test("the pinned probe OIDs equal the fast-import result", () => {
    for (const [stream, commits] of [
      [HEADER_PROBE_STREAM, HEADER_PROBE_COMMITS],
      [DATE_PROBE_STREAM, DATE_PROBE_COMMITS],
    ] as const) {
      const dir = fixtureDir(`probe-oids-${commits.length}`);
      git(dir, ["init", "-q", "--bare", "--template=", "--object-format=sha1"]);
      git(dir, ["fast-import", "--quiet", "--export-marks=marks"], { input: Buffer.from(stream) });
      const marks = gitText(dir, ["cat-file", "--batch-check=%(objectname)"], { input: Buffer.from(commits.map((_, i) => `refs/heads/probe~${commits.length - 1 - i}\n`).join("")) });
      expect(marks.trim().split("\n")).toEqual(commits.map((c) => c.oid));
    }
  });

  test(
    "a header probe that differs gives SEARCH_UNSUPPORTED; a text search without header fields still passes",
    async () => {
      const r = navRepo("probe-header", HEADER_COMMITS);
      const changed = HEADER_PROBE_RUNS.map((run, i) => (i === 0 ? { ...run, matches: ["lower"] } : run));
      await withService(
        "probe-header",
        async (service) => {
          const { repositoryId, generation } = await service.register(r.repo);
          const opened = await openNav(service, repositoryId, generation, { scope: "all" });
          const { response } = await searchNav(service, repositoryId, { viewId: opened.result!.viewId, author: "євген" });
          expect({ state: response.state, code: response.code, reason: response.result?.reason }).toEqual({ state: "failed", code: "SEARCH_UNSUPPORTED", reason: "matching" });
          const text = await searchNav(service, repositoryId, { viewId: opened.result!.viewId, text: "fix" });
          expect(text.response.state).toBe("succeeded");
        },
        { historyHeaderRuns: changed },
      );
    },
    TIMEOUT_MS,
  );

  test(
    "a date probe that differs gives DATE_FILTER_UNSUPPORTED and the view stays fresh",
    async () => {
      const r = navRepo("probe-date", HEADER_COMMITS);
      const changed = DATE_PROBE_RUNS.map((run, i) => (i === 0 ? { ...run, matches: ["after"] } : run));
      await withService(
        "probe-date",
        async (service) => {
          const { repositoryId, generation } = await service.register(r.repo);
          const opened = await openNav(service, repositoryId, generation, { scope: "all" });
          const { response } = await searchNav(service, repositoryId, { viewId: opened.result!.viewId, since: 5 });
          expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "DATE_FILTER_UNSUPPORTED" });
          const author = await searchNav(service, repositoryId, { viewId: opened.result!.viewId, author: "євген" });
          expect(author.response.state).toBe("succeeded");
        },
        { historyDateRuns: changed },
      );
    },
    TIMEOUT_MS,
  );

  test(
    "the date probe runs once per view, the header probe once per Git installation",
    async () => {
      const r = navRepo("probe-once", HEADER_COMMITS);
      await withService("probe-once", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const probeRuns = () => service.runner.calls.filter((c) => isProbe(c) && c.arguments.includes("rev-list")).length;
        const first = await openNav(service, repositoryId, generation, { scope: "all" });
        await searchNav(service, repositoryId, { viewId: first.result!.viewId, author: "a", since: 5 });
        const runs = probeRuns();
        // The 002 matching probe, the header runs, and the date runs.
        expect(runs).toBe(2 + HEADER_PROBE_RUNS.length + DATE_PROBE_RUNS.length);
        await searchNav(service, repositoryId, { viewId: first.result!.viewId, author: "b", until: 5 });
        expect(probeRuns()).toBe(runs);
        const second = await openNav(service, repositoryId, generation, { scope: "all" });
        await searchNav(service, repositoryId, { viewId: second.result!.viewId, author: "b", until: 5 });
        expect(probeRuns()).toBe(runs + DATE_PROBE_RUNS.length);
      });
    },
    TIMEOUT_MS,
  );

  // Contract Δ2 and Δ4 "WSL". The view holds the registered workspace, so the case sets the WSL route after a native open. No distro starts.
  // A stub gives the output of each script call. tests/wsl/history-nav-wsl.test.ts runs the script in a distro.
  test(
    "a WSL route runs the header and date probes as matchingProbe script calls, keeps a pass, and refuses a mismatch and a failed step",
    async () => {
      const r = navRepo("probe-wsl", HEADER_COMMITS);
      await withService("probe-wsl", async (service) => {
        const signal = new AbortController().signal;
        const probed = await probeGit(service.runner, { bootstrapId: service.runner.addContext("gitProbe", gitPath()), executablePath: gitPath() });
        if (!("installation" in probed)) throw new Error(`probe failed: ${JSON.stringify(probed)}`);
        const registrations = createRegistrations({ runner: service.runner, unfinishedMutation: () => false });
        const registered = await registrations.register({ operationId: crypto.randomUUID(), bootstrapId: service.runner.addContext("repositoryDiscovery", r.repo), installation: probed.installation, signal });
        if (!registered.ok || !("repositoryId" in registered.result)) throw new Error(`registration failed: ${JSON.stringify(registered)}`);
        const workspace = registrations.get(registered.result.repositoryId)!;
        const trust = createTrust({ runner: service.runner, environment: serviceEnv() });
        const reader = createWorkspaceReader({ runner: service.runner, trust });
        const responses = new Map<string, { state: string; code?: string; result?: unknown }>();
        const registry = createOperationRegistry((response) => void (response.requestId !== null && responses.set(response.requestId, response as never)), () => {}, createSessionLog(), service.runner);
        // The stub gives the contract output of each run that the arguments name, less the first OID when `drop` is set.
        const scripts: GitCall[] = [];
        let drop = false;
        let exitCode = 0;
        const probeRunsOf = (stream: Uint8Array) =>
          Buffer.from(stream).equals(Buffer.from(HEADER_PROBE_STREAM)) ? { commits: HEADER_PROBE_COMMITS, runs: HEADER_PROBE_RUNS } : { commits: DATE_PROBE_COMMITS, runs: DATE_PROBE_RUNS };
        const stubbed = async (call: GitCall) => {
          if (call.script === undefined) return service.runner.run(call);
          scripts.push(call);
          const [, , length, ...items] = call.arguments;
          const { commits, runs } = probeRunsOf(call.input!);
          for (let at = 0; at < items.length; at += Number(length)) {
            const argv = items.slice(at, at + Number(length)).join("\0");
            const run = runs.find((p) => historySearchArgs(p.text ?? null, null, p).join("\0") === argv)!;
            call.stdout.push(Buffer.from(`${probeMatches(commits, run).slice(drop ? 1 : 0).map((oid) => `${oid}\n`).join("")}end 0\n`));
          }
          return { exitCode, activeDescendants: 0 };
        };
        const views = createHistoryViews({
          runner: Object.assign(Object.create(service.runner), { run: stubbed }),
          trust,
          listingTuple: reader.listingTuple,
          markUnavailable: () => {},
          registry,
          viewCommits: HISTORY_VIEW_COMMITS,
          reject: (requestId, code) => void responses.set(requestId, { state: "rejected", code }),
        });
        // The open reads the native repository, so the WSL route comes after it.
        let viewId = "";
        const open = async () => {
          delete (workspace as { wsl?: unknown }).wsl;
          const opened = await views.open({ operationId: crypto.randomUUID(), signal, installation: probed.installation, workspace, generation: workspace.generation }, { scope: "all" });
          expect(opened.result).toBe("succeeded");
          viewId = (opened.value as { viewId: string }).viewId;
        };
        const wslRoute = () => void ((workspace as { wsl?: unknown }).wsl = { distro: "Ubuntu-26.04", path: "/usr/bin/git" });
        await open();
        const send = async (payload: Record<string, unknown>) => {
          const requestId = crypto.randomUUID();
          views.search({ requestId, repositoryId: workspace.repositoryId, payload: { viewId, ...payload } } as never);
          await waitFor(`response ${requestId}`, () => responses.has(requestId));
          return responses.get(requestId)!;
        };
        // The 002 matching probe runs before the header probe. A native text search keeps its answer for the Git installation.
        expect((await send({ text: "fix" })).state).toBe("succeeded");
        wslRoute();
        // A failed step stales its view and gives no answer to keep, so the next view probes again.
        exitCode = 1;
        expect(await send({ author: "a" })).toMatchObject({ state: "failed", code: "GIT_FAILED" });
        exitCode = 0;
        await open();
        wslRoute();
        scripts.length = 0;
        for (const payload of [{ author: "a" }, { committer: "c" }, { since: 5 }, { until: 5 }, { author: "a", since: 5 }]) {
          expect({ payload, ...(await send(payload)) }).toMatchObject({ payload, state: "succeeded" });
        }
        const runs = (call: GitCall) => (call.arguments.length - 3) / Number(call.arguments[2]);
        // The header runs have two item counts. The date runs have one.
        expect(scripts.map((c) => ({ script: c.script, policy: c.environmentPolicy, tip: c.arguments[1], runs: runs(c) }))).toEqual([
          { script: "matchingProbe", policy: "search", tip: HEADER_PROBE_TIP, runs: 5 },
          { script: "matchingProbe", policy: "search", tip: HEADER_PROBE_TIP, runs: 2 },
          { script: "matchingProbe", policy: "search", tip: DATE_PROBE_TIP, runs: 2 },
        ]);
        // A second view probes the dates again. A list without the first commit of each run is a mismatch.
        drop = true;
        await open();
        wslRoute();
        expect(await send({ until: 5 })).toMatchObject({ state: "failed", code: "DATE_FILTER_UNSUPPORTED" });
      });
    },
    TIMEOUT_MS,
  );
});

describe("refusals start no Git process (contract Δ2, SC-009)", () => {
  test(
    "field text refusals name the field; since above until gives date-range",
    async () => {
      const r = navRepo("refusals", HEADER_COMMITS);
      await withService("refusals", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "all" });
        const viewId = opened.result!.viewId;
        const cases: [object, object][] = [
          [{ author: "a\nb" }, { reason: "line-break", field: "author" }],
          [{ committer: "a\0b" }, { reason: "nul", field: "committer" }],
          [{ author: "x\\E" }, { reason: "quote-end", field: "author" }],
          [{ committer: "x".repeat(FILTER_TEXT_BYTES + 1) }, { reason: "length", field: "committer" }],
          [{ since: 10, until: 9 }, { reason: "date-range" }],
        ];
        for (const [payload, result] of cases) {
          const calls = service.runner.calls.length;
          const response = await service.request<object>("searchHistory", { viewId, ...payload }, { repositoryId });
          expect({ state: response.state, code: response.code, result: response.result, runs: service.runner.calls.length - calls }).toEqual({ state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result, runs: 0 });
        }
      });
    },
    TIMEOUT_MS,
  );

  test(
    `Cancel of a held field search ends it within ${CANCEL_MS} ms, no process remains after ${END_MS} ms, no count is final, and the view keeps its rows (002 SC-010)`,
    async () => {
      const r = navRepo("cancel", HEADER_COMMITS);
      const before = repoBytes(r.repo);
      await withService("cancel", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const viewId = (await openNav(service, repositoryId, generation, { scope: "all" })).result!.viewId;
        const rows = (await loadAll(service, repositoryId, viewId)).map((row) => row.oid);
        // The header probe also carries `--author=`; `isProbe` excludes it.
        const isFieldSearch = (c: { arguments: readonly string[]; script?: string }) => !isProbe(c) && c.arguments.some((a) => a.startsWith("--author="));
        // The paused stdout holds the search until the cancel aborts it.
        const release = service.runner.pauseStdout(isFieldSearch);
        try {
          const request = service.send("searchHistory", { viewId, author: "євген" }, { repositoryId });
          const searchId = await service.operationId(request);
          await waitFor("the field search process", () => service.runner.calls.some(isFieldSearch));
          const start = performance.now();
          await service.cancel(searchId);
          const response = await service.response<{ matches?: number }>(request, CANCEL_MS);
          expect({ state: response.state, fast: performance.now() - start <= CANCEL_MS, matches: response.result?.matches }).toEqual({ state: "canceled", fast: true, matches: undefined });
          await waitFor("no search process", () => service.runner.liveRecorded() === 0, END_MS);
          expect((await filterRows(service, repositoryId, viewId, searchId, { row: 0 }, 1)).code).toBe("UNKNOWN_TARGET");
        } finally {
          release();
        }
        expect((await loadAll(service, repositoryId, viewId)).map((row) => row.oid)).toEqual(rows);
      });
      expect(repoBytes(r.repo)).toEqual(before);
    },
    TIMEOUT_MS,
  );
});
