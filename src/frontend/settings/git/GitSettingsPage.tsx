// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
// Type-only imports keep zod out of the renderer bundle.
import type { z } from "zod";
import type { ReadGitSettingsResult } from "../../../contracts/envelope";
import { proxyHasUserInfo } from "../../../contracts/user-info";
import { codeText, OutputTail, unknownFormText, unknownReadText } from "../../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../../bridge";
import { RUNNING_REASON, RunningTooltip } from "../../components/running-tooltip";
import { matches } from "../../components/switcher-popover";
import { Button } from "../../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { labelColumns } from "../../layout/fonts";
import { KEYS } from "../../keyboard/shortcuts";
import { isObject } from "../../lib/utils";
import { trackOperation, type StatusOperation } from "../../status/OperationStatus";
import { PRESETS, type Preset } from "./presets";
import { ENUM_LABELS, TEXTS, type EntryScope, type Scope } from "./texts";

// Feature 004 spec FR-058 to FR-065 and FR-067, plan.md D11 and D15 "Settings", contract Δ3 `readGitSettings` and `config-save`, data-model §2 and §9.

export type GitSettings = z.infer<typeof ReadGitSettingsResult>;
export type ConfigValue = GitSettings["values"][number];
type ConfigEntry = ConfigValue["entries"][number];
type Writable = "local" | "global";
type Target = { repositoryId: string; repositoryGeneration: number };
export type GitBridge = Pick<ReturnType<typeof createBridge>, "readGitSettings" | "reviewWorkbench" | "runWorkbench">;

/** The FR-060 pages in page order. A tool key of `readGitSettings` follows its tool key (contract Δ3). */
export const GIT_PAGES: { name: string; keys: string[] }[] = [
  { name: "User", keys: ["user.name", "user.email"] },
  { name: "Editor and tools", keys: ["core.editor", "commit.template", "diff.tool", "merge.tool"] },
  { name: "Line endings", keys: ["core.autocrlf", "i18n.filesencoding"] },
  { name: "Pull and push", keys: ["pull.rebase", "pull.ff", "push.default", "push.autosetupremote"] },
  { name: "Fetch", keys: ["fetch.prune"] },
  { name: "Merge and rebase", keys: ["merge.autostash", "rebase.autostash", "rebase.autosquash", "rebase.updaterefs"] },
  { name: "Credentials", keys: ["credential.helper"] },
  { name: "Advanced", keys: ["rerere.enabled", "rerere.autoupdate", "http.proxy"] },
];
const TOOL_SECTIONS: Record<string, string> = { "diff.tool": "difftool.", "merge.tool": "mergetool." };

/** Pending changes of one scope: the new value, or null to unset. */
type Pending = Record<string, string | null>;
type Read = { state: "loading" } | { state: "loaded"; value: GitSettings } | { state: "failed"; text: ReactNode };

export type GitSettingsProps = {
  bridge: GitBridge;
  /** Null without an open repository. The hook then reads nothing (plan D15). */
  target: Target | null;
  /** True while any Git operation runs. Save then gives the running reason in its tooltip only (plan D15 running rule). */
  operationRunning: boolean;
  onOperation(op: StatusOperation): void;
  /** The store's `ended("runWorkbench", response)`. */
  onEnded(response: BridgeResponse): void;
};

const own = (value: ConfigValue, scope: Writable): ConfigEntry | undefined => value.scopes[scope][0];
const writable = (scope: Scope): scope is Writable => scope === "local" || scope === "global";
/** A value equal to the read is no change. */
const isStored = (value: ConfigValue, scope: Writable, next: string | null) => {
  const entry = own(value, scope);
  return entry === undefined ? next === null : next === entry.value;
};
type PlanChange = { key: string; earlier: { origin: string; value: string | null } | null };
// Contract Δ3: a `config-save` plan change holds `key` and `earlier`.
const isPlanChange = (c: unknown): c is PlanChange =>
  isObject(c) && typeof c.key === "string" && (c.earlier === null || (isObject(c.earlier) && typeof c.earlier.origin === "string" && (c.earlier.value === null || typeof c.earlier.value === "string")));

