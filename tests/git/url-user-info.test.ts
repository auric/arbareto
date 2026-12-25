// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 001 contract §7 "URL user information" with an escaped `@`: the Remotes page, the push review, the push output, and the Git command log of one real repository.
// No case leaves this computer: curl refuses the `https` URL ("Port number was not a decimal number"), and no process opens the `ssh` URL.
// Control mutation: remove `%40` from `USER_INFO_END` in `src/contracts/user-info.ts`.
// The proxy cases: curl refuses the port `x` before it opens a connection. Git prints the decoded value without `://`.
// Control mutations: drop the key test of `noteProxySetting`, the `noteProxyEnvironment` call of the session, or the listing of a failed clone.

import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { printOrigin } from "../origin";
import { COMMIT_OUTPUT_TAIL_BYTES } from "../../src/contracts/limits";
import { createTailCollector } from "../../src/git-service/discovery";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { approve } from "./hunk-harness";
import { gitOut, gitRun, nativeEnv } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hideProxies, noteProxySetting, proxyValues, releaseProxies } from "../../src/git-service/proxy-output";
import { parseConfigListing } from "../../src/git-service/trust";
import { hostFor, native, register, reviewed, run, strings, TIMEOUT_MS, withSync } from "./sync-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);
useFixtureRoot();

const SSH_URL = "ssh://SAMPLE%40127.0.0.1:9/o/r.git";
const HTTPS_URL = "https://alice:SAMPLE%40127.0.0.1/o/r.git";

// Each printed text is what Git 2.56 and curl 8.22 give for the value (probe). Control mutations: drop one entry of `texts`, or the pass of `CUT_UNITS`.
const LONG = "A".repeat(300);
test.each([
  ["u:SAMPLEd%40p.invalid:x", "in 'u:SAMPLEd@p.invalid:x': Port", "in '<redacted>@p.invalid:x': Port"],
  ["u:SAMPLEd/x@p.invalid:1", "URL 'u:SAMPLEd/x@p.invalid:1': only", "URL '<redacted>@p.invalid:1': only"],
  ["http://a@b:SAMPLEe%40p.invalid:x", "in 'b:SAMPLEe@p.invalid:x': Port", "in '<redacted>@p.invalid:x': Port"],
  ["SAMf%21:SAMPLEf%21%40p.invalid:x", "in 'SAMf%21:SAMPLEf!@p.invalid:x': Port", "in '<redacted>@p.invalid:x': Port"],
  ["u:SAMPLEg%01h%40p.invalid:x", "in 'u:SAMPLEg?h@p.invalid:x': Malformed", "in '<redacted>@p.invalid:x': Malformed"],
  [`u:${LONG}%21%40p.invalid:x`, `in 'u:${LONG.slice(0, 225)}\n`, "in '<redacted>\n"],
  [`u:${LONG}%21%40p.invalid:x`, `in 'u:${LONG}!@p.invalid:x'`, "in '<redacted>@p.invalid:x'"],
])("the proxy value %p: the output %p shows as %p", (value, output, shown) => {
  noteProxySetting("http.proxy", value, null);
  expect(hideProxies(output, proxyValues(null))).toBe(shown);
});

// Control mutation: drop the test of `EMPTY_USER_INFO`.
test("a value with an empty user name and an empty password hides nothing", () => {
  for (const value of ["@", ":@", "%40", "http://@", "http://:@", "@@"]) noteProxySetting("http.proxy", value, null);
  const output = "To git@h.invalid:r\nAuthor: me@example.invalid, x:@y, http://@z, a%40b, c@@d\n";
  expect(hideProxies(output, proxyValues(null))).toBe(output);
});

const tailOf = (owner: string | null, text: string) => {
  const t = createTailCollector("plain", owner);
  t.push(new TextEncoder().encode(text));
  return t.outputTail();
};

