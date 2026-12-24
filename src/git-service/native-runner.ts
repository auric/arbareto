// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import {
  ActivityReply,
  ConfirmReply,
  ConfirmRunReply,
  DestinationFactsReply as DestinationFactsReplySchema,
  ExitReply,
  FILE_FACT_ERRORS,
  FileDeleteReply as FileDeleteReplySchema,
  FileFactsReply,
  FileMoveReply,
  FileReplaceReply as FileReplaceReplySchema,
  IdentityListReply,
  IndexPublishReply as IndexPublishReplySchema,
  NetworkFactsReply as NetworkFactsReplySchema,
  InputWrittenReply,
  KeyFilesReply,
  LingeringCountReply,
  OutputReply,
  PageantReply as PageantReplySchema,
  Refused,
  RegisterReply as RegisterReplySchema,
  RevealAbsentReply,
  RevealReply,
  ResolveGitReply,
  RevokeReply,
  SaveCloseReply,
  SaveOpenReply,
  SaveWriteReply,
  OpenFolderReply,
  OpenTerminalReply,
  ShadowReply as ShadowReplySchema,
  ShellOpenReply,
  StartedReply as StartedReplySchema,
  TempRemoveReply as TempRemoveReplySchema,
  TerminalReply as TerminalReplySchema,
  WslDistrosReply,
  WslFilesReply,
  decodedBytes,
} from "../contracts/channel";
import { GIT_PROCESS_DEADLINE_MS, INLINE_PROCESS_INPUT_BYTES, NATIVE_CHUNK_BYTES, READ_DEADLINE_MS, TRUST_DIGEST_FILE_BYTES, UNACKNOWLEDGED_INPUT_CHUNKS } from "../contracts/limits";
import { isChannelPath, isIdentifier } from "../contracts/operations";
import { isObject } from "../contracts/strict-json";
import {
  checkCall,
  checkContext,
  checkFileFacts,
  checkIdentityPaths,
  checkPageant,
  checkRegister,
  checkRelease,
  checkResolveGit,
  checkStarted,
  checkSyncRequest,
  checkTrust,
  checkWslDistros,
  checkWslFiles,
  checkWslProbe,
  createDiagnosticCounter,
  indexFits,
  wslResultsFit,
  RunnerRefusal,
  stopsAtBound,
  type DestinationFactsReply,
  type FileDeleteReply,
  type FileToolsRunner,
  type FileReplaceReply,
  type IndexPublishReply,
  type ShadowReply,
  sizeDeadlineMs,
  type TempRemoveReply,
  type WorkingReplaceReply,
  type FileFact,
  type FileFactsRequest,
  type GitCall,
  type GitExit,
  type GitRunner,
  type PageantReply,
  type SyncRunner,
  type TerminalReply,
  type WslDistrosResult,
  type WslFileResult,
  type WslIndexResult,
  type WslRunner,
  type IdentityReply,
  type RegisterReply,
  type SaveOpenResult,
  type StartedReply,
  type TrustReply,
  type WalkDeadline,
  type WalkStop,
  type WorktreeAddFactsReply,
} from "./git-runner";
import type { Frame, FrameKind, FrameWriter } from "./transport";
import type { NetworkFacts } from "./background-fetch";

// Contract §6 "Channel frames": the service side of the `process`, `mutation`, and `trust` frames.

type Body = Record<string, unknown>;

const DEADLINE: WalkDeadline = { stop: "deadline" };
const CANCELED: WalkStop = { stop: "canceled" };

const ownershipFailed = () => new RunnerRefusal("PROCESS_OWNERSHIP_FAILED", "shell reply refused");
const invalid = (detail: string): never => {
  throw new RunnerRefusal("INVALID_REQUEST", detail);
};

// A decoded chunk holds 1 to 65,536 bytes. `fromBase64` accepts missing padding and white space.
// Only pass `data` that the `OutputReply` schema checked: its `Base64` pattern refuses both.
function decodeChunk(data: string): Uint8Array | undefined {
  try {
    const bytes = Uint8Array.fromBase64(data);
    return bytes.length > 0 && bytes.length <= NATIVE_CHUNK_BYTES ? bytes : undefined;
  } catch {
    return undefined;
  }
}

