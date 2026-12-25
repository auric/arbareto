// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { ProcessContext } from "../contracts/channel";
import type { RegistrationResult } from "../contracts/envelope";
import type { ErrorCode } from "../contracts/errors";
import { REGISTERED_WORKSPACES } from "../contracts/limits";
import { routeWslPath } from "../contracts/wsl-route";
import { DISCOVERY_REMEDIES, discoverRepository, isMergedRefusal, type DiscoveredRepository, type DiscoveryRefusal } from "./discovery";
import type { GitInstallation } from "./git-installation";
import { RunnerRefusal, type GitRunner, type WslRunner } from "./git-runner";
import { IDENTITY_REMEDY, requestIdentities, requestWslIdentities, sameIdentity, type PhysicalIdentity } from "./identity";
import { approveWslGit, checkWslProbe, gitChanged, routeRegistration, runWslProbe, savedMatch, type WslGit, type WslProbeTarget } from "./wsl";

// Data-model §2: one registered workspace of this service session.
export interface Workspace extends DiscoveredRepository {
  repositoryId: string;
  gitInstallationId: string;
  // The identities of `worktreeRoot` and `gitDirectory`, in that order.
  worktreeIdentity: [PhysicalIdentity, PhysicalIdentity];
  commonIdentity: PhysicalIdentity;
  worktreeKey: string;
  generation: number;
  // Contract §11: the WSL Git of a WSL workspace. Its paths above are the UNC identity paths.
  wsl?: WslGit;
}

export interface RegistrationTarget {
  operationId: string;
  bootstrapId: string;
  installation: Pick<GitInstallation, "gitInstallationId" | "selectedPath">;
  signal: AbortSignal;
  // Feature 003 contract Δ3 `clone` step 5: the top level must have the identity of this path.
  destination?: string;
}

export type RegistrationOutcome = { ok: true; result: RegistrationResult } | { ok: false; code: ErrorCode; result?: RegistrationResult };

export interface RegistrationOptions {
  runner: GitRunner;
  // Contract §6 "Registration reuse and release": true while a mutation of that workspace is `running`, `cancel-requested`, or `reconciling`.
  unfinishedMutation(repositoryId: string): boolean;
  // Feature 027 spec Q3: a background fetch of a released workspace yields before the `unfinishedMutation` check.
  yieldBackground?(repositoryIds: string[]): Promise<unknown>;
  // Data-model §4 "Status snapshot retention": a workspace release releases its retained state.
  // `replaced`: another worktree of the same repository took the place of the workspace (contract §6).
  onRelease?(workspace: Workspace, replaced: boolean): void;
  // A new workspace. A reused workspace gives no call.
  onRegister?(workspace: Workspace): void;
  // A deferred release (`settle`) that throws calls it, because no caller waits for that release. The session then exits.
  fail?(): void;
}

const refused = (value: DiscoveryRefusal): RegistrationOutcome => {
  const { code, ...result } = value;
  return { ok: false, code, ...(Object.keys(result).length === 0 ? {} : { result }) };
};

const unavailable: RegistrationOutcome = { ok: false, code: "REPOSITORY_UNAVAILABLE", result: { remedy: { text: DISCOVERY_REMEDIES.unavailable } } };
// Contract §6 "Channel frames": a `refused` reply started nothing and keeps its own code.
const runnerRefused = (error: unknown): RegistrationOutcome => {
  if (!(error instanceof RunnerRefusal)) throw error;
  return { ok: false, code: error.code };
};