/** The read, the pending changes of each writable scope, and Save. One instance lives for the open Settings view. */
export function useGitSettings({ bridge, target, operationRunning, onOperation, onEnded }: GitSettingsProps) {
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [pending, setPending] = useState<Record<Writable, Pending>>({ local: {}, global: {} });
  const [messages, setMessages] = useState<Record<Writable, ReactNode[]>>({ local: [], global: [] });
  const say = (scope: Writable, text: ReactNode) => setMessages((m) => (m[scope].includes(text) ? m : { ...m, [scope]: [...m[scope], text] }));
  const [saving, setSaving] = useState(false);
  /** The changes of the last save. The shown read is old for their keys until `phase` is "read". */
  const sent = useRef<{ scope: Writable; values: Pending; phase: "running" | "ended" | "read" } | null>(null);
  // Cancel and a repository switch remount the rows, so a row drops its local state, such as an open Custom field.
  // A new read keeps the rows, because a remount drops the focus to `body`, out of reach of Ctrl+S and Escape.
  const [epoch, setEpoch] = useState(0);
  const seq = useRef(0);
  const repositoryId = target?.repositoryId ?? null;
  const repositoryGeneration = target?.repositoryGeneration ?? null;

  const reload = useCallback(() => {
    const mine = ++seq.current;
    if (repositoryId === null) return;
    void bridge.readGitSettings({ repositoryId }).then((response) => {
      if (mine !== seq.current) return;
      const result = response.result as Partial<GitSettings> | undefined;
      const ok = response.state === "succeeded" && Array.isArray(result?.values) && isObject(result?.files);
      if (sent.current?.phase === "ended") {
        // A failed read also ends the wait. The page then shows the read failure as the reason.
        setSaving(false);
        if (ok) sent.current.phase = "read";
      }
      setRead(ok ? { state: "loaded", value: result as GitSettings } : { state: "failed", text: response.state === "succeeded" ? unknownReadText("The Git settings") : codeText(TEXTS.loadFailed, response.code ?? response.state) });
    });
  }, [bridge, repositoryId]);
  useEffect(() => reload(), [reload, repositoryGeneration]);
  // Each new read drops the drafts that equal it, and the drafts of a key that it does not hold, such as a key of an earlier diff tool.
  useLayoutEffect(() => {
    if (read.state !== "loaded") return;
    if (sent.current?.phase === "read") sent.current = null;
    const held = sent.current;
    for (const scope of ["local", "global"] as const) {
      const find = (key: string) => read.value.values.find((v) => v.key === key);
      const stays = (key: string, value: string | null) => {
        const now = find(key);
        return (held?.scope === scope && key in held.values) || (now !== undefined && !isStored(now, scope, value));
      };
      const drafts = Object.entries(pending[scope]);
      if (drafts.every(([key, value]) => stays(key, value))) continue;
      setPending((p) => ({ ...p, [scope]: Object.fromEntries(Object.entries(p[scope]).filter(([key, value]) => stays(key, value))) }));
      if (drafts.some(([key, value]) => find(key) === undefined && !stays(key, value))) say(scope, TEXTS.changedOutside);
    }
    // Only a new read runs this. `pending` is the value of the same render.
  }, [read]);
  // A switch drops the read, the message, the pending changes, and the Save state of the earlier repository. A reload of the same repository keeps them.
  // Layout timing moves `owner` before any later reply of an earlier `save`.
  const owner = useRef(repositoryId);
  useLayoutEffect(() => {
    if (owner.current === repositoryId) return;
    owner.current = repositoryId;
    setRead({ state: "loading" });
    setPending({ local: {}, global: {} });
    sent.current = null;
    setMessages({ local: [], global: [] });
    setSaving(false);
    setEpoch((e) => e + 1);
  }, [repositoryId]);

  function change(scope: Writable, value: ConfigValue, next: string | null) {
    const inFlight = sent.current?.scope === scope && value.key in sent.current.values;
    setPending((p) => {
      const scoped = { ...p[scope] };
      if (!inFlight && isStored(value, scope, next)) delete scoped[value.key];
      else scoped[value.key] = next;
      return { ...p, [scope]: scoped };
    });
  }
  const cancel = (scope: Writable) => {
    setPending((p) => ({ ...p, [scope]: {} }));
    setMessages((m) => ({ ...m, [scope]: [] }));
    setEpoch((e) => e + 1);
  };

  const clearMessage = useCallback((scope: Scope) => writable(scope) && setMessages((m) => ({ ...m, [scope]: [] })), []);

  async function save(scope: Writable) {
    if (target === null || repositoryId === null || read.state !== "loaded" || saving || operationRunning) return;
    const shown = read.value;
    const scoped = pending[scope];
    const changes = Object.entries(scoped).map(([key, value]) => ({ key, value }));
    if (changes.length === 0) return;
    setSaving(true);
    const mine = { scope, values: scoped, phase: "running" as "running" | "ended" | "read" };
    sent.current = mine;
    setMessages((m) => ({ ...m, [scope]: [] }));
    // The user can type while the save runs. Only a written key that still holds the sent value leaves the changes here. The next read drops the rest.
    const settle = (written: (key: string) => boolean = () => false) => {
      mine.phase = "ended";
      setPending((p) => ({ ...p, [scope]: Object.fromEntries(Object.entries(p[scope]).filter(([key, value]) => !(key in scoped && written(key) && value === scoped[key]))) }));
    };
    // A reply that arrives after a repository switch belongs to the earlier repository, so it sets no state.
    const moved = () => owner.current !== repositoryId;
    const review = await bridge.reviewWorkbench(target, { action: "config-save", scope, changes });
    if (moved()) return;
    const reviewed = isObject(review.result) ? review.result : {};
    const token = review.state === "succeeded" && typeof reviewed.workbenchToken === "string" ? reviewed.workbenchToken : null;
    if (token === null) {
      settle();
      const reason = typeof reviewed.reason === "string" ? reviewed.reason : null;
      // Contract Δ6: the service refuses each sent proxy value with user information. Without it, the stored value is the cause.
      const credentials = proxyHasUserInfo(scoped["http.proxy"] ?? null) ? TEXTS.proxyRefused : TEXTS.readOnly["credentials-in-value"]();
      say(scope, review.state === "succeeded" ? unknownFormText(TEXTS.save) : reason === "credentials-in-value" ? credentials : codeText(TEXTS.unavailable, reason ?? review.code ?? review.state));
      if (reason !== null) reload();
      else {
        // Nothing was written, so the shown read is still right.
        mine.phase = "read";
        setSaving(false);
        setRead((r) => ({ ...r }));
      }
      return;
    }
    // Contract Δ3: the plan `earlier` entry shows a change between the read and the review. The run needs the shown values.
    const plan = isObject(reviewed.plan) && Array.isArray(reviewed.plan.changes) ? (reviewed.plan.changes as unknown[]) : null;
    // Plan D15 "Malformed result": without the plan changes of known form, the earlier check has no input.
    if (plan === null || !plan.every(isPlanChange)) {
      settle();
      say(scope, unknownFormText(TEXTS.save));
      reload();
      return;
    }
    const same = plan.every((c) => {
      const value = shown.values.find((v) => v.key === c.key);
      const entry = value === undefined ? undefined : own(value, scope);
      return c.earlier === null ? entry === undefined : entry !== undefined && entry.origin === c.earlier.origin && entry.value === c.earlier.value;
    });
    if (!same) {
      settle();
      say(scope, TEXTS.changedOutside);
      reload();
      return;
    }
    const response = await trackOperation(
      "runWorkbench",
      undefined,
      (onProgress) => bridge.runWorkbench({ repositoryId }, { workbenchToken: token, start: true }, onProgress),
      (op) => onOperation({ ...op, texts: TEXTS.run }),
    );
    onEnded(response);
    if (moved()) return;
    const result = isObject(response.result) ? response.result : {};
    const written = new Set(Array.isArray(result.written) ? (result.written as string[]) : []);
    const failed = isObject(result.failed) && typeof result.failed.key === "string" ? (result.failed as { key: string; exitCode: number | null; reason?: string }) : null;
    const stale = typeof result.stale === "string" ? result.stale : null;
    const tail = typeof result.outputTail === "string" && result.outputTail !== "" ? result.outputTail : null;
    const done = response.state === "succeeded" && failed === null && stale === null;
    settle((key) => done || written.has(key));
    if (done) say(scope, TEXTS.saved);
    else if (response.code === "STALE_REVIEW") say(scope, TEXTS.staleReview);
    else
      say(
        scope,
        <>
          {failed !== null ? <p>{TEXTS.writeFailed(failed.key, failed.reason, failed.exitCode)}</p> : null}
          {stale !== null ? <p>{TEXTS.staleKey(stale)}</p> : null}
          {failed === null && stale === null ? <p>{codeText(TEXTS.failed, response.code ?? response.state)}</p> : null}
          {tail === null ? null : <OutputTail text={tail} />}
        </>,
      );
    reload();
  }

  return { read, pending, messages, saving, operationRunning, epoch, change, cancel, clearMessage, save };
}
export type GitSettingsState = ReturnType<typeof useGitSettings>;

