// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Alert02Icon, Cancel01Icon, ShieldAlertIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { authorValue, parseAuthor } from "../../contracts/author";
import type { CommitOptions } from "../../contracts/commit-options";
import type { ReviewCommitResult, WorkspaceSnapshot } from "../../contracts/envelope";
import type { TerminalState } from "../../contracts/errors";
import { COMMIT_MESSAGE_BYTES } from "../../contracts/limits";
import { codeText, failureText, unknownFormText } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { BLOCKED_TEXT, IN_APP_STATES, STALE_TEXT, type Blocked, type StagingTarget } from "../changes/HunkControls";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { IconButton } from "../components/icon-button";
import { RUNNING_REASON, RunningTooltip } from "../components/running-tooltip";
import { visibleText } from "../history/CommitDetails";
import { REVIEW_PENDING } from "../history/commit-texts";
import { branchName } from "../history/HistoryView";
import { TEXTS } from "../integrate/texts";
import { KEYS } from "../keyboard/shortcuts";
import { shortRef } from "../refs/ReferencesSidebar";
import type { createDrafts } from "../state/drafts";
import { branchState, type Amend, type AuthorState, type CommitViewState, type FixupTarget } from "../state/workbench";
import { shortId, trackOperation, type StatusOperation } from "../status/OperationStatus";
import { isObject } from "../lib/utils";
import { GuideLines, guideStyle, SummaryCounter } from "./MessageGuide";
import { isTrustReport, trustBeforeReview, trustFailureCode, type TrustReport } from "../trust/TrustChip";
import type { Spelling } from "../spelling/engine";
import { SpellChip, spellStatus } from "../spelling/SpellChip";
import { useSpellMenu } from "../spelling/SpellMenu";
import { SpellMirror } from "../spelling/SpellMirror";
import { CommitOptionsMenu, readSignoff, writeSignoff } from "./CommitOptionsMenu";
import { EarlierMessages } from "./EarlierMessages";
import {
  AMEND_PUSH_HELD,
  AMEND_PUSH_UNKNOWN,
  AMEND_UNCONFIRMED,
  AUTHOR_LABEL,
  AUTHOR_PLACEHOLDER,
  AUTHOR_REFUSAL,
  AUTHOR_REMOVE,
  authorChip,
  changedAuthor,
  changedSignoff,
  EARLIER_FIXUP,
  fixupEditor,
  fixupStale,
  refusalText,
  REPLACE_BODY,
  REPLACE_CONFIRM,
  REPLACE_TITLE,
  signoffLine,
  signoffNoIdentity,
  squashHint,
  TARGET_REMOVE,
  targetBranchChanged,
  targetChip,
  targetEnded,
  TEMPLATE_ITEM,
  TEMPLATE_UNCHANGED,
  TEMPLATE_UNSET,
  templateNote,
  templateRefusal,
  templateRepository,
} from "./texts";

// plan.md "Task flow and command placement" (Compose a commit, Commit, Commit outcome) and "Keyboard and focus" (Message, Unavailable control).
// Feature 004 spec FR-047 (message guide), FR-098 to FR-100 (Amend last commit), plan.md D8 "Amend last commit", and D15 (running rule, texts).
// Feature 020 plan.md D8 (option buttons, option line), D9, "Texts"; data-model §1, §2, §4, §5; contract Δ3 to Δ6.

type Head = WorkspaceSnapshot["head"];
type Drafts = ReturnType<typeof createDrafts>;

export const HOOK_DISCLOSURE = "Git will run approved hooks. They or other Git tools can change the result during execution.";
// Contract §5: `commit -F` refuses a message of only U+0020, U+0009, U+000A, and U+000D (src/contracts/envelope.ts `CommitMessage`).
const BLANK = /^[ \t\n\r]*$/;
const encoder = new TextEncoder();

export type CommitTrayProps = {
  bridge: Pick<ReturnType<typeof createBridge>, "readTrust" | "reviewCommit" | "commit" | "readCommitIdentity" | "readEarlierMessages" | "readCommitTemplate">;
  /** The repository and the generation of the shown snapshot. */
  target: StagingTarget | null;
  /** The shown snapshot ID. Null before the first status read. */
  snapshotId: string | null;
  /** Contract §3 `worktreeKey`: the draft key. */
  worktreeKey: string | null;
  drafts: Drafts;
  head: Head | null;
  /** The entry count of the Staged list. */
  staged: number;
  /** `incomplete` for a limited status read, `loading` while a status page loads. */
  status: "incomplete" | "loading" | null;
  /** A workspace state that blocks the commit, such as a running operation. */
  blocked?: Blocked;
  /** Asks for trust through the shell (feature 004 plan.md D12). Resolves true after an approval. */
  requestTrust(report: TrustReport): Promise<boolean>;
  /** Feature 004 spec FR-072: the inline reason after Not now, or null. Commit is then unavailable. */
  trustReason?: string | null;
  onOperation?(op: StatusOperation): void;
  /** A terminal `commit` response, or a refused `reviewCommit`. The read after it reconciles the view (contract §3). It can resolve when that read ends. */
  onEnded?(response: BridgeResponse): void | Promise<unknown>;
  fieldRef?: Ref<HTMLTextAreaElement>;
  /** Feature 003 FR-038: Commit and push runs this after a `succeeded` commit, with the HEAD ref of the press. Without it, the tray shows no Commit and push. */
  onPush?(branch: string | undefined): void;
  /** Why Push cannot run, or null (feature 003 FR-017). */
  pushReason?: string | null;
  operationState?: WorkspaceSnapshot["operationState"];
  /** Feature 023 spec FR-043: a rebase stopped to edit a commit. */
  editStop?: boolean;
  /** Feature 004 FR-098: the Amend last commit state of the window session. Without it, the tray shows no check box. */
  amend?: { value: Amend | null; onChange(next: Amend | null): void };
  /** Feature 006 plan.md D8: the spell check of the message editor. Without it, the editor shows no marks and no chip. */
  spelling?: Spelling;
  commitRef?: Ref<HTMLButtonElement>;
  /** Feature 020 data-model §1 and §4: the author override, the fixup or squash target, and the loaded template text of the shown worktree for the window session. `onChange` names the worktree, because a commit or a read can end after a worktree switch. `choose` marks a new mode choice: an answer applies only while its result is true. `read` gives the present state, also after this tray unmounts. */
  session: { value: CommitSession; read(key: string): CommitSession; onChange(key: string, patch: Partial<CommitSession>): void; choose(key: string): () => boolean };
};
type CommitSession = Pick<CommitViewState, "author" | "loaded" | "fixup" | "notice" | "amend" | "checking">;

