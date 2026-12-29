// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId, useLayoutEffect, useRef, useState } from "react";
import { CopyButton } from "../app/RepositoryStates";
import type { BridgeResponse } from "../bridge";
import { refusalText } from "../branches/texts";
import { deleteRunText } from "../changes/file-actions";
import { RunningTooltip } from "../components/running-tooltip";
import { Button } from "../components/ui/button";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { manageRefusalText, S, syncChangeText, type ManageRefusal } from "./texts";

// Feature 025 plan.md "UI states" and boards M2, M5, M6: the result and refusal lines of the Submodules group.

export type StepLine = { name: string; state: string; command: string | null };
/** One 025 line. `path` puts the line under the row of that path. Null, or a path with no row, puts it above the rows. */
export type ManageLine = { key: string; path: string | null; text: string; refusal?: boolean; details?: readonly string[]; steps?: readonly StepLine[]; output?: string; leftovers?: LeftoversTarget; action?: LineAction };
/** The review token of the failed add that left folders, and its path (plan.md D7). */
export type LeftoversTarget = { token: string; path: string };
/** The button of a line. A reason makes it unavailable. */
export type LineAction = { label: string; reason: string | null; onRun(): void };

const TRUST_CODES: ReadonlySet<string> = new Set(["TRUST_REQUIRED", "TRUST_CHANGED"]);
const resultOf = (response: BridgeResponse) => (isObject(response.result) ? response.result : {});

/** 025 FR-005: `STALE_SELECTION` of a submodule action names a changed submodule fact, not a changed file. */
function codedText(response: BridgeResponse): string {
  const text = refusalText(response, "");
  return text === INTEGRATE.staleFiles ? INTEGRATE.stale : text;
}

/** The visible text of a review or run that gave no plan. `row` is the row that the action names. */
export function refusalLine(response: BridgeResponse, row: { path: string; name: string | null } | null): string {
  if (response.code !== undefined && TRUST_CODES.has(response.code)) return INTEGRATE.trust;
  const r = resultOf(response);
  const text = response.code === "UNSUPPORTED_SUBMODULE" && typeof r.reason === "string" ? manageRefusalText(r as ManageRefusal, row) : null;
  return text ?? codedText(response);
}

type AddParts = { storedRepository: boolean; folder: boolean; modulesSection: boolean; indexEntry: boolean; settingsSection: boolean };

const partNames = (parts: Pick<AddParts, "modulesSection" | "indexEntry" | "settingsSection">) => [parts.modulesSection ? S.partSection : null, parts.indexEntry ? S.partIndex : null, parts.settingsSection ? S.partSettings : null].filter((part) => part !== null);

/** Contract Δ5 `SubmoduleAddRun`: the line after an add. `storedRepository` is the plan folder, and `token` the review token of the add. */
export function addOutcome(path: string, storedRepository: string, response: BridgeResponse, token?: string): ManageLine {
  const r = resultOf(response);
  const key = `add:${path}`;
  const output = typeof r.outputTail === "string" ? r.outputTail : undefined;
  if (r.action !== "submodule-add" || !isObject(r.parts)) return { key, path: null, text: codedText(response), output };
  if (r.added === true) return { key, path, text: S.added(path) };
  const parts = r.parts as AddParts;
  const found = [parts.storedRepository ? S.partStored(storedRepository) : null, parts.folder ? S.partFolder(path) : null, ...partNames(parts)].filter((part) => part !== null);
  // Contract Δ5 note 2026-12-11: only the cancel flag of the operation sets `canceled`. A killed Git can also carry an exit code.
  const head = response.state === "failed-with-effects" && r.canceled === true ? S.addCancelled : typeof r.exitCode === "number" ? S.addFailed(path, r.exitCode) : codedText(response);
  // Without an exit code no Git step ran, so a folder at the path is not from this add.
  const manual = r.leftovers !== true && r.exitCode !== undefined && (parts.storedRepository || parts.folder);
  return { key, path: null, text: head, details: found.length === 0 ? undefined : [S.partsFound(found), ...(manual ? [S.leftoversManual] : [])], output, ...(r.leftovers === true && token !== undefined ? { leftovers: { token, path } } : {}) };
}

