/**
 * The table of a Word import (#564), pure: what each file becomes, what of it is still missing, which document it would
 * replace, what setting several rows at once does, and the request a row becomes.
 */
import type {
  ProposedDocument,
  WordImportRow as SavedRow,
  WordImportFileText,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  type DocumentKind,
  describedTarget,
  elementsOfKind,
  isArchivedProcess,
  type LandscapeKey,
  type ModelDocument,
  type OrgKey,
  type ProcessKey,
} from "@c4visual/model";
import { nameOf, qualifiedName } from "../views/names";
import type { WordImportProblem } from "./errors";

/** Where a file belongs, as the row's fields hold it; empty: not chosen. */
export interface RowValue {
  readonly name: string;
  readonly kind: DocumentKind;
  readonly department: OrgKey | "";
  readonly process: ProcessKey | "";
  /** Empty: the whole process. */
  readonly step: string;
  /** Of a guide to a system; empty: all systems. */
  readonly system: LandscapeKey | "";
}

export interface ImportRow {
  /** Of this page only: two files may have the same name. */
  readonly key: string;
  readonly fileName: string;
  /** `failed`: it cannot be read, `problem` says why. */
  readonly state: "waiting" | "reading" | "failed" | "ready";
  /** What was read of it. */
  readonly file?: WordImportFileText;
  /** Why it was not read, or why its proposal was not made. */
  readonly problem?: WordImportProblem;
  readonly value: RowValue;
  /**
   * The person's answer about a document of the same name that is there already; none, or one about another document:
   * what `replacements` suggests.
   */
  readonly answer?: { readonly document: DocumentKey; readonly replace: boolean };
}

/** What a name must not hold (`Name` of the contract): a tab that was pasted, half a character. */
const NOT_IN_NAMES = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu;

