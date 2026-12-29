// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { authorValue, validAuthor, type CommitOptions } from "../contracts/commit-options";
import { EARLIER_MESSAGES_COMMITS } from "../contracts/limits";
import type { DiffView } from "../contracts/diff-view";
import { diffViewArgs } from "./diff-view";

export { WORD_DIFF_REGEX } from "./diff-view";

// Contract §7 "Missing objects": every app Git command starts with this option. Only the `gitProbe` arrays of `git-installation.ts` omit it.
const NO_LAZY_FETCH = "--no-lazy-fetch";
// sequencer.c `sequencer_make_script` writes the commit titles into the todo list in this format and this encoding, and Git runs each `exec` line of that file.
// A format with a line feed, or an encoding that makes one from another character, adds such a line (001 research R16). An empty format is the default `%s`.
export const TODO_CONFIG = ["-c", "rebase.instructionFormat=", "-c", "i18n.logOutputEncoding=UTF-8"] as const;
// Contract §7 "Missing objects" and T067: the global options of every read.
const READ_OPTIONS = [NO_LAZY_FETCH, "--no-optional-locks", "--literal-pathspecs"] as const;

const read = (...args: string[]): string[] => [...READ_OPTIONS, ...args];

// A read of this module or of `workbench-commands.ts`, run in another worktree. Both start with READ_OPTIONS.
export function inWorktree(path: string, args: readonly string[]): string[] {
  if (path === "" || path.includes("\0")) throw new TypeError("argument refused");
  return [...READ_OPTIONS, "-C", path, ...args.slice(READ_OPTIONS.length)];
}

// Data-model §2 `objectFormat`: the values of `rev-parse --show-object-format`.
export type ObjectFormat = "sha1" | "sha256";

// The object ID hex of each format, for parsers that match an ID inside a longer line.
export const OID_HEX: Readonly<Record<ObjectFormat, string>> = { sha1: "[0-9a-f]{40}", sha256: "[0-9a-f]{64}" };
const OID_PATTERNS: Record<ObjectFormat, RegExp> = {
  sha1: new RegExp(`^${OID_HEX.sha1}$`),
  sha256: new RegExp(`^${OID_HEX.sha256}$`),
};

export function isObjectId(value: string, objectFormat: ObjectFormat): boolean {
  const pattern = Object.hasOwn(OID_PATTERNS, objectFormat) ? OID_PATTERNS[objectFormat] : undefined;
  return pattern !== undefined && pattern.test(value);
}

// The empty tree of each object format (Git hash.c `empty_tree_oid`). Git knows it without an object file.
export const EMPTY_TREE: Readonly<Record<ObjectFormat, string>> = { sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904", sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321" };

// Research R2 and the T280 record in research R5: the 28 known hook events of githooks(5), in hook-list.h order. The probes and `trust.ts` share this list.
export const HOOK_EVENTS: readonly string[] = Object.freeze([
  "applypatch-msg", "pre-applypatch", "post-applypatch", "pre-commit", "pre-merge-commit", "prepare-commit-msg", "commit-msg", "post-commit",
  "pre-rebase", "post-checkout", "post-merge", "pre-push", "pre-receive", "update", "proc-receive", "post-receive", "post-update",
  "reference-transaction", "push-to-checkout", "pre-auto-gc", "post-rewrite", "sendemail-validate", "fsmonitor-watchman",
  "p4-changelist", "p4-prepare-changelist", "p4-post-changelist", "p4-pre-submit", "post-index-change",
]);

// Contract §6 `repositoryDiscovery` and T082: separate profiles in T082 order. The T283 record in research R2 refuses the full combined `rev-parse` form; `discoveryLayoutArgs` holds its two-call form.
// No profile loads the index: `--shared-index-path` and `ls-files` can run `core.fsmonitor` before trust approval (research R2).
// Research R2 "Repository identity": request absolute paths where Git supports `--path-format`.
const DISCOVERY_PROFILES: readonly (readonly string[])[] = [
  [NO_LAZY_FETCH, "rev-parse", "--is-bare-repository", "--is-inside-git-dir"],
  [NO_LAZY_FETCH, "rev-parse", "--show-toplevel"],
  [NO_LAZY_FETCH, "rev-parse", "--absolute-git-dir"],
  [NO_LAZY_FETCH, "rev-parse", "--path-format=absolute", "--git-common-dir"],
  [NO_LAZY_FETCH, "rev-parse", "--path-format=absolute", "--git-path", "index"],
  [NO_LAZY_FETCH, "rev-parse", "--show-object-format"],
  [NO_LAZY_FETCH, "rev-parse", "--show-ref-format"],
  [NO_LAZY_FETCH, "symbolic-ref", "-q", "HEAD"],
  [NO_LAZY_FETCH, "show-ref", "--head", "--verify", "HEAD"],
];

export function discoveryProfiles(): string[][] {
  return DISCOVERY_PROFILES.map((profile) => [...profile]);
}

export function configListArgs(): string[] {
  return read("config", "list", "--show-scope", "--show-origin", "-z");
}

export function hooksPathArgs(): string[] {
  return read("rev-parse", "--git-path", "hooks");
}

// Contract §6 "Registration bootstrap": the first discovery query, as a registered read with the read options.
export function recheckArgs(): string[] {
  return read("rev-parse", "--is-bare-repository", "--is-inside-git-dir");
}

// Contract §7 "Configuration file paths": git-var(1) in the `gitProbe` context, once per admitted installation.
export function configSystemPathArgs(): string[] {
  return [NO_LAZY_FETCH, "var", "GIT_CONFIG_SYSTEM"];
}

export function configGlobalPathArgs(): string[] {
  return [NO_LAZY_FETCH, "var", "GIT_CONFIG_GLOBAL"];
}

// Contract §7 "Home folder": the empty file holds no key, so the default answers.
export function homeFolderArgs(): string[] {
  return read("config", "-z", "--file", "/dev/null", "--type=path", "--default", "~/", "--get", "arbareto.home");
}

// Research R2 "Machine-readable reads". `--ignore-submodules=dirty` starts no status child in a submodule (research R5).
export function statusArgs(): string[] {
  return read("status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--find-renames", "--ignore-submodules=dirty");
}

// Feature 013 plan.md D8: `statusArgs` without rename detection. Git v2.55.0 `cmd_status` (builtin/commit.c): `--find-renames` wins over `--no-renames`.
export function statusNoRenamesArgs(): string[] {
  return read("status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--no-renames", "--ignore-submodules=dirty");
}

// Contract §8 "Watcher hints": git-check-ignore(1) reads the paths on stdin and loads the index. It refuses `--literal-pathspecs` with exit 128
// (builtin/check-ignore.c `parse_pathspec` allows no magic except `top`; feature 004 research R21 F1).
export function hintIgnoreArgs(): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "check-ignore", "-z", "--stdin"];
}

// Contract §8 "Watcher hints": the index entries that match a hinted path without letter case (git(1) `--icase-pathspecs`).
// Git refuses `--literal-pathspecs` beside any other global pathspec option (pathspec.c `get_global_magic`), so each path takes `:(literal)`.
export function hintCaseArgs(paths: readonly string[]): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "--icase-pathspecs", "ls-files", "-z", "--cached", "--", ...paths.map(literalPathspec)];
}

export function indexListArgs(): string[] {
  return read("ls-files", "-z", "--stage");
}

// git-ls-files(1) `-v`: the `-t` tags, lowercase for assume-unchanged entries, `S` for skip-worktree entries.
export function indexFlagArgs(): string[] {
  return read("ls-files", "-z", "-v");
}

// git-ls-files(1) OUTPUT: `--stage` with `-v` prints `<tag> <mode> <object> <stage> TAB <file>` for each entry.
export function indexEntryArgs(): string[] {
  return read("ls-files", "-z", "--stage", "-v");
}

