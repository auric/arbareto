// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T061 to T064: the app-copy guard of `stash-packaged.test.ts` and `stash-perf.test.ts`. It runs before any app start.

import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { readUninstallEntry, type InstalledApp, type UninstallEntry } from "./installed-app";

const fold = (path: string) => path.toLowerCase();

// The app is the copy in `appDir`, and it is not the installed app.
export function appCopy(app: InstalledApp, entry: UninstallEntry | null = readUninstallEntry(), appDir = process.env.ARBARETO_APP_DIR): InstalledApp {
  if (!appDir) throw new Error("ARBARETO_APP_DIR is not set");
  const dir = realpathSync.native(appDir);
  const expected = join(dir, "arbareto.exe");
  if (fold(app.exe) !== fold(expected)) throw new Error(`the app is not the app-folder copy: ${app.exe}, expected ${expected}`);
  if (entry === null) return app;
  const { installLocation: location, mainBinaryName: name } = entry;
  // The Tauri NSIS template writes `InstallLocation` as `"$INSTDIR"` (installed-app.ts `findInstalledApp`).
  if (typeof location !== "string" || location.length < 3 || !location.startsWith('"') || !location.endsWith('"') || typeof name !== "string" || name === "") {
    throw new Error(`the uninstall entry cannot be compared with the app copy: ${JSON.stringify(entry)}`);
  }
  const folder = location.slice(1, -1);
  // The folder check does not depend on `MainBinaryName`, which can name the binary without ".exe".
  if (existsSync(folder) && fold(realpathSync.native(folder)) === fold(dir)) throw new Error(`the app folder is the installed folder: ${dir}`);
  const exe = join(folder, name);
  if (existsSync(exe) && fold(realpathSync.native(exe)) === fold(app.exe)) throw new Error(`the app copy is the installed app: ${app.exe}`);
  return app;
}
