// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T019: `RemotesPage` and its Settings view entry. Spec FR-001 to FR-006, FR-023, FR-024, FR-026; plan.md D10, D12, D13, "Visible texts", "UI states".
// Expected texts are plan.md "Visible texts", word for word. The page has two Tab stops: the list and the toolbar (tasks.md T019 decision 2026-12-11).

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { answer, buttons, button, click, hoverTooltip, itemLabel, keyboardFocus, menuItem, press, settings, settle, succeeded, text } from "./sync-fake";

printOrigin("../../src/frontend/settings/RemotesPage.tsx", import.meta.dir);
printOrigin("../../src/frontend/settings/SettingsView.tsx", import.meta.dir);
registerDom();
const { RemotesPage } = await import("../../src/frontend/settings/RemotesPage");
const { SettingsView } = await import("../../src/frontend/settings/SettingsView");
const { createSpellingStore } = await import("../../src/frontend/spelling/store");
const { createRoot } = await import("react-dom/client");
const fake = await import("./remotes-fake");
const { createRemotesDouble, mountPage, view, remote, url, UPSTREAM, LEGACY, THREE, TARGET, WORKTREE_KEY, RAW_URL, page, list, toolbar, option, tabStops, expectNoSecret, field, type, reviewed, plan, refused } = fake;

afterEach(async () => {
  await fake.unmountPages();
  for (const unmount of roots.splice(0)) await unmount();
});
const roots: (() => Promise<void>)[] = [];

const TOOLBAR = ["Add remote", "Change URL…", "Set push URL…", "Rename…", "Prune…", "Remove…", "More actions"];
// The row menu of plan.md D10, plus "Change key file…" as the keyboard path of the row link on an editable row of a Windows repository.
const MENU = ["Change URL…", "Set push URL…", "Clear push URL", "Stop using as default push remote", "Change key file…", "Rename…", "Prune…", "Remove…"];
const BUSY = "A Git operation is running. Its progress and Cancel are in the status bar.";
const GLOBAL_REASON = "Defined in the global Git configuration. Arbareto changes only this repository's configuration.";
const toolNames = () => [...toolbar()!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? text(b));
const tool = (label: string) => button(label, toolbar()!);
const menuLabels = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => itemLabel(item));

