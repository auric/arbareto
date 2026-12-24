// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useEffect, useId, useRef, useState } from "react";
import type { Environment } from "../../contracts/envelope";
import type { ToolSettings } from "../../contracts/tools";
import { WarningIcon } from "../app/NoticeBand";
import { unknownReadText } from "../app/RepositoryStates";
import type { createBridge } from "../bridge";
import { appFailedText } from "./git/texts";

// Feature 018 plan.md D8 and "Update check", spec FR-030 and FR-031. Board B4 accepted 2026-12-10.

export const UPDATES_PAGE = "Updates";
export type UpdatesBridge = Pick<ReturnType<typeof createBridge>, "readToolSettings" | "setUpdateCheck">;

export function UpdatesPage({ bridge, channel }: { bridge: UpdatesBridge; channel: Environment["buildIdentity"]["channel"] | undefined }) {
  const ids = { heading: useId(), reason: useId(), note: useId() };
  const [stored, setStored] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useRef(false);
  const local = channel === "local";
  useEffect(() => {
    let current = true;
    void bridge.readToolSettings().then((response) => {
      if (!current) return;
      const value = (response.result as Partial<ToolSettings> | undefined)?.updateCheck;
      if (response.state !== "succeeded") setFailure(`The settings did not load: ${response.code ?? response.state}.`);
      else if (typeof value !== "boolean") setFailure(unknownReadText("The settings"));
      else setStored(value);
    });
    return () => void (current = false);
  }, [bridge]);
  const change = async (enabled: boolean) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const response = await bridge.setUpdateCheck({ enabled });
      if (response.state !== "succeeded") return setFailure(appFailedText(response));
      setFailure(null);
      setStored(enabled);
    } finally {
      busy.current = false;
    }
  };
  return (
    <section data-slot="updates" aria-labelledby={ids.heading} className="flex flex-col gap-2">
      <h3 id={ids.heading} className="font-semibold">
        {UPDATES_PAGE}
      </h3>
      {failure === null ? null : <p role="alert">{failure}</p>}
      {stored !== null ? (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={stored && channel === "preview"} disabled={channel !== "preview"} aria-describedby={local ? `${ids.reason} ${ids.note}` : ids.note} onChange={(event) => void change(event.target.checked)} />
          Check for updates at start
        </label>
      ) : failure === null ? (
        <p className="text-muted-text">The settings are still loading…</p>
      ) : null}
      {local ? (
        <p id={ids.reason} className="flex items-center gap-1">
          <WarningIcon />
          This build has no release channel.
        </p>
      ) : null}
      <p id={ids.note} className="text-muted-text">
        Arbareto then sends one request to api.github.com at each start. GitHub sees the IP address of this computer. Arbareto sends no account and no data about your repositories. Arbareto does not download or install updates. A change takes effect at the next start.
      </p>
    </section>
  );
}
