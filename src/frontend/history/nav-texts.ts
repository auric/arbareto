// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 plan.md "Texts". Placeholders become function parameters.

export const NAV = {
  goTo: "Go to commit",
  goToField: "Commit ID or reference",
  resolving: "Resolving…",
  empty: "Type a commit ID or a reference.",
  notResolved: (text: string) => `Git did not resolve "${text}" to a commit.`,
  lineBreak: "The text has a line break. Remove it.",
  nul: "The text has a NUL character. Remove it.",
  long: "The text is longer than 1,024 bytes.",
  malformed: "Git gave output that Arbareto cannot read: MALFORMED_GIT_OUTPUT.",
  missing: (short: string) => `Commit ${short} is not in the shown history.`,
  limit: (short: string) => `The history stopped at its limit before commit ${short}.`,
  running: "The filter search is still running. Arbareto goes to the commit when it ends.",
  showAllBranches: "Show all branches",
  showAllParents: "Show all parents",
  clearFilter: "Clear filter",
  back: "Back",
  forward: "Forward",
  filterOptions: "Filter options",
  author: "Author",
  committer: "Committer",
  from: "Committed on or after",
  to: "Committed on or before",
  apply: "Apply",
  clear: "Clear",
  fieldTip: "Matches the name and the email address.",
  dateOrder: "The start date is after the end date.",
  dateBounds: "The date must lie between 1970-01-01 and 9999-12-31.",
  dateUnsupported: "Git on this computer does not give exact date filters. Arbareto cannot filter by date.",
  wslUnsupported: "Filter options are not available for WSL repositories yet.",
  authorChip: (text: string) => `Author: ${text}`,
  committerChip: (text: string) => `Committer: ${text}`,
  dateChip: (from?: string, to?: string) => (from !== undefined && to !== undefined ? `Committed: ${from} to ${to}` : from !== undefined ? `Committed: on or after ${from}` : `Committed: on or before ${to}`),
  firstParentChip: "First parent only",
  branchesChip: (refs: readonly string[], name: (ref: string) => string) => `Branches: ${refs.length === 1 ? name(refs[0]!) : refs.length}`,
  clearAuthor: "Clear author filter",
  clearCommitter: "Clear committer filter",
  clearDate: "Clear date filter",
  noMatch: "No commit matches the filter.",
  firstParent: "First parent only",
  merge: (n: number) => `Merge: ${n} parents`,
  missingRef: (name: string) => `${name} (missing)`,
  noSelected: "None of the selected branches exists.",
  find: (text: string) => `Find: ${text}`,
  fromTop: "Search continued from the top.",
  fromBottom: "Search continued from the bottom.",
  findNone: (text: string) => `No loaded row starts with "${text}".`,
  findSearching: "Searching loaded rows. Press Esc to stop.",
} as const;

/** Spec FR-031: the 002 refusal wording with the field name. `what` is the 002 character phrase, or null for the byte bound. */
export const fieldRefusal = (field: "author" | "committer", what: string | null) =>
  what === null ? `Cannot search the ${field} text. It is longer than 1,024 bytes in UTF-8. Shorten it and press Enter again.` : `Cannot search the ${field} text. It holds ${what}. Remove it and press Enter again.`;
