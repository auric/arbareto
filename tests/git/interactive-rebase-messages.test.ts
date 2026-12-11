// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T021: Reword and group messages reach Git byte for byte (plan.md D6 `message` mode, data-model §4 `messages/<ID>`).

import { describe, expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMIT_MESSAGE_BYTES } from "../../src/contracts/limits";
import { groupMessage, groupsOf } from "../../src/contracts/rebase-todo";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitText, putHook, withService } from "./hunk-harness";
import { commitsAfter, ownRebase, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest } from "./service-harness";

printOrigin("../../src/contracts/rebase-todo.ts", import.meta.dir);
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

describe("interactive-rebase message groups and hooks", () => {
  caseTest(TASK, "message-cut refuses a Reword of a cut message (data-model §6)", SHELL, () =>
    withService({ name: "f023-message-cut" }, async (service) => {
      const t = twin("message-cut", [{ file: "a.txt", text: "a\n", message: `big\n\n${"x".repeat(COMMIT_MESSAGE_BYTES)}\n` }, ...FOUR.slice(1, 2)]);
      const [a, b] = t.ids as [string, string];
      const { review } = await startRebase(service, t.app, t.base, [{ oid: a, action: "reword" }, { oid: b, action: "pick" }], [{ oid: a, text: "short\n" }]);
      expect({ state: review.state, code: review.code, result: review.result }).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "message-cut" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a Reword head of a Squash group and a Reword head with only Fixup rows equal Git's own run (data-model §3)", SHELL, () =>
    withService({ name: "f023-reword-heads" }, async (service) => {
      for (const [name, fold, key] of [["reword-squash", "squash", 1], ["reword-fixup", "fixup", 0]] as const) {
        const t = twin(name, FOUR.slice(0, 3));
        const [a, b, c] = t.ids as [string, string, string];
        const rows: Row[] = [{ oid: a, action: "reword" }, { oid: b, action: fold }, { oid: c, action: "pick" }];
        const messages = [{ oid: t.ids[key]!, text: `${name} message\n` }];
        const started = await startRebase(service, t.app, t.base, rows, messages);
        ownRebase(t.own, t.base, rows, { [messages[0]!.oid]: messages[0]!.text });
        expect({ name, outcome: (started.run?.result as { outcome?: string }).outcome }).toEqual({ name, outcome: "done" });
        expect({ name, commits: commitsAfter(t.app, t.base) }).toEqual({ name, commits: commitsAfter(t.own, t.base) });
        expect({ name, message: gitText(t.app, ["log", "-1", "--format=%B", "HEAD~1"]) }).toEqual({ name, message: `${name} message\n\n` });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "commit-msg and prepare-commit-msg see the prepared message as in Git's own run (FR-035)", SHELL, () =>
    withService({ name: "f023-message-hooks" }, async (service) => {
      const t = twin("message-hooks", FOUR.slice(0, 3));
      for (const repo of [t.app, t.own]) for (const event of ["prepare-commit-msg", "commit-msg"]) putHook(repo, event, `printf '%s\\n' ${event} >> .git/msg.log\ncat "$1" >> .git/msg.log\nexit 0\n`);
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: b, action: "reword" }, { oid: a, action: "pick" }, { oid: c, action: "squash" }];
      const messages = [{ oid: b, text: "B prepared\n" }, { oid: c, text: "A and C\n" }];
      expect((await startRebase(service, t.app, t.base, rows, messages)).run?.state).toBe("succeeded");
      ownRebase(t.own, t.base, rows, Object.fromEntries(messages.map((m) => [m.oid, m.text])));
      const log = (repo: string) => readFileSync(join(repo, ".git", "msg.log"), "utf8");
      expect(log(t.app)).toBe(log(t.own));
      expect(log(t.app)).toContain("commit-msg\nB prepared\n");
      // sequencer.c sets VERIFY_MSG only for a Reword, so Git runs no commit-msg hook for the Squash group commit.
      expect(log(t.app)).not.toContain("commit-msg\nA and C\n");
    }),
    TIMEOUT_MS,
  );
});

// Research.md P11: the R7 prefill equals the file that Git's own editor gets for the group, after `git stripspace --strip-comments`.
describe("group message prefill oracle (research.md P11)", () => {
  type Class = { name: string; messages: string[]; actions: Row["action"][] };
  const CLASSES: Class[] = [
    { name: "squash-only", messages: ["A\n\na body\n", "B\n"], actions: ["pick", "squash"] },
    { name: "fixup-then-squash", messages: ["A\n", "B\n", "C\n\nc body\n"], actions: ["pick", "fixup", "squash"] },
    { name: "fixup-c-before-squash", messages: ["A\n", "B use\n", "C\n"], actions: ["pick", "fixup-c", "squash"] },
    { name: "fixup-c-after-squash", messages: ["A\n", "B\n", "C use\n"], actions: ["pick", "squash", "fixup-c"] },
    { name: "amend-before-squash", messages: ["A\n", "amend! A\n\nA new\n", "C\n"], actions: ["pick", "fixup-c", "squash"] },
    { name: "squash-title", messages: ["A\n", "squash! A\n\nmore\n"], actions: ["pick", "squash"] },
    { name: "fixup-title-after-squash", messages: ["A\n", "B\n", "fixup! A\n\nextra\n"], actions: ["pick", "squash", "squash"] },
    { name: "drop-inside", messages: ["A\n", "B\n", "C\n", "D\n"], actions: ["pick", "squash", "drop", "squash"] },
  ];
  caseTest(TASK, "8 group classes: the prefill equals Git's editor file", SHELL, () => {
    for (const k of CLASSES) {
      const t = twin(`p11-${k.name}`, k.messages.map((message, i) => ({ file: `f${i}.txt`, text: `${i}\n`, message })));
      const rows: Row[] = t.ids.map((oid, i) => ({ oid, action: k.actions[i]! }));
      const dir = join(t.own, "..", "p11");
      mkdirSync(dir, { recursive: true });
      const slash = (p: string) => p.replaceAll("\\", "/");
      writeFileSync(join(dir, "todo"), rows.map((r) => `${r.action === "fixup-c" ? "fixup -C" : r.action} ${r.oid}\n`).join(""));
      writeFileSync(join(dir, "seq.sh"), `cp "${slash(join(dir, "todo"))}" "$1"\n`);
      writeFileSync(join(dir, "ed.sh"), `cp "$1" "${slash(join(dir, "editor-file"))}"\n`);
      git(t.own, ["rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--no-autostash", "--empty=stop", "--end-of-options", t.base], { env: { GIT_SEQUENCE_EDITOR: `sh "${slash(join(dir, "seq.sh"))}"`, GIT_EDITOR: `sh "${slash(join(dir, "ed.sh"))}"` } });
      const own = gitText(t.own, ["stripspace", "--strip-comments"], { input: readFileSync(join(dir, "editor-file")) });
      const byId = new Map(t.ids.map((oid, i) => [oid, k.messages[i]!]));
      expect({ name: k.name, prefill: groupMessage(rows, groupsOf(rows)[0]!, (oid) => byId.get(oid)!) }).toEqual({ name: k.name, prefill: own });
    }
  }, TIMEOUT_MS);
});
