// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 023 T043: interactive rebase of a WSL repository (spec FR-050, SC-001, SC-011; plan.md D5, D8, D9, D11). `Local: WSL`, alone.
// Run it only in `Ubuntu-26.04`. Never set `ARBARETO_WSL_ORDER_DISTROS`. Never run `wsl --shutdown`, `--terminate`, or `--unregister`.
// The oracle is the distro Git's own `git rebase -i` on a `cp -a` copy. Each path of a repository and the state folder hold a space and a non-ASCII letter.
// Control: write the plan on the Windows side. The case that reads the plan inside the distro must fail.

import { expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { WSL_STATE_HOME } from "../git/bun-runner";
import { outcome, readOk, SUCCEEDED } from "../git/hunk-harness";
import { reviewRebase, sendRun, startRebase, type Row } from "../git/rebase-oracle";
import { gitRun, type GitHost } from "../git/remote-fixtures";
import type { Service } from "../git/service-harness";
import { reviewed, reviewSync, sendSync, until } from "../git/sync-harness";
import { sh } from "./fixtures";
import { AFTER_CLOSE_MS, hostOf, open, RESPONSE_MS, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import { listScopes, pgrep, uncPath, type WslHost } from "./wsl-host";

for (const module of ["interactive-rebase", "rebase-state", "sync-integrate", "wsl-files"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./interactive-rebase-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

type Commit = { file: string; text: string; message: string };
type Result = Record<string, unknown> & { outcome?: string; rebase?: Record<string, unknown> };
interface Repos {
  root: string;
  app: string;
  base: string;
  ids: string[];
}

let made = 0;
const text = (g: GitHost, repo: string, args: string[], allowExit = [0]) => gitRun(g, repo, args, { allowExit }).stdout.toString("utf8");
const tip = (g: GitHost, repo: string) => text(g, repo, ["rev-parse", "refs/heads/main"]).trim();
const subjects = (g: GitHost, r: Repos) => text(g, r.app, ["log", "--reverse", "--format=%s", `${r.base}..HEAD`]).trim().split("\n");
const files = (names: string[]): Commit[] => names.map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));

// A repository in the distro: base, then one commit per entry.
function repos(g: GitHost, commits: readonly Commit[]): Repos {
  const root = `${g.root}/f023 гілка ${++made}`;
  const app = `${root}/app repo`;
  gitRun(g, g.root, ["init", "-q", "-b", "main", app]);
  gitRun(g, app, ["commit", "-q", "--allow-empty", "-m", "base"]);
  const base = tip(g, app);
  const ids = commits.map((c) => {
    g.write(`${app}/${c.file}`, c.text);
    gitRun(g, app, ["add", "--", c.file]);
    gitRun(g, app, ["commit", "-q", "--cleanup=verbatim", "-m", c.message]);
    return tip(g, app);
  });
  return { root, app, base, ids };
}

// Git's own run on `repo`: the sequence editor copies the todo, and the editor copies the message of the last `done` ID.
function ownRebase(g: GitHost, repo: string, base: string, rows: readonly Row[], messages: Record<string, string>): void {
  const dir = `${repo} editors`;
  g.write(`${dir}/todo`, rows.map((r) => `${r.action} ${r.oid}\n`).join(""));
  for (const [oid, message] of Object.entries(messages)) g.write(`${dir}/messages/${oid}`, message);
  g.write(`${dir}/seq.sh`, `#!/bin/sh\ncp '${dir}/todo' "$1"\n`);
  g.write(`${dir}/ed.sh`, `#!/bin/sh\nfile=$1\nset -- $(tail -n 1 .git/rebase-merge/done)\n[ ! -f '${dir}/messages/'"$2" ] || cp '${dir}/messages/'"$2" "$file"\n`);
  const env = { GIT_SEQUENCE_EDITOR: `'${dir}/seq.sh'`, GIT_EDITOR: `'${dir}/ed.sh'` };
  gitRun(g, repo, ["rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--no-autostash", "--empty=stop", "--end-of-options", base], { env });
}

// Plan.md D15 compare: the tree, the parent count, the author, and the message of each commit after the base.
const commitsAfter = (g: GitHost, repo: string, base: string) =>
  text(g, repo, ["log", "--reverse", "--topo-order", "-z", "--format=%T%x01%an <%ae> %aI%x01%P%x01%B", `${base}..HEAD`])
    .split("\0")
    .filter((r) => r !== "")
    .map((r) => r.split("\x01").map((part, i) => (i === 2 ? part.split(" ").length : part)));

// Each case starts without a state folder in the distro.
function fresh(w: WslHost): GitHost {
  sh(w, 'rm -rf -- "$1"', [WSL_STATE_HOME(w.folder)]);
  return hostOf(w);
}
const plansOf = (w: WslHost) => `${WSL_STATE_HOME(w.folder)}/arbareto/rebase-plans`;
const distroPlans = (w: WslHost) => Buffer.from(sh(w, '[ ! -e "$1" ] || ls -1 -- "$1"', [plansOf(w)]).bytes).toString("utf8").split("\n").filter((n) => n !== "");
const windowsPlans = (s: Service) => (existsSync(s.runner.rebasePlans) ? readdirSync(s.runner.rebasePlans) : []);
const plans = (s: Service, w: WslHost) => ({ windows: windowsPlans(s), distro: distroPlans(w) });
const NONE = { windows: [], distro: [] };

const start = async (s: Service, w: WslHost, r: Repos, rows: readonly Row[], messages: { oid: string; text: string }[] = []) => {
  const { review, run } = await startRebase(s, uncPath(w, r.app), r.base, rows, messages);
  expect({ ...outcome(review), result: review.state === "succeeded" ? null : review.result }).toEqual({ ...SUCCEEDED, result: null } as never);
  return run as { state: string; code?: string; result: Result };
};
async function target(s: Service, w: WslHost, r: Repos) {
  const registered = await open(s, w, r.app);
  return { ...registered, generation: (await readOk(s, registered.repositoryId)).generation };
}
async function act(s: Service, w: WslHost, r: Repos, action: "continue" | "skip" | "abort") {
  const t = await target(s, w, r);
  return s.response<Result>(sendSync(s, t, (await reviewed(s, t, { action })).syncReviewToken), RESPONSE_MS);
}
const facts = async (s: Service, w: WslHost, r: Repos) => (await readOk(s, (await open(s, w, r.app)).repositoryId)) as unknown as { operationState: string; rebase?: Record<string, unknown> };

const HOOK_START_MS = 120_000;
const hook = (g: GitHost, r: Repos, name: string, body: string) => g.write(`${r.app}/.git/hooks/${name}`, `#!/bin/sh\n${body}`);

W("T043 SC-001, SC-011: reorder, squash, reword, and drop equal the distro Git's own rebase, and the plan of mode 0700 lies inside the distro", async (w) => {
  const g = fresh(w);
  const home = sh(w, 'cd -- "$HOME" && [ ! -e .local/state/arbareto ] || ls -1R .local/state/arbareto').bytes;
  const r = repos(g, files(["a", "b", "c", "d", "e"]));
  const own = `${r.root}/own`;
  g.copy(r.app, own);
  const [a, b, c, d, e] = r.ids as [string, string, string, string, string];
  const rows: Row[] = [{ oid: c, action: "pick" }, { oid: a, action: "pick" }, { oid: b, action: "squash" }, { oid: d, action: "drop" }, { oid: e, action: "reword" }];
  const messages = { [b]: "alpha та beta\n\n  body \\ $HOME `x`\n", [e]: "# kept? \"e\"\nепсилон\n" };
  let service: Service | null = null;
  let seen: Record<string, unknown> = {};
  await withWsl(w, "t043-oracle", async (s) => {
    service = s;
    const run = await start(s, w, r, rows, Object.entries(messages).map(([oid, message]) => ({ oid, text: message })));
    expect(run).toEqual({ ...SUCCEEDED, result: { action: "interactive-rebase", outcome: "done", oldTip: e, newTip: tip(g, r.app) } } as never);
    expect(plans(s, w)).toEqual(NONE);
  }, {
    rebaseCheckpoint: () => {
      const [id] = windowsPlans(service!) as [string];
      const folder = `${plansOf(w)}/${id}`;
      const list = Buffer.from(sh(w, 'cd -- "$1" && find . -printf "%m %u %P\\n" | sort -k3', [folder]).bytes).toString("utf8").trim().split("\n");
      const user = Buffer.from(sh(w, "id -un").bytes).toString("utf8").trim();
      const windows = join(service!.runner.rebasePlans, id);
      seen = {
        distro: distroPlans(w),
        list,
        expected: [["700", ""], ["700", "commands"], ["600", "editor.sh"], ["600", "expect"], ["600", "id"], ["700", "messages"], ...[b, e].sort().map((oid) => ["600", `messages/${oid}`]), ["600", "rebase-dir"], ["600", "todo"]].map(([mode, name]) => `${mode} ${user} ${name}`.trimEnd()),
        message: g.read(`${folder}/messages/${b}`)?.toString("utf8"),
        rebaseDir: g.read(`${folder}/rebase-dir`)?.toString("utf8"),
        // The Windows record holds no message text and no program.
        windows: readdirSync(windows).sort(),
        texts: readdirSync(join(windows, "messages")).map((oid) => readFileSync(join(windows, "messages", oid), "utf8")),
        id,
      };
    },
  });
  expect(seen.distro).toEqual([seen.id]);
  expect((seen.list as string[]).map((line) => line.trimEnd())).toEqual(seen.expected as string[]);
  expect(seen.message).toBe(messages[b]!);
  expect(seen.rebaseDir).toBe(`${r.app}/.git/rebase-merge\n`);
  expect(seen.windows).toEqual(["commands", "messages", "meta.json", "offered", "wsl-folder"]);
  expect(seen.texts).toEqual(["", ""]);
  ownRebase(g, own, r.base, rows, messages);
  expect(commitsAfter(g, r.app, r.base)).toEqual(commitsAfter(g, own, r.base));
  expect(text(g, r.app, ["status", "--porcelain"])).toBe("");
  // The double isolates the state folder, so the case leaves the folder of the user alone.
  expect(sh(w, 'cd -- "$HOME" && [ ! -e .local/state/arbareto ] || ls -1R .local/state/arbareto').bytes).toEqual(home);
});

W("T043: an Edit stop, a conflict at a Reword, and Continue give the stop facts, and the typed message is delivered", async (w) => {
  const g = fresh(w);
  const r = repos(g, [...files(["a"]), { file: "f.txt", text: "one\n", message: "one\n" }, { file: "f.txt", text: "two\n", message: "two\n" }, ...files(["z"])]);
  const [a, one, two, z] = r.ids as [string, string, string, string];
  await withWsl(w, "t043-stops", async (s) => {
    const run = await start(s, w, r, [{ oid: a, action: "edit" }, { oid: two, action: "reword" }, { oid: z, action: "pick" }, { oid: one, action: "drop" }], [{ oid: two, text: "typed\n" }]);
    const base = { own: true, planPresent: true, branch: "refs/heads/main" };
    const edit = { kind: "edit", stopped: { oid: a, title: "a" }, step: { n: 1, m: 4 }, kept: true, ...base };
    expect({ state: run.state, outcome: run.result.outcome, rebase: run.result.rebase }).toEqual({ state: "failed-with-effects", outcome: "stopped", rebase: edit });
    expect((await facts(s, w, r)).rebase).toEqual(edit);
    expect(plans(s, w)).toMatchObject({ windows: [expect.any(String)], distro: windowsPlans(s) });

    const conflict = (await act(s, w, r, "continue")).result!;
    expect(conflict).toMatchObject({ outcome: "stopped", stopCommits: { before: a, after: two }, rebase: { kind: "conflict", stopped: { oid: two }, ...base } });
    g.write(`${r.app}/f.txt`, "two\n");
    gitRun(g, r.app, ["add", "--", "f.txt"]);
    const done = await act(s, w, r, "continue");
    expect({ ...outcome(done), result: done.result }).toEqual({ ...SUCCEEDED, result: { action: "continue", outcome: "done", oldTip: z, newTip: tip(g, r.app) } } as never);
    expect(subjects(g, r)).toEqual(["a", "typed", "z"]);
    expect(plans(s, w)).toEqual(NONE);
  });
});

for (const mine of [false, true])
  W(`T043: after a failed Reword amend, ${mine ? "a commit of the user makes messagesMaybeMissing name the row until the end" : "Continue delivers the message"}, and Skip ends the rebase`, async (w) => {
    const g = fresh(w);
    const r = repos(g, files(["a", "b", "c"]));
    const [a, b, c] = r.ids as [string, string, string];
    // Git runs `commit-msg` after the editor. So the program offers the message of a commit that fails.
    hook(g, r, mine ? "commit-msg" : "pre-commit", "[ ! -f .git/block ]\n");
    g.write(`${r.app}/.git/block`, "");
    await withWsl(w, `t043-reword-${mine}`, async (s) => {
      expect((await s.approveTrust((await open(s, w, r.app)).repositoryId, "rebase")).state).toBe("succeeded");
      const run = await start(s, w, r, [{ oid: a, action: "reword" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }], [{ oid: a, text: "typed\n" }]);
      expect(run.result).toMatchObject({ outcome: "stopped", rebase: { kind: "stopped", stopped: { oid: a } } });
      expect(run.result.rebase).not.toHaveProperty("messagesMaybeMissing");
      sh(w, 'rm -- "$1"', [`${r.app}/.git/block`]);
      if (mine) gitRun(g, r.app, ["commit", "-q", "--allow-empty", "-m", "mine"]);
      const lost = mine ? { messagesMaybeMissing: [a] } : {};
      const next = (await act(s, w, r, "continue")).result!;
      const edit = { kind: "edit", stopped: { oid: b, title: "b" }, step: { n: 2, m: 3 }, kept: true, own: true, planPresent: true, branch: "refs/heads/main", ...lost };
      expect({ stopCommits: next.stopCommits, rebase: next.rebase }).toEqual({ stopCommits: { before: a, after: b, advanced: true }, rebase: edit });
      expect((await facts(s, w, r)).rebase).toEqual(edit);
      const last = await act(s, w, r, "skip");
      expect({ ...outcome(last), result: last.result }).toEqual({ ...SUCCEEDED, result: { action: "skip", outcome: "done", oldTip: c, newTip: tip(g, r.app), ...lost } } as never);
      expect(subjects(g, r)).toEqual(mine ? ["a", "mine", "b", "c"] : ["typed", "b", "c"]);
      expect(plans(s, w)).toEqual(NONE);
    });
  });

W("T043: Abort of a stopped rebase restores the branch and removes both parts of the plan", async (w) => {
  const g = fresh(w);
  const r = repos(g, files(["a", "b"]));
  const [a, b] = r.ids as [string, string];
  await withWsl(w, "t043-abort", async (s) => {
    const run = await start(s, w, r, [{ oid: b, action: "edit" }, { oid: a, action: "reword" }], [{ oid: a, text: "secret\n" }]);
    expect(run.result.outcome).toBe("stopped");
    const done = await act(s, w, r, "abort");
    expect({ ...outcome(done), tip: tip(g, r.app), head: text(g, r.app, ["symbolic-ref", "HEAD"]).trim() }).toEqual({ ...SUCCEEDED, tip: b, head: "refs/heads/main" } as never);
    expect((await facts(s, w, r)).operationState).toBe("normal");
    expect(plans(s, w)).toEqual(NONE);
  });
});

W("T043 FR-037: a branch move after the plan write gives STALE_REVIEW and changes nothing", async (w) => {
  const g = fresh(w);
  const r = repos(g, files(["a", "b"]));
  const [a, b] = r.ids as [string, string];
  await withWsl(w, "t043-stale", async (s) => {
    const run = await start(s, w, r, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }]);
    expect(run).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "interactive-rebase", reason: "range-changed" } } as never);
    expect(subjects(g, r)).toEqual(["a", "b", "outside"]);
    expect((await facts(s, w, r)).operationState).toBe("normal");
    expect(plans(s, w)).toEqual(NONE);
  }, { rebaseCheckpoint: () => void gitRun(g, r.app, ["commit", "-q", "--allow-empty", "-m", "outside"]) });
});

