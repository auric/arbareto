// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 001 contract §7 "URL user information" with an escaped `@`: the Remotes page, the push review, the push output, and the Git command log of one real repository.
// No case leaves this computer: curl refuses the `https` URL ("Port number was not a decimal number"), and no process opens the `ssh` URL.
// Control mutation: remove `%40` from `USER_INFO_END` in `src/contracts/submodules.ts`.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitRun } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, register, reviewed, run, strings, TIMEOUT_MS, withSync } from "./sync-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);
useFixtureRoot();

const SSH_URL = "ssh://SAMPLE%40127.0.0.1:9/o/r.git";
const HTTPS_URL = "https://alice:SAMPLE%40127.0.0.1/o/r.git";
type Row = { name: string; fetchUrls: { text: string; hasUserInfo: boolean }[] };

describeGit("URL user information before an escaped @", () => {
  caseTest("001-S7", "Add, the remotes list, the push review, the failed push, and the command log show no user information; the configuration keeps the URL", ["shell-double"], async () => {
    const h = hostFor("url-user-info");
    const repo = `${h.root}/repo`;
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
    gitRun(h, repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
    gitRun(h, repo, ["remote", "add", "--", "web", HTTPS_URL]);
    gitRun(h, repo, ["remote", "add", "--", "two", SSH_URL]);
    gitRun(h, repo, ["remote", "set-url", "--push", "--", "two", HTTPS_URL]);
    await withSync("url-user-info", async (service) => {
      const r = await register(service, repo);
      const at = async () => ({ repositoryId: r.repositoryId, repositoryGeneration: (await service.readWorkspace(r.repositoryId)).result!.generation });
      const add = await service.request<{ plan: { url: unknown }; workbenchToken: string }>("reviewWorkbench", { action: "remote-change", change: { kind: "add", name: "origin", url: SSH_URL } }, await at());
      expect(add.result!.plan.url).toEqual({ text: "ssh://<redacted>%40127.0.0.1:9/o/r.git", hasUserInfo: true, helper: null });
      const added = await service.response(service.send("runWorkbench", { workbenchToken: add.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
      expect(added.state).toBe("succeeded");
      expect(gitOut(h, repo, ["config", "get", "remote.origin.url"]).trim()).toBe(SSH_URL);

      const list = await service.request<{ rows: Row[] }>("listRemotes", {}, await at());
      expect(list.result!.rows.map((x) => [x.name, x.fetchUrls[0]!.text, x.fetchUrls[0]!.hasUserInfo])).toEqual([
        ["origin", "ssh://<redacted>%40127.0.0.1:9/o/r.git", true],
        ["two", "ssh://<redacted>%40127.0.0.1:9/o/r.git", true],
        ["web", "https://<redacted>%40127.0.0.1/o/r.git", true],
      ]);

      const now = { ...r, generation: (await at()).repositoryGeneration };
      const to = (remote: string) => ({ action: "push", destination: { remote, branch: "main", setUpstream: false } });
      expect((await reviewed(service, now, to("origin"))).plan.destination!.url).toBe("ssh://<redacted>%40127.0.0.1:9/o/r.git");
      expect((await reviewed(service, now, to("two"))).plan.destination!.url).toBe("https://<redacted>%40127.0.0.1/o/r.git");
      const failed = await run(service, now, to("web"));
      expect({ state: failed.state, code: failed.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
      expect(failed.result!.push!.outputTail).toContain("https://<redacted>%40127.0.0.1/o/r.git/");
      expect(failed.result!.remedy!.command).toBeNull();

      const log = await service.request<{ records: { arguments: string[] }[] }>("readCommandLog", { after: 0 });
      expect(log.result!.records.some((x) => x.arguments.includes("ssh://<redacted>%40127.0.0.1:9/o/r.git"))).toBe(true);
      expect(log.result!.records.some((x) => x.arguments.includes("push"))).toBe(true);
      expect(strings([service.responses, service.progress, service.log()]).filter((t) => t.includes("SAMPLE") || t.includes("alice"))).toEqual([]);
    });
    expect(gitOut(h, repo, ["config", "get", "remote.web.url"]).trim()).toBe(HTTPS_URL);
  }, TIMEOUT_MS);
});
