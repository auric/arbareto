// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T041: the budgets of plan.md "Budgets" in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`.
// SC-004: the Enter key on Remove submodule… to the first frame with the available confirm button. The submodule has 10,000 files.
// SC-005: the first key goes out right after the panel or the confirmation shows. The time runs from its `keydown` to the first frame with its effect.
// UI stall: a main-thread task above 50 ms (W3C Long Tasks) between the Enter key and the open confirmation.
// The cold run is the first observe of a new app session. A cold run after a reboot is unverified.
// The Remove leftovers confirmation needs a failed Add, so this file does not measure it.
// Control: a wait of 1 s in the `submodule-remove` review must fail SC-004.

import { describe, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { MOD, showReferences } from "./cdp";
import { caseTimeout, focusOn, js, packaged, press, r1, RUNS, stalls, startSampler, STEP_LIMIT_MS, timed } from "./path-tree-perf";
import { buttonIn, holds, judge, menuTo, NOTHING_OPEN, outcomeShown, panel, series, titled, toButton, usable } from "./perf-page";

for (const source of ["./perf-page.ts", "./path-tree-perf.ts", "../../src/frontend/submodules/manage.tsx", "../../src/frontend/submodules/SubmoduleConfirm.tsx", "../../src/frontend/submodules/AddSubmodulePanel.tsx"]) printOrigin(source, import.meta.dir);

const FILES = 10_000;
const SC004_MS = 500;
const SC005_MS = 100;

// ---- App texts (src/frontend/submodules/texts.ts) ----

const ROW_MENU = (path: string) => `Actions for ${path}`;
const GROUP = `[...document.querySelectorAll('[data-slot=submodules-group]')].find((g) => g.checkVisibility())`;
const row = (path: string) => `(${GROUP})?.querySelector(${js(`[data-path="${path}"]`)})`;
const ADD = `(${GROUP})?.querySelector('[data-submodules-add]')`;
const ADD_PANEL = panel("Add submodule");
const fieldOf = (label: string) => `([...((${ADD_PANEL})?.querySelectorAll('label') ?? [])].find((l) => l.textContent === ${js(label)})?.control ?? null)`;
const CONFIRMS = [
  { what: "Remove", path: "big", item: "Remove submodule…", title: "Remove submodule big?", button: "Remove submodule" },
  { what: "Synchronize", path: "big", item: "Synchronize URL…", title: "Synchronize the URL of big?", button: "Synchronize" },
  { what: "Initialize", path: "lib", item: "Initialize…", title: "Initialize submodule lib?", button: "Initialize" },
];

describe.skipIf(process.platform !== "win32")("025 T041 packaged submodule budgets", () => {
  const { reason, session, end } = packaged();
  const g = (repo: string, args: string[], input?: string) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, input === undefined ? {} : { input: Buffer.from(input) }).toString("utf8").trim();

  let builds = 0;
  // big: a checked-out submodule of FILES files. lib: committed and deinitialized, so its row offers Initialize.
  function build(): { repo: string; top: string; head: string; url: string } {
    const root = fixtureDir(`f025-perf-${++builds}`);
    const url = join(root, "big.git").replaceAll("\\", "/");
    const repo = join(root, "repo");
    g(root, ["init", "-q", "--bare", "-b", "main", url]);
    const files = Array.from({ length: FILES }, (_, i) => `M 100644 inline d${String(i % 100).padStart(2, "0")}/f${String(i).padStart(5, "0")}.txt\ndata 6\n${String(i).padStart(5, "0")}\n`).join("");
    g(join(root, "big.git"), ["fast-import", "--quiet"], `commit refs/heads/main\ncommitter Arbareto Fixture <fixture@arbareto.invalid> 1577836800 +0000\ndata 3\nbig\n${files}`);
    g(root, ["init", "-q", "-b", "main", repo]);
    writeFileSync(join(repo, "a.txt"), "a\n");
    g(repo, ["add", "--", "a.txt"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
    for (const path of ["big", "lib"]) g(repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", "--", url, path]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "submodules"]);
    g(repo, ["submodule", "--quiet", "deinit", "-f", "--", "lib"]);
    return { repo, top: g(repo, ["rev-parse", "--show-toplevel"]), head: g(repo, ["rev-parse", "HEAD"]), url };
  }

  // This case starts no app.
  test.skipIf(GIT === null)(
    "fixture: big is checked out with 10,000 files, and lib is not initialized",
    () => {
      const w = build();
      const status = g(w.repo, ["submodule", "status"]).split("\n").map((l) => l.trim());
      expect({ files: g(join(w.repo, "big"), ["ls-files"]).split("\n").length, clean: g(w.repo, ["status", "--porcelain"]), lib: status.some((l) => l.startsWith("-") && l.endsWith(" lib")) }).toEqual({ files: FILES, clean: "", lib: true });
    },
    230_000,
  );

  test.skipIf(reason !== null)(
    `SC-004, SC-005: the Remove confirmation of a ${FILES}-file submodule opens within ${SC004_MS} ms, cold and warm (median of ${RUNS}); the first key after each open acts within ${SC005_MS} ms; no UI stall above 50 ms during an observe; the Add run is recorded`,
    async () => {
      const w = build();
      // Git 2.38.1 (CVE-2022-39253): a submodule clone of a local path needs `protocol.file.allow` `always`.
      const s = await session("f025", w.repo, w.top, w.head, true, { prepare: (env) => appendFileSync(env.set.GIT_CONFIG_GLOBAL, '[protocol "file"]\n\tallow = always\n') });
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await showReferences(s.c, STEP_LIMIT_MS);
        for (const { what, path, item, title, button } of CONFIRMS) {
          const opens: number[] = [];
          const keys: number[] = [];
          const long: number[] = [];
          const confirm = buttonIn(titled(title), button);
          await series(s, sampler, `025 ${what} observe`, async () => {
            for (let run = 0; run <= RUNS; run++) {
              await focusOn(s.c, row(path), `the ${path} row`);
              await menuTo(s.c, ROW_MENU(path), item);
              await stalls(s.c);
              const [open] = await timed(s.c, `025 ${what} run ${run}`, [usable(confirm)], () => press(s.c, "Enter"));
              // Cancel has the first focus. Tab moves it to the confirm button.
              const [key] = await timed(s.c, `025 ${what} first key ${run}`, [`document.activeElement === (${confirm})`], () => press(s.c, "Tab"));
              long.push(...(await stalls(s.c)));
              opens.push(open!);
              keys.push(key!);
              await press(s.c, "Escape");
              await holds(s.c, "the closed confirmation", NOTHING_OPEN);
            }
          });
          if (what === "Remove") {
            judge(failures, "SC-004 Remove cold", opens.slice(0, 1), { max: SC004_MS });
            judge(failures, "SC-004 Remove warm", opens.slice(1), { median: SC004_MS });
          } else judge(failures, `${what} open (record only)`, opens, {});
          judge(failures, `SC-005 ${what} first key`, keys, { max: SC005_MS });
          console.log(`OBSERVATION PERF: 025 ${what}: UI stalls during the observes, ms ${js(long.map(r1))}`);
          if (long.length > 0) failures.push(`${what}: ${long.length} UI stalls above 50 ms`);
        }

        const keys: number[] = [];
        for (let run = 0; run <= RUNS; run++) {
          await toButton(s.c, ADD, "Add submodule");
          await press(s.c, "Enter");
          await holds(s.c, "the focused URL field", `${fieldOf("URL")} !== null && document.activeElement === ${fieldOf("URL")}`);
          const [key] = await timed(s.c, `025 Add first key ${run}`, [`${fieldOf("URL")}?.value === 'x'`], () => press(s.c, "x"));
          keys.push(key!);
          await press(s.c, "Escape");
          await holds(s.c, "the closed Add panel", `!(${ADD_PANEL})`);
        }
        judge(failures, "SC-005 Add first key", keys, { max: SC005_MS });

        // The Add run has no budget. The record holds its time, CPU, and memory.
        await series(s, sampler, "025 Add run", async () => {
          await toButton(s.c, ADD, "Add submodule");
          await press(s.c, "Enter");
          await holds(s.c, "the focused URL field", `${fieldOf("URL")} !== null && document.activeElement === ${fieldOf("URL")}`);
          await s.c.send("Input.insertText", { text: w.url });
          await focusOn(s.c, fieldOf("Path"), "the Path field");
          await s.c.send("Input.insertText", { text: "added" });
          const limit = 5 * STEP_LIMIT_MS;
          const [ms] = await timed(s.c, "025 Add run", [outcomeShown("Added submodule added. Commit the change to finish.")], () => press(s.c, "Enter", MOD.Ctrl), limit);
          console.log(`OBSERVATION PERF: 025 Add run of ${FILES} files: ${r1(ms!)} ms`);
        });
        expect(g(w.repo, ["ls-files", "--stage", "--", "added"])).toStartWith("160000 ");
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(25),
  );
});
