// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { latinKeyCode } from "./key-codes";

// tasks.md T051 (feature 013, WP5a). Spec FR-049, FR-051. Plan D11: action-menu.tsx gains submenus and radio items with keyboard open and close.

printOrigin("../../src/frontend/components/action-menu.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { ActionMenu } = await import("../../src/frontend/components/action-menu");
const { TooltipProvider } = await import("../../src/frontend/components/ui/tooltip");
type Groups = Parameters<typeof ActionMenu>[0]["groups"];

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
const roots: { unmount(): void }[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const ran: string[] = [];
const ADDED = "This commit added the file. Its parent has no version.";
function groups(sort: { value: string; onChange(value: string): void }): Groups {
  return [
    [
      {
        label: "Open with difftool",
        keys: { aria: "F3", text: "F3" },
        keyTip: true,
        onSelect: () => ran.push("parent-commit"),
        items: [
          { label: "Parent → this commit", keys: { aria: "F3", text: "F3" }, onSelect: () => ran.push("parent-commit") },
          { label: "Parent → working file", keys: { aria: "Alt+F3", text: "Alt+F3" }, reason: ADDED, onSelect: () => ran.push("parent-working") },
          { label: "This commit → working file", keys: { aria: "Shift+Alt+F3", text: "Shift+Alt+F3" }, onSelect: () => ran.push("commit-working") },
        ],
      },
      { label: "Edit working file", keys: { aria: "F4", text: "F4" }, keyTip: true, onSelect: () => ran.push("edit") },
      // A 001 to 012 item keeps its key column and gets no key tooltip (013 FR-051 covers new items only).
      { label: "Older item", keys: { aria: "F9", text: "F9" }, onSelect: () => ran.push("older") },
    ],
    [
      {
        label: "Sort and group by",
        clickOpens: true,
        onSelect: () => {},
        radio: {
          value: sort.value,
          options: [
            { value: "path tree", label: "Path, tree" },
            { value: "path flat", label: "Path, flat" },
            { value: "extension tree", label: "Extension, tree" },
          ],
          onChange: sort.onChange,
        },
      },
    ],
  ];
}

async function mount(byKey = true) {
  ran.length = 0;
  const chosen: string[] = [];
  let open = true;
  const anchor = document.body.appendChild(document.createElement("button"));
  anchor.textContent = "row";
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  roots.push(root);
  const render = () =>
    root.render(
      <TooltipProvider>
        <ActionMenu label="src/a.txt" groups={groups({ value: "path tree", onChange: (v) => chosen.push(v) })} open={open} anchor={anchor} byKey={byKey} onOpenChange={(next) => ((open = next), render())} finalFocus={() => anchor} />
      </TooltipProvider>,
    );
  await act(async () => render());
  await settle();
  return { chosen, isOpen: () => open, anchor };
}

const menus = () => [...document.querySelectorAll<HTMLElement>('[role="menu"]')];
const trigger = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.querySelector('[data-slot="menu-label"]')?.textContent === label)!;
const press = async (target: Element, k: string, init: KeyboardEventInit = {}) => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: k, code: k, keyCode: latinKeyCode(k), bubbles: true, cancelable: true, ...init })));
  await settle();
};
const focusOn = async (element: HTMLElement) => {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true }));
    element.focus();
  });
  await settle();
};
const submenuLabels = () => [...(menus()[1]?.querySelectorAll('[role="menuitem"], [role="menuitemradio"]') ?? [])].map((i) => i.querySelector('[data-slot="menu-label"]')?.textContent ?? i.textContent);