/** The scope part of the scope bar: the four scopes and the file of the selected one (FR-058, FR-059). */
export function ScopePicker({ scope, onScope, files, wslDistro }: { scope: Scope; onScope(scope: Scope): void; files: GitSettings["files"] | null; wslDistro: string | null }) {
  const legend = useId();
  const fileId = useId();
  const options: { value: Scope; label: string; readOnly: boolean }[] = [
    { value: "effective", label: "Effective", readOnly: true },
    { value: "local", label: TEXTS.scopeName("local"), readOnly: false },
    { value: "global", label: TEXTS.scopeName("global"), readOnly: false },
    { value: "system", label: TEXTS.scopeName("system"), readOnly: true },
  ];
  const file = files === null ? null : scopeFile(scope, files, wslDistro);
  return (
    <>
      <fieldset data-slot="scope-picker" aria-labelledby={legend} className="flex shrink-0 items-center rounded-sm border border-control-border">
        <legend id={legend} className="sr-only">
          {TEXTS.scope}
        </legend>
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-1.5 px-3 has-checked:bg-selected-row has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-accent-role" style={{ height: "var(--h-button)" }}>
            <input type="radio" name="scope" value={o.value} checked={scope === o.value} onChange={() => onScope(o.value)} aria-describedby={scope === o.value && file !== null ? fileId : undefined} className="sr-only" />
            {o.label}
            {o.readOnly ? " " : null}
            {o.readOnly ? <span className="font-normal text-muted-text">{TEXTS.readOnlyMark}</span> : null}
          </label>
        ))}
      </fieldset>
      {file === null ? null : (
        // Plan D16 "Geometry": the scope bar keeps one row, so a long file line ends with an ellipsis.
        <Tooltip>
          <TooltipTrigger data-slot="scope-file" render={<span id={fileId} className="min-w-0 truncate text-muted-text" />}>
            {file}
          </TooltipTrigger>
          <TooltipContent>{file}</TooltipContent>
        </Tooltip>
      )}
    </>
  );
}

