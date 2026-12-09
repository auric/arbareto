// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T064 B7 start (plan.md "Budgets" B7). This module imports no app helper, so its self-check runs without the app.

// One renderer IPC call: the command, the page time of the send, and the page time of the reply (null while open).
export type IpcRecord = [command: string, sent: number, reply: number | null];

// The renderer sends `readStashes` from `onRefs` (src/frontend/state/requests.ts). This holds for the F5 chain and the focused-window poll chain.
// The painted `read_stashes` is the last one sent at or before `paint`. Its reply must come at or before `paint`.
// B7 starts at the reply of the last `read_refs` whose reply comes at or before that send. Without one, the function throws.
export function b7Start(ipc: readonly IpcRecord[], paint: number): { stashes: IpcRecord; refs: IpcRecord; start: number } {
  const stashes = ipc.filter(([command, sent]) => command === "read_stashes" && sent <= paint).at(-1);
  if (stashes === undefined) throw new Error(`B7: no read_stashes send in the step before the paint at ${paint}: ${JSON.stringify(ipc)}`);
  if (stashes[2] === null || stashes[2] > paint) throw new Error(`B7: the read_stashes sent at ${stashes[1]} has no reply before the paint at ${paint}: ${JSON.stringify(ipc)}`);
  const refs = ipc.filter(([command, , reply]) => command === "read_refs" && reply !== null && reply <= stashes[1]).at(-1);
  if (refs === undefined) throw new Error(`B7: no read_refs reply in the step before the send of the painted read_stashes at ${stashes[1]}: ${JSON.stringify(ipc)}`);
  return { stashes, refs, start: refs[2]! };
}