/** A Remove leftovers review that gave no plan. The line keeps its button, except when no leftovers exist. */
export function leftoversRefusal(target: LeftoversTarget, response: BridgeResponse): ManageLine {
  const unreadable = response.code === "WORKBENCH_UNAVAILABLE" && resultOf(response).reason === "unreadable";
  const text = response.code === "STALE_SELECTION" ? S.leftoversChanged(target.path) : unreadable ? S.leftoversUnreadable(target.path) : refusalLine(response, null);
  return { key: `add:${target.path}`, path: null, text, refusal: true, ...(response.code === "UNKNOWN_TARGET" ? {} : { leftovers: target }) };
}

/** Contract Δ5 `SubmoduleLeftoversRun`: the folders that a fresh read still finds, the file outcomes (005 FR-028), and the parts that stay (spec FR-019). */
export function leftoversOutcome(target: LeftoversTarget, response: BridgeResponse, wsl: boolean): ManageLine {
  const r = resultOf(response);
  const base = { key: `add:${target.path}`, path: null };
  if (r.action !== "submodule-leftovers" || !Array.isArray(r.folders) || !Array.isArray(r.files) || !isObject(r.parts)) return { ...base, text: codedText(response), leftovers: target };
  const stay = partNames(r.parts as AddParts);
  const left = (r.folders as { kind: "folder" | "stored-repository"; path: string; removed: boolean }[]).filter((f) => !f.removed).map((f) => (f.kind === "folder" ? S.partFolder(f.path) : S.partStored(f.path)));
  const files = r.files as { outcome: string; count: number }[];
  const outcomes = deleteRunText(files, response.state === "canceled");
  // A partial delete leaves another state than the add, so no later review can accept it.
  if (left.length > 0) return { ...base, text: S.leftoversPartly, details: [...(files.length === 0 ? [] : [outcomes]), S.partsFound([...left, ...stay])], ...(response.state === "failed-with-effects" ? {} : { leftovers: target }) };
  // The WSL confirmation already says that the delete is permanent.
  const permanent = !wsl && files.some((f) => f.outcome === "deleted");
  return { ...base, text: permanent ? outcomes : S.leftoversDone, ...(stay.length === 0 ? {} : { details: [S.leftoversKept(stay)] }) };
}

/** Contract Δ5 `SubmoduleRemoveRun`: Done when each step is done, else the step states and the commands of the open steps. */
export function removeOutcome(path: string, response: BridgeResponse): ManageLine {
  const r = resultOf(response);
  const key = `remove:${path}`;
  const output = typeof r.outputTail === "string" ? r.outputTail : undefined;
  if (r.action !== "submodule-remove" || !Array.isArray(r.steps)) return { key, path, text: codedText(response), output };
  const steps = r.steps as { step: number; state: "done" | "not-done" | "unknown"; command?: string | null; outputTail?: string }[];
  if (steps.every((s) => s.state === "done") && r.stale !== true) return { key, path: null, text: S.removed(path) };
  const commands = steps.some((s) => s.state !== "done" && s.command != null);
  // Plan.md D4 "Exception": only the refusal before step 3 leaves step 3 alone open.
  const kept = r.stale === true && steps.every((s) => (s.step === 3 ? s.state === "not-done" : s.state === "done"));
  return {
    key,
    path,
    text: commands ? S.removeIncomplete : kept ? S.removeKeptSettings : S.removeNoCommand,
    steps: steps.map((s) => ({ name: S.stepNames[s.step] ?? String(s.step), state: S.stepStates[s.state], command: s.state === "done" ? null : (s.command ?? null) })),
    output: output ?? steps.find((s) => s.outputTail !== undefined)?.outputTail,
  };
}

