// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { SyncSettings } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { click, settings, settle, text, type Call } from "./sync-fake";
import type { SettingsViewProps } from "../../src/frontend/settings/SettingsView";

// Feature 027 tasks.md T017 and T058 (settings part). Spec FR-001 to FR-005, FR-023. Plan.md D7 and "Texts" (Settings > Background fetch). Data-model §1. Contract Δ2.

printOrigin("../../src/frontend/settings/BackgroundFetchPage.tsx", import.meta.dir);
printOrigin("../../src/frontend/settings/SettingsView.tsx", import.meta.dir);
printOrigin("../../src/frontend/settings/SettingsDialog.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { SettingsView } = await import("../../src/frontend/settings/SettingsView");
const { createSpellingStore } = await import("../../src/frontend/spelling/store");

const HELP =
  "Arbareto fetches the active repository at this interval. It never asks for a password, a passphrase, or a trust approval in the background. It does not fetch on a metered connection or while the window is minimized. Programs from your SSH configuration can still wait for input.";
const SCOPE = "Arbareto setting for all repositories. Not stored in Git configuration.";
const RANGE = "Type a whole number from 5 to 1,440.";
const UNAVAILABLE = "Background fetch needs a network cost check. Arbareto does not have this check on this platform yet.";

type Background = { enabled: boolean; minutes: number; remotes: "default" | "all"; available: boolean };
const OFF: Background = { enabled: false, minutes: 15, remotes: "default", available: true };
const ok = (backgroundFetch: Background, fields: Record<string, unknown> = {}) => ({ requestId: fixtureId(40), state: "succeeded", result: SyncSettings.parse({ ...settings("pull"), ...fields, backgroundFetch }) });

// `readSyncSettings` answers from `app`. Every other call waits for the test.
function createDouble(app: unknown) {
  const calls: Call[] = [];
  const make =
    (operation: string) =>
    (...args: unknown[]) =>
      new Promise((resolve) => {
        const call: Call = { operation, args, done: false, resolve: (r) => void ((call.done = true), resolve(r)) };
        calls.push(call);
        if (operation === "readSyncSettings") setTimeout(() => call.resolve(app), 0);
      });
  const names = ["readSyncSettings", "setSshClient", "chooseSyncPath", "clearSyncPath", "launchPuttygen", "setDefaultPullAction", "setSwitchChoice", "setBackgroundFetch", "readGitSettings", "reviewWorkbench", "runWorkbench", "listDictionaries", "readDictionary", "downloadDictionary", "importDictionary", "removeDictionary", "setSpelling", "openLicenceLink", "cancel"];
  const bridge = contractChecked(Object.fromEntries(names.map((n) => [n, make(n)]))) as unknown as SettingsViewProps["bridge"];
  const of = (operation: string) => calls.filter((c) => c.operation === operation);
  return { bridge, calls, of, pending: (operation: string) => of(operation).find((c) => !c.done) };
}

const roots: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of roots.splice(0)) await unmount();
});
async function render(app: unknown = ok(OFF), page = "Background fetch") {
  const double = createDouble(app);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <SettingsView
        bridge={double.bridge}
        target={null}
        wslDistro={null}
        spelling={createSpellingStore()}
        repository={null}
        operationRunning={false}
        onOperation={() => {}}
        onEnded={() => {}}
        askTrust={async () => false}
        page={page}
        onClose={() => {}}
      />,
    ),
  );
  roots.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return double;
}

const content = () => document.querySelector<HTMLElement>('[data-section="pageContent"]')!;
const pageNames = () => [...document.querySelectorAll('[data-section="pageList"] [role="tab"]')].map((t) => text(t));
const labelled = (label: string) => {
  const found = [...content().querySelectorAll<HTMLLabelElement>("label")].find((l) => text(l) === label);
  if (found === undefined) throw new Error(`no label "${label}" in: ${text(content())}`);
  return (found.control ?? found.querySelector("input")) as HTMLInputElement;
};
const checkbox = () => labelled("Fetch in the background");
const minutes = () => labelled("Interval (minutes)");
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function enter(input: HTMLInputElement, init: KeyboardEventInit = {}) {
  await act(async () => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, ...init })));
  await settle();
}
async function answer(call: Call | undefined, response: unknown) {
  if (call === undefined) throw new Error("no pending call");
  await act(async () => call.resolve(response));
  await settle();
}

