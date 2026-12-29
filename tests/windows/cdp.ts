// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A small Chrome DevTools Protocol client for the WebView2 page of the installed app. It sends no OS input.
// WebView2 opens the CDP endpoint only with `--remote-debugging-port` in WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS.

// Tauri 2 on Windows serves the frontend from this origin when `useHttpsScheme` is false (src-tauri/tauri.conf.json sets no value).
const PAGE_ORIGIN = "http://tauri.localhost";
// Tauri 2 on Windows sends each `invoke` as a POST to this origin, and the path is the command name. CDP `Network` shows each call.
export const IPC_ORIGIN = "http://ipc.localhost";
const CALL_MS = 10_000;
const POLL_MS = 50;

// The CDP `Input.dispatchKeyEvent` modifier bits.
export const MOD = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 } as const;

// DOM `key` and `code`, the winuser.h virtual-key code, and the text of a key that types one.
const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Enter: { key: "Enter", code: "Enter", vk: 0x0d, text: "\r" },
  Escape: { key: "Escape", code: "Escape", vk: 0x1b },
  Tab: { key: "Tab", code: "Tab", vk: 0x09 },
  Delete: { key: "Delete", code: "Delete", vk: 0x2e },
  Home: { key: "Home", code: "Home", vk: 0x24 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 0x25 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 0x26 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 0x27 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 0x28 },
  F2: { key: "F2", code: "F2", vk: 0x71 },
  F3: { key: "F3", code: "F3", vk: 0x72 },
  F4: { key: "F4", code: "F4", vk: 0x73 },
  F5: { key: "F5", code: "F5", vk: 0x74 },
  F6: { key: "F6", code: "F6", vk: 0x75 },
  F10: { key: "F10", code: "F10", vk: 0x79 },
  ContextMenu: { key: "ContextMenu", code: "ContextMenu", vk: 0x5d },
  a: { key: "a", code: "KeyA", vk: 0x41 },
  b: { key: "b", code: "KeyB", vk: 0x42 },
  d: { key: "d", code: "KeyD", vk: 0x44 },
  e: { key: "e", code: "KeyE", vk: 0x45 },
  f: { key: "f", code: "KeyF", vk: 0x46 },
  g: { key: "g", code: "KeyG", vk: 0x47 },
  s: { key: "s", code: "KeyS", vk: 0x53 },
  r: { key: "r", code: "KeyR", vk: 0x52 },
};
const MODIFIER_KEYS = [
  { bit: MOD.Alt, key: "Alt", code: "AltLeft", vk: 0x12 },
  { bit: MOD.Ctrl, key: "Control", code: "ControlLeft", vk: 0x11 },
  { bit: MOD.Shift, key: "Shift", code: "ShiftLeft", vk: 0x10 },
];

// The parameters of one CDP `Input.dispatchKeyEvent` call.
export type KeyEvent = { type: "rawKeyDown" | "keyDown" | "keyUp"; key: string; code: string; windowsVirtualKeyCode: number; modifiers: number; commands?: string[]; text?: string; unmodifiedText?: string };

// One key press: each held modifier down, the key down and up, then each modifier up in reverse order.
// `commands` names the editing commands that the native key binding gives the key, as CDP needs them.
// `typed` sends a key with text and no modifier as `keyDown`, so Chromium also fires the activation of a focused button (Puppeteer `Keyboard.down`).
export function keyEvents(name: string, modifiers = 0, options: { commands?: string[]; typed?: boolean } = {}): KeyEvent[] {
  const k = KEYS[name];
  if (k === undefined) throw new Error(`no CDP key ${JSON.stringify(name)}`);
  const held = MODIFIER_KEYS.filter((m) => modifiers & m.bit);
  const typed = options.typed === true && k.text !== undefined && modifiers === 0;
  const event = (type: KeyEvent["type"], m: { key: string; code: string; vk: number }, bits: number): KeyEvent => ({ type, key: m.key, code: m.code, windowsVirtualKeyCode: m.vk, modifiers: bits });
  return [
    ...held.map((m) => event("rawKeyDown", m, modifiers)),
    { ...event(typed ? "keyDown" : "rawKeyDown", k, modifiers), ...(options.commands ? { commands: options.commands } : {}), ...(typed ? { text: k.text, unmodifiedText: k.text } : {}) },
    event("keyUp", k, modifiers),
    ...held.toReversed().map((m) => event("keyUp", m, 0)),
  ];
}