// Contract §6 "File facts": `component` counts from 1 for a link and from 0, the root, for an error.
// Only `digest: true` gives `digest` or `bound`, and then each file has one of them.
// Feature 005 contract Δ6: only a `content` request gets `bytes`, and then a digested file carries them.
function factFits(request: FileFactsRequest, fact: FileFact, components: number): boolean {
  if (fact.kind === "link") return fact.component >= 1 && fact.component <= components;
  if (fact.kind === "error") return fact.component <= components;
  if (fact.kind !== "file") return true;
  if ((fact.bytes !== undefined) !== (request.content === true && fact.digest !== undefined)) return false;
  // Feature 026 contract Δ2: only a `large` request takes more than 1 MiB. The reply schema holds the larger bound.
  if (fact.bytes !== undefined && request.large !== true && decodedBytes(fact.bytes) > TRUST_DIGEST_FILE_BYTES) return false;
  // Feature 008 contract Δ6: `detail` adds `links` to each file fact, and only `detail` does. A `stream` digest has no bound.
  if ((fact.links !== undefined) !== (request.detail === true) || (request.stream === true && fact.bound !== undefined)) return false;
  return request.digest ? fact.digest !== undefined || fact.bound !== undefined : fact.digest === undefined && fact.bound === undefined;
}

// The fields of a streamed call that the reply handling reads.
type Streamed = Pick<GitCall, "operationId" | "environmentPolicy" | "limits" | "stdout" | "stderr" | "signal" | "onActivity">;

interface Pending {
  // Returns false for a reply that breaks its shape. The session then sends a `public` rejection (contract §6 "Errors").
  handle(kind: FrameKind, reply: Body): boolean;
}

