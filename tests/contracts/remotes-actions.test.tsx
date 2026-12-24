// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T021: the inline forms, the Remove and Prune confirmations, the prune states, and the default push remote actions of `RemotesPage`.
// Spec FR-007 to FR-023; plan.md "Visible texts", "Texts approved with the mockup", "Texts approved with the wording pack", "UI states". Expected texts are word for word.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { RemotesDouble } from "./remotes-fake";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { answer, button, buttons, click, menuItem, press, settle, succeeded, text } from "./sync-fake";

printOrigin("../../src/frontend/settings/RemotesPage.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/RevertConfirm.tsx", import.meta.dir);
registerDom();
const { RemotesPage } = await import("../../src/frontend/settings/RemotesPage");
const fake = await import("./remotes-fake");
const { createRemotesDouble, mountPage, view, remote, url, ORIGIN, MIRROR, THREE, page, list, toolbar, field, type, reviewed, plan, refused } = fake;

afterEach(() => fake.unmountPages());

const tool = (label: string) => button(label, toolbar()!);
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]');
const payloadOf = (double: RemotesDouble, operation = "reviewWorkbench") => double.of(operation).at(-1)!.args[1] as Record<string, unknown>;
async function openMenu() {
  await press(list()!, "F10", { shiftKey: true });
}
async function submitAdd(double: RemotesDouble, name: string, value: string) {
  await click(tool("Add remote"));
  await type(field("Name"), name);
  await type(field("URL"), value);
  await click(button("Add", page()));
  return double.pending("reviewWorkbench");
}

describe("Add form (FR-007, FR-011, FR-012)", () => {
  test("the form shows Name, URL, the no-fetch note, Add, and Cancel, and sends no remote and no token", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool("Add remote"));
    expect(text(page())).toContain("Arbareto does not fetch the new remote. Select Fetch to get its branches.");
    expect(buttons("Cancel", page()).length).toBe(1);
    expect([...page().querySelectorAll('[data-slot="remote-form"] button')].map((b) => text(b))).toEqual(["Cancel", "Add"]);
    const pending = await submitAddFromOpen(double, "backup", "https://git.example.invalid/b.git");
    expect(pending!.args[1]).toEqual({ action: "remote-change", change: { kind: "add", name: "backup", url: "https://git.example.invalid/b.git" } });
    await answer(pending, reviewed(plan("add", "backup")));
    expect(mounted.operations.at(-1)!.texts).toEqual(["Change remote", "Changing backup…", "Change remote"]);
    await answer(double.pending("runWorkbench"), succeeded({ action: "remote-change", view: view([ORIGIN, MIRROR, remote("backup")]) }));
    expect(page().querySelector('[data-slot="remote-form"]')).toBeNull();
    expect(text(page())).toContain("backup");
  });

  test("an empty URL refuses with Enter a URL. and an empty name with the name text, before any request", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Add remote"));
    await type(field("Name"), "backup");
    await click(button("Add", page()));
    expect(text(page())).toContain("Enter a URL.");
    await type(field("Name"), "");
    await type(field("URL"), "https://git.example.invalid/b.git");
    await click(button("Add", page()));
    expect(text(page())).toContain("Git does not accept this name for a remote.");
    expect(double.of("reviewWorkbench")).toEqual([]);
  });

  const REFUSALS: [string, Record<string, unknown> | undefined, string, string][] = [
    ["WORKBENCH_UNAVAILABLE", { reason: "remote-exists" }, "origin", "A remote with this name exists."],
    ["WORKBENCH_UNAVAILABLE", { reason: "remote-name-overlap" }, "origin/app", "This name overlaps the remote origin. Git cannot keep their remote-tracking branches apart."],
    ["WORKBENCH_UNAVAILABLE", { reason: "invalid-remote-name" }, "bad..name", "Git does not accept this name for a remote."],
    ["OPERATION_IN_PROGRESS", undefined, "backup", "Wait for the merge, rebase, cherry-pick, or revert to end."],
    // 022 plan.md "Texts approved with text pack 3". No row exists for `backup`.
    ["WORKBENCH_UNAVAILABLE", { reason: "limit" }, "backup", "This repository has more than 256 remotes. Change them in a terminal."],
    ["WORKBENCH_UNAVAILABLE", { reason: "remote-outside-repository-config", source: "system" }, "backup", "Defined in the system Git configuration. Arbareto changes only this repository's configuration."],
    ["WORKBENCH_UNAVAILABLE", { reason: "remote-outside-repository-config", source: "include" }, "backup", "Defined in an included file. Arbareto changes only this repository's configuration."],
    ["WORKBENCH_UNAVAILABLE", { reason: "remote-outside-repository-config", source: "other" }, "backup", "Defined outside this repository's configuration. Change it in a terminal."],
    ["WORKBENCH_UNAVAILABLE", { reason: "legacy-remote" }, "backup", "Defined in a legacy remotes file. Change it in a terminal."],
  ];
  for (const [code, result, name, expected] of REFUSALS) {
    test(`the refusal ${code} ${String(result?.reason ?? "")} ${String(result?.source ?? "")} shows "${expected}" in the form`, async () => {
      const double = createRemotesDouble(THREE());
      await mountPage(RemotesPage, double);
      await answer(await submitAdd(double, name, "https://git.example.invalid/b.git"), refused(code, result));
      const form = text(page().querySelector('[data-slot="remote-form"]')!);
      expect(form).toContain(expected);
      expect(form).not.toContain(code);
      if (result !== undefined) expect(form).not.toContain(String(result.reason));
      expect(double.of("runWorkbench")).toEqual([]);
    });
  }
});

