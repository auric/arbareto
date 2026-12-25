// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";
import { act } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

// 001 plan.md "Every in-app dialog follows one size rule": a confirmation dialog that is higher than the window scrolls, and its button row stays.

printOrigin("../../src/frontend/components/ui/dialog.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/DeleteConfirm.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { DeleteConfirm } = await import("../../src/frontend/changes/DeleteConfirm");

const FRONTEND = join(import.meta.dir, "../../src/frontend");
const ROW = "[&>:last-child:has(>button)]:";
/** These dialogs are no confirmations: they own a scroll region, or they hold one short text. */
const NO_BUTTON_ROW = ["about/AboutDialog.tsx", "about/ShortcutsDialog.tsx", "app/Workbench.tsx"];

/**
 * The faults of each `DialogContent`, from the indentation of the formatted source. The last element must be the button row,
 * nothing may stand between it and `</DialogContent>`, and each of its children must be a `Button`. A source that this cannot read is a fault.
 */
function rowFaults(source: string): string[] {
  const lines = source.split(/\r?\n/);
  return lines.flatMap((line, at) => {
    const indent = /^( *)<DialogContent\b/.exec(line)?.[1];
    if (indent === undefined) return [];
    const end = lines.indexOf(`${indent}</DialogContent>`, at);
    if (end < 0) return ["no end"];
    if (lines[end - 1] !== `${indent}  </div>`) return [`after the row: ${lines[end - 1]!.trim()}`];
    const row = lines.findLastIndex((l, i) => i < end && l.startsWith(`${indent}  <div`));
    if (!/^<div className="flex (flex-wrap )?justify-end gap-2[ "].*>$/.test(lines[row]!.trim())) return [`no row: ${lines[row]!.trim()}`];
    const children = lines.slice(row + 1, end - 1).filter((l) => l.startsWith(`${indent}    `) && l[indent.length + 4] !== " ");
    // A conditional child is `{… (`, one `Button`, and `)}`.
    const wrong = children.filter((l) => !/^(<Button\b|<\/Button>|>$|\)\}$)/.test(l.trim()) && !(/^\{.* \($/.test(l.trim()) && lines[lines.indexOf(l, row) + 1]!.trim().startsWith("<Button")));
    return children.length === 0 ? ["empty row"] : wrong.length > 0 ? [`in the row: ${wrong[0]!.trim()}`] : [""];
  });
}

describe("dialog height", () => {
  test("the shared dialog has the height limit, the scroll, and the sticky button row, also with the classes of a confirmation", async () => {
    const paths = Array.from({ length: 20 }, (_, i) => btoa(`many/file-${i}.txt`));
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(<DeleteConfirm plan={{ mode: "permanent", tracked: 0, wsl: false, folder: btoa("many"), files: { count: 45, paths } } as never} onConfirm={() => {}} onCancel={() => {}} />));
    const popup = document.querySelector('[data-slot="dialog-content"]')!;
    const classes = [...popup.classList];
    for (const name of ["max-h-[calc(100%-2rem)]", "overflow-y-auto", "[&_input]:scroll-mb-[calc(2*var(--h-button)+2rem)]", "*:shrink-0", `${ROW}sticky`, `${ROW}bottom-0`, `${ROW}bg-popover`]) expect(classes).toContain(name);
    const row = popup.lastElementChild!;
    expect([...row.children].map((child) => [child.tagName, child.textContent])).toEqual([
      ["BUTTON", "Cancel"],
      ["BUTTON", "Delete permanently"],
    ]);
    await act(async () => root.unmount());
  });

  test("the button row is the last child of every confirmation dialog", async () => {
    const rows: { file: string; fault: string }[] = [];
    for await (const path of new Glob("**/*.tsx").scan(FRONTEND)) {
      const file = path.replaceAll("\\", "/");
      if (file === "components/ui/dialog.tsx" || NO_BUTTON_ROW.includes(file)) continue;
      for (const fault of rowFaults(await Bun.file(join(FRONTEND, path)).text())) rows.push({ file, fault });
    }
    expect(rows.filter(({ fault }) => fault !== "")).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(16);
  });
});
