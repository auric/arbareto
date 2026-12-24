// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { CancelCircleIcon, Download04Icon, NextIcon, PauseIcon, StopCircleIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLayoutEffect, useRef, useState, type Ref } from "react";
import type { z } from "zod";
import type { ServiceEvent } from "../../contracts/envelope";
import { Button } from "../components/ui/button";
import { TextTooltip } from "../components/text-tooltip";
import { cn, isObject } from "../lib/utils";

// Feature 027 spec FR-024 to FR-026, plan.md D7 and "Texts" (Status line), data-model §3 and §4, contract Δ1.

export type BackgroundEvent = z.infer<typeof ServiceEvent>;
type Outcome = BackgroundEvent["outcome"];
type Skip = NonNullable<BackgroundEvent["skipped"]>[number];
/** One Details entry: the heading of its remote, then the output of a failed remote or the skip line of a skipped remote. */
export type BackgroundDetail = { kind: "failure"; heading: string; output: string } | { kind: "skip"; heading: string; text: string };
export type BackgroundLine = { outcome: Outcome; text: string; details: BackgroundDetail[] };

/** plan.md "Texts": `{time}` is a short local time, for example 14:32. */
export const BACKGROUND_TIME = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
export const BACKGROUND_DETAILS = "Background fetch details";
export const BACKGROUND_STOPPED = "Background fetch stopped for another Git action.";
const PAUSES: Record<string, string> = {
  offline: "Background fetch paused. Windows reports no internet connection.",
  "cost-unknown": "Background fetch paused. Windows reports no network cost.",
  metered: "Background fetch paused. The network connection is metered.",
};
// Data-model §3: these skip reasons name one remote.
const REMOTE_SKIPS: Record<string, (remote: string) => string> = {
  "remote-helper": (remote) => `Background fetch skipped ${remote}. Git starts a remote helper program for it.`,
  scheme: (remote) => `Background fetch skipped ${remote}. Arbareto cannot fetch this URL type in the background.`,
  "ssh-program": (remote) => `Background fetch skipped ${remote}. A custom SSH program can ask for input.`,
  putty: (remote) => `Background fetch skipped ${remote}. PuTTY can ask for a key passphrase.`,
  "git-proxy": (remote) => `Background fetch skipped ${remote}. A Git proxy program can ask for input.`,
  connection: (remote) => `Background fetch skipped ${remote}. Check its URL and connection settings, then select Fetch.`,
};

const isText = (value: unknown): value is string => typeof value === "string";
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** The skip line of one reason. `value` is the redacted helper; `null` means that Git gave no value (data-model §4, Q5). */
function skipText(reason: unknown, remote: string | undefined, value: string | null): string | null {
  if (reason === "trust") return "Background fetch skipped. This repository needs a trust approval. Select Fetch to approve.";
  if (reason === "review") return "Background fetch skipped. Select Fetch to see the reason.";
  if (reason === "helper") return value === null ? "Background fetch skipped: a credential.helper setting has no value." : `Background fetch skipped. The credential helper ${value} can open a sign-in window.`;
  const text = isText(reason) ? REMOTE_SKIPS[reason] : undefined;
  return text === undefined || remote === undefined ? null : text(remote);
}

const skippedSentence = (k: number) => (k === 1 ? "1 remote skipped." : `${k} remotes skipped.`);

function skipsOf(event: Record<string, unknown>): Skip[] {
  const list = event.skipped;
  return Array.isArray(list) ? list.filter((s): s is Skip => isObject(s) && isText(s.remote) && isText(s.reason)) : [];
}

/**
 * The status line and the Details entries of one `backgroundFetch` event, or null when plan.md gives no line.
 * Pause `hidden` and `unsupported` have no line (data-model §3, Q6). A field that the line needs and the event lacks gives no line.
 */
export function backgroundLine(event: unknown, time: Intl.DateTimeFormat = BACKGROUND_TIME): BackgroundLine | null {
  if (!isObject(event) || !isText(event.at)) return null;
  const at = new Date(event.at);
  if (Number.isNaN(at.getTime())) return null;
  const t = time.format(at);
  const remote = isText(event.remote) ? event.remote : undefined;
  const skips = skipsOf(event);
  const suffix = skips.length === 0 ? "" : ` ${skippedSentence(skips.length)}`;
  const allSkipped = event.outcome === "skipped" && skips.length > 0;
  // Orchestrator default 2026-12-14: each skipped entry gets the heading of its remote, so two entries never look the same. A `helper` entry carries its own `value`.
  const skipDetails: BackgroundDetail[] = skips.flatMap((s): BackgroundDetail[] => {
    const text = skipText(s.reason, s.remote, isText(s.value) ? s.value : null);
    return text === null ? [] : [{ kind: "skip", heading: `Background fetch of ${s.remote}`, text }];
  });
  const line = (outcome: Outcome, text: string | null, details: BackgroundDetail[] = []): BackgroundLine | null => (text === null ? null : { outcome, text, details });
  switch (event.outcome) {
    case "running":
      return line("running", remote === undefined ? null : `Fetching ${remote} in the background…`);
    case "fetched": {
      if (!isCount(event.changed)) return null;
      const text = event.changed === 0 ? `Background fetch at ${t}: no change.` : event.changed === 1 ? `Background fetch at ${t}: 1 reference changed.` : `Background fetch at ${t}: ${event.changed} references changed.`;
      return line("fetched", text + suffix, skipDetails);
    }
    case "failed": {
      const failures = Array.isArray(event.failures) ? event.failures.filter((f) => isObject(f) && isText(f.remote) && isText(f.output)) : [];
      if (failures.length === 0) return null;
      const text = failures.length === 1 ? `Background fetch of ${failures[0]!.remote as string} failed at ${t}.` : `Background fetch of ${failures.length} remotes failed at ${t}.`;
      // Q3 of 2026-12-14: without a Git exit code, the heading leaves out the exit code part.
      const entries: BackgroundDetail[] = failures.map((f) => ({
        kind: "failure",
        heading: `Background fetch of ${f.remote as string}${Number.isInteger(f.exitCode) ? `, Git exit code ${f.exitCode as number}` : ""}`,
        output: f.output as string,
      }));
      return line("failed", text + suffix, [...entries, ...skipDetails]);
    }
    case "stopped":
      return line("stopped", BACKGROUND_STOPPED);
    case "paused":
      return line("paused", isText(event.reason) ? (PAUSES[event.reason] ?? null) : null);
    case "skipped": {
      const text = skipText(event.reason, remote, isText(event.value) ? event.value : null);
      // An all-skipped end event comes only with 2 or more entries (data-model §4).
      return allSkipped ? line("skipped", text === null ? null : `${text}${suffix}`, skipDetails) : line("skipped", text);
    }
  }
  return null;
}