W("T043 SC-005: Cancel in the plan step starts no rebase and removes the plan from the distro", async (w) => {
  const g = fresh(w);
  const r = repos(g, files(["a", "b"]));
  const [a, b] = r.ids as [string, string];
  let cancel: (() => Promise<unknown>) | null = null;
  await withWsl(w, "t043-cancel-plan", async (s) => {
    const { repositoryId, review } = await reviewRebase(s, uncPath(w, r.app), r.base, [{ oid: b, action: "reword" }, { oid: a, action: "pick" }], [{ oid: b, text: "secret\n" }]);
    const requestId = sendRun(s, repositoryId, review);
    cancel = async () => {
      expect(distroPlans(w).length).toBe(1);
      await s.cancel(await s.operationId(requestId));
    };
    const response = await s.response<Result>(requestId, RESPONSE_MS);
    expect({ state: response.state, outcome: response.result?.outcome }).toEqual({ state: "canceled", outcome: "not-started" });
    expect(s.runner.calls.some((call) => call.arguments.includes("rebase"))).toBe(false);
    expect({ tip: tip(g, r.app), ...plans(s, w) }).toEqual({ tip: b, ...NONE });
  }, { rebaseCheckpoint: async () => void (await cancel!()) });
});

// sequencer.c `checkout_onto` runs `post-checkout` after it writes `rebase-merge`. The kill of each scope of the operation ends its processes as a stopped distro does.
for (const ending of ["cancel", "killed"] as const)
  W(`T043 SC-005: ${ending === "cancel" ? "Cancel" : "a kill of all distro processes of the operation"} in the Git step gives the stop that Git left, and no process remains; the next Start removes the plan of the ended rebase`, async (w) => {
    const g = fresh(w);
    const r = repos(g, files(["a", "b"]));
    const [a, b] = r.ids as [string, string];
    const pidFile = `${r.root}/hook.pid`;
    hook(g, r, "post-checkout", `[ ! -f .git/hold ] || { echo $$ > '${pidFile}'; exec /usr/bin/sleep 600; }\n`);
    g.write(`${r.app}/.git/hold`, "");
    await withWsl(w, `t043-git-${ending}`, async (s) => {
      expect((await s.approveTrust((await open(s, w, r.app)).repositoryId, "rebase")).state).toBe("succeeded");
      const rows: Row[] = [{ oid: b, action: "reword" }, { oid: a, action: "pick" }];
      const messages = [{ oid: b, text: "secret\n" }];
      const { repositoryId, review } = await reviewRebase(s, uncPath(w, r.app), r.base, rows, messages);
      expect(outcome(review)).toEqual(SUCCEEDED);
      const requestId = sendRun(s, repositoryId, review);
      const operationId = await s.operationId(requestId);
      await until(() => /^\d+\n$/.test(g.read(pidFile)?.toString("utf8") ?? ""), "hook start", HOOK_START_MS);
      if (ending === "cancel") await s.cancel(operationId);
      else sh(w, 'systemctl --user kill --signal=SIGKILL -- "$1"', [`arbareto-${operationId}-*.scope`]);
      const response = await s.response<Result>(requestId, RESPONSE_MS);
      expect({ state: response.state, outcome: response.result?.outcome }).toEqual({ state: "failed-with-effects", outcome: "stopped" });
      await Bun.sleep(AFTER_CLOSE_MS);
      expect({ processes: pgrep(w, operationId), scopes: listScopes(w) }).toEqual({ processes: [], scopes: [] });
      expect((await facts(s, w, r)).operationState).toBe("rebasing");

      sh(w, 'rm -- "$1"', [`${r.app}/.git/hold`]);
      gitRun(g, r.app, ["rebase", "--abort"]);
      const left = windowsPlans(s);
      expect(distroPlans(w)).toEqual(left);
      expect(left.length).toBe(1);
      expect((await start(s, w, r, rows, messages)).result.outcome).toBe("done");
      expect(plans(s, w)).toEqual(NONE);
      expect(subjects(g, r)).toEqual(["secret", "a"]);
    });
  });

