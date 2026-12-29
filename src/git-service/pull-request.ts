// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 plan.md D6, contract Δ5, research.md R5, and spec FR-025 to FR-028: the GitHub page URL of one pushed branch.
// No read contacts a remote. No push URL and no user information leaves this module.

import { isUtf8 } from "node:buffer";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, TRUST_INPUT_BYTES } from "../contracts/limits";
import { isWindows, PATH_RULES } from "../contracts/native-path";
import type { PullRequestRefusal, ReviewPullRequestResult } from "../contracts/pull-request";
import { isRefName } from "./commands";
import { createCollector } from "./git-runner";
import { isStop, stepOf, type Fact, type ObserveContext } from "./hunk-publish";
import { refTarget } from "./ref-facts";
import { configListArgs, parseNames } from "./remotes";
import { pushRecordArgs, pushUrlArgs, remoteHeadArgs } from "./sync-commands";
import { decidePushDestination, parsePushRecord, parseSymref, trackingOf } from "./sync-parsers";
import { readOut, readWave, remoteList } from "./sync-review";
import { parseConfigListing } from "./trust";
import { remoteBranchOf, urlHost } from "./workbench-parsers";

const HEADS = "refs/heads/";
const GITHUB = "github.com";
const CONTROL = /[\x00-\x1f\x7f]/;

type UrlRules = Parameters<typeof urlHost>[1];

