// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The process-tree memory method of 008 T048 (tests/windows/revert-perf.test.ts) for the packaged perf cases. 012 T046 uses it too.
// tests/windows/measure-ram-split.ps1 gives the total of scripts/windows/measure-ram.ps1 -Json and the bytes of each process kind.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";

const SAMPLER = printOrigin("./measure-ram-split.ps1", import.meta.dir);
// The sampler interval of scripts/windows/measure-ram.ps1 `-IntervalMs`.
const SAMPLE_MS = 250;
// The wait for one sample. A longer wait fails the case.
const SAMPLE_WAIT_MS = 60_000;
// The retained growth is read this long after the run end (T048 RCA request of 2026-11-02).
export const RETAIN_MS = 30_000;
// SC-007 memory (user decision 2026-11-03): the length of the windows whose medians give the baseline and the retained value.
export const WINDOW_MS = 5_000;
const MIB = 1024 * 1024;

export const KINDS = ["shell", "service", "git", "wvBrowser", "wvRenderer", "wvGpu", "wvOther", "other"] as const;
export type Kind = (typeof KINDS)[number];
export type Sample = { timeMs: number; rootPid: number; processes: number; webView2PrivateBytes: number; totalPrivateBytes: number; gitCount: number } & Record<Kind, number>;
export interface Sampler {
  samples: Sample[];
  stop(): Promise<void>;
}
export type Growth = Awaited<ReturnType<typeof growth>>;