// Contract §6 "Registration bootstrap": a failed identity refuses registration.
const identityRefused: RegistrationOutcome = { ok: false, code: "UNSUPPORTED_REPOSITORY", result: { remedy: { text: IDENTITY_REMEDY } } };
const canceled: RegistrationOutcome = { ok: false, code: "CANCELED" };
// Feature 003 contract Δ3 `clone` step 5. The contract names no code for a top level other than the destination.
const notDestination: RegistrationOutcome = { ok: false, code: "REPOSITORY_UNAVAILABLE" };
// The Git-resolved roots, then the clone destination when the target names one.
const rootsOf = (r: DiscoveredRepository, destination: string | undefined) => [r.worktreeRoot, r.gitDirectory, r.commonDirectory, ...(destination === undefined ? [] : [destination])];
const topLevelDiffers = (identities: readonly PhysicalIdentity[]) => identities.length === 4 && !sameIdentity(identities[0]!, identities[3]!);
// Contract §5 "Deadline outcomes": a walk deadline of a registration gives DEADLINE.
const deadline: RegistrationOutcome = { ok: false, code: "DEADLINE" };

// Contract §3 "Worktree key": the SHA-256 of the 8 volume serial bytes and the 16 file ID bytes, in the hex order of the identity reply.
// A WSL worktree: the SHA-256 of the UTF-8 text `<distroGuid>:<fileSystemId>:<inode>`, each field as the identity reply holds it.
export function worktreeKey(identity: PhysicalIdentity): string {
  const hasher = new Bun.CryptoHasher("sha256");
  if ("distroGuid" in identity) return hasher.update(`${identity.distroGuid}:${identity.fileSystemId}:${identity.inode}`).digest("hex");
  return hasher.update(Buffer.from(identity.volumeSerial + identity.fileId, "hex")).digest("hex");
}

const registered = (w: Workspace): RegistrationOutcome => ({
  ok: true,
  result: { repositoryId: w.repositoryId, generation: w.generation, worktreeKey: w.worktreeKey, worktreeRoot: w.worktreeRoot },
});

// Contract §6 "Dismissal": an allowed dismissal goes on to the native confirmation.
export type DismissalOutcome = { ok: true } | { ok: false; code: ErrorCode; result?: { remedy: { text: string } } };
const dismissalRefused: DismissalOutcome = { ok: false, code: "STATE_UNKNOWN", result: { remedy: { text: DISCOVERY_REMEDIES.dismissalRefused } } };

// Contract §6 "Dismissal", Windows marker rule. Allowed when discovery in the marker context gives REPOSITORY_UNAVAILABLE, also the merged refusal,
// or when the resolved common-directory identity differs from the marker.
export async function dismissMarker(runner: GitRunner, target: RegistrationTarget, marker: { commonIdentity: PhysicalIdentity }): Promise<DismissalOutcome> {
  const { operationId, bootstrapId, installation, signal } = target;
  const { gitInstallationId } = installation;
  const stopped = (code: ErrorCode): DismissalOutcome => (code === "DEADLINE" || code === "CANCELED" ? { ok: false, code } : dismissalRefused);
  try {
    const discovered = await discoverRepository(runner, { operationId, bootstrapId, gitInstallationId, gitSelectedPath: installation.selectedPath, signal });
    if (!discovered.ok) return discovered.refusal.code === "REPOSITORY_UNAVAILABLE" ? { ok: true } : stopped(discovered.refusal.code);
    const context: ProcessContext = { contextKind: "repositoryDiscovery", bootstrapId, gitInstallationId };
    const found = await requestIdentities(runner, operationId, context, [discovered.repository.commonDirectory], signal);
    if (!found.ok) return "stop" in found ? stopped(found.stop === "deadline" ? "DEADLINE" : "CANCELED") : dismissalRefused;
    return sameIdentity(found.identities[0]!, marker.commonIdentity) ? dismissalRefused : { ok: true };
  } catch (error) {
    if (error instanceof RunnerRefusal) return { ok: false, code: error.code };
    if (signal.aborted) return { ok: false, code: "CANCELED" };
    throw error;
  }
}

