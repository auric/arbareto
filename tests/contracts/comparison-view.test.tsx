// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { ChangeEntry } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

printOrigin("../../src/frontend/changes/ComparisonView.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/hunk-mapping.ts", import.meta.dir);
printOrigin("../../src/frontend/changes/patch-css.ts", import.meta.dir);
printOrigin("../../src/frontend/changes/theme-type.ts", import.meta.dir);
// `ComparisonView.tsx` loads Base UI. Base UI must first evaluate with a DOM (tests/dom.ts).
registerDom();
const { createRoot } = await import("react-dom/client");
const { ComparisonView } = await import("../../src/frontend/changes/ComparisonView");
const { decodePatch, mapHunks, singularPatch } = await import("../../src/frontend/changes/hunk-mapping");

// plan.md "Required visible states" and contract §4: the comparison pane of T134. The diff body (Pierre and its worker) needs the Vite build (T160).

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
async function show(node: ReactNode): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return host;
}
const text = (host: HTMLElement) => (host.textContent ?? "").replace(/\s+/g, " ").trim();
const buttons = (host: HTMLElement) => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const noop = () => {};

const entry: ChangeEntry = { entryId: crypto.randomUUID(), category: "unstaged", path: "src/big.bin", pathBytes: Buffer.from("src/big.bin").toString("base64") } as ChangeEntry;
const ok = (result: unknown) => ({ state: "succeeded", result }) as never;
const limited = (result: unknown) => ({ state: "limited", result }) as never;
const base64 = (s: string) => Buffer.from(s).toString("base64");
const remedy = { text: "Stage this file in a terminal.", command: "& 'C:\\Git\\cmd\\git.exe' --literal-pathspecs -C 'D:\\repo' add -- 'src/big.bin'" };
const PATCH = "diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n+n\n b\n@@ -10 +11 @@\n-c\n+d\n";
const hunk = (ordinal: number, oldStart: number, oldCount: number, newStart: number, newCount: number) => ({ hunkId: crypto.randomUUID(), ordinal, oldStart, oldCount, newStart, newCount, digest: String(ordinal).repeat(64) });
const HUNKS = [hunk(0, 1, 2, 1, 3), hunk(1, 10, 1, 11, 1)];
const comparison = (fields: Record<string, unknown>) => ({
  comparisonId: crypto.randomUUID(),
  snapshotId: crypto.randomUUID(),
  entryId: entry.entryId,
  scope: "index-to-worktree",
  completeness: { state: "complete" },
  patch: base64(""),
  hunks: [],
  support: "binary",
  fileAction: "stage",
  remedy: null,
  fileChange: "modified",
  ...fields,
});

