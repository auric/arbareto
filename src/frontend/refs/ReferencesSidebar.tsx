// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowDown01Icon, ArrowRight01Icon, CancelCircleIcon, Folder01Icon, FolderGitIcon, GitBranchIcon, ListFilterIcon, ListMinusIcon, ListPlusIcon, SidebarLeftIcon, Tag01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from "react";
import { useRemeasure } from "../layout/fonts";
import type { RefEntry, RefsResult } from "../../contracts/envelope";
import { compareKeys, compareNames, treeKey } from "../../contracts/tree-order";
import { unknownReadText } from "../app/RepositoryStates";
import { BranchCard, GoneMark, isCut, UPSTREAM_GONE_NAME, type CardFacts } from "../branches/BranchCard";
import type { BridgeResponse } from "../bridge";
import type { BranchEntry } from "../state/workbench";
import { ActionMenu, type ActionGroup, type ActionItem } from "../components/action-menu";
import { IconButton } from "../components/icon-button";
import { RUNNING_REASON } from "../components/running-tooltip";
import { itemReasons, type RemoteAction, type RemoteRow } from "../settings/remote-texts";
import { TextTooltip } from "../components/text-tooltip";
import { Button } from "../components/ui/button";
import { COUNTS_TOOLTIP, type TrackLabel } from "../state/tracking";
import { scopedAction, type ScopedAction } from "../keyboard/shortcuts";

// FR-057. plan.md "References sidebar", "Long text", "Keyboard and focus" (References sidebar row), "Task flow and command placement" (Browse references),
// "Required visible states" (References), and "Status and fallback texts" (Sidebar texts). Contract §3 "References result". The sidebar is read-only.
// Feature 002 spec FR-049 and FR-055, plan.md D6 "References sidebar" and "Branch scope".

type Kind = RefEntry["kind"];
// Contract Δ3: the references groups do not show the stash. The feature 015 Stashes group (`stash/StashesGroup.tsx`) lists the stash entries in the `after` slot. Feature 005 T080: the row icon of each kind (Main and BranchCard boards; the History list tag icon).
const GROUPS: { kind: Exclude<Kind, "stash">; label: string; empty: string; noun: string; icon: IconSvgElement }[] = [
  { kind: "branch", label: "Branches", empty: "No branches", noun: "local branch", icon: GitBranchIcon },
  { kind: "remote", label: "Remotes", empty: "No remote-tracking branches", noun: "remote-tracking branch", icon: GitBranchIcon },
  { kind: "tag", label: "Tags", empty: "No tags", noun: "tag", icon: Tag01Icon },
];
// Feature 005 spec FR-066: the text of the card worktree line.
const checkedOut = (path: string) => `Checked out in ${path}`;
export const LOADING = "Loading references…";
const NO_MATCH = "No reference matches the filter.";
// Feature 003 data-model §1 label text.
const NO_UPSTREAM = "No upstream";
// Contract Δ3 `readHistoryRows` targets other than `found`.
const NOT_SHOWN = { none: "Not in this history list", unknown: "Not in the loaded history rows" } as const;
const REFUSAL: Record<string, string> = {
  REF_LISTING_RECORDS: "This repository has more than 10,000 references. This version does not list them.",
  REF_LISTING_BYTES: "The reference list is larger than this version can show.",
};
export const SHOW_BRANCH_HISTORY = "Show only this branch's history";
// Feature 022 plan.md "Visible texts", Buttons.
const MANAGE_REMOTES = "Manage remotes…";
const PRUNE = "Prune…";
const RENAME = "Rename…";
const REMOVE = "Remove…";
// Feature 019 plan.md "Texts".
export const SHOW_TAG_HISTORY = "Show only this tag's history";
export const ADD_SHOWN = "Add to shown history";
export const REMOVE_SHOWN = "Remove from shown history";
/** Feature 019 plan.md D12 "Menu icons": the 002 current-branch item. */
export const showBranchHistoryItem = (onSelect: () => void): ActionItem => ({ label: SHOW_BRANCH_HISTORY, icon: ListFilterIcon, keys: { aria: "Control+Shift+B", text: "Ctrl+Shift+B" }, onSelect });

/** Feature 019 data-model §1: the refs of the selected-branches scope, null in the other scopes, and the change of the refs. An empty list selects all branches (FR-052). */
export type ShownHistory = { selected: readonly string[] | null; setRefs(refs: readonly string[]): void };

/** Feature 019 spec FR-051: the menu items of the full ref name `ref`. `only` is the "Show only" label, or null on the current branch, which keeps the 002 item. */
export function shownHistoryItems(ref: string, only: string | null, history: ShownHistory, close: () => void): ActionItem[] {
  const run = (refs: readonly string[]) => () => {
    close();
    history.setRefs(refs);
  };
  const items: ActionItem[] = only === null ? [] : [{ label: only, icon: ListFilterIcon, onSelect: run([ref]) }];
  const selected = history.selected;
  if (selected !== null) items.push(selected.includes(ref) ? { label: REMOVE_SHOWN, icon: ListMinusIcon, onSelect: run(selected.filter((r) => r !== ref)) } : { label: ADD_SHOWN, icon: ListPlusIcon, onSelect: run([...selected, ref]) });
  return items;
}

