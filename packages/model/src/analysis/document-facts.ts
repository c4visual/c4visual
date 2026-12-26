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
    const sequence = Object.hasOwn(sequences, element.key) ? sequences[element.key] : undefined;
    const parts = stepParts(model, element, sequence);
    const { step } = target;
    return step === undefined
      ? [{ target: element.key, parts }]
      : [{ target: element.key, step, parts: parts.filter((part) => part.step === step) }];
  });
}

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

/**
 * Whether two states of one step or element rest on the same facts. An element counts by its key, so a new
 * display name of a system is no change of the step; `renamed` gives the later key of one of `before`.
 */
export function sameFacts(
  before: DocumentFactPart,
  after: DocumentFactPart,
  renamed: (key: ElementKey) => ElementKey = (key) => key,
): boolean {
  const marks = (part: DocumentFactPart, map: (key: ElementKey) => ElementKey) =>
    part.facts
      .map(({ fact, key, name }) => JSON.stringify([fact, key === undefined ? name : map(key)]))
      .sort()
      .join("\n");
  return marks(before, renamed) === marks(after, (key) => key);
}
