// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId, useState } from "react";
import { ChangedFilesList, ChangesDiff, useCommitChanges, type CommitChangesModel, type CommitChangesProps, type HistoryPanes, type ViewSource } from "../history/CommitChanges";
import { relativeDate } from "../blame/blame-time";
import { CommitLink, DETAILS_WIDTH, isoText, LOCAL_DATE, shortId } from "../history/CommitDetails";
import type { Profile } from "../layout/profiles";
import type { Inspection } from "../state/history-view";
import type { StashEntry, StashViews } from "./StashesGroup";
import { DETAILS, DROP } from "./texts";

// Feature 015 spec FR-008 to FR-010, plan.md D5 (U-3 option A), data-model §3 and §10, mockup boards 02 and 03: the details dock of the selected entry.

export type StashPart = keyof StashViews;

export type StashDetailsProps = {
  entry: StashEntry;
  views: StashViews;
  /** Data-model §10: one inspection per stash view. */
  inspections: Record<StashPart, Inspection>;
  profile: Profile;
  panes: HistoryPanes;
  onPanes(next: Partial<HistoryPanes>): void;
  onTrust(): Promise<boolean>;
  onBlame: CommitChangesProps["onBlame"];
  /** Feature 013 spec FR-062: the row menu of a stash part. Its `stash` flag makes Rename and Stop tracking read-only. */
  tools?: CommitChangesProps["tools"];
  /** Parent 1 is a 005 commit link: it selects the commit in History. */
  onCommit(oid: string): void;
  /** As `CommitChangesProps.shown`. */
  shown?: boolean;
};

const CAPTIONS = [DETAILS.parent1, DETAILS.parent2, DETAILS.parent3];
const NO_SUBSCRIBE = () => () => undefined;
/** Plan.md D5: a stash part reads through a constant view ID. Null sends no read. */
const constant = (viewId: string | null, shown: boolean): ViewSource => ({ subscribe: NO_SUBSCRIBE, readView: () => viewId, viewFailed: () => !shown });
/** A loaded listing without files. A shallow base gives no count, so it is not empty. */
const empty = (model: CommitChangesModel) => model.result !== null && model.result.base.kind !== "shallow" && model.result.files.length === 0;

function EmptyPart({ heading, text }: { heading: string; text: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex shrink-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <h3 id={id} className="min-w-0 flex-1 truncate font-semibold">
          {heading}
          <span className="num font-normal text-muted-text"> 0</span>
        </h3>
      </div>
      <p className="px-2 py-1 text-muted-text">{text}</p>
    </section>
  );
}

export function StashDetails({ entry, views, inspections, profile, panes, onPanes, onTrust, onBlame, onCommit, tools, shown = true }: StashDetailsProps) {
  const titleId = useId();
  // Data-model §3: only an entry with 2 or more parents has parts. Parent 3 is optional.
  const stashLike = entry.parents.length >= 2;
  const untracked = stashLike ? (entry.parents[2] ?? null) : null;
  const working = useCommitChanges(inspections.working, constant(stashLike ? views.working : null, shown), entry.oid);
  const staged = useCommitChanges(inspections.staged, constant(stashLike ? views.staged : null, shown), entry.parents[1] ?? "");
  const added = useCommitChanges(inspections.untracked, constant(untracked === null ? null : views.untracked, shown), untracked ?? "");
  const models = { working, staged, untracked: added };
  // The shared diff shows the selection of the list whose tree got the focus last.
  // Boards 02 and 03 start on the working list. An empty working list starts on the next list with files in board order: staged, then untracked.
  const [picked, setPicked] = useState<StashPart | null>(null);
  const active: StashPart = picked ?? (!empty(working) ? "working" : !empty(staged) ? "staged" : untracked !== null && !empty(added) ? "untracked" : "working");
  const constrained = profile === "constrained";

  const list = (part: StashPart, heading: string) => (
    // A section shrinks below its content, so its tree scrolls by itself.
    <div key={part} className="flex min-h-0 shrink flex-col [&>section]:min-h-0 [&>section]:shrink" onFocusCapture={(event) => (event.target as Element).closest('[role="tree"]') !== null && setPicked(part)}>
      <ChangedFilesList model={part === active ? models[part] : { ...models[part], file: null }} heading={heading} profile={profile} onTrust={onTrust} panes={panes} onPanes={onPanes} controls={false} section={part === active} tools={tools} />
    </div>
  );
  const stagedEmpty = empty(staged);

  return (
    <section aria-labelledby={titleId} data-slot="stash-details" className={`flex h-full min-h-0 ${constrained ? "flex-col" : ""}`}>
      <div data-section="commitDetails" tabIndex={-1} className={`flex min-h-0 shrink-0 flex-col gap-1 overflow-auto p-3 select-text ${constrained ? "max-h-[30%] border-b border-divider" : ""}`} style={constrained ? undefined : { width: DETAILS_WIDTH }}>
        <h2 id={titleId} className="break-words font-semibold">
          {entry.message}
        </h2>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
          <dt className="text-muted-text">{DETAILS.entry}</dt>
          <dd className="font-mono">{entry.selector}</dd>
          <dt className="text-muted-text">{DROP.id}</dt>
          <dd className="min-w-0 font-mono break-all">{entry.oid}</dd>
          <dt className="text-muted-text">{DETAILS.author}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">
            {entry.author.name} &lt;{entry.author.email}&gt;
          </dd>
          <dt className="text-muted-text">{DETAILS.dateLabel}</dt>
          <dd className="num">
            <time dateTime={isoText(entry.time)}>{DETAILS.date(LOCAL_DATE.format(entry.time * 1000), relativeDate(entry.time, Date.now()))}</time>
          </dd>
          <dt className="text-muted-text">{DETAILS.parents}</dt>
          <dd>
            <ol className="flex flex-col items-start gap-1">
              {entry.parents.map((parent, index) => (
                <li key={index} className="flex flex-wrap items-center gap-x-2">
                  {index === 0 ? (
                    <CommitLink oid={parent} onSelect={onCommit} />
                  ) : (
                    <span className="font-mono">{shortId(parent)}</span>
                  )}
                  {stashLike && index < CAPTIONS.length ? <span className="text-muted-text">{CAPTIONS[index]}</span> : null}
                </li>
              ))}
            </ol>
          </dd>
        </dl>
      </div>
      {!stashLike ? (
        <p className="min-w-0 flex-1 p-3">{DETAILS.notStashLike}</p>
      ) : (
        <>
          <div className={`flex min-h-0 shrink-0 flex-col ${constrained ? "max-h-[50%] border-b border-divider" : "border-x border-divider"}`} style={constrained ? undefined : { width: panes.width }}>
            {stagedEmpty ? <EmptyPart heading={DETAILS.staged} text={DETAILS.noStaged} /> : list("staged", DETAILS.staged)}
            {list("working", DETAILS.working)}
            {untracked === null ? <EmptyPart heading={DETAILS.untracked} text={DETAILS.noUntracked} /> : list("untracked", DETAILS.untracked)}
          </div>
          <ChangesDiff model={models[active]} onBlame={onBlame} />
        </>
      )}
    </section>
  );
}
