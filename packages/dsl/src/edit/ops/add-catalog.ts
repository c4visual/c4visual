// `addSystem` and `addInterface` (ADR-0022, ADR-0032): the import's systems and interfaces
// sheets (and later forms) declare catalog elements. The declaration goes into the operation's
// `file`, else into the catalog file `promoteLocal` would choose for its kind (`catalogFileFor`),
// as one insertion in id order among the file's declarations of its keyword
// (`catalogDeclarationEdits`; at the end of a file without one), or into a new file when
// there is none. The helpers below are shared with the Stammdaten planners
// (`add-master-data.ts`, `add-transaction-data.ts`).

import {
  type AddInterface,
  type AddSystem,
  type DataKey,
  type EditFailure,
  type ElementKey,
  ISA_LEVELS,
  type Namespace,
} from "@c4visual/model";
import type { AstNode } from "langium";
import type * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier, scopingDepartment } from "../../names.js";
import {
  INTERFACE_ENDPOINTS,
  type ReferencePosition,
  statementPosition,
} from "../../reference-positions.js";
import { findDeclaration } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { reservedWords } from "../rename.js";
import { blockSnippet, renderSnippet, type Snippet } from "../snippet.js";
import { DEFAULT_INDENT_UNIT } from "../source-text.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { descriptionLine, triggerLine, valueText } from "./add-local.js";
import {
  type CatalogKind,
  catalogDeclarationEdits,
  catalogFileFor,
  isCatalogFile,
  type NewCatalogDeclaration,
  takenTopLevelIds,
} from "./catalog-file.js";
import { checkedReference } from "./reference.js";

/**
 * Declares `system <id> "<name>" { … }` in the catalog (spec §7) with `description`, `external`
 * (only for `true`), `category`, `vendor`, `owner`, `level`, `sites`, `tags` and `url` in the
 * example's order (`{}` without them), in `operation.file`, else in the catalog file with the
 * most systems (else `catalog/systems.c4v`); a missing file is created. It goes beside its id
 * neighbour among the file's systems (`catalogDeclarationAnchor`), at the end of a file without
 * systems. A `file` that is no `catalog/**\/*.c4v` path fails with `not_found` (`{ file }`), as
 * for `promoteLocal`.
 *
 * The id is `operation.id`, else `suggestId(name)` (prefix `system`); taken are the top-level
 * element ids and the department ids (C4V-ID-003). A taken `id` fails with `id_taken` (`{ id,
 * element, suggestion }`), a malformed or reserved one with `invalid_id` (`{ id, suggestion }`).
 * `owner` must be a department and `sites` sites (`not_found`, `wrong_kind` `{ element }`); a
 * `category` that is no value is `wrong_kind` (`{ category }`), a `level` outside 0–4
 * `wrong_kind` (`{ level }`).
 */
export function planAddSystem(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddSystem,
): PlanResult {
  const place = catalogPlace(linked, "system", operation.file);
  if (isEditFailure(place)) return place;
  const id = newId(linked, "element", operation, "system");
  if (isEditFailure(id)) return id;

  const body: Snippet[] = [];
  const description = descriptionLine(operation.description);
  if (description !== undefined) body.push(description);
  if (operation.external === true) body.push("external");
  if (operation.category !== undefined) {
    const category = valueText("category", operation.category);
    if (isEditFailure(category)) return category;
    body.push(`category ${category}`);
  }
  if (operation.vendor !== undefined) body.push(`vendor ${stringLiteral(operation.vendor)}`);
  if (operation.owner !== undefined) {
    const owner = catalogReference(linked, place.site, operation.owner, "OwnerStatement");
    if (isEditFailure(owner)) return owner;
    body.push(`owner ${owner}`);
  }
  if (operation.level !== undefined) {
    if (!ISA_LEVELS.some((level) => level === operation.level)) {
      return editFailure("wrong_kind", { level: operation.level });
    }
    body.push(`level ${operation.level}`);
  }
  const sites = catalogReferences(linked, place.site, operation.sites ?? [], "SitesStatement");
  if (isEditFailure(sites)) return sites;
  if (sites.length > 0) body.push(`sites ${sites.join(", ")}`);
  const tags = [...new Set(operation.tags ?? [])];
  if (tags.length > 0) body.push(`tags ${tags.map(stringLiteral).join(", ")}`);
  if (operation.url !== undefined) body.push(`url ${stringLiteral(operation.url)}`);

  const header = `system ${id} ${stringLiteral(operation.name)}`;
  return catalogInsertion(
    place,
    { type: "System", id },
    body.length === 0 ? `${header} {}` : blockSnippet(`${header} {`, body),
  );
}

