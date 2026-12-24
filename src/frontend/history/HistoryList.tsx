// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Archive01Icon, ArrowLeft01Icon, ArrowRight01Icon, Bookmark01Icon, Calendar03Icon, Cancel01Icon, CloudIcon, File01Icon, GitBranchIcon, GitMergeIcon, NextIcon, Search01Icon, Tag01Icon, ThumbsDownIcon, ThumbsUpIcon, UserIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref } from "react";
import { HISTORY_FIND_PREFIX_UNITS, HISTORY_VIEW_COMMITS, PICK_COMMITS } from "../../contracts/limits";
import { CopyButton, unknownFormText, unknownReadText } from "../app/RepositoryStates";
import { WarningIcon } from "../app/NoticeBand";
import { Button } from "../components/ui/button";
import { IconButton } from "../components/icon-button";
import { TextTooltip } from "../components/text-tooltip";
import { useFontChanges } from "../layout/fonts";
import { metrics, type Density } from "../layout/profiles";
import type { TrackLabel } from "../state/tracking";
import { KEYS, scopedAction } from "../keyboard/shortcuts";
import { shortRef } from "../refs/ReferencesSidebar";
import { SPECIAL_ROWS, type FindOutcome, type Head, type HistoryState, type HistoryView, type NavNotice, type Scope, type SearchState, type ViewRow } from "../state/history-view";
import { canBack, canForward } from "../state/navigation";
import { FilterOptions } from "./FilterOptions";
import { GoToCommit } from "./GoToCommit";
import { fieldRefusal, NAV } from "./nav-texts";
import { BOUNDARY_TEXT, columnWidth, LANE_SPACING, ViewCell, WorkingLineCell } from "./AncestryCell";
import { INVALID_UTF8_TEXT, LOCAL_DATE } from "./CommitDetails";
import { BISECT_KINDS, isBisect, LABEL as BISECT_LABEL, LABEL_NAME as BISECT_LABEL_NAME } from "./bisect-texts";
import { CMP, COMMIT_ANNOUNCE } from "./commit-texts";
import { countText, HistoryFilter } from "./HistoryFilter";
import { branchName, INDEX_ROW, LIMIT_TEXT, specialParts, WORKING_ROW, type Counted } from "./HistoryView";

// Feature 002 plan.md D6 (list, scroll range, load trigger, branch scope, listbox, graph column, labels, working directory line), spec FR-005 to FR-016, FR-049, FR-050.

/** plan.md D6: Chromium's LayoutUnit maximum (unverified in WebView2, research.md R13). */
export const MAX_LAYOUT_PX = 33_554_431;

/** plan.md D6: the scroll height of `total` rows. */
export const scrollHeightOf = (total: number, rowHeight: number) => Math.min(total * rowHeight, MAX_LAYOUT_PX);

/** plan.md D6: `virtualTop = scrollTop · (total·rowHeight − clientHeight) / maxScrollTop`. It equals `scrollTop` when the range is not compressed. */
export function virtualTopOf(scrollTop: number, total: number, rowHeight: number, clientHeight: number, scrollHeight: number): number {
  const maxScrollTop = scrollHeight - clientHeight;
  if (maxScrollTop <= 0) return 0;
  if (scrollHeight === total * rowHeight) return scrollTop;
  return (scrollTop * (total * rowHeight - clientHeight)) / maxScrollTop;
}

/** plan.md D6: the inverse rule, `scrollTop = virtualTop · maxScrollTop / (total·rowHeight − clientHeight)`. */
export function scrollTopOf(virtualTop: number, total: number, rowHeight: number, clientHeight: number, scrollHeight: number): number {
  const maxScrollTop = scrollHeight - clientHeight;
  const range = total * rowHeight - clientHeight;
  if (maxScrollTop <= 0 || range <= 0) return 0;
  if (scrollHeight === total * rowHeight) return virtualTop;
  return (virtualTop * maxScrollTop) / range;
}

/** plan.md D6: a row above the viewport aligns to the top, a row below aligns to the bottom, and a visible row does not move. */
export function revealTop(item: number, virtualTop: number, rowHeight: number, clientHeight: number, total: number): number {
  const top = item * rowHeight;
  const next = top < virtualTop ? top : top + rowHeight > virtualTop + clientHeight ? top + rowHeight - clientHeight : virtualTop;
  return Math.max(0, Math.min(next, total * rowHeight - clientHeight));
}

/** 001 plan.md "Document the shell": in the wide profile, the width beside the sidebar is at least 768 DIPs. A narrower list hides the author and the date. */
const AUTHOR_DATE_MIN = 768;

const fmt = new Intl.NumberFormat("en-US");
const commits = (n: number) => `${fmt.format(n)} ${n === 1 ? "commit" : "commits"}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const shortId = (oid: string) => oid.slice(0, 12);

export const CHIP_TEXT = "Current branch only";
export const MORE_TEXT = "More commits exist.";
const MORE_MATCHES = "More matches can follow.";
const NO_COMMITS = "No commits yet";
const FILTER_UNAVAILABLE = "The filter needs at least one commit.";
const NO_MATCH = "No commit message contains the text";
// Feature 014 plan.md D9 texts.
const PATH_SEARCHING = "Searching the history of the selected files…";
const NO_PATH_MATCH = "No commit changes the selected files.";
const NO_PATH_TEXT_MATCH = "No commit changes the selected files with a message that contains the text.";
export const SHOW_ALL_FILES = "Show all files";
export const SHOW_ALL_FILES_KEYS = { aria: "Control+Shift+H", text: "Ctrl+Shift+H" } as const;
const PATH_NOT_SUPPORTED = "This path name is not supported.";
const movedText = (m: { oid: string; to: "next" | "last"; several: boolean }) =>
  `${shortId(m.oid)} is not in the simplified history of ${m.several ? "these files" : "this file"}. Arbareto selected the ${m.to} commit that changes it.`;
const SKIP_TEXT = "Skips commits that do not match";
const NO_EARLIER = "No earlier matching commit";
const TEXT_LIMIT = "Commit object larger than 256 KiB";
const RESTART = "The shown rows stay, but no more rows load. Refresh to start a new history list.";
const LOADING = "Loading…";
// Feature 017 FR-054, and plan.md D12 G40c.
const PICK_LIMIT = `A selection holds at most ${PICK_COMMITS} commits. The selection did not change.`;
const PICKED = (n: number) => `${n} commits selected.`;
/** UI Events KeyboardEvent key values: the modifier keys and the dead key. They give no character by themselves. */
const NO_CHARACTER_KEYS = new Set(["Alt", "AltGraph", "CapsLock", "Control", "Fn", "FnLock", "Hyper", "Meta", "NumLock", "ScrollLock", "Shift", "Super", "Symbol", "SymbolLock", "Dead"]);

/** Contract Δ8: the typed reason of a stale view. */
function staleText({ code, reason }: { code: string; reason?: string }): string {
  if (code === "HISTORY_CHANGED")
    return reason === "topology" ? "History changed: the shallow, graft, or replace data of the repository changed." : "History changed: Git listed the commits in a different order.";
  if (code === "OBJECT_MISSING") return "A commit of this history is missing from the repository.";
  if (code === "MALFORMED_GIT_OUTPUT") return "Git gave history output that Arbareto cannot read.";
  if (code === "GIT_FAILED") return "Git failed while it read the history.";
  if (code === "REPOSITORY_UNAVAILABLE") return "Git cannot read the object store of this repository.";
  if (code === "UNKNOWN_TARGET" || code === "STATE_UNKNOWN" || code === "SERVICE_UNAVAILABLE") return "The Git service restarted, so this history list ended.";
  return cannotContinue(code);
}
const cannotContinue = (code: string) => `Arbareto cannot continue this history list: ${code}.`;

/** Contract Δ3 `OUTPUT_LIMIT` reasons. */
function limitText(reason: string): string {
  if (reason === "HISTORY_VIEW_COMMITS") return `History stops at ${fmt.format(HISTORY_VIEW_COMMITS)} commits. One history list holds at most ${fmt.format(HISTORY_VIEW_COMMITS)} commits.`;
  if (reason === "HISTORY_PARENTS_PER_COMMIT") return "History stops at a commit with more than 64 parents. Arbareto reads at most 64 parents of a commit.";
  if (reason === "REF_LISTING_RECORDS") return "History not shown. This repository has more than 10,000 references. Arbareto reads at most 10,000 references.";
  return `History stops at an output limit: ${reason}.`;
}

/** Contract Δ9 `UNSUPPORTED_FILTER_TEXT`: the reason names the found character. */
export function refusedText(search: Pick<SearchState, "code" | "reason" | "found" | "remedy" | "field">): string {
  // Feature 014 spec FR-005: the service refusal of a path filter.
  if (search.code === "UNSUPPORTED_FILTER_TEXT" && search.reason === "path") return PATH_NOT_SUPPORTED;
  // Feature 019 contract Δ2 and Δ6 (decision 2026-12-11 for `date-bounds`).
  if (search.code === "UNSUPPORTED_FILTER_TEXT" && search.reason === "date-range") return NAV.dateOrder;
  if (search.code === "UNSUPPORTED_FILTER_TEXT" && search.reason === "date-bounds") return NAV.dateBounds;
  if (search.code === "DATE_FILTER_UNSUPPORTED") return NAV.dateUnsupported;
  if (search.code === "WSL_UNSUPPORTED") return NAV.wslUnsupported;
  if (search.code === "UNSUPPORTED_FILTER_TEXT") {
    // `filter-text.ts`: reason `length` with a found character is text that is not well-formed. Without one, it is the byte bound.
    const what =
      search.reason === "quote-end" ? 'a backslash followed by "E" (\\E)'
      : search.reason === "line-break" ? "a line break"
      : search.reason === "nul" ? "a NUL character"
      : search.reason === "length" && search.found != null ? `a character that is not valid text (U+${search.found.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")})`
      : null;
    // Feature 019 spec FR-031: an author or committer refusal names its field.
    if (search.field !== undefined && (what !== null || search.reason === "length")) return fieldRefusal(search.field, what);
    if (what !== null) return `Cannot search this text. It holds ${what}. Remove it and press Enter again.`;
    if (search.reason === "length") return "Cannot search this text. It is longer than 1,024 bytes in UTF-8. Shorten it and press Enter again.";
    return `Cannot search this text: ${search.code}${search.reason === undefined ? "" : ` ${search.reason}`}.`;
  }
  if (search.code === "SEARCH_UNSUPPORTED") return `Search is not available here. ${search.remedy?.text ?? ""}`.trim();
  if (search.code === "OUTPUT_LIMIT") return `Search is not available, because this history list stopped at ${fmt.format(HISTORY_VIEW_COMMITS)} commits.`;
  if (search.code === "HISTORY_CHANGED") return "The search stopped: Git listed the commits in a different order. Press Enter to search again.";
  if (search.code === undefined) return unknownFormText("Search");
  return `The search failed: ${search.code}. Press Enter to search again.`;
}

