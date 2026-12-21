// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { SearchResult } from "../../contracts/envelope";
import { codeText, failureText, OutputTail, useCopy } from "../app/RepositoryStates";
import { ActionMenu, type ActionItem } from "../components/action-menu";
import { IconButton } from "../components/icon-button";
import { TextTooltip } from "../components/text-tooltip";
import { Button } from "../components/ui/button";
import { KEYS, scopedAction } from "../keyboard/shortcuts";
import type { FileSearch, FileSearchState, MatchRef, SearchScope, WorkingRead } from "../state/file-search";
import { contentText, textOf, type HistoryView } from "../state/history-view";
import { shortId } from "./CommitDetails";
import { NavNoticeNote, refusedText } from "./HistoryList";
import { MATCH_LINE } from "./TreeFileView";

// Feature 026 plan.md D7 texts, D7a keys, D8 states. Spec FR-001 to FR-019. The view takes the place of the History list, as the 005 blame view does.

const T = {
  heading: (scope: SearchScope) => (scope.kind === "commit" ? `Find in files: ${shortId(scope.oid)}` : "Find in files: working tree"),
  field: "Text to find",
  placeholder: "Find text in files",
  search: "Search",
  cancel: "Cancel",
  back: "Back to History",
  scope: "Search in",
  option: (scope: SearchScope) => (scope.kind === "commit" ? `Commit ${shortId(scope.oid)}` : "Working tree"),
  sentence: (scope: SearchScope) => (scope.kind === "commit" ? `commit ${shortId(scope.oid)}` : "the working tree"),
  matchCase: "Match case",
  regex: "Regular expression",
  untracked: "Include untracked files",
  probing: "Checking how this Git searches text…",
  running: "Searching…",
  binary: "Binary files are not searched.",
  noMatch: (scope: SearchScope) => `No matches in ${T.sentence(scope)}.`,
  canceled: "Search canceled.",
  limit: {
    SEARCH_MATCHES: "Search stopped at 10,000 matches.",
    SEARCH_OUTPUT_BYTES: "Search stopped at 64 MiB of Git output.",
    SEARCH_RESULT_BYTES: "Search stopped at the result size limit.",
  },
  stderr: "Git reported problems. The result can be incomplete.",
  output: "Git output",
  gitFailed: "Git cannot run this search. (GIT_FAILED)",
  regexUnavailable: "This Git cannot search with regular expressions.",
  matchingUnavailable: "This Git cannot search text with the required case rules. Search is not available.",
  // Approved by the user 2026-12-16.
  wslUnavailable: "Find in files is not available for WSL repositories yet.",
  shortened: "Line shortened to 1,024 bytes.",
  working: "Working file",
  lineChanged: "This line changed after the search. Search again.",
  // Feature 014 plan.md D9 "Content" texts: the 014 content renderer shows the working file (plan.md D5).
  tooLarge: "This file is larger than 4 MiB. Arbareto shows no content.",
  tooManyLines: "This file has more than 100,000 lines. Arbareto shows no content.",
  path: "This path name is not supported.",
  blameWorking: "Blame shows committed lines. Search a commit to blame this line.",
  notChanged: "This commit does not change this file.",
  noWorking: "This file has no working changes.",
  // Approved by the user 2026-12-15.
  limited: "This commit lists too many files. Arbareto cannot open this match.",
  incomplete: "The list of changed files is not complete. Arbareto cannot show this diff.",
  showDiff: "Show diff",
  blame: "Blame",
  copyPath: "Copy path",
  copyLine: "Copy line",
} as const;
/** Plan.md D7: the reasons of an unavailable match target that the Workbench decides. */
export const TARGET_TEXT = { notChanged: T.notChanged, noWorking: T.noWorking, path: T.path, limited: T.limited, incomplete: T.incomplete } as const;