function scopeFile(scope: Scope, files: GitSettings["files"], wslDistro: string | null): ReactNode {
  if (scope === "effective") return TEXTS.effectiveNote;
  if (scope === "system") return files.system === null ? null : TEXTS.readsFrom(files.system);
  const file = files[scope];
  if (file !== null) return TEXTS.writesTo(file);
  if (scope === "global" && wslDistro !== null) return <WslGlobal distro={wslDistro} />;
  return scope === "global" ? TEXTS.noGlobalFile : TEXTS.noLocalFile;
}

/** 006 plan.md D16 "WSL Global header": the FR-020 text, with the variable and the file name in the code font. */
function WslGlobal({ distro }: { distro: string }) {
  const [head, tail] = TEXTS.wslGlobal(distro).split("GIT_CONFIG_GLOBAL");
  const [middle, end] = tail!.split("~/.gitconfig");
  const code = (text: string) => <code className="font-mono text-text">{text}</code>;
  return (
    <>
      {head}
      {code("GIT_CONFIG_GLOBAL")}
      {middle}
      {code("~/.gitconfig")}
      {end}
    </>
  );
}

/** 006 plan.md D13: on WSL, a null global file means Git's `--global` rule, so Global stays writable. */
const scopeWritable = (scope: Writable, files: GitSettings["files"], wslDistro: string | null) => files[scope] !== null || (scope === "global" && wslDistro !== null);

const Code = ({ children }: { children: string }) => <code className="font-mono break-all">{children}</code>;
const shownValue = (e: ConfigEntry) => e.value ?? "";

function Entries({ entries }: { entries: ConfigEntry[] }) {
  if (entries.length === 0) return <span className="text-muted-text">{TEXTS.notSet}</span>;
  return (
    <ul className="flex flex-col">
      {entries.map((e, i) => (
        <li key={i}>
          <Code>{shownValue(e)}</Code> <span className="text-muted-text">{TEXTS.from(e.scope, e.origin)}</span>
        </li>
      ))}
    </ul>
  );
}

