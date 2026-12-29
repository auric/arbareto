// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, test } from "bun:test";
import { act } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

printOrigin("../../src/frontend/lib/shown-form.ts", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { useOneStep } = await import("../../src/frontend/lib/shown-form");

test("a step whose form closed lets the next step start; a run that holds lets none start, also after the older step ends", async () => {
  let one!: ReturnType<typeof useOneStep>;
  const waits: boolean[] = [];
  const Host = () => ((one = useOneStep((on) => void waits.push(on))), null);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Host />));
  const started: string[] = [];
  const gates = { review: Promise.withResolvers<void>(), run: Promise.withResolvers<void>() };
  let open = true;
  const older = one.once(async () => (started.push("review"), await gates.review.promise), () => open);
  await one.once(async () => void started.push("blocked by the review"));
  expect(waits).toEqual([true]);
  open = false;
  const newer = one.once(async () => (started.push("run"), one.hold(), await gates.run.promise), () => false);
  await one.once(async () => void started.push("blocked by the run"));
  // The refusal of a run has its own reason text.
  expect(waits).toEqual([true]);
  gates.review.resolve();
  await one.reviewed(older);
  await one.reviewed(older);
  expect(waits).toEqual([true, false]);
  await one.once(async () => void started.push("still blocked by the run"));
  gates.run.resolve();
  await newer;
  await one.once(async () => void started.push("after the run"));
  expect(started).toEqual(["review", "run", "after the run"]);
  await act(async () => root.unmount());
});
