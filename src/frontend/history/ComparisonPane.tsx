// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowDataTransferHorizontalIcon, Cancel01Icon, Copy01Icon, GitCompareIcon, ListIcon, ListTreeIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useCopy } from "../app/RepositoryStates";
import { useSubmoduleChange, type SubmoduleReader } from "../changes/SubmodulePreview";
import { ActionMenu } from "../components/action-menu";
import { IconButton } from "../components/icon-button";
import { TextTooltip } from "../components/text-tooltip";
import { Button } from "../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { TEXTS } from "../integrate/texts";
import { FILE_LANE, type Profile } from "../layout/profiles";
import { Splitter } from "../layout/Splitter";
import type { CompareRequest, HistoryView, Inspection } from "../state/history-view";
import { textOf } from "../state/history-view";
import { shortRef } from "../refs/ReferencesSidebar";
import { READS_TRUST_TEXT } from "../trust/TrustChip";
import { CommitDiff, commitRows, failureText, FileTree, Note, treeOrder, type ChangeRow, type HistoryPanes } from "./CommitChanges";
import { shortId } from "./CommitDetails";
import { APPROVED } from "./history-revert-text";

// Feature 016 spec FR-033 to FR-038, FR-036a. Plan.md D6 and D9 (CMP_* texts). Mockup board M7. Contract Δ3, Δ5.

const CMP_PANE = "Comparison";
const CMP_HEADER = (l: string, ls: string, r: string, rs: string) => `Comparing ${shortId(l)} ${ls} with ${shortId(r)} ${rs}`;
const CMP_HEADER_WT = (id: string, subject: string) => `Comparing ${shortId(id)} ${subject} with the working tree`;
const CMP_SWAP = "Swap sides";
const CMP_CLOSE = "Close comparison";
const CMP_UNTRACKED = "Untracked files are not shown.";
const CMP_SAME = "Both sides are the same commit.";
const CMP_READING = "Reading the comparison…";
const CMP_CANCELED = "The read stopped. Use Refresh to read the comparison again.";
const CMP_EMPTY = "The two sides have no changed file.";
const CMP_OUTPUT_LIMIT = "Git lists more than Arbareto reads for this comparison. Use Git in a terminal.";
const CMP_GONE = (branch: string) => `${branch} no longer exists here. Select Close comparison.`;
const count = new Intl.NumberFormat("en-US");
const CMP_LIMIT = (n: number) => `This comparison holds more changed files than Arbareto shows. Arbareto shows the first ${count.format(n)}.`;
const EMPTY: ReadonlySet<string> = new Set();
// Feature 005 plan.md D15 "Commit view row menu" width.
const ROW_MENU_WIDTH = 300;

export type ComparisonPaneProps = {
  inspection: Inspection;
  /** The History view. Its view ID scopes the comparison listing, and a new view ID (Refresh) reads again. */
  view: Pick<HistoryView, "subscribe" | "getState">;
  request: CompareRequest;
  /** The `snapshotId` of the status. Spec FR-035: a working-tree comparison reads again on each status change. */
  statusKey: string | null;
  profile: Profile;
  panes: HistoryPanes;
  onPanes(next: Partial<HistoryPanes>): void;
  /** Feature 005 plan.md D19: the preview reads of a submodule row. */
  submodules?: SubmoduleReader;
  /** Trust… of a read that needs trust. It resolves true after an approval. */
  onTrust(): Promise<boolean>;
  onSwap(): void;
  onClose(): void;
};