const ROW_HEIGHT = 20;
const VIRTUAL_MIN = 200;
const count = new Intl.NumberFormat("en-US");
const counted = (n: number, one: string, many: string) => `${count.format(n)} ${n === 1 ? one : many}`;
/** Plan.md D7 "Summary" and "Limit count": each count takes its singular form at 1. */
const matchesInFiles = (r: Pick<SearchResult, "matchCount" | "fileCount">) => `${counted(r.matchCount, "match", "matches")} in ${counted(r.fileCount, "file", "files")}`;
// A commit scope is the commit. Its `viewId` changes with each new History view.
const sameScope = (a: SearchScope, b: SearchScope) => (a.kind === "commit" && b.kind === "commit" ? a.oid === b.oid : a.kind === b.kind);
const scopeKey = (s: SearchScope) => (s.kind === "commit" ? `commit ${s.oid}` : "workingTree");
const pathOf = (g: SearchResult["groups"][number]) => g.pathText ?? textOf(g.pathBytes);

export type SearchViewProps = {
  search: FileSearch;
  /** The scope of the selected History row: a commit, the working tree, or null for another row. */
  current: SearchScope | null;
  /** Back and Escape return to the History list (spec FR-001). */
  onBack(): void;
  /** Plan.md D7a: B and D on a match row, and the row menu items. It runs only for an available target. */
  onOpen?(action: MatchAction, match: MatchRef): void;
  /** Plan.md D5: the reason that Show diff is unavailable for a path of `scope`, or null when the target can open. */
  diffReason?(scope: SearchScope, pathBytes: string): string | null;
  /** A key on an unavailable target shows its reason here. */
  onStatus?(text: string): void;
  /** Feature 019 FR-014: the History view whose notice states a match commit that the shown list does not hold. */
  history?: HistoryView;
};
export type MatchAction = "blameMatch" | "showMatchDiff";

/** Plan.md D5 and D7: the reason that a target of a match is unavailable, or null. Data-model §2: a path that is not valid UTF-8 opens no target. */
function reasonOf(action: MatchAction, result: SearchResult, ref: MatchRef, diffReason: SearchViewProps["diffReason"]): string | null {
  const group = result.groups[ref.group]!;
  if (group.pathText === null) return T.path;
  if (action === "blameMatch") return result.scope.kind === "workingTree" ? T.blameWorking : null;
  return diffReason?.(result.scope, group.pathBytes) ?? null;
}

/** The search view. It takes the place of the History list (plan.md D8). */
// The Clear filter button of the notice leaves with focus. The focus moves to the results tree.
const toResults = (element: HTMLElement | null) => () => {
  if (element !== null && document.activeElement === element) element.closest('[data-slot="search-view"]')?.querySelector<HTMLElement>('[data-slot="file-search-results"] [role="treeitem"][tabindex="0"]')?.focus();
};

