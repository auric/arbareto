// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Contract §3 "References result": the record checks and the result fields. A pure parser of untrusted Git output.

import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import type { RefEntry } from "../contracts/envelope";
import { isObjectId, type ObjectFormat } from "./commands";

export interface RefList {
  refs: RefEntry[];
  current: { name: string; objectId: string } | null;
  refsDigest: string;
}

const KINDS: readonly [prefix: string, kind: RefEntry["kind"]][] = [
  ["refs/heads/", "branch"],
  ["refs/remotes/", "remote"],
  ["refs/tags/", "tag"],
];
// Feature 002 contract Δ3: only the exact name `refs/stash` gives a stash record, with the name `stash`.
const STASH: [prefix: string, kind: RefEntry["kind"]] = ["refs/", "stash"];
const OBJECT_TYPES = new Set(["commit", "tag", "tree", "blob"]);
const PEELED_TYPES = new Set(["commit", "tree", "blob"]);
// Spec FR-008: invalid UTF-8 shows replacement characters. A byte order mark stays text.
const lossy = new TextDecoder("utf-8", { ignoreBOM: true });
const bytesOf = (latin1: string) => Buffer.from(latin1, "latin1");
const textOf = (latin1: string) => lossy.decode(bytesOf(latin1));
const orNull = (latin1: string) => (latin1 === "" ? null : textOf(latin1));
const isRefOrEmpty = (latin1: string) => latin1 === "" || latin1.startsWith("refs/");

// Feature 002 contract Δ3 `openHistory`: the parser kind `replace`. A `refs/replace/` record enters only the topology fingerprint.
const REPLACE = "refs/replace/";
// Feature 024 contract Δ4 and research.md R6: a bisect record gives a label only. Another name under `refs/bisect/` (custom terms) gives none.
const BISECT = "refs/bisect/";
export type BisectLabel = { kind: "bisect-bad" | "bisect-good" | "bisect-skip"; name: "bad" | "good" | "skip"; commitId: string };
function bisectLabel(refname: string, objectId: string, objectFormat: ObjectFormat): BisectLabel | null {
  const name = refname.slice(BISECT.length);
  if (name === "bad") return { kind: "bisect-bad", name: "bad", commitId: objectId };
  const mark = name.startsWith("good-") ? "good" : name.startsWith("skip-") ? "skip" : null;
  return mark !== null && isObjectId(name.slice(5), objectFormat) ? { kind: `bisect-${mark}`, name: mark, commitId: objectId } : null;
}

// Input: the stdout of `refsArgs`. Each record is eight fields with seven NUL separators, and LF ends it (git-for-each-ref(1) `%00`).
// Null: one record breaks one record check, so the whole result is `MALFORMED_GIT_OUTPUT`.
// `refsDigest` is SHA-256 over `refname NUL objectname LF` of each kept record, in Git's output order (feature 002 contract Δ3).
export function parseRefs(stdout: Uint8Array, objectFormat: ObjectFormat): RefList | null {
  return parse(stdout, objectFormat, null);
}

// Input: the stdout of `historyRefsArgs` or `replaceRefsArgs`. `replaceDigest` is SHA-256 over `refname NUL objectname LF` of each `refs/replace/` record, in Git's output order.
// `bisect` holds the labels of the `refs/bisect/` records of a commit object. These records enter no digest and no `refs` entry.
export function parseHistoryRefs(stdout: Uint8Array, objectFormat: ObjectFormat): (RefList & { replaceDigest: string; bisect: BisectLabel[] }) | null {
  const replace = createHash("sha256");
  const bisect: BisectLabel[] = [];
  const list = parse(stdout, objectFormat, replace, bisect);
  return list === null ? null : { ...list, replaceDigest: replace.digest("hex"), bisect };
}

function parse(stdout: Uint8Array, objectFormat: ObjectFormat, replace: ReturnType<typeof createHash> | null, bisect: BisectLabel[] | null = null): RefList | null {
  const text = Buffer.from(stdout.buffer, stdout.byteOffset, stdout.byteLength).toString("latin1");
  if (text !== "" && !text.endsWith("\n")) return null;
  const records = text === "" ? [] : text.slice(0, -1).split("\n").map((line) => line.split("\0"));
  const listed = new Set<string>();
  const parsed: { kind: RefEntry["kind"]; name: string; fields: string[] }[] = [];
  let current: RefList["current"] = null;
  const digest = createHash("sha256");
  for (const fields of records) {
    if (fields.length !== 8) return null;
    const [refname, objectId, objectType, peeledId, peeledType, symref, upstream, head] = fields as [string, string, string, string, string, string, string, string];
    // The pattern `refs/stash` also matches the names under `refs/stash/` (git-for-each-ref(1)).
    if (refname.startsWith("refs/stash/")) continue;
    const prefix = refname === "refs/stash" ? STASH : KINDS.find(([p]) => refname.startsWith(p));
    const marked = bisect !== null && refname.startsWith(BISECT);
    if (prefix === undefined && !marked && !(replace !== null && refname.startsWith(REPLACE))) return null;
    if (!isObjectId(objectId, objectFormat) || !OBJECT_TYPES.has(objectType)) return null;
    const peeled = objectType === "tag" ? isObjectId(peeledId, objectFormat) && PEELED_TYPES.has(peeledType) : peeledId === "" && peeledType === "";
    if (!peeled || !isRefOrEmpty(symref) || !isRefOrEmpty(upstream)) return null;
    if (head !== "*" && head !== " ") return null;
    if (prefix === undefined && marked) {
      // A symbolic bisect ref, or HEAD on a bisect ref, gives no label. It does not stop the capture.
      if (head === "*" || symref !== "") continue;
      const label = objectType === "commit" ? bisectLabel(refname, objectId, objectFormat) : null;
      if (label !== null) bisect!.push(label);
      continue;
    }
    if (prefix === undefined) {
      if (head === "*") return null;
      replace!.update(Buffer.from(`${refname}\0${objectId}\n`, "latin1"));
      continue;
    }
    if (head === "*") {
      if (current !== null || prefix[1] !== "branch") return null;
      current = { name: textOf(refname.slice(prefix[0].length)), objectId };
    }
    listed.add(refname);
    digest.update(Buffer.from(`${refname}\0${objectId}\n`, "latin1"));
    parsed.push({ kind: prefix[1], name: refname.slice(prefix[0].length), fields });
  }
  const refs = parsed.map(({ kind, name, fields }): RefEntry => {
    const [, objectId, objectType, peeledId, peeledType, symref, upstream] = fields as [string, string, RefEntry["objectType"], string, string, string, string];
    const raw = bytesOf(name);
    const invalidUtf8 = !isUtf8(raw);
    return {
      kind,
      name: textOf(name),
      invalidUtf8,
      // Feature 005 contract Δ3 (001 §3): the raw bytes give the tree order of a name that is not valid UTF-8.
      ...(invalidUtf8 ? { nameBytes: raw.toString("base64") } : {}),
      objectId,
      objectType,
      peeledId: peeledId === "" ? null : peeledId,
      peeledType: peeledType === "" ? null : (peeledType as NonNullable<RefEntry["peeledType"]>),
      symref: orNull(symref),
      upstream: orNull(upstream),
      upstreamPresent: upstream !== "" && listed.has(upstream),
      commitId: objectType === "commit" ? objectId : peeledType === "commit" ? peeledId : null,
    };
  });
  return { refs, current, refsDigest: digest.digest("hex") };
}
