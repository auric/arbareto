// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A throwaway RSA client key as a PPK version 2 file, and its OpenSSH public key.
// The Windows `puttygen.exe` has no option that writes a file (PuTTY manual 0.85 section 8.2.16), so the tests write the key.
// PuTTY manual 0.85 Appendix C: C.2 layout, C.3.1 RSA private fields, C.5.1 version 2 key derivation and MAC.
// Version 2 is used because `ssh2` decrypts it and checks its MAC, so the host verifies the writer.

import { createCipheriv, createHash, createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

export interface ClientKey {
  ppk: string;
  publicKey: string;
  publicBlob: Buffer;
}

// C.5.1: the first 32 bytes of two SHA-1 digests, each of a uint32 sequence number and the passphrase.
const cipherKey = (passphrase: string) =>
  Buffer.concat([0, 1].map((n) => createHash("sha1").update(Buffer.from([0, 0, 0, n])).update(passphrase).digest())).subarray(0, 32);

// An empty `passphrase` gives a key without encryption.
export function makeRsaClientKey(dir: string, comment: string, passphrase = ""): ClientKey {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = privateKey.export({ format: "jwk" });
  const algorithm = "ssh-rsa";
  const publicBlob = Buffer.concat([sshString(Buffer.from(algorithm)), mpint(jwk.e), mpint(jwk.n)]);
  // RFC 7518 section 6.3.2.7: `qi` is q^-1 mod p, the C.3.1 field.
  const fields = Buffer.concat([mpint(jwk.d), mpint(jwk.p), mpint(jwk.q), mpint(jwk.qi)]);
  const encryption = passphrase === "" ? "none" : "aes256-cbc";
  // C.2: random padding fills the last AES block, and the MAC covers it.
  const privateBlob = passphrase === "" ? fields : Buffer.concat([fields, randomBytes(-fields.length & 15)]);
  const macKey = createHash("sha1").update("putty-private-key-file-mac-key").update(passphrase).digest();
  const mac = createHmac("sha1", macKey)
    .update(Buffer.concat([algorithm, encryption, comment].map((s) => sshString(Buffer.from(s)))))
    .update(sshString(publicBlob))
    .update(sshString(privateBlob))
    .digest("hex");
  const pub = base64Lines(publicBlob);
  const cipher = passphrase === "" ? null : createCipheriv("aes-256-cbc", cipherKey(passphrase), Buffer.alloc(16)).setAutoPadding(false);
  const priv = base64Lines(cipher === null ? privateBlob : Buffer.concat([cipher.update(privateBlob), cipher.final()]));
  const text = [
    `PuTTY-User-Key-File-2: ${algorithm}`, `Encryption: ${encryption}`, `Comment: ${comment}`,
    `Public-Lines: ${pub.length}`, ...pub, `Private-Lines: ${priv.length}`, ...priv, `Private-MAC: ${mac}`, "",
  ].join("\n");
  mkdirSync(dir, { recursive: true });
  const ppk = join(dir, "client.ppk");
  writeFileSync(ppk, text);
  const publicKey = join(dir, "client.pub");
  writeFileSync(publicKey, `${algorithm} ${publicBlob.toString("base64")} ${comment}\n`);
  return { ppk, publicKey, publicBlob };
}
