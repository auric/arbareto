// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T010, probe P5 (research.md R6): 200 yields at random times against a slow local remote. The case records the lock-file count.
// The case runs the service with a fake clock. Stop trusting is the user action that makes the background fetch yield (spec Q3), as in tests/git/autofetch-yield.test.ts.

import { expect } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundResult, NetworkFacts } from "../../src/git-service/background-fetch";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "../git/fixture-root";
import { gitOut, gitRun, type GitHost } from "../git/remote-fixtures";
import { caseTest, type Service } from "../git/service-harness";
import { hostFor, native, register, until, withSync } from "../git/sync-harness";

printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/exclusion.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T010";
const YIELDS = 200;
// Each fetch updates this many remote-tracking refs, so the reference update phase lasts long enough for a yield to land in it.
const REFS = 2000;
const FACTS: NetworkFacts = { profile: true, costType: "unrestricted", roaming: false, overDataLimit: false, backgroundRestricted: false, visible: true, minimized: false };
const END_WAIT_MS = 60_000;

function fakeClock() {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  return {
    now: () => now,
    setTimer(run: () => void, ms: number) {
      const t = { at: now + ms, run };
      timers.add(t);
      return () => void timers.delete(t);
    },
    advance(ms: number) {
      now += ms;
      for (const t of [...timers]) if (t.at <= now) (timers.delete(t), t.run());
    },
  };
}

// A clone of a bare remote with REFS branches. `move` points every remote branch at a new commit.
function fixture(h: GitHost) {
  const origin = `${h.root}/origin.git`;
  const clone = `${h.root}/clone`;
  gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", origin]);
  const tree = gitOut(h, origin, ["mktree"]).trim();
  let tip = "";
  const move = (n: number) => {
    tip = gitOut(h, origin, ["commit-tree", tree, ...(tip === "" ? [] : ["-p", tip]), "-m", `p5 ${n}`]).trim();
    const lines = ["main", ...Array.from({ length: REFS }, (_, i) => `b${String(i).padStart(4, "0")}`)].map((b) => `update refs/heads/${b} ${tip}\n`).join("");
    gitRun(h, origin, ["update-ref", "--stdin"], { input: Buffer.from(lines) });
  };
  move(0);
  gitRun(h, h.root, ["clone", "-q", native(origin), clone]);
  // git-config(1) `remote.<name>.uploadpack`: Git runs the value through the shell, so the sleep delays the transport.
  gitRun(h, clone, ["config", "remote.origin.uploadpack", "sleep 1; git-upload-pack"]);
  return { clone, move };
}

// Every `*.lock` file under the Git folder, as paths relative to it.
function locks(gitDir: string): string[] {
  return (readdirSync(gitDir, { recursive: true }) as string[]).filter((p) => p.endsWith(".lock"));
}

caseTest(TASK, `probe P5: ${YIELDS} yields at random times; the lock files after each yield are recorded`, ["shell-double"], async () => {
  const h = hostFor("t010-p5");
  const { clone, move } = fixture(h);
  const gitDir = native(`${clone}/.git`);
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  await withSync(
    "t010-p5",
    async (service: Service) => {
      const r = await register(service, clone);
      service.background!.configure({ enabled: true, minutes: 5, remotes: "default", sshClient: "git" });
      service.background!.setTarget(r.repositoryId);
      // One attempt: approve, move the remote refs, fire the timer, and wait for the background process.
      const attempt = async (n: number) => {
        const approved = await service.approveTrust(r.repositoryId, "fetch");
        expect(approved.state).toBe("succeeded");
        move(n);
        const from = results.length;
        const calls = service.runner.calls.length;
        clock.advance(5 * 60_000);
        await until(() => results.slice(from).some((x) => x.outcome === "running") && service.runner.calls.slice(calls).some((c) => c.environmentPolicy === "background"), "background fetch start", 30_000);
        return { from, trustId: approved.result!.trustId, started: performance.now() };
      };
      const ended = (from: number) => results.slice(from).find((x) => x.outcome !== "running");

      // Calibration: one attempt without a yield gives the span of the random times.
      const first = await attempt(0);
      await until(() => ended(first.from) !== undefined, "calibration end", END_WAIT_MS);
      expect(ended(first.from)!.outcome).toBe("fetched");
      const span = performance.now() - first.started;
      expect(locks(gitDir)).toEqual([]);
      await service.revokeTrust(r.repositoryId, first.trustId);

      let late = 0;
      const withLocks: { n: number; delay: number; files: string[] }[] = [];
      for (let n = 1; n <= YIELDS; n++) {
        const a = await attempt(n);
        const delay = Math.random() * span;
        await Bun.sleep(delay);
        const revoked = await service.revokeTrust(r.repositoryId, a.trustId);
        expect([revoked.state, revoked.code]).toEqual(["succeeded", undefined]);
        await until(() => ended(a.from) !== undefined, "background end", END_WAIT_MS);
        const outcome = ended(a.from)!.outcome;
        expect(["stopped", "fetched"]).toContain(outcome);
        if (outcome === "fetched") late++;
        const files = locks(gitDir);
        if (files.length > 0) {
          withLocks.push({ n, delay: Math.round(delay), files });
          // The product never deletes a lock file (constitution I). The probe removes it from its own fixture, so the next attempt starts clean.
          for (const f of files) rmSync(join(gitDir, f));
        }
      }
      console.log(`OBSERVATION ${TASK} P5: attempts ${YIELDS}, span ${Math.round(span)} ms, yields that stopped a running fetch ${YIELDS - late}, fetches that ended before the yield ${late}`);
      console.log(`OBSERVATION ${TASK} P5: attempts with a lock file ${withLocks.length} of ${YIELDS}: ${JSON.stringify(withLocks)}`);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: (x) => void results.push(x) } },
  );
}, 3_600_000);
