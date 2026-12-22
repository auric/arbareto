// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 plan.md D11, D13, contract Δ6: the frame fields of a rebase plan, the policy `rebase`, and the WSL texts of the plan.
// The texts run under the `sh` and the `perl` of the selected Git, with stubs for `systemd-run` and `setsid`. No WSL command runs here.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import policyFile from "../../src/contracts/git-environment.json";
import editor from "../../src/contracts/rebase-editor.json";
import wslProcess from "../../src/contracts/wsl-process.json";
import { ProcessRequest, type WslFilesCall } from "../../src/contracts/channel";
import { REBASE_PLAN_BYTES } from "../../src/contracts/limits";
import { PROCESS_LIMITS } from "../../src/git-service/git-runner";
import { FIXTURE_ROOT, fixtureEnv, useFixtureRoot } from "../git/fixture-root";
import { describeGit } from "../git/git-binary";
import { printOrigin } from "../origin";
import { perlText, wslFilesInput } from "../wsl/wsl-host";

for (const file of ["git-environment.json", "wsl-process.json", "channel.ts"]) printOrigin(`../../src/contracts/${file}`, import.meta.dir);

const id = () => crypto.randomUUID();
const context = () => ({ callId: id(), operationId: id(), contextKind: "registeredOperation", gitInstallationId: id(), repositoryId: id() });
const accepts = (frame: Record<string, unknown>) => ProcessRequest.safeParse(frame).success;
const BAD_IDS = ["", "..", `../${id()}`, `${id()}/..`, `C:\\${id()}`, `C:${id()}`, `\\\\server\\share\\${id()}`, `\\\\?\\C:\\${id()}`, "0F0F0F0F-0000-4000-8000-0000000000AA", `${id()}\0`, `${id()}\n`, 5];

describe("rebase plan frames", () => {
  test("the policy rebase and a plan ID come only together, and the ID is a lowercase UUID", () => {
    const run = (fields: Record<string, unknown>) => accepts({ type: "run", ...context(), arguments: ["--no-lazy-fetch", "rebase", "--continue"], environmentPolicy: "rebase", planId: id(), limits: PROCESS_LIMITS.network, ...fields });
    expect(run({})).toBe(true);
    expect(run({ planId: undefined })).toBe(false);
    expect(run({ environmentPolicy: "integrate" })).toBe(false);
    expect(run({ environmentPolicy: "integrate", planId: undefined })).toBe(true);
    for (const planId of BAD_IDS) expect({ planId, accepted: run({ planId }) }).toEqual({ planId, accepted: false });
  });

  test("a plan write takes only the files of the service and at most REBASE_PLAN_BYTES", () => {
    const write = (files: unknown, planId: unknown = id()) => accepts({ type: "wslFiles", ...context(), mode: "rebasePlan", planId, files });
    const file = (name: string, bytes = "") => ({ name, bytes });
    const names = ["id", "expect", "rebase-dir", "todo", `commands/${"a".repeat(40)}`, `messages/${"b".repeat(64)}`];
    expect(write(names.map((name) => file(name)))).toBe(true);
    expect(write([])).toBe(false);
    for (const name of ["editor.sh", "meta.json", "result", "..", "../id", "/id", "commands", "commands/..", `commands/${"a".repeat(41)}`, "id\0", "id\n", "ID"]) expect({ name, accepted: write([file(name)]) }).toEqual({ name, accepted: false });
    const half = (extra: number) => Buffer.alloc(REBASE_PLAN_BYTES / 2 + extra).toString("base64");
    expect(write([file("id", half(0)), file("todo", half(0))])).toBe(true);
    expect(write([file("id", half(0)), file("todo", half(1))])).toBe(false);
    for (const planId of BAD_IDS) {
      expect({ planId, accepted: write([file("id")], planId) }).toEqual({ planId, accepted: false });
      expect({ planId, accepted: accepts({ type: "wslFiles", ...context(), mode: "rebasePlanRemove", planId }) }).toEqual({ planId, accepted: false });
      expect({ planId, accepted: accepts({ type: "wslFiles", ...context(), mode: "rebasePlanFind", planId }) }).toEqual({ planId, accepted: false });
    }
  });

  test("every policy removes ARBARETO_REBASE_PLAN, and only rebase names it as its plan variable", () => {
    for (const [name, policy] of Object.entries(policyFile.policies) as [string, { remove: string[]; set: Record<string, string>; planVariable?: string }][]) {
      expect({ name, removed: policy.remove.includes("ARBARETO_REBASE_PLAN"), set: Object.keys(policy.set).includes("ARBARETO_REBASE_PLAN"), variable: policy.planVariable }).toEqual({ name, removed: true, set: false, variable: name === "rebase" ? "ARBARETO_REBASE_PLAN" : undefined });
    }
  });
});

