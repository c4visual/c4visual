/**
 * „Betroffene Dokumente“ (#574) without React: the address, what is compared, the rows with their texts, the numbers on top
 * and the export. Which documents a change touches, why and how far each is comes from the server (`affectedDocuments`).
 */
import {
  type AffectedDocumentEntry,
  type AffectedDocumentState,
  type AffectedDocumentsResponse,
  type AffectedProcessEntry,
  OrgKeySchema,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  DOCUMENT_KINDS,
  type DocumentKey,
  type DocumentKind,
  type OrgKey,
  type StepSequences,
  sequenceOf,
  testCaseCoverage,
} from "@c4visual/model";
import { departmentsBelow } from "../process-journey/process-map-search";
import { type Comparison, comparisonOf } from "../scenarios/scenarios";
import { enumLabel, nameOf, type Translate } from "../views/text";
import { changeLines } from "./document-standing";

/** The search of `/r/$ref/instructions/changes`, beside the `compare` every page at a ref keeps. */
export interface AffectedDocumentsSearch {
  readonly department?: OrgKey | undefined;
  readonly kind?: DocumentKind | undefined;
}

export function parseAffectedDocumentsSearch(
  search: Record<string, unknown>,
): AffectedDocumentsSearch {
  return {
    department: OrgKeySchema.safeParse(search.department).data,
    kind: DOCUMENT_KINDS.find((kind) => kind === search.kind),
  };
}

/** What the list compares: as the comparison of the ref, and a proposal with the branch it is for, from where it began. */
export function affectedComparison(
  ref: string,
  compare: string | undefined,
  target: string | undefined,
): Comparison | undefined {
  return (
    comparisonOf(ref, compare) ??
    (target === undefined ? undefined : { base: target, mode: "fork" })
  );
}

/** A state as the list shows it: a process without a work instruction is „Fehlt“. */
export type RowState = AffectedDocumentState | "missing";

/** What is still to be done comes first. */
export const ROW_STATES = [
  "missing",
  "not-revised",
  "step-changed",
  "waiting",
  "taken-over",
  "elsewhere",
  "ready",
] as const satisfies readonly RowState[];

const STATE_KEYS = {
  missing: "missing",
  "not-revised": "notRevised",
  "step-changed": "stepChanged",
  waiting: "waiting",
  "taken-over": "takenOver",
  elsewhere: "elsewhere",
  ready: "ready",
} as const satisfies Record<RowState, string>;

export function stateText(
  t: Translate,
  row: Pick<AffectedRow, "state" | "department" | "document">,
): string {
  if (row.state === undefined) return "";
  if (row.document?.unsure === true) return t("documents.standing.unsure.mark");
  // A document of the catalog is about systems.
  const system = row.state === "step-changed" && row.department === undefined;
  return t(`documents.affected.state.${system ? "systemChanged" : STATE_KEYS[row.state]}`);
}

export const stateHelp = (t: Translate, state: RowState) =>
  t(`documents.affected.stateHelp.${STATE_KEYS[state]}`);

const MISSING_KEYS = {
  added: "missingAdded",
  changed: "missingChanged",
  uncovered: "missingUncovered",
} as const satisfies Record<AffectedProcessEntry["change"], string>;

/** One line of the table: a document, or a changed process without a work instruction. */
export interface AffectedRow {
  readonly key: string;
  readonly name: string;
  /** Absent for a missing instruction. */
  readonly document?: AffectedDocumentEntry;
  readonly process?: AffectedProcessEntry;
  readonly kind: DocumentKind | undefined;
  readonly department: OrgKey | undefined;
  /** As the newer version calls it, or the older one when the change removed it; empty for the catalog. */
  readonly departmentName: string;
  readonly places: readonly string[];
  readonly steps: readonly string[];
  readonly reasons: readonly string[];
  /** `undefined` for a document that was removed. */
  readonly state: RowState | undefined;
  /** What the document is called on the base, when that has another text by now. */
  readonly baseDocument?: DocumentKey;
}

