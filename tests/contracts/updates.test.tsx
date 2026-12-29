// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { UpdateStatus } from "../../src/contracts/update-check";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { answer, click, createSyncBridge, createWorld, menuItem, mountWorkbench, settle, succeeded, text, unmountAll, warmWorkbench } from "./sync-fake";

// Feature 018 T049, plan.md D8 and "Update check", spec FR-030, FR-031, FR-034, FR-035. Boards B4 and B5.
for (const source of ["../../src/frontend/settings/UpdatesPage.tsx", "../../src/frontend/app/UpdateNotice.tsx", "../../src/frontend/about/AboutDialog.tsx"]) printOrigin(source, import.meta.dir);

registerDom();
const { createRoot } = await import("react-dom/client");
const { UpdatesPage } = await import("../../src/frontend/settings/UpdatesPage");
const { AboutOverview } = await import("../../src/frontend/about/AboutDialog");
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);

const NOTE =
  "Arbareto then sends one request to api.github.com at each start. GitHub sees the IP address of this computer. Arbareto sends no account and no data about your repositories. Arbareto does not download or install updates. A change takes effect at the next start.";
const NO_CHANNEL = "This build has no release channel.";
const FAILED = { requestId: null, state: "rejected", code: "SETTINGS_NOT_SAVED" };
const tools = (updateCheck: boolean) => succeeded({ terminal: "windowsTerminal", fonts: { uiSize: null, codeSize: null, codeFont: null }, updateCheck });

const unmounts: (() => void)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) unmount();
  await unmountAll();
});
async function render(node: React.ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();
  return host;
}

describe("Settings page Updates (board B4)", () => {
  async function page(channel: "local" | "preview", stored: boolean) {
    const double = createSyncBridge(createWorld());
    const host = await render(<UpdatesPage bridge={double.bridge as never} channel={channel} />);
    await answer(double.pending("readToolSettings"), tools(stored));
    return { double, host, box: host.querySelector<HTMLInputElement>('input[type="checkbox"]')! };
  }

  test("the setting is off by default, and the note states the request", async () => {
    const { host, box } = await page("preview", false);
    expect([box.checked, box.disabled]).toEqual([false, false]);
    expect(text(host)).toContain("Check for updates at start");
    expect(text(host)).toContain(NOTE);
    expect(text(host)).not.toContain(NO_CHANNEL);
    expect(document.getElementById(box.getAttribute("aria-describedby")!)?.textContent).toBe(NOTE);
  });

  test("Settings of a preview build offers the setting", async () => {
    const environment = { buildIdentity: { version: "0.1.9", commit: "c".repeat(40), channel: "preview" as const }, platformScope: "qualification-target" as const, detectedVersion: "2.55.0.windows.3", minimumVersion: "2.55.0.windows.3", qualification: "passed" as const, markers: [], damagedMarkers: [] };
    const double = await mountWorkbench(workbench, createWorld(), undefined, { environment });
    const view = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === "View")!;
    await act(async () => view.focus());
    await click(view);
    await click(menuItem("Settings…"));
    await settle();
    await click([...document.querySelectorAll('[data-section="pageList"] [role="tab"]')].find((e) => text(e) === "Updates")!);
    await answer(double.pending("readToolSettings"), tools(false));
    const box = document.querySelector<HTMLInputElement>('[data-section="pageContent"] input[type="checkbox"]')!;
    expect(box.disabled).toBe(false);
  });

  test("a change saves at once, and a failed save stays off with one notice", async () => {
    const { double, host, box } = await page("preview", false);
    await click(box);
    expect(double.pending("setUpdateCheck")!.args[0]).toEqual({ enabled: true });
    expect(box.checked).toBe(false);
    await answer(double.pending("setUpdateCheck"), FAILED);
    expect(box.checked).toBe(false);
    expect(host.querySelectorAll('[role="alert"]').length).toBe(1);
    await click(box);
    await answer(double.pending("setUpdateCheck"), succeeded({ ok: true }));
    expect(box.checked).toBe(true);
    expect(host.querySelectorAll('[role="alert"]').length).toBe(0);
  });

  test("a local build shows the setting unavailable, with its reason, even when the stored setting is on", async () => {
    const { double, host, box } = await page("local", true);
    expect([box.checked, box.disabled]).toEqual([false, true]);
    expect(text(host)).toContain(NO_CHANNEL);
    const described = box.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual([NO_CHANNEL, NOTE]);
    expect(double.count("setUpdateCheck")).toBe(0);
  });
});

