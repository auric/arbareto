// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 contract Δ4 `checkUpdate`, plan.md D8, research.md R6, and spec FR-032, FR-033, and FR-035.
// Notify-only: the check reads one release list and returns a version. It downloads, installs, and runs nothing.

import { rootCertificates } from "node:tls";
import { RELEASE_LIST_BYTES, ReleaseEntry, UPDATE_CHECK_DEADLINE_MS, type CheckUpdateRequest, type UpdateCheckResult } from "../contracts/update-check";

// Bun `fetch` with the 006 FR-010 request options, as `DictionaryFetch`.
export type UpdateFetch = (url: string, init: RequestInit & { proxy: false; tls: { rejectUnauthorized: true; ca: readonly string[] } }) => Promise<Response>;

// GitHub REST "List releases", API version 2022-11-28. The User-Agent names no version (research.md R6).
export const RELEASE_HEADERS = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Arbareto" } as const;
const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const failed = (code: Extract<UpdateCheckResult, { result: "failed" }>["code"], status?: number): UpdateCheckResult => ({ result: "failed", code, ...(status === undefined ? {} : { status }) });
// The parts can exceed the safe integer range, so the order uses BigInt.
const parts = (version: string): bigint[] => version.split(".").map((p) => BigInt(p));
const above = (a: bigint[], b: bigint[]): boolean => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
};

// GitHub REST "Using pagination": a list with more pages has a `Link` header with the relation `next` (RFC 8288). A URL in `<>` is no parameter.
const hasNextPage = (response: Response): boolean => /;\s*rel\s*=\s*(?:"[^"]*\bnext\b|next\b)/i.test((response.headers.get("link") ?? "").replace(/<[^>]*>/g, ""));

// Byte `RELEASE_LIST_BYTES + 1` cancels the stream.
async function bounded(response: Response): Promise<Uint8Array | "TOO_LARGE"> {
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > RELEASE_LIST_BYTES) {
      reader.cancel().catch(() => {});
      return "TOO_LARGE";
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// Spec FR-033: non-draft entries with an exact `v<major>.<minor>.<patch>` tag. A pre-release counts only for a preview build.
export function newestVersion(list: unknown[], preview: boolean): string | null {
  let best: { text: string; parts: bigint[] } | null = null;
  for (const element of list) {
    const entry = ReleaseEntry.safeParse(element);
    if (!entry.success || entry.data.draft || (entry.data.prerelease && !preview)) continue;
    const tag = TAG.exec(entry.data.tag_name);
    if (tag === null) continue;
    const text = `${tag[1]}.${tag[2]}.${tag[3]}`;
    const p = parts(text);
    if (best === null || above(p, best.parts)) best = { text, parts: p };
  }
  return best?.text ?? null;
}

// The caller validated `request` with `CheckUpdateRequest`. `cancel` stops the request. The caller decides the outcome of a cancel.
export async function checkUpdate(
  request: CheckUpdateRequest,
  fetchList: UpdateFetch = (url, init) => fetch(url, init),
  deadlineMs = UPDATE_CHECK_DEADLINE_MS,
  cancel?: AbortSignal,
): Promise<UpdateCheckResult> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), deadlineMs);
  const stop = () => abort.abort();
  if (cancel?.aborted) stop();
  cancel?.addEventListener("abort", stop, { once: true });
  const url = `https://api.github.com/repos/${request.owner}/${request.repository}/releases?per_page=100`;
  try {
    let response: Response;
    try {
      response = await fetchList(url, { method: "GET", headers: { ...RELEASE_HEADERS }, redirect: "manual", proxy: false, tls: { rejectUnauthorized: true, ca: rootCertificates }, signal: abort.signal, keepalive: false });
    } catch {
      return failed(abort.signal.aborted ? "TIMEOUT" : "NETWORK");
    }
    if (response.status !== 200) {
      response.body?.cancel().catch(() => {});
      return response.status >= 300 && response.status <= 399 ? failed("REDIRECT") : failed("HTTP_STATUS", response.status);
    }
    let bytes: Uint8Array | "TOO_LARGE";
    try {
      bytes = await bounded(response);
    } catch {
      return failed(abort.signal.aborted ? "TIMEOUT" : "NETWORK");
    }
    if (bytes === "TOO_LARGE") return failed("TOO_LARGE");
    let list: unknown;
    try {
      list = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      return failed("BAD_RESPONSE");
    }
    if (!Array.isArray(list)) return failed("BAD_RESPONSE");
    const newest = newestVersion(list, request.preview);
    if (newest !== null && above(parts(newest), parts(request.version))) return { result: "available", version: newest };
    // Spec FR-032 allows one request, so an unread page leaves the answer unknown.
    return hasNextPage(response) ? failed("TOO_LARGE") : { result: "upToDate" };
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener("abort", stop);
  }
}
