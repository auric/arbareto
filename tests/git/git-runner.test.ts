// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T233 (contract §6 "Process fields", §11 "Process launch"): the measured `wsl.exe` command line of a WSL Git process.
// The oracle is the argument array that the shell builds in `src-tauri/src/wsl.rs` `git_command` and `wrapped`.

import { describe, expect, test } from "bun:test";
import wslProcess from "../../src/contracts/wsl-process.json";
import { WINDOWS_COMMAND_LINE_UNITS } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { commandLineUnits, exitKind, firstEnd, isDeadlineStop, settleSteps, unitBatches, wslCommandLineUnits, type EnvironmentPolicy, type GitExit, type WslLaunch } from "../../src/git-service/git-runner";
import { gitlinkPatchArgs, indexEntryPathArgs, statusArgs } from "../../src/git-service/commands";
import { gitlinkBatches } from "../../src/git-service/submodule-review";

printOrigin("../../src/git-service/git-runner.ts", import.meta.dir);
printOrigin("../../src/git-service/submodule-review.ts", import.meta.dir);

const LAUNCH: WslLaunch = {
  wslExecutable: "C:\\Windows\\System32\\wsl.exe",
  distro: "Ubuntu-26.04",
  git: "/usr/bin/git",
  systemdRun: "/usr/bin/systemd-run",
  systemctl: "/usr/bin/systemctl",
  setsid: "/usr/bin/setsid",
  noexpand: true,
};
const OPERATION = "0b6f2f3e-5d43-4c47-9a39-2f1d4b0c1e77";
const ROOT = "/home/u/repo with space";

describe("wslCommandLineUnits (contract §6 \"Process fields\")", () => {
  // T378: the 7th wrapper argument `noexp` is `1` when the probe fact `noexpand` is 0, and empty otherwise.
  // The binding holds the widest inode and file-system ID (contract §6 "Repository binding").
  test("it measures the shell argument array with the widest unit number and the noexp argument", () => {
    const args = ["--no-lazy-fetch", "diff-files", "-p", "--", "a b", 'q"uote\\'];
    for (const [noexpand, noexp] of [[true, "1"], [false, ""]] as const) {
      const shell = [
        "--distribution", LAUNCH.distro, "--cd", "/", "--exec", "/bin/sh", "-c", wslProcess.wrapper.join("\n"), "sh",
        "bind", "/usr/bin/stat", ROOT, "18446744073709551615 ef53:ffffffffffffffff",
        `arbareto-${OPERATION}-4294967295.scope`, "read", "", LAUNCH.systemdRun, LAUNCH.systemctl, LAUNCH.setsid, noexp, LAUNCH.git,
        "--no-lazy-fetch", "-C", ROOT, ...args.slice(1),
      ];
      const units = wslCommandLineUnits({ ...LAUNCH, noexpand }, OPERATION, "read", "", ROOT, args);
      expect({ noexpand, units }).toEqual({ noexpand, units: commandLineUnits(LAUNCH.wslExecutable, shell) });
      expect(units - commandLineUnits(LAUNCH.git, args)).toBeGreaterThan(wslProcess.wrapper.join("\n").length);
    }
  });

  test("the diff-files batches split under the measure, so a list that fits the Windows measure takes two WSL batches", () => {
    const wrapper = wslProcess.wrapper.join("\n").length;
    // Each path is long enough that the WSL overhead pushes the second half into a new batch.
    const paths = Array.from({ length: 4 }, (_, i) => `${i}`.padEnd(Math.floor((WINDOWS_COMMAND_LINE_UNITS - wrapper) / 4), "x"));
    const windows = gitlinkBatches(paths, (args) => commandLineUnits(LAUNCH.git, args));
    const wsl = gitlinkBatches(paths, (args) => wslCommandLineUnits(LAUNCH, OPERATION, "read", "", ROOT, args));
    expect({ windows: windows.length, wsl: wsl.length, all: wsl.flat() }).toEqual({ windows: 1, wsl: 2, all: paths });
    for (const batch of wsl) expect(wslCommandLineUnits(LAUNCH, OPERATION, "read", "", ROOT, gitlinkPatchArgs(batch))).toBeLessThanOrEqual(WINDOWS_COMMAND_LINE_UNITS);
  });
});