W("T044: a plan folder that is gone from the distro refuses Continue and Skip with rebase-plan-missing, and Abort works", async (w) => {
  const g = fresh(w);
  const r = repos(g, files(["a", "b"]));
  const [a, b] = r.ids as [string, string];
  await withWsl(w, "t044-gone", async (s) => {
    expect((await start(s, w, r, [{ oid: a, action: "edit" }, { oid: b, action: "pick" }])).result.outcome).toBe("stopped");
    expect((await facts(s, w, r)).rebase).toMatchObject({ kind: "edit", own: true, planPresent: true });
    expect(distroPlans(w)).toEqual(windowsPlans(s));
    sh(w, 'rm -r -- "$1"', [`${plansOf(w)}/${distroPlans(w)[0]!}`]);
    expect((await facts(s, w, r)).rebase).toMatchObject({ kind: "edit", own: true, planPresent: false });
    for (const action of ["continue", "skip"]) {
      const refused = await reviewSync(s, await target(s, w, r), { action });
      expect({ action, ...outcome(refused), result: refused.result }).toEqual({ action, state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "rebase-plan-missing" } } as never);
    }
    expect(outcome(await act(s, w, r, "abort"))).toEqual(SUCCEEDED);
    expect(tip(g, r.app)).toBe(b);
  });
});

