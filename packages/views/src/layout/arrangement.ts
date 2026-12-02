/**
 * Which arrangement a view is laid out in (`LayoutViewOptions.arrangement`), decided in this one
 * place for every caller (the web's view worker, so its canvas and its SVG export, and
 * `c4visual export`), so the canvas and every export draw the same layout. System contexts only:
 * a system's context is centred (`centred.ts`);
 * department and site contexts and every other view stay layered. The data model's star of a
 * record is laid out like a system context.
 */

import type { ViewRequest } from "../types";

/**
 * The arrangement of the view `request` asks for: `centred` for a system's context (a landscape
 * at L2 with a focus: the view after opening a system) and for a record's star (a data model with
 * a focus), else `layered`.
 */
export function contextArrangement(request: ViewRequest): "layered" | "centred" {
  if (request.focus === undefined) return "layered";
  return (request.type === "landscape" && request.level === "L2") || request.type === "dataModel"
    ? "centred"
    : "layered";
}
