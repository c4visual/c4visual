/**
 * Element search and key resolution, shared by `search_elements` and the "did you mean" candidates
 * of the lookup tools. Deterministic: ranked by match quality, then by key.
 */

import {
  allElements,
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  type ElementKind,
  isElementKey,
  type ModelElement,
  NAMESPACES,
  type Namespace,
} from "@c4visual/model";
import { McpToolError } from "./errors";
import { physicalName } from "./format/physical";

/**
 * Case-, accent- and umlaut-insensitive form for matching: `Stückliste`, `stueckliste` and
 * `STUECKLISTE` all fold to `stueckliste`; `Qualitätsprüfung` to `qualitaetspruefung`.
 */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

export interface SearchFilter {
  readonly query?: string;
  readonly kinds?: readonly ElementKind[];
  /** Declared in this department's folder (`org:<id>`). */
  readonly department?: ElementKey;
  /** Only `local` (true) or only non-local (false) elements. */
  readonly local?: boolean;
}

/**
 * The elements matching `filter`, best first. Every word of the query must occur in the key, the
 * display name, an alias (`aliases` of KPIs, reports, fields and data, spec 1.1; for a schema,
 * table or column its qualified physical name and a table's dbt model, spec 1.2), the
 * description or a tag. Ranks: exact id/key/name, then an exact alias or id or name starting with
 * the query, then all words in key, name or aliases, then the rest; ties by key.
 */
export function searchElements(model: CompanyModel, filter: SearchFilter): ModelElement[] {
  const query = fold(filter.query?.trim() ?? "");
  const words = query === "" ? [] : query.split(/\s+/);
  const ranked: { element: ModelElement; rank: number }[] = [];
  for (const element of allElements(model)) {
    if (filter.kinds !== undefined && !filter.kinds.includes(element.kind)) continue;
    if (filter.local !== undefined && element.provenance.local !== filter.local) continue;
    if (filter.department !== undefined && element.provenance.department !== filter.department) {
      continue;
    }
    const rank = words.length === 0 ? 0 : rankOf(model, element, query, words);
    if (rank !== undefined) ranked.push({ element, rank });
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || compareElementKeys(a.element.key, b.element.key))
    .map(({ element }) => element);
}

function rankOf(
  model: CompanyModel,
  element: ModelElement,
  query: string,
  words: readonly string[],
): number | undefined {
  const key = fold(element.key);
  const id = fold(element.id);
  const name = fold(element.name);
  const aliases = aliasesOf(model, element).map(fold);
  const rest = fold([element.description ?? "", ...element.tags].join(" "));
  const primary = [key, name, ...aliases].join(" ");
  if (!words.every((word) => primary.includes(word) || rest.includes(word))) return undefined;
  if (query === id || query === key || query === name) return 0;
  if (aliases.includes(query) || id.startsWith(query) || name.startsWith(query)) return 1;
  if (words.every((word) => primary.includes(word))) return 2;
  return 3;
}

/**
 * The other names of `element`: the ones the business uses (spec 1.1); for a schema, table or
 * column its qualified physical name (`ERPDB.dbo.RECHNUNGSPOS.NETTO`, so `RECHNUNGSPOS.NETTO`
 * finds the column) and a table's dbt model (spec 1.2); none for the other kinds.
 */
function aliasesOf(model: CompanyModel, element: ModelElement): readonly string[] {
  if (element.kind === "schema" || element.kind === "table" || element.kind === "column") {
    const qualified = physicalName(model, element);
    return [
      ...(qualified === undefined ? [] : [qualified]),
      ...(element.kind === "table" && element.dbt !== undefined ? [element.dbt] : []),
    ];
  }
  return "aliases" in element ? element.aliases : [];
}

/**
 * Up to five keys similar to `text`, for `not_found` errors: elements matching its path, else its
 * first segment, else ever shorter prefixes of that segment (down to three characters), so a typo
 * at the end (`erpp`, `material.dipso`) still finds something.
 */
export function candidatesFor(
  model: CompanyModel,
  text: string,
  kinds?: readonly ElementKind[],
): string[] {
  const path = text.includes(":") ? text.slice(text.indexOf(":") + 1) : text;
  const first = path.split(/[._\s-]+/).find((part) => part !== "") ?? path;
  const queries = [path, first];
  for (let length = first.length - 1; length >= 3; length--) queries.push(first.slice(0, length));
  for (const query of queries) {
    const found = searchElements(model, { query, ...(kinds === undefined ? {} : { kinds }) });
    if (found.length > 0) return found.slice(0, 5).map((element) => element.key);
  }
  return [];
}

/**
 * Resolves what a caller passed as an element reference: a full key (`element:erp.vertrieb`) or
 * a bare DSL path (`erp.vertrieb`, `o2c`) that exists in exactly one of `namespaces`. Throws
 * `not_found` (with candidates), `ambiguous_key` or `wrong_kind`.
 */
export function resolveElement(
  model: CompanyModel,
  reference: string,
  options: {
    readonly namespaces?: readonly Namespace[];
    readonly kinds?: readonly ElementKind[];
  } = {},
): ModelElement {
  const text = reference.trim();
  const namespaces = options.namespaces ?? NAMESPACES;
  const kinds = options.kinds;
  let element: ModelElement | undefined;
  if (isElementKey(text)) {
    element = model.elements[text];
  } else {
    const matches = namespaces
      .map((namespace) => model.elements[`${namespace}:${text}`] as ModelElement | undefined)
      .filter((match): match is ModelElement => match !== undefined);
    const fitting = matches.filter((match) => kinds === undefined || kinds.includes(match.kind));
    if (fitting.length > 1) {
      throw new McpToolError(
        "ambiguous_key",
        { key: "ambiguousKey", params: { id: text } },
        fitting.map((match) => match.key),
      );
    }
    // Without a fitting match, a match of another kind answers `wrong_kind` below.
    element = fitting[0] ?? matches[0];
  }
  if (element === undefined) {
    throw new McpToolError(
      "not_found",
      { key: "elementNotFound", params: { id: text } },
      candidatesFor(model, text, kinds),
    );
  }
  const namespace = element.key.slice(0, element.key.indexOf(":"));
  if (
    (kinds !== undefined && !kinds.includes(element.kind)) ||
    !(namespaces as readonly string[]).includes(namespace)
  ) {
    throw new McpToolError("wrong_kind", {
      key: "wrongKind",
      params: { key: element.key, kind: element.kind, expected: (kinds ?? namespaces).join(", ") },
    });
  }
  return element;
}
