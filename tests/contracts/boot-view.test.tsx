// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { act, isValidElement, type ReactElement, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import type { BootProps, Environment } from "../../src/frontend/boot/BootView";
import { contractChecked, fixtureId } from "./bridge-contract";

printOrigin("../../src/frontend/boot/BootView.tsx", import.meta.dir);
// tests/dom.ts: Base UI must first evaluate with a DOM, so the modules that load it come after registerDom().
registerDom();
const { renderToStaticMarkup } = await import("react-dom/server");
const { createRoot } = await import("react-dom/client");
const { BootView, bootActions, markBootView, unsupportedGitText } = await import("../../src/frontend/boot/BootView");
const { Button } = await import("../../src/frontend/components/ui/button");
const CANCELED = { requestId: null, state: "canceled" as const };

const environment = (fields: Partial<Environment> = {}): Environment => ({
  buildIdentity: { version: "0.1.0", commit: "c".repeat(40) + "-dirty", channel: "local" },
  platformScope: "other",
  detectedVersion: "2.43.0.windows.1",
  minimumVersion: "2.55.0.windows.3",
  qualification: "unverified",
  markers: [],
  damagedMarkers: [],
  ...fields,
});

const render = (env: Environment) => renderToStaticMarkup(<BootView state="facts" environment={env} onSelectGit={async () => CANCELED} onDismissMarker={() => {}} />);

const FRAME_HEADER = /<header\b[^>]*style="height:var\(--h-header\)"[^>]*><h1[^>]*>Arbareto<\/h1><\/header>/;

