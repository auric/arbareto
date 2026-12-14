// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 plan.md D15: Git's own `git rebase -i` on a twin fixture, and the app run through the service.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "bun:test";
import { fixtureDir } from "./fixture-root";
import { git, gitText, readOk, SUCCEEDED, outcome } from "./hunk-harness";
import type { Service } from "./service-harness";

export type Row = { oid: string; action: "pick" | "reword" | "edit" | "squash" | "fixup" | "fixup-c" | "drop" };
export interface Twin {
  app: string;
  own: string;
  base: string;
  ids: string[];
}

let made = 0;
const slash = (path: string) => path.replaceAll("\\", "/");

// Two byte-equal repositories: base, then one commit per entry. The fixed timestamps give equal IDs.
export function twin(name: string, commits: readonly { file: string; text: string; message: string }[], setup: (repo: string) => void = () => {}): Twin {
  const root = fixtureDir(`f023-${name}-${++made}`);
  const one = (side: string) => {
    const repo = join(root, side);
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) git(repo, ["config", key, value]);
    setup(repo);
    git(repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
    const ids: string[] = [];
    for (const c of commits) {
      writeFileSync(join(repo, c.file), c.text);
      git(repo, ["add", "--", c.file]);
      writeFileSync(join(root, `${side}.msg`), c.message);
      git(repo, ["commit", "-q", "--no-verify", "--cleanup=verbatim", "-F", join(root, `${side}.msg`)]);
      ids.push(gitText(repo, ["rev-parse", "HEAD"]).trim());
    }
    return { repo, ids, base: gitText(repo, ["rev-parse", "HEAD~" + commits.length]).trim() };
  };
  const a = one("app");
  const b = one("own");
  expect(b.ids).toEqual(a.ids);
  return { app: a.repo, own: b.repo, base: a.base, ids: a.ids };
}

const line = (row: Row) => `${row.action === "fixup-c" ? "fixup -C" : row.action} ${row.oid}\n`;

// Git's own run: the sequence editor copies the todo, and the editor copies `messages/<ID>` for the last `done` ID.
export function ownRebase(repo: string, base: string, rows: readonly Row[], messages: Record<string, string> = {}, extra: string[] = []): void {
  const dir = join(repo, "..", `own-${++made}`);
  mkdirSync(join(dir, "messages"), { recursive: true });
  writeFileSync(join(dir, "todo"), rows.map(line).join(""));
  for (const [oid, text] of Object.entries(messages)) writeFileSync(join(dir, "messages", oid), text);
  writeFileSync(join(dir, "seq.sh"), `cp "${slash(join(dir, "todo"))}" "$1"\n`);
  const messageDir = slash(join(dir, "messages"));
  writeFileSync(join(dir, "ed.sh"), `file="$1"\nlast=$(tail -n 1 .git/rebase-merge/done)\nset -f\nset -- $last\nif [ "$2" = "-C" ]; then id=$3; else id=$2; fi\nif [ -f "${messageDir}/$id" ]; then cp "${messageDir}/$id" "$file"; fi\n`);
  const env = { GIT_SEQUENCE_EDITOR: `sh "${slash(join(dir, "seq.sh"))}"`, GIT_EDITOR: `sh "${slash(join(dir, "ed.sh"))}"` };
  git(repo, ["rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--no-autostash", "--empty=stop", ...extra, "--end-of-options", base], { env });
}

// D15 compare: tree, parent count, author, and message of each commit after the base, oldest first.
export const commitsAfter = (repo: string, base: string): string[] =>
  gitText(repo, ["log", "--reverse", "--topo-order", "-z", "--format=%T%x01%an%x01%ae%x01%aI%x01%P%x01%B", `${base}..HEAD`])
    .split("\0")
    .filter((r) => r !== "")
    .map((r) => {
      const [tree, name, email, date, parents, message] = r.split("\x01") as [string, string, string, string, string, string];
      return `${tree} ${name} <${email}> ${date} parents=${parents.split(" ").filter(Boolean).length}\n${message}`;
    });

export interface Started {
  review: Awaited<ReturnType<Service["request"]>>;
  run?: Record<string, unknown>;
}

// The editor flow of plan.md D4 up to the review: read the range and review.
export async function reviewRebase(service: Service, repo: string, base: string, rows: readonly Row[], messages: { oid: string; text: string }[] = [], options: { rebaseMerges?: boolean; confirmPublished?: boolean; digest?: string } = {}): Promise<{ repositoryId: string; review: Started["review"] }> {
  const { repositoryId } = await service.register(repo);
  // Repository hooks need approval before a review (plan.md D4, class `workbench`).
  const trust = await service.readTrust(repositoryId);
  if ((trust.result as { approvalRequired?: { workbench?: boolean } } | undefined)?.approvalRequired?.workbench) expect((await service.approveTrust(repositoryId, "rebase")).state).toBe("succeeded");
  const target = { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
  const range = await service.request<{ digest: string }>("readRebaseRange", { base }, target);
  expect(outcome(range)).toEqual(SUCCEEDED);
  const payload = { action: "interactive-rebase", base, digest: options.digest ?? range.result!.digest, rows, messages, rebaseMerges: options.rebaseMerges ?? false, confirmPublished: options.confirmPublished ?? false };
  const again = { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
  return { repositoryId, review: await service.request<{ workbenchToken?: string }>("reviewWorkbench", payload, again) };
}

// The run request of a succeeded review. Returns the request ID.
export const sendRun = (service: Service, repositoryId: string, review: Started["review"]): string => service.send("runWorkbench", { workbenchToken: (review.result as { workbenchToken: string }).workbenchToken, start: true }, { repositoryId });

// The editor flow of plan.md D4: read the range, review, and run at once.
export async function startRebase(service: Service, repo: string, base: string, rows: readonly Row[], messages: { oid: string; text: string }[] = [], options: { rebaseMerges?: boolean; confirmPublished?: boolean; digest?: string } = {}): Promise<Started> {
  const { repositoryId, review } = await reviewRebase(service, repo, base, rows, messages, options);
  if (review.state !== "succeeded") return { review };
  const run = await service.response<Record<string, unknown>>(sendRun(service, repositoryId, review));
  return { review, run: { ...outcome(run), result: run.result } };
}