// A free loopback TCP port at the moment of the call.
export function freePort(): number {
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = server.port;
  server.stop(true);
  return port;
}

export interface Cdp {
  url: string;
  // `matchMedia` of `prefers-reduced-motion: reduce` in the page at the connection.
  reducedMotion: boolean;
  // `sessionId` names a flat session of an attached target (CDP `Target.setAutoAttach` with `flatten`). `ms` bounds the reply wait (default CALL_MS).
  send(method: string, params?: object, sessionId?: string, ms?: number): Promise<Record<string, unknown>>;
  evaluate<T>(expression: string): Promise<T>;
  // The last value, whether `done` holds or the bound passes.
  poll<T>(expression: string, done: (value: T) => boolean, ms: number): Promise<T>;
  key(name: string, modifiers?: number, commands?: string[]): Promise<void>;
  // Calls `listener` with the `params` of each CDP event `method`. The result removes the listener.
  on(method: string, listener: (params: Record<string, unknown>) => void): () => void;
  close(): void;
}

export type IpcCall = { command: string; requestId: string };
// CDP `Network` times of one call: `sent` and `end` are `MonotonicTime` seconds, `wall` is the `TimeSinceEpoch` seconds of `sent`. `end` is null until the reply has fully arrived.
export type IpcTiming = IpcCall & { sent: number; wall: number; end: number | null };
export interface IpcLog {
  // Each call that `watchIpc` saw sent, in send order.
  calls(): readonly IpcTiming[];
  // The calls of `command` whose reply has fully arrived, in arrival order.
  finished(command: string): IpcCall[];
  // Waits until `count` calls of `command` have their reply, at most `ms`.
  wait(command: string, count: number, ms: number): Promise<IpcCall[]>;
  // The JSON reply of the call, as `invoke` resolves it.
  body<T>(call: IpcCall): Promise<T>;
  // The CDP `Network` request IDs of the calls of `command` that have no reply yet.
  pending(command: string): string[];
}

// The hold probe is a GET to a path that names no command. Tauri answers a GET with 405 and runs no command (tauri 2.12.5 `src/ipc/protocol.rs`).
const PROBE_PATH = "/__hold_probe";
// The wait for a probe pause before the next probe. Only a pause opens the hold, never this time.
const PROBE_MS = 500;
let probeId = 0;

// One CDP `Fetch.requestPaused` of a hold. `error` is the error of its `Fetch.continueRequest` or `Fetch.failRequest`.
export type FetchPause = { method: string; url: string; networkId: unknown; requestId: string; probe: boolean; error?: string };

export interface IpcHold {
  // Continues each held call, then ends the hold.
  release(): Promise<void>;
  // Each `Fetch.requestPaused` until the release, in arrival order.
  paused: readonly FetchPause[];
  // The probes that the hold sent.
  probes: number;
}

