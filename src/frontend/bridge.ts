// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
// Type-only imports keep zod out of the renderer bundle.
import type { ProgressEvent, RequestOf, Response } from "../contracts/envelope";
import type { OperationName } from "../contracts/operations";

export type BridgeResponse = Response;
export type { ProgressEvent };
export type OnProgress = (event: ProgressEvent) => void;
/** Feature 006 contract Δ1: the `readDictionary` result. `bytes` views the received buffer, so a transfer moves it without a copy. */
export type DictionaryChunk = { size: number; bytes: Uint8Array<ArrayBuffer> };

// Feature 006 contract Δ1: a `readDictionary` success is the raw body: the file size as a 4-byte little-endian integer, then the chunk bytes.
const chunkOf = (body: ArrayBuffer): DictionaryChunk | undefined => (body.byteLength < 4 ? undefined : { size: new DataView(body).getUint32(0, true), bytes: new Uint8Array(body, 4) });

// The envelope fields that a caller supplies: the repository target and the payload (contract §2).
type Target<K extends OperationName> = Omit<RequestOf<K>, "version" | "sessionId" | "requestId" | "operation" | "payload">;
type Payload<K extends OperationName> = RequestOf<K>["payload"];
// TypeScript checks excess keys only in object literals. A target key outside the contract becomes `never`, so a variable with that key fails too.
type Exact<K extends OperationName, T> = T & Record<Exclude<keyof T, keyof Target<K>>, never>;

const encoder = new TextEncoder();

