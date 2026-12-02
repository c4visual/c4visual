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
    .normalize("NFC")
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
  const ranked: { entry: IndexEntry; rank: number }[] = [];
  for (const entry of indexOf(model)) {
    const { element } = entry;
    if (filter.kinds !== undefined && !filter.kinds.includes(element.kind)) continue;
    if (filter.local !== undefined && element.provenance.local !== filter.local) continue;
    if (filter.department !== undefined && element.provenance.department !== filter.department) {
      continue;
    }
    const rank = words.length === 0 ? 0 : rankOf(entry, query, words);
    if (rank !== undefined) ranked.push({ entry, rank });
  }
  return sortRanked(ranked);
}

/** An element with its folded texts, computed once per compiled model. */
interface IndexEntry {
  readonly element: ModelElement;
  readonly namespace: string;
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly aliases: readonly string[];
  /** Key, name and aliases, space-separated. */
  readonly primary: string;
  /** Description and tags, space-separated. */
  readonly rest: string;
}

const INDEX = new WeakMap<CompanyModel, readonly IndexEntry[]>();

/**
 * Every element of `model` in `allElements` order with its folded texts, built once per compiled
 * model (hosts cache compile results), so a search or a candidate lookup is one pass that folds
 * nothing.
 */
function indexOf(model: CompanyModel): readonly IndexEntry[] {
  let index = INDEX.get(model);
  if (index === undefined) {
    index = allElements(model).map((element) => {
      const key = fold(element.key);
      const name = fold(element.name);
      const aliases = aliasesOf(model, element).map(fold);
      return {
        element,
        namespace: element.key.slice(0, element.key.indexOf(":")),
        key,
        id: fold(element.id),
        name,
        aliases,
        primary: [key, name, ...aliases].join(" "),
        rest: fold([element.description ?? "", ...element.tags].join(" ")),
      };
    });
    INDEX.set(model, index);
  }
  return index;
}

function sortRanked(ranked: { entry: IndexEntry; rank: number }[]): ModelElement[] {
  return ranked
    .sort((a, b) => a.rank - b.rank || compareElementKeys(a.entry.element.key, b.entry.element.key))
    .map(({ entry }) => entry.element);
}

function rankOf(entry: IndexEntry, query: string, words: readonly string[]): number | undefined {
  const { primary, rest } = entry;
  if (!words.every((word) => primary.includes(word) || rest.includes(word))) return undefined;
  if (query === entry.id || query === entry.key || query === entry.name) return 0;
  if (entry.aliases.includes(query) || entry.id.startsWith(query) || entry.name.startsWith(query)) {
    return 1;
  }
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

/** The longest prefix of the first segment a candidate lookup tries; a longer one adds nothing. */
const CANDIDATE_PREFIX_MAX = 64;
/** The shortest prefix of the first segment a candidate lookup tries. */
const CANDIDATE_PREFIX_MIN = 3;

/**
 * Up to five keys similar to `text`, for `not_found` errors: elements matching its path, else its
 * first segment, else ever shorter prefixes of that segment (down to three characters), so a typo
 * at the end (`erpp`, `material.dipso`) still finds something. Only elements of `kinds` and
 * `namespaces` count (when given): the ones the asking tool accepts. One pass over the model's
 * cached index: per element the longest prefix it contains (a prefix that occurs makes every
 * shorter one occur, so a binary search finds it); the elements with the longest one win, ranked
 * like a search for that prefix.
 */
export function candidatesFor(
  model: CompanyModel,
  text: string,
  kinds?: readonly ElementKind[],
  namespaces?: readonly Namespace[],
): string[] {
  const path = text.includes(":") ? text.slice(text.indexOf(":") + 1) : text;
  const query = fold(path.trim());
  const words = query === "" ? [] : query.split(/\s+/);
  const segment = path.split(/[._\s-]+/).find((part) => part !== "") ?? path;
  const first = fold(segment.trim()).slice(0, CANDIDATE_PREFIX_MAX);
  const shortest = Math.min(first.length, CANDIDATE_PREFIX_MIN);
  const byPath: { entry: IndexEntry; rank: number }[] = [];
  let bestLength = 0;
  let byPrefix: IndexEntry[] = [];
  for (const entry of indexOf(model)) {
    if (kinds !== undefined && !kinds.includes(entry.element.kind)) continue;
    if (namespaces !== undefined && !(namespaces as readonly string[]).includes(entry.namespace)) {
      continue;
    }
    const rank = words.length === 0 ? 0 : rankOf(entry, query, words);
    if (rank !== undefined) byPath.push({ entry, rank });
    if (byPath.length > 0 || shortest === 0) continue;
    const length = Math.max(
      longestPrefixIn(entry.primary, first, shortest),
      longestPrefixIn(entry.rest, first, shortest),
    );
    if (length === 0 || length < bestLength) continue;
    if (length > bestLength) {
      bestLength = length;
      byPrefix = [];
    }
    byPrefix.push(entry);
  }
  if (byPath.length > 0) return keysOf(sortRanked(byPath));
  const prefix = first.slice(0, bestLength);
  return keysOf(
    sortRanked(byPrefix.map((entry) => ({ entry, rank: rankOf(entry, prefix, [prefix]) ?? 3 }))),
  );
}

function keysOf(elements: readonly ModelElement[]): string[] {
  return elements.slice(0, 5).map((element) => element.key);
}

/**
 * The length of the longest prefix of `first`, at least `shortest` characters long, that occurs in
 * `text`; 0 for none. A prefix that occurs makes every shorter one occur, so a binary search.
 */
function longestPrefixIn(text: string, first: string, shortest: number): number {
  if (!text.includes(first.slice(0, shortest))) return 0;
  let low = shortest;
  let high = first.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (text.includes(first.slice(0, middle))) low = middle;
    else high = middle - 1;
  }
  return low;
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
      candidatesFor(model, text, kinds, options.namespaces),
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
