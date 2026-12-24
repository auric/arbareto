// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T011 (TypeScript part, with the Δ1 to Δ4 frames), T016, and the pure rules of T015, T024, and T035: contracts/operations.md Δ4, Δ5, Δ6, Δ7, data-model §2, §3, and §5, and research R3 to R5 and R8.
// Every assertion names a code, a reason, a value, or an argv item. No assertion reads a message text.

import { describe, expect, test } from "bun:test";
import policyFile from "../../src/contracts/git-environment.json";
import wslProcess from "../../src/contracts/wsl-process.json";
import { EnvironmentPolicy, MutationReply, ProcessReply, ProcessRequest, ShellSignal, StartedCall } from "../../src/contracts/channel";
import { BACKGROUND_PAUSE_REASONS, BACKGROUND_SKIP_REASONS, NativeFirstEnvelope, ServiceEvent, SyncSettingsResult, validateRequest } from "../../src/contracts/envelope";
import { BACKGROUND_MINUTES_DEFAULT, BACKGROUND_MINUTES_MAX, BACKGROUND_MINUTES_MIN, BACKGROUND_YIELD_MS, COMMIT_OUTPUT_TAIL_BYTES, COMMIT_OUTPUT_TAIL_LINES, SYNC_REMOTES } from "../../src/contracts/limits";
import { OPERATIONS, SHELL_ONLY } from "../../src/contracts/operations";
import { backgroundSeams, boundFailures, createBackgroundSchedule, helperOutside, pauseOf, remoteSkip, urlClass, type BackgroundResult, type BackgroundSettings, type NetworkFacts } from "../../src/git-service/background-fetch";
import { backgroundFetchArgs, fetchArgs, remoteUrlArgs } from "../../src/git-service/sync-commands";
import type { ConfigEntry } from "../../src/git-service/trust";
import { printOrigin } from "../origin";

for (const module of ["../../src/git-service/background-fetch.ts", "../../src/git-service/sync-commands.ts", "../../src/contracts/channel.ts", "../../src/contracts/envelope.ts", "../../src/contracts/git-environment.json"]) printOrigin(module, import.meta.dir);

type Policy = { remove: string[]; removePrefixes: string[]; set: Record<string, string>; indexFileVariable: string | null; preserve: string[] };
const policies = policyFile.policies as Record<string, Policy>;

const entry = (key: string, value: string | null, scope: ConfigEntry["scope"] = "global", exact = true): ConfigEntry => ({ scope, origin: "file:x", key, value, exact }) as ConfigEntry;

