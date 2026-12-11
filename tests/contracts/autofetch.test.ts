// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T011 (TypeScript part), T016, and the pure rules of T015, T024, and T035: contracts/operations.md Δ4, Δ5, Δ6, Δ7, data-model §2, §3, and §5, and research R3 to R5 and R8.
// Every assertion names a code, a reason, a value, or an argv item. No assertion reads a message text.

import { describe, expect, test } from "bun:test";
import policyFile from "../../src/contracts/git-environment.json";
import wslProcess from "../../src/contracts/wsl-process.json";
import { EnvironmentPolicy, StartedCall } from "../../src/contracts/channel";
import { BACKGROUND_YIELD_MS } from "../../src/contracts/limits";
import { createBackgroundSchedule, helperOutside, pauseOf, remoteSkip, urlClass, validMinutes, type BackgroundSettings, type NetworkFacts } from "../../src/git-service/background-fetch";
import { backgroundFetchArgs, fetchArgs, remoteUrlArgs } from "../../src/git-service/sync-commands";
import type { ConfigEntry } from "../../src/git-service/trust";
import { printOrigin } from "../origin";

for (const module of ["../../src/git-service/background-fetch.ts", "../../src/git-service/sync-commands.ts", "../../src/contracts/channel.ts", "../../src/contracts/git-environment.json"]) printOrigin(module, import.meta.dir);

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

  test("data-model §1: minutes are whole numbers from 5 to 1,440", () => {
    expect([5, 15, 1_440].map(validMinutes)).toEqual([true, true, true]);
    expect([4, 1_441, 5.5, "15", null, Number.NaN].map(validMinutes)).toEqual([false, false, false, false, false, false]);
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