export const median = (xs: number[]) => {
  const s = xs.toSorted((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
export const mib = (n: number) => (n / MIB).toFixed(1);
export const splitText = (x: Record<Kind, number>) => KINDS.map((k) => `${k} ${mib(x[k])}`).join(", ");

// 012 SC-010 B7 retained, user decision 2026-12-03 (specs/012-revert-from-history/research.md R7 "User decisions (2026-12-03)"): runs 1 to 10 of one app session.
export const B7_RUNS = 10;
export const B7_MEDIAN_MIB = 32;
export const B7_MAX_MIB = 64;
export class B7VerdictError extends Error {
  override name = "B7VerdictError";
}
// The median of the runs keeps at most B7_MEDIAN_MIB, and no run keeps more than B7_MAX_MIB.
export function b7Verdict(retainedMiB: number[]): { median: number; max: number; pass: boolean; reasons: string[] } {
  if (retainedMiB.length !== B7_RUNS || !retainedMiB.every((x) => Number.isFinite(x))) throw new B7VerdictError(`B7 needs exactly ${B7_RUNS} finite retained values, got [${retainedMiB.join(", ")}]`);
  const m = median(retainedMiB);
  const max = Math.max(...retainedMiB);
  const reasons: string[] = [];
  if (m > B7_MEDIAN_MIB) reasons.push(`median ${m.toFixed(1)} MiB is above ${B7_MEDIAN_MIB} MiB`);
  if (max > B7_MAX_MIB) reasons.push(`max ${max.toFixed(1)} MiB is above ${B7_MAX_MIB} MiB`);
  return { median: m, max, pass: reasons.length === 0, reasons };
}

// Waits for the first sample after `timeMs` (Unix ms), at most SAMPLE_WAIT_MS.
async function sampleAfter(s: Sampler, timeMs: number): Promise<Sample> {
  for (const end = Date.now() + SAMPLE_WAIT_MS; Date.now() < end; await Bun.sleep(SAMPLE_MS / 2)) {
    const found = s.samples.find((x) => x.timeMs > timeMs);
    if (found !== undefined) return found;
  }
  throw new Error(`no memory sample after ${timeMs} within ${SAMPLE_WAIT_MS} ms`);
}
// SC-007 memory (amended 2026-11-03, user decision): the baseline is the median of the WINDOW_MS window that ends at the last sample before `from`.
// `growth` is the peak sample up to the first sample after `to` minus that baseline. `retained` is the median of the WINDOW_MS window that ends at the first sample RETAIN_MS after `to` minus that baseline.
// The `sample*` values and `split` use the single last sample before `from`. They are observations only.
export async function growth(s: Sampler, from: number, to: number) {
  const after = await sampleAfter(s, to);
  const before = s.samples.filter((x) => x.timeMs <= from).at(-1);
  if (before === undefined) throw new Error("no memory sample before the run");
  const peakSample = s.samples.filter((x) => x.timeMs > from && x.timeMs <= after.timeMs).reduce((a, b) => (b.totalPrivateBytes > a.totalPrivateBytes ? b : a));
  const later = await sampleAfter(s, to + RETAIN_MS);
  const split = (x: Sample) => Object.fromEntries(KINDS.map((k) => [k, x[k] - before[k]])) as Record<Kind, number>;
  const beforeWindow = windowTotals(s.samples, before.timeMs, "the run start");
  const before5sMedian = median(beforeWindow);
  const before5sMin = Math.min(...beforeWindow);
  const after5sMedian = median(windowTotals(s.samples, later.timeMs, "the retained point"));
  return {
    before: before.totalPrivateBytes,
    beforeSplit: Object.fromEntries(KINDS.map((k) => [k, before[k]])) as Record<Kind, number>,
    peak: peakSample.totalPrivateBytes,
    growth: peakSample.totalPrivateBytes - before5sMedian,
    sampleGrowth: peakSample.totalPrivateBytes - before.totalPrivateBytes,
    split: split(peakSample),
    retained: after5sMedian - before5sMedian,
    sampleRetained: later.totalPrivateBytes - before.totalPrivateBytes,
    retainedSplit: split(later),
    afterMs: later.timeMs,
    before5sMedian,
    before5sMin,
    after5sMedian,
  };
}
// The totals of the samples in the WINDOW_MS window that ends at `endMs`, that sample included.
// A window needs a sample at or before its start, so it holds a full WINDOW_MS of samples. A shorter window fails the run.
function windowTotals(samples: Sample[], endMs: number, what: string): number[] {
  if (!samples.some((x) => x.timeMs <= endMs - WINDOW_MS)) throw new Error(`less than ${WINDOW_MS} ms of memory samples before ${what} at ${endMs}`);
  return samples.filter((x) => x.timeMs > endMs - WINDOW_MS && x.timeMs <= endMs).map((x) => x.totalPrivateBytes);
}
// Waits until the sampler holds WINDOW_MS of samples, so the baseline window of run 0 is full.
export async function fullWindow(s: Sampler): Promise<void> {
  const first = await sampleAfter(s, 0);
  await sampleAfter(s, first.timeMs + WINDOW_MS);
}

// The sampler, the sample file, and the memory lines of one task. Each line starts with `OBSERVATION <task>`.
export function perfMemory(task: string) {
  // One JSON line per sample on stdout. The sampler is a child of this process, so `kill` ends it by its own handle.
  function startSampler(rootPid: number): Sampler {
    const ps = join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const proc = Bun.spawn([ps, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SAMPLER, "-RootPid", String(rootPid), "-IntervalMs", String(SAMPLE_MS)], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const samples: Sample[] = [];
    const reading = (async () => {
      const decoder = new TextDecoder();
      let rest = "";
      for await (const chunk of proc.stdout) {
        rest += decoder.decode(chunk, { stream: true });
        for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
          const line = rest.slice(0, i).trim();
          rest = rest.slice(i + 1);
          if (line !== "") samples.push(JSON.parse(line) as Sample);
        }
      }
    })();
    return {
      samples,
      async stop() {
        proc.kill();
        await proc.exited;
        await reading;
        const err = await new Response(proc.stderr).text();
        if (err.trim() !== "") console.log(`SAMPLER_STDERR ${task}: ${err.trim()}`);
      },
    };
  }
  // With ARBARETO_PERF_SAMPLES_DIR set, writes each sample once to `<dir>/<name>-<start time>.jsonl`, tagged with the run whose after sample ends its range, plus one mark line per run for `from`, the end, and the after sample.
  function samplesWriter(name: string): (s: Sampler, run: number, fromMark: string, fromMs: number, toMs: number, g: Growth) => void {
    const dir = process.env.ARBARETO_PERF_SAMPLES_DIR;
    if (dir === undefined || dir === "") return () => {};
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${name}-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
    console.log(`OBSERVATION ${task}: memory samples of ${name} go to ${path}`);
    let next = 0;
    return (s, run, fromMark, fromMs, toMs, g) => {
      const upTo = s.samples.findIndex((x) => x.timeMs > g.afterMs);
      const rows = s.samples.slice(next, upTo < 0 ? s.samples.length : upTo).map((x) => ({ run, ...x }));
      next += rows.length;
      const marks = [[fromMark, fromMs], ["end", toMs], ["after", g.afterMs]].map(([mark, timeMs]) => ({ run, mark, timeMs }));
      appendFileSync(path, [...rows, ...marks].map((x) => `${JSON.stringify(x)}\n`).join(""));
    };
  }
  // The memory lines of one run: the counted growth and retained growth from the window medians, then the single-sample values and the split by process kind.
  const memoryLine = (what: string, run: number, g: Growth, peakBudget: number, retainedBudget?: number) =>
    `OBSERVATION ${task}: ${what} run ${run}: ${WINDOW_MS / 1000} s windows: before5sMedian ${g.before5sMedian}, before5sMin ${g.before5sMin}, after5sMedian ${g.after5sMedian}; peak ${g.peak}; growth from the median ${mib(g.growth)} MiB, budget ${mib(peakBudget)} MiB, from the min ${mib(g.peak - g.before5sMin)} MiB; retained from the median ${mib(g.retained)} MiB${retainedBudget === undefined ? "" : `, budget ${mib(retainedBudget)} MiB`}, from the min ${mib(g.after5sMedian - g.before5sMin)} MiB` +
    `\nOBSERVATION ${task}: ${what} run ${run}: single samples: private bytes before ${g.before} (MiB: ${splitText(g.beforeSplit)}), growth ${mib(g.sampleGrowth)} MiB; peak split MiB: ${splitText(g.split)}; retained ${RETAIN_MS / 1000} s after the end ${mib(g.sampleRetained)} MiB: ${splitText(g.retainedSplit)}`;
  return { startSampler, samplesWriter, memoryLine };
}
