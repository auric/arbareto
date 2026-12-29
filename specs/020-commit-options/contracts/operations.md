# Contract deltas: Commit Options

**Feature**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md) | **Base contract**: `src/contracts/envelope.ts`, `src/contracts/operations.ts`

All schemas are zod `strictObject` schemas in `src/contracts/envelope.ts`. The generated JSON schemas in `src/contracts/schemas/` are regenerated with them. Every new read is a renderer operation with a shell allow-list entry (`src-tauri/src/ipc.rs`), as 015 `readStashes` has.

## Δ1 `CommitOptions` (new shared type)

```ts
const AuthorOverride = z.strictObject({
  name: z.string(),   // FR-008: non-empty, no < > LF CR NUL, no crud byte at an edge
  email: z.string(),  // FR-008: same rules
}).refine(validAuthor); // validAuthor: research.md R3, total UTF-8 bytes of "name <email>" <= 1024

const FixupTarget = z.strictObject({ kind: z.enum(["fixup", "squash"]), oid: ObjectId });

const CommitOptions = z.strictObject({
  signoff: z.literal(true).optional(),
  author: AuthorOverride.optional(),
  fixup: FixupTarget.optional(),
});
```

- `validAuthor` is one shared function in `src/contracts/commit-options.ts`. The renderer field and the service use the same function.
- An empty options object and an absent `options` field mean the same thing.
- No schema has a field for `--no-verify` (research.md R4).

## Δ2 `reviewCommit` payload and result

- Payload: `{ snapshotId, amend?: true, options?: CommitOptions, push?: true }`. A refine refuses `amend` together with `options.fixup`.
- `AMEND_PUSH_REFUSED` carries `{ rewritesUpstream: true | "unknown" }`.
- `push: true` marks a Commit and push. With `amend: true` and a `rewritesUpstream` of `true` or `"unknown"`, the review refuses with `AMEND_PUSH_REFUSED` and returns no `reviewToken` (FR-031).
- With `options.fixup`, the review runs `merge-base --is-ancestor <oid> HEAD`. Exit 1 refuses with `FIXUP_NOT_CONTAINED`. Another exit refuses with `GIT_FAILED`. An unborn HEAD or an operation in progress refuses with the existing codes.
- The review token binds `options` as it binds `amend` (004 contract Δ3). Only the review reads `push`. A later push of a rewritten commit is a non-force push, and Git rejects it.

## Δ3 `commit` payload

- `{ reviewToken, message: CommitMessage.or(z.literal("")), confirmFullScope: true, amend?: true, confirmRewrite?: true, options?: CommitOptions }`. `CommitMessage` refuses a blank text (`envelope.ts` `message()`), so the empty literal is its own branch.
- A refine allows the empty string only with `options.fixup`. With `kind === "fixup"`, `message` MUST be the empty string, and the service sends no standard input. With `"squash"`, `message` can be empty.
- The service refuses with `STALE_REVIEW` when `options` differs from the reviewed options in any field, or when the run-time `--is-ancestor` check gives exit 1 (FR-016, FR-032). Another exit of that check fails with `GIT_FAILED`.
- Arguments: research.md R1 and R12. `options` changes only the argument array.
- Outcome: unchanged states. New `changedResult` reasons: `SIGNOFF_MISSING` (FR-006) and `AUTHOR_DIFFERS` (FR-010). They go in `result.changed` with the `completed-with-effects` state. A failed check read leaves the outcome unknown (plan.md D4).

## Δ4 `readCommitIdentity` (new read)

- Target: the workspace snapshot target of the other reads (`repositoryId`, `repositoryGeneration`). Payload: `{}`. Gate: 001 `reads`.
- Result: `{ author: Ident | Missing, committer: Ident | Missing }`, with `Ident = { name, email, nameKey, emailKey }` and `Missing = { missing: "name" | "email" | "both", keys: IdentityKey[], unusable?: IdentityKey[] }` (research.md R11). `email` can be empty, as in Git. Amended (2026-12-22, T051): `unusable` names the keys of `keys` that have a value that Git cannot use, such as an empty name.
- `IdentityKey` is one of `user.name`, `user.email`, `author.name`, `author.email`, `committer.name`, `committer.email`, `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`. It names the source that blocks Git.
- Source: the 004 config list read and the service environment (FR-036). A WSL repository reads no environment. No `git var`.

## Δ5 `readEarlierMessages` (new read)

- Target: as Δ4. Payload: `{}`. Gate: 001 `reads`.
- Result:

```ts
z.strictObject({
  state: z.enum(["listed", "unborn", "noIdentity"]),
  entries: z.array(z.strictObject({ oid: ObjectId, text: CommitMessage })).max(30),
  scanned: z.number().int().min(0).max(500),
  partial: z.boolean(),              // the 4 MiB output bound cut the read
  excluded: z.number().int().min(0), // over 64 KiB or not UTF-8 (FR-021)
});
```

