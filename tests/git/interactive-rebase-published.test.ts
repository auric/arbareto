// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T035: published commits need `confirmPublished` (plan.md D2 step 5, data-model §6 `published-unconfirmed`).

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, withService } from "./hunk-harness";
import { startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest } from "./service-harness";

printOrigin("../../src/contracts/rebase-todo.ts", import.meta.dir);
printOrigin("../../src/git-service/interactive-rebase.ts", import.meta.dir);

useFixtureRoot();

describe("interactive-rebase published commits", () => {
  caseTest("T035", "a published range refuses without the check and runs with it", ["shell-double"], () =>
    withService({ name: "f023-published" }, async (service) => {
      const t = twin("published", ["a", "b"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` })));
      const [a, b] = t.ids as [string, string];
      git(t.app, ["update-ref", "refs/remotes/origin/main", a]);
      const rows: Row[] = [{ oid: b, action: "pick" }, { oid: a, action: "pick" }];
      const from = service.runner.calls.length;
      const refused = await startRebase(service, t.app, t.base, rows);
      expect({ state: refused.review.state, result: refused.review.result }).toEqual({ state: "failed", result: { reason: "published-unconfirmed" } });
      expect(service.runner.calls.slice(from).some((call) => call.arguments.includes("rebase"))).toBe(false);
      const confirmed = await startRebase(service, t.app, t.base, rows, [], { confirmPublished: true });
      expect((confirmed.run?.result as { outcome?: string }).outcome).toBe("done");
    }),
    180_000,
  );
});