describe("Settings > Background fetch (T017)", () => {
  test('the page "Background fetch" follows "SSH" in the app pages', async () => {
    await render();
    const names = pageNames();
    expect(names[names.indexOf("SSH") + 1]).toBe("Background fetch");
  });

  test("the setting is a checkbox, not a switch, and it is off by default", async () => {
    await render();
    const box = checkbox();
    expect(box.type).toBe("checkbox");
    expect(box.getAttribute("role")).toBeNull();
    expect(content().querySelector('[role="switch"]')).toBeNull();
    expect(box.checked).toBe(false);
  });

  test("the page shows the help text and the scope note of plan.md", async () => {
    await render();
    expect(text(content())).toContain(HELP);
    expect(text(content())).toContain(SCOPE);
  });

  test("while the checkbox is off, the minutes field and the Remotes choices are unavailable", async () => {
    await render();
    expect(minutes().disabled).toBe(true);
    expect(minutes().value).toBe("15");
    expect(labelled("Default remote").disabled).toBe(true);
    expect(labelled("All remotes").disabled).toBe(true);
  });

  test("turning the checkbox on sends the full stored setting with enabled true", async () => {
    const double = await render();
    await click(checkbox());
    expect(double.of("setBackgroundFetch").map((c) => c.args[0])).toEqual([{ enabled: true, minutes: 15, remotes: "default" }]);
    await answer(double.pending("setBackgroundFetch"), ok({ ...OFF, enabled: true }));
    expect(checkbox().checked).toBe(true);
    expect(minutes().disabled).toBe(false);
  });

  test("Remotes is a radio group with Default remote selected; All remotes sends remotes all", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    const group = content().querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(text(document.getElementById(group.getAttribute("aria-labelledby")!)!)).toBe("Remotes");
    expect(labelled("Default remote").checked).toBe(true);
    expect(labelled("All remotes").checked).toBe(false);
    await click(labelled("All remotes"));
    expect(double.of("setBackgroundFetch").map((c) => c.args[0])).toEqual([{ enabled: true, minutes: 15, remotes: "all" }]);
  });

  for (const value of ["3", "4", "1441", "2000", "abc", "1.5", "-5", ""]) {
    test(`the minutes value "${value}" is refused with the range text and sends nothing`, async () => {
      const double = await render(ok({ ...OFF, enabled: true }));
      await type(minutes(), value);
      await enter(minutes());
      expect(text(content())).toContain(RANGE);
      expect(minutes().getAttribute("aria-invalid")).toBe("true");
      expect(text(document.getElementById(minutes().getAttribute("aria-describedby")!)!)).toBe(RANGE);
      expect(double.of("setBackgroundFetch")).toEqual([]);
    });
  }

  for (const [value, sent] of [
    ["5", 5],
    ["1440", 1440],
    ["030", 30],
  ] as const) {
    test(`Enter applies the minutes value "${value}"`, async () => {
      const double = await render(ok({ ...OFF, enabled: true }));
      await type(minutes(), value);
      await enter(minutes());
      expect(double.of("setBackgroundFetch").map((c) => c.args[0])).toEqual([{ enabled: true, minutes: sent, remotes: "default" }]);
      expect(text(content())).not.toContain(RANGE);
    });
  }

  test("leaving the minutes field applies its value", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    minutes().focus();
    await type(minutes(), "45");
    await act(async () => minutes().blur());
    await settle();
    expect(double.of("setBackgroundFetch").map((c) => c.args[0])).toEqual([{ enabled: true, minutes: 45, remotes: "default" }]);
  });

  test("a Remotes click while the minutes change runs waits for it and keeps both values", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    minutes().focus();
    await type(minutes(), "30");
    await act(async () => minutes().blur());
    await settle();
    await click(labelled("All remotes"));
    expect(double.of("setBackgroundFetch").map((c) => c.args[0])).toEqual([{ enabled: true, minutes: 30, remotes: "default" }]);
    await answer(double.pending("setBackgroundFetch"), ok({ ...OFF, enabled: true, minutes: 30 }));
    expect(double.of("setBackgroundFetch").map((c) => c.args[0])).toEqual([
      { enabled: true, minutes: 30, remotes: "default" },
      { enabled: true, minutes: 30, remotes: "all" },
    ]);
    await answer(double.pending("setBackgroundFetch"), ok({ ...OFF, enabled: true, minutes: 30, remotes: "all" }));
    expect(minutes().value).toBe("30");
    expect(labelled("All remotes").checked).toBe(true);
  });

  test("an Enter during an IME composition applies nothing", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    await type(minutes(), "30");
    await enter(minutes(), { isComposing: true });
    expect(double.of("setBackgroundFetch")).toEqual([]);
  });

  test("a shell refusal INVALID_REQUEST shows the range text", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    await type(minutes(), "30");
    await enter(minutes());
    await answer(double.pending("setBackgroundFetch"), { requestId: fixtureId(41), state: "rejected", code: "INVALID_REQUEST" });
    expect(text(content().querySelector('[role="alert"]')!)).toBe(RANGE);
  });

  const NOT_SAVED = { requestId: fixtureId(41), state: "rejected", code: "SETTINGS_NOT_SAVED" };
  const alert = () => text(content().querySelector('[role="alert"]')!);

  test("a failed save shows the stored values again with the failure text (track 41)", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    await type(minutes(), "30");
    await enter(minutes());
    await answer(double.pending("setBackgroundFetch"), NOT_SAVED);
    expect(minutes().value).toBe("15");
    expect(alert()).toBe("Arbareto could not save the setting. The setting did not change.");
    await click(labelled("All remotes"));
    await answer(double.pending("setBackgroundFetch"), NOT_SAVED);
    expect([labelled("Default remote").checked, labelled("All remotes").checked]).toEqual([true, false]);
    await click(checkbox());
    await answer(double.pending("setBackgroundFetch"), NOT_SAVED);
    expect(checkbox().checked).toBe(true);
  });

  test("a failed save keeps the minutes text that the user types after it (track 41)", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    await type(minutes(), "30");
    await enter(minutes());
    await type(minutes(), "45");
    await answer(double.pending("setBackgroundFetch"), NOT_SAVED);
    expect(minutes().value).toBe("45");
  });

  test("after a save and two failed saves in one queue, the field shows the stored minutes (track 41)", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    await type(minutes(), "30");
    await enter(minutes());
    await click(labelled("All remotes"));
    await type(minutes(), "45");
    await enter(minutes());
    await answer(double.pending("setBackgroundFetch"), ok({ ...OFF, enabled: true, minutes: 30 }));
    await answer(double.pending("setBackgroundFetch"), NOT_SAVED);
    await answer(double.pending("setBackgroundFetch"), NOT_SAVED);
    expect(double.of("setBackgroundFetch").map((c) => c.args[0])).toEqual([
      { enabled: true, minutes: 30, remotes: "default" },
      { enabled: true, minutes: 30, remotes: "all" },
      { enabled: true, minutes: 45, remotes: "default" },
    ]);
    expect(minutes().value).toBe("30");
  });

  test("a change after a save and a failed save does not write older minutes back (track 41)", async () => {
    const double = await render(ok({ ...OFF, enabled: true }));
    await type(minutes(), "30");
    await enter(minutes());
    await click(labelled("All remotes"));
    await click(checkbox());
    await answer(double.pending("setBackgroundFetch"), ok({ ...OFF, enabled: true, minutes: 30 }));
    await answer(double.pending("setBackgroundFetch"), NOT_SAVED);
    expect(double.of("setBackgroundFetch").at(-1)!.args[0]).toEqual({ enabled: false, minutes: 30, remotes: "default" });
  });

  test("a failed save of the switch choice shows the stored choice with the failure text (track 41)", async () => {
    const double = await render(ok(OFF, { switchChoice: "keep" }), "Branch switch");
    const [keep, stash] = [...content().querySelectorAll<HTMLInputElement>('[data-slot="switch-choice"] input')];
    expect(keep!.checked).toBe(true);
    await click(stash!);
    await answer(double.pending("setSwitchChoice"), NOT_SAVED);
    expect([keep!.checked, stash!.checked]).toEqual([true, false]);
    expect(alert()).toBe("Arbareto could not save the setting. The setting did not change.");
  });

  test("keyboard order: the checkbox, the minutes field, then one Tab stop for the Remotes group", async () => {
    await render(ok({ ...OFF, enabled: true }));
    const inputs = [...content().querySelectorAll<HTMLInputElement>('[data-slot="background-fetch"] input')];
    expect(inputs.map((i) => i.type)).toEqual(["checkbox", "text", "radio", "radio"]);
    // HTML radio button group: one Tab stop for radios with one name.
    expect(new Set(inputs.filter((i) => i.type === "radio").map((i) => i.name)).size).toBe(1);
    expect(inputs.some((i) => i.hasAttribute("tabindex"))).toBe(false);
  });

  test("without a network cost fact, the checkbox is unavailable and the reason shows (FR-023)", async () => {
    await render(ok({ ...OFF, enabled: true, available: false }));
    expect(checkbox().disabled).toBe(true);
    expect(checkbox().checked).toBe(false);
    expect(minutes().disabled).toBe(true);
    expect(text(content())).toContain(UNAVAILABLE);
    expect(checkbox().getAttribute("aria-describedby")!.split(" ").map((id) => text(document.getElementById(id)!))).toContain(UNAVAILABLE);
  });
});

describe("settings wiring (T058)", () => {
  test("a save of another app setting keeps backgroundFetch", async () => {
    const double = await render(ok(OFF), "SSH");
    await click(labelled("PuTTY (plink)"));
    // The plink path is not set, so the page asks for it first. Its result carries a stored background setting.
    await answer(double.pending("chooseSyncPath"), ok({ enabled: true, minutes: 30, remotes: "all", available: true }, { sshClient: "git", plinkPath: null }));
    const tab = [...document.querySelectorAll<HTMLElement>('[data-section="pageList"] [role="tab"]')].find((t) => text(t) === "Background fetch")!;
    await click(tab);
    expect(checkbox().checked).toBe(true);
    expect(minutes().value).toBe("30");
    expect(labelled("All remotes").checked).toBe(true);
  });
});