// git-symbolic-ref(1) `-q`: a detached HEAD gives a nonzero status and no message.
export function headTargetArgs(): string[] {
  return read("symbolic-ref", "-q", "HEAD");
}

// Contract §7 "Held history steps": the HEAD capture of `openHistory` with `headTargetArgs`. git-rev-parse(1) `--verify -q`: on success, Git prints the full object ID.
export function headOidArgs(): string[] {
  return read("rev-parse", "--verify", "-q", "HEAD");
}

// The unborn check of the HEAD capture. git-show-ref(1) `--exists`: status 0 when the reference exists, 2 when it is missing, and 1 for another lookup error.
export function headRefExistsArgs(name: string): string[] {
  if (!isRefName(name)) throw new TypeError("ref name refused");
  return read("show-ref", "--exists", name);
}

// Git `wt-status.c` `wt_status_get_state`: the files and folders that mark an unfinished operation.
// `rebase-apply/applying` marks `git am`. Git keeps `MERGE_HEAD` as a file in every ref format (refs.c `is_special_ref`).
export const OPERATION_MARKERS = ["MERGE_HEAD", "rebase-apply", "rebase-apply/applying", "rebase-merge", "CHERRY_PICK_HEAD", "REVERT_HEAD", "sequencer"] as const;
export type OperationMarker = (typeof OPERATION_MARKERS)[number];

// Feature 024 plan.md D2: the bisect files of the current worktree. Only `BISECT_START` and `BISECT_LOG` decide the fact (research.md R2).
export const BISECT_MARKERS = ["BISECT_START", "BISECT_LOG", "BISECT_NAMES", "BISECT_TERMS", "BISECT_FIRST_PARENT", "BISECT_RESET_WHEN_FOUND", "BISECT_ANCESTORS_OK"] as const;
export type BisectMarker = (typeof BISECT_MARKERS)[number];
// The names of `markerPathArgs`, in output order.
export const MARKER_NAMES = [...OPERATION_MARKERS, ...BISECT_MARKERS] as const;

// Research R2 "Repository identity": Git resolves each marker path. Git prints one absolute path for each name, in order.
export function markerPathArgs(): string[] {
  return read("rev-parse", "--path-format=absolute", ...MARKER_NAMES.flatMap((name) => ["--git-path", name]));
}

// ---- Feature 024 bisect reads and steps (contract Δ2, Δ3) ----

// Research.md R6: the bisect refs of the current worktree.
export function bisectRefsArgs(): string[] {
  return read("for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)", "refs/bisect/");
}

// Research.md R4: git-bisect(1) "terms" prints one term and LF.
export function bisectTermArgs(which: "good" | "bad"): string[] {
  return read("bisect", "terms", which === "good" ? "--term-good" : "--term-bad");
}

// Research.md R4: git-show-ref(1) `--exists` exits 0 for an existing ref and 2 for a missing ref.
export function bisectHeadExistsArgs(): string[] {
  return read("show-ref", "--exists", "BISECT_HEAD");
}

// Research.md R5: stdin holds `<bad>` and `^<good>` lines. Without `count`, Git lists the range R.
export function bisectRangeArgs(count: boolean): string[] {
  return read("rev-list", ...(count ? ["--count"] : []), "--stdin");
}

// Research.md R3: git-merge-base(1) `--all A B C` takes the bad commit first. It takes no `--stdin`.
export function bisectMergeBaseArgs(bad: string, good: readonly string[], objectFormat: ObjectFormat): string[] {
  for (const oid of [bad, ...good]) if (!isObjectId(oid, objectFormat)) throw new TypeError("object ID refused");
  return read("merge-base", "--all", bad, ...good);
}

// Decision 2026-12-11: the subject of the first bad commit, as `submoduleLogArgs` reads it. `-z` ends the record with NUL.
export function bisectSubjectArgs(oid: string, objectFormat: ObjectFormat): string[] {
  return read("log", "-z", "--no-show-signature", "--no-color", "--encoding=UTF-8", "--format=%H%x00%s", "--max-count=1", treeItem(oid, objectFormat));
}

// Data-model §4 steps. Each commit is a full object ID (spec FR-009).
export type BisectStep = { kind: "start" } | { kind: "mark"; mark: "bad" | "good" | "skip"; commit: string } | { kind: "next" } | { kind: "reset"; stay: boolean };
export function bisectStepArgs(step: BisectStep, objectFormat: ObjectFormat): string[] {
  switch (step.kind) {
    case "start":
      return [NO_LAZY_FETCH, "bisect", "start"];
    case "mark":
      if (!["bad", "good", "skip"].includes(step.mark) || !isObjectId(step.commit, objectFormat)) throw new TypeError("bisect mark refused");
      return [NO_LAZY_FETCH, "bisect", step.mark, step.commit];
    case "next":
      return [NO_LAZY_FETCH, "bisect", "next"];
    case "reset":
      return [NO_LAZY_FETCH, "bisect", "reset", ...(step.stay ? ["HEAD"] : [])];
  }
}

// Contract §8 "Change check" (T088 decision E7): Git resolves the file of a `files` ref, also for a per-worktree ref. Git prints one absolute path.
export function refPathArgs(name: string): string[] {
  if (!isRefName(name)) throw new TypeError("ref name refused");
  return read("rev-parse", "--path-format=absolute", "--git-path", name);
}

// The `reftable` format keeps these pseudorefs in the ref store, not as files.
// git-show-ref(1) `--exists`: status 0 when the reference exists, 2 when it is missing, and 1 for another lookup error.
export function pseudorefExistsArgs(name: "CHERRY_PICK_HEAD" | "REVERT_HEAD"): string[] {
  if (name !== "CHERRY_PICK_HEAD" && name !== "REVERT_HEAD") throw new TypeError("pseudoref refused");
  return read("show-ref", "--exists", name);
}

// Contract §6 `repositoryDiscovery`: the git-check-ref-format(1) rules without options, under `refs/`. The shell `is_ref_name` applies the same rules.
const REF_NAME_REFUSED_CHARACTERS = /[\x00-\x20\x7f~^:?*[\\]/;

export function isRefName(name: string): boolean {
  return typeof name === "string" && name.startsWith("refs/") && isOneLevelRefName(name);
}

export const isTagRef = (name: string): boolean => isRefName(name) && name.startsWith("refs/tags/");

// git-check-ref-format(1) `--allow-onelevel`: the same rules, without the `refs/` prefix. Git refuses the name `@`. The service also refuses a leading `-`.
export function isOneLevelRefName(name: string): boolean {
  return (
    typeof name === "string" &&
    name.isWellFormed() &&
    name !== "@" &&
    !name.startsWith("-") &&
    !name.endsWith("/") &&
    !name.endsWith(".") &&
    !name.includes("..") &&
    !name.includes("@{") &&
    !REF_NAME_REFUSED_CHARACTERS.test(name) &&
    name.split("/").every((component) => component.length > 0 && !component.startsWith(".") && !component.endsWith(".lock"))
  );
}

// Contract §6 `repositoryDiscovery`: the shell admits exactly this form with one ref name.
// git-show-ref(1) `--exists`: status 0 when the reference exists, 2 when it is missing, and 1 for another lookup error.
export function refExistsArgs(name: string): string[] {
  if (!isRefName(name)) throw new TypeError("ref name refused");
  return [NO_LAZY_FETCH, "show-ref", "--exists", name];
}

// Research R2: uppercase `-Z` frames input and output with NUL.
// `buffered`: git-cat-file(1) `--buffer`. Git then gives no output until a `flush` command.
export function batchCommandArgs(buffered = false): string[] {
  return read("cat-file", "--batch-command", "-Z", ...(buffered ? ["--buffer"] : []));
}

// Contract §7 "Missing objects": object IDs go only on stdin. Git prints `<oid> missing` for an absent object.
export function objectCheckArgs(): string[] {
  return read("cat-file", "--batch-check");
}

// Contract §3 "References result": the eight-field record format.
const REFS_FORMAT = "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)%00%(symref)%00%(upstream)%00%(HEAD)";

// Contract §3 "References result": the one fixed array. It names no pathspec, so it carries no `--literal-pathspecs`.
export function refsArgs(): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "for-each-ref", REFS_FORMAT, "refs/heads", "refs/remotes", "refs/tags", "refs/stash"];
}