// The contract `RemoteUrl` refuses a control character before a request, so a sent URL here has none. `invalid-url` then has no exact cause and keeps the code form.
test("an invalid-url refusal of a URL without a control character shows the code form, not a guessed text", async () => {
  const double = createRemotesDouble(THREE());
  await mountPage(RemotesPage, double);
  await answer(await submitAdd(double, "backup", "https://git.example.invalid/b.git"), refused("WORKBENCH_UNAVAILABLE", { reason: "invalid-url" }));
  const form = text(page().querySelector('[data-slot="remote-form"]')!);
  expect(form).not.toContain("The URL has a control character.");
  expect(form).not.toContain("Enter a URL.");
  expect(form).toContain("invalid-url");
});

async function submitAddFromOpen(double: RemotesDouble, name: string, value: string) {
  await type(field("Name"), name);
  await type(field("URL"), value);
  await click(button("Add", page()));
  return double.pending("reviewWorkbench");
}

describe("URL forms (FR-007, FR-009 to FR-011)", () => {
  test("Change URL on a URL without sign-in data starts with that URL; the request carries the remote and its token", async () => {
    const o = remote("origin", { fetchUrls: [url("https://git.example.invalid/o.git")] });
    const double = createRemotesDouble(view([o]));
    await mountPage(RemotesPage, double);
    await click(tool("Change URL…"));
    expect(text(page())).not.toContain("The stored URL holds sign-in data.");
    expect(field("URL").value).toBe("https://git.example.invalid/o.git");
    await type(field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()));
    expect(payloadOf(double)).toEqual({ action: "remote-change", remote: "origin", token: o.token, change: { kind: "set-url", url: "https://git.example.invalid/n.git" } });
  });

  test("Set push URL shows the label Push URL and the button Set push URL", async () => {
    const double = createRemotesDouble(view([MIRROR]));
    await mountPage(RemotesPage, double);
    await click(tool("Set push URL…"));
    expect(field("Push URL").value).toBe("ssh://git@mirror.example.invalid/r.git");
    await click(button("Set push URL", page()));
    expect((payloadOf(double).change as { kind: string }).kind).toBe("set-push-url");
  });

  test.each([
    ["stale-remote", "The remote changed outside Arbareto. Review the new values."],
    ["remote-exists", "A remote with this name exists."],
  ])("a run that ends with %s shows the same text in the page and the status bar", async (reason, expected) => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool("Change URL…"));
    await type(field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()));
    await answer(double.pending("reviewWorkbench"), succeeded({ action: "remote-change", plan: plan("set-url", "origin"), workbenchToken: fixtureId(0x78) }));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "STALE_REVIEW", result: { action: "remote-change", view: THREE(), reason } });
    expect(text(page())).toContain(expected);
    expect(mounted.operations.at(-1)!.outcome).toBe(expected);
  });

  test("a stale refusal shows the stale text and reads the list again", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Change URL…"));
    await type(field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()));
    const changed = remote("origin", { fetchUrls: ORIGIN.fetchUrls, trackingCount: 14, pushDefault: ORIGIN.pushDefault });
    double.world.view = view([changed, MIRROR]);
    await answer(double.pending("reviewWorkbench"), refused("STALE_REVIEW", { reason: "stale-remote" }));
    expect(text(page())).toContain("The remote changed outside Arbareto. Review the new values.");
    expect(double.of("listRemotes").length).toBe(2);
    // The next submit carries the token of the new list read.
    await click(button("Change URL", page()));
    expect(payloadOf(double).token).toBe(changed.token);
    expect(changed.token).not.toBe(ORIGIN.token);
  });

  test("a Git failure shows the failure text with the bounded output; a missing remote shows its text", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Change URL…"));
    await type(field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()));
    await answer(double.pending("reviewWorkbench"), reviewed(plan("set-url", "origin")));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "GIT_FAILED", result: { action: "remote-change", view: THREE(), outputTail: "error: could not lock config file .git/config: File exists" } });
    expect(text(page())).toContain("Git could not change the remote. Git output:");
    expect(text(page())).toContain("error: could not lock config file .git/config: File exists");
    await click(tool("Change URL…"));
    await type(field("URL"), "https://git.example.invalid/m.git");
    await click(button("Change URL", page()));
    await answer(double.pending("reviewWorkbench"), reviewed(plan("set-url", "origin")));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "STALE_REVIEW", result: { action: "remote-change", view: THREE(), reason: "remote-missing" } });
    expect(text(page())).toContain("This remote no longer exists.");
  });

  // Spec FR-013: a merge that starts after the review refuses the run. Control mutation: drop the OPERATION_IN_PROGRESS line of `runNotice`.
  test("a run refused with OPERATION_IN_PROGRESS shows the in-progress text, not the code", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Change URL…"));
    await type(field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()));
    await answer(double.pending("reviewWorkbench"), reviewed(plan("set-url", "origin")));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "OPERATION_IN_PROGRESS" });
    expect(text(page())).toContain("Wait for the merge, rebase, cherry-pick, or revert to end.");
    expect(text(page())).not.toContain("OPERATION_IN_PROGRESS");
  });

  test("the form, the running state, and the result sit under the row (mockup board Remotes-Forms)", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    const under = (name: string) => fake.option(name).parentElement!;
    await click(tool("Change URL…"));
    expect(under("origin").querySelector('[data-slot="remote-form"]')).not.toBeNull();
    await type(field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()));
    await answer(double.pending("reviewWorkbench"), reviewed(plan("set-url", "origin")));
    expect(fake.option("origin").getAttribute("aria-busy")).toBe("true");
    expect(text(fake.option("origin"))).toContain("Changing origin…");
    expect(fake.option("mirror").getAttribute("aria-busy")).toBeNull();
    // 001 plan.md "Motion" part 6 (2026-12-12): the mark spins only under `motion-safe`, so reduced motion shows it still. Its stroke follows forced colors.
    const marks = [...fake.option("origin").querySelectorAll('[data-slot="busy-mark"]')];
    expect(marks.length).toBe(1);
    const classes = marks[0]!.getAttribute("class")!.split(/\s+/);
    expect(classes).toContain("motion-safe:animate-spin");
    expect(classes).not.toContain("animate-spin");
    expect(marks[0]!.getAttribute("aria-hidden")).toBe("true");
    const strokes = [...marks[0]!.querySelectorAll("[stroke]")].map((e) => e.getAttribute("stroke"));
    expect(strokes.length).toBeGreaterThan(0);
    expect(new Set(strokes)).toEqual(new Set(["currentColor"]));
    expect(fake.option("mirror").querySelector('[data-slot="busy-mark"]')).toBeNull();
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "GIT_FAILED", result: { action: "remote-change", view: THREE(), outputTail: "error: sample" } });
    expect(fake.option("origin").getAttribute("aria-busy")).toBeNull();
    expect(text(under("origin"))).toContain("Git could not change the remote. Git output:");
    expect(text(under("mirror"))).not.toContain("Git could not change the remote.");
  });
});

