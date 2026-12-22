// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { OpenPullRequestResult, PULL_REQUEST_REFUSALS, type PullRequestRefusal } from "../../src/contracts/pull-request";
import { pullRequestText } from "../../src/frontend/tools/pull-request";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { menuItem, statusBar } from "./commit-fake";
import { stubLayout } from "./history-fake";
import { answer, click, createWorld, mountWorkbench, oid, press, settle, succeeded, text, unmountAll } from "./sync-fake";

// Feature 018 T043. Spec FR-024, FR-026, FR-027, and FR-029. Plan D6, "Create pull request" texts, boards B2 and B5.

printOrigin("../../src/frontend/app/RepositoryMenu.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/BranchActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/tools/pull-request.ts", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre data-slot="patch-double">{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(() => unmountAll());

const ITEM = "Create pull request";
const URL = "https://github.com/o/r/compare/main...topic?quick_pull=1";
const TARGET = { repositoryId: fixtureId(1) };
const opened = (pushUrlCount = 1) => succeeded(OpenPullRequestResult.parse({ result: "opened", url: URL, remote: "origin", pushUrlCount }));
const refusal = (fields: PullRequestRefusal) => succeeded(OpenPullRequestResult.parse(fields));
const reasonOf = (item: HTMLElement) => (item.getAttribute("aria-describedby") === null ? null : text(document.getElementById(item.getAttribute("aria-describedby")!)!));

async function openRepositoryMenu() {
  const trigger = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === "Repository")!;
  await act(async () => trigger.focus());
  await click(trigger);
}
async function openBranchMenu(name: string) {
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  const row = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((r) => (r.getAttribute("aria-label") ?? "").startsWith(`${name},`))!;
  await act(async () => void row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
}

describe("the texts of plan.md", () => {
  const facts = { remote: "origin", host: "git.example", ref: "refs/for/main" };
  test.each<[PullRequestRefusal["code"], string, string | null]>([
    ["NO_PUSH_TARGET", "This branch has no push target. Push it first.", null],
    ["NOT_PUSHED", "This branch is not on origin. Push it first.", "This branch has no named push remote. Set a push remote first."],
    ["NOT_A_BRANCH", "The push target refs/for/main is not a branch.", null],
    ["NO_REMOTE_HEAD", "Arbareto does not know the default branch of origin. Run this command: git remote set-head origin --auto", "Arbareto does not know the default branch of the push remote."],
    ["SAME_BRANCH", "This branch is the default branch of origin.", "This branch is the default branch of the push remote."],
    ["UNKNOWN_HOST", "Arbareto opens pull requests only on github.com. origin is on git.example.", "Arbareto opens pull requests only on github.com."],
    ["UNKNOWN_URL_FORM", "Arbareto cannot find a GitHub repository in the URL of origin.", "Arbareto cannot find a GitHub repository in the URL of the push remote."],
  ])("%s", (code, named, unnamed) => {
    expect(pullRequestText({ code, ...facts })).toBe(named);
    const bare = pullRequestText({ code, ref: facts.ref });
    expect(bare).toBe(unnamed ?? named);
    expect(pullRequestText({ code })).not.toContain("undefined");
  });

  // The repository names the remote. A shell reads `&` and `$(` in a pasted command, and Git reads a first `-` as an option.
  test.each(["x&calc&", "$(calc)", "-x", "x y", "x;y", "x\ny", "ім'я", "a`b"])("the remote name %j gives no command to copy", (remote) => {
    expect(pullRequestText({ code: "NO_REMOTE_HEAD", remote })).toBe(`Arbareto does not know the default branch of ${remote}.`);
  });

  test("a remote name of plain characters keeps its command", () => {
    expect(pullRequestText({ code: "NO_REMOTE_HEAD", remote: "team/my_fork-1.x" })).toEndWith(" Run this command: git remote set-head team/my_fork-1.x --auto");
  });

  test("every contract code has a text", () => {
    for (const code of PULL_REQUEST_REFUSALS) expect(pullRequestText({ code })).toEndWith(".");
  });
});

describe("Repository menu (board B2)", () => {
  test("the open menu reads the current branch, and the item sends only the repository and the branch", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    expect(double.count("reviewPullRequest")).toBe(0);
    await openRepositoryMenu();
    expect(double.pending("reviewPullRequest")!.args.slice(0, 2)).toEqual([TARGET, { branch: "main" }]);
    // Before the answer, no reason is known. The click runs the check again.
    expect(menuItem(ITEM).getAttribute("aria-disabled")).not.toBe("true");
    await click(menuItem(ITEM));
    expect(double.pending("openPullRequest")!.args.slice(0, 2)).toEqual([TARGET, { branch: "main" }]);
    await answer(double.pending("openPullRequest"), opened());
    expect(statusBar()).toContain(`Opened ${URL} in the browser.`);
    expect(statusBar()).not.toContain("push URLs");
  });

  test("a refusal makes the item unavailable with its reason", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    await openRepositoryMenu();
    await answer(double.pending("reviewPullRequest"), refusal({ code: "UNKNOWN_HOST", remote: "origin", host: "gitlab.com" }));
    expect(menuItem(ITEM).getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(menuItem(ITEM))).toBe("Arbareto opens pull requests only on github.com. origin is on gitlab.com.");
    await click(menuItem(ITEM));
    expect(double.count("openPullRequest")).toBe(0);
  });

  test.each([
    [{ state: "detached" as const, oid: oid(1) }, "HEAD is not on a branch."],
    [{ state: "unborn" as const, target: "refs/heads/main" }, "The current branch has no commit yet."],
  ])("a HEAD without a branch commit gives its reason and sends no request: %j", async (head, reason) => {
    const double = await mountWorkbench(workbench, createWorld({ head, branches: [] }));
    await openRepositoryMenu();
    expect(menuItem(ITEM).getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(menuItem(ITEM))).toBe(reason);
    expect(double.count("reviewPullRequest")).toBe(0);
  });

  test("the status line names several push URLs, a refusal, and a browser that did not start", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    const run = async (response: unknown) => {
      await openRepositoryMenu();
      await click(menuItem(ITEM));
      await answer(double.pending("openPullRequest"), response);
    };
    await run(opened(3));
    expect(statusBar()).toContain(`Opened ${URL} in the browser. origin has 3 push URLs. Arbareto used the first.`);
    await run(refusal({ code: "NO_PUSH_TARGET" }));
    expect(statusBar()).toContain("This branch has no push target. Push it first.");
    expect(statusBar()).not.toContain(URL);
    await run({ requestId: fixtureId(0x181), operationId: fixtureId(0x182), state: "failed", code: "START_FAILED", result: { code: 31 } });
    expect(statusBar()).toContain("The browser did not start. Windows error 31.");
    // An answer without the shell mark `opened` never shows as an opened page.
    await run(succeeded({ url: URL, remote: "origin", pushUrlCount: 1 }));
    expect(statusBar()).not.toContain("Opened");
    expect(statusBar()).toContain("Create pull request did not complete: succeeded.");
    await run({ requestId: fixtureId(0x183), state: "rejected", code: "BUSY" });
    expect(statusBar()).toContain("Create pull request did not complete: BUSY.");
  });

  test.each([
    ["an opened page", opened()],
    ["a refusal", refusal({ code: "NO_PUSH_TARGET" })],
    ["a failed start", { requestId: fixtureId(0x184), state: "failed", code: "START_FAILED", result: { code: 31 } }],
  ])("after a repository switch, %s of the old repository shows nothing", async (_, response) => {
    const double = await mountWorkbench(workbench, createWorld());
    await openRepositoryMenu();
    await click(menuItem(ITEM));
    const old = double.pending("openPullRequest");
    await press(window, "o", { ctrlKey: true });
    await answer(double.pending("chooseRepository"), succeeded({ repositoryId: fixtureId(77), generation: 1, worktreeKey: "b".repeat(64) }));
    await settle();
    const before = statusBar();
    await answer(old, response);
    expect(statusBar()).toBe(before);
  });
});