// Feature 004 plan.md D15 "Commit view texts".
export const AMEND_LABEL = "Amend last commit";
const AMEND_UNBORN = "The branch has no commits yet.";
export const amendStatement = (oid: string) => `Commit replaces commit ${shortId(oid)}.`;
// Contract Δ3 `reviewCommit` with `amend` (src/contracts/envelope.ts `ReviewCommitResult`). The renderer bundle holds no zod, so this check reads the fields that the tray uses.
type CommitReview = Extract<ReviewCommitResult, { disclosure: unknown }>;
/** The branch, also an unborn one, or the commit of a detached HEAD. */
const headName = (head: CommitReview["head"]) => (head.state === "detached" ? head.oid : head.target);
type AmendReview = NonNullable<CommitReview["amend"]>;
const TRUST_STATES: readonly unknown[] = ["untrusted", "approved", "changed", "revoked"];
function amendOf(a: unknown): AmendReview | null | undefined {
  if (a === undefined) return undefined;
  if (!isObject(a) || typeof a.headOid !== "string" || typeof a.message !== "string") return null;
  const u = a.upstream;
  const r = a.rewritesUpstream;
  if (u === null) return r === false ? (a as AmendReview) : null;
  if (!isObject(u) || (u.name !== null && typeof u.name !== "string") || typeof u.present !== "boolean") return null;
  return (u.present ? u.name !== null && typeof r === "boolean" : r === "unknown") ? (a as AmendReview) : null;
}
/** The parsed result of a `succeeded` review, or null for a result of another form. */
function commitReviewOf(result: unknown): CommitReview | null {
  if (!isObject(result) || !isObject(result.head) || !isObject(result.disclosure) || typeof result.disclosure.approvalRequired !== "boolean" || !TRUST_STATES.includes(result.disclosure.trust)) return null;
  if (result.reviewToken !== undefined && typeof result.reviewToken !== "string") return null;
  return amendOf(result.amend) === null ? null : (result as CommitReview);
}
// Contract Δ3: the review disclosure states the approval need of an amend, which also runs `post-rewrite`.
const amendNeedsTrust = (r: CommitReview) => r.disclosure.approvalRequired && r.disclosure.trust !== "approved";
/** D15: a null name reads "the upstream branch". A present ref is local, so it takes its short name. An absent one names the remote-side ref in full. */
const upstreamName = (u: AmendReview["upstream"]) => (u?.name == null ? "the upstream branch" : u.present ? shortRef(u.name) : `the upstream branch ${u.name}`);
/** FR-100: the confirmation text for `rewritesUpstream` true, and for `unknown`. */
export const rewriteText = (a: AmendReview) =>
  a.rewritesUpstream === true
    ? `Amend rewrites commit ${shortId(a.headOid)}, which ${upstreamName(a.upstream)} already has. The next push needs Force push with lease.`
    : `Arbareto cannot check whether ${upstreamName(a.upstream)} holds this commit. Amend rewrites it if it was pushed.`;
/** FR-031, contract Δ2: `AMEND_PUSH_REFUSED` names the upstream fact in `rewritesUpstream`. */
function amendPushText(result: unknown): string {
  const r = isObject(result) ? result.rewritesUpstream : undefined;
  return r === true ? AMEND_PUSH_HELD : r === "unknown" ? AMEND_PUSH_UNKNOWN : unknownFormText("Commit");
}
/** FR-098: the box is unavailable for an unborn branch and while a merge, a rebase, a cherry-pick, or a revert is in progress (feature 010 plan.md D6). The second reason is quiet (FR-105). */
export function amendReason(head: Head | null, operationState: WorkspaceSnapshot["operationState"] | undefined, editStop = false): string | null {
  if (head?.state === "unborn") return AMEND_UNBORN;
  if (editStop) return EDIT_STOP;
  return operationState !== undefined && IN_APP_STATES.includes(operationState) ? BLOCKED_TEXT.operation : null;
}


/** plan.md "Compose a commit": the summary line. A count of 1 takes the singular ("Long text"). */
export function summaryLine(head: Head, staged: number): string {
  return `${head.state === "detached" ? "Detached HEAD" : branchName(head.target)}, ${staged} staged ${staged === 1 ? "file" : "files"}`;
}

/** The message that Commit sends: the amend text while the box is checked, else the draft. */
const messageOf = (props: CommitTrayProps) => props.amend?.value?.text ?? (props.worktreeKey === null ? null : props.drafts.draft(props.worktreeKey)?.text) ?? "";
/** The fixup or squash target, or null when HEAD left the branch state of the choice. The review checks that HEAD contains the commit (feature 020 FR-016). */
function targetOf(props: CommitTrayProps): FixupTarget | null {
  const held = props.session.value.fixup;
  return held !== null && props.head !== null && branchState(props.head) !== held.branch ? null : held;
}
/** Feature 004 plan.md D15: a mutation runs. Its reason goes only into the tooltip and the accessible description. */
const runningBlock = (blocked: Blocked | undefined) => blocked === "running" || blocked === "busy";
/** Feature 004 spec FR-105: a merge or a rebase in progress follows the same rule. */
const quietBlock = (blocked: Blocked | undefined) => runningBlock(blocked) || blocked === "operation";
/** A text of the amend column. It adds no content width, so the button row sets the column width and the text wraps to it. */
const COLUMN_TEXT = { contain: "inline-size" } as const;
const noSubscribe = () => () => {};
const noValue = () => null;

/** The reason of a block. It comes before the trust reason. */
const blockReason = (blocked: Blocked | undefined, editStop = false): string | null => (runningBlock(blocked) ? RUNNING_REASON : blocked === "operation" && editStop ? EDIT_STOP : blocked ? BLOCKED_TEXT[blocked] : null);
/** Feature 023 spec FR-043: `commit.ts` refuses a commit at an Edit stop. Continue amends the stopped commit. */
const EDIT_STOP = "Continue the rebase to amend the stopped commit with the staged changes.";

/** plan.md Commit row: the visible reason that disables Commit, or null. An amend without staged changes changes only the message (FR-099). `option`: the feature 020 reason of the author field or the unchanged template. */
function disableReason(props: CommitTrayProps, composing: boolean, option: string | null): string | null {
  const { blocked = null, status, snapshotId, target, staged } = props;
  const text = messageOf(props);
  // Feature 020 data-model §2: a fixup sends no message, and a squash text can be empty.
  const kind = targetOf(props)?.kind;
  return (
    blockReason(blocked, props.editStop) ??
    props.trustReason ??
    (status === "incomplete" ? BLOCKED_TEXT.incomplete : null) ??
    (status === "loading" || snapshotId === null || target === null ? BLOCKED_TEXT.loading : null) ??
    (props.session.value.checking?.() ? REVIEW_PENDING : null) ??
    (staged === 0 && props.amend?.value == null ? "The Staged list is empty." : null) ??
    (kind === undefined && BLANK.test(text) ? "The commit message is empty." : null) ??
    (kind !== "fixup" && (text.includes("\u0000") || encoder.encode(text).length > COMMIT_MESSAGE_BYTES) ? "The commit message is longer than 64 KiB or holds a NUL character." : null) ??
    option ??
    (composing ? "Text input is still composing." : null)
  );
}

