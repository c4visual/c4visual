import { compareElementKeys, compareStrings, type ElementKey } from "../keys";
import type { CompanyModel } from "../model";
import { portfolioValue } from "../portfolio";
import type { ModelDocument } from "../types/document";
import type { Process, ProcessStep } from "../types/process";
import { describedTarget } from "./documents";
import { type StepSequence, type StepSequences, stepPerformer } from "./journey";

// What a document's text rests on (ADR-0049 §7): the facts of the step, the process or the system it
// describes. They are stored with each approval, so a later release can say what has changed since.

/**
 * The kinds of facts. Of a step: its `name`, who performs it (`performer`, its own or its lane's), the
 * `system` or module it runs on, the data it `reads` and `writes`, the interfaces it goes `via`, whether it
 * is done `manual`ly, and the process it `calls`. Of a system, a module or an interface: its `name` and
 * its `lifecycle`.
 *
 * **Before you add a kind:** the facts stored so far do not know it and must not be compared for it (ADR-0049, update 2026-12-27, „approved
 * for this state of the step“), or every approved text reads „Schritt seit der Freigabe geändert“ after the upgrade. The rows of
 * `document_facts`, `document_confirmations` and what is compared with them carry no version yet: the same change gives them one, with
 * these nine kinds for all rows there are.
 */
export const DOCUMENT_FACT_KINDS = [
  "name",
  "performer",
  "system",
  "reads",
  "writes",
  "via",
  "manual",
  "calls",
  "lifecycle",
] as const;

export type DocumentFactKind = (typeof DOCUMENT_FACT_KINDS)[number];

/** One fact, with what it needs to be told in words later, when the element may be gone. */
export interface DocumentFact {
  readonly fact: DocumentFactKind;
  /** The element it names; absent for `name`, `manual` and `lifecycle`. */
  readonly key?: ElementKey;
  /** That element's name, or the value of a `name` or a `lifecycle`; absent for `manual`. */
  readonly name?: string;
}

/** The facts of one step, or of the element itself (`step` absent). */
export interface DocumentFactPart {
  readonly step?: string;
  /** In the order of {@link DOCUMENT_FACT_KINDS}, then by key. */
  readonly facts: readonly DocumentFact[];
}

/** What one `describes` line of a document rests on. */
export interface DocumentTargetFacts {
  readonly target: ElementKey;
  /** The step the line names; absent for a whole process, a system, a module or an interface. */
  readonly step?: string;
  /**
   * One part for a step, a system, a module or an interface; for a whole process one for each of its
   * steps, by their id. None for a step the process does not have (C4V-DOC-004).
   */
  readonly parts: readonly DocumentFactPart[];
}

/**
 * The facts `document` rests on, one entry for each `describes` line that relates to an element
 * (`describedTarget`), in the written order; none without one. `sequences` gives the lanes and the tasks that are
 * only drawn. The order of the steps, the drawing and the layout are no facts.
 */
export function documentFacts(
  model: CompanyModel,
  sequences: StepSequences,
  document: Pick<ModelDocument, "department" | "describes">,
): DocumentTargetFacts[] {
  return document.describes.flatMap((target): DocumentTargetFacts[] => {
    const element = describedTarget(model, document, target);
    if (element === undefined) return [];
    if (element.kind !== "process") {
      const lifecycle = portfolioValue(model, element, "lifecycle") ?? element.properties.lifecycle;
      const facts: DocumentFact[] = [
        { fact: "name", name: element.name },
        ...(lifecycle === undefined ? [] : [{ fact: "lifecycle", name: lifecycle } as const]),
      ];
      return [{ target: element.key, parts: [{ facts }] }];
    }
    const parts = stepParts(model, element, sequenceOf(sequences, element));
    const { step } = target;
    return step === undefined
      ? [{ target: element.key, parts }]
      : [{ target: element.key, step, parts: parts.filter((part) => part.step === step) }];
  });
}

/**
 * What a step of a process is called, declared or only drawn: its own name, else the drawing's, else its id.
 * `undefined` for one the process does not have.
 */
export function stepNameOf(
  model: CompanyModel,
  sequences: StepSequences,
  process: Process,
  step: string,
): string | undefined {
  const part = stepParts(model, process, sequenceOf(sequences, process)).find(
    (one) => one.step === step,
  );
  return part && ownName(part);
}