const ICONS: Record<Outcome, { icon: typeof Tick02Icon; className: string }> = {
  running: { icon: Download04Icon, className: "text-muted-text" },
  fetched: { icon: Tick02Icon, className: "text-muted-text" },
  failed: { icon: CancelCircleIcon, className: "text-removed" },
  stopped: { icon: StopCircleIcon, className: "text-muted-text" },
  paused: { icon: PauseIcon, className: "text-warning" },
  skipped: { icon: NextIcon, className: "text-warning" },
};

/** The background line of the status bar: its own polite live region to the right of the operation line, with Details for a result that has entries. */
export function BackgroundStatusLine({ line, open, detailsId, buttonRef, onToggle }: { line: BackgroundLine | null; open: boolean; detailsId: string; buttonRef: Ref<HTMLButtonElement>; onToggle(): void }) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  const text = line?.text ?? "";
  // Feature 011 plan.md D13: a cut line keeps its full text in the tooltip and in its accessible name.
  useLayoutEffect(() => {
    const element = textRef.current;
    if (element === null) return;
    const measure = () => setTruncated(element.scrollWidth > element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);
  const icon = line === null ? null : ICONS[line.outcome];
  return (
    // Mockup board 2: the line takes two parts of the free width after a divider. An empty area takes no width.
    <span data-slot="background-line" className={cn("flex min-w-0 items-center gap-1", line === null ? "flex-none" : "flex-[2_1_0] border-l border-divider pl-2")}>
      <TextTooltip text={text} disabled={!truncated}>
        <span role="status" tabIndex={-1} data-outcome={line?.outcome} aria-label={truncated ? text : undefined} className="flex min-w-0 flex-1 items-center gap-1 select-text">
          {icon === null ? null : <HugeiconsIcon icon={icon.icon} size="1em" strokeWidth={2} aria-hidden="true" className={cn("shrink-0", icon.className)} />}
          <span ref={textRef} className="min-w-0 truncate">
            {text}
          </span>
        </span>
      </TextTooltip>
      {/* Open Details keep their button, so a new line without Details moves no focus. */}
      {!open && (line === null || line.details.length === 0) ? null : (
        <Button ref={buttonRef} variant="ghost" size="sm" aria-label={BACKGROUND_DETAILS} aria-expanded={open} aria-controls={open ? detailsId : undefined} onClick={onToggle}>
          Details
        </Button>
      )}
    </span>
  );
}

/**
 * The Details view of the background result: each failed remote with its heading and bounded output, then each skipped remote with its heading and skip line.
 * Orchestrator default 2026-12-14: the view keeps the line that it opened for until Hide details or Escape. `returnFocus` gives the Details button, or the line when the new line has no Details.
 */
export function BackgroundDetails({ id, line, maxHeight, onHide, returnFocus }: { id: string; line: BackgroundLine; maxHeight?: number; onHide(): void; returnFocus(): HTMLElement | null }) {
  const hide = () => {
    const target = returnFocus();
    onHide();
    target?.focus();
  };
  return (
    <section
      id={id}
      data-slot="background-details"
      aria-label={BACKGROUND_DETAILS}
      className="grid border-t border-divider px-2"
      style={{ gridTemplateAreas: '"content hide"', gridTemplateColumns: "1fr auto", maxHeight }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        hide();
      }}
    >
      <div tabIndex={0} className="min-h-0 overflow-auto py-1 select-text" style={{ gridArea: "content" }}>
        {line.details.map((detail, index) =>
          <div key={index} className="py-1">
            <h3 className="font-heading text-sm">{detail.heading}</h3>
            {detail.kind === "skip" ? <p>{detail.text}</p> : detail.output === "" ? null : <pre className="font-mono whitespace-pre-wrap">{detail.output}</pre>}
          </div>
        )}
      </div>
      <Button variant="ghost" size="sm" className="self-start" style={{ gridArea: "hide" }} onClick={hide}>
        Hide details
      </Button>
    </section>
  );
}