describe("boot view", () => {
  // T363: the one-view frame. plan.md "Compact token system" gives the header height and the Surface role.
  test("the blocked state has one header row, one Surface panel, the visible facts before the details, and a primary Select Git", () => {
    const html = render(environment({ gitCode: "GIT_UNAVAILABLE", reason: "selected-missing", path: "C:\\Git\\git.exe", selectedPath: "C:\\Git\\git.exe", previousVersion: "2.42.0.windows.1", admission: "admitted" }));
    const count = (pattern: RegExp) => html.match(pattern)?.length ?? 0;
    expect(count(/<header\b/g)).toBe(1);
    expect(html).toMatch(FRAME_HEADER);
    expect(count(/class="[^"]*\bbg-surface\b/g)).toBe(1);
    expect(count(/<dl\b/g)).toBe(2);
    const labels = [...html.matchAll(/<dt>([^<]*)<\/dt>/g)].map((m) => m[1]);
    expect(labels).toEqual(["Selected Git", "Git updated", "Minimum Git version", "Admission", "Reason", "Path", "Build", "Platform scope", "Detected Git version", "Qualification", "Last result"]);
    expect(count(/<dd>/g)).toBe(labels.length);
    expect(html).toMatch(/<dt>Build<\/dt><dd>0\.1\.0 c{40}-dirty<\/dd>/);
    for (const label of labels) expect(html).not.toContain(`<p>${label}`);
    // A screen reader reads the blocked line before its details.
    const blocked = html.indexOf("Arbareto needs Git. Select the Git to use.");
    expect(blocked).toBeGreaterThan(-1);
    expect(blocked).toBeLessThan(html.indexOf("<dl"));
    const select = html.match(/<button\b[^>]*>Select Git<\/button>/)?.[0] ?? "";
    expect(select).toContain('data-slot="button"');
    expect(select).toContain("bg-primary");
  });

  test("the loading and unavailable states use the same frame", () => {
    for (const html of [renderToStaticMarkup(<BootView state="loading" />), renderToStaticMarkup(<BootView state="unavailable" code="SERVICE_UNAVAILABLE" />)]) {
      expect(html).toMatch(FRAME_HEADER);
      expect(html.match(/class="[^"]*\bbg-surface\b/g)?.length).toBe(1);
    }
  });

  test("the unavailable state names the code", () => {
    // B4-4: plan.md "Status and fallback texts": each code shows in the code font.
    expect(renderToStaticMarkup(<BootView state="unavailable" code="SERVICE_UNAVAILABLE" />)).toMatch(/Git service not connected: <code[^>]*>SERVICE_UNAVAILABLE<\/code>/);
  });

  test("B4-4: the blocked Git state shows its code in the code font", () => {
    expect(render(environment({ gitCode: "GIT_CHANGED" }))).toMatch(/Git changed: <code[^>]*>GIT_CHANGED<\/code>/);
  });

  test("the facts state shows the build identity and the T064 labels", () => {
    const html = render(environment());
    expect(html).toContain("c".repeat(40) + "-dirty");
    expect(html).toContain("Unsigned local test package");
    expect(html).toContain("Unqualified platform");
    expect(html).not.toContain("Select Git");
  });

  test("the selected Git shows the selected path, and a Runs line only for another resolved path", () => {
    const wrapper = "C:\\Git\\cmd\\git.exe";
    const resolved = "C:\\Git\\mingw64\\libexec\\git-core\\git.exe";
    const viaWrapper = render(environment({ selectedPath: wrapper, executablePath: resolved }));
    expect(viaWrapper).toContain(`<dt>Selected Git</dt><dd>${wrapper}</dd><dt>Runs</dt><dd>${resolved}</dd>`);
    const direct = render(environment({ selectedPath: resolved, executablePath: resolved }));
    expect(direct).toContain(`<dt>Selected Git</dt><dd>${resolved}</dd>`);
    expect(direct).not.toContain("<dt>Runs</dt>");
    expect(render(environment())).not.toContain("Selected Git");
  });

  test("each Git code shows a blocked state with both versions and Select Git", () => {
    for (const gitCode of ["GIT_UNAVAILABLE", "GIT_UNSUPPORTED", "GIT_CHANGED"] as const) {
      const html = render(environment({ gitCode }));
      expect(html).toContain(gitCode);
      expect(html).toContain("2.43.0.windows.1");
      expect(html).toContain("2.55.0.windows.3");
      expect(html).toContain("Select Git");
    }
  });

  test("a Git reason and its path show in the blocked state", () => {
    const path = "C:\\Git\\mingw64\\bin\\git.exe";
    const html = render(environment({ gitCode: "GIT_UNAVAILABLE", reason: "selected-missing", path }));
    for (const text of ["GIT_UNAVAILABLE", "selected-missing", path, "Select Git"]) expect(html).toContain(text);
  });

  test("a startup upgrade shows a non-blocking update line, and no line without previousVersion", () => {
    const html = render(environment({ detectedVersion: "2.56.0.windows.1", previousVersion: "2.55.0.windows.3", admission: "admitted" }));
    expect(html).toContain("<dt>Git updated</dt><dd>2.55.0.windows.3 → 2.56.0.windows.1</dd>");
    expect(html).not.toContain("Select Git");
    expect(render(environment({ detectedVersion: "2.56.0.windows.1", admission: "admitted" }))).not.toContain("Git updated");
  });

  test("any other Git code shows as plain text with Select Git", () => {
    for (const gitCode of ["DEADLINE", "OUTPUT_LIMIT", "UNKNOWN_TARGET", "PROCESS_OWNERSHIP_FAILED", "UNSUPPORTED_REPOSITORY", "GIT_FAILED"] as const) {
      const html = render(environment({ gitCode }));
      expect(html).toContain(gitCode);
      expect(html).toContain("Select Git");
    }
  });

  test("each recovery marker shows its facts and a Dismiss action", () => {
    const marker = { markerId: crypto.randomUUID(), kind: "commit" as const, startedAt: "2026-10-02T10:00:00Z", worktreeRoot: "C:\\repo" };
    const html = render(environment({ platformScope: "qualification-target", markers: [marker], markerLimit: 64, unloadedMarkers: 3 }));
    expect(html).not.toContain("Unqualified platform");
    for (const text of ["commit", "C:\\repo", "2026-10-02T10:00:00Z", "Dismiss", "Marker limit: 64", "Unloaded marker files: 3"]) expect(html).toContain(text);
  });

  test("each damaged marker shows its label, its file name, and a Dismiss action", () => {
    const damagedMarkers = [{ markerId: crypto.randomUUID(), fileName: "broken.json" }];
    const html = render(environment({ damagedMarkers }));
    for (const text of ["Damaged recovery marker", "broken.json", "Dismiss"]) expect(html).toContain(text);
    expect(html).not.toContain("Marker limit");
    expect(render(environment())).not.toContain("Damaged recovery marker");
  });

  test("each button calls its action with the marker ID", () => {
    const markers = ["a", "b"].map((markerId) => ({ markerId, kind: "commit" as const, startedAt: "2026-10-02T10:00:00Z", worktreeRoot: "C:\\repo" }));
    const calls: string[] = [];
    const damagedMarkers = [{ markerId: "c", fileName: "broken.json" }];
    const props: BootProps = { state: "facts", environment: environment({ gitCode: "GIT_UNAVAILABLE", markers, damagedMarkers }), onSelectGit: async () => (calls.push("select"), CANCELED), onDismissMarker: (id) => calls.push(`dismiss ${id}`) };
    // A direct component call inside a render keeps the hooks valid and returns the element tree.
    let tree: ReactNode;
    const Probe = () => ((tree = BootView(props)), null);
    renderToStaticMarkup(<Probe />);
    for (const button of buttons(tree)) button.props.onClick();
    expect(calls).toEqual(["select", "dismiss a", "dismiss b", "dismiss c"]);
  });

  test("Select Git calls chooseGit and Dismiss calls dismissRecoveryMarker, then each reloads", async () => {
    const calls: unknown[] = [];
    const done = { requestId: null, state: "succeeded" as const };
    const actions = bootActions(
      contractChecked({
        chooseGit: async () => (calls.push("chooseGit"), done),
        dismissRecoveryMarker: async (payload: { markerId: string }) => (calls.push(payload), done),
      }),
      (chosen) => calls.push(chosen === undefined ? "reload" : ["reload", chosen]),
    );
    actions.onSelectGit();
    actions.onDismissMarker(fixtureId(0x501));
    await Bun.sleep(0);
    expect(calls).toEqual(["chooseGit", { markerId: fixtureId(0x501) }, ["reload", done], "reload"]);
  });

  test("the boot-view mark happens once", () => {
    markBootView();
    markBootView();
    expect(performance.getEntriesByName("arbareto:boot-view", "mark")).toHaveLength(1);
  });
});