// Feature 002 contract Δ3 `openHistory` capture: the `refsArgs` array with `refs/replace`. A `refs/replace/` record enters only the topology fingerprint.
// Feature 024 contract Δ4: the capture also lists `refs/bisect/` of the current worktree, for labels only.
export function historyRefsArgs(): string[] {
  return [...refsArgs(), "refs/bisect/", "refs/replace"];
}

// Feature 002 contract Δ3 `loadHistory`: the replace records of the topology fingerprint, with the same record format.
export function replaceRefsArgs(): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "for-each-ref", REFS_FORMAT, "refs/replace"];
}

// Feature 002 contract Δ3 `openHistory` capture step 3: Git prints one path per line, relative to the worktree root.
export function topologyPathArgs(): string[] {
  return read("rev-parse", "--git-path", "shallow", "--git-path", "info/grafts");
}

// Feature 002 contract Δ3 `loadHistory`: every load step runs this array, with the start points on stdin. It names no pathspec.
// Feature 019 contract Δ1: a first-parent view adds `--first-parent` after `--date-order`.
export function historyLoadArgs(firstParent = false): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "rev-list", "--parents", "--date-order", ...(firstParent ? ["--first-parent"] : []), "--stdin"];
}

// Feature 002 contract Δ3 `searchHistory` and research.md R4: literal, case-folding matching of the UTF-8 message, with the start points on stdin.
// An argv item cannot hold NUL, and an empty pattern matches every message.
function searchArgs(patterns: readonly string[]): string[] {
  const greps = patterns.map((text) => {
    if (typeof text !== "string" || text.length === 0 || text.includes("\0")) throw new TypeError("filter text refused");
    return `--grep=${text}`;
  });
  return read("-c", "i18n.logOutputEncoding=UTF-8", "rev-list", "--date-order", "--fixed-strings", "--regexp-ignore-case", ...greps, "--stdin");
}

// Feature 014 contract Δ3 `searchHistory`: the grep items come only with text, and `-- <p>…` only with paths.
// A path search never runs `--follow`, `--parents`, `--full-history`, or `--simplify-merges` (research.md R2).
// Feature 019 contract Δ2: the author, committer, and date items, and `--first-parent`, in the contract item order.
export type SearchFields = { author?: string; committer?: string; since?: number; until?: number };
export function historySearchArgs(text: string | null, paths: readonly string[] | null = null, fields: SearchFields = {}, firstParent = false): string[] {
  const { author, committer, since, until } = fields;
  const pattern = (option: string, value: string | null | undefined) => {
    if (value === null || value === undefined) return [];
    if (typeof value !== "string" || value.length === 0 || value.includes("\0")) throw new TypeError("filter text refused");
    return [`${option}=${value}`];
  };
  // Research.md R4: only an integer in the `@<seconds> +0000` form reaches Git, never user text.
  const date = (option: string, value: number | undefined) => {
    if (value === undefined) return [];
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("date refused");
    return [`${option}=@${value} +0000`];
  };
  const matching = text !== null || author !== undefined || committer !== undefined;
  const args = [
    ...READ_OPTIONS,
    ...(matching ? ["-c", "i18n.logOutputEncoding=UTF-8"] : []),
    "rev-list",
    "--date-order",
    ...(firstParent ? ["--first-parent"] : []),
    ...(matching ? ["--fixed-strings", "--regexp-ignore-case"] : []),
    ...pattern("--grep", text),
    ...pattern("--author", author),
    ...pattern("--committer", committer),
    ...date("--since-as-filter", since),
    ...date("--until", until),
    "--stdin",
  ];
  return paths === null ? args : [...args, "--", ...pathItems(paths)];
}

// Feature 019 contract Δ3 `resolveRevision`. It names no pathspec, so it carries no `--literal-pathspecs`.
// `--end-of-options` makes a text that starts with "-" a revision (research.md R1).
// Step 1 takes the user text unchanged, because Git reads all text after `:/` as the pattern. Step 2 peels the exact step 1 ID.
export function resolveRevisionArgs(text: string): string[] {
  if (typeof text !== "string" || text.length === 0 || text.includes("\0")) throw new TypeError("revision text refused");
  return [NO_LAZY_FETCH, "--no-optional-locks", "rev-parse", "--verify", "-q", "--end-of-options", text];
}

export function peelCommitArgs(oid: string): string[] {
  return resolveRevisionArgs(`${oid}^{commit}`);
}

// Feature 002 contract Δ3 "Matching probe": a new bare repository in `dir`, outside every repository. `--template=` copies no template file (research.md R4).
export function probeInitArgs(dir: string): string[] {
  return [NO_LAZY_FETCH, "init", "--bare", "-q", "--template=", "--object-format=sha1", pathItem(dir)];
}

export function probeImportArgs(dir: string): string[] {
  return [NO_LAZY_FETCH, `--git-dir=${pathItem(dir)}`, "fast-import", "--quiet"];
}

// One probe run: the search array with one `--grep` per pattern. An explicit `--git-dir` gets no ownership refusal (research.md R4).
export function probeSearchArgs(dir: string, patterns: readonly string[]): string[] {
  return [NO_LAZY_FETCH, `--git-dir=${pathItem(dir)}`, ...searchArgs(patterns).slice(1)];
}

// Feature 019 plan.md D6 and contract Δ4: one header or date probe run, the search array of `fields` in the probe repository.
export function probeFieldArgs(dir: string, text: string | null, fields: SearchFields): string[] {
  return [NO_LAZY_FETCH, `--git-dir=${pathItem(dir)}`, ...historySearchArgs(text, null, fields).slice(1)];
}

// Contract Δ3 "Matching probe" in WSL: the `matchingProbe` script arguments `[dir, tip, n, ...run1, ...run2]`. Each run holds `n` items.
function scriptArgs(dir: string, tip: string, runs: string[][]): string[] {
  const count = runs[0]?.length;
  if (count === undefined || runs.some((run) => run.length !== count)) throw new TypeError("probe runs refused");
  return [pathItem(dir), treeItem(tip, "sha1"), String(count), ...runs.flat()];
}

export function probeScriptArgs(dir: string, tip: string, greps: readonly (readonly string[])[]): string[] {
  return scriptArgs(dir, tip, greps.map(searchArgs));
}

// Feature 019 contract Δ2 and Δ4 "WSL": the same script with one field array per run.
export function probeFieldScriptArgs(dir: string, tip: string, runs: readonly (SearchFields & { text?: string })[]): string[] {
  return scriptArgs(dir, tip, runs.map((run) => historySearchArgs(run.text ?? null, null, run)));
}

// Feature 005 contract Δ3 `readSubmoduleWork` "WSL route": the `submoduleWork` script arguments `[dir, phase, bound, ...targets]`.
export function submoduleWorkArgs(dir: string, phase: "a" | "b", bound: number, targets: readonly string[]): string[] {
  if (!(Number.isSafeInteger(bound) && bound > 0)) throw new TypeError("bound refused");
  return [pathItem(dir), phase, String(bound), ...targets.map(pathItem)];
}

// A path is relative to the worktree root, where Git runs (research R3). An argv item cannot hold NUL, and an empty pathspec matches every path.
function pathItem(path: string): string {
  if (typeof path !== "string" || path.length === 0 || path.includes("\0")) throw new TypeError("path refused");
  return path;
}