/** Feature 019 contract Δ1: the full name of a reference entry. Its name must be valid UTF-8. */
const FULL_PREFIX = { branch: "refs/heads/", remote: "refs/remotes/", tag: "refs/tags/" } as const;
export const fullRef = (entry: Pick<RefEntry, "kind" | "name" | "invalidUtf8">) => (entry.invalidUtf8 || entry.kind === "stash" ? null : FULL_PREFIX[entry.kind] + entry.name);
// ponytail: plain rows up to this count, as ChangesPane does. TanStack Virtual takes larger trees.
const VIRTUAL_MIN = 200;
// The compact row height (plan.md density table). The parent passes the row height of the density.
const ROW_HEIGHT = 26;

// Contract §3: `symref` and `upstream` are full reference names. Git's namespaces give the short name (git-check-ref-format(1)).
const PREFIXES = ["refs/heads/", "refs/remotes/", "refs/tags/"];
export const shortRef = (name: string) => {
  const prefix = PREFIXES.find((p) => name.startsWith(p));
  return prefix === undefined ? name : name.slice(prefix.length);
};

// Feature 005 spec FR-064 and plan.md O-1: the visible "→ <upstream>" stays, and the gone mark replaces ", not present".
const upstreamText = (entry: RefEntry) => (entry.upstream === null ? null : `→ ${shortRef(entry.upstream)}`);
// Spec FR-065: a cut name or a cut upstream text opens the card, which states both in full.
const CUT_SLOTS = '[data-slot="ref-name"], [data-slot="ref-upstream"]';

export function refusalText(response: BridgeResponse): string {
  if (response.state === "succeeded") return unknownReadText("The references");
  const completeness = (response.result as { completeness?: { code?: string; reason?: string } } | undefined)?.completeness;
  const reason = completeness?.reason;
  if (reason !== undefined && reason in REFUSAL) return REFUSAL[reason]!;
  return `Arbareto cannot read the references: ${response.code ?? completeness?.code ?? response.state}.`;
}

export type ReferencesSidebarProps = {
  /** The newest `readRefs` list, or null before the first one. */
  refs: RefsResult | null;
  /** The newest `readRefs` refusal. */
  failure: BridgeResponse | null;
  /** Selects the history row of a commit and docks its details. It gives the contract Δ3 read target, or null without a result. Focus stays in the sidebar. */
  onSelectCommit(oid: string): Promise<"found" | "none" | "unknown" | null>;
  /** A click on a reference that peels to a tree or a blob. `name` is its short name. */
  onNoCommit?(name: string): void;
  onRefresh(): void;
  /** The constrained profile: the section starts collapsed to its heading row with the Show references toggle. */
  collapsible?: boolean;
  /** The open repository (its worktree key). The expansion lasts per repository for the window session. */
  repository: string;
  /** The shared row height of the density. */
  rowHeight?: number;
  /** Feature 002 spec FR-049: the current-branch context menu item selects the current-branch history scope. Without it, no context menu opens. */
  onShowBranchHistory?: () => void;
  /** Feature 019 spec FR-051: the selected-branches scope. Without it, tag rows open no menu. */
  shownHistory?: ShownHistory;
  /** Feature 003 FR-019: the count label of each local branch by name (`state/tracking.ts`). */
  tracking?: ReadonlyMap<string, TrackLabel>;
  /**
   * Feature 004 spec FR-009 and FR-014: the branch actions of a local or remote-tracking branch row. `menu` opens the context menu,
   * `confirm` is a double-click, and a D15 key gives its action. Without it, only the current branch opens the 002 menu.
   */
  onBranchAction?: (entry: RefEntry, action: "menu" | "confirm" | ScopedAction, anchor: HTMLElement, byKey?: boolean) => void;
  /** Feature 017 spec FR-001 and plan.md D1: `menu` opens the tag menu of a tag row (`tags/TagMenu.tsx`), and `delete` is the Del key. Without it, a tag row opens no menu. */
  onTagAction?: (entry: RefEntry, action: "menu" | "delete", anchor: HTMLElement, byKey?: boolean) => void;
  /** Feature 004 plan.md D15 "P2 regions": the groups after the references, such as Worktrees. They scroll with the sidebar. */
  after?: ReactNode;
  /** The constrained profile: the outer section that scrolls the whole sidebar. The tree then has no scroll region of its own and stays virtual in it. */
  scrollElement?: () => HTMLElement | null;
  /** The expansion of a collapsible section, when the parent holds it. */
  expanded?: boolean;
  onExpandedChange?: (next: boolean) => void;
  /** The Show references toggle of a collapsible section. */
  toggleRef?: Ref<HTMLButtonElement>;
  /** Feature 005 spec FR-066: the newest `readBranches` entries, for the worktree line of the branch card. Without them, the card leaves out that line. Null means that the read has not answered or failed: the branch menu then stays closed. */
  branches?: readonly BranchEntry[] | null;
  /** Feature 022 plan.md D15: the newest `listRemotes` view. Null or absent: each remote-tracking ref is one row with its full name. */
  remotes?: { readonly rows: readonly RemoteRow[] } | null;
  /** Feature 022 plan.md D16: the busy state, read when a remote node menu opens. A getter, so a change does not render the sidebar. */
  operationRunning?: () => boolean;
  /** Feature 022 FR-025, plan.md D16: a remote item. The group item "Manage remotes…" gives a null remote. Without it, no remote menu opens. */
  onRemoteAction?: (action: RemoteAction, remote: string | null) => void;
};

