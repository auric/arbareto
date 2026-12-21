// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 contract Δ2 `openTerminal`: registered facts only. The shell reads the `terminal` setting itself.

import { NATIVE } from "../contracts/native-path";
import { routeWslPath } from "../contracts/wsl-route";
import { installationRoot } from "./git-installation";
import type { OpenTerminalRequest } from "./git-runner";
import type { Workspace } from "./registration";

// Git for Windows prints `C:/…`. Explorer and the visible text take the native separators, as `revealPath` does.
export const openFolderOf = (w: Pick<Workspace, "worktreeRoot">): string => NATIVE.path.normalize(w.worktreeRoot);

// `selectedPath`: the selected Windows Git file. Null for a WSL root without a route.
export function openTerminalRequest(w: Pick<Workspace, "worktreeRoot" | "wsl">, selectedPath: string): OpenTerminalRequest | null {
  const folder = openFolderOf(w);
  if (w.wsl === undefined) return { folder, kind: "windows", gitRoot: installationRoot(selectedPath) };
  const { distro, guid } = w.wsl;
  const route = routeWslPath(w.worktreeRoot, { listed: [distro], registry: [{ name: distro, guid, version: 2 }] });
  return route.kind === "wsl" ? { folder, kind: "wsl", distro, linuxPath: route.linuxPath } : null;
}