// A `chooseGit` result other than `succeeded` or `canceled` shows its code and text (contract §3, §9), as a refused repository does.
// Feature 007 contracts/release.md §6: the boot view takes the About marker rule and has no release button.
describe("build channel marker", () => {
  const host = (html: string) => Object.assign(document.createElement("div"), { innerHTML: html });
  const plain = (html: string) => [...host(html).querySelectorAll("p")].map((p) => p.textContent?.trim());
  const releaseButtons = (html: string) => [...host(html).querySelectorAll("button")].filter((b) => ["Hunspell source", "Source at this commit"].includes(b.textContent?.trim() ?? ""));

  test("channel local shows the unsigned local test package line, no Preview line, and no release button", () => {
    const html = render(environment());
    expect(plain(html)).toContain("Unsigned local test package");
    expect(plain(html)).not.toContain("Preview");
    expect(releaseButtons(html)).toHaveLength(0);
  });

  test("channel preview shows the Preview line, no local package line, and no release button", () => {
    const html = render(environment({ buildIdentity: { version: "0.1.0", commit: "c".repeat(40), channel: "preview" } }));
    expect(plain(html)).toContain("Preview");
    expect(plain(html)).not.toContain("Unsigned local test package");
    expect(releaseButtons(html)).toHaveLength(0);
  });
});

// tasks.md T443 (UX6).
const TOO_OLD = "This Git is version 2.47.1.windows.2. Arbareto needs 2.55.0.windows.3 or later. Update Git, then select it again.";
const NOT_GIT = "Arbareto cannot use this file as Git. Select another Git.";

