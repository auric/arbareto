// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowLeft01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { useRemeasure, useTextRow } from "../layout/fonts";
import type { Blame } from "../../contracts/envelope";
import type { BlameUnavailableReason } from "../../contracts/errors";
import { OutputTail, unknownFormText } from "../app/RepositoryStates";
import { IconButton } from "../components/icon-button";
import { TextTooltip } from "../components/text-tooltip";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { LOCAL_DATE } from "../history/CommitDetails";
import { HiddenListNotes } from "../history/HistoryList";
import { contentText, groupAt, textOf, type BlameState, type HistoryView, type Inspection } from "../state/history-view";
import { ageSteps, relativeDate } from "./blame-time";

// Feature 005 plan.md D12, D15 "Blame view", "Blame keys", "Blame texts", and D16 age shades. Spec FR-053 to FR-063, FR-068.

const ROW_HEIGHT = 20;
const VIRTUAL_MIN = 200;
const count = new Intl.NumberFormat("en-US");
// 001 plan.md "History graph design": a short ID is the first 12 hex digits.
const shortId = (oid: string) => oid.slice(0, 12);
const NO_PREVIOUS = "Git names no earlier version of this line.";
const SHALLOW = "Earlier history is not in this clone.";
const STOPPED = "Blame stopped before Git finished.";
const IGNORED = "Ignored. Git skipped the commit of this line.";
const UNBLAMABLE = "Unblamable. Git found no commit for this line after the skip.";
const LEGEND = "The shade ranks the commits of this file by author date. Today's date has no effect.";
export const REFUSAL: Record<BlameUnavailableReason, (path?: string) => string> = {
  "no-history": () => "Git has no history for this file.",
  binary: () => "Arbareto does not blame a binary file.",
  submodule: () => "This path is a submodule. Open the submodule to blame its files.",
  size: () => "Arbareto does not blame a file larger than 4 MiB.",
  lines: () => "Arbareto does not blame a file with more than 100,000 lines.",
  "ignore-revs-file-missing": (path) => `Git cannot run blame. The file ${path ?? ""} that blame.ignoreRevsFile names does not exist.`,
  "no-previous": () => NO_PREVIOUS,
  path: () => "This path name is not supported.",
};
const TOGGLES = [
  ["ignoreWhitespace", "Ignore whitespace"],
  ["detectMoves", "Detect moved lines"],
  ["detectCopies", "Detect lines from other files"],
] as const;
// The bound of the 018 command log for a long untrusted text, and its text for the rest.
const TITLE_UNITS = 1_024;
const boundTitle = (title: string) => (title.length <= TITLE_UNITS ? title : `${title.slice(0, TITLE_UNITS)}… ${count.format(title.length - TITLE_UNITS)} more characters`);
const linesText = (n: number) => `${count.format(n)} ${n === 1 ? "line" : "lines"}`;

/** The gutter facts of one commit of the result, computed once per result. */
type CommitFacts = { short: string; title: string; author: string; date: string; tip: string[]; age: number; shallow: boolean };
function commitFacts(result: Blame, now: number): CommitFacts[] {
  const ages = ageSteps(result.commits.map((c) => c.authorTime));
  return result.commits.map((c, i) => {
    const filename = c.filenameBytes === result.pathBytes ? null : textOf(c.filenameBytes);
    return {
      short: shortId(c.oid),
      title: contentText(c.summary),
      author: contentText(c.author),
      date: relativeDate(c.authorTime, now),
      tip: [contentText(c.author), LOCAL_DATE.format(c.authorTime * 1000), ...(filename === null ? [] : [`Path in this commit: ${filename}`])],
      age: ages[i]!,
      shallow: c.shallow,
    };
  });
}

export type BlameViewProps = {
  inspection: Inspection;
  /** Back and Escape (spec FR-054). */
  onBack(): void;
  /** Enter or a click selects the line's commit in History (spec FR-056). */
  onSelectCommit(oid: string): void;
  /** The clock in milliseconds. */
  now?: () => number;
  /** The view hides the History list, so it shows the FR-014 notice of that list itself. */
  history?: HistoryView;
};

