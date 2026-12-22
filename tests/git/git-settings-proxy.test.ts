// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T035: the feature 018 key `http.proxy` on real disposable repositories (contract Δ6, spec FR-021 to FR-023, SC-006, research.md R7).
// The oracle is the configuration file bytes before and after, and Git's own `config set` on a copy.
// Control mutation: drop the user-information check on save. The save refusal cases turn red.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { sha256 } from "./git-oracle";
import { nativeEnv } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { gitExe, native, TIMEOUT_MS, withSync } from "./sync-harness";
import { buildWorkbench, repoOf, wb, type WbFixture } from "./workbench-fixtures";
import type { GitCall } from "../../src/git-service/git-runner";
import { readGitSettings, SETTINGS_KEYS } from "../../src/git-service/git-settings";
import { proxyHasUserInfo, redactProxy } from "../../src/contracts/user-info";

for (const module of ["git-settings", "workbench-parsers"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T035";
const SHELL = ["shell-double"] as const;
const L = "--no-lazy-fetch";
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const refusal = (r: ServiceResponse<unknown>) => ({ ...outcome(r), result: r.result });

let builds = 0;
const build = (): WbFixture => buildWorkbench(gitExe(), "config-scopes", `t035-${++builds}`);
const digests = (f: WbFixture) => Object.fromEntries(Object.entries(f.configs).map(([label, path]) => [label, existsSync(path) ? sha256(readFileSync(path)) : "absent"]));
const save = (scope: "local" | "global", value: string | null) => ({ action: "config-save", scope, changes: [{ key: "http.proxy", value }] });

async function open(service: Service, dir: string): Promise<{ r: RegistrationResult; gitInstallationId: string }> {
  let gitInstallationId = "";
  service.runner.inject.refuse = (call) => {
    const context = (call as Partial<GitCall>).context;
    if (context !== undefined && "gitInstallationId" in context) gitInstallationId = context.gitInstallationId;
    return undefined;
  };
  const r = await service.register(native(dir));
  service.runner.inject.refuse = undefined;
  expect(gitInstallationId).not.toBe("");
  return { r, gitInstallationId };
}

async function proxyView(service: Service, gitInstallationId: string, f: WbFixture, repositoryId: string) {
  const read = await readGitSettings({
    runner: service.runner,
    operationId: crypto.randomUUID(),
    signal: new AbortController().signal,
    gitInstallationId,
    environment: nativeEnv(f.env),
    workspace: { repositoryId, gitInstallationId, commonDirectory: join(f.repo, ".git"), wsl: undefined },
  });
  if (!("value" in read)) throw new Error(`readGitSettings: ${JSON.stringify(read)}`);
  return read.value.values.find((v) => v.key === "http.proxy")!;
}

const review = (service: Service, r: RegistrationResult, payload: object) => service.request<{ workbenchToken: string; plan: unknown }>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
const writes = (service: Service, from: number) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").length;

describe("T035 the proxy user-information rule (contract Δ6: each `@`, `%40`, and `%2540`)", () => {
  test.each([
    ["http://proxy.invalid:3128", false, "http://proxy.invalid:3128"],
    ["proxy.invalid:3128", false, "proxy.invalid:3128"],
    ["http://u:secretpw@proxy.invalid:3128", true, "http://<redacted>@proxy.invalid:3128"],
    ["u:secretpw@proxy.invalid:3128", true, "<redacted>@proxy.invalid:3128"],
    ["socks5://u@proxy.invalid", true, "socks5://<redacted>@proxy.invalid"],
    ["proxy.invalid/path@x", true, "<redacted>@x"],
    // The one valid form that the rule refuses: a SOCKS socket path with an `@`.
    ["socks5h://localhost/run/a@b", true, "socks5h://<redacted>@b"],
    ["<redacted>@proxy.invalid:3128", true, "<redacted>@proxy.invalid:3128"],
    ["u:pa/ss@proxy.invalid", true, "<redacted>@proxy.invalid"],
    ["http://u:pa/s@s@proxy.invalid/x", true, "http://<redacted>@proxy.invalid/x"],
    ["http:/u:pw@proxy.invalid", true, "<redacted>@proxy.invalid"],
    ["http:///u:pw@proxy.invalid", true, "http://<redacted>@proxy.invalid"],
    // `u:p` is no scheme (RFC 3986 section 3.1), so it is a part of the user information.
    ["u:p://w@proxy.invalid", true, "<redacted>@proxy.invalid"],
    ["http://u:a\nb@proxy.invalid", true, "http://<redacted>@proxy.invalid"],
    // Probe at a local proxy (Git 2.56): Git decodes a value with a `:` before the `%40`, and sends `u:SAMPLE` to the host.
    // Control mutation: count only `@`.
    ["http://u:SAMPLE%40proxy.invalid:3128", true, "http://<redacted>%40proxy.invalid:3128"],
    ["u:SAMPLE%40proxy.invalid:3128", true, "<redacted>%40proxy.invalid:3128"],
    ["u:SAM/PLE%40proxy.invalid", true, "<redacted>%40proxy.invalid"],
    ["SAMPLE%2540proxy.invalid", true, "<redacted>%2540proxy.invalid"],
    ["http://u:SAMPLE@proxy.invalid/%40x", true, "http://<redacted>%40x"],
    ["http://[fe80::1%2540]:3128", false, "http://[fe80::1%2540]:3128"],
    ["[fe80::1%2540]:3128", false, "[fe80::1%2540]:3128"],
    ["http://proxy%2Dx.invalid:3128", false, "http://proxy%2Dx.invalid:3128"],
    ["", false, ""],
  ])("%j: user information %p, shown as %j", (value, has, shown) => {
    expect(proxyHasUserInfo(value)).toBe(has);
    expect(redactProxy(value)).toBe(shown);
  });
});

caseTest(TASK, "FR-021: the key is in the settings list, unset reads as no entry, and a save writes only http.proxy into the selected scope", SHELL, async () => {
  expect<readonly string[]>(SETTINGS_KEYS).toContain("http.proxy");
  for (const scope of ["local", "global"] as const) {
    const f = build();
    const o = build();
    await withSync(`t035-save-${scope}`, async (service) => {
      const { r, gitInstallationId } = await open(service, f.repo);
      const unset = await proxyView(service, gitInstallationId, f, r.repositoryId);
      expect({ entries: unset.entries, type: unset.type, readOnly: unset.readOnly }).toEqual({ entries: [], type: { kind: "text" }, readOnly: { local: null, global: null } });
      const before = digests(f);
      const from = service.runner.calls.length;
      const reviewed = await review(service, r, save(scope, "http://proxy.invalid:3128"));
      expect(outcome(reviewed)).toEqual({ state: "succeeded", code: undefined });
      const response = await service.response<{ written: string[] }>(service.send("runWorkbench", { workbenchToken: reviewed.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
      expect({ ...outcome(response), written: response.result?.written }).toEqual({ state: "succeeded", code: undefined, written: ["http.proxy"] });
      expect(writes(service, from)).toBe(1);
      wb(repoOf(o), ["config", "set", `--${scope}`, "--", "http.proxy", "http://proxy.invalid:3128"]);
      const after = digests(f);
      expect(after[scope]).toBe(digests(o)[scope]!);
      for (const [label, digest] of Object.entries(after)) if (label !== scope) expect({ label, digest }).toEqual({ label, digest: before[label]! });
    }, { environment: nativeEnv(f.env) });
  }
}, TIMEOUT_MS);

const STORED = [
  ["u:secretpw@proxy.invalid:3128", "<redacted>@proxy.invalid:3128"],
  ["u:secretpw/x@proxy.invalid:3128", "<redacted>@proxy.invalid:3128"],
  ["http:///u:secretpw@proxy.invalid:3128", "http://<redacted>@proxy.invalid:3128"],
  ["u:secretpw%40proxy.invalid:3128", "<redacted>%40proxy.invalid:3128"],
] as const;
for (const [i, [stored, shown]] of STORED.entries()) caseTest(TASK, `FR-023: a stored value with user information shows redacted everywhere and is read-only in its scope only (${shown}, ${i})`, SHELL, async () => {
  const f = build();
  wb(repoOf(f), ["config", "set", "--local", "--", "http.proxy", stored]);
  await withSync(`t035-stored-${i}`, async (service) => {
    const { r, gitInstallationId } = await open(service, f.repo);
    const view = await proxyView(service, gitInstallationId, f, r.repositoryId);
    expect(JSON.stringify(view)).not.toContain("secretpw");
    expect(view.effective?.value).toBe(shown);
    // The row and its "Was" text show this entry.
    expect(view.scopes.local[0]?.value).toBe(shown);
    expect(view.readOnly).toEqual({ local: "credentials-in-value", global: null });
    const before = digests(f);
    const from = service.runner.calls.length;
    const refused = await review(service, r, save("local", "http://proxy.invalid:3128"));
    expect(refusal(refused)).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "credentials-in-value" } });
    expect(JSON.stringify(refused)).not.toContain("secretpw");
    expect(writes(service, from)).toBe(0);
    expect(digests(f)).toEqual(before);
    const log = await service.request<{ records: unknown[] }>("readCommandLog", { after: 0 });
    expect(log.result!.records.length).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toContain("secretpw");
  }, { environment: nativeEnv(f.env) });
}, TIMEOUT_MS);

caseTest(TASK, "FR-023 and SC-006: save refuses a new value with user information before Git runs, and every file stays byte-identical", SHELL, async () => {
  const f = build();
  await withSync("t035-refuse", async (service) => {
    const { r } = await open(service, f.repo);
    for (const value of ["http://u:secretpw@proxy.invalid:3128", "u:secretpw@proxy.invalid:3128", "socks5h://u@proxy.invalid", "u:secretpw/x@proxy.invalid", "http:/u:secretpw@proxy.invalid", "http:///u:secretpw@proxy.invalid", "u:secretpw%40proxy.invalid", "http://u:secretpw%40proxy.invalid"]) {
      for (const scope of ["local", "global"] as const) {
        const before = digests(f);
        const from = service.runner.calls.length;
        const refused = await review(service, r, save(scope, value));
        expect({ value, scope, ...refusal(refused) }).toEqual({ value, scope, state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "credentials-in-value" } });
        expect(JSON.stringify(refused)).not.toContain("secretpw");
        expect(writes(service, from)).toBe(0);
        expect(digests(f)).toEqual(before);
      }
    }
    expect(JSON.stringify(await service.request("readCommandLog", { after: 0 }))).not.toContain("secretpw");
  }, { environment: nativeEnv(f.env) });
}, TIMEOUT_MS);
