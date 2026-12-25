// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T039: a range with a merge (plan.md D3 "Rebase merges", D6 `commands/<ID>`, research.md P7).

import { describe, expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, readOk, withService } from "./hunk-harness";
import { commitsAfter, ownRebase, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest } from "./service-harness";

printOrigin("../../src/git-service/interactive-rebase.ts", import.meta.dir);

useFixtureRoot();

const slash = (path: string) => path.replaceAll("\\", "/");

// base, A on main, S on side, the merge of side, then C. The fixed timestamps give equal IDs in both repositories.
function merges(side: string): { repo: string; base: string } {
  const repo = join(fixtureDir("f023-merges-repos"), side);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["commit", "-q", "--allow-empty", "-m", "base"]);
  const base = gitText(repo, ["rev-parse", "HEAD"]).trim();
  const commit = (file: string) => {
    writeFileSync(join(repo, file), `${file}\n`);
    git(repo, ["add", "--", file]);
    git(repo, ["commit", "-q", "-m", file.replace(".txt", "")]);
  };
  commit("a.txt");
  git(repo, ["switch", "-q", "-c", "side", base]);
  commit("s.txt");
  git(repo, ["switch", "-q", "main"]);
  git(repo, ["merge", "-q", "--no-ff", "-m", "merge side", "side"]);
  commit("c.txt");
  return { repo, base };
}

describe("interactive-rebase with merges", () => {
  caseTest("T039", "merges-present, merges-rules, and a Reword and a Drop with Rebase merges equal Git's own edit of the todo lines", ["shell-double"], () =>
    withService({ name: "f023-merges" }, async (service) => {
      const app = merges("app");
      const own = merges("own");
      const { repositoryId } = await service.register(app.repo);
      const range = await service.request<{ commits: { oid: string; title: string; parents: string[] }[] }>("readRebaseRange", { base: app.base }, { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation });
      const commits = range.result!.commits;
      const id = (title: string) => commits.find((c) => c.title === title)!.oid;
      const rows: Row[] = commits.map((c) => ({ oid: c.oid, action: c.title === "a" ? "reword" : c.title === "c" ? "drop" : "pick" }));
      const messages = [{ oid: id("a"), text: "A again\n" }];
      expect((await startRebase(service, app.repo, app.base, rows, messages)).review.result).toEqual({ reason: "merges-present" });
      // Swap the first two rows, so the merge row keeps its place and only the order rule fires.
      expect(commits.slice(0, 2).every((c) => c.parents.length === 1)).toBe(true);
      const moved = [rows[1]!, rows[0]!, ...rows.slice(2)];
      expect((await startRebase(service, app.repo, app.base, moved, messages, { rebaseMerges: true })).review.result).toEqual({ reason: "merges-rules" });
      // Data-model §6: a changed merge row and a fold action also give merges-rules. The row order stays.
      const merge = commits.find((c) => c.parents.length > 1)!.oid;
      const changed = rows.map((r): Row => (r.oid === merge ? { ...r, action: "drop" } : r));
      expect((await startRebase(service, app.repo, app.base, changed, messages, { rebaseMerges: true })).review.result).toEqual({ reason: "merges-rules" });
      const folded = rows.map((r): Row => (r.oid === id("s") ? { ...r, action: "fixup" } : r));
      expect((await startRebase(service, app.repo, app.base, folded, messages, { rebaseMerges: true })).review.result).toEqual({ reason: "merges-rules" });
      const started = await startRebase(service, app.repo, app.base, rows, messages, { rebaseMerges: true });
      expect((started.run?.result as { outcome?: string }).outcome).toBe("done");

      const dir = join(own.repo, "..", "own-merges");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "seq.sh"), `sed -i -e "s/^pick \\(${id("a").slice(0, 7)}[0-9a-f]*\\)/reword \\1/" -e "s/^pick \\(${id("c").slice(0, 7)}[0-9a-f]*\\)/drop \\1/" "$1"\n`);
      writeFileSync(join(dir, "msg"), "A again\n");
      writeFileSync(join(dir, "ed.sh"), `cp "${slash(join(dir, "msg"))}" "$1"\n`);
      git(own.repo, ["rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--rebase-merges", "--no-autostash", "--empty=stop", "--end-of-options", own.base], { env: { GIT_SEQUENCE_EDITOR: `sh "${slash(join(dir, "seq.sh"))}"`, GIT_EDITOR: `sh "${slash(join(dir, "ed.sh"))}"` } });
      expect(commitsAfter(app.repo, app.base)).toEqual(commitsAfter(own.repo, own.base));
    }),
    180_000,
  );

  // Research.md R13: `--no-rebase-merges` countermands `rebase.rebaseMerges` (git-rebase(1)). FR-030: the only `-c` overrides are the two of the todo list.
  caseTest("T039", "rebase.rebaseMerges=true with Rebase merges off runs the linear rebase and equals Git's own --no-rebase-merges run", ["shell-double"], () =>
    withService({ name: "f023-merges-config" }, async (service) => {
      const t = twin("merges-config", ["a", "b", "c"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` })), (repo) => git(repo, ["config", "rebase.rebaseMerges", "true"]));
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: c, action: "pick" }, { oid: a, action: "pick" }, { oid: b, action: "drop" }];
      const from = service.runner.calls.length;
      const started = await startRebase(service, t.app, t.base, rows);
      expect((started.run?.result as { outcome?: string }).outcome).toBe("done");
      const steps = service.runner.calls.slice(from).filter((call) => call.arguments.includes("rebase"));
      expect(steps.map((call) => call.arguments)).toEqual([["--no-lazy-fetch", "-c", "rebase.instructionFormat=", "-c", "i18n.logOutputEncoding=UTF-8", "rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--no-rebase-merges", "--no-autostash", "--empty=stop", "--end-of-options", t.base]]);
      ownRebase(t.own, t.base, rows, {}, ["--no-rebase-merges"]);
      expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
    }),
    180_000,
  );
});