describe("comparison view", () => {
  test("without a selected entry, it shows the hint", async () => {
    expect(text(await show(<ComparisonView entry={null} response={null} selectedHunk={null} onRefresh={noop} />))).toContain("Select a file to view its changes");
  });

  test("a pending read shows the heading with the path and scope, and the Loading placeholder", async () => {
    const host = await show(<ComparisonView entry={entry} response={null} selectedHunk={null} onRefresh={noop} />);
    for (const part of ["src/", "big.bin", "Unstaged", "Loading…"]) expect(text(host)).toContain(part);
  });

  test("the heading names the sides of the contract scope", async () => {
    const host = await show(<ComparisonView entry={entry} response={ok(comparison({}))} selectedHunk={null} onRefresh={noop} />);
    expect(host.querySelector("h2")!.getAttribute("aria-label")).toBe("src/big.bin, Unstaged, Index to working file");
  });

  test("T174: the heading h2 is select-text, its ellipsis measure span and Copy path are select-none", async () => {
    const host = await show(<ComparisonView entry={entry} response={ok(comparison({}))} selectedHunk={null} onRefresh={noop} />);
    const heading = host.querySelector("h2")!;
    expect(heading.classList.contains("select-text")).toBe(true);
    for (const part of ["folder", "file", "scope"]) expect(heading.querySelector(`[data-part="${part}"]`)!.closest(".select-text")).toBe(heading);
    expect(heading.querySelector('[data-part="ellipsis"]')!.classList.contains("select-none")).toBe(true);
    const copyPath = [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Copy path")!;
    expect(copyPath.classList.contains("select-none")).toBe(true);
  });

  test("an unsupported entry that applyFile refuses shows the limitation sentence beside the remedy with Copy command, and no diff", async () => {
    const host = await show(<ComparisonView entry={entry} response={ok(comparison({ support: "size", fileAction: "size", remedy }))} selectedHunk={null} onRefresh={noop} />);
    for (const part of ["This file is larger than the Arbareto size limit.", remedy.text, remedy.command]) expect(text(host)).toContain(part);
    expect(buttons(host)).toEqual(["Copy path", "Copy command"]);
    expect(host.querySelector("diffs-container")).toBeNull();
  });

  test("a limited supported comparison shows the limit, never a diff", async () => {
    const result = comparison({ support: "supported", completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "CANONICAL_DIFF_BYTES" }, patch: base64(PATCH), hunks: HUNKS });
    const host = await show(<ComparisonView entry={entry} response={limited(result)} selectedHunk={null} onRefresh={noop} />);
    expect(text(host)).toContain("OUTPUT_LIMIT CANONICAL_DIFF_BYTES");
    expect(host.querySelector("diffs-container")).toBeNull();
  });

  test("a missing object shows the limit and the object remedy text", async () => {
    const result = { completeness: { state: "limited", code: "OBJECT_MISSING" }, scope: "head-to-index", support: null, fileAction: "stage", remedy: null, objectRemedy: { text: "Run git fsck." } };
    const host = await show(<ComparisonView entry={{ ...entry, category: "staged" }} response={limited(result)} selectedHunk={null} onRefresh={noop} />);
    for (const part of ["OBJECT_MISSING", "Run git fsck.", "Current commit to index"]) expect(text(host)).toContain(part);
  });

  test("the heading splits a Git path at the last slash only", async () => {
    const odd = { ...entry, path: "dir/a\\b.txt" };
    const host = await show(<ComparisonView entry={odd} response={null} selectedHunk={null} onRefresh={noop} />);
    expect([host.querySelector('[data-part="folder"]')?.textContent, host.querySelector('[data-part="file"]')?.textContent]).toEqual(["dir/", "a\\b.txt"]);
  });

  test("a failed read shows its code and Refresh", async () => {
    const host = await show(<ComparisonView entry={entry} response={{ state: "failed", code: "UNKNOWN_TARGET" } as never} selectedHunk={null} onRefresh={noop} />);
    expect(text(host)).toContain("UNKNOWN_TARGET");
    expect(buttons(host)).toEqual(["Copy path", "Refresh (F5)"]);
  });

  test("a display mapping disagreement shows DISPLAY_MAPPING_FAILED and no diff", async () => {
    const result = comparison({ support: "supported", patch: base64(PATCH), hunks: [HUNKS[0], hunk(1, 10, 1, 12, 1)] });
    const host = await show(<ComparisonView entry={entry} response={ok(result)} selectedHunk={null} onRefresh={noop} />);
    expect(text(host)).toContain("DISPLAY_MAPPING_FAILED");
    expect(host.querySelector("diffs-container")).toBeNull();
  });
});

describe("hunk mapping", () => {
  test("each Pierre hunk maps to the service hunk with the same ordinal and ranges, one-line headers included", () => {
    const mapping = mapHunks(PATCH, HUNKS);
    expect(mapping.ok && mapping.hunkIds).toEqual(HUNKS.map((h) => h.hunkId));
  });

  test("empty-side ranges map", () => {
    const added = "diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1,2 @@\n+a\n+b\n";
    expect(mapHunks(added, [hunk(0, 0, 0, 1, 2)]).ok).toBe(true);
    const deleted = "diff --git a/d b/d\ndeleted file mode 100644\n--- a/d\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n";
    expect(mapHunks(deleted, [hunk(0, 1, 2, 0, 0)]).ok).toBe(true);
  });

  for (const [name, patch, hunks] of [
    ["a missing service hunk", PATCH, HUNKS.slice(0, 1)],
    ["an extra service hunk", PATCH, [...HUNKS, hunk(2, 20, 1, 21, 1)]],
    ["a range shifted by one line", PATCH, [HUNKS[0]!, hunk(1, 11, 1, 11, 1)]],
    ["a wrong ordinal", PATCH, [HUNKS[0]!, hunk(2, 10, 1, 11, 1)]],
    ["a patch with two files", PATCH + PATCH.replaceAll(" a/x", " a/y").replaceAll(" b/x", " b/y"), HUNKS],
    ["text without a patch", "not a patch\n", HUNKS],
  ] as const) {
    test(`${name} gives DISPLAY_MAPPING_FAILED`, () => {
      expect(mapHunks(patch, hunks)).toEqual({ ok: false, code: "DISPLAY_MAPPING_FAILED" });
    });
  }

  // tasks.md T136 (feature 005): one decode and one Pierre parse per shown patch.
  test("decodePatch gives the bytes and the text of the per-byte decode, and null for invalid UTF-8", () => {
    const old = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const strict = new TextDecoder("utf-8", { fatal: true });
    const oldText = (b64: string) => {
      try {
        return strict.decode(old(b64));
      } catch {
        return null;
      }
    };
    const every = Uint8Array.from({ length: 256 }, (_, i) => i);
    const utf8 = new TextEncoder().encode("+ä ö ü — ✓ 𝄞 Привіт\n");
    const invalid = Uint8Array.of(0x2b, 0x61, 0xc3, 0x28, 0xff, 0xfe, 0xed, 0xa0, 0x80, 0x0a);
    for (const bytes of [every, utf8, invalid, new TextEncoder().encode(PATCH), new Uint8Array(0)]) {
      const b64 = bytes.toBase64();
      expect(Uint8Array.fromBase64(b64)).toEqual(old(b64));
      expect(old(b64)).toEqual(bytes);
      expect(decodePatch(b64)).toBe(oldText(b64));
    }
    expect(decodePatch(utf8.toBase64())).toBe("+ä ö ü — ✓ 𝄞 Привіт\n");
    expect(decodePatch(invalid.toBase64())).toBeNull();
    expect(decodePatch("not base64!")).toBeNull();
  });

  test("a mapped patch parses once: the shown file is the mapped file and equals the getSingularPatch parse", async () => {
    const { getSingularPatch } = await import("@pierre/diffs");
    const text = decodePatch(base64(PATCH))!;
    const mapping = mapHunks(text, HUNKS);
    if (!mapping.ok) throw new Error("mapping failed");
    expect(singularPatch(text)).toBe(mapping.file);
    expect(mapping.file).toEqual(getSingularPatch(text));
    const other = PATCH.replaceAll(" a/x", " a/y").replaceAll(" b/x", " b/y");
    expect(singularPatch(other)).toEqual(getSingularPatch(other));
    expect(singularPatch(other)).toBe(singularPatch(other));
  });
});

