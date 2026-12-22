// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T019: feature 026 outcome table (research R4; spec FR-015, FR-016, FR-028, SC-003). A refusal asserts its code and reason, never a message.
// The probe refusals are in grep-probe.test.ts. The trust refusal with `core.fsmonitor` is in grep-args.test.ts.

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { envelope, makeRepo, payload, rows, search, SHELL, viewOf, withService } from "./file-search-harness";
import { caseTest } from "./service-harness";

printOrigin("../../src/git-service/file-search.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T019";
const TIMEOUT_MS = 300_000;
const CANARY = "arbareto-canary-026e";
const isUserGrep = (c: { arguments: readonly string[] }) => c.arguments.includes("grep") && !c.arguments.some((a) => a.startsWith("--git-dir="));
const record = (name: string, line: number, text: string) => Buffer.from(`${name}\u0000${line}\u00001\u0000${text}\n`);
type Inject = { stdout?: Uint8Array; stderr?: Uint8Array; exit?: number };

describe("outcome rows (research R4)", () => {
  caseTest(TASK, "each exit, record, and stderr combination gives its outcome", SHELL, () =>
    withService("t019-rows", async (service) => {
      const { repo, oid } = makeRepo("t019-rows", { "a.txt": `${CANARY} line\n` });
      const v = await viewOf(service, repo);
      // Warm the probe, so the injections below meet only the user search.
      expect((await search(service, v, oid, CANARY)).result!.state).toEqual({ kind: "complete" });
      const run = async (inject: Inject) => {
        service.runner.inject.stdout = (c) => (isUserGrep(c) ? (inject.stdout ?? (inject.stderr === undefined ? undefined : new Uint8Array())) : undefined);
        service.runner.inject.stderr = (c) => (isUserGrep(c) ? (inject.stderr ?? (inject.exit === undefined ? undefined : new Uint8Array())) : undefined);
        service.runner.inject.exit = (c) => (isUserGrep(c) ? inject.exit : undefined);
        try {
          const r = await search(service, v, null, CANARY);
          return { state: r.state, code: r.code, kind: (r.result as { state?: { kind: string } } | undefined)?.state?.kind, stderr: (r.result as { stderrText?: string | null } | undefined)?.stderrText };
        } finally {
          service.runner.inject.stdout = service.runner.inject.stderr = undefined;
          service.runner.inject.exit = undefined;
        }
      };
      const one = record("a.txt", 1, "x");
      const warn = Buffer.from("error: 'b.txt': unable to read\n");
      expect(await run({})).toEqual({ state: "succeeded", code: undefined, kind: "complete", stderr: null });
      expect(await run({ stdout: one, stderr: warn })).toEqual({ state: "succeeded", code: undefined, kind: "complete", stderr: warn.toString() });
      expect(await run({ stdout: new Uint8Array(), exit: 1 })).toEqual({ state: "succeeded", code: undefined, kind: "noMatches", stderr: null });
      expect(await run({ stderr: warn, exit: 1 })).toEqual({ state: "failed", code: "GIT_FAILED", kind: undefined, stderr: warn.toString() });
      expect(await run({ stdout: one, exit: 1 })).toEqual({ state: "failed", code: "GIT_FAILED", kind: undefined, stderr: null });
      expect(await run({ stdout: new Uint8Array() })).toEqual({ state: "failed", code: "GIT_FAILED", kind: undefined, stderr: null });
      expect(await run({ stderr: warn, exit: 128 })).toEqual({ state: "failed", code: "GIT_FAILED", kind: undefined, stderr: warn.toString() });
      expect(await run({ stdout: one, exit: 129 })).toEqual({ state: "failed", code: "GIT_FAILED", kind: undefined, stderr: null });
      expect(await run({ stdout: Buffer.from("Binary file a.bin matches\n") })).toMatchObject({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
      expect(await run({ stdout: one.subarray(0, -1) })).toMatchObject({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
      // FR-016: stderr keeps at most 4 KiB.
      const long = await run({ stdout: one, stderr: Buffer.from("w".repeat(5000)) });
      expect({ kind: long.kind, length: long.stderr?.length }).toEqual({ kind: "complete", length: 4096 });
      // 001 contract §7: the text shows no URL user information. The 4 KiB cut can drop the `@`, and the redaction can lengthen the text.
      expect((await run({ stderr: Buffer.from("fatal: bad key 'url.ssh://SAMPLE%40h.example/.insteadof'\n"), exit: 128 })).stderr).toBe("fatal: bad key 'url.ssh://<redacted>%40h.example/.insteadof'\n");
      const cut = await run({ stdout: one, stderr: Buffer.from(`${"w".repeat(4070)}https://u:SAMPLEVALUEVALUE@h.example/r\n`) });
      expect(cut.stderr).toBe(`${"w".repeat(4070)}https://<redacted>`);
      for (const slashes of ["/", "\\/", "/\\"]) {
        const long = await run({ stdout: one, stderr: Buffer.from(`${"w".repeat(4070)}https://${slashes}u:SAMPLEVALUEVALUE@h.example/r\n`) });
        expect({ slashes, stderr: long.stderr }).toEqual({ slashes, stderr: `${"w".repeat(4070)}https://<redacted>` });
      }
      const grown = await run({ stdout: one, stderr: Buffer.from("x://a@h/\n".repeat(455)) });
      expect({ kind: grown.kind, length: grown.stderr?.length }).toEqual({ kind: "complete", length: 4096 });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an invalid -P expression gives GIT_FAILED with Git's text; logs hold no search or line text", SHELL, () =>
    withService("t019-regex", async (service) => {
      const { repo, oid } = makeRepo("t019-regex", { "a.txt": `${CANARY} line\n` });
      const v = await viewOf(service, repo);
      const bad = await search(service, v, oid, `(${CANARY}`, { mode: "regex" });
      expect({ state: bad.state, code: bad.code, hasText: typeof (bad.result as { stderrText?: unknown }).stderrText === "string" }).toEqual({ state: "failed", code: "GIT_FAILED", hasText: true });
      const good = await search(service, v, oid, CANARY);
      expect(rows(good.result!).length).toBe(1);
      expect(JSON.stringify(service.log())).not.toContain(CANARY);
      expect(JSON.stringify(service.log())).not.toContain(Buffer.from(`${CANARY} line`).toString("base64"));
    }),
    TIMEOUT_MS,
  );
});

describe("acceptance refusals start no Git process (SC-003)", () => {
  caseTest(TASK, "text refusals, REPOSITORY_CHANGED, and UNKNOWN_TARGET", SHELL, () =>
    withService("t019-refuse", async (service) => {
      const { repo, oid } = makeRepo("t019-refuse", { "a.txt": "a\\Eb\n" });
      const v = await viewOf(service, repo);
      const before = service.runner.calls.length;
      const refused = async (p: object, target = envelope(v)) => {
        const r = await service.request("searchFiles", p, target);
        return { state: r.state, code: r.code, result: r.result };
      };
      expect(await refused(payload(v, oid, "a\\Eb"))).toEqual({ state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason: "quote-end" } });
      expect(await refused(payload(v, null, "a\nb"))).toEqual({ state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason: "line-break" } });
      expect(await refused(payload(v, null, "a\u0000b"))).toEqual({ state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason: "nul" } });
      expect(await refused(payload(v, null, "є".repeat(513)))).toEqual({ state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason: "length" } });
      expect((await refused(payload(v, oid, "x"), { ...envelope(v), repositoryGeneration: v.repositoryGeneration + 1 })).code).toBe("REPOSITORY_CHANGED");
      expect(await refused(payload(v, "f".repeat(40), "x"))).toMatchObject({ state: "rejected", code: "UNKNOWN_TARGET" });
      expect(await refused(payload({ ...v, viewId: crypto.randomUUID() }, oid, "x"))).toMatchObject({ state: "rejected", code: "UNKNOWN_TARGET" });
      expect(service.runner.calls.slice(before)).toEqual([]);
      // Regex mode takes \E as Perl syntax.
      const regex = await search(service, v, oid, "a\\x5cEb", { mode: "regex" });
      expect(rows(regex.result!).length).toBe(1);
    }),
    TIMEOUT_MS,
  );
});