describe("submenus (plan D11, spec FR-051)", () => {
  test("ArrowRight opens the submenu and focuses its first item; ArrowLeft closes it and focus returns to the parent item", async () => {
    await mount();
    const parent = trigger("Open with difftool");
    expect(parent.getAttribute("aria-haspopup")).toBe("menu");
    await focusOn(parent);
    await press(parent, "ArrowRight");
    expect(menus()).toHaveLength(2);
    expect(submenuLabels()).toEqual(["Parent → this commit", "Parent → working file", "This commit → working file"]);
    expect(document.activeElement?.textContent).toContain("Parent → this commit");
    await press(document.activeElement!, "ArrowLeft");
    expect(menus()).toHaveLength(1);
    expect(document.activeElement).toBe(trigger("Open with difftool"));
  });

  test("Enter opens the submenu, runs nothing, and focuses its first item; Escape closes only the submenu and focus returns to the parent item", async () => {
    await mount();
    const parent = trigger("Open with difftool");
    await focusOn(parent);
    await press(parent, "Enter");
    expect(menus()).toHaveLength(2);
    expect(ran).toEqual([]);
    expect(menus()[1]!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toContain("Parent → this commit");
    await press(document.activeElement!, "Escape");
    expect(menus()).toHaveLength(1);
    expect(document.activeElement).toBe(trigger("Open with difftool"));
  });

  test("a pointer click on the submenu item runs its own action (spec FR-009) and closes the menu", async () => {
    const m = await mount(false);
    await act(async () => void trigger("Open with difftool").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
    await settle();
    expect(ran).toEqual(["parent-commit"]);
    expect(m.isOpen()).toBe(false);
  });

  test("an item of the submenu runs its action; an unavailable item shows its reason and runs nothing", async () => {
    await mount();
    const parent = trigger("Open with difftool");
    await focusOn(parent);
    await press(parent, "ArrowRight");
    const unavailable = trigger("Parent → working file");
    expect(unavailable.getAttribute("aria-disabled")).toBe("true");
    expect(unavailable.querySelector('[data-slot="menu-reason"]')?.textContent).toBe(ADDED);
    await act(async () => unavailable.click());
    await settle();
    expect(ran).toEqual([]);
    await act(async () => trigger("This commit → working file").click());
    await settle();
    expect(ran).toEqual(["commit-working"]);
  });
});

describe("radio items (plan D10 Sort and group by)", () => {
  test("the radio items show the checked state with aria-checked; a choice reports its value", async () => {
    const m = await mount();
    const parent = trigger("Sort and group by");
    await focusOn(parent);
    await press(parent, "ArrowRight");
    const radios = [...menus()[1]!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(radios.map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([
      ["Path, tree", "true"],
      ["Path, flat", "false"],
      ["Extension, tree", "false"],
    ]);
    await act(async () => radios[2]!.click());
    await settle();
    expect(m.chosen).toEqual(["extension tree"]);
  });
});

describe("tooltips with keys (spec FR-051)", () => {
  const tip = () => document.querySelector('[data-slot="tooltip-content"]:not([data-ending-style])')?.textContent ?? null;
  const hover = async (element: HTMLElement) => {
    await act(async () => {
      element.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
      element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      element.dispatchEvent(new MouseEvent("mouseenter"));
      element.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
    // Base UI Tooltip OPEN_DELAY is 600 ms (tooltip/utils/constants).
    await act(async () => void (await new Promise((done) => setTimeout(done, 700))));
  };
  const leave = async (element: HTMLElement) => {
    await act(async () => {
      element.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
      element.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      element.dispatchEvent(new MouseEvent("mouseleave"));
    });
    await settle();
  };

  test("a new item with a key gets a tooltip with its label and key on pointer hover, and none on keyboard focus", async () => {
    await mount();
    // A focus tooltip would be an open child of the menu tree and would take the first Escape.
    await focusOn(trigger("Edit working file"));
    expect(tip()).toBeNull();
    for (const [label, text] of [["Edit working file", "Edit working file (F4)"], ["Open with difftool", "Open with difftool (F3)"]] as const) {
      await hover(trigger(label));
      expect(tip()).toBe(text);
      await leave(trigger(label));
    }
    await hover(trigger("Older item"));
    expect(tip()).toBeNull();
  });

  test("the accessible name stays the label: the key goes to aria-keyshortcuts", async () => {
    await mount();
    const edit = trigger("Edit working file");
    expect(edit.getAttribute("aria-keyshortcuts")).toBe("F4");
    expect(edit.querySelector('[data-slot="dropdown-menu-shortcut"]')?.getAttribute("aria-hidden")).toBe("true");
  });
});