describeGit("rebase plan texts of the WSL route", (git) => {
  useFixtureRoot();
  const windows = process.platform === "win32";
  // Git for Windows: `<root>\cmd\git.exe` and `<root>\usr\bin`.
  const tool = (name: "sh" | "perl") => (windows ? join(dirname(dirname(git)), "usr", "bin", `${name}.exe`) : name === "sh" ? "/bin/sh" : "/usr/bin/perl");
  const caseIf = test.skipIf(!existsSync(tool("sh")) || !existsSync(tool("perl")));
  const posix = (path: string) => (windows ? `/${path[0]!.toLowerCase()}${path.slice(2).replaceAll("\\", "/")}` : path);
  const spawn = (name: "sh" | "perl", args: string[], env: Record<string, string>, stdin?: Uint8Array) => {
    const r = Bun.spawnSync([tool(name), ...args], { cwd: FIXTURE_ROOT, env: { ...fixtureEnv({}), ...env }, stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe", timeout: 60_000 });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const stateHome = (name: string) => {
    const state = join(FIXTURE_ROOT, name, "state");
    mkdirSync(state, { recursive: true });
    return state;
  };
  const link = (target: string, path: string) => symlinkSync(target, path, "junction");

  // The wrapper with stubs that start the program directly.
  const wrapper = (mode: string, rest: string[], env: Record<string, string>) => {
    const run = join(FIXTURE_ROOT, "run.sh");
    const session = join(FIXTURE_ROOT, "setsid.sh");
    writeFileSync(run, '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', { mode: 0o755 });
    writeFileSync(session, '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
    const print = 'printf "%s\\n" "${ARBARETO_REBASE_PLAN-unset}" "${GIT_EDITOR-unset}" "${GIT_SEQUENCE_EDITOR-unset}" "$GIT_TERMINAL_PROMPT" "$*"';
    return spawn("sh", ["-c", wslProcess.wrapper.join("\n"), "sh", "arbareto-op-1.scope", mode, "", posix(run), "true", posix(session), "", ...rest, "/bin/sh", "-c", print, "sh", "a b"], env);
  };

  caseIf("the wrapper derives the plan folder from the ID, and refuses a missing folder, a link, and a relative state folder", () => {
    const state = stateHome("wrapper");
    const plan = id();
    const env = { XDG_STATE_HOME: posix(state), ARBARETO_REBASE_PLAN: "/evil" };
    expect(wrapper("rebase", [plan], env)).toMatchObject({ code: 125, out: "" });
    const plans = join(state, "arbareto", "rebase-plans");
    mkdirSync(join(plans, plan), { recursive: true });
    const values = [`${posix(state)}/arbareto/rebase-plans/${plan}`, 'sh "$ARBARETO_REBASE_PLAN/editor.sh" message', 'sh "$ARBARETO_REBASE_PLAN/editor.sh" todo', "0", "a b", ""];
    expect(wrapper("rebase", [plan], env)).toMatchObject({ code: 0, out: `S${values.join("\n")}` });
    const home = { HOME: posix(join(FIXTURE_ROOT, "wrapper", "home")), XDG_STATE_HOME: "" };
    mkdirSync(join(FIXTURE_ROOT, "wrapper", "home", ".local", "state", "arbareto", "rebase-plans", plan), { recursive: true });
    expect(wrapper("rebase", [plan], home).out).toStartWith(`S${home.HOME}/.local/state/arbareto/rebase-plans/${plan}\n`);
    expect(wrapper("rebase", [plan], { XDG_STATE_HOME: "wrapper/state" })).toMatchObject({ code: 125, out: "" });

    const linked = id();
    link(join(plans, plan), join(plans, linked));
    expect(wrapper("rebase", [linked], env)).toMatchObject({ code: 125, out: "" });
    const other = stateHome("wrapper-parent");
    mkdirSync(join(other, "arbareto"));
    link(plans, join(other, "arbareto", "rebase-plans"));
    expect(wrapper("rebase", [plan], { XDG_STATE_HOME: posix(other) })).toMatchObject({ code: 125, out: "" });
    const top = stateHome("wrapper-top");
    link(join(state, "arbareto"), join(top, "arbareto"));
    expect(wrapper("rebase", [plan], { XDG_STATE_HOME: posix(top) })).toMatchObject({ code: 125, out: "" });
  }, 60_000);

  caseIf("every other wrapper mode removes an inherited plan and takes no plan argument", () => {
    for (const mode of ["probe", "read", "mutation", "network", "search", "remote", "integrate", "mergetool", "difftool", "background"]) {
      const r = wrapper(mode, [], { ARBARETO_REBASE_PLAN: "/evil" });
      expect({ mode, code: r.code, plan: r.out.split("\n")[0] }).toEqual({ mode, code: 0, plan: "Sunset" });
    }
  }, 60_000);

  type PlanCall = { mode: "rebasePlan"; planId: string; files: { name: string; bytes: string }[] } | { mode: "rebasePlanFind" | "rebasePlanRemove"; planId: string };
  // Git for Windows' Perl reads no Linux mode from NTFS, so the case gives the mode of `arbareto`, `rebase-plans`, and the plan, in that order.
  const MODE_SEAM = 'BEGIN { my $n = 0; *CORE::GLOBAL::stat = sub (;*) { my @s = CORE::stat($_[0]); $s[2] = ($s[2] & ~0777) | oct((split / /, $ENV{PLAN_MODE})[$n++]); @s } }\n';
  const files = (state: string, request: PlanCall, mode = "0700 0700 0700") => {
    const r = spawn("perl", ["-e", MODE_SEAM + perlText("rebasePlan"), "--", request.mode], { XDG_STATE_HOME: posix(state), PLAN_MODE: mode }, wslFilesInput(request as unknown as WslFilesCall));
    return { code: r.code, out: r.out, err: r.err };
  };
  const written = (state: string, planId: string) => {
    const folder = `${posix(state)}/arbareto/rebase-plans/${planId}`;
    return { code: 0, out: `written\0${Buffer.byteLength(folder)}\0${folder}`, err: "" };
  };

  caseIf("a plan write creates one new folder with editor.sh of the shell, and a removal removes only that folder", () => {
    const state = join(FIXTURE_ROOT, "files", "new", "state");
    mkdirSync(join(FIXTURE_ROOT, "files"));
    const planId = id();
    const message = `messages/${"b".repeat(40)}`;
    const bytes = (text: string) => Buffer.from(text).toString("base64");
    const write: PlanCall = { mode: "rebasePlan", planId, files: [{ name: "id", bytes: bytes(`${planId}\n`) }, { name: message, bytes: bytes("\0\r\n\n") }, { name: "todo", bytes: "" }] };
    for (const mode of ["rebasePlanFind", "rebasePlanRemove"] as const) expect(files(state, { mode, planId })).toEqual({ code: 0, out: "absent\0", err: "" });
    expect(files(state, write)).toEqual(written(state, planId));
    const plans = join(state, "arbareto", "rebase-plans");
    expect(readdirSync(join(plans, planId)).sort()).toEqual(["commands", "editor.sh", "id", "messages", "todo"]);
    expect(readFileSync(join(plans, planId, "editor.sh"), "utf8")).toBe(`${editor.program.join("\n")}\n`);
    expect(readFileSync(join(plans, planId, message), "latin1")).toBe("\0\r\n\n");
    // An existing plan keeps its bytes.
    expect(files(state, write)).toEqual({ code: 0, out: "error\0" + "0\0other-error\0", err: "" });

    const outside = join(FIXTURE_ROOT, "files", "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep"), "keep");
    link(outside, join(plans, planId, "commands", "link"));
    const other = id();
    expect(files(state, { ...write, planId: other })).toEqual(written(state, other));
    expect(files(state, { mode: "rebasePlanFind", planId })).toEqual({ code: 0, out: "directory\0", err: "" });
    expect(files(state, { mode: "rebasePlanRemove", planId })).toEqual({ code: 0, out: "removed\0", err: "" });
    expect(files(state, { mode: "rebasePlanFind", planId })).toEqual({ code: 0, out: "absent\0", err: "" });
    expect(readdirSync(plans)).toEqual([other]);
    expect(readdirSync(outside)).toEqual(["keep"]);
  }, 60_000);

  caseIf("a plan folder that others can open gets no file, for example on a file system without Linux modes", () => {
    const state = stateHome("open-mode");
    const planId = id();
    const write: PlanCall = { mode: "rebasePlan", planId, files: [{ name: "id", bytes: Buffer.from("x").toString("base64") }] };
    const refused = { code: 0, out: "error\0" + "0\0access-denied\0", err: "" };
    for (const bad of ["0777", "0740", "0701"]) {
      expect({ bad, ...files(state, write, `0700 0700 ${bad}`) }).toEqual({ bad, ...refused });
      expect(readdirSync(join(state, "arbareto", "rebase-plans", planId))).toEqual([]);
      expect(files(state, { mode: "rebasePlanRemove", planId }).out).toBe("removed\0");
      for (const mode of [`${bad} 0700 0700`, `0700 ${bad} 0700`]) {
        expect({ mode, ...files(state, write, mode) }).toEqual({ mode, ...refused });
        expect(readdirSync(join(state, "arbareto", "rebase-plans"))).toEqual([]);
      }
    }
  }, 60_000);

  caseIf("a link as the plan, as its parent, or as the application folder stops a write and a removal", () => {
    const state = stateHome("links");
    const target = stateHome("links-target");
    const planId = id();
    const write: PlanCall = { mode: "rebasePlan", planId, files: [{ name: "id", bytes: "" }] };
    const remove: PlanCall = { mode: "rebasePlanRemove", planId };
    expect(files(target, write)).toEqual(written(target, planId));
    const at = (root: string, ...names: string[]) => join(root, ...names);
    const levels = [["arbareto"], ["arbareto", "rebase-plans"], ["arbareto", "rebase-plans", planId]];
    for (const names of levels) {
      rmSync(at(state, "arbareto"), { recursive: true, force: true });
      mkdirSync(at(state, ...names.slice(0, -1)), { recursive: true });
      link(at(target, ...names), at(state, ...names));
      for (const request of [write, remove]) {
        const reply = files(state, request);
        expect({ names, mode: request.mode, code: reply.code, kind: reply.out.split("\0")[0] }).toEqual({ names, mode: request.mode, code: 0, kind: "error" });
      }
      expect(readdirSync(at(target, "arbareto", "rebase-plans", planId)).sort()).toEqual(["commands", "editor.sh", "id", "messages"]);
      rmSync(at(state, ...names));
    }
  }, 60_000);
});