// `onSessionChange` runs after a `service-session` event, when the bridge holds the new session.
// `onTextScale` gets the payload of each `text-scale` event.
// `onBackgroundFetch` gets the payload of each `background-fetch` event. The shell checked it against `event.schema.json` (feature 027 contract Δ1).
export function createBridge(onSessionChange?: () => void, onTextScale?: (value: unknown) => void, onBackgroundFetch?: (event: unknown) => void) {
  const pending = new Map<string, { resolve: (response: BridgeResponse) => void; onProgress?: OnProgress; operationId?: string }>();

  function send(operation: OperationName, envelope: Record<string, unknown>, onProgress?: OnProgress): Promise<BridgeResponse> {
    const requestId = crypto.randomUUID();
    const request = { version: 1, ...envelope, requestId, operation };
    return new Promise((resolve) => {
      pending.set(requestId, { resolve, onProgress });
      // Contract §1 "Renderer request body": the raw UTF-8 JSON bytes, never a JSON invoke body.
      // Contract §9: a shell that cannot take the request gives `SERVICE_UNAVAILABLE`, which is always `rejected`.
      invoke(command(operation), encoder.encode(JSON.stringify(request))).then(
        (response) =>
          settle(requestId, operation === "readDictionary" && response instanceof ArrayBuffer ? { requestId, state: "succeeded", result: chunkOf(response) } : (response as BridgeResponse)),
        () => settle(requestId, { requestId, state: "rejected", code: "SERVICE_UNAVAILABLE" }),
      );
    });
  }

  function settle(requestId: string, response: BridgeResponse) {
    const waiting = pending.get(requestId);
    pending.delete(requestId);
    // Contract §2: a response carries the issued `operationId`. A shell or bridge response cannot know it.
    const operationId = response.operationId ?? waiting?.operationId;
    waiting?.resolve(operationId === undefined ? response : { ...response, operationId });
  }

  const readSession = () =>
    send("currentSession", { payload: {} }).then((response) => {
      const result = response.result as { sessionId?: unknown } | undefined;
      return response.state === "succeeded" && typeof result?.sessionId === "string" ? result.sessionId : undefined;
    });

  // Contract §2: the page calls `currentSession` at load and after each `service-session` event.
  // The subscriptions start before the first `currentSession` call. A failed subscription still lets requests run.
  const subscriptions = [
    listen("service-session", () => {
      session = readSession();
      void session.then(() => onSessionChange?.());
    }),
    // Contract §2: a service exit makes each request without a terminal response State unknown.
    listen("service-stopped", () => {
      for (const requestId of [...pending.keys()]) settle(requestId, { requestId, state: "unknown", code: "STATE_UNKNOWN" });
    }),
    // Contract §2: the bridge routes each progress event by `requestId`. An event without a pending request is dropped.
    listen<ProgressEvent | null>("operation-progress", ({ payload: event }) => {
      const waiting = typeof event?.requestId === "string" ? pending.get(event.requestId) : undefined;
      if (!event || !waiting) return;
      waiting.operationId = event.operationId;
      waiting.onProgress?.(event);
    }),
    // Contract §2: the Windows text scale factor after each `TextScaleFactorChanged` event.
    listen<unknown>("text-scale", ({ payload }) => onTextScale?.(payload)),
    // Feature 027 contract Δ1: the data-model §4 `backgroundFetch` event.
    listen<unknown>("background-fetch", ({ payload }) => onBackgroundFetch?.(payload)),
  ];
  for (const subscription of subscriptions) subscription.catch(() => {});
  let session = readSession();

  async function call<K extends OperationName>(operation: K, target: Target<K>, payload: Payload<K>, onProgress?: OnProgress): Promise<BridgeResponse> {
    const sessionId = await session;
    if (sessionId === undefined) return { requestId: null, state: "rejected", code: "SERVICE_UNAVAILABLE" };
    return send(operation, { sessionId, ...target, payload }, onProgress);
  }

  // The operations that open a native picker. The shell sends them to the service only after the picker closes, so the first progress event ends the picker.
  // A second picker request sends nothing and gives `canceled`, as a canceled picker does.
  let picker: object | null = null;
  async function pick<K extends "chooseGit" | "chooseRepository" | "chooseSyncPath" | "chooseCloneParent" | "chooseWorktreeFolder" | "importDictionary" | "saveFiles" | "saveTextFile" | "clone">(operation: K, payload: Payload<K>, onProgress?: OnProgress): Promise<BridgeResponse> {
    if (picker !== null) return { requestId: null, state: "canceled" };
    const mine = (picker = {});
    const closed = () => {
      if (picker === mine) picker = null;
    };
    const response = await call(operation, {} as Target<K>, payload, (event) => {
      closed();
      onProgress?.(event);
    });
    closed();
    return response;
  }

  return {
    getEnvironment: (onProgress?: OnProgress) => call("getEnvironment", {}, {}, onProgress),
    chooseGit: (onProgress?: OnProgress) => pick("chooseGit", {}, onProgress),
    chooseRepository: (onProgress?: OnProgress) => pick("chooseRepository", {}, onProgress),
    restoreWorkspace: (onProgress?: OnProgress) => call("restoreWorkspace", {}, {}, onProgress),
    listRecentRepositories: (onProgress?: OnProgress) => call("listRecentRepositories", {}, {}, onProgress),
    openRecentRepository: (payload: Payload<"openRecentRepository">, onProgress?: OnProgress) => call("openRecentRepository", {}, payload, onProgress),
    removeRecentRepository: (payload: Payload<"removeRecentRepository">, onProgress?: OnProgress) => call("removeRecentRepository", {}, payload, onProgress),
    readWorkspace: <T extends Target<"readWorkspace">>(target: Exact<"readWorkspace", T>, payload: Payload<"readWorkspace">, onProgress?: OnProgress) => call("readWorkspace", target, payload, onProgress),
    readEntries: <T extends Target<"readEntries">>(target: Exact<"readEntries", T>, payload: Payload<"readEntries">, onProgress?: OnProgress) => call("readEntries", target, payload, onProgress),
    openHistory: <T extends Target<"openHistory">>(target: Exact<"openHistory", T>, payload: Payload<"openHistory">, onProgress?: OnProgress) => call("openHistory", target, payload, onProgress),
    loadHistory: <T extends Target<"loadHistory">>(target: Exact<"loadHistory", T>, payload: Payload<"loadHistory">, onProgress?: OnProgress) => call("loadHistory", target, payload, onProgress),
    readHistoryRows: <T extends Target<"readHistoryRows">>(target: Exact<"readHistoryRows", T>, payload: Payload<"readHistoryRows">, onProgress?: OnProgress) => call("readHistoryRows", target, payload, onProgress),
    searchHistory: <T extends Target<"searchHistory">>(target: Exact<"searchHistory", T>, payload: Payload<"searchHistory">, onProgress?: OnProgress) => call("searchHistory", target, payload, onProgress),
    closeHistory: <T extends Target<"closeHistory">>(target: Exact<"closeHistory", T>, payload: Payload<"closeHistory">, onProgress?: OnProgress) => call("closeHistory", target, payload, onProgress),
    readRefs: <T extends Target<"readRefs">>(target: Exact<"readRefs", T>, onProgress?: OnProgress) => call("readRefs", target, {}, onProgress),
    readComparison: <T extends Target<"readComparison">>(target: Exact<"readComparison", T>, payload: Payload<"readComparison">, onProgress?: OnProgress) =>
      call("readComparison", target, payload, onProgress),
    readTrust: <T extends Target<"readTrust">>(target: Exact<"readTrust", T>, onProgress?: OnProgress) => call("readTrust", target, {}, onProgress),
    approveTrust: <T extends Target<"approveTrust">>(target: Exact<"approveTrust", T>, payload: Payload<"approveTrust">, onProgress?: OnProgress) => call("approveTrust", target, payload, onProgress),
    revokeTrust: <T extends Target<"revokeTrust">>(target: Exact<"revokeTrust", T>, payload: Payload<"revokeTrust">, onProgress?: OnProgress) => call("revokeTrust", target, payload, onProgress),
    applyHunk: <T extends Target<"applyHunk">>(target: Exact<"applyHunk", T>, payload: Payload<"applyHunk">, onProgress?: OnProgress) => call("applyHunk", target, payload, onProgress),
    applyFile: <T extends Target<"applyFile">>(target: Exact<"applyFile", T>, payload: Payload<"applyFile">, onProgress?: OnProgress) => call("applyFile", target, payload, onProgress),
    reviewCommit: <T extends Target<"reviewCommit">>(target: Exact<"reviewCommit", T>, payload: Payload<"reviewCommit">, onProgress?: OnProgress) => call("reviewCommit", target, payload, onProgress),
    commit: <T extends Target<"commit">>(target: Exact<"commit", T>, payload: Payload<"commit">, onProgress?: OnProgress) => call("commit", target, payload, onProgress),
    // Feature 020 contract Δ4 to Δ7.
    readCommitIdentity: <T extends Target<"readCommitIdentity">>(target: Exact<"readCommitIdentity", T>, onProgress?: OnProgress) => call("readCommitIdentity", target, {}, onProgress),
    readEarlierMessages: <T extends Target<"readEarlierMessages">>(target: Exact<"readEarlierMessages", T>, onProgress?: OnProgress) => call("readEarlierMessages", target, {}, onProgress),
    readCommitTemplate: <T extends Target<"readCommitTemplate">>(target: Exact<"readCommitTemplate", T>, payload: Payload<"readCommitTemplate">, onProgress?: OnProgress) =>
      call("readCommitTemplate", target, payload, onProgress),
    readFixupTarget: <T extends Target<"readFixupTarget">>(target: Exact<"readFixupTarget", T>, payload: Payload<"readFixupTarget">, onProgress?: OnProgress) => call("readFixupTarget", target, payload, onProgress),
    reviewSubmodules: <T extends Target<"reviewSubmodules">>(target: Exact<"reviewSubmodules", T>, payload: Payload<"reviewSubmodules">, onProgress?: OnProgress) =>
      call("reviewSubmodules", target, payload, onProgress),
    updateSubmodules: <T extends Target<"updateSubmodules">>(target: Exact<"updateSubmodules", T>, payload: Payload<"updateSubmodules">, onProgress?: OnProgress) =>
      call("updateSubmodules", target, payload, onProgress),
    cancel: (payload: Payload<"cancel">, onProgress?: OnProgress) => call("cancel", {}, payload, onProgress),
    getOperation: (payload: Payload<"getOperation">, onProgress?: OnProgress) => call("getOperation", {}, payload, onProgress),
    requestClose: (payload: Payload<"requestClose">, onProgress?: OnProgress) => call("requestClose", {}, payload, onProgress),
    // Contract §3: both `currentSession` results carry `textScale`.
    currentSession: (onProgress?: OnProgress) => send("currentSession", { payload: {} }, onProgress),
    dismissRecoveryMarker: (payload: Payload<"dismissRecoveryMarker">, onProgress?: OnProgress) => call("dismissRecoveryMarker", {}, payload, onProgress),
    // Feature 003 contract Δ1.
    readTracking: <T extends Target<"readTracking">>(target: Exact<"readTracking", T>, onProgress?: OnProgress) => call("readTracking", target, {}, onProgress),
    reviewSync: <T extends Target<"reviewSync">>(target: Exact<"reviewSync", T>, payload: Payload<"reviewSync">, onProgress?: OnProgress) => call("reviewSync", target, payload, onProgress),
    sync: <T extends Target<"sync">>(target: Exact<"sync", T>, payload: Payload<"sync">, onProgress?: OnProgress) => call("sync", target, payload, onProgress),
    clone: (payload: Payload<"clone">, onProgress?: OnProgress) => (payload.keyFile === "picked" ? pick("clone", payload, onProgress) : call("clone", {}, payload, onProgress)),
    connectInTerminal: <T extends Target<"connectInTerminal">>(target: Exact<"connectInTerminal", T>, payload: Payload<"connectInTerminal">, onProgress?: OnProgress) =>
      call("connectInTerminal", target, payload, onProgress),
    readSyncSettings: (onProgress?: OnProgress) => call("readSyncSettings", {}, {}, onProgress),
    setSshClient: (payload: Payload<"setSshClient">, onProgress?: OnProgress) => call("setSshClient", {}, payload, onProgress),
    setDefaultPullAction: (payload: Payload<"setDefaultPullAction">, onProgress?: OnProgress) => call("setDefaultPullAction", {}, payload, onProgress),
    chooseSyncPath: (payload: Payload<"chooseSyncPath">, onProgress?: OnProgress) => pick("chooseSyncPath", payload, onProgress),
    clearSyncPath: (payload: Payload<"clearSyncPath">, onProgress?: OnProgress) => call("clearSyncPath", {}, payload, onProgress),
    launchPuttygen: (onProgress?: OnProgress) => call("launchPuttygen", {}, {}, onProgress),
    chooseCloneParent: (onProgress?: OnProgress) => pick("chooseCloneParent", {}, onProgress),
    // Feature 004 contract Δ1.
    readBranches: <T extends Target<"readBranches">>(target: Exact<"readBranches", T>, onProgress?: OnProgress) => call("readBranches", target, {}, onProgress),
    readWorktrees: <T extends Target<"readWorktrees">>(target: Exact<"readWorktrees", T>, onProgress?: OnProgress) => call("readWorktrees", target, {}, onProgress),
    readGitSettings: <T extends Target<"readGitSettings">>(target: Exact<"readGitSettings", T>, onProgress?: OnProgress) => call("readGitSettings", target, {}, onProgress),
    reviewWorkbench: <T extends Target<"reviewWorkbench">>(target: Exact<"reviewWorkbench", T>, payload: Payload<"reviewWorkbench">, onProgress?: OnProgress) =>
      call("reviewWorkbench", target, payload, onProgress),
    runWorkbench: <T extends Target<"runWorkbench">>(target: Exact<"runWorkbench", T>, payload: Payload<"runWorkbench">, onProgress?: OnProgress) => call("runWorkbench", target, payload, onProgress),
    applyFiles: <T extends Target<"applyFiles">>(target: Exact<"applyFiles", T>, payload: Payload<"applyFiles">, onProgress?: OnProgress) => call("applyFiles", target, payload, onProgress),
    openWorktree: (payload: Payload<"openWorktree">, onProgress?: OnProgress) => call("openWorktree", {}, payload, onProgress),
    revealPath: (payload: Payload<"revealPath">, onProgress?: OnProgress) => call("revealPath", {}, payload, onProgress),
    setSwitchChoice: (payload: Payload<"setSwitchChoice">, onProgress?: OnProgress) => call("setSwitchChoice", {}, payload, onProgress),
    chooseWorktreeFolder: (payload: Payload<"chooseWorktreeFolder">, onProgress?: OnProgress) => pick("chooseWorktreeFolder", payload, onProgress),
    // Feature 005 contract Δ1.
    readCommitChanges: <T extends Target<"readCommitChanges">>(target: Exact<"readCommitChanges", T>, payload: Payload<"readCommitChanges">, onProgress?: OnProgress) =>
      call("readCommitChanges", target, payload, onProgress),
    readCommitFile: <T extends Target<"readCommitFile">>(target: Exact<"readCommitFile", T>, payload: Payload<"readCommitFile">, onProgress?: OnProgress) =>
      call("readCommitFile", target, payload, onProgress),
    readBlame: <T extends Target<"readBlame">>(target: Exact<"readBlame", T>, payload: Payload<"readBlame">, onProgress?: OnProgress) => call("readBlame", target, payload, onProgress),
    readIgnoreFile: <T extends Target<"readIgnoreFile">>(target: Exact<"readIgnoreFile", T>, payload: Payload<"readIgnoreFile">, onProgress?: OnProgress) =>
      call("readIgnoreFile", target, payload, onProgress),
    previewIgnore: <T extends Target<"previewIgnore">>(target: Exact<"previewIgnore", T>, payload: Payload<"previewIgnore">, onProgress?: OnProgress) =>
      call("previewIgnore", target, payload, onProgress),
    openSubmodule: (payload: Payload<"openSubmodule">, onProgress?: OnProgress) => call("openSubmodule", {}, payload, onProgress),
    readSubmoduleChange: <T extends Target<"readSubmoduleChange">>(target: Exact<"readSubmoduleChange", T>, payload: Payload<"readSubmoduleChange">, onProgress?: OnProgress) =>
      call("readSubmoduleChange", target, payload, onProgress),
    readSubmoduleWork: <T extends Target<"readSubmoduleWork">>(target: Exact<"readSubmoduleWork", T>, payload: Payload<"readSubmoduleWork">, onProgress?: OnProgress) =>
      call("readSubmoduleWork", target, payload, onProgress),
    // Feature 014 contract Δ1.
    readTree: <T extends Target<"readTree">>(target: Exact<"readTree", T>, payload: Payload<"readTree">, onProgress?: OnProgress) => call("readTree", target, payload, onProgress),
    readTreeFile: <T extends Target<"readTreeFile">>(target: Exact<"readTreeFile", T>, payload: Payload<"readTreeFile">, onProgress?: OnProgress) =>
      call("readTreeFile", target, payload, onProgress),
    // Feature 006 contract Δ1.
    listDictionaries: (onProgress?: OnProgress) => call("listDictionaries", {}, {}, onProgress),
    readDictionary: (payload: Payload<"readDictionary">, onProgress?: OnProgress) => call("readDictionary", {}, payload, onProgress),
    downloadDictionary: (payload: Payload<"downloadDictionary">, onProgress?: OnProgress) => call("downloadDictionary", {}, payload, onProgress),
    importDictionary: (payload: Payload<"importDictionary">, onProgress?: OnProgress) => pick("importDictionary", payload, onProgress),
    removeDictionary: (payload: Payload<"removeDictionary">, onProgress?: OnProgress) => call("removeDictionary", {}, payload, onProgress),
    setSpelling: (payload: Payload<"setSpelling">, onProgress?: OnProgress) => call("setSpelling", {}, payload, onProgress),
    openLicenceLink: (payload: Payload<"openLicenceLink">, onProgress?: OnProgress) => call("openLicenceLink", {}, payload, onProgress),
    // Feature 007 contracts/release.md §5.
    openReleaseLink: (payload: Payload<"openReleaseLink">, onProgress?: OnProgress) => call("openReleaseLink", {}, payload, onProgress),
    // Feature 013 contract Δ1.
    openDifftool: (payload: Payload<"openDifftool">, onProgress?: OnProgress) => call("openDifftool", {}, payload, onProgress),
    openFile: (payload: Payload<"openFile">, onProgress?: OnProgress) => call("openFile", {}, payload, onProgress),
    saveFiles: (payload: Payload<"saveFiles">, onProgress?: OnProgress) => pick("saveFiles", payload, onProgress),
    // Feature 015 contract Δ1.
    readStashes: <T extends Target<"readStashes">>(target: Exact<"readStashes", T>, onProgress?: OnProgress) => call("readStashes", target, {}, onProgress),
    // Feature 018 contract Δ3.
    checkForUpdate: (onProgress?: OnProgress) => call("checkForUpdate", {}, {}, onProgress),
    readUpdateStatus: (onProgress?: OnProgress) => call("readUpdateStatus", {}, {}, onProgress),
    setUpdateCheck: (payload: Payload<"setUpdateCheck">, onProgress?: OnProgress) => call("setUpdateCheck", {}, payload, onProgress),
    // Feature 018 contract Δ1 and Δ3.
    readCommandLog: (payload: Payload<"readCommandLog">, onProgress?: OnProgress) => call("readCommandLog", {}, payload, onProgress),
    clearCommandLog: (onProgress?: OnProgress) => call("clearCommandLog", {}, {}, onProgress),
    saveTextFile: (payload: Payload<"saveTextFile">, onProgress?: OnProgress) => pick("saveTextFile", payload, onProgress),
    openTerminal: <T extends Target<"openTerminal">>(target: Exact<"openTerminal", T>, onProgress?: OnProgress) => call("openTerminal", target, {}, onProgress),
    openRepositoryFolder: <T extends Target<"openRepositoryFolder">>(target: Exact<"openRepositoryFolder", T>, onProgress?: OnProgress) => call("openRepositoryFolder", target, {}, onProgress),
    reviewPullRequest: <T extends Target<"reviewPullRequest">>(target: Exact<"reviewPullRequest", T>, payload: Payload<"reviewPullRequest">, onProgress?: OnProgress) => call("reviewPullRequest", target, payload, onProgress),
    openPullRequest: <T extends Target<"openPullRequest">>(target: Exact<"openPullRequest", T>, payload: Payload<"openPullRequest">, onProgress?: OnProgress) => call("openPullRequest", target, payload, onProgress),
    readToolSettings: (onProgress?: OnProgress) => call("readToolSettings", {}, {}, onProgress),
    setTerminal: (payload: Payload<"setTerminal">, onProgress?: OnProgress) => call("setTerminal", {}, payload, onProgress),
    setFonts: (payload: Payload<"setFonts">, onProgress?: OnProgress) => call("setFonts", {}, payload, onProgress),
    // Feature 024 contract Δ2.
    readBisect: <T extends Target<"readBisect">>(target: Exact<"readBisect", T>, onProgress?: OnProgress) => call("readBisect", target, {}, onProgress),
    readRebaseRange: <T extends Target<"readRebaseRange">>(target: Exact<"readRebaseRange", T>, payload: Payload<"readRebaseRange">, onProgress?: OnProgress) =>
      call("readRebaseRange", target, payload, onProgress),
    // Feature 022 contract Δ3.
    listRemotes: <T extends Target<"listRemotes">>(target: Exact<"listRemotes", T>, onProgress?: OnProgress) => call("listRemotes", target, {}, onProgress),
    // Feature 027 contract Δ1 and Δ2.
    setBackgroundTarget: (payload: Payload<"setBackgroundTarget">, onProgress?: OnProgress) => call("setBackgroundTarget", {}, payload, onProgress),
    setBackgroundFetch: (payload: Payload<"setBackgroundFetch">, onProgress?: OnProgress) => call("setBackgroundFetch", {}, payload, onProgress),
    // Feature 019 contract Δ3 and Δ5.
    resolveRevision: <T extends Target<"resolveRevision">>(target: Exact<"resolveRevision", T>, payload: Payload<"resolveRevision">, onProgress?: OnProgress) => call("resolveRevision", target, payload, onProgress),
    findHistoryRow: <T extends Target<"findHistoryRow">>(target: Exact<"findHistoryRow", T>, payload: Payload<"findHistoryRow">, onProgress?: OnProgress) => call("findHistoryRow", target, payload, onProgress),
    // Feature 026 contract Δ1, Δ2.
    searchFiles: <T extends Target<"searchFiles">>(target: Exact<"searchFiles", T>, payload: Payload<"searchFiles">, onProgress?: OnProgress) => call("searchFiles", target, payload, onProgress),
    readWorkingFile: <T extends Target<"readWorkingFile">>(target: Exact<"readWorkingFile", T>, payload: Payload<"readWorkingFile">, onProgress?: OnProgress) =>
      call("readWorkingFile", target, payload, onProgress),
    // Feature 016 contract Δ3.
    readCompareChanges: <T extends Target<"readCompareChanges">>(target: Exact<"readCompareChanges", T>, payload: Payload<"readCompareChanges">, onProgress?: OnProgress) =>
      call("readCompareChanges", target, payload, onProgress),
  };
}

// Tauri invokes a command by its Rust function name in `src-tauri/build.rs`.
const command = (operation: OperationName) => operation.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
