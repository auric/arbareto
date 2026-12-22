// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

export { cn } from "cn"

/** True when each shell reads `name` as plain text and Git reads no option. Only such a repository name can go into a command to copy. */
export const isPlainName = (name: string) => /^[A-Za-z0-9._/][A-Za-z0-9._/-]*$/.test(name);

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