// Contract §6 "Dismissal", WSL marker rule and decision W13. Allowed when `wslDistros` does not list the distro of the path,
// when the §11 probe reports the path `absent`, when discovery call 1 gives the merged refusal, or when the common-directory identity differs from the marker.
// A dismissal shows no Git confirmation, so discovery runs only with the approved session Git of the distro, unchanged since its probe, or with a saved match.
// `gits`: the approved session Git of each distro GUID. A saved match adds its Git. The path route selects the GUID, because a reimported distro has a new GUID.
export async function dismissWslMarker(
  runner: GitRunner & WslRunner,
  target: WslProbeTarget,
  marker: { commonIdentity: PhysicalIdentity },
  gits: Map<string, WslGit>,
): Promise<DismissalOutcome> {
  const { operationId, bootstrapId, signal } = target;
  const stopped = (code: ErrorCode): DismissalOutcome => (code === "DEADLINE" || code === "CANCELED" ? { ok: false, code } : dismissalRefused);
  try {
    const reply = await runner.wslDistros({ operationId, bootstrapId });
    if ("listed" in reply) {
      // Contract §11 "Route": a match that ignores ASCII letter case also names a listed distro.
      // ECMA-262 Canonicalize without the `u` flag never folds a non-ASCII character to ASCII.
      const path = routeWslPath(reply.path, { listed: reply.listed, registry: reply.keys });
      const segment = path.kind === "refused" && path.reason === "distro-missing" ? new RegExp(`^${RegExp.escape(path.distro)}$`, "i") : null;
      if (segment !== null && !reply.listed.some((name) => segment.test(name))) return { ok: true };
    }
    const route = routeRegistration(reply);
    if ("ok" in route || route.kind === "windows") return dismissalRefused;
    const probe = await runWslProbe(runner, route, target);
    if (!probe.ok) return "canceled" in probe ? { ok: false, code: "CANCELED" } : stopped(probe.code);
    // Contract §11 "Git per distro": the program checks come first, so `absent` counts only when the path rule refuses.
    const checked = checkWslProbe(route.distro, probe.facts, route.wslExecutable);
    if (!checked.ok) return checked.code === "UNSUPPORTED_REPOSITORY" && probe.facts.facts.selstat === "absent" ? { ok: true } : dismissalRefused;
    let session = gits.get(route.guid);
    // Contract §6 "Dismissal" (T409): a saved match registers the Git with `confirm: false`, so the shell shows no confirmation.
    if (session === undefined && savedMatch(route.saved, checked.git)) {
      const approved = await approveWslGit(runner, target, { ...checked.git, guid: route.guid }, undefined, route.saved);
      if (!approved.ok) return "code" in approved ? stopped(approved.code) : signal.aborted ? { ok: false, code: "CANCELED" } : dismissalRefused;
      gits.set(route.guid, approved.git);
      session = approved.git;
    }
    if (session === undefined || session.path !== checked.git.path || gitChanged(session, checked.git)) return dismissalRefused;
    const { gitInstallationId } = session;
    const discovered = await discoverRepository(runner, { operationId, bootstrapId, gitInstallationId, gitSelectedPath: session.path, signal, wsl: { distro: route.distro } });
    if (!discovered.ok) return isMergedRefusal(discovered.refusal) ? { ok: true } : stopped(discovered.refusal.code);
    const context: ProcessContext = { contextKind: "repositoryDiscovery", bootstrapId, gitInstallationId };
    const found = await requestWslIdentities(runner, operationId, context, [discovered.repository.commonDirectory], session, signal);
    if (!found.ok) return "stop" in found ? stopped(found.stop === "deadline" ? "DEADLINE" : "CANCELED") : dismissalRefused;
    return sameIdentity(found.identities[0]!, marker.commonIdentity) ? dismissalRefused : { ok: true };
  } catch (error) {
    if (error instanceof RunnerRefusal) return { ok: false, code: error.code };
    if (signal.aborted) return { ok: false, code: "CANCELED" };
    throw error;
  }
}

