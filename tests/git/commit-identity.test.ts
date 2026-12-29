// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T017: `readCommitIdentity` (contract Δ4, research.md R11, FR-036). The oracle is `git var GIT_AUTHOR_IDENT` and `GIT_COMMITTER_IDENT` in the same environment.
// Control mutation: read `user.email` before `author.email`.

import { describe, expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildRepo, printOrigins, read, SHELL } from "./commit-options-harness";
import { fixtureDir, serviceEnv, useFixtureRoot } from "./fixture-root";
import { git, gitText, outcome, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T017";
type Ident = { name: string; email: string; nameKey: string; emailKey: string } | { missing: string; keys: readonly string[]; unusable?: readonly string[] };

async function identity(service: Service, repo: string): Promise<{ author: Ident; committer: Ident }> {
  const { repositoryId } = await service.register(repo);
  const ws = await readOk(service, repositoryId);
  const response = await read<{ author: Ident; committer: Ident }>(service, "readCommitIdentity", repositoryId, ws.generation);
  expect(outcome(response)).toEqual(SUCCEEDED);
  return response.result!;
}

// `git var` prints `name <email> time zone`. The time part is not compared.
function gitVar(repo: string, variable: string, env: Record<string, string> = {}): { name: string; email: string } {
  const m = /^(.*) <(.*)> \d+ [+-]\d{4}\n$/.exec(gitText(repo, ["var", variable], { env }))!;
  return { name: m[1]!, email: m[2]! };
}
const plain = (i: Ident) => ("missing" in i ? i : { name: i.name, email: i.email });

describe("readCommitIdentity (research.md R11)", () => {
  caseTest(TASK, "user.* only: both roles take user.name and user.email, as git var does", SHELL, () =>
    withService({ name: "t017-user" }, async (service) => {
      const repo = buildRepo("t017-user");
      const id = await identity(service, repo);
      expect(id.author).toEqual({ ...gitVar(repo, "GIT_AUTHOR_IDENT"), nameKey: "user.name", emailKey: "user.email" });
      expect(id.committer).toEqual({ ...gitVar(repo, "GIT_COMMITTER_IDENT"), nameKey: "user.name", emailKey: "user.email" });
    }), TIMEOUT_MS);

  caseTest(TASK, "author.* wins over user.* for the author, committer.* for the committer, and the last value of a key wins", SHELL, () =>
    withService({ name: "t017-roles" }, async (service) => {
      const repo = buildRepo("t017-roles");
      git(repo, ["config", "author.name", "First Author"]);
      git(repo, ["config", "--add", "author.name", "Last Author"]);
      git(repo, ["config", "author.email", "author@example.invalid"]);
      git(repo, ["config", "committer.name", "Committer"]);
      git(repo, ["config", "committer.email", "committer@example.invalid"]);
      const id = await identity(service, repo);
      expect(id.author).toEqual({ ...gitVar(repo, "GIT_AUTHOR_IDENT"), nameKey: "author.name", emailKey: "author.email" });
      expect(plain(id.author)).toEqual({ name: "Last Author", email: "author@example.invalid" });
      expect(id.committer).toEqual({ ...gitVar(repo, "GIT_COMMITTER_IDENT"), nameKey: "committer.name", emailKey: "committer.email" });
    }), TIMEOUT_MS);

  caseTest(TASK, "an empty author.email or author.name falls back to user.*, as git var does (T010 probe)", SHELL, () =>
    withService({ name: "t017-empty" }, async (service) => {
      const repo = buildRepo("t017-empty");
      git(repo, ["config", "author.name", ""]);
      git(repo, ["config", "author.email", ""]);
      const id = await identity(service, repo);
      expect(id.author).toEqual({ ...gitVar(repo, "GIT_AUTHOR_IDENT"), nameKey: "user.name", emailKey: "user.email" });
    }), TIMEOUT_MS);

  caseTest(TASK, "each missing key gives `missing` with the key: no name, no email, and neither", SHELL, async () => {
    const dir = fixtureDir("t017-missing");
    for (const [tag, content, expected] of [
      ["both", "[user]\n\tuseConfigOnly = true\n", { missing: "both", keys: ["user.name", "user.email"] }],
      ["email", "[user]\n\tname = Only Name\n\tuseConfigOnly = true\n", { missing: "email", keys: ["user.email"] }],
      ["name", "[user]\n\temail = only@example.invalid\n\tuseConfigOnly = true\n", { missing: "name", keys: ["user.name"] }],
    ] as const) {
      const config = join(dir, `${tag}.gitconfig`);
      writeFileSync(config, `${content}[init]\n\tdefaultBranch = main\n`);
      await withService({ name: `t017-missing-${tag}`, environment: serviceEnv({ GIT_CONFIG_GLOBAL: config }) }, async (service) => {
        const repo = buildRepo(`t017-missing-${tag}`);
        const id = await identity(service, repo);
        expect({ tag, author: id.author, committer: id.committer }).toEqual({ tag, author: expected, committer: expected });
        // Git refuses too: `git var` exits nonzero in the same configuration.
        expect(git(repo, ["var", "GIT_AUTHOR_IDENT"], { env: { GIT_CONFIG_GLOBAL: config }, allowExit: [0, 128] }).length).toBe(0);
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "a user.name that is empty or no valid UTF-8 is unusable, and an absent email beside it is not", SHELL, async () => {
    const dir = fixtureDir("t017-unusable");
    for (const [tag, value] of [["empty", Buffer.from("")], ["bytes", Buffer.from([0x41, 0xff])]] as const) {
      const config = join(dir, `${tag}.gitconfig`);
      writeFileSync(config, Buffer.concat([Buffer.from("[user]\n\tuseConfigOnly = true\n\tname = "), value, Buffer.from("\n[init]\n\tdefaultBranch = main\n")]));
      await withService({ name: `t017-unusable-${tag}`, environment: serviceEnv({ GIT_CONFIG_GLOBAL: config }) }, async (service) => {
        const id = await identity(service, buildRepo(`t017-unusable-${tag}`));
        expect({ tag, author: id.author }).toEqual({ tag, author: { missing: "both", keys: ["user.name", "user.email"], unusable: ["user.name"] } });
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "an empty GIT_AUTHOR_NAME blocks Git and is the key named; an empty user.email is used as git var uses it", SHELL, async () => {
    const env = { GIT_AUTHOR_NAME: "" };
    await withService({ name: "t017-blocking", environment: serviceEnv(env) }, async (service) => {
      const repo = buildRepo("t017-blocking");
      git(repo, ["config", "user.email", ""]);
      const id = await identity(service, repo);
      expect(id.author).toEqual({ missing: "name", keys: ["GIT_AUTHOR_NAME"], unusable: ["GIT_AUTHOR_NAME"] });
      expect(git(repo, ["var", "GIT_AUTHOR_IDENT"], { env, allowExit: [0, 128] }).length).toBe(0);
      expect(id.committer).toEqual({ ...gitVar(repo, "GIT_COMMITTER_IDENT"), nameKey: "user.name", emailKey: "user.email" });
      expect(plain(id.committer)).toEqual({ name: gitVar(repo, "GIT_COMMITTER_IDENT").name, email: "" });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "T010: GIT_AUTHOR_* and GIT_COMMITTER_* reach Git, so they win over configuration; EMAIL follows user.email", SHELL, async () => {
    const env = { GIT_AUTHOR_NAME: "Env Author", GIT_AUTHOR_EMAIL: "env-author@example.invalid", GIT_COMMITTER_NAME: "Env Committer", GIT_COMMITTER_EMAIL: "env-committer@example.invalid" };
    await withService({ name: "t017-env", environment: serviceEnv(env) }, async (service) => {
      const repo = buildRepo("t017-env");
      git(repo, ["config", "author.name", "Config Author"]);
      const id = await identity(service, repo);
      expect(id.author).toEqual({ ...gitVar(repo, "GIT_AUTHOR_IDENT", env), nameKey: "GIT_AUTHOR_NAME", emailKey: "GIT_AUTHOR_EMAIL" });
      expect(id.committer).toEqual({ ...gitVar(repo, "GIT_COMMITTER_IDENT", env), nameKey: "GIT_COMMITTER_NAME", emailKey: "GIT_COMMITTER_EMAIL" });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "without user.email: EMAIL applies, user.useConfigOnly refuses, and a present author.email gives the committer an empty email, as git var does", SHELL, async () => {
    const dir = fixtureDir("t017-email");
    const EMAIL = "email@example.invalid";
    for (const [tag, content, author, committer] of [
      ["email", "", { emailKey: "EMAIL" }, { emailKey: "EMAIL" }],
      ["config-only", "\tuseConfigOnly = true\n", null, null],
      ["author-email", "[author]\n\temail = a@example.invalid\n", { emailKey: "author.email" }, { emailKey: "user.email" }],
    ] as const) {
      const config = join(dir, `${tag}.gitconfig`);
      writeFileSync(config, `[user]\n\tname = Only Name\n${content}`);
      const env = { GIT_CONFIG_GLOBAL: config, EMAIL };
      await withService({ name: `t017-email-${tag}`, environment: serviceEnv(env) }, async (service) => {
        const repo = buildRepo(`t017-email-${tag}`);
        const id = await identity(service, repo);
        const missing = { missing: "email", keys: ["user.email"] };
        expect({ tag, author: id.author }).toEqual({ tag, author: author === null ? missing : { ...gitVar(repo, "GIT_AUTHOR_IDENT", env), nameKey: "user.name", ...author } });
        expect({ tag, committer: id.committer }).toEqual({ tag, committer: committer === null ? missing : { ...gitVar(repo, "GIT_COMMITTER_IDENT", env), nameKey: "user.name", ...committer } });
        if (author === null) expect(git(repo, ["var", "GIT_AUTHOR_IDENT"], { env, allowExit: [0, 128] }).length).toBe(0);
      });
    }
  }, TIMEOUT_MS);
});