test("no cut of the output leaves a part of a value", () => {
  noteProxySetting("remote.a.b.proxy", "u:SAMPLEk\nSAMPLEl/x@p.invalid", "cut");
  const tail = (text: string) => tailOf("cut", text);
  const printed = "u:SAMPLEk\nSAMPLEl/x@p.invalid\n";
  for (const kept of [printed.length, printed.length - 1, 20, 5]) expect(tail(`x${printed}${"y".repeat(COMMIT_OUTPUT_TAIL_BYTES - kept - 1)}\n`)).not.toContain("SAMPLE");
  expect(tail(printed)).toBe("<redacted>@p.invalid\n");
});

// Control mutation: give each repository the values of every repository.
test("a value with a line feed empties a cut output of its own repository only", () => {
  noteProxySetting("http.proxy", "u:SAMPLEm\nx@p.invalid", "line-feed");
  const long = `${"y".repeat(COMMIT_OUTPUT_TAIL_BYTES)}\nlast line\n`;
  expect(tailOf("line-feed", long)).toBe("");
  expect(tailOf("other", long)).toBe("last line\n");
  expect(tailOf(null, long)).toBe("last line\n");
});

// Control mutations: remove the cap, or give the text above the cap.
test("above the cap of values, the complete output of that repository is hidden", () => {
  const value = (i: number) => `u:SAMPLEn${i}@p.invalid:x`;
  for (let i = 0; i < 64; i++) noteProxySetting("http.proxy", value(i), "capped");
  expect(tailOf("capped", `in '${value(63)}'\n`)).toBe("in '<redacted>@p.invalid:x'\n");
  for (let i = 0; i < 8_000; i++) noteProxySetting("http.proxy", value(i), "capped");
  for (const i of [0, 64, 7_999]) expect(tailOf("capped", `in '${value(i)}'\n`)).toBe("<redacted>");
  expect(tailOf("capped", "")).toBe("");
  expect(tailOf("other", "text\n")).toBe("text\n");
});

test("a listing gives its local values to its repository, and its user values to each repository", () => {
  const record = (scope: string, value: string) => `${scope}\0file:x\0http.proxy\n${value}\0`;
  parseConfigListing(new TextEncoder().encode(record("global", "u:SAMPLEo@p.invalid") + record("local", "u:SAMPLEp@p.invalid") + record("worktree", "u:SAMPLEq@p.invalid")), false, "listed");
  const text = "u:SAMPLEo@p.invalid u:SAMPLEp@p.invalid u:SAMPLEq@p.invalid";
  expect(hideProxies(text, proxyValues("listed"))).toBe("<redacted>@p.invalid <redacted>@p.invalid <redacted>@p.invalid");
  expect(hideProxies(text, proxyValues("other"))).toBe("<redacted>@p.invalid u:SAMPLEp@p.invalid u:SAMPLEq@p.invalid");
});

// Control mutation: read the values in `outputTail` and not at the start of the output.
test("a release drops the values, keeps an open output redacted, and hides each later output", () => {
  noteProxySetting("http.proxy", "u:SAMPLEr@p.invalid", "closing");
  const open = createTailCollector("plain", "closing");
  open.push(Buffer.from("proxy u:SAMPLEr@p.invalid\n"));
  const held = proxyValues("closing");
  releaseProxies("closing");
  noteProxySetting("http.proxy", "u:SAMPLEs@p.invalid", "closing");
  expect(open.outputTail()).toBe("proxy <redacted>@p.invalid\n");
  expect(proxyValues("closing")).not.toBe(held);
  expect(proxyValues("closing").forms).toEqual([]);
  expect(hideProxies("u:SAMPLEr@p.invalid u:SAMPLEs@p.invalid", proxyValues("closing"))).toBe("<redacted>");
});

test("a value without user information and a key of another setting stay", () => {
  noteProxySetting("http.proxy", "plain.invalid:3128", null);
  noteProxySetting("http.proxyauthmethod", "u:SAMPLEz@other.invalid", null);
  expect(hideProxies("plain.invalid:3128 u:SAMPLEz@other.invalid", proxyValues(null))).toBe("plain.invalid:3128 u:SAMPLEz@other.invalid");
});

type Row = { name: string; fetchUrls: { text: string; hasUserInfo: boolean }[] };