export function createRegistrations({ runner, unfinishedMutation, yieldBackground, onRelease, onRegister, fail }: RegistrationOptions) {
  const workspaces = new Map<string, Workspace>();
  // Contract §6 "Registration reuse and release": the replaced workspaces that wait for the end of their unfinished mutation.
  const leaving = new Set<string>();
  // The reuse, limit, and release decision and the `register` frame run one registration at a time.
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(body: () => Promise<T>): Promise<T> => {
    const next = tail.then(body);
    tail = next.catch(() => {});
    return next;
  };

  const release = (w: Workspace, replaced = false) => {
    workspaces.delete(w.repositoryId);
    leaving.delete(w.repositoryId);
    runner.release({ repositoryId: w.repositoryId });
    onRelease?.(w, replaced);
  };

  // Contract §6: `current` replaces every other workspace of its common identity. A workspace with an unfinished mutation goes when that mutation ends.
  const replace = (current: Workspace) => {
    leaving.delete(current.repositoryId);
    for (const w of [...workspaces.values()]) {
      if (w === current || !sameIdentity(w.commonIdentity, current.commonIdentity)) continue;
      if (unfinishedMutation(w.repositoryId)) leaving.add(w.repositoryId);
      else release(w, true);
    }
  };

  // Contract §6 "Registration reuse and release". The caller holds `exclusive`.
  // A registered workspace matches only with the same worktree identity, the same three paths, and the same `gitInstallationId`.
  // A move of the worktree or of the Git directory on one volume keeps the identities.
  async function commit(target: RegistrationTarget, repository: DiscoveredRepository, identities: PhysicalIdentity[], wsl?: WslGit): Promise<RegistrationOutcome> {
    if (target.signal.aborted) return canceled;
    const [rootIdentity, gitIdentity, commonIdentity] = identities as [PhysicalIdentity, PhysicalIdentity, PhysicalIdentity];
    const { worktreeRoot, gitDirectory, commonDirectory } = repository;
    const all = [...workspaces.values()];
    const same = all.find(
      (w) =>
        w.gitInstallationId === target.installation.gitInstallationId &&
        sameIdentity(w.worktreeIdentity[0], rootIdentity) &&
        sameIdentity(w.worktreeIdentity[1], gitIdentity) &&
        w.worktreeRoot === worktreeRoot &&
        w.gitDirectory === gitDirectory &&
        w.commonDirectory === commonDirectory,
    );
    if (same) {
      replace(same);
      return registered(same);
    }
    const released = all.filter((w) => !sameIdentity(w.commonIdentity, commonIdentity));
    await yieldBackground?.(released.map((w) => w.repositoryId));
    if (target.signal.aborted) return canceled;
    if (released.some((w) => unfinishedMutation(w.repositoryId))) return { ok: false, code: "BUSY" };
    if (all.length - released.length >= REGISTERED_WORKSPACES) return { ok: false, code: "WORKSPACE_LIMIT", result: { limit: REGISTERED_WORKSPACES } };

    const repositoryId = crypto.randomUUID();
    const { gitInstallationId } = target.installation;
    let reply;
    try {
      reply = await runner.register({ operationId: target.operationId, bootstrapId: target.bootstrapId, gitInstallationId, repositoryId, worktreeRoot, gitDirectory, commonDirectory });
    } catch (error) {
      return runnerRefused(error);
    }
    if ("stop" in reply) return deadline;
    if (reply.result !== "approved") return unavailable;
    // Contract §3 `chooseRepository`: Cancel preserves the current workspace.
    if (target.signal.aborted) {
      runner.release({ repositoryId });
      return canceled;
    }
    for (const w of released) release(w);
    const workspace: Workspace = {
      ...repository,
      repositoryId,
      gitInstallationId,
      worktreeIdentity: [rootIdentity, gitIdentity],
      commonIdentity,
      worktreeKey: worktreeKey(rootIdentity),
      generation: 0,
      ...(wsl ? { wsl } : {}),
    };
    workspaces.set(repositoryId, workspace);
    replace(workspace);
    onRegister?.(workspace);
    return registered(workspace);
  }

  return {
    // Contract §3 `chooseRepository` and `restoreWorkspace`: discovery and identities in the bootstrap context, then the `repositoryId`.
    async register(target: RegistrationTarget): Promise<RegistrationOutcome> {
      const { operationId, bootstrapId, installation, signal } = target;
      const context: ProcessContext = { contextKind: "repositoryDiscovery", bootstrapId, gitInstallationId: installation.gitInstallationId };
      let discovered;
      try {
        discovered = await discoverRepository(runner, { operationId, bootstrapId, gitInstallationId: installation.gitInstallationId, gitSelectedPath: installation.selectedPath, signal });
      } catch (error) {
        return runnerRefused(error);
      }
      if (!discovered.ok) return refused(discovered.refusal);
      let identities;
      try {
        identities = await requestIdentities(runner, operationId, context, rootsOf(discovered.repository, target.destination), signal);
      } catch (error) {
        return runnerRefused(error);
      }
      if (!identities.ok) return "stop" in identities ? (identities.stop === "deadline" ? deadline : canceled) : identityRefused;
      if (topLevelDiffers(identities.identities)) return notDestination;
      return exclusive(() => commit(target, discovered.repository, identities.identities));
    },
    // Contract §11: a WSL registration with the WSL Git of the route distro.
    // gaps.md W1: the probe bound the selected folder identity, so the first request here is discovery.
    async registerWsl(target: Omit<RegistrationTarget, "installation">, git: WslGit): Promise<RegistrationOutcome> {
      const { operationId, bootstrapId, signal } = target;
      const { gitInstallationId } = git;
      const context: ProcessContext = { contextKind: "repositoryDiscovery", bootstrapId, gitInstallationId };
      try {
        const discovered = await discoverRepository(runner, { operationId, bootstrapId, gitInstallationId, gitSelectedPath: git.path, signal, wsl: { distro: git.distro } });
        if (!discovered.ok) return refused(discovered.refusal);
        const found = await requestWslIdentities(runner, operationId, context, rootsOf(discovered.repository, target.destination), git, signal);
        if (!found.ok) return "stop" in found ? (found.stop === "deadline" ? deadline : canceled) : found;
        if (topLevelDiffers(found.identities)) return notDestination;
        const installation = { gitInstallationId, selectedPath: git.path };
        return exclusive(() => commit({ ...target, installation }, discovered.repository, found.identities, git));
      } catch (error) {
        return runnerRefused(error);
      }
    },
    // Contract §6 "Registration reuse and release": the end of a mutation releases its workspace when another worktree replaced it.
    // The release runs under the registration lock. A registration in flight can reuse the workspace before it.
    settle(repositoryId: string): void {
      if (!leaving.has(repositoryId)) return;
      exclusive(async () => {
        const w = workspaces.get(repositoryId);
        if (w !== undefined && leaving.has(repositoryId) && !unfinishedMutation(repositoryId)) release(w, true);
      }).catch(() => fail?.());
    },
    has: (repositoryId: string): boolean => workspaces.has(repositoryId),
    get: (repositoryId: string): Workspace | undefined => workspaces.get(repositoryId),
    // Contract §3 `chooseGit`: a new installation releases every workspace of the previous one, then the installation itself.
    // It holds the registration lock, so a registration in flight commits first or meets the released installation.
    // `busy`: a workspace has an unfinished mutation, and nothing changes. `stopped`: `proceed` gave false inside the lock, and nothing changes.
    releaseInstallation(gitInstallationId: string, proceed: () => boolean): Promise<"released" | "busy" | "stopped"> {
      return exclusive(async () => {
        if (!proceed()) return "stopped";
        const bound = [...workspaces.values()].filter((w) => w.gitInstallationId === gitInstallationId);
        if (bound.some((w) => unfinishedMutation(w.repositoryId))) return "busy";
        for (const w of bound) release(w);
        runner.release({ gitInstallationId });
        return "released";
      });
    },
  };
}

export type Registrations = ReturnType<typeof createRegistrations>;
