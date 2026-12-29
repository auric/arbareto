// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 plan.md D2, data-model §1, and spec FR-002 to FR-009: the local tag delete.
// The delete binds the reviewed object ID, so Git refuses it when the tag moved (git-update-ref(1)).

import { settle } from "./branch-ops";
import { isTagRef } from "./commands";
import { fileCheck } from "./ref-facts";
import { commitsOf, copyRefs, dropRef, refKey } from "./sync-review";
import { tagTarget } from "./tag-sync";
import { deleteTagArgs, tagOnlyCountArgs, tagOnlyListArgs } from "./workbench-commands";
import { registerWorkbenchAction } from "./workbench-review";

type TagBound = { oid: string; onlyHere: number; commits: string[] };

registerWorkbenchAction("delete-tag", {
  precheck: (p) => (isTagRef(p.ref) ? null : { refused: "INVALID_REQUEST" }),
  async observe(ctx, p) {
    const tag = await tagTarget(ctx, p.ref);
    if (!("value" in tag)) return tag;
    const file = await fileCheck(ctx, p.ref);
    if (!("value" in file)) return file;
    const t = tag.value;
    const of = ctx.workspace.objectFormat;
    // Research.md R2: the commits that only this tag holds. A tag of a tree or a blob holds no commit.
    const only = t.commit === null ? { value: { count: 0, commits: [] } } : await commitsOf(ctx, tagOnlyCountArgs(t.commit, p.ref, of), tagOnlyListArgs(t.commit, p.ref, of));
    if (!("value" in only)) return only;
    const { count, commits } = only.value;
    const bound: TagBound = { oid: t.oid, onlyHere: count, commits: commits.map((c) => c.objectId) };
    return { bound, plan: { tag: t, onlyHere: count, commits } };
  },
  started: () => "delete-tag",
  async run(r, p, b: TagBound) {
    const end = await r.step(deleteTagArgs(p.ref, b.oid, r.ctx.workspace.objectFormat), "tag");
    const refs = copyRefs(r.before.refs);
    dropRef(refs, refKey(p.ref));
    await settle(r, "delete-tag", [end], { refs, head: r.common.head });
  },
});