function treeItem(oid: string, objectFormat: ObjectFormat): string {
  if (!isObjectId(oid, objectFormat)) throw new TypeError("object ID refused");
  return oid;
}

// Contract §7: status and diff reads pass `--ignore-submodules=dirty`. Research R3: the prefix and relative options override the diff UI keys.
const PATCH_OPTIONS = ["-p", "--no-textconv", "--no-ext-diff", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules=dirty"] as const;

// Feature 005 contract Δ3 `readCommitChanges`: the two-tree form, because `diff-tree <merge>` prints nothing (research.md R2).
// `-l1000` fixes the rename limit, so `diff.renameLimit` cannot change the listing (research.md R16 F2).
export function commitChangesArgs(base: string, oid: string, objectFormat: ObjectFormat): string[] {
  return read("diff-tree", "-r", "-z", "--raw", "-M", "-l1000", treeItem(base, objectFormat), treeItem(oid, objectFormat));
}

// Feature 005 contract Δ3 `readCommitFile`: `paths` is the path, or the new path and the old path of a rename.
// Feature 016 contract Δ2: the view arguments follow the patch options. The numstat forms take none.
export function commitPatchArgs(base: string, oid: string, objectFormat: ObjectFormat, paths: readonly string[], view: DiffView): string[] {
  return read("diff-tree", ...PATCH_OPTIONS, ...diffViewArgs(view), "-M", "-l1000", treeItem(base, objectFormat), treeItem(oid, objectFormat), "--", ...pathItems(paths));
}

export function commitNumstatArgs(base: string, oid: string, objectFormat: ObjectFormat, paths: readonly string[]): string[] {
  return read("diff-tree", ...NUMSTAT_OPTIONS, "-M", "-l1000", treeItem(base, objectFormat), treeItem(oid, objectFormat), "--", ...pathItems(paths));
}

// Feature 016 contract Δ3 step 1: the commit against the working tree, on the repository index. A `read` run sets no GIT_INDEX_FILE.
export function workingChangesArgs(left: string, objectFormat: ObjectFormat): string[] {
  return read("diff-index", "-r", "-z", "--raw", "-M", "-l1000", "--ignore-submodules=dirty", treeItem(left, objectFormat), "--");
}

// Contract Δ3 step 2 (`renames` false) and the Δ4 file read (`renames` true).
export function workingNumstatArgs(left: string, objectFormat: ObjectFormat, paths: readonly string[], renames: boolean): string[] {
  return read("diff-index", ...NUMSTAT_OPTIONS, ...(renames ? ["-M", "-l1000"] : []), treeItem(left, objectFormat), "--", ...pathItems(paths));
}

// Contract Δ3 step 3 (no `view`) and the Δ4 file read (with `view`, which adds the rename options).
export function workingPatchArgs(left: string, objectFormat: ObjectFormat, paths: readonly string[], view?: DiffView): string[] {
  return read("diff-index", ...PATCH_OPTIONS, ...(view === undefined ? [] : [...diffViewArgs(view), "-M", "-l1000"]), treeItem(left, objectFormat), "--", ...pathItems(paths));
}

// Contract Δ3 "Branch": the object, its type, and the full name of each ref that `ref` matches. The caller keeps the exact name.
export function compareRefArgs(ref: string): string[] {
  if (!isRefName(ref)) throw new TypeError("ref name refused");
  return [NO_LAZY_FETCH, "--no-optional-locks", "for-each-ref", "--format=%(objectname)%00%(objecttype)%00%(refname)", "--", ref];
}

// Feature 005 contract Δ3 `readBlame` step 1: one record with the mode, the type, and the object ID.
// No `-l`: with `--no-lazy-fetch`, Git prints the size `BAD` for a missing blob and exits 0 (014 research.md R2 P4).
export function blameTreeArgs(oid: string, objectFormat: ObjectFormat, ...paths: string[]): string[] {
  return read("ls-tree", "-z", "--full-tree", treeItem(oid, objectFormat), "--", ...pathItems(paths));
}

// Step 2: the binary fact (spec FR-061). `git diff` of two trees loads no index (builtin/diff.c `builtin_diff_tree`).
export function blameNumstatArgs(emptyTree: string, oid: string, objectFormat: ObjectFormat, path: string): string[] {
  return read("diff", "--numstat", "-z", "--no-textconv", "--no-ext-diff", "--no-relative", "--no-renames", treeItem(emptyTree, objectFormat), treeItem(oid, objectFormat), "--", pathItem(path));
}

// Step 3: the blob bytes. It names no pathspec.
export function blobArgs(oid: string, objectFormat: ObjectFormat): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "cat-file", "blob", treeItem(oid, objectFormat)];
}

// Feature 014 contract Δ3 `readTree`: one folder in the default record form. No pathspec, and no `-l` (research.md R2 P4).
export function treeListArgs(oid: string, objectFormat: ObjectFormat): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "ls-tree", "-z", treeItem(oid, objectFormat)];
}

// Feature 014 contract Δ3 `readTreeFile` and `BlameTreeFile`: the blob size, with the object ID on stdin. It names no pathspec.
export function blobSizeArgs(): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "cat-file", "--batch-check"];
}

// Step 4: every `blame.ignoreRevsFile` value, as `git_config_pathname` expands it (builtin/config.c, builtin/blame.c). Exit 1 means no value.
export function ignoreRevsArgs(): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "config", "get", "--all", "--type=path", "-z", "blame.ignoreRevsFile"];
}

export interface BlameFlags {
  ignoreWhitespace: boolean;
  detectMoves: boolean;
  detectCopies: boolean;
}

// Steps 5 and 6. Blame turns textconv on by default (builtin/blame.c), so every form passes `--no-textconv`.
// `cleared`: the command-line `--ignore-revs-file=` clears every configured list for this one blame (git-blame(1)).
// The porcelain form sets the mark keys for this process only (git(1) `-c`).
export function blameArgs(oid: string, objectFormat: ObjectFormat, path: string, flags: BlameFlags, form: "incremental" | "cleared" | "porcelain"): string[] {
  const options = [...(flags.ignoreWhitespace ? ["-w"] : []), ...(flags.detectMoves ? ["-M"] : []), ...(flags.detectCopies ? ["-C"] : [])];
  const marks = form === "porcelain" ? ["-c", "blame.markIgnoredLines=true", "-c", "blame.markUnblamableLines=true"] : [];
  const mode = form === "porcelain" ? "--porcelain" : "--incremental";
  return read(...marks, "blame", mode, "--no-textconv", "--encoding=none", ...options, ...(form === "cleared" ? ["--ignore-revs-file="] : []), treeItem(oid, objectFormat), "--", pathItem(path));
}

// "Blame before this commit": Git's own zero-context hunks of two blobs. `--inter-hunk-context=0` keeps `diff.interHunkContext` out (research.md R12).
export function blobDiffArgs(oldBlob: string, newBlob: string, objectFormat: ObjectFormat): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "diff", "-U0", "--inter-hunk-context=0", "--no-textconv", "--no-ext-diff", "--no-color", treeItem(oldBlob, objectFormat), treeItem(newBlob, objectFormat)];
}

// Contract §4: the unstage hunks. The tree is the captured HEAD OID or the empty tree of `emptyTreeArgs`.
export function stagedPatchArgs(tree: string, objectFormat: ObjectFormat, path: string, view: DiffView): string[] {
  return read("diff-index", "--cached", ...PATCH_OPTIONS, ...diffViewArgs(view), treeItem(tree, objectFormat), "--", pathItem(path));
}

// T111: the complete staged scope of `reviewCommit`.
export function stagedNameStatusArgs(tree: string, objectFormat: ObjectFormat): string[] {
  return read("diff-index", "--cached", "-z", "--name-status", "--ignore-submodules=dirty", treeItem(tree, objectFormat));
}

