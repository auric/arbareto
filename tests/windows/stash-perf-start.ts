// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T064 B7 start (plan.md "Budgets" B7). This module imports no app helper, so its self-check runs without the app.

// One renderer IPC call: the command, the page time of the send, and the page time of the reply (null while open).
// A `read_stashes` reply also has the ordered entry OIDs of its list ("none" for a reply that is not a list result, null before the parse) and the parse time in ms.
export type IpcRecord = [command: string, sent: number, reply: number | null, oids?: readonly string[] | "none" | null, parseMs?: number | null];

// requests.ts `requestRefs` and `requestStashes` set the newest token before the bridge send, and the reply handler drops a stale token.
// The recorder sets the reply time before the app handler runs. So a reply is dropped when a later call of the same command was sent at or before it.
const superseded = (ipc: readonly IpcRecord[], r: IpcRecord) => ipc.some((o) => o[0] === r[0] && o[1] > r[1] && r[2] !== null && o[1] <= r[2]);
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// The painted `read_stashes` is the earliest applied reply in [`since`, `paint`] whose OIDs equal `expected` (the Git oracle after the outside change).
// `ipc` is the full page record up to the paint. Drop and store alternate, so a reply before `since` can carry the expected list of an earlier step.
// In a step, the renderer sends `readStashes` only from `onRefs` (requests.ts). B7 starts at the reply of the last `read_refs` sent and answered before that send. That reply must be the applied one.
// That `read_refs` can come from the poll chain and can be sent before `since` (plan.md "Budgets" B7).
export function b7Start(ipc: readonly IpcRecord[], paint: number, expected: readonly string[], since: number): { stashes: IpcRecord; refs: IpcRecord; start: number } {
  const applied = ipc.filter((r) => r[0] === "read_stashes" && r[2] !== null && r[2] >= since && r[2] <= paint && !superseded(ipc, r)).sort((a, b) => a[2]! - b[2]!);
  let stashes: IpcRecord | undefined;
  for (const r of applied) {
    if (r[3] === null || r[3] === undefined) throw new Error(`B7: the read_stashes sent at ${r[1]} has no recorded list: ${JSON.stringify(ipc)}`);
    if (r[3] !== "none" && same(r[3], expected)) {
      stashes = r;
      break;
    }
  }
  if (stashes === undefined) throw new Error(`B7: no applied read_stashes reply before the paint at ${paint} carries the expected list of ${expected.length} entries: ${JSON.stringify(ipc)}`);
  const sent = stashes[1];
  const refs = ipc.filter(([command, , reply]) => command === "read_refs" && reply !== null && reply <= sent).at(-1);
  if (refs === undefined) throw new Error(`B7: no read_refs reply in the step before the send of the painted read_stashes at ${sent}: ${JSON.stringify(ipc)}`);
  if (superseded(ipc, refs)) throw new Error(`B7: the last read_refs reply before the send of the painted read_stashes at ${sent} is superseded: ${JSON.stringify(ipc)}`);
  return { stashes, refs, start: refs[2]! };
}