/** Feature 019 FR-014: the notice text of a target that the shown list does not hold. */
function noticeText(notice: NavNotice): string {
  if (notice.kind === "running") return NAV.running;
  if (notice.kind === "pickLimit") return PICK_LIMIT;
  if (notice.kind === "noCommit") return NAV.notResolved(notice.name);
  return notice.limit ? NAV.limit(shortId(notice.oid)) : NAV.missing(shortId(notice.oid));
}
const CAUSE_ACTION = { scope: NAV.showAllBranches, firstParent: NAV.showAllParents, filter: NAV.clearFilter } as const;

/**
 * Feature 019 FR-014 and FR-024: the notice and its actions. It shows until the next selection.
 * With `live`, it has its own live region, because the search view hides the History list (feature 026 plan.md D8).
 */
export function NavNoticeNote({ view, bindButton, live = false }: { view: HistoryView; bindButton?: (element: HTMLElement | null) => () => void; live?: boolean }) {
  const notice = useSyncExternalStore(view.subscribe, () => view.getState().notice);
  const text = notice === null ? null : noticeText(notice);
  const note =
    notice === null ? null : (
      <p data-slot="nav-notice" className="flex flex-wrap items-center gap-2">
        <WarningIcon />
        {/* With `live`, the status below is the one accessible copy of the text. */}
        <span aria-hidden={live || undefined}>{text}</span>
        {notice.kind === "missing"
          ? notice.causes.map((cause) => (
              <Button key={cause} ref={bindButton} variant="outline" size="sm" onClick={() => void view.applyNotice(cause)}>
                {CAUSE_ACTION[cause]}
              </Button>
            ))
          : null}
      </p>
    );
  if (!live) return note;
  return (
    <>
      {note === null ? null : <div className="shrink-0 px-2 py-1">{note}</div>}
      <p role="status" className="sr-only">
        {text}
      </p>
    </>
  );
}

type Progress = { text: string; count: string | null; cancel(): void };
type BindButton = (element: HTMLElement | null) => () => void;
const loadProgress = (load: NonNullable<HistoryState["load"]>, view: HistoryView): Progress => ({ text: load.kind === "end" ? "Loading all commits…" : load.kind === "oid" ? "Loading commits up to the selected commit…" : "Loading more commits…", count: `${fmt.format(load.rows)} loaded`, cancel: view.stopLoad });
const loadFailureText = (failure: NonNullable<HistoryState["loadFailure"]>) => `Loading more commits stopped: ${failure.code}.`;

function ProgressRow({ progress, bindButton }: { progress: Progress; bindButton: BindButton }) {
  return (
    <p className="flex items-center gap-2">
      <span>{progress.text}</span>
      {progress.count === null ? null : <span className="num text-muted-text">{progress.count}</span>}
      <Button ref={bindButton} variant="outline" size="sm" onClick={progress.cancel}>
        Cancel
      </Button>
    </p>
  );
}

/** The notes of a failed open, an ended view, and a stopped load. `listed` is false when no list shows that can scroll. */
function failureNotes(state: HistoryState, view: HistoryView, bindButton: BindButton, listed = true): ReactNode[] {
  const again = listed ? " Scroll to the end of the loaded rows to try again." : "";
  const notes: ReactNode[] = [];
  if (state.openFailure !== null)
    notes.push(
      <p key="open" className="flex items-center gap-2">
        <WarningIcon />
        <span>{state.openFailure.code === "OUTPUT_LIMIT" && state.openFailure.reason !== undefined ? limitText(state.openFailure.reason) : state.openFailure.code === null ? unknownReadText("The history") : `Arbareto cannot open the history: ${state.openFailure.code}.`}</span>
        <Button ref={bindButton} variant="outline" size="sm" onClick={() => void view.refresh()}>
          Refresh
        </Button>
      </p>,
    );
  if (state.stale !== null)
    notes.push(
      <p key="stale" className="flex items-center gap-2">
        <WarningIcon />
        <span>
          {staleText(state.stale)} {RESTART}
        </span>
        <Button ref={bindButton} variant="outline" size="sm" onClick={() => void view.refresh()}>
          Refresh
        </Button>
      </p>,
    );
  if (state.place?.state === "failed")
    notes.push(
      <p key="place" className="flex items-center gap-2">
        <WarningIcon />
        <span>{cannotContinue(state.place.code)}</span>
        <Button ref={bindButton} variant="outline" size="sm" onClick={() => void view.refresh()}>
          Refresh
        </Button>
      </p>,
    );
  if (state.loadFailure !== null)
    notes.push(
      <p key="load-failure" className="flex items-center gap-2">
        <WarningIcon />
        <span>{`Loading more commits stopped: ${state.loadFailure.code}${state.loadFailure.reason === undefined ? "" : ` ${state.loadFailure.reason}`}.${again}`}</span>
        <Button ref={bindButton} variant="outline" size="sm" onClick={view.retry}>
          Retry
        </Button>
      </p>,
    );
  if (state.deadline !== null)
    notes.push(
      <div key="deadline" className="flex flex-wrap items-center gap-2">
        <WarningIcon />
        <span>{`Loading more commits stopped after 120 seconds.${again} ${state.deadline.text}`}</span>
        {state.deadline.command === null ? null : (
          <>
            <code className="break-all">{state.deadline.command}</code>
            <CopyButton text={state.deadline.command}>Copy command</CopyButton>
          </>
        )}
      </div>,
    );
  return notes;
}

/** The FR-014 notice, the load row, and the failure notes for a view that hides the History list. */
export function HiddenListNotes({ view, bindButton }: { view: HistoryView; bindButton: BindButton }) {
  const state = useSyncExternalStore(view.subscribe, view.getState);
  const notes = failureNotes(state, view, bindButton, false);
  const progress = state.load === null ? null : loadProgress(state.load, view);
  const announce = [state.stale === null ? null : staleText(state.stale), state.place?.state === "failed" ? cannotContinue(state.place.code) : null, state.loadFailure === null ? null : loadFailureText(state.loadFailure), progress?.text ?? null];
  return (
    <>
      <NavNoticeNote view={view} bindButton={bindButton} live />
      {notes.length === 0 && progress === null ? null : (
        <div className="flex shrink-0 flex-col gap-1 px-2 py-1">
          {notes}
          {progress === null ? null : <ProgressRow progress={progress} bindButton={bindButton} />}
        </div>
      )}
      <p role="status" className="sr-only">
        {announce.filter((t) => t !== null).join(" ")}
      </p>
    </>
  );
}

