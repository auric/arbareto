// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Add01Icon, Copy01Icon, Delete02Icon, Link01Icon, Loading03Icon, MoreHorizontalIcon, PencilEdit01Icon, Scissor01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { z } from "zod";
import type { RemotesView } from "../../contracts/envelope";
import { REMOTE_SOURCES, type RemoteSource } from "../../contracts/errors";
import { nestedNames } from "../../contracts/remote-names";
import type { ConfigScope } from "../../contracts/operations";
import { OutputTail, useCopy } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { refusalText as fallbackText } from "../branches/texts";
import { ActionMenu, type ActionItem } from "../components/action-menu";
import { IconButton } from "../components/icon-button";
import { RUNNING_REASON, RunningTooltip } from "../components/running-tooltip";
import { Button } from "../components/ui/button";
import { AlertConfirm } from "../changes/RevertConfirm";
import { EXPIRED } from "../history/commit-texts";
import { isObject, isPlainName } from "../lib/utils";
import { itemReasons, readOnlyReason, readOnlyText, type RemoteStart } from "./remote-texts";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewWithTrust, SYNC_TRUST, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";

// Feature 022 spec FR-001 to FR-026, plan.md D10 to D13, "Visible texts", and "UI states". Contract Δ3 `listRemotes`, `remote-change`, `prune-check`, and `remote-prune`.

type Bridge = ReturnType<typeof createBridge>;
export type RemotesBridge = Pick<Bridge, "listRemotes" | "reviewWorkbench" | "runWorkbench" | "reviewSync" | "sync" | "cancel">;
type View = z.infer<typeof RemotesView>;
type Row = View["rows"][number];
type Target = { repositoryId: string; repositoryGeneration: number };

const count = (n: number) => n.toLocaleString("en-US");
// Plan.md "Visible texts", word for word.
const T = {
  title: "Remotes",
  loading: "Reading remotes…",
  empty: "This repository has no remotes. Select Add remote to add one.",
  noRepository: "Open a repository to manage its remotes.",
  fetchLabel: "Fetch:",
  push: "Push:",
  pushSame: "Push: same as fetch",
  pushDefault: "Default push remote",
  pushDefaultIn: (scope: string) => `Default push remote (${scope})`,
  // 022 plan.md "Texts approved with text pack 3": the 004 Git settings scope names in lower case.
  scopeMark: { system: "system", global: "global", worktree: "worktree", command: "command line", submodule: "submodule", unknown: "unknown scope" } satisfies Record<Exclude<ConfigScope, "local">, string>,
  tracking: (n: number) => `${count(n)} remote-tracking branches`,
  keyFile: "Key file:",
  noKeyFile: "No key file",
  changeKeyFile: "Change key file…",
  helper: (helper: string) => `Git runs the program git-remote-${helper} for this remote.`,
  rewrite: (n: number) => `${count(n)} URL rewrite rules exist. Git can use another URL than the URL shown.`,
  multiple: "This key has several values. Change it in a terminal.",
  overBound: (n: number) => `This repository has ${count(n)} remotes. Arbareto shows and changes up to 256.`,
  readError: "Arbareto cannot read the remotes.",
  retry: "Retry",
  add: "Add remote",
  changeUrl: "Change URL…",
  setPushUrl: "Set push URL…",
  clearPushUrl: "Clear push URL",
  noPushUrl: "no push URL",
  rename: "Rename…",
  remove: "Remove…",
  prune: "Prune…",
  usePushDefault: "Use as default push remote",
  stopPushDefault: "Stop using as default push remote",
  more: "More actions",
  copy: "Copy",
  name: "Name",
  url: "URL",
  pushUrl: "Push URL",
  newName: "New name",
  addButton: "Add",
  changeUrlButton: "Change URL",
  setPushUrlButton: "Set push URL",
  renameButton: "Rename",
  cancel: "Cancel",
  addNote: "Arbareto does not fetch the new remote. Select Fetch to get its branches.",
  renameNote: "Git renames the remote-tracking branches and the upstream of local branches.",
  signIn: "The stored URL holds sign-in data. Arbareto does not show it. Enter the full new URL.",
  exists: "A remote with this name exists.",
  overlap: (name: string) => `This name overlaps the remote ${name}. Git cannot keep their remote-tracking branches apart.`,
  nameCase: (name: string) => `This file system can treat both names as the same name. Rename the remote to a temporary name first, then to ${name}.`,
  refsExist: "Existing remote-tracking branches can conflict with this name. Select another name.",
  badName: "Git does not accept this name for a remote.",
  enterUrl: "Enter a URL.",
  urlControl: "The URL has a control character.",
  limit: "This repository has more than 256 remotes. Change them in a terminal.",
  password: "Remove the password from the URL. Arbareto does not store passwords in Git configuration.",
  stale: "The remote changed outside Arbareto. Review the new values.",
  missing: "This remote no longer exists.",
  renameBlocked: "Rename is not available. The remote has fetch settings that Git does not rename.",
  renameCommand: (name: string) => `git remote rename -- ${name} <new name>`,
  inProgress: "Wait for the merge, rebase, cherry-pick, or revert to end.",
  failed: "Git could not change the remote. Git output:",
  changeName: "Change remote",
  changing: (name: string) => `Changing ${name}…`,
  renameCanceled: "Rename canceled. Use Refresh to see the remote names.",
  removed: (name: string) => `Removed remote ${name}.`,
  removeTitle: (name: string) => `Remove remote ${name}?`,
  removeBody: (n: number) => `Git deletes the remote and its ${count(n)} remote-tracking branches with their reflogs.`,
  upstreams: (list: string[]) => `These branches lose their upstream: ${list.join(", ")}.`,
  removePushDefault: "This remote is the default push remote. Git removes that setting.",
  stillPushDefault: (scope: string) => `The ${scope} Git configuration still names this remote as the default push remote. Arbareto does not change it.`,
  removeButton: "Remove remote",
  checking: (remote: string) => `Checking ${remote}…`,
  pruneEmpty: (remote: string) => `No remote-tracking branches to prune for ${remote}.`,
  pruneTitle: (n: number, remote: string) => `Prune ${count(n)} remote-tracking branches of ${remote}?`,
  pruneBody: "The branches no longer exist on the remote. Git deletes these remote-tracking branches and their reflogs:",
  pruneButton: "Prune branches",
  pruneName: "Prune branches",
  pruned: (n: number, remote: string) => `Pruned ${count(n)} remote-tracking branches of ${remote}.`,
  pruneStale: "The remote-tracking branches changed since the check. Nothing was deleted. Select Prune… again.",
  pruneOutside: "Prune is not available. The fetch settings of this remote write outside remote-tracking branches. Use a terminal.",
  pruneTooMany: "More than 5,000 branches to prune.",
  useCommand: "Use the command in a terminal.",
  pruneCommand: (remote: string) => `git remote prune -- ${remote}`,
  prunePartial: (n: number, total: number) => `Git did not finish. ${count(n)} of ${count(total)} branches are gone.`,
  pruneApplying: (remote: string) => `Deleting remote-tracking branches of ${remote}…`,
  pruneFailed: (remote: string) => `Arbareto cannot check ${remote}. No branch is deleted. Select Details for the Git output.`,
  pruneCanceled: "The check stopped. No branch is deleted.",
};