W("T044: a plan write that fails in the distro starts no rebase and ends with GIT_FAILED, and the next Start removes the record", async (w) => {
  const g = fresh(w);
  const r = repos(g, files(["a", "b"]));
  const [a, b] = r.ids as [string, string];
  const arbareto = `${WSL_STATE_HOME(w.folder)}/arbareto`;
  sh(w, 'mkdir -p -- "$(dirname -- "$1")"; rm -rf -- "$1"; : > "$1"', [arbareto]);
  try {
    await withWsl(w, "t044-write", async (s) => {
      const rows: Row[] = [{ oid: b, action: "reword" }, { oid: a, action: "pick" }];
      const messages = [{ oid: b, text: "secret\n" }];
      const run = await start(s, w, r, rows, messages);
      expect(run).toEqual({ state: "failed", code: "GIT_FAILED", result: { action: "interactive-rebase", outcome: "not-started" } } as never);
      expect(s.runner.calls.some((call) => call.arguments.includes("rebase"))).toBe(false);
      expect(tip(g, r.app)).toBe(b);
      // The removal has no proof that the distro holds no plan, so the record stays. It holds no message text.
      const [left] = windowsPlans(s) as [string];
      expect(readFileSync(join(s.runner.rebasePlans, left, "messages", b), "utf8")).toBe("");
      sh(w, 'rm -- "$1"', [arbareto]);
      expect((await start(s, w, r, rows, messages)).result.outcome).toBe("done");
      expect(plans(s, w)).toEqual(NONE);
    });
  } finally {
    sh(w, 'rm -rf -- "$1"', [arbareto]);
  }
});

