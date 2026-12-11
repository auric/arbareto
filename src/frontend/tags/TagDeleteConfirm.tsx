// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { AlertConfirm } from "../changes/RevertConfirm";
import { shortId } from "../status/OperationStatus";
import { TAG_DELETE, type TagTarget } from "./texts";

// Feature 017 spec FR-004, plan.md D2 and D12 G5 to G8a, board B1 states 3 to 5.

/** Contract `DeleteTagPlan`: the fields that the confirmation reads. */
export type DeleteTagPlan = { tag: TagTarget; onlyHere: number };

/** G6, G6a, or G6b to G6d. `type` is the type of the object that the tag ref names, so an annotated tag without a commit gives G6c. */
export function TagPoints({ tag }: { tag: TagTarget }) {
  const tail =
    tag.commit !== null
      ? tag.subject !== null
        ? TAG_DELETE.pointsCommit(shortId(tag.commit), tag.subject)
        : TAG_DELETE.pointsCommitOnly(shortId(tag.commit))
      : { tree: TAG_DELETE.pointsTree, blob: TAG_DELETE.pointsBlob, tag: TAG_DELETE.pointsTag, commit: null }[tag.type];
  if (tail === null) return null;
  return (
    <span className="[overflow-wrap:anywhere]">
      {TAG_DELETE.pointsLead}
      <code>{tag.oid}</code>
      {tail}
    </span>
  );
}

/** The alert dialog of a local tag delete. Cancel has the first focus, and no button is the default (FR-004). */
export function TagDeleteConfirm({ name, plan, onConfirm, onCancel, finalFocus }: { name: string; plan: DeleteTagPlan; onConfirm(): void; onCancel(): void; finalFocus(): HTMLElement | boolean | null }) {
  return (
    <AlertConfirm
      title={TAG_DELETE.title(name)}
      body={<TagPoints tag={plan.tag} />}
      paths={null}
      more={null}
      notices={[]}
      button={TAG_DELETE.button}
      noUndo={false}
      onConfirm={onConfirm}
      onCancel={onCancel}
      finalFocus={finalFocus}
    >
      <p className="[overflow-wrap:anywhere]">{plan.onlyHere > 0 ? TAG_DELETE.lost(plan.onlyHere) : TAG_DELETE.noneLost}</p>
      {/* Data-model §1: `cat-file -t` gives `tag` only for an annotated tag, which holds the message. */}
      <p className="[overflow-wrap:anywhere]">{plan.tag.type === "tag" ? TAG_DELETE.messageLost : TAG_DELETE.remoteKeeps}</p>
    </AlertConfirm>
  );
}
