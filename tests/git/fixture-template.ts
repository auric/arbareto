// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// One build of a submodule fixture part, and a copy of it for each case. A test file turns it on with `reuseFixtures`.
// The caller holds FIXTURE_ROOT through `useFixtureRoot`.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir } from "./fixture-root";

interface Template {
  root: string;
  value: string;
  // The files, relative to `root`, that hold the path of `root`, such as a Git configuration with a remote URL.
  located: string[];
}

let on = false;
let built = 0;
const templates = new Map<string, Template>();

export const reuseFixtures = (): void => void (on = true);
export const reusing = (): boolean => on;

// Each form in which Git, a builder, or JSON writes a path.
const forms = (root: string) => [root.replaceAll("\\", "/"), root.replaceAll("\\", "\\\\"), root];
// `latin1` keeps each byte.
const bytes = (text: string) => Buffer.from(text).toString("latin1");
function moved(text: string, from: string, to: string, encode = (s: string) => s): string {
  const target = forms(to);
  return forms(from).reduce((out, form, i) => out.replaceAll(encode(form), () => encode(target[i]!)), text);
}

/**
 * The value of `build` for the empty or new folder `root`. With reuse, `build` runs once for each `key` in a template folder, and `root` gets a copy.
 * The copy names `root` in each file and in the value. The value must be plain JSON data.
 * A copied file has another creation time, so the caller refreshes each index that a case reads.
 */
export function reused<T>(key: string, root: string, build: (root: string) => T, refresh: (value: T) => void = () => {}): T {
  if (!on) return build(root);
  let t = templates.get(key);
  // Each test file removes FIXTURE_ROOT at its end.
  if (t === undefined || !existsSync(t.root)) {
    const at = fixtureDir(`template-${built++}`);
    const value = JSON.stringify(build(at));
    const located = readdirSync(at, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .filter((path) => {
        const text = readFileSync(path, "latin1");
        return forms(at).some((form) => text.includes(bytes(form)));
      })
      .map((path) => path.slice(at.length + 1));
    t = { root: at, value, located };
    templates.set(key, t);
  }
  mkdirSync(root, { recursive: true });
  cpSync(t.root, root, { recursive: true });
  for (const path of t.located) writeFileSync(join(root, path), moved(readFileSync(join(root, path), "latin1"), t.root, root, bytes), "latin1");
  const value = JSON.parse(moved(t.value, t.root, root)) as T;
  refresh(value);
  return value;
}
