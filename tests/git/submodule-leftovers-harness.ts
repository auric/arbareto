// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T017: the failed Add and the shared parts of the `submodule-leftovers*.test.ts` files.

import { expect } from "bun:test";
import { cpSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { until } from "./hunk-harness";
import type { Capability, RegistrationResult, Service } from "./service-harness";
import { bytesBelow, g, outcome, reviewed, world } from "./submodule-manage-harness";

export const TASK = "T017";
export const SHELL: Capability[] = ["shell-double"];
export const TIMEOUT_MS = 180_000;
export const NEW = "libs/new";
export const LINKS: Capability[] = ["shell-double", "ntfs-junction"];
export type World = ReturnType<typeof world>;
export type AddRun = { added: boolean; leftovers?: true; parts: Record<string, boolean> };
export type LeftoversRun = { action: string; files: { outcome: string; count: number }[]; folders: { kind: string; path: string; removed: boolean }[]; parts: Record<string, boolean> };
export type LeftoversPlan = { folders: { kind: string; path: string; fileCount: number }[]; wsl: boolean };
export type Delete = { type: string; mode: string; entries: { path: string }[]; folders: string[]; tree: { root: string; path: string } };

export const folderOf = (dir: string) => join(dir, "libs", "new");
export const storedOf = (w: World) => join(w.sup.dir, ".git", "modules", "libs", "new");
export const isAdd = (args: readonly string[]) => args[1] === "submodule" && args[2] === "add";
export const leftoversOf = (token: string) => ({ action: "submodule-leftovers", addReviewToken: token });
export const deletes = (service: Service) => service.runner.frames.filter((f) => f.type === "fileDelete") as unknown as Delete[];
export const count = (dir: string) => Object.keys(bytesBelow(dir)).length;
export const UNKNOWN = { state: "failed", code: "UNKNOWN_TARGET" };
export const STALE = { state: "failed", code: "STALE_SELECTION" };

// A source repository with `n` files, and one file with `large` bytes.
export function sourceWith(w: World, n: number, large = 0): string {
  const dir = join(w.root, "source");
  mkdirSync(dir);
  g(w, dir, ["init", "-q"]);
  for (let i = 0; i < n; i++) writeFileSync(join(dir, `f${i}.txt`), `${i}\n`);
  if (large > 0) writeFileSync(join(dir, "large.bin"), Buffer.alloc(large, 1));
  g(w, dir, ["add", "."]);
  g(w, dir, ["commit", "-qm", "files"]);
  return dir.replaceAll("\\", "/");
}

// Moves `folder` away and puts a copy with the same names, bytes, and write times in its place. Only the identities differ.
// `preserveTimestamps` rounds the write times, but the plain Windows copy keeps them.
export function replaceWithCopy(folder: string): void {
  renameSync(folder, `${folder}-moved`);
  cpSync(`${folder}-moved`, folder, { recursive: true });
}

// One commit of the user in the submodule. It exists nowhere else.
export function userCommit(w: World): void {
  writeFileSync(join(folderOf(w.sup.dir), "work.txt"), "work\n");
  g(w, folderOf(w.sup.dir), ["add", "work.txt"]);
  g(w, folderOf(w.sup.dir), ["commit", "-qm", "my work"]);
}

// A real failed Add: `.gitmodules.lock` stops Git after its clone and its `git add` of the folder.
// So the folder, the stored repository, and the index entry stay.
// `atEnd` runs after Git ended and before the service reads what the add left. `offer`: the add keeps a record.
export async function failedAdd(w: World, service: Service, r: RegistrationResult, dir = w.sup.dir, url = w.solo.url, o: { branch?: string; atEnd?: () => void; offer?: boolean } = {}): Promise<{ token: string; add: AddRun }> {
  const rv = await reviewed(service, r, { action: "submodule-add", url, path: NEW, branch: o.branch ?? null });
  const from = service.runner.calls.length;
  const release = service.runner.holdStart((c) => isAdd(c.arguments));
  const finish = service.runner.holdExit((c) => isAdd(c.arguments));
  const step = () => service.runner.calls.slice(from).find((c) => isAdd(c.arguments));
  let requestId: string;
  try {
    requestId = service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId });
    await until(() => step() !== undefined, "clone step", TIMEOUT_MS);
    writeFileSync(join(dir, ".gitmodules.lock"), "");
    release();
    await until(() => step()!.exit !== undefined, "end of Git", TIMEOUT_MS);
    o.atEnd?.();
  } finally {
    release();
    finish();
  }
  const response = await service.response<AddRun>(requestId);
  rmSync(join(dir, ".gitmodules.lock"));
  expect(outcome(response).state).toBe("failed-with-effects");
  expect("leftovers" in response.result!).toBe(o.offer ?? true);
  expect(response.result!).toMatchObject({ added: false, parts: { folder: true, storedRepository: true, indexEntry: true, modulesSection: false } });
  return { token: rv.workbenchToken, add: response.result! };
}