// plan.md "Keyboard and focus", References sidebar row: the expansion lasts for the window session per repository and is not stored.
const sessionExpansion = new Map<string, ReadonlySet<string>>();

/** One tree node: a group, a folder of one `/` level, a remote node (022 plan.md D15), or an entry. Keys are unique within the tree. */
type Tree = { key: string; label: string; count: number; children: Tree[]; entry?: RefEntry; remote?: RemoteRow };
/** `pos` and `size` are the WAI-ARIA tree position among the shown siblings. */
type Row = { node: Tree; level: number; kind: Kind; parent: number; pos: number; size: number };

const groupKey = (kind: Kind) => `group:${kind}`;
const folderKey = (kind: Kind, path: string) => `folder:${kind}:${path}`;

const utf8 = new TextEncoder();
// Feature 005 contract Δ3 (001 §3): a name that is not valid UTF-8 carries its raw bytes in `nameBytes`.
const nameBytesOf = (entry: RefEntry) => (entry.nameBytes === undefined ? utf8.encode(entry.name) : Uint8Array.from(atob(entry.nameBytes), (c) => c.charCodeAt(0)));
/** Git's reference hierarchy (git-check-ref-format(1)): each `/` of a name starts one level. Feature 005 spec FR-015: the entries sort first, so each level shows its folders first. */
function buildGroup(kind: Kind, label: string, entries: readonly RefEntry[], rows: readonly RemoteRow[] = []): Tree {
  const root: Tree = { key: groupKey(kind), label, count: 0, children: [] };
  const folders = new Map<string, Tree>();
  // Feature 022 plan.md D15: one node per row with `tracking.prefix`, in name order. The service refuses overlapping prefixes (remotes.ts), so at most one prefix holds a ref.
  const owners = new Map<string, Tree>();
  if (kind === "remote") {
    for (const row of rows.toSorted((a, b) => compareNames(utf8.encode(a.name), utf8.encode(b.name)))) {
      if (!("prefix" in row.tracking)) continue;
      const node: Tree = { key: folderKey(kind, row.name), label: row.name, count: 0, children: [], remote: row };
      owners.set(row.tracking.prefix, node);
      root.children.push(node);
    }
  }
  const flat: Tree[] = [];
  const sorted = entries.map((entry) => ({ entry, key: treeKey(nameBytesOf(entry)) })).sort((a, b) => compareKeys(a.key, b.key));
  for (const { entry } of sorted) {
    root.count++;
    let at = root;
    let name = entry.name;
    let base = "";
    if (kind === "remote") {
      // Contract §3: a remote entry name drops `refs/remotes/`. A name that is not valid UTF-8 maps to no row.
      const full = `refs/remotes/${entry.name}`;
      let cut = full.indexOf("/", "refs/remotes/".length);
      while (cut !== -1 && !owners.has(full.slice(0, cut + 1))) cut = full.indexOf("/", cut + 1);
      const owner = entry.invalidUtf8 || cut === -1 ? undefined : owners.get(full.slice(0, cut + 1));
      if (owner === undefined) {
        flat.push({ key: `entry:${kind}:${entry.name}`, label: entry.name, count: 1, children: [], entry });
        continue;
      }
      owner.count++;
      at = owner;
      base = `${owner.label}/`;
      name = full.slice(cut + 1);
    }
    const segments = name.split("/");
    for (let i = 0; i < segments.length - 1; i++) {
      const key = folderKey(kind, base + segments.slice(0, i + 1).join("/"));
      let folder = folders.get(key);
      if (folder === undefined) {
        folder = { key, label: segments[i]!, count: 0, children: [] };
        folders.set(key, folder);
        at.children.push(folder);
      }
      folder.count++;
      at = folder;
    }
    at.children.push({ key: `entry:${kind}:${entry.name}`, label: segments.at(-1)!, count: 1, children: [], entry });
  }
  // A flat row has no folder level, so the full names sort in Git's byte order.
  root.children.push(...flat.sort((a, b) => compareNames(nameBytesOf(a.entry!), nameBytesOf(b.entry!))));
  return root;
}

/** plan.md: Branches open, Remotes and Tags closed, and the folders on the path to the current branch open. */
function defaultExpansion(current: RefsResult["current"]): Set<string> {
  const open = new Set([groupKey("branch")]);
  const segments = current?.name.split("/") ?? [];
  for (let i = 1; i < segments.length; i++) open.add(folderKey("branch", segments.slice(0, i).join("/")));
  return open;
}

/** The node keys that hold a matching entry. They open while the filter has text. */
function matchingPaths(tree: Tree, matches: (entry: RefEntry) => boolean, open: Set<string>): boolean {
  if (tree.entry !== undefined) return matches(tree.entry);
  let any = false;
  for (const child of tree.children) if (matchingPaths(child, matches, open)) any = true;
  if (any) open.add(tree.key);
  return any;
}

