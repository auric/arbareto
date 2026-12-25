// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Cancel01Icon, Search01Icon, Settings02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { unknownFormText, unknownReadText } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { ConfirmPopover } from "../components/confirm-popover";
import { IconButton } from "../components/icon-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { scopedAction } from "../keyboard/shortcuts";
import type { StatusOperation } from "../status/OperationStatus";
import { PULL_ACTIONS } from "../sync/PullSplitButton";
import type { Environment } from "../../contracts/envelope";
import { APPEARANCE_PAGE, AppearancePage, type AppearanceBridge } from "./AppearancePage";
import { AppChoice } from "./AppChoice";
import { puttyUnavailableText } from "./ConnectTerminal";
import { GIT_PAGES, GitPage, keyMatches, pageKeys, SaveRow, ScopePicker, useGitSettings, type GitBridge } from "./git/GitSettingsPage";
import { appFailedText, TEXTS, type Scope } from "./git/texts";
import type { SpellingStore } from "../spelling/store";
import { CloneFolderSettings, KeyFileSettings, SshClientSettings, syncSettingsOf, type Change, type KeyProposal, type SettingsBridge, type SyncSettings } from "./SettingsDialog";
import { SpellingPage, type SpellingBridge } from "./SpellingPage";
import { BACKGROUND_PAGE, BackgroundFetchPage, type BackgroundFetchBridge } from "./BackgroundFetchPage";
import { TOOLS_PAGE } from "../tools/open-tools";
import { ToolsPage, type ToolsBridge } from "./ToolsPage";
import { UPDATES_PAGE, UpdatesPage, type UpdatesBridge } from "./UpdatesPage";
import type { AskTrust } from "../trust/ask";
import { RemotesPage, type RemotesBridge, type RemotesPageProps } from "./RemotesPage";
import type { RemoteStart } from "./remote-texts";

// Feature 004 plan.md D15 "Views", "Settings", and the F6 order, O-7. Spec FR-058 to FR-068. Contract Δ3 `readGitSettings`, `config-save`, `setSwitchChoice`, Δ14.
// Feature 006 plan.md D15: "Spelling" follows "Branch switch".

// Feature 027 plan.md D7: "Background fetch" follows "SSH".
// Feature 018 plan.md, visible texts: "Appearance", "Tools", and "Updates" follow "Spelling".
const APP_PAGES = ["SSH", BACKGROUND_PAGE, "Clone", "Branch switch", "Spelling", APPEARANCE_PAGE, TOOLS_PAGE, UPDATES_PAGE];
// Feature 022 plan.md D2: "Remotes" follows the Git pages.
const PAGES = [...GIT_PAGES.map((p) => p.name), "Remotes", ...APP_PAGES];

export type SettingsViewProps = {
  bridge: SettingsBridge & GitBridge & SpellingBridge & RemotesBridge & BackgroundFetchBridge & ToolsBridge & AppearanceBridge & UpdatesBridge & Pick<ReturnType<typeof createBridge>, "setDefaultPullAction" | "setSwitchChoice">;
  /** The open repository and its generation, or null. Without it, the Git pages need an open repository (plan D15). */
  target: { repositoryId: string; repositoryGeneration: number } | null;
  /** The distro of a WSL workspace (`location.distro`), else null. The editor and tool presets are Windows commands (004 plan D15). On WSL, Global follows Git's `--global` rule (006 plan D13). */
  wslDistro: string | null;
  /** The build channel. A `local` build has no update check (018 FR-031). */
  channel?: Environment["buildIdentity"]["channel"];
  /** Feature 006 plan.md D15: the spelling store of the window session. */
  spelling: SpellingStore;
  /** The open repository: its `worktreeKey` and the `readTrust` key file proposals. Null without a repository. */
  repository: { worktreeKey: string; proposals: KeyProposal[] } | null;
  /** True while a Git operation runs (plan D15 running rule). */
  operationRunning: boolean;
  onOperation(op: StatusOperation): void;
  onEnded(response: BridgeResponse): void;
  /** The trust question of the Workbench, for the page "Remotes" (022 research.md R6). */
  askTrust: AskTrust;
  /** Each response that carries new app settings. */
  onSettings?(response: BridgeResponse): void;
  /** The page to open on, such as "Editor and tools" (spec FR-093). Without it, the view opens on its D15 first page. */
  page?: string;
  /** Feature 022 plan.md D16: the References sidebar item that the page "Remotes" starts. */
  remoteStart?: RemoteStart | null;
  onRemoteStarted?(): void;
  /** A new value mounts the page "Remotes" again, so that it takes `remoteStart`. No other page mounts again. */
  remoteRound?: number;
  /** A new value shows `page` and clears the find query. */
  pageRequest?: number;
  onRemotesRead?: RemotesPageProps["onRemotesRead"];
  /** The page that shows now, or null while the search finds none. */
  onPage?(page: string | null): void;
  /** Returns to the earlier view without a write (FR-068). */
  onClose(): void;
};

type Read = { state: "loading" } | { state: "loaded"; value: SyncSettings } | { state: "failed"; text: string };