/** Contract Δ5 `SubmoduleInitRun`: the line under the row. */
export function initOutcome(path: string, response: BridgeResponse): ManageLine {
  const r = resultOf(response);
  const output = typeof r.outputTail === "string" ? r.outputTail : undefined;
  const done = response.state === "succeeded" && r.action === "submodule-init";
  return { key: `init:${path}`, path, text: done ? S.initialized(path) : codedText(response), output };
}

/** Contract Δ5 `SubmoduleSyncRun`: the count line, then one line per changed value. */
export function syncOutcome(response: BridgeResponse): ManageLine {
  const r = resultOf(response);
  const output = typeof r.outputTail === "string" ? r.outputTail : undefined;
  if (r.action !== "submodule-sync" || !Array.isArray(r.changes)) return { key: "sync", path: null, text: codedText(response), output };
  const changes = r.changes as Parameters<typeof syncChangeText>[0][];
  return { key: "sync", path: null, text: changes.length === 0 ? S.syncedNone : S.synced(changes.length), details: changes.map(syncChangeText) };
}

/**
 * One 025 line. The accessible name holds the path (plan.md "UI states", refusal lines).
 * `row`: the line sits in a tree row. Its buttons are then no Tab stops, and the row menu holds them (arbareto-ux "one Tab stop per list").
 */
export function ManageLineView({ line, row }: { line: ManageLine; row?: { outputOpen: boolean; onToggleOutput(): void } }) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = row?.outputOpen ?? ownOpen;
  const tabIndex = row === undefined ? undefined : -1;
  const reasonId = useId();
  const group = useRef<HTMLDivElement>(null);
  const { action } = line;
  const hadAction = useRef(false);
  // A focused button that leaves with its line action gives the focus to the line.
  useLayoutEffect(() => {
    if (hadAction.current && action === undefined && document.activeElement === document.body) group.current?.focus();
    hadAction.current = action !== undefined;
  }, [action]);
  return (
    <div ref={group} tabIndex={row === undefined ? -1 : undefined} data-slot={line.refusal ? "manage-refusal" : "manage-line"} role="group" aria-label={line.path === null ? line.text : `${line.path}: ${line.text}`} className="flex flex-col gap-1 px-2 py-1">
      <p className="break-words">{line.text}</p>
      {line.details?.map((detail) => (
        <p key={detail} className="break-all">
          {detail}
        </p>
      ))}
      {line.steps === undefined ? null : (
        <ul className="flex flex-col gap-1">
          {line.steps.map((step) => (
            <li key={step.name} className="flex flex-col gap-1">
              <span>{`${step.name}: ${step.state}`}</span>
              {step.command === null ? null : (
                <>
                  <code className="block break-all select-text">{step.command}</code>
                  <div>
                    <CopyButton text={step.command} tabIndex={tabIndex}>
                      Copy command
                    </CopyButton>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {action === undefined ? null : (
        <div>
          <RunningTooltip reason={action.reason}>
            <Button type="button" variant="outline" size="sm" tabIndex={tabIndex} disabled={action.reason !== null} focusableWhenDisabled aria-describedby={action.reason === null ? undefined : reasonId} onClick={() => action.reason === null && action.onRun()}>
              {action.label}
            </Button>
          </RunningTooltip>
          {action.reason === null ? null : (
            <span id={reasonId} className="sr-only">
              {action.reason}
            </span>
          )}
        </div>
      )}
      {line.output === undefined ? null : (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            tabIndex={tabIndex}
            aria-expanded={open}
            onClick={(event) => {
              event.stopPropagation();
              if (row === undefined) setOwnOpen((x) => !x);
              else row.onToggleOutput();
            }}
          >
            Show output
          </Button>
        </div>
      )}
      {line.output === undefined || !open ? null : <pre className="font-mono whitespace-pre-wrap select-text">{line.output}</pre>}
    </div>
  );
}
