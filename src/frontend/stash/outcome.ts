// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { BridgeResponse } from "../bridge";
import { isObject } from "../lib/utils";
import { OUTCOME, REFUSAL } from "./texts";

// Plan.md "Texts": `{short ID}` is the 12-character commit ID.
const shortId = (oid: string) => oid.slice(0, 12);

// Feature 015 data-model §8 and §9, plan.md D4, D6 to D8, "Texts" (Outcomes, N6 to N8, items 20 to 22), FR-018, FR-019, FR-022.
// The outcome comes only from the response state, the code, and the typed result fields.
// Plan.md O-28 is open. Its cells return no `outcome`, so the status bar shows its coded line ("… did not complete and left effects: …").

export type StashAction = "stash-push" | "stash-apply" | "stash-pop" | "stash-drop" | "stash-branch";

/** The reviewed facts of the run. `createdSelector` is the `%gd` of the new entry from a `readStashes` result, or null (plan.md D4). */
export type StashRunFacts = { oid: string; selector: string; branch?: string; start?: string; createdSelector?: string | null };

export type StashOutcome = {
  /** The status line. Undefined keeps the coded line of the status bar. */
  outcome?: string;
  /** The status area lines: the conflicted paths (FR-018), or the remedy line of each removed entry and the limit (FR-022). */
  lines: string[];
  /** The copyable remedy commands, in line order. */
  commands: string[];
  /** FR-019: Git could not restore the staged state and changed nothing. */
  retry: boolean;
};

type Removed = { oid: string; command: string | null };

const count = (value: unknown) => (isObject(value) && typeof value.count === "number" ? value.count : 0);
const paths = (value: unknown) => (isObject(value) && Array.isArray(value.paths) ? value.paths.filter((p): p is string => typeof p === "string") : []);
const removedOf = (value: unknown): Removed[] => (Array.isArray(value) ? value.filter((x): x is Removed => isObject(x) && typeof x.oid === "string" && (typeof x.command === "string" || x.command === null)) : []);

/** The FR-022 lines of every removed entry. `lead` gives the lead of an entry with a command. */
function remedies(removed: Removed[], lead: (oid: string) => string): Pick<StashOutcome, "lines" | "commands"> {
  const lines: string[] = [];
  const commands: string[] = [];
  for (const x of removed) {
    // Item 22: a null command replaces the lead and the command with the plain line.
    if (x.command === null) lines.push(OUTCOME.remedyPlain(x.oid));
    else {
      lines.push(`${lead(x.oid)} ${x.command}`);
      commands.push(x.command);
    }
  }
  if (removed.length > 0) lines.push(OUTCOME.remedyLimit);
  return { lines, commands };
}

