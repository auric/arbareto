// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 plan.md "Texts". The comment names the text ID. `T-earlier-loading` and `T-template-fixup` reuse existing texts (plan.md "Texts").

import type { AuthorRefusal } from "../../contracts/author";
import type { BridgeResponse } from "../bridge";
import { staleText, TEXTS } from "../integrate/texts";

export const EARLIER_BUTTON = "Earlier messages"; // T-earlier-button
export const EARLIER_HEADING = "Your recent messages"; // T-earlier-heading
export const EARLIER_EMPTY = "No message of yours is in the last 500 commits."; // T-earlier-empty
export const EARLIER_UNBORN = "The branch has no commits yet."; // T-earlier-unborn
export const earlierNoIdentity = (key: string) => `Git settings have no ${key}. Set it in Git settings.`; // T-earlier-noident
export const EARLIER_PARTIAL = "Arbareto read only part of the last 500 commits."; // T-earlier-partial
export const earlierExcluded = (n: number) => `${n} messages are not shown. They are too large or are not UTF-8 text.`; // T-earlier-excluded
export const earlierFailed = (code: string) => `Arbareto cannot read earlier messages: ${code}.`; // T-earlier-failed
export const EARLIER_FIXUP = "A fixup commit uses no message."; // T-earlier-fixup, T-template-fixup

export const OPTIONS_BUTTON = "Commit options"; // T-options-button
export const SIGNOFF_ITEM = "Add Signed-off-by"; // T-signoff-item
export const signoffLine = (name: string, email: string) => `Commit adds "Signed-off-by: ${name} <${email}>".`; // T-signoff-line
export const signoffNoIdentity = (key: string) => `Sign-off needs ${key} in Git settings.`; // T-signoff-noident

export const AUTHOR_ITEM = "Set author…"; // T-author-item
export const AUTHOR_LABEL = "Author for this commit"; // T-author-label
export const AUTHOR_PLACEHOLDER = "Name <email>"; // T-author-placeholder
// T-author-form, T-author-empty, T-author-edge, T-author-long.
export const AUTHOR_REFUSAL: Record<AuthorRefusal, string> = {
  form: "Type the author as Name <email>.",
  empty: "The name and the email cannot be empty.",
  edge: `The name and the email cannot start or end with a space or one of these characters: , : ; < > " \\ '. Git removes them.`,
  long: "The author is longer than 1,024 bytes.",
};
export const authorChip = (value: string) => `Author: ${value}`; // T-author-chip
export const AUTHOR_REMOVE = "Remove author"; // T-author-remove

// T-fixup-chip, T-squash-chip. Git gives no subject for a commit with an empty message.
export const targetChip = (kind: "fixup" | "squash", shortId: string, subject: string) => `${kind === "fixup" ? "Fixup for" : "Squash into"} ${shortId}${subject === "" ? "" : ` ${subject}`}`;
export const TARGET_REMOVE = { fixup: "Remove fixup target", squash: "Remove squash target" }; // T-fixup-remove, T-squash-remove
export const fixupEditor = (shortId: string) => `A fixup commit takes its message from commit ${shortId}.`; // T-fixup-editor
export const squashHint = (subject: string) => `Optional. Git adds this text after "squash! ${subject}".`; // T-squash-hint
export const fixupStale = (shortId: string) => `The current branch no longer contains commit ${shortId}. Arbareto created no commit.`; // T-fixup-stale
export const targetBranchChanged = (kind: "fixup" | "squash") => `The current branch changed, so Arbareto removed the ${kind} target.`; // Draft