describe("rows and texts (FR-002 to FR-006, FR-023)", () => {
  test("a ready view shows each row line, the rewrite note, the helper text, and the read-only reason as text", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()));
    expect(text(page().querySelector("h3")!)).toBe("Remotes");
    expect(text(page().querySelector('[role="note"]')!)).toBe("2 URL rewrite rules exist. Git can use another URL than the URL shown.");
    expect([...page().querySelectorAll('[role="option"]')].map((o) => o.getAttribute("data-remote"))).toEqual(["origin", "mirror", "upstream"]);
    const origin = text(option("origin"));
    for (const line of ["Fetch: https://<redacted>@git.example.invalid/r.git", "Push: same as fetch", "Default push remote", "14 remote-tracking branches"]) expect(origin).toContain(line);
    const mirror = text(option("mirror"));
    for (const line of ["Fetch: sample", "Git runs the program git-remote-sample for this remote.", "Push: ssh://git@mirror.example.invalid/r.git", "3 remote-tracking branches"]) expect(mirror).toContain(line);
    expect(mirror).not.toContain("Push: same as fetch");
    expect(text(option("upstream"))).toContain(GLOBAL_REASON);
    expect(text(option("origin"))).not.toContain("Defined in");
  });

  test("a global default push remote shows its scope, and a legacy remote shows its reason", async () => {
    const o = remote("origin", { pushDefault: [{ scope: "global", effective: true }] });
    await mountPage(RemotesPage, createRemotesDouble(view([o, LEGACY])));
    expect(text(option("origin"))).toContain("Default push remote (global)");
    expect(text(option("legacy"))).toContain("Defined in a legacy remotes file. Change it in a terminal.");
  });

  // Text pack 3 (approved 2026-12-12): the reason follows `editable.source`, never a URL scope, and no raw code shows.
  test("each editable.source shows its read-only reason; a URL scope does not change it", async () => {
    const outside = (name: string, source: string) => remote(name, { fetchUrls: [url(`https://git.example.invalid/${name}.git`, { scope: "global" })], editable: { reason: "remote-outside-repository-config", source } });
    await mountPage(RemotesPage, createRemotesDouble(view([outside("g", "global"), outside("s", "system"), outside("w", "worktree"), outside("i", "include"), outside("o", "other")])));
    const keep = "Arbareto changes only this repository's configuration.";
    expect(text(option("g"))).toContain(`Defined in the global Git configuration. ${keep}`);
    expect(text(option("s"))).toContain(`Defined in the system Git configuration. ${keep}`);
    expect(text(option("w"))).toContain(`Defined in the worktree Git configuration. ${keep}`);
    expect(text(option("i"))).toContain(`Defined in an included file. ${keep}`);
    expect(text(option("o"))).toContain("Defined outside this repository's configuration. Change it in a terminal.");
    expect(text(page())).not.toContain("remote-outside-repository-config");
  });

  test("a default push remote of another scope shows the scope name (text pack 3)", async () => {
    const scopes = ["system", "global", "worktree", "command", "submodule", "unknown"] as const;
    const o = remote("origin", { pushDefault: scopes.map((scope, i) => ({ scope, effective: i === scopes.length - 1 })) });
    await mountPage(RemotesPage, createRemotesDouble(view([o])));
    const marks = [...option("origin").querySelectorAll('[data-slot="push-default"]')].map((e) => text(e));
    expect(marks).toEqual(["system", "global", "worktree", "command line", "submodule", "unknown scope"].map((s) => `Default push remote (${s})`));
  });

  test("a remote name with a slash shows whole in one row (D11)", async () => {
    await mountPage(RemotesPage, createRemotesDouble(view([remote("team/fork")])));
    expect(text(option("team/fork").querySelector('[data-slot="remote-name"]')!)).toBe("team/fork");
  });

  test("a Windows repository shows the key file of each remote or No key file, and the link opens the key file setting (FR-024)", async () => {
    const keyFiles = [
      { worktreeKey: WORKTREE_KEY, remote: "origin", path: "sample-deploy.ppk" },
      { worktreeKey: "b".repeat(64), remote: "mirror", path: "other-worktree.ppk" },
    ];
    const mounted = await mountPage(RemotesPage, createRemotesDouble(THREE()), { keyFiles });
    expect(text(option("origin"))).toContain("Key file: sample-deploy.ppk");
    expect(text(option("mirror"))).toContain("No key file");
    expect(text(page())).not.toContain("other-worktree.ppk");
    // Mockup board Remotes-List: the read-only row "upstream" has no link.
    const links = buttons("Change key file…", page());
    expect(links.length).toBe(2);
    await click(links[0]!);
    expect(mounted.keyFileOpened()).toBe(1);
  });

  test("a WSL repository shows no key file line", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()), { keyFiles: null });
    expect(text(page())).not.toContain("Key file:");
    expect(text(page())).not.toContain("No key file");
    expect(buttons("Change key file…", page())).toEqual([]);
  });
});

