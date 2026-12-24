// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { CloudIcon } from "@hugeicons/core-free-icons";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { z } from "zod";
import type { ReviewWorkbenchResult } from "../../contracts/envelope";
import type { BridgeResponse, createBridge } from "../bridge";
import { DockedPanel } from "../components/docked-panel";
import { RUNNING_REASON } from "../components/running-tooltip";
import { useShownForm } from "../lib/shown-form";
import { isObject } from "../lib/utils";
import { shortRef } from "../refs/ReferencesSidebar";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { OUTCOME, refusalText, T, UPSTREAM } from "./texts";

// Feature 017 spec FR-040 to FR-046, plan.md D6 and D12 (G30, G50 to G55, G50a to G50e, G51a, G54a), data-model §4, board B2.

type Target = { repositoryId: string; repositoryGeneration: number };
export type UpstreamPlan = Extract<z.infer<typeof ReviewWorkbenchResult>, { action: "set-upstream" }>["plan"];
type Action = "set-upstream" | "unset-upstream";

export type UpstreamPanelProps = {
  /** The local branch. `name` is its short name. */
  branch: { ref: string; name: string };
  /** The remote-tracking entries of the newest `readBranches` result, in its order. */
  remotes: readonly { ref: string; name: string }[];
  bridge: Pick<ReturnType<typeof createBridge>, "reviewWorkbench" | "runWorkbench">;
  target(): Target | null;
  /** Each new value reads the upstream again, such as the newest `readRefs.refsDigest`. */
  readKey: string | null;
  /** The workbench reason that blocks every mutation, or null. */
  blockedReason: string | null;
  /** True while a mutation runs. The reason then shows only in the tooltip and the accessible description. */
  operationRunning: boolean;
  onOperation(op: StatusOperation): void;
  onEnded(response: BridgeResponse): void;
  opener?: Element | null;
  onClose(): void;
};

type Review = { plan: UpstreamPlan | null; token: string | null; error: string | null };

function reviewOf(response: BridgeResponse, name: string): Review {
  const r = isObject(response.result) ? response.result : {};
  const plan = response.state === "succeeded" && isObject(r.plan) ? (r.plan as UpstreamPlan) : null;
  if (plan !== null) return { plan, token: typeof r.workbenchToken === "string" ? r.workbenchToken : null, error: null };
  // Research.md P7: a key outside the local file refuses both actions and the open review.
  const error = response.code === "WORKBENCH_UNAVAILABLE" && r.reason === "config-in-include" ? UPSTREAM.include(name) : refusalText(response, name);
  return { plan: null, token: null, error };
}

/** Spec FR-044: the values that the panel showed. A difference gives G54 and no run. */
const shownFacts = (plan: UpstreamPlan | null) => (plan === null ? null : JSON.stringify([plan.upstream, plan.remote, plan.merge, plan.remoteMissing]));