export type RemotesPageProps = {
  bridge: RemotesBridge;
  target: Target | null;
  /** The 003 FR-035 key file entries of the app settings. Null in a WSL repository or before the settings load: the rows then show no key file line. */
  keyFiles: readonly { worktreeKey: string; remote: string; path: string }[] | null;
  worktreeKey: string | null;
  operationRunning: boolean;
  onOperation(op: StatusOperation): void;
  onEnded(response: BridgeResponse): void;
  /** Opens the key file setting (FR-024). */
  onKeyFile(): void;
  askTrust?: AskTrust;
  /** A References sidebar item (plan.md D16). The page reads it at mount only and starts it once, after the first settled read. */
  start?: RemoteStart | null;
  /** Called once at mount when `start` is set. */
  onStarted?(): void;
  /** Each `listRemotes` view that the page reads (plan.md D14). */
  onRemotesRead?(repositoryId: string, view: View): void;
};

type Read = { state: "loading" } | { state: "ready"; view: View } | { state: "failed"; output: string | null };
type FormKind = "add" | "set-url" | "set-push-url" | "rename";
/** `reviewed`: the review gave notes, so the change waits for a second press. An edit clears it. */
type Form = { kind: FormKind; remote: Row | null; name: string; url: string; refusal: string | null; output: string | null; reviewed: { token: string; notes: string[] } | null };
/** `remote` places the line under that row. Null, or a remote that left the list: the line shows below the list. */
type Notice = { remote: string | null; text: string; command?: string; output?: string };

/** The notice with its command. A remote name that a shell can read as more than text gets no command. */
const withCommand = (remote: string, text: string, command: string): Notice => (isPlainName(remote) ? { remote, text: `${text} ${T.useCommand}`, command } : { remote, text });
type Prune = { state: "checking"; remote: string; operationId: string | null } | { state: "confirm"; remote: string; planId: string; candidates: string[] } | { state: "applying"; remote: string };
type Removal = { row: Row; token: string; trackingCount: number; upstreamOf: string[]; pushDefault: boolean; stillPushDefault: string[] };

const resultOf = (response: BridgeResponse): Record<string, unknown> => (isObject(response.result) ? response.result : {});
const reasonOf = (response: BridgeResponse) => {
  const reason = resultOf(response).reason;
  return typeof reason === "string" ? reason : null;
};
// The run refusals that name their own cause: the page and the status bar state the same text.
const RUN_REASON: ReadonlyMap<string, string> = new Map([
  ["remote-missing", T.missing],
  ["remote-exists", T.exists],
  ["stale-remote", T.stale],
]);
const viewOf = (response: BridgeResponse): View | null => {
  const view = resultOf(response).view;
  return isObject(view) && Array.isArray(view.rows) ? (view as View) : null;
};
const tokenOf = (response: BridgeResponse): string | null => {
  const token = resultOf(response).workbenchToken;
  return response.state === "succeeded" && typeof token === "string" ? token : null;
};

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
/** Spec FR-016: one sentence for each scope outside the repository configuration that names the remote. Only these scopes have a text. */
const stillPushDefault = (plan: Record<string, unknown>) => (["system", "global", "worktree"] as const).filter((scope) => strings(plan.otherPushDefault).includes(scope)).map(T.stillPushDefault);
/** The lines that a form shows before its change runs: the remote helper program (spec FR-008) and the default push remote of a Rename (FR-016). Null: the plan has an unknown form. */
function notesOf(response: BridgeResponse, kind: FormKind): string[] | null {
  const plan = resultOf(response).plan;
  if (!isObject(plan)) return null;
  if (kind === "rename") return stillPushDefault(plan);
  if (!isObject(plan.url)) return null;
  const { helper } = plan.url;
  return helper === null ? [] : typeof helper === "string" ? [T.helper(helper)] : null;
}

/** Spec FR-012: the existing name M with N = M + "/" + text or M = N + "/" + text. For a rename, M can be the renamed remote (service `overlaps`).
 * Else the other name that the service refused as one path on a case-insensitive file system (service `pathConflict`). */
const overlapOf = (names: readonly string[], name: string, renamed: string | null) => names.find((m) => name.startsWith(`${m}/`) || m.startsWith(`${name}/`)) ?? names.find((m) => m !== renamed && nestedNames(m, name)) ?? null;

