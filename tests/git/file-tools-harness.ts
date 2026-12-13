// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 WP2 test harness (tasks.md T018 to T023): the stub diff tools, the owned service environment, the sources, and the stub log.
// Every service gets `GIT_CONFIG_NOSYSTEM=1` and an empty owned `GIT_CONFIG_GLOBAL` (tasks.md "Harness and tick rules"). The only tools are the stub scripts.
// No case starts a real diff tool, editor, or console tool, and the shell double opens and writes nothing.

import { expect, spyOn } from "bun:test";
import * as fs from "node:fs";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { OpenDifftoolResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { fixtureDir, serviceEnv } from "./fixture-root";
import { g, init, listingOf, sha256, viewOf, type Listed, type Viewed } from "./history-revert-harness";
import { withService } from "./hunk-harness";
import type { OpenOptions, Service, ServiceResponse } from "./service-harness";

printOrigin("../../src/git-service/file-tools.ts", import.meta.dir);

export const TIMEOUT_MS = 180_000;
let made = 0;

// The stub of the harness rules: each call writes its block into its own file `<log>.<start ns>.<pid>`, so parallel children never mix their records.
// Arguments: the log path, the mode, then LOCAL, REMOTE, and MERGED. A relative argument is a working-tree path; an absolute one is a Git temp file.
// `save` writes REMOTE, which is the real working file in the working variants. `sleep` waits, so a Cancel or the ceiling must end it.
const STUB = `#!/bin/sh
log="$1"; mode="$2"; shift 2
out="call\\t$#\\n"
for p in "$@"; do
  case "$p" in /dev/null) n=/dev/null ;; /*|?:/*|?:\\\\*) n=temp ;; *) n="$p" ;; esac
  if [ "$p" = /dev/null ]; then s=null; elif [ -f "$p" ]; then s=$(sha256sum < "$p"); s=\${s%% *}; else s=absent; fi
  out="$out""arg\\t$n\\t$s\\n"
done
printf '%b' "$out" > "$log.$(date +%s%N).$$"
case "$mode" in
  save) printf 'saved by the stub\\n' > "$2" ;;
  sleep) sleep 120 ;;
esac
exit 0
`;

export interface Tools {
  dir: string;
  log: string;
  // The `difftool.<name>.cmd` value of each stub mode.
  cmd: (mode: "log" | "save" | "sleep") => string;
  // The empty owned global configuration file of the service.
  global: string;
  environment: Record<string, string>;
}

const slashed = (path: string) => path.replaceAll("\\", "/");

// A new stub folder with its log and an empty global configuration file. `global` lines go into that file.
export function tools(name: string, global = ""): Tools {
  const dir = fixtureDir(`f013-tools-${name}-${++made}`);
  const stub = join(dir, "stub.sh");
  const log = join(dir, "stub.log");
  const globalFile = join(dir, "global.gitconfig");
  writeFileSync(stub, STUB);
  writeFileSync(globalFile, global);
  return {
    dir,
    log,
    cmd: (mode) => `sh '${slashed(stub)}' '${slashed(log)}' ${mode} "$LOCAL" "$REMOTE" "$MERGED"`,
    global: globalFile,
    environment: serviceEnv({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: globalFile }),
  };
}

// The repository-local stub tools and `diff.tool=stub`.
export function useStubs(repo: string, t: Tools, tool = "stub"): void {
  for (const [name, mode] of [
    ["stub", "log"],
    ["save", "save"],
    ["sleepy", "sleep"],
  ] as const)
    g(repo, ["config", `difftool.${name}.cmd`, t.cmd(mode)]);
  g(repo, ["config", "diff.tool", tool]);
}

export interface Side {
  name: string;
  sha256: string;
}

// The call files of the stub log, in start order. The name starts with the start time in nanoseconds, which has a fixed width.
const callFiles = (t: Tools) =>
  readdirSync(dirname(t.log))
    .filter((name) => name.startsWith(`${basename(t.log)}.`))
    .sort()
    .map((name) => join(dirname(t.log), name));

// The number of stub calls that wrote their block.
export const stubCount = (t: Tools) => callFiles(t).length;

// Reads and removes the log. Each block holds the `call` record and one `arg` record per argument.
export function stubCalls(t: Tools): Side[][] {
  const files = callFiles(t);
  const text = files.map((file) => readFileSync(file, "utf8")).join("");
  for (const file of files) rmSync(file);
  const calls: Side[][] = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    if (/^call\t\d+$/.test(line)) {
      calls.push([]);
      continue;
    }
    const arg = /^arg\t([^\t]+)\t([0-9a-f]{64}|null|absent)$/.exec(line);
    if (arg === null || calls.length === 0) throw new Error(`stub log record refused: ${JSON.stringify(line)}`);
    calls.at(-1)!.push({ name: arg[1]!, sha256: arg[2]! });
  }
  return calls;
}

export const blobSha = (repo: string, rev: string, path: string) => sha256(g(repo, ["cat-file", "blob", `${rev}:${path}`]));
export const workSha = (repo: string, path: string) => sha256(readFileSync(join(repo, ...path.split("/"))));
export const temp = (repo: string, rev: string, path: string): Side => ({ name: "temp", sha256: blobSha(repo, rev, path) });

// A repository with the fixture line-ending keys and the repository-local stubs.
export function repoWithStubs(name: string, t: Tools, config: [string, string][] = []): string {
  const repo = init(`f013-${name}`, config);
  useStubs(repo, t);
  return repo;
}

