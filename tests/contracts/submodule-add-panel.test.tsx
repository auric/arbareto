// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 tasks.md T021. Spec FR-001, FR-010 to FR-019, FR-062. Plan.md D1, D3, D7, "UI states" (Add panel), "Texts", board M1 and M2.
//
// - `SubmodulesGroup` takes `manage: { onAdd, onSync, onRemove, lines }`. The header holds the Add submodule icon button beside Update submodules.
// - `RepositoryMenu` takes `onAddSubmodule` and `onSyncSubmodules`. Both items follow Update submodules and share its reason.
// - `AddSubmodulePanel` ({ phase, refusal, blockedReason, running, opener, onSubmit, onStop, onClose }) is the docked Add panel.
// - `addOutcome(path, storedRepository, response, token)` in `lines.tsx` gives the group line after an add. `ManageLineView` shows it.
// - `useSubmoduleManage` gives the line of a failed add its Remove leftovers… button and shows `LeftoversConfirm` (T021, T022).

import { afterEach, describe, expect, test } from "bun:test";
import { act, useState, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { button, buttons, click, press, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/submodules/AddSubmodulePanel.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/SubmodulesGroup.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/lines.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/manage.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/RepositoryMenu.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { AddSubmodulePanel } = await import("../../src/frontend/submodules/AddSubmodulePanel");
const { SubmodulesGroup } = await import("../../src/frontend/submodules/SubmodulesGroup");
const { addOutcome, ManageLineView } = await import("../../src/frontend/submodules/lines");
const { LeftoversConfirm } = await import("../../src/frontend/submodules/SubmoduleConfirm");
const { useSubmoduleManage } = await import("../../src/frontend/submodules/manage");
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

  test("T053: a refusal focuses its field, so a screen reader reads the refusal with the field", async () => {
    const { rerender } = await panel();
    for (const [name, label] of [["path", "Path"], ["branch", "Branch (optional)"], ["url", "URL"]] as const) {
      await rerender({ phase: { kind: "checking" } });
      await act(async () => addButton().focus());
      await rerender({ refusal: { field: name, text: FOLDER_EXISTS } });
      expect(document.activeElement).toBe(field(label));
      expect(describedText(field(label))).toBe(FOLDER_EXISTS);
    }
  });

  test("T053: a refusal without a field goes to the mounted live region and moves no focus", async () => {
    const { rerender } = await panel();
    const live = document.querySelector('[data-slot="add-refusal"]')!;
    expect([live.getAttribute("role"), text(live)]).toEqual(["status", ""]);
    await act(async () => addButton().focus());
    await rerender({ refusal: { field: null, text: "Stage or revert the change to .gitmodules first." } });
    expect(document.querySelector('[data-slot="add-refusal"]')).toBe(live);
    expect(text(live)).toBe("Stage or revert the change to .gitmodules first.");
    expect(document.activeElement).toBe(addButton());
    await type(field("Path"), "lib/ui2");
    expect(text(live)).toBe("");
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
  const MANUAL = "Arbareto cannot check that every file in the folders came from this add. Save your own files, then delete each folder yourself.";
  const show = async (line: ReturnType<typeof addOutcome>) => (await render(<ManageLineView line={line} />)).host;

  test("a done add names the path", async () => {
    const line = addOutcome("lib/ui", STORED, ran("succeeded", { added: true, parts: { ...NONE, storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true } }));
    expect(line.text).toBe("Added submodule lib/ui. Commit the change to finish.");
    expect(line.path).toBe("lib/ui");
  });

  test("a failed add gives the exit code and the parts that a fresh read found. Without a leftovers record it offers no Remove leftovers", async () => {
    const host = await show(addOutcome("lib/ui", STORED, ran("failed", { added: false, exitCode: 128, parts: { ...NONE, storedRepository: true, folder: true }, outputTail: "fatal: x\n" })));
    expect(text(host)).toContain("Arbareto could not add the submodule lib/ui. Git exit code 128.");
    expect(text(host)).toContain("Arbareto found: the stored repository .git/modules/lib/ui, the folder lib/ui.");
    expect(text(host)).toContain(MANUAL);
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

  test("the sentence about the folders shows only after a Git step that left one of them", async () => {
    const details = (result: Record<string, unknown>) => addOutcome("lib/ui", STORED, ran("failed-with-effects", { added: false, ...result })).details;
    expect(details({ canceled: true, exitCode: null, parts: { ...NONE, storedRepository: true } })).toContain(MANUAL);
    expect(details({ exitCode: 128, parts: { ...NONE, indexEntry: true } })).not.toContain(MANUAL);
    expect(details({ parts: { ...NONE, folder: true } })).not.toContain(MANUAL);
  });

  test("a line with a record holds the token, and only the hook adds the button", () => {
    const line = addOutcome("lib/ui", STORED, ran("failed-with-effects", { added: false, exitCode: 128, leftovers: true, parts: { ...NONE, folder: true } }), "t1");
    expect(line.leftovers).toEqual({ token: "t1", path: "lib/ui" });
    expect(line.details).toEqual(["Arbareto found: the folder lib/ui."]);
    expect(addOutcome("lib/ui", STORED, ran("failed-with-effects", { added: false, exitCode: 128, parts: { ...NONE, folder: true } }), "t1").leftovers).toBeUndefined();
  });
});

// Spec FR-003, tasks.md T054: a linked worktree of the same repository can open during a run, and it gets its own repository ID.
describe("a repository switch during a run", () => {
  for (const [name, end, shown] of [["another repository shows no line of the run", "r2", 0], ["the repository of the run shows its line", "r1", 1]] as const) {
    test(name, async () => {
      const done = (result: object) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", result });
      const ran = Promise.withResolvers<object>();
      let progress: (event: object) => void = () => {};
      const bridge = {
        reviewWorkbench: async () => done({ action: "submodule-add", workbenchToken: "add-token", plan: { path: "lib/ui", relativeUrl: false, storedRepository: "s", recordedAbsent: [] } }),
        runWorkbench: (_t: unknown, _p: unknown, onProgress: (event: object) => void) => ((progress = onProgress), ran.promise),
      } as unknown as Parameters<typeof useSubmoduleManage>[0]["bridge"];
      let open: (id: string) => void = () => {};
      // The Workbench target is live: it names the shown repository, also for a run that started before the switch.
      let shownId = "r1";
      const Host = () => {
        const [id, setId] = useState("r1");
        open = (next) => ((shownId = next), setId(next));
        const m = useSubmoduleManage({ bridge, target: () => ({ repositoryId: shownId, repositoryGeneration: 1 }), repositoryId: id, blockedReason: null, running: false, onOperation: () => {}, onEnded: () => {}, onNested: () => {}, onDock: () => {}, onCancel: () => {} });
        return (
          <>
            <button onClick={(e) => m.startAdd(e.currentTarget)}>open</button>
            {m.addPanel}
            {m.lines.map((line) => (
              <ManageLineView key={line.key} line={line} />
            ))}
          </>
        );
      };
      await render(<Host />);
      await click(button("open"));
      await type(field("URL"), "https://example.invalid/ui.git");
      await type(field("Path"), "lib/ui");
      await click(addButton());
      await settle();
      await act(async () => open(end));
      if (end === "r2") {
        await click(button("open"));
        await type(field("URL"), "https://example.invalid/other.git");
        await act(async () => progress({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "running", counters: { percent: 40 }, stalled: false }));
        await settle();
        expect(field("URL").disabled).toBe(false);
        expect(document.querySelector('[data-slot="add-percent"]')).toBeNull();
      }
      await act(async () => ran.resolve(done({ action: "submodule-add", added: true, nested: false, parts: { storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true } })));
      await settle();
      expect(document.querySelectorAll('[data-slot="manage-line"]')).toHaveLength(shown);
      // The end of the run closes only the panel of its own repository.
      expect(document.querySelector('[data-slot="panel-foot"]') !== null).toBe(end === "r2");
      if (end === "r2") expect(field("URL").value).toBe("https://example.invalid/other.git");
    });
  }
});

describe("a close during the review of an add", () => {
  for (const [way, close] of [["Cancel", () => click(button("Cancel"))], ["Escape", () => press(document.activeElement!, "Escape")]] as const)
    test(`${way} runs nothing`, async () => {
      const review = Promise.withResolvers<object>();
      let runs = 0;
      const bridge = { reviewWorkbench: () => review.promise, runWorkbench: () => (runs++, new Promise(() => {})) } as unknown as Parameters<typeof useSubmoduleManage>[0]["bridge"];
      const Host = () => {
        const m = useSubmoduleManage({ bridge, target: () => ({ repositoryId: "r1", repositoryGeneration: 1 }), repositoryId: "r1", blockedReason: null, running: false, onOperation: () => {}, onEnded: () => {}, onNested: () => {}, onDock: () => {}, onCancel: () => {}, onTrustReads: () => {} } as unknown as Parameters<typeof useSubmoduleManage>[0]);
        return (
          <>
            <button onClick={(e) => m.startAdd(e.currentTarget)}>open</button>
            {m.addPanel}
          </>
        );
      };
      await render(<Host />);
      await click(button("open"));
      await type(field("URL"), "https://example.invalid/ui.git");
      await type(field("Path"), "lib/ui");
      await act(async () => button("Cancel").focus());
      await click(addButton());
      expect(field("URL").disabled).toBe(true);
      await close();
      expect(buttons("Cancel")).toHaveLength(0);
      await act(async () => review.resolve({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", result: { action: "submodule-add", workbenchToken: "add-token", plan: { path: "lib/ui", relativeUrl: false, storedRepository: "s", recordedAbsent: [] } } }));
      await settle();
      expect(runs).toBe(0);
    });

  test("the dropped review leaves the fields of a newer add locked", async () => {
    const reviews: PromiseWithResolvers<object>[] = [];
    const bridge = { reviewWorkbench: () => (reviews.push(Promise.withResolvers<object>()), reviews.at(-1)!.promise) } as unknown as Parameters<typeof useSubmoduleManage>[0]["bridge"];
    const Host = () => {
      const m = useSubmoduleManage({ bridge, target: () => ({ repositoryId: "r1", repositoryGeneration: 1 }), repositoryId: "r1", blockedReason: null, running: false, onOperation: () => {}, onEnded: () => {}, onNested: () => {}, onDock: () => {}, onCancel: () => {} } as unknown as Parameters<typeof useSubmoduleManage>[0]);
      return (
        <>
          <button onClick={(e) => m.startAdd(e.currentTarget)}>open</button>
          {m.addPanel}
        </>
      );
    };
    await render(<Host />);
    for (let i = 0; i < 2; i++) {
      if (i > 0) await click(button("Cancel"));
      await click(button("open"));
      await type(field("URL"), "https://example.invalid/ui.git");
      await type(field("Path"), "lib/ui");
      await click(addButton());
    }
    expect(reviews).toHaveLength(2);
    await act(async () => reviews[0]!.resolve({ requestId: crypto.randomUUID(), state: "failed", code: "GIT_FAILED" }));
    await settle();
    expect(field("URL").disabled).toBe(true);
  });
});

// Spec FR-019, plan.md D7, boards M2 and M7. The real hook runs against a scripted bridge.
describe("Remove leftovers", () => {
  const STORED = "C:/r/.git/modules/lib/ui";
  const NONE = { modulesSection: false, indexEntry: false, settingsSection: false };
  const FOLDERS = [{ kind: "folder", path: "lib/ui", fileCount: 1 }, { kind: "stored-repository", path: STORED, fileCount: 1200 }];
  const done = (state: string, extra: object) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state, ...extra });
  const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]');
  const lineText = () => text(document.querySelector('[data-slot="manage-line"], [data-slot="manage-refusal"]')!);
  const REMOVE = "Remove leftovers…";
  type Options = Parameters<typeof useSubmoduleManage>[0];
  const leftoversRun = (removed: boolean[], parts: object = NONE, files: object[] = [{ outcome: "recycled", count: 1201 }]) => ({ action: "submodule-leftovers", folders: FOLDERS.map((f, i) => ({ kind: f.kind, path: f.path, removed: removed[i] })), files, parts });

  // Submits an add that fails with both folders left. `review` and `run` answer the leftovers requests.
  async function failedAdd(o: { add?: object; review?: object; run?: object; wsl?: boolean } = {}) {
    const reviews: Record<string, unknown>[] = [];
    const runs: string[] = [];
    const operations: { texts?: readonly string[]; running?: string }[] = [];
    const bridge = {
      reviewWorkbench: async (_t: unknown, payload: Record<string, unknown>) => {
        reviews.push(payload);
        if (payload.action === "submodule-add") return o.add ?? done("succeeded", { result: { action: "submodule-add", workbenchToken: "add-token", plan: { path: "lib/ui", relativeUrl: false, storedRepository: STORED, recordedAbsent: ["folder", "stored-repository"] } } });
        return o.review ?? done("succeeded", { result: { action: "submodule-leftovers", workbenchToken: "left-token", plan: { folders: FOLDERS, wsl: o.wsl === true } } });
      },
      runWorkbench: async (_t: unknown, p: { workbenchToken: string }) => {
        runs.push(p.workbenchToken);
        if (p.workbenchToken === "add-token") return done("failed-with-effects", { code: "FAILED_WITH_EFFECTS", result: { action: "submodule-add", added: false, leftovers: true, exitCode: 128, nested: false, parts: { storedRepository: true, folder: true, ...NONE } } });
        return o.run ?? done("succeeded", { result: leftoversRun([true, true]) });
      },
    } as unknown as Options["bridge"];
    let blocked: (reason: string | null) => void = () => {};
    const Host = () => {
      const [reason, setReason] = useState<string | null>(null);
      blocked = setReason;
      const m = useSubmoduleManage({ bridge, target: () => ({ repositoryId: "r1", repositoryGeneration: 1 }), repositoryId: "r1", blockedReason: reason, running: false, onOperation: (op) => void operations.push(op as never), onEnded: () => {}, onNested: () => {}, onDock: () => {}, onCancel: () => {} });
      return (
        <>
          <button onClick={(e) => m.startAdd(e.currentTarget)}>open</button>
          {m.addPanel}
          {m.lines.map((line) => (
            <ManageLineView key={line.key} line={line} />
          ))}
          {m.overlays}
        </>
      );
    };
    await render(<Host />);
    await click(button("open"));
    await type(field("URL"), "https://example.invalid/ui.git");
    await type(field("Path"), "lib/ui");
    await click(addButton());
    await settle();
    return { reviews, runs, operations, block: (reason: string | null) => act(async () => blocked(reason)) };
  }
  const openDialog = async () => {
    const opener = button(REMOVE);
    await act(async () => opener.focus());
    await click(opener);
    await settle();
  };

  test("the line of a failed add offers it. The modal names each folder with its count, and Cancel has the first focus", async () => {
    const h = await failedAdd();
    expect(lineText()).toContain("Arbareto could not add the submodule lib/ui. Git exit code 128.");
    await openDialog();
    expect(h.reviews.at(-1)).toEqual({ action: "submodule-leftovers", addReviewToken: "add-token" });
    expect(text(dialog()!)).toContain("Remove the leftovers of the add?");
    expect(text(dialog()!)).toContain("Arbareto moves these folders to the Recycle Bin:");
    expect(text(dialog()!)).not.toContain("WSL");
    expect([...dialog()!.querySelectorAll('[data-slot="leftovers-folders"] li')].map((li) => text(li))).toEqual(["lib/ui (1 file)", `${STORED} (1,200 files)`]);
    const cancel = button("Cancel", dialog()!);
    const remove = button("Remove leftovers", dialog()!);
    expect(document.activeElement).toBe(cancel);
    expect(remove.dataset.danger).toBe("true");
    await click(cancel);
    await settle();
    expect(dialog()).toBeNull();
    expect(h.runs).toEqual(["add-token"]);
    expect(document.activeElement).toBe(button(REMOVE));
  });

  test("in WSL the modal says that the folders have no Recycle Bin", async () => {
    await failedAdd({ wsl: true });
    await openDialog();
    expect(text(dialog()!)).toContain("Arbareto deletes these folders:");
    expect(text(dialog()!)).toContain("Files in a WSL distro have no Recycle Bin.");
    expect(text(dialog()!)).not.toContain("moves these folders");
  });

  test("a confirmed remove runs the leftovers token, names the parts that stay, and gives the focus to its line", async () => {
    const h = await failedAdd({ run: done("succeeded", { result: leftoversRun([true, true], { modulesSection: true, indexEntry: true, settingsSection: true }) }) });
    await openDialog();
    await click(button("Remove leftovers", dialog()!));
    await settle();
    expect(h.runs).toEqual(["add-token", "left-token"]);
    expect(h.operations.at(-1)!.texts).toEqual(["Remove leftovers", "Remove leftovers", "Remove leftovers details"]);
    expect(lineText()).toBe("Arbareto removed the leftovers.These parts stay: the .gitmodules section, the index entry, the repository settings entry.");
    expect(document.activeElement).toBe(document.querySelector('[data-slot="manage-line"]'));
  });

  test("files that Windows deleted permanently show the 005 Delete text. In WSL the confirmation already said it", async () => {
    const run = done("succeeded", { result: leftoversRun([true, true], NONE, [{ outcome: "deleted", count: 1201 }]) });
    for (const [wsl, line] of [[false, "Deleted 1,201 files permanently."], [true, "Arbareto removed the leftovers."]] as const) {
      await failedAdd({ run, wsl });
      await openDialog();
      await click(button("Remove leftovers", dialog()!));
      await settle();
      expect(lineText()).toBe(line);
      for (const unmount of roots.splice(0)) await unmount();
    }
  });

  test("a partial remove names the folder that stays and each file outcome, and takes the button away", async () => {
    await failedAdd({ run: done("failed-with-effects", { code: "FAILED_WITH_EFFECTS", result: leftoversRun([true, false], NONE, [{ outcome: "recycled", count: 3 }, { outcome: "deleted", count: 2 }, { outcome: "changed", count: 1 }]) }) });
    await openDialog();
    await click(button("Remove leftovers", dialog()!));
    await settle();
    expect(lineText()).toContain("Arbareto did not remove all leftovers.");
    expect(lineText()).toContain("Delete finished: 3 moved to the Recycle Bin, 2 deleted, 1 changed.");
    expect(lineText()).toContain(`Arbareto found: the stored repository ${STORED}.`);
    expect(lineText()).not.toContain(REMOVE);
  });

  test("a refused review shows its reason and no modal. No leftovers takes the button away", async () => {
    for (const [response, line] of [
      [{ code: "STALE_SELECTION" }, "The leftovers of lib/ui changed after the failed add. Arbareto deleted nothing. Delete them yourself."],
      [{ code: "WORKBENCH_UNAVAILABLE", result: { reason: "unreadable" } }, "Arbareto cannot read a file in the leftovers of lib/ui. Delete them yourself."],
    ] as const) {
      await failedAdd({ review: done("failed", response) });
      await openDialog();
      expect(dialog()).toBeNull();
      expect(lineText()).toContain(line);
      expect(button(REMOVE)).toBeDefined();
      for (const unmount of roots.splice(0)) await unmount();
    }
    await failedAdd({ review: done("failed", { code: "UNKNOWN_TARGET" }) });
    await openDialog();
    expect(lineText()).not.toContain(REMOVE);
  });

  test("a blocked repository shows the button unavailable with the reason, and a click sends no review", async () => {
    const h = await failedAdd();
    await h.block(BUSY);
    expect(unavailable(button(REMOVE))).toBe(true);
    expect(describedText(button(REMOVE))).toBe(BUSY);
    await click(button(REMOVE));
    expect(h.reviews.length).toBe(1);
  });

  test("T053: a refused Add review gives the focus to its field after the panel unlocks it", async () => {
    await failedAdd({ add: done("failed", { code: "UNSUPPORTED_SUBMODULE", result: { reason: "folder-exists", path: "lib/ui" } }) });
    expect(describedText(field("Path"))).toBe(FOLDER_EXISTS);
    expect(document.activeElement).toBe(field("Path"));
    expect(field("Path").disabled).toBe(false);
  });

  test("Esc in the modal removes nothing", async () => {
    const calls = { confirms: 0, cancels: 0 };
    await render(<LeftoversConfirm plan={{ folders: FOLDERS as never, wsl: false }} onConfirm={() => void calls.confirms++} onCancel={() => void calls.cancels++} />);
    await press(document.activeElement!, "Escape");
    expect(calls).toEqual({ confirms: 0, cancels: 1 });
  });
});
