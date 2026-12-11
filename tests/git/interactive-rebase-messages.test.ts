// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T021: Reword and group messages reach Git byte for byte (plan.md D6 `message` mode, data-model §4 `messages/<ID>`).

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { commitsAfter, ownRebase, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest } from "./service-harness";

for (const module of ["interactive-rebase", "workbench-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T021";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const FOUR = ["a", "b", "c", "d"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n\n${n} body\n` }));

describe("interactive-rebase messages", () => {
  caseTest(TASK, "a Reword message with CR, a backslash, leading spaces, and no final LF, and a Squash group message equal Git's own run", SHELL, () =>
    withService({ name: "f023-messages" }, async (service) => {
      const t = twin("messages", FOUR);
      const [a, b, c, d] = t.ids as [string, string, string, string];
      const rows: Row[] = [{ oid: a, action: "pick" }, { oid: b, action: "reword" }, { oid: c, action: "pick" }, { oid: d, action: "squash" }];
      const messages = [
        { oid: b, text: "new B\r\n\\back\\slash\n  leading\n# comment\nlast line" },
        { oid: d, text: "C and D\n\ntogether\n" },
      ];
      const started = await startRebase(service, t.app, t.base, rows, messages);
      ownRebase(t.own, t.base, rows, Object.fromEntries(messages.map((m) => [m.oid, m.text])));
      expect((started.run?.result as { outcome?: string }).outcome).toBe("done");
      expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
      expect(commitsAfter(t.app, t.base).map((x) => x.split("\n").slice(1).join("\n"))).toEqual(["a\n\na body\n", "new B\n\\back\\slash\n  leading\nlast line\n", "C and D\n\ntogether\n"]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "message-keys and message-empty refuse before any rebase process", SHELL, () =>
    withService({ name: "f023-message-rules" }, async (service) => {
      const t = twin("message-rules", FOUR.slice(0, 2));
      const [a, b] = t.ids as [string, string];
      const rows: Row[] = [{ oid: a, action: "reword" }, { oid: b, action: "pick" }];
      const refused = async (messages: { oid: string; text: string }[]) => (await startRebase(service, t.app, t.base, rows, messages)).review;
      expect((await refused([])).result).toEqual({ reason: "message-keys" });
      expect((await refused([{ oid: a, text: " \n\t" }])).result).toEqual({ reason: "message-empty" });
    }),
    TIMEOUT_MS,
  );
});
