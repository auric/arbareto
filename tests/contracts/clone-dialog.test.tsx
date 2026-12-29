// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { act, type ReactNode } from "react";
import { OperationResult } from "../../src/contracts/envelope";
import { isAbsolutePosixPath, isAbsoluteWindowsPath, isPathText } from "../../src/contracts/absolute-path";
import { isChannelPath } from "../../src/contracts/operations";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { answer, button, buttons, click, createWorld, mountWorkbench, press, REGISTRATION, settle, succeeded, text, unmountAll } from "./sync-fake";
import { checkBridgeCall, contractChecked, fixtureId } from "./bridge-contract";

// tasks.md T070 (feature 003). Spec FR-046 to FR-050, FR-054, SC-011. Plan D10, D12. Contract Δ3 `clone` and `connectInTerminal`. Data-model §8, §10, §11.

printOrigin("../../src/frontend/clone/CloneDialog.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/RepositoryMenu.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/RepositoryStates.tsx", import.meta.dir);
printOrigin("../../src/frontend/status/OperationStatus.tsx", import.meta.dir);
// Several tests mount the whole workbench more than once. On a loaded machine that takes more than the default 5 s.
setDefaultTimeout(30_000);
// These modules load Base UI. Base UI must first evaluate with a DOM (tests/dom.ts).
registerDom();
const { createRoot } = await import("react-dom/client");
const { CloneDialog } = await import("../../src/frontend/clone/CloneDialog");
const { RepositoryMenu } = await import("../../src/frontend/app/RepositoryMenu");
const workbench = await import("../../src/frontend/app/Workbench");
const { StartPage } = await import("../../src/frontend/app/RepositoryStates");
const { Menubar } = await import("../../src/frontend/components/ui/menubar");

type Call = { operation: string; args: unknown[]; resolve(response: unknown): void };
function bridgeDouble(answers: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const bridge = new Proxy(
    {},
    {
      get: (_, name) =>
        (...args: unknown[]) =>
          new Promise((resolve) => {
            const operation = String(name);
            calls.push({ operation, args, resolve });
            if (operation in answers) setTimeout(() => resolve(answers[operation]), 0);
          }),
    },
  );
  const pending = (operation: string) => calls.findLast((c) => c.operation === operation)!;
  return { bridge: contractChecked(bridge), calls, pending, names: () => calls.map((c) => c.operation) };
}

const settingsOf = (fields: Record<string, unknown> = {}) => ({
  requestId: "s",
  state: "succeeded",
  result: { sshClient: "git", defaultPullAction: "pull", switchChoice: "keep", plinkPath: null, programs: [], remoteKeyFiles: [], defaultCloneFolder: null, lastCloneParent: "D:\\src", ...fields },
});
const PLINK = { sshClient: "plink", plinkPath: "C:\\PuTTY\\plink.exe" };
const URL = "https://example.test/team/tool.git";

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
  await unmountAll();
});
async function show(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return host;
}

// `null` leaves `readSyncSettings` pending.
async function renderClone(settings: unknown = settingsOf()) {
  const double = bridgeDouble(settings === null ? {} : { readSyncSettings: settings });
  const opened: unknown[] = [];
  let closed = 0;
  const host = await show(<CloneDialog bridge={double.bridge as never} separator={"\\"} onOpened={(r) => void opened.push(r)} onClose={() => void (closed += 1)} />);
  return { ...double, host, opened, closed: () => closed };
}
const panel = () => document.querySelector<HTMLElement>('section[data-slot="clone-panel"]')!;
const field = (label: string) => {
  const found = [...panel().querySelectorAll<HTMLLabelElement>("label")].find((l) => text(l) === label);
  if (found === undefined) throw new Error(`no label "${label}"`);
  return (found.control ?? found.querySelector("input")) as HTMLInputElement;
};
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
const urlField = () => field("Remote URL");
const destinationField = () => field("Destination folder");
const cloneButton = () => button("Clone", panel());
const browseButton = () => button("Browse…", panel());
async function started(settings: unknown = settingsOf()) {
  const r = await renderClone(settings);
  await type(urlField(), URL);
  await click(cloneButton());
  return r;
}
async function ended(response: unknown, settings: unknown = settingsOf()) {
  const r = await started(settings);
  await act(async () => r.pending("clone").resolve(response));
  await settle();
  return r;
}
// plan.md D12 "Clone panel".
const RUNNING_CLOSE = "The clone is running. Select Cancel to stop it, then close the panel.";
const CANCEL_WAITS = "Cancel is available after the clone starts.";
const failed = (code: string, result?: unknown, state = "failed") => ({ requestId: "c", operationId: fixtureId(0x211), state, code, ...(result === undefined ? {} : { result }) });

