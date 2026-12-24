// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act, useState, type Dispatch, type SetStateAction } from "react";
import { ServiceEvent } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { button, buttons, click, press, settle, text } from "./sync-fake";

// Feature 027 tasks.md T036 (with the G7 and G8 additions of 2026-12-14). Spec FR-024 to FR-026. Plan.md D7 and "Texts" (Status line). Data-model §3 and §4. Contract Δ1.

printOrigin("../../src/frontend/status/BackgroundFetchStatus.tsx", import.meta.dir);
printOrigin("../../src/frontend/status/OperationStatus.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { OperationStatus } = await import("../../src/frontend/status/OperationStatus");
const { backgroundLine } = await import("../../src/frontend/status/BackgroundFetchStatus");
type Props = Parameters<typeof OperationStatus>[0];

const REPO = fixtureId(1);
const AT = "2026-12-11T14:32:05Z";
// plan.md "Texts": a short local time, for example 14:32. A fixed zone and locale keep the case independent of the host.
const TIME = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });
const OUT_A = "fatal: unable to access 'https://git.example.invalid/a.git/'\n";
const OUT_B = "fatal: could not read from remote repository\n";
const event = (fields: Record<string, unknown>) => ServiceEvent.parse({ type: "backgroundFetch", repositoryId: REPO, at: AT, ...fields });
const failure = (remote: string, output: string, exitCode?: number) => ({ remote, output, ...(exitCode === undefined ? {} : { exitCode }) });
const failed = (failures: ReturnType<typeof failure>[], fields: Record<string, unknown> = {}) => event({ outcome: "failed", ...failures[0], failures, ...fields });

// plan.md "Texts", Status line: each text of the list, singular and plural.
const LINES: [name: string, event: unknown, line: string | null][] = [
  ["running", event({ outcome: "running", remote: "origin" }), "Fetching origin in the background…"],
  ["fetched, 3 changed", event({ outcome: "fetched", remote: "origin", changed: 3 }), "Background fetch at 14:32: 3 references changed."],
  ["fetched, 1 changed", event({ outcome: "fetched", remote: "origin", changed: 1 }), "Background fetch at 14:32: 1 reference changed."],
  ["fetched, no change", event({ outcome: "fetched", remote: "origin", changed: 0 }), "Background fetch at 14:32: no change."],
  ["fetched, 1 remote skipped", event({ outcome: "fetched", changed: 2, skipped: [{ remote: "hg", reason: "remote-helper" }] }), "Background fetch at 14:32: 2 references changed. 1 remote skipped."],
  ["failed, one remote", failed([failure("origin", OUT_A, 128)]), "Background fetch of origin failed at 14:32."],
  ["failed, two remotes", failed([failure("origin", OUT_A, 128), failure("backup", OUT_B)]), "Background fetch of 2 remotes failed at 14:32."],
  ["failed, 2 remotes skipped", failed([failure("origin", OUT_A, 128)], { skipped: [{ remote: "hg", reason: "remote-helper" }, { remote: "old", reason: "scheme" }] }), "Background fetch of origin failed at 14:32. 2 remotes skipped."],
  ["stopped", event({ outcome: "stopped", remote: "origin" }), "Background fetch stopped for another Git action."],
  ["paused offline", event({ outcome: "paused", reason: "offline" }), "Background fetch paused. Windows reports no internet connection."],
  ["paused cost-unknown", event({ outcome: "paused", reason: "cost-unknown" }), "Background fetch paused. Windows reports no network cost."],
  ["paused metered", event({ outcome: "paused", reason: "metered" }), "Background fetch paused. The network connection is metered."],
  ["paused hidden", event({ outcome: "paused", reason: "hidden" }), null],
  ["paused unsupported", event({ outcome: "paused", reason: "unsupported" }), null],
  ["skip trust", event({ outcome: "skipped", reason: "trust" }), "Background fetch skipped. This repository needs a trust approval. Select Fetch to approve."],
  ["skip review", event({ outcome: "skipped", reason: "review" }), "Background fetch skipped. Select Fetch to see the reason."],
  ["skip helper", event({ outcome: "skipped", reason: "helper", value: "wincred" }), "Background fetch skipped. The credential helper wincred can open a sign-in window."],
  ["skip helper without a value", event({ outcome: "skipped", reason: "helper" }), "Background fetch skipped: a credential.helper setting has no value."],
  ["skip remote-helper", event({ outcome: "skipped", remote: "hg", reason: "remote-helper" }), "Background fetch skipped hg. Git starts a remote helper program for it."],
  ["skip scheme", event({ outcome: "skipped", remote: "old", reason: "scheme" }), "Background fetch skipped old. Arbareto cannot fetch this URL type in the background."],
  ["skip ssh-program", event({ outcome: "skipped", remote: "origin", reason: "ssh-program" }), "Background fetch skipped origin. A custom SSH program can ask for input."],
  ["skip putty", event({ outcome: "skipped", remote: "origin", reason: "putty" }), "Background fetch skipped origin. PuTTY can ask for a key passphrase."],
  ["skip git-proxy", event({ outcome: "skipped", remote: "daemon", reason: "git-proxy" }), "Background fetch skipped daemon. A Git proxy program can ask for input."],
  ["skip connection", event({ outcome: "skipped", remote: "origin", reason: "connection" }), "Background fetch skipped origin. Check its URL and connection settings, then select Fetch."],
  [
    "all skipped, 2 remotes",
    event({ outcome: "skipped", remote: "hg", reason: "remote-helper", skipped: [{ remote: "hg", reason: "remote-helper" }, { remote: "old", reason: "scheme" }] }),
    "Background fetch skipped hg. Git starts a remote helper program for it. 2 remotes skipped.",
  ],
  [
    "all skipped, 3 remotes",
    event({ outcome: "skipped", remote: "origin", reason: "putty", skipped: [{ remote: "origin", reason: "putty" }, { remote: "hg", reason: "remote-helper" }, { remote: "old", reason: "scheme" }] }),
    "Background fetch skipped origin. PuTTY can ask for a key passphrase. 3 remotes skipped.",
  ],
];

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});

