// What the AI reads of the model when it drafts or revises one document (#577): the process with its steps in their
// order, or the system, the module or the interface the text is about, and what became of it since the text was approved.
// In words, not keys: the text is written for people. Pure and deterministic, as the value stream's context.

import {
  type CompanyModel,
  compareElementKeys,
  type DocumentFactKind,
  type DocumentTarget,
  type DocumentTargetChange,
  describedTarget,
  type ElementKey,
  type JourneyStep,
  type ModelElement,
  type OrgKey,
  type Process,
  type ProcessRuleContext,
  portfolioValue,
  processHandOffs,
  processJourney,
  sequenceOf,
} from "@c4visual/model";

/** The most steps of one process; those the text is about are always among them. */
export const DOCUMENT_DRAFT_MAX_STEPS = 80;

/** The compile a context is built from (a `CompileResult` is one). */
export interface DocumentDraftInput extends ProcessRuleContext {
  readonly model: CompanyModel;
}

export interface DocumentDraftPlace {
  /** The owner of the document; absent in the catalog. */
  readonly department?: OrgKey | undefined;
  readonly describes: readonly DocumentTarget[];
}

export interface DraftStep {
  readonly id: string;
  readonly name: string;
  /** The text is about this step. */
  readonly described?: true;
  readonly performedBy?: string;
  readonly system?: string;
  readonly manual?: true;
  readonly reads?: readonly string[];
  readonly writes?: readonly string[];
  readonly via?: readonly string[];
  /** The process that says in full how the step is done. */
  readonly calls?: string;
}

export interface DraftProcess {
  readonly name: string;
  readonly department: string;
  readonly description?: string;
  /** The text is about the process as a whole. */
  readonly described?: true;
  readonly steps: readonly DraftStep[];
  readonly stepsLeftOut?: number;
  readonly before?: readonly string[];
  readonly after?: readonly string[];
}

export interface DraftElement {
  readonly name: string;
  readonly kind: string;
  readonly description?: string;
  readonly lifecycle?: string;
  /** Of an interface. */
  readonly from?: string;
  readonly to?: string;
}

export interface DraftChange {
  readonly about: string;
  readonly state: "changed" | "added" | "gone";
  readonly facts?: readonly {
    readonly fact: DocumentFactKind;
    readonly before: readonly string[];
    readonly after: readonly string[];
  }[];
}

export interface DocumentDraftContext {
  readonly processes?: readonly DraftProcess[];
  readonly elements?: readonly DraftElement[];
  readonly changesSinceApproval?: readonly DraftChange[];
}

/** `value` without its empty parts. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, item]) => item !== undefined && !(Array.isArray(item) && item.length === 0),
    ),
  ) as T;
}

/**
 * The context of a document at `place`; `changes`: what is different since its approval
 * (`documentChanges`), none for a new document. A target the version does not have is left out.
 */
export function documentDraftContext(
  compiled: DocumentDraftInput,
  place: DocumentDraftPlace,
  changes: readonly DocumentTargetChange[] = [],
): DocumentDraftContext {
  const { model } = compiled;
  const described = new Map<
    ElementKey,
    { element: ModelElement; steps: Set<string>; whole: boolean }
  >();
  for (const target of place.describes) {
    const element = describedTarget(model, place, target);
    if (element === undefined) continue;
    const entry = described.get(element.key) ?? { element, steps: new Set<string>(), whole: false };
    if (target.step === undefined) entry.whole = true;
    else entry.steps.add(target.step);
    described.set(element.key, entry);
  }
  const all = [...described.values()].sort((a, b) =>
    compareElementKeys(a.element.key, b.element.key),
  );
  const handOffs = all.some(({ element }) => element.kind === "process")
    ? processHandOffs(model)
    : undefined;
  // What a reference names that the version does not have is left out: the text must not name a key.
  const name = (key: ElementKey) => model.elements[key]?.name;
  const names = (keys: readonly ElementKey[] = []) => keys.flatMap((key) => name(key) ?? []);
  return compact<DocumentDraftContext>({
    processes: all.flatMap(({ element, steps, whole }) =>
      element.kind === "process"
        ? [
            compact<DraftProcess>({
              name: element.name,
              department: name(element.department),
              description: element.description,
              described: whole ? true : undefined,
              ...stepsOf(compiled, element, steps, name, names),
              before: names(handOffs?.[element.key]?.predecessors),
              after: names(handOffs?.[element.key]?.followUps),
            } as DraftProcess),
          ]
        : [],
    ),
    elements: all.flatMap(({ element }) =>
      element.kind === "process"
        ? []
        : [
            compact<DraftElement>({
              name: element.name,
              kind: element.kind,
              description: element.description,
              lifecycle: portfolioValue(model, element, "lifecycle"),
              ...(element.kind === "interface"
                ? { from: name(element.source), to: name(element.target) }
                : {}),
            } as DraftElement),
          ],
    ),
    changesSinceApproval: changes.flatMap(({ parts }) =>
      parts.map((part) =>
        compact<DraftChange>({
          about: part.name,
          state: part.state,
          facts: part.facts.map(({ fact, before, after }) => ({
            fact,
            before: before.map(({ key, name: named }) => named ?? key ?? "yes"),
            after: after.map(({ key, name: named }) => named ?? key ?? "yes"),
          })),
        }),
      ),
    ),
  });
}

function stepsOf(
  compiled: DocumentDraftInput,
  process: Process,
  described: ReadonlySet<string>,
  name: (key: ElementKey) => string | undefined,
  names: (keys?: readonly ElementKey[]) => string[],
): Pick<DraftProcess, "steps" | "stepsLeftOut"> {
  const sequence = sequenceOf(compiled, process.key);
  const drawn = sequence?.tasks ?? {};
  const linked = processJourney(compiled.model, process, sequence).steps;
  // Tasks that are only drawn belong to the process as well; a step takes its name from the drawing.
  const only = Object.keys(drawn).filter((id) => !linked.some((step) => step.id === id));
  const order = new Map((sequence?.order ?? []).map((id, index) => [id, index]));
  const place = (id: string) => order.get(id) ?? order.size;
  const steps: (Pick<JourneyStep, "id"> & Partial<JourneyStep>)[] = [
    ...linked,
    ...only.map((id) => ({ id })),
  ].sort((a, b) => place(a.id) - place(b.id));
  // The first ones, but room is kept for each step the text is about.
  const others = DOCUMENT_DRAFT_MAX_STEPS - steps.filter(({ id }) => described.has(id)).length;
  let kept = 0;
  const shown = steps.filter(({ id }) => described.has(id) || kept++ < others);
  return {
    steps: shown.map((step) =>
      compact<DraftStep>({
        id: step.id,
        name: step.name || drawn[step.id] || step.id,
        described: described.has(step.id) ? true : undefined,
        performedBy: step.performer === undefined ? undefined : name(step.performer),
        system: step.element === undefined ? undefined : name(step.element),
        manual: step.manual ? true : undefined,
        reads: names(step.reads),
        writes: names(step.writes),
        via: names(step.via),
        calls: step.calls === undefined ? undefined : name(step.calls),
      } as DraftStep),
    ),
    ...(steps.length > shown.length ? { stepsLeftOut: steps.length - shown.length } : {}),
  };
}

/** The context as compact JSON text, what the provider reads. */
export function documentDraftJson(context: DocumentDraftContext): string {
  return JSON.stringify(context);
}
