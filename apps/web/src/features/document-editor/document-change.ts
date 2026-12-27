/**
 * What the writing page (#568) holds beside the text, and what of it is sent: the name, the kind, what the document
 * belongs to. Pure. The form compares with what it was filled from (`seed`), never with a newer model, so a field nobody
 * touched is never turned back.
 */
import {
  CATALOG_DOCUMENT_KINDS,
  type CompanyModel,
  DEPARTMENT_DOCUMENT_KINDS,
  type DocumentKey,
  type DocumentKind,
  type DocumentTarget,
  documentFolder,
  type EditOperation,
  elementsOfKind,
  isElementKey,
  isPortablePathSegment,
  type ModelDocument,
  type OrgKey,
  type ProcessKey,
  suggestId,
} from "@c4visual/model";
import { documentAddress } from "../documents/link-document";
import type { Block } from "../documents/markdown-tree";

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

function documentKey(department: OrgKey | undefined, id: string): DocumentKey {
  return department === undefined
    ? `document:${id}`
    : `document:${department.slice("org:".length)}.${id}`;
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

/**
 * The operations that bring what was changed from `seed` to `value` onto the document as it is `now`; none for a change
 * of its text alone. A place somebody else added meanwhile stays, and one they took away does not come back.
 */
export function changeOperations(
  document: DocumentKey,
  seed: DocumentValue,
  value: DocumentValue,
  now: DocumentValue = seed,
): EditOperation[] {
  const [before, after] = [describesOf(seed.targets), describesOf(value.targets)];
  const there = describesOf(now.targets);
  const others = there.filter((target) => !before.some(sameTarget(target)));
  const gone = before.filter((target) => !there.some(sameTarget(target)));
  const describes = [
    ...after.filter((target) => !gone.some(sameTarget(target))),
    ...others.filter((target) => !after.some(sameTarget(target))),
  ];
  const address = value.url === undefined ? undefined : documentAddress(value.url);
  return [
    ...(value.name.trim() === seed.name.trim()
      ? []
      : [{ op: "renameDocument", document, name: value.name.trim() } as const]),
    ...(value.kind === seed.kind
      ? []
      : [{ op: "setDocumentField", document, kind: value.kind } as const]),
    ...(address === undefined || address === seed.url
      ? []
      : [{ op: "setDocumentField", document, url: address } as const]),
    ...(JSON.stringify(before) === JSON.stringify(after)
      ? []
      : [{ op: "setDocumentField", document, describes } as const]),
  ];
}

/** The folder of a kind of document in its department's folder or `catalog/`, as the Word import names it. */
const FOLDERS: Readonly<Record<string, Readonly<Record<DocumentKind, string>>>> = {
  de: { work_instruction: "anleitungen", test_case: "testfaelle", system_guide: "anleitungen" },
  en: { work_instruction: "instructions", test_case: "test-cases", system_guide: "guides" },
};

/** Where a new document goes: an id and a file that nothing has yet, both with the same number. */
export function newDocumentPlace(
  value: DocumentValue,
  model: CompanyModel,
  /** Every file of the version, also a text no document names: it must not be overwritten. */
  paths: readonly string[],
  locale: string,
): { readonly id: string; readonly key: DocumentKey; readonly file: string } | undefined {
  if (value.place === "") return undefined;
  const department = value.place === "catalog" ? undefined : value.place;
  const documents = elementsOfKind(model, "document");
  const keys = new Set(documents.map(({ key }) => key));
  const files = new Set(
    [...paths, ...documents.flatMap(({ file }) => file ?? [])].map((path) => path.toLowerCase()),
  );
  const wanted = `${documentFolder(department === undefined ? {} : { department })}${
    (FOLDERS[locale] ?? FOLDERS.de)?.[value.kind]
  }/`;
  // As the workspace writes it already: Windows has no second folder in other letter case.
  const known = paths.find((path) => path.toLowerCase().startsWith(wanted.toLowerCase()));
  const folder = known === undefined ? wanted : known.slice(0, wanted.length);
  const fileOf = (id: string) => `${id.toLowerCase().replaceAll("_", "-")}.md`;
  const id = suggestId(
    value.name,
    (candidate) =>
      keys.has(documentKey(department, candidate)) ||
      files.has(`${folder}${fileOf(candidate)}`.toLowerCase()) ||
      !isPortablePathSegment(fileOf(candidate)),
    "document",
  );
  return { id, key: documentKey(department, id), file: `${folder}${fileOf(id)}` };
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
 * Whether a test case still lacks what makes it one: a table that names expected results and has a row filled in
 * (ADR-0049 §5). A hint for the author, never a reason not to save.
 */
export function lacksExpectedResults(tree: readonly Block[]): boolean {
  const says = (value: unknown): string => JSON.stringify(value);
  const inside = (blocks: readonly Block[]): boolean =>
    blocks.some((block) => {
      if (block.kind === "quote") return inside(block.blocks);
      if (block.kind === "list") return block.items.some((item) => inside(item.blocks));
      return (
        block.kind === "table" &&
        block.head.length > 1 &&
        /erwartet|expected/i.test(says(block.head)) &&
        block.rows.some((row) => row.some((cell) => cell.length > 0))
      );
    });
  return !inside(tree);
}

/** What an address may name as the system a guide is about: only the catalog's, never a `local` one. */
export function catalogTarget(
  model: CompanyModel,
  key: string,
): DocumentTarget["target"] | undefined {
  if (!isElementKey(key, "element") && !isElementKey(key, "interface")) return undefined;
  const element = model.elements[key];
  if (element?.kind !== "system" && element?.kind !== "module" && element?.kind !== "interface")
    return undefined;
  return element.provenance.local === true ? undefined : (key as DocumentTarget["target"]);
}
