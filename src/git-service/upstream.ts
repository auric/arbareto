// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 plan.md D6, research.md R4, data-model §4, and spec FR-040 to FR-046: Set upstream and Remove upstream.
// Git writes the configuration with its own lock and no compare-and-set, so the fresh `%(upstream)` read decides the outcome.

import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, TRUST_INPUT_BYTES } from "../contracts/limits";
import { redactUrlUserInfo } from "../contracts/submodules";
import { configListArgs, isRefName } from "./commands";
import { isStop, type Fact, type ObserveContext } from "./hunk-publish";
import { localSectionKeys, refTarget, unavailable, type Refused } from "./ref-facts";
import { changedRefs, changes } from "./sync";
import { pushRecordArgs } from "./sync-commands";
import { observe } from "./sync-integrate";
import { parsePushRecord, trackingOf } from "./sync-parsers";
import { lastValue, readOut, readWave, remoteList } from "./sync-review";
import { parseConfigListing, type ConfigEntry } from "./trust";
import { setUpstreamArgs, unsetUpstreamArgs } from "./workbench-commands";
import { localNameOf, trackingRemotes } from "./workbench-parsers";
import { conclude, killed, registerWorkbenchAction } from "./workbench-review";

const HEADS = "refs/heads/";

// Data-model §4: a change of any value before the step gives STALE_REVIEW.
type UpstreamBound = { upstream: string; remote: (string | null)[]; merge: (string | null)[]; chosen: string | null };

const valuesOf = (entries: readonly ConfigEntry[], key: string) => entries.filter((e) => e.key === key).map((e) => e.value);

// The `%(upstream)` value of the branch. Empty: no upstream. UNKNOWN_TARGET: no such branch.
async function upstreamOf(ctx: ObserveContext, name: string): Promise<Fact<string> | Refused> {
  const out = await readOut(ctx, pushRecordArgs(name), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in out) return { code: "OUTPUT_LIMIT" };
  if (!("value" in out)) return out;
  const record = parsePushRecord(out.value, name, ctx.workspace.objectFormat);
  if (record === null) return { code: "MALFORMED_GIT_OUTPUT" };
  return record === "absent" ? { refused: "UNKNOWN_TARGET" } : { value: record.upstream };
}

// The `branch.<name>.remote` and `branch.<name>.merge` values of a fresh configuration listing.
async function rawKeys(ctx: ObserveContext, name: string): Promise<Fact<{ remote: (string | null)[]; merge: (string | null)[] }>> {
  const read = await readOut(ctx, configListArgs(), TRUST_INPUT_BYTES);
  if ("limited" in read) return { code: "OUTPUT_LIMIT" };
  if (!("value" in read)) return read;
  const entries = parseConfigListing(read.value, false, ctx.workspace.repositoryId);
  if (entries === null) return { code: "MALFORMED_GIT_OUTPUT" };
  return { value: { remote: valuesOf(entries, `branch.${name}.remote`), merge: valuesOf(entries, `branch.${name}.merge`) } };
}

