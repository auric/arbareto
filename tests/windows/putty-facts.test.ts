// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 003 T012: PuTTY facts (plan.md P0.3, O-6, O-7). `Local: Windows`, `Local: PuTTY`, `Local: Sandbox`.
// A case that starts plink, Pageant, or PuTTYgen runs only in Windows Sandbox (`ARBARETO_TEST_SANDBOX=1`, tasks.md "Test rules").
// The host case only reads the file version resource of `pageant.exe`. Exit codes, wait results, and counters decide, never message text.
// Not in `tests/groups.json`: `scripts/windows/putty-tests.wsb` runs this file.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dlopen, FFIType } from "bun:ffi";
import { createHash, createHmac, generateKeyPairSync } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { within } from "../support/http-remote";
import { makeKeyPair, sshTools, startSshServer, type SshServer, type SshTools } from "../support/ssh-server";
import { GIT } from "../git/git-binary";
import { fixtureDir, useFixtureRoot } from "../git/fixture-root";
import { buildCredentialRemote, nativeEnv, nativeHost } from "../git/remote-fixtures";

printOrigin("../support/ssh-server.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T012";
const BUILD = release().split(".")[2] ?? "unknown";
const CASE_MS = 120_000;
// Spec SC-007 and T012: an unknown host key under `-batch` ends the fetch within 5 s.
const UNKNOWN_HOST_MS = 5_000;
// Contract Δ6 `pageant`: 30 s for exit or input idle.
const PAGEANT_MS = 30_000;
const RUN_MS = 60_000;
const PUTTY_KEY = String.raw`HKCU\Software\SimonTatham\PuTTY`;

const PUTTY_DIR = process.env.ARBARETO_TEST_PUTTY_DIR ?? "";
const PROGRAMS = ["plink.exe", "pageant.exe", "puttygen.exe"] as const;
const HAS_PUTTY = PUTTY_DIR !== "" && PROGRAMS.every((p) => existsSync(join(PUTTY_DIR, p)));
const IN_SANDBOX = process.env.ARBARETO_TEST_SANDBOX === "1";
const TOOLS: SshTools | null = GIT === null ? null : sshTools(GIT);
const plink = () => join(PUTTY_DIR, "plink.exe");
const pageant = () => join(PUTTY_DIR, "pageant.exe");

function observe(fact: string, detail: string): void {
  console.log(`OBSERVATION ${TASK}: ${fact} ${detail} (build ${BUILD})`);
}

// tasks.md "Test rules": a missing capability skips the case and names it.
function factTest(name: string, needs: { putty?: boolean; sandbox?: boolean; ssh?: boolean }, fn: () => Promise<void> | void): void {
  const missing =
    process.platform !== "win32" ? "windows"
    : needs.putty && !HAS_PUTTY ? "putty"
    : needs.sandbox && !IN_SANDBOX ? "sandbox"
    : needs.ssh && (GIT === null || TOOLS === null) ? "local-ssh-server"
    : null;
  if (missing === null) return void test(name, fn, CASE_MS);
  console.log(`SKIP ${TASK} ${name}: missing capability ${missing} (unverified)`);
  test.skip(name, fn, CASE_MS);
}

// ---- RSA client key as PPK version 2 without encryption ----
// PuTTY manual 0.85 Appendix C: C.2 layout, C.3.1 RSA private fields, C.5.1 version 2 MAC.
// Version 2 is used because `ssh2` parses it and checks its MAC, so the host verifies the writer.

function sshString(data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

// RFC 4251 section 5 mpint of a positive JWK value.
function mpint(base64url: string | undefined): Buffer {
  let bytes = Buffer.from(base64url ?? "", "base64url");
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  bytes = bytes.subarray(start);
  return sshString((bytes[0]! & 0x80) !== 0 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes);
}

const base64Lines = (data: Buffer) => data.toString("base64").match(/.{1,64}/g)!;

interface ClientKey {
  ppk: string;
  publicKey: string;
  publicBlob: Buffer;
}

function makeRsaClientKey(dir: string, comment: string): ClientKey {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = privateKey.export({ format: "jwk" });
  const algorithm = "ssh-rsa";
  const publicBlob = Buffer.concat([sshString(Buffer.from(algorithm)), mpint(jwk.e), mpint(jwk.n)]);
  // RFC 7518 section 6.3.2.7: `qi` is q^-1 mod p, the C.3.1 field.
  const privateBlob = Buffer.concat([mpint(jwk.d), mpint(jwk.p), mpint(jwk.q), mpint(jwk.qi)]);
  const macKey = createHash("sha1").update("putty-private-key-file-mac-key").digest();
  const mac = createHmac("sha1", macKey)
    .update(Buffer.concat([algorithm, "none", comment].map((s) => sshString(Buffer.from(s)))))
    .update(sshString(publicBlob))
    .update(sshString(privateBlob))
    .digest("hex");
  const pub = base64Lines(publicBlob);
  const priv = base64Lines(privateBlob);
  const text = [
    `PuTTY-User-Key-File-2: ${algorithm}`, "Encryption: none", `Comment: ${comment}`,
    `Public-Lines: ${pub.length}`, ...pub, `Private-Lines: ${priv.length}`, ...priv, `Private-MAC: ${mac}`, "",
  ].join("\n");
  mkdirSync(dir, { recursive: true });
  const ppk = join(dir, "client.ppk");
  writeFileSync(ppk, text);
  const publicKey = join(dir, "client.pub");
  writeFileSync(publicKey, `${algorithm} ${publicBlob.toString("base64")} ${comment}\n`);
  return { ppk, publicKey, publicBlob };
}

// ---- OS facts through FFI ----

const { ptr: P, u32, i32 } = FFIType;
const win = () => ({
  kernel32: dlopen("kernel32.dll", {
    OpenProcess: { args: [u32, i32, u32], returns: P },
    CloseHandle: { args: [P], returns: i32 },
    WaitForSingleObject: { args: [P, u32], returns: u32 },
  }).symbols,
  user32: dlopen("user32.dll", { WaitForInputIdle: { args: [P, u32], returns: u32 } }).symbols,
});
// winnt.h access rights. WaitForInputIdle needs PROCESS_QUERY_INFORMATION.
const PROCESS_QUERY_INFORMATION = 0x0400;
const SYNCHRONIZE = 0x0010_0000;
const WAIT_TIMEOUT = 0x102;

// `WaitForInputIdle` result for `pid`, and whether the process still runs after it (WaitForSingleObject with 0 ms gives WAIT_TIMEOUT).
function inputIdle(pid: number, ms: number): { idle: number; running: boolean } {
  const { kernel32, user32 } = win();
  const handle = kernel32.OpenProcess(PROCESS_QUERY_INFORMATION | SYNCHRONIZE, 0, pid);
  if (handle === null) throw new Error(`OpenProcess ${pid} failed`);
  try {
    const idle = user32.WaitForInputIdle(handle, ms);
    return { idle, running: kernel32.WaitForSingleObject(handle, 0) === WAIT_TIMEOUT };
  } finally {
    kernel32.CloseHandle(handle);
  }
}

// VS_FIXEDFILEINFO dwFileVersionMS/LS through .NET FileVersionInfo. The path goes in the environment, not the command line.
function fileVersion(path: string): string {
  const proc = Bun.spawnSync(
    ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$v = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:ARBARETO_FILE); '{0}.{1}.{2}.{3}' -f $v.FileMajorPart, $v.FileMinorPart, $v.FileBuildPart, $v.FilePrivatePart"],
    { env: { ...process.env, ARBARETO_FILE: path }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: RUN_MS },
  );
  if (proc.exitCode !== 0) throw new Error(`FileVersionInfo exited ${proc.exitCode}`);
  return proc.stdout.toString().trim();
}

// `reg export` exit code and the bytes of the export file, only for the before and after compare.
function exportPuttyKey(file: string): { exitCode: number | null; sha256: string } {
  const proc = Bun.spawnSync(["reg.exe", "export", PUTTY_KEY, file, "/y"], { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: RUN_MS });
  const sha256 = existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : "absent";
  return { exitCode: proc.exitCode, sha256 };
}

// The `RegOpenKeyExW` result for the PuTTY host key cache: 0 (ERROR_SUCCESS) or 2 (ERROR_FILE_NOT_FOUND) (winerror.h).
// winreg.h: HKEY_CURRENT_USER is (HKEY)(ULONG_PTR)(LONG)0x80000001, sign-extended. KEY_READ is 0x20019.
function openHostKeys(): number {
  const { symbols } = dlopen("advapi32.dll", {
    RegOpenKeyExW: { args: [FFIType.u64, P, u32, u32, P], returns: i32 },
    RegCloseKey: { args: [FFIType.u64], returns: i32 },
  });
  const name = Buffer.from(String.raw`Software\SimonTatham\PuTTY\SshHostKeys` + "\0", "utf16le");
  const out = new BigUint64Array(1);
  const status = symbols.RegOpenKeyExW(0xffff_ffff_8000_0001n, name, 0, 0x20019, out);
  if (status === 0) symbols.RegCloseKey(out[0]!);
  return status;
}

// OpenSSH `.pub` line (RFC 4253 section 6.6 blob in base64): `SHA256:` and the unpadded base64 SHA-256 of the blob,
// the form of PuTTY 0.85 utils/validate_manual_hostkey.c.
function sha256Fingerprint(publicKeyFile: string): string {
  const blob = Buffer.from(readFileSync(publicKeyFile, "utf8").split(" ")[1] ?? "", "base64");
  return `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
}

async function run(argv: string[], cwd: string, env: Record<string, string>, stdin?: string): Promise<{ exitCode: number; ms: number }> {
  const start = performance.now();
  const proc = Bun.spawn(argv, { cwd, env, stdin: stdin === undefined ? "ignore" : Buffer.from(stdin), stdout: "ignore", stderr: "ignore" });
  const exitCode = await within(proc.exited, RUN_MS, argv[0]!).catch((e) => {
    proc.kill();
    throw e;
  });
  return { exitCode, ms: Math.round(performance.now() - start) };
}

// Git `sq_quote_buf` form, the form of contract Δ6.
const posixQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

describe("PuTTY facts (T012)", () => {
  factTest("the PPK writer gives a file that ssh2 parses with a valid MAC and the same public key", {}, () => {
    const { utils } = require("ssh2") as { utils: { parseKey(data: Buffer): { type: string; getPublicSSH(): Buffer; sign(data: Buffer): Buffer; verify(data: Buffer, signature: Buffer): boolean } | Error } };
    const key = makeRsaClientKey(fixtureDir("ppk-self-check"), "arbareto-test");
    const parsed = utils.parseKey(readFileSync(key.ppk));
    if (parsed instanceof Error) throw parsed;
    expect(parsed.type).toBe("ssh-rsa");
    expect(parsed.getPublicSSH().equals(key.publicBlob)).toBe(true);
    const data = Buffer.from("arbareto");
    expect(parsed.verify(data, parsed.sign(data))).toBe(true);
    const broken = readFileSync(key.ppk, "utf8").replace(/Private-MAC: ([0-9a-f])/, (_, c: string) => `Private-MAC: ${c === "0" ? "1" : "0"}`);
    expect(utils.parseKey(Buffer.from(broken)) instanceof Error).toBe(true);
  });

  factTest("O-6: the file version resource of pageant.exe is 0.75 or later", { putty: true }, () => {
    const version = fileVersion(pageant());
    observe("O-6 pageant file version", version);
    const [major, minor] = version.split(".").map(Number);
    expect(major! > 0 || minor! >= 75).toBe(true);
  });

  describe("in Windows Sandbox", () => {
    let server: SshServer | null = null;
    let root = "";
    let bare = "";
    let dst = "";
    let key: ClientKey | null = null;
    let hostPublic = "";
    const agents: number[] = [];
    const sandboxed = HAS_PUTTY && IN_SANDBOX && GIT !== null && TOOLS !== null;

    beforeAll(async () => {
      if (!sandboxed) return;
      const git = GIT!;
      const h = nativeHost(git, "putty-facts");
      root = h.root;
      const served = `${root}/served`;
      mkdirSync(served, { recursive: true });
      bare = buildCredentialRemote(h, served);
      const host = makeKeyPair(TOOLS!, `${root}/host_ed25519`);
      hostPublic = host.publicKey;
      key = makeRsaClientKey(`${root}/client`, "arbareto-test");
      server = await startSshServer({ git, root: served, hostKey: host.privateKey, clientKey: key.publicKey, env: nativeEnv() });
      dst = `${root}/dst`;
      expect(h.run(root, ["init", "-q", dst]).exitCode).toBe(0);
    }, CASE_MS);

    afterAll(async () => {
      for (const pid of agents) {
        try {
          process.kill(pid);
        } catch {}
      }
      await server?.stop();
    }, CASE_MS);

    const fetchEnv = (command: string) => nativeEnv({ GIT_SSH_COMMAND: command, GIT_SSH_VARIANT: "plink" });
    const fetch = (command: string) => run([GIT!, "fetch", "-q", server!.url("cred.git"), "+refs/heads/main:refs/remotes/t/main"], dst, fetchEnv(command));

    const ALL = { putty: true, sandbox: true, ssh: true };

    factTest("SC-007: a plink -batch fetch with an unknown host key exits non-zero within 5 s and keeps the PuTTY registry key", ALL, async () => {
      const before = exportPuttyKey(`${root}/putty-before.reg`);
      const c0 = server!.connections();
      const { exitCode, ms } = await fetch(`${posixQuote(plink())} -batch`);
      const after = exportPuttyKey(`${root}/putty-after.reg`);
      observe("unknown host -batch", `exit=${exitCode} ms=${ms} connections=${server!.connections() - c0}`);
      observe("PuTTY registry key", `before=${before.exitCode}:${before.sha256} after=${after.exitCode}:${after.sha256}`);
      expect(exitCode).not.toBe(0);
      expect(ms).toBeLessThan(UNKNOWN_HOST_MS);
      expect(after).toEqual(before);
    });

    factTest("Δ6: GIT_SSH_COMMAND with a plink path that holds a space and U+0027, then -batch, reaches the server", ALL, async () => {
      const folder = join(root, "it's putty");
      mkdirSync(folder, { recursive: true });
      const copy = join(folder, "plink.exe");
      copyFileSync(plink(), copy);
      const c0 = server!.connections();
      const { exitCode } = await fetch(`${posixQuote(copy)} -batch`);
      observe("quoted plink path", `exit=${exitCode} connections=${server!.connections() - c0}`);
      expect(server!.connections()).toBe(c0 + 1);
    });

    // Contract Δ6 `pageant`: the PPK header `Encryption: none` gives `pageant <ppk>` without `--encrypted`.
    factTest("FR-035: pageant <cleartext ppk> with no running Pageant reaches input idle within 30 s and keeps running", ALL, () => {
      const proc = Bun.spawn([pageant(), key!.ppk], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      agents.push(proc.pid);
      const { idle, running } = inputIdle(proc.pid, PAGEANT_MS);
      observe("first pageant", `WaitForInputIdle=${idle} running=${running}`);
      expect(idle).toBe(0);
      expect(running).toBe(true);
    });

    // PuTTY 0.85 pageant.c `pageant_add_keyfile`: a key that the agent holds in the requested form gives PAGEANT_ACTION_OK.
    factTest("FR-035: the same command with a running Pageant exits with status 0 within 30 s", ALL, async () => {
      const proc = Bun.spawn([pageant(), key!.ppk], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      agents.push(proc.pid);
      const exitCode = await within(proc.exited, PAGEANT_MS, "second pageant").catch(() => "timeout");
      observe("second pageant with a running agent", `exit=${exitCode}`);
      expect(exitCode).toBe(0);
    });

    // PuTTY 0.85 utils/validate_manual_hostkey.c: `SHA256:` and 43 base64 characters. A manual host key needs no registry entry.
    factTest("FR-034, FR-035: a -batch -hostkey fetch with the key in Pageant exits 0 without a stored host key", ALL, async () => {
      const absent = openHostKeys();
      const fingerprint = sha256Fingerprint(hostPublic);
      const c0 = server!.connections();
      const { exitCode } = await fetch(`${posixQuote(plink())} -batch -hostkey ${posixQuote(fingerprint)}`);
      observe("fetch with Pageant key and -hostkey", `RegOpenKeyExW=${absent} exit=${exitCode} connections=${server!.connections() - c0}`);
      expect(absent).toBe(2);
      expect(exitCode).toBe(0);
      expect(server!.connections()).toBe(c0 + 1);
    });

    // PuTTY 0.85 cmdline.c `-legacy-stdio-prompts`: plink reads the host key answer from stdin, not from CONIN$.
    factTest("FR-034, FR-035: a fetch with the key in Pageant and a stored host key exits 0", ALL, async () => {
      const c0 = server!.connections();
      const ask = await run([plink(), "-legacy-stdio-prompts", "-P", String(server!.port), "git@127.0.0.1", "git-upload-pack '/cred.git'"], root, nativeEnv(), "y\n");
      const stored = openHostKeys();
      observe("host key answer y on plink stdin", `exit=${ask.exitCode} RegOpenKeyExW=${stored} connections=${server!.connections() - c0}`);
      expect(stored).toBe(0);
      const c1 = server!.connections();
      const { exitCode } = await fetch(`${posixQuote(plink())} -batch`);
      observe("fetch with Pageant key and stored host key", `exit=${exitCode} connections=${server!.connections() - c1}`);
      expect(exitCode).toBe(0);
      expect(server!.connections()).toBe(c1 + 1);
    });
  });
});
