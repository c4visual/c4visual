/**
 * „Vorhandenes Dokument verknüpfen“ (#562), pure: the processes and steps the short form offers, what of the address
 * is accepted, and the one operation it sends.
 */
import {
  type AddDocument,
  type CompanyModel,
  type DEPARTMENT_DOCUMENT_KINDS,
  elementsOfKind,
  isArchivedProcess,
  type OrgKey,
  type Process,
  type ProcessKey,
  type StepSequences,
} from "@c4visual/model";
import { nameOf } from "../views/names";

export type LinkedKind = (typeof DEPARTMENT_DOCUMENT_KINDS)[number];

/** What the form holds; `process` and `step` are empty until chosen (`step`: the whole process). */
export interface LinkDocumentValue {
  readonly name: string;
  readonly kind: LinkedKind;
  readonly process: ProcessKey | "";
  readonly step: string;
  readonly url: string;
}

export interface NamedStep {
  readonly id: string;
  readonly name: string;
}

/** One department's processes, both by name. */
export interface ProcessChoice {
  readonly department: OrgKey;
  readonly name: string;
  readonly processes: readonly Process[];
}

/** Whether the form offers `process`, or any at all: the same ones as {@link processChoices}, without the list. */
export function offersProcess(
  model: CompanyModel,
  may: (department: OrgKey) => boolean,
  process: ProcessKey | undefined,
): boolean {
  return elementsOfKind(model, "process").some(
    (one) =>
      (process === undefined || one.key === process) &&
      !isArchivedProcess(model, one) &&
      may(one.department),
  );
}

/** The processes that are not archived, of the departments `may` allows. */
export function processChoices(
  model: CompanyModel,
  may: (department: OrgKey) => boolean,
  locale: string,
): ProcessChoice[] {
  const { compare } = new Intl.Collator(locale);
  const byDepartment = new Map<OrgKey, Process[]>();
  for (const process of elementsOfKind(model, "process")) {
    if (isArchivedProcess(model, process) || !may(process.department)) continue;
    byDepartment.set(process.department, [
      ...(byDepartment.get(process.department) ?? []),
      process,
    ]);
  }
  return [...byDepartment]
    .map(([department, processes]) => ({
      department,
      name: nameOf(model, department),
      processes: processes.sort((a, b) => compare(a.name, b.name)),
    }))
    .sort((a, b) => compare(a.name, b.name));
}

/** The steps of a process, declared and only drawn (ADR-0049 §2), in the order of its flow. */
export function stepChoices(process: Process, sequences: StepSequences): NamedStep[] {
  const sequence = sequences[process.key];
  const drawn = Object.entries(sequence?.tasks ?? {}).map(([id, name]) => ({ id, name }));
  const order = new Map((sequence?.order ?? []).map((id, index) => [id, index]));
  const place = ({ id }: NamedStep) => order.get(id) ?? order.size;
  return [...process.steps.map(({ id, name }) => ({ id, name: name ?? "" })), ...drawn]
    .map(({ id, name }) => ({ id, name: name === "" ? id : name }))
    .sort((a, b) => place(a) - place(b));
}

/**
 * The address as it is stored, or `undefined` for one a browser would not open as a page. A space, as in the name of a
 * file, becomes `%20`, as a browser writes it.
 */
export function documentAddress(text: string): string | undefined {
  const value = text.trim().replaceAll(" ", "%20");
  if (!/^https?:\/\//i.test(value) || /\s/.test(value)) return undefined;
  return URL.canParse(value) ? value : undefined;
}

/** The operation, or `undefined` while something is missing. */
export function linkDocumentOperation(
  model: CompanyModel,
  { name, kind, process, step, url }: LinkDocumentValue,
): AddDocument | undefined {
  const address = documentAddress(url);
  const element = process === "" ? undefined : model.elements[process];
  if (name.trim() === "" || address === undefined || element?.kind !== "process") return undefined;
  return {
    op: "addDocument",
    department: element.department,
    name: name.trim(),
    kind,
    url: address,
    describes: [step === "" ? { target: element.key } : { target: element.key, step }],
  };
}