const form = () => page().querySelector<HTMLElement>('[data-slot="remote-form"]');
const token = (n: number) => ({ workbenchToken: fixtureId(n), start: true });
const withToken = (n: number, p: Record<string, unknown>) => succeeded({ action: "remote-change", plan: p, workbenchToken: fixtureId(n) });

// Control mutation: `notesOf` returns no helper line. These cases must fail.
describe("a remote helper URL shows its program before the change runs (FR-008, plan.md D4)", () => {
  const HELPER = "Git runs the program git-remote-sample for this remote.";
  const URL_TEXT = "sample::https://git.example.invalid/r";
  const helperPlan = (kind: string, remoteName: string) => plan(kind, remoteName, { url: { text: "", hasUserInfo: false, helper: "sample" } });
  const KINDS = [
    { kind: "add", open: "Add remote", label: "URL", submit: "Add", subject: "backup" },
    { kind: "set-url", open: "Change URL…", label: "URL", submit: "Change URL", subject: "origin" },
    { kind: "set-push-url", open: "Set push URL…", label: "Push URL", submit: "Set push URL", subject: "origin" },
  ];
  type Kind = (typeof KINDS)[number];
  /** Opens the form, sends the first press, and answers its review with a helper. */
  async function stopped(k: Kind) {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool(k.open));
    if (k.kind === "add") await type(field("Name"), k.subject);
    await type(field(k.label), URL_TEXT);
    await act(async () => field(k.label).focus());
    await click(button(k.submit, form()!));
    await answer(double.pending("reviewWorkbench"), withToken(0x81, helperPlan(k.kind, k.subject)));
    return { double, mounted };
  }

  test.each(KINDS)("$kind stops at the review, announces the program, keeps the focus, and runs the reviewed token at the second press", async (k) => {
    const { double } = await stopped(k);
    expect(double.of("runWorkbench")).toEqual([]);
    const alert = form()!.querySelector('[role="alert"]')!;
    expect(text(alert)).toBe(HELPER);
    expect(button(k.submit, form()!).getAttribute("aria-describedby")).toBe(alert.id);
    expect(field(k.label).getAttribute("aria-describedby")).toBe(alert.id);
    expect(field(k.label).getAttribute("aria-invalid")).toBeNull();
    expect(document.activeElement === field(k.label)).toBe(true);
    await click(button(k.submit, form()!));
    expect(double.of("reviewWorkbench").length).toBe(1);
    expect(payloadOf(double, "runWorkbench")).toEqual(token(0x81));
  });

  test("a held Enter key and the second click of a double-click are no second press", async () => {
    const { double } = await stopped(KINDS[1]!);
    const held = (target: HTMLElement, repeat: boolean) => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const submit = button("Change URL", form()!);
    expect([held(field("URL"), true), held(submit, true), held(field("URL"), false), held(submit, false)]).toEqual([true, true, false, false]);
    await act(async () => void submit.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 })));
    await settle();
    expect(double.of("runWorkbench")).toEqual([]);
    await act(async () => void submit.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
    await settle();
    expect(double.of("runWorkbench").length).toBe(1);
  });

  test("an edit of the URL or the name, and a close, start a new review", async () => {
    const { double } = await stopped(KINDS[0]!);
    for (const [label, value] of [["URL", `${URL_TEXT}2`], ["Name", "backup2"]] as const) {
      const before = double.of("reviewWorkbench").length;
      await type(field(label), value);
      expect(text(form()!)).not.toContain(HELPER);
      await click(button("Add", form()!));
      expect(double.of("reviewWorkbench").length).toBe(before + 1);
      await answer(double.pending("reviewWorkbench"), withToken(0x82, helperPlan("add", "backup")));
      expect(text(form()!)).toContain(HELPER);
    }
    await click(button("Cancel", form()!));
    await click(tool("Add remote"));
    expect(text(form()!)).not.toContain(HELPER);
    await type(field("Name"), "backup");
    await type(field("URL"), URL_TEXT);
    await click(button("Add", form()!));
    expect(double.of("reviewWorkbench").length).toBe(4);
    expect(double.of("runWorkbench")).toEqual([]);
  });

  test("an edit during the review drops its token, and a close during the review keeps the form closed", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    const first = await submitAdd(double, "backup", URL_TEXT);
    await type(field("URL"), "other::x");
    await answer(first, withToken(0x81, helperPlan("add", "backup")));
    expect(field("URL").value).toBe("other::x");
    expect(text(form()!)).not.toContain(HELPER);
    await click(button("Add", form()!));
    await click(button("Cancel", form()!));
    await answer(double.pending("reviewWorkbench"), withToken(0x82, helperPlan("add", "backup")));
    expect(form()).toBeNull();
    expect(double.of("runWorkbench")).toEqual([]);
  });

  // Control mutation: drop the `newestForm` check after the review in `send`.
  test.each(["Cancel", "edit", "close of the page"])("a review without notes: %s during the review runs nothing", async (step) => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    const first = await submitAdd(double, "backup", "https://git.example.invalid/b.git");
    if (step === "Cancel") await click(button("Cancel", form()!));
    else if (step === "edit") await type(field("URL"), "https://git.example.invalid/c.git");
    else await fake.unmountPages();
    await answer(first, withToken(0x81, plan("add", "backup")));
    expect(double.of("runWorkbench")).toEqual([]);
    if (step === "Cancel") expect(form()).toBeNull();
    if (step === "edit") expect(field("URL").value).toBe("https://git.example.invalid/c.git");
  });

  // Control mutation: drop the `open` check of `reviewWithTrust`.
  test.each(["Cancel", "close of the page", "no close"])("a trust refusal of the review after %s", async (step) => {
    const asked: string[] = [];
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double, { askTrust: async (action) => (asked.push(action), false) });
    const first = await submitAdd(double, "backup", "https://git.example.invalid/b.git");
    if (step === "Cancel") await click(button("Cancel", form()!));
    else if (step === "close of the page") await fake.unmountPages();
    await answer(first, { requestId: crypto.randomUUID(), state: "rejected", code: "TRUST_REQUIRED" });
    expect(asked).toEqual(step === "no close" ? ["branch"] : []);
  });

  // Control mutation: `notesOf` gives `[]` for a plan without `url`.
  test.each(KINDS)("$kind: a review without the URL facts is a refusal, not a URL without a helper", async (k) => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool(k.open));
    if (k.kind === "add") await type(field("Name"), k.subject);
    await type(field(k.label), "https://git.example.invalid/b.git");
    await click(button(k.submit, form()!));
    await answer(double.pending("reviewWorkbench"), withToken(0x81, plan(k.kind, k.subject, { url: undefined })));
    expect(double.of("runWorkbench")).toEqual([]);
    expect(text(form()!)).toContain("The action did not complete: the result has an unknown form.");
  });

  test.each(["APPROVAL_EXPIRED", "UNKNOWN_TARGET"])("a second press that ends with %s starts a new review and stops again", async (code) => {
    const { double, mounted } = await stopped(KINDS[1]!);
    await click(button("Change URL", form()!));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "rejected", code });
    expect(mounted.operations.at(-1)!.outcome).toBe("The review expired. Arbareto changed nothing. Select Change URL again.");
    expect(double.of("reviewWorkbench").length).toBe(2);
    expect(field("URL").value).toBe(URL_TEXT);
    await answer(double.pending("reviewWorkbench"), withToken(0x82, helperPlan("set-url", "origin")));
    expect(text(form()!.querySelector('[role="alert"]')!)).toBe(HELPER);
    expect(double.of("runWorkbench").length).toBe(1);
    await click(button("Change URL", form()!));
    expect(payloadOf(double, "runWorkbench")).toEqual(token(0x82));
  });

  test("a URL without a helper runs with one press", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await answer(await submitAdd(double, "backup", "https://git.example.invalid/b.git"), withToken(0x81, plan("add", "backup", { url: { text: "https://git.example.invalid/b.git", hasUserInfo: false, helper: null } })));
    expect(payloadOf(double, "runWorkbench")).toEqual(token(0x81));
  });
});