export const targetEnded = (kind: "fixup" | "squash") => `Arbareto removed the ${kind} target, because the commit can exist. Check History before you commit again.`;
export const AMEND_UNCONFIRMED = "Amend last commit needs your confirmation. Select Commit again.";
export const REPOSITORY_UNAVAILABLE_TEXT = "Arbareto cannot read the repository.";
export const ENCODING_UNSUPPORTED = "Arbareto supports only commit messages in UTF-8.";
const REFUSED: Partial<Record<string, string>> = {
  UNKNOWN_TARGET: TEXTS.stale,
  BUSY: "Git is busy or too slow. Try again.",
  DEADLINE: "Git is busy or too slow. Try again.",
  OPERATION_IN_PROGRESS: "Finish or abort the current operation first.",
  TRUST_REQUIRED: "Review trust first.",
  TRUST_CHANGED: "Review trust first.",
  GIT_UNAVAILABLE: "Check Git in Settings.",
  GIT_UNSUPPORTED: "Check Git in Settings.",
  REPOSITORY_UNAVAILABLE: REPOSITORY_UNAVAILABLE_TEXT,
  OUTPUT_LIMIT: "The staged list is too large.",
  GIT_FAILED: "Git could not check the commit.",
  MALFORMED_GIT_OUTPUT: "Git could not check the commit.",
  PROCESS_OWNERSHIP_FAILED: "Git could not check the commit.",
  COMMIT_ENCODING_UNSUPPORTED: ENCODING_UNSUPPORTED,
};
/** The text of a refused `reviewCommit` or a `rejected` commit, for the tray and the status bar. `name` is the refused action. Null for a code that shows as a code. */
export function refusalText(name: string, response: BridgeResponse): string | null {
  const refused = REFUSED[response.code ?? ""];
  return staleText(response) ?? (refused === undefined ? null : `${name} did not start. ${refused}`);
}

export const TEMPLATE_ITEM = "Start from template"; // T-template-item
export const templateNote = (path: string, scope: string) => `The message starts from the template ${path} (${scope} settings).`; // T-template-note
export const TEMPLATE_UNSET = "No commit template is set."; // T-template-unset
// T-template-relative for the user's own settings, else T-template-repo.
export const templateRepository = (path: string, scope: string) =>
  `${["global", "system", "command"].includes(scope) ? `The template ${path} depends on this repository` : `This repository sets the template ${path}`} (${scope} settings). Select Start from template to load it.`;
// Contract Δ6 `TEMPLATE_REASONS`: T-template-missing, T-template-notfile, T-template-large, T-template-nottext, T-template-failed.
export function templateRefusal(path: string, reason: string, errno: string | undefined): string {
  switch (reason) {
    case "TEMPLATE_MISSING":
      return `Arbareto cannot load the template ${path}. The file does not exist.`;
    case "TEMPLATE_NOT_FILE":
      return `Arbareto cannot load the template ${path}. It is not a file.`;
    case "TEMPLATE_TOO_LARGE":
      return `Arbareto cannot load the template ${path}. It is larger than 64 KiB.`;
    case "TEMPLATE_NOT_TEXT":
      return `Arbareto cannot load the template ${path}. It is not UTF-8 text.`;
    default:
      // Contract Δ6 makes `errno` optional. Without it, the text names the reason code.
      return `Arbareto cannot load the template ${path}: ${errno ?? reason}.`;
  }
}
export const TEMPLATE_UNCHANGED = "The message is still the template. Edit it first."; // T-template-unchanged

export const REPLACE_TITLE = "Replace the message?"; // T-replace-title
export const REPLACE_BODY = "The message box holds other text. The selected message replaces it."; // T-replace-body
export const REPLACE_CONFIRM = "Replace"; // T-replace-confirm

export const AMEND_PUSH_HELD = "Commit and push cannot push an amend of a pushed commit. Select Commit, then use Force push with lease."; // T-amend-push-held
export const AMEND_PUSH_UNKNOWN = "Arbareto cannot check whether the upstream has this commit. Select Commit, then push."; // T-amend-push-unknown

// Contract Δ3 `result.changed`: `expected` and `actual` are `name <email>`.
export const changedSignoff = (expected: string) => `The new commit has no Signed-off-by trailer for ${expected}. The result differs from the request.`; // T-changed-signoff
export const changedAuthor = (actual: string, expected: string) => `The new commit has the author ${actual}, not ${expected}. The result differs from the request.`; // T-changed-author