/** The approved text of a `remote-change` refusal (plan.md "Refusals"), or the 004 code form. `url` is the URL that the request sent. `renamed` is the remote of a Rename. */
function refusalOf(response: BridgeResponse, names: readonly string[], name: string, url?: string, renamed: string | null = null): string {
  const reason = reasonOf(response);
  if (response.code === "OPERATION_IN_PROGRESS") return T.inProgress;
  if (response.code === "STALE_REVIEW" && reason === "stale-remote") return T.stale;
  if (reason === "remote-exists") return T.exists;
  if (reason === "remote-missing") return T.missing;
  if (response.code === "WORKBENCH_UNAVAILABLE") {
    const overlap = reason === "remote-name-overlap" ? overlapOf(names, name, renamed) : null;
    if (overlap !== null) return T.overlap(overlap);
    if (reason === "remote-name-case") return T.nameCase(name);
    if (reason === "remote-refs-exist") return T.refsExist;
    if (reason === "invalid-remote-name") return T.badName;
    if (reason === "credentials-in-url") return T.password;
    if (reason === "multiple-values") return T.multiple;
    if (reason === "custom-fetch-refspec") return T.renameBlocked;
    if (reason === "limit") return T.limit;
    // The service gives `invalid-url` only for an empty URL or a URL with NUL, CR, or LF (`urlRefusal`).
    if (reason === "invalid-url" && url === "") return T.enterUrl;
    if (reason === "invalid-url" && url !== undefined && /[\0\r\n]/.test(url)) return T.urlControl;
    if (reason === "legacy-remote") return readOnlyReason({ reason });
    const source = resultOf(response).source;
    if (reason === "remote-outside-repository-config" && REMOTE_SOURCES.includes(source as RemoteSource)) return readOnlyReason({ reason, source: source as RemoteSource });
  }
  return fallbackText(response, "");
}

