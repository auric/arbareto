// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { commitReviewed, fixtureId } from "./bridge-contract";
import { oid } from "./sync-fake";
import { button, click, COMMIT_LABEL, commitWith, failed, HEAD, loadTray, mountTray, ok, PUSH_LABEL, REPORT, text, unmountTrays } from "./commit-options-fake";

// Feature 020 tasks.md T036 (US6). Spec FR-031; plan.md D3, "Texts" (T-amend-push-held, T-amend-push-unknown); contract Δ2.
// Control mutation: drop `push` from the first `reviewCommit` payload of `activate`.

printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir);
registerDom();
await loadTray();

afterEach(unmountTrays);

const AMEND = { headOid: HEAD.oid, message: "Old message", text: "Old message" };
const HELD = "Commit and push cannot push an amend of a pushed commit. Select Commit, then use Force push with lease.";
const UNKNOWN = "Arbareto cannot check whether the upstream has this commit. Select Commit, then push.";
const SUCCEEDED = { requestId: "r", operationId: crypto.randomUUID(), state: "succeeded", result: { commitOid: oid(7) } } as never;

describe("Commit and push sends push to the review (FR-031, plan.md D3)", () => {
  test("Commit and push sends push: true in the review only, then pushes", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await commitWith(t, SUCCEEDED, PUSH_LABEL);
    expect(t.callsOf("reviewCommit")[0]!.payload.push).toBe(true);
    expect("push" in t.callsOf("commit")[0]!.payload).toBe(false);
    expect(t.pushes).toEqual([1]);
  });

  test("Commit sends no push", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await commitWith(t, SUCCEEDED, COMMIT_LABEL);
    expect("push" in t.callsOf("reviewCommit")[0]!.payload).toBe(false);
    expect(t.pushes).toEqual([]);
  });

  for (const [rewritesUpstream, shown] of [[true, HELD], ["unknown", UNKNOWN]] as const) {
    test(`an amend refused with rewritesUpstream ${JSON.stringify(rewritesUpstream)} shows its text, and starts no commit and no push`, async () => {
      const t = await mountTray({ amend: AMEND });
      await click(button(PUSH_LABEL, t.host));
      expect(t.callsOf("reviewCommit")[0]!.payload).toMatchObject({ amend: true, push: true });
      await t.reply("reviewCommit", failed("AMEND_PUSH_REFUSED", "failed", { rewritesUpstream }));
      expect(text(t.host)).toContain(shown);
      expect({ commits: t.callsOf("commit").length, pushes: t.pushes, amend: t.state.amend }).toEqual({ commits: 0, pushes: [], amend: AMEND });
    });
  }

  test("the review after the amend trust approval also sends push", async () => {
    const t = await mountTray({ amend: AMEND });
    await click(button(PUSH_LABEL, t.host));
    const amend = { headOid: HEAD.oid, message: "Old message", upstream: null, rewritesUpstream: false };
    await t.reply("reviewCommit", ok({ ...commitReviewed(fixtureId(0x106)), disclosure: { approvalRequired: true, trust: "untrusted" }, amend }));
    await t.reply("readTrust", ok(REPORT));
    expect(t.callsOf("reviewCommit").map((c) => c.payload.push)).toEqual([true, true]);
  });
});
