// A reference a planner writes, checked against the kinds its position accepts (spec §16).

import type { EditFailure, ElementKey } from "@c4visual/model";
import type { LinkedWorkspace } from "../../link.js";
import { declarationKeyword } from "../../names.js";
import type { ReferencePosition } from "../../reference-positions.js";
import { findDeclaration } from "../declarations.js";
import { editFailure } from "../failure.js";
import { type ReferenceSite, referenceText } from "../reference-text.js";

/**
 * The reference text for `key` at `site` (`referenceText`), if the key's declaration is of a kind
 * the position accepts (`position.accepts`, spec §16: a step's `system` takes a system or a
 * module, not a container or an actor); the text resolves as a reference at that position does
 * (`ReferenceSite.accepts`). Fails with `not_found` for an undeclared key,
 * `wrong_kind` for another kind and `shadowed_reference` as `referenceText`.
 */
export function checkedReference(
  linked: Pick<LinkedWorkspace, "files">,
  site: ReferenceSite,
  key: ElementKey,
  position: ReferencePosition,
): string | EditFailure {
  const declaration = findDeclaration(linked, key);
  if (declaration === undefined) return editFailure("not_found", { element: key });
  const keyword = declarationKeyword(declaration.node);
  if (keyword === undefined || !position.accepts.includes(keyword)) {
    return editFailure("wrong_kind", { element: key });
  }
  return referenceText(linked, { accepts: position.accepts, ...site }, key);
}