describe("Δ5 environment policy and argv", () => {
  test("`background` is the `remote` policy plus exactly GCM_INTERACTIVE and SSH_ASKPASS_REQUIRE", () => {
    const { set, ...rest } = policies.background!;
    const { set: remoteSet, ...remoteRest } = policies.remote!;
    expect(rest).toEqual(remoteRest);
    expect(set).toEqual({ ...remoteSet, GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never" });
    expect(EnvironmentPolicy.safeParse("background").success).toBe(true);
  });

  test("no other policy sets an authentication variable", () => {
    const auth = ["GCM_INTERACTIVE", "SSH_ASKPASS_REQUIRE", "GIT_ASKPASS", "SSH_ASKPASS", "GIT_SSH", "GIT_SSH_COMMAND"];
    for (const [id, p] of Object.entries(policies)) if (id !== "background") expect(Object.keys(p.set).filter((k) => auth.includes(k))).toEqual([]);
  });

  test("the background argv is the 003 fetch argv with the FR-010 value and --no-auto-maintenance only", () => {
    expect(backgroundFetchArgs("origin")).toEqual(["--no-lazy-fetch", "-c", "credential.interactive=never", "fetch", "--porcelain", "--progress", "--no-recurse-submodules", "--no-auto-maintenance", "--", "origin"]);
    const added = backgroundFetchArgs("team/up").filter((a) => !fetchArgs("team/up").includes(a));
    expect(added).toEqual(["-c", "credential.interactive=never", "--no-auto-maintenance"]);
    expect(remoteUrlArgs("origin")).toEqual(["--no-lazy-fetch", "--no-optional-locks", "ls-remote", "--get-url", "--", "origin"]);
    expect(() => backgroundFetchArgs("")).toThrow(TypeError);
  });

  test("Δ6: the WSL wrapper mode `background` exports exactly the two added values", () => {
    expect(wslProcess.wrapper).toContain("background) export GCM_INTERACTIVE=never SSH_ASKPASS_REQUIRE=never ;;");
    expect(wslProcess.wrapper).toContain("export GIT_TERMINAL_PROMPT=0");
  });
});

describe("Δ4 and Δ7", () => {
  const frame = { operationId: crypto.randomUUID(), repositoryId: crypto.randomUUID(), worktreeRoot: "C:\\r", commonDirectory: "C:\\r\\.git" };
  test("only a `sync` started frame with action `fetch` carries `background`", () => {
    expect(StartedCall.safeParse({ ...frame, kind: "sync", action: "fetch", background: true }).success).toBe(true);
    expect(StartedCall.safeParse({ ...frame, kind: "sync", action: "fetch" }).success).toBe(true);
    expect(StartedCall.safeParse({ ...frame, kind: "sync", action: "pull", background: true }).success).toBe(false);
    expect(StartedCall.safeParse({ ...frame, kind: "commit", background: true }).success).toBe(false);
    expect(StartedCall.safeParse({ ...frame, kind: "sync", action: "fetch", background: false }).success).toBe(false);
  });

  test("BACKGROUND_YIELD_MS is 5,000", () => {
    expect(BACKGROUND_YIELD_MS).toBe(5_000);
  });
});

describe("data-model §3 pause reasons (research R8)", () => {
  const base = { profile: true, costType: "unrestricted", roaming: false, overDataLimit: false, backgroundRestricted: false, visible: true, minimized: false } as const;
  const cases: [NetworkFacts, string | null][] = [
    [base, null],
    [{ ...base, costType: "fixed" }, "metered"],
    [{ ...base, costType: "variable" }, "metered"],
    [{ ...base, roaming: true }, "metered"],
    [{ ...base, overDataLimit: true }, "metered"],
    [{ ...base, backgroundRestricted: true }, "metered"],
    [{ ...base, costType: "unknown" }, "cost-unknown"],
    [{ failed: true }, "cost-unknown"],
    [{ ...base, profile: false }, "offline"],
    [{ ...base, minimized: true }, "hidden"],
    [{ ...base, visible: false }, "hidden"],
    [{ unsupported: true }, "unsupported"],
  ];
  for (const [facts, reason] of cases) test(`${JSON.stringify(facts)} gives ${reason}`, () => expect(pauseOf(facts) as string | null).toBe(reason));
});

describe("FR-012 helper rule (research R3)", () => {
  test("only `manager`, `store`, and `cache` pass, in every scope and URL section; an empty value is a reset", () => {
    expect(helperOutside([entry("credential.helper", "manager"), entry("credential.helper", "store", "local"), entry("credential.https://h.example.helper", "cache"), entry("credential.helper", "", "system")])).toBeNull();
  });
  const refused: [ConfigEntry, string | null][] = [
    [entry("credential.helper", "C:/tools/helper.exe"), "C:/tools/helper.exe"],
    [entry("credential.helper", "manager --no-ui"), "manager"],
    [entry("credential.helper", "!f() { echo password=x; }; f"), "<shell command>"],
    [entry("credential.https://h.example.helper", "osxkeychain", "local"), "osxkeychain"],
    [entry("credential.helper", "wincred"), "wincred"],
    [entry("credential.helper", null), null],
    [entry("credential.helper", "manager", "global", false), "manager"],
  ];
  for (const [e, value] of refused) test(`${e.key}=${e.value} skips with value ${value}`, () => expect(helperOutside([entry("credential.helper", "store"), e])).toEqual({ value }));

  test("a helper argument with a token never reaches the value", () => {
    const found = helperOutside([entry("credential.helper", "C:/h/helper.exe --token=s3cr3t https://u:pw@h.example/")]);
    expect(JSON.stringify(found)).not.toContain("s3cr3t");
    expect(JSON.stringify(found)).not.toContain("pw@");
  });
});

describe("FR-013 to FR-015 URL classes and remote rules (research R4 and R5)", () => {
  const classes: [string, boolean, string][] = [
    ["foo::bar", true, "remote-helper"],
    ["https::https://h.example/r", true, "remote-helper"],
    ["https://h.example/r", true, "http"],
    ["http://127.0.0.1:1/r", true, "http"],
    ["ssh://h.example/r", true, "ssh"],
    ["git+ssh://h.example/r", true, "ssh"],
    ["ssh+git://h.example/r", true, "ssh"],
    ["git://h.example/r", true, "git"],
    ["file:///C:/r.git", true, "local"],
    ["ftp://h.example/r", true, "scheme"],
    ["foo://h.example/r", true, "scheme"],
    // url.c `is_url`: a digit may start the scheme.
    ["1x://h.example/r", true, "scheme"],
    ["host:path/r.git", true, "ssh"],
    ["user@host:r.git", true, "ssh"],
    ["../r.git", true, "local"],
    ["/srv/r.git", true, "local"],
    ["./a:b", true, "local"],
    ["C:/r.git", true, "local"],
    ["C:\\r.git", true, "local"],
    ["C:/con/r.git", true, "ssh"],
    ["C:/r.git:x", true, "ssh"],
    ["C:/r. /x", true, "ssh"],
    ["C:/r.git", false, "ssh"],
  ];
  for (const [url, windows, kind] of classes) test(`${url} (${windows ? "Windows" : "Linux"} Git) is ${kind}`, () => expect(urlClass(url, windows) as string).toBe(kind));

  const facts = { environment: {}, sshClient: "git" as const, windows: true, wsl: false };
  test("each remote rule gives its reason", () => {
    expect(remoteSkip([], "o", "https://h.example/r", facts)).toBeNull();
    expect(remoteSkip([], "o", "ssh://h.example/r", facts)).toBeNull();
    expect(remoteSkip([], "o", "C:/r.git", facts)).toBeNull();
    expect(remoteSkip([entry("remote.o.vcs", "foo", "local")], "o", "C:/r.git", facts)).toBe("remote-helper");
    expect(remoteSkip([], "o", "foo::x", facts)).toBe("remote-helper");
    expect(remoteSkip([], "o", "ftp://h.example/r", facts)).toBe("scheme");
    expect(remoteSkip([entry("core.gitproxy", "proxy")], "o", "git://h.example/r", facts)).toBe("git-proxy");
    expect(remoteSkip([entry("core.gitproxy", "proxy")], "o", "https://h.example/r", facts)).toBeNull();
    expect(remoteSkip([], "o", "git://h.example/r", facts)).toBeNull();
    expect(remoteSkip([], "o", "git://h.example/r", { ...facts, environment: { GIT_PROXY_COMMAND: "proxy" } })).toBe("git-proxy");
    expect(remoteSkip([], "o", "git://h.example/r", { ...facts, windows: false, wsl: true })).toBe("git-proxy");
    expect(remoteSkip([entry("core.sshcommand", "ssh -i k")], "o", "host:r.git", facts)).toBe("ssh-program");
    expect(remoteSkip([], "o", "host:r.git", { ...facts, environment: { GIT_SSH: "C:/plink.exe" } })).toBe("ssh-program");
    expect(remoteSkip([], "o", "ssh://h/r", { ...facts, environment: { GIT_SSH_COMMAND: "ssh" } })).toBe("ssh-program");
    expect(remoteSkip([], "o", "ssh://h/r", { ...facts, sshClient: "plink" })).toBe("putty");
    expect(remoteSkip([], "o", "https://h/r", { ...facts, sshClient: "plink" })).toBeNull();
    expect(remoteSkip([], "o", "ssh://h/r", { ...facts, windows: false, wsl: true })).toBe("ssh-program");
  });

  // Control mutation for each group: remove its line from `changesConnection`.
  test("a connection key of the repository skips the remote, and the same key of the user does not", () => {
    for (const key of ["http.proxy", "http.sslverify", "http.curloptresolve", "http.https://h/.proxy", "remote.o.proxy", "remote.o.proxyauthmethod", "fetch.bundleuri", "credential.httpproxy", "credential.https://h.credentialstore", "credential.protectprotocol"]) {
      const skips = (scope: ConfigEntry["scope"]) => remoteSkip([entry(key, "x", scope)], "o", "https://h/r", facts) as string | null;
      expect([key, skips("local"), skips("worktree"), skips("global"), skips("system")]).toEqual([key, "connection", "connection", null, null]);
    }
    for (const key of ["remote.other.proxy", "remote.o.url", "remote.o.prune", "fetch.prune", "credential.username", "credential.https://h.usehttppath", "credential.helper", "httpx.proxy"]) expect([key, remoteSkip([entry(key, "x", "local")], "o", "https://h/r", facts)]).toEqual([key, null]);
  });

  // Control mutation: return false from `namesHost`.
  test("a local path that names a Windows host skips the remote", () => {
    const skips = (url: string, windows = true) => remoteSkip([], "o", url, { ...facts, windows }) as string | null;
    for (const url of ["file://h/s/r", "file://localhost/r", "//h/s/r", "\\\\h\\s\\r", "/\\h/s/r", "file:////h/s/r", "file:///\\h/s/r", "file:///%5Ch/s/r", "file://%5C%5Ch/s/r", "//?/UNC/h/s/r"]) expect([url, skips(url)]).toEqual([url, "connection"]);
    for (const url of ["C:/r", "C:\\r", "file:///C:/r", "file://C:/r", "file:///r", "/r", "../r", "r//s"]) expect([url, skips(url)]).toEqual([url, null]);
    expect(skips("//h/s/r", false)).toBeNull();
    expect(skips("file:////h/s/r", false)).toBeNull();
  });
});

// A fake monotonic clock. `advance` runs each due timer once.
function fakeClock() {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  return {
    now: () => now,
    setTimer(run: () => void, ms: number) {
      const t = { at: now + ms, run };
      timers.add(t);
      return () => void timers.delete(t);
    },
    async advance(ms: number) {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at > now) continue;
        timers.delete(t);
        t.run();
      }
      await Bun.sleep(0);
    },
    pending: () => timers.size,
  };
}