/** The Settings view page "Remotes" (FR-001). Actions apply at once and never wait for Save. */
export function RemotesPage({ bridge, target, keyFiles, worktreeKey, operationRunning, onOperation, onEnded, onKeyFile, askTrust, start: initialStart = null, onStarted, onRemotesRead }: RemotesPageProps) {
  const ids = { heading: useId(), list: useId(), tool: useId() };
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [form, showForm] = useState<Form | null>(null);
  // The newest form, also before its render. A review answer compares it with the form that it reviewed.
  const newestForm = useRef<Form | null>(null);
  const setForm = (next: Form | null) => {
    newestForm.current = next;
    showForm(next);
  };
  const [notice, setNotice] = useState<Notice | null>(null);
  const [prune, setPrune] = useState<Prune | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; byKey: boolean; row: boolean } | null>(null);
  const [toolAt, setToolAt] = useState(0);
  // The remote whose change runs, with its accessible running text (plan.md "UI states", row "action running").
  const [running, setRunning] = useState<{ remote: string; text: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // The repository that the page shows, null after the page closed.
  const shownFor = useRef<string | null>(null);
  const busy = useRef(false);
  const copy = useCopy();
  const repositoryId = target?.repositoryId ?? null;
  const generation = target?.repositoryGeneration ?? null;

  const load = () => {
    if (repositoryId === null || generation === null) return () => {};
    let current = true;
    const send = () =>
      void bridge.listRemotes({ repositoryId, repositoryGeneration: generation }).then((response) => {
        const view = response.state === "succeeded" && isObject(response.result) && Array.isArray(response.result.rows) ? (response.result as View) : null;
        // This read can cancel the sidebar read (contract §5), so the store takes the view also after an unmount.
        if (view !== null) onRemotesRead?.(repositoryId, view);
        if (!current) return;
        // Contract §5: a sidebar read of the workbench cancels this read. The workbench does not read again on a cancel.
        if (response.state === "canceled") return send();
        const output = resultOf(response).outputTail;
        setRead(view !== null ? { state: "ready", view } : { state: "failed", output: typeof output === "string" && output !== "" ? output : null });
      });
    send();
    return () => void (current = false);
  };
  useEffect(load, [bridge, repositoryId, generation]);
  useEffect(() => {
    shownFor.current = repositoryId;
    return () => void (shownFor.current = null);
  }, [repositoryId]);

  // Plan.md D16. Refs guard both one-shot steps: a StrictMode remount keeps refs and runs the effects again.
  const [start] = useState(initialStart);
  const told = useRef(false);
  const consumed = useRef(false);
  const runStart = useRef<(view: View) => void>(() => {});
  useEffect(() => {
    if (start === null || told.current) return;
    told.current = true;
    onStarted?.();
  }, [start, onStarted]);
  useEffect(() => {
    if (start === null || consumed.current || read.state === "loading") return;
    consumed.current = true;
    if (read.state === "ready") runStart.current(read.view);
  }, [start, read]);

  if (target === null)
    return (
      <section data-slot="remotes-page" aria-labelledby={ids.heading} className="flex flex-col gap-2">
        <h3 id={ids.heading} className="font-semibold">
          {T.title}
        </h3>
        <p>{T.noRepository}</p>
      </section>
    );

  const view = read.state === "ready" ? read.view : null;
  const rows = view?.rows ?? [];
  const names = rows.map((r) => r.name);
  const row = rows.find((r) => r.name === selected) ?? rows[0] ?? null;
  const at = row === null ? -1 : rows.indexOf(row);
  const ownKeys = keyFiles === null ? null : keyFiles.filter((k) => k.worktreeKey === worktreeKey);
  const multiple = (view?.pushDefaultMultiple.length ?? 0) > 1;
  const usesPushDefault = (r: Row) => r.pushDefault.some((p) => p.scope === "local");

  async function review(payload: Parameters<Bridge["reviewWorkbench"]>[1], open = () => shownFor.current === repositoryId): Promise<BridgeResponse> {
    return reviewWithTrust(() => bridge.reviewWorkbench(target!, payload), WORKBENCH_TRUST[payload.action], askTrust, open);
  }
  async function run(token: string, name: string, subject: string, runningText: string, outcome: (response: BridgeResponse) => string | undefined): Promise<BridgeResponse> {
    const texts: [string, string, string] = [name, runningText, name];
    setRunning({ remote: subject, text: runningText });
    const response = await trackOperation(
      "runWorkbench",
      undefined,
      (onProgress) => bridge.runWorkbench({ repositoryId: target!.repositoryId }, { workbenchToken: token, start: true }, onProgress),
      (op) => {
        const text = op.response === null ? undefined : (outcome(op.response) ?? RUN_REASON.get(reasonOf(op.response) ?? ""));
        onOperation({ ...op, texts, ...(text === undefined ? {} : { outcome: text }) });
      },
    ).finally(() => setRunning(null));
    onEnded(response);
    const next = viewOf(response);
    if (next !== null) setRead({ state: "ready", view: next });
    return response;
  }
  // The run result: null after success or cancellation, else the approved line (FR-010).
  function runNotice(response: BridgeResponse, remote: string | null): Notice | null {
    if (response.state === "succeeded" || response.state === "canceled") return null;
    const reason = reasonOf(response);
    if (response.code === "OPERATION_IN_PROGRESS") return { remote, text: T.inProgress };
    const known = RUN_REASON.get(reason ?? "");
    if (known !== undefined) return { remote, text: known };
    const output = resultOf(response).outputTail;
    if (response.code === "GIT_FAILED" || typeof output === "string") return { remote, text: T.failed, ...(typeof output === "string" ? { output } : {}) };
    return { remote, text: fallbackText(response, "") };
  }
  async function guarded(work: () => Promise<void>) {
    if (busy.current || operationRunning) return;
    busy.current = true;
    try {
      await work();
    } finally {
      busy.current = false;
    }
  }

  // ---- Changes (FR-007 to FR-017, FR-023) ----

  const change = (r: Row, c: Extract<Parameters<Bridge["reviewWorkbench"]>[1], { action: "remote-change" }>["change"]) => ({ action: "remote-change" as const, remote: r.name, token: r.token, change: c });

  function openForm(kind: FormKind, r: Row | null) {
    setNotice(null);
    if (kind === "rename" && r?.renameBlocked === "custom-fetch-refspec") return setNotice(withCommand(r.name, T.renameBlocked, T.renameCommand(r.name)));
    const urls = kind === "set-push-url" ? (r?.pushUrls ?? []) : (r?.fetchUrls ?? []);
    const shown = urls.length === 1 && !urls[0]!.hasUserInfo && urls[0]!.helper === null ? urls[0]!.text : "";
    setForm({ kind, remote: r, name: "", url: kind === "set-url" || kind === "set-push-url" ? shown : "", refusal: null, output: null, reviewed: null });
  }

  async function send(f: Form): Promise<void> {
    let token = f.reviewed?.token ?? null;
    if (token === null) {
      // The contract needs a name and a URL of 1 byte or more, so the empty fields refuse before any request.
      if ((f.kind === "add" || f.kind === "rename") && f.name === "") return setForm({ ...f, refusal: T.badName });
      if (f.kind !== "rename" && f.url === "") return setForm({ ...f, refusal: T.enterUrl });
      // The token comes from the newest view: a stale refusal reads the list again.
      const current = f.remote === null ? null : (rows.find((r) => r.name === f.remote!.name) ?? f.remote);
      const payload =
        f.kind === "add"
          ? { action: "remote-change" as const, change: { kind: "add" as const, name: f.name, url: f.url } }
          : change(current!, f.kind === "rename" ? { kind: "rename", name: f.name } : { kind: f.kind, url: f.url });
      // An edit, a close, or another repository during the review ends this change.
      const open = () => newestForm.current === f && shownFor.current === repositoryId;
      const reviewed = await review(payload, open);
      if (!open()) return;
      token = tokenOf(reviewed);
      if (token === null) {
        if (reasonOf(reviewed) === "stale-remote") load();
        return setForm({ ...f, refusal: refusalOf(reviewed, names, f.name, f.kind === "rename" ? undefined : f.url, f.kind === "rename" ? f.remote!.name : null), output: null });
      }
      const notes = notesOf(reviewed, f.kind);
      if (notes === null) return setForm({ ...f, refusal: fallbackText(reviewed, ""), output: null });
      if (notes.length > 0) return setForm({ ...f, refusal: null, output: null, reviewed: { token, notes } });
    }
    setForm(null);
    const subject = f.kind === "add" ? f.name : f.remote!.name;
    // The service forgets an old expired token, so a late press can also get UNKNOWN_TARGET.
    const expired = (r: BridgeResponse) => f.reviewed !== null && (r.code === "APPROVAL_EXPIRED" || r.code === "UNKNOWN_TARGET");
    const response = await run(token, T.changeName, subject, T.changing(subject), (r) => (expired(r) ? EXPIRED(FORM_BUTTON[f.kind]) : f.kind === "rename" && r.state === "canceled" ? T.renameCanceled : undefined));
    if (expired(response) && newestForm.current === null && shownFor.current === repositoryId) {
      const again = { ...f, reviewed: null };
      setForm(again);
      return send(again);
    }
    if (response.state === "succeeded" && (f.kind === "add" || f.kind === "rename")) setSelected(f.name);
    setNotice(runNotice(response, subject));
  }
  const submit = (f: Form) => guarded(() => send(f));

  const direct = (r: Row, c: Parameters<typeof change>[1]) =>
    guarded(async () => {
      setNotice(null);
      const reviewed = await review(change(r, c));
      const token = tokenOf(reviewed);
      if (token === null) {
        if (reasonOf(reviewed) === "stale-remote") load();
        return setNotice({ remote: r.name, text: refusalOf(reviewed, names, r.name) });
      }
      setNotice(runNotice(await run(token, T.changeName, r.name, T.changing(r.name), () => undefined), r.name));
    });

  const startRemove = (r: Row) =>
    guarded(async () => {
      setNotice(null);
      const reviewed = await review(change(r, { kind: "remove" }));
      if (shownFor.current !== repositoryId) return;
      const token = tokenOf(reviewed);
      const plan = resultOf(reviewed).plan;
      if (token === null || !isObject(plan)) {
        if (reasonOf(reviewed) === "stale-remote") load();
        return setNotice({ remote: r.name, text: refusalOf(reviewed, names, r.name) });
      }
      setRemoval({ row: r, token, trackingCount: typeof plan.trackingCount === "number" ? plan.trackingCount : r.trackingCount, upstreamOf: strings(plan.upstreamOf), pushDefault: plan.pushDefault === true, stillPushDefault: stillPushDefault(plan) });
    });

  const confirmRemove = (o: Removal) => {
    setRemoval(null);
    void guarded(async () => {
      const response = await run(o.token, T.changeName, o.row.name, T.changing(o.row.name), (r) => (r.state === "succeeded" ? T.removed(o.row.name) : undefined));
      setNotice(runNotice(response, o.row.name));
    });
  };

  // ---- Prune (FR-018 to FR-022) ----

  const startPrune = (r: Row) =>
    guarded(async () => {
      setNotice(null);
      setForm(null);
      const remote = r.name;
      setPrune({ state: "checking", remote, operationId: null });
      const reviewed = await reviewWithTrust(() => bridge.reviewSync(target!, { action: "prune-check", remote }), SYNC_TRUST["prune-check"], askTrust, () => shownFor.current === repositoryId);
      if (shownFor.current !== repositoryId) return setPrune(null);
      const syncToken = resultOf(reviewed).syncReviewToken;
      if (reviewed.state !== "succeeded" || typeof syncToken !== "string") {
        setPrune(null);
        return setNotice({ remote, text: reviewed.code === "OPERATION_IN_PROGRESS" ? T.inProgress : fallbackText(reviewed, "") });
      }
      const response = await trackOperation(
        "sync",
        undefined,
        (onProgress) => bridge.sync({ repositoryId: target!.repositoryId }, { syncReviewToken: syncToken, start: true }, onProgress),
        (op) => {
          onOperation({ ...op, sync: { action: "prune-check", remotes: [remote] } });
          const operationId = op.progress?.operationId;
          if (op.response === null && typeof operationId === "string") setPrune((p) => (p?.state === "checking" && p.remote === remote ? { ...p, operationId } : p));
        },
      );
      if (shownFor.current !== repositoryId) return setPrune(null);
      const check = resultOf(response).prune;
      if (response.state === "canceled") return (setPrune(null), setNotice({ remote, text: T.pruneCanceled }));
      if (response.state !== "succeeded" || !isObject(check)) return (setPrune(null), setNotice({ remote, text: T.pruneFailed(remote) }));
      if (check.state === "ready" && typeof check.planId === "string" && Array.isArray(check.candidates)) {
        const candidates = check.candidates.flatMap((c) => (isObject(c) && typeof c.shortName === "string" ? [c.shortName] : []));
        return setPrune({ state: "confirm", remote, planId: check.planId, candidates });
      }
      setPrune(null);
      if (check.state === "empty") return setNotice({ remote, text: T.pruneEmpty(remote) });
      if (check.reason === "prune-outside-remote-tracking") return setNotice({ remote, text: T.pruneOutside });
      if (check.reason === "prune-too-many") return setNotice(withCommand(remote, T.pruneTooMany, T.pruneCommand(remote)));
      setNotice({ remote, text: T.pruneFailed(remote) });
    });

  const confirmPrune = (p: Extract<Prune, { state: "confirm" }>) =>
    void guarded(async () => {
      setPrune({ state: "applying", remote: p.remote });
      const reviewed = await review({ action: "remote-prune", planId: p.planId, count: p.candidates.length });
      const token = tokenOf(reviewed);
      if (token === null) return (setPrune(null), setNotice({ remote: p.remote, text: reasonOf(reviewed) === "prune-stale" ? T.pruneStale : reviewed.code === "OPERATION_IN_PROGRESS" ? T.inProgress : fallbackText(reviewed, "") }));
      const done = (r: BridgeResponse) => (r.state === "succeeded" && typeof resultOf(r).deleted === "number" ? T.pruned(resultOf(r).deleted as number, p.remote) : reasonOf(r) === "prune-stale" ? T.pruneStale : undefined);
      const response = await run(token, T.pruneName, p.remote, T.pruneApplying(p.remote), done);
      setPrune(null);
      const { deleted, outputTail } = resultOf(response);
      if (response.state === "failed-with-effects" && typeof deleted === "number") return setNotice({ remote: p.remote, text: T.prunePartial(deleted, p.candidates.length), ...(typeof outputTail === "string" ? { output: outputTail } : {}) });
      const text = done(response);
      setNotice(text !== undefined ? { remote: p.remote, text } : runNotice(response, p.remote));
    });

  // ---- Actions (plan.md D10, D12, D13) ----

  type Action = { label: string; icon?: IconSvgElement; reason: string | null; danger?: boolean; start(anchor: HTMLElement | null): void };
  function actionsOf(r: Row): Record<"changeUrl" | "setPushUrl" | "clearPushUrl" | "pushDefault" | "rename" | "prune" | "remove", Action> {
    const config = (operationRunning ? RUNNING_REASON : null) ?? readOnlyText(r);
    const items = itemReasons(r, operationRunning);
    const stop = usesPushDefault(r);
    return {
      changeUrl: { label: T.changeUrl, icon: PencilEdit01Icon, reason: config, start: () => openForm("set-url", r) },
      setPushUrl: { label: T.setPushUrl, reason: config, start: () => openForm("set-push-url", r) },
      clearPushUrl: { label: T.clearPushUrl, reason: config ?? (r.pushUrls.length === 0 ? T.noPushUrl : null), start: () => void direct(r, { kind: "clear-push-url" }) },
      pushDefault: { label: stop ? T.stopPushDefault : T.usePushDefault, reason: config ?? (multiple ? T.multiple : null), start: () => void direct(r, { kind: "push-default", value: !stop }) },
      rename: { label: T.rename, reason: items.rename, start: () => openForm("rename", r) },
      prune: { label: T.prune, icon: Scissor01Icon, reason: items.prune, start: () => void startPrune(r) },
      remove: { label: T.remove, icon: Delete02Icon, reason: items.remove, danger: true, start: () => void startRemove(r) },
    };
  }
  runStart.current = (current) => {
    if (start === null || current.overBound !== null) return;
    const r = current.rows.find((c) => c.name === start.remote);
    if (r === undefined) return setNotice({ remote: null, text: T.missing });
    setSelected(r.name);
    if (start.action === "manage") return;
    const action = actionsOf(r)[start.action];
    if (action.reason === null) action.start(null);
  };
  const menuItem = (a: Action): ActionItem => ({ label: a.label, icon: a.icon, reason: a.reason, running: a.reason !== null && a.reason === RUNNING_REASON, danger: a.danger, onSelect: () => (setMenu(null), a.start(null)) });

  const select = (index: number) => {
    const next = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (next !== undefined) setSelected(next.name);
  };
  const rowElement = (index: number) => list.current?.querySelector<HTMLElement>(`#${CSS.escape(`${ids.list}-${index}`)}`) ?? null;
  function onListKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    // An inline form or result under a row keeps its own keys.
    if (event.target !== event.currentTarget) return;
    const keys: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 };
    if (event.key in keys) {
      event.preventDefault();
      return select(keys[event.key]!);
    }
    // Windows sends Shift+F10 and the Menu key to the focused element.
    if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
      const anchor = rowElement(at);
      if (anchor === null) return;
      event.preventDefault();
      setMenu({ anchor, byKey: true, row: true });
    }
  }
  function onToolKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(":scope > button, :scope > * > button")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const keys: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 };
    if (index < 0 || !(event.key in keys)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(buttons.length - 1, keys[event.key]!));
    setToolAt(next);
    buttons[next]?.focus();
  }

  const actions = row === null ? null : actionsOf(row);
  const tools: Action[] = [
    { label: T.add, icon: Add01Icon, reason: operationRunning ? RUNNING_REASON : null, start: () => openForm("add", null) },
    ...(actions === null ? [] : [actions.changeUrl, actions.setPushUrl, actions.rename, actions.prune, actions.remove]),
  ];
  // The toolbar keeps one Tab stop (FR-026): the last focused control, or the last control when that one went.
  const toolStop = Math.min(toolAt, actions === null ? tools.length - 1 : tools.length);
  const toolbar =
    read.state === "ready" && view !== null ? (
      <div role="toolbar" aria-labelledby={ids.heading} className="flex flex-wrap items-center gap-1" onKeyDown={onToolKey}>
        {tools.map((a, index) => (
          <Fragment key={a.label}>
            <RunningTooltip reason={a.reason}>
              <Button
                variant="outline"
                size="sm"
                tabIndex={index === toolStop ? 0 : -1}
                aria-disabled={a.reason === null ? undefined : true}
                aria-describedby={a.reason === null ? undefined : `${ids.tool}-${index}`}
                data-danger={a.danger ? "true" : undefined}
                onFocus={() => setToolAt(index)}
                onClick={(event) => (a.reason === null ? a.start(event.currentTarget) : undefined)}
              >
                {a.icon === undefined ? null : <HugeiconsIcon icon={a.icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />}
                {a.label}
              </Button>
            </RunningTooltip>
            {a.reason === null ? null : (
              <span id={`${ids.tool}-${index}`} hidden>
                {a.reason}
              </span>
            )}
          </Fragment>
        ))}
        {actions === null ? null : (
          <IconButton
            icon={MoreHorizontalIcon}
            label={T.more}
            tabIndex={toolStop === tools.length ? 0 : -1}
            aria-haspopup="menu"
            aria-expanded={menu !== null && !menu.row}
            onFocus={() => setToolAt(tools.length)}
            onClick={(event) => setMenu({ anchor: event.currentTarget, byKey: false, row: false })}
          />
        )}
      </div>
    ) : null;

  const formView = form === null ? null : <RemoteForm form={form} onChange={setForm} onSubmit={(f) => void submit(f)} onCancel={() => setForm(null)} />;
  // Mockup boards Remotes-Forms and Remotes-Prune: forms and results sit under their row. A line of a remote that left the list shows below the list.
  const placed = (remote: string | null) => (remote !== null && names.includes(remote) ? remote : null);
  const slot = (remote: string | null) => {
    const own = [
      form !== null && form.remote !== null && placed(form.remote.name) === remote && remote !== null ? <div key="form">{formView}</div> : null,
      prune?.state === "checking" && placed(prune.remote) === remote ? (
        <div key="checking" role="status" className="flex items-center gap-2">
          <span>{T.checking(prune.remote)}</span>
          <Button variant="outline" size="sm" onClick={() => (prune.operationId === null ? undefined : void bridge.cancel({ operationId: prune.operationId }))}>
            {T.cancel}
          </Button>
        </div>
      ) : null,
      notice !== null && placed(notice.remote) === remote ? (
        <div key="notice" role="status" className="flex flex-col items-start gap-1">
          <p>{notice.text}</p>
          {notice.output === undefined ? null : <OutputTail text={notice.output} />}
          {notice.command === undefined ? null : (
            <div className="flex items-center gap-1">
              <code className="font-mono select-text">{notice.command}</code>
              <IconButton icon={Copy01Icon} label={T.copy} onClick={() => copy(notice.command!)} />
            </div>
          )}
        </div>
      ) : null,
    ].filter((e) => e !== null);
    return own.length === 0 ? null : <div className={remote === null ? "flex flex-col gap-2" : "flex flex-col gap-2 px-2 pb-2"}>{own}</div>;
  };
  const busyOf = (r: Row) => (prune?.state === "applying" && prune.remote === r.name ? T.pruneApplying(r.name) : running?.remote === r.name ? running.text : null);
  const addForm = form?.kind === "add" ? formView : null;

  let body: ReactNode;
  if (read.state === "loading") body = <p className="text-muted-text">{T.loading}</p>;
  else if (read.state === "failed")
    body = (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="font-semibold">{T.readError}</p>
        {read.output === null ? null : <OutputTail text={read.output} />}
        <Button variant="outline" size="sm" onClick={() => (setRead({ state: "loading" }), load())}>
          {T.retry}
        </Button>
      </div>
    );
  else if (view!.overBound !== null) body = (
    <>
      {addForm}
      <p>{T.overBound(view!.overBound.count)}</p>
    </>
  );
  else if (rows.length === 0) body = (
    <>
      {addForm}
      <p>{T.empty}</p>
    </>
  );
  else
    body = (
      <div
        ref={list}
        role="listbox"
        aria-labelledby={ids.heading}
        tabIndex={0}
        aria-activedescendant={at < 0 ? undefined : `${ids.list}-${at}`}
        className="flex flex-col rounded-sm border border-divider"
        onKeyDown={onListKey}
      >
        {addForm === null ? null : (
          <div role="none" className="border-b border-divider p-2">
            {addForm}
          </div>
        )}
        {rows.map((r, index) => (
          <div key={r.name} role="none" className="border-b border-divider last:border-b-0">
            <RemoteRow
              id={`${ids.list}-${index}`}
              row={r}
              selected={index === at}
              busy={busyOf(r)}
              keyFile={ownKeys === null ? undefined : (ownKeys.find((k) => k.remote === r.name)?.path ?? null)}
              onKeyFile={onKeyFile}
              onSelect={() => setSelected(r.name)}
              onMenu={(anchor) => (setSelected(r.name), setMenu({ anchor, byKey: false, row: true }))}
            />
            {slot(r.name)}
          </div>
        ))}
      </div>
    );

  return (
    <section data-slot="remotes-page" aria-labelledby={ids.heading} className="flex flex-col gap-2">
      <h3 id={ids.heading} className="font-semibold">
        {T.title}
      </h3>
      {view !== null && view.rewriteRules > 0 ? <p role="note">{T.rewrite(view.rewriteRules)}</p> : null}
      {toolbar}
      {body}
      {slot(null)}
      {menu === null || actions === null || row === null ? null : (
        <ActionMenu
          label={row.name}
          groups={[
            [actions.changeUrl, actions.setPushUrl, actions.clearPushUrl].map(menuItem),
            [menuItem(actions.pushDefault)],
            // The keyboard path of the row link "Change key file…": the list keeps one Tab stop (FR-026).
            ...(keyFiles !== null && row.editable === true ? [[{ label: T.changeKeyFile, icon: Link01Icon, onSelect: () => (setMenu(null), onKeyFile()) }]] : []),
            [actions.rename, actions.prune, actions.remove].map(menuItem),
          ]}
          open
          onOpenChange={(next) => void (next || setMenu(null))}
          anchor={menu.anchor}
          side={menu.row ? undefined : "bottom"}
          byKey={menu.byKey}
          finalFocus={() => (menu.row ? (list.current ?? true) : menu.anchor)}
        />
      )}
      {removal === null ? null : (
        <AlertConfirm
          title={T.removeTitle(removal.row.name)}
          body={T.removeBody(removal.trackingCount)}
          paths={null}
          more={null}
          notices={[...(removal.pushDefault ? [T.removePushDefault] : []), ...removal.stillPushDefault]}
          noUndo={false}
          button={T.removeButton}
          cancel={T.cancel}
          onConfirm={() => confirmRemove(removal)}
          onCancel={() => setRemoval(null)}
          finalFocus={() => list.current ?? true}
        >
          {removal.upstreamOf.length === 0 ? null : <p className="[overflow-wrap:anywhere]">{T.upstreams(removal.upstreamOf)}</p>}
        </AlertConfirm>
      )}
      {prune?.state === "confirm" ? (
        <AlertConfirm
          title={T.pruneTitle(prune.candidates.length, prune.remote)}
          body={T.pruneBody}
          paths={null}
          more={null}
          notices={[]}
          noUndo={false}
          button={T.pruneButton}
          cancel={T.cancel}
          onConfirm={() => confirmPrune(prune)}
          onCancel={() => setPrune(null)}
          finalFocus={() => list.current ?? true}
        >
          <ul className="max-h-[360px] overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[calc(18px+var(--grow))] select-text">
            {prune.candidates.map((name) => (
              <li key={name} className="break-all">
                {name}
              </li>
            ))}
          </ul>
        </AlertConfirm>
      ) : null}
    </section>
  );
}