/** The rows, what is to be done first, the removed documents last. `base`: the branch as the reasons name it. */
export function affectedRows(
  t: Translate,
  answer: AffectedDocumentsResponse,
  model: CompanyModel,
  base: string,
  compare: (a: string, b: string) => number,
): AffectedRow[] {
  const unique = (names: readonly (string | undefined)[]) =>
    [...new Set(names)].filter((name) => name !== undefined);
  const documents = answer.documents.map((document): AffectedRow => {
    const moved = document.reasons.find((reason) => reason.reason === "base-text");
    return {
      key: document.document,
      name: document.name,
      document,
      kind: document.documentKind,
      department: document.department,
      departmentName: document.departmentName ?? "",
      places: unique(document.places.map(({ name }) => name)),
      steps: unique(document.places.map(({ stepName }) => stepName)),
      reasons: document.reasons.flatMap((reason): string[] => {
        switch (reason.reason) {
          case "base-text":
            return [t("documents.affected.reason.baseText", { base })];
          case "no-text":
            return [t("documents.affected.reason.noText")];
          case "element":
            return [t("documents.affected.reason.element", { name: reason.name })];
          case "facts":
            return changeLines(t, model, reason.changes).map(
              ({ about, text }) => `${about} – ${text}`,
            );
          default:
            return [t(`documents.affected.reason.${reason.reason}`)];
        }
      }),
      state: document.state ?? undefined,
      ...(moved === undefined ? {} : { baseDocument: moved.document }),
    };
  });
  const missing = answer.processes
    .filter(({ instructionMissing }) => instructionMissing)
    .map(
      (process): AffectedRow => ({
        key: process.process,
        name: t("documents.affected.missing"),
        process,
        kind: "work_instruction",
        department: process.department,
        departmentName: nameOf(model, process.department),
        places: [process.name],
        steps: [],
        reasons: [t(`documents.affected.reason.${MISSING_KEYS[process.change]}`)],
        state: "missing",
      }),
    );
  const rank = ({ state }: AffectedRow) =>
    state === undefined ? ROW_STATES.length : ROW_STATES.indexOf(state);
  return [...missing, ...documents].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      compare(a.departmentName, b.departmentName) ||
      compare(a.places[0] ?? "", b.places[0] ?? "") ||
      compare(a.name, b.name),
  );
}

/** Whether a department passes the filter: itself or one below it, as on „Anleitungen“. */
export function departmentFilter(model: CompanyModel, department: OrgKey | undefined) {
  const among = department === undefined ? undefined : departmentsBelow(model, department);
  return (own: OrgKey | undefined) => among === undefined || (own !== undefined && among.has(own));
}

export function filterRows(
  rows: readonly AffectedRow[],
  model: CompanyModel,
  { department, kind }: AffectedDocumentsSearch,
): AffectedRow[] {
  const within = departmentFilter(model, department);
  return rows.filter((row) => within(row.department) && (kind === undefined || row.kind === kind));
}

/** „2 nicht überarbeitet · 1 fertig · 1 fehlt“: each state that occurs, and the removed ones. */
export function countText(t: Translate, rows: readonly AffectedRow[]): string {
  const states = [...ROW_STATES, undefined].flatMap((state) => {
    const count = rows.filter((row) => row.state === state).length;
    const key = state === undefined ? "removed" : STATE_KEYS[state];
    return count === 0 ? [] : [t(`documents.affected.count.${key}`, { count })];
  });
  return states.join(" · ");
}

export const AFFECTED_COLUMNS = [
  "document",
  "state",
  "reason",
  "place",
  "step",
  "department",
  "kind",
] as const;

/** The table as rows of text for Excel and CSV: the header, then every row shown with all its reasons. */
export function affectedCsvRows(t: Translate, rows: readonly AffectedRow[]): string[][] {
  return [
    AFFECTED_COLUMNS.map((column) => t(`documents.affected.column.${column}`)),
    ...rows.map((row) => [
      row.name,
      stateText(t, row),
      row.reasons.join("; "),
      row.places.join(", "),
      row.steps.join(", "),
      row.departmentName,
      row.kind === undefined ? "" : enumLabel(t, "documentKind", row.kind),
    ]),
  ];
}

/** „3 Testfälle, davon 1 fertig“. */
export function testCasesText(t: Translate, { testCases }: AffectedProcessEntry): string {
  const count = testCases.length;
  if (count === 0) return t("documents.affected.processes.testsNone");
  const ready = testCases.filter(({ state }) => state === "ready").length;
  return ready === count
    ? t("documents.affected.processes.testsReady", { count })
    : t("documents.affected.processes.testsPart", { count, ready });
}

/**
 * „3 Schritte ohne Testfall“, where the process has a test case but not every step has one (#578): „alle fertig“ would hide it.
 * `undefined` where there is nothing to say; a process without any test case says so already.
 */
export function untestedStepsText(
  t: Translate,
  { model, stepSequences }: { readonly model: CompanyModel; readonly stepSequences: StepSequences },
  { process, testCases }: Pick<AffectedProcessEntry, "process" | "testCases">,
): string | undefined {
  const element = Object.hasOwn(model.elements, process) ? model.elements[process] : undefined;
  if (testCases.length === 0 || element?.kind !== "process") return undefined;
  const sequence = sequenceOf({ stepSequences }, process);
  const count = testCaseCoverage(model, element, sequence === undefined ? {} : { sequence })
    .untested.length;
  return count === 0 ? undefined : t("documents.affected.processes.testsUncovered", { count });
}