export function createNativeRunner(writer: FrameWriter): GitRunner & WslRunner & SyncRunner & FileToolsRunner & { receive(frame: Frame): boolean; networkFacts(): Promise<NetworkFacts> } {
  const pending = new Map<string, Pending>();
  const diagnostics = createDiagnosticCounter();

  const send = (kind: FrameKind, body: Body) => writer.write({ kind, [kind]: body });

  // A request other than `run`. A malformed reply fails the call at once.
  // Contract §6 "Walks": an abort of `canceled.signal` sends `cancel` and resolves `canceled.value` at once. An aborted signal sends nothing.
  // With `wait`, the shell still replies after `cancel`, so the call waits up to `wait` ms for that reply before it resolves `canceled.value`.
  function ask<T>(kind: FrameKind, body: Body, parse: (reply: Body) => T | undefined, canceled?: { signal: AbortSignal; value: T; wait?: number }): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (canceled?.signal.aborted) return resolve(canceled.value);
      const callId = crypto.randomUUID();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const abort = () => {
        if (canceled!.wait !== undefined) {
          send(kind, { type: "cancel", callId });
          timer = setTimeout(() => {
            pending.delete(callId);
            resolve(canceled!.value);
          }, canceled!.wait);
          return;
        }
        pending.delete(callId);
        resolve(canceled!.value);
        send(kind, { type: "cancel", callId });
      };
      pending.set(callId, {
        handle(replyKind, reply) {
          pending.delete(callId);
          clearTimeout(timer);
          canceled?.signal.removeEventListener("abort", abort);
          const refused = replyKind === kind ? Refused.safeParse(reply) : undefined;
          if (refused?.success) {
            reject(new RunnerRefusal(refused.data.code));
            return true;
          }
          const value = replyKind === kind && reply.type === body.type ? parse(reply) : undefined;
          if (value === undefined) {
            reject(ownershipFailed());
            return false;
          }
          resolve(value);
          return true;
        },
      });
      try {
        send(kind, { ...body, callId });
      } catch (error) {
        pending.delete(callId);
        reject(error);
        return;
      }
      canceled?.signal.addEventListener("abort", abort, { once: true });
    });
  }

  // A `run` or `wslProbe` request: `output` and `activity` replies, then one `exit` (contract §6 "Process replies").
  function stream(call: Streamed, body: Body, streamed?: Uint8Array): Promise<GitExit> {
    call.signal.throwIfAborted();
    const callId = crypto.randomUUID();
    let sentBytes = 0;
    let unacknowledged = 0;
    let canceled = false;
    let stopped = false;
    let broken = false;
    const cancel = () => {
      if (canceled) return;
      canceled = true;
      send("process", { type: "cancel", callId });
    };
    // Contract §6 `stop`: it ends only the process of this `run`, and the operation Job stays open.
    const stop = () => {
      if (canceled || stopped) return;
      stopped = true;
      send("process", { type: "stop", callId });
    };
    // Contract §6 "Streamed input": at most 8 chunks of one call wait for `inputWritten`.
    const pump = () => {
      while (streamed && !canceled && !stopped && unacknowledged < UNACKNOWLEDGED_INPUT_CHUNKS && sentBytes < streamed.length) {
        const chunk = streamed.subarray(sentBytes, sentBytes + NATIVE_CHUNK_BYTES);
        send("process", { type: "input", callId, data: chunk.toBase64() });
        sentBytes += chunk.length;
        unacknowledged++;
      }
    };

    return new Promise<GitExit>((resolve, reject) => {
      const finish = (outcome: GitExit | Error) => {
        pending.delete(callId);
        call.signal.removeEventListener("abort", cancel);
        if (outcome instanceof Error) reject(outcome);
        else resolve(outcome);
      };
      // Contract §6 "Errors": the service sends `cancel`, ignores later output, and fails the call at the `exit`.
      const malformed = () => {
        broken = true;
        cancel();
        return false;
      };
      pending.set(callId, {
        handle(kind, reply) {
          if (kind !== "process") return malformed();
          if (reply.type === "exit") {
            const exit = ExitReply.safeParse(reply);
            if (!exit.success) {
              finish(ownershipFailed());
              return false;
            }
            if (broken) {
              finish(ownershipFailed());
              return true;
            }
            const { exitCode, activeDescendants, deadline } = exit.data;
            finish({ exitCode, activeDescendants, ...(deadline ? { deadline } : {}), ...(diagnostics.reached(call) ? { diagnosticLimit: true } : {}) });
            return true;
          }
          const refused = Refused.safeParse(reply);
          if (refused.success) {
            finish(broken ? ownershipFailed() : new RunnerRefusal(refused.data.code));
            return true;
          }
          if (broken) return true;
          const output = OutputReply.safeParse(reply);
          if (output.success) {
            const bytes = decodeChunk(output.data.data);
            if (!bytes) return malformed();
            if (output.data.stream === "stdout") {
              call.stdout.push(bytes);
              // Contract §6 "Byte caps": a `wslProbe` stream gets `cancel`.
              if (call.stdout.limited && body.type === "wslProbe") cancel();
              else if (call.stdout.limited && stopsAtBound(call.environmentPolicy)) stop();
            } else {
              call.stderr.push(bytes);
              if (diagnostics.add(call, bytes.length)) cancel();
            }
            return true;
          }
          // Only a call with `stallMs` gets `activity`.
          const activity = ActivityReply.safeParse(reply);
          if (activity.success && call.limits.stallMs !== undefined) {
            call.onActivity?.(activity.data.state);
            return true;
          }
          if (unacknowledged > 0 && InputWrittenReply.safeParse(reply).success) {
            unacknowledged--;
            pump();
            return true;
          }
          return malformed();
        },
      });
      call.signal.addEventListener("abort", cancel, { once: true });
      try {
        send("process", { ...body, callId });
        pump();
      } catch (error) {
        finish(error as Error);
      }
    });
  }

  return {
    async run(call) {
      checkCall(call);
      const input = call.input?.length ? call.input : undefined;
      const streamed = input && input.length > INLINE_PROCESS_INPUT_BYTES ? input : undefined;
      const { context, operationId, environmentPolicy, transaction, script, planId, limits } = call;
      const body = {
        type: "run",
        operationId,
        ...context,
        ...(script ? { script } : {}),
        ...(planId === undefined ? {} : { planId }),
        arguments: [...call.arguments],
        ...(streamed ? { inputBytes: streamed.length } : input ? { input: input.toBase64() } : {}),
        environmentPolicy,
        ...(transaction ? { transactionId: transaction.transactionId, indexFile: transaction.indexFile } : {}),
        limits: { ...limits },
      };
      return stream(call, body, streamed);
    },

    // Contract §11 "Git per distro": the probe runs without arguments, so it has the `probe` policy and no streamed input.
    async wslProbe(probe) {
      checkWslProbe(probe);
      const { operationId, bootstrapId, distro, limits, stdout, stderr, signal } = probe;
      return stream({ operationId, environmentPolicy: "probe", limits, stdout, stderr, signal }, { type: "wslProbe", operationId, bootstrapId, distro, limits: { ...limits } });
    },

    async wslDistros(call) {
      checkWslDistros(call);
      return ask<WslDistrosResult>("process", { type: "wslDistros", ...call }, (r) => {
        const reply = WslDistrosReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    async identities(operationId, context, paths, signal) {
      if (!isIdentifier(operationId) || !checkContext(context)) invalid("identity context");
      checkIdentityPaths(paths);
      const body = { type: "identity", operationId, ...context, paths: [...paths] };
      const parse = (r: Body): IdentityReply[] | WalkStop | undefined => {
        const reply = IdentityListReply.safeParse(r);
        if (!reply.success) return undefined;
        if ("deadline" in reply.data) return DEADLINE;
        return reply.data.identities.length === paths.length ? reply.data.identities : undefined;
      };
      return ask("process", body, parse, { signal, value: CANCELED });
    },

    async fileFacts(request, signal) {
      checkFileFacts(request);
      const { operationId, contextKind, gitInstallationId, repositoryId, digest, files, content, detail, stream } = request;
      const body = {
        type: "fileFacts",
        operationId,
        contextKind,
        gitInstallationId,
        repositoryId,
        digest,
        files: files.map(({ root, path }) => ({ root, path: [...path] })),
        ...(content === undefined ? {} : { content }),
        ...(detail === undefined ? {} : { detail }),
        ...(stream === undefined ? {} : { stream }),
      };
      const parse = (r: Body): FileFact[] | WalkStop | undefined => {
        const reply = FileFactsReply.safeParse(r);
        if (!reply.success) return undefined;
        if ("deadline" in reply.data) return DEADLINE;
        return reply.data.facts.length === files.length && reply.data.facts.every((fact, i) => factFits(request, fact, files[i]!.path.length)) ? reply.data.facts : undefined;
      };
      return ask("process", body, parse, { signal, value: CANCELED });
    },

    async indexedFileFacts(request, signal) {
      checkFileFacts(request, true);
      const { operationId, contextKind, gitInstallationId, repositoryId, digest, files, index } = request;
      const body = { type: "fileFacts", operationId, contextKind, gitInstallationId, repositoryId, digest, files: files.map(({ root, path }) => ({ root, path: [...path] })), index: { ...index } };
      const parse = (r: Body): { facts: FileFact[]; index: WslIndexResult } | WalkStop | undefined => {
        const reply = FileFactsReply.safeParse(r);
        if (!reply.success) return undefined;
        if ("deadline" in reply.data) return DEADLINE;
        const { facts, index: result } = reply.data;
        const fit = facts.length === files.length && facts.every((fact, i) => factFits(request, fact, files[i]!.path.length));
        return fit && result !== undefined && indexFits(result, index.sharedIndex) ? { facts, index: result } : undefined;
      };
      return ask("process", body, parse, { signal, value: CANCELED });
    },

    async wslFiles(request, signal) {
      checkWslFiles(request);
      const body = { type: "wslFiles", ...structuredClone(request) };
      const parse = (r: Body): WslFileResult[] | WalkStop | undefined => {
        const reply = WslFilesReply.safeParse(r);
        if (!reply.success) return undefined;
        if ("deadline" in reply.data) return DEADLINE;
        return wslResultsFit(request, reply.data.results) ? reply.data.results : undefined;
      };
      return ask("process", body, parse, { signal, value: CANCELED });
    },

    async lingeringCount(operationId, commonDirectory) {
      if (!isIdentifier(operationId) || !isChannelPath(commonDirectory)) invalid("lingering count");
      return ask<number | WalkDeadline>("process", { type: "lingeringCount", operationId, commonDirectory }, (r) => {
        const reply = LingeringCountReply.safeParse(r);
        if (!reply.success) return undefined;
        return "deadline" in reply.data ? DEADLINE : reply.data.count;
      });
    },

    async register(request) {
      const permits = checkRegister(request);
      return ask<RegisterReply | WalkDeadline>("process", { type: "register", ...request }, (r) => {
        const reply = RegisterReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        const data = reply.data;
        if ("deadline" in data) return DEADLINE;
        // Contract §6 "Process replies": only a registration with `confirm: true` gets another result. Only the Git form gets `another`.
        if (data.result === "approved") return { result: "approved" };
        if (permits === "approved") return undefined;
        if ("bootstrapId" in data) return permits === "confirm" ? { result: "another", bootstrapId: data.bootstrapId, executablePath: data.executablePath } : undefined;
        return { result: "declined" };
      });
    },

    async resolveGit(request) {
      checkResolveGit(request);
      return ask<{ bootstrapId: string } | WalkDeadline>("process", { type: "resolveGit", ...request }, (r) => {
        const reply = ResolveGitReply.safeParse(r);
        if (!reply.success) return undefined;
        return "deadline" in reply.data ? DEADLINE : { bootstrapId: reply.data.bootstrapId };
      });
    },

    release(target) {
      checkRelease(target);
      send("process", { type: "release", ...target });
    },

    closeJob(operationId) {
      if (!isIdentifier(operationId)) invalid("closeJob");
      send("process", { type: "closeJob", operationId });
      diagnostics.clear(operationId);
    },

    async started(frame) {
      checkStarted(frame);
      return ask<StartedReply | WalkDeadline>("mutation", { type: "started", ...frame }, (r) => {
        const reply = StartedReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        if ("deadline" in reply.data) return DEADLINE;
        const { type: _type, callId: _callId, ...parsed } = reply.data;
        return parsed;
      });
    },

    ended(operationId, endProcesses) {
      if (!isIdentifier(operationId) || typeof endProcesses !== "boolean") invalid("ended");
      send("mutation", { type: "ended", operationId, endProcesses });
      diagnostics.clear(operationId);
    },

    resolved(markerId) {
      if (!isIdentifier(markerId)) invalid("resolved");
      send("mutation", { type: "resolved", markerId });
    },

    async trust(request) {
      checkTrust(request);
      return ask<TrustReply | WalkDeadline>("trust", { ...request }, (r): TrustReply | WalkDeadline | undefined => {
        if (request.type === "revoke") {
          const reply = RevokeReply.safeParse(r);
          if (!reply.success) return undefined;
          return "deadline" in reply.data ? DEADLINE : { endedProcesses: reply.data.endedProcesses };
        }
        if (request.type === "confirmRun") {
          const reply = ConfirmRunReply.safeParse(r);
          if (!reply.success) return undefined;
          return reply.data.result === "approved" ? { result: "approved" } : { result: "declined" };
        }
        const reply = ConfirmReply.safeParse(r);
        if (!reply.success) return undefined;
        if (reply.data.result === "declined") return { result: "declined" };
        if (!reply.data.stored) return { result: "approved", stored: false };
        return { result: "approved", stored: true, record: reply.data.record };
      });
    },

    // Feature 004 contract Δ3 `revealPath`: a walk, so an abort sends `cancel`. Each failure arrives as a `refused` frame.
    // Feature 005 contract Δ6: a walk that finds no entry replies `absent`.
    async reveal(request, signal) {
      checkSyncRequest("reveal", request);
      const parse = (r: Body): "shown" | "absent" | undefined => (RevealReply.safeParse(r).success ? "shown" : RevealAbsentReply.safeParse(r).success ? "absent" : undefined);
      return ask<"shown" | "absent" | WalkStop>("process", { type: "reveal", ...request }, parse, { signal, value: CANCELED });
    },

    // Feature 005 contract Δ6 `fileDelete`: a walk, so an abort sends `cancel`. Every request gets one reply, also after `cancel`,
    // so the call waits for it within the walk deadline. No reply by then gives `canceled`.
    async fileDelete(request, signal) {
      checkSyncRequest("fileDelete", request);
      const parse = (r: Body): FileDeleteReply | undefined => {
        const reply = FileDeleteReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        if ("result" in reply.data) return { result: reply.data.result };
        const { entries, folders } = reply.data;
        return entries.length === request.entries.length && folders.length === request.folders.length ? { entries, folders } : undefined;
      };
      return ask<FileDeleteReply | WalkStop>("process", { type: "fileDelete", ...structuredClone(request) }, parse, { signal, value: CANCELED, wait: GIT_PROCESS_DEADLINE_MS });
    },

    // Feature 005 contract Δ6 `fileReplace`: as `fileDelete`.
    async fileReplace(request, signal) {
      checkSyncRequest("fileReplace", request);
      const parse = (r: Body): FileReplaceReply | undefined => {
        const reply = FileReplaceReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        // Feature 008 contract Δ16: an ignore target keeps its 005 replies. The `working` forms are no reply to it.
        if ("folders" in result || (result.result === "refused" && result.reason !== "not-regular")) return undefined;
        if (result.result === "error" && !(FILE_FACT_ERRORS as readonly string[]).includes(result.code)) return undefined;
        return result as FileReplaceReply;
      };
      return ask<FileReplaceReply | WalkStop>("process", { type: "fileReplace", ...request }, parse, { signal, value: CANCELED, wait: GIT_PROCESS_DEADLINE_MS });
    },

    // Feature 008 contract Δ6 `fileReplace` `working`: the size rule of contract Δ3 sets the wait for the reply.
    async fileReplaceWorking(request, signal) {
      checkSyncRequest("fileReplace", request);
      const parse = (r: Body): WorkingReplaceReply | undefined => {
        const reply = FileReplaceReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      };
      const sizes = (request.expected === "absent" ? 0 : request.expected.size) + (request.source?.size ?? 0);
      return ask<WorkingReplaceReply | WalkStop>("process", { type: "fileReplace", ...structuredClone(request) }, parse, { signal, value: CANCELED, wait: sizeDeadlineMs(sizes) });
    },

    async tempRemove(request, signal) {
      checkSyncRequest("tempRemove", request);
      const parse = (r: Body): TempRemoveReply | undefined => {
        const reply = TempRemoveReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      };
      return ask<TempRemoveReply | WalkStop>("process", { type: "tempRemove", ...structuredClone(request) }, parse, { signal, value: CANCELED, wait: sizeDeadlineMs(request.expected.size) });
    },

    // Feature 005 contract Δ6 `shadow`: the shell creates the folder at once, so the call has no cancel.
    async shadow(request) {
      checkSyncRequest("shadow", request);
      return ask<ShadowReply>("process", { type: "shadow", ...request }, (r) => {
        const reply = ShadowReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // 001 contract §6 "Index publication": the rename runs after the walk, so the call has no cancel.
    async indexPublish(request) {
      checkSyncRequest("indexPublish", request);
      return ask<IndexPublishReply | WalkDeadline>("process", { type: "indexPublish", ...structuredClone(request) }, (r) => {
        const reply = IndexPublishReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        if ("deadline" in reply.data) return DEADLINE;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 013 contract Δ4: the shell can show the Open with dialog, so the call waits for its one reply and has no cancel.
    async shellOpen(request) {
      checkSyncRequest("shellOpen", request);
      return ask("process", { type: "shellOpen", ...request }, (r) => {
        const reply = ShellOpenReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 018 contract Δ2.
    async openTerminal(request) {
      checkSyncRequest("openTerminal", request);
      return ask("process", { type: "openTerminal", ...request }, (r) => {
        const reply = OpenTerminalReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    async openFolder(request) {
      checkSyncRequest("openFolder", request);
      return ask("process", { type: "openFolder", ...request }, (r) => {
        const reply = OpenFolderReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 013 contract Δ4 Save as frames. The service ends the action with `saveClose`. Only `saveOpen` has a cancel (T093).
    async saveOpen(request, signal) {
      checkSyncRequest("saveOpen", request);
      const parse = (r: Body): SaveOpenResult | WalkStop | undefined => {
        const reply = SaveOpenReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      };
      return ask("process", { type: "saveOpen", ...structuredClone(request) }, parse, { signal, value: CANCELED });
    },

    async saveWrite(request) {
      checkSyncRequest("saveWrite", request);
      return ask("process", { type: "saveWrite", ...request }, (r) => {
        const reply = SaveWriteReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // `done` gets `saved`, and `cancel` gets `removed`.
    async saveClose(request) {
      checkSyncRequest("saveClose", request);
      return ask("process", { type: "saveClose", ...request }, (r) => {
        const reply = SaveCloseReply.safeParse(r);
        if (!reply.success || reply.data.result !== (request.end === "done" ? "saved" : "removed")) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 013 contract Δ4 `fileMove`: one rename, so the call waits for its one reply and has no cancel.
    async fileMove(request) {
      checkSyncRequest("fileMove", request);
      return ask("process", { type: "fileMove", ...structuredClone(request) }, (r) => {
        const reply = FileMoveReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 022 contract Δ5 `keyFiles`: one settings write, so the call waits for its one reply and has no cancel.
    async keyFiles(request) {
      checkSyncRequest("keyFiles", request);
      return ask("process", { type: "keyFiles", ...structuredClone(request) }, (r) => {
        const reply = KeyFilesReply.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 003 contract Δ6: the shell waits up to 30 s for Pageant, so the call has no cancel.
    async pageant(request) {
      checkPageant(request);
      return ask<PageantReply>("process", { type: "pageant", ...request }, (r) => {
        const reply = PageantReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 004 contract Δ6: only the reply to the `worktreeAdd` form carries `path`.
    async destinationFacts(request) {
      checkSyncRequest("destinationFacts", request);
      return ask<DestinationFactsReply | WorktreeAddFactsReply>("process", { type: "destinationFacts", ...request }, (r) => {
        const reply = DestinationFactsReplySchema.safeParse(r);
        if (!reply.success || "path" in reply.data !== "bootstrapId" in request) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    async terminal(request) {
      checkSyncRequest("terminal", request);
      return ask<TerminalReply>("process", { type: "terminal", ...request }, (r) => {
        const reply = TerminalReplySchema.safeParse(r);
        if (!reply.success) return undefined;
        const { type: _type, callId: _callId, ...result } = reply.data;
        return result;
      });
    },

    // Feature 027 contract Δ3: the shell facts of data-model §5. No reply within READ_DEADLINE_MS gives `failed`.
    async networkFacts() {
      checkSyncRequest("networkFacts", {});
      return ask<NetworkFacts>(
        "process",
        { type: "networkFacts" },
        (r) => {
          const reply = NetworkFactsReplySchema.safeParse(r);
          if (!reply.success) return undefined;
          const { type: _type, callId: _callId, ...result } = reply.data;
          return result;
        },
        { signal: AbortSignal.timeout(READ_DEADLINE_MS), value: { failed: true } },
      );
    },

    // Returns false for a frame that breaks the reply shape. A reply without a pending call is dropped.
    receive(frame) {
      const body = frame[frame.kind];
      if (Object.keys(frame).length !== 2 || !isObject(body) || !isIdentifier(body.callId)) return false;
      const call = pending.get(body.callId);
      return call ? call.handle(frame.kind, body) : true;
    },
  };
}