// An action button of the notice leaves with focus. The focus moves to the selected line.
const toLine = (element: HTMLElement | null) => () => {
  if (element !== null && document.activeElement === element) element.closest('[data-slot="blame-view"]')?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus();
};

/** The blame view. It takes the place of the History list (plan.md D15 "Blame view"). */
export function BlameView({ inspection, onBack, onSelectCommit, now = Date.now, history }: BlameViewProps) {
  const blame = useSyncExternalStore(inspection.subscribe, () => inspection.getState().blame, () => inspection.getState().blame);
  const headingId = useId();
  const reasonId = useId();
  const back = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const focused = useRef<Element | null>(null);
  useEffect(() => back.current?.focus(), []);
  // Plan.md D15 "Blame focus". The HTML focus fixup rule moves the focus to the body when the focused element leaves the document.
  const focusLost = () => focused.current !== null && !focused.current.isConnected && (document.activeElement === null || document.activeElement === document.body);
  // The line list takes the focus itself, because a virtual row can render after this effect.
  useLayoutEffect(() => {
    if (blame !== null && blame.run.state !== "done" && focusLost()) (cancel.current ?? back.current)?.focus();
  });
  if (blame === null) return null;
  const result = blame.run.state === "done" ? blame.run.result : null;
  const path = result === null ? blame.request.path : textOf(result.pathBytes);
  const oid = result === null ? blame.request.oid : result.commit;
  const previous = result === null ? null : inspection.previousOf();
  const beforeReason = result !== null && previous === null ? NO_PREVIOUS : null;
  const showSkip = blame.ignoreList === "on" || blame.ignoreList === "off";

  // A tooltip trigger, such as Back, stops Escape in its own key handler (Floating UI `useDismiss`), so Escape acts in the capture phase.
  // A popup in a portal is outside the section element and keeps its own Escape.
  function onEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.key !== "Escape" || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    onBack();
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    // WebView2 maps Alt+Left to back navigation (plan.md D15 "Blame keys").
    if (event.key === "ArrowLeft" && event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
      event.preventDefault();
      if (previous !== null) inspection.blameBefore();
    }
  }

  return (
    <section aria-labelledby={headingId} data-slot="blame-view" className="flex min-h-0 flex-1 flex-col" onKeyDownCapture={onEscape} onKeyDown={onKeyDown} onFocus={(event) => void (focused.current = event.target)}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <IconButton ref={back} icon={ArrowLeft01Icon} label="Back" keys={{ aria: "Escape", text: "Esc" }} onClick={onBack} />
        <TextTooltip text={path}>
          <h2 id={headingId} className="min-w-0 flex-1 truncate font-semibold">
            Blame: <code>{path}</code> at <code>{shortId(oid)}</code>
          </h2>
        </TextTooltip>
        <Button
          variant="outline"
          size="sm"
          aria-keyshortcuts="Alt+ArrowLeft"
          disabled={previous === null}
          focusableWhenDisabled
          aria-describedby={beforeReason === null ? undefined : reasonId}
          onClick={() => inspection.blameBefore()}
        >
          Blame before this commit (Alt+Left)
        </Button>
        {beforeReason === null ? null : (
          <span id={reasonId} className="basis-full pb-1 text-right text-muted-text">
            {beforeReason}
          </span>
        )}
      </div>
      <div role="toolbar" aria-label="Blame options" className="flex shrink-0 items-center gap-2 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        {TOGGLES.map(([option, label]) => (
          <Button key={option} variant="outline" size="sm" aria-pressed={blame.options[option]} onClick={() => inspection.setBlameOptions({ [option]: !blame.options[option] })}>
            {label}
          </Button>
        ))}
        {showSkip ? (
          <>
            <span aria-hidden="true" className="h-5 w-px bg-divider" />
            <Button variant="outline" size="sm" aria-pressed={blame.options.ignoreList} onClick={() => inspection.setBlameOptions({ ignoreList: !blame.options.ignoreList })}>
              {blame.options.ignoreList ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) text-accent-role" /> : null}
              Skip commits in the ignore list
            </Button>
          </>
        ) : null}
        {result === null ? null : <span className="num ml-auto text-muted-text">{linesText(result.lines)}</span>}
      </div>
      {history === undefined ? null : <HiddenListNotes view={history} bindButton={toLine} />}
      <Body blame={blame} inspection={inspection} headingId={headingId} now={now} onSelectCommit={onSelectCommit} cancel={cancel} focusLost={focusLost} />
      <TextTooltip text={LEGEND}>
        <div role="group" aria-label="Commit age, older to newer" aria-description={LEGEND} className="flex shrink-0 items-center gap-2 border-t border-divider px-2" style={{ minHeight: 28 }}>
          <span className="text-muted-text">Older</span>
          <span aria-hidden="true" className="flex">
            {[1, 2, 3, 4, 5, 6, 7].map((age) => (
              <span key={age} data-age={age} className="age-bar block h-3 w-4" style={{ background: `var(--age-${age})` }} />
            ))}
          </span>
          <span className="text-muted-text">Newer</span>
        </div>
      </TextTooltip>
    </section>
  );
}

