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
- `push: true` marks a Commit and push. With `amend: true` and a `rewritesUpstream` of `true` or `"unknown"`, the review refuses with `AMEND_PUSH_REFUSED` and returns no `reviewToken` (FR-031).
- With `options.fixup`, the review runs `merge-base --is-ancestor <oid> HEAD`. Exit 1 refuses with `FIXUP_NOT_CONTAINED`. Another exit refuses with `GIT_FAILED`. An unborn HEAD or an operation in progress refuses with the existing codes.
- The review token binds `options` and `push` as it binds `amend` (004 contract Δ3).

## Δ3 `commit` payload

- `{ reviewToken, message: CommitMessage.or(z.literal("")), confirmFullScope: true, amend?: true, confirmRewrite?: true, options?: CommitOptions }`. `CommitMessage` refuses a blank text (`envelope.ts` `message()`), so the empty literal is its own branch.
- A refine allows the empty string only with `options.fixup`. With `kind === "fixup"`, `message` MUST be the empty string, and the service sends no standard input. With `"squash"`, `message` can be empty.
- The service refuses with `STALE_REVIEW` when `options` differs from the reviewed options in any field, or when the run-time `--is-ancestor` check no longer gives exit 0 (FR-016, FR-032).
- Arguments: research.md R1 and R12. `options` changes only the argument array.
- Outcome: unchanged states. New `changedResult` reasons: `SIGNOFF_MISSING` (FR-006) and `AUTHOR_DIFFERS` (FR-010).

## Δ4 `readCommitIdentity` (new read)

- Target: `{ repositoryId, repositoryGeneration, worktreeKey }`. Payload: `{}`. Gate: 001 `reads`.
- Result: `{ author: Ident | Missing, committer: Ident | Missing }`, with `Ident = { name, email, nameKey, emailKey }` and `Missing = { missing: "name" | "email" | "both", keys: string[] }` (research.md R11).
- Source: the 004 config list read. No `git var`.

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

- Failures: `GIT_FAILED` with the output tail, `UNKNOWN_FORM` for a field count other than 3 per record (research.md R5), `CANCELLED`.

## Δ6 `readCommitTemplate` (new read)

- Target: as Δ4.
- Payload: `{ load?: true }`. Gate: 001 `reads`. For scope `local` or `worktree` without `load`, the result is `repositoryScoped` and the file is not opened. `load: true` comes only from the Start from template action (FR-028).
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
- Failures: `GIT_FAILED` for a `config get` exit other than 0 and 1, `UNKNOWN_FORM` for an output other than three NUL-terminated fields.

## Δ7 `readFixupTarget` (new read)

- Target: as Δ4. Payload: `{ oid: ObjectId }`. Gate: 001 `reads`.
- Result: `{ contained: boolean }`. `contained` is exit 0 or 1 of `merge-base --is-ancestor <oid> HEAD`; another exit fails with `GIT_FAILED`. The shown subject comes from the 002 history row that the menu already holds.

## Δ8 Error codes

- `AMEND_PUSH_REFUSED` (Δ2), `FIXUP_NOT_CONTAINED` (Δ2), `IDENTITY_MISSING` (Δ4, Δ5), `SIGNOFF_MISSING` and `AUTHOR_DIFFERS` (Δ3 changed-result reasons), and the five `TEMPLATE_*` reasons (Δ6). Each has one text in plan.md "Texts".
