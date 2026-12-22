// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";
import { Tooltip, TooltipContent } from "./ui/tooltip";

// Feature 003 plan.md D12 and feature 004 plan.md D15 running rule.

/** The reason while an operation runs. It goes only into the tooltip and the accessible description. */
export const RUNNING_REASON = "A Git operation is running. Its progress and Cancel are in the status bar.";
/** Plan D12: the reason while the reconcile read after a mutation outcome runs. A review before its result names an old generation. */
export const RECONCILING_REASON = "The status read after the last operation is still running.";

/** Gives `children`, an unavailable control, the tooltip `reason`. The caller hides its own reason element. A null reason opens no tooltip.
 * The tree is the same with and without a reason: another tree mounts the control again and drops its focus.
 * The Base UI trigger has no `data-slot`, so the control keeps its own (`index.css` "Motion"). */
export function RunningTooltip({ reason, children }: { reason: ReactNode; children: ReactElement }) {
  return (
    <Tooltip disabled={reason == null}>
      <TooltipPrimitive.Trigger render={children} />
      {reason == null ? null : <TooltipContent>{reason}</TooltipContent>}
    </Tooltip>
  );
}
