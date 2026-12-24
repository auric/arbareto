// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * The form that the user sees now, and null after an unmount. A step compares it after each review and before the run.
 * Another value means that the user closed or edited the form during the review. The reviewed action must then not run.
 */
export function useShownForm<T>(form: T): RefObject<T | null> {
  const shown = useRef<T | null>(form);
  useLayoutEffect(() => {
    shown.current = form;
    return () => void (shown.current = null);
  }, [form]);
  return shown;
}

/**
 * `once` runs one step at a time. A second request while a step holds does nothing.
 * `live` turns false when the user closes or edits the form of the step. The next step then does not wait for the old review.
 * `hold` keeps the current step until its end. Each run calls it, so two runs never overlap.
 * `onWait(true)` tells that a review refused a second request. `reviewed` wraps each review, and `onWait(false)` then tells its end.
 */
export function useOneStep(onWait?: (waits: boolean) => void) {
  const busy = useRef<{ live(): boolean; runs?: true } | null>(null);
  const waits = useRef(false);
  return {
    async once(step: () => Promise<void>, live: () => boolean = () => true) {
      if (busy.current?.live()) {
        if (busy.current.runs) return;
        waits.current = true;
        return onWait?.(true);
      }
      const mine = { live };
      busy.current = mine;
      try {
        await step();
      } finally {
        if (busy.current === mine) busy.current = null;
      }
    },
    hold() {
      if (busy.current !== null) Object.assign(busy.current, { live: () => true, runs: true });
    },
    async reviewed<T>(review: Promise<T>): Promise<T> {
      const response = await review;
      if (waits.current) {
        waits.current = false;
        onWait?.(false);
      }
      return response;
    },
  };
}
