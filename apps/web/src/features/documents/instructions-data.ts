/**
 * The page „Anleitungen“ (#560) as data: which documents belong to which process, department and role. Mein Bereich
 * shows the same groups for its department. Pure functions of the compiled model.
 */
import type { DocumentStatesResponse } from "@c4visual/api-contract";
import {
  type CompanyModel,
  compareElementKeys,
  compareStrings,
  type DocumentKey,
  documentFacts,
  type ElementKey,
  elementsOfKind,
  isArchivedProcess,
  type ModelDocument,
  type OrgKey,
  type RoleKey,
  type StepSequences,
} from "@c4visual/model";
import { matchesPickerQuery } from "../../components/ui/dropdown-menu-search";
import { departmentsBelow } from "../process-journey/process-map-search";

/** What the page lists: work instructions, test cases, or the guides to systems. */
export const INSTRUCTION_LISTS = ["instructions", "tests", "systems"] as const;

export type InstructionList = (typeof INSTRUCTION_LISTS)[number];

/**
 * How a text stands, as the page filters it (#571): approved or taken over for its step as it is now, or `changed`, when
 * the step or system is another one since.
 */
export const INSTRUCTION_STATES = ["approved", "taken-over", "changed"] as const;

export type InstructionState = (typeof INSTRUCTION_STATES)[number];

/** The documents whose text stands as chosen; `undefined`: all, as long as nothing is chosen. */
export function documentsInState(
  states: Iterable<DocumentStatesResponse["documents"][number]> | undefined,
  state: InstructionState | undefined,
): ReadonlySet<string> | undefined {
  if (state === undefined) return undefined;
  return new Set(
    [...(states ?? [])]
      .filter((one) => (one.changed ? "changed" : one.state) === state)
      .map(({ document }) => document),
  );
}

/** A document in the group of one process or system. */
export interface GroupedDocument {
  readonly document: ModelDocument;
  /** The names of the steps it describes there; none when it is about the whole process or system. */
  readonly steps: readonly string[];
}

export interface InstructionGroup {
  /** The process or system; `undefined` for the documents of none. */
  readonly key: ElementKey | undefined;
  readonly name: string | undefined;
  /** The process's department. */
  readonly department?: OrgKey;
  readonly archived: boolean;
  readonly documents: readonly GroupedDocument[];
}

export interface InstructionFilter {
  /** `department`: the instructions and test cases of exactly one department together. */
  readonly list: InstructionList | "department";
  /** With the departments below it. */
  readonly department?: OrgKey | undefined;
  /** Only documents of a process or step this role performs. */
  readonly role?: RoleKey | undefined;
  readonly query?: string | undefined;
  /** Only these ({@link documentsInState}). */
  readonly among?: ReadonlySet<string> | undefined;
}

type Workspace = { readonly model: CompanyModel; readonly stepSequences: StepSequences };

/** Which list a document stands on; one whose kind is missing or wrong is not lost: it is an instruction. */
function listOf(document: ModelDocument): InstructionList {
  if (document.department === undefined) return "systems";
  return document.documentKind === "test_case" ? "tests" : "instructions";
}

/** A document with what the filters ask of it. */
interface Entry {
  readonly document: ModelDocument;
  readonly list: InstructionList;
  readonly roles: ReadonlySet<string>;
  readonly targets: readonly {
    readonly key: ElementKey;
    readonly name: string;
    readonly steps: readonly string[];
  }[];
}

function entriesOf(workspace: Workspace): Entry[] {
  return elementsOfKind(workspace.model, "document").map((document) =>
    entryOf(workspace, document),
  );
}

function entryOf({ model, stepSequences }: Workspace, document: ModelDocument): Entry {
  const roles = new Set<string>();
  const targets = new Map<ElementKey, { key: ElementKey; name: string; steps: string[] }>();
  for (const { target, step, parts } of documentFacts(model, stepSequences, document)) {
    const element = model.elements[target];
    if (element === undefined) continue;
    const entry = targets.get(element.key) ?? { key: element.key, name: element.name, steps: [] };
    targets.set(element.key, entry);
    for (const part of parts) {
      for (const { fact, key, name } of part.facts) {
        if (fact === "performer" && key !== undefined) roles.add(key);
        if (fact === "name" && step !== undefined && name !== undefined) entry.steps.push(name);
      }
    }
  }
  return { document, list: listOf(document), roles, targets: [...targets.values()] };
}