const STILL = (scope: string) => `The ${scope} Git configuration still names this remote as the default push remote. Arbareto does not change it.`;
const SCOPES = [[["global"]], [["system"]], [["worktree"]], [["worktree", "global", "global"]]] as [string[]][];

describe("Rename (FR-014, FR-017)", () => {
  // Spec FR-016. Control mutation: `notesOf` returns no line for `rename`.
  test.each(SCOPES)("a default push remote in %j shows before the Rename runs, and the second press runs it", async (scopes) => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Rename…"));
    await type(field("New name"), "company");
    await click(button("Rename", form()!));
    await answer(double.pending("reviewWorkbench"), withToken(0x83, plan("rename", "origin", { name: "company", otherPushDefault: scopes })));
    expect(double.of("runWorkbench")).toEqual([]);
    const lines = [...form()!.querySelectorAll('[role="alert"] p')].map((p) => text(p));
    expect(lines.toSorted()).toEqual([...new Set(scopes)].map(STILL).toSorted());
    await click(button("Rename", form()!));
    expect(payloadOf(double, "runWorkbench")).toEqual(token(0x83));
  });

  test("the form shows New name, Rename, Cancel, and the note; a cancelled Rename gives the approved status text", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool("Rename…"));
    expect(text(page())).toContain("Git renames the remote-tracking branches and the upstream of local branches.");
    await type(field("New name"), "company");
    await click(button("Rename", page()));
    expect(payloadOf(double)).toEqual({ action: "remote-change", remote: "origin", token: ORIGIN.token, change: { kind: "rename", name: "company" } });
    await answer(double.pending("reviewWorkbench"), reviewed(plan("rename", "origin", { name: "company" })));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "canceled", result: { action: "remote-change", view: THREE() } });
    expect(mounted.operations.at(-1)!.outcome).toBe("Rename canceled. Use Refresh to see the remote names.");
  });

  for (const [reason, expected] of [
    ["remote-name-case", "This file system can treat both names as the same name. Rename the remote to a temporary name first, then to Origin."],
    ["remote-refs-exist", "Existing remote-tracking branches can conflict with this name. Select another name."],
  ] as const) {
    test(`the refusal ${reason} shows its text, not the code form`, async () => {
      const double = createRemotesDouble(THREE());
      await mountPage(RemotesPage, double);
      await click(tool("Rename…"));
      await type(field("New name"), "Origin");
      await click(button("Rename", page()));
      await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason }));
      const form = text(page().querySelector('[data-slot="remote-form"]')!);
      expect(form).toContain(expected);
      expect(form).not.toContain(reason);
    });
  }

  // T046. Control mutation: skip the renamed remote in `overlapOf`.
  test("Rename of origin to origin/app: the refusal remote-name-overlap names origin, not the code form", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Rename…"));
    await type(field("New name"), "origin/app");
    await click(button("Rename", page()));
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "remote-name-overlap" }));
    const form = text(page().querySelector('[data-slot="remote-form"]')!);
    expect(form).toContain("This name overlaps the remote origin. Git cannot keep their remote-tracking branches apart.");
    expect(form).not.toContain("remote-name-overlap");
  });

  // T046. Control mutation: only the exact names in `overlapOf`.
  test("Rename of origin to UPSTREAM/x: the refusal remote-name-overlap names upstream, not the code form", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Rename…"));
    await type(field("New name"), "UPSTREAM/x");
    await click(button("Rename", page()));
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "remote-name-overlap" }));
    expect(text(page().querySelector('[data-slot="remote-form"]')!)).toContain("This name overlaps the remote upstream. Git cannot keep their remote-tracking branches apart.");
  });

  // Control mutation: keep the renamed remote in the second search of `overlapOf`.
  test("Rename of fork/a to FORK beside fork/b: the refusal remote-name-overlap names fork/b", async () => {
    const double = createRemotesDouble(view([remote("fork/a"), remote("fork/b")]));
    await mountPage(RemotesPage, double);
    await click(tool("Rename…"));
    await type(field("New name"), "FORK");
    await click(button("Rename", page()));
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "remote-name-overlap" }));
    expect(text(page().querySelector('[data-slot="remote-form"]')!)).toContain("This name overlaps the remote fork/b. Git cannot keep their remote-tracking branches apart.");
  });

  test("a remote name that a shell reads gives the refusal without a command", async () => {
    const double = createRemotesDouble(view([{ ...MIRROR, name: "x&calc&" }]));
    await mountPage(RemotesPage, double);
    await click(tool("Rename…"));
    expect(text(page())).toContain("Rename is not available. The remote has fetch settings that Git does not rename.");
    expect(text(page())).not.toContain("Use the command");
    expect(text(page())).not.toContain("git remote rename");
    expect(buttons("Copy", page()).length).toBe(0);
  });

  test("a remote with custom fetch settings shows the refusal and the copyable command, and sends no request", async () => {
    const double = createRemotesDouble(view([MIRROR]));
    await mountPage(RemotesPage, double);
    await click(tool("Rename…"));
    expect(text(page())).toContain("Rename is not available. The remote has fetch settings that Git does not rename. Use the command in a terminal.");
    expect(text(page())).toContain("git remote rename -- mirror <new name>");
    expect(buttons("Copy", page()).length).toBe(1);
    expect(double.of("reviewWorkbench")).toEqual([]);
  });
});