/**
 * Declares `interface <id> <source> -> <target> "<name>"` in the catalog (spec §9), `<->` when
 * `bidirectional`, with `description`, `middleware`, `protocol`, `format`, `trigger`, `carries`
 * and `owner` in the example's order (brace-less without them), in `operation.file`, else in the
 * catalog file with the most interfaces (else `catalog/interfaces.c4v`); a missing file is
 * created, a `file` and the place among the file's interfaces as for `addSystem`.
 *
 * References are written from the top level (`referenceText`: the full path, `erp.pps`) and
 * checked against the kinds their position accepts (spec §16): endpoints a system, module,
 * container, component, asset or actor; `middleware` a system or module; `carries` data; `owner`
 * a department (`not_found`, `wrong_kind` `{ element }`). The catalog must not point at a
 * department's elements: an endpoint, middleware or data that is a `local` element or one of its
 * parts fails with `depends_on_local` (`{ element: <the new key>, local }`), as for
 * `promoteLocal`. Ids as for `addSystem` (namespace `interface`, prefix `interface`). An
 * interface from an element to itself (C4V-IF-003) is the "no new errors" gate's.
 */
export function planAddInterface(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddInterface,
): PlanResult {
  const place = catalogPlace(linked, "interface", operation.file);
  if (isEditFailure(place)) return place;
  const id = newId(linked, "interface", operation, "interface");
  if (isEditFailure(id)) return id;
  const element = `interface:${id}` as const;

  const source = catalogReference(linked, place.site, operation.source, "Interface", element);
  if (isEditFailure(source)) return source;
  const target = catalogReference(linked, place.site, operation.target, "Interface", element);
  if (isEditFailure(target)) return target;

  const body: Snippet[] = [];
  const description = descriptionLine(operation.description);
  if (description !== undefined) body.push(description);
  if (operation.middleware !== undefined) {
    const middleware = catalogReference(
      linked,
      place.site,
      operation.middleware,
      "MiddlewareStatement",
      element,
    );
    if (isEditFailure(middleware)) return middleware;
    body.push(`middleware ${middleware}`);
  }
  for (const field of ["protocol", "format"] as const) {
    const value = operation[field];
    if (value === undefined) continue;
    const text = valueText(field, value);
    if (isEditFailure(text)) return text;
    body.push(`${field} ${text}`);
  }
  if (operation.trigger !== undefined) body.push(triggerLine(operation.trigger));
  const carries = catalogReferences(
    linked,
    place.site,
    operation.carries ?? ([] satisfies DataKey[]),
    "CarriesStatement",
    element,
  );
  if (isEditFailure(carries)) return carries;
  if (carries.length > 0) body.push(`carries ${carries.join(", ")}`);
  if (operation.owner !== undefined) {
    const owner = catalogReference(linked, place.site, operation.owner, "OwnerStatement");
    if (isEditFailure(owner)) return owner;
    body.push(`owner ${owner}`);
  }

  const arrow = operation.bidirectional === true ? "<->" : "->";
  const header = `interface ${id} ${source} ${arrow} ${target} ${stringLiteral(operation.name)}`;
  return catalogInsertion(
    place,
    { type: "Interface", id },
    body.length === 0 ? header : blockSnippet(`${header} {`, body),
  );
}

/** The catalog file a new declaration goes to, its parsed tree if it exists, and the site. */
export interface CatalogPlace {
  readonly file: string;
  readonly root: ast.SourceFile | undefined;
  /**
   * A top-level node, where references resolve as in the new declaration (spec §4: a new system
   * has no parts, and the catalog is in no department, so only the global level): the file's
   * root, else any file's root.
   */
  readonly site: AstNode | undefined;
}

/**
 * Where a new declaration of the kind goes: `file` when given (`not_found` `{ file }` unless it
 * is a `catalog/**\/*.c4v` path, as for `promoteLocal`), else `catalogFileFor`.
 */
