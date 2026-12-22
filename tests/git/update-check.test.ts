// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T045: the feature 018 update check with an injected `fetch` (contract Δ4, data-model §4 and §5, spec FR-032, FR-033, SC-008).
// No test uses the network. The oracle is the result enum.
// Control mutation: follow redirects. The redirect case turns red.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { checkUpdate, RELEASE_HEADERS, type UpdateFetch } from "../../src/git-service/update-check";

printOrigin("../../src/git-service/update-check.ts", import.meta.dir);

const REQUEST = { owner: "auric", repository: "arbareto", version: "0.1.6", preview: false };
type Seen = { url: string; init: Parameters<UpdateFetch>[1] };

function serve(respond: (init: Parameters<UpdateFetch>[1]) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fetchList: UpdateFetch = async (url, init) => {
    seen.push({ url, init });
    return respond(init);
  };
  return { seen, fetchList };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const release = (tag: string, extra: Record<string, unknown> = {}) => ({ tag_name: tag, draft: false, prerelease: false, html_url: "https://example.invalid/never-used", ...extra });
const check = async (body: unknown, request: Partial<typeof REQUEST> = {}) => checkUpdate({ ...REQUEST, ...request }, serve(() => json(body)).fetchList);

describe("T045 the request (FR-032)", () => {
  test("one GET to the releases list, with the three headers only, no redirect, no proxy, and the bundled roots", async () => {
    const s = serve(() => json([]));
    expect(await checkUpdate(REQUEST, s.fetchList)).toEqual({ result: "upToDate" });
    expect(s.seen).toHaveLength(1);
    const { url, init } = s.seen[0]!;
    expect(url).toBe("https://api.github.com/repos/auric/arbareto/releases?per_page=100");
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({ Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Arbareto" });
    expect(Object.keys(RELEASE_HEADERS)).toHaveLength(3);
    expect({ redirect: init.redirect, proxy: init.proxy, reject: init.tls.rejectUnauthorized, roots: init.tls.ca.length > 0, keepalive: init.keepalive, body: init.body }).toEqual({
      redirect: "manual",
      proxy: false,
      reject: true,
      roots: true,
      keepalive: false,
      body: undefined,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("T045 the compare (FR-033)", () => {
  test.each([
    ["newer", [release("v0.1.7")], { result: "available", version: "0.1.7" }],
    ["newest by numeric order", [release("v0.9.0"), release("v0.10.0"), release("v0.2.0")], { result: "available", version: "0.10.0" }],
    ["same", [release("v0.1.6")], { result: "upToDate" }],
    ["older", [release("v0.1.5"), release("v0.0.9")], { result: "upToDate" }],
    ["draft", [release("v0.2.0", { draft: true })], { result: "upToDate" }],
    ["malformed tag", [release("0.2.0"), release("v0.2"), release("v0.2.0-rc1"), release("v0.2.0 "), release("V0.2.0")], { result: "upToDate" }],
    ["a tag above the version length", [release(`v0.0.${"9".repeat(29)}`), release(`v${"9".repeat(1_000_000)}.0.0`)], { result: "upToDate" }],
    ["the longest version", [release(`v0.2.${"9".repeat(28)}`)], { result: "available", version: `0.2.${"9".repeat(28)}` }],
    ["leading zero", [release("v0.02.0"), release("v00.1.7")], { result: "upToDate" }],
    ["pre-release on a release build", [release("v0.2.0", { prerelease: true })], { result: "upToDate" }],
    ["entries without the typed fields", [{ tag_name: "v0.2.0", draft: "false", prerelease: false }, { tag_name: "v0.3.0" }, null, 7, "v0.4.0"], { result: "upToDate" }],
    ["parts above the safe integer range", [release("v0.1.9007199254740993"), release("v0.1.9007199254740992")], { result: "available", version: "0.1.9007199254740993" }],
  ] as const)("%s", async (_name, list, expected) => expect(await check(list)).toEqual(expected));

  test("a pre-release counts for a preview build", async () => {
    expect(await check([release("v0.2.0", { prerelease: true })], { preview: true })).toEqual({ result: "available", version: "0.2.0" });
  });
});

describe("T065 a list with more pages (FR-033)", () => {
  const PAGE = "https://api.github.com/repositories/1/releases?per_page=100&page=2";
  const FULL = Array.from({ length: 100 }, (_, i) => release(`v0.2.${i}`, { prerelease: true }));
  const paged = async (body: unknown, link: string | null) => {
    const s = serve(() => new Response(JSON.stringify(body), { headers: link === null ? {} : { Link: link } }));
    const result = await checkUpdate(REQUEST, s.fetchList);
    expect(s.seen).toHaveLength(1);
    return result;
  };

  test("a full page without a newer release and with a next page gives TOO_LARGE, never upToDate", async () => {
    expect(await paged(FULL, `<${PAGE}>; rel="next", <${PAGE}>; rel="last"`)).toEqual({ result: "failed", code: "TOO_LARGE" });
    expect(await paged(FULL, `<${PAGE}>; title="a"; rel=next`)).toEqual({ result: "failed", code: "TOO_LARGE" });
  });

  test("100 releases above 1 MiB with a newer version give available", async () => {
    const list = [...FULL.slice(1), release("v0.1.7")].map((r) => ({ ...r, body: "x".repeat(13_000) }));
    expect(list).toHaveLength(100);
    expect(JSON.stringify(list).length).toBeGreaterThan(1_048_576);
    expect(await paged(list, null)).toEqual({ result: "available", version: "0.1.7" });
  });

  test("a full page that is the whole list gives upToDate", async () => {
    expect(await paged(FULL, null)).toEqual({ result: "upToDate" });
    expect(await paged(FULL, `<https://example.invalid/a;rel=next>; rel="deprecation"`)).toEqual({ result: "upToDate" });
  });

  test("a newer release on the first page is available, also with a next page", async () => {
    expect(await paged([...FULL.slice(1), release("v0.1.7")], `<${PAGE}>; rel="next"`)).toEqual({ result: "available", version: "0.1.7" });
  });
});

describe("T045 failures (FR-032, SC-008)", () => {
  test.each([301, 302, 303, 307, 308])("HTTP %d gives REDIRECT and no second request", async (status) => {
    const s = serve(() => new Response(null, { status, headers: { Location: "https://example.invalid/elsewhere" } }));
    expect(await checkUpdate(REQUEST, s.fetchList)).toEqual({ result: "failed", code: "REDIRECT" });
    expect(s.seen).toHaveLength(1);
  });

  test.each([403, 404, 429, 500, 204])("HTTP %d gives HTTP_STATUS with the number", async (status) => {
    const s = serve(() => new Response(status === 204 ? null : "[]", { status }));
    expect(await checkUpdate(REQUEST, s.fetchList)).toEqual({ result: "failed", code: "HTTP_STATUS", status });
  });

  test("a transport failure gives NETWORK", async () => {
    const fetchList: UpdateFetch = async () => {
      throw new TypeError("connect failed");
    };
    expect(await checkUpdate(REQUEST, fetchList)).toEqual({ result: "failed", code: "NETWORK" });
  });

  test("the deadline aborts the request and gives TIMEOUT", async () => {
    const s = serve(
      (init) =>
        new Promise<Response>((_, reject) => {
          init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        }),
    );
    expect(await checkUpdate(REQUEST, s.fetchList, 20)).toEqual({ result: "failed", code: "TIMEOUT" });
  }, 5_000);

  test("the deadline also ends a slow body", async () => {
    const s = serve(
      (init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("["));
              init.signal!.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")), { once: true });
            },
          }),
        ),
    );
    expect(await checkUpdate(REQUEST, s.fetchList, 20)).toEqual({ result: "failed", code: "TIMEOUT" });
  }, 5_000);

  test("a body of exactly 4 MiB passes, and a larger body gives TOO_LARGE and cancels the stream at the bound", async () => {
    const exact = `[${" ".repeat(4_194_304 - 2)}]`;
    expect(await checkUpdate(REQUEST, serve(() => new Response(exact)).fetchList)).toEqual({ result: "upToDate" });
    let canceled = false;
    let sent = 0;
    const big = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > 8_000_000) return controller.close();
        const chunk = new Uint8Array(65_536).fill(0x20);
        sent += chunk.length;
        controller.enqueue(chunk);
      },
      cancel() {
        canceled = true;
      },
    });
    expect(await checkUpdate(REQUEST, serve(() => new Response(big)).fetchList)).toEqual({ result: "failed", code: "TOO_LARGE" });
    expect(canceled).toBe(true);
    // The stream can queue chunks of 64 KiB ahead of the reader.
    expect(sent).toBeLessThanOrEqual(4_194_304 + 3 * 65_536);
  });

  test.each([
    ["an object", JSON.stringify({ message: "Not Found" })],
    ["a string", JSON.stringify("v9.9.9")],
    ["no JSON", "<html>"],
    ["an empty body", ""],
  ])("%s gives BAD_RESPONSE", async (_name, body) => {
    expect(await checkUpdate(REQUEST, serve(() => new Response(body)).fetchList)).toEqual({ result: "failed", code: "BAD_RESPONSE" });
  });

  test("bytes that are not UTF-8 give BAD_RESPONSE", async () => {
    expect(await checkUpdate(REQUEST, serve(() => new Response(new Uint8Array([0x5b, 0xff, 0x5d]))).fetchList)).toEqual({ result: "failed", code: "BAD_RESPONSE" });
  });
});