// Contract §4: the stage hunks.
export function unstagedPatchArgs(path: string, view: DiffView): string[] {
  return read("diff-files", ...PATCH_OPTIONS, ...diffViewArgs(view), "--", pathItem(path));
}

// Contract §4 and research R3 "Untracked hunk content": the T092 form. `--no-relative` has no effect with `--no-index`, so the form omits it.
// The clean filter still runs, so `check-attr` refuses a `filter` attribute first.
export function untrackedPatchArgs(path: string, view: DiffView): string[] {
  return read("diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", ...diffViewArgs(view), "--", "/dev/null", pathItem(path));
}

// T103: the binary signal of each comparison scope. git-diff(1) `--numstat`: "For binary files, outputs two `-` instead of saying `0 0`."
const NUMSTAT_OPTIONS = ["--numstat", "-z", "--no-textconv", "--no-ext-diff", "--no-relative", "--ignore-submodules=dirty"] as const;

export function stagedNumstatArgs(tree: string, objectFormat: ObjectFormat, path: string): string[] {
  return read("diff-index", "--cached", ...NUMSTAT_OPTIONS, treeItem(tree, objectFormat), "--", pathItem(path));
}

export function unstagedNumstatArgs(path: string): string[] {
  return read("diff-files", ...NUMSTAT_OPTIONS, "--", pathItem(path));
}

// `--no-index` prints the record in its two-path form, with `/dev/null` as the preimage path.
export function untrackedNumstatArgs(path: string): string[] {
  return read("diff", "--no-index", "--numstat", "-z", "--no-ext-diff", "--no-textconv", "--no-color", "--", "/dev/null", pathItem(path));
}

// T103: the attributes of the support decision. Paths go only on stdin.
export function attributeArgs(): string[] {
  return read("check-attr", "-z", "--stdin", "filter", "diff", "text", "eol", "crlf", "working-tree-encoding", "ident");
}

// Contract §4: `mixed` on the index or working side refuses hunks. `i/none` does not mean a missing object.
// This array has no pathspec, so Git lists the whole index. The comparison names its keys with `lineEndingPathArgs` (T073).
export function lineEndingArgs(): string[] {
  return read("ls-files", "--eol", "-z");
}

// Feature 008 research.md R7: the attributes of `attributeArgs` in the index direction. Paths go only on stdin.
export function cachedAttributeArgs(): string[] {
  return read("check-attr", "--cached", "-z", "--stdin", "filter", "diff", "text", "eol", "crlf", "working-tree-encoding", "ident");
}

// Feature 008 contract Δ3: the index entries and the line endings of literal paths after `--`.
export function indexPathArgs(paths: readonly string[]): string[] {
  return read("ls-files", "--stage", "-z", "--", ...pathItems(paths));
}

export function lineEndingPathArgs(paths: readonly string[]): string[] {
  return read("ls-files", "--eol", "-z", "--", ...pathItems(paths));
}

// Feature 008 plan.md D5a step 2: Git writes the working-tree form of each stdin path to its own temporary file in the worktree root,
// and prints `<temp> TAB <path> NUL`. `--temp` takes no index lock, writes no index, and runs no hook (research.md R4, R10).
export function checkoutTempArgs(): string[] {
  return [NO_LAZY_FETCH, "checkout-index", "--temp", "--stdin", "-z"];
}

// The empty tree OID of the object format, with empty stdin. Without `-w`, Git writes no object.
export function emptyTreeArgs(): string[] {
  return read("hash-object", "-t", "tree", "--stdin");
}

// T104 mutation steps. Only the `mutation` policy and a `transactionId` set `GIT_INDEX_FILE` (contract §7), so no array names an index.
// The candidate `ls-files` read uses `indexEntryArgs`. Research R3 steps 7 and 8: `apply` names no patch file, so it reads the retained patch from stdin.
export function applyCachedArgs(): string[] {
  return [NO_LAZY_FETCH, "apply", "--cached"];
}

export function applyCachedReverseArgs(): string[] {
  return [NO_LAZY_FETCH, "apply", "--cached", "--reverse"];
}

// Contract §4: an absent candidate gets its first index from Git, never a zero-byte file.
export function readTreeEmptyArgs(): string[] {
  return [NO_LAZY_FETCH, "read-tree", "--empty"];
}

// Research R3 step 9: the computed entry bytes come on stdin. Without `-w`, Git writes no object.
export function entryHashArgs(): string[] {
  return [NO_LAZY_FETCH, "hash-object", "--no-filters", "--stdin"];
}

// T112: the identity check before the commit (git-var(1)).
export function authorIdentArgs(): string[] {
  return [NO_LAZY_FETCH, "var", "GIT_AUTHOR_IDENT"];
}

export function committerIdentArgs(): string[] {
  return [NO_LAZY_FETCH, "var", "GIT_COMMITTER_IDENT"];
}

// Contract §4 "Commit validation and handoff": the bounded message comes on stdin.
// Feature 020 plan.md D2: a fixup takes `--no-edit --fixup=<oid>` and no stdin. A squash puts `--squash=<oid>` before `--file=-`.
export function commitArgs(options: CommitOptions = {}, objectFormat?: ObjectFormat): string[] {
  const { fixup } = options;
  if (fixup !== undefined && (objectFormat === undefined || !isObjectId(fixup.oid, objectFormat) || (fixup.kind !== "fixup" && fixup.kind !== "squash"))) throw new TypeError("fixup target refused");
  const message = fixup === undefined ? ["--file=-"] : fixup.kind === "fixup" ? ["--no-edit", `--fixup=${fixup.oid}`] : [`--squash=${fixup.oid}`, "--file=-"];
  return [NO_LAZY_FETCH, "commit", "--quiet", ...message, ...optionArgs(options)];
}

// Feature 020 plan.md D2: `--signoff`, then `--author=`. Constitution I: no branch emits `--no-verify` or `-n`.
export function optionArgs(options: CommitOptions): string[] {
  if (options.author !== undefined && !validAuthor(options.author)) throw new TypeError("author refused");
  return [...(options.signoff === true ? ["--signoff"] : []), ...(options.author === undefined ? [] : [`--author=${authorValue(options.author)}`])];
}

// Feature 020 research.md R5: one bounded read of the newest 500 commits of HEAD. Three NUL-terminated fields for each commit.
export function earlierMessagesArgs(): string[] {
  return read("log", "--no-show-signature", "--no-color", "--encoding=UTF-8", "-z", `--max-count=${EARLIER_MESSAGES_COMMITS}`, "--format=%H%x00%ae%x00%B", "HEAD", "--");
}

// Feature 020 research.md R6: the value that Git uses, with its scope and origin and Git's path expansion.
export function commitTemplateArgs(): string[] {
  return read("config", "get", "--show-scope", "--show-origin", "--type=path", "-z", "commit.template");
}

// Feature 020 research.md R12: git-merge-base(1) exit 0 true, exit 1 false.
export function isAncestorArgs(oid: string, objectFormat: ObjectFormat): string[] {
  if (!isObjectId(oid, objectFormat)) throw new TypeError("object ID refused");
  return read("merge-base", "--is-ancestor", oid, "HEAD");
}

// Feature 020 plan.md D4: the author, the committer, and the Signed-off-by values of one commit.
export function commitIdentArgs(oid: string, objectFormat: ObjectFormat): string[] {
  if (!isObjectId(oid, objectFormat)) throw new TypeError("object ID refused");
  return read("log", "-1", "--no-show-signature", "--no-color", "--encoding=UTF-8", "--format=%an%x00%ae%x00%cn%x00%ce%x00%(trailers:key=Signed-off-by,valueonly,separator=%x00)", oid, "--");
}

// Contract §4 "Process end": the `mutation` run that carries the anchor count. `version` reads and writes no repository file.
export function processEndArgs(): string[] {
  return [NO_LAZY_FETCH, "version"];
}

