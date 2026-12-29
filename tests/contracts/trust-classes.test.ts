// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 011 plan.md D9 "Trust" (T008): `approvalRequired.workbench` implies `approvalRequired.sync`, so the one `sync` gate covers the combined delete.
// trust.ts builds both flags from the same input, include, folder, and hooks-path terms, then from the hook events and the program classes below.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { printOrigin } from "../origin";
import * as trust from "../../src/git-service/trust";

printOrigin("../../src/git-service/trust.ts", import.meta.dir);

// Every section, subsection form, and variable that `programKey` names. A new program key there needs its words here.
const SECTIONS = ["core", "remote", "credential", "url", "merge", "mergetool", "filter", "hook", "diff", "gpg", "alias", "gc", "lfs"];
const SUBSECTIONS = [null, "x", "ssh", "https://example.invalid/", "credential-x", "extension.x", "customtransfer.x"];
const VARIABLES = ["sshcommand", "askpass", "gitproxy", "uploadpack", "receivepack", "helper", "vcs", "url", "pushurl", "insteadof", "pushinsteadof", "alternaterefscommand", "driver", "tool", "cmd", "path", "clean", "process", "smudge", "fsmonitor", "command", "external", "textconv", "program", "defaultkeycommand", "recentobjectshook", "uihelper", "githubhelper", "bitbuckethelper", "gitlabhelper", "credential-x", "remote-x"];

const keys = SECTIONS.flatMap((section) => SUBSECTIONS.flatMap((sub) => VARIABLES.map((variable) => (sub === null ? `${section}.${variable}` : `${section}.${sub}.${variable}`))));

describe("the workbench class implies the sync class", () => {
  test("every program key with workbench: true has sync: true", () => {
    const classified = keys.flatMap((key) => {
      const k = trust.programKey(trust.keyParts(key)!);
      return k === null ? [] : [{ key, workbench: k.workbench, sync: k.sync }];
    });
    // The list reaches the workbench rows of `programKey`, so the check below is not empty.
    expect(classified.filter((k) => k.workbench).map((k) => k.key)).toContain("core.fsmonitor");
    expect(classified.filter((k) => k.workbench && !k.sync)).toEqual([]);
  });

  test("every workbench hook event is a sync hook event", () => {
    expect(trust.WORKBENCH_EVENTS.size).toBeGreaterThan(0);
    expect([...trust.WORKBENCH_EVENTS].filter((event) => !trust.SYNC_EVENTS.has(event))).toEqual([]);
  });

  // The listing of local entries without a hooks folder sends no runner request. Control mutation: keep `inputLimited` in one class of `buildListing`.
  test("an include key of the repository sets each class, so also both of these", async () => {
    const root = import.meta.dir;
    const workspace = { repositoryId: "r", worktreeRoot: root, gitDirectory: join(root, ".git"), commonDirectory: join(root, ".git"), worktreeIdentity: [{}, {}], commonIdentity: {} } as unknown as Parameters<typeof trust.listSubmoduleTrust>[1]["workspace"];
    const classes = async (key: string) => {
      const entry: trust.ConfigEntry = { scope: "local", origin: "file:.git/config", key, value: "absent", exact: true, originBytes: new Uint8Array(), keyValueBytes: new Uint8Array() };
      const listed = await trust.listSubmoduleTrust({} as Parameters<typeof trust.listSubmoduleTrust>[0], { operationId: "o", signal: new AbortController().signal, workspace }, {}, [entry], null, { root, gitDirectory: null });
      if (!listed.ok) throw new Error("no listing");
      const { open: _always, ...rest } = listed.listing.approvalRequired;
      expect(listed.listing.inputLimited).toBe(false);
      return Object.values(rest);
    };
    for (const key of ["include.path", "includeif.onbranch:x.path"]) expect([key, await classes(key)]).toEqual([key, Array(7).fill(true)]);
    for (const key of ["include.x.path", "includeif.path", "include.other"]) expect([key, await classes(key)]).toEqual([key, Array(7).fill(false)]);
  });
});

