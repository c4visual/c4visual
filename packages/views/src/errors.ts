import type { ElementKey } from "@c4visual/model";

/**
 * Why a request cannot be derived. Stable codes, so the API can map them to its error shape and
 * the UI to a localized message.
 *
 * - `unsupportedType`: no derivation for the view type.
 * - `focusRequired`: the view needs a focus (landscape L1–L3, process journey).
 * - `focusNotFound`: the focus key is not in the model.
 * - `focusKind`: the focus is the wrong kind of element for the view or level.
 * - `propertyRequired`: the capability heatmap is coloured by a property (`property` or
 *   `systemProperty`) but names none.
 */
export const VIEW_ERROR_CODES = [
  "unsupportedType",
  "focusRequired",
  "focusNotFound",
  "focusKind",
  "propertyRequired",
] as const;
export type ViewErrorCode = (typeof VIEW_ERROR_CODES)[number];

export class ViewRequestError extends Error {
  override readonly name = "ViewRequestError";
  readonly code: ViewErrorCode;
  readonly focus: ElementKey | undefined;

  constructor(code: ViewErrorCode, focus?: ElementKey) {
    super(focus === undefined ? code : `${code}: ${focus}`);
    this.code = code;
    this.focus = focus;
  }
}