type BodyProps = { blame: BlameState; inspection: Inspection; headingId: string; now: () => number; onSelectCommit(oid: string): void; cancel: RefObject<HTMLButtonElement | null>; focusLost(): boolean };

function Body({ blame, inspection, headingId, now, onSelectCommit, cancel, focusLost }: BodyProps) {
  const [output, setOutput] = useState(false);
  const run = blame.run;
  if (run.state === "running")
    return (
      <div className="flex min-h-0 flex-1 flex-col items-start gap-2 p-2">
        <p role="status">{run.blamed !== undefined && run.total !== undefined ? `Blaming… ${count.format(run.blamed)} of ${linesText(run.total)}` : "Blaming…"}</p>
        <Button ref={cancel} variant="outline" size="sm" onClick={() => inspection.cancelBlame()}>
          Cancel
        </Button>
      </div>
    );
  if (run.state === "stopped") return <p className="min-h-0 flex-1 p-2">{STOPPED}</p>;
  if (run.state === "refused") return <p className="min-h-0 flex-1 p-2">{REFUSAL[run.reason](run.path)}</p>;
  if (run.state === "failed")
    return (
      <div className="flex min-h-0 flex-1 flex-col items-start gap-2 overflow-auto p-2">
        <p>{run.remedy?.text ?? (run.code === null ? unknownFormText("Blame") : `Blame did not complete: ${run.code}.`)}</p>
        {run.code === "GIT_FAILED" && run.outputTail !== undefined ? (
          <>
            <Button variant="outline" size="sm" aria-expanded={output} onClick={() => setOutput((v) => !v)}>
              Show output
            </Button>
            {output ? <OutputTail text={run.outputTail} /> : null}
          </>
        ) : null}
      </div>
    );
  return <Lines result={run.result} line={blame.line} inspection={inspection} headingId={headingId} now={now} onSelectCommit={onSelectCommit} focusLost={focusLost} />;
}

type LinesProps = { result: Blame; line: number; inspection: Inspection; headingId: string; now: () => number; onSelectCommit(oid: string): void; focusLost(): boolean };

