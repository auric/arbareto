// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId, useRef, useState } from "react";
import { BACKGROUND_MINUTES_MAX, BACKGROUND_MINUTES_MIN } from "../../contracts/limits";
import { WarningIcon } from "../app/NoticeBand";
import type { createBridge } from "../bridge";
import { TEXTS } from "./git/texts";
import type { BackgroundFetchSetting, Change, SyncSettings } from "./SettingsDialog";

// Feature 027 spec FR-001 to FR-005 and FR-023, plan.md D7 and "Texts" (the app page `BACKGROUND_PAGE`), data-model §1, contract Δ2 `setBackgroundFetch`.

export const BACKGROUND_PAGE = "Background fetch";
const T = {
  checkbox: "Fetch in the background",
  help: "Arbareto fetches the active repository at this interval. It never asks for a password, a passphrase, or a trust approval in the background. It does not fetch on a metered connection or while the window is minimized. Programs from your SSH configuration can still wait for input.",
  minutes: "Interval (minutes)",
  range: "Type a whole number from 5 to 1,440.",
  remotes: "Remotes",
  defaultRemote: "Default remote",
  allRemotes: "All remotes",
  unavailable: "Background fetch needs a network cost check. Arbareto does not have this check on this platform yet.",
};
// Contract Δ2: the shell refuses a value outside the range with `INVALID_REQUEST`.
const REFUSALS = { INVALID_REQUEST: T.range };

export type BackgroundFetchBridge = Pick<ReturnType<typeof createBridge>, "setBackgroundFetch">;

/** The minutes of a whole decimal number in the FR-003 range, else null. */
export function minutesOf(text: string): number | null {
  if (!/^[0-9]+$/.test(text)) return null;
  const minutes = Number(text);
  return minutes >= BACKGROUND_MINUTES_MIN && minutes <= BACKGROUND_MINUTES_MAX ? minutes : null;
}

/** The app page "Background fetch". Each change sends the full setting; the minutes field applies on Enter and when it loses focus. */
export function BackgroundFetchPage({ settings, change, bridge }: { settings: SyncSettings; change: Change; bridge: BackgroundFetchBridge }) {
  const ids = { heading: useId(), reason: useId(), help: useId(), remotes: useId(), refusal: useId() };
  const stored = settings.backgroundFetch;
  const { available } = stored;
  const on = available && stored.enabled;
  const [draft, setDraft] = useState(String(stored.minutes));
  const [seen, setSeen] = useState(stored.minutes);
  const [refused, setRefused] = useState(false);
  // A stored value from a save or a new read replaces the field text.
  if (seen !== stored.minutes) {
    setSeen(stored.minutes);
    setDraft(String(stored.minutes));
  }
  // `change` drops a call while another runs, so the page queues its changes. A queued change builds on the stored values that the change before it leaves.
  const queue = useRef({ tail: Promise.resolve<BackgroundFetchSetting | null>(null), size: 0 });
  const send = (next: Partial<Omit<BackgroundFetchSetting, "available">>) => {
    const q = queue.current;
    const idle = q.size === 0;
    q.size += 1;
    q.tail = q.tail
      .then(async (previous) => {
        const base = (idle ? null : previous) ?? stored;
        const { enabled, minutes, remotes } = { ...base, ...next };
        const saved = (await change(() => bridge.setBackgroundFetch({ enabled, minutes, remotes }), REFUSALS))?.backgroundFetch ?? null;
        // After a failed save, the field shows the stored minutes. Text that the user typed after the send stays.
        if (saved === null && next.minutes !== undefined) setDraft((text) => (minutesOf(text) === minutes ? String(base.minutes) : text));
        return saved ?? base;
      })
      .catch(() => null)
      .finally(() => void (q.size -= 1));
  };
  function apply() {
    const minutes = minutesOf(draft);
    setRefused(minutes === null);
    if (minutes !== null && minutes !== stored.minutes) void send({ minutes });
  }
  return (
    <section data-slot="background-fetch" aria-labelledby={ids.heading} className="flex flex-col gap-2">
      <h3 id={ids.heading} className="font-semibold">
        {BACKGROUND_PAGE}
      </h3>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={on}
          disabled={!available}
          aria-describedby={available ? ids.help : `${ids.reason} ${ids.help}`}
          onChange={(event) => void send({ enabled: event.target.checked })}
        />
        {T.checkbox}
      </label>
      {available ? null : (
        <p id={ids.reason} className="flex items-center gap-1">
          <WarningIcon />
          {T.unavailable}
        </p>
      )}
      <div id={ids.help} className="flex flex-col gap-1 text-muted-text">
        <p>{T.help}</p>
        <p>{TEXTS.appSetting}</p>
      </div>
      <label className="flex flex-col gap-1">
        {T.minutes}
        <input
          type="text"
          inputMode="numeric"
          spellCheck={false}
          autoComplete="off"
          disabled={!on}
          aria-invalid={refused || undefined}
          aria-describedby={refused ? ids.refusal : undefined}
          className="h-(--h-button) w-[calc(96px*var(--text-scale))] rounded-sm border border-control-border bg-surface px-2 tabular-nums aria-invalid:border-removed"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            apply();
          }}
          onBlur={apply}
        />
      </label>
      {refused ? (
        <p id={ids.refusal} role="alert" className="flex items-center gap-1">
          <WarningIcon />
          {T.range}
        </p>
      ) : null}
      <div role="radiogroup" aria-labelledby={ids.remotes} aria-disabled={!on || undefined} className="flex flex-col gap-1">
        <span id={ids.remotes} className="font-semibold">
          {T.remotes}
        </span>
        {(
          [
            ["default", T.defaultRemote],
            ["all", T.allRemotes],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-center gap-2">
            <input type="radio" name="backgroundFetchRemotes" value={value} checked={stored.remotes === value} disabled={!on} onChange={() => void send({ remotes: value })} />
            {label}
          </label>
        ))}
      </div>
    </section>
  );
}