// `keyFile` undefined: no key file line (WSL). Null: "No key file".
// 001 plan.md "Motion" part 6 (user decision 2026-12-12). It spins only under `prefers-reduced-motion: no-preference`; else it is a static mark.
// The stroke is `currentColor`, so forced colors keep the mark. The visible running text carries the busy state.
const Spinner = () => <HugeiconsIcon icon={Loading03Icon} strokeWidth={2} aria-hidden="true" data-slot="busy-mark" className="size-(--icon-size) shrink-0 motion-safe:animate-spin" />;

/** One remote row. `busy` is the running text of the row action, or null. */
function RemoteRow({ id, row, selected, busy, keyFile, onKeyFile, onSelect, onMenu }: { id: string; row: Row; selected: boolean; busy: string | null; keyFile: string | null | undefined; onKeyFile(): void; onSelect(): void; onMenu(anchor: HTMLElement): void }) {
  const reason = readOnlyText(row);
  const url = (u: Row["fetchUrls"][number], label: string, key: string) => (
    <div key={key} className="flex flex-col">
      <span>
        <span className="text-muted-text">{label}</span> <span className="font-mono [overflow-wrap:anywhere]">{u.helper ?? u.text}</span>
      </span>
      {u.helper === null ? null : <span className="text-muted-text">{T.helper(u.helper)}</span>}
    </div>
  );
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-busy={busy === null ? undefined : true}
      data-remote={row.name}
      className={`flex flex-col gap-1 px-2 py-1 ${selected ? "bg-selected-row" : ""}`}
      onClick={onSelect}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(event.currentTarget);
      }}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-1">
        {/* Plan.md D11: a remote name never splits at "/". */}
        <span className="flex items-center gap-1">
          {busy === null ? null : <Spinner />}
          <span data-slot="remote-name" className="font-semibold [overflow-wrap:anywhere]">
            {row.name}
          </span>
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          {row.fetchUrls.map((u, i) => url(u, T.fetchLabel, `f${i}`))}
          {row.pushUrls.length === 0 ? <span className="text-muted-text">{T.pushSame}</span> : row.pushUrls.map((u, i) => url(u, T.push, `p${i}`))}
          {busy === null ? null : <span className="text-muted-text">{busy}</span>}
        </div>
        <div className="flex flex-col">
          {row.pushDefault.map((p) => (
            <span key={p.scope} data-slot="push-default">
              {p.scope === "local" ? T.pushDefault : T.pushDefaultIn(T.scopeMark[p.scope])}
            </span>
          ))}
          <span>{T.tracking(row.trackingCount)}</span>
          {keyFile === undefined ? null : keyFile === null ? (
            <span className="text-muted-text">{T.noKeyFile}</span>
          ) : (
            <span>
              <span className="text-muted-text">{T.keyFile}</span> <span className="font-mono [overflow-wrap:anywhere]">{keyFile}</span>
            </span>
          )}
          {keyFile === undefined || row.editable !== true ? null : (
            // The list is one Tab stop (FR-026), so the link takes no Tab stop. The row menu item gives the keyboard path.
            <button type="button" tabIndex={-1} className="self-start text-link underline" onClick={onKeyFile}>
              <HugeiconsIcon icon={Link01Icon} strokeWidth={2} aria-hidden="true" className="mr-1 inline size-(--icon-size)" />
              {T.changeKeyFile}
            </button>
          )}
        </div>
      </div>
      {reason === null ? null : <p data-slot="read-only-reason">{reason}</p>}
    </div>
  );
}