/** The name of the document a file becomes: the file's own without its ending. */
export function documentName(fileName: string): string {
  // A Mac writes „ä“ as two characters.
  const name = fileName
    .normalize("NFC")
    .replace(/\.docx?$/i, "")
    .replaceAll("_", " ")
    .replaceAll(NOT_IN_NAMES, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  return (name === "" ? fileName : name).slice(0, 200).replaceAll(NOT_IN_NAMES, " ").trim();
}

export function newRow(key: string, fileName: string, department: OrgKey | ""): ImportRow {
  return {
    key,
    fileName,
    state: "waiting",
    value: {
      name: documentName(fileName),
      kind: "work_instruction",
      department,
      process: "",
      step: "",
      system: "",
    },
  };
}

/** What changes with a change: a process and a step belong to a department, a system to a guide. */
export function changedValue(value: RowValue, change: Partial<RowValue>): RowValue {
  const merged = { ...value, ...change };
  const next = { ...merged, name: merged.name.replaceAll(NOT_IN_NAMES, " ") };
  if (next.kind === "system_guide") return { ...next, department: "", process: "", step: "" };
  if (next.department !== value.department && change.process === undefined) {
    return { ...next, process: "", step: "", system: "" };
  }
  if (next.process !== value.process && change.step === undefined) {
    return { ...next, step: "", system: "" };
  }
  return { ...next, system: "" };
}

/** What is chosen for several marked rows at once; `undefined`: it stays as it is in each. */
export interface BulkValue {
  readonly kind?: DocumentKind | undefined;
  /** A department without a process, or a process with its department. */
  readonly place?: { readonly department: OrgKey; readonly process: ProcessKey | "" } | undefined;
  /** Makes them guides to this system; empty: to all systems. */
  readonly system?: LandscapeKey | "" | undefined;
}

export function bulkValue(value: RowValue, { kind, place, system }: BulkValue): RowValue {
  if (system !== undefined) return changedValue(value, { kind: "system_guide", system });
  const placed =
    place === undefined
      ? value
      : changedValue(
          // A guide that gets a department is no guide any more.
          value.kind === "system_guide" ? { ...value, kind: "work_instruction" } : value,
          place,
        );
  return kind === undefined ? placed : changedValue(placed, { kind });
}

/** How the page names each file: one of several with the same name has its number behind it. */
export function shownNames(rows: readonly ImportRow[]): ReadonlyMap<string, string> {
  const names = rows.map(({ fileName }) => fileName);
  const seen = new Map<string, number>();
  return new Map(
    rows.map(({ key, fileName }) => {
      const number = (seen.get(fileName) ?? 0) + 1;
      seen.set(fileName, number);
      const alone = names.indexOf(fileName) === names.lastIndexOf(fileName);
      return [key, alone ? fileName : `${fileName} (${number})`];
    }),
  );
}

/** Whether something a proposal needs is missing in the row. */
export function isIncomplete({ value }: Pick<ImportRow, "value">): boolean {
  return value.name.trim() === "" || (value.kind !== "system_guide" && value.department === "");
}

export interface NamedOption<K extends string> {
  readonly key: K;
  readonly name: string;
}

export interface DepartmentOption extends NamedOption<OrgKey> {
  /** Those that are not archived, by name. */
  readonly processes: readonly NamedOption<ProcessKey>[];
}

/** The departments `may` allows, by name, also those without a process. */
export function departmentChoices(
  model: CompanyModel,
  may: (department: OrgKey) => boolean,
  locale: string,
): DepartmentOption[] {
  const { compare } = new Intl.Collator(locale);
  const processes = new Map<OrgKey, NamedOption<ProcessKey>[]>();
  for (const process of elementsOfKind(model, "process")) {
    if (isArchivedProcess(model, process)) continue;
    const list = processes.get(process.department) ?? [];
    list.push({ key: process.key, name: process.name });
    processes.set(process.department, list);
  }
  return elementsOfKind(model, "department")
    .filter(({ key }) => may(key))
    .map(({ key, name }) => ({
      key,
      name,
      processes: (processes.get(key) ?? []).sort((a, b) => compare(a.name, b.name)),
    }))
    .sort((a, b) => compare(a.name, b.name));
}

/** The systems and modules of the catalog, by name. */
export function systemChoices(model: CompanyModel, locale: string): NamedOption<LandscapeKey>[] {
  const { compare } = new Intl.Collator(locale);
  return elementsOfKind(model, "system", "module")
    .filter(({ provenance }) => provenance.local !== true)
    .map(({ key }) => ({ key, name: qualifiedName(model, key) }))
    .sort((a, b) => compare(a.name, b.name));
}

/** A document that is there under the row's name, and whether the row's file replaces its text. */
export interface Replacement {
  readonly document: ModelDocument;
  readonly replace: boolean;
}

/**
 * For each row whose name its department (or the catalog) has already: the document it could replace, each document
 * for one row only. Without the person's answer a file replaces it, unless both name another process.
 */
export function replacements(
  model: CompanyModel,
  rows: readonly ImportRow[],
): ReadonlyMap<string, Replacement> {
  const documents = elementsOfKind(model, "document");
  const used = new Set<string>();
  const found = new Map<string, Replacement>();
  for (const row of rows) {
    if (row.state === "failed" || isIncomplete(row)) continue;
    const { name, kind, department, process } = row.value;
    const owner = kind === "system_guide" ? undefined : department;
    const same = documents.filter(
      (document) =>
        document.department === owner && sameName(document.name, name) && !used.has(document.key),
    );
    const processes = (document: ModelDocument) =>
      document.describes.flatMap((target) =>
        describedTarget(model, document, target)?.kind === "process" ? [target.target] : [],
      );
    const fits = (document: ModelDocument) =>
      process === "" ||
      processes(document).length === 0 ||
      processes(document).some((key) => key === process);
    const document = same.find(fits) ?? same[0];
    if (document === undefined) continue;
    const { answer } = row;
    const replace = answer?.document === document.key ? answer.replace : fits(document);
    if (replace) used.add(document.key);
    found.set(row.key, { document, replace });
  }
  return found;
}

function sameName(a: string, b: string): boolean {
  const plain = (name: string) =>
    name.normalize("NFC").trim().replaceAll(/\s+/g, " ").toLowerCase();
  return plain(a) === plain(b);
}

/** The open proposals that hold the document the row is about: under its name, or the one it replaces. */
export function openProposalsOf(
  row: ImportRow,
  replacement: Replacement | undefined,
  proposed: readonly ProposedDocument[],
): number[] {
  if (isIncomplete(row)) return [];
  const { name, kind, department } = row.value;
  const prefix = kind === "system_guide" ? undefined : `document:${department.slice(4)}.`;
  const inPlace = (key: string) =>
    prefix === undefined ? !key.includes(".") : key.startsWith(prefix);
  const numbers = proposed
    .filter(
      (entry) =>
        entry.document === replacement?.document.key ||
        (entry.name !== undefined && inPlace(entry.document) && sameName(entry.name, name)),
    )
    .map(({ proposal }) => proposal);
  return [...new Set(numbers)];
}

/** What `saveWordImport` gets of a row that was read and misses nothing. */
export function savedRow(
  row: ImportRow,
  replacement: Replacement | undefined,
): SavedRow | undefined {
  if (row.file === undefined || isIncomplete(row)) return undefined;
  const file = row.file.id;
  if (replacement?.replace === true) return { file, replace: replacement.document.key };
  const { name, kind, department, process, step, system } = row.value;
  return {
    file,
    name: name.trim(),
    kind,
    ...(department === "" ? {} : { department }),
    ...(process === "" ? {} : { process }),
    ...(step === "" ? {} : { step }),
    ...(system === "" ? {} : { system }),
  };
}

/** The process a document is about, for the line that offers to replace it. */
export function placeOf(model: CompanyModel, document: ModelDocument): string | undefined {
  const target = document.describes[0]?.target;
  return target === undefined ? undefined : nameOf(model, target);
}
