// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 tasks.md T021. Spec FR-001, FR-010 to FR-019, FR-062. Plan.md D1, D3, D7, "UI states" (Add panel), "Texts", board M1 and M2.
//
// - `SubmodulesGroup` takes `manage: { onAdd, onSync, onRemove, lines }`. The header holds the Add submodule icon button beside Update submodules.
// - `RepositoryMenu` takes `onAddSubmodule` and `onSyncSubmodules`. Both items follow Update submodules and share its reason.
// - `AddSubmodulePanel` ({ phase, refusal, blockedReason, running, opener, onSubmit, onStop, onClose }) is the docked Add panel.
// - `addOutcome(path, storedRepository, response)` in `lines.tsx` gives the group line after an add. `ManageLineView` shows it.

import { afterEach, describe, expect, test } from "bun:test";
import { act, useState, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { button, click, press, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/submodules/AddSubmodulePanel.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/SubmodulesGroup.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/lines.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/RepositoryMenu.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { AddSubmodulePanel } = await import("../../src/frontend/submodules/AddSubmodulePanel");
const { SubmodulesGroup } = await import("../../src/frontend/submodules/SubmodulesGroup");
const { addOutcome, ManageLineView } = await import("../../src/frontend/submodules/lines");
const { RepositoryMenu } = await import("../../src/frontend/app/RepositoryMenu");
const { Menubar } = await import("../../src/frontend/components/ui/menubar");
type Phase = import("../../src/frontend/submodules/AddSubmodulePanel").AddPhase;
type Refusal = import("../../src/frontend/submodules/AddSubmodulePanel").AddRefusal;
type Request = import("../../src/frontend/submodules/AddSubmodulePanel").AddRequest;

// ---- Texts (plan.md "Texts"). ----
const BUSY = "A Git operation is running. Wait for its result, or select Cancel.";
const FOLDER_EXISTS = "The path lib/ui exists. Use another path.";
const PASSWORD = "Remove the password from the URL. Git writes the URL into .gitmodules.";

const roots: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of roots.splice(0)) await unmount();
});
async function render(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  await settle();
  roots.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return { host, rerender: (next: ReactNode) => act(async () => root.render(next)) };
}

const describedText = (element: Element) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((ref) => text(document.getElementById(ref)!))
    .join(" ");
const unavailable = (element: Element) => element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true";
const field = (label: string) => {
  const found = [...document.querySelectorAll("label")].find((l) => text(l) === label);
  return document.getElementById(found!.htmlFor) as HTMLInputElement;
};
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const foot = () => document.querySelector('[data-slot="panel-foot"]')!;
const addButton = () => button("Add (Ctrl+Enter)");

type Calls = { submitted: Request[]; stops: number; closes: number };
async function panel(props: { phase?: Phase; refusal?: Refusal | null; blockedReason?: string | null } = {}, opener: Element | null = null) {
  const calls: Calls = { submitted: [], stops: 0, closes: 0 };
  const node = (p: typeof props) => (
    <AddSubmodulePanel
      phase={p.phase ?? { kind: "idle" }}
      refusal={p.refusal ?? null}
      blockedReason={p.blockedReason ?? null}
      running={false}
      opener={opener}
      onSubmit={(r) => void calls.submitted.push(r)}
      onStop={() => void calls.stops++}
      onClose={() => void calls.closes++}
    />
  );
  const view = await render(node(props));
  return { calls, rerender: (next: typeof props) => view.rerender(node(next)) };
}

// A Submodules group with one listed row and no update.
const ROW = { rowId: crypto.randomUUID(), pathBytes: btoa("lib/ui"), path: "lib/ui", name: "lib/ui", depth: 0, parentRowId: null, url: null, head: null, target: null, remotes: [], action: "none" as const, active: true, notes: [], refusal: null };
const fakeUpdate = () => ({
  rows: [ROW],
  branches: new Map(),
  results: new Map(),
  run: null,
  refusals: [],
  hosts: null,
  summary: null,
  listing: false,
  listFailure: null,
  attention: false,
  update: () => {},
  confirmHosts: () => {},
  dismissHosts: () => {},
  refreshed: () => {},
  attended: () => {},
});

