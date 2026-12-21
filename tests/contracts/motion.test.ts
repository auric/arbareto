// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// plan.md "Motion": the animated parts, and the reduced-motion rule that nothing moves or fades.

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

// tests/dom.ts: Base UI must first evaluate with a DOM, so the button module comes after registerDom().
registerDom();
const { buttonVariants } = await import("../../src/frontend/components/ui/button");
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ActionMenu } = await import("../../src/frontend/components/action-menu");
const { TooltipProvider } = await import("../../src/frontend/components/ui/tooltip");
printOrigin("../../src/frontend/components/action-menu.tsx", import.meta.dir);

const CSS_PATH = printOrigin("../../src/frontend/index.css", import.meta.dir);
const TABS_PATH = printOrigin("../../src/frontend/components/ui/tabs.tsx", import.meta.dir);
printOrigin("../../src/frontend/components/ui/button.tsx", import.meta.dir);
const css = readFileSync(CSS_PATH, "utf8");

const VARIANTS = ["default", "outline", "secondary", "ghost", "destructive", "link"] as const;
// The focus ring (outline, box-shadow, border color) must not transition, so it shows at once.
const TRANSITION = "transition-[background-color,color,translate]";

/** The slot selectors in the reduced-motion block. */
function reducedSlots(): string[] {
  const start = css.indexOf("@media (prefers-reduced-motion: reduce)");
  expect(start).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf("\n}", start));
  return [...block.matchAll(/\[data-slot="([^"]+)"\]/g)].map((m) => m[1]!);
}

describe("motion", () => {
  test("each button variant transitions only its fill, its text color, and its press offset", () => {
    for (const variant of VARIANTS) {
      const classes = buttonVariants({ variant }).split(/\s+/);
      expect(classes).not.toContain("transition-all");
      expect(classes).toContain(TRANSITION);
      expect(classes).toContain("duration-100");
      expect(classes).toContain("ease-(--ease-out)");
    }
  });

  test("the tab trigger transitions only its fill and its text color", () => {
    const source = readFileSync(TABS_PATH, "utf8");
    expect(source).not.toContain("transition-all");
    expect(source).toContain(`${TRANSITION} duration-100 ease-(--ease-out)`);
  });

  test("every slot that index.css or a shadcn button or tab animates is in the reduced-motion list", () => {
    const slots = reducedSlots();
    const outside = css.slice(0, css.indexOf("@media (prefers-reduced-motion: reduce)"));
    const animated = [...outside.matchAll(/\[data-slot="([^"]+)"\]\s*\{[^{}]*(?:transition|animation):(?!\s*none)/g)].map((m) => m[1]!);
    expect(animated).toContain("status-area");
    for (const slot of [...animated, "button", "tabs-trigger"]) expect(slots).toContain(slot);
  });
});

// Tailwind utilities sit in a cascade layer. An unlayered rule outranks every layered rule, so `[data-instant]` beats `data-open:animate-in`.
function instantRuleDepth(): number {
  const at = css.indexOf("[data-instant] {\r\n  animation: none;\r\n}");
  expect(at).toBeGreaterThan(-1);
  const before = css.slice(0, at);
  return before.split("{").length - before.split("}").length;
}

describe("a row menu that the keyboard opens shows at once (plan.md \"Motion\")", () => {
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
  const roots: { unmount(): void }[] = [];
  const popup = () => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]');
  async function mount(props: { byKey?: boolean; trigger?: boolean }) {
    const anchor = document.body.appendChild(document.createElement("button"));
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    roots.push(root);
    let open = props.trigger !== true;
    const render = () =>
      root.render(
        createElement(
          TooltipProvider,
          null,
          createElement(ActionMenu, {
            label: "row",
            groups: [[{ label: "Copy", onSelect: () => {} }, { label: "Sort", clickOpens: true, items: [{ label: "Name", onSelect: () => {} }], onSelect: () => {} }]],
            open,
            onOpenChange: (next: boolean) => ((open = next), render()),
            ...(props.trigger === true ? { trigger: createElement("button", { type: "button" }, "More") } : { anchor, byKey: props.byKey }),
          }),
        ),
      );
    await act(async () => render());
    await settle();
  }
  afterEach(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
    document.body.innerHTML = "";
  });

  test("the instant rule removes the animation outside every layer and media block", () => {
    expect(instantRuleDepth()).toBe(0);
  });

  test("Shift+F10 or the Menu key: the popup has data-instant, so the instant rule removes its enter animation", async () => {
    await mount({ byKey: true });
    expect(popup()!.hasAttribute("data-instant")).toBe(true);
    expect(popup()!.className).toContain("data-open:animate-in");
  });

  test("a right-click: the popup has no data-instant and keeps its enter animation", async () => {
    await mount({ byKey: false });
    expect(popup()).not.toBeNull();
    expect(popup()!.hasAttribute("data-instant")).toBe(false);
    expect(popup()!.className).toContain("data-open:animate-in");
  });

  // T433. Base UI gives an ArrowRight open the reason `list-navigation` and no instant type.
  const submenu = () => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-sub-content"]');
  const subTrigger = () => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-sub-trigger"]')!;
  const press = async (target: Element, key: string) => {
    await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true })));
    await settle();
  };
  const hover = async () => {
    await act(async () => {
      subTrigger().dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
      subTrigger().dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      subTrigger().dispatchEvent(new MouseEvent("mouseenter"));
      subTrigger().dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
    // Base UI SubmenuTrigger opens on hover after 100 ms.
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 300))));
  };

  test("ArrowRight on a submenu item: the submenu has data-instant", async () => {
    await mount({ byKey: true });
    await act(async () => subTrigger().focus());
    await press(subTrigger(), "ArrowRight");
    expect(submenu()).not.toBeNull();
    expect(submenu()!.hasAttribute("data-instant")).toBe(true);
    expect(submenu()!.className).toContain("data-open:animate-in");
  });

  test("a hover opens the submenu with its enter animation, also after a keyboard open", async () => {
    await mount({ byKey: true });
    await act(async () => subTrigger().focus());
    await press(subTrigger(), "ArrowRight");
    await press(document.activeElement!, "ArrowLeft");
    expect(submenu()).toBeNull();
    await hover();
    expect(submenu()).not.toBeNull();
    expect(submenu()!.hasAttribute("data-instant")).toBe(false);
  });

  test("Enter on a menu button keeps the Base UI data-instant value", async () => {
    await mount({ trigger: true });
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "More")!;
    await act(async () => void button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })));
    await settle();
    expect(popup()!.getAttribute("data-instant")).toBe("click");
  });
});