export async function withTools(name: string, t: Tools, body: (service: Service) => Promise<void>, extra: Partial<Omit<OpenOptions, "git" | "name">> = {}): Promise<void> {
  await withService({ name: `f013-${name}`, environment: t.environment, ...extra }, body);
}

// The trust approval of the trust action `action`. The double stores the record.
export async function trusted(service: Service, repositoryId: string, action: "difftool" | "revision" | "open" = "difftool"): Promise<void> {
  const approved = await service.approveTrust(repositoryId, action);
  expect({ state: approved.state, code: approved.code }).toEqual({ state: "succeeded", code: undefined });
}

export type HistoryVariant = "parent-commit" | "parent-working" | "commit-working";

export async function historyTool(service: Service, v: Viewed, l: Listed, paths: string[], variant: HistoryVariant): Promise<ServiceResponse> {
  const fileIds = paths.map((p) => idOfPath(l, p));
  return checked(await service.request("openDifftool", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileIds }, variant }));
}

export async function commitViewTool(service: Service, repositoryId: string, snapshotId: string, entryIds: string[], list: "unstaged" | "staged"): Promise<ServiceResponse> {
  return checked(await service.request("openDifftool", { repositoryId, source: { snapshotId, entryIds, list } }));
}

// Every result fits the exported schema (contract Δ7).
function checked(response: ServiceResponse): ServiceResponse {
  if (response.result !== undefined) expect({ result: response.result, valid: OpenDifftoolResult.safeParse(response.result).success }).toEqual({ result: response.result, valid: true });
  return response;
}

export const idOfPath = (l: Listed, path: string) => {
  const f = l.files.find((x) => x.pathBytes === Buffer.from(path).toString("base64"));
  if (f === undefined) throw new Error(`no listing file ${path}`);
  return f.fileId;
};

export const outcome = (r: ServiceResponse) => ({ state: r.state, code: r.code, result: r.result });

// The recorded `git difftool` calls of one operation.
export const toolCalls = (service: Service, operationId: string | undefined) => service.runner.calls.filter((c) => c.operationId === operationId && c.arguments.includes("difftool"));
// The recorded Git calls of one operation.
export const opCalls = (service: Service, operationId: string | undefined) => service.runner.calls.filter((c) => c.operationId === operationId);

// The `open` counter of each `difftool` progress event of one operation.
export function openCounts(service: Service, operationId: string | undefined): number[] {
  return (service.progress as { operationId?: string; phase?: string; counters?: { open?: number } }[]).filter((p) => p.operationId === operationId && p.phase === "difftool").map((p) => p.counters!.open!);
}

// Bounded wait for a test condition.
export async function until(what: string, check: () => boolean, timeoutMs = 60_000): Promise<void> {
  const end = performance.now() + timeoutMs;
  while (!check()) {
    if (performance.now() > end) throw new Error(`${what}: not reached within ${timeoutMs} ms`);
    await Bun.sleep(25);
  }
}

// The files below `dir`, relative.
export const filesBelow = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).filter((p) => statSync(join(dir, p)).isFile());

// A local fs fault of the service writes below `revisions` (contract Δ7). Each fault throws an errno of the research R8 table; `early-end` reads 0 bytes.
export type LocalFault = "spool-open" | "spool-write" | "spool-close" | "read-open" | "read" | "early-end";
export const FAULT_ERRORS: Record<LocalFault, string> = { "spool-open": "access-denied", "spool-write": "disk-full", "spool-close": "io-error", "read-open": "sharing-violation", read: "access-denied", "early-end": "other-error" };

// Spies on the `node:fs` calls of the service. Only files below `revisions` get the fault; every other call passes through. Returns the restore.
export function injectFault(revisions: string, fault: LocalFault): () => void {
  const real = { openSync: fs.openSync, writeSync: fs.writeSync, closeSync: fs.closeSync, readSync: fs.readSync };
  const written = new Set<number>();
  const read = new Set<number>();
  const fail = (code: string): never => {
    throw Object.assign(new Error(`injected ${code}`), { code });
  };
  const below = (path: unknown) => typeof path === "string" && path.startsWith(revisions);
  const spies = [
    spyOn(fs, "openSync").mockImplementation(((path: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
      if (below(path) && flags === "wx" && fault === "spool-open") fail("EACCES");
      if (below(path) && flags === "r" && fault === "read-open") fail("EBUSY");
      const fd = real.openSync(path, flags ?? "r", mode);
      if (below(path)) (flags === "wx" ? written : read).add(fd);
      return fd;
    }) as typeof fs.openSync),
    spyOn(fs, "writeSync").mockImplementation(((fd: number, ...rest: unknown[]) => {
      if (fault === "spool-write" && written.has(fd)) fail("ENOSPC");
      return (real.writeSync as (...args: unknown[]) => number)(fd, ...rest);
    }) as typeof fs.writeSync),
    spyOn(fs, "closeSync").mockImplementation(((fd: number) => {
      const ours = written.delete(fd);
      read.delete(fd);
      real.closeSync(fd);
      if (fault === "spool-close" && ours) fail("EIO");
    }) as typeof fs.closeSync),
    spyOn(fs, "readSync").mockImplementation(((fd: number, ...rest: unknown[]) => {
      if (read.has(fd) && fault === "read") fail("EPERM");
      if (read.has(fd) && fault === "early-end") return 0;
      return (real.readSync as (...args: unknown[]) => number)(fd, ...rest);
    }) as typeof fs.readSync),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

export { g, init, listingOf, sha256, viewOf, type Listed, type Viewed };