// plan.md "History graph design": label kinds in this order. Feature 002 adds the stash (contract Δ3).
const LABEL_KINDS: { kind: ViewRow["labels"][number]["kind"]; label: string }[] = [
  { kind: "branch", label: "Branches" },
  { kind: "remote", label: "remote-tracking" },
  { kind: "tag", label: "tags" },
  { kind: "stash", label: "stash" },
];
// Feature 024 plan.md D10 "Labels": the bisect marks use the icons of the bar buttons Bad, Good, and Skip.
const LABEL_ICON: Record<ViewRow["labels"][number]["kind"], IconSvgElement> = {
  branch: GitBranchIcon,
  remote: CloudIcon,
  tag: Tag01Icon,
  stash: Archive01Icon,
  "bisect-bad": ThumbsDownIcon,
  "bisect-good": ThumbsUpIcon,
  "bisect-skip": NextIcon,
};
/** A kind from a newer service has no icon here. Its label still shows its name. */
const iconOf = (kind: string): IconSvgElement | undefined => (Object.hasOwn(LABEL_ICON, kind) ? LABEL_ICON[kind as keyof typeof LABEL_ICON] : undefined);
const chipText = (label: { kind: string; name: string }) => (isBisect(label.kind) ? BISECT_LABEL[label.kind] : label.name);

/** 001 plan.md "History graph design": how many labels fit in `room`, half of the subject cell. Without room for all, the shown labels leave room for the "+<n>" chip. `gap` separates two neighbor labels. */
export function fitChips(widths: readonly number[], room: number, plus: number, gap = 0): number {
  if (widths.reduce((a, b) => a + gap + b, -gap) <= room) return widths.length;
  let used = plus;
  let count = 0;
  for (const width of widths) {
    if (used + gap + width > room) break;
    used += gap + width;
    count++;
  }
  return count;
}

type Tracking = ReadonlyMap<string, TrackLabel>;
/** Feature 003 FR-019: a local branch label joins its count label by branch name. */
const countOf = (label: ViewRow["labels"][number], tracking: Tracking | undefined) => (label.kind === "branch" ? (tracking?.get(label.name) ?? null) : null);

type Label = ViewRow["labels"][number];
/** Feature 004 spec FR-014 and feature 017 spec FR-001: the menu of a branch or tag label. `commit` is the commit of its row. Only a tag label gives `delete`, the Del key. */
type LabelMenu = (label: Label, commit: string, action: "menu" | "delete", anchor: HTMLElement, byKey?: boolean) => void;

/** Feature 004 plan.md D15 "History labels": the labels that have a menu, with the kind that the announcement names. */
const MENU_KIND: Partial<Record<Label["kind"], string>> = { branch: "branch", remote: "remote-tracking", tag: "tag" };
const hasMenu = (label: Label) => Object.hasOwn(MENU_KIND, label.kind);

function LabelChip({ label, commit, tracking, onMenu, active = false, lead = false }: { label: Label; commit: string; tracking?: Tracking; onMenu?: LabelMenu; active?: boolean; lead?: boolean }) {
  const count = countOf(label, tracking);
  const icon = iconOf(label.kind);
  const menu =
    onMenu !== undefined && hasMenu(label)
      ? (event: { preventDefault(): void; stopPropagation(): void; currentTarget: HTMLElement }) => {
          event.preventDefault();
          event.stopPropagation();
          onMenu(label, commit, "menu", event.currentTarget);
        }
      : undefined;
  return (
    <span data-kind={label.kind} data-label-active={active ? "" : undefined} className={`chip flex items-center gap-1 ${lead ? "min-w-0" : "shrink-0"}`} onContextMenu={menu}>
      {icon === undefined ? null : <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />}
      <span data-chip-name className="max-w-[160px] truncate">
        {chipText(label)}
      </span>
      {count === null ? null : <span className="num shrink-0">{count.text}</span>}
    </span>
  );
}