describe("Remove confirmation (FR-015, FR-016)", () => {
  async function openRemove(double: RemotesDouble) {
    await click(tool("Remove…"));
    await answer(double.pending("reviewWorkbench"), reviewed(plan("remove", "origin", { trackingCount: 14, upstreamOf: ["main", "feature/login"], pushDefault: true, otherPushDefault: ["global"] })));
    return dialog()!;
  }

  test("the modal names the remote, the count, the branches, and both default push notes; Cancel has the first focus", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    const d = await openRemove(double);
    expect(payloadOf(double).change).toEqual({ kind: "remove" });
    const all = text(d);
    for (const line of [
      "Remove remote origin?",
      "Git deletes the remote and its 14 remote-tracking branches with their reflogs.",
      "These branches lose their upstream: main, feature/login.",
      "This remote is the default push remote. Git removes that setting.",
      "The global Git configuration still names this remote as the default push remote. Arbareto does not change it.",
    ])
      expect(all).toContain(line);
    expect(text(document.activeElement!)).toBe("Cancel");
    expect(buttons("Remove remote", d).length).toBe(1);
  });

  test("a Remove review that ends after another repository opened asks nothing there", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool("Remove…"));
    await mounted.rerender({ target: { repositoryId: fixtureId(77), repositoryGeneration: 1 } });
    await answer(double.pending("reviewWorkbench"), reviewed(plan("remove", "origin")));
    expect(dialog()).toBeNull();
  });

  test.each(SCOPES)("the modal names each scope of %j that still names the remote", async (scopes) => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(tool("Remove…"));
    await answer(double.pending("reviewWorkbench"), reviewed(plan("remove", "origin", { otherPushDefault: scopes })));
    for (const scope of ["global", "system", "worktree"]) expect(text(dialog()!).split(STILL(scope)).length - 1).toBe(scopes.includes(scope) ? 1 : 0);
  });

  test("Enter on the dialog does not confirm, and Cancel closes it without a run", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    const d = await openRemove(double);
    await press(d, "Enter");
    expect(double.of("runWorkbench")).toEqual([]);
    await click(button("Cancel", d));
    expect(dialog()).toBeNull();
    expect(double.of("runWorkbench")).toEqual([]);
  });

  test("Remove remote runs the reviewed token and reports Removed remote <name>.", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    const d = await openRemove(double);
    await click(button("Remove remote", d));
    expect(payloadOf(double, "runWorkbench")).toEqual({ workbenchToken: fixtureId(0x77), start: true });
    await answer(double.pending("runWorkbench"), succeeded({ action: "remote-change", view: view([MIRROR]) }));
    expect(mounted.operations.at(-1)!.outcome).toBe("Removed remote origin.");
  });
});