W("T044: a Start removes only the ended plans of its own worktree", async (w) => {
  const g = fresh(w);
  const r = repos(g, files(["a", "b"]));
  const [a, b] = r.ids as [string, string];
  gitRun(g, r.root, ["init", "-q", "other"]);
  await withWsl(w, "t044-sweep", async (s) => {
    const gitDirectory = uncPath(w, `${r.app}/.git`);
    const ended = Bun.spawnSync(["cmd.exe", "/c", "exit"]).pid;
    const cases = { ended: { gitDirectory, servicePid: ended }, live: { gitDirectory, servicePid: process.ppid }, other: { gitDirectory: uncPath(w, `${r.root}/other/.git`), servicePid: ended } };
    const ids = Object.fromEntries(Object.entries(cases).map(([name, meta]) => {
      const planId = crypto.randomUUID();
      mkdirSync(join(s.runner.rebasePlans, planId), { recursive: true });
      writeFileSync(join(s.runner.rebasePlans, planId, "meta.json"), JSON.stringify({ planId, wsl: w.distro, ...meta }));
      sh(w, 'mkdir -p -- "$1/messages" && echo secret > "$1/messages/x"', [`${plansOf(w)}/${planId}`]);
      return [name, planId];
    }));
    expect((await start(s, w, r, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }])).result.outcome).toBe("done");
    const kept = [ids.live!, ids.other!].sort();
    expect(plans(s, w)).toEqual({ windows: kept, distro: kept });
    for (const id of kept) sh(w, 'rm -r -- "$1"', [`${plansOf(w)}/${id}`]);
  });
});
