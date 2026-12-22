// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useEffect, useRef, useState } from "react";
import type { Terminal, ToolSettings } from "../../contracts/tools";
import { unknownReadText } from "../app/RepositoryStates";
import type { createBridge } from "../bridge";
import { TERMINAL_NAMES } from "../tools/open-tools";
import { AppChoice } from "./AppChoice";
import { TEXTS } from "./git/texts";

// Feature 018 plan.md D5, spec FR-011. Board B3 accepted 2026-12-10.

export type ToolsBridge = Pick<ReturnType<typeof createBridge>, "readToolSettings" | "setTerminal">;
const OPTIONS = (Object.keys(TERMINAL_NAMES) as Terminal[]).map((value) => ({ value, label: TERMINAL_NAMES[value] }));

export function ToolsPage({ bridge }: { bridge: ToolsBridge }) {
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    let current = true;
    void bridge.readToolSettings().then((response) => {
      if (!current) return;
      const stored = (response.result as Partial<ToolSettings> | undefined)?.terminal;
      if (response.state !== "succeeded") setFailure(`The settings did not load: ${response.code ?? response.state}.`);
      else if (stored === undefined || !Object.hasOwn(TERMINAL_NAMES, stored)) setFailure(unknownReadText("The settings"));
      else setTerminal(stored);
    });
    return () => void (current = false);
  }, [bridge]);
  const choose = async (next: Terminal) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const response = await bridge.setTerminal({ terminal: next });
      if (response.state !== "succeeded") return setFailure(`${TEXTS.appFailed}${response.code ?? response.state}.`);
      setFailure(null);
      setTerminal(next);
    } finally {
      busy.current = false;
    }
  };
  return (
    <>
      {failure === null ? null : <p role="alert">{failure}</p>}
      {terminal !== null ? (
        <AppChoice slot="terminal-choice" heading="Terminal" note="A WSL repository opens the shell of its distro." options={OPTIONS} value={terminal} onChange={(next) => void choose(next)} />
      ) : failure === null ? (
        <p className="text-muted-text">The settings are still loading…</p>
      ) : null}
    </>
  );
}