// Contract Δ4 `IdentityValue`: an identity, or the keys that Git lacks. The renderer bundle holds no zod, so these checks read the fields that the tray uses.
type Identity = { name: string; email: string } | { keys: string[] };
function identityOf(value: unknown): Identity | null {
  if (!isObject(value)) return null;
  if (typeof value.name === "string" && typeof value.email === "string") return { name: value.name, email: value.email };
  return Array.isArray(value.keys) && value.keys.length > 0 && value.keys.every((k) => typeof k === "string") ? { keys: value.keys as string[] } : null;
}
function identitiesOf(response: BridgeResponse): { author: Identity | null; committer: Identity | null } | null {
  const r = response.result;
  return response.state === "succeeded" && isObject(r) ? { author: identityOf(r.author), committer: identityOf(r.committer) } : null;
}

// Contract Δ6 `ReadCommitTemplateResult`, and the two renderer states before a result.
type TemplateRead =
  | { state: "pending" }
  | { state: "failed" }
  | { state: "unset" }
  | { state: "repositoryScoped"; path: string; scope: string }
  | { state: "loaded"; path: string; scope: string; text: string }
  | { state: "refused"; path: string; scope: string; reason: string; errno?: string };
function templateOf(response: BridgeResponse): TemplateRead {
  const r = response.result;
  if (response.state !== "succeeded" || !isObject(r)) return { state: "failed" };
  if (r.state === "unset") return { state: "unset" };
  if (typeof r.path !== "string" || typeof r.scope !== "string") return { state: "failed" };
  const at = { path: r.path, scope: r.scope };
  if (r.state === "repositoryScoped") return { state: "repositoryScoped", ...at };
  // Plan.md D7: the renderer converts CRLF to LF.
  if (r.state === "loaded" && typeof r.text === "string") return { state: "loaded", ...at, text: r.text.replaceAll("\r\n", "\n") };
  if (r.state === "refused" && typeof r.reason === "string") return { state: "refused", ...at, reason: r.reason, ...(typeof r.errno === "string" ? { errno: r.errno } : {}) };
  return { state: "failed" };
}

// Contract Δ3 `result.changed` (src/contracts/commit-options.ts `ChangedResult`).
function changedText(result: unknown): string | null {
  if (!isObject(result) || !Array.isArray(result.changed)) return null;
  const lines = result.changed.flatMap((c: unknown) => {
    if (!isObject(c) || typeof c.expected !== "string") return [];
    if (c.reason === "SIGNOFF_MISSING") return [changedSignoff(c.expected)];
    return c.reason === "AUTHOR_DIFFERS" && typeof c.actual === "string" ? [changedAuthor(c.actual, c.expected)] : [];
  });
  return lines.length === 0 ? null : lines.join(" ");
}

// Spec FR-002: these terminal states end a commit that Git started, so the author override resets.
// Contract gap: `failed` and `canceled` also end a refusal before the start. The response has no field that tells the two apart.
// `failed` keeps the override, because a preflight refusal ends `failed`. `canceled` resets it.
const STARTED_STATES: readonly string[] = ["succeeded", "canceled", "completed-with-effects", "failed-with-effects", "unknown"];

const NO_AUTHOR: AuthorState = { applied: null, field: null };

