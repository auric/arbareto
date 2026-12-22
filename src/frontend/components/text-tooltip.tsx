// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import type { ReactElement } from "react";
import { Tooltip, TooltipContent } from "./ui/tooltip";

// 001 plan.md "Icons": Arbareto shows no native `title` hover text. The caller keeps the same text in the accessible name or description.

/** Gives `children`, a DOM element, the house tooltip `text`. An array shows one line per item. `disabled` keeps the element and opens no tooltip.
 * The Base UI trigger has no `data-slot`, so the control keeps its own (`index.css` "Motion"). */
export function TextTooltip({ text, disabled, children }: { text: string | readonly string[]; disabled?: boolean; children: ReactElement }) {
  return (
    <Tooltip disabled={disabled}>
      <TooltipPrimitive.Trigger render={children} />
      <TooltipContent className={typeof text === "string" ? undefined : "flex-col items-start"}>{typeof text === "string" ? text : text.map((line, i) => <span key={i}>{line}</span>)}</TooltipContent>
    </Tooltip>
  );
}
