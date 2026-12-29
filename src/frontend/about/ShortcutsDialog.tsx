// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Fragment, useId, type RefObject } from "react";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { keyText, PLACES, SHORTCUT_GROUPS } from "../keyboard/shortcut-list";
import { dialogSize, type Size } from "../layout/profiles";

// UX19: Help > Keyboard shortcuts.

const HEADING = "mb-1 border-b border-divider pb-1 font-heading font-semibold";
const CELL = "border-b border-divider py-1 pr-2 text-left align-top font-normal";

export default function ShortcutsDialog({ client, finalFocus, onClose }: { client: Size; /** The Help menu button. */ finalFocus: RefObject<HTMLElement | null>; onClose(): void }) {
  const id = useId();
  const size = dialogSize("shortcuts", client);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent finalFocus={finalFocus} className="flex max-w-none flex-col gap-0 p-0 sm:max-w-none" style={{ width: size.width, height: size.height }}>
        <DialogTitle id={`${id}-title`} className="shrink-0 border-b border-divider py-3 pr-12 pl-4">
          Keyboard shortcuts
        </DialogTitle>
        {/* The only scrolling region. It is the first tab stop, so it gets the focus, and the arrow and page keys scroll at once. */}
        <div role="region" aria-labelledby={`${id}-title`} tabIndex={0} className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-b-xl px-4 py-3 select-text focus-visible:-outline-offset-2">
          <section>
            <h3 id={`${id}-places`} className={HEADING}>
              S and R depend on the place
            </h3>
            <p className="mb-1">A key acts on the part of the window that has the focus.</p>
            <table aria-labelledby={`${id}-places`} className="w-full table-fixed border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={`${CELL} text-muted-text`}>
                    Focus
                  </th>
                  {(["stageLines", "revertLines"] as const).map((name) => (
                    <th key={name} scope="col" className={CELL}>
                      <Key text={keyText(name)} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PLACES.map(({ place, s, r }) => (
                  <tr key={place}>
                    <th scope="row" className={CELL}>
                      {place}
                    </th>
                    {[s, r].map((text, index) => (
                      <td key={index} className={text === null ? `${CELL} text-muted-text` : CELL}>
                        {text ?? "No action"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {SHORTCUT_GROUPS.map(({ title, note, rows }, group) => (
            <section key={title}>
              <h3 id={`${id}-${group}`} className={HEADING}>
                {title}
              </h3>
              {note === undefined ? null : <p className="mb-1 text-muted-text">{note}</p>}
              <table aria-labelledby={`${id}-${group}`} className="w-full table-fixed border-collapse">
                <thead>
                  <tr>
                    <th scope="col" className="w-[max(20ch,calc(10*var(--font-code)*var(--text-scale)))] p-0">
                      <span className="sr-only">Key</span>
                    </th>
                    <th scope="col" className="p-0">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ keys, text }) => (
                    <tr key={text}>
                      <th scope="row" className="py-0.5 pr-2 text-left align-top font-normal">
                        {keys.map((name, index) => (
                          <Fragment key={name}>
                            {index === 0 ? null : ", "}
                            <Key text={keyText(name)} />
                          </Fragment>
                        ))}
                      </th>
                      <td className="py-0.5 align-top">{text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const Key = ({ text }: { text: string }) => <kbd className="font-mono font-semibold whitespace-nowrap">{text}</kbd>;
