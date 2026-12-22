// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { createBridge } from "../bridge";
import { Button } from "../components/ui/button";
import { failureText } from "./RepositoryStates";

// Feature 018 plan.md D8 and "Update check", spec FR-034 and FR-035. Board B5 accepted 2026-12-10.

export type UpdateBridge = Pick<ReturnType<typeof createBridge>, "checkForUpdate" | "openReleaseLink">;

/** Asks the shell for one check. The shell sends nothing while the setting is off. Only a newer version shows. */
export function UpdateNotice({ bridge }: { bridge: UpdateBridge }) {
  const [version, setVersion] = useState<string | null>(null);
  const [failure, setFailure] = useState<ReactNode>(null);
  const asked = useRef(false);
  const live = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void bridge.checkForUpdate().then(({ state, result }) => {
      const found = result as { result?: unknown; version?: unknown } | undefined;
      if (state === "succeeded" && found?.result === "available" && typeof found.version === "string") setVersion(found.version);
    });
  }, [bridge]);
  const open = async (shown: string) => {
    // The shell opens only the version that its own check found.
    const response = await bridge.openReleaseLink({ target: "tag", version: shown });
    setFailure(response.state === "succeeded" ? null : <> {failureText("Release page", response)}.</>);
  };
  const dismiss = () => {
    live.current?.focus();
    setVersion(null);
  };
  return (
    <>
      {/* The live element stays mounted, so a screen reader announces its text. `sr-only` takes no space in the footer. */}
      <span ref={live} role="status" tabIndex={-1} className={version === null ? "sr-only" : "min-w-0"}>
        {version === null ? null : (
          <>
            {`Arbareto ${version} is available.`}
            {failure}
          </>
        )}
      </span>
      {version === null ? null : (
        <>
          <Button variant="outline" size="sm" onClick={() => void open(version)}>
            Release page
          </Button>
          <Button variant="ghost" size="sm" onClick={dismiss}>
            Dismiss
          </Button>
        </>
      )}
    </>
  );
}