describe("Clone entry points (FR-046)", () => {
  test("the start page shows Clone, and it opens the clone panel", async () => {
    let clones = 0;
    const double = bridgeDouble();
    const host = await show(<StartPage bridge={double.bridge as never} busy={false} onOpenFolder={() => {}} onOpened={() => {}} onClone={() => void (clones += 1)} />);
    await click(button("Clone…", host));
    expect(clones).toBe(1);
  });

  test("the repository menu holds Clone… and Settings…", async () => {
    const opened: string[] = [];
    const host = await show(
      <Menubar>
        <RepositoryMenu
          onOpenRepository={() => {}}
          onSelectGit={() => {}}
          onClone={() => void opened.push("clone")}
          onOpenSettings={() => void opened.push("settings")}
        />
      </Menubar>,
    );
    const trigger = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e) === "Repository")!;
    await click(trigger);
    const item = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e) === label)!;
    await click(item("Clone…"));
    expect(opened).toEqual(["clone"]);
    await click(trigger);
    await click(item("Settings…"));
    expect(opened).toEqual(["clone", "settings"]);
  });
});

describe("focus", () => {
  const trigger = () => [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === "Repository")!;
  const switcher = () => document.querySelector<HTMLElement>('header button[aria-keyshortcuts="Control+R"]')!;
  async function openMenu() {
    await mountWorkbench(workbench, createWorld());
    await act(async () => switcher().focus());
    await act(async () => trigger().focus());
    await click(trigger());
    await settle();
  }

  const menu = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === name)!;
  // The pointer and the arrow keys focus the item before its click.
  async function choose(name: string, item: string) {
    await act(async () => menu(name).focus());
    await click(menu(name));
    await settle();
    const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e) === item)!;
    await act(async () => found.focus());
    await click(found);
    await settle();
    await settle();
  }
  async function mounted() {
    const double = await mountWorkbench(workbench, createWorld());
    await act(async () => switcher().focus());
    return double;
  }
  const heading = () => document.querySelector<HTMLElement>('[data-view="settings"] h2');

  test("Clone… in the repository menu puts the focus in Remote URL, also while the panel is open", async () => {
    await mounted();
    await choose("Repository", "Clone…");
    expect(document.activeElement).toBe(urlField());
    await act(async () => destinationField().focus());
    await choose("Repository", "Clone…");
    expect(document.activeElement).toBe(urlField());
  });

  test("Clone… while a clone runs puts the focus on Cancel", async () => {
    const double = await mounted();
    await choose("Repository", "Clone…");
    await type(urlField(), URL);
    await type(destinationField(), "D:\\src\\tool");
    await click(cloneButton());
    await choose("Repository", "Clone…");
    expect(double.pending("clone")).toBeDefined();
    expect(document.activeElement).toBe(button("Cancel", panel()));
  });

  for (const how of ["Escape", "Close clone panel"]) {
    test(`${how} gives the focus back to the control before the menu bar, or to the repository menu when that control is gone`, async () => {
      await mounted();
      const close = async () => (how === "Escape" ? press(urlField(), "Escape") : click(button(how, panel())));
      await choose("Repository", "Clone…");
      await close();
      await settle();
      expect(document.activeElement).toBe(switcher());
      const gone = document.body.appendChild(document.createElement("button"));
      await act(async () => gone.focus());
      await choose("Repository", "Clone…");
      gone.remove();
      await close();
      await settle();
      expect(document.activeElement).toBe(menu("Repository"));
    });
  }

  test("a completed clone puts the focus on the repository switcher, from the menu and from the start page", async () => {
    const finish = async (double: Awaited<ReturnType<typeof mountWorkbench>>) => {
      await type(urlField(), URL);
      await type(destinationField(), "D:\\src\\tool");
      await act(async () => cloneButton().focus());
      await click(cloneButton());
      await answer(double.pending("clone"), succeeded({ ...REGISTRATION, repositoryId: fixtureId(0x999) }));
      await settle();
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(switcher());
    };
    const double = await mounted();
    await choose("Repository", "Clone…");
    await finish(double);
    await unmountAll();
    const start = await mountWorkbench(workbench, createWorld(), undefined, { restored: Promise.resolve({ requestId: "x", state: "canceled", code: "CANCELED" }) } as never);
    const opener = [...document.querySelectorAll<HTMLElement>("button")].find((e) => text(e) === "Clone…")!;
    await act(async () => opener.focus());
    await click(opener);
    await finish(start);
  });

  for (const name of ["Repository", "View"]) {
    test(`Settings… in the ${name} menu puts the focus on its heading, and Close gives it back`, async () => {
      await mounted();
      // The first open loads the view, and the second open finds it loaded.
      for (let round = 0; round < 2; round += 1) {
        await choose(name, "Settings…");
        // The view is a lazy chunk. The wait stops after 300 settles, and the assertions decide.
        for (let i = 0; heading() === null && i < 300; i += 1) await settle();
        expect(heading()).not.toBeNull();
        expect(document.activeElement).toBe(heading());
        await click(button("Close settings"));
        await settle();
        expect(heading()).toBeNull();
        expect(document.activeElement).toBe(switcher());
      }
    });
  }

  test("Tab goes through Close, Remote URL, Destination folder, Browse…, the key file, and Clone, also while Clone is unavailable", async () => {
    await renderClone(settingsOf(PLINK));
    expect(cloneButton().getAttribute("aria-disabled")).toBe("true");
    const stops = [...panel().querySelectorAll<HTMLElement>("input, button")].filter((e) => e.tabIndex === 0 && !(e as HTMLButtonElement).disabled);
    expect(stops).toEqual([button("Close clone panel", panel()), urlField(), destinationField(), browseButton(), field("Pick a PuTTY key file at the start"), cloneButton()]);
  });

  test("Escape in the repository menu gives the focus back to the control that had it before the menu bar", async () => {
    await openMenu();
    await press(document.activeElement as HTMLElement, "Escape");
    await settle();
    expect(document.activeElement).toBe(switcher());
  });

  test("F10 after Escape in the View menu puts the focus on the menu bar", async () => {
    await mounted();
    await act(async () => menu("View").focus());
    await click(menu("View"));
    await settle();
    expect(document.querySelector('[data-slot="menubar-content"]')).not.toBeNull();
    await press(document.activeElement as HTMLElement, "Escape");
    await settle();
    expect(document.activeElement === switcher()).toBe(true);
    await press(switcher(), "F10");
    expect(document.activeElement === menu("Repository")).toBe(true);
  });
});

