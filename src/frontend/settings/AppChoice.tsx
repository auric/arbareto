// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId } from "react";
import { TEXTS } from "./git/texts";

/** An app setting radio group, such as the Pull button default (FR-066) and the switch choice (FR-068). Feature 018 plan.md D5 adds the terminal. */
export function AppChoice<T extends string>({ slot, heading, note, options, value, onChange }: { slot: string; heading: string; note: string; options: { value: T; label: string }[]; value: T; onChange(value: T): void }) {
  const ids = { heading: useId(), note: useId() };
  return (
    <section data-slot={slot} aria-labelledby={ids.heading} className="flex flex-col gap-1 border-b border-divider pb-3">
      <h3 id={ids.heading} className="font-semibold">
        {heading}
      </h3>
      <p className="text-muted-text">{TEXTS.appSetting}</p>
      <div role="radiogroup" aria-labelledby={ids.heading} aria-describedby={ids.note} className="flex flex-col gap-1">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-2">
            <input type="radio" name={slot} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
      <p id={ids.note} className="text-muted-text">
        {note}
      </p>
    </section>
  );
}