for (const action of ["set-upstream", "unset-upstream"] as const) {
  registerWorkbenchAction<typeof action, UpstreamBound>(action, {
    // builtin/branch.c reads the name `@` as the current branch.
    precheck: (p) => (isRefName(p.branch) && p.branch !== `${HEADS}@` && (p.action === "unset-upstream" || p.upstream === null || isRefName(p.upstream)) ? null : { refused: "INVALID_REQUEST" }),
    async observe(ctx, p, common) {
      const name = p.branch.slice(HEADS.length);
      const chosen = p.action === "set-upstream" ? p.upstream : null;
      const entries = common.listing.entries;
      const isKey = (e: ConfigEntry) => e.key === `branch.${name}.remote` || e.key === `branch.${name}.merge`;
      const listed = entries.filter(isKey).length;
      const reads = await readWave([upstreamOf(ctx, name), remoteList(ctx), chosen === null ? null : refTarget(ctx, chosen), listed === 0 ? { value: 0 } : localSectionKeys(ctx, isKey)]);
      if (isStop(reads)) return reads;
      const [upstream, remotes, target, own] = reads;
      if (!("value" in upstream)) return upstream;
      if (!("value" in remotes)) return "refused" in remotes ? { refused: remotes.refused } : remotes;
      if (!("value" in own)) return own;
      const remote = valuesOf(entries, `branch.${name}.remote`);
      const merge = valuesOf(entries, `branch.${name}.merge`);
      // git-config(1): a key without `=` has no string value, so Git stops on it.
      if ([...remote, ...merge].includes(null)) return unavailable("invalid-config");
      // Research.md P7: Git sets and removes the two keys in the local file alone. A key of another file stays, so Git can keep the old upstream or stop after a partial change.
      if (own.value < listed) return unavailable("config-in-include");
      const last = lastValue(entries, `branch.${name}.remote`) ?? null;
      const plan = {
        branch: p.branch,
        upstream: upstream.value,
        // git-config(1) `branch.<name>.remote`: the value can be a URL. The bound value stays raw.
        remote: last === null ? null : redactUrlUserInfo(last),
        merge: lastValue(entries, `branch.${name}.merge`) ?? null,
        // git-config(1) `branch.<name>.remote`: `.` names the local repository.
        remoteMissing: last !== null && last !== "." && !remotes.value.includes(last),
        chosen,
      };
      const bound: UpstreamBound = { upstream: upstream.value, remote, merge, chosen };
      if (p.action === "unset-upstream") {
        // remote.c `set_merge` and builtin/branch.c `branch_has_merge_config`: Git keeps an upstream only with a remote and a merge value.
        return remote.length === 0 || merge.length === 0 ? unavailable("no-upstream") : { bound, plan };
      }
      // Plan.md D6 panel: the open review gives the plan and no token.
      if (chosen === null) return { bound, plan, token: false };
      if (target !== null && !("value" in target)) return target;
      // Spec FR-041 and feature 011 FR-003: exactly one fetch refspec maps the chosen ref, and its local name maps back to it.
      const of = ctx.workspace.objectFormat;
      const mapped = trackingRemotes(chosen, entries, of);
      if (mapped === null) return unavailable("invalid-config");
      const local = localNameOf(chosen, entries, of);
      if (local === null || mapped.length !== 1 || trackingOf(entries, mapped[0]!, `${HEADS}${local}`) !== chosen) return unavailable("no-remote-branch");
      return { bound, plan };
    },
    started: (p) => p.action,
    async run(r, p, b) {
      const name = p.branch.slice(HEADS.length);
      const end = await r.step(p.action === "set-upstream" ? setUpstreamArgs(b.chosen!, name) : unsetUpstreamArgs(name), "config");
      const settled = await r.reconcile([end]);
      if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action: p.action });
      const o = await observe(r.q, killed([end]));
      if (!("value" in o)) return r.unknown(o, { action: p.action });
      const fresh = await upstreamOf(r.q, name);
      if (!("value" in fresh)) return r.unknown("refused" in fresh ? { code: "GIT_FAILED" } : fresh, { action: p.action });
      // `%(upstream)` stays empty for a remote that `git remote` does not list, so the raw keys show the removal.
      const raw = await rawKeys(r.q, name);
      if (!("value" in raw)) return r.unknown(raw, { action: p.action });
      const { refs, head, state, lock } = o.value;
      const result = { action: p.action, branch: p.branch, upstream: fresh.value };
      const same = !lock && changes(r.before.refs, refs).length === 0 && Bun.deepEquals(head, r.common.head, true) && state === r.common.operationState;
      // Spec FR-045: the fresh values decide. The exit code alone never confirms.
      const wanted = b.chosen === null ? fresh.value === "" && raw.value.remote.length === 0 && raw.value.merge.length === 0 : fresh.value === b.chosen;
      const changed = fresh.value !== b.upstream || !Bun.deepEquals(raw.value, { remote: b.remote, merge: b.merge }, true) || changedRefs(r.before.refs, refs).length > 0 || !same;
      conclude(r, { done: end.exit?.exitCode === 0 && wanted, intended: same, changed, canceled: settled.canceled, failed: end.exit?.exitCode === 0 ? null : end }, result);
    },
  });
}
