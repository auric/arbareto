// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { BridgeResponse } from "../bridge";
import { isObject } from "../lib/utils";
import { OUTCOME, REFUSAL } from "./texts";

// Plan.md "Texts": `{short ID}` is the 12-character commit ID.
const shortId = (oid: string) => oid.slice(0, 12);

// Feature 015 data-model §8 and §9, plan.md D4, D6 to D8, "Texts" (Outcomes, N6 to N8, items 20 to 22), FR-018, FR-019, FR-022.
// The outcome comes only from the response state, the code, and the typed result fields.
// A text that names the new branch needs the proof of `head` in the result: the branch for "Created {branch}", and also the start commit for "at {short ID}".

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

type Removed = { oid: string; command: string | null; state?: unknown };

const count = (value: unknown) => (isObject(value) && typeof value.count === "number" ? value.count : 0);
const paths = (value: unknown) => (isObject(value) && Array.isArray(value.paths) ? value.paths.filter((p): p is string => typeof p === "string") : []);
const removedOf = (value: unknown): Removed[] => (Array.isArray(value) ? value.filter((x): x is Removed => isObject(x) && typeof x.oid === "string" && (typeof x.command === "string" || x.command === null)) : []);
// Data-model §8 `locks`: each lock path, then the 001 lock remedy text once (RepositoryStates `ErrorState` form).
function lockLines(value: unknown): string[] {
  const locks = Array.isArray(value) ? value.filter((x): x is { path: string; remedy: { text: string } } => isObject(x) && typeof x.path === "string" && isObject(x.remedy) && typeof x.remedy.text === "string") : [];
  return [...locks.map((x) => x.path), ...new Set(locks.map((x) => x.remedy.text))];
}
/** A LOCKED refusal: the coded text, then the lock path and the remedy. */
export const withLock = (response: BridgeResponse, text: string) => (response.code === "LOCKED" ? [text, ...lockLines([response.result])].join(" ") : text);

/** The FR-022 lines of the given removed entries. `lead` gives the lead of an entry with a command. A `ref-kept-listed` entry has no safe command, so no line. */
function remedies(removed: Removed[], lead: (oid: string) => string): Pick<StashOutcome, "lines" | "commands"> {
  const lines: string[] = [];
  const commands: string[] = [];
  for (const x of removed) {
    // Data-model §8: a delete would also remove the listed entries, and the item 22 store text would change nothing.
    if (x.state === "ref-kept-listed") continue;
    // Item 22, or D1 for a ref-kept entry: a null command replaces the lead and the command with the plain line.
    if (x.command === null) lines.push(x.state === "ref-kept" ? OUTCOME.remedyRefKept(x.oid) : OUTCOME.remedyPlain(x.oid));
    else {
      lines.push(`${lead(x.oid)} ${x.command}`);
      commands.push(x.command);
    }
  }
  if (lines.length > 0) lines.push(OUTCOME.remedyLimit);
  return { lines, commands };
}