export function SearchView({ search, current, onBack, onOpen, diffReason, onStatus, history }: SearchViewProps) {
  const s = useSyncExternalStore(search.subscribe, search.getState, search.getState);
  const headingId = useId();
  const statusId = useId();
  const regexReasonId = useId();
  const field = useRef<HTMLInputElement>(null);
  // Spec US1-1: the focus moves to the text field.
  useEffect(() => field.current?.focus(), [s.opened]);

  const probing = s.probe?.state === "running";
  const matching = s.probe?.state === "unsupported" || (s.probe?.state === "done" && s.probe.fixed === "fail");
  const regexOff = s.probe?.state === "done" && s.probe.regex === "fail";
  const running = s.run.state === "running";
  const waiting = probing || matching;

  // Plan.md D7 "Scope options": Working tree and the selected commit, plus the current scope after the History selection moved.
  const scopes: SearchScope[] = [{ kind: "workingTree" }];
  if (current?.kind === "commit") scopes.push(current);
  if (!scopes.some((o) => sameScope(o, s.scope))) scopes.push(s.scope);

  // A tooltip trigger stops Escape in its own key handler (Floating UI `useDismiss`), so Escape acts in the capture phase, as in the blame view.
  function onEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.key !== "Escape" || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    // Plan.md D7a: in the text field, Escape cancels a running search only.
    if (event.target === field.current) {
      if (!running) return;
      event.preventDefault();
      search.cancel();
      return;
    }
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    onBack();
  }

  return (
    <section aria-labelledby={headingId} data-slot="search-view" className="flex min-h-0 flex-1 flex-col" onKeyDownCapture={onEscape}>
      <div className="flex shrink-0 items-center gap-2 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <IconButton icon={ArrowLeft01Icon} label={T.back} keys={{ aria: "Escape", text: "Esc" }} onClick={onBack} />
        <h2 id={headingId} className="min-w-0 flex-1 truncate font-semibold">
          {T.heading(s.scope)}
        </h2>
      </div>
      <div role="search" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-divider px-2 py-1">
        <input
          ref={field}
          type="text"
          aria-label={T.field}
          aria-describedby={statusId}
          placeholder={T.placeholder}
          spellCheck={false}
          // Read-only, not disabled: the field keeps the focus, so Escape and Tab still act.
          readOnly={matching}
          aria-disabled={matching || undefined}
          className="h-(--h-button) w-64 min-w-0 rounded-sm border border-control-border bg-surface px-2"
          value={s.text}
          onChange={(event) => search.setText(event.target.value)}
          onKeyDown={(event) => {
            // Plan.md D7a: Enter is ignored during an IME composition (task T036).
            if (event.nativeEvent.isComposing || event.key !== "Enter" || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
            event.preventDefault();
            void search.search();
          }}
        />
        {/* One button element for Search and Cancel, so the focus stays on it when a search starts or ends. */}
        <TextTooltip text={running ? `${T.cancel} (Esc)` : `${T.search} (Enter)`}>
          <Button
            variant="outline"
            size="sm"
            style={{ height: 24 }}
            aria-keyshortcuts={running ? "Escape" : "Enter"}
            disabled={!running && (waiting || s.text === "")}
            focusableWhenDisabled
            onClick={() => (running ? search.cancel() : void search.search())}
          >
            {running ? T.cancel : T.search}
          </Button>
        </TextTooltip>
        <span aria-hidden="true" className="h-5 w-px bg-divider" />
        <Button variant="outline" size="sm" style={{ height: 24 }} aria-pressed={s.options.matchCase} disabled={waiting} focusableWhenDisabled onClick={() => search.setOptions({ matchCase: !s.options.matchCase })}>
          {T.matchCase}
        </Button>
        <TextTooltip text={T.regexUnavailable} disabled={!regexOff}>
          <Button
            variant="outline"
            size="sm"
            style={{ height: 24 }}
            aria-pressed={s.options.regex && !regexOff}
            aria-describedby={regexOff ? regexReasonId : undefined}
            disabled={waiting || regexOff}
            focusableWhenDisabled
            onClick={() => search.setOptions({ regex: !s.options.regex })}
          >
            {T.regex}
          </Button>
        </TextTooltip>
        {regexOff ? (
          <span id={regexReasonId} hidden>
            {T.regexUnavailable}
          </span>
        ) : null}
        {s.scope.kind === "workingTree" ? (
          <Button variant="outline" size="sm" style={{ height: 24 }} aria-pressed={s.options.includeUntracked} disabled={waiting} focusableWhenDisabled onClick={() => search.setOptions({ includeUntracked: !s.options.includeUntracked })}>
            {T.untracked}
          </Button>
        ) : null}
        <span aria-hidden="true" className="h-5 w-px bg-divider" />
        <label className="flex items-center gap-1">
          <span className="text-muted-text">{T.scope}</span>
          <select
            aria-label={T.scope}
            className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
            value={scopeKey(s.scope)}
            onChange={(event) => {
              const next = scopes.find((o) => scopeKey(o) === event.target.value);
              if (next !== undefined) search.setScope(next);
            }}
          >
            {scopes.map((o) => (
              <option key={scopeKey(o)} value={scopeKey(o)}>
                {T.option(o)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Status s={s} id={statusId} />
      {history === undefined ? null : <NavNoticeNote view={history} bindButton={toResults} live />}
      {s.run.state === "done" && s.run.result.groups.length > 0 ? <Results key={s.run.result.searchId} search={search} result={s.run.result} selected={s.selected} onOpen={onOpen} diffReason={diffReason} onStatus={onStatus} /> : <div className="min-h-0 flex-1" />}
    </section>
  );
}

function Status({ s, id }: { s: FileSearchState; id: string }) {
  const [output, setOutput] = useState(false);
  const run = s.run;
  const lines: string[] = [];
  let stderr: string | null = null;
  let failure = null;
  if (s.probe?.state === "running") lines.push(T.probing);
  else if (s.probe?.state === "unsupported" || (s.probe?.state === "done" && s.probe.fixed === "fail")) lines.push(s.probe.state === "unsupported" && s.probe.reason === "wsl" ? T.wslUnavailable : T.matchingUnavailable);
  else if (s.probe?.state === "failed" && run.state === "idle") failure = s.probe.code === null ? failureText("Search", { state: "succeeded" }) : codeText("Search did not complete: ", s.probe.code);
  if (run.state === "running") lines.push(T.running);
  else if (run.state === "canceled") lines.push(T.canceled);
  else if (run.state === "refused") lines.push(refusedText({ code: "UNSUPPORTED_FILTER_TEXT", reason: run.reason, found: run.found }));
  else if (run.state === "unsupported") lines.push(run.reason === "regex" ? T.regexUnavailable : run.reason === "wsl" ? T.wslUnavailable : T.matchingUnavailable);
  else if (run.state === "failed") {
    if (run.code === "GIT_FAILED") lines.push(T.gitFailed);
    else failure = run.code === null ? failureText("Search", { state: "succeeded" }) : codeText("Search did not complete: ", run.code);
    stderr = run.stderrText;
  } else if (run.state === "done") {
    const r = run.result;
    if (r.state.kind === "noMatches") lines.push(T.noMatch(r.scope));
    else if (r.state.kind === "complete") lines.push(`${matchesInFiles(r)} in ${T.sentence(r.scope)}. ${T.binary}`);
    else lines.push(T.limit[r.state.reason], `${matchesInFiles(r)} are shown.`);
    if (r.stderrText !== null) {
      lines.push(T.stderr);
      stderr = r.stderrText;
    }
  }
  return (
    <div className="flex shrink-0 flex-col items-start gap-1 px-2 py-1">
      <div id={id} role="status">
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {failure === null ? null : <p>{failure}</p>}
      </div>
      {stderr === null ? null : (
        <>
          <Button variant="outline" size="sm" aria-expanded={output} onClick={() => setOutput((v) => !v)}>
            {T.output}
          </Button>
          {output ? <OutputTail text={stderr} /> : null}
        </>
      )}
    </div>
  );
}

/** A visible row of the results tree. `match` -1 is the group heading. */
type Row = { group: number; match: number };

/** The results tree: one Tab stop with roving focus (arbareto-ux "Keyboard first"). TanStack Virtual renders only the rows near the view (budget B6). */
type ResultsProps = { search: FileSearch; result: SearchResult; selected: FileSearchState["selected"] } & Pick<SearchViewProps, "onOpen" | "diffReason" | "onStatus">;

function Results({ search, result, selected, onOpen, diffReason, onStatus }: ResultsProps) {
  const copy = useCopy();
  const [menu, setMenu] = useState<{ row: Row; anchor: HTMLElement; byKey: boolean } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const focusWanted = useRef(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set());
  // A view that comes back keeps its Tab stop on the selected match.
  const [active, setActive] = useState<Row>(() => selected ?? { group: 0, match: -1 });
  const rows = useMemo(() => {
    const out: Row[] = [];
    result.groups.forEach((g, group) => {
      out.push({ group, match: -1 });
      if (!collapsed.has(group)) for (let match = 0; match < g.matches.length; match++) out.push({ group, match });
    });
    return out;
  }, [result, collapsed]);
  const keyOf = (r: Row) => `${r.group} ${r.match}`;
  const index = Math.max(
    0,
    rows.findIndex((r) => r.group === active.group && r.match === active.match),
  );
  const virtual = rows.length > VIRTUAL_MIN;
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    // The active row stays mounted, so the tree keeps its Tab stop.
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      return shown.includes(index) ? shown : [...shown, index].sort((a, b) => a - b);
    },
  });
  useLayoutEffect(() => {
    if (!focusWanted.current) return;
    const element = elements.current.get(keyOf(rows[index]!));
    if (!element) return;
    focusWanted.current = false;
    element.focus();
  });

  // Plan.md D7a: F3 and Shift+F3 change the selection from outside the tree. The tree shows that row and keeps the focus where it was.
  const [shown, setShown] = useState(selected);
  if (shown !== selected) {
    setShown(selected);
    if (selected !== null && (selected.group !== active.group || selected.match !== active.match)) {
      setActive(selected);
      if (collapsed.has(selected.group)) setCollapsed((c) => new Set([...c].filter((g) => g !== selected.group)));
    }
  }
  useLayoutEffect(() => {
    if (selected === null) return;
    const at = rows.findIndex((r) => r.group === selected.group && r.match === selected.match);
    if (at < 0) return;
    const element = elements.current.get(keyOf(rows[at]!));
    if (virtual) virtualizer.scrollToIndex(at);
    else element?.scrollIntoView?.({ block: "nearest" });
    if (scroller.current?.contains(document.activeElement)) element?.focus();
  }, [selected]);

  function move(to: number) {
    const row = rows[Math.min(rows.length - 1, Math.max(0, to))]!;
    setActive(row);
    focusWanted.current = true;
    if (virtual) virtualizer.scrollToIndex(rows.indexOf(row));
    // arbareto-ux: an arrow key that selects an item shows it at once.
    if (row.match >= 0) void search.select({ group: row.group, match: row.match });
  }
  function toggle(group: number, open: boolean) {
    setCollapsed((c) => {
      const next = new Set(c);
      if (open) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  function run(action: MatchAction, ref: MatchRef) {
    const reason = reasonOf(action, result, ref, diffReason);
    if (reason === null) onOpen?.(action, ref);
    else onStatus?.(reason);
  }
  function openMenu(row: Row, anchor: HTMLElement, byKey: boolean) {
    setActive(row);
    void search.select({ group: row.group, match: row.match });
    setMenu({ row, anchor, byKey });
  }
  /** Plan.md D7 "Row menu" and D8 board 8: Show diff, Blame, Copy path, and Copy line, with the reasons of unavailable items. */
  function menuItems(row: Row): ActionItem[] {
    const ref = { group: row.group, match: row.match };
    const g = result.groups[row.group]!;
    return [
      { label: T.showDiff, keys: KEYS.showMatchDiff, reason: reasonOf("showMatchDiff", result, ref, diffReason), onSelect: () => onOpen?.("showMatchDiff", ref) },
      { label: T.blame, keys: KEYS.blameMatch, reason: reasonOf("blameMatch", result, ref, diffReason), onSelect: () => onOpen?.("blameMatch", ref) },
      { label: T.copyPath, reason: g.pathText === null ? T.path : null, onSelect: () => copy(g.pathText!) },
      { label: T.copyLine, onSelect: () => copy(contentText(g.matches[row.match]!.lineBytes)) },
    ];
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const row = rows[index]!;
    const action = scopedAction(event.nativeEvent, "fileSearchResults");
    if (action === "blameMatch" || action === "showMatchDiff") {
      event.preventDefault();
      if (row.match >= 0 && !event.repeat) run(action, { group: row.group, match: row.match });
      return;
    }
    if (row.match >= 0 && ((event.key === "F10" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) || (event.key === "ContextMenu" && !event.shiftKey))) {
      const element = elements.current.get(keyOf(row));
      if (element === undefined) return;
      event.preventDefault();
      return openMenu(row, element, true);
    }
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    const open = !collapsed.has(row.group);
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / ROW_HEIGHT));
    let to: number | null = null;
    if (event.key === "ArrowDown") to = index + 1;
    else if (event.key === "ArrowUp") to = index - 1;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = rows.length - 1;
    else if (event.key === "PageDown") to = index + page;
    else if (event.key === "PageUp") to = index - page;
    // WAI-ARIA tree pattern: Right opens a closed group or moves to its first match. Left closes an open group or moves to the group of a match.
    else if (event.key === "ArrowRight" && row.match === -1) {
      if (!open) toggle(row.group, true);
      else to = index + 1;
    } else if (event.key === "ArrowLeft") {
      if (row.match >= 0) to = rows.findIndex((r) => r.group === row.group && r.match === -1);
      else if (open) toggle(row.group, false);
    } else if (event.key === "Enter") {
      if (row.match === -1) toggle(row.group, !open);
      else void search.select({ group: row.group, match: row.match });
    } else return;
    event.preventDefault();
    if (to !== null) move(to);
  }

  const items = virtual ? virtualizer.getVirtualItems() : rows.map((_, i) => ({ index: i, start: i * ROW_HEIGHT }));
  return (
    <>
      <div ref={scroller} role="tree" aria-label="Search results" data-slot="file-search-results" className="relative min-h-0 flex-1 overflow-auto" onKeyDown={onKeyDown}>
        <div role="presentation" className="relative" style={{ height: virtual ? virtualizer.getTotalSize() : rows.length * ROW_HEIGHT }}>
          {items.map((item) => {
            const row = rows[item.index]!;
            const g = result.groups[row.group]!;
            const isActive = item.index === index;
            const style = { position: "absolute", top: 0, left: 0, right: 0, height: ROW_HEIGHT, transform: `translateY(${item.start}px)` } as const;
            const ref = (element: HTMLElement | null) => void (element ? elements.current.set(keyOf(row), element) : elements.current.delete(keyOf(row)));
            if (row.match === -1) {
              const open = !collapsed.has(row.group);
              const label = `${pathOf(g)} (${count.format(g.matches.length)})`;
              return (
                <div
                  key={keyOf(row)}
                  ref={ref}
                  role="treeitem"
                  aria-level={1}
                  aria-expanded={open}
                  aria-label={label}
                  tabIndex={isActive ? 0 : -1}
                  className="list-row flex items-center gap-1 px-2 font-semibold"
                  style={style}
                  onClick={() => {
                    setActive(row);
                    toggle(row.group, !open);
                  }}
                >
                  <span className="min-w-0 truncate">{pathOf(g)}</span>
                  <span className="num shrink-0 text-muted-text">({count.format(g.matches.length)})</span>
                </div>
              );
            }
            const m = g.matches[row.match]!;
            const line = contentText(m.lineBytes);
            const isSelected = selected?.group === row.group && selected.match === row.match;
            const content = (
              <div
                key={keyOf(row)}
                ref={ref}
                role="treeitem"
                aria-level={2}
                aria-selected={isSelected}
                aria-label={`${m.line}:${m.column} ${line}`}
                aria-description={m.shortened ? T.shortened : undefined}
                tabIndex={isActive ? 0 : -1}
                data-match={`${row.group}:${row.match}`}
                className="list-row flex items-center gap-2 pr-2 pl-6"
                style={style}
                onClick={() => {
                  setActive(row);
                  void search.select({ group: row.group, match: row.match });
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openMenu(row, event.currentTarget, false);
                }}
              >
                <span aria-hidden="true" className="num shrink-0 text-muted-text">{`${m.line}:${m.column}`}</span>
                <span aria-hidden="true" className="min-w-0 truncate font-mono whitespace-pre select-text">
                  {line}
                </span>
              </div>
            );
            return m.shortened ? (
              <TextTooltip key={keyOf(row)} text={[`${m.line}:${m.column} ${line}`, T.shortened]}>
                {content}
              </TextTooltip>
            ) : (
              content
            );
          })}
        </div>
      </div>
      {/* Outside the tree: React events of the portal menu would reach the tree key handler. */}
      {menu === null ? null : (
        <ActionMenu
          label={pathOf(result.groups[menu.row.group]!)}
          groups={[menuItems(menu.row)]}
          open
          anchor={menu.anchor}
          byKey={menu.byKey}
          onOpenChange={(open) => !open && setMenu(null)}
          finalFocus={() => (menu.anchor.isConnected ? menu.anchor : (scroller.current ?? false))}
        />
      )}
    </>
  );
}

/** Plan.md D5: the "Working file" pane of a working-tree match. It shows the file lines and marks the match line. */
export function WorkingFilePane({ search }: { search: FileSearch }) {
  const s = useSyncExternalStore(search.subscribe, search.getState, search.getState);
  const headingId = useId();
  const w = s.working;
  if (w === null || s.run.state !== "done") return null;
  const group = s.run.result.groups[w.group]!;
  const line = group.matches[w.match]!.line;
  return (
    <section aria-labelledby={headingId} data-slot="working-file" className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <h3 id={headingId} className="font-semibold">
          {T.working}
        </h3>
        <TextTooltip text={pathOf(group)}>
          <code className="min-w-0 truncate">{pathOf(group)}</code>
        </TextTooltip>
      </div>
      <WorkingBody w={w} line={line} headingId={headingId} />
    </section>
  );
}

function WorkingBody({ w, line, headingId }: { w: WorkingRead; line: number; headingId: string }) {
  if (w.state === "loading") return <p className="p-2">Loading…</p>;
  if (w.state === "path") return <p className="p-2">{T.path}</p>;
  if (w.state === "changed") return <p className="p-2">{codeText("Working file did not load: ", `WORKTREE_CHANGING ${w.reason}`)}</p>;
  if (w.state === "failed") return <p className="p-2">{w.code === null ? failureText("Working file", { state: "succeeded" }) : codeText("Working file did not load: ", w.code)}</p>;
  const r = w.result;
  if (r.state === "tooLarge") return <p className="p-2">{T.tooLarge}</p>;
  if (r.state === "tooManyLines") return <p className="p-2">{T.tooManyLines}</p>;
  if (r.state !== "text" || r.content === undefined) return <p className="p-2">{codeText("Working file did not load: ", r.state)}</p>;
  return (
    <>
      {r.lineState === "same" ? null : (
        <p role="status" className="shrink-0 border-b border-divider px-2 py-1">
          {T.lineChanged}
        </p>
      )}
      <FileLines content={r.content} line={line} headingId={headingId} />
    </>
  );
}

/** The working-file lines. The match line has the `--selected-row` mark, which is no text selection (plan.md D5). */
function FileLines({ content, line, headingId }: { content: string; line: number; headingId: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => contentText(content).split("\n"), [content]);
  const total = lines.length > 1 && lines.at(-1) === "" ? lines.length - 1 : lines.length;
  const virtual = total > VIRTUAL_MIN;
  const virtualizer = useVirtualizer({ count: total, enabled: virtual, getScrollElement: () => scroller.current, estimateSize: () => ROW_HEIGHT, overscan: 8 });
  useLayoutEffect(() => {
    if (line <= total) virtual ? virtualizer.scrollToIndex(line - 1, { align: "center" }) : scroller.current?.querySelector(`[data-line="${line}"]`)?.scrollIntoView?.({ block: "center" });
  }, [content, line]);
  const items = virtual ? virtualizer.getVirtualItems() : Array.from({ length: total }, (_, index) => ({ index, start: index * ROW_HEIGHT }));
  return (
    <div ref={scroller} tabIndex={0} aria-labelledby={headingId} className="relative min-h-0 flex-1 overflow-auto font-mono">
      <div className="relative" style={{ height: virtual ? virtualizer.getTotalSize() : total * ROW_HEIGHT }}>
        {items.map((item) => {
          const n = item.index + 1;
          return (
            <div
              key={n}
              data-line={n}
              data-marked={n === line ? "" : undefined}
              aria-current={n === line ? "true" : undefined}
              className="flex"
              style={{ position: "absolute", top: 0, left: 0, right: 0, height: ROW_HEIGHT, transform: `translateY(${item.start}px)`, background: n === line ? "var(--selected-row)" : undefined }}
            >
              <span aria-hidden="true" className="num w-14 shrink-0 pr-2 text-right text-muted-text">
                {n}
              </span>
              {n === line ? <span className="sr-only select-none">{MATCH_LINE}</span> : null}
              <span className="min-w-0 whitespace-pre select-text">{lines[item.index]}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