export function CommitTray(props: CommitTrayProps) {
  const { bridge, target, snapshotId, worktreeKey, drafts, head, staged } = props;
  const reasonId = useId();
  const field = useRef<HTMLTextAreaElement | null>(null);
  // The props after each await: a trust approval runs a new full read, so the review names the snapshot that shows then.
  const live = useRef(props);
  live.current = props;
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [composing, setComposing] = useState(false);
  // A refusal text of this tray: a trust read failure, a refused review, or the Stale selection text.
  const [ownNotice, setOwnNotice] = useState<{ key: string | null; text: ReactNode }>({ key: null, text: null });
  const notice = props.session.value.notice ?? (ownNotice.key === worktreeKey ? ownNotice.text : null);
  // A commit check can end after History unmounts this tray or after a worktree switch. Its text then goes to the store, and its worktree shows it later.
  const mounted = useRef(true);
  /** Answers the open rewrite confirmation. */
  const confirming = useRef<((confirmed: boolean) => void) | null>(null);
  /** Answers the open replace confirmation. */
  const replacing = useRef<((confirmed: boolean) => void) | null>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  /** True while this tray shows the worktree of the calling render. */
  const here = () => mounted.current && live.current.worktreeKey === worktreeKey;
  // Each confirmation belongs to one worktree, so an unmount or a worktree switch answers it with Cancel.
  useLayoutEffect(
    () => () => {
      confirming.current?.(false);
      replacing.current?.(false);
    },
    [worktreeKey],
  );
  const setNotice = (text: ReactNode) => {
    const shows = here();
    if (shows) setOwnNotice({ key: worktreeKey, text });
    if (worktreeKey !== null && (!shows || props.session.read(worktreeKey).notice !== null)) props.session.onChange(worktreeKey, { notice: shows ? null : text });
  };
  const draft = useSyncExternalStore(drafts.subscribe, () => (worktreeKey === null ? null : drafts.draft(worktreeKey)));
  const failure = useSyncExternalStore(drafts.subscribe, () => (worktreeKey === null ? null : drafts.failure(worktreeKey)));
  const amending = props.amend?.value ?? null;
  const held = props.session.value.fixup;
  const fixup = targetOf(props);
  // Feature 020 data-model §2: a fixup sends no message. The draft stays and shows again after the fixup.
  const noMessage = fixup?.kind === "fixup";
  // FR-098: the check box keeps the earlier draft. The field shows the amend text while the box is checked.
  const text = noMessage ? "" : (amending?.text ?? draft?.text ?? "");
  // FR-100: the open rewrite confirmation, with the facts of the review that asks for it.
  const [rewrite, setRewrite] = useState<{ text: string; resolve(confirmed: boolean): void } | null>(null);
  const cancelRewrite = useRef<HTMLButtonElement>(null);

  // Feature 020 data-model §5: the open replace confirmation. Cancel has the first focus.
  const [replace, setReplace] = useState<{ resolve(confirmed: boolean): void } | null>(null);
  const cancelReplace = useRef<HTMLButtonElement>(null);
  const optionsButton = useRef<HTMLButtonElement>(null);
  // Plan.md D5: the identity feeds the sign-off line and the author prefill.
  const [identity, setIdentity] = useState<ReturnType<typeof identitiesOf>>(null);
  // Plan.md D9: the worktree keys with sign-off on.
  const [signoffKeys, setSignoffKeys] = useState(readSignoff);
  const signoff = worktreeKey !== null && signoffKeys.includes(worktreeKey);
  // Data-model §1: the author override of the worktree.
  const author = worktreeKey === null ? NO_AUTHOR : props.session.value.author;
  const setAuthor = (key: string, next: AuthorState) => live.current.session.onChange(key, { author: next });
  const authorParsed = author.field === null ? null : parseAuthor(author.field);
  const authorReason = typeof authorParsed === "string" ? AUTHOR_REFUSAL[authorParsed] : null;
  // Data-model §4: the open template read, and the text of the worktree that went into the editor last, with its path and scope.
  const [template, setTemplate] = useState<TemplateRead>({ state: "pending" });
  const inserted = worktreeKey === null ? null : props.session.value.loaded;
  const loadedText = inserted?.text ?? null;
  const setInserted = (key: string, next: CommitSession["loaded"]) => live.current.session.onChange(key, { loaded: next });

  // Feature 006 plan.md D8 and D15: the engine sees every text change, and the editor shows from the first mount.
  const spelling = props.spelling;
  const spellBox = useRef<HTMLDivElement | null>(null);
  const spellView = useSyncExternalStore(spelling?.engine.subscribe ?? noSubscribe, spelling?.engine.view ?? noValue);
  const spellState = useSyncExternalStore(spelling?.store.subscribe ?? noSubscribe, spelling?.store.state ?? noValue);
  const spellShown = spellState === null || spellView === null ? null : spellStatus(spellState, spellView);
  useLayoutEffect(() => spelling?.engine.show(), [spelling]);
  useLayoutEffect(() => spelling?.engine.setText(text), [spelling, text]);
  const spellMenu = useSpellMenu(spelling, field, spellBox, (text) => setNotice(text));

  const composingRef = useRef(composing);
  composingRef.current = composing;
  const optionReason = authorReason ?? (!noMessage && loadedText !== null && messageOf(props) === loadedText ? TEMPLATE_UNCHANGED : null);
  const liveOption = useRef(optionReason);
  liveOption.current = optionReason;
  const reason = disableReason(props, composing, optionReason);
  const disabled = reason !== null || busy;

  const focusField = () => field.current?.focus();

  const setTarget = (key: string | null, next: FixupTarget | null) => void (key !== null && live.current.session.onChange(key, { fixup: next }));
  // The target belongs to one branch state, so a switch of the branch removes it.
  // A commit moves a detached HEAD itself, and that move can show before its response. So the check waits for the end of the commit.
  const committing = busy || runningBlock(props.blocked);
  useEffect(() => {
    if (held === null || fixup !== null || committing) return;
    setTarget(worktreeKey, null);
    setNotice(targetBranchChanged(held.kind));
  }, [held, fixup, worktreeKey, committing]);

  /** Contract Δ1: the options of the next review and commit. No option gives no `options` field. A valid value that the user typed in the open author field counts as applied (user decision 2026-12-21). An untouched prefill does not. */
  function optionsOf(): { options: CommitOptions } | Record<string, never> {
    const used = author.edited === true && authorParsed !== null && typeof authorParsed === "object" ? authorParsed : author.applied;
    const options: CommitOptions = { ...(signoff ? { signoff: true as const } : {}), ...(used === null ? {} : { author: used }), ...(fixup === null ? {} : { fixup: { kind: fixup.kind, oid: fixup.oid } }) };
    return Object.keys(options).length === 0 ? {} : { options };
  }

  /** Data-model §5. Null: the box took the text at once or holds it already. Else the confirmation, which resolves true after Replace. */
  function insert(value: string, stored = value): Promise<boolean> | null {
    const read = () => {
      const now = live.current;
      const amend = now.amend?.value ?? null;
      return { now, amend, current: amend?.text ?? (now.worktreeKey === null ? "" : (now.drafts.draft(now.worktreeKey)?.text ?? "")) };
    };
    const write = () => {
      const { now, amend } = read();
      if (amend !== null) now.amend?.onChange({ ...amend, text: value });
      else if (now.worktreeKey !== null) void now.drafts.change(now.worktreeKey, value, stored);
    };
    const { amend, current } = read();
    if (current === value) return null;
    if (amend === null && BLANK.test(current)) {
      write();
      return null;
    }
    return new Promise<boolean>((resolve) => {
      replacing.current = (confirmed) => {
        replacing.current = null;
        refocus.current = true;
        setReplace(null);
        if (confirmed) write();
        resolve(confirmed);
      };
      setReplace({ resolve: replacing.current });
    });
  }
  // Plan.md D8 "Focus": the editor takes the focus after the confirmation unmounts.
  const refocus = useRef(false);
  useEffect(() => {
    if (replace !== null || !refocus.current) return;
    refocus.current = false;
    focusField();
  }, [replace]);

  /** FR-025: a loaded template goes into an empty box when no amend, fixup, squash, or operation is active. */
  async function openTemplate(key: string, reviewed: StagingTarget) {
    setTemplate({ state: "pending" });
    const read = templateOf(await bridge.readCommitTemplate(reviewed, {}));
    const left = () => live.current.worktreeKey !== key || live.current.target?.repositoryId !== reviewed.repositoryId;
    if (left()) return;
    setTemplate(read);
    // An insert before the draft read ends can replace a stored draft that the user cannot see.
    if (read.state !== "loaded" || !(await live.current.drafts.restored(key)) || left()) return;
    const now = live.current;
    // FR-027: a stored draft can equal the template.
    if (now.drafts.draft(key)?.text === read.text) return setInserted(key, read);
    // A merge or rebase in progress blocks the insert (FR-025). Each other state but `normal` can also hold one, so it blocks too.
    const quiet = now.amend?.value == null && targetOf(now) === null && (now.operationState === undefined || now.operationState === "normal");
    if (!quiet || !BLANK.test(messageOf(now))) return;
    // FR-027: the store keeps no untouched template, because a restart loses the loaded text that blocks Commit.
    void now.drafts.change(key, read.text, "");
    setInserted(key, read);
  }

  /** FR-022 and FR-028: Start from template reads the file with `load` and applies the data-model §5 rule. */
  async function startTemplate() {
    const reviewed = live.current.target;
    const key = live.current.worktreeKey;
    if (reviewed === null || key === null) return focusField();
    setNotice(null);
    const response = await bridge.readCommitTemplate(reviewed, { load: true });
    const read = templateOf(response);
    if (live.current.target?.repositoryId !== reviewed.repositoryId || live.current.worktreeKey !== key) return focusField();
    if (read.state === "loaded") {
      const pending = insert(read.text, "");
      // The confirmation returns the focus to the editor when it closes.
      if (pending === null) focusField();
      else if (!(await pending)) return;
      setTemplate(read);
      const { amend, session } = live.current;
      const held = session.read(key).loaded;
      setInserted(key, { ...read, draft: amend?.value == null || (held !== null && held.draft !== false) });
      return;
    }
    if (read.state === "unset" || read.state === "refused") setTemplate(read);
    setNotice(read.state === "unset" ? TEMPLATE_UNSET : read.state === "refused" ? templateRefusal(read.path, read.reason, read.errno) : failureText(TEMPLATE_ITEM, response));
    focusField();
  }

  // Plan.md D5 and data-model §4: the identity and the template are read at workspace open.
  const repositoryId = target?.repositoryId ?? null;
  useEffect(() => {
    const reviewed = live.current.target;
    if (reviewed === null || worktreeKey === null) return;
    let current = true;
    setIdentity(null);
    void live.current.bridge.readCommitIdentity(reviewed).then((response) => void (current && setIdentity(identitiesOf(response))));
    void openTemplate(worktreeKey, reviewed);
    return () => {
      current = false;
    };
    // The reads run once per repository and worktree, not per snapshot.
  }, [repositoryId, worktreeKey]);

  async function activate(push = false) {
    if (disabled || running.current || target === null || snapshotId === null || worktreeKey === null) return;
    running.current = true;
    const chosen = props.session.choose(worktreeKey);
    setBusy(true);
    setNotice(null);
    try {
      const amended = (props.amend?.value ?? null) !== null;
      // Contract Δ3: the commit sends the options that the review bound.
      const options = optionsOf();
      // Opens the Trust dialog when `needed` holds for the report. False after a failed read or a refused approval.
      const trusted = async (needed: (report: TrustReport) => boolean) => {
        const trust = await bridge.readTrust({ repositoryId: target.repositoryId });
        if (trust.state === "succeeded" && isTrustReport(trust.result)) return !needed(trust.result) || (await props.requestTrust(trust.result));
        setNotice(failureText("Trust review", trust, trustFailureCode(trust)));
        return false;
      };
      // The store holds the mode after History unmounts this tray, and `live` does not.
      const before = props.session.value.amend;
      const sameMode = () => {
        const now = props.session.read(worktreeKey);
        return now.fixup === fixup && now.amend === before && !now.checking?.() && (!here() || targetOf(live.current) === fixup);
      };
      /** True when a later choice or a branch switch replaced the reviewed mode. Nothing ran, and the notice says so. A second Commit of the next tray replaces this one with no text. */
      const replaced = () => {
        if (chosen() && sameMode()) return false;
        if (mounted.current || !sameMode()) setNotice(TEXTS.stale);
        return true;
      };
      // The awaits can change the workspace, the staged list, the message, or the box. The disable rules apply again.
      const shown = () => {
        const now = live.current;
        const same = now.target !== null && now.snapshotId !== null && now.target.repositoryId === target.repositoryId && now.worktreeKey === worktreeKey && (now.amend?.value != null) === amended;
        return same && disableReason(now, composingRef.current, liveOption.current) === null ? { now, reviewed: now.target!, snapshotId: now.snapshotId! } : null;
      };
      // plan.md Commit row: the Trust dialog opens first when `commit` needs an approval that the workspace lacks.
      // An amend takes the need from its review disclosure instead (contract Δ3).
      if (!amended && !(await trusted(trustBeforeReview))) return focusField();
      if (replaced()) return focusField();
      let current = shown();
      if (current === null) return focusField();
      // The commit sends the message that the disable rules checked. An edit during the review stays as the draft.
      const submission = amended || noMessage ? null : drafts.submit(worktreeKey);
      // Plan.md D3: only the review reads `push`. It refuses an amend that rewrites the upstream, or one that cannot tell (FR-031).
      const pushed = push ? { push: true as const } : {};
      let review = await bridge.reviewCommit(current.reviewed, amended ? { snapshotId: current.snapshotId, amend: true, ...options, ...pushed } : { snapshotId: current.snapshotId, ...options, ...pushed });
      let parsed = review.state === "succeeded" ? commitReviewOf(review.result) : null;
      if (amended && parsed !== null && amendNeedsTrust(parsed)) {
        if (!(await trusted(() => true))) return focusField();
        if (replaced()) return focusField();
        // The approval runs a new full read, so the review names the snapshot that shows then.
        current = shown();
        if (current === null) return focusField();
        review = await bridge.reviewCommit(current.reviewed, { snapshotId: current.snapshotId, amend: true, ...options, ...pushed });
        parsed = review.state === "succeeded" ? commitReviewOf(review.result) : null;
      }
      const amend = current.now.amend?.value ?? null;
      const token = parsed?.reviewToken;
      if (replaced()) return focusField();
      if (token === undefined) {
        // Contract §3 `reviewCommit`: a result without `reviewToken` reviewed an empty staged scope, so the shown Staged list is stale.
        const malformed = review.state === "succeeded" && parsed === null;
        const lost = review.code === "FIXUP_NOT_CONTAINED" && fixup !== null;
        if (lost) setTarget(worktreeKey, null);
        setNotice(lost ? fixupStale(fixup.shortId) : malformed ? unknownFormText("Commit") : review.code === "AMEND_PUSH_REFUSED" ? amendPushText(review.result) : review.state === "succeeded" || (review.code === "STALE_REVIEW" && fixup === null) ? STALE_TEXT : (refusalText("Commit", review) ?? codeText("Commit did not start: ", review.code ?? review.state)));
        props.onEnded?.(review);
        return focusField();
      }
      // The user pressed Commit for the shown branch. A detached HEAD counts as its commit.
      if (props.head === null || headName(parsed!.head) !== headName(props.head)) {
        setNotice(TEXTS.stale);
        props.onEnded?.(review);
        return focusField();
      }
      const { reviewed } = current;
      let response: BridgeResponse;
      if (amend !== null) {
        // FR-099: the amend binds to the HEAD commit whose message the box loaded. A moved HEAD refuses and asks for a refresh.
        const reviewedAmend = parsed!.amend ?? null;
        // An amend review always carries the amend part, so a result without it has an unknown form.
        if (reviewedAmend === null || reviewedAmend.headOid !== amend.headOid) {
          setNotice(reviewedAmend === null ? unknownFormText("Commit") : STALE_TEXT);
          props.onEnded?.(review);
          return focusField();
        }
        // FR-100: `true` and `unknown` need the destructive confirmation first. Only `false` skips it. Cancel has the first focus.
        const confirm = reviewedAmend.rewritesUpstream !== false;
        // A tray that left the worktree shows no confirmation, and its open confirmation counts as Cancel.
        const ask = () =>
          new Promise<boolean>((resolve) => {
            confirming.current = resolve;
            setRewrite({ text: rewriteText(reviewedAmend), resolve });
          });
        if (confirm && !(here() && (await ask()))) {
          setRewrite(null);
          if (!here()) setNotice(AMEND_UNCONFIRMED);
          return focusField();
        }
        if (replaced()) return focusField();
        const payload = { reviewToken: token, message: amend.text, confirmFullScope: true as const, amend: true as const, ...(confirm ? { confirmRewrite: true as const } : {}), ...options };
        response = await trackOperation("commit", undefined, (onProgress) => bridge.commit(reviewed, payload, onProgress), props.onOperation);
        if (response.code === "STALE_REVIEW") setNotice(TEXTS.stale);
        // An amend text that changed during the run stays. It then belongs to the new commit, so the next Commit can amend with it.
        const later = props.session.read(worktreeKey).amend;
        const created = isObject(response.result) ? response.result.commitOid : undefined;
        if (chosen()) {
          if (response.state === "succeeded") props.amend?.onChange(null);
        } else if (later?.headOid === amend.headOid && typeof created === "string") props.amend?.onChange({ headOid: created, message: amend.text, text: later.text });
      } else {
        // Contract Δ3: a fixup and a blank squash text send the empty message. Without a target, the disable check holds a non-blank draft.
        const typed = submission?.text ?? "";
        const message = fixup !== null && BLANK.test(typed) ? "" : typed;
        response = await trackOperation("commit", undefined, (onProgress) => bridge.commit(reviewed, { reviewToken: token, message, confirmFullScope: true, ...options }, onProgress), props.onOperation);
        if (response.code === "STALE_REVIEW") setNotice(TEXTS.stale);
        if (submission !== null) void drafts.complete(submission, response.state as TerminalState);
      }
      // Data-model §1 and §4: a started commit resets the author override, the target, and the loaded template text.
      if (STARTED_STATES.includes(response.state)) {
        setAuthor(worktreeKey, NO_AUTHOR);
        // `canceled` states no effect (contract §9), so no commit took the target. A target that the user chose during the run stays.
        if (fixup !== null && response.state !== "canceled" && props.session.read(worktreeKey).fixup === fixup) {
          setTarget(worktreeKey, null);
          if (response.state === "unknown" || response.state === "failed-with-effects") setNotice(targetEnded(fixup.kind));
        }
        // A fixup keeps the draft, so the FR-027 check of an unchanged template stays too.
        if (!noMessage) setInserted(worktreeKey, null);
      }
      const changed = changedText(response.result);
      if (changed !== null) setNotice(changed);
      const reconciled = props.onEnded?.(response);
      // FR-025: a commit that empties the box reads the template again. The reconcile read advances the generation (contract §8), so the read waits for it.
      void Promise.resolve(reconciled).then(() => {
        const now = live.current;
        if (now.target !== null && now.worktreeKey !== null && BLANK.test(messageOf(now))) void openTemplate(now.worktreeKey, now.target);
      });
      // Feature 003 FR-038: only a reconciled intended success starts the push.
      // The reconcile read advances the generation after the new HEAD (contract §8), so the push review waits for it.
      if (push && response.state === "succeeded") {
        await reconciled;
        if (live.current.target?.repositoryId === target.repositoryId) live.current.onPush?.(head === null || head.state === "detached" ? undefined : head.target);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  // FR-098: checking loads the HEAD message through `reviewCommit` with `amend` (contract Δ3). Clearing shows the draft again.
  const amendBlock = amendReason(head, props.operationState, props.editStop);
  async function toggleAmend(checked: boolean) {
    const box = props.amend;
    if (box === undefined || props.session.value.checking?.()) return;
    if (!checked) return box.onChange(null);
    if (amendBlock !== null || target === null || snapshotId === null || worktreeKey === null) return;
    const chosen = props.session.choose(worktreeKey);
    props.session.onChange(worktreeKey, { checking: chosen });
    setNotice(null);
    try {
      const review = await bridge.reviewCommit(target, { snapshotId, amend: true });
      if (!chosen()) return;
      const loaded = review.state === "succeeded" ? (commitReviewOf(review.result)?.amend ?? null) : null;
      if (loaded === null) return setNotice(refusalText(AMEND_LABEL, review) ?? failureText(AMEND_LABEL, review, undefined, `${AMEND_LABEL} did not start: `));
      // `box` belongs to the worktree of the check, also after a worktree switch.
      box.onChange({ headOid: loaded.headOid, message: loaded.message, text: loaded.message });
      setTarget(worktreeKey, null);
    } finally {
      if (props.session.read(worktreeKey).checking === chosen) props.session.onChange(worktreeKey, { checking: null });
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!noMessage && spellMenu.onKeyDown(event)) return;
    if (event.key !== "Enter" || !event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    // During IME composition every key goes to the IME (plan.md Message row).
    if (event.repeat || event.nativeEvent.isComposing || composing) return;
    if (!event.shiftKey) void activate();
    else pushFromTray();
  }

  // Plan.md "UI states": the Earlier messages and Start from template reasons.
  const earlierReason = noMessage ? EARLIER_FIXUP : target === null || snapshotId === null || worktreeKey === null ? BLOCKED_TEXT.loading : null;
  const templateReason =
    noMessage
      ? EARLIER_FIXUP
      : template.state === "pending"
        ? REVIEW_PENDING
        : template.state === "unset"
          ? TEMPLATE_UNSET
          : template.state === "refused"
            ? templateRefusal(template.path, template.reason, template.errno)
            : null;
  // FR-026: during Amend, the editor shows the amend text and not the draft.
  const templateLine = inserted !== null ? (amending === null && inserted.draft !== false ? templateNote(inserted.path, inserted.scope) : null) : template.state === "repositoryScoped" ? templateRepository(template.path, template.scope) : null;
  const committer = identity?.committer ?? null;
  const signoffText = !signoff || committer === null ? null : "keys" in committer ? signoffNoIdentity(committer.keys[0]!) : signoffLine(committer.name, committer.email);
  // Plan.md D8 "Focus": only Set author… focuses the field. A field that the window session restores takes no focus.
  const authorFocus = useRef(false);
  function openAuthor() {
    if (worktreeKey === null) return;
    const prefill = author.applied ?? (identity?.author != null && !("keys" in identity.author) ? identity.author : null);
    authorFocus.current = author.field === null;
    setAuthor(worktreeKey, { applied: author.applied, field: prefill === null ? "" : authorValue(prefill) });
  }
  function applyAuthor() {
    if (worktreeKey === null || authorParsed === null || typeof authorParsed === "string") return;
    setAuthor(worktreeKey, { applied: authorParsed, field: null });
    focusField();
  }

  const shownReason = busy ? null : reason;
  const pushReason = busy ? null : (reason ?? props.pushReason ?? null);
  // The Commit reason also blocks Commit and push. Its line then serves both buttons.
  const pushSharesReason = shownReason !== null;
  const pushFromTray = () => void (props.onPush !== undefined && pushReason === null && activate(true));
  // Plan.md D15: a reason because an operation runs shows only in the tooltip and the accessible description.
  const hideReason = quietBlock(props.blocked);
  // Plan.md D15 "Trust texts": the Commit trust reason shows beside Commit, after the shield icon.
  const trustShown = shownReason !== null && blockReason(props.blocked) === null && props.trustReason != null;
  // The focus goes to Commit after Create fixup commit, so its description names the target.
  const describe = (reason: string | null) => [reason, fixup === null ? null : `${reasonId}-target`].filter(Boolean).join(" ") || undefined;
  const commitButton = (
    <Button ref={props.commitRef} aria-keyshortcuts="Control+Enter" disabled={disabled} focusableWhenDisabled aria-describedby={describe(shownReason === null ? null : reasonId)} onClick={() => void activate()}>
      Commit (Ctrl+Enter)
    </Button>
  );
  // The field row keeps two message lines, the 8 px field padding, and the 2 px field border (001 plan.md "Section minima"). `trayFieldMin` in profiles.ts counts the same height.
  return (
    <div className="grid h-full min-h-0 gap-x-2 gap-y-1" style={{ gridTemplateColumns: "minmax(0, 1fr) fit-content(50%)", gridTemplateRows: "auto minmax(calc(2 * var(--leading-code) + 10px), 1fr) auto" }}>
      <div className="col-span-2 flex items-center gap-2">
        <span className="font-semibold">Commit message</span>
        {/* Plan.md D8 "Chip": a 12 px gap after the label. */}
        {spellShown === null ? null : (
          <span className="ml-1 flex">
            <SpellChip status={spellShown} linesId={`${reasonId}-spell`} />
          </span>
        )}
        {spellShown?.count == null ? null : (
          <span id={`${reasonId}-count`} className="sr-only">
            {spellShown.count}
          </span>
        )}
        <span className="ml-auto">
          <SummaryCounter id={`${reasonId}-counter`} text={text} />
        </span>
      </div>
      <div ref={spellBox} className="grid min-h-0">
        <SpellMirror view={spellView} field={field}>
          <textarea
            ref={(element) => {
              field.current = element;
              const r = props.fieldRef;
              if (typeof r === "function") r(element);
              else if (r) r.current = element;
            }}
            aria-label="Commit message"
            aria-describedby={[
              `${reasonId}-counter`,
              `${reasonId}-guide`,
              noMessage ? `${reasonId}-fixup` : null,
              failure === null ? null : `${reasonId}-save`,
              spellShown?.count == null ? null : `${reasonId}-count`,
              spellShown === null ? null : `${reasonId}-spell`,
            ]
              .filter(Boolean)
              .join(" ")}
            value={text}
            spellCheck={false}
            disabled={worktreeKey === null}
            // FR-014: the unavailable editor keeps the focus, so its reason can be read. The draft stays unchanged.
            readOnly={noMessage}
            aria-disabled={noMessage || undefined}
            placeholder={noMessage ? fixupEditor(fixup.shortId) : undefined}
            data-guide-column="72"
            className="relative block size-full min-h-0 resize-none border-0 bg-transparent px-2 py-1 font-mono outline-none placeholder:font-sans placeholder:text-muted-text placeholder:opacity-100"
            style={guideStyle(8)}
            onChange={(event) => {
              const value = event.target.value;
              if (amending !== null) props.amend?.onChange({ ...amending, text: value });
              else if (worktreeKey !== null) void drafts.change(worktreeKey, value, value === loadedText ? "" : value);
            }}
            onKeyDown={onKeyDown}
            onContextMenu={noMessage ? undefined : spellMenu.onContextMenu}
            onCompositionStart={() => {
              spelling?.engine.setComposing(true);
              setComposing(true);
            }}
            onCompositionEnd={() => {
              spelling?.engine.setComposing(false);
              setComposing(false);
            }}
          />
        </SpellMirror>
      </div>
      {spellMenu.menu}
      {noMessage ? <span id={`${reasonId}-fixup`} hidden>{fixupEditor(fixup.shortId)}</span> : null}
      {/* The amend column spans the editor row and the lines below it, so the lines never run under it. */}
      <div className="flex flex-col items-start gap-1" style={{ gridColumn: "2", gridRow: "2 / span 2" }}>
        {/* Plan.md D8: Amend last commit, then the Earlier messages and Commit options icon buttons. */}
        <div className="flex items-start gap-1 self-stretch">
          {props.amend === undefined ? null : (
            <div className="min-w-0 flex-1">
              <AmendBox checked={amending !== null} reason={amendBlock} quiet={head?.state !== "unborn" && (props.operationState === "merging" || props.operationState === "rebasing")} onChange={(checked) => void toggleAmend(checked)} />
            </div>
          )}
          {/* The list belongs to one worktree, so a worktree switch closes it. */}
          <EarlierMessages
            key={worktreeKey}
            reason={earlierReason}
            read={() => bridge.readEarlierMessages(live.current.target ?? target!)}
            onPick={(value) => {
              const pending = insert(value);
              return pending !== null;
            }}
            field={field}
          />
          <CommitOptionsMenu
            signoff={signoff}
            onSignoff={() => void (worktreeKey !== null && setSignoffKeys(writeSignoff(signoffKeys, worktreeKey, !signoff)))}
            author={author.applied !== null}
            onAuthor={openAuthor}
            templateReason={templateReason}
            onTemplate={() => void startTemplate()}
            field={field}
            buttonRef={optionsButton}
          />
        </div>
        {amending === null ? null : <p data-slot="amend-statement" className="self-stretch" style={COLUMN_TEXT}>{amendStatement(amending.headOid)}</p>}
        {trustShown ? (
          <p id={reasonId} className="flex items-start gap-2 self-stretch" style={COLUMN_TEXT}>
            <HugeiconsIcon icon={ShieldAlertIcon} strokeWidth={2} aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            {shownReason}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <RunningTooltip reason={hideReason ? shownReason : null}>{commitButton}</RunningTooltip>
          {props.onPush === undefined ? null : (
            <Button
              variant="outline"
              disabled={disabled || pushReason !== null}
              focusableWhenDisabled
              aria-describedby={describe(pushReason === null ? null : pushSharesReason ? reasonId : `${reasonId}-push`)}
              aria-keyshortcuts={KEYS.commitAndPush.aria}
              onClick={pushFromTray}
            >
              {`Commit and push (${KEYS.commitAndPush.text})`}
            </Button>
          )}
        </div>
        <p className="self-stretch text-muted-text" style={COLUMN_TEXT}>
          {HOOK_DISCLOSURE}
        </p>
      </div>
      <div className="flex min-w-0 flex-col" style={{ gridColumn: "1" }}>
        {/* Plan.md D8: the option line sits directly below the message editor. Each note wraps; nothing truncates. */}
        {fixup === null && templateLine === null && signoffText === null && author.applied === null && author.field === null ? null : (
          <div data-slot="option-line" className="flex flex-col items-start gap-0.5 py-1">
            {fixup === null ? null : (
              <OptionChip
                slot="target-chip"
                textId={`${reasonId}-target`}
                text={targetChip(fixup.kind, fixup.shortId, visibleText(fixup.subject))}
                remove={TARGET_REMOVE[fixup.kind]}
                onRemove={() => {
                  if (worktreeKey !== null) props.session.choose(worktreeKey);
                  setTarget(worktreeKey, null);
                  focusField();
                }}
              />
            )}
            {fixup?.kind === "squash" ? <p className="text-muted-text [overflow-wrap:anywhere]">{squashHint(visibleText(fixup.subject))}</p> : null}
            {templateLine === null ? null : <p className="break-words">{templateLine}</p>}
            {signoffText === null ? null : <p className="break-words">{signoffText}</p>}
            {author.field !== null ? (
              <AuthorField
                value={author.field}
                error={authorReason}
                focusRequest={authorFocus}
                onChange={(value) => worktreeKey !== null && setAuthor(worktreeKey, { ...author, field: value, edited: true })}
                onApply={applyAuthor}
                onCancel={() => {
                  if (worktreeKey !== null) setAuthor(worktreeKey, { ...author, field: null });
                  optionsButton.current?.focus();
                }}
              />
            ) : author.applied === null ? null : (
              <OptionChip
                slot="author-chip"
                text={authorChip(authorValue(author.applied))}
                remove={AUTHOR_REMOVE}
                onRemove={() => {
                  if (worktreeKey !== null) setAuthor(worktreeKey, NO_AUTHOR);
                  focusField();
                }}
              />
            )}
          </div>
        )}
        <GuideLines id={`${reasonId}-guide`} text={text} />
        {/* Plan.md D15 "Message editor": the lines wrap to the column and show their full text. */}
        {head === null ? null : <p className="break-words">{summaryLine(head, staged)}</p>}
        {trustShown ? null : (
          <p id={reasonId} hidden={hideReason} className="break-words text-muted-text">
            {shownReason}
          </p>
        )}
        {pushReason === null || pushSharesReason ? null : (
          <p id={`${reasonId}-push`} className="break-words text-muted-text">
            {`Commit and push: ${pushReason}`}
          </p>
        )}
        {/* The live element stays mounted. Only its text changes. */}
        <p role="status">{notice}</p>
        {failure === null ? null : <p id={`${reasonId}-save`}>{failure}</p>}
      </div>
      {rewrite === null ? null : (
        <Dialog open onOpenChange={(open) => void (open || (rewrite.resolve(false), setRewrite(null)))}>
          <DialogContent showCloseButton={false} initialFocus={cancelRewrite} finalFocus={field} className="flex flex-col gap-2 sm:max-w-lg">
            <DialogTitle>{`${AMEND_LABEL}?`}</DialogTitle>
            <p>{rewrite.text}</p>
            <div className="flex justify-end gap-2">
              <Button ref={cancelRewrite} variant="outline" onClick={() => (rewrite.resolve(false), setRewrite(null))}>
                Cancel
              </Button>
              <Button className="danger-button" onClick={() => (rewrite.resolve(true), setRewrite(null))}>
                Amend
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {replace === null ? null : (
        <AlertDialog.Root open onOpenChange={(open) => void (open || replace.resolve(false))}>
          <DialogContent showCloseButton={false} initialFocus={cancelReplace} finalFocus={field} className="flex flex-col gap-2 sm:max-w-lg">
            <DialogTitle>{REPLACE_TITLE}</DialogTitle>
            <DialogDescription className="text-foreground">{REPLACE_BODY}</DialogDescription>
            <div className="flex justify-end gap-2">
              <Button ref={cancelReplace} variant="outline" onClick={() => replace.resolve(false)}>
                Cancel
              </Button>
              <Button className="danger-button" onClick={() => replace.resolve(true)}>
                {REPLACE_CONFIRM}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog.Root>
      )}
    </div>
  );
}

/** Plan.md D8: a chip of the option line with its Remove button. The text wraps and never truncates. */
function OptionChip({ slot, textId, text, remove, onRemove }: { slot: string; textId?: string; text: string; remove: string; onRemove(): void }) {
  return (
    <span data-slot={slot} className="inline-flex max-w-full items-start gap-1 rounded-sm border border-control-border bg-hover-fill pl-2">
      <span id={textId} className="[overflow-wrap:anywhere]">{text}</span>
      <IconButton icon={Cancel01Icon} label={remove} onClick={onRemove} />
    </span>
  );
}

/** Plan.md D8 "Focus": the inline author field. Enter applies a valid value. Escape restores the earlier value. */
function AuthorField({
  value,
  error,
  focusRequest,
  onChange,
  onApply,
  onCancel,
}: {
  value: string;
  error: string | null;
  /** True after Set author…. The mount takes the focus once and clears it. */
  focusRequest: { current: boolean };
  onChange(value: string): void;
  onApply(): void;
  onCancel(): void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!focusRequest.current) return;
    focusRequest.current = false;
    input.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-1 self-stretch">
      <label htmlFor={id}>{AUTHOR_LABEL}</label>
      <input
        ref={input}
        id={id}
        value={value}
        placeholder={AUTHOR_PLACEHOLDER}
        spellCheck={false}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : `${id}-error`}
        className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // During an IME composition every key goes to the IME.
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            onApply();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      {error === null ? null : (
        <p id={`${id}-error`} role="alert" className="flex items-start gap-1 break-words text-removed">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

/** FR-098: the check box beside the message editor. An unavailable box states its reason. */
function AmendBox({ checked, reason, quiet, onChange }: { checked: boolean; reason: string | null; quiet: boolean; onChange(checked: boolean): void }) {
  const reasonId = useId();
  return (
    <div className="flex flex-col gap-1 self-stretch">
      <label className="flex items-center gap-2">
        <RunningTooltip reason={quiet ? reason : null}>
          <input
            type="checkbox"
            checked={checked}
            aria-disabled={reason !== null && !checked}
            aria-describedby={reason === null ? undefined : reasonId}
            onChange={(event) => {
              if (reason !== null && event.target.checked) return;
              onChange(event.target.checked);
            }}
          />
        </RunningTooltip>
        {AMEND_LABEL}
      </label>
      {reason === null ? null : (
        <p id={reasonId} hidden={quiet} className="text-muted-text" style={COLUMN_TEXT}>
          {reason}
        </p>
      )}
    </div>
  );
}