describe("clone panel destination (FR-054)", () => {
  test("the destination follows URL edits until the first destination edit, then stays", async () => {
    await renderClone();
    await type(urlField(), URL);
    expect(destinationField().value).toBe("D:\\src\\tool");
    await type(urlField(), "git@host:team/other.git");
    expect(destinationField().value).toBe("D:\\src\\other");
    await type(destinationField(), "E:\\work\\mine");
    await type(urlField(), URL);
    expect(destinationField().value).toBe("E:\\work\\mine");
  });

  test("without a last clone parent, the default clone folder is the parent", async () => {
    await renderClone(settingsOf({ lastCloneParent: null, defaultCloneFolder: "E:\\clones" }));
    await type(urlField(), URL);
    expect(destinationField().value).toBe("E:\\clones\\tool");
  });

  test("Clone sends only the destination that the panel shows, and only at the explicit start", async () => {
    const r = await renderClone();
    await type(urlField(), URL);
    await type(destinationField(), "E:\\edited\\tool");
    expect(r.names()).toEqual(["readSyncSettings"]);
    await click(cloneButton());
    expect(r.names()).toEqual(["readSyncSettings", "clone"]);
    expect(r.pending("clone").args[0]).toEqual({ url: URL, destination: "E:\\edited\\tool", keyFile: "none" });
  });

  test("Clone stays unavailable while the settings load and states the reason", async () => {
    const r = await renderClone(null);
    await type(urlField(), URL);
    expect(text(panel())).toContain("The clone settings are still loading…");
    await click(cloneButton());
    expect(r.names()).toEqual(["readSyncSettings"]);
  });

  test("a failed settings read names its code", async () => {
    await renderClone({ requestId: "s", state: "rejected", code: "SERVICE_UNAVAILABLE" });
    expect(text(panel())).toContain("The clone settings did not load: SERVICE_UNAVAILABLE.");
  });

  test("a succeeded settings read of unknown form names the unknown form, not the state (feature 004 plan D15)", async () => {
    await renderClone({ requestId: "s", state: "succeeded", result: {} });
    expect(text(panel())).toContain("The clone settings did not load: the result has an unknown form.");
    expect(text(panel())).not.toContain("succeeded");
  });

  // Expected values: Microsoft Learn "File path formats on Windows systems". `refused` is every form that `ChannelPath` refuses on Windows.
  const FULL_PATH = "Enter the full path, for example C:\\Projects\\app.";
  const refused = ["tool", "C:", "C:tool", "\\tool", "~", "~\\tool", "~/tool", "/home/u/tool", ".\\tool", " C:\\tool", " ", "C:\\a\0b", "C:\\a\ud800", "\\\\server", "\\\\?\\C:\\tool", "\\\\.\\pipe\\tool", "\\\\?\\UNC\\server\\share\\x", `C:\\${"a".repeat(32_765)}`];
  const LONG = "This path is too long.";
  const CHARACTER = "This path has a character that Arbareto cannot use.";
  const DEVICE = "Arbareto cannot use a path that starts with \\\\?\\ or \\\\.\\. Enter a path that starts with a drive letter or \\\\server\\share.";
  const OTHER_REASONS = new Map([["C:\\a\0b", CHARACTER], ["C:\\a\ud800", CHARACTER], ["\\\\?\\C:\\tool", DEVICE], ["\\\\.\\pipe\\tool", DEVICE], ["\\\\?\\UNC\\server\\share\\x", DEVICE], [`C:\\${"a".repeat(32_765)}`, LONG]]);
  const describedText = (e: Element) => document.getElementById(e.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
  const accepted = ["C:\\tool", "C:/src/tool", "D:\\my work\\the tool", "\\\\server\\share\\tool", "//server/share/tool", "\\\\wsl.localhost\\Ubuntu\\home\\me\\tool", "\\\\wsl$\\Ubuntu\\home\\me\\tool"];

  test("without a clone parent, the suggested name is no full path: Clone is unavailable and both controls name the reason", async () => {
    const r = await renderClone(settingsOf({ lastCloneParent: null }));
    expect(document.activeElement).toBe(urlField());
    await type(urlField(), URL);
    expect(destinationField().value).toBe("tool");
    expect(cloneButton().getAttribute("aria-disabled")).toBe("true");
    for (const control of [cloneButton(), destinationField()]) expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBe(FULL_PATH);
    await act(async () => void panel().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await click(cloneButton());
    expect(r.names()).toEqual(["readSyncSettings"]);
    await type(destinationField(), "E:\\work\\tool");
    expect(text(panel())).not.toContain(FULL_PATH);
    expect(destinationField().hasAttribute("aria-describedby")).toBe(false);
    await click(cloneButton());
    expect(r.pending("clone").args[0]).toEqual({ url: URL, destination: "E:\\work\\tool", keyFile: "none" });
  });

  test("Clone is available for exactly the destinations that the contract schema accepts", async () => {
    await renderClone();
    await type(urlField(), URL);
    for (const path of [...refused, ...accepted]) {
      await type(destinationField(), path);
      const available = accepted.includes(path);
      expect([path.slice(0, 40), cloneButton().getAttribute("aria-disabled") !== "true", describedText(destinationField())]).toEqual([path.slice(0, 40), available, available ? null : (OTHER_REASONS.get(path) ?? FULL_PATH)]);
      if (process.platform === "win32") expect([path.slice(0, 40), isChannelPath(path)]).toEqual([path.slice(0, 40), available]);
    }
  });

  test("the path rule of POSIX and the text checks of both platforms", () => {
    const path = (value: string) => [isPathText(value, isAbsoluteWindowsPath), isPathText(value, isAbsolutePosixPath)];
    expect(["/home/u/tool", "/", "C:\\tool", "tool", "", "~/tool"].map(path)).toEqual([[false, true], [false, true], [true, false], [false, false], [false, false], [false, false]]);
    expect(["C:\\a\0", "/a\0", "C:\\a\udc00", "/a\udc00", `/${"a".repeat(32_767)}`].map(path)).toEqual(Array(5).fill([false, false]));
    expect(path(`/${"a".repeat(32_766)}`)).toEqual([false, true]);
  });

  test("a panel for a platform with the / separator takes a POSIX path", async () => {
    const double = bridgeDouble({ readSyncSettings: settingsOf({ lastCloneParent: null }) });
    await show(<CloneDialog bridge={double.bridge as never} separator="/" onOpened={() => {}} onClose={() => {}} />);
    await type(urlField(), URL);
    await type(destinationField(), "/srv/tool");
    expect(cloneButton().getAttribute("aria-disabled")).not.toBe("true");
    await type(destinationField(), "C:\\tool");
    expect(cloneButton().getAttribute("aria-disabled")).toBe("true");
  });

  test("Clone is unavailable for exactly the URLs that the contract refuses, and the URL field names the reason", async () => {
    const r = await renderClone();
    const reason = () => document.getElementById(urlField().getAttribute("aria-describedby") ?? "")?.textContent ?? null;
    expect(reason()).toBe("Enter the remote URL.");
    const long = (n: number) => `https://h/${"a".repeat(n - 10)}`;
    // One `é` has 2 UTF-8 bytes.
    for (const [url, accepted] of [[URL, true], ["git@host:team/other.git", true], [long(4096), true], [long(4097), false], [`${long(4095)}é`, false], [`${URL}\t`, false], [`${URL}\u0085`, false], [`${URL}\ud800`, false]] as const) {
      await type(urlField(), url);
      await type(destinationField(), "D:\\src\\tool");
      expect([url.slice(-12), cloneButton().getAttribute("aria-disabled") !== "true", reason()]).toEqual([url.slice(-12), accepted, accepted ? null : "Arbareto cannot use this URL. It is too long, or it has a character such as a tab."]);
      if (process.platform !== "win32") continue;
      const request = () => checkBridgeCall("clone", [{ url, destination: "D:\\src\\tool", keyFile: "none" }]);
      if (accepted) request();
      else expect(request).toThrow("INVALID_REQUEST");
    }
    await click(cloneButton());
    expect(r.names()).toEqual(["readSyncSettings"]);
  });

  test("an emptied destination states its own reason and stays empty after a URL edit", async () => {
    await renderClone();
    await type(urlField(), URL);
    await type(destinationField(), "");
    await type(urlField(), "git@host:team/other.git");
    expect(destinationField().value).toBe("");
    expect(cloneButton().getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(destinationField().getAttribute("aria-describedby")!)?.textContent).toBe("Enter the destination folder.");
  });

  test("Escape during an IME composition keeps the panel open", async () => {
    const r = await renderClone();
    await press(urlField(), "Escape", { isComposing: true });
    expect(r.closed()).toBe(0);
  });

  test("Escape closes the panel", async () => {
    const r = await renderClone();
    await press(urlField(), "Escape");
    expect(r.closed()).toBe(1);
  });
});

describe("Browse… for the parent folder", () => {
  const PICKER_OPEN = "The folder picker is open.";
  const picked = (path: string) => ({ requestId: "p", state: "succeeded", result: { path } });
  const described = (e: Element) => document.getElementById(e.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
  type Rendered = Awaited<ReturnType<typeof renderClone>>;
  async function reply(r: Rendered, response: unknown) {
    await act(async () => r.pending("chooseCloneParent").resolve(response));
    await settle();
  }
  async function browse(r: Rendered, response: unknown) {
    await click(browseButton());
    await reply(r, response);
  }

  test("the picked parent gets the repository name with one separator, for Windows and WSL, and the name follows the URL until the first edit", async () => {
    const r = await renderClone();
    await type(urlField(), URL);
    for (const [parent, expected] of [["E:\\work", "E:\\work\\tool"], ["E:\\", "E:\\tool"], ["\\\\wsl.localhost\\Ubuntu\\home\\me", "\\\\wsl.localhost\\Ubuntu\\home\\me\\tool"]] as const) {
      await browse(r, picked(parent));
      expect(destinationField().value).toBe(expected);
    }
    expect(r.pending("chooseCloneParent").args).toEqual([]);
    await type(urlField(), "git@host:team/other.git");
    expect(destinationField().value).toBe("\\\\wsl.localhost\\Ubuntu\\home\\me\\other");
    await type(destinationField(), "E:\\mine");
    await type(urlField(), URL);
    expect(destinationField().value).toBe("E:\\mine");
  });

  test.each([
    ["OK", picked("E:\\work")],
    ["an error", { requestId: "p", state: "rejected", code: "PICKER_FAILED" }],
    ["Cancel", { requestId: "p", state: "canceled" }],
  ])("after %s the focus is on Browse…, but a field that the user is in keeps it", async (_name, response) => {
    const r = await renderClone();
    await click(browseButton());
    await act(async () => (document.activeElement as HTMLElement).blur());
    await reply(r, response);
    expect(document.activeElement).toBe(browseButton());
    await click(browseButton());
    await act(async () => urlField().focus());
    await reply(r, response);
    expect(document.activeElement).toBe(urlField());
  });

  test("a parent before the URL stays, and the name follows the URL until the first edit", async () => {
    const r = await renderClone();
    await browse(r, picked("E:\\work"));
    expect(destinationField().value).toBe("E:\\work\\");
    await type(urlField(), "https://example.test/team/to");
    await type(urlField(), URL);
    expect(destinationField().value).toBe("E:\\work\\tool");
    await type(destinationField(), "E:\\mine");
    await type(urlField(), "git@host:team/other.git");
    expect(destinationField().value).toBe("E:\\mine");
    await browse(r, picked("F:\\new"));
    expect(destinationField().value).toBe("F:\\new\\other");
  });

  test("while the picker is open, Browse… and Clone are unavailable with the reason", async () => {
    const r = await renderClone();
    await type(urlField(), URL);
    await click(browseButton());
    for (const control of [browseButton(), cloneButton()]) expect([control.getAttribute("aria-disabled"), described(control)]).toEqual(["true", PICKER_OPEN]);
    await click(browseButton());
    await click(cloneButton());
    expect(r.names()).toEqual(["readSyncSettings", "chooseCloneParent"]);
    await reply(r, { requestId: "p", state: "canceled" });
    expect(destinationField().value).toBe("D:\\src\\tool");
    expect(panel().querySelector('[role="alert"]')).toBeNull();
    expect(browseButton().getAttribute("aria-disabled")).not.toBe("true");
  });

  test("a folder that the user types while the picker is open stays, and a new URL gives the name", async () => {
    const r = await renderClone();
    await click(browseButton());
    await type(urlField(), URL);
    await reply(r, picked("E:\\work"));
    expect(destinationField().value).toBe("E:\\work\\tool");
    await click(browseButton());
    await type(destinationField(), "E:\\mine");
    await reply(r, picked("F:\\new"));
    expect(destinationField().value).toBe("E:\\mine");
  });

  test.each([
    ["PICKER_FAILED", "The folder picker failed. Select Browse… again."],
    ["INVALID_REQUEST", "Arbareto cannot use the folder picker: INVALID_REQUEST."],
    ["SERVICE_UNAVAILABLE", "Arbareto cannot use the folder picker: SERVICE_UNAVAILABLE."],
  ])("%s keeps the folder and shows its text until the next attempt", async (code, expected) => {
    const r = await renderClone();
    await type(urlField(), URL);
    await browse(r, { requestId: "p", state: "rejected", code });
    expect(destinationField().value).toBe("D:\\src\\tool");
    expect(text(panel().querySelector('[role="alert"]')!)).toBe(expected);
    await click(browseButton());
    expect(panel().querySelector('[role="alert"]')).toBeNull();
    await reply(r, { requestId: "p", state: "succeeded", result: {} });
    expect(text(panel().querySelector('[role="alert"]')!)).toBe("Browse did not complete: the result has an unknown form.");
  });

  test("while a clone runs, Browse… is unavailable with the reason", async () => {
    const r = await started();
    expect([browseButton().getAttribute("aria-disabled"), described(browseButton())]).toEqual(["true", "The clone is running."]);
    await click(browseButton());
    expect(r.names()).toEqual(["readSyncSettings", "clone"]);
  });

  test("an answer after the panel closed changes nothing", async () => {
    const r = await renderClone();
    await click(browseButton());
    await unmounts.pop()!();
    const other = document.body.appendChild(document.createElement("button"));
    other.focus();
    await reply(r, picked("E:\\work"));
    expect(document.activeElement).toBe(other);
    expect(r.names()).toEqual(["readSyncSettings", "chooseCloneParent"]);
    other.remove();
  });
});

describe("clone PuTTY key file (FR-049)", () => {
  test("under git, the panel offers no key file", async () => {
    await renderClone();
    expect(text(panel())).not.toContain("PuTTY key file");
  });

  test("under plink, one optional key file goes with the start and is saved nowhere", async () => {
    const r = await renderClone(settingsOf(PLINK));
    await type(urlField(), URL);
    await click(field("Pick a PuTTY key file at the start"));
    await click(cloneButton());
    expect(r.pending("clone").args[0]).toEqual({ url: URL, destination: "D:\\src\\tool", keyFile: "picked" });
    expect(r.names()).toEqual(["readSyncSettings", "clone"]);
  });
});

describe("clone run and result (FR-048, FR-050)", () => {
  test("a running clone shows Cloning into <folder>… with Cancel, and Cancel sends the operation", async () => {
    const r = await started();
    expect(text(panel())).toContain("Cloning into D:\\src\\tool…");
    const onProgress = r.pending("clone").args[1] as (event: unknown) => void;
    await act(async () => onProgress({ requestId: "c", operationId: fixtureId(0x211), state: "running", phase: "clone", counters: { percent: 40 }, stalled: false }));
    await settle();
    expect(text(panel())).toContain("40%");
    await click(button("Cancel", panel()));
    expect(r.pending("cancel").args[0]).toEqual({ operationId: fixtureId(0x211) });
  });

  test("while a clone runs, Escape and Close keep the panel open, and a line names Cancel as the way out", async () => {
    const r = await started();
    await press(panel(), "Escape");
    const close = button("Close clone panel", panel());
    expect(close.getAttribute("aria-disabled")).toBe("true");
    await click(close);
    expect(r.closed()).toBe(0);
    expect(text(panel())).toContain(RUNNING_CLOSE);
    expect(document.getElementById(close.getAttribute("aria-describedby")!)?.textContent).toBe(RUNNING_CLOSE);
    await act(async () => r.pending("clone").resolve(failed("CANCELED", { exists: false, empty: false, outputTail: "", remedy: { text: "Run it in a terminal.", command: null } }, "canceled")));
    await settle();
    await press(urlField(), "Escape");
    expect(r.closed()).toBe(1);
  });

  test("Cancel is unavailable with a reason until the clone reports its operation ID", async () => {
    const r = await started();
    const cancel = button("Cancel", panel());
    expect(cancel.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(cancel.getAttribute("aria-describedby")!)?.textContent).toBe(CANCEL_WAITS);
    await click(cancel);
    expect(r.names()).not.toContain("cancel");
    const onProgress = r.pending("clone").args[1] as (event: unknown) => void;
    await act(async () => onProgress({ requestId: "c", operationId: fixtureId(0x211), state: "running", phase: "clone", counters: {}, stalled: false }));
    await settle();
    expect(button("Cancel", panel()).getAttribute("aria-disabled")).not.toBe("true");
  });

  test("DESTINATION_NOT_EMPTY names the destination", async () => {
    await ended(failed("DESTINATION_NOT_EMPTY", { reason: "not-empty", path: "D:\\src\\tool" }));
    expect(text(panel())).toContain("Clone did not complete: DESTINATION_NOT_EMPTY");
    expect(text(panel())).toContain("The destination folder is not empty: D:\\src\\tool");
  });

  test("a canceled clone that left files states that Arbareto deleted and moved no file", async () => {
    await ended(failed("CANCELED", { exists: true, empty: false, outputTail: "", remedy: { text: "Run it in a terminal.", command: null } }, "canceled"));
    expect(text(panel())).toContain("Clone canceled");
    expect(text(panel())).toContain("The folder is not empty. Arbareto deleted and moved no file.");
  });

  test("exists and empty name the folder state", async () => {
    await ended(failed("GIT_FAILED", { exists: false, empty: false, outputTail: "fatal: x", remedy: { text: "Run it in a terminal.", command: null } }));
    expect(text(panel())).toContain("The folder does not exist.");
    expect(text(panel())).toContain("fatal: x");
    await unmounts.pop()!();
    await ended(failed("GIT_FAILED", { exists: true, empty: true, outputTail: "", remedy: { text: "Run it in a terminal.", command: null } }));
    expect(text(panel())).toContain("The folder is empty.");
  });

  test("a result without exists and empty states that the folder state is unknown", async () => {
    await ended(failed("GIT_FAILED"));
    expect(text(panel())).toContain("The folder state is unknown.");
    expect(text(panel())).not.toContain("The folder is empty.");
    expect(text(panel())).not.toContain("The folder does not exist.");
  });

  test("data-model §11: a result with connectTarget offers Connect in a terminal for its operation", async () => {
    const r = await ended(failed("GIT_FAILED", { connectTarget: true }));
    await click(button("Connect in a terminal", panel()));
    expect(r.pending("connectInTerminal").args.slice(0, 2)).toEqual([{}, { operationId: fixtureId(0x211) }]);
  });

  test("data-model §11: a failed clone without connectTarget offers no Connect in a terminal, also under plink", async () => {
    await ended(failed("GIT_FAILED"), settingsOf(PLINK));
    expect(buttons("Connect in a terminal", panel()).length).toBe(0);
    await unmounts.pop()!();
    await ended(failed("DESTINATION_NOT_EMPTY", { reason: "not-empty", path: "E:\\clones\\full" }), settingsOf(PLINK));
    expect(buttons("Connect in a terminal", panel()).length).toBe(0);
  });

  test("a succeeded clone goes to the registration flow", async () => {
    const response = { requestId: "c", operationId: fixtureId(0x211), state: "succeeded", repositoryGeneration: 1, result: { repositoryId: "r", generation: 1, worktreeKey: "a".repeat(64) } };
    const r = await ended(response);
    expect(r.opened).toEqual([response]);
  });

  test("the panel never shows the URL user information outside the URL field", async () => {
    const r = await renderClone();
    await type(urlField(), "https://user:secret@example.test/team/tool.git");
    await click(cloneButton());
    expect(text(panel())).not.toContain("secret");
    await act(async () => r.pending("clone").resolve(failed("GIT_FAILED")));
    await settle();
    expect(text(panel())).not.toContain("secret");
  });
});

// tasks.md T094 (feature 003). Spec FR-003, FR-048, SC-004. Contract §6 "Activity and stall notice". Plan D12 "Clone panel", 001 plan.md "Required visible states" Busy.
describe("clone stall notice (FR-003, FR-048)", () => {
  const STALL_SENTENCE = "Git may be waiting for input.";
  const STALL_NOTICE = "Git may be waiting for a prompt that Arbareto cannot show, or for a sign-in window. To answer a hidden prompt, select Cancel and run this command in a terminal.";
  // Sample remedy. The service builds the real one by the contract §4 quoting rule.
  const REMEDY = { command: "& 'C:\\Git\\cmd\\git.exe' clone -- 'https://example.test/team/tool.git' 'D:\\src\\tool'", text: "Sample remedy text." };
  const notice = () => panel().querySelector('[data-slot="stall-notice"]');
  async function progress(r: Awaited<ReturnType<typeof started>>, stalled: boolean) {
    const onProgress = r.pending("clone").args[1] as (event: unknown) => void;
    await act(async () => onProgress({ requestId: "c", operationId: fixtureId(0x211), state: "running", phase: "clone", counters: {}, stalled }));
    await settle();
  }

  test("a progress event with stalled makes one getOperation call; its stallRemedy shows the notice, the command, and Copy command", async () => {
    const r = await started();
    await progress(r, false);
    expect(notice()).toBeNull();
    await progress(r, true);
    await progress(r, true);
    expect(r.calls.filter((c) => c.operation === "getOperation").map((c) => c.args[0])).toEqual([{ operationId: fixtureId(0x211) }]);
    expect(text(notice()!)).toContain(STALL_NOTICE);
    expect(text(panel())).toContain(`Cloning into D:\\src\\tool… ${STALL_SENTENCE}`);
    expect(notice()!.querySelector('svg.text-warning[aria-hidden="true"]')).not.toBeNull();
    const result = OperationResult.parse({ operationId: fixtureId(0x211), operation: "clone", state: "running", phase: "clone", stalled: true, stallRemedy: REMEDY });
    await act(async () => r.pending("getOperation").resolve({ requestId: "g", state: "succeeded", result }));
    await settle();
    expect(text(notice()!)).toContain(REMEDY.text);
    expect([...notice()!.querySelectorAll("code")].map((c) => c.textContent)).toEqual([REMEDY.command]);
    expect(buttons("Copy command", notice()!).length).toBe(1);
  });

  test("a progress event without stalled hides the notice", async () => {
    const r = await started();
    await progress(r, true);
    expect(notice()).not.toBeNull();
    await progress(r, false);
    expect(notice()).toBeNull();
    expect(text(panel())).not.toContain(STALL_SENTENCE);
    // An answer that comes after the stall ended shows nothing.
    const result = OperationResult.parse({ operationId: fixtureId(0x211), operation: "clone", state: "running", phase: "clone", stalled: true, stallRemedy: REMEDY });
    await act(async () => r.pending("getOperation").resolve({ requestId: "g", state: "succeeded", result }));
    await settle();
    expect(notice()).toBeNull();
    expect(text(panel())).not.toContain(REMEDY.command);
  });

  test("a notice whose Copy command holds focus stays after the stall ends, and hides when focus leaves it", async () => {
    const r = await started();
    await progress(r, true);
    const result = OperationResult.parse({ operationId: fixtureId(0x211), operation: "clone", state: "running", phase: "clone", stalled: true, stallRemedy: REMEDY });
    await act(async () => r.pending("getOperation").resolve({ requestId: "g", state: "succeeded", result }));
    await settle();
    const copy = button("Copy command", notice()!);
    await act(async () => copy.focus());
    await progress(r, false);
    expect(text(notice()!)).toContain(STALL_NOTICE);
    expect(document.activeElement).toBe(copy);
    expect(text(panel())).not.toContain(STALL_SENTENCE);
    const cancel = button("Cancel", panel());
    await act(async () => cancel.focus());
    await settle();
    expect(document.activeElement).toBe(cancel);
    expect(notice()).toBeNull();
  });

  test("a new stall while an ending notice holds focus keeps Copy command and the focus until the new answer", async () => {
    const r = await started();
    await progress(r, true);
    const result = OperationResult.parse({ operationId: fixtureId(0x211), operation: "clone", state: "running", phase: "clone", stalled: true, stallRemedy: REMEDY });
    await act(async () => r.pending("getOperation").resolve({ requestId: "g", state: "succeeded", result }));
    await settle();
    const copy = button("Copy command", notice()!);
    await act(async () => copy.focus());
    await progress(r, false);
    await progress(r, true);
    expect(r.calls.filter((c) => c.operation === "getOperation")).toHaveLength(2);
    expect(button("Copy command", notice()!)).toBe(copy);
    expect(document.activeElement).toBe(copy);
    expect(text(panel())).toContain(STALL_SENTENCE);
  });

  // 003 plan.md D12 "Running sync action": the response that removes Cancel moves focus to the action control.
  for (const end of [failed("GIT_FAILED"), failed("CANCELED", undefined, "canceled")]) {
    test(`a ${end.state} clone end moves focus from the notice to Clone`, async () => {
      const r = await started();
      await progress(r, true);
      const result = OperationResult.parse({ operationId: fixtureId(0x211), operation: "clone", state: "running", phase: "clone", stalled: true, stallRemedy: REMEDY });
      await act(async () => r.pending("getOperation").resolve({ requestId: "g", state: "succeeded", result }));
      await settle();
      await act(async () => button("Copy command", notice()!).focus());
      await act(async () => r.pending("clone").resolve(end));
      await settle();
      expect(notice()).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(cloneButton());
    });
  }
});