describe("the text of a Git that Arbareto cannot use", () => {
  const minimumVersion = "2.55.0.windows.3";
  test.each([
    ["a lower version", "2.47.1.windows.2", TOO_OLD],
    ["the same release with a lower build", "2.55.0.windows.2", TOO_OLD.replace("2.47.1.windows.2", "2.55.0.windows.2")],
    // `git-installation.ts` `configPaths` refuses an admitted version with GIT_UNSUPPORTED and its version.
    ["the minimum version", "2.55.0.windows.3", NOT_GIT],
    ["a higher version", "2.100.0.windows.1", NOT_GIT],
    // `admission.ts` refuses a version without `windows.N` on Windows. No order against the minimum exists.
    ["a version without a Windows build", "2.47.1", NOT_GIT],
    ["no version", undefined, NOT_GIT],
  ])("%s", (_, detectedVersion, expected) => {
    expect(unsupportedGitText("GIT_UNSUPPORTED", { minimumVersion, detectedVersion })).toBe(expected);
    expect(render(environment({ gitCode: "GIT_UNSUPPORTED", detectedVersion }))).toContain(`<p class="font-semibold">${expected}</p>`);
  });

  test("a minimum without a Windows build compares major, minor, and patch", () => {
    expect(unsupportedGitText("GIT_UNSUPPORTED", { minimumVersion: "2.55.0", detectedVersion: "2.54.9" })).toStartWith("This Git is version 2.54.9.");
    expect(unsupportedGitText("GIT_UNSUPPORTED", { minimumVersion: "2.55.0", detectedVersion: "2.55.0-rc1" })).toBe(NOT_GIT);
  });

  test("another code has no such text, also with a lower version", () => {
    for (const code of ["DEADLINE", "GIT_UNAVAILABLE", undefined]) expect(unsupportedGitText(code, { minimumVersion, detectedVersion: "2.47.1.windows.2" })).toBeNull();
  });
});