// T199, contract §4 "File staging" step 5. `stage` writes the literal path bytes on stdin. `unstage` writes the HEAD mode and object ID of each path, and mode 0 removes a path.
export function updateIndexAddArgs(): string[] {
  return [NO_LAZY_FETCH, "update-index", "--add", "--remove", "-z", "--stdin"];
}

export function updateIndexInfoArgs(): string[] {
  return [NO_LAZY_FETCH, "update-index", "-z", "--index-info"];
}

// Contract §4 "Blob proof". Proof A writes the staged blob in working-tree form. Proof B reads the working-file stream on stdin. Without `-w`, Git writes no object.
export function blobFilterProofArgs(path: string, oid: string, objectFormat: ObjectFormat): string[] {
  return read("cat-file", "--filters", `--path=${pathItem(path)}`, treeItem(oid, objectFormat));
}

// Feature 013 plan.md D3 table: one `git difftool` call per file. `--tool` and `--no-prompt` keep Git from choosing a tool or asking.
// `revs` holds the base and the commit, or one of them. `cached` compares HEAD with the index. Only the unstaged Commit-view row takes neither, and no `-M`.
export function difftoolArgs(tool: string, side: { revs: readonly string[] } | { cached: true } | null, paths: readonly string[]): string[] {
  const form = side === null ? [] : "cached" in side ? ["--cached", "-M", "-l1000"] : ["-M", "-l1000", ...side.revs];
  return read("difftool", `--tool=${tool}`, "--no-prompt", ...form, "--", ...pathItems(paths));
}

// Feature 013 plan.md D3 and git-diff(1) `--quiet`: exit 0 when the sides are equal, 1 when they differ.
export function diffQuietArgs(rev: string, paths: readonly string[]): string[] {
  return read("diff", "--quiet", "--no-ext-diff", "--no-textconv", "-M", "-l1000", rev, "--", ...pathItems(paths));
}

export function blobHashProofArgs(path: string): string[] {
  return read("hash-object", "--stdin", `--path=${pathItem(path)}`);
}

// Feature 012 contract Δ3 and research.md R5: a review writes loose blobs with these three steps only.
// git-merge-file(1) `--object-id` without `-p`: Git writes the result blob and prints its ID. Exit 0 is clean, 1 to 127 count conflicts, and an error is negative (255).
export function mergeFileArgs(ours: string, base: string, theirs: string, objectFormat: ObjectFormat): string[] {
  return [NO_LAZY_FETCH, "merge-file", "--object-id", "--diff-algorithm=histogram", treeItem(ours, objectFormat), treeItem(base, objectFormat), treeItem(theirs, objectFormat)];
}

// The clean form of the stdin working bytes for `path`, written as a blob.
export function blobWriteArgs(path: string): string[] {
  return read("hash-object", "-w", "--stdin", `--path=${pathItem(path)}`);
}

// The stdin bytes as a blob, without a conversion.
export function rawBlobWriteArgs(): string[] {
  return [NO_LAZY_FETCH, "hash-object", "-w", "--no-filters", "--stdin"];
}

// Feature 012 contract Δ3: the attributes of `attributeArgs` in both directions, plus `merge`. Paths go only on stdin.
export function mergeAttributeArgs(): string[] {
  return read("check-attr", "-z", "--stdin", "filter", "diff", "text", "eol", "crlf", "working-tree-encoding", "ident", "merge");
}

export function cachedMergeAttributeArgs(): string[] {
  return read("check-attr", "--cached", "-z", "--stdin", "filter", "diff", "text", "eol", "crlf", "working-tree-encoding", "ident", "merge");
}

// Feature 012 contract Δ3: the `indexEntryArgs` records of the literal paths after `--`.
export function indexEntryPathArgs(paths: readonly string[]): string[] {
  return read("ls-files", "-z", "--stage", "-v", "--", ...pathItems(paths));
}

// Feature 012 contract Δ3: the read runs only when the configuration list holds the key. Exit 0 gives `true` or `false` and NUL.
export function renormalizeArgs(): string[] {
  return [NO_LAZY_FETCH, "--no-optional-locks", "config", "get", "--type=bool", "-z", "merge.renormalize"];
}

// T113: the reconciliation read of the actual commit tree. It takes one full commit OID, never a revision expression.
export function commitTreeArgs(oid: string, objectFormat: ObjectFormat): string[] {
  return read("ls-tree", "-r", "-z", treeItem(oid, objectFormat));
}

// T113, contract §8 "Commit attribution read": the HEAD log, five NUL-ended fields per record, newest first. Only the preflight tip read passes a count.
export function reflogArgs(count?: number): string[] {
  if (count !== undefined && !(Number.isSafeInteger(count) && count > 0)) throw new TypeError("count refused");
  const limit = count === undefined ? [] : ["-n", String(count)];
  return read("log", ...limit, "-g", "-z", "--date=raw", "--no-show-signature", "--no-decorate", "--no-color", "--format=%H%x00%gd%x00%gn%x00%ge%x00%gs", "HEAD", "--");
}

// T082 and the T283 record in research R2: the second call of the two-call discovery form. It holds the `rev-parse` options of profiles 2 to 7 in T082 order.
// Run it only after the first profile gives no refusal. `--path-format=absolute` stays in effect for the later path options, as in the separate profiles.
export function discoveryLayoutArgs(): string[] {
  return [NO_LAZY_FETCH, "rev-parse", "--show-toplevel", "--absolute-git-dir", "--path-format=absolute", "--git-common-dir", "--git-path", "index", "--show-object-format", "--show-ref-format"];
}

// T227, contract §12 "Discovery notice": this read loads no index and runs no filter (§7).
export function gitmodulesListArgs(): string[] {
  return read("config", "--file", ".gitmodules", "--no-includes", "--null", "--list");
}

// Contract §12 "Review reads": the fallback sources after the worktree `.gitmodules`. Git `submodule.h` names them `GITMODULES_INDEX` and `GITMODULES_HEAD`.
// Contract §7: `:.gitmodules` loads the index, so the index source is the stage-0 object ID.
// Git `submodule-config.c` reads `.gitmodules` without `include.*`. A `--blob` read follows `include.path` without `--no-includes`.
export function gitmodulesIndexArgs(oid: string, objectFormat: ObjectFormat): string[] {
  return read("config", "--blob", treeItem(oid, objectFormat), "--no-includes", "--null", "--list");
}

export function gitmodulesHeadArgs(): string[] {
  return read("config", "--blob", "HEAD:.gitmodules", "--no-includes", "--null", "--list");
}

// Contract §12 "Review reads": the folder of the kept submodule Git directories. A linked worktree keeps its own folder. Git prints one absolute path.
export function modulesPathArgs(): string[] {
  return read("rev-parse", "--path-format=absolute", "--git-path", "modules");
}

function pathItems(paths: readonly string[]): string[] {
  if (!Array.isArray(paths) || paths.length === 0) throw new TypeError("path list refused");
  return paths.map(pathItem);
}

