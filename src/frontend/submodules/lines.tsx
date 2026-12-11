// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useState } from "react";
import { CopyButton } from "../app/RepositoryStates";
import type { BridgeResponse } from "../bridge";
import { refusalText as codedText } from "../branches/texts";
import { Button } from "../components/ui/button";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { manageRefusalText, S, syncChangeText, type ManageRefusal } from "./texts";

// Feature 025 plan.md "UI states" and boards M2, M5, M6: the result and refusal lines of the Submodules group.

export type StepLine = { name: string; state: string; command: string | null };
/** One 025 line. `path` puts the line under the row of that path. Null, or a path with no row, puts it above the rows. */
export type ManageLine = { key: string; path: string | null; text: string; refusal?: boolean; details?: readonly string[]; steps?: readonly StepLine[]; output?: string };

const TRUST_CODES: ReadonlySet<string> = new Set(["TRUST_REQUIRED", "TRUST_CHANGED"]);
const resultOf = (response: BridgeResponse) => (isObject(response.result) ? response.result : {});

/** The visible text of a review or run that gave no plan. `row` is the row that the action names. */
export function refusalLine(response: BridgeResponse, row: { path: string; name: string | null } | null): string {
  if (response.code !== undefined && TRUST_CODES.has(response.code)) return INTEGRATE.trust;
  const r = resultOf(response);
  const text = response.code === "UNSUPPORTED_SUBMODULE" && typeof r.reason === "string" ? manageRefusalText(r as ManageRefusal, row) : null;
  return text ?? codedText(response, "");
}

type AddParts = { storedRepository: boolean; folder: boolean; modulesSection: boolean; indexEntry: boolean; settingsSection: boolean };

/** Contract Δ5 `SubmoduleAddRun`: the line after an add. `storedRepository` is the plan folder. */
export function addOutcome(path: string, storedRepository: string, response: BridgeResponse): ManageLine {
  const r = resultOf(response);
  const key = `add:${path}`;
  const output = typeof r.outputTail === "string" ? r.outputTail : undefined;
  if (r.action !== "submodule-add" || !isObject(r.parts)) return { key, path: null, text: codedText(response, ""), output };
  if (r.added === true) return { key, path, text: S.added(path) };
  const parts = r.parts as AddParts;
  const found = [
    parts.storedRepository ? S.partStored(storedRepository) : null,
    parts.folder ? S.partFolder(path) : null,
    parts.modulesSection ? S.partSection : null,
    parts.indexEntry ? S.partIndex : null,
    parts.settingsSection ? S.partSettings : null,
  ].filter((part) => part !== null);
  // `addCancelled` says that Git changed parts, so it needs a found part.
  const head = response.state === "canceled" && found.length > 0 ? S.addCancelled : typeof r.exitCode === "number" ? S.addFailed(path, r.exitCode) : codedText(response, "");
  return { key, path: null, text: head, details: found.length === 0 ? undefined : [S.partsFound(found)], output };
}

/** Contract Δ5 `SubmoduleRemoveRun`: Done when each step is done, else the step states and the commands of the open steps. */
export function removeOutcome(path: string, response: BridgeResponse): ManageLine {
  const r = resultOf(response);
  const key = `remove:${path}`;
  const output = typeof r.outputTail === "string" ? r.outputTail : undefined;
  if (r.action !== "submodule-remove" || !Array.isArray(r.steps)) return { key, path, text: codedText(response, ""), output };
  const steps = r.steps as { step: number; state: "done" | "not-done" | "unknown"; command?: string | null; outputTail?: string }[];
  if (steps.every((s) => s.state === "done") && r.stale !== true) return { key, path: null, text: S.removed(path) };
  return {
    key,
    path,
    text: S.removeIncomplete,
    steps: steps.map((s) => ({ name: S.stepNames[s.step] ?? String(s.step), state: S.stepStates[s.state], command: s.state === "done" ? null : (s.command ?? null) })),
    output: output ?? steps.find((s) => s.outputTail !== undefined)?.outputTail,
  };
}

/** Contract Δ5 `SubmoduleSyncRun`: the count line, then one line per changed value. */
export function syncOutcome(response: BridgeResponse): ManageLine {
  const r = resultOf(response);
  const output = typeof r.outputTail === "string" ? r.outputTail : undefined;
  if (r.action !== "submodule-sync" || !Array.isArray(r.changes)) return { key: "sync", path: null, text: codedText(response, ""), output };
  const changes = r.changes as Parameters<typeof syncChangeText>[0][];
  return { key: "sync", path: null, text: changes.length === 0 ? S.syncedNone : S.synced(changes.length), details: changes.map(syncChangeText) };
}

/** One 025 line. The accessible name holds the path (plan.md "UI states", refusal lines). */
export function ManageLineView({ line }: { line: ManageLine }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-slot={line.refusal ? "manage-refusal" : "manage-line"} role="group" aria-label={line.path === null ? line.text : `${line.path}: ${line.text}`} className="flex flex-col gap-1 px-2 py-1">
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
                    <CopyButton text={step.command}>Copy command</CopyButton>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {line.output === undefined ? null : (
        <div>
          <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
            Show output
          </Button>
        </div>
      )}
      {line.output === undefined || !open ? null : <pre className="font-mono whitespace-pre-wrap select-text">{line.output}</pre>}
    </div>
  );
}