/** The roles that perform a step `document` describes, or one of the steps of a process it describes as a whole. */
export function documentPerformers(
  model: CompanyModel,
  sequences: StepSequences,
  document: Pick<ModelDocument, "department" | "describes">,
): ReadonlySet<ElementKey> {
  const facts = documentFacts(model, sequences, document).flatMap(({ parts }) =>
    parts.flatMap((part) => part.facts),
  );
  return new Set(
    facts.flatMap(({ fact, key }) => (fact === "performer" && key !== undefined ? [key] : [])),
  );
}

const sequenceOf = (sequences: StepSequences, { key }: Process): StepSequence | undefined =>
  Object.hasOwn(sequences, key) ? sequences[key] : undefined;

/** The steps of a process, declared or drawn, with their facts, by step id. */
function stepParts(
  model: CompanyModel,
  process: Process,
  sequence: StepSequence | undefined,
): DocumentFactPart[] {
  const parts = new Map<string, DocumentFactPart>();
  for (const step of process.steps) {
    // Of two with one id the first counts (C4V-ID-001).
    if (!parts.has(step.id)) parts.set(step.id, stepPart(model, process, step.id, step, sequence));
  }
  for (const id of Object.keys(sequence?.tasks ?? {})) {
    if (!parts.has(id)) parts.set(id, stepPart(model, process, id, undefined, sequence));
  }
  return [...parts].sort(([a], [b]) => compareStrings(a, b)).map(([, part]) => part);
}

function stepPart(
  model: CompanyModel,
  process: Process,
  id: string,
  step: ProcessStep | undefined,
  sequence: StepSequence | undefined,
): DocumentFactPart {
  const drawn = sequence?.tasks;
  const drawnName = drawn !== undefined && Object.hasOwn(drawn, id) ? drawn[id] : undefined;
  const performer = stepPerformer(process, id, step, sequence);
  const named = (fact: DocumentFactKind, keys: readonly (ElementKey | undefined)[]) =>
    [...new Set(keys)]
      .filter((key) => key !== undefined)
      .sort(compareElementKeys)
      .map((key): DocumentFact => ({ fact, key, name: nameOf(model, key) }));
  return {
    step: id,
    facts: [
      // A step without a name is told by its id.
      { fact: "name", name: step?.name?.trim() || drawnName?.trim() || id },
      ...named("performer", [performer]),
      ...named("system", [step?.system]),
      ...named("reads", step?.reads ?? []),
      ...named("writes", step?.writes ?? []),
      ...named("via", step?.via ?? []),
      ...(step?.manual === true ? [{ fact: "manual" } as const] : []),
      ...named("calls", [step?.calls]),
    ],
  };
}

/** The element's name, or its id when a reference leads nowhere. */
function nameOf(model: CompanyModel, key: ElementKey): string {
  const element = Object.hasOwn(model.elements, key) ? model.elements[key] : undefined;
  return element?.name ?? key.slice(key.indexOf(":") + 1);
}

/** What an element of an earlier version may be called now, through the renames the app recorded; itself without one. */
export type LaterKeys = (key: ElementKey) => Iterable<ElementKey>;

const UNRENAMED: LaterKeys = (key) => [key];

/** One kind of fact that is not what it was: all of it before and all of it now, by their present names. */
export interface DocumentFactChange {
  readonly fact: DocumentFactKind;
  readonly before: readonly DocumentFact[];
  readonly after: readonly DocumentFact[];
}

/** What became of one step, or of the element itself (`step` absent), since a text was approved. */
export interface DocumentPartChange {
  readonly step?: string;
  /** Its name now, or the last one known of what is gone. */
  readonly name: string;
  /** `added`: a step the text was never approved for; `gone`: one that is no more, or the element itself. */
  readonly state: "changed" | "added" | "gone";
  /** In the order of {@link DOCUMENT_FACT_KINDS}; none unless `changed`. */
  readonly facts: readonly DocumentFactChange[];
}

/** What changed in what one `describes` line names. */
export interface DocumentTargetChange {
  /** The element as it is called now; its former key once it is gone. */
  readonly target: ElementKey;
  readonly step?: string;
  /** The element itself is gone, not only a step of it. */
  readonly gone: boolean;
  /** At least one, by step id. */
  readonly parts: readonly DocumentPartChange[];
}

/**
 * What a text rested on (`basis`, as stored with its approval) that is different now (ADR-0049 §7): empty when the
 * text still stands for the present state. Elements count by their keys, so neither a renamed key nor a new display name
 * of a role, a system or data is a change. A line the document has no longer counts only when what it named is
 * gone: a step that still exists was merely unlinked. A line of the document without a basis is not compared.
 */