/** Spec FR-033: the comparison in the History details pane, in place of the commit details. It is read-only (spec FR-036). */
export function ComparisonPane({ inspection, view, request, statusKey, profile, panes, onPanes, submodules, onTrust, onSwap, onClose }: ComparisonPaneProps) {
  const readViewId = () => view.getState().view?.viewId ?? null;
  const viewId = useSyncExternalStore(view.subscribe, readViewId, readViewId);
  const state = useSyncExternalStore(inspection.subscribe, inspection.getState, inspection.getState);
  const workingTree = request.right.kind === "working-tree";
  const status = workingTree ? statusKey : null;
  const [attempt, setAttempt] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  // Plan.md D9 CMP_CANCELED: after Cancel, only Refresh (a new view ID) reads again. A status change alone does not.
  const reads = useRef<{ viewId: string | null; request: CompareRequest; attempt: number } | null>(null);
  useEffect(() => {
    if (viewId === null) return;
    const last = reads.current;
    reads.current = { viewId, request, attempt };
    const statusOnly = last !== null && last.viewId === viewId && last.request === request && last.attempt === attempt;
    if (statusOnly && inspection.getState().compare?.state === "canceled") return;
    void inspection.readCompare(viewId, request);
  }, [inspection, viewId, request, status, attempt]);
  useEffect(() => () => inspection.closeCompare(), [inspection]);

  const read = state.compare !== null && state.compare.request === request && state.compare.viewId === viewId ? state.compare : null;
  const result = read?.state === "loaded" ? read.result : read?.state === "loading" ? (read.previous ?? null) : null;
  const sorted = useMemo(() => (result === null ? [] : treeOrder(result.entries)), [result]);
  const file = state.file !== null && result !== null && state.file.changesId === result.changesId ? state.file : null;
  const selected = file === null ? null : (sorted.find((e) => e.fileId === file.fileId) ?? null);
  // 016 T041: a status re-read selects the entry with the same path bytes again. The path belongs to one view ID and one request.
  const shownPath = useRef<{ viewId: string; request: CompareRequest; pathBytes: string } | null>(null);
  useEffect(() => {
    if (selected !== null && read !== null) shownPath.current = { viewId: read.viewId, request: read.request, pathBytes: selected.pathBytes };
  }, [selected]);
  // Feature 005 spec FR-007: else the first file in tree order shows its diff.
  useEffect(() => {
    if (read === null || result === null || file !== null) return;
    const last = shownPath.current;
    const same = last !== null && last.viewId === read.viewId && last.request === read.request ? sorted.find((e) => e.pathBytes === last.pathBytes) : undefined;
    void inspection.selectFile((same ?? sorted[0])?.fileId ?? null);
  }, [result]);
  // Research.md R7 C2 rule 5 and `compare-changes.ts` lines 77 to 89: the retained comparison names the right commit, or the left commit for the working tree.
  const source = selected?.kind === "submodule" && read !== null && result !== null ? { kind: "commit" as const, viewId: read.viewId, oid: "oid" in result.right ? result.right.oid : result.left.oid, parent: 0, record: selected.fileId } : null;
  const change = useSubmoduleChange(submodules, source, null);

  // Contract Δ3: only `branch-missing` of a branch side gives CMP_GONE. Other causes keep the 005 code form.
  const gone = read?.state === "failed" && read.unknown?.cause === "branch-missing" ? read.request[read.unknown.side] : null;
  const header = result === null ? CMP_PANE : "oid" in result.right ? CMP_HEADER(result.left.oid, result.left.subject, result.right.oid, result.right.subject) : CMP_HEADER_WT(result.left.oid, result.left.subject);
  const headingId = useId();
  const listed = result !== null && result.state === "listed" && result.entries.length > 0;

  const notes =
    // Without a history view no read can start. The History list shows the reason, so the pane claims no read.
    viewId === null ? null : read === null || read.state === "loading" ? (
      <p role="status" className="flex shrink-0 items-center gap-2 p-2 text-muted-text">
        {CMP_READING}
        <Button
          variant="outline"
          size="sm"
          style={{ height: 24 }}
          onClick={() => {
            // Cancel unmounts with the read, so the focus goes to Close comparison first.
            closeRef.current?.focus();
            inspection.cancelCompare();
          }}
        >
          Cancel
        </Button>
      </p>
    ) : read.state === "canceled" ? (
      <p className="shrink-0 p-2">{CMP_CANCELED}</p>
    ) : read.state === "conflicted" ? (
      <p className="shrink-0 p-2">{TEXTS.conflicted(read.unmerged)}</p>
    ) : read.state === "failed" ? (
      read.trust ? (
        <div className="flex shrink-0 flex-col items-start gap-2 p-2">
          <p>{READS_TRUST_TEXT}</p>
          <Button variant="outline" size="sm" onClick={async () => (await onTrust()) && setAttempt((n) => n + 1)}>
            Trust…
          </Button>
        </div>
      ) : (
        <p className="shrink-0 p-2">{gone?.kind === "branch" ? CMP_GONE(shortRef(gone.ref)) : (read.remedy?.text ?? (read.code === "OUTPUT_LIMIT" ? CMP_OUTPUT_LIMIT : failureText("The changed files", read.code)))}</p>
      )
    ) : result!.state === "same-commit" ? (
      <p className="shrink-0 p-2">{CMP_SAME}</p>
    ) : (
      <>
        {workingTree ? <Note>{CMP_UNTRACKED}</Note> : null}
        {result!.completeness.state === "limited" ? <Note warning>{CMP_LIMIT(result!.completeness.shown)}</Note> : null}
        {result!.entries.length === 0 ? <p className="shrink-0 px-2 text-muted-text">{CMP_EMPTY}</p> : null}
      </>
    );

  const selectEntry = (fileId: number) => {
    // A pick during a status re-read clears the file. The new listing selects its path (016 T041). The schema gives `entries[i].fileId === i`.
    if (read?.state === "loading" && read.previous !== undefined) shownPath.current = { viewId: read.viewId, request: read.request, pathBytes: read.previous.entries[fileId]!.pathBytes };
    void inspection.selectFile(fileId);
  };
  const list = listed ? <ComparisonList entries={sorted} total={result.entries.length} selectedId={file?.fileId ?? null} profile={profile} panes={panes} onPanes={onPanes} onSelect={selectEntry} /> : null;
  const kept = file?.state === "loading" ? file.previous : undefined;
  const diff = listed ? <CommitDiff entry={selected} file={kept ?? file} reading={kept !== undefined} change={change} submodules={submodules} /> : null;
  const body =
    profile === "constrained" ? (
      <div className="flex min-h-0 flex-1 flex-col">
        {notes}
        {list}
        {diff}
      </div>
    ) : (
      <>
        {notes}
        {listed ? (
          <div className="flex min-h-0 flex-1">
            {list}
            <Splitter label="Resize changed files" orientation="vertical" value={panes.width} min={FILE_LANE.min} max={FILE_LANE.max} onChange={(next) => onPanes({ width: next })} />
            {diff}
          </div>
        ) : null}
      </>
    );

  return (
    <section aria-labelledby={headingId} data-slot="comparison-pane" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <HugeiconsIcon icon={GitCompareIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
        <TextTooltip text={header}>
          <h2 id={headingId} className="min-w-0 flex-1 truncate font-semibold select-text">
            {header}
          </h2>
        </TextTooltip>
        {request.left.kind === "commit" && request.right.kind === "commit" ? (
          <Button variant="outline" size="sm" style={{ height: 24 }} onClick={onSwap}>
            <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
            {CMP_SWAP}
          </Button>
        ) : null}
        <Button ref={closeRef} variant="outline" size="sm" style={{ height: 24 }} onClick={onClose}>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
          {CMP_CLOSE}
        </Button>
      </div>
      {profile === "constrained" ? (
        // Spec FR-036a: the constrained profile shows the comparison in the 005 "Changes" tab, with no File tree tab.
        <Tabs defaultValue="changes" className="min-h-0 flex-1 gap-0">
          <TabsList variant="line" className="shrink-0 px-2">
            <TabsTrigger value="changes">Changes</TabsTrigger>
          </TabsList>
          <TabsContent value="changes" className="flex min-h-0 flex-col">
            {body}
          </TabsContent>
        </Tabs>
      ) : (
        body
      )}
    </section>
  );
}

type Entry = ReturnType<typeof treeOrder>[number];

/** The 005 Changed files region of a comparison: tree order, statuses, and the row menu with Copy path only (board M7). It has no 012 marks and no file action. */
function ComparisonList({ entries, total, selectedId, profile, panes, onPanes, onSelect }: { entries: readonly Entry[]; total: number; selectedId: number | null; profile: Profile; panes: HistoryPanes; onPanes(next: Partial<HistoryPanes>): void; onSelect(fileId: number): void }) {
  const { width, layout } = panes;
  // A read that shows CMP_READING unmounts the component. A status re-read keeps it and its collapsed folders (016 T041).
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(EMPTY);
  const rows = useMemo(() => commitRows(entries, layout, collapsed), [entries, layout, collapsed]);
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement; byKey: boolean } | null>(null);
  const copy = useCopy();
  const headingId = useId();
  const heading = `Changed files (${count.format(total)})`;
  const toggle = (key: string, open?: boolean) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (open ?? next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const menuRow: ChangeRow | null = menu === null ? null : (rows.find((r) => r.key === menu.key) ?? null);
  const menuPath = menuRow === null ? "" : menuRow.kind === "folder" ? menuRow.path : textOf(menuRow.entry.pathBytes);
  return (
    <section
      aria-labelledby={headingId}
      data-slot="changed-files"
      data-section="changedFiles"
      tabIndex={-1}
      className={`flex min-h-0 flex-col ${profile === "constrained" ? "max-h-[50%] shrink-0 border-b border-divider" : "shrink-0"}`}
      style={profile === "constrained" ? undefined : { width }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <h3 id={headingId} className="min-w-0 flex-1 truncate font-semibold">
          {heading}
        </h3>
        <IconButton icon={ListTreeIcon} label="Tree layout" aria-pressed={layout === "tree"} onClick={() => onPanes({ layout: "tree" })} />
        <IconButton icon={ListIcon} label="Flat layout" aria-pressed={layout === "flat"} onClick={() => onPanes({ layout: "flat" })} />
      </div>
      <FileTree label={heading} rows={rows} selectedId={selectedId} onSelect={(entry) => onSelect(entry.fileId)} onToggle={toggle} onRowMenu={(row, anchor, byKey) => setMenu({ key: row.key, anchor, byKey })} />
      {menu === null || menuRow === null ? null : (
        <ActionMenu
          label={menuPath}
          groups={[[{ label: APPROVED.copyPath, icon: Copy01Icon, onSelect: () => (setMenu(null), copy(menuPath)) }]]}
          open
          anchor={menu.anchor}
          byKey={menu.byKey}
          onOpenChange={(open) => !open && setMenu(null)}
          finalFocus={() => menu.anchor}
          width={ROW_MENU_WIDTH}
        />
      )}
    </section>
  );
}
