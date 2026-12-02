/**
 * The editor's live preview around the shared rule (editor-live-preview): which view a
 * declaration gets is `previewTarget` of @c4visual/views, which the VS Code preview uses too.
 * Here the page's part: the signed-in audience as the view's, the pinned or followed key, and
 * keeping the last preview while the newest compile lacks the key. Which item a graph draws is
 * `drawnItem` of @c4visual/views, shared with the VS Code preview too.
 */
import type { Audience as UserAudience } from "@c4visual/api-contract";
import type { CompanyModel, ElementKey } from "@c4visual/model";
import { type PreviewTarget, previewTarget } from "@c4visual/views";
import { viewAudience } from "../views/use-view-graph";

/** A declaration the preview shows: followed from the cursor, or pinned. */
export interface PreviewChoice {
  /** The key of the declaration the cursor was last in (it stays when the cursor leaves it). */
  readonly followed?: ElementKey;
  /** The pinned key; the preview stays with it wherever the cursor goes. */
  readonly pinned?: ElementKey;
}

/** The key the preview is for: the pinned one, else the one the cursor was last in. */
export function previewKey(choice: PreviewChoice): ElementKey | undefined {
  return choice.pinned ?? choice.followed;
}

/** The shown preview: the target and the compile it was resolved against, kept together. */
export interface ShownPreview<Source extends { readonly model: CompanyModel }> {
  readonly target: PreviewTarget;
  readonly source: Source;
}

/**
 * The next preview after a compile or a cursor move: the target of the chosen key in the newest
 * compile, or the last target with the compile it was resolved against while the newest model
 * lacks the key (an id being typed or renamed, a deleted declaration, a file that does not parse
 * yet), so the preview never jumps away and its request still derives (its focus is in that
 * model). An unchanged target stays the same object, so the request does not change.
 */
export function nextPreview<Source extends { readonly model: CompanyModel }>(
  last: ShownPreview<Source> | undefined,
  source: Source | undefined,
  key: ElementKey | undefined,
  options: { readonly audience: UserAudience; readonly ref: string },
): ShownPreview<Source> | undefined {
  if (source === undefined || key === undefined) return last;
  const found = previewTarget(source.model, key, {
    audience: viewAudience(options.audience),
    ref: options.ref,
  });
  if (found === undefined) return last;
  const target =
    last !== undefined && JSON.stringify(last.target) === JSON.stringify(found)
      ? last.target
      : found;
  if (last !== undefined && last.target === target && last.source === source) return last;
  return { target, source };
}