describe("data-model §2 schedule", () => {
  const on: BackgroundSettings = { enabled: true, minutes: 15, remotes: "default", sshClient: "git" };
  const MIN = 60_000;
  const make = (end: "silent" | "hidden" | "done" | ((s: ReturnType<typeof createBackgroundSchedule>) => "done") = "done") => {
    const clock = fakeClock();
    const runs: number[] = [];
    const s: ReturnType<typeof createBackgroundSchedule> = createBackgroundSchedule({
      now: clock.now,
      setTimer: clock.setTimer,
      attempt: async () => {
        runs.push(clock.now());
        return typeof end === "function" ? end(s) : end;
      },
    });
    return { clock, runs, s };
  };

  test("off, or no target, arms no timer and runs no attempt", async () => {
    const { clock, runs, s } = make();
    s.setTarget("r1");
    s.configure({ ...on, enabled: false });
    await clock.advance(10 * 24 * 60 * MIN);
    s.configure(null);
    await clock.advance(10 * 24 * 60 * MIN);
    expect([runs, clock.pending()]).toEqual([[], 0]);
  });

  test("the first attempt comes one interval after activation, then one interval after each attempt", async () => {
    const { clock, runs, s } = make();
    s.configure(on);
    await clock.advance(MIN);
    s.setTarget("r1");
    await clock.advance(15 * MIN - 1);
    expect(runs).toEqual([]);
    await clock.advance(1);
    await clock.advance(15 * MIN);
    expect(runs).toEqual([16 * MIN, 31 * MIN]);
  });

  test("a fetch end of the repository moves `due`; another repository's does not", async () => {
    const { clock, runs, s } = make();
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(10 * MIN);
    s.fetchEnded("r1");
    s.fetchEnded("r2");
    await clock.advance(14 * MIN);
    expect(runs).toEqual([]);
    expect(s.entry?.due).toBe(25 * MIN);
    await clock.advance(MIN);
    expect(runs).toEqual([25 * MIN]);
  });

  test("a fetch end inside the attempt sets `due` from that end", async () => {
    const { clock, s } = make((self) => {
      self.fetchEnded("r1");
      return "done";
    });
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(15 * MIN);
    expect(s.entry?.due).toBe(30 * MIN);
  });

  test("the interval counts from the end of a fetch, not from its start", async () => {
    const { clock, s } = make((self) => {
      void clock.advance(2 * MIN);
      self.fetchEnded("r1");
      return "done";
    });
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(15 * MIN);
    expect(s.entry?.due).toBe(32 * MIN);
  });

  test("a new interval counts from the same base", async () => {
    const { clock, runs, s } = make();
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(6 * MIN);
    s.configure({ ...on, minutes: 5 });
    await clock.advance(0);
    expect(runs).toEqual([6 * MIN]);
  });

  test("`silent` waits for a free slot, and `hidden` waits for the window", async () => {
    const silent = make("silent");
    silent.s.configure(on);
    silent.s.setTarget("r1");
    await silent.clock.advance(15 * MIN);
    expect(silent.s.entry?.waitSlot).toBe(true);
    await silent.clock.advance(60 * MIN);
    expect(silent.runs).toEqual([15 * MIN]);
    silent.s.windowShown();
    silent.s.slotFreed();
    await Bun.sleep(0);
    expect(silent.runs).toEqual([15 * MIN, 75 * MIN]);

    const hidden = make("hidden");
    hidden.s.configure(on);
    hidden.s.setTarget("r1");
    await hidden.clock.advance(15 * MIN);
    expect(hidden.s.entry?.waitVisible).toBe(true);
    hidden.s.slotFreed();
    await hidden.clock.advance(60 * MIN);
    expect(hidden.runs).toEqual([15 * MIN]);
    hidden.s.windowShown();
    await Bun.sleep(0);
    expect(hidden.runs).toEqual([15 * MIN, 75 * MIN]);
  });

  test("a `windowShown` during an attempt that ends `hidden` runs the entry again at once", async () => {
    const clock = fakeClock();
    const ends: ("hidden" | "done")[] = [];
    const s: ReturnType<typeof createBackgroundSchedule> = createBackgroundSchedule({
      now: clock.now,
      setTimer: clock.setTimer,
      attempt: async () => {
        // The window comes back while the first facts read waits.
        if (ends.length === 0) s.windowShown();
        ends.push(ends.length === 0 ? "hidden" : "done");
        return ends.at(-1)!;
      },
    });
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(15 * MIN);
    await Bun.sleep(0);
    expect([ends, s.entry?.waitVisible, s.entry?.due]).toEqual([["hidden", "done"], false, 30 * MIN]);
  });

  // T065. Control mutation: remove the `catch` of `run`.
  test("an attempt that throws gives no rejection, and the next attempt comes one interval later", async () => {
    const clock = fakeClock();
    const runs: number[] = [];
    const s = createBackgroundSchedule({
      now: clock.now,
      setTimer: clock.setTimer,
      attempt: async () => {
        runs.push(clock.now());
        if (runs.length === 1) throw new Error("attempt failed");
        return "done";
      },
    });
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => void rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      s.configure(on);
      s.setTarget("r1");
      await clock.advance(15 * MIN);
      await Bun.sleep(0);
      expect([rejections, s.entry?.due, clock.pending()]).toEqual([[], 30 * MIN, 1]);
      await clock.advance(15 * MIN);
      expect(runs).toEqual([15 * MIN, 30 * MIN]);
    } finally {
      process.off("unhandledRejection", onRejection);
    }
  });

  test("a new target during a running attempt gets its timer when the attempt ends", async () => {
    const clock = fakeClock();
    const runs: string[] = [];
    let finish: (end: "done") => void = () => {};
    const s = createBackgroundSchedule({
      now: clock.now,
      setTimer: clock.setTimer,
      attempt: (repositoryId) => {
        runs.push(repositoryId);
        return new Promise((done) => (finish = done));
      },
    });
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(15 * MIN);
    await clock.advance(MIN);
    s.setTarget("r2");
    expect(clock.pending()).toBe(0);
    finish("done");
    await Bun.sleep(0);
    expect([s.entry?.repositoryId, s.entry?.due, clock.pending()]).toEqual(["r2", 31 * MIN, 1]);
    await clock.advance(15 * MIN);
    expect(runs).toEqual(["r1", "r2"]);
  });

  test("a fetch end clears the slot wait, so a freed slot starts no attempt before the interval", async () => {
    const { clock, runs, s } = make("silent");
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(15 * MIN);
    expect(s.entry?.waitSlot).toBe(true);
    await clock.advance(MIN);
    s.fetchEnded("r1");
    s.slotFreed();
    await Bun.sleep(0);
    expect([runs, s.entry?.waitSlot, s.entry?.due]).toEqual([[15 * MIN], false, 31 * MIN]);
  });

  test("a new target or the setting off ends the entry", async () => {
    const { clock, runs, s } = make();
    s.configure(on);
    s.setTarget("r1");
    await clock.advance(10 * MIN);
    s.setTarget("r2");
    expect(s.entry).toEqual({ repositoryId: "r2", due: 25 * MIN, waitSlot: false, waitVisible: false });
    s.configure({ ...on, enabled: false });
    expect([s.entry, clock.pending()]).toEqual([null, 0]);
    s.setTarget(null);
    await clock.advance(60 * MIN);
    expect(runs).toEqual([]);
  });
});