// Research.md R5: the owner and the repository of a push URL. A refusal names only the host.
export function githubRepository(url: string, rules: UrlRules): { owner: string; repository: string } | Pick<PullRequestRefusal, "code" | "host"> {
  const unknownForm = { code: "UNKNOWN_URL_FORM" } as const;
  if (CONTROL.test(url)) return unknownForm;
  const found = urlHost(url, rules);
  if (found === null || "local" in found || found.host === "") return unknownForm;
  // The scheme pattern of `urlHost`: `user:password@host://path` is the scp form.
  const hasScheme = /^[A-Za-z0-9][A-Za-z0-9+.-]*:\/\//.test(url);
  if (found.host !== GITHUB) {
    // Git ends the authority at the first `/`. An `@` after it can end a password with a `/`, and then the host is a user name.
    const rest = hasScheme ? url.replace(/^[^/?#]*:\/\/[^/?#]*/, "") : url.slice(url.indexOf(":") + 1);
    // The same holds for an encoded `@` and for a port that is not a number (RFC 3986 section 3.2.3).
    const validPort = !hasScheme || /^[^/?#]*:\/\/(?:[^/?#]*@)?(?:\[[^/?#\]]*\]|[^/?#@:]*)(?::\d*)?(?:[/?#]|$)/.test(url);
    return found.host.includes("%") || /@|%40/.test(rest) || !validPort ? unknownForm : { code: "UNKNOWN_HOST", host: found.host };
  }
  let path = (hasScheme ? (/^https:\/\/(?:[^/?#]*@)?[^/?#@:]+(?::443)?\/([^?#]*)$/.exec(url) ?? /^ssh:\/\/(?:[^/?#]*@)?[^/?#@:]+(?::\d+)?\/(.*)$/.exec(url)) : /^[^:]*:(.*)$/.exec(url))?.[1];
  if (path === undefined) return unknownForm;
  if (hasScheme) {
    // The path of the two URL forms is percent-encoded. The scp form is not (connect.c `parse_connect_url`).
    try {
      path = decodeURIComponent(path);
    } catch {
      return unknownForm;
    }
  }
  const parts = path.replace(/\/$/, "").split("/");
  if (parts.length !== 2) return unknownForm;
  const [owner, repository] = [parts[0]!, parts[1]!.replace(/\.git$/, "")];
  return [owner, repository].some((part) => ["", ".", ".."].includes(part)) ? unknownForm : { owner, repository };
}

// RFC 3986 section 2.3: only unreserved characters stay. `encodeURIComponent` also keeps `!'()*`.
const encodePart = (part: string): string => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encodeBranch = (branch: string): string => branch.split("/").map(encodePart).join("/");

// Contract Δ5.
export const pullRequestUrl = (r: { owner: string; repository: string }, base: string, branch: string): string =>
  `https://${GITHUB}/${encodePart(r.owner)}/${encodePart(r.repository)}/compare/${encodeBranch(base)}...${encodeBranch(branch)}?quick_pull=1`;

export async function reviewPullRequest(ctx: ObserveContext, branch: string): Promise<Fact<ReviewPullRequestResult>> {
  if (!isRefName(`${HEADS}${branch}`)) return { code: "INVALID_REQUEST" };
  const of = ctx.workspace.objectFormat;
  const first = await readWave([readOut(ctx, pushRecordArgs(branch), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM), readOut(ctx, configListArgs(), TRUST_INPUT_BYTES), remoteList(ctx)]);
  if (isStop(first)) return first;
  const [recordOut, configOut, remotes] = first;
  if ("limited" in recordOut || "limited" in configOut) return { code: "OUTPUT_LIMIT" };
  if (!("value" in recordOut)) return recordOut;
  if (!("value" in configOut)) return configOut;
  if ("refused" in remotes) return { code: remotes.refused, ...(remotes.reason === undefined ? {} : { reason: remotes.reason }) };
  if (!("value" in remotes)) return remotes;
  // The decoder replaces invalid UTF-8, so such a name is not the name of the branch.
  if (!isUtf8(recordOut.value)) return { code: "MALFORMED_GIT_OUTPUT" };
  const record = parsePushRecord(recordOut.value, branch, of);
  const entries = parseConfigListing(configOut.value, false, ctx.workspace.repositoryId);
  if (record === null || entries === null) return { code: "MALFORMED_GIT_OUTPUT" };
  if (record === "absent") return { code: "UNKNOWN_TARGET" };

  // Feature 003 plan.md D4: the destination that Push uses. A panel prefill is a proposal, and the read of its tracking ref below decides.
  const decision = decidePushDestination(record, remotes.value, entries);
  const destination = decision.kind === "destination" ? decision.destination : decision.kind === "panel" ? decision.prefill : null;
  const remote = destination?.remote ?? record.pushRemote;
  // `branch.<name>.pushRemote` can hold a URL with a password. No URL passes the ref name rule, because it refuses `:`.
  const isName = isRefName(`refs/remotes/${remote}/HEAD`);
  const refused = (code: PullRequestRefusal["code"], extra: Pick<PullRequestRefusal, "host" | "ref"> = {}): Fact<ReviewPullRequestResult> => ({
    value: { code, ...(isName ? { remote } : {}), ...extra },
  });
  // A push remote outside the `git remote` list, such as a URL, has no tracking ref.
  if (destination === null) return refused(record.pushRemote === "" || remotes.value.includes(record.pushRemote) ? "NO_PUSH_TARGET" : "NOT_PUSHED");
  if (!destination.ref.startsWith(HEADS)) return refused("NOT_A_BRANCH", { ref: destination.ref });
  const name = destination.ref.slice(HEADS.length);
  // Git gives no `%(push)` for a triangular `simple` push, so the fetch refspecs give the tracking ref.
  const tracking = trackingOf(entries, remote, destination.ref);
  if (tracking === null) return refused("NOT_PUSHED");
  // A tracking ref that another remote or another branch also maps to does not prove the push.
  if (remoteBranchOf(tracking, remote, entries, of) !== name) return refused("NO_PUSH_TARGET");
  if (!isName) return refused("NO_REMOTE_HEAD");

  const symref = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  // `for-each-ref` lists no symbolic ref with an absent target, so the read of `HEAD` finds a default branch that a prune removed.
  const second = await readWave([refTarget(ctx, tracking), refTarget(ctx, `refs/remotes/${remote}/HEAD`), stepOf(ctx, remoteHeadArgs(remote), symref), readOut(ctx, pushUrlArgs(remote), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM)]);
  if (isStop(second)) return second;
  const [tracked, defaultBranch, head, urlsOut] = second;

  if ("refused" in tracked) return tracked.refused === "UNKNOWN_TARGET" ? refused("NOT_PUSHED") : { code: tracked.refused };
  if (!("value" in tracked)) return tracked;

  if (!("exit" in head)) return head;
  // builtin/symbolic-ref.c `check_symref`: `-q` exits 1 for an absent or a non-symbolic ref.
  if (head.exit.exitCode === 1) return refused("NO_REMOTE_HEAD");
  if (head.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const target = symref.limited ? null : parseSymref(symref.take());
  if (target === null) return { code: "MALFORMED_GIT_OUTPUT" };
  if ("refused" in defaultBranch) return defaultBranch.refused === "UNKNOWN_TARGET" ? refused("NO_REMOTE_HEAD") : { code: defaultBranch.refused };
  if (!("value" in defaultBranch)) return defaultBranch;
  const baseRef = Buffer.from(target, "latin1");
  if (!isUtf8(baseRef)) return { code: "MALFORMED_GIT_OUTPUT" };
  const base = remoteBranchOf(baseRef.toString("utf8"), remote, entries, of);
  if (base === null) return refused("NO_REMOTE_HEAD");
  if (base === name) return refused("SAME_BRANCH");

  if ("limited" in urlsOut) return { code: "OUTPUT_LIMIT" };
  if (!("value" in urlsOut)) return urlsOut;
  // `get-url` ends each URL with a line feed, so a line feed in a URL gives a wrong first URL and a wrong count.
  if (entries.some((e) => (e.key === `remote.${remote}.url` || e.key === `remote.${remote}.pushurl`) && e.value?.includes("\n"))) return refused("UNKNOWN_URL_FORM");
  const urls = parseNames(urlsOut.value);
  if (urls === null || urls.length === 0) return { code: "MALFORMED_GIT_OUTPUT" };
  const repository = githubRepository(urls[0]!, ctx.workspace.wsl === undefined && isWindows ? PATH_RULES.windows : PATH_RULES.posix);
  if ("code" in repository) return refused(repository.code, repository.host === undefined ? {} : { host: repository.host });
  return { value: { url: pullRequestUrl(repository, base, name), remote, pushUrlCount: urls.length } };
}
