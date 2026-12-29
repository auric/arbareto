// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useEffect, useId, useRef, useState } from "react";
import { FONT_SIZE_MAX, FONT_SIZE_MIN, fontNameRefusal, type FontNameRefusal } from "../../contracts/font-name";
import type { Fonts } from "../../contracts/tools";
import { WarningIcon } from "../app/NoticeBand";
import { unknownReadText } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { Button } from "../components/ui/button";
import { applyFonts, codeFontList, DEFAULT_FONTS, fontsOf } from "../layout/fonts";
import { visiblePath } from "../lib/path";
import { appFailedText } from "./git/texts";

// Feature 018 plan.md D7 and "Texts" ("Fonts"), spec FR-017 to FR-020. Board B3 accepted 2026-12-10.

export const APPEARANCE_PAGE = "Appearance";
export type AppearanceBridge = Pick<ReturnType<typeof createBridge>, "readToolSettings" | "setFonts">;

const SIZES = Array.from({ length: FONT_SIZE_MAX - FONT_SIZE_MIN + 1 }, (_, i) => FONT_SIZE_MIN + i);

const refusalText = (refusal: FontNameRefusal) =>
  refusal.code === "FONT_NAME_CHARACTER" ? `The font name cannot contain ${visiblePath(refusal.character)}.` : refusal.code === "FONT_NAME_LENGTH" ? "Enter 1 to 64 characters." : "Remove the space at the start or the end.";

/** The refusal of a `setFonts` answer (contract Δ3), or null for another answer. */
function refusalOf({ code, result }: BridgeResponse): FontNameRefusal | null {
  if (code === "FONT_NAME_LENGTH" || code === "FONT_NAME_SPACE") return { code };
  const character = (result as { character?: unknown } | undefined)?.character;
  return code === "FONT_NAME_CHARACTER" && typeof character === "string" ? { code, character } : null;
}

const previewStyle = (size: number | null, base: string) => ({ fontSize: `calc(${size === null ? `var(${base})` : `${size}px`} * var(--text-scale))`, lineHeight: "normal" });

function SizeChoice({ label, value, onChange }: { label: string; value: number | null; onChange(value: number | null): void }) {
  return (
    <label className="flex flex-col items-start gap-1">
      <span className="font-semibold">{label}</span>
      <select value={value ?? ""} onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))} className="h-(--h-button) w-[calc(200px*var(--text-scale))] max-w-full rounded-sm border border-control-border bg-surface px-1">
        <option value="">Density default</option>
        {SIZES.map((size) => (
          <option key={size} value={size}>{`${size} px`}</option>
        ))}
      </select>
    </label>
  );
}

/** The app page "Appearance". The preview shows the choices. Apply and Reset store all three values at once. */
export function AppearancePage({ bridge }: { bridge: AppearanceBridge }) {
  const ids = { heading: useId(), font: useId(), note: useId(), refusal: useId() };
  const [draft, setDraft] = useState<Fonts | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  useEffect(() => {
    let current = true;
    void bridge.readToolSettings().then((response) => {
      if (!current) return;
      const fonts = fontsOf(response.result);
      if (response.state !== "succeeded") setFailure(`The settings did not load: ${response.code ?? response.state}.`);
      else if (fonts === null) setFailure(unknownReadText("The settings"));
      else setDraft(fonts);
    });
    return () => void (current = false);
  }, [bridge]);

  const change = (next: Partial<Fonts>) => {
    setRefusal(null);
    setDraft((fonts) => fonts && { ...fonts, ...next });
  };
  const refuse = (reason: FontNameRefusal) => {
    setRefusal(refusalText(reason));
    field.current?.focus();
  };
  const save = async (fonts: Fonts) => {
    if (busy.current) return;
    const reason = fonts.codeFont === null ? null : fontNameRefusal(fonts.codeFont);
    if (reason !== null) return refuse(reason);
    busy.current = true;
    setRefusal(null);
    setFailure(null);
    try {
      const response = await bridge.setFonts(fonts);
      const refused = refusalOf(response);
      if (refused !== null) return refuse(refused);
      if (response.state !== "succeeded") return setFailure(appFailedText(response));
      applyFonts(fonts);
      setDraft(fonts);
    } finally {
      busy.current = false;
    }
  };

  const name = draft?.codeFont ?? null;
  return (
    <section data-slot="appearance" aria-labelledby={ids.heading} className="flex flex-col gap-2">
      <h3 id={ids.heading} className="font-semibold">
        {APPEARANCE_PAGE}
      </h3>
      {failure === null ? null : <p role="alert">{failure}</p>}
      {draft === null ? (
        failure === null ? <p className="text-muted-text">The settings are still loading…</p> : null
      ) : (
        <>
          <SizeChoice label="Interface text size" value={draft.uiSize} onChange={(uiSize) => change({ uiSize })} />
          <SizeChoice label="Code text size" value={draft.codeSize} onChange={(codeSize) => change({ codeSize })} />
          <div role="radiogroup" aria-labelledby={ids.font} aria-describedby={ids.note} className="flex flex-col gap-1">
            <span id={ids.font} className="font-semibold">
              Code font
            </span>
            <label className="flex items-center gap-2">
              <input type="radio" name="codeFont" checked={name === null} onChange={() => change({ codeFont: null })} />
              Default
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="codeFont" checked={name !== null} onChange={() => change({ codeFont: "" })} />
              Font name
            </label>
          </div>
          {name === null ? null : (
            <label className="ml-6 flex flex-col items-start gap-1">
              <span className="font-semibold">Font name</span>
              <input
                ref={field}
                type="text"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={refusal !== null || undefined}
                aria-describedby={refusal === null ? ids.note : ids.refusal}
                className="h-(--h-button) w-[calc(260px*var(--text-scale))] max-w-full rounded-sm border border-control-border bg-surface px-2 aria-invalid:border-removed"
                value={name}
                onChange={(event) => change({ codeFont: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  void save(draft);
                }}
              />
            </label>
          )}
          {refusal === null ? null : (
            <p id={ids.refusal} role="alert" className="ml-6 flex items-center gap-1">
              <WarningIcon />
              {refusal}
            </p>
          )}
          <div className="flex flex-col gap-1 overflow-x-auto rounded-sm border border-divider bg-canvas px-2 py-2">
            <p data-slot="interface-preview" style={previewStyle(draft.uiSize, "--font-ui-base")}>
              Interface text: Commit, Push, History
            </p>
            <p data-slot="code-preview" className="whitespace-pre" style={{ ...previewStyle(draft.codeSize, "--font-code-base"), fontVariantLigatures: "none", fontFamily: codeFontList(name !== null && fontNameRefusal(name) === null ? name : null) }}>
              {"Code text: git commit --file=- 0O1lI {}[]"}
            </p>
          </div>
          <p id={ids.note} className="text-muted-text">
            If this font is not installed, the next font of the list shows. Arbareto does not check installed fonts.
          </p>
          <div className="flex gap-2">
            <Button onClick={() => void save(draft)}>Apply</Button>
            <Button variant="outline" onClick={() => void save(DEFAULT_FONTS)}>
              Reset
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