type RowProps = { value: ConfigValue; scope: Writable; locked: boolean; pending: Pending; onChange(next: string | null): void; describedBy?: string };

function BoolControl({ value, scope, locked, pending, onChange }: RowProps) {
  const name = useId();
  const note = useId();
  const entry = own(value, scope);
  const next = value.key in pending ? pending[value.key] : undefined;
  const state = next !== undefined ? (next === null ? "unset" : next) : entry === undefined ? "unset" : entry.reading;
  const other = value.entries.filter((e) => e.scope !== scope).at(-1);
  const options: [string, string, string | null][] = [
    ["unset", TEXTS.notSet, null],
    ["true", TEXTS.on, "true"],
    ["false", TEXTS.off, "false"],
  ];
  return (
    <div className="flex flex-col gap-0.5">
      <div role="radiogroup" aria-label={TEXTS.label(value.key)} aria-describedby={entry === undefined ? note : undefined} className="flex flex-wrap items-center gap-3">
        {options.map(([id, label, written]) => (
          <label key={id} className="flex items-center gap-1.5">
            <input type="radio" name={name} checked={state === id} disabled={locked} onChange={() => onChange(written)} />
            {label}
          </label>
        ))}
      </div>
      {/* Plan D15: the note shows only when the read of the selected scope holds no entry for the key. */}
      {entry !== undefined ? null : (
        <span id={note} className="text-muted-text">
          {other === undefined ? TEXTS.notSetDefault : TEXTS.notSetOther(other.reading ?? shownValue(other), other.scope)}
        </span>
      )}
    </div>
  );
}