/** The labels of one row. A hidden copy measures each label, so the shown labels take at most half of the subject cell. The branch label of HEAD always shows, and only it shrinks. With a larger text, the region of HEAD can take more than half for it. */
function RowLabels({ labels, commit, tracking, onMenu, active = null, head = null }: { labels: ViewRow["labels"]; commit: string; head?: string | null; tracking?: Tracking; onMenu?: LabelMenu; active?: Label | null }) {
  const measure = useRef<HTMLSpanElement>(null);
  const [count, setCount] = useState(labels.length);
  const [leads, setLeads] = useState(false);
  const at = head === null ? -1 : labels.findIndex((l) => l.kind === "branch" && l.name === head);
  useLayoutEffect(() => {
    const copy = measure.current;
    // The label region sits in the subject cell. The HEAD badge takes its part of the half first.
    const region = copy?.parentElement;
    const cell = region?.parentElement;
    if (!copy || !region || !cell || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const parts = [...copy.children].map((c) => c.getBoundingClientRect().width);
      const plus = parts.pop() ?? 0;
      const gap = parseFloat(getComputedStyle(region).columnGap) || 0;
      const badges = [...region.querySelectorAll(":scope > .badge")].reduce((sum, b) => sum + b.getBoundingClientRect().width + gap, 0);
      const room = Math.max(0, cell.clientWidth / 2 - badges);
      const next = fitChips(parts, room, plus, gap);
      const cut = at >= next;
      if (cut) parts.unshift(...parts.splice(at, 1));
      setLeads(cut);
      setCount(cut ? Math.max(1, fitChips(parts, room, plus, gap)) : next);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(cell);
    return () => observer.disconnect();
  }, [labels, tracking, at]);
  const hidden = labels.length - count;
  const shown = (leads && at >= 0 ? [labels[at]!, ...labels.filter((_, i) => i !== at)] : labels).slice(0, count);
  return (
    <>
      {shown.map((l) => (
        <LabelChip key={`${l.kind}:${l.name}`} label={l} commit={commit} tracking={tracking} onMenu={onMenu} lead={l === labels[at]} active={active !== null && l.kind === active.kind && l.name === active.name} />
      ))}
      {hidden > 0 ? (
        <span data-label-active={active !== null && !shown.some((l) => l.kind === active.kind && l.name === active.name) ? "" : undefined} className="chip shrink-0">
          +{hidden}
        </span>
      ) : null}
      <span ref={measure} aria-hidden="true" className="invisible absolute flex gap-1">
        {labels.map((l) => {
          const count = countOf(l, tracking);
          return (
            <span key={`${l.kind}:${l.name}`} className="chip-measure flex items-center gap-1">
              <HugeiconsIcon icon={GitBranchIcon} strokeWidth={2} className="size-(--icon-size)" />
              <span className="max-w-[160px] truncate">{chipText(l)}</span>
              {count === null ? null : <span className="num">{count.text}</span>}
            </span>
          );
        })}
        <span className="chip-measure">+{labels.length}</span>
      </span>
    </>
  );
}

/** The checkout text of the row that `checkout` marks (spec FR-050). */
function checkoutText(head: Head): string {
  return head.state === "branch" ? `HEAD, branch ${branchName(head.target)}` : head.state === "detached" ? "HEAD, detached" : "HEAD";
}

/** A filter row with Git parents and no reduced parent has no matching ancestor (plan.md D4). Roots and shallow boundaries say so themselves. */
const noEarlier = (row: ViewRow) => row.reducedParentCount === 0 && row.parents.length > 0;
const skips = (row: ViewRow) => row.reducedSkips === true;

/** One part per label kind, as in "Branches: main, topic". The row name and the label tooltip share them. */
function labelParts(labels: ViewRow["labels"], tracking?: Tracking): string[] {
  const parts: string[] = [];
  for (const { kind, label } of LABEL_KINDS) {
    const names = labels.filter((l) => l.kind === kind).map((l) => [l.name, countOf(l, tracking)?.label].filter(Boolean).join(" "));
    if (names.length > 0) parts.push(`${label}: ${names.join(", ")}`);
  }
  // Feature 024 plan.md D10 "Labels": the accessible name of a bisect mark.
  for (const kind of BISECT_KINDS) for (const l of labels) if (l.kind === kind) parts.push(BISECT_LABEL_NAME[kind]);
  return parts;
}

/** The full row text. Parents stay readable without color or pointer (spec FR-016). */
export function viewRowName(row: ViewRow, head: Head, filter: boolean, dateFormat: Intl.DateTimeFormat = LOCAL_DATE, tracking?: Tracking, firstParent = false): string {
  const parts: string[] = [];
  if (row.checkout) parts.push(checkoutText(head));
  parts.push(...labelParts(row.labels, tracking));
  if (row.match === true) parts.push("Match");
  if (row.textLimit) parts.push(TEXT_LIMIT, shortId(row.oid));
  else if (row.subject !== undefined) parts.push(row.subject, shortId(row.oid), row.author!.name, dateFormat.format(row.date! * 1000));
  else parts.push(shortId(row.oid));
  // Feature 019 spec FR-042: the first-parent view draws one edge, so the name states the parent count.
  if (firstParent && row.parents.length > 1) parts.push(NAV.merge(row.parents.length));
  if (row.parents.length > 0) parts.push(plural(row.parents.length, "parent", "parents"), ...row.parents.map(shortId));
  const cell = row.cell;
  if (cell !== null) {
    // Plan.md D4: only a limited filter row names its reduced parents, because it draws no edge.
    const count = row.reducedParentCount ?? 0;
    if (filter && cell.limited && count > 0) {
      const listed = row.reducedParents!;
      parts.push(plural(count, "matching ancestor", "matching ancestors"), ...listed.map((p) => shortId(p.oid)));
      if (count > listed.length) parts.push(plural(count - listed.length, "more matching ancestor", "more matching ancestors"));
    }
    for (const mark of cell.marks) parts.push(BOUNDARY_TEXT[mark]);
    if (cell.limited) parts.push(LIMIT_TEXT.lanes);
    if (filter && skips(row)) parts.push(SKIP_TEXT);
    if (filter && noEarlier(row)) parts.push(NO_EARLIER);
  }
  if (row.encoding != null) parts.push(`Declared encoding: ${row.encoding}`);
  if (row.invalidUtf8) parts.push(INVALID_UTF8_TEXT);
  return parts.join(", ");
}

export type HistoryListProps = {
  view: HistoryView;
  /** The entries of the latest complete `readWorkspace`, or null before one. */
  entries: readonly Counted[] | null;
  density: Density;
  textScale?: number;
  dateFormat?: Intl.DateTimeFormat;
  /** Docks the panel of the selected row. It never checks out and never moves a reference. */
  onSelect(id: string): void;
  /** Feature 015 FR-009: each row activation by click or key, also of the selected row, and each commit that `goToOid` found. */
  onActivate?(): void;
  /** The chip removal selects all branches (spec FR-049). */
  onScope(scope: Scope): void;
  filterRef?: Ref<HTMLInputElement>;
  /** Feature 003 FR-019: the count label of each local branch by name. */
  tracking?: Tracking;
  /** Feature 004 spec FR-014: a right-click on a branch label opens its branch menu. Feature 017 spec FR-001: a tag label opens its tag menu, and Del starts its delete. */
  onLabelMenu?: LabelMenu;
  /** Feature 004 plan.md D15: Ctrl+B on the selected commit row opens Create branch here. */
  onCreateBranch?: (oid: string, anchor: HTMLElement) => void;
  /** Feature 010 plan.md D13 "Menu": a right-click, Shift+F10, or the Menu key on a commit row. `parents` are the parents of the row as Git gives them. */
  /** `pointerX` is the client x of a right-click, or undefined for a key. */
  onCommitMenu?: (oid: string, anchor: HTMLElement, byKey: boolean, parents: readonly string[], pointerX?: number) => void;
  /** Feature 004 spec FR-072: the reason that no workspace read ran, in place of Loading…, or null. */
  unread?: string | null;
  /** Feature 024 plan.md D6: the bisect bar under the heading row, above the list. Pass a stable element, so the memo list keeps its render. */
  bar?: ReactNode;
  /** Feature 016 spec FR-032: the commit that is marked for comparison, or null. */
  marked?: string | null;
  /** The dock shows a stash entry in place of the selected row, so no single row shows as selected. */
  stashShown?: boolean;
};

/** The feature 002 history list: a fixed-height window over the service view (plan.md D6). One listbox, one Tab stop, focus on the list. */
export function HistoryList({ view, entries, density, textScale = 1, dateFormat = LOCAL_DATE, onSelect, onActivate, onScope, filterRef, tracking, onLabelMenu, onCreateBranch, onCommitMenu, unread = null, bar = null, marked = null, stashShown = false }: HistoryListProps) {
  const state = useSyncExternalStore(view.subscribe, view.getState);
  const ids = { heading: useId(), count: useId(), notes: useId(), list: useId() };
  const list = useRef<HTMLDivElement>(null);
  // A notes control that leaves with focus moves focus to the list, as the notice band does (plan.md "Notice band").
  const focusLost = useRef(false);
  const [bindLeaving] = useState(() => (element: HTMLElement | null) => () => {
    if (element !== null && document.activeElement === element) focusLost.current = true;
  });
  useLayoutEffect(() => {
    if (!focusLost.current) return;
    focusLost.current = false;
    list.current?.focus();
  });
  // Workbench keeps this component in `memo`.
  useFontChanges();
  const rowHeight = metrics(density, textScale).row;
  const spacing = LANE_SPACING[density];
  const filter = view.filterMode();
  const rows = view.listRows();
  const pathWalk = state.filterPaths.length > 0 && state.search?.state === "running";
  const more = state.view !== null && !view.listComplete() && state.stale === null && !pathWalk;
  const total = SPECIAL_ROWS + rows + (more ? 1 : 0);
  const lastItem = SPECIAL_ROWS + rows - 1;

  // `top` is the virtual offset. `scrollTop` and `height` mirror the list element.
  const [box, setBox] = useState({ scrollTop: 0, top: 0, height: 0 });
  const [wide, setWide] = useState(false);
  const written = useRef<number | null>(null);
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  // Plan D15 "History labels": the label that Left or Right moved to, for the row `oid`. Feature 010 plan.md D1: a null label is the commit after Left on the first label.
  // A reload can add or remove labels, so the kind and the name identify the label, not its index.
  const [labelAt, setLabelAt] = useState<{ oid: string; index: number; label: Pick<Label, "kind" | "name"> | null } | null>(null);

  const scrollTo = (top: number) => {
    const element = list.current;
    if (element === null) return;
    const wanted = scrollTopOf(top, total, rowHeight, element.clientHeight, element.scrollHeight);
    element.scrollTop = wanted;
    // The element clamps the value. A clamped value gets its own virtual offset.
    const scrollTop = element.scrollTop;
    written.current = scrollTop;
    const kept = Math.abs(scrollTop - wanted) < 1 ? top : virtualTopOf(scrollTop, total, rowHeight, element.clientHeight, element.scrollHeight);
    setBox({ scrollTop, top: kept, height: element.clientHeight });
  };

  // The list element gives the viewport height. happy-dom has no layout, so tests stub it.
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null) return;
    const measure = () => {
      setBox((b) => (b.height === element.clientHeight ? b : { ...b, height: element.clientHeight }));
      setWide(element.offsetWidth >= AUTHOR_DATE_MIN);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // plan.md D6 "Count growth": the window keeps `virtualTop` and sets `scrollTop` by the inverse rule. No visible row moves.
  const shownTotal = useRef(total);
  // A new view empties the list first. This is the offset before it, with the list and its selected row, until the new view holds that place.
  type Place = { list: string; row: { id: string; item: number } | null };
  const resume = useRef<({ top: number } & Place) | null>(null);
  const lastPlace = useRef<Place>({ list: "", row: null });
  // Spec FR-008: the same list has the same scope with its resolved branch, refs, parent rule, and filter. A detached HEAD names no branch, so its commit counts.
  const viewHead = state.view?.head;
  const listAt = (line: string | null) => JSON.stringify([state.scope, state.scope === "current" ? line : null, state.refs, state.firstParent, filter ? [state.search!.text, state.search!.fields] : null, state.filterPaths]);
  const listKey = listAt(viewHead === undefined ? null : viewHead.state === "detached" ? viewHead.oid : viewHead.target);
  useLayoutEffect(() => {
    if (state.view === null && !state.refreshed) resume.current = null;
    if (shownTotal.current === total) return;
    shownTotal.current = total;
    if (state.view === null && state.refreshed) resume.current ??= { top: box.top, ...lastPlace.current };
    const element = list.current;
    if (element === null) return;
    scrollTo(Math.max(0, Math.min(box.top, total * rowHeight - element.clientHeight)));
  }, [total, state.view, state.refreshed]);

  // A row change from the store (End, a match move, Refresh) scrolls the row into view.
  const revealed = useRef<number | null>(null);
  useLayoutEffect(() => {
    const reveal = state.reveal;
    if (reveal === null || reveal.seq === revealed.current) return;
    revealed.current = reveal.seq;
    setActive(reveal.item);
    const client = list.current?.clientHeight ?? 0;
    if (reveal.still || resume.current !== null) return;
    // A hidden list cannot scroll, so the row waits for the time when it shows.
    if (client === 0) resume.current = { top: box.top, list: listKey, row: null };
    else scrollTo(revealTop(reveal.item, box.top, rowHeight, client, total));
  }, [state.reveal, total]);

  const selectedId = state.selection?.id ?? null;
  const selectedAt = view.selectedIndex();
  useLayoutEffect(() => {
    if (state.view === null) return;
    const [kept, client] = [resume.current, list.current?.clientHeight ?? 0];
    const item = selectedAt === null ? null : SPECIAL_ROWS + selectedAt;
    if (kept === null) return void (lastPlace.current = { list: listKey, row: item === null ? null : { id: selectedId!, item } });
    if (client === 0) return;
    // A selection action or a reveal request ends the wait: its row shows.
    if (!state.refreshed) {
      if (state.reveal === null) return;
      resume.current = null;
      return scrollTo(revealTop(state.reveal.item, kept.top, rowHeight, client, total));
    }
    // The place waits for the kept selection and for the rows.
    if (state.search?.state === "running" || (kept.row !== null && state.selectedIn !== state.view.viewId)) return;
    // Another list starts at the top. The offset 0 stays, so new commits show at the top. Another offset moves with the selected row.
    // An own commit on a detached HEAD adds to its list, and an own Amend replaces the row of its commit.
    const own = state.own;
    const same = kept.list === listKey || (own !== null && viewHead?.state === "detached" && viewHead.oid === own.to && kept.list === listAt(own.from));
    const sameRow = kept.row !== null && (kept.row.id === selectedId || (own?.amend === true && kept.row.id === own.from && selectedId === own.to));
    const from = same ? kept.top : 0;
    const top =
      item === null ? from
      : !sameRow || !same ? revealTop(item, from, rowHeight, client, total)
      : from === 0 ? 0
      : from + (item - kept.row!.item) * rowHeight;
    if (more && !state.halted && total * rowHeight - client < top) return;
    resume.current = null;
    scrollTo(Math.max(0, Math.min(top, total * rowHeight - client)));
  });

  // A viewport height change keeps a fully visible active row in view (012 T090: the constrained list shrinks to one row on a commit selection).
  // A row that a wheel or pointer scroll moved out of view stays out.
  const shownHeight = useRef(0);
  useLayoutEffect(() => {
    const before = shownHeight.current;
    shownHeight.current = box.height;
    const top = active * rowHeight;
    if (box.height === 0 || top < box.top || top + rowHeight > box.top + before) return;
    const next = revealTop(active, box.top, rowHeight, box.height, total);
    if (next !== box.top) scrollTo(next);
  }, [box.height]);

  // The parent docks the panel of each new selection.
  const notified = useRef<string | null>(null);
  useEffect(() => {
    if (selectedId === null || selectedId === notified.current) return;
    notified.current = selectedId;
    onSelect(selectedId);
  }, [selectedId]);
  // A named commit that is already selected gives no new selection, so its arrival counts as an activation of its row.
  const arrived = useRef(state.arrivals);
  useEffect(() => {
    if (arrived.current === state.arrivals) return;
    arrived.current = state.arrivals;
    onActivate?.();
  }, [state.arrivals]);

  const height = box.height;
  const first = Math.max(0, Math.floor(box.top / rowHeight));
  // One row more than the viewport fits, so the element count does not depend on the scroll offset.
  const last = Math.min(total - 1, first + Math.ceil(Math.max(height, rowHeight) / rowHeight));
  // The last item with a visible part.
  const fits = Math.floor((box.top + Math.max(height, rowHeight) - 1) / rowHeight);
  const visibleLast = Math.min(total - 1, fits);
  const moreShown = more && visibleLast === total - 1;
  // plan.md D6 load trigger: the first load asks for the last row that the viewport fits. Later loads ask for the last commit row in the window,
  // or for the loaded row count while the more-rows row shows.
  const need = state.viewRows === 0 ? fits - SPECIAL_ROWS : moreShown ? state.viewRows : visibleLast - SPECIAL_ROWS;
  useEffect(() => {
    // No layout yet: the first window is not known.
    if (height === 0) return;
    // The store clamps the window to the list length, so a load end reads the new rows without another render.
    const resumeNeed = resume.current === null ? 0 : Math.floor((resume.current.top + height) / rowHeight) - SPECIAL_ROWS;
    view.demand(Math.max(0, first - SPECIAL_ROWS), last - SPECIAL_ROWS, moreShown, Math.max(need, resumeNeed));
  }, [view, height, first, last, need, moreShown, rows, state.view, state.load, state.search?.state, state.search?.searchId, state.search?.mode]);

  // A keyboard move to a row that is not loaded yet selects it when its page arrives. `pending` keeps the source of that move (feature 019 plan.md D4), its turn, so a later End or Back wins, and the list of its row number.
  const pending = useRef<{ source: "step" | "user"; turn: number; list: string }>({ source: "user", turn: 0, list: "" });
  useEffect(() => {
    if (active < SPECIAL_ROWS || selectedAt === active - SPECIAL_ROWS || pending.current.list !== view.listNow()) return;
    const row = view.row(active - SPECIAL_ROWS);
    if (row !== undefined && focused && view.hasTurn(pending.current.turn)) view.select(row.oid, row.index, undefined, false, pending.current.source);
  }, [state.version, active]);

  /** Feature 019 plan.md D4: `step` for Up, Down, Page Up, Page Down, and Home; `user` for a pointer selection and Enter. */
  function go(item: number, source: "step" | "user") {
    const to = Math.max(0, Math.min(lastItem, item));
    resume.current = null;
    setActive(to);
    setLabelAt(null);
    scrollTo(revealTop(to, box.top, rowHeight, list.current?.clientHeight ?? 0, total));
    // plan.md "Keyboard and focus", History list row: selection follows each navigation key.
    if (to === 0) view.select(WORKING_ROW, null, undefined, false, source);
    else if (to === 1) view.select(INDEX_ROW, null, undefined, false, source);
    else {
      const row = view.row(to - SPECIAL_ROWS);
      if (row !== undefined) view.select(row.oid, row.index, undefined, false, source);
      else view.clearPicked();
    }
    pending.current = { source, turn: view.takeTurn(), list: view.listNow() };
    onActivate?.();
  }

  /** Feature 017 FR-050: Ctrl and Shift change the multi-selection. Only a loaded commit row joins it. */
  function mark(item: number, how: "toggle" | "range", step?: -1 | 1) {
    if (item < SPECIAL_ROWS || item > lastItem) return;
    resume.current = null;
    setLabelAt(null);
    void view.pick(item - SPECIAL_ROWS, how, step);
    onActivate?.();
  }

  /** A pointer selection: it also clears the find text (spec FR-063). */
  function pick(item: number, how?: "toggle" | "range") {
    clearFind();
    if (how === undefined) go(item, "user");
    else mark(item, how);
    list.current?.focus();
  }

  // ---- Feature 019 plan.md D10, spec FR-060 to FR-065: find by typing ----
  const [found, setFound] = useState<{ text: string; searching: boolean; outcome: FindOutcome | null; direction: 0 | 1 | -1 }>({ text: "", searching: false, outcome: null, direction: 0 });
  const findSeq = useRef(0);
  function clearFind() {
    findSeq.current++;
    view.cancelFind();
    setFound({ text: "", searching: false, outcome: null, direction: 0 });
  }
  function runFind(text: string, step: 0 | 1 | -1) {
    const mine = ++findSeq.current;
    setFound({ text, searching: false, outcome: null, direction: step });
    void view
      .find(text, step, () => {
        if (findSeq.current === mine) setFound((f) => ({ ...f, searching: true }));
      })
      .then((outcome) => {
        if (findSeq.current !== mine) return;
        // FR-065: a canceled find keeps its text.
        setFound({ text, searching: false, outcome: outcome?.state === "canceled" ? null : outcome, direction: step });
      });
  }
  /** FR-060 to FR-065. True when the key belongs to find by typing. */
  function findKey(event: ReactKeyboardEvent<HTMLDivElement>): boolean {
    const key = event.key;
    const action = scopedAction(event.nativeEvent, "historyRow");
    if (action === "findNext" || action === "findPrevious") {
      if (found.text === "") return false;
      event.preventDefault();
      runFind(found.text, action === "findNext" ? 1 : -1);
      return true;
    }
    // Windows reports AltGr as Ctrl+Alt. UI Events `getModifierState("AltGraph")` tells it apart, and AltGr gives a character.
    const altGraph = event.nativeEvent.getModifierState("AltGraph");
    if (!altGraph && (event.ctrlKey || event.altKey || event.metaKey)) {
      if (!NO_CHARACTER_KEYS.has(key) && found.text !== "") clearFind();
      return false;
    }
    if (key === "Escape") {
      if (found.searching) {
        event.preventDefault();
        findSeq.current++;
        view.cancelFind();
        setFound((f) => ({ ...f, searching: false, outcome: null }));
        return true;
      }
      if (found.text === "") return false;
      event.preventDefault();
      clearFind();
      return true;
    }
    if (key === "Backspace") {
      if (found.text === "") return false;
      event.preventDefault();
      const text = [...found.text].slice(0, -1).join("");
      if (text === "") clearFind();
      else runFind(text, 0);
      return true;
    }
    // UI Events `key`: a printable key gives one character. Space counts only after a first character.
    if ([...key].length === 1 && (key !== " " || found.text !== "")) {
      event.preventDefault();
      const text = found.text + key;
      if (text.length <= HISTORY_FIND_PREFIX_UNITS) runFind(text, 0);
      return true;
    }
    // UI Events modifier keys and the dead key give no character, so they keep the find text.
    if (!NO_CHARACTER_KEYS.has(key) && found.text !== "") clearFind();
    return false;
  }

  /** The shown chip of a label of the selected row. A label inside the "+n" chip has none. */
  const chipOf = (label: Label) =>
    [...(document.getElementById(optionId(selectedAt! + SPECIAL_ROWS))?.querySelectorAll<HTMLElement>(".chip[data-kind]") ?? [])].find((c) => c.dataset.kind === label.kind && c.querySelector("[data-chip-name]")?.textContent === label.name);

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (findKey(event)) return;
    const selection = state.selection;
    const selectedOid = selectedAt === null ? undefined : selection!.id;
    if (onCreateBranch !== undefined && selectedOid !== undefined && scopedAction(event.nativeEvent, "historyRow") === "createBranch") {
      event.preventDefault();
      return onCreateBranch(selectedOid, event.currentTarget);
    }
    // Feature 004 spec FR-014, plan D15 "History labels": Shift+F10 and the Menu key open the menu of the active label of the selected row.
    // Feature 010 plan.md D1: with no active label, they open the commit menu.
    const menuKey = (event.key === "F10" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) || (event.key === "ContextMenu" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey);
    if (menuKey && selectedOid !== undefined && !event.nativeEvent.isComposing) {
      const option = document.getElementById(optionId(selectedAt! + SPECIAL_ROWS));
      const label = activeLabel;
      if (label === null) {
        if (onCommitMenu === undefined || selectedRow === undefined) return;
        event.preventDefault();
        return onCommitMenu(selectedOid, option ?? event.currentTarget, true, selectedRow.parents);
      }
      if (onLabelMenu === undefined) return;
      event.preventDefault();
      return onLabelMenu(label, selectedOid, "menu", chipOf(label) ?? option ?? event.currentTarget, true);
    }
    if (event.key === "Escape" && view.clearPicked()) return event.preventDefault();
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const range = event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp");
    if (event.shiftKey && !range) return;
    // Feature 017 plan.md D1: Del on the active tag label opens the delete confirmation, as on a sidebar tag row.
    if (event.key === "Delete" && activeLabel?.kind === "tag" && onLabelMenu !== undefined && selectedOid !== undefined) {
      event.preventDefault();
      return onLabelMenu(activeLabel, selectedOid, "delete", chipOf(activeLabel) ?? event.currentTarget);
    }
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && onLabelMenu !== undefined && selectedRow !== undefined && menuLabels.length > 0) {
      event.preventDefault();
      // Left on the first label makes no label active (index -1). Right from no label goes to the first label.
      const index = Math.max(-1, Math.min(menuLabels.length - 1, labelIndex + (event.key === "ArrowRight" ? 1 : -1)));
      if (index === -1 && !moved) return;
      return setLabelAt({ oid: selectedRow.oid, index, label: menuLabels[index] ?? null });
    }
    const page = Math.max(1, Math.floor(height / rowHeight));
    const step = event.key === "ArrowDown" ? 1 : -1;
    // While the row of the kept commit in this list is not known, `active` names an old row.
    const unplaced = state.view !== null && selection !== null && selection.index !== null && selectedAt === null;
    const gone = unplaced && state.notice?.kind === "missing" && state.notice.oid === selection.id;
    // A list without the kept commit starts at the top, as a list without a selection does.
    const from = gone ? 0 : active;
    const moves: Record<string, () => void> = {
      ArrowDown: () => go(from + 1, "step"),
      ArrowUp: () => go(from - 1, "step"),
      Home: () => go(0, "step"),
      PageDown: () => go(from + page, "step"),
      PageUp: () => go(from - page, "step"),
      End: () => {
        void view.end();
        onActivate?.();
      },
      Enter: () => go(from, "user"),
    };
    const move = range ? () => mark(from + step, "range", step) : moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    // 019 T051: Home and End name their row themselves. Another key only shows the kept commit until its row is known.
    if (event.key !== "Home" && event.key !== "End" && (state.opening || (unplaced && !gone))) return void view.placeAgain();
    move();
  }

  function onScroll() {
    const element = list.current;
    if (element === null) return;
    const scrollTop = element.scrollTop;
    // The write of `scrollTo` keeps its virtual offset. Browsers can round the written value.
    if (written.current !== null && Math.abs(scrollTop - written.current) < 1) {
      written.current = null;
      return;
    }
    written.current = null;
    resume.current = null;
    setBox({ scrollTop, top: virtualTopOf(scrollTop, total, rowHeight, element.clientHeight, element.scrollHeight), height: element.clientHeight });
  }

  const head = state.view?.head ?? null;
  const empty = state.view !== null && state.view.startCount === 0;
  // Feature 019 FR-053: every selected ref is missing. A ref that exists can still give no start point (a tag of a tree), so `startCount` does not decide it.
  const missingRefs = state.view?.missingRefs ?? [];
  const noneSelected = state.scope === "selected" && state.view !== null && state.refs.length > 0 && state.refs.every((r) => missingRefs.includes(r));
  const row0 = view.row(0);
  // plan.md D6: the dotted lead-in shows only when HEAD is row 0.
  const line = !filter && row0?.checkout === true;
  const special = specialParts(entries, unread);
  const lanes = state.lanes;
  const optionId = (item: number) => `${ids.list}-${item}`;
  const setSize = more ? -1 : total;
  const search = state.search;
  const selectedRow = selectedAt === null ? undefined : view.row(selectedAt);
  const menuLabels = selectedRow?.labels.filter(hasMenu) ?? [];
  const moved = labelAt !== null && labelAt.oid === selectedRow?.oid;
  const isAt = (l: Label | undefined) => l !== undefined && l.kind === labelAt?.label?.kind && l.name === labelAt.label.name;
  // Two labels can have one kind and one shown name, because invalid UTF-8 decodes with a loss. The index then selects one.
  const labelIndex = !moved ? -1 : isAt(menuLabels[labelAt.index]) ? labelAt.index : menuLabels.findIndex(isAt);
  // The active label shows only after Right, and only while the list has focus.
  const activeLabel = moved && focused ? (menuLabels[labelIndex] ?? null) : null;
  const labelText =
    activeLabel !== null ? `${activeLabel.name}, ${MENU_KIND[activeLabel.kind]} label ${labelIndex + 1} of ${menuLabels.length}.`
    : moved && focused && labelIndex === -1 ? COMMIT_ANNOUNCE(selectedRow!.oid)
    : null;
  const isPicked = (item: number) => state.picked.some((p) => p.index === item - SPECIAL_ROWS);
  const isSelected = (item: number) =>
    !stashShown && (isPicked(item) || (item < SPECIAL_ROWS ? selectedId === (item === 0 ? WORKING_ROW : INDEX_ROW) : selectedAt === item - SPECIAL_ROWS));

  const paths = state.filterPaths;
  // Feature 014 spec FR-012: until Git ends a path walk, the bar shows no count.
  const heading = () => {
    if (state.view === null) return state.openFailure === null ? LOADING : "";
    if (pathWalk) return "";
    if (noneSelected) return "";
    if (empty) return NO_COMMITS;
    if (filter) return commits(state.viewRows) + (state.complete ? "" : " loaded");
    if (!state.complete) return `${fmt.format(state.viewRows)} commits loaded.${state.limit === null ? ` ${MORE_TEXT}` : ""}`;
    return `${commits(state.viewRows)}${state.view.shallow ? ". This repository is a shallow clone, so history ends early." : ""}`;
  };

  const option = (item: number, label: string, className: string, children: ReactNode, extra: Record<string, unknown> = {}) => (
    <div
      key={item}
      id={optionId(item)}
      role="option"
      aria-selected={extra["aria-disabled"] === true ? undefined : isSelected(item)}
      aria-posinset={item + 1}
      aria-setsize={setSize}
      aria-label={label}
      data-item={item}
      data-active={item === active && focused ? "" : undefined}
      className={`list-row absolute right-0 left-0 flex items-center gap-2 pr-2 ${className}`}
      style={{ top: box.scrollTop + item * rowHeight - box.top, height: rowHeight }}
      onMouseDown={(event) => {
        // Without this, Shift+click extends a text selection that another pane holds.
        if (event.ctrlKey || event.metaKey || event.shiftKey) event.preventDefault();
      }}
      onClick={(event) => {
        if (extra["aria-disabled"] !== true) pick(item, event.shiftKey ? "range" : event.ctrlKey || event.metaKey ? "toggle" : undefined);
      }}
      {...extra}
    >
      {children}
    </div>
  );

  const commitRow = (item: number) => {
    const index = item - SPECIAL_ROWS;
    const row = view.row(index);
    if (row === undefined)
      return option(
        item,
        LOADING,
        "text-muted-text",
        <>
          <svg className="graph-cell shrink-0" width={columnWidth(lanes, spacing)} height={rowHeight} aria-hidden="true" />
          <span aria-hidden="true">{LOADING}</span>
        </>,
      );
    const selected = isSelected(item);
    const cell = row.cell;
    const isMarked = row.oid === marked;
    const name = viewRowName(row, head!, filter, dateFormat, tracking, state.firstParent);
    return option(
      item,
      isMarked ? `${name}, ${CMP.badge}` : name,
      "",
      <>
        {cell === null ? (
          <svg className="graph-cell shrink-0" width={columnWidth(lanes, spacing)} height={rowHeight} aria-hidden="true" />
        ) : (
          <ViewCell cell={cell} lanes={lanes} spacing={spacing} rowHeight={rowHeight} selected={selected} leadIn={index === 0 && line} />
        )}
        {/* Feature 019 spec FR-042: the merge mark of the first-parent view does not depend on color. */}
        {state.firstParent && row.parents.length > 1 ? (
          <TextTooltip text={NAV.merge(row.parents.length)}>
            <span aria-hidden="true" data-slot="merge-mark" className="flex shrink-0 items-center gap-0.5 text-muted-text">
              <HugeiconsIcon icon={GitMergeIcon} strokeWidth={2} className="size-(--icon-size)" />
              <span className="num">{row.parents.length}</span>
            </span>
          </TextTooltip>
        ) : null}
        <span aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap">
          {row.checkout || row.labels.length > 0 ? (
            // The list keeps one Tab stop, so the label tooltip opens on hover. The option name holds the same label parts.
            <TextTooltip text={row.checkout && head ? [checkoutText(head), ...labelParts(row.labels, tracking)] : labelParts(row.labels, tracking)}>
              <span data-slot="row-labels" className={`relative flex min-w-0 shrink-0 items-center gap-1 overflow-hidden ${row.checkout ? "max-w-[max(50%,min(80%,16em,var(--larger)))]" : "max-w-[50%]"}`}>
                {row.checkout ? <span className="badge shrink-0">{head?.state === "detached" ? "HEAD, detached" : "HEAD"}</span> : null}
                <RowLabels labels={row.labels} commit={row.oid} tracking={tracking} onMenu={onLabelMenu} active={row.oid === selectedRow?.oid ? activeLabel : null} head={row.checkout && head?.state === "branch" ? branchName(head.target) : null} />
              </span>
            </TextTooltip>
          ) : null}
          {isMarked ? (
            // Spec FR-032: an icon, not color alone. The option name holds the same text, because the list keeps one Tab stop.
            <TextTooltip text={CMP.badge}>
              <span data-slot="compare-mark" className="flex shrink-0 items-center text-accent-role">
                <HugeiconsIcon icon={Bookmark01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
              </span>
            </TextTooltip>
          ) : null}
          {row.match === true ? <HugeiconsIcon icon={Search01Icon} strokeWidth={2} aria-hidden="true" data-slot="match-mark" className="size-(--icon-size) shrink-0 text-accent-role" /> : null}
          <span className="min-w-0 truncate">{row.textLimit ? TEXT_LIMIT : (row.subject ?? "")}</span>
          {cell?.limited ? (
            <span className="flex shrink-0 items-center gap-1 text-muted-text">
              <WarningIcon />
              {LIMIT_TEXT.lanes}
            </span>
          ) : null}
          {filter && noEarlier(row) ? <span className="shrink-0 text-muted-text">{NO_EARLIER}</span> : null}
          {cell?.marks.map((m) => (
            <span key={m} className="shrink-0 text-muted-text">
              {BOUNDARY_TEXT[m]}
            </span>
          ))}
        </span>
        {row.encoding == null ? null : (
          <span aria-hidden="true" className="shrink-0 text-muted-text">
            {row.encoding}
          </span>
        )}
        {row.invalidUtf8 ? (
          <span aria-hidden="true" className="shrink-0 text-muted-text">
            Invalid UTF-8
          </span>
        ) : null}
        <span aria-hidden="true" className="shrink-0 font-mono text-muted-text">
          {shortId(row.oid)}
        </span>
        {wide && row.author !== undefined ? (
          <>
            <span aria-hidden="true" className="max-w-[max(calc(192px*var(--text-scale)),14em)] shrink truncate text-muted-text">
              {row.author.name}
            </span>
            <span aria-hidden="true" className="num shrink-0 text-muted-text">
              {dateFormat.format(row.date! * 1000)}
            </span>
          </>
        ) : null}
      </>,
      {
        "data-row-id": row.oid,
        // Feature 010 plan.md D1: a right-click selects the row as a click does, then opens the commit menu at it. A label chip stops the event first.
        onContextMenu:
          onCommitMenu === undefined
            ? undefined
            : (event: ReactMouseEvent<HTMLDivElement>) => {
                event.preventDefault();
                // Feature 017 FR-051: the menu of a multi-selection keeps it. The turn stops a waiting selection from changing it.
                if (isPicked(item)) {
                  clearFind();
                  view.takeTurn();
                  list.current?.focus();
                } else pick(item);
                onCommitMenu(row.oid, event.currentTarget, false, row.parents, event.clientX);
              },
      },
    );
  };

  const items: ReactNode[] = [];
  for (let item = first; item <= last; item++) {
    if (item === 0)
      items.push(
        option(
          0,
          [...special.working, ...(special.conflicted === null ? [] : [special.conflicted])].join(", "),
          "",
          <>
            <WorkingLineCell lanes={lanes} spacing={spacing} rowHeight={rowHeight} part="start" line={line} />
            <span aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap">
              <span className="shrink-0">{special.working[0]}</span>
              {/* Feature 004 plan.md D15 "Conflict guidance": the chip follows the name, in Warning text. */}
              {special.conflicted === null ? null : (
                <span className="flex shrink-0 items-center gap-1 text-warning">
                  <WarningIcon />
                  {special.conflicted}
                </span>
              )}
              <span className="truncate text-muted-text">{special.working[1]}</span>
            </span>
          </>,
          { "data-row-id": WORKING_ROW },
        ),
      );
    else if (item === 1)
      items.push(
        option(
          1,
          special.index.join(", "),
          "",
          <>
            <WorkingLineCell lanes={lanes} spacing={spacing} rowHeight={rowHeight} part="through" line={line} />
            <span aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap">
              <span className="shrink-0">{special.index[0]}</span>
              <span className="truncate text-muted-text">{special.index[1]}</span>
            </span>
          </>,
          { "data-row-id": INDEX_ROW },
        ),
      );
    else if (more && item === total - 1) {
      const text = filter ? MORE_MATCHES : state.load?.kind === "scroll" ? `${MORE_TEXT} Loading more commits…` : MORE_TEXT;
      items.push(option(item, text, "text-muted-text", <span className="pl-2">{text}</span>, { "aria-disabled": true, "data-more": "" }));
    } else items.push(commitRow(item));
  }

  const progress =
    state.load !== null ? loadProgress(state.load, view)
    : pathWalk ? { text: PATH_SEARCHING, count: null, cancel: view.cancelPaths }
    : search?.state === "running" ? { text: "Searching commit messages…", count: `${countText(search)!.replace(", more can follow", "")}, ${fmt.format(search.settled)} with final graph lines`, cancel: view.cancelSearch }
    : null;

  // Feature 019 FR-039: a search with a field states its own no-match text.
  const fieldsActive = search !== null && Object.keys(search.fields).length > 0;
  const noMatch = search?.state === "finished" && search.matches === 0 ? (fieldsActive ? NAV.noMatch : paths.length === 0 ? NO_MATCH : search.text === "" ? NO_PATH_MATCH : NO_PATH_TEXT_MATCH) : null;
  const notice = state.notice === null ? null : noticeText(state.notice);
  const notes: ReactNode[] = [];
  if (noneSelected)
    notes.push(
      <p key="none-selected" className="flex flex-wrap items-center gap-2">
        <span>{NAV.noSelected}</span>
        <Button ref={bindLeaving} variant="outline" size="sm" onClick={() => onScope("all")}>
          {NAV.showAllBranches}
        </Button>
      </p>,
    );
  if (state.notice !== null) notes.push(<NavNoticeNote key="nav-notice" view={view} bindButton={bindLeaving} />);
  notes.push(...failureNotes(state, view, bindLeaving));
  if (state.limit !== null)
    notes.push(
      <p key="limit" className="flex items-center gap-2">
        <WarningIcon />
        <span>{limitText(state.limit.reason)}</span>
      </p>,
    );
  // The reason stays while its text is in the box.
  const refused = [search, state.ended].find((s) => s?.state === "refused" || s?.state === "failed") ?? null;
  if (refused !== null)
    notes.push(
      <div key="refused" className="flex flex-wrap items-center gap-2">
        <WarningIcon />
        <span>{refusedText(refused)}</span>
        {refused.remedy?.command == null ? null : (
          <>
            <code className="break-all">{refused.remedy.command}</code>
            <CopyButton text={refused.remedy.command}>Copy command</CopyButton>
          </>
        )}
      </div>,
    );
  if (search !== null) {
    // Feature 014 plan.md D9: no line names the paths, and the chip tooltip lists them. Esc clears only the text.
    if (search.mode === "filter" && (search.state === "finished" || (search.state === "running" && !pathWalk)))
      notes.push(
        <p key="filter" className="flex flex-wrap items-center gap-x-2">
          {/* Feature 019 FR-036: a search of fields only has no message text, and plan.md has no text for it. */}
          {search.text === "" ? null : <span>{`Only commits whose message contains "${search.text}" show.`}</span>}
          <span className="text-muted-text">A dashed line skips commits that do not match.</span>
          {paths.length > 0 ? null : <span className="text-muted-text">Press Esc to show all commits.</span>}
        </p>,
      );
    if (noMatch !== null) notes.push(<p key="none">{noMatch}</p>);
    if (search.state === "finished" && search.shallow) notes.push(<p key="shallow">The search covered only the commits that this shallow clone holds.</p>);
  }
  const matchEnd = state.matchEnd === null ? null : state.matchEnd === "first" ? "No earlier match. This is the first match." : "No later match. This is the last match.";
  if (matchEnd !== null) notes.push(<p key="end">{matchEnd}</p>);
  const pathMoved = state.moved === null ? null : movedText(state.moved);
  if (pathMoved !== null) notes.push(<p key="moved">{pathMoved}</p>);
  const waiting = state.waiting ? "Waiting for the search to reach the match…" : null;
  if (waiting !== null) notes.push(<p key="waiting">{waiting}</p>);
  // The live region holds short texts that change only with a state. Counts and buttons stay outside it.
  const announce = [
    state.stale === null ? null : staleText(state.stale),
    state.place?.state === "failed" ? cannotContinue(state.place.code) : null,
    state.loadFailure === null ? null : loadFailureText(state.loadFailure),
    progress?.text ?? null,
    refused === null ? null : refusedText(refused),
    noMatch,
    notice,
    waiting,
    pathMoved,
    matchEnd,
    labelText,
    state.picked.length === 0 ? null : PICKED(state.picked.length),
  ]
    .filter((t) => t !== null)
    .join(" ");

  const count = pathWalk ? null : countText(search ?? state.ended);

  // ---- Feature 019 plan.md D12: the chip row ----
  const chip = (key: string, icon: IconSvgElement, text: string, clear: { label: string; keys?: { aria: string; text: string }; run(): void }, tip: string | readonly string[] = text) => (
    <span key={key} data-slot={key === "scope" ? "scope-chip" : `${key}-chip`} className="flex min-w-0 max-w-full items-center gap-1 rounded-sm border border-control-border pl-1.5 whitespace-nowrap">
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
      <TextTooltip text={tip}>
        <span className="min-w-0 truncate">{text}</span>
      </TextTooltip>
      {typeof tip === "string" ? null : <span className="sr-only">{tip.join(", ")}</span>}
      <IconButton ref={bindLeaving} icon={Cancel01Icon} label={clear.label} keys={clear.keys} onClick={clear.run} />
    </span>
  );
  const fields = search?.fields ?? {};
  // FR-037: ✕ clears its field and runs the search again. The store ends a search without text and fields.
  const drop = (...keys: (keyof typeof fields)[]) => () => void view.dropFields(keys);
  const chips: ReactNode[] = [];
  if (state.scope === "current") chips.push(chip("scope", GitBranchIcon, CHIP_TEXT, { label: NAV.showAllBranches, keys: { aria: "Control+Shift+B", text: "Ctrl+Shift+B" }, run: () => onScope("all") }));
  if (state.scope === "selected" && state.refs.length > 0)
    chips.push(chip("scope", GitBranchIcon, NAV.branchesChip(state.refs, shortRef), { label: NAV.showAllBranches, run: () => onScope("all") }, state.refs.map((r) => (missingRefs.includes(r) ? NAV.missingRef(shortRef(r)) : shortRef(r)))));
  if (state.firstParent) chips.push(chip("first-parent", GitMergeIcon, NAV.firstParentChip, { label: NAV.showAllParents, run: () => void view.setFirstParent(false) }));
  // Feature 019 plan.md D12: the feature 014 path chip follows the first-parent chip.
  if (paths.length > 0)
    chips.push(
      <span key="path" data-slot="path-chip" className="flex min-w-0 shrink items-center gap-1 rounded-sm border border-control-border pl-1.5 whitespace-nowrap">
        <HugeiconsIcon icon={File01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
        {/* Plan.md D9 "Chip": the tooltip and the accessible name list every path of the filter. */}
        <TextTooltip text={paths}>
          <span role="note" tabIndex={0} aria-label={`${paths.length === 1 ? "File" : "Files"}: ${paths.join(", ")}`} className="min-w-0 truncate">
            {paths.length === 1 ? `File: ${paths[0]}` : `Files: ${paths.length}`}
          </span>
        </TextTooltip>
        <IconButton ref={bindLeaving} icon={Cancel01Icon} label={SHOW_ALL_FILES} keys={SHOW_ALL_FILES_KEYS} onClick={() => void view.clearPaths()} />
      </span>,
    );
  if (fields.author !== undefined) chips.push(chip("author", UserIcon, NAV.authorChip(fields.author), { label: NAV.clearAuthor, run: drop("author") }));
  if (fields.committer !== undefined) chips.push(chip("committer", UserIcon, NAV.committerChip(fields.committer), { label: NAV.clearCommitter, run: drop("committer") }));
  if (fields.from !== undefined || fields.to !== undefined) chips.push(chip("date", Calendar03Icon, NAV.dateChip(fields.from, fields.to), { label: NAV.clearDate, run: drop("from", "to") }));
  // FR-062 to FR-065: the find indicator. Contract Δ5 gives no row total, so an incomplete result adds the 002 text by the heading rule (user decision 2026-12-14).
  const outcome = found.outcome;
  const findText =
    found.text === "" ? null : (
      {
        text: NAV.find(found.text),
        note:
          found.searching ? NAV.findSearching
          : outcome?.state === "found" && outcome.wrapped ? (found.direction === -1 ? NAV.fromBottom : NAV.fromTop)
          : outcome?.state === "none" ? NAV.findNone(found.text) + (outcome.complete || filter || state.limit !== null ? "" : ` ${MORE_TEXT}`)
          : null,
        warn: outcome?.state === "none",
      }
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <h2 id={ids.heading} className="sr-only">
          History
        </h2>
        {/* Feature 019 plan.md D12: Back, Forward, and Go to commit lead the heading. Each is unavailable at its end (FR-023), and keeps focus there. */}
        <span data-history-nav="" className="flex shrink-0 items-center gap-0.5">
          <IconButton ref={bindLeaving} icon={ArrowLeft01Icon} label={NAV.back} keys={{ aria: KEYS.back.aria, text: KEYS.back.text }} disabled={!canBack(state.navigation)} focusableWhenDisabled onClick={() => void view.back()} />
          <IconButton ref={bindLeaving} icon={ArrowRight01Icon} label={NAV.forward} keys={{ aria: KEYS.forward.aria, text: KEYS.forward.text }} disabled={!canForward(state.navigation)} focusableWhenDisabled onClick={() => void view.forward()} />
          <GoToCommit view={view} disabled={state.view === null || state.stale !== null} />
        </span>
        <span id={ids.count} className="min-w-0 truncate text-muted-text">
          {heading()}
        </span>
        <span className="flex-1" />
        {count === null ? null : (
          <span role="status" className="num shrink-0 whitespace-nowrap">
            {count}
          </span>
        )}
        <HistoryFilter
          view={view}
          search={search}
          unavailable={empty ? FILTER_UNAVAILABLE : null}
          describedBy={ids.notes}
          inputRef={filterRef}
          onSearch={(text, mode) => void view.search(text, mode)}
          onMode={(mode) => void view.setMode(mode)}
          onMatch={(direction) => void view.match(direction)}
        />
        <FilterOptions search={search} unavailable={empty ? FILTER_UNAVAILABLE : null} refusal={search !== null && search.state === "refused" ? refusedText(search) : null} onApply={(fields) => void view.search(view.filterText(), search?.mode ?? "filter", fields)} />
      </div>
      {chips.length === 0 && findText === null ? null : (
        // Plan.md D12 (approved 2026-12-11): the chips take their own heading row, which wraps.
        <div data-slot="chip-row" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-divider px-2 py-1">
          {chips}
          {findText === null ? null : (
            <span data-slot="find" className="flex min-w-0 items-center gap-2">
              <span className="font-semibold">{findText.text}</span>
              {findText.note === null ? null : <span className={findText.warn ? "text-warning" : "text-muted-text"}>{findText.note}</span>}
            </span>
          )}
        </div>
      )}
      <p role="status" className="sr-only">
        {announce}
      </p>
      {/* A live region announces only changes after its mount, so this one stays mounted (T056). */}
      <p data-slot="find-live" aria-live="polite" className="sr-only">
        {findText === null ? null : [findText.text, findText.note].filter((t) => t !== null).join(" ")}
      </p>
      {bar}
      <div id={ids.notes} className="flex shrink-0 flex-col gap-1 px-2 empty:hidden">
        {empty && !noneSelected ? <p>{FILTER_UNAVAILABLE}</p> : null}
        {notes}
        {progress === null ? null : <ProgressRow progress={progress} bindButton={bindLeaving} />}
      </div>
      <div
        ref={list}
        data-history-list=""
        role="listbox"
        aria-multiselectable="true"
        tabIndex={0}
        aria-labelledby={`${ids.heading} ${ids.count}`}
        aria-activedescendant={active >= first && active <= last ? optionId(active) : undefined}
        className="relative overflow-y-auto px-1"
        style={{ flex: "1 1 0", minHeight: rowHeight }}
        onKeyDown={onKeyDown}
        onScroll={onScroll}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          // Spec FR-063: focus that leaves the list clears the find text.
          if (found.text !== "") clearFind();
        }}
      >
        <div role="presentation" className="relative" style={{ height: scrollHeightOf(total, rowHeight) }}>
          {items}
        </div>
      </div>
    </div>
  );
}