export function stashOutcome(action: StashAction, response: BridgeResponse, facts: StashRunFacts): StashOutcome {
  const r = isObject(response.result) ? response.result : {};
  const none: StashOutcome = { lines: [], commands: [], retry: false };
  const state = response.state;
  if (response.code === "STALE_REVIEW" && r.reason === "stash-changed") return { ...none, outcome: OUTCOME.stale };
  // Contract Δ3: a lock at the run start keeps the coded line, and the status area names the lock.
  if (response.code === "LOCKED") return { ...none, lines: lockLines([r]) };
  const short = shortId(facts.oid);

  if (action === "stash-push") {
    const created = typeof r.created === "string" ? r.created : null;
    const selector = facts.createdSelector ?? null;
    const named = created !== null && selector !== null;
    const submodules = isObject(r.remaining) && typeof r.remaining.submodules === "number" && r.remaining.submodules > 0;
    if (state === "succeeded" && named) return { ...none, outcome: submodules ? `${OUTCOME.stashed(selector, shortId(created))} ${OUTCOME.submodules}` : OUTCOME.stashed(selector, shortId(created)) };
    // Data-model §9: differing effects is another writer of `refs/stash` (N6').
    if (state === "completed-with-effects") return { ...none, outcome: OUTCOME.stashListChanged };
    if (state === "failed-with-effects" && named) return { ...none, outcome: r.workingUnchanged === true ? OUTCOME.stashStoppedUnchanged(selector, shortId(created)) : OUTCOME.stashStoppedChanged(selector, shortId(created)) };
    if (state === "failed" && "created" in r && r.created === null) return { ...none, outcome: OUTCOME.nothingToStash };
    return none;
  }

  const removed = removedOf(r.removed);
  // Plan.md "Texts" (T091, T092): only a reviewed `ref-kept-listed` entry has no approved line.
  const held = removed.some((x) => x.oid === facts.oid && x.state === "ref-kept-listed");
  const found = lockLines(r.locks);
  // D2 leads the lock lines of a killed drop step.
  const locks = found.length === 0 ? [] : [OUTCOME.lockLead, ...found];
  const told = (from: StashOutcome, outcome: string | undefined): StashOutcome => (outcome === undefined ? from : { ...from, outcome });
  if (action === "stash-drop") {
    const reviewedRemoved = r.reviewedRemoved === true;
    // Plan.md O-28: "too" only when the reviewed entry left. Else each removed entry is another entry (item 20).
    const lead = (oid: string) => (oid === facts.oid ? OUTCOME.remedyLead : reviewedRemoved ? OUTCOME.removedToo(shortId(oid)) : OUTCOME.removedOther(shortId(oid)));
    const fixes = remedies(removed, lead);
    const lines: StashOutcome = { ...none, lines: [...locks, ...fixes.lines], commands: fixes.commands };
    // The status bar keeps its coded line.
    if (held) return lines;
    if (state === "succeeded" || (state === "failed-with-effects" && reviewedRemoved)) return told(lines, OUTCOME.dropped(facts.selector, short));
    if (state === "failed-with-effects") return told(lines, removed.length === 0 ? OUTCOME.dropKept(short) : OUTCOME.dropOthers(short));
    return lines;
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
  const dropped = entryState === "dropped";
  // FR-022: the reviewed entry takes the remedy lead, as Drop does. Another entry: "too" when the reviewed entry left, else item 20 (O-18).
  const lead = (oid: string) => (oid === facts.oid ? OUTCOME.remedyLead : dropped ? OUTCOME.removedToo(shortId(oid)) : OUTCOME.removedOther(shortId(oid)));
  const linesOf = (fixes: Pick<StashOutcome, "lines" | "commands">): StashOutcome => ({ ...none, lines: [...locks, ...conflicted, ...fixes.lines], commands: fixes.commands });
  const all = remedies(removed, lead);
  const base = linesOf(all);
  // Board 13: only the intended "Popped" or "Created … at …" line drops the line of the reviewed entry.
  const shortened = remedies(removed.filter((x) => x.oid !== facts.oid), lead);
  const intended = linesOf(shortened);
  // A held reviewed entry keeps the coded line of the status bar. The intended lines leave out the reviewed entry.
  const coded = (from: StashOutcome) => from === base && held;
  const pick = (texts: Partial<Record<"stash-apply" | "stash-pop" | "stash-branch", string | undefined>>, from: StashOutcome = base) => told(from, coded(from) ? undefined : texts[action]);
  const head = isObject(r.head) ? r.head : null;
  const onBranch = facts.branch !== undefined && head !== null && head.state === "branch" && head.target === `refs/heads/${facts.branch}`;
  const atStart = onBranch && facts.start !== undefined && head?.oid === facts.start;

  if (state === "succeeded") return pick({ "stash-apply": OUTCOME.applied(facts.selector, changed), "stash-pop": OUTCOME.popped(facts.selector, changed), "stash-branch": OUTCOME.branched(branch, shortId(facts.start ?? ""), facts.selector) }, none);
  // Data-model §9 removal cases (c) and (e): `kept-stash-changed` with differing effects.
  if (differing && entryState === "kept-stash-changed") return pick({ "stash-pop": OUTCOME.popListChanged(facts.selector, changed, short), "stash-branch": OUTCOME.branchListChanged(branch, facts.selector, changed, short) });
  if (state === "failed-with-effects") {
    // Removal cases (b) and (f) with the reviewed entry removed.
    if (dropped) return pick({ "stash-pop": OUTCOME.popped(facts.selector, changed), "stash-branch": atStart ? OUTCOME.branched(branch, shortId(facts.start ?? ""), facts.selector) : undefined }, action === "stash-pop" || atStart ? intended : base);
    // Removal case (d), the position-0 race (O-28), and `kept-not-found` (N9 needs a Cancel fact that the result does not carry).
    if (entryState === "kept-stash-changed" || entryState === "kept-not-found") return pick({ "stash-pop": OUTCOME.popKept(facts.selector, changed, short), "stash-branch": onBranch ? OUTCOME.branchKept(branch, facts.selector, changed, short) : undefined });
    if (entryState === "kept-conflicts") return pick({ "stash-apply": OUTCOME.conflicts(facts.selector, conflictedCount, short), "stash-pop": OUTCOME.conflicts(facts.selector, conflictedCount, short), "stash-branch": onBranch ? OUTCOME.branchConflicts(branch, facts.selector, conflictedCount, short) : undefined });
    if (entryState === "kept-failed-checkout") return pick({ "stash-branch": OUTCOME.switchIncomplete(short) });
    if (entryState === "kept-failed-apply") return pick({ "stash-apply": OUTCOME.applyStopped(changed, short), "stash-pop": OUTCOME.applyStopped(changed, short), "stash-branch": onBranch ? OUTCOME.branchApplyStopped(branch, short) : undefined });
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
