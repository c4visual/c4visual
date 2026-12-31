/**
 * What the writing page (#568) holds beside the text, and what of it is sent: the name, the kind, what the document
 * belongs to. Pure. The form compares with what it was filled from (`seed`), never with a newer model, so a field nobody
 * touched is never turned back.
 */

import type { Block } from "@c4visual/markdown";
import {
  CATALOG_DOCUMENT_KINDS,
  type CompanyModel,
  DEPARTMENT_DOCUMENT_KINDS,
  type DocumentKey,
  type DocumentKind,
  type DocumentTarget,
  type EditOperation,
  type ModelDocument,
  type OrgKey,
  type ProcessKey,
} from "@c4visual/model";
import { documentAddress } from "../documents/link-document";

/** Who answers for the document: a department, or IT for one about systems. */
export type Place = OrgKey | "catalog";

/** A place the document belongs to; empty until chosen. `step`: empty for the whole process. */
export interface TargetValue {
  readonly target: DocumentTarget["target"] | "";
  readonly step: string;
}

export interface DocumentValue {
  readonly name: string;
  readonly place: Place | "";
  readonly kind: DocumentKind;
  readonly targets: readonly TargetValue[];
  /** The address of a text that stays in another system; `undefined` for one that is written here. */
  readonly url?: string;
}

export function valueOfDocument(document: ModelDocument): DocumentValue {
  return {
    name: document.name,
    place: document.department ?? "catalog",
    kind:
      document.documentKind ??
      (document.department === undefined ? "system_guide" : "work_instruction"),
    targets: document.describes.map(({ target, step = "" }) => ({ target, step })),
    ...(document.url === undefined ? {} : { url: document.url }),
  };
}

export const kindsOf = (place: Place | ""): readonly DocumentKind[] =>
  place === "catalog" ? CATALOG_DOCUMENT_KINDS : DEPARTMENT_DOCUMENT_KINDS;

/** What a new document starts with, from the place somebody came from. */
export function newValue(
  model: CompanyModel,
  start: {
    readonly process?: ProcessKey | undefined;
    readonly step?: string | undefined;
    readonly system?: DocumentTarget["target"] | undefined;
  },
  places: readonly Place[],
): DocumentValue {
  if (start.system !== undefined && places.includes("catalog"))
    return {
      name: "",
      place: "catalog",
      kind: "system_guide",
      targets: [{ target: start.system, step: "" }],
    };
  const process = start.process === undefined ? undefined : model.elements[start.process];
  if (process?.kind === "process" && places.includes(process.department))
    return {
      name: "",
      place: process.department,
      kind: "work_instruction",
      targets: [{ target: process.key, step: start.step ?? "" }],
    };
  const [only, second] = places;
  const place = second === undefined && only !== undefined ? only : "";
  return {
    name: "",
    place,
    kind: place === "catalog" ? "system_guide" : "work_instruction",
    targets: [{ target: "", step: "" }],
  };
}

const describesOf = (targets: readonly TargetValue[]): DocumentTarget[] =>
  targets.flatMap(({ target, step }) =>
    target === "" ? [] : [step === "" ? { target } : { target, step }],
  );

export const sameValue = (a: DocumentValue, b: DocumentValue): boolean =>
  JSON.stringify(comparable(a)) === JSON.stringify(comparable(b));

const comparable = ({ name, place, kind, targets, url }: DocumentValue) => [
  name.trim(),
  place,
  kind,
  describesOf(targets).map(({ target, step }) => [target, step]),
  url?.trim(),
];

/** What is still missing before the document can be saved. */
export type Missing = "name" | "place" | "url" | "text";

export function missingIn(value: DocumentValue, hasText: boolean): Missing | undefined {
  if (value.name.trim() === "") return "name";
  if (value.place === "") return "place";
  if (value.url !== undefined) return documentAddress(value.url) === undefined ? "url" : undefined;
  return hasText ? undefined : "text";
}

const sameTarget = (a: DocumentTarget) => (b: DocumentTarget) =>
  a.target === b.target && a.step === b.step;

/** The details that are one value, not a list. */
export const DETAIL_FIELDS = ["name", "kind", "url"] as const;
export type DetailField = (typeof DETAIL_FIELDS)[number];
/** The details somebody has typed or chosen something in, whatever they say now. */
export type TouchedDetails = ReadonlySet<DetailField>;