describe("Prune (FR-018 to FR-022)", () => {
  const PROGRESS = { requestId: "r", operationId: fixtureId(9), state: "running" };
  async function check(double: RemotesDouble) {
    await click(tool("Prune…"));
    expect(payloadOf(double, "reviewSync")).toEqual({ action: "prune-check", remote: "origin" });
    expect(text(page())).toContain("Checking origin…");
    // The user approved the spinner for the busy remote row only (2026-12-12). The Prune line shows its text with no mark.
    expect(page().querySelector('[data-slot="busy-mark"]')).toBeNull();
    await answer(double.pending("reviewSync"), succeeded({ action: "prune-check", plan: { remotes: ["origin"] }, syncReviewToken: fixtureId(0x55) }));
    return double.pending("sync")!;
  }

  test("Cancel during the check cancels the operation; a cancelled check gives the approved text", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    const call = await check(double);
    await act(async () => (call.args[2] as (event: unknown) => void)(PROGRESS));
    await settle();
    await click(button("Cancel", page()));
    expect(double.of("cancel")[0]!.args[0]).toEqual({ operationId: fixtureId(9) });
    await answer(call, { requestId: "r", state: "canceled", result: { action: "prune-check" } });
    expect(text(page())).toContain("The check stopped. No branch is deleted.");
  });

  const OTHER = { repositoryId: fixtureId(77), repositoryGeneration: 1 };
  test("a prune review that ends after another repository opened starts no check there", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(tool("Prune…"));
    const review = double.pending("reviewSync");
    await mounted.rerender({ target: OTHER });
    await answer(review, succeeded({ action: "prune-check", plan: { remotes: ["origin"] }, syncReviewToken: fixtureId(0x55) }));
    expect(double.of("sync").length).toBe(0);
    expect(text(page())).not.toContain("Checking origin…");
  });

  test("a prune check that ends after another repository opened asks nothing there", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    const call = await check(double);
    await mounted.rerender({ target: OTHER });
    await answer(call, succeeded({ action: "prune-check", prune: { state: "ready", planId: fixtureId(0x56), candidates: [{ shortName: "origin/old" }] } }));
    expect(dialog() === null).toBe(true);
    expect(text(page())).not.toContain("origin/old");
  });

  const RESULTS: [string, unknown, string[]][] = [
    ["empty", succeeded({ action: "prune-check", prune: { state: "empty" } }), ["No remote-tracking branches to prune for origin."]],
    ["outside", succeeded({ action: "prune-check", prune: { state: "refused", reason: "prune-outside-remote-tracking", count: 2 } }), ["Prune is not available. The fetch settings of this remote write outside remote-tracking branches. Use a terminal."]],
    ["too many", succeeded({ action: "prune-check", prune: { state: "refused", reason: "prune-too-many", count: 5001 } }), ["More than 5,000 branches to prune. Use the command in a terminal.", "git remote prune -- origin"]],
    ["failed", { requestId: "r", state: "failed", code: "GIT_FAILED", result: { action: "prune-check" } }, ["Arbareto cannot check origin. No branch is deleted. Select Details for the Git output."]],
  ];
  for (const [name, response, lines] of RESULTS) {
    test(`a ${name} check shows its text and opens no confirmation`, async () => {
      const double = createRemotesDouble(THREE());
      await mountPage(RemotesPage, double);
      await answer(await check(double), response);
      for (const line of lines) expect(text(page())).toContain(line);
      expect(dialog()).toBeNull();
    });
  }

  test("a too many check of a remote name that a shell reads gives no command", async () => {
    const name = "x&calc&";
    const double = createRemotesDouble(view([{ ...ORIGIN, name }]));
    await mountPage(RemotesPage, double);
    await click(tool("Prune…"));
    await answer(double.pending("reviewSync"), succeeded({ action: "prune-check", plan: { remotes: [name] }, syncReviewToken: fixtureId(0x55) }));
    await answer(double.pending("sync")!, succeeded({ action: "prune-check", prune: { state: "refused", reason: "prune-too-many", count: 5001 } }));
    expect(text(page())).toContain("More than 5,000 branches to prune.");
    expect(text(page())).not.toContain("Use the command");
    expect(text(page())).not.toContain("git remote prune");
  });

  async function ready(double: RemotesDouble) {
    await answer(await check(double), succeeded({ action: "prune-check", prune: { state: "ready", planId: fixtureId(0x66), count: 3, candidates: [{ shortName: "origin/old-search" }, { shortName: "origin/fix-typo" }, { shortName: "origin/release/0.9" }] } }));
    return dialog()!;
  }

  test("a ready check opens the confirmation with the count and each candidate; Cancel has the first focus, and Enter does not confirm", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    const d = await ready(double);
    expect(text(d)).toContain("Prune 3 remote-tracking branches of origin?");
    expect(text(d)).toContain("The branches no longer exist on the remote. Git deletes these remote-tracking branches and their reflogs:");
    expect([...d.querySelectorAll("li")].map((li) => text(li))).toEqual(["origin/old-search", "origin/fix-typo", "origin/release/0.9"]);
    expect(text(document.activeElement!)).toBe("Cancel");
    await press(d, "Enter");
    expect(double.of("reviewWorkbench")).toEqual([]);
  });

  test("Prune branches applies the plan with its count, shows the applying state, and then the done text", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(button("Prune branches", await ready(double)));
    expect(payloadOf(double)).toEqual({ action: "remote-prune", planId: fixtureId(0x66), count: 3 });
    expect(text(page())).toContain("Deleting remote-tracking branches of origin…");
    await answer(double.pending("reviewWorkbench"), succeeded({ action: "remote-prune", plan: { remote: "origin", count: 3 }, workbenchToken: fixtureId(0x78) }));
    await answer(double.pending("runWorkbench"), succeeded({ action: "remote-prune", deleted: 3, view: THREE() }));
    expect(text(page())).toContain("Pruned 3 remote-tracking branches of origin.");
  });

  test("a stale apply result without prune-stale shows the general text in the page and leaves the status bar to its default", async () => {
    const double = createRemotesDouble(THREE());
    const mounted = await mountPage(RemotesPage, double);
    await click(button("Prune branches", await ready(double)));
    await answer(double.pending("reviewWorkbench"), succeeded({ action: "remote-prune", plan: { remote: "origin", count: 3 }, workbenchToken: fixtureId(0x78) }));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "STALE_REVIEW" });
    expect(text(page())).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
    expect(mounted.operations.at(-1)!.outcome).toBeUndefined();
  });

  test("a stale apply result shows the stale text", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(button("Prune branches", await ready(double)));
    await answer(double.pending("reviewWorkbench"), succeeded({ action: "remote-prune", plan: { remote: "origin", count: 3 }, workbenchToken: fixtureId(0x78) }));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "STALE_REVIEW", result: { action: "remote-prune", deleted: 0, view: THREE(), reason: "prune-stale" } });
    expect(text(page())).toContain("The remote-tracking branches changed since the check. Nothing was deleted. Select Prune… again.");
  });

  // Spec FR-013. Control mutation: drop the OPERATION_IN_PROGRESS branch of the prune review notice. The review half turns red.
  // T045. Control mutation: drop the `failed-with-effects` branch in `confirmPrune`.
  test("a prune that Git did not finish shows how many of the reviewed branches are gone, with the Git output", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(button("Prune branches", await ready(double)));
    await answer(double.pending("reviewWorkbench"), succeeded({ action: "remote-prune", plan: { remote: "origin", count: 3 }, workbenchToken: fixtureId(0x79) }));
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "remote-prune", deleted: 1, view: THREE(), outputTail: "fatal: sample" } });
    expect(text(page())).toContain("Git did not finish. 1 of 3 branches are gone.");
    expect(text(page())).toContain("fatal: sample");
    expect(text(page())).not.toContain("Git could not change the remote.");
  });

  test("a prune review or run refused with OPERATION_IN_PROGRESS shows the in-progress text, not the code", async () => {
    const IN_PROGRESS = "Wait for the merge, rebase, cherry-pick, or revert to end.";
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await click(button("Prune branches", await ready(double)));
    await answer(double.pending("reviewWorkbench"), { requestId: "r", state: "rejected", code: "OPERATION_IN_PROGRESS" });
    expect(text(page())).toContain(IN_PROGRESS);
    expect(text(page())).not.toContain("OPERATION_IN_PROGRESS");
    await click(button("Prune branches", await ready(double)));
    await answer(double.pending("reviewWorkbench"), succeeded({ action: "remote-prune", plan: { remote: "origin", count: 3 }, workbenchToken: fixtureId(0x78) }));
    expect(text(page())).not.toContain(IN_PROGRESS);
    await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed", code: "OPERATION_IN_PROGRESS" });
    expect(text(page())).toContain(IN_PROGRESS);
    expect(text(page())).not.toContain("OPERATION_IN_PROGRESS");
  });
});