/** The line list: one Tab stop with roving focus (plan.md D15 "Blame keys"). TanStack Virtual renders only the rows near the view (spec FR-068). */
function Lines({ result, line, inspection, headingId, now, onSelectCommit, focusLost }: LinesProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<number, HTMLElement>());
  const focusWanted = useRef(false);
  const facts = useMemo(() => commitFacts(result, now()), [result]);
  const text = useMemo(() => contentText(result.content).split("\n"), [result]);
  const virtual = result.lines > VIRTUAL_MIN;
  const height = useTextRow(ROW_HEIGHT);
  const columns = `4px ${FACTS_WIDTH} max(16px, 1.2em) max(40px, calc(${String(result.lines).length}ch + 8px)) minmax(0, 1fr)`;
  const virtualizer = useVirtualizer({
    count: result.lines,
    enabled: virtual,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    overscan: 8,
    // The selected row stays mounted (plan.md D15 "Text selection").
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      return line < 1 || line > result.lines || shown.includes(line - 1) ? shown : [...shown, line - 1].sort((a, b) => a - b);
    },
  });
  useRemeasure(virtualizer, height);

  // A new result (Blame before this commit, an option) shows its selected line. Focus stays in the list when it was there, and comes back when a state change removed it (plan.md D15 "Blame focus").
  useLayoutEffect(() => {
    if (virtual) virtualizer.scrollToIndex(line - 1, { align: "center" });
    else elements.current.get(line)?.scrollIntoView?.({ block: "center" });
    if (scroller.current?.contains(document.activeElement) || focusWanted.current || focusLost()) {
      const element = elements.current.get(line);
      focusWanted.current = element === undefined;
      element?.focus();
    }
  }, [result]);

  function select(next: number) {
    const to = Math.min(result.lines, Math.max(1, next));
    inspection.selectLine(to);
    const element = elements.current.get(to);
    if (element) element.focus();
    else {
      focusWanted.current = true;
      if (virtual) virtualizer.scrollToIndex(to - 1);
    }
  }
  useLayoutEffect(() => {
    if (!focusWanted.current) return;
    const element = elements.current.get(line);
    if (!element) return;
    focusWanted.current = false;
    element.focus();
  });
  const commitOf = (n: number) => {
    const group = groupAt(result, n);
    return group === undefined ? null : result.commits[group.commit]!.oid;
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      const oid = commitOf(line);
      if (oid !== null) onSelectCommit(oid);
      return;
    }
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / height));
    const to =
      event.key === "ArrowDown" ? line + 1
      : event.key === "ArrowUp" ? line - 1
      : event.key === "Home" ? 1
      : event.key === "End" ? result.lines
      : event.key === "PageDown" ? line + page
      : event.key === "PageUp" ? line - page
      : null;
    if (to === null) return;
    event.preventDefault();
    select(to);
  }

  const latest = useRef({ select, commitOf, onSelectCommit, line });
  latest.current = { select, commitOf, onSelectCommit, line };
  const [events] = useState<LineEvents>(() => ({
    ref: (n, element) => void (element ? elements.current.set(n, element) : elements.current.delete(n)),
    click: (n, row) => {
      // Plan.md D15 "Text selection": a text selection inside this row keeps the line, and the focus returns to the selected line.
      const selection = window.getSelection();
      if (selection !== null && !selection.isCollapsed && row.contains(selection.anchorNode) && row.contains(selection.focusNode)) {
        elements.current.get(latest.current.line)?.focus({ preventScroll: true });
        return;
      }
      latest.current.select(n);
      const oid = latest.current.commitOf(n);
      if (oid !== null) latest.current.onSelectCommit(oid);
    },
  }));
  const items = virtual ? virtualizer.getVirtualItems() : Array.from({ length: result.lines }, (_, index) => ({ index, start: index * height }));
  return (
    <div ref={scroller} role="listbox" aria-labelledby={headingId} className="relative min-h-0 flex-1 overflow-auto font-mono" onKeyDown={onKeyDown}>
      <div role="presentation" className="relative" style={{ height: virtual ? virtualizer.getTotalSize() : result.lines * height }}>
        {items.map((item) => {
          const n = item.index + 1;
          const group = groupAt(result, n)!;
          return <Line key={n} n={n} group={group} facts={facts[group.commit]!} content={text[item.index] ?? ""} selected={n === line} top={item.start} height={height} columns={columns} events={events} />;
        })}
      </div>
    </div>
  );
}