export const changedDetails = (a: DocumentValue, b: DocumentValue): DetailField[] =>
  DETAIL_FIELDS.filter((field) => a[field]?.trim() !== b[field]?.trim());

/** Of what the person has changed, what is not there yet. */
function toSend(
  seed: DocumentValue,
  value: DocumentValue,
  now: DocumentValue,
  touched: TouchedDetails,
) {
  const missing = new Set(changedDetails(now, value));
  const mine = new Set([...changedDetails(seed, value), ...touched]);
  return (field: DetailField) => mine.has(field) && missing.has(field);
}

/** The details that both have changed, to something else: the ones the save replaces. */
export function replacedDetails(
  seed: DocumentValue,
  value: DocumentValue,
  now: DocumentValue,
  touched: TouchedDetails,
): DetailField[] {
  return changedDetails(seed, now).filter(toSend(seed, value, now, touched));
}

/**
 * The operations that bring what was changed from `seed` to `value` onto the document as it is `now`; none for a change
 * of its text alone. A place somebody else added meanwhile stays, one they took away does not come back, and theirs keep their order.
 */
export function changeOperations(
  document: DocumentKey,
  seed: DocumentValue,
  value: DocumentValue,
  now: DocumentValue = seed,
  touched: TouchedDetails = new Set(),
): EditOperation[] {
  const [before, after] = [describesOf(seed.targets), describesOf(value.targets)];
  const there = describesOf(now.targets);
  const isIn = (all: readonly DocumentTarget[]) => (target: DocumentTarget) =>
    all.some(sameTarget(target));
  const same = (a: readonly DocumentTarget[], b: readonly DocumentTarget[]) =>
    JSON.stringify(a) === JSON.stringify(b);
  const describes = same(before, there)
    ? after
    : [
        ...there.filter((target) => !isIn(before)(target) || isIn(after)(target)),
        ...after.filter((target) => !isIn(before)(target) && !isIn(there)(target)),
      ];
  const isSent = toSend(seed, value, now, touched);
  const address = value.url === undefined ? undefined : documentAddress(value.url);
  return [
    ...(!isSent("name")
      ? []
      : [{ op: "renameDocument", document, name: value.name.trim() } as const]),
    ...(!isSent("kind") ? [] : [{ op: "setDocumentField", document, kind: value.kind } as const]),
    ...(address === undefined || !isSent("url") || address === now.url
      ? []
      : [{ op: "setDocumentField", document, url: address } as const]),
    ...(same(before, after) || same(describes, there)
      ? []
      : [{ op: "setDocumentField", document, describes } as const]),
  ];
}

export function addOperation(
  value: DocumentValue,
  { id, file }: { readonly id: string; readonly file: string },
): EditOperation | undefined {
  if (value.place === "" || value.name.trim() === "") return undefined;
  const describes = describesOf(value.targets);
  return {
    op: "addDocument",
    ...(value.place === "catalog" ? {} : { department: value.place }),
    name: value.name.trim(),
    id,
    kind: value.kind,
    file,
    ...(describes.length === 0 ? {} : { describes }),
  };
}

/** A chosen place after the department was changed: its processes are not the other's. */
export function withPlace(value: DocumentValue, place: Place | ""): DocumentValue {
  if (place === value.place) return value;
  const kinds = kindsOf(place);
  return {
    ...value,
    place,
    kind: kinds.includes(value.kind) ? value.kind : (kinds[0] as DocumentKind),
    targets: [{ target: "", step: "" }],
  };
}

/**
 * What a test case still lacks of what makes it one: a table that names expected results (`table`), or a row in it that
 * is filled in (`rows`; ADR-0049 §5). A hint for the author, never a reason not to save.
 */
export function lacksExpectedResults(tree: readonly Block[]): "table" | "rows" | undefined {
  const says = (value: unknown): string => JSON.stringify(value);
  const tablesIn = (blocks: readonly Block[]): Extract<Block, { kind: "table" }>[] =>
    blocks.flatMap((block) => {
      if (block.kind === "quote") return tablesIn(block.blocks);
      if (block.kind === "list") return block.items.flatMap((item) => tablesIn(item.blocks));
      return block.kind === "table" &&
        block.head.length > 1 &&
        /erwartet|expected/i.test(says(block.head))
        ? [block]
        : [];
    });
  const tables = tablesIn(tree);
  if (tables.length === 0) return "table";
  return tables.some(({ rows }) => rows.some((row) => row.some((cell) => cell.length > 0)))
    ? undefined
    : "rows";
}