// The listing of a WSL workspace takes the POSIX rules. The runner double gives the facts, so no distro runs.
describe("a listing with the POSIX rules", () => {
  type List = typeof trust.listSubmoduleTrust;
  const guid = "{00000000-0000-4000-8000-000000000000}";
  const unc = (path: string) => `\\\\wsl.localhost\\D${path.replaceAll("/", "\\")}`;
  const workspace = { gitInstallationId: crypto.randomUUID(), repositoryId: "r", worktreeRoot: unc("/home/u/r"), gitDirectory: unc("/home/u/r/.git"), commonDirectory: unc("/home/u/r/.git"), worktreeIdentity: [{}, {}], commonIdentity: {}, wsl: { distro: "D", guid, pathEnv: "/usr/bin" } } as unknown as Parameters<List>[1]["workspace"];
  const entry = (key: string, value: string): trust.ConfigEntry => ({ scope: "global", origin: "file:/etc/x", key, value, exact: true, originBytes: new Uint8Array(), keyValueBytes: new Uint8Array() });
  // One session has one environment object.
  const environment = {};
  const stamp = { size: 1, lastWrite: "0" };
  const list = async (entries: trust.ConfigEntry[], hooks: string | null, facts: Record<string, object>, runs: string[][] = [], o: { identities?: object; home?: { exitCode: number; text: string }; session?: object } = {}) => {
    const runner = {
      identities: async (_id: string, _context: object, paths: string[]) => paths.map(() => ({ code: "UNSUPPORTED_REPOSITORY", reason: "absent" })),
      ...(o.identities === undefined ? {} : { identities: o.identities }),
      fileFacts: async ({ files, digest }: { files: { path: string[] }[]; digest: boolean }) =>
        files.map(({ path }) => {
          const fact = facts[path.join("/")] ?? { kind: "absent" };
          return digest ? { ...fact, digest: "0".repeat(64) } : fact;
        }),
      run: async ({ arguments: args, stdout }: { arguments: string[]; stdout: { push(bytes: Uint8Array): void } }) => {
        runs.push(args);
        stdout.push(new TextEncoder().encode(o.home?.text ?? "/home/u/\0"));
        return { exitCode: o.home?.exitCode ?? 0 };
      },
    } as unknown as Parameters<List>[0];
    const listed = await trust.listSubmoduleTrust(runner, { operationId: "o", signal: new AbortController().signal, workspace }, o.session ?? environment, entries, hooks, { root: "/home/u/r", gitDirectory: null });
    if (!listed.ok) throw new Error(JSON.stringify(listed));
    return listed.listing;
  };

  // Control mutation: count only a link to an absent file.
  test("a linked hook entry counts without the execute bit, and a plain file does not", async () => {
    const plain = { kind: "file", executable: false, ownerExecute: false, ...stamp };
    // The paths are relative to their root, so `hooks` lies in the Git folder.
    const events = async (facts: Record<string, object>) => (await list([], "/home/u/r/.git/hooks", { hooks: { kind: "directory", executable: true }, ...facts })).hooks.folder.map((h) => h.event);
    expect(await events({ "hooks/pre-commit": plain })).toEqual([]);
    expect(await events({ "hooks/pre-commit": { kind: "link", component: 2, relative: true, target: "../../run" }, run: plain })).toEqual(["pre-commit"]);
    expect(await events({ "hooks/pre-commit": { ...plain, executable: true } })).toEqual(["pre-commit"]);
  });

  // Control mutation: remove the `gitHome` read from `buildListing`.
  test("the distro Git gives the home folder of a ~/ value, once for each installation", async () => {
    const runs: string[][] = [];
    const required = async (value: string) => (await list([entry("include.path", value)], null, {}, runs)).approvalRequired.reads;
    expect([await required("~/r/absent"), await required("~/absent"), await required("~other/absent")]).toEqual([true, false, false]);
    expect(runs.length).toBe(1);
  });

  // Git exits 128 without a home folder and for a configuration file that it cannot read. Control mutation: keep the answer null in `homes`.
  test("a ~/ target counts while Git gives no home folder, and the session keeps only a home folder", async () => {
    const runs: string[][] = [];
    const session = {};
    const required = async (value: string, home: { exitCode: number; text: string }) => (await list([entry("include.path", value)], null, {}, runs, { home, session })).approvalRequired.reads;
    const none = { exitCode: 128, text: "" };
    expect([await required("~/absent", none), await required("~other/absent", none)]).toEqual([true, false]);
    for (const home of [{ exitCode: 1, text: "" }, { exitCode: 0, text: "" }, { exitCode: 0, text: "/home/u/" }]) await expect(required("~/absent", home)).rejects.toThrow("GIT_FAILED");
    const answer = { exitCode: 0, text: "/home/u/\0" };
    expect([await required("~/absent", answer), await required("~/r/absent", answer)]).toEqual([false, true]);
    expect(runs.length).toBe(5);
  });

  // Control mutation: make a new timeout signal for each `decide` call.
  test("the requests for the include targets of one listing share one deadline", async () => {
    const live: boolean[] = [];
    const identities = async (_id: string, _context: object, paths: string[], signal: AbortSignal) => {
      if (!paths.some((path) => path.includes("\\inc\\"))) return paths.map(() => ({ code: "UNSUPPORTED_REPOSITORY", reason: "absent" }));
      live.push(!signal.aborted);
      // A reply without an answer for each path fails the request of all targets.
      if (live.length === 1) return [];
      if (!signal.aborted) await new Promise((done) => signal.addEventListener("abort", done));
      return { stop: "canceled" };
    };
    const listing = await list(["/inc/a", "/inc/b", "/inc/c"].map((path) => entry("include.path", path)), null, {}, [], { identities, session: {} });
    expect(live).toEqual([true, true, false, false]);
    expect(listing.approvalRequired.reads).toBe(true);
  }, 30_000);
});