type LineEvents = { ref(n: number, element: HTMLElement | null): void; click(n: number, row: HTMLElement): void };
type LineProps = { n: number; group: Blame["groups"][number]; facts: CommitFacts; content: string; selected: boolean; top: number; height: number; columns: string; events: LineEvents };

// The short ID uses the code font. The author and the date use the UI font. The default sizes of both densities give 236 px at 100%. The other columns keep 40% of a narrow pane.
const FACTS_WIDTH = "max(236px, min(60%, calc((14 * var(--font-ui) + 10 * var(--font-code)) * var(--text-scale) - 76px)))";

const Line = memo(function Line({ n, group, facts, content, selected, top, height, columns, events }: LineProps) {
  const first = n === group.finalStart;
  // Plan.md D15: the shallow text goes on the second line of the run, or into the tooltip of a run of one line.
  const shallowLine = facts.shallow && n === group.finalStart + 1;
  const tip = first ? (facts.shallow && group.count === 1 ? [...facts.tip, SHALLOW] : facts.tip) : null;
  const mark = group.ignored ? "?" : group.unblamable ? "*" : null;
  const markTip = mark === "?" ? IGNORED : mark === "*" ? UNBLAMABLE : null;
  // The tooltip facts follow the line text, so a keyboard user hears them. The option name holds the author.
  const description = [content, ...(first && facts.title !== "" ? [boundTitle(facts.title)] : []), ...(first ? facts.tip.slice(1) : []), ...(first && facts.shallow ? [SHALLOW] : []), ...(markTip === null ? [] : [markTip])].join("\n");
  const gutter = (
    <span aria-hidden="true" data-slot="blame-gutter" className="flex min-w-0 gap-2 truncate px-2 font-sans">
      {first ? (
        <>
          <span className="font-mono">{facts.short}</span>
          <span className="min-w-0 truncate">{facts.author}</span>
          <span className="ml-auto shrink-0 text-muted-text">{facts.date}</span>
        </>
      ) : shallowLine ? (
        <span className="truncate text-muted-text">{SHALLOW}</span>
      ) : null}
    </span>
  );
  const markCell = (
    <span aria-hidden="true" data-slot="blame-mark" className="text-center">
      {mark}
    </span>
  );
  const style: CSSProperties = { position: "absolute", top: 0, left: 0, right: 0, height, minHeight: height, transform: `translateY(${top}px)`, gridTemplateColumns: columns };
  return (
    <div
      ref={(element) => events.ref(n, element)}
      role="option"
      data-line={n}
      tabIndex={selected ? 0 : -1}
      aria-selected={selected}
      aria-label={`Line ${n}, ${facts.short}, ${facts.author}, ${facts.date}${group.ignored ? ", ignored" : group.unblamable ? ", unblamable" : ""}`}
      aria-description={description}
      className={`list-row grid items-center ${first ? "border-t border-divider" : ""}`}
      style={style}
      onClick={(event: MouseEvent<HTMLDivElement>) => (event.preventDefault(), events.click(n, event.currentTarget))}
    >
      <span aria-hidden="true" data-slot="age-bar" data-age={facts.age} className="age-bar h-full" style={{ background: `var(--age-${facts.age})` }} />
      {tip === null ? (
        gutter
      ) : (
        <Tooltip>
          <TooltipTrigger render={gutter} />
          <TooltipContent className="flex-col items-start">
            {/* 001 plan.md "Long text": one line with an end ellipsis. The option description holds the full title. */}
            {facts.title === "" ? null : <span className="max-w-full truncate">{facts.title}</span>}
            {tip.map((text, i) => (
              <span key={i}>{text}</span>
            ))}
          </TooltipContent>
        </Tooltip>
      )}
      {markTip === null ? markCell : <TextTooltip text={markTip}>{markCell}</TextTooltip>}
      <span aria-hidden="true" className={`num pr-2 ${selected ? "text-text" : "text-muted-text"}`}>
        {n}
      </span>
      <span aria-hidden="true" className="min-w-0 truncate whitespace-pre select-text">
        {content}
      </span>
    </div>
  );
});