// T399, contract §5 "Deadline outcomes" and §6 "Process replies": a deadline closes the operation Job. Each sibling then ends with `exitCode` null and no `deadline`.
describe("exitKind (contract §6 \"Process replies\" and \"Byte caps\")", () => {
  const rows: [GitExit, EnvironmentPolicy, boolean, ReturnType<typeof exitKind>][] = [
    [{ exitCode: null, activeDescendants: null, deadline: "deadline" }, "read", false, "deadline"],
    [{ exitCode: 1, activeDescendants: 0, deadline: "inactivity" }, "network", false, "deadline"],
    [{ exitCode: null, activeDescendants: null, deadline: "ceiling", diagnosticLimit: true }, "mergetool", true, "deadline"],
    [{ exitCode: null, activeDescendants: null, diagnosticLimit: true }, "read", true, "diagnosticLimit"],
    [{ exitCode: 0, activeDescendants: 0 }, "read", false, "exited"],
    [{ exitCode: 1, activeDescendants: 0 }, "read", true, "exited"],
    [{ exitCode: null, activeDescendants: 0 }, "read", true, "stopped"],
    [{ exitCode: null, activeDescendants: 0 }, "probe", true, "stopped"],
    [{ exitCode: null, activeDescendants: 0 }, "search", true, "stopped"],
    [{ exitCode: null, activeDescendants: null }, "mutation", true, "jobClosed"],
    [{ exitCode: null, activeDescendants: null }, "read", false, "jobClosed"],
  ];
  test("it checks the deadline, the diagnostic limit, the exit code, and a stop at the bound, and then gives a Job close", () => {
    expect(rows.map(([exit, policy, limited]) => exitKind(exit, policy, { limited }))).toEqual(rows.map((row) => row[3]));
  });
});

describe("firstEnd and settleSteps (T399)", () => {
  const isDeadline = (end: unknown) => typeof end === "string" && end.startsWith("D");
  const isClosed = (end: unknown) => end === "C";

  test("firstEnd takes a deadline, then the first end that is no Job close in position order, then a Job close", () => {
    const rows: [(string | null | undefined)[], string | null][] = [
      [[], null],
      [[null, undefined], null],
      [["C", "X", "D1", "D2"], "D1"],
      [["C", "X", "Y"], "X"],
      [[null, "C", "C"], "C"],
      [[undefined, "Y"], "Y"],
    ];
    expect(rows.map(([ends]) => firstEnd(ends, isDeadline, isClosed))).toEqual(rows.map((row) => row[1]));
    expect(firstEnd(["C", "X"], isDeadline)).toBe("C");
  });

  test("isDeadlineStop is true only for the stop shape with `deadline`", () => {
    expect([{ stop: "deadline" }, { stop: "canceled" }, "deadline", null, undefined, {}].map(isDeadlineStop)).toEqual([true, false, false, false, false, false]);
  });

  const settle = (work: readonly Promise<unknown>[]) => settleSteps(work, isDeadline, isClosed).then((values) => ({ values }), (end: unknown) => ({ end }));

  test("settleSteps gives the values or throws the firstEnd rejection, and never turns an end into a success", async () => {
    const ok = (v: unknown) => Promise.resolve(v);
    const no = (v: unknown) => Promise.reject(v);
    expect(await settle([ok(1), ok("C")])).toEqual({ values: [1, "C"] });
    expect(await settle([no("C"), no("X"), no("D")])).toEqual({ end: "D" });
    expect(await settle([no("C"), ok(1), no("X")])).toEqual({ end: "X" });
    expect(await settle([no("C"), ok(1)])).toEqual({ end: "C" });
    expect(await settle([ok(1), no(undefined)])).toStrictEqual({ end: undefined });
  });

  test("settleSteps waits for a pending sibling before it throws", async () => {
    const sibling = Promise.withResolvers<number>();
    let done = false;
    const run = settle([Promise.reject("X"), sibling.promise]).finally(() => void (done = true));
    await Bun.sleep(5);
    expect(done).toBe(false);
    sibling.resolve(1);
    expect(await run).toEqual({ end: "X" });
  });
});