// Contract §12 "Review reads": the top-level checked-out commits. The caller splits long lists under the §6 command-line limit.
export function gitlinkPatchArgs(paths: readonly string[]): string[] {
  return read("diff-files", "-p", "--ignore-submodules=dirty", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--", ...pathItems(paths));
}

// Contract §12 "Review reads": every Git process in a submodule worktree names `.git` as its Git directory, as Git's own update does (research R14 S19).
// Without it, Git searches the parent folders when it refuses that `.git` folder, and reads the superproject. With it, Git exits 128 (probe of 2026-10-10).
function inSubmodule(worktree: string): string[] {
  return ["-C", pathItem(worktree), "--git-dir=.git"];
}

// Contract §12 "Plan": the `submodule.active` values are pathspecs for Git's own matcher (git-config(1)). `--literal-pathspecs` turns that matcher off (git(1)), so this read omits it.
// A nested level runs it in the worktree of the parent submodule.
export function activeSetArgs(pathspecs: readonly string[], parentWorktree?: string): string[] {
  const at = parentWorktree === undefined ? [] : inSubmodule(parentWorktree);
  return [NO_LAZY_FETCH, "--no-optional-locks", ...at, "ls-files", "-z", "--stage", "--", ...pathItems(pathspecs)];
}

// Contract §12 "Review reads": an initialized submodule runs Git in its worktree. A kept Git directory, or a `reuse` row, names the Git directory as the work tree too.
export type SubmoduleLocation = { worktree: string } | { gitDir: string };

function submoduleRead(location: SubmoduleLocation, ...args: string[]): string[] {
  if (location === null || typeof location !== "object" || Object.keys(location).length !== 1) throw new TypeError("submodule location refused");
  const gitDir = "gitDir" in location ? pathItem(location.gitDir) : "";
  const at = "worktree" in location ? inSubmodule(location.worktree) : [`--git-dir=${gitDir}`, `--work-tree=${gitDir}`];
  return [NO_LAZY_FETCH, "--no-optional-locks", ...at, ...args];
}

export function submoduleHeadOidArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "rev-parse", "--verify", "-q", "HEAD");
}

export function submoduleGitDirArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "rev-parse", "--absolute-git-dir");
}

// Feature 004 contract Δ12 "Review reads": Git prints one line for each option, in argument order (builtin/rev-parse.c `cmd_rev_parse`).
export function submoduleGitPathsArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "rev-parse", "--absolute-git-dir", "--git-path", "hooks");
}

export function submoduleHeadTargetArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "symbolic-ref", "-q", "HEAD");
}

// git-symbolic-ref(1) `--no-recurse`: Git prints the HEAD target without the name check that makes `symbolic-ref -q HEAD` exit 128.
export function submoduleHeadTargetNoRecurseArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "symbolic-ref", "--no-recurse", "-q", "HEAD");
}

// Git checks a symbolic-ref target with the `--allow-onelevel` rules (refs.c `refs_resolve_ref_unsafe`). Exit 1 means that the name is not valid (builtin/check-ref-format.c).
export function submoduleRefFormatArgs(location: SubmoduleLocation, name: string): string[] {
  if (typeof name !== "string" || name.includes("\0")) throw new TypeError("ref name refused");
  return submoduleRead(location, "check-ref-format", "--allow-onelevel", name);
}

// Contract §12 "Update protocol", read failures: only the exit status decides. git-show-ref(1) `--exists`: 0 present, 2 missing, 1 another lookup error.
// A HEAD target can be one level, such as `master` (refs.c `refs_resolve_ref_unsafe`). `--exists` reads that exact name.
export function submoduleRefExistsArgs(location: SubmoduleLocation, name: string): string[] {
  if (!isOneLevelRefName(name)) throw new TypeError("ref name refused");
  return submoduleRead(location, "show-ref", "--exists", name);
}

export function submoduleConfigListArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "config", "list", "--show-scope", "--show-origin", "-z");
}

// Contract §12 "Refusals": every ref counts. Exit 0 without output means that no ref contains HEAD.
export function submoduleHeadRefArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "for-each-ref", "--contains=HEAD", "--count=1", "--format=%(refname)");
}

// Feature 004 contract Δ12 "Branch marks": the 003 `readTracking` format for one ref. A ref name holds no `*`, `?`, `[`, or `\`, so the pattern is literal.
export function submoduleTrackingArgs(location: SubmoduleLocation, headRef: string): string[] {
  if (!isRefName(headRef)) throw new TypeError("ref name refused");
  return submoduleRead(location, "for-each-ref", "--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track,nobracket)%00%(HEAD)", headRef);
}

// Object IDs go only on stdin.
export function submoduleObjectCheckArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "cat-file", "--batch-check");
}

// Feature 005 contract Δ3 `readSubmoduleChange` and `readSubmoduleWork`, plan.md D19. None of these reads loads the submodule index except `submoduleStatusArgs`.
// Plan.md D11 check 5 for a read: Git prints the worktree root of the repository that `--git-dir=.git` names.
export function submoduleToplevelArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "rev-parse", "--show-toplevel");
}

// git-cat-file(1) `-e`: exit 0 when the object exists and peels to a commit.
export function submoduleCommitExistsArgs(location: SubmoduleLocation, oid: string, objectFormat: ObjectFormat): string[] {
  return submoduleRead(location, "cat-file", "-e", `${treeItem(oid, objectFormat)}^{commit}`);
}

// git-rev-list(1) `--left-right --count`: the commits only in `old`, a TAB, the commits only in `new`.
export function submoduleCountArgs(location: SubmoduleLocation, old: string, next: string, objectFormat: ObjectFormat): string[] {
  return submoduleRead(location, "rev-list", "--left-right", "--count", `${treeItem(old, objectFormat)}...${treeItem(next, objectFormat)}`, "--");
}

// The commits of `include` that `exclude` does not reach. `--no-show-signature` overrides `log.showSignature`, so no signature program runs.
export function submoduleLogArgs(location: SubmoduleLocation, include: string, exclude: string, objectFormat: ObjectFormat, maxCount: number): string[] {
  if (!(Number.isSafeInteger(maxCount) && maxCount > 0)) throw new TypeError("count refused");
  return submoduleRead(
    location,
    "log",
    "-z",
    "--no-show-signature",
    "--no-color",
    "--encoding=UTF-8",
    "--format=%H%x00%s",
    `--max-count=${maxCount}`,
    treeItem(include, objectFormat),
    `^${treeItem(exclude, objectFormat)}`,
  );
}

// Contract Δ3 `readSubmoduleWork` step 3: the submodule's own status. The caller checks its settings first. `--no-ahead-behind`: no walk to the upstream branch.
export function submoduleStatusArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "status", "--porcelain=v2", "-z", "--branch", "--no-ahead-behind", "--untracked-files=normal", "--ignore-submodules=dirty");
}

// Git `is_tip_reachable` (builtin/submodule--helper.c:2493-2514): exit 0 without output means that a ref or HEAD reaches the target.
export function submoduleReachArgs(location: SubmoduleLocation, target: string, objectFormat: ObjectFormat): string[] {
  return submoduleRead(location, "rev-list", "-n", "1", treeItem(target, objectFormat), "--not", "--all");
}

// git-merge-base(1) `--is-ancestor`: exit 0 when `recorded` is an ancestor of `head`, exit 1 when it is not. Another exit is an error.
// `head`: an object ID or `HEAD`. `--no-replace-objects` does not turn off an `info/grafts` file.
export function submoduleAncestorArgs(location: SubmoduleLocation, recorded: string, head: string, objectFormat: ObjectFormat): string[] {
  const [noLazyFetch, ...rest] = submoduleRead(location, "merge-base", "--is-ancestor", treeItem(recorded, objectFormat), head === "HEAD" ? head : treeItem(head, objectFormat));
  return [noLazyFetch!, "--no-replace-objects", ...rest];
}

export function submoduleShallowArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "rev-parse", "--is-shallow-repository");
}

// Git's `submodule add --branch=<name>` checks out `origin/<name>` (builtin/submodule--helper.c `add_submodule`). The service checks the name first.
export function submoduleAddTargetArgs(location: SubmoduleLocation, branch: string): string[] {
  return submoduleRead(location, "rev-parse", "--verify", "-q", pathItem(`origin/${branch}`));
}

export function submoduleTreeArgs(location: SubmoduleLocation, commit: string, objectFormat: ObjectFormat): string[] {
  return submoduleRead(location, "ls-tree", "-r", "-z", "--full-tree", treeItem(commit, objectFormat));
}