function EnumControl({ value, scope, locked, pending, onChange }: RowProps) {
  const name = useId();
  const entry = own(value, scope);
  const values = value.type.kind === "enum" ? value.type.values : [];
  const next = value.key in pending ? pending[value.key] : undefined;
  const current = next !== undefined ? (next ?? "") : entry === undefined ? "" : (entry.reading ?? shownValue(entry));
  // A value that Git cannot read for the key keeps its own option, so the control shows it unchanged.
  const extra = current !== "" && !values.includes(current) ? current : null;
  const options: [string, ReactNode][] = [
    ["", TEXTS.notSet],
    ...values.map((v): [string, ReactNode] => [
      v,
      <>
        {ENUM_LABELS[value.key]?.[v] ?? v} <span className="text-muted-text">({v})</span>
      </>,
    ]),
    ...(extra === null ? [] : [[extra, <Code key="extra">{extra}</Code>] as [string, ReactNode]]),
  ];
  return (
    <div role="radiogroup" aria-label={TEXTS.label(value.key)} className="flex flex-col gap-0.5">
      {options.map(([v, label]) => (
        <label key={v} className="flex items-center gap-1.5">
          <input type="radio" name={name} value={v} checked={current === v} disabled={locked} onChange={() => onChange(v === "" ? null : v)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

/** An element that leaves with the focus passes it on, so the focus stays in the view. */
const passFocus = (to: (left: HTMLElement) => HTMLElement | null | undefined) => (element: HTMLElement | null) => () => {
  if (element?.contains(document.activeElement)) to(element)?.focus();
};
const toSelect = passFocus((field) => field.closest("[data-key]")?.querySelector("select"));
const toPage = passFocus((row) => row.closest('[data-view="settings"]')?.querySelector<HTMLElement>('[data-section="pageContent"]'));

function TextControl({ value, scope, locked, pending, onChange, label, describedBy }: RowProps & { label?: string }) {
  const entry = own(value, scope);
  const next = value.key in pending ? pending[value.key] : undefined;
  const current = next !== undefined ? (next ?? "") : entry === undefined ? "" : shownValue(entry);
  return (
    <input
      ref={toSelect}
      type="text"
      aria-label={label ?? TEXTS.label(value.key)}
      aria-describedby={describedBy}
      autoComplete="off"
      spellCheck={false}
      readOnly={locked}
      value={current}
      onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
      className="h-(--h-row) w-full max-w-[480px] rounded-sm border border-control-border bg-surface px-2 font-mono read-only:bg-canvas"
    />
  );
}

function PresetControl(props: RowProps & { presets: readonly Preset[]; wsl: boolean }) {
  const { value, scope, locked, pending, onChange, wsl } = props;
  const presets = wsl ? [] : props.presets;
  const entry = own(value, scope);
  const next = value.key in pending ? pending[value.key] : undefined;
  const current = next !== undefined ? next : entry === undefined ? null : shownValue(entry);
  const isPreset = current !== null && presets.some((p) => p.value === current);
  const [custom, setCustom] = useState(current !== null && !isPreset);
  const stored = entry === undefined ? null : shownValue(entry);
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) {
    setSeen(stored);
    // An open Custom field of a draft stays open.
    if (next === undefined) setCustom(current !== null && !isPreset);
  }
  const selected = custom ? "custom" : current === null ? "" : isPreset ? current : "custom";
  return (
    <div className="flex flex-col gap-1">
      <select
        aria-label={TEXTS.label(value.key)}
        disabled={locked}
        value={selected}
        onChange={(e) => {
          const v = e.target.value;
          setCustom(v === "custom");
          if (v !== "custom") onChange(v === "" ? null : v);
        }}
        className="h-(--h-row) w-[max(224px,17em)] max-w-full rounded-sm border border-control-border bg-surface px-1"
      >
        <option value="">{TEXTS.notSet}</option>
        {presets.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
        <option value="custom">{TEXTS.custom}</option>
      </select>
      {selected === "custom" ? <TextControl {...props} label={`${TEXTS.label(value.key)}, ${TEXTS.custom}`} /> : null}
      {current !== null && selected !== "" ? <span className="text-muted-text">{TEXTS.writesPreset(value.key, current)}</span> : null}
      {wsl ? <span className="text-muted-text">{TEXTS.wslPresets}</span> : null}
    </div>
  );
}

/** One key in the selected scope. Effective and System show the entries only (FR-058). */
function KeyRow({ value, scope, files, pending, wslDistro, onChange }: { value: ConfigValue; scope: Scope; files: GitSettings["files"]; pending: Pending; wslDistro: string | null; onChange(next: string | null): void }) {
  const wsl = wslDistro !== null;
  const label = TEXTS.label(value.key);
  const reasonId = useId();
  const noteId = useId();
  const note = value.key === "http.proxy" ? TEXTS.proxyNote : null;
  let body: ReactNode;
  if (scope === "effective") body = <Entries entries={value.effective === null ? [] : [value.effective]} />;
  else if (scope === "system") body = <Entries entries={value.scopes.system} />;
  else {
    const reason = value.readOnly[scope];
    const entries = value.scopes[scope];
    const props: RowProps = { value, scope, locked: reason !== null || !scopeWritable(scope, files, wslDistro), pending, onChange, describedBy: [reason === null ? "" : reasonId, note === null ? "" : noteId].filter(Boolean).join(" ") || undefined };
    const presets = PRESETS.get(value.key);
    const control =
      reason === "multi-value" ? null : value.type.kind === "bool" ? <BoolControl {...props} /> : value.type.kind === "enum" ? <EnumControl {...props} /> : presets !== undefined ? <PresetControl {...props} presets={presets} wsl={wsl} /> : <TextControl {...props} />;
    const entry = entries[0];
    body = (
      <>
        {reason === "multi-value" || reason === "unreadable-value" ? <Entries entries={entries} /> : null}
        {control === null ? null : (
          <div ref={toPage} className="contents">
            {control}
          </div>
        )}
        {reason === null ? null : <span id={reasonId} className="text-warning">{reason === "multi-value" ? TEXTS.readOnly[reason](value.key) : reason === "included" ? TEXTS.readOnly.included(entry?.origin ?? "") : TEXTS.readOnly[reason]()}</span>}
        {value.key in pending ? (
          <span>
            <span className="font-semibold text-accent-role">{TEXTS.changed}</span> <span className="text-muted-text">{TEXTS.was(entry === undefined ? null : shownValue(entry))}</span>
          </span>
        ) : null}
      </>
    );
  }
  return (
    <div data-key={value.key} className="grid gap-x-3 gap-y-1 border-b border-divider py-2" style={{ gridTemplateColumns: labelColumns(220) }}>
      <div className="flex min-w-0 flex-col">
        <span>{label}</span>
        <span className="font-mono break-all text-muted-text">{value.key}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        {body}
        {note === null ? null : (
          <span id={noteId} className="text-muted-text">
            {note}
          </span>
        )}
      </div>
    </div>
  );
}

/** Plan D15 "Find a setting": the 001 switcher rule over the key label and the Git key name. */
export const keyMatches = (key: string, query: string) => query === "" || matches(TEXTS.label(key), query) || matches(key, query);

/** The keys of one FR-060 page in page order. Without a read, the page has no tool keys. */
export function pageKeys(name: string, values: readonly ConfigValue[] | null): string[] {
  const keys = GIT_PAGES.find((p) => p.name === name)?.keys ?? [];
  return values === null ? keys : pageValues(name, values).map((v) => v.key);
}

/** The keys of one FR-060 page, with the tool keys after their tool. */
function pageValues(name: string, values: readonly ConfigValue[]): ConfigValue[] {
  const keys = GIT_PAGES.find((p) => p.name === name)?.keys ?? [];
  return keys.flatMap((key) => {
    const value = values.find((v) => v.key === key);
    const section = TOOL_SECTIONS[key];
    const tools = section === undefined ? [] : values.filter((v) => v.key.startsWith(section));
    return value === undefined ? tools : [value, ...tools];
  });
}

/** One Git configuration page in the selected scope, with the pending changes and Save (FR-064, FR-065). */
export function GitPage({ name, scope, query, settings, wslDistro }: { name: string; scope: Scope; query: string; settings: GitSettingsState; wslDistro: string | null }) {
  const { read, pending, messages, epoch, change, clearMessage } = settings;
  // A message goes away with the page or the scope that showed it. A late result waits for its own scope.
  useEffect(() => () => void clearMessage(scope), [name, scope, clearMessage]);
  if (read.state === "loading") return <p className="text-muted-text">{TEXTS.loading}</p>;
  if (read.state === "failed") return <p role="alert">{read.text}</p>;
  const { values, files } = read.value;
  const scoped: Pending = writable(scope) ? pending[scope] : {};
  return (
    <div className="flex flex-col">
      {writable(scope) && scopeWritable(scope, files, wslDistro) ? <p className="text-muted-text">{TEXTS.emptyRemoves}</p> : null}
      {pageValues(name, values)
        .filter((value) => keyMatches(value.key, query))
        .map((value) => (
        <KeyRow key={`${scope}:${value.key}:${epoch}`} value={value} scope={scope} files={files} pending={scoped} wslDistro={wslDistro} onChange={(next) => writable(scope) && change(scope, value, next)} />
      ))}
      <div role="status" className="flex flex-col gap-1 pt-2">
        {writable(scope)
          ? messages[scope].map((message, i) => (
              <div key={i} className="flex flex-col gap-1">
                {message}
              </div>
            ))
          : null}
      </div>
    </div>
  );
}

/** The save row of the selected scope. Plan D16 "Geometry": the view shows it as a full-width footer. */
export function SaveRow({ scope, settings }: { scope: Scope; settings: GitSettingsState }) {
  const { read, pending, saving, operationRunning, cancel, save } = settings;
  const reason = useId();
  const count = writable(scope) ? Object.keys(pending[scope]).length : 0;
  if (!writable(scope) || count === 0) return null;
  // `save` refuses without a loaded read, so Save states the read state as its reason. Only the saving and the running reasons are tooltip-only (001 plan.md "Disabled controls").
  const quiet = saving ? TEXTS.saving : operationRunning ? RUNNING_REASON : null;
  const blocked = quiet ?? (read.state === "loading" ? TEXTS.loading : read.state === "failed" ? read.text : null);
  return (
    <div ref={toPage} data-slot="settings-save" className="flex shrink-0 flex-wrap items-center gap-2 border-t border-divider bg-canvas px-3 py-2">
      <span className="flex-1">{TEXTS.pending(count, scope)}</span>
      <Button variant="outline" disabled={saving} onClick={() => cancel(scope)}>
        {TEXTS.cancel}
      </Button>
      <RunningTooltip reason={quiet}>
        <Button disabled={blocked !== null} focusableWhenDisabled aria-keyshortcuts={KEYS.save.aria} aria-describedby={blocked === null ? undefined : reason} onClick={() => blocked === null && void save(scope)}>
          {`${TEXTS.save} (${KEYS.save.text})`}
        </Button>
      </RunningTooltip>
      {blocked === null ? null : (
        <span id={reason} hidden={quiet !== null} className="text-muted-text">
          {blocked}
        </span>
      )}
    </div>
  );
}