// Holds each new call of `command` in the page network layer (CDP `Fetch` at the request stage).
// It returns when each call of `command` that `ipc` records in flight is held, and at least one call is held, at most `ms`.
// A call sent before `watchIpc` started is not in `ipc`, so the caller starts `watchIpc` before the calls it must see.
// The `Fetch.enable` reply can come before the page intercepts. `start` runs only after a probe GET pauses, so a call that `start` sends is held.
export async function holdIpc(c: Cdp, ipc: IpcLog, command: string, ms: number, start?: () => Promise<unknown>): Promise<IpcHold> {
  // `networkId` is the `Network` request ID of the held call.
  const held: { requestId: string; networkId: unknown }[] = [];
  const paused: FetchPause[] = [];
  let probes = 0;
  let probeFailed = undefined as Promise<unknown> | undefined;
  const off = c.on("Fetch.requestPaused", (p) => {
    const request = p.request as { method: string; url: string };
    const url = new URL(request.url);
    const pause: FetchPause = { method: request.method, url: request.url, networkId: p.networkId, requestId: p.requestId as string, probe: url.origin === IPC_ORIGIN && url.pathname === PROBE_PATH };
    paused.push(pause);
    // WebView2 also pauses the CORS preflight (method OPTIONS) and sends the POST only after the preflight continues.
    if (!pause.probe && pause.method !== "OPTIONS") return void held.push({ requestId: pause.requestId, networkId: pause.networkId });
    const sent = pause.probe ? c.send("Fetch.failRequest", { requestId: pause.requestId, errorReason: "Aborted" }) : c.send("Fetch.continueRequest", { requestId: pause.requestId });
    sent.catch((error) => void (pause.error = String(error)));
    if (pause.probe) probeFailed ??= sent;
  });
  const facts = () => `probes sent ${probes}, paused ${JSON.stringify(paused)}`;
  async function release(): Promise<void> {
    try {
      for (const h of held) await c.send("Fetch.continueRequest", { requestId: h.requestId });
      // Chromium `FetchHandler::Disable` drops the interceptor, and `InterceptionJob::Detach` continues each call still held.
      await c.send("Fetch.disable");
    } finally {
      off();
    }
  }
  await c.send("Fetch.enable", { patterns: [{ urlPattern: `${IPC_ORIGIN}/${command}*`, requestStage: "Request" }, { urlPattern: `${IPC_ORIGIN}${PROBE_PATH}*`, requestStage: "Request" }] });
  const end = performance.now() + ms;
  try {
    for (let next = 0; probeFailed === undefined; await Bun.sleep(POLL_MS)) {
      const now = performance.now();
      if (now >= end) throw new Error(`the ${command} calls were not held within ${ms} ms: the hold probe never paused, ${facts()}`);
      if (now < next) continue;
      next = now + PROBE_MS;
      probes++;
      // A no-cors GET without custom headers sends no CORS preflight.
      await c.evaluate(`fetch(${JSON.stringify(`${IPC_ORIGIN}${PROBE_PATH}?${++probeId}`)}, { mode: "no-cors" }).catch(() => {}); true`);
    }
    await probeFailed;
    await start?.();
  } catch (error) {
    await release();
    throw error;
  }
  const free = () => ipc.pending(command).filter((id) => !held.some((h) => h.networkId === id));
  for (; held.length === 0 || free().length > 0; await Bun.sleep(POLL_MS)) {
    if (performance.now() < end) continue;
    const state = `held ${held.length}, in flight and not held ${JSON.stringify(free())}, ${facts()}`;
    await release();
    throw new Error(`the ${command} calls were not held within ${ms} ms: ${state}`);
  }
  return { release, paused, probes };
}

// CDP `Network.enable` bounds of the inspector reply buffers. The page keeps these buffers in the renderer, so they count in its memory.
export type NetworkBuffers = { maxTotalBufferSize?: number; maxResourceBufferSize?: number };