// Contract Δ1 to Δ4 frames: the `signal` frame, the busy reason, `networkFacts`, `setBackgroundTarget`, `setBackgroundFetch`, and the event.
describe("Δ1 to Δ4 frames and operations", () => {
  const rid = crypto.randomUUID();
  const envelope = (operation: string, payload: unknown) => ({ version: 1, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), operation, payload });
  const settings = { enabled: true, minutes: 15, remotes: "all", sshClient: "git" } as const;

  test("setBackgroundTarget is forwarded, and setBackgroundFetch is answered by the shell", () => {
    expect(OPERATIONS).toEqual(expect.arrayContaining(["setBackgroundTarget", "setBackgroundFetch"]));
    expect(SHELL_ONLY).toContain("setBackgroundFetch");
    expect(SHELL_ONLY).not.toContain("setBackgroundTarget");
    for (const repositoryId of [rid, null]) {
      expect(validateRequest(envelope("setBackgroundTarget", { repositoryId }), "renderer").ok).toBe(true);
      expect(validateRequest(envelope("setBackgroundTarget", { repositoryId }), "service").ok).toBe(true);
    }
    for (const payload of [{}, { repositoryId: "r1" }, { repositoryId: rid, extra: 1 }]) expect(validateRequest(envelope("setBackgroundTarget", payload), "renderer")).toEqual({ ok: false, code: "INVALID_REQUEST" });
    expect(validateRequest(envelope("setBackgroundFetch", { enabled: true, minutes: 15, remotes: "all" }), "service")).toEqual({ ok: false, code: "UNKNOWN_OPERATION" });
  });

  test("setBackgroundFetch takes minutes from 5 to 1,440 and the remotes `default` or `all`", () => {
    const set = (payload: unknown) => NativeFirstEnvelope.safeParse(envelope("setBackgroundFetch", payload)).success;
    for (const minutes of [BACKGROUND_MINUTES_MIN, BACKGROUND_MINUTES_DEFAULT, BACKGROUND_MINUTES_MAX]) for (const remotes of ["default", "all"]) expect(set({ enabled: false, minutes, remotes })).toBe(true);
    for (const payload of [
      { enabled: true, minutes: 4, remotes: "all" },
      { enabled: true, minutes: 1_441, remotes: "all" },
      { enabled: true, minutes: 5.5, remotes: "all" },
      { enabled: true, minutes: 15, remotes: "origin" },
      { enabled: "yes", minutes: 15, remotes: "all" },
      { enabled: true, minutes: 15 },
      { enabled: true, minutes: 15, remotes: "all", available: true },
    ])
      expect({ payload, valid: set(payload) }).toEqual({ payload, valid: false });
  });

  test("the settings result carries backgroundFetch with `available`", () => {
    const base = { sshClient: "git", defaultPullAction: "pull", switchChoice: "keep", plinkPath: null, programs: [], remoteKeyFiles: [], defaultCloneFolder: null, lastCloneParent: null, spelling: { enabled: true, languages: [] } };
    const fetch = { enabled: false, minutes: 15, remotes: "default", available: true };
    expect(SyncSettingsResult.safeParse({ ...base, backgroundFetch: fetch }).success).toBe(true);
    expect(SyncSettingsResult.safeParse(base).success).toBe(false);
    for (const wrong of [{ ...fetch, available: undefined }, { ...fetch, minutes: 1_441 }, { ...fetch, sshClient: "git" }]) expect(SyncSettingsResult.safeParse({ ...base, backgroundFetch: wrong }).success).toBe(false);
  });

  test("each signal member is strict, and no signal carries a callId", () => {
    for (const signal of [{ type: "yield", operationId: rid }, { type: "windowShown" }, { type: "backgroundSettings", ...settings }]) expect(ShellSignal.safeParse(signal).success).toBe(true);
    for (const signal of [
      { type: "yield" },
      { type: "yield", operationId: rid, callId: rid },
      { type: "windowShown", visible: true },
      { type: "backgroundSettings", ...settings, minutes: 4 },
      { type: "backgroundSettings", ...settings, sshClient: "putty" },
      { type: "backgroundSettings", enabled: true, minutes: 15, remotes: "all" },
      { type: "focus" },
    ])
      expect({ signal, valid: ShellSignal.safeParse(signal).success }).toEqual({ signal, valid: false });
    // `BackgroundSettings` of the service is the signal without `type`.
    const forwarded: BackgroundSettings = settings;
    expect(ShellSignal.safeParse({ type: "backgroundSettings", ...forwarded }).success).toBe(true);
  });

  test("a busy `started` reply takes the reason `yield` only", () => {
    const busy = { type: "started", callId: rid, busy: true };
    expect(MutationReply.safeParse(busy).success).toBe(true);
    expect(MutationReply.safeParse({ ...busy, reason: "yield" }).success).toBe(true);
    for (const reason of ["other", "", null]) expect(MutationReply.safeParse({ ...busy, reason }).success).toBe(false);
    expect(MutationReply.safeParse({ type: "started", callId: rid, markerId: rid, reason: "yield" }).success).toBe(false);
  });

  test("networkFacts carries only its callId, and its three replies are the data-model §5 forms", () => {
    expect(ProcessRequest.safeParse({ type: "networkFacts", callId: rid }).success).toBe(true);
    for (const extra of [{ repositoryId: rid }, { operationId: rid }]) expect(ProcessRequest.safeParse({ type: "networkFacts", callId: rid, ...extra }).success).toBe(false);
    const facts: NetworkFacts[] = [
      { profile: true, costType: "unrestricted", roaming: false, overDataLimit: false, backgroundRestricted: false, visible: true, minimized: false },
      { profile: false, costType: "unknown", roaming: false, overDataLimit: false, backgroundRestricted: false, visible: false, minimized: true },
      { unsupported: true },
      { failed: true },
    ];
    for (const f of facts) expect(ProcessReply.safeParse({ type: "networkFacts", callId: rid, ...f }).success).toBe(true);
    for (const f of [{ ...facts[0], costType: "metered" }, { ...facts[0], visible: undefined }, { unsupported: false }, { failed: true, unsupported: true }, {}])
      expect({ f, valid: ProcessReply.safeParse({ type: "networkFacts", callId: rid, ...f }).success }).toEqual({ f, valid: false });
  });

  test("the backgroundFetch event takes the data-model §4 fields", () => {
    const at = "2026-12-11T10:00:00.000Z";
    const event = { type: "backgroundFetch", repositoryId: rid, at, outcome: "skipped", remote: "origin", reason: "helper", value: "manager" };
    expect(ServiceEvent.safeParse(event).success).toBe(true);
    expect(ServiceEvent.safeParse({ type: "backgroundFetch", repositoryId: rid, at, outcome: "fetched", remote: "origin", changed: 2, exitCode: 0, output: "x\n" }).success).toBe(true);
    for (const outcome of ["running", "fetched", "stopped", "skipped", "paused"]) expect(ServiceEvent.safeParse({ type: "backgroundFetch", repositoryId: rid, at, outcome }).success).toBe(true);
    for (const wrong of [
      { ...event, type: "progress" },
      { ...event, outcome: "silent" },
      { ...event, reason: "hidden-window" },
      { ...event, changed: -1 },
      { ...event, changed: 1.5 },
      { ...event, at: "yesterday" },
      { ...event, output: "x\n".repeat(101) },
      { ...event, extra: 1 },
    ])
      expect({ wrong, valid: ServiceEvent.safeParse(wrong).success }).toEqual({ wrong, valid: false });
    // Each service result reason is a contract reason.
    const reasons: BackgroundResult["reason"][] = [...BACKGROUND_SKIP_REASONS, ...BACKGROUND_PAUSE_REASONS];
    expect(reasons.length).toBe(14);
  });

  test("G7 (user decision 2026-12-14): a failed event lists 1 to SYNC_REMOTES failures; the top-level fields equal the first", () => {
    const first = { remote: "a", exitCode: 128, output: "fatal: x\n" };
    const failed = { type: "backgroundFetch", repositoryId: rid, at: "2026-12-14T10:00:00.000Z", outcome: "failed", ...first };
    const ok = (event: object) => ServiceEvent.safeParse(event).success;
    expect(ok({ ...failed, failures: [first, { remote: "b", output: "" }] })).toBe(true);
    // Default 2026-12-14: no exit code, no `exitCode`, also at the top level.
    const { exitCode: _code, ...noCode } = failed;
    expect(ok({ ...noCode, failures: [{ remote: "a", output: "fatal: x\n" }] })).toBe(true);
    const lines60 = "x\n".repeat(60);
    const wrong: object[] = [
      { ...failed },
      { ...failed, failures: [] },
      { ...failed, failures: [{ ...first, remote: "" }] },
      { ...failed, failures: [{ ...first, exitCode: null }] },
      { ...failed, failures: [{ ...first, extra: 1 }] },
      { ...failed, failures: Array.from({ length: SYNC_REMOTES + 1 }, (_, i) => ({ ...first, remote: i === 0 ? "a" : `r${i}` })) },
      { ...failed, failures: [{ ...first, remote: "b" }] },
      { ...failed, failures: [{ ...first, exitCode: 1 }] },
      { ...failed, failures: [{ ...first, output: "other\n" }] },
      { ...failed, output: lines60, failures: [{ ...first, output: lines60 }, { remote: "b", output: lines60 }] },
      { type: "backgroundFetch", repositoryId: rid, at: failed.at, outcome: "fetched", changed: 0, failures: [first] },
    ];
    for (const event of wrong) expect({ event, valid: ok(event) }).toEqual({ event, valid: false });
  });

  test("G8 (user decision 2026-12-14): an end event lists 1 to SYNC_REMOTES skipped remotes; a skipped end event needs 2 or more and repeats the first", () => {
    const at = "2026-12-14T10:00:00.000Z";
    const ok = (event: object) => ServiceEvent.safeParse(event).success;
    const one = { remote: "ftp", reason: "scheme" };
    const two = [one, { remote: "ssh", reason: "putty" }];
    const fetched = { type: "backgroundFetch", repositoryId: rid, at, outcome: "fetched", changed: 1, remote: "origin" };
    const failure = { remote: "bad", output: "fatal: x\n" };
    const failed = { type: "backgroundFetch", repositoryId: rid, at, outcome: "failed", ...failure, failures: [failure] };
    const allSkipped = { type: "backgroundFetch", repositoryId: rid, at, outcome: "skipped", ...one, skipped: two };
    // Orchestrator default 2026-12-14: a `helper` entry carries the redacted helper as `value`; an entry of another reason carries none.
    const helper = { remote: "origin", reason: "helper", value: "wincred" };
    for (const event of [{ ...fetched, skipped: [one] }, { ...fetched, skipped: [helper] }, { ...allSkipped, ...helper, skipped: [helper, one] }, { ...failed, skipped: two }, allSkipped, { ...fetched, skipped: Array.from({ length: SYNC_REMOTES }, (_, i) => ({ remote: `r${i}`, reason: "scheme" })) }])
      expect({ event, valid: ok(event) }).toEqual({ event, valid: true });
    const wrong: object[] = [
      { ...fetched, skipped: [] },
      { ...fetched, skipped: Array.from({ length: SYNC_REMOTES + 1 }, (_, i) => ({ remote: `r${i}`, reason: "scheme" })) },
      { ...fetched, skipped: [{ ...one, remote: "" }] },
      { ...fetched, skipped: [{ ...one, reason: "metered" }] },
      { ...fetched, skipped: [{ ...one, value: "x" }] },
      { ...allSkipped, skipped: [one] },
      { ...allSkipped, remote: "ssh" },
      { ...allSkipped, reason: "putty" },
      { ...allSkipped, reason: "helper", remote: "origin", skipped: [helper, one] },
      { ...fetched, skipped: [{ ...helper, value: null }] },
      { type: "backgroundFetch", repositoryId: rid, at, outcome: "paused", reason: "metered", skipped: [one] },
      { type: "backgroundFetch", repositoryId: rid, at, outcome: "running", remote: "origin", skipped: [one] },
    ];
    for (const event of wrong) expect({ event, valid: ok(event) }).toEqual({ event, valid: false });
  });

  test("G7: the outputs of all failures share the bound of one output, and the cut keeps the end of the list", () => {
    const line = `${"y".repeat(199)}\n`;
    const out = (n: number) => line.repeat(n);
    // 120 lines and 24,000 bytes in all. The last entry stays whole, and the first keeps its last whole lines.
    const bounded = boundFailures([
      { remote: "a", exitCode: 128, output: out(60) },
      { remote: "b", output: out(60) },
    ]);
    const keptLines = Math.floor((COMMIT_OUTPUT_TAIL_BYTES - 60 * 200) / 200);
    expect(bounded).toEqual([
      { remote: "a", exitCode: 128, output: out(keptLines) },
      { remote: "b", output: out(60) },
    ]);
    const lines = (n: number) => "z\n".repeat(n);
    expect(boundFailures([{ remote: "a", output: lines(80) }, { remote: "b", output: lines(80) }, { remote: "c", output: lines(30) }])).toEqual([
      { remote: "a", output: "" },
      { remote: "b", output: lines(COMMIT_OUTPUT_TAIL_LINES - 30) },
      { remote: "c", output: lines(30) },
    ]);
    const alone = [{ remote: "a", output: lines(COMMIT_OUTPUT_TAIL_LINES) }];
    expect(boundFailures(alone)).toEqual(alone);
  });

  test("T052: the production seams write a public event that ServiceEvent accepts", async () => {
    const frames: unknown[] = [];
    const facts: NetworkFacts = { unsupported: true };
    const seams = backgroundSeams({ networkFacts: async () => facts }, { write: (frame) => void frames.push(frame) });
    expect(await seams.networkFacts()).toBe(facts);
    const result: BackgroundResult = { repositoryId: rid, at: "2026-12-14T10:00:00.000Z", outcome: "failed", remote: "origin", exitCode: 128, output: "fatal: x\n", failures: [{ remote: "origin", exitCode: 128, output: "fatal: x\n" }] };
    seams.emit(result);
    expect(frames).toEqual([{ kind: "public", event: { type: "backgroundFetch", ...result } }]);
    expect(ServiceEvent.safeParse((frames[0] as { event: unknown }).event).success).toBe(true);
    let runs = 0;
    seams.setTimer(() => runs++, 1)();
    seams.setTimer(() => runs++, 1);
    await Bun.sleep(50);
    expect(runs).toBe(1);
    const before = seams.now();
    expect(seams.now()).toBeGreaterThanOrEqual(before);
  });
});