export function documentChanges(
  model: CompanyModel,
  sequences: StepSequences,
  document: Pick<ModelDocument, "department" | "describes">,
  basis: readonly DocumentTargetFacts[],
  later: LaterKeys = UNRENAMED,
): DocumentTargetChange[] {
  const present = documentFacts(model, sequences, document);
  return basis.flatMap((before): DocumentTargetChange[] => {
    const names = [...later(before.target)];
    const step = before.step === undefined ? {} : { step: before.step };
    const after = present.find((line) => line.step === before.step && names.includes(line.target));
    if (after !== undefined) {
      const parts = partChanges(before.parts, after.parts, later);
      return parts.length === 0 ? [] : [{ target: after.target, ...step, gone: false, parts }];
    }
    const target = names.find((name) => Object.hasOwn(model.elements, name));
    if (target === undefined) {
      // A whole process that had no steps is named by its id.
      const name = before.target.slice(before.target.indexOf(":") + 1);
      const whole = before.step === undefined && before.parts.length === 0;
      const parts: DocumentPartChange[] = whole
        ? [{ name, state: "gone", facts: [] }]
        : before.parts.map(gonePart);
      return parts.length === 0 ? [] : [{ target: before.target, ...step, gone: true, parts }];
    }
    const element = model.elements[target];
    if (before.step === undefined || element?.kind !== "process") return [];
    const steps = stepParts(model, element, sequenceOf(sequences, element));
    const parts = before.parts
      .filter((part) => steps.every(({ step: id }) => id !== part.step))
      .map(gonePart);
    return parts.length === 0 ? [] : [{ target, ...step, gone: false, parts }];
  });
}

function gonePart(part: DocumentFactPart): DocumentPartChange {
  return { ...stepOf(part), name: ownName(part), state: "gone", facts: [] };
}

function partChanges(
  before: readonly DocumentFactPart[],
  after: readonly DocumentFactPart[],
  later: LaterKeys,
): DocumentPartChange[] {
  const changes = after.flatMap((part): DocumentPartChange[] => {
    const then = before.find(({ step }) => step === part.step);
    const head = { ...stepOf(part), name: ownName(part) };
    if (then === undefined) return [{ ...head, state: "added", facts: [] }];
    const facts = factChanges(then, part, later);
    return facts.length === 0 ? [] : [{ ...head, state: "changed", facts }];
  });
  const gone = before.filter((part) => after.every(({ step }) => step !== part.step));
  return [...changes, ...gone.map(gonePart)].sort((a, b) =>
    compareStrings(a.step ?? "", b.step ?? ""),
  );
}

const stepOf = ({ step }: DocumentFactPart) => (step === undefined ? {} : { step });

const ownName = ({ step, facts }: DocumentFactPart) =>
  facts.find(({ fact }) => fact === "name")?.name ?? step ?? "";

/** The kinds of facts in which two states of one step or element differ. */
function factChanges(
  before: DocumentFactPart,
  after: DocumentFactPart,
  later: LaterKeys,
): DocumentFactChange[] {
  return DOCUMENT_FACT_KINDS.flatMap((fact): DocumentFactChange[] => {
    const now = after.facts.filter((one) => one.fact === fact);
    const then = before.facts
      .filter((one) => one.fact === fact)
      .map((one) => ({ one, still: now.find((other) => isSame(one, other, later)) }));
    const same =
      then.every(({ still }) => still !== undefined) &&
      now.every((one) => then.some(({ still }) => still === one));
    if (same) return [];
    // What is still there is told by the name it has now, so only what differs reads differently.
    return [{ fact, before: then.map(({ one, still }) => still ?? one), after: now }];
  });
}

function isSame(before: DocumentFact, after: DocumentFact, later: LaterKeys): boolean {
  if (before.key === undefined || after.key === undefined) {
    return before.key === after.key && before.name === after.name;
  }
  return [...later(before.key)].includes(after.key);
}

/**
 * Whether two states of one step or element rest on the same facts. An element counts by its key, so a new
 * display name of a system is no change of the step; `renamed` gives the later key of one of `before`.
 */
export function sameFacts(
  before: DocumentFactPart,
  after: DocumentFactPart,
  renamed: (key: ElementKey) => ElementKey = (key) => key,
): boolean {
  return factChanges(before, after, (key) => [renamed(key)]).length === 0;
}