type Fields = Pick<Props, "operation" | "background">;
async function mount(fields: Partial<Fields> = {}) {
  let set!: Dispatch<SetStateAction<Fields>>;
  const bridge = contractChecked({ cancel: () => new Promise(() => {}), getOperation: () => new Promise(() => {}) }) as never;
  function Harness() {
    const [props, setProps] = useState<Fields>({ operation: null, background: null, ...fields });
    set = setProps;
    return (
      <>
        <button type="button" data-double="outside">
          Outside
        </button>
        <OperationStatus
          bridge={bridge}
          operation={props.operation}
          worktreeRoot="C:\\work\\sample"
          head={null}
          trusted={false}
          panel="details"
          modalOpen={false}
          refusal={null}
          onFocusMessageField={() => {}}
          onClearMessage={() => {}}
          onRefresh={() => {}}
          background={props.background}
          backgroundTime={TIME}
        />
      </>
    );
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<Harness />));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return {
    set: async (next: Partial<Fields>) => {
      await act(async () => set((props) => ({ ...props, ...next })));
      await settle();
    },
  };
}

const line = () => document.querySelector<HTMLElement>('[data-slot="background-line"] [role="status"]')!;
const details = () => document.querySelector<HTMLElement>('[data-slot="background-details"]');

describe("status line texts (T036)", () => {
  for (const [name, e, expected] of LINES) {
    test(`${name}: ${expected ?? "no line"}`, () => {
      expect(backgroundLine(e, TIME)?.text ?? null).toBe(expected);
    });
  }

  test("the line renders the text in its own polite status region", async () => {
    for (const [name, e, expected] of LINES) {
      await mount({ background: e });
      expect([name, text(line())]).toEqual([name, expected ?? ""]);
      expect(line().getAttribute("role")).toBe("status");
      await unmounts.pop()!();
    }
  });
});