// Feature 012 T046: `unitBatches` keeps a running unit total. The oracle is the earlier builder, which measured each grown batch again.
describe("unitBatches (contract §6 \"Process fields\")", () => {
  function recount(groups: readonly string[][], units: (texts: string[]) => number): string[][] | number {
    const batches: string[][] = [];
    for (const [i, texts] of groups.entries()) {
      const last = batches.at(-1);
      if (last !== undefined && units([...last, ...texts]) <= WINDOWS_COMMAND_LINE_UNITS) last.push(...texts);
      else if (units(texts) <= WINDOWS_COMMAND_LINE_UNITS) batches.push([...texts]);
      else return i;
    }
    return batches;
  }
  const routes: [string, (texts: string[]) => number][] = [
    ["windows ls-files", (texts) => commandLineUnits(String.raw`C:\Program Files\Git\cmd\git.exe`, indexEntryPathArgs(texts))],
    ["windows status", (texts) => commandLineUnits(String.raw`C:\Program Files\Git\cmd\git.exe`, [...statusArgs(), "--", ...texts])],
    ["wsl ls-files", (texts) => wslCommandLineUnits(LAUNCH, OPERATION, "read", "", ROOT, indexEntryPathArgs(texts))],
    ["wsl status", (texts) => wslCommandLineUnits({ ...LAUNCH, noexpand: false }, OPERATION, "read", "", ROOT, [...statusArgs(), "--", ...texts])],
  ];
  // Pieces with quote and backslash costs, letters outside the BMP, and Cyrillic letters.
  const PIECES = ["a", "dir/", " ", "\t", '"', "\\", "\\\\", 'x\\"', "\u{1F600}", "\u0444\u0430\u0439\u043B", "\u00E9", "n".repeat(40)];
  function random(seed: number) {
    let state = seed >>> 0;
    return (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % n;
    };
  }
  function path(next: (n: number) => number): string {
    const parts = Array.from({ length: 1 + next(12) }, () => PIECES[next(PIECES.length)]!);
    // A trailing backslash run doubles only before a closing quote.
    return `p${next(1000)}/${parts.join("")}${next(4) === 0 ? "\\\\" : ""}`;
  }
  const sets: string[][][] = [];
  for (let seed = 1; seed <= 60; seed++) {
    const next = random(seed);
    const size = [5, 400, 1500][seed % 3]!;
    sets.push(Array.from({ length: size }, () => (seed % 4 === 0 ? [path(next), path(next)] : [path(next)])));
  }

  for (const [route, units] of routes)
    test(`${route}: the running total gives the batches of the full recount for 60 path sets`, () => {
      for (const groups of sets) expect(unitBatches(groups, units)).toEqual(recount(groups, units));
    }, 30_000);

  for (const [route, units] of routes)
    test(`${route}: a batch that ends at the bound - 1, the bound, and the bound + 1 splits as the full recount splits`, () => {
      const head = Array.from({ length: 300 }, (_, i) => [`h${i}/${"m".repeat(60)} \u{1F600}`]);
      const one = recount(head, units) as string[][];
      const used = units(one.at(-1)!);
      const counts: number[] = [];
      for (const delta of [-1, 0, 1]) {
        // `units` grows by the path length plus one separator for a plain path.
        const room = WINDOWS_COMMAND_LINE_UNITS - used - 1 + delta;
        const groups = [...head, [`t/${"z".repeat(Math.max(1, room - 2))}`]];
        const old = recount(groups, units);
        expect({ delta, batches: unitBatches(groups, units) }).toEqual({ delta, batches: old });
        counts.push((old as string[][]).length);
      }
      // The bound itself still fits, and one unit more starts a new batch.
      expect(counts).toEqual([one.length, one.length, one.length + 1]);
      const wide = [["a"], [`w/${"z".repeat(WINDOWS_COMMAND_LINE_UNITS)}`]];
      expect(unitBatches(wide, units)).toBe(1);
      expect(recount(wide, units)).toBe(1);
    });
});