describe("default push remote and Clear push URL (FR-007, FR-023)", () => {
  test("Stop using as default push remote sends value false for the current default", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double);
    await openMenu();
    await click(menuItem("Stop using as default push remote"));
    expect(payloadOf(double)).toEqual({ action: "remote-change", remote: "origin", token: ORIGIN.token, change: { kind: "push-default", value: false } });
  });

  test("Use as default push remote sends value true, and Clear push URL sends clear-push-url", async () => {
    const double = createRemotesDouble(view([MIRROR]));
    await mountPage(RemotesPage, double);
    await openMenu();
    await click(menuItem("Use as default push remote"));
    expect(payloadOf(double).change).toEqual({ kind: "push-default", value: true });
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "multiple-values" }));
    expect(text(page())).toContain("This key has several values. Change it in a terminal.");
    await openMenu();
    await click(menuItem("Clear push URL"));
    expect(payloadOf(double).change).toEqual({ kind: "clear-push-url" });
  });
});

// Feature 022 T024, plan.md D16: a References sidebar item opens the page with a start.
describe("start from the References sidebar (plan.md D16)", () => {
  const counter = () => {
    let n = 0;
    return { onStarted: () => void (n += 1), count: () => n };
  };
  const selected = () => [...page().querySelectorAll<HTMLElement>('[role="option"][aria-selected="true"]')].map((o) => o.querySelector('[data-slot="remote-name"]')?.textContent);

  test("Prune… on origin sends one prune check after the read and calls onStarted once", async () => {
    const double = createRemotesDouble(THREE());
    const started = counter();
    await mountPage(RemotesPage, double, { start: { action: "prune", remote: "origin" }, onStarted: started.onStarted });
    expect(double.of("reviewSync").length).toBe(1);
    expect(payloadOf(double, "reviewSync")).toEqual({ action: "prune-check", remote: "origin" });
    expect(text(page())).toContain("Checking origin…");
    expect(started.count()).toBe(1);
  });

  test("the start waits for the page read", async () => {
    const double = createRemotesDouble(null);
    const started = counter();
    await mountPage(RemotesPage, double, { start: { action: "prune", remote: "origin" }, onStarted: started.onStarted });
    expect(started.count()).toBe(1);
    expect(double.of("reviewSync")).toEqual([]);
    await answer(double.pending("listRemotes"), succeeded(THREE()));
    expect(double.of("reviewSync").length).toBe(1);
  });

  test("Rename… selects the remote and opens its form, or the page refusal of a remote with custom fetch settings", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double, { start: { action: "rename", remote: "mirror" } });
    expect(selected()).toEqual(["mirror"]);
    expect(text(page())).toContain("Rename is not available. The remote has fetch settings that Git does not rename. Use the command in a terminal.");
    const double2 = createRemotesDouble(view([remote("backup"), ORIGIN]));
    await fake.unmountPages();
    await mountPage(RemotesPage, double2, { start: { action: "rename", remote: "origin" } });
    expect(selected()).toEqual(["origin"]);
    expect(field("New name")).toBeDefined();
  });

  test("Remove… reviews the removal of the remote", async () => {
    const double = createRemotesDouble(view([remote("backup"), ORIGIN]));
    await mountPage(RemotesPage, double, { start: { action: "remove", remote: "origin" } });
    expect(double.of("reviewWorkbench").length).toBe(1);
    expect(payloadOf(double)).toEqual({ action: "remote-change", remote: "origin", token: ORIGIN.token, change: { kind: "remove" } });
  });

  test("Manage remotes… on mirror selects mirror and starts nothing", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double, { start: { action: "manage", remote: "mirror" } });
    expect(selected()).toEqual(["mirror"]);
    expect(double.of("reviewWorkbench")).toEqual([]);
    expect(double.of("reviewSync")).toEqual([]);
  });

  test("a remote that left the list shows This remote no longer exists.", async () => {
    const double = createRemotesDouble(THREE());
    const started = counter();
    await mountPage(RemotesPage, double, { start: { action: "prune", remote: "gone" }, onStarted: started.onStarted });
    expect(text(page())).toContain("This remote no longer exists.");
    expect(double.of("reviewSync")).toEqual([]);
    expect(started.count()).toBe(1);
  });

  test("an item with a page reason starts nothing: Rename… on a read-only remote, Prune… while an operation runs", async () => {
    const double = createRemotesDouble(THREE());
    await mountPage(RemotesPage, double, { start: { action: "rename", remote: "upstream" } });
    expect(selected()).toEqual(["upstream"]);
    expect(page().querySelector('[data-slot="remote-form"]')).toBeNull();
    await fake.unmountPages();
    const busy = createRemotesDouble(THREE());
    await mountPage(RemotesPage, busy, { start: { action: "prune", remote: "origin" }, operationRunning: true });
    expect(selected()).toEqual(["origin"]);
    expect(busy.of("reviewSync")).toEqual([]);
    expect(text(page())).not.toContain("Checking origin…");
    await fake.unmountPages();
    const renaming = createRemotesDouble(THREE());
    await mountPage(RemotesPage, renaming, { start: { action: "rename", remote: "origin" }, operationRunning: true });
    expect(page().querySelector('[data-slot="remote-form"]')).toBeNull();
  });

  test("a failed page read starts nothing and shows no missing text", async () => {
    const double = createRemotesDouble(null);
    await mountPage(RemotesPage, double, { start: { action: "prune", remote: "origin" } });
    await answer(double.pending("listRemotes"), refused("REPOSITORY_UNAVAILABLE"));
    expect(text(page())).toContain("Arbareto cannot read the remotes.");
    expect(text(page())).not.toContain("This remote no longer exists.");
    expect(double.of("reviewSync")).toEqual([]);
  });

  test("an over-bound view starts nothing and shows no missing text", async () => {
    const double = createRemotesDouble(view([], { overBound: { count: 300 } }));
    await mountPage(RemotesPage, double, { start: { action: "prune", remote: "origin" } });
    expect(text(page())).not.toContain("This remote no longer exists.");
    expect(double.of("reviewSync")).toEqual([]);
  });
});