export function catalogPlace(
  linked: Pick<LinkedWorkspace, "files">,
  kind: CatalogKind,
): CatalogPlace;
export function catalogPlace(
  linked: Pick<LinkedWorkspace, "files">,
  kind: CatalogKind,
  file: string | undefined,
): CatalogPlace | EditFailure;
export function catalogPlace(
  linked: Pick<LinkedWorkspace, "files">,
  kind: CatalogKind,
  chosen?: string,
): CatalogPlace | EditFailure {
  if (chosen !== undefined && !isCatalogFile(chosen)) {
    return editFailure("not_found", { file: chosen });
  }
  const file = chosen ?? catalogFileFor(linked, kind);
  const root = linked.files.find((candidate) => candidate.file === file)?.ast;
  return { file, root, site: root ?? linked.files[0]?.ast };
}

/**
 * The id of the new declaration: `operation.id` if it is free, else `id_taken`; without one
 * `suggestId(name)`. Taken are the namespace's top-level ids (and for `element` the departments).
 */
export function newId(
  linked: Pick<LinkedWorkspace, "files">,
  namespace: Namespace,
  operation: { readonly id?: string; readonly name: string },
  prefix: string,
): string | EditFailure {
  const taken = takenTopLevelIds(linked, namespace);
  const isTaken = (candidate: string) => taken.has(candidate);
  const id = operation.id ?? suggestId(operation.name, isTaken, prefix);
  const invalid = !isIdentifier(id) || reservedWords().has(id);
  if (!invalid && !isTaken(id)) return id;
  const holder = taken.get(id);
  return editFailure(invalid ? "invalid_id" : "id_taken", {
    id,
    ...(holder === undefined ? {} : { element: holder }),
    suggestion: suggestId(id, isTaken, prefix),
  });
}

/** The position's accepted kinds (spec §16): an interface header, or a statement's. */
export type CatalogPosition =
  | "Interface"
  | "OwnerStatement"
  | "SitesStatement"
  | "MiddlewareStatement"
  | "CarriesStatement"
  | "LeadingStatement"
  | "MaintainedByStatement"
  | "ConsumersStatement"
  | "OriginStatement";

function positionOf(position: CatalogPosition): ReferencePosition {
  return position === "Interface" ? INTERFACE_ENDPOINTS : statementPosition(position);
}

/**
 * The reference text for `key` from the top level (`checkedReference`; `site` a catalog
 * declaration or a file root, `CatalogPlace.site`). With `declaring` (the new element's key), a
 * department-scoped target (a `local` element or its part) is `depends_on_local`: the catalog
 * must not depend on a department's elements.
 */
export function catalogReference(
  linked: Pick<LinkedWorkspace, "files">,
  site: AstNode | undefined,
  key: ElementKey,
  position: CatalogPosition,
  declaring?: ElementKey,
): string | EditFailure {
  if (site === undefined) return editFailure("not_found", { element: key });
  const text = checkedReference(linked, { node: site }, key, positionOf(position));
  if (isEditFailure(text) || declaring === undefined) return text;
  const target = findDeclaration(linked, key);
  if (target !== undefined && scopingDepartment(target.node) !== undefined) {
    return editFailure("depends_on_local", { element: declaring, local: key });
  }
  return text;
}

/** The reference texts of `keys`, each key once, in the given order. */
export function catalogReferences(
  linked: Pick<LinkedWorkspace, "files">,
  site: AstNode | undefined,
  keys: readonly ElementKey[],
  position: CatalogPosition,
  declaring?: ElementKey,
): string[] | EditFailure {
  const texts: string[] = [];
  for (const key of new Set(keys)) {
    const text = catalogReference(linked, site, key, position, declaring);
    if (isEditFailure(text)) return text;
    texts.push(text);
  }
  return texts;
}

/**
 * The declaration inserted into the catalog file in id order (`catalogDeclarationEdits`: beside
 * its id neighbour of the same keyword, else at the end), or a new file with it.
 */
export function catalogInsertion(
  place: CatalogPlace,
  declaration: NewCatalogDeclaration,
  snippet: Snippet,
): PlanResult {
  if (place.root !== undefined) {
    return createWorkspaceEdit({
      files: [
        { file: place.file, edits: catalogDeclarationEdits(place.root, declaration, snippet) },
      ],
    });
  }
  const text = renderSnippet(snippet, { indent: "", unit: DEFAULT_INDENT_UNIT, eol: "\n" });
  return createWorkspaceEdit({ creates: [{ file: place.file, text: `${text}\n` }] });
}