// Records the IPC calls of the page from now on. `onFinished` runs when the reply of a call has fully arrived. Without `buffers`, the browser defaults apply.
export async function watchIpc(c: Cdp, onFinished?: (call: IpcCall) => void, buffers: NetworkBuffers = {}): Promise<IpcLog> {
  const open = new Map<string, string>();
  const done: IpcCall[] = [];
  const timings: IpcTiming[] = [];
  c.on("Network.requestWillBeSent", (p) => {
    const request = p.request as { url: string; method: string };
    // The cross-origin call first sends a CORS preflight (method OPTIONS). Only the POST carries the reply.
    if (request.method === "POST" && request.url.startsWith(`${IPC_ORIGIN}/`)) {
      const command = decodeURIComponent(new URL(request.url).pathname.slice(1));
      open.set(p.requestId as string, command);
      timings.push({ command, requestId: p.requestId as string, sent: p.timestamp as number, wall: p.wallTime as number, end: null });
    }
  });
  c.on("Network.loadingFailed", (p) => void open.delete(p.requestId as string));
  c.on("Network.loadingFinished", (p) => {
    const requestId = p.requestId as string;
    const command = open.get(requestId);
    if (command === undefined) return;
    open.delete(requestId);
    const timing = timings.findLast((t) => t.requestId === requestId);
    if (timing !== undefined) timing.end = p.timestamp as number;
    const call = { command, requestId };
    done.push(call);
    onFinished?.(call);
  });
  await c.send("Network.enable", buffers);
  const finished = (command: string) => done.filter((d) => d.command === command);
  return {
    calls: () => timings,
    finished,
    async wait(command, count, ms) {
      for (const end = performance.now() + ms; finished(command).length < count; await Bun.sleep(POLL_MS)) if (performance.now() >= end) throw new Error(`${count} ${command} replies did not arrive within ${ms} ms: ${finished(command).length}`);
      return finished(command);
    },
    async body<T>(call: IpcCall) {
      const r = (await c.send("Network.getResponseBody", { requestId: call.requestId })) as { body: string; base64Encoded: boolean };
      return JSON.parse(r.base64Encoded ? Buffer.from(r.body, "base64").toString("utf8") : r.body) as T;
    },
    pending: (command) => [...open].filter(([, c]) => c === command).map(([id]) => id),
  };
}

export type HeapUsage = { usedSize: number; totalSize: number };
// The V8 heap of the page after a forced full collection (CDP `HeapProfiler.collectGarbage`, then `Runtime.getHeapUsage`).
export async function heapAfterGc(c: Cdp): Promise<HeapUsage> {
  await c.send("HeapProfiler.collectGarbage");
  const r = (await c.send("Runtime.getHeapUsage")) as HeapUsage;
  return { usedSize: r.usedSize, totalSize: r.totalSize };
}

export type ConstructorSum = { name: string; count: number; selfSize: number };
// One V8 heap snapshot of the page, summed by constructor: the node name of an `object` or `native` node, else `(<node type>)`.
// The snapshot arrives as `HeapProfiler.addHeapSnapshotChunk` events before the `takeHeapSnapshot` reply. `ms` bounds that reply.
export async function heapByConstructor(c: Cdp, ms: number): Promise<ConstructorSum[]> {
  const chunks: string[] = [];
  const off = c.on("HeapProfiler.addHeapSnapshotChunk", (p) => void chunks.push(p.chunk as string));
  try {
    await c.send("HeapProfiler.enable");
    await c.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }, undefined, ms);
  } finally {
    off();
    await c.send("HeapProfiler.disable");
  }
  const { snapshot, nodes, strings } = JSON.parse(chunks.join("")) as { snapshot: { meta: { node_fields: string[]; node_types: [string[], ...unknown[]] } }; nodes: number[]; strings: string[] };
  const fields = snapshot.meta.node_fields;
  const [type, name, size] = ["type", "name", "self_size"].map((f) => fields.indexOf(f)) as [number, number, number];
  if (type < 0 || name < 0 || size < 0) throw new Error(`the heap snapshot meta lacks a node field: ${JSON.stringify(fields)}`);
  const types = snapshot.meta.node_types[0];
  const sums = new Map<string, ConstructorSum>();
  for (let i = 0; i < nodes.length; i += fields.length) {
    const t = types[nodes[i + type]!]!;
    const key = t === "object" || t === "native" ? strings[nodes[i + name]!]! : `(${t})`;
    const sum = sums.get(key) ?? { name: key, count: 0, selfSize: 0 };
    sum.count++;
    sum.selfSize += nodes[i + size]!;
    sums.set(key, sum);
  }
  return [...sums.values()].toSorted((a, b) => b.selfSize - a.selfSize);
}

// src/frontend/layout/text-scale.ts sets this inline value from the service. index.css gives a computed 1 before that, so the case reads the inline value.
const TEXT_SCALE = `document.documentElement.style.getPropertyValue('--text-scale')`;

