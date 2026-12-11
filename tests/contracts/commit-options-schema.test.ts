// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T012: `validAuthor` (research.md R3, FR-008), `CommitOptions` (contract Δ1), and the `reviewCommit` and `commit` refines (contract Δ2, Δ3).

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { authorRefusal, CommitOptions, parseAuthor, validAuthor } from "../../src/contracts/commit-options";
import { decodeRequest } from "../../src/contracts/envelope";
import { AUTHOR_BYTES } from "../../src/contracts/limits";

printOrigin("../../src/contracts/commit-options.ts", import.meta.dir);

const OID = "a".repeat(40);
const id = () => crypto.randomUUID();
// Git `ident.c` `crud()`, and the T010 probe for each byte below 0x21.
const CRUD = [...Array.from({ length: 0x21 }, (_, i) => String.fromCharCode(i)).filter((c) => !["\0", "\n", "\r"].includes(c)), ",", ":", ";", '"', "\\", "'"];
// Bytes that the T010 probe and `crud()` keep at an edge.
const KEPT = [".", "-", "_", "(", ")", "!", "?", "*", "@", "#", "~", "[", "]", "\u007f", "é"];

const request = (operation: string, payload: object) =>
  decodeRequest(new TextEncoder().encode(JSON.stringify({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), repositoryGeneration: 1, payload })), "renderer");

describe("validAuthor (research.md R3, FR-008)", () => {
  test("accepts a plain value and each kept edge character", () => {
    expect(validAuthor({ name: "Ada Lovelace", email: "ada@example.invalid" })).toBe(true);
    for (const c of KEPT) expect({ c, ok: validAuthor({ name: `${c}A${c}`, email: `${c}a@b${c}` }) }).toEqual({ c, ok: true });
  });

  test("refuses an empty name and an empty email", () => {
    expect(authorRefusal("", "a@b")).toBe("empty");
    expect(authorRefusal("A", "")).toBe("empty");
  });

  test("refuses < > LF CR NUL anywhere in the name or the email", () => {
    for (const c of ["<", ">", "\n", "\r", "\0"]) {
      expect({ c, name: authorRefusal(`A${c}B`, "a@b") }).toEqual({ c, name: "form" });
      expect({ c, email: authorRefusal("A", `a${c}b`) }).toEqual({ c, email: "form" });
    }
  });

  test("refuses each crud byte at each edge of the name and the email, and accepts it inside", () => {
    for (const c of CRUD) {
      const code = c.charCodeAt(0);
      for (const [name, email] of [[`${c}A`, "a@b"], [`A${c}`, "a@b"], ["A", `${c}a@b`], ["A", `a@b${c}`]] as const) expect({ code, name, email, refused: authorRefusal(name, email) }).toEqual({ code, name, email, refused: "edge" });
      expect({ code, inside: authorRefusal(`A${c}B`, `a${c}b`) }).toEqual({ code, inside: null });
    }
  });

  test("the bound is 1,024 UTF-8 bytes of `name <email>`", () => {
    const email = "a@b";
    const fits = "N".repeat(AUTHOR_BYTES - ` <${email}>`.length);
    expect(authorRefusal(fits, email)).toBe(null);
    expect(authorRefusal(`${fits}N`, email)).toBe("long");
    // A two-byte character counts two bytes.
    expect(authorRefusal(`${fits.slice(1)}é`, email)).toBe("long");
  });

  test("parseAuthor reads `name <email>` and refuses other forms", () => {
    expect(parseAuthor("Ada Lovelace <ada@example.invalid>")).toEqual({ name: "Ada Lovelace", email: "ada@example.invalid" });
    for (const text of ["Ada", "Ada<ada@x>", "Ada <ada@x", "<ada@x>", "Ada <a<b>"]) expect({ text, r: parseAuthor(text) }).toEqual({ text, r: "form" });
    expect(parseAuthor(" Ada <ada@x>")).toBe("edge");
  });
});

describe("CommitOptions (contract Δ1)", () => {
  test("accepts each field and refuses unknown keys", () => {
    expect(CommitOptions.safeParse({}).success).toBe(true);
    expect(CommitOptions.safeParse({ signoff: true, author: { name: "A", email: "a@b" }, fixup: { kind: "squash", oid: OID } }).success).toBe(true);
    for (const extra of [{ noVerify: true }, { signoff: false }, { author: { name: "A", email: "a@b", x: 1 } }, { fixup: { kind: "amend", oid: OID } }, { fixup: { kind: "fixup", oid: "HEAD" } }]) {
      expect({ extra, ok: CommitOptions.safeParse(extra).success }).toEqual({ extra, ok: false });
    }
    expect(CommitOptions.safeParse({ author: { name: " A", email: "a@b" } }).success).toBe(false);
  });
});

describe("reviewCommit and commit refines (contract Δ2, Δ3)", () => {
  test("reviewCommit refuses amend together with a fixup target", () => {
    expect(request("reviewCommit", { snapshotId: id(), amend: true, options: { signoff: true }, push: true }).ok).toBe(true);
    expect(request("reviewCommit", { snapshotId: id(), options: { fixup: { kind: "fixup", oid: OID } } }).ok).toBe(true);
    expect(request("reviewCommit", { snapshotId: id(), amend: true, options: { fixup: { kind: "squash", oid: OID } } }).ok).toBe(false);
  });

  test("commit with a fixup needs the empty message; a squash takes any message; the empty message needs a target", () => {
    const base = { reviewToken: id(), confirmFullScope: true };
    expect(request("commit", { ...base, message: "", options: { fixup: { kind: "fixup", oid: OID } } }).ok).toBe(true);
    expect(request("commit", { ...base, message: "extra\n", options: { fixup: { kind: "fixup", oid: OID } } }).ok).toBe(false);
    expect(request("commit", { ...base, message: "", options: { fixup: { kind: "squash", oid: OID } } }).ok).toBe(true);
    expect(request("commit", { ...base, message: "extra\n", options: { fixup: { kind: "squash", oid: OID } } }).ok).toBe(true);
    expect(request("commit", { ...base, message: "" }).ok).toBe(false);
    expect(request("commit", { ...base, message: "x\n", amend: true, options: { fixup: { kind: "squash", oid: OID } } }).ok).toBe(false);
  });
});