export function UpstreamPanel(props: UpstreamPanelProps) {
  const { branch, remotes, bridge, target, readKey, blockedReason, operationRunning, onOperation, onEnded, opener, onClose } = props;
  const name = branch.name;
  const [review, setReview] = useState<Review | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [stale, setStale] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const ids = { list: useId() };
  const seq = useRef(0);
  const latest = useRef(target);
  latest.current = target;
  const repositoryId = target()?.repositoryId ?? null;

  // Plan.md D6: the open review gives the plan and no token. The newest request wins.
  useEffect(() => {
    const t = latest.current();
    if (t === null) return;
    const mine = ++seq.current;
    void bridge.reviewWorkbench(t, { action: "set-upstream", branch: branch.ref, upstream: null }).then((response) => {
      if (mine === seq.current) setReview(reviewOf(response, name));
    });
  }, [bridge, repositoryId, branch.ref, name, readKey, epoch]);
  // Plan.md D6: the filter has the first focus. Without a filter, the panel takes it.
  useLayoutEffect(() => (field.current ?? body.current)?.focus(), []);

  const plan = review?.plan ?? null;
  const listed = (ref: string | null) => (remotes.some((r) => r.ref === ref) ? ref : null);
  // Without a pick: the current upstream, else the first row. A pick that left the list selects no other row, because the user did not pick that one (T058).
  const chosen = selected !== null ? listed(selected) : (listed(plan?.upstream ?? null) ?? remotes[0]?.ref ?? null);
  const shownForm = useShownForm(`${branch.ref} ${chosen}`);
  const folded = filter.toLocaleLowerCase();
  // Spec FR-043: the button acts on the selected row, so the filter never hides it.
  const visible = folded === "" ? remotes : remotes.filter((r) => r.ref === chosen || r.name.toLocaleLowerCase().includes(folded));
  const at = visible.findIndex((r) => r.ref === chosen);
  const active = at < 0 ? undefined : `${ids.list}-${at}`;
  const hasUpstream = plan !== null && plan.remote !== null && plan.merge !== null;

  const common = running ? RUNNING_REASON : (blockedReason ?? (review === null ? UPSTREAM.reading(name) : (review.error ?? null)));
  const setReason = common ?? (remotes.length === 0 ? UPSTREAM.empty : chosen === null ? UPSTREAM.select : null);
  // remote.c `set_merge`: Git keeps an upstream only with a remote and a merge value (the service rule of `unset-upstream`).
  const removeReason = common ?? (hasUpstream ? null : UPSTREAM.none(name));
  const quiet = running || operationRunning;

  function filterTo(value: string) {
    setFilter(value);
    const next = value.toLocaleLowerCase();
    const shown = remotes.filter((r) => r.name.toLocaleLowerCase().includes(next));
    if (chosen !== null && shown.length > 0 && !shown.some((r) => r.ref === chosen)) setSelected(shown[0]!.ref);
  }

  function move(event: KeyboardEvent) {
    if (visible.length === 0) return;
    const to = event.key === "ArrowDown" ? Math.min(at + 1, visible.length - 1) : event.key === "ArrowUp" ? Math.max(at - 1, 0) : event.key === "Home" ? 0 : event.key === "End" ? visible.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    setSelected(visible[to]!.ref);
    document.getElementById(`${ids.list}-${to}`)?.scrollIntoView?.({ block: "nearest" });
  }

  async function apply(action: Action) {
    const t = target();
    if (t === null || plan === null) return;
    const upstream = chosen;
    if (action === "set-upstream" && upstream === null) return;
    const form = shownForm.current;
    setRunning(true);
    setFailure(null);
    setStale(false);
    const payload = action === "set-upstream" ? { action, branch: branch.ref, upstream } : { action, branch: branch.ref };
    const again = reviewOf(await bridge.reviewWorkbench(t, payload), name);
    if (shownForm.current !== form) return setRunning(false);
    if (again.token === null || again.plan === null) {
      setRunning(false);
      return setFailure(again.error);
    }
    if (shownFacts(again.plan) !== shownFacts(plan)) {
      setRunning(false);
      setStale(true);
      return setReview({ ...again, token: null });
    }
    const token = again.token;
    const label = action === "set-upstream" ? UPSTREAM.set : UPSTREAM.remove;
    const texts: [string, string, string] = [label, action === "set-upstream" ? UPSTREAM.setting : UPSTREAM.removing, `${label} details`];
    // Spec FR-045: the fresh `%(upstream)` read of the result decides the outcome text.
    const outcomeOf = (response: BridgeResponse) => {
      const r = isObject(response.result) ? response.result : {};
      if (r.action !== action || typeof r.upstream !== "string") return null;
      if (action === "set-upstream" && r.upstream === upstream) return UPSTREAM.tracks(name, shortRef(r.upstream));
      return action === "unset-upstream" && r.upstream === "" ? UPSTREAM.removed(name) : null;
    };
    const response = await trackOperation(
      "runWorkbench",
      undefined,
      (onProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress),
      (op) => {
        const outcome = op.response === null ? null : outcomeOf(op.response);
        onOperation({ ...op, texts, ...(outcome === null ? {} : { outcome }) });
      },
    );
    onEnded(response);
    setRunning(false);
    if (outcomeOf(response) !== null) return onClose();
    setFailure(OUTCOME.failed(label, response));
    setEpoch((e) => e + 1);
  }

  const current = plan === null ? null : plan.upstream !== "" ? shortRef(plan.upstream) : plan.remoteMissing ? plan.remote : T.noUpstream;
  return (
    <DockedPanel
      title={UPSTREAM.title(name)}
      icon={CloudIcon}
      closeLabel={UPSTREAM.close}
      primary={{ label: UPSTREAM.set, reason: setReason, quiet, onRun: () => void apply("set-upstream") }}
      secondary={{ label: UPSTREAM.remove, reason: removeReason, quiet, onRun: () => void apply("unset-upstream") }}
      opener={opener}
      onClose={onClose}
    >
      <div ref={body} tabIndex={-1} data-slot="upstream-panel" className="flex flex-col gap-2 outline-none">
        {review === null ? <p role="status">{UPSTREAM.reading(name)}</p> : null}
        {stale ? <p role="alert">{UPSTREAM.stale}</p> : null}
        {review?.error != null ? <p role="alert">{review.error}</p> : null}
        {failure === null ? null : <p role="alert">{failure}</p>}
        {plan === null ? null : (
          <>
            <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1">
              <dt className="text-muted-text">{UPSTREAM.current}</dt>
              <dd className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]">
                <span>{current}</span>
                {plan.remoteMissing ? <span className="rounded-sm border border-warning px-1 text-warning">{UPSTREAM.missing}</span> : null}
              </dd>
              {plan.remote === null ? null : (
                <>
                  <dt className="font-mono text-muted-text">{`branch.${name}.remote`}</dt>
                  <dd className="font-mono [overflow-wrap:anywhere]">{plan.remote}</dd>
                </>
              )}
              {plan.merge === null ? null : (
                <>
                  <dt className="font-mono text-muted-text">{`branch.${name}.merge`}</dt>
                  <dd className="font-mono [overflow-wrap:anywhere]">{plan.merge}</dd>
                </>
              )}
            </dl>
            <p className="text-muted-text">{UPSTREAM.keys(name)}</p>
          </>
        )}
        {remotes.length === 0 ? (
          <p>{UPSTREAM.empty}</p>
        ) : (
          <>
            <input
              ref={field}
              type="search"
              aria-label={UPSTREAM.filter}
              aria-controls={ids.list}
              aria-activedescendant={active}
              placeholder={UPSTREAM.filter}
              spellCheck={false}
              autoComplete="off"
              className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
              value={filter}
              onChange={(event) => filterTo(event.target.value)}
              onKeyDown={(event) => (!event.nativeEvent.isComposing && (event.key === "ArrowDown" || event.key === "ArrowUp") ? move(event) : undefined)}
            />
            <div
              id={ids.list}
              role="listbox"
              tabIndex={0}
              aria-label={UPSTREAM.title(name)}
              aria-activedescendant={active}
              className="flex max-h-60 flex-col overflow-auto rounded-sm border border-divider bg-surface py-1"
              onKeyDown={move}
            >
              {visible.map((r, i) => (
                <div
                  key={r.ref}
                  id={`${ids.list}-${i}`}
                  role="option"
                  aria-selected={r.ref === chosen}
                  className="list-row flex min-w-0 items-center gap-2 px-2 [overflow-wrap:anywhere]"
                  onClick={() => setSelected(r.ref)}
                >
                  <span className="flex-1">{r.name}</span>
                  {plan !== null && r.ref === plan.upstream ? <span className="text-muted-text">{UPSTREAM.current}</span> : null}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </DockedPanel>
  );
}
