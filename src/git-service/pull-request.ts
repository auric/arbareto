// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 plan.md D6, contract Δ5, research.md R5, and spec FR-025 to FR-028: the GitHub page URL of one pushed branch.
// No read contacts a remote. No push URL and no user information leaves this module.

import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, TRUST_INPUT_BYTES } from "../contracts/limits";
import { isWindows, PATH_RULES } from "../contracts/native-path";
import type { PullRequestRefusal, ReviewPullRequestResult } from "../contracts/pull-request";
import { isRefName, type ObjectFormat } from "./commands";
import { createCollector } from "./git-runner";
import { isStop, stepOf, type Fact, type ObserveContext } from "./hunk-publish";
import { refTarget } from "./ref-facts";
import { configListArgs, parseNames } from "./remotes";
import { pushRecordArgs, pushUrlArgs, remoteHeadArgs } from "./sync-commands";
import { parsePushRecord, parseSymref, type PushRecord } from "./sync-parsers";
import { readOut, readWave } from "./sync-review";
import { parseConfigListing, type ConfigEntry } from "./trust";
import { localNameOf, urlHost } from "./workbench-parsers";

const HEADS = "refs/heads/";
const GITHUB = "github.com";

type UrlRules = Parameters<typeof urlHost>[1];

// Research.md R5: the owner and the repository of a push URL. A refusal names only the host.
export function githubRepository(url: string, rules: UrlRules): { owner: string; repository: string } | Pick<PullRequestRefusal, "code" | "host"> {
  const unknownForm = { code: "UNKNOWN_URL_FORM" } as const;
  const found = urlHost(url, rules);
  if (found === null || "local" in found || found.host === "") return unknownForm;
  // The scheme pattern of `urlHost`: `user:password@host://path` is the scp form.
  const hasScheme = /^[A-Za-z0-9][A-Za-z0-9+.-]*:\/\//.test(url);
  if (found.host !== GITHUB) {
    // Git ends the authority at the first `/`. An `@` after it can end a password with a `/`, and then the host is a user name.
    const rest = hasScheme ? url.replace(/^[^/?#]*:\/\/[^/?#]*/, "") : url.slice(url.indexOf(":") + 1);
    return rest.includes("@") ? unknownForm : { code: "UNKNOWN_HOST", host: found.host };
  }
  const path = (hasScheme ? (/^https:\/\/(?:[^/?#]*@)?[^/?#@:]+(?::443)?\/([^?#]*)$/.exec(url) ?? /^ssh:\/\/(?:[^/?#]*@)?[^/?#@:]+(?::\d+)?\/(.*)$/.exec(url)) : /^[^:]*:(.*)$/.exec(url))?.[1];
  const parts = path?.replace(/\/$/, "").split("/");
  if (parts?.length !== 2) return unknownForm;
  let [owner, repository] = parts as [string, string];
  if (hasScheme) {
    // The path of the two URL forms is percent-encoded. The scp form is not (connect.c `parse_connect_url`).
    try {
      [owner, repository] = [decodeURIComponent(owner), decodeURIComponent(repository)];
    } catch {
      return unknownForm;
    }
  }
  repository = repository.replace(/\.git$/, "");
  return [owner, repository].some((part) => ["", ".", ".."].includes(part)) ? unknownForm : { owner, repository };
}

// RFC 3986 section 2.3: only unreserved characters stay. `encodeURIComponent` also keeps `!'()*`.
const encodePart = (part: string): string => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encodeBranch = (branch: string): string => branch.split("/").map(encodePart).join("/");

// Contract Δ5.
export const pullRequestUrl = (r: { owner: string; repository: string }, base: string, branch: string): string =>
  `https://${GITHUB}/${encodePart(r.owner)}/${encodePart(r.repository)}/compare/${encodeBranch(base)}...${encodeBranch(branch)}?quick_pull=1`;

// The remote ref that `%(push)` tracks. `%(push:remoteref)` is empty without a matching `remote.<name>.push` refspec (remote.c `remote_ref_for_branch`).
// Then the fetch refspecs of the push remote give it. Null: they do not name exactly one branch, such as for a tracking ref of another remote.
function pushedRef(r: PushRecord, entries: readonly ConfigEntry[], objectFormat: ObjectFormat): string | null {
  if (r.pushRemoteRef !== "") return r.pushRemoteRef;
  // `push.default` `upstream` pushes to `branch.<name>.merge`, which can be outside `refs/heads/`.
  if (r.push === r.upstream && r.pushRemote === r.upstreamRemote && !r.upstreamRemoteRef.startsWith(HEADS)) return r.upstreamRemoteRef;
  const name = localNameOf(r.push, entries.filter((e) => e.key === `remote.${r.pushRemote}.fetch`), objectFormat);
  return name === null ? null : `${HEADS}${name}`;
}

export async function reviewPullRequest(ctx: ObserveContext, branch: string): Promise<Fact<ReviewPullRequestResult>> {
  if (!isRefName(`${HEADS}${branch}`)) return { code: "INVALID_REQUEST" };
  const of = ctx.workspace.objectFormat;
  const first = await readWave([readOut(ctx, pushRecordArgs(branch), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM), readOut(ctx, configListArgs(), TRUST_INPUT_BYTES)]);
  if (isStop(first)) return first;
  const [recordOut, configOut] = first;
  if ("limited" in recordOut || "limited" in configOut) return { code: "OUTPUT_LIMIT" };
  if (!("value" in recordOut)) return recordOut;
  if (!("value" in configOut)) return configOut;
  const record = parsePushRecord(recordOut.value, branch, of);
  const entries = parseConfigListing(configOut.value, false);
  if (record === null || entries === null) return { code: "MALFORMED_GIT_OUTPUT" };
  if (record === "absent") return { code: "UNKNOWN_TARGET" };

  if (record.pushRemote === "") return { value: { code: "NO_PUSH_TARGET" } };
  // `branch.<name>.pushRemote` can hold a URL with a password. No URL passes the ref name rule, because it refuses `:`.
  const isName = isRefName(`refs/remotes/${record.pushRemote}/HEAD`);
  const refused = (code: PullRequestRefusal["code"], extra: Pick<PullRequestRefusal, "host" | "ref"> = {}): Fact<ReviewPullRequestResult> => ({
    value: { code, ...(isName ? { remote: record.pushRemote } : {}), ...extra },
  });
  if (record.pushRemoteRef !== "" && !record.pushRemoteRef.startsWith(HEADS)) return refused("NOT_A_BRANCH", { ref: record.pushRemoteRef });
  if (record.push === "") return refused("NOT_PUSHED");
  const pushed = pushedRef(record, entries, of);
  if (pushed === null) return refused("NO_PUSH_TARGET");
  if (!pushed.startsWith(HEADS)) return refused("NOT_A_BRANCH", { ref: pushed });
  if (!isName) return refused("NO_REMOTE_HEAD");

  const symref = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const second = await readWave([refTarget(ctx, record.push), stepOf(ctx, remoteHeadArgs(record.pushRemote), symref), readOut(ctx, pushUrlArgs(record.pushRemote), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM)]);
  if (isStop(second)) return second;
  const [tracked, head, urlsOut] = second;

  if ("refused" in tracked) return tracked.refused === "UNKNOWN_TARGET" ? refused("NOT_PUSHED") : { code: tracked.refused };
  if (!("value" in tracked)) return tracked;

  if (!("exit" in head)) return head;
  // builtin/symbolic-ref.c `check_symref`: `-q` exits 1 for an absent or a non-symbolic ref.
  if (head.exit.exitCode === 1) return refused("NO_REMOTE_HEAD");
  if (head.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const target = symref.limited ? null : parseSymref(symref.take());
  if (target === null) return { code: "MALFORMED_GIT_OUTPUT" };
  const baseRef = Buffer.from(target, "latin1").toString("utf8");
  const prefix = `refs/remotes/${record.pushRemote}/`;
  if (!baseRef.startsWith(prefix)) return refused("NO_REMOTE_HEAD");
  const [base, name] = [baseRef.slice(prefix.length), pushed.slice(HEADS.length)];
  // The decoder replaces invalid UTF-8, so such a name is not the name of the branch.
  if (`${base}${name}`.includes("\uFFFD")) return { code: "MALFORMED_GIT_OUTPUT" };
  if (base === name) return refused("SAME_BRANCH");

  if ("limited" in urlsOut) return { code: "OUTPUT_LIMIT" };
  if (!("value" in urlsOut)) return urlsOut;
  const urls = parseNames(urlsOut.value);
  if (urls === null || urls.length === 0) return { code: "MALFORMED_GIT_OUTPUT" };
  const repository = githubRepository(urls[0]!, ctx.workspace.wsl === undefined && isWindows ? PATH_RULES.windows : PATH_RULES.posix);
  if ("code" in repository) return refused(repository.code, repository.host === undefined ? {} : { host: repository.host });
  return { value: { url: pullRequestUrl(repository, base, name), remote: record.pushRemote, pushUrlCount: urls.length } };
}