// The applied `--text-scale` must equal the Windows Text size `registry` (TextScaleFactor, percent) / 100. The registry value alone does not prove a scaled page.
export async function assertTextScale(c: Pick<Cdp, "poll">, label: string, registry: number): Promise<string> {
  const css = await c.poll<string>(TEXT_SCALE, (v) => v !== "", CALL_MS);
  console.log(`RECORD ${label}: text-scale registry=${registry} css=${css}`);
  if (css === "") throw new Error(`${label}: --text-scale stayed empty for ${CALL_MS} ms; the registry says ${registry}%`);
  if (Number(css) !== registry / 100) throw new Error(`${label}: the registry says ${registry}%, the app applies --text-scale ${css}`);
  return css;
}

// T441: the constrained profile starts with References collapsed (Workbench.tsx `referencesShown`), so its Tree exists only after "Show references".
// The profile counts only after the page applies the text scale: before that, the page lays out at scale 1.
// The toggle has `aria-expanded`, so UI Automation gives it no Invoke pattern (ReferencesSidebar.tsx). Only a typed Enter activates it.
export async function showReferences(c: Pick<Cdp, "poll" | "evaluate" | "send">, ms: number): Promise<void> {
  const toggle = (expanded: boolean) => `document.querySelector('button[aria-label="Show references"][aria-expanded=${expanded}]')`;
  const profile = await c.poll<string | null>(`${TEXT_SCALE} === '' ? null : document.querySelector('[data-profile]')?.getAttribute('data-profile') ?? null`, (v) => v !== null, ms);
  if (profile === null) throw new Error(`no layout profile after ${ms} ms`);
  if (profile !== "constrained") return;
  if (!(await c.poll<boolean>(`${toggle(false)} !== null`, (v) => v, ms))) throw new Error(`no collapsed Show references toggle after ${ms} ms`);
  if (!(await c.evaluate<boolean>(`(() => { const b = ${toggle(false)}; b?.focus(); return b !== null && document.activeElement === b; })()`))) throw new Error("the Show references toggle did not take the focus");
  for (const params of keyEvents("Enter", 0, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  if (!(await c.poll<boolean>(`${toggle(true)} !== null`, (v) => v, ms))) throw new Error(`the References section did not open within ${ms} ms`);
}

// Page code: `inside(rect)` holds when a client rectangle lies in the window. `innerWidth` and `innerHeight` are whole numbers, but at 125 % scaling the viewport is not.
// index.css gives the root `height: 100%` and `overflow: hidden`, so the root rectangle is the exact viewport.
export const INSIDE_WINDOW = "const inside = (b) => { const w = document.documentElement.getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= w.right && b.bottom <= w.bottom; };";

export const REDUCED_MOTION = "matchMedia('(prefers-reduced-motion: reduce)').matches";

export async function connectPage(port: number, ms: number): Promise<Cdp> {
  let url: string | undefined;
  let socketUrl: string | undefined;
  for (const end = performance.now() + ms; socketUrl === undefined; await Bun.sleep(POLL_MS)) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(CALL_MS) })).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
      const page = list.find((t) => t.type === "page" && t.url.startsWith(`${PAGE_ORIGIN}/`));
      url = page?.url;
      socketUrl = page?.webSocketDebuggerUrl;
    } catch (error) {
      if (performance.now() >= end) throw new Error(`no CDP endpoint on port ${port} within ${ms} ms`, { cause: error });
    }
    if (socketUrl === undefined && performance.now() >= end) throw new Error(`no ${PAGE_ORIGIN} page target on port ${port} within ${ms} ms`);
  }
  const ws = new WebSocket(socketUrl);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error(`the CDP socket ${socketUrl} did not open`));
  });
  let id = 0;
  const waiting = new Map<number, (reply: Record<string, unknown>) => void>();
  const listeners = new Map<string, Set<(params: Record<string, unknown>) => void>>();
  // A CDP event has `method` and no `id`.
  ws.onmessage = (message) => {
    const reply = JSON.parse(String(message.data)) as Record<string, unknown>;
    if (typeof reply.id === "number") waiting.get(reply.id)?.(reply);
    else if (typeof reply.method === "string") for (const listener of listeners.get(reply.method) ?? []) listener((reply.params ?? {}) as Record<string, unknown>);
  };
  function on(method: string, listener: (params: Record<string, unknown>) => void): () => void {
    const set = listeners.get(method) ?? new Set();
    listeners.set(method, set.add(listener));
    return () => void set.delete(listener);
  }

  async function send(method: string, params: object = {}, sessionId?: string, ms = CALL_MS): Promise<Record<string, unknown>> {
    const n = ++id;
    let timer: Timer | undefined;
    try {
      const reply = await Promise.race([
        new Promise<Record<string, unknown>>((resolve) => {
          waiting.set(n, resolve);
          ws.send(JSON.stringify({ id: n, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
        }),
        new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`CDP ${method} gave no reply within ${ms} ms`)), ms))),
      ]);
      if (reply.error !== undefined) throw new Error(`CDP ${method} failed: ${JSON.stringify(reply.error)}`);
      return reply.result as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
      waiting.delete(n);
    }
  }

  async function evaluate<T>(expression: string): Promise<T> {
    const result = (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (result.exceptionDetails) throw new Error(`page exception: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    return result.result.value as T;
  }

  async function poll<T>(expression: string, done: (value: T) => boolean, ms: number): Promise<T> {
    for (const end = performance.now() + ms; ; await Bun.sleep(POLL_MS)) {
      const value = await evaluate<T>(expression);
      if (done(value) || performance.now() >= end) return value;
    }
  }

  async function key(name: string, modifiers = 0, commands?: string[]): Promise<void> {
    for (const params of keyEvents(name, modifiers, { commands })) await send("Input.dispatchKeyEvent", params);
  }

  // The target list can name the application address while the page still holds `about:blank`. A navigation during the read fails that read.
  for (const end = performance.now() + ms; ; await Bun.sleep(POLL_MS)) {
    let state: unknown;
    try {
      state = await evaluate<string>("location.origin");
      if (state === PAGE_ORIGIN) break;
    } catch (error) {
      state = error;
    }
    if (performance.now() >= end) {
      ws.close();
      throw new Error(`the page on port ${port} is not at ${PAGE_ORIGIN} within ${ms} ms: ${String(state)}`);
    }
  }
  // T434: the value goes into the record of each run. A page that gives none fails the run.
  let reducedMotion: unknown;
  try {
    reducedMotion = await evaluate<unknown>(REDUCED_MOTION);
    if (typeof reducedMotion !== "boolean") throw new Error(`the page on port ${port} gave no prefers-reduced-motion value: ${JSON.stringify(reducedMotion)}`);
  } catch (error) {
    ws.close();
    throw error;
  }
  console.log(`RECORD page on port ${port}: prefers-reduced-motion=${reducedMotion ? "reduce" : "no-preference"}`);
  return { url: url!, reducedMotion, send, evaluate, poll, key, on, close: () => ws.close() };
}

export type Place = { x: number; y: number; width: number; height: number; dpr: number };
const PLACE_MS = 10_000;
// A part of the page that arrives late can move an element. The picture counts only when each element has the same position before and after it.
export async function stillPicture(c: Pick<Cdp, "send" | "evaluate">, label: string, targets: readonly [string, string][]): Promise<{ data: string; places: (Place | null)[] }> {
  const place = () => c.evaluate<(Place | null)[]>(`[${targets.map(([, expression]) => `(() => { const e = ${expression}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, dpr: devicePixelRatio }; })()`).join(",")}]`);
  const end = performance.now() + PLACE_MS;
  for (let places = await place(); ; ) {
    const { data } = (await c.send("Page.captureScreenshot", { format: "png" })) as { data: string };
    const after = await place();
    if (JSON.stringify(after) === JSON.stringify(places)) return { data, places };
    console.log(`MOVED ${label}: ${JSON.stringify(places)} then ${JSON.stringify(after)}`);
    if (performance.now() >= end) throw new Error(`an element moved for ${PLACE_MS} ms: ${label}`);
    places = after;
  }
}