describe("Show details", () => {
  test("the button shows and hides Build, Platform scope, Detected Git version, Qualification, and Last result", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => root.render(<BootView state="facts" environment={environment({ gitCode: "GIT_UNAVAILABLE", detectedVersion: undefined })} onSelectGit={async () => CANCELED} onDismissMarker={() => {}} />));
      const toggle = host.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
      const area = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const state = () => [toggle.textContent, toggle.getAttribute("aria-expanded"), area.hidden];
      expect(state()).toEqual(["Show details", "false", true]);
      expect([...area.querySelectorAll("dt")].map((e) => e.textContent)).toEqual(["Build", "Platform scope", "Detected Git version", "Qualification", "Last result"]);
      const visible = [...host.querySelectorAll("p, dt, dd")].filter((e) => !area.contains(e)).map((e) => e.textContent);
      expect(visible).toEqual(["Arbareto needs Git. Select the Git to use.", "Minimum Git version", "2.55.0.windows.3", "Unsigned local test package", "Unqualified platform", ""]);
      await act(async () => toggle.focus());
      await act(async () => toggle.click());
      expect(state()).toEqual(["Hide details", "true", false]);
      expect(document.activeElement).toBe(toggle);
      expect(area.textContent).toContain("0.1.0 " + "c".repeat(40) + "-dirty");
      await act(async () => toggle.click());
      expect(state()).toEqual(["Show details", "false", true]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  test("a view with an admitted Git shows every fact without the button", () => {
    const html = render(environment({ admission: "admitted" }));
    expect(html).not.toContain("Show details");
    expect(html).not.toContain(" hidden=");
    expect(html).toContain("<dt>Build</dt>");
  });
});

describe("Select Git result", () => {
  test("each failed attempt replaces the last result, is in one live region, and keeps the focus on Select Git", async () => {
    const minimumVersion = "2.55.0.windows.3";
    const answers = [
      { requestId: null, state: "failed", code: "GIT_UNSUPPORTED", result: { detectedVersion: "2.47.1.windows.2", minimumVersion } },
      { requestId: null, state: "failed", code: "GIT_UNSUPPORTED", result: { minimumVersion } },
      { requestId: null, state: "failed", code: "DEADLINE", result: { minimumVersion } },
    ];
    const expected = [TOO_OLD, NOT_GIT, "Select Git did not complete: DEADLINE"];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    let round = 0;
    try {
      await act(async () => root.render(<BootView state="facts" environment={environment({ gitCode: "GIT_UNAVAILABLE", detectedVersion: undefined })} onSelectGit={async () => answers[round]! as never} onDismissMarker={() => {}} />));
      const select = [...host.querySelectorAll("button")].find((b) => b.textContent === "Select Git")!;
      await act(async () => select.focus());
      let last: Element | null = null;
      for (; round < answers.length; round += 1) {
        await act(async () => select.click());
        const live = [...host.querySelectorAll('[role="alert"], [role="status"], [aria-live]')].filter((e) => e.textContent !== "");
        expect(live.map((e) => e.textContent)).toEqual([expected[round]!]);
        // A new element makes the screen reader read an equal text again.
        expect(live[0]).not.toBe(last);
        last = live[0]!;
        expect([...host.querySelectorAll("dt")].find((e) => e.textContent === "Last result")!.nextElementSibling!.textContent).toBe(answers[round]!.code);
        expect(document.activeElement).toBe(select);
      }
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  async function mountBlocked(response: unknown) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<BootView state="facts" environment={environment({ gitCode: "GIT_UNAVAILABLE" })} onSelectGit={async () => response as never} onDismissMarker={() => {}} />));
    const select = [...host.querySelectorAll("button")].find((b) => b.textContent === "Select Git")!;
    await act(async () => select.click());
    return {
      host,
      done: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }

  test("a rejected chooseGit shows its code and its text in an alert", async () => {
    const view = await mountBlocked({ requestId: crypto.randomUUID(), state: "rejected", code: "GIT_UNAVAILABLE", result: { text: "The selected file is not a Git executable.", path: "C:\Tools\other.exe", minimumVersion: "2.55.0.windows.3" } });
    try {
      const alert = view.host.querySelector('[role="alert"]');
      expect(alert).not.toBeNull();
      expect(alert!.textContent).toContain("Select Git did not complete: GIT_UNAVAILABLE");
      expect(alert!.querySelector("code")?.textContent).toBe("GIT_UNAVAILABLE");
      expect(alert!.textContent).toContain("The selected file is not a Git executable.");
      expect(alert!.textContent).toContain("C:\Tools\other.exe");
    } finally {
      await view.done();
    }
  });

  test("a canceled chooseGit shows nothing", async () => {
    const view = await mountBlocked(CANCELED);
    try {
      expect(view.host.querySelector('[role="alert"]')).toBeNull();
      expect(view.host.textContent).not.toContain("did not complete");
    } finally {
      await view.done();
    }
  });
});

// Contract §11 "Distro start": a dismissal of a marker in a stopped distro reports phase `wsl-starting`. The boot view has no Cancel for it.
describe("marker dismissal start", () => {
  test("a wsl-starting event shows the start text in a live region below the markers, without Cancel, until the dismissal ends", async () => {
    const marker = { markerId: crypto.randomUUID(), kind: "commit" as const, startedAt: "2026-10-02T10:00:00Z", worktreeRoot: "\\\\wsl.localhost\\Ubuntu-26.04\\home\\me\\repo" };
    let progress: ((event: never) => void) | undefined;
    let end: () => void = () => {};
    const onDismissMarker = (_: string, onProgress?: unknown) => {
      progress = onProgress as (event: never) => void;
      return new Promise<void>((resolve) => (end = resolve));
    };
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => root.render(<BootView state="facts" environment={environment({ markers: [marker] })} onSelectGit={async () => CANCELED} onDismissMarker={onDismissMarker} />));
      await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Dismiss")!.click());
      await act(async () => progress!({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "running", phase: "wsl-starting", counters: {}, distro: "Ubuntu-26.04" } as never));
      const live = host.querySelector('[role="status"]')!;
      expect(live.textContent).toBe("Starting WSL distro Ubuntu-26.04…");
      // The live region follows the marker list.
      expect(host.querySelector("ul")!.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Cancel")).toBe(false);
      await act(async () => end());
      expect(host.querySelector('[role="status"]')!.textContent).toBe("");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});

describe("no network request", () => {
  test("no frontend source opens a network API", async () => {
    // A network API used as an identifier or by bracket access. A quote, a hyphen, or a word character next to a bare name marks a contract string or another name.
    // Feature 003 FR-022 and FR-025 texts say "the last fetch". Feature 011 plan.md D13 X15 says "fetch refspec".
    // Feature 022 plan.md "Visible texts" says "fetch settings" and "does not fetch the new remote".
    // Feature 017 plan.md G21b: "The fetch settings of <remote>" is an approved text.
    // Feature 027 plan.md "Texts" say "Background fetch …", "cannot fetch this URL type", and "does not fetch on a metered connection". `(?<!not )` also covers "cannot ".
    const network = /(?<![\w"'`-])(?<!last )(?<!Background )(?<!not )(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)(?![\w"'`-])(?! refspec)(?! settings)(?! the new remote)|\[\s*["'`](fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)["'`]\s*\]/;
    for (const source of ["fetch(url)", "window.fetch(url)", "await fetch(url)", "return fetch(u)", "const f = fetch;", "new WebSocket(u)", 'globalThis["fetch"]', "window['fetch']", "self[`fetch`]"]) expect({ source, hit: network.test(source) }).toEqual({ source, hit: true });
    for (const source of ['"fetch"', "Background fetch details", "Background fetch stopped for another Git action.", "Background fetch paused. Windows reports no internet connection.", "Background fetch paused. Windows reports no network cost.", "Background fetch paused. The network connection is metered.", "Background fetch skipped {remote}. Git starts a remote helper program for it.", "Background fetch skipped {remote}. Arbareto cannot fetch this URL type in the background.", "Background fetch skipped {remote}. A custom SSH program can ask for input.", "Background fetch skipped {remote}. PuTTY can ask for a key passphrase.", "Background fetch skipped {remote}. A Git proxy program can ask for input.", "Background fetch skipped. This repository needs a trust approval. Select Fetch to approve.", "Background fetch skipped. Select Fetch to see the reason.", "Background fetch skipped: a credential.helper setting has no value.", "Background fetch skipped. The credential helper {helper} can open a sign-in window.", "Background fetch at {time}: no change.", "Background fetch at {time}: 1 reference changed.", "Background fetch at {time}: {n} references changed.", "Background fetch of {remote} failed at {time}.", "Background fetch of {n} remotes failed at {time}.", "Background fetch of {remote}, Git exit code {code}", "Arbareto fetches the active repository at this interval. It never asks for a password, a passphrase, or a trust approval in the background. It does not fetch on a metered connection or while the window is minimized. Programs from your SSH configuration can still wait for input.", "Background fetch needs a network cost check. Arbareto does not have this check on this platform yet.", "'fetch-checkout'", "--no-lazy-fetch", "since the last fetch.", "No fetch refspec of exactly one remote", "The remote has fetch settings that Git", "does not fetch the new remote", "The fetch settings of origin map this tag"]) expect({ source, hit: network.test(source) }).toEqual({ source, hit: false });
    const sources = await Array.fromAsync(new Bun.Glob("src/frontend/**/*.{ts,tsx,html}").scan({ cwd: `${import.meta.dir}/../..` }));
    expect(sources.length).toBeGreaterThan(0);
    for (const path of sources) expect({ path, hit: network.exec(await Bun.file(`${import.meta.dir}/../../${path}`).text())?.[0] }).toEqual({ path, hit: undefined });
  });

  // Feature 006 contract Δ7: `'self'` is the app origin, which serves the bundled `hunspell.wasm`.
  test("the CSP connect-src allows only the IPC origins and the app origin", async () => {
    const config = await Bun.file(`${import.meta.dir}/../../src-tauri/tauri.conf.json`).json();
    expect(config.app.security.csp["connect-src"].split(" ")).toEqual(["ipc:", "http://ipc.localhost", "'self'"]);
  });
});

function buttons(node: ReactNode): ReactElement<{ onClick: () => void }>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(node)) return [];
  return node.type === "button" || node.type === Button ? [node] : buttons(node.props.children);
}