describe("the update notice of the status line (board B5)", () => {
  const button = (name: string) => [...document.querySelectorAll("footer button")].find((b) => b.textContent === name) as HTMLElement | undefined;
  const footer = () => text(document.querySelector("footer")!);

  async function start(status: unknown) {
    const double = await mountWorkbench(workbench, createWorld());
    await answer(double.pending("checkForUpdate"), status);
    return double;
  }

  test("one check at the start; a newer version shows the notice with Release page and Dismiss", async () => {
    const double = await start(succeeded({ result: "available", version: "0.2.0" }));
    expect(footer()).toContain("Arbareto 0.2.0 is available.");
    await double.rerender({ session: 1 });
    expect(double.count("checkForUpdate")).toBe(1);

    await click(button("Release page")!);
    expect(double.pending("openReleaseLink")!.args[0]).toEqual({ target: "tag", version: "0.2.0" });
    await answer(double.pending("openReleaseLink"), { requestId: null, state: "failed", code: "RELEASE_LINK_OPEN_FAILED", result: { shellExecuteResult: 2 } });
    expect(footer()).toContain("Release page did not complete: RELEASE_LINK_OPEN_FAILED.");

    await click(button("Dismiss")!);
    expect(footer()).not.toContain("is available");
    expect(button("Release page") === undefined).toBe(true);
    // Focus stays in the status line when its button goes away.
    expect(document.activeElement?.closest("footer") !== null).toBe(true);
  });

  test.each([
    ["off", succeeded({ result: "skipped", reason: "off" })],
    ["local", succeeded({ result: "skipped", reason: "local" })],
    ["up to date", succeeded({ result: "upToDate" })],
    ["failed", succeeded({ result: "failed", code: "TIMEOUT" })],
    ["no service result", { requestId: null, state: "unknown", code: "STATE_UNKNOWN" }],
  ])("%s shows no notice", async (_, status) => {
    await start(status);
    expect(footer()).not.toContain("is available");
    expect(button("Dismiss") === undefined).toBe(true);
  });
});

describe("the About row (board B5)", () => {
  test("a running check shows Checking… until its result arrives", async () => {
    const double = createSyncBridge(createWorld());
    const host = await render(<AboutOverview scope="qualification-target" build={{ version: "0.1.9", commit: "a".repeat(40), channel: "preview" }} repositoryUrl="https://github.com/auric/arbareto" bridge={double.bridge as never} />);
    const row = () => [...host.querySelectorAll("p")].map((p) => p.textContent).find((t) => t?.startsWith("Update check: "));
    await answer(double.pending("readUpdateStatus"), succeeded({ result: "checking" }));
    expect(row()).toBe("Update check: Checking…");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 1100))));
    await answer(double.pending("readUpdateStatus"), succeeded({ result: "upToDate" }));
    expect(row()).toBe("Update check: Up to date");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 1100))));
    expect(double.count("readUpdateStatus")).toBe(2);
  });

  test.each([
    [{ result: "notChecked" }, "Not checked"],
    [{ result: "skipped", reason: "off" }, "Not checked"],
    [{ result: "skipped", reason: "local" }, "Not checked"],
    [{ result: "upToDate" }, "Up to date"],
    [{ result: "available", version: "0.2.0" }, "Version 0.2.0 is available"],
    [{ result: "failed", code: "TIMEOUT" }, "Check failed (TIMEOUT)"],
    [{ result: "failed", code: "HTTP_STATUS", status: 403 }, "Check failed (HTTP_STATUS 403)"],
    [{ result: "failed", code: "NO_RESULT" }, "Check failed (NO_RESULT)"],
  ] satisfies [UpdateStatus, string][])("%j shows %s", async (status, shown) => {
    const double = createSyncBridge(createWorld());
    const host = await render(<AboutOverview scope="qualification-target" build={{ version: "0.1.9", commit: "a".repeat(40), channel: "preview" }} repositoryUrl="https://github.com/auric/arbareto" bridge={double.bridge as never} />);
    await answer(double.pending("readUpdateStatus"), succeeded(status));
    expect([...host.querySelectorAll("p")].map((p) => p.textContent)).toContain(`Update check: ${shown}`);
    // About only reads. It never starts a check.
    expect(double.count("checkForUpdate")).toBe(0);
  });
});
