// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { FolderAddIcon } from "@hugeicons/core-free-icons";
import { useEffect, useId, useRef, useState } from "react";
import { DockedPanel } from "../components/docked-panel";
import { RUNNING_REASON } from "../components/running-tooltip";
import { S } from "./texts";

// Feature 025 spec FR-010 to FR-019, plan.md D3 and "UI states" (Add panel), board M2.

export type AddRequest = { url: string; path: string; branch: string | null };
/** A review refusal. `field` null shows the text only in the panel foot. */
export type AddRefusal = { field: "url" | "path" | "branch" | null; text: string };
/** `checking`: one service read runs. `running`: the add step runs; `percent` comes only from Git's counter. */
export type AddPhase = { kind: "idle" } | { kind: "checking" } | { kind: "running"; path: string; percent: number | null };

export type AddSubmodulePanelProps = {
  phase: AddPhase;
  refusal: AddRefusal | null;
  /** The reason that blocks every mutation, or null. */
  blockedReason: string | null;
  /** Another mutation runs. */
  running: boolean;
  opener: Element | null;
  onSubmit(request: AddRequest): void;
  /** Cancel and Close during the add step: stop Git. */
  onStop(): void;
  onClose(): void;
};

const FIELD = "h-(--h-button) min-w-0 rounded-sm border border-control-border bg-surface px-2 aria-invalid:border-removed";

export function AddSubmodulePanel({ phase, refusal, blockedReason, running, opener, onSubmit, onStop, onClose }: AddSubmodulePanelProps) {
  const ids = { url: useId(), path: useId(), branch: useId(), refusal: useId() };
  const [url, setUrl] = useState("");
  const [path, setPath] = useState("");
  const [branch, setBranch] = useState("");
  // An edit hides the refusal of the last review until the next review.
  const [shown, setShown] = useState<AddRefusal | null>(refusal);
  const [last, setLast] = useState(refusal);
  if (last !== refusal) {
    setLast(refusal);
    setShown(refusal);
  }
  const fields = useRef<Partial<Record<"url" | "path" | "branch", HTMLInputElement | null>>>({});
  useEffect(() => fields.current.url?.focus(), []);
  // A screen reader reads the refusal with the focused field. A refusal with no field goes to the live region.
  useEffect(() => {
    if (refusal?.field != null) fields.current[refusal.field]?.focus();
  }, [refusal]);

  const locked = phase.kind !== "idle";
  const reason =
    phase.kind === "running"
      ? S.adding(phase.path)
      : phase.kind === "checking"
        ? S.checking
        : running
          ? RUNNING_REASON
          : (blockedReason ?? (url === "" ? S.needUrl : path === "" ? S.needPath : (shown?.text ?? null)));
  const edit = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setShown(null);
  };
  const field = (name: "url" | "path" | "branch", label: string, value: string, set: (value: string) => void) => {
    const own = shown !== null && shown.field === name;
    return (
      <div className="grid grid-cols-[minmax(140px,max-content)_minmax(0,420px)] items-start gap-x-4">
        <label htmlFor={ids[name]} className="flex h-(--h-button) items-center">
          {label}
        </label>
        <div className="flex min-w-0 flex-col gap-1">
          <input
            ref={(input) => void (fields.current[name] = input)}
            id={ids[name]}
            spellCheck={false}
            autoComplete="off"
            disabled={locked}
            aria-invalid={own || undefined}
            aria-describedby={own ? ids.refusal : undefined}
            className={FIELD}
            value={value}
            onChange={edit(set)}
          />
          {own ? (
            <span id={ids.refusal} data-slot="field-refusal" className="text-removed">
              {shown.text}
            </span>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <DockedPanel
      title={S.addTitle}
      icon={FolderAddIcon}
      closeLabel={S.addPanelClose}
      primary={{ label: S.addConfirm, reason, quiet: running && !locked, onRun: () => onSubmit({ url, path, branch: branch === "" ? null : branch }) }}
      opener={opener}
      onClose={onClose}
      onStop={phase.kind === "running" ? onStop : undefined}
    >
      {field("url", S.fieldUrl, url, setUrl)}
      {field("path", S.fieldPath, path, setPath)}
      {field("branch", S.fieldBranch, branch, setBranch)}
      <p role="status" data-slot="add-refusal" className="sr-only">
        {shown?.field === null ? shown.text : null}
      </p>
      {phase.kind === "running" && phase.percent !== null ? (
        <p role="status" data-slot="add-percent" className="num">
          {S.progressPercent(phase.percent)}
        </p>
      ) : null}
    </DockedPanel>
  );
}