const FORM_BUTTON: Record<FormKind, string> = { add: T.addButton, "set-url": T.changeUrlButton, "set-push-url": T.setPushUrlButton, rename: T.renameButton };

/** One inline form per page (plan.md "UI states"). Enter submits the form; the confirmations of Remove and Prune are modal. */
function RemoteForm({ form, onChange, onSubmit, onCancel }: { form: Form; onChange(form: Form): void; onSubmit(form: Form): void; onCancel(): void }) {
  const refusalId = useId();
  const notesId = useId();
  const named = form.kind === "add" || form.kind === "rename";
  const urled = form.kind !== "rename";
  const signIn = form.kind === "set-url" ? form.remote?.fetchUrls.some((u) => u.hasUserInfo) : form.kind === "set-push-url" ? form.remote?.pushUrls.some((u) => u.hasUserInfo) : false;
  const describedBy = form.refusal !== null ? refusalId : form.reviewed !== null ? notesId : undefined;
  const field = (label: string, value: string, set: (value: string) => void, autoFocus: boolean) => (
    <label className="flex flex-col gap-1">
      {label}
      <input
        type="text"
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        aria-invalid={form.refusal === null ? undefined : true}
        aria-describedby={describedBy}
        className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2 font-mono"
        value={value}
        onChange={(event) => set(event.target.value)}
      />
    </label>
  );
  return (
    <form
      data-slot="remote-form"
      data-kind={form.kind}
      aria-label={form.remote?.name}
      className="flex max-w-[640px] flex-col gap-2 rounded-sm border border-divider p-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit(form);
      }}
      onKeyDown={(event) => {
        // A held Enter key is one press.
        if (event.key === "Enter" && event.repeat) return event.preventDefault();
        if (event.key !== "Escape") return;
        // This Escape ends the composition. The Settings view must not take it as Close.
        if (event.nativeEvent.isComposing) return event.stopPropagation();
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      {signIn ? <p>{T.signIn}</p> : null}
      {named ? field(form.kind === "add" ? T.name : T.newName, form.name, (name) => onChange({ ...form, name, refusal: null, reviewed: null }), true) : null}
      {urled ? field(form.kind === "set-push-url" ? T.pushUrl : T.url, form.url, (url) => onChange({ ...form, url, refusal: null, reviewed: null }), !named) : null}
      {form.refusal === null ? null : (
        <p id={refusalId} role="alert">
          {form.refusal}
        </p>
      )}
      {form.kind === "add" ? <p className="text-muted-text">{T.addNote}</p> : form.kind === "rename" ? <p className="text-muted-text">{T.renameNote}</p> : null}
      {form.reviewed === null ? null : (
        <div id={notesId} role="alert">
          {form.reviewed.notes.map((note) => (
            <p key={note} className="[overflow-wrap:anywhere]">
              {note}
            </p>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {T.cancel}
        </Button>
        {/* `detail` counts the clicks of one gesture: a double-click on the first press is no second press. */}
        <Button type="submit" size="sm" aria-describedby={describedBy} onClick={(event) => void (form.reviewed !== null && event.detail > 1 && event.preventDefault())}>
          {FORM_BUTTON[form.kind]}
        </Button>
      </div>
    </form>
  );
}