describe("page states (plan.md UI states)", () => {
  test("loading shows Reading remotes… and no row", async () => {
    const double = createRemotesDouble(null);
    await mountPage(RemotesPage, double);
    expect(text(page())).toContain("Reading remotes…");
    expect(list()).toBeNull();
    expect(double.of("listRemotes")[0]!.args[0]).toEqual(TARGET);
  });

  test("an empty view shows the empty text and only Add remote", async () => {
    await mountPage(RemotesPage, createRemotesDouble(view([])));
    expect(text(page())).toContain("This repository has no remotes. Select Add remote to add one.");
    expect(toolNames()).toEqual(["Add remote"]);
  });

  test("without a repository, the page states that it needs one and reads nothing", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double, { target: null });
    expect(text(page())).toContain("Open a repository to manage its remotes.");
    expect(double.of("listRemotes")).toEqual([]);
  });

  test("over the bound, the page states the count and shows no row", async () => {
    await mountPage(RemotesPage, createRemotesDouble(view([], { overBound: { count: 300 } })));
    expect(text(page())).toContain("This repository has 300 remotes. Arbareto shows and changes up to 256.");
    expect(list()).toBeNull();
  });

  test("a read error shows the heading, the bounded Git output, and Retry, which reads again", async () => {
    const double = createRemotesDouble(null);
    await mountPage(RemotesPage, double);
    await answer(double.pending("listRemotes"), { requestId: "r", state: "failed", code: "GIT_FAILED", result: { outputTail: "fatal: bad config line 12 in file .git/config" } });
    expect(text(page())).toContain("Arbareto cannot read the remotes.");
    expect(text(page())).toContain("fatal: bad config line 12 in file .git/config");
    await click(button("Retry", page()));
    expect(double.of("listRemotes").length).toBe(2);
  });

  test("busy: the page actions are unavailable with the busy reason, and the list stays", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()), { operationRunning: true });
    expect(page().querySelectorAll('[role="option"]').length).toBe(3);
    for (const label of ["Add remote", "Change URL…", "Prune…", "Remove…"]) expect(tool(label).getAttribute("aria-disabled")).toBe("true");
    for (const label of ["Add remote", "Prune…"]) expect(document.getElementById(tool(label).getAttribute("aria-describedby")!)?.textContent).toBe(BUSY);
    expect(await hoverTooltip(tool("Add remote"))).toEqual([BUSY]);
  });
});

describe("toolbar and menus (FR-026, plan.md D10, D12, D13)", () => {
  test("the toolbar holds the D10 actions for the selected remote and the icon button More actions", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()));
    expect(toolNames()).toEqual(TOOLBAR);
    expect(tool("More actions").getAttribute("aria-haspopup")).toBe("menu");
  });

  test("the page has two Tab stops: the list and one toolbar control", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()));
    const stops = tabStops(page());
    expect(stops.length).toBe(2);
    expect(stops.map((e) => e.getAttribute("role") ?? e.closest('[role="toolbar"]')?.getAttribute("role"))).toEqual(["toolbar", "listbox"]);
  });

  test("arrow keys move the selection in the list, and the toolbar keeps one Tab stop while arrows move the focus", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()));
    const box = list()!;
    expect(option("origin").getAttribute("aria-selected")).toBe("true");
    await press(box, "ArrowDown");
    expect(option("mirror").getAttribute("aria-selected")).toBe("true");
    expect(box.getAttribute("aria-activedescendant")).toBe(option("mirror").id);
    await press(box, "End");
    expect(option("upstream").getAttribute("aria-selected")).toBe("true");
    await press(box, "Home");
    expect(option("origin").getAttribute("aria-selected")).toBe("true");
    await keyboardFocus(tool("Add remote"));
    await press(tool("Add remote"), "ArrowRight");
    expect(document.activeElement).toBe(tool("Change URL…"));
    expect([...toolbar()!.querySelectorAll("button")].filter((b) => b.tabIndex === 0).map((b) => text(b))).toEqual(["Change URL…"]);
  });

  test("Shift+F10 on the list opens the row menu; Clear push URL is unavailable with the reason no push URL (D13)", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()));
    await press(list()!, "F10", { shiftKey: true });
    expect(menuLabels()).toEqual(MENU);
    const clear = menuItem("Clear push URL");
    expect(clear.getAttribute("aria-disabled")).toBe("true");
    expect(text(clear.querySelector('[data-slot="menu-reason"]')!)).toBe("no push URL");
  });

  test("More actions opens the same menu, and a right-click selects the row and opens its menu", async () => {
    await mountPage(RemotesPage, createRemotesDouble(THREE()));
    await click(tool("More actions"));
    expect(menuLabels()).toEqual(MENU);
    await press(document.activeElement ?? document.body, "Escape");
    await act(async () => void option("mirror").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await settle();
    expect(option("mirror").getAttribute("aria-selected")).toBe("true");
    expect(menuLabels()).toEqual(["Change URL…", "Set push URL…", "Clear push URL", "Use as default push remote", "Change key file…", "Rename…", "Prune…", "Remove…"]);
    expect(menuItem("Clear push URL").getAttribute("aria-disabled")).toBeNull();
  });

  test("a read-only remote keeps Prune… available and shows its reason on the configuration actions (D12)", async () => {
    await mountPage(RemotesPage, createRemotesDouble(view([UPSTREAM])));
    for (const label of ["Change URL…", "Set push URL…", "Rename…", "Remove…"]) expect(tool(label).getAttribute("aria-disabled")).toBe("true");
    expect(tool("Prune…").getAttribute("aria-disabled")).toBeNull();
    await press(list()!, "F10", { shiftKey: true });
    expect(menuItem("Prune…").getAttribute("aria-disabled")).toBeNull();
    expect(text(menuItem("Remove…").querySelector('[data-slot="menu-reason"]')!)).toBe(GLOBAL_REASON);
    expect(menuLabels()).not.toContain("Change key file…");
  });

  test("several repository default push values make the default push action unavailable with the multiple-values reason (FR-023)", async () => {
    await mountPage(RemotesPage, createRemotesDouble(view([remote("origin"), remote("fork")], { pushDefaultMultiple: ["origin", "fork"] })));
    await press(list()!, "F10", { shiftKey: true });
    const item = menuItem("Use as default push remote");
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(text(item.querySelector('[data-slot="menu-reason"]')!)).toBe("This key has several values. Change it in a terminal.");
  });
});