describe("entry points (FR-001, plan.md D1, board M1)", () => {
  test("the header button Add submodule sits beside Update submodules and opens the panel with itself as the opener", async () => {
    const openers: (Element | null)[] = [];
    await render(<SubmodulesGroup update={fakeUpdate()} repository="r1" runningReason={null} blockedReason={null} onCancel={() => {}} onTrustReads={() => {}} manage={{ onAdd: (o) => void openers.push(o), onInit: () => {}, onSync: () => {}, onRemove: () => {}, lines: [] }} />);
    const header = document.querySelector('[data-slot="group-header"]')!;
    const labels = [...header.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")).filter(Boolean);
    expect(labels).toEqual(["Add submodule", "Update submodules"]);
    const add = button("Add submodule", header);
    await click(add);
    expect(openers).toEqual([add]);
  });

  test("a blocked repository shows Add submodule unavailable with the reason, and a click does nothing", async () => {
    let adds = 0;
    await render(<SubmodulesGroup update={fakeUpdate()} repository="r2" runningReason={null} blockedReason={BUSY} onCancel={() => {}} onTrustReads={() => {}} manage={{ onAdd: () => void adds++, onInit: () => {}, onSync: () => {}, onRemove: () => {}, lines: [] }} />);
    const add = button("Add submodule");
    expect(unavailable(add)).toBe(true);
    expect(describedText(add)).toBe(BUSY);
    await click(add);
    expect(adds).toBe(0);
  });

  test("the Repository menu holds Add submodule… and Synchronize submodule URLs… below Update submodules", async () => {
    const opened: string[] = [];
    const { host } = await render(
      <Menubar>
        <RepositoryMenu onOpenRepository={() => {}} onSelectGit={() => {}} onUpdateSubmodules={() => {}} onAddSubmodule={() => void opened.push("add")} onSyncSubmodules={() => void opened.push("sync")} />
      </Menubar>,
    );
    await click([...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e) === "Repository")!);
    const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((e) => text(e));
    const at = items.indexOf("Update submodules");
    expect(items.slice(at, at + 3)).toEqual(["Update submodules", "Add submodule…", "Synchronize submodule URLs…"]);
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e) === "Add submodule…")!);
    expect(opened).toEqual(["add"]);
  });

  test("a busy repository shows both menu items unavailable with the busy reason", async () => {
    const opened: string[] = [];
    const { host } = await render(
      <Menubar>
        <RepositoryMenu onOpenRepository={() => {}} onSelectGit={() => {}} onUpdateSubmodules={() => {}} updateSubmodulesReason={BUSY} onAddSubmodule={() => void opened.push("add")} onSyncSubmodules={() => void opened.push("sync")} />
      </Menubar>,
    );
    await click([...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e) === "Repository")!);
    for (const label of ["Add submodule…", "Synchronize submodule URLs…"]) {
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e) === label)!;
      expect(item.getAttribute("aria-disabled")).toBe("true");
      expect(describedText(item)).toBe(BUSY);
      await click(item);
    }
    expect(opened).toEqual([]);
  });
});