// git-config(1) of Git 2.56. Control mutation: empty `TUNING_KEYS`, or empty `CREDENTIAL_KEYS`.
test("a documented tuning key is no connection key, and each other http key is one", () => {
  const is = (key: string) => trust.connectionKey(trust.keyParts(key)!);
  for (const key of ["http.postbuffer", "http.https://h/.postbuffer", "http.version", "http.lowspeedtime", "http.maxretries", "credential.username", "credential.https://h.usehttppath", "credential.helper", "remote.o.url", "remote.o.prune", "fetch.prune", "httpx.proxy"]) expect([key, is(key)]).toEqual([key, false]);
  for (const key of ["http.proxy", "http.sslverify", "http.curloptresolve", "http.extraheader", "http.https://h/.proxy", "http.unknownkey", "remotes.o", "remote.o.proxy", "remote.o.proxyauthmethod", "credential.trace", "credential.tracesecrets", "credential.plaintextstorepath", "credential.dpapistorepath", "fetch.bundleuri", "credential.httpproxy", "credential.https://h.credentialstore", "credential.protectprotocol"]) expect([key, is(key)]).toEqual([key, true]);
});

// Control mutation: give `namesHost` the value false.
test("a file URL and a path that name a Windows host", () => {
  for (const url of ["file://h/s/r", "file://localhost/r", "//h/s/r", "\\\\h\\s\\r", "/\\h/s/r", "file:////h/s/r", "file:///\\h/s/r", "file:///%5Ch/s/r", "file://%5C%5Ch/s/r", "//?/UNC/h/s/r"]) expect([url, trust.namesHost(url)]).toEqual([url, true]);
  for (const url of ["C:/r", "C:\\r", "file:///C:/r", "file://C:/r", "file:///r", "/r", "../r", "r//s"]) expect([url, trust.namesHost(url)]).toEqual([url, false]);
});

// Control mutation: `namesHost` accepts each path with one leading slash.
test("each path that is no plain local path names a host", () => {
  const separators = ["\\??\\", "/??/", "\\??/", "/??\\"];
  const devices = [...separators.flatMap((s) => [`${s}UNC\\h\\s\\r`, `${s}unc/h/s/r`, `${s}GLOBAL\\UNC\\h\\s\\r`, `${s}GLOBALROOT\\Device\\Mup\\h\\s\\r`, `${s}C:\\r`]), "\\\\?\\UNC\\h\\s\\r", "\\\\?\\GLOBALROOT\\Device\\Mup\\h\\s\\r", "\\\\.\\UNC\\h\\s\\r", "//./UNC/h/s/r"];
  const files = ["file:///??/UNC/h/s/r", "file:///%3F%3f/UNC/h/s/r", "file:///%5C%3F%3F%5CUNC%5Ch/s/r", "file://%5C??%5CUNC%5Ch/s/r", "file:///%2Fh/s/r", "file:///", "file://"];
  // The shell of Git for Windows changes a path with a leading slash. Its `/proc/sys` shows the NT names.
  const shell = ["/proc/sys/Device/Mup/h/s/r", "/PROC/sys/??/UNC/h/s/r", "\\proc\\sys\\Device\\Mup\\h\\s\\r", "/dev/fd/3", "/c/../proc/sys/Device/Mup/h/s/r", "/./proc/sys/Device/Mup/h/s/r", "/GLOBAL??/UNC/h/s/r", "file:///proc/sys/Device/Mup/h/s/r"];
  for (const url of [...devices, ...files, ...shell, "/", "/.//h/s/r", "/a/..//h/s/r", "/a/../??/UNC/h/s/r"]) expect([url, trust.namesHost(url)]).toEqual([url, true]);
  const local = ["c:r", "C:/a b/r.git/", "C://h/s/r", "C:/../r", "/c/Users/u/r.git", "/c/Users/u/r.git/", "\\srv\\r", "/processes/r", "file:///c/r", "file:///C:/a%20b/r", "r", ".//h/s", "??/UNC/h/s", "https://h/r", "ssh://h/r", "git@h:r"];
  for (const url of local) expect([url, trust.namesHost(url)]).toEqual([url, false]);
});

// remote.c `valid_remote`: an empty `url` value resets the list of URLs. Control mutation: ignore the empty value.
test("a remote without a URL: the last `url` value decides, and `vcs` counts as one", () => {
  const without = (...entries: [string, string][]) => [...trust.remotesWithoutUrl(entries.map(([key, value]) => ({ key, value }) as trust.ConfigEntry))];
  expect(without(["remote.a.prune", "true"], ["remote.pushdefault", "a"], ["branch.b.remote", "c"])).toEqual(["a"]);
  expect(without(["remote.a.url", "u"], ["remote.a.prune", "true"])).toEqual([]);
  expect(without(["remote.a.url", "u"], ["remote.a.url", ""])).toEqual(["a"]);
  expect(without(["remote.a.url", ""], ["remote.a.url", "u"])).toEqual([]);
  expect(without(["remote.a.pushurl", "u"], ["remote.b.vcs", "x"])).toEqual(["a"]);
  expect(without(["remote./x.prune", "true"])).toEqual([]);
});