describe("no raw URL in the DOM (FR-003, SC-002)", () => {
  test("Change URL on a URL with sign-in data starts empty with the note, and neither the DOM nor the status texts hold the typed password", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool("Change URL…"));
    expect(text(page())).toContain("The stored URL holds sign-in data. Arbareto does not show it. Enter the full new URL.");
    expect(field("URL").value).toBe("");
    await type(field("URL"), RAW_URL);
    await click(button("Change URL", page()));
    expect((double.pending("reviewWorkbench")!.args[1] as { change: { url: string } }).change.url).toBe(RAW_URL);
    await answer(double.pending("reviewWorkbench"), reviewed(plan("set-url", "origin", { url: url("https://user:<redacted>@example.invalid/r.git", { hasUserInfo: true }) })));
    const after = view([remote("origin", { fetchUrls: [url("https://user:<redacted>@example.invalid/r.git", { hasUserInfo: true })] })]);
    await answer(double.pending("runWorkbench"), succeeded({ action: "remote-change", view: after }));
    expect(text(option("origin"))).toContain("Fetch: https://user:<redacted>@example.invalid/r.git");
    expectNoSecret(mounted.host, mounted.operations);
  });

  test("an Add refusal for a password in the URL shows the approved text and no part of the URL", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool("Add remote"));
    await type(field("Name"), "backup");
    await type(field("URL"), RAW_URL);
    await click(button("Add", page()));
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "credentials-in-url" }));
    expect(text(page())).toContain("Remove the password from the URL. Arbareto does not store passwords in Git configuration.");
    expectNoSecret(mounted.host, mounted.operations);
  });
});

