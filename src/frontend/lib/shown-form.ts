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