describe("status line layout and behavior (T036)", () => {
  test("the background line has its own area to the right of the operation line", async () => {
    await mount({ background: event({ outcome: "fetched", changed: 3 }) });
    const footer = document.querySelector("footer")!;
    const regions = [...footer.querySelectorAll('[role="status"]')];
    const own = line();
    expect(regions.indexOf(own)).toBeGreaterThan(0);
    // The operation line comes first in the footer, the background line after it.
    expect(regions[0]!.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(regions[0]!.contains(own)).toBe(false);
  });

  test("each outcome has its own icon: a failure in red, a pause and a skip in the warning colour", async () => {
    const icons: Record<string, string | null> = {};
    for (const e of [
      event({ outcome: "running", remote: "origin" }),
      event({ outcome: "fetched", changed: 1 }),
      failed([failure("origin", OUT_A, 128)]),
      event({ outcome: "stopped" }),
      event({ outcome: "paused", reason: "metered" }),
      event({ outcome: "skipped", reason: "review" }),
    ]) {
      await mount({ background: e });
      const svg = line().querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg!.getAttribute("aria-hidden")).toBe("true");
      icons[line().getAttribute("data-outcome")!] = svg!.getAttribute("class");
      await unmounts.pop()!();
    }
    expect(Object.keys(icons).sort()).toEqual(["failed", "fetched", "paused", "running", "skipped", "stopped"]);
    expect(icons.failed).toContain("text-removed");
    expect(icons.paused).toContain("text-warning");
    expect(icons.skipped).toContain("text-warning");
  });

  test("the running line has no Cancel", async () => {
    await mount({ background: event({ outcome: "running", remote: "origin" }) });
    expect(text(line())).toBe("Fetching origin in the background…");
    expect(buttons("Cancel")).toEqual([]);
  });

  test("a new line replaces the earlier line, and no line moves focus", async () => {
    const m = await mount();
    const outside = document.querySelector<HTMLElement>('[data-double="outside"]')!;
    outside.focus();
    await m.set({ background: event({ outcome: "running", remote: "origin" }) });
    expect(document.activeElement).toBe(outside);
    await m.set({ background: failed([failure("origin", OUT_A, 128)]) });
    expect(document.activeElement).toBe(outside);
    expect(text(line())).toBe("Background fetch of origin failed at 14:32.");
    expect(text(document.querySelector("footer")!)).not.toContain("Fetching origin in the background…");
    await m.set({ background: event({ outcome: "fetched", changed: 0 }) });
    expect(text(line())).toBe("Background fetch at 14:32: no change.");
    expect(document.activeElement).toBe(outside);
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
  });

  test('the Details button shows "Details" and has the accessible name "Background fetch details"', async () => {
    await mount({ background: failed([failure("origin", OUT_A, 128)]) });
    const details = button("Background fetch details");
    expect(text(details)).toBe("Details");
    expect(details.getAttribute("aria-expanded")).toBe("false");
  });

  test("a line without failures or skipped remotes has no Details", async () => {
    await mount({ background: event({ outcome: "fetched", changed: 3 }) });
    expect(buttons("Background fetch details")).toEqual([]);
  });
});