describe("Settings view entry (FR-001)", () => {
  async function renderSettings(target: typeof TARGET | null) {
    const names = ["readSyncSettings", "setSshClient", "chooseSyncPath", "clearSyncPath", "launchPuttygen", "setDefaultPullAction", "setSwitchChoice", "readGitSettings", "reviewWorkbench", "runWorkbench", "listDictionaries", "readDictionary", "downloadDictionary", "importDictionary", "removeDictionary", "setSpelling", "openLicenceLink", "cancel", "listRemotes", "reviewSync", "sync"];
    const calls: string[] = [];
    const waiting = new Map<string, (response: unknown) => void>();
    const answer = (operation: string) => (operation === "readSyncSettings" ? succeeded(settings("pull")) : operation === "listRemotes" ? succeeded(THREE()) : undefined);
    const make =
      (operation: string) =>
      () => {
        calls.push(operation);
        const value = answer(operation);
        return value === undefined ? new Promise((resolve) => void waiting.set(operation, resolve)) : Promise.resolve(value);
      };
    const bridge = contractChecked(Object.fromEntries(names.map((n) => [n, make(n)]))) as never;
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const draw = async (target: typeof TARGET | null, worktreeKey = WORKTREE_KEY) => {
      await act(async () =>
        root.render(
          <SettingsView
            bridge={bridge}
            target={target}
            wslDistro={null}
            spelling={createSpellingStore()}
            repository={target === null ? null : { worktreeKey, proposals: [] }}
            operationRunning={false}
            onOperation={() => {}}
            onEnded={() => {}}
            askTrust={async () => false}
            page="Remotes"
            onClose={() => void (closed.count += 1)}
          />,
        ),
      );
      await settle();
    };
    roots.push(async () => {
      await act(async () => root.unmount());
      host.remove();
    });
    await draw(target);
    return Object.assign(calls, { draw, waiting });
  }
  const closed = { count: 0 };

  // Control: remove the `isComposing` line of `RemoteForm`; this test must fail. The Settings view above the form also closes on Escape.
  test("Escape that ends a text composition closes neither the remote form nor the Settings view; the next Escape closes only the form", async () => {
    closed.count = 0;
    await renderSettings(TARGET);
    await click(tool("Add remote"));
    const form = () => page().querySelector('[data-slot="remote-form"]');
    const name = form()!.querySelector("input")!;
    await press(name, "Escape", { isComposing: true });
    expect({ form: form() !== null, closed: closed.count }).toEqual({ form: true, closed: 0 });
    await press(name, "Escape");
    expect({ form: form() !== null, closed: closed.count }).toEqual({ form: false, closed: 0 });
  });

  test("Escape in the row menu closes the menu and not the Settings view", async () => {
    closed.count = 0;
    await renderSettings(TARGET);
    await press(list()!, "F10", { shiftKey: true });
    expect(menuLabels()).toEqual(MENU);
    await press(document.activeElement ?? document.body, "Escape");
    expect(closed.count).toBe(0);
    expect(document.querySelector('[data-view="settings"]')).not.toBeNull();
  });
  const tabs = () => [...document.querySelectorAll('[data-section="pageList"] [role="tab"]')].map((t) => text(t));

  test("the page Remotes follows the Git pages and shows the remotes of the open repository", async () => {
    const calls = await renderSettings(TARGET);
    expect(tabs().slice(7, 10)).toEqual(["Advanced", "Remotes", "SSH"]);
    expect(calls).toContain("listRemotes");
    expect(text(option("origin"))).toContain("14 remote-tracking branches");
  });

  test("the refusal of a change does not show after another repository opened", async () => {
    const { draw, waiting } = await renderSettings(TARGET);
    await click(tool("Change URL…"));
    await type(field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()));
    await draw({ repositoryId: fixtureId(77), repositoryGeneration: 1 }, "b".repeat(64));
    const before = text(page());
    await act(async () => waiting.get("reviewWorkbench")!(refused("WORKBENCH_UNAVAILABLE", { reason: "credentials-in-url" })));
    await settle();
    expect(before).not.toContain("https://git.example.invalid/n.git");
    expect(page().querySelector('[data-slot="remote-form"]') === null).toBe(true);
    expect(text(page())).toBe(before);
  });

  test("without a repository, the page Remotes states that it needs one", async () => {
    const calls = await renderSettings(null);
    expect(text(document.querySelector('[data-section="pageContent"]')!)).toContain("Open a repository to manage its remotes.");
    expect(calls).not.toContain("listRemotes");
  });
});

