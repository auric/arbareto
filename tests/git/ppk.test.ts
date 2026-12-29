// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The PPK writer of the Pageant cases. `ssh2` is the second reader: it decrypts version 2 and checks the MAC.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { printOrigin } from "../origin";
import { makeRsaClientKey } from "../support/ppk";
import { fixtureDir, useFixtureRoot } from "./fixture-root";

printOrigin("../support/ppk.ts", import.meta.dir);
useFixtureRoot();

interface Key { type: string; getPublicSSH(): Buffer; sign(data: Buffer): Buffer; verify(data: Buffer, signature: Buffer): boolean }
const { utils } = require("ssh2") as { utils: { parseKey(data: Buffer | string, passphrase?: string): Key | Error } };

describe("PPK writer", () => {
  for (const [name, passphrase, encryption] of [["plain", "", "none"], ["encrypted", "ppk-passphrase", "aes256-cbc"]] as const) {
    test(`${name}: ssh2 parses the file with a valid MAC, the same public key, and a private key that signs for it`, () => {
      const key = makeRsaClientKey(fixtureDir(`ppk-${name}`), "arbareto-test", passphrase);
      const text = readFileSync(key.ppk, "utf8");
      expect(text.split("\n")[1]).toBe(`Encryption: ${encryption}`);
      const parsed = utils.parseKey(text, passphrase);
      if (parsed instanceof Error) throw parsed;
      expect(parsed.type).toBe("ssh-rsa");
      expect(parsed.getPublicSSH().equals(key.publicBlob)).toBe(true);
      expect(readFileSync(key.publicKey, "utf8")).toBe(`ssh-rsa ${key.publicBlob.toString("base64")} arbareto-test\n`);
      const data = Buffer.from("arbareto");
      const opened = utils.parseKey(readFileSync(key.publicKey));
      if (opened instanceof Error) throw opened;
      expect(opened.verify(data, parsed.sign(data))).toBe(true);
      const broken = text.replace(/Private-MAC: ([0-9a-f])/, (_, c: string) => `Private-MAC: ${c === "0" ? "1" : "0"}`);
      expect(utils.parseKey(broken, passphrase)).toBeInstanceOf(Error);
      if (passphrase !== "") expect(utils.parseKey(text, "another passphrase")).toBeInstanceOf(Error);
    });
  }
});