/** The processes with their steps, or the systems, a document is about. */
export function documentPlaces(
  workspace: Workspace,
  document: ModelDocument,
): readonly { readonly name: string; readonly steps: readonly string[] }[] {
  return entryOf(workspace, document).targets;
}

/**
 * The documents whose texts are searched while a department or a role is chosen: theirs from every list, and the
 * guides to systems, which belong to nobody and hold the error messages everybody looks for. `undefined`: all.
 */
export function searchedDocuments(
  workspace: Workspace,
  { department, role }: Pick<InstructionFilter, "department" | "role">,
): DocumentKey[] | undefined {
  if (department === undefined && role === undefined) return undefined;
  const departments =
    department === undefined ? undefined : departmentsBelow(workspace.model, department);
  return entriesOf(workspace)
    .filter(
      ({ document, list, roles }) =>
        list === "systems" ||
        ((departments?.has(document.department as OrgKey) ?? true) &&
          (role === undefined || roles.has(role))),
    )
    .map(({ document }) => document.key as DocumentKey);
}

/** The groups of the page: each process or system with its documents by name, those of none last. */
export function instructionGroups(
  workspace: Workspace,
  filter: InstructionFilter,
  locale: string,
): InstructionGroup[] {
  const { model } = workspace;
  const { compare } = new Intl.Collator(locale, { numeric: true });
  const departments =
    filter.department === undefined
      ? undefined
      : filter.list === "department"
        ? new Set([filter.department])
        : departmentsBelow(model, filter.department);
  const query = filter.query?.trim() ?? "";
  const groups = new Map<ElementKey | undefined, GroupedDocument[]>();
  for (const { document, list, roles, targets } of entriesOf(workspace)) {
    if (filter.list === "department" ? list === "systems" : list !== filter.list) continue;
    if (filter.among?.has(document.key) === false) continue;
    if (list !== "systems") {
      if (departments !== undefined && !departments.has(document.department as OrgKey)) continue;
      if (filter.role !== undefined && !roles.has(filter.role)) continue;
    }
    const places = targets.length === 0 ? [undefined] : targets;
    for (const place of places) {
      const steps = place?.steps ?? [];
      const names = [document.name, ...(place === undefined ? [] : [place.name]), ...steps];
      if (query !== "" && !matchesPickerQuery(names, query)) continue;
      const documents = groups.get(place?.key) ?? [];
      documents.push({ document, steps });
      groups.set(place?.key, documents);
    }
  }
  return [...groups]
    .map(([key, documents]): InstructionGroup => {
      const element = key === undefined ? undefined : model.elements[key];
      const process = element?.kind === "process" ? element : undefined;
      return {
        key,
        name: element?.name,
        ...(process === undefined ? {} : { department: process.department }),
        archived: process !== undefined && isArchivedProcess(model, process),
        documents: documents.toSorted((a, b) => compare(a.document.name, b.document.name)),
      };
    })
    .toSorted(
      (a, b) =>
        Number(a.key === undefined) - Number(b.key === undefined) ||
        Number(a.archived) - Number(b.archived) ||
        compare(a.name ?? "", b.name ?? "") ||
        compareStrings(a.key ?? "", b.key ?? ""),
    );
}

/** How many documents each list has, whatever is chosen: a list without any is not offered. */
export function instructionCounts(model: CompanyModel): Readonly<Record<InstructionList, number>> {
  const counts = { instructions: 0, tests: 0, systems: 0 };
  for (const document of elementsOfKind(model, "document")) counts[listOf(document)]++;
  return counts;
}

/** The departments and roles worth choosing: those with a document on the list, a role within the department. */
export function instructionChoices(
  workspace: Workspace,
  { list, department }: Pick<InstructionFilter, "list" | "department">,
): { readonly departments: readonly OrgKey[]; readonly roles: readonly RoleKey[] } {
  const { model } = workspace;
  const within = department === undefined ? undefined : departmentsBelow(model, department);
  const owners = new Set<OrgKey>();
  const roles = new Set<RoleKey>();
  for (const { document, list: own, roles: performers } of entriesOf(workspace)) {
    if (own !== list || document.department === undefined) continue;
    owners.add(document.department);
    if (within !== undefined && !within.has(document.department)) continue;
    for (const key of performers) {
      if (model.elements[key as ElementKey]?.kind === "role") roles.add(key as RoleKey);
    }
  }
  return {
    departments: elementsOfKind(model, "department")
      .map(({ key }) => key)
      .filter((key) => [...departmentsBelow(model, key)].some((below) => owners.has(below))),
    roles: [...roles].sort(compareElementKeys),
  };
}