describe("Details (T036, G7 and G8)", () => {
  const FULL = failed([failure("origin", OUT_A, 128), failure("backup", OUT_B)], { skipped: [{ remote: "hg", reason: "remote-helper" }, { remote: "old", reason: "scheme" }] });

  test("Details list each failure with its heading and output, then each skipped remote with its heading and skip line, in fetch order", async () => {
    await mount({ background: FULL });
    await click(button("Background fetch details"));
    const view = details()!;
    expect(view.getAttribute("aria-label")).toBe("Background fetch details");
    expect([...view.querySelectorAll("h3")].map((h) => text(h))).toEqual(["Background fetch of origin, Git exit code 128", "Background fetch of backup", "Background fetch of hg", "Background fetch of old"]);
    expect([...view.querySelectorAll("pre")].map((p) => p.textContent)).toEqual([OUT_A, OUT_B]);
    expect([...view.querySelectorAll("p")].map((p) => text(p))).toEqual([
      "Background fetch skipped hg. Git starts a remote helper program for it.",
      "Background fetch skipped old. Arbareto cannot fetch this URL type in the background.",
    ]);
    const order = [...view.querySelectorAll("h3, pre, p")].map((e) => e.tagName);
    expect(order).toEqual(["H3", "PRE", "H3", "PRE", "H3", "P", "H3", "P"]);
    expect(button("Background fetch details").getAttribute("aria-expanded")).toBe("true");
  });

  test("the all-skipped end line has Details with each skipped remote", async () => {
    await mount({ background: LINES.find(([name]) => name === "all skipped, 3 remotes")![1] });
    await click(button("Background fetch details"));
    expect([...details()!.querySelectorAll("p")].map((p) => text(p))).toEqual([
      "Background fetch skipped origin. PuTTY can ask for a key passphrase.",
      "Background fetch skipped hg. Git starts a remote helper program for it.",
      "Background fetch skipped old. Arbareto cannot fetch this URL type in the background.",
    ]);
  });

  // Orchestrator default 2026-12-14: a `helper` entry carries its own `value`, and each skipped entry starts with the heading of its remote.
  test("a helper skip in Details shows the helper of its own entry, and entries with the same skip line differ by their heading", () => {
    const fetched = event({
      outcome: "fetched",
      changed: 1,
      skipped: [
        { remote: "mirror", reason: "helper", value: "wincred" },
        { remote: "local", reason: "helper" },
        { remote: "a", reason: "trust" },
        { remote: "b", reason: "trust" },
        { remote: "c", reason: "review" },
      ],
    });
    expect(backgroundLine(fetched, TIME)!.details).toEqual([
      { kind: "skip", heading: "Background fetch of mirror", text: "Background fetch skipped. The credential helper wincred can open a sign-in window." },
      { kind: "skip", heading: "Background fetch of local", text: "Background fetch skipped: a credential.helper setting has no value." },
      { kind: "skip", heading: "Background fetch of a", text: "Background fetch skipped. This repository needs a trust approval. Select Fetch to approve." },
      { kind: "skip", heading: "Background fetch of b", text: "Background fetch skipped. This repository needs a trust approval. Select Fetch to approve." },
      { kind: "skip", heading: "Background fetch of c", text: "Background fetch skipped. Select Fetch to see the reason." },
    ]);
    const all = event({ outcome: "skipped", remote: "mirror", reason: "helper", value: "wincred", skipped: [{ remote: "mirror", reason: "helper", value: "wincred" }, { remote: "old", reason: "scheme" }] });
    expect(backgroundLine(all, TIME)!.text).toBe("Background fetch skipped. The credential helper wincred can open a sign-in window. 2 remotes skipped.");
  });

  // Orchestrator default 2026-12-14: open Details keep their event until Hide details or Escape, so focus never falls to the body.
  test("a new event while Details are open changes only the line; the view and the focus stay", async () => {
    const m = await mount({ background: FULL });
    await click(button("Background fetch details"));
    const hide = button("Hide details", details()!);
    hide.focus();
    await m.set({ background: event({ outcome: "running", remote: "origin" }) });
    expect(text(line())).toBe("Fetching origin in the background…");
    expect(details()).not.toBeNull();
    expect([...details()!.querySelectorAll("h3")].map((h) => text(h))[0]).toBe("Background fetch of origin, Git exit code 128");
    expect(document.activeElement).toBe(hide);
    await click(hide);
    expect(details()).toBeNull();
    // The running line has no Details button, so focus goes to the line.
    expect(document.activeElement).toBe(line());
  });

  test("a new event without Details keeps the Details button while the view is open, so focus stays on it", async () => {
    const m = await mount({ background: FULL });
    const open = button("Background fetch details");
    await click(open);
    open.focus();
    await m.set({ background: event({ outcome: "running", remote: "origin" }) });
    expect(button("Background fetch details")).toBe(open);
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(open);
  });

  test('"Hide details" closes the view and returns focus to the Details button', async () => {
    await mount({ background: FULL });
    await click(button("Background fetch details"));
    const hide = button("Hide details", details()!);
    hide.focus();
    await click(hide);
    expect(details()).toBeNull();
    expect(document.activeElement).toBe(button("Background fetch details"));
  });

  test("Escape in the view closes it and returns focus to the Details button", async () => {
    await mount({ background: FULL });
    await click(button("Background fetch details"));
    const hide = button("Hide details", details()!);
    hide.focus();
    await press(hide, "Escape");
    expect(details()).toBeNull();
    expect(document.activeElement).toBe(button("Background fetch details"));
  });

  test("opening Details moves no focus", async () => {
    await mount({ background: FULL });
    const open = button("Background fetch details");
    open.focus();
    await click(open);
    expect(document.activeElement).toBe(open);
  });
});