/** The Settings view, a full view inside the main window (FR-068). It holds the Git configuration pages and the app pages. */
export function SettingsView({ bridge, target, wslDistro, channel, spelling, repository, operationRunning, onOperation, onEnded, askTrust, onSettings, page: initialPage, remoteStart, onRemoteStarted, remoteRound, pageRequest, onRemotesRead, onPage, onClose }: SettingsViewProps) {
  const heading = useId();
  const [page, setPage] = useState(initialPage ?? (target === null ? "SSH" : "User"));
  const [scope, setScope] = useState<Scope>("local");
  const [query, setQuery] = useState("");
  const [request, setRequest] = useState(pageRequest);
  if (request !== pageRequest) {
    setRequest(pageRequest);
    if (initialPage !== undefined) setPage(initialPage);
    setQuery("");
  }
  const git = useGitSettings({ bridge, target, operationRunning, onOperation, onEnded });
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [failure, setFailure] = useState<ReactNode>(null);
  const busy = useRef(false);
  const section = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [closing, setClosing] = useState(false);
  // Esc and Close never drop Git setting changes without a confirmation.
  const close = () => (Object.keys(git.pending.local).length + Object.keys(git.pending.global).length > 0 ? setClosing(true) : onClose());
  useEffect(() => {
    let current = true;
    const read = bridge.readSyncSettings();
    // Feature 006 data-model §8: the same result carries the spelling selection.
    spelling.settings(read);
    void read.then((response) => {
      if (!current) return;
      const value = syncSettingsOf(response);
      setRead(value !== null ? { state: "loaded", value } : { state: "failed", text: response.state === "succeeded" ? unknownReadText("The settings") : `The settings did not load: ${response.code ?? response.state}.` });
    });
    return () => void (current = false);
  }, [bridge, spelling]);
  // Focus moves into the view at open and back to the opener at close.
  useLayoutEffect(() => {
    const opener = document.activeElement;
    section.current?.querySelector<HTMLElement>("h2")?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  const change: Change = async (send, refusals) => {
    if (busy.current) return null;
    busy.current = true;
    try {
      const response = await send();
      if (response.state === "canceled") return null;
      const next = syncSettingsOf(response);
      if (next === null) {
        const refusal = response.state === "rejected" && response.code !== undefined ? refusals?.[response.code] : undefined;
        setFailure(puttyUnavailableText(response) ?? refusal ?? (response.state === "succeeded" ? unknownFormText("The setting change") : appFailedText(response)));
        return null;
      }
      setFailure(null);
      setRead({ state: "loaded", value: next });
      onSettings?.(response);
      return next;
    } finally {
      busy.current = false;
    }
  };

  const app = (render: (settings: SyncSettings) => ReactNode) =>
    read.state === "loading" ? <p className="text-muted-text">The settings are still loading…</p> : read.state === "failed" ? <p role="alert">{read.text}</p> : render(read.value);
  const gitPage = (name: string) => (target === null ? <p>{TEXTS.needsRepository}</p> : <GitPage name={name} scope={scope} query={query} settings={git} wslDistro={wslDistro} />);
  // Plan D15 "Find a setting": a query keeps only the Git pages with a matching key. The app pages hold no Git key.
  const values = git.read.state === "loaded" ? git.read.value.values : null;
  const shown = query === "" ? PAGES : GIT_PAGES.map((p) => p.name).filter((name) => pageKeys(name, values).some((key) => keyMatches(key, query)));
  const active = shown.includes(page) ? page : (shown[0] ?? null);
  useEffect(() => onPage?.(active), [onPage, active]);
  function content(name: string): ReactNode {
    if (name === "SSH")
      return app((settings) => (
        <>
          <SshClientSettings settings={settings} change={change} bridge={bridge} />
          <KeyFileSettings settings={settings} change={change} bridge={bridge} repository={repository} />
        </>
      ));
    if (name === BACKGROUND_PAGE) return app((settings) => <BackgroundFetchPage settings={settings} change={change} bridge={bridge} />);
    if (name === "Clone") return app((settings) => <CloneFolderSettings settings={settings} change={change} bridge={bridge} />);
    if (name === "Branch switch")
      return app((settings) => (
        <AppChoice
          slot="switch-choice"
          heading={TEXTS.switchChoice}
          note={TEXTS.switchChoiceNote}
          options={[
            { value: "keep", label: TEXTS.keep },
            { value: "stash", label: TEXTS.stash },
          ]}
          value={settings.switchChoice}
          onChange={(choice) => void change(() => bridge.setSwitchChoice({ choice }))}
        />
      ));
    if (name === "Spelling") return app(() => <SpellingPage bridge={bridge} store={spelling} change={change} />);
    if (name === APPEARANCE_PAGE) return <AppearancePage bridge={bridge} />;
    if (name === TOOLS_PAGE) return <ToolsPage bridge={bridge} />;
    if (name === UPDATES_PAGE) return <UpdatesPage bridge={bridge} channel={channel} />;
    if (name === "Remotes")
      return (
        <RemotesPage
          // Another repository starts a new page, so it shows no form and no result of the last one.
          key={`${repository?.worktreeKey ?? ""}:${remoteRound ?? ""}`}
          bridge={bridge}
          target={target}
          keyFiles={wslDistro === null && read.state === "loaded" ? read.value.remoteKeyFiles : null}
          worktreeKey={repository?.worktreeKey ?? null}
          operationRunning={operationRunning}
          onOperation={onOperation}
          onEnded={onEnded}
          askTrust={askTrust}
          onKeyFile={() => setPage("SSH")}
          start={remoteStart}
          onStarted={onRemoteStarted}
          onRemotesRead={onRemotesRead}
        />
      );
    if (name === "Pull and push")
      return (
        <>
          {query !== "" ? null : app((settings) => (
            <AppChoice
              slot="pull-default"
              heading={TEXTS.pullDefault}
              note={TEXTS.pullDefaultNote}
              options={PULL_ACTIONS.map((a) => ({ value: a.action, label: a.item }))}
              value={settings.defaultPullAction}
              onChange={(action) => void change(() => bridge.setDefaultPullAction({ action }))}
            />
          ))}
          {gitPage(name)}
        </>
      );
    return gitPage(name);
  }

  return (
    <section
      ref={section}
      data-view="settings"
      data-slot="settings-panel"
      aria-labelledby={heading}
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (scopedAction(event.nativeEvent, "settingsView") === "save") {
          event.preventDefault();
          if (scope === "local" || scope === "global") void git.save(scope);
          return;
        }
        if (event.key !== "Escape" || closing) return;
        event.preventDefault();
        close();
      }}
    >
      <div data-section="scopeBar" tabIndex={-1} className="flex shrink-0 items-center gap-3 border-b border-divider px-2 py-1" style={{ minHeight: "var(--h-pane-heading)" }}>
        <HugeiconsIcon icon={Settings02Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
        <h2 id={heading} tabIndex={-1} className="shrink-0 font-semibold">
          {TEXTS.heading}
        </h2>
        {target === null || !GIT_PAGES.some((p) => p.name === active) ? null : <ScopePicker scope={scope} onScope={setScope} files={git.read.state === "loaded" ? git.read.value.files : null} wslDistro={wslDistro} />}
        <span className="flex-1" />
        <IconButton ref={closeButton} icon={Cancel01Icon} label={TEXTS.close} keys={{ aria: "Escape", text: "Esc" }} onClick={close} />
      </div>
      <Tabs orientation="vertical" value={active} onValueChange={(value) => setPage(String(value))} className="min-h-0 flex-1 gap-0">
        <div data-section="pageList" tabIndex={-1} className="flex w-[max(calc(208px*var(--text-scale)),16em)] shrink-0 flex-col gap-1 overflow-y-auto border-r border-divider p-1">
          <div className="relative flex shrink-0 items-center">
            <HugeiconsIcon icon={Search01Icon} strokeWidth={2} aria-hidden="true" className="pointer-events-none absolute left-2 size-(--icon-size) text-muted-text" />
            <Tooltip>
              <TooltipTrigger
                render={
                  <input
                    type="text"
                    aria-label={TEXTS.find}
                    aria-keyshortcuts="Control+F"
                    placeholder={TEXTS.findPlaceholder}
                    spellCheck={false}
                    autoComplete="off"
                    className="h-(--h-button) w-full rounded-sm border border-control-border bg-surface pr-2 pl-7"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                }
              />
              <TooltipContent>{TEXTS.findTooltip}</TooltipContent>
            </Tooltip>
          </div>
          <TabsList activateOnFocus aria-label={TEXTS.pages} className="w-full items-stretch gap-0 rounded-none bg-transparent p-0">
            {shown.map((name) => (
              // Plan D16 "Selection": the house list row draws the selected-row fill and the start marker.
              // Base UI marks the active tab with `data-active`, so `outline-none` drops the history active-row outline.
              <TabsTrigger key={name} value={name} className="list-row justify-start rounded-none px-2 outline-none text-text data-active:bg-selected-row dark:text-text dark:data-active:border-transparent dark:data-active:bg-selected-row">
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div data-section="pageContent" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-2">
          {failure === null ? null : <p role="alert">{failure}</p>}
          {active === null ? (
            <p className="text-muted-text">{TEXTS.noMatch}</p>
          ) : (
            <TabsContent value={active} className={active === "Spelling" ? "flex h-full min-h-0 flex-col" : "flex max-w-[880px] flex-col gap-3"}>
              {content(active)}
            </TabsContent>
          )}
        </div>
      </Tabs>
      {target === null ? null : <SaveRow scope={scope} settings={git} />}
      <ConfirmPopover
        open={closing}
        anchor={closeButton.current}
        title={TEXTS.discardTitle}
        confirmLabel={TEXTS.discard}
        cancelLabel={TEXTS.keepEditing}
        danger
        onConfirm={() => {
          setClosing(false);
          onClose();
        }}
        onCancel={() => setClosing(false)}
      />
    </section>
  );
}
