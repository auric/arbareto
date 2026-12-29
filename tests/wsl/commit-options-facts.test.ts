// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T011: the T010 probes of research.md with the distro Git, in the owned distro folder. `Local: WSL`, alone, in `Ubuntu-26.04`.
// The expected values are the Git 2.56.0.windows.2 results of research.md "T010 observations".
// Each fact prints an `OBSERVATION T011` line. A `match=false` line is a finding for research.md, not a failure.

import { printOrigin } from "../origin";
import { obs, observationLine } from "../git/fact-runner";
import { gitOut, gitRun, type RunOptions } from "../git/remote-fixtures";
import { ANY_EXIT } from "../git/sync-harness";
import { hostOf, useWorkbenchWsl, W } from "./workbench-wsl-harness";

printOrigin("./commit-options-facts.test.ts", import.meta.dir);
useWorkbenchWsl();

const TRAILERS = "--format=%an%x00%ae%x00%cn%x00%ce%x00%(trailers:key=Signed-off-by,valueonly,separator=%x00)";

W("T011: the probes of research.md R2, R3, R5, R6, R8, R11, and R12", async (w) => {
  const h = hostOf(w);
  const dir = `${h.root}/t011`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", dir]);
  const run = (args: string[], o: RunOptions = {}) => gitRun(h, dir, args, { ...o, allowExit: ANY_EXIT });
  const out = (args: string[], o: RunOptions = {}) => gitOut(h, dir, args, o);
  const commit = (args: string[], input = "") => run(["commit", "-q", "--allow-empty", ...args], { input: Buffer.from(input), env: { GIT_EDITOR: "false" } }).exitCode;
  const version = out(["version"]).trim();
  const print = (fact: string, expected: unknown, observed: unknown) => console.log(observationLine("T011", obs(fact, expected, observed), version));
  const author = () => out(["log", "-1", "--format=%an <%ae>"]).trimEnd();

  print("R2 --signoff: exit", 0, commit(["--signoff", "-F", "-"], "first\n"));
  const first = out(["rev-parse", "HEAD"]).trim();
  const identity = "Arbareto Fixture\0fixture@arbareto.invalid\0";
  print("R2 the trailer format", `${identity.repeat(2)}Arbareto Fixture <fixture@arbareto.invalid>\n`, out(["log", "-1", "--no-show-signature", TRAILERS]));
  commit(["-F", "-"], "two\n\nSigned-off-by: A <a@x>\nSigned-off-by: U <u@x>\n");
  print("R2 two trailers", `${identity.repeat(2)}A <a@x>\0U <u@x>\n`, out(["log", "-1", "--no-show-signature", TRAILERS]));
  commit(["-F", "-"], "plain\n");
  print("R2 no trailer", `${identity.repeat(2)}\n`, out(["log", "-1", "--no-show-signature", TRAILERS]));

  // `ident.c` `crud()`: the bytes 0x01 to 0x20 and `,:;<>"\'` go from both edges. 0x7F stays. The list omits LF, CR, `<`, and `>`: they end or refuse the argument.
  const edges = [...Array.from({ length: 32 }, (_, i) => i + 1).filter((c) => c !== 10 && c !== 13), ...Buffer.from(",:;\"\\'")].map((c) => String.fromCharCode(c));
  const kept = edges.filter((c) => commit([`--author=${c}Ada${c} <${c}ada@x${c}>`, "-m", "edge"]) !== 0 || author() !== "Ada <ada@x>");
  print("R3 edge bytes that Git keeps", [], kept);
  commit(["--author=\x7fAda <ada@x>", "-m", "edge"]);
  print("R3 0x7F stays", "\x7fAda <ada@x>", author());
  print("R3 --author=Nobody: exit", 128, commit(["--author=Nobody", "-m", "n"]));
  print("R3 an empty email: exit and author", [0, "Eve <>"], [commit(["--author=Eve <>", "-m", "e"]), author()]);
  print("R3 --author=Eve matches an existing author: exit and author", [0, "Eve <>"], [commit(["--author=Eve", "-m", "e"]), author()]);

  const log = out(["log", "-2", "-z", "--format=%H%x00%ae%x00%B"]);
  print("R5 fields of two commits, each ended with NUL", [6, true], [log.split("\0").length - 1, log.endsWith("\0")]);

  const read = () => run(["config", "get", "--show-scope", "--show-origin", "--type=path", "-z", "commit.template"]);
  print("R6 an unset key: exit and bytes", [1, 0], [read().exitCode, read().stdout.length]);
  gitRun(h, dir, ["config", "set", "--local", "commit.template", "sub/rel.txt"]);
  print("R6 a local value", ["local", "file:.git/config", "sub/rel.txt", ""], read().stdout.toString("utf8").split("\0"));
  h.write(`${h.root}/t011.inc`, "[commit]\n\ttemplate = ~/t.txt\n");
  gitRun(h, dir, ["config", "set", "--local", "include.path", `${h.root}/t011.inc`]);
  const [scope, origin, value] = read().stdout.toString("utf8").split("\0");
  print("R6 an included value: scope, origin, and a value without the tilde", ["local", `file:${h.root}/t011.inc`, true], [scope, origin, value!.startsWith("/") && value!.endsWith("/t.txt")]);

  h.write(`${dir}/t.txt`, "title\n\n# c\n");
  gitRun(h, dir, ["config", "set", "--local", "commit.template", "t.txt"]);
  print("R8 --file with the unchanged template: exit and message", [0, "title\n\n# c\n"], [commit(["--file=t.txt"]), out(["log", "-1", "--format=%B"]).replace(/\n\n$/, "\n")]);

  const ident = (args: string[], env: Record<string, string> = {}) => {
    const r = run([...args.flatMap((a) => ["-c", a]), "var", "GIT_AUTHOR_IDENT"], { env });
    // The date fields follow the last `>`.
    return r.exitCode === 0 ? r.stdout.toString("utf8").replace(/>[^>]*$/, ">") : r.exitCode;
  };
  print("R11 author.* wins over user.*", "Au <au@x>", ident(["author.name=Au", "author.email=au@x"]));
  print("R11 the variables win over author.*", "En <en@x>", ident(["author.name=Au", "author.email=au@x"], { GIT_AUTHOR_NAME: "En", GIT_AUTHOR_EMAIL: "en@x" }));
  print("R11 an empty author.name falls back to user.name", "Arbareto Fixture <fixture@arbareto.invalid>", ident(["author.name="]));
  print("R11 an empty user.email", "Arbareto Fixture <>", ident(["user.email="]));
  print("R11 an empty GIT_AUTHOR_NAME: exit", 128, ident([], { GIT_AUTHOR_NAME: "" }));
  print("R11 EMAIL with user.email", "Arbareto Fixture <fixture@arbareto.invalid>", ident([], { EMAIL: "env@x" }));
  h.write(`${h.root}/no-email`, "[user]\n\tname = N\n");
  const noEmail = { GIT_CONFIG_GLOBAL: `${h.root}/no-email` };
  print("R11 EMAIL without user.email", "N <env@x>", ident([], { ...noEmail, EMAIL: "env@x" }));
  print("R11 user.useConfigOnly without user.email, with EMAIL: exit", 128, ident(["user.useConfigOnly=true"], { ...noEmail, EMAIL: "env@x" }));

  print("R12 --fixup with -F: exit", 128, commit([`--fixup=${first}`, "-F", "-"], "m\n"));
  print("R12 --fixup: exit and message", [0, "fixup! first\n\nSigned-off-by: Arbareto Fixture <fixture@arbareto.invalid>"], [commit(["--no-edit", `--fixup=${first}`, "--signoff", "--author=Ada <ada@x>"]), out(["log", "-1", "--format=%B"]).trimEnd()]);
  print("R12 --squash with empty input: exit and message", [0, "squash! first"], [commit([`--squash=${first}`, "--file=-"]), out(["log", "-1", "--format=%B"]).trimEnd()]);
  print("R12 an unknown object ID: exit", 128, commit(["--no-edit", `--fixup=${"1".repeat(first.length)}`]));
  const blob = gitOut(h, dir, ["hash-object", "-w", "--stdin"], { input: Buffer.from("b") }).trim();
  print("R12 merge-base --is-ancestor: an ancestor and a blob", [0, 128], [first, blob].map((o) => run(["merge-base", "--is-ancestor", o, "HEAD"]).exitCode));
});
