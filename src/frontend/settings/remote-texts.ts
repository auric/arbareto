// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { z } from "zod";
import type { RemotesView } from "../../contracts/envelope";
import { RUNNING_REASON } from "../components/running-tooltip";

// Feature 022 plan.md D12 and D16: the remote item reasons that the page "Remotes" and the References sidebar share.

export type RemoteRow = z.infer<typeof RemotesView>["rows"][number];
export type RemoteAction = "manage" | "prune" | "rename" | "remove";
/** A References sidebar item that the page "Remotes" starts once, after its read (plan.md D16). */
export type RemoteStart = { action: RemoteAction; remote: string };

// Plan.md "Texts approved with text pack 3", word for word.
const T = {
  outside: (scope: string) => `Defined in the ${scope} Git configuration. Arbareto changes only this repository's configuration.`,
  included: "Defined in an included file. Arbareto changes only this repository's configuration.",
  outsideOther: "Defined outside this repository's configuration. Change it in a terminal.",
  legacy: "Defined in a legacy remotes file. Change it in a terminal.",
};

type ReadOnly = Exclude<RemoteRow["editable"], true>;
/** The read-only reason (FR-004) from the contract `editable.source` (022 plan.md "Texts approved with text pack 3"). */
export function readOnlyReason(editable: ReadOnly): string {
  if (editable.reason === "legacy-remote") return T.legacy;
  if (editable.source === "include") return T.included;
  if (editable.source === "other") return T.outsideOther;
  return T.outside(editable.source);
}
export const readOnlyText = (row: RemoteRow): string | null => (row.editable === true ? null : readOnlyReason(row.editable));

/** The reasons of Prune…, Rename…, and Remove… (plan.md D12, D16). Null means available. */
export function itemReasons(row: RemoteRow, running: boolean): Record<Exclude<RemoteAction, "manage">, string | null> {
  const busy = running ? RUNNING_REASON : null;
  const config = busy ?? readOnlyText(row);
  // Plan.md D12: Prune changes no configuration, so a read-only remote keeps it.
  return { prune: busy, rename: config, remove: config };
}