describe("the Add panel (plan.md D3, 'UI states', board M2)", () => {
  test("idle: the URL field has focus, the fields carry their labels, and Add is unavailable with the first reason", async () => {
    await panel();
    expect(document.activeElement).toBe(field("URL"));
    expect([field("URL"), field("Path"), field("Branch (optional)")].every((f) => f instanceof HTMLInputElement)).toBe(true);
    expect(text(document.querySelector("h2")!)).toBe("Add submodule");
    expect(unavailable(addButton())).toBe(true);
    expect(describedText(addButton())).toBe("Enter a URL.");
    await type(field("URL"), "https://example.invalid/ui.git");
    expect(describedText(addButton())).toBe("Enter a path.");
    await type(field("Path"), "lib/ui");
    expect(unavailable(addButton())).toBe(false);
  });

  test("Add sends the URL, the path, and a null branch for an empty Branch field", async () => {
    const { calls } = await panel();
    await type(field("URL"), "https://example.invalid/ui.git");
    await type(field("Path"), "lib/ui");
    await click(addButton());
    await type(field("Branch (optional)"), "main");
    await click(addButton());
    expect(calls.submitted).toEqual([
      { url: "https://example.invalid/ui.git", path: "lib/ui", branch: null },
      { url: "https://example.invalid/ui.git", path: "lib/ui", branch: "main" },
    ]);
  });

  test("a refusal shows under its field and as the first reason; an edit of the fields hides it", async () => {
    const { rerender } = await panel();
    await type(field("URL"), "https://example.invalid/ui.git");
    await type(field("Path"), "lib/ui");
    await rerender({ refusal: { field: "path", text: FOLDER_EXISTS } });
    expect(field("Path").getAttribute("aria-invalid")).toBe("true");
    expect(describedText(field("Path"))).toBe(FOLDER_EXISTS);
    expect(field("URL").hasAttribute("aria-invalid")).toBe(false);
    expect(describedText(addButton())).toBe(FOLDER_EXISTS);
    await type(field("Path"), "lib/ui2");
    expect(field("Path").hasAttribute("aria-invalid")).toBe(false);
    expect(unavailable(addButton())).toBe(false);
  });

  test("a URL refusal shows under the URL field", async () => {
    const { rerender } = await panel();
    await rerender({ refusal: { field: "url", text: PASSWORD } });
    expect(describedText(field("URL"))).toBe(PASSWORD);
  });

  test("checking locks the fields for the service read and shows the checking text", async () => {
    await panel({ phase: { kind: "checking" } });
    expect([field("URL"), field("Path"), field("Branch (optional)")].every((f) => f.disabled)).toBe(true);
    expect(describedText(addButton())).toBe("Arbareto reads the Git facts.");
  });

  test("running locks the fields, shows the step text and Git's percent, and Cancel and Close stop Git", async () => {
    const { calls } = await panel({ phase: { kind: "running", path: "lib/ui", percent: 42 } });
    expect(field("URL").disabled).toBe(true);
    expect(describedText(addButton())).toBe("Adding submodule lib/ui…");
    expect(text(document.querySelector('[data-slot="add-percent"]')!)).toBe("42%");
    await click(button("Cancel", foot()));
    await click(button("Close the Add submodule panel"));
    expect(calls).toEqual({ submitted: [], stops: 2, closes: 0 });
  });

  test("running without a Git counter shows no percent", async () => {
    await panel({ phase: { kind: "running", path: "lib/ui", percent: null } });
    expect(document.querySelector('[data-slot="add-percent"]')).toBeNull();
  });

  test("T186: Cancel, Close, and Esc during the add step stop Git and keep the focus in the open panel", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    const { calls } = await panel({ phase: { kind: "running", path: "lib/ui", percent: null } }, opener);
    for (const control of [button("Cancel", foot()), button("Close the Add submodule panel")]) {
      await act(async () => control.focus());
      await click(control);
      expect(document.activeElement).toBe(control);
      await press(control, "Escape");
      expect(document.activeElement).toBe(control);
    }
    expect({ stops: calls.stops, closes: calls.closes }).toEqual({ stops: 4, closes: 0 });
  });

  test("T186 control: a Cancel that removes the panel returns the focus to the opener", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    const Host = () => {
      const [open, setOpen] = useState(true);
      return open ? <AddSubmodulePanel phase={{ kind: "idle" }} refusal={null} blockedReason={null} running={false} opener={opener} onSubmit={() => {}} onStop={() => {}} onClose={() => setOpen(false)} /> : null;
    };
    await render(<Host />);
    const cancel = button("Cancel", foot());
    await act(async () => cancel.focus());
    await click(cancel);
    expect(document.querySelector("section")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  test("idle: Esc and Cancel close the panel", async () => {
    const { calls } = await panel();
    await press(field("URL"), "Escape");
    await click(button("Cancel", foot()));
    expect(calls.closes).toBe(2);
  });

  test("the Tab order is Close, URL, Path, Branch, Cancel, Add", async () => {
    await panel();
    const section = document.querySelector("section")!;
    const order = [...section.querySelectorAll<HTMLElement>("input, button")].filter((e) => e.tabIndex >= 0).map((e) => e.getAttribute("aria-label") ?? (e instanceof HTMLInputElement ? [...document.querySelectorAll("label")].find((l) => l.htmlFor === e.id)!.textContent : text(e)));
    expect(order).toEqual(["Close the Add submodule panel", "URL", "Path", "Branch (optional)", "Cancel", "Add (Ctrl+Enter)"]);
  });
});

describe("the result line (spec FR-018, plan.md 'UI states', board M2)", () => {
  const STORED = ".git/modules/lib/ui";
  const ran = (state: "succeeded" | "failed" | "canceled" | "failed-with-effects", result: Record<string, unknown>) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state, result: { action: "submodule-add", nested: false, ...result } });
  const NONE = { storedRepository: false, folder: false, modulesSection: false, indexEntry: false, settingsSection: false };
  const show = async (line: ReturnType<typeof addOutcome>) => (await render(<ManageLineView line={line} />)).host;

  test("a done add names the path", async () => {
    const line = addOutcome("lib/ui", STORED, ran("succeeded", { added: true, parts: { ...NONE, storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true } }));
    expect(line.text).toBe("Added submodule lib/ui. Commit the change to finish.");
    expect(line.path).toBe("lib/ui");
  });

  test("a failed add gives the exit code and the parts that a fresh read found, and no Remove leftovers before T011 and T020", async () => {
    const host = await show(addOutcome("lib/ui", STORED, ran("failed", { added: false, exitCode: 128, parts: { ...NONE, storedRepository: true, folder: true }, outputTail: "fatal: x\n" })));
    expect(text(host)).toContain("Arbareto could not add the submodule lib/ui. Git exit code 128.");
    expect(text(host)).toContain("Arbareto found: the stored repository .git/modules/lib/ui, the folder lib/ui.");
    expect(button("Show output", host)).toBeDefined();
    expect(text(host)).not.toContain("Remove leftovers…");
  });

  // Contract Δ5 note 2026-12-11: only a failed-with-effects result with `canceled: true` gives `addCancelled`.
  test("a cancelled add that changed parts says that Git changed some parts, ahead of the exit code", async () => {
    const host = await show(addOutcome("lib/ui", STORED, ran("failed-with-effects", { added: false, canceled: true, exitCode: 1, parts: { ...NONE, storedRepository: true } })));
    expect(text(host)).toContain("Arbareto stopped the add. Git changed some parts.");
    expect(text(host)).not.toContain("Git exit code");
    expect(text(host)).toContain("Arbareto found: the stored repository .git/modules/lib/ui.");
  });

  test("a failed-with-effects add without the cancel flag (a time limit) gives the exit code, not the cancel line", async () => {
    const host = await show(addOutcome("lib/ui", STORED, ran("failed-with-effects", { added: false, exitCode: 128, parts: { ...NONE, folder: true } })));
    expect(text(host)).not.toContain("Arbareto stopped the add.");
    expect(text(host)).toContain("Arbareto could not add the submodule lib/ui. Git exit code 128.");
  });

  test("a canceled add without the cancel flag in the result gives no cancel line", async () => {
    const host = await show(addOutcome("lib/ui", STORED, ran("canceled", { added: false, parts: { ...NONE, storedRepository: true } })));
    expect(text(host)).not.toContain("Arbareto stopped the add.");
  });

  test("a failed add with no part found shows no found line", async () => {
    const host = await show(addOutcome("lib/ui", STORED, ran("failed", { added: false, exitCode: 128, parts: NONE })));
    expect(text(host)).not.toContain("Arbareto found:");
  });

  // Plan.md D7: the renderer offers Remove leftovers only after the shell tree mode (T011) and the service handler (T020) exist.
  test.todo("Remove leftovers… opens its modal with Cancel as the first focus (needs T011, T020)", () => {});
});