export function ReferencesSidebar({ refs, failure, onSelectCommit, onNoCommit, onRefresh, collapsible = false, repository, rowHeight = ROW_HEIGHT, onShowBranchHistory, shownHistory, tracking, onBranchAction, onTagAction, after, scrollElement, expanded, onExpandedChange, toggleRef, branches, remotes, operationRunning, onRemoteAction }: ReferencesSidebarProps) {
  const ids = { heading: useId(), node: useId(), none: useId(), unknown: useId(), empty: useId(), card: useId(), counts: useId() };
  // Feature 005 plan.md D13: one branch card at a time, by row key.
  const [card, setCard] = useState<{ key: string; instant: boolean } | null>(null);
  // Exact names only: a ref that is not valid UTF-8 pairs with nothing.
  const held = useMemo(() => (branches == null ? null : new Map(branches.filter((b) => b.kind === "local" && !b.invalidUtf8).map((b) => [b.ref, b]))), [branches]);
  const listed = useMemo(() => (branches == null ? null : new Set(branches.map((b) => b.ref))), [branches]);
  const emptyId = (kind: Kind) => `${ids.empty}-${kind}`;
  const [query, setQuery] = useState("");
  // Null until the user changes the expansion: the default then follows the current branch of the newest result.
  const [stored, setStored] = useState<{ repository: string; open: ReadonlySet<string> | null }>(() => ({ repository, open: sessionExpansion.get(repository) ?? null }));
  if (stored.repository !== repository) setStored({ repository, open: sessionExpansion.get(repository) ?? null });
  // Toggles while the filter has text change only this set. Clearing the filter drops it.
  const [filtered, setFiltered] = useState<{ query: string; open: ReadonlySet<string> } | null>(null);
  // The toggle state lasts for the window session and is not stored (plan.md "References sidebar").
  const [ownShown, setOwnShown] = useState(!collapsible);
  const shown = expanded ?? ownShown;
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // The row whose context menu is open, and whether Shift+F10 or the Menu key opened it. A remote node menu keeps its row and the busy state at the opening. The current-branch menu keeps its entry for the feature 019 items.
  const [menu, setMenu] = useState<{ key: string; byKey: boolean; entry?: RefEntry; remote?: RemoteRow; running?: boolean } | null>(null);
  // The commits whose last selection gave no row, with the read target.
  const [missing, setMissing] = useState<ReadonlyMap<string, "none" | "unknown">>(new Map());
  const elements = useRef(new Map<string, HTMLElement>());
  const scroller = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  // The tree offset inside the scroll element (TanStack Virtual `scrollMargin`).
  const [margin, setMargin] = useState(0);
  const toFocus = useRef<string | null>(null);

  const needle = query.toLowerCase();
  const matches = (entry: RefEntry) => entry.name.toLowerCase().includes(needle);
  const groups = useMemo(() => GROUPS.map((g) => ({ ...g, tree: buildGroup(g.kind, g.label, refs?.refs.filter((r) => r.kind === g.kind) ?? [], remotes?.rows) })), [refs, remotes]);
  const filterOpen = useMemo(() => {
    if (needle === "") return null;
    const open = new Set<string>();
    for (const g of groups) matchingPaths(g.tree, matches, open);
    return open;
  }, [needle, groups]);
  const open: ReadonlySet<string> = filterOpen !== null ? (filtered !== null && filtered.query === needle ? filtered.open : filterOpen) : (stored.open ?? defaultExpansion(refs?.current ?? null));

  function toggle(key: string, next: boolean) {
    const set = new Set(open);
    if (next) set.add(key);
    else set.delete(key);
    if (filterOpen !== null) return setFiltered({ query: needle, open: set });
    sessionExpansion.set(repository, set);
    setStored({ repository, open: set });
  }

  // The shown rows in tree order. While the filter has text, only nodes that hold a match show.
  const rows: Row[] = [];
  const shownNode = (node: Tree) => filterOpen === null || (node.entry !== undefined ? matches(node.entry) : filterOpen.has(node.key));
  const visit = (node: Tree, level: number, kind: Kind, parent: number, pos: number, size: number) => {
    const index = rows.length;
    rows.push({ node, level, kind, parent, pos, size });
    if (node.entry !== undefined || !open.has(node.key)) return;
    const children = node.children.filter(shownNode);
    children.forEach((child, i) => visit(child, level + 1, kind, index, i + 1, children.length));
  };
  const tops = groups.filter((g) => filterOpen === null || filterOpen.has(g.tree.key));
  tops.forEach((g, i) => visit(g.tree, 1, g.kind, -1, i + 1, tops.length));
  const activeIndex = Math.max(0, rows.findIndex((r) => r.node.key === activeKey));
  const anyMatch = filterOpen !== null && filterOpen.size > 0;
  const virtual = rows.length > VIRTUAL_MIN;
  // The plain tree and the virtual tree share no row element, so a change of the form removes the focused row.
  const form = useRef(virtual);
  if (form.current !== virtual) {
    form.current = virtual;
    if (refs !== null && tree.current?.contains(document.activeElement)) toFocus.current = rows[activeIndex]?.node.key ?? null;
  }
  // 001 plan.md "References": an empty group shows its text below its heading.
  const emptyText = (row: Row) => (row.level === 1 && row.node.count === 0 ? GROUPS.find((g) => g.kind === row.kind)!.empty : null);

  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => scrollElement?.() ?? scroller.current,
    scrollMargin: margin,
    estimateSize: (i) => (emptyText(rows[i]!) === null ? rowHeight : 2 * rowHeight),
    getItemKey: (i) => rows[i]!.node.key,
    overscan: 8,
    // React 19 refuses a flushSync from a layout effect, where keyboard navigation scrolls.
    useFlushSync: false,
    // The focused row stays mounted (plan.md "Keyboard and focus").
    rangeExtractor: (range) => {
      const shownRange = defaultRangeExtractor(range);
      return shownRange.includes(activeIndex) ? shownRange : [...shownRange, activeIndex].sort((a, b) => a - b);
    },
  });
  useRemeasure(virtualizer, rowHeight);

  useLayoutEffect(() => {
    const element = scrollElement?.() ?? scroller.current;
    if (!virtual || element === null || tree.current === null) return;
    const next = tree.current.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    if (next !== margin) setMargin(next);
  });

  // plan.md D6: keyboard navigation scrolls the target row into the window before it moves focus.
  useLayoutEffect(() => {
    const key = toFocus.current;
    const element = key === null ? undefined : elements.current.get(key);
    if (!element) return;
    toFocus.current = null;
    element.focus();
  });

  function focusRow(index: number) {
    const to = Math.min(rows.length - 1, Math.max(0, index));
    const row = rows[to];
    if (!row) return;
    setActiveKey(row.node.key);
    const element = elements.current.get(row.node.key);
    if (element) return element.focus();
    toFocus.current = row.node.key;
    if (virtual) virtualizer.scrollToIndex(to);
  }

  function activate(row: Row) {
    const entry = row.node.entry;
    if (entry === undefined) return toggle(row.node.key, !open.has(row.node.key));
    const commitId = entry.commitId;
    if (commitId === null) return onNoCommit?.(entry.name);
    void onSelectCommit(commitId).then((target) =>
      setMissing((old) => {
        const next = new Map(old);
        if (target === "none" || target === "unknown") next.set(commitId, target);
        else next.delete(commitId);
        return next;
      }),
    );
  }

  const isCurrent = (row: Row) => row.kind === "branch" && row.node.entry !== undefined && refs?.current?.name === row.node.entry.name;
  // Feature 004: a branch row without a symbolic target has the branch actions. Before the branch entries load, and for a ref outside them, its inputs get the reason (T176).
  const branchRow = (row: Row) => onBranchAction !== undefined && (row.kind === "branch" || row.kind === "remote") && row.node.entry !== undefined && row.node.entry.symref === null;
  const actionable = (row: Row) => branchRow(row) && (branches === undefined || listed?.has(`${row.kind === "branch" ? "refs/heads/" : "refs/remotes/"}${row.node.entry!.name}`) === true);
  const branchAction = (row: Row, action: "menu" | "confirm" | ScopedAction, byKey = false) => {
    const element = elements.current.get(row.node.key);
    if (element !== undefined) onBranchAction!(row.node.entry!, action, element, byKey);
  };
  const remotesGroup = (row: Row) => onRemoteAction !== undefined && row.node.key === groupKey("remote");
  const remoteNode = (row: Row) => onRemoteAction !== undefined && row.node.remote !== undefined;
  // Feature 017 G4b: a tag name that is not valid UTF-8 opens the tag menu with every item unavailable.
  const tagRow = (row: Row) => onTagAction !== undefined && row.kind === "tag" && row.node.entry !== undefined;
  const tagAction = (row: Row, action: "menu" | "delete", byKey = false) => {
    const element = elements.current.get(row.node.key);
    if (element !== undefined) onTagAction!(row.node.entry!, action, element, byKey);
  };
  // Spec FR-049: the item shows only on the current branch, so no other branch row opens this menu.
  const openMenu = (row: Row, byKey = false) => {
    if (remotesGroup(row)) setMenu({ key: row.node.key, byKey });
    else if (remoteNode(row)) setMenu({ key: row.node.key, byKey, remote: row.node.remote, running: operationRunning?.() === true });
    else if (actionable(row)) branchAction(row, "menu", byKey);
    else if (onShowBranchHistory !== undefined && isCurrent(row)) setMenu({ key: row.node.key, byKey, entry: row.node.entry! });
    else if (branchRow(row)) branchAction(row, "menu", byKey);
    else if (tagRow(row)) tagAction(row, "menu", byKey);
  };
  const menuGroups = (entry: RefEntry | undefined): ActionItem[][] => {
    if (entry === undefined) return [];
    const ref = fullRef(entry);
    const close = () => setMenu(null);
    const shown = ref === null || shownHistory === undefined ? [] : shownHistoryItems(ref, null, shownHistory, close);
    return [[showBranchHistoryItem(() => (close(), onShowBranchHistory?.())), ...shown]];
  };

  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>, index: number) {
    const row = rows[index]!;
    // Feature 005 plan.md D15 keyboard map: Escape closes an open branch card, and the focus stays on the row.
    if (event.key === "Escape" && card?.key === row.node.key) {
      event.preventDefault();
      return setCard(null);
    }
    // Feature 004 plan.md D15 keyboard map: the branch keys act only on the focused branch row.
    const scoped = branchRow(row) ? scopedAction(event.nativeEvent, row.kind === "branch" ? "localBranchRow" : "remoteBranchRow") : null;
    if (scoped !== null) {
      event.preventDefault();
      return branchAction(row, scoped);
    }
    if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
    // Windows sends Shift+F10 and the Menu key to the focused element.
    if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
      event.preventDefault();
      return openMenu(row, true);
    }
    if (event.shiftKey) return;
    // Feature 017 plan.md D1: Del on a focused tag row opens the delete confirmation.
    if (event.key === "Delete" && tagRow(row)) {
      event.preventDefault();
      return tagAction(row, "delete");
    }
    const branch = row.node.entry === undefined;
    const isOpen = branch && open.has(row.node.key);
    const moves: Record<string, () => void> = {
      ArrowDown: () => focusRow(index + 1),
      ArrowUp: () => focusRow(index - 1),
      Home: () => focusRow(0),
      End: () => focusRow(rows.length - 1),
      // WAI-ARIA tree: an open node without a child keeps the focus.
      ArrowRight: () => (!branch ? undefined : !isOpen ? toggle(row.node.key, true) : rows[index + 1]?.parent === index ? focusRow(index + 1) : undefined),
      ArrowLeft: () => (isOpen ? toggle(row.node.key, false) : row.parent >= 0 ? focusRow(row.parent) : undefined),
      Enter: () => activate(row),
    };
    const move = moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    move();
  }

  const rowView = (row: Row, index: number, style?: CSSProperties) => {
    const { node, level, kind } = row;
    const common = {
      ref: (element: HTMLElement | null) => void (element ? elements.current.set(node.key, element) : elements.current.delete(node.key)),
      role: "treeitem",
      "aria-level": level,
      "aria-posinset": row.pos,
      "aria-setsize": row.size,
      tabIndex: index === activeIndex ? 0 : -1,
      onFocus: () => setActiveKey(node.key),
      onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => onKeyDown(event, index),
      onContextMenu: (event: { preventDefault(): void }) => {
        event.preventDefault();
        openMenu(row);
      },
      onClick: () => activate(row),
      onDoubleClick: branchRow(row) ? () => branchAction(row, "confirm") : undefined,
      style: { paddingLeft: 4 + (level - 1) * 12, ...style },
    };
    const entry = node.entry;
    if (entry === undefined) {
      const expanded = open.has(node.key);
      const group = level === 1;
      // A virtual row has an absolute position, so a group heading row cannot stick.
      const sticky = group && !virtual ? "sticky top-0 z-[1]" : "";
      return (
        <div
          key={node.key}
          {...common}
          aria-expanded={expanded}
          aria-label={group ? `${node.label}, ${node.count}` : `${node.label}, folder, ${node.count}`}
          aria-describedby={group && node.count === 0 ? emptyId(kind) : undefined}
          aria-haspopup={remotesGroup(row) || remoteNode(row) ? "menu" : undefined}
          className={`list-row flex min-w-0 items-center gap-1 pr-2 ${sticky} ${group ? "bg-surface font-semibold" : ""}`}
        >
          <HugeiconsIcon icon={expanded ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
          {group ? null : <HugeiconsIcon icon={Folder01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0 text-muted-text" />}
          <span aria-hidden="true" className="min-w-0 truncate">
            {node.label}
          </span>
          <span aria-hidden="true" className="num ml-auto shrink-0 text-muted-text">
            {node.count}
          </span>
        </div>
      );
    }
    const { noun, icon } = GROUPS.find((g) => g.kind === kind)!;
    const current = isCurrent(row);
    // Spec FR-066: only another worktree. The open worktree holds the current branch. Undefined: no `readBranches` result is loaded.
    const heldBy = kind !== "branch" || entry.symref !== null || held === null || entry.invalidUtf8 ? undefined : current ? null : (held.get(`refs/heads/${entry.name}`)?.heldBy ?? null);
    const upstream = upstreamText(entry);
    const notShown = entry.commitId === null ? undefined : missing.get(entry.commitId);
    // Feature 005 spec FR-064: the 003 track state `gone` gives the mark, and the mark replaces the 003 "Upstream gone" label of the row.
    const label = kind === "branch" ? (tracking?.get(entry.name) ?? null) : null;
    const gone = entry.upstream !== null && label?.state === "gone";
    const track = gone ? null : label;
    // Feature 004 spec FR-008 and the 003 FR-020 change: "No upstream" is part of the name of a local branch row, never visible text.
    const noUpstream = kind === "branch" && entry.upstream === null;
    const name =
      entry.symref === null
        ? [entry.name, noun, ...(current ? ["Current"] : []), ...(upstream === null ? [] : [upstream]), ...(gone ? [UPSTREAM_GONE_NAME] : []), ...(noUpstream ? [NO_UPSTREAM] : track === null ? [] : [track.label]), ...(heldBy == null ? [] : [checkedOut(heldBy)])].join(", ")
        : `${entry.name}, ${noun}, → ${shortRef(entry.symref)}`;
    // Feature 005 spec FR-065: the branch and remote rows without a symbolic target have the card.
    const carded = (kind === "branch" || kind === "remote") && entry.symref === null;
    const cardOpen = carded && card?.key === node.key;
    const counted = entry.symref === null && track !== null && !noUpstream;
    const describedBy = [notShown === undefined ? null : ids[notShown], counted ? ids.counts : null, cardOpen ? ids.card : null].filter((id) => id !== null).join(" ") || undefined;
    const view = (
      <div
        key={node.key}
        {...common}
        {...(carded
          ? {
              // Spec FR-065: a keyboard focus opens the card of a cut name at once.
              onFocus: (event: ReactFocusEvent<HTMLElement>) => {
                setActiveKey(node.key);
                if (event.currentTarget.matches(":focus-visible") && isCut([...event.currentTarget.querySelectorAll(CUT_SLOTS)])) setCard({ key: node.key, instant: true });
              },
              onBlur: () => setCard((open) => (open?.key === node.key ? null : open)),
            }
          : {})}
        aria-label={name}
        aria-describedby={describedBy}
        aria-haspopup={actionable(row) || tagRow(row) || (current && onShowBranchHistory !== undefined) ? "menu" : undefined}
        aria-current={current ? "true" : undefined}
        className="list-row flex min-w-0 items-center gap-1 pr-2"
      >
        {/* The Main board: an entry keeps the chevron column free, so its icon and name align with the folder rows. */}
        <span aria-hidden="true" className="size-(--icon-size) shrink-0" />
        <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
        {entry.symref === null ? (
          <>
            {/* Git Extensions shows the current branch in bold. The weight survives forced colors. */}
            <span data-slot="ref-name" aria-hidden="true" className={current ? "min-w-0 shrink truncate font-semibold" : "min-w-0 shrink truncate"}>
              {node.label}
            </span>
            {gone ? <GoneMark upstream={shortRef(entry.upstream!)} /> : null}
            {upstream === null ? null : (
              <span data-slot="ref-upstream" aria-hidden="true" className="min-w-0 shrink-[1000] truncate text-muted-text">
                {upstream}
              </span>
            )}
            {track === null || noUpstream ? null : (
              <TextTooltip text={`${track.label}. ${COUNTS_TOOLTIP}`}>
                <span aria-hidden="true" className="num ml-auto shrink-0 whitespace-nowrap">
                  {track.text}
                </span>
              </TextTooltip>
            )}
            {/* The BranchCard board: the worktree mark at the row end. The row name states it. */}
            {heldBy == null ? null : (
              <TextTooltip text={checkedOut(heldBy)}>
                <span data-slot="worktree-mark" aria-hidden="true" className={track === null || noUpstream ? "ml-auto flex shrink-0 text-muted-text" : "flex shrink-0 text-muted-text"}>
                  <HugeiconsIcon icon={FolderGitIcon} strokeWidth={2} className="size-4" />
                </span>
              </TextTooltip>
            )}
          </>
        ) : (
          <span aria-hidden="true" className="min-w-0 truncate">
            {node.label} → {shortRef(entry.symref)}
          </span>
        )}
      </div>
    );
    if (!carded) return view;
    const facts: CardFacts = kind === "remote" ? { kind: "name", name: entry.name } : { kind: "local", name: entry.name, upstream: entry.upstream === null ? null : shortRef(entry.upstream), gone, track: label, heldBy };
    return (
      <BranchCard
        key={node.key}
        facts={facts}
        id={ids.card}
        open={cardOpen}
        instant={cardOpen && card?.instant === true}
        onOpenChange={(next) => setCard(next ? { key: node.key, instant: false } : (open) => (open?.key === node.key ? null : open))}
        names={() => [...(elements.current.get(node.key)?.querySelectorAll(CUT_SLOTS) ?? [])]}
        trigger={view}
      />
    );
  };

  const treeRows = () => {
    if (virtual)
      return (
        <div role="presentation" className="relative" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]!;
            const place = { position: "absolute", top: 0, left: 0, right: 0, height: item.size, transform: `translateY(${item.start - margin}px)` } as const;
            const empty = emptyText(row);
            if (empty === null) return rowView(row, item.index, place);
            // A virtual item has one fixed height, so the empty text takes one row and ends with "…" when it does not fit.
            return (
              <div key={row.node.key} role="none" style={place}>
                {rowView(row, item.index, { height: rowHeight })}
                <TextTooltip text={empty}>
                  <p id={emptyId(row.kind)} aria-hidden="true" className="truncate pr-2 pl-4 text-muted-text" style={{ height: rowHeight, lineHeight: `${rowHeight}px` }}>
                    {empty}
                  </p>
                </TextTooltip>
              </div>
            );
          })}
        </div>
      );
    // Each group wraps its rows, so its heading row sticks only while the group scrolls.
    const byGroup = GROUPS.map((g) => rows.map((row, index) => ({ row, index })).filter(({ row }) => row.kind === g.kind));
    return byGroup.map((list, i) =>
      list.length === 0 ? null : (
        <div key={GROUPS[i]!.kind} role="none" className="flex flex-col">
          {list.map(({ row, index }) => rowView(row, index))}
          {/* 001 plan.md "References": the empty text belongs to its group. The heading row names it as its description. */}
          {list[0]!.row.node.count === 0 ? (
            <p id={emptyId(GROUPS[i]!.kind)} aria-hidden="true" className="pr-2 pl-4 text-muted-text">
              {GROUPS[i]!.empty}
            </p>
          ) : null}
        </div>
      ),
    );
  };

  const body = () => {
    if (failure !== null && refs === null)
      return (
        <div role="alert" className="flex flex-col items-start gap-2 p-2">
          <p className="flex items-start gap-2">
            <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={2} aria-hidden="true" className="mt-0.5 size-(--icon-size) shrink-0 text-removed" />
            <span>{refusalText(failure)}</span>
          </p>
          <Button variant="outline" size="sm" onClick={onRefresh}>
            Refresh (F5)
          </Button>
        </div>
      );
    if (refs === null) return <p className="p-2 text-muted-text">{LOADING}</p>;
    return (
      <>
        <div ref={tree} role="tree" aria-labelledby={ids.heading} className="flex flex-col px-1">
          {treeRows()}
        </div>
        {needle !== "" && !anyMatch ? <p className="px-2 text-muted-text">{NO_MATCH}</p> : null}
        <span id={ids.none} hidden>
          {NOT_SHOWN.none}
        </span>
        <span id={ids.unknown} hidden>
          {NOT_SHOWN.unknown}
        </span>
        <span id={ids.counts} hidden>
          {COUNTS_TOOLTIP}
        </span>
      </>
    );
  };

  // Plan.md D16: the page reasons (D12), and Rename… stays available on a rename-blocked row, so the page states the refusal.
  const remoteGroups = (row: RemoteRow, running: boolean): ActionGroup[] => {
    const reasons = itemReasons(row, running);
    const item = (action: RemoteAction, label: string, reason: string | null, danger?: boolean): ActionItem => ({ label, reason, running: reason === RUNNING_REASON, danger, onSelect: () => (setMenu(null), onRemoteAction!(action, row.name)) });
    return [[item("manage", MANAGE_REMOTES, null)], [item("prune", PRUNE, reasons.prune), item("rename", RENAME, reasons.rename), item("remove", REMOVE, reasons.remove, true)]];
  };
  const anchor = menu === null ? undefined : elements.current.get(menu.key);
  return (
    <section aria-labelledby={ids.heading} className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <h2 id={ids.heading} className="font-semibold">
          References
        </h2>
        {/* 004 plan.md:528 "References <n>": the count stays outside the heading, so the tree name stays "References". */}
        {refs === null ? null : (
          <span data-slot="references-count" className="num text-muted-text">
            {groups.reduce((sum, g) => sum + g.tree.count, 0)}
          </span>
        )}
        {collapsible ? <IconButton ref={toggleRef} icon={SidebarLeftIcon} label="Show references" className="ml-auto" aria-expanded={shown} onClick={() => (onExpandedChange ?? setOwnShown)(!shown)} /> : null}
      </div>
      {shown ? (
        <>
          <input
            type="search"
            aria-label="Filter references"
            placeholder="Filter references"
            className="mx-2 mb-1 h-(--h-button) shrink-0 rounded-sm border border-control-border bg-surface px-2"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setFiltered(null);
            }}
          />
          <div ref={scroller} data-references-scroll={scrollElement === undefined ? "" : undefined} className={scrollElement === undefined ? "min-h-0 flex-1 overflow-y-auto" : "min-h-0 flex-1"}>
            {body()}
            {after}
          </div>
        </>
      ) : null}
      {menu?.key === groupKey("remote") && onRemoteAction !== undefined ? (
        // Mockup board Remotes-Sidebar: the accessible name is "Actions for Remotes".
        <ActionMenu
          key="remotes"
          label="Actions for Remotes"
          groups={[[{ label: MANAGE_REMOTES, onSelect: () => (setMenu(null), onRemoteAction("manage", null)) }]]}
          open={anchor !== undefined}
          onOpenChange={(next) => void (next || setMenu(null))}
          anchor={anchor}
          byKey={menu.byKey}
          finalFocus={{ current: anchor ?? null }}
        />
      ) : menu?.remote !== undefined && onRemoteAction !== undefined ? (
        // Plan.md "Texts approved with the mockup": the accessible name is "Actions for <remote>".
        <ActionMenu
          key="remote"
          label={`Actions for ${menu.remote.name}`}
          groups={remoteGroups(menu.remote, menu.running === true)}
          open={anchor !== undefined}
          onOpenChange={(next) => void (next || setMenu(null))}
          anchor={anchor}
          byKey={menu.byKey}
          finalFocus={{ current: anchor ?? null }}
        />
      ) : onShowBranchHistory === undefined ? null : (
        // Plan.md D15 "Branch menu": the accessible name is "Actions for <branch>".
        <ActionMenu
          key="branch-history"
          label={`Actions for ${refs?.current?.name ?? ""}`}
          groups={menuGroups(menu?.entry)}
          open={anchor !== undefined}
          onOpenChange={(next) => void (next || setMenu(null))}
          anchor={anchor}
          byKey={menu?.byKey}
          finalFocus={{ current: anchor ?? null }}
        />
      )}
    </section>
  );
}