export function stashOutcome(action: StashAction, response: BridgeResponse, facts: StashRunFacts): StashOutcome {
  const r = isObject(response.result) ? response.result : {};
  const none: StashOutcome = { lines: [], commands: [], retry: false };
  const state = response.state;
  if (response.code === "STALE_REVIEW" && r.reason === "stash-changed") return { ...none, outcome: OUTCOME.stale };
  const short = shortId(facts.oid);

  if (action === "stash-push") {
    const created = typeof r.created === "string" ? r.created : null;
    const selector = facts.createdSelector ?? null;
    const named = created !== null && selector !== null;
    const submodules = isObject(r.remaining) && typeof r.remaining.submodules === "number" && r.remaining.submodules > 0;
    if (state === "succeeded" && named) return { ...none, outcome: submodules ? `${OUTCOME.stashed(selector, shortId(created))} ${OUTCOME.submodules}` : OUTCOME.stashed(selector, shortId(created)) };
    // Data-model §9: differing effects is another writer of `refs/stash` (N6).
    if (state === "completed-with-effects") return { ...none, outcome: OUTCOME.stashListChanged };
    if (state === "failed-with-effects" && named) return { ...none, outcome: r.workingUnchanged === true ? OUTCOME.stashStoppedUnchanged(selector, shortId(created)) : OUTCOME.stashStoppedChanged(selector, shortId(created)) };
    if (state === "failed" && "created" in r && r.created === null) return { ...none, outcome: OUTCOME.nothingToStash };
    return none;
  }

  const removed = removedOf(r.removed);
  if (action === "stash-drop") {
    const reviewedRemoved = r.reviewedRemoved === true;
    const lead = (oid: string) => (oid === facts.oid || !reviewedRemoved ? OUTCOME.remedyLead : OUTCOME.removedToo(shortId(oid)));
    // Failed with effects is O-28 (D8 step 4) or a non-zero exit with a removal. Neither has an approved status line.
    return { ...none, ...remedies(removed, lead), ...(state === "succeeded" ? { outcome: OUTCOME.dropped(facts.selector, short) } : {}) };
  }

  const entryState = isObject(r.stash) && typeof r.stash.state === "string" ? r.stash.state : null;
  if (entryState === null) return none;
  const changed = count(r.changed);
  const conflictedCount = count(r.conflicted);
  const shown = paths(r.conflicted);
  // FR-018: the heading, the first 100 paths, and the count of the others (N4).
  const conflicted = entryState !== "kept-conflicts" ? [] : [OUTCOME.conflictedFiles, ...shown, ...(conflictedCount > shown.length ? [REFUSAL.more(conflictedCount - shown.length)] : [])];
  const branch = facts.branch ?? "";
  const differing = state === "completed-with-effects";
  // Item 20 (O-18): another entry left and the reviewed entry stays.
  const lead = (oid: string) => (oid !== facts.oid && differing ? OUTCOME.removedOther(shortId(oid)) : OUTCOME.remedyLead);
  const fixes = remedies(removed, lead);
  const base: StashOutcome = { ...none, lines: [...conflicted, ...fixes.lines], commands: fixes.commands };
  const pick = (texts: Partial<Record<"stash-apply" | "stash-pop" | "stash-branch", string>>, from: StashOutcome = base) => ({ ...from, ...(texts[action] === undefined ? {} : { outcome: texts[action] }) });

  // Plan.md "Texts" lists the remedy for Drop and item 20 only, so an intended Pop or Create branch shows none (board 13).
  if (state === "succeeded") return pick({ "stash-apply": OUTCOME.applied(facts.selector, changed), "stash-pop": OUTCOME.popped(facts.selector, changed), "stash-branch": OUTCOME.branched(branch, shortId(facts.start ?? ""), facts.selector) }, none);
  // Data-model §9 removal cases (c) and (e): `kept-stash-changed` with differing effects.
  if (differing && entryState === "kept-stash-changed") return pick({ "stash-pop": OUTCOME.popListChanged(facts.selector, changed, short), "stash-branch": OUTCOME.branchListChanged(branch, facts.selector, changed, short) });
  if (state === "failed-with-effects") {
    // No approved text: Create branch with conflicts, a partial checkout, removal case (b), and `kept-not-found` (N9 needs a Cancel fact that the result does not carry).
    // `kept-stash-changed` here is removal case (d), O-28.
    if (entryState === "kept-conflicts") return pick({ "stash-apply": OUTCOME.conflicts(facts.selector, conflictedCount, short), "stash-pop": OUTCOME.conflicts(facts.selector, conflictedCount, short) });
    if (entryState === "kept-failed-apply") return pick({ "stash-apply": OUTCOME.applyStopped(changed, short), "stash-pop": OUTCOME.applyStopped(changed, short), "stash-branch": OUTCOME.branchApplyStopped(branch, short) });
    return base;
  }
  // No effects with a non-zero Git exit (`conclude`, GIT_FAILED). Other codes keep the coded line.
  if (state === "failed" && response.code === "GIT_FAILED") {
    if (entryState === "kept-failed-checkout") return { ...base, outcome: OUTCOME.noSwitch(short) };
    if (action !== "stash-branch" && r.retryWithoutIndex === true) return { ...base, outcome: OUTCOME.noIndex(facts.selector), retry: true };
    if (action !== "stash-branch") return { ...base, outcome: OUTCOME.gitStopped };
  }
  return base;
}
