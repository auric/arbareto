// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T013: `commitArgs(options)` and `amendArgs(options)` (plan.md D2, research.md R1 and R12), and the new read arrays.
// Constitution I: no array holds `--no-verify` or `-n`.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import type { CommitOptions } from "../../src/contracts/commit-options";
import { commitArgs, commitIdentArgs, commitTemplateArgs, earlierMessagesArgs, isAncestorArgs } from "../../src/git-service/commands";
import { amendArgs } from "../../src/git-service/workbench-commands";

printOrigin("../../src/git-service/commands.ts", import.meta.dir);
printOrigin("../../src/git-service/workbench-commands.ts", import.meta.dir);

const L = "--no-lazy-fetch";
const R = [L, "--no-optional-locks", "--literal-pathspecs"];
const OID = "0123456789abcdef0123456789abcdef01234567";
const AUTHOR = { name: "Ada Lovelace", email: "ada@example.invalid" };
const BASE = [L, "commit", "--quiet"];
const TAIL = ["--signoff", `--author=Ada Lovelace <ada@example.invalid>`];

// Every option set: sign-off and author on or off, with each target kind or none.
const SETS: CommitOptions[] = [];
for (const signoff of [false, true])
  for (const author of [false, true])
    for (const fixup of [undefined, "fixup", "squash"] as const)
      SETS.push({ ...(signoff ? { signoff: true } : {}), ...(author ? { author: AUTHOR } : {}), ...(fixup === undefined ? {} : { fixup: { kind: fixup, oid: OID } }) });
const tail = (o: CommitOptions) => [...(o.signoff ? [TAIL[0]!] : []), ...(o.author ? [TAIL[1]!] : [])];

describe("commitArgs and amendArgs (plan.md D2)", () => {
  test("no options keep the 001 and 004 arrays", () => {
    expect(commitArgs()).toEqual([...BASE, "--file=-"]);
    expect(amendArgs()).toEqual([...BASE, "--amend", "--file=-"]);
  });

  test("each option set gives the exact array: base, the message part, then --signoff, then --author", () => {
    for (const o of SETS) {
      const message = o.fixup === undefined ? ["--file=-"] : o.fixup.kind === "fixup" ? ["--no-edit", `--fixup=${OID}`] : [`--squash=${OID}`, "--file=-"];
      expect({ o, args: commitArgs(o, "sha1") }).toEqual({ o, args: [...BASE, ...message, ...tail(o)] });
      if (o.fixup === undefined) expect({ o, args: amendArgs(o) }).toEqual({ o, args: [...BASE, "--amend", "--file=-", ...tail(o)] });
    }
  });

  test("a fixup has no --file=-, and a squash puts --squash before --file=-", () => {
    const fixup = commitArgs({ fixup: { kind: "fixup", oid: OID } }, "sha1");
    expect(fixup).not.toContain("--file=-");
    const squash = commitArgs({ fixup: { kind: "squash", oid: OID } }, "sha1");
    expect(squash.indexOf(`--squash=${OID}`)).toBe(squash.indexOf("--file=-") - 1);
  });

  test("constitution I: no array for any option set holds --no-verify or -n", () => {
    for (const o of SETS) {
      const arrays = [commitArgs(o, "sha1"), ...(o.fixup === undefined ? [amendArgs(o)] : [])];
      for (const args of arrays) expect({ o, bypass: args.filter((a) => a === "--no-verify" || a === "-n" || a === "--verify=false") }).toEqual({ o, bypass: [] });
    }
  });

  test("an invalid author, a target without the object format, a target of the other format, and amend with a target throw", () => {
    expect(() => commitArgs({ author: { name: " A", email: "a@b" } })).toThrow(TypeError);
    expect(() => commitArgs({ fixup: { kind: "fixup", oid: OID } })).toThrow(TypeError);
    expect(() => commitArgs({ fixup: { kind: "fixup", oid: OID } }, "sha256")).toThrow(TypeError);
    expect(() => amendArgs({ fixup: { kind: "squash", oid: OID } })).toThrow(TypeError);
  });
});

describe("feature 020 read arrays (research.md R2, R5, R6, R12)", () => {
  test("each read has the read options and fixed arguments", () => {
    expect(earlierMessagesArgs()).toEqual([...R, "log", "--no-show-signature", "--no-color", "--encoding=UTF-8", "-z", "--max-count=500", "--format=%H%x00%ae%x00%B", "HEAD", "--"]);
    expect(commitTemplateArgs()).toEqual([...R, "config", "get", "--show-scope", "--show-origin", "--type=path", "-z", "commit.template"]);
    expect(isAncestorArgs(OID, "sha1")).toEqual([...R, "merge-base", "--is-ancestor", OID, "HEAD"]);
    expect(commitIdentArgs(OID, "sha1")).toEqual([...R, "log", "-1", "--no-show-signature", "--no-color", "--encoding=UTF-8", "--format=%an%x00%ae%x00%cn%x00%ce%x00%(trailers:key=Signed-off-by,valueonly,separator=%x00)", OID, "--"]);
    expect(() => isAncestorArgs("HEAD", "sha1")).toThrow(TypeError);
  });
});