describe("selected lines (feature 004 plan.md D16)", () => {
  // Pierre needs the Vite build (T160), and other files stub PatchView in a shared process. The test renders the PatchView `unsafeCSS` on a line that Pierre marks as selected.
  test("the selected lines take the 3 px Accent bar on the left and no fill", async () => {
    const { PATCH_CSS } = await import("../../src/frontend/changes/patch-css");
    const host = await show(
      <div>
        <style>{PATCH_CSS}</style>
        <div data-selected-line="" />
      </div>,
    );
    host.style.setProperty("--accent-role", "rgb(1, 2, 3)");
    const line = host.querySelector<HTMLElement>("[data-selected-line]")!;
    const style = getComputedStyle(line);
    expect(style.boxShadow).toBe("inset 3px 0 0 rgb(1, 2, 3)");
    expect(["", "none"]).toContain(style.backgroundImage);
  });
});

describe("diff scrolling (feature 005 plan.md D3, T105)", () => {
  // Pierre 1.5.1 style.css sets `[data-code]{overflow: scroll clip}` and `container-type: inline-size`, so the horizontal scroll bar sits at the end of the rows, below the pane. The headless Edge and packaged checks measure the layout.
  test("Pierre's code grid is no scroll container and takes its content width, so the pane scrolls in both directions", async () => {
    const { PATCH_CSS } = await import("../../src/frontend/changes/patch-css");
    const host = await show(
      <div>
        <style>{PATCH_CSS}</style>
        <pre data-diff="" data-overflow="scroll">
          <code data-code="">
            <div data-annotation-content="" />
          </code>
        </pre>
      </div>,
    );
    host.style.setProperty("--diffs-column-number-width", "40px");
    const code = getComputedStyle(host.querySelector("[data-code]")!);
    expect(code.overflow).toBe("clip");
    expect(code.width).toBe("max-content");
    expect(code.minWidth).toBe("100%");
    expect(code.getPropertyValue("container-type")).toBe("normal");
    expect(getComputedStyle(host.querySelector("[data-diff]")!).getPropertyValue("container-type")).toBe("inline-size");
    expect(getComputedStyle(host.querySelector("[data-annotation-content]")!).width).toBe("calc(100cqi - 40px)");
  });
});

describe("diff theme (T396)", () => {
  // Pierre 1.5.1 defaults `themeType` to "system", and its `:host` rule sets `color-scheme: light dark`. So the diff follows the OS scheme unless the view passes the app theme.
  test("the diff theme type follows View > Theme, not the OS scheme, also under forced colors", async () => {
    const { useDiffThemeType } = await import("../../src/frontend/changes/theme-type");
    const root = document.documentElement;
    const matchMedia = window.matchMedia;
    // The emulated OS scheme is dark, and forced colors are active.
    window.matchMedia = ((query: string) =>
      ({ matches: query.includes("dark") || query.includes("forced-colors"), media: query, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: () => false }) as unknown as MediaQueryList) as typeof window.matchMedia;
    function Probe() {
      return <span data-theme-type={useDiffThemeType()} />;
    }
    const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
    try {
      root.setAttribute("data-theme", "light");
      const host = await show(<Probe />);
      const type = () => host.querySelector("span")!.getAttribute("data-theme-type");
      expect(type()).toBe("light");
      root.setAttribute("data-theme", "dark");
      await settle();
      expect(type()).toBe("dark");
      // index.css: an absent `data-theme` means System. Pierre "system" keeps its `color-scheme: light dark`, so the diff follows the OS as the window does.
      root.removeAttribute("data-theme");
      await settle();
      expect(type()).toBe("system");
      root.setAttribute("data-theme", "light");
      await settle();
      expect(type()).toBe("light");
    } finally {
      root.removeAttribute("data-theme");
      window.matchMedia = matchMedia;
    }
  });
});