- `noIdentity` carries `keys: [IdentityKey]` for the author email.
- Failures: `GIT_FAILED` with the output tail, `MALFORMED_GIT_OUTPUT` for a field count other than 3 per record (research.md R5), `CANCELLED`.

## Δ6 `readCommitTemplate` (new read)

- Target: as Δ4.
- Payload: `{ load?: true }`. Gate: 001 `reads`. Without `load`, a scope other than `global`, `system`, and `command` gives `repositoryScoped`, and the file is not opened. This covers `local`, `worktree`, `submodule`, and `unknown`. Corrected 2026-12-24: `command` holds the user's own settings (FR-025, research.md R6). `load: true` comes only from the Start from template action (FR-028).
- Amended 2026-12-24 (security review): a value that is not an absolute path also gives `repositoryScoped` without `load`, in every scope. The file is not opened, and no shell request starts. The rule uses the value that `--type=path` printed, and the path rules of the Git that printed it. Git has expanded `~/` and `%(prefix)/` there. On Windows, `/x` starts at the current drive, so it is not fixed.
- Result:

```ts
z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("unset") }),
  z.strictObject({ state: z.literal("repositoryScoped"), path: ShownPath, scope: ConfigScope }),
  z.strictObject({ state: z.literal("loaded"), path: ShownPath, scope: ConfigScope, origin: z.string().max(4096), text: TemplateText }),
  z.strictObject({ state: z.literal("refused"), path: ShownPath, scope: ConfigScope, reason: z.enum(["TEMPLATE_MISSING", "TEMPLATE_NOT_FILE", "TEMPLATE_TOO_LARGE", "TEMPLATE_NOT_TEXT", "TEMPLATE_READ_FAILED"]), errno: z.string().max(32).optional() }),
]);
```

- `ConfigScope` exists in `src/contracts/operations.ts`. `ShownPath` is new: `z.string().max(4096)` without C0 or C1 control characters. `TemplateText` is new: well-formed UTF-16, no NUL, at most `COMMIT_MESSAGE_BYTES` UTF-8 bytes, blank allowed. A blank template inserts nothing.
- A `\\.\` device path, or a `\\?\` path other than `\\?\<drive>:\` and `\\?\UNC\`, refuses with `TEMPLATE_NOT_FILE` before any open.
- A path with a control character or over 4096 characters fails with `WORKBENCH_UNAVAILABLE`.
- WSL (amended 2026-12-24, T039): after the scope rule, the service sends the `wslFiles` mode `template` (001 contract §6 "WSL file work"). The request holds the reviewed path in `expected`, with 1 to 4,096 characters. The shell asks the approved Git for `commit.template` again. It compares the two paths and never opens `expected`. Another path, or an unset key, gives `absent`, and the shell opens no file. Else it reads the file once in the distro. It returns the path with the bytes or a refusal.
  - The service also compares the returned path with the value that the scope rule accepted. `absent` or another path fails with `REPOSITORY_CHANGED`. The renderer then reads once more, as for each repository review.
  - `missing` gives `TEMPLATE_MISSING`, `not-file` gives `TEMPLATE_NOT_FILE`, and `too-large` gives `TEMPLATE_TOO_LARGE`. The UTF-8 and NUL checks are the Windows checks.
  - Another file error gives `TEMPLATE_READ_FAILED`. `errno` is `EACCES` for `access-denied` and `EIO` for `io-error`. `other-error` has no `errno`.
  - A failed walk or a failed Git call gives `GIT_FAILED`.
  - The shown path of a relative value is the Linux worktree root, `/`, and the value. It keeps each `..`, because `..` after a link leaves the target of the link (POSIX.1-2024 XBD 4.16).
- Failures: `GIT_FAILED` for a `config get` exit other than 0 and 1, `MALFORMED_GIT_OUTPUT` for an output other than three NUL-terminated fields.

## Δ7 `readFixupTarget` (new read)

- Target: as Δ4. Payload: `{ oid: ObjectId }`. Gate: 001 `reads`.
- Result: `{ contained: boolean }`. `contained` is exit 0 or 1 of `merge-base --is-ancestor <oid> HEAD`; another exit fails with `GIT_FAILED`. The shown subject comes from the 002 history row that the menu already holds.

## Δ8 Error codes

- `AMEND_PUSH_REFUSED` (Δ2), `FIXUP_NOT_CONTAINED` (Δ2), `SIGNOFF_MISSING` and `AUTHOR_DIFFERS` (Δ3 changed-result reasons), and the five `TEMPLATE_*` reasons (Δ6). Each has one text in plan.md "Texts". Amended (2026-12-22, T046): `IDENTITY_MISSING` does not exist, because no operation gave it.