describe("References sidebar (board B2)", () => {
  const branch = (name: string, current: boolean) => ({ ref: `refs/heads/${name}`, kind: "local", name, invalidUtf8: false, oid: oid(1), upstream: null, tracking: null, heldBy: null, current, localName: null });
  const world = () =>
    createWorld({
      branches: ["main", "topic"].map((name) => ({ name, objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: name === "main" })),
      answers: { readBranches: () => succeeded({ entries: [branch("main", true), branch("topic", false)] }) },
    });

  test("a local branch menu reads its own branch, and an older answer for another branch changes nothing", async () => {
    const double = await mountWorkbench(workbench, world());
    await openBranchMenu("topic");
    const first = double.pending("reviewPullRequest")!;
    expect(first.args.slice(0, 2)).toEqual([TARGET, { branch: "topic" }]);
    await openBranchMenu("main");
    const second = double.pending("reviewPullRequest")!;
    expect(second.args.slice(0, 2)).toEqual([TARGET, { branch: "main" }]);
    await answer(second, refusal({ code: "SAME_BRANCH", remote: "origin" }));
    await answer(first, refusal({ code: "NO_PUSH_TARGET" }));
    expect(reasonOf(menuItem(ITEM))).toBe("This branch is the default branch of origin.");
  });

  test("a branch name that is not valid UTF-8 has no item and sends no request", async () => {
    const double = await mountWorkbench(
      workbench,
      createWorld({
        branches: ["main", "topic"].map((name) => ({ name, objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: name === "main" })),
        answers: { readBranches: () => succeeded({ entries: [branch("main", true), { ...branch("topic", false), invalidUtf8: true }] }) },
      }),
    );
    await openBranchMenu("topic");
    const labels = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map(text);
    expect(labels).toContain("Copy branch name");
    expect(labels).not.toContain(ITEM);
    expect(double.count("reviewPullRequest")).toBe(0);
  });

  test("the item opens the page of the row branch", async () => {
    const double = await mountWorkbench(workbench, world());
    await openBranchMenu("topic");
    await click(menuItem(ITEM));
    expect(double.pending("openPullRequest")!.args.slice(0, 2)).toEqual([TARGET, { branch: "topic" }]);
    await answer(double.pending("openPullRequest"), opened());
    expect(statusBar()).toContain(`Opened ${URL} in the browser.`);
  });
});
