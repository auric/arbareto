// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

// tasks.md T059 (feature 013, WP5b). Story US4. Spec FR-036, FR-038. Plan D8 "Dialog", D12 "Rename dialog" (board 15).

printOrigin("../../src/frontend/history/RenameDialog.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { RenameDialog } = await import("../../src/frontend/history/RenameDialog");

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
const roots: { unmount(): void }[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(answer: (to: string) => Promise<string | null> = async () => null) {
  const asked: string[] = [];
  const canceled: number[] = [];
  const opener = document.body.appendChild(document.createElement("button"));
  opener.textContent = "row";
  opener.focus();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  roots.push(root);
  let open = true;
  const render = () =>
    root.render(
      open ? (
        <RenameDialog
          from="src/app.ts"
          onRename={(to) => (asked.push(to), answer(to))}
          onCancel={() => {
            canceled.push(1);
            open = false;
            render();
          }}
          finalFocus={() => opener}
        />
      ) : null,
    );
  await act(async () => render());
  await settle();
  return { asked, canceled, opener };
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const field = () => dialog()!.querySelector<HTMLInputElement>("input")!;
const button = (label: string) => [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === label)!;
const type = async (value: string) => {
  await act(async () => {
    const input = field();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};
const press = async (target: Element, key: string) => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true })));
  await settle();
};

describe("Rename / move dialog (board 15)", () => {
  test("the title, the New path field prefilled with the path, the line, and the buttons Cancel and Rename", async () => {
    await mount();
    const d = dialog()!;
    const title = d.querySelector(`#${CSS.escape(d.getAttribute("aria-labelledby") ?? "")}`);
    expect(title?.textContent).toBe("Rename / move");
    expect(field().value).toBe("src/app.ts");
    expect(field().getAttribute("aria-label") ?? d.querySelector(`label[for="${field().id}"]`)?.textContent).toBe("New path");
    expect(d.textContent).toContain("Staged and unstaged changes move with the file.");
    expect([...d.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Cancel", "Rename"]);
    expect(document.activeElement).toBe(field());
  });

  test("Enter in the field runs the review with the new path", async () => {
    const m = await mount();
    await type("src/main.ts");
    await press(field(), "Enter");
    expect(m.asked).toEqual(["src/main.ts"]);
  });

  test("Enter during an IME composition sends nothing (spec FR-052; review T074 finding 2)", async () => {
    const m = await mount();
    await type("src/main.ts");
    await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true })));
    await settle();
    expect(m.asked).toEqual([]);
  });

  test("Rename runs the review", async () => {
    const m = await mount();
    await type("docs/app.ts");
    await act(async () => button("Rename").click());
    await settle();
    expect(m.asked).toEqual(["docs/app.ts"]);
  });

  test("the service refusal shows its reason in the dialog, and the dialog stays", async () => {
    await mount(async () => "src/config.ts exists already.");
    await type("src/config.ts");
    await press(field(), "Enter");
    expect(dialog()).not.toBeNull();
    const alert = dialog()!.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("src/config.ts exists already.");
    expect(field().getAttribute("aria-describedby")).toContain(alert!.id);
  });

  test("Escape cancels and returns the focus to the opener", async () => {
    const m = await mount();
    await press(field(), "Escape");
    expect(m.canceled.length).toBeGreaterThan(0);
    expect(m.asked).toEqual([]);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(m.opener);
  });

  test("while the review runs, Escape and Cancel do not close the dialog, so the run cannot start after a cancel (review 017 finding 1)", async () => {
    let resolve: (refusal: string | null) => void = () => {};
    const m = await mount(() => new Promise((r) => (resolve = r)));
    await type("src/main.ts");
    await press(field(), "Enter");
    expect(m.asked).toEqual(["src/main.ts"]);
    await press(field(), "Escape");
    await act(async () => button("Cancel").click());
    await settle();
    expect(m.canceled).toEqual([]);
    expect(dialog()).not.toBeNull();
    // The field shows the path that runs, so an edit also waits.
    expect(field().readOnly).toBe(true);
    await act(async () => resolve("src/main.ts exists already."));
    await settle();
    expect(field().readOnly).toBe(false);
    await press(field(), "Escape");
    expect(m.canceled.length).toBeGreaterThan(0);
    expect(dialog()).toBeNull();
  });

  test("the field has a visible label New path (review 017 finding 13)", async () => {
    await mount();
    const label = dialog()!.querySelector(`label[for="${CSS.escape(field().id)}"]`);
    expect(field().id).not.toBe("");
    expect(label?.textContent).toBe("New path");
    expect(field().hasAttribute("aria-label")).toBe(false);
  });

  test("an empty path sends nothing", async () => {
    const m = await mount();
    await type("");
    await press(field(), "Enter");
    expect(m.asked).toEqual([]);
  });
});
