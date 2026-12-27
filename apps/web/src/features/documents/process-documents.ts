/**
 * The documents beside a process's diagram (#561) as data: those of the process, then those of its steps as the process
 * runs. A step that calls another process (ADR-0048) also has that process's documents. Pure functions of the compiled
 * model.
 */
import {
  type CompanyModel,
  type DescribingDocument,
  type Diagnostic,
  type DocumentKey,
  documentsByElement,
  type ElementKey,
  type ModelDocument,
  type Process,
  type ProcessKey,
  type StepSequences,
} from "@c4visual/model";

/** A document as one place of the process shows it. */
export interface ListedDocument {
  readonly document: ModelDocument;
  /** The process the step calls, when the document is that one's. */
  readonly from?: Process;
}

/** The documents of the whole process (`step` absent) or of one step. */
export interface DocumentGroup {
  readonly step?: StepOfGroup;
  readonly documents: readonly ListedDocument[];
}

export interface StepOfGroup {
  readonly id: string;
  readonly name: string;
  /** The page can show it: not a step that is gone (C4V-DOC-004) or missing in the drawing (C4V-PR-002). */
  readonly shown: boolean;
  /** Neither declared nor drawn: only its id is known, which is for Experts. */
  readonly gone: boolean;
}

export interface ProcessDocuments {
  /** The process first, then its steps in order; only places that have a document. */
  readonly groups: readonly DocumentGroup[];
  /** How many documents that are, each counted once. */
  readonly count: number;
  /** How many documents each step has, by its id. */
  readonly perStep: ReadonlyMap<string, number>;
  /** The process is on a value stream and has no work instruction (C4V-DOC-006). */
  readonly missing: boolean;
}

interface Workspace {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly stepSequences: StepSequences;
}

const MISSING = "C4V-DOC-006";

export function processDocuments(
  { model, diagnostics, stepSequences }: Workspace,
  process: Process,
): ProcessDocuments {
  const described = documentsByElement(model);
  const own = described[process.key] ?? [];
  const sequence = sequenceOf(stepSequences, process.key);
  const declared = new Map(process.steps.toReversed().map((step) => [step.id, step]));
  const drawn = new Map(Object.entries(sequence?.tasks ?? {}));
  const order = stepIds(process, stepSequences);
  const ids = new Set([...order, ...own.flatMap(({ step }) => (step === undefined ? [] : [step]))]);

  const groups: DocumentGroup[] = [];
  const whole = listed(
    model,
    own.filter(({ step }) => step === undefined),
  );
  if (whole.length > 0) groups.push({ documents: whole });
  for (const id of ids) {
    const step = declared.get(id);
    const called = step?.calls === undefined ? undefined : processAt(model, step.calls);
    const documents = new Map(
      listed(
        model,
        own.filter((entry) => entry.step === id),
      ).map((entry) => [entry.document.key, entry]),
    );
    if (called !== undefined && called.key !== process.key) {
      const place = new Map(stepIds(called, stepSequences).map((step, index) => [step, index]));
      const at = ({ step }: DescribingDocument) =>
        step === undefined ? -1 : (place.get(step) ?? place.size);
      for (const entry of listed(
        model,
        (described[called.key] ?? []).toSorted((a, b) => at(a) - at(b)),
      )) {
        if (!documents.has(entry.document.key))
          documents.set(entry.document.key, { ...entry, from: called });
      }
    }
    if (documents.size === 0) continue;
    const isDrawn = sequence === undefined || sequence.order.includes(id);
    groups.push({
      step: {
        id,
        name: step?.name?.trim() || drawn.get(id)?.trim() || id,
        shown: isDrawn && (step !== undefined || drawn.has(id)),
        gone: step === undefined && !drawn.has(id),
      },
      documents: [...documents.values()],
    });
  }
  return {
    groups,
    count: new Set(groups.flatMap((group) => group.documents.map(({ document }) => document.key)))
      .size,
    perStep: new Map(
      groups.flatMap(({ step, documents }) =>
        step === undefined ? [] : [[step.id, documents.length] as const],
      ),
    ),
    missing: diagnostics.some(({ code, target }) => code === MISSING && target === process.key),
  };
}

function sequenceOf(sequences: StepSequences, key: ProcessKey) {
  return Object.hasOwn(sequences, key) ? sequences[key] : undefined;
}

/** The ids of a process's steps as it runs, those missing in the drawing last. */
function stepIds(process: Process, sequences: StepSequences): string[] {
  const order = sequenceOf(sequences, process.key)?.order ?? [];
  return [...new Set([...order, ...process.steps.map(({ id }) => id)])];
}

function processAt(model: CompanyModel, key: ElementKey): Process | undefined {
  const element = Object.hasOwn(model.elements, key) ? model.elements[key] : undefined;
  return element?.kind === "process" ? element : undefined;
}

/** The documents of the entries, each once, in the entries' order. */
function listed(model: CompanyModel, entries: readonly DescribingDocument[]): ListedDocument[] {
  const keys = new Set<DocumentKey>(entries.map(({ document }) => document));
  return [...keys].flatMap((key) => {
    const document = model.elements[key];
    return document?.kind === "document" ? [{ document }] : [];
  });
}