export function submoduleGitmodulesBlobArgs(location: SubmoduleLocation, commit: string, objectFormat: ObjectFormat): string[] {
  return submoduleRead(location, "config", "--blob", `${treeItem(commit, objectFormat)}:.gitmodules`, "--no-includes", "--null", "--list");
}

// Contract §12 "Update protocol" step 5: the fallback fetch reads the rewritten remote URLs. `--` keeps the remote name literal.
export function remoteUrlArgs(location: SubmoduleLocation, name: string): string[] {
  return submoduleRead(location, "remote", "get-url", "--all", "--", pathItem(name));
}

// Contract §12 "Update protocol" step 5: the update steps. `:(literal)` keeps the path literal (probe S8). No step passes `--recursive`.
// `nested`: the parent worktree is a submodule worktree.
const literalPathspec = (path: string): string => `:(literal)${pathItem(path)}`;
const parentAt = (parentWorktree: string, nested: boolean): string[] => (nested ? inSubmodule(parentWorktree) : ["-C", pathItem(parentWorktree)]);

// `-c fetch.recurseSubmodules=no` stops the on-demand fetch recursion inside the clone step (probe S27).
export function submoduleCloneArgs(parentWorktree: string, path: string, nested = false): string[] {
  return [NO_LAZY_FETCH, "-c", "fetch.recurseSubmodules=no", ...parentAt(parentWorktree, nested), "submodule", "update", "--init", "--progress", "--", literalPathspec(path)];
}

// The connect step and the checkout step use the same command.
export function submoduleCheckoutArgs(parentWorktree: string, path: string, nested = false): string[] {
  return [NO_LAZY_FETCH, ...TODO_CONFIG, ...parentAt(parentWorktree, nested), "submodule", "update", "--init", "--no-fetch", "--progress", "--", literalPathspec(path)];
}

export function submoduleRegisterArgs(parentWorktree: string, path: string, nested = false): string[] {
  return [NO_LAZY_FETCH, ...parentAt(parentWorktree, nested), "submodule", "init", "--", literalPathspec(path)];
}

export function submoduleFetchArgs(worktree: string): string[] {
  return [NO_LAZY_FETCH, ...inSubmodule(worktree), "fetch", "--progress", "--no-recurse-submodules"];
}

export function submoduleFallbackFetchArgs(worktree: string, remote: string, target: string, objectFormat: ObjectFormat): string[] {
  return [NO_LAZY_FETCH, ...inSubmodule(worktree), "fetch", "--progress", "--no-recurse-submodules", "--", pathItem(remote), treeItem(target, objectFormat)];
}

// ---- Feature 025 plan.md D3 to D6 (research.md R1 to R6) ----
// No step passes a force option or a `-c` value. User values go after `--` or as one `--branch=` item (git-submodule(1)).

// Research.md R1: `git rev-parse --git-path` names the stored repository of a name, also in a linked worktree.
export function storedRepositoryArgs(name: string): string[] {
  if (typeof name !== "string" || name.length === 0 || name.includes("\0")) throw new TypeError("name refused");
  return read("rev-parse", "--path-format=absolute", "--git-path", `modules/${name}`);
}

// Research.md R2: the porcelain v2 records of `.gitmodules` and of an optional path. `dirty` reads only the gitlink commits, so no submodule program runs.
export function manageStatusArgs(path?: string): string[] {
  return read("status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=dirty", "--", ".gitmodules", ...(path === undefined ? [] : [pathItem(path)]));
}

// Research.md R3: the submodule's own status with every untracked file and nested submodule. `--branch` gives `# branch.oid`.
export function submoduleRemoveStatusArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--no-renames", "--ignore-submodules=none");
}

// Research.md R3: each ignored file that `deinit` and `rm` delete (git-rm(1) "SUBMODULES").
export function submoduleIgnoredArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "ls-files", "-z", "--others", "--ignored", "--exclude-standard");
}

// Research.md R3 `nested`: a mode 160000 record of the submodule index. git-ls-files(1) `-v`: a lowercase tag marks assume-unchanged, `S` skip-worktree.
export function submoduleIndexArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "ls-files", "-z", "--stage", "-v");
}

// Research.md R3: git-rev-list(1) `--count`, the HEAD commits that no remote-tracking ref holds.
export function submoduleUnpushedArgs(location: SubmoduleLocation): string[] {
  // gitcli(7): `--` keeps a file named `HEAD` from making the revision ambiguous.
  return submoduleRead(location, "rev-list", "--count", "HEAD", "--not", "--remotes", "--");
}

// Research.md R1: one clone step from the worktree root. `--branch=` keeps the branch one item.
export function submoduleAddArgs(url: string, path: string, branch: string | null): string[] {
  if (typeof url !== "string" || url.length === 0 || url.includes("\0") || (branch !== null && (typeof branch !== "string" || branch.length === 0 || branch.includes("\0")))) throw new TypeError("value refused");
  return [NO_LAZY_FETCH, "submodule", "add", "--progress", ...(branch === null ? [] : [`--branch=${branch}`]), "--", url, pathItem(path)];
}

// Research.md R5: all rows, or one row and its nested rows. No network.
export function submoduleSyncArgs(path: string | null): string[] {
  return [NO_LAZY_FETCH, "submodule", "sync", "--recursive", "--", ...(path === null ? [] : [literalPathspec(path)])];
}

// Research.md R4 steps 1 to 3.
export function submoduleDeinitArgs(path: string): string[] {
  return [NO_LAZY_FETCH, "submodule", "deinit", "--", literalPathspec(path)];
}

export function submoduleRmArgs(path: string): string[] {
  return [NO_LAZY_FETCH, "rm", "-q", "--", literalPathspec(path)];
}

export function submoduleSettingsRemoveArgs(name: string): string[] {
  if (typeof name !== "string" || name.length === 0 || name.includes("\0")) throw new TypeError("name refused");
  return [NO_LAZY_FETCH, "config", "--local", "--remove-section", `submodule.${name}`];
}

// Research.md R5: the worktree `.gitmodules` of a checked-out submodule, the source that a nested sync reads first.
export function submoduleGitmodulesFileArgs(location: SubmoduleLocation): string[] {
  return submoduleRead(location, "config", "--file", ".gitmodules", "--no-includes", "--null", "--list");
}

// Feature 026 plan.md D1 and research R2. Each fixed flag overrides a configuration key: `color.grep`, `submodule.recurse`, a textconv, `grep.fullName`, `grep.lineNumber`, `grep.column`, and `grep.patternType`.
// `-e` keeps a text that starts with `-`. A commit scope names its full OID, never a ref name.
export interface GrepOptions {
  oid: string | null;
  mode: "fixed" | "regex";
  matchCase: boolean;
  includeUntracked: boolean;
  // One `-e` item per pattern. Git joins several patterns with "or".
  patterns: readonly string[];
}
export function grepArgs(o: GrepOptions): string[] {
  const scope = o.oid !== null ? [o.oid] : o.includeUntracked ? ["--untracked"] : [];
  return read("grep", "--no-color", "--no-recurse-submodules", "--no-textconv", "--full-name", "-I", "-n", "--column", "-z", ...(o.matchCase ? [] : ["-i"]), o.mode === "fixed" ? "-F" : "-P", ...o.patterns.flatMap((p) => ["-e", p]), ...scope, "--");
}

// Contract Δ3 "Grep probe": one run in the probe repository. `--git-dir` follows NO_LAZY_FETCH, the first item of each read.
export function grepProbeArgs(dir: string, oid: string, mode: "fixed" | "regex", patterns: readonly string[]): string[] {
  return [NO_LAZY_FETCH, `--git-dir=${pathItem(dir)}`, ...grepArgs({ oid, mode, matchCase: false, includeUntracked: false, patterns }).slice(1)];
}