describeGit("URL user information before an escaped @", () => {
  caseTest("001-S7", "Add, the remotes list, the push review, the failed push, and the command log show no user information; the configuration keeps the URL", ["shell-double"], async () => {
    const h = hostFor("url-user-info");
    const repo = `${h.root}/repo`;
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
    gitRun(h, repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
    gitRun(h, repo, ["remote", "add", "--", "web", HTTPS_URL]);
    gitRun(h, repo, ["remote", "add", "--", "two", SSH_URL]);
    gitRun(h, repo, ["remote", "set-url", "--push", "--", "two", HTTPS_URL]);
    await withSync("url-user-info", async (service) => {
      const r = await register(service, repo);
      const at = async () => ({ repositoryId: r.repositoryId, repositoryGeneration: (await service.readWorkspace(r.repositoryId)).result!.generation });
      const add = await service.request<{ plan: { url: unknown }; workbenchToken: string }>("reviewWorkbench", { action: "remote-change", change: { kind: "add", name: "origin", url: SSH_URL } }, await at());
      expect(add.result!.plan.url).toEqual({ text: "ssh://<redacted>%40127.0.0.1:9/o/r.git", hasUserInfo: true, helper: null });
      const added = await service.response(service.send("runWorkbench", { workbenchToken: add.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
      expect(added.state).toBe("succeeded");
      expect(gitOut(h, repo, ["config", "get", "remote.origin.url"]).trim()).toBe(SSH_URL);

      const list = await service.request<{ rows: Row[] }>("listRemotes", {}, await at());
      expect(list.result!.rows.map((x) => [x.name, x.fetchUrls[0]!.text, x.fetchUrls[0]!.hasUserInfo])).toEqual([
        ["origin", "ssh://<redacted>%40127.0.0.1:9/o/r.git", true],
        ["two", "ssh://<redacted>%40127.0.0.1:9/o/r.git", true],
        ["web", "https://<redacted>%40127.0.0.1/o/r.git", true],
      ]);

      const now = { ...r, generation: (await at()).repositoryGeneration };
      const to = (remote: string) => ({ action: "push", destination: { remote, branch: "main", setUpstream: false } });
      expect((await reviewed(service, now, to("origin"))).plan.destination!.url).toBe("ssh://<redacted>%40127.0.0.1:9/o/r.git");
      expect((await reviewed(service, now, to("two"))).plan.destination!.url).toBe("https://<redacted>%40127.0.0.1/o/r.git");
      const failed = await run(service, now, to("web"));
      expect({ state: failed.state, code: failed.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
      expect(failed.result!.push!.outputTail).toContain("https://<redacted>%40127.0.0.1/o/r.git/");
      expect(failed.result!.remedy!.command).toBeNull();

      const log = await service.request<{ records: { arguments: string[] }[] }>("readCommandLog", { after: 0 });
      expect(log.result!.records.some((x) => x.arguments.includes("ssh://<redacted>%40127.0.0.1:9/o/r.git"))).toBe(true);
      expect(log.result!.records.some((x) => x.arguments.includes("push"))).toBe(true);
      expect(strings([service.responses, service.progress, service.log()]).filter((t) => t.includes("SAMPLE") || t.includes("alice"))).toEqual([]);
    });
    expect(gitOut(h, repo, ["config", "get", "remote.web.url"]).trim()).toBe(HTTPS_URL);
  }, TIMEOUT_MS);

  const HTTP_URL = "http://h.invalid/r.git";
  const PRINTED = "'<redacted>@127.0.0.1:x'";
  // Each source has its own value, because the service keeps each value that it read.
  for (const [i, [source, key, variable]] of ([["http.proxy", "http.proxy", null], ["http.<url>.proxy", "http.http://h.invalid.proxy", null], ["remote.<name>.proxy", "remote.web.proxy", null], ["the environment", null, "ALL_PROXY"]] as const).entries()) {
    const value = `u:SAMPLE${i}%40127.0.0.1:x`;
    caseTest("001-S7", `the output of a failed push shows no proxy user information from ${source}`, ["shell-double"], async () => {
      const h = hostFor(`proxy-output-${i}`);
      const repo = `${h.root}/repo`;
      gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
      gitRun(h, repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
      gitRun(h, repo, ["remote", "add", "--", "web", HTTP_URL]);
      if (key !== null) gitRun(h, repo, ["config", "set", "--local", key, value]);
      await withSync(`proxy-output-${i}`, async (service) => {
        const r = await register(service, repo);
        await approve(service, r.repositoryId);
        const failed = await run(service, r, { action: "push", destination: { remote: "web", branch: "main", setUpstream: false } });
        expect(failed.code).toBe("GIT_FAILED");
        expect(failed.result!.push!.outputTail).toContain(PRINTED);
        expect(strings([service.responses, service.progress, service.log()]).filter((t) => t.includes("SAMPLE"))).toEqual([]);
      }, { environment: nativeEnv(variable === null ? {} : { [variable]: value }) });
    }, TIMEOUT_MS);
  }

  caseTest("001-S7", "the output of a failed clone shows no proxy user information and costs one listing", ["shell-double"], async () => {
    const h = hostFor("proxy-output-clone");
    const global = `${h.root}/proxy.gitconfig`;
    writeFileSync(native(global), "[http]\n\tproxy = u:SAMPLEc%40127.0.0.1:x\n");
    await withSync("proxy-output-clone", async (service) => {
      const ids = service.runner.addClone(native(`${h.root}/target`), HTTP_URL);
      const failed = await service.response<{ outputTail?: string }>(service.send("clone", { url: HTTP_URL, ...ids }));
      expect(failed.code).toBe("GIT_FAILED");
      expect(failed.result!.outputTail).toContain(PRINTED);
      expect(service.runner.calls.filter((c) => c.arguments.includes("list") && c.arguments.includes("config"))).toHaveLength(1);
      expect(strings([service.responses, service.progress, service.log()]).filter((t) => t.includes("SAMPLE"))).toEqual([]);
    }, { environment: nativeEnv({ GIT_CONFIG_GLOBAL: native(global) }) });
  }, TIMEOUT_MS);

  // Control mutation: give an empty tail when the listing fails.
  caseTest("001-S7", "a failed clone with a broken global configuration shows Git's reason", ["shell-double"], async () => {
    const h = hostFor("proxy-output-broken");
    const global = `${h.root}/broken.gitconfig`;
    writeFileSync(native(global), "[user]\n\tname = x\n");
    await withSync("proxy-output-broken", async (service) => {
      // After the start, because the service cannot choose a Git that refuses its configuration.
      writeFileSync(native(global), "[user]\n\tname = x\n[broken\n");
      const ids = service.runner.addClone(native(`${h.root}/target`), HTTP_URL);
      const failed = await service.response<{ outputTail?: string }>(service.send("clone", { url: HTTP_URL, ...ids }));
      expect(failed.code).toBe("GIT_FAILED");
      expect(failed.result!.outputTail).toContain("bad config line 3 in file");
    }, { environment: nativeEnv({ GIT_CONFIG_GLOBAL: native(global) }) });
  }, TIMEOUT_MS);

  // Contract §6: the registration of another worktree releases the first one. Control mutation: remove `releaseProxies` from the session.
  caseTest("url-user-info", "a released repository keeps no proxy value in memory", ["shell-double"], async () => {
    const h = hostFor("proxy-release");
    const repo = `${h.root}/repo`;
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
    gitRun(h, repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
    gitRun(h, repo, ["worktree", "add", "-q", `${h.root}/second`]);
    gitRun(h, repo, ["config", "http.proxy", "http://u:SAMPLEt@p.invalid"]);
    await withSync("proxy-release", async (service) => {
      const { repositoryId } = await register(service, repo);
      await service.readTrust(repositoryId);
      expect(proxyValues(repositoryId).seen.size).toBe(1);
      const second = await register(service, `${h.root}/second`);
      expect(second.repositoryId).not.toBe(repositoryId);
      expect(proxyValues(repositoryId)).toMatchObject({ full: true, forms: [] });
      expect(proxyValues(repositoryId).seen.size).toBe(0);
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);
});
