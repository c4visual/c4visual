import type { RenamedKeys } from "../diagnostics-delta";
import { diff } from "../diff";
import {
  compareElementKeys,
  compareStrings,
  type DocumentKey,
  type ElementKey,
  type OrgKey,
  type ProcessKey,
} from "../keys";
import { type CompanyModel, elementsOfKind, type ModelElement } from "../model";
import { activeProcesses } from "../portfolio";
import type { ModelDocument } from "../types/document";
import type { DocumentKind } from "../types/values";
import {
  type DocumentTargetChange,
  documentChanges,
  documentFacts,
  type LaterKeys,
} from "./document-facts";
import { describedTarget, documentsByElement } from "./documents";
import type { StepSequences } from "./journey";
import { processesWithoutInstruction } from "./work-instructions";

// Which documents a change touches, and why (#574): from the two compiled versions alone. How far each document is
// needs the approvals and the open proposals, which are app data, so the server adds that.

/** A compiled version: its model with the lanes and the drawn tasks of its processes. */
export interface ModelVersion {
  readonly model: CompanyModel;
  readonly stepSequences: StepSequences;
}

/** Why a document is in the list. */
export type AffectedDocumentReason =
  /** The document is new, or it is gone. */
  | { readonly reason: "added" }
  | { readonly reason: "removed" }
  /** Its own text is another one (content id). */
  | { readonly reason: "text" }
  /** The branch the change is compared with has another text by now, neither the former nor this one: its name there. */
  | { readonly reason: "base-text"; readonly document: DocumentKey }
  /** What it describes rests on other facts: steps that changed, came or went, a system's name or lifecycle. */
  | { readonly reason: "facts"; readonly changes: readonly DocumentTargetChange[] }
  /** The system, module or interface it is about changed in anything else. */
  | { readonly reason: "element"; readonly target: ElementKey; readonly name: string };

/** What a document is about, in words that stay when the element is gone. */
export interface AffectedDocumentPlace {
  readonly target: ElementKey;
  readonly name: string;
  readonly step?: string;
  readonly stepName?: string;
}

export interface AffectedDocument {
  /** Its key in the newer version; the former one once it is removed. */
  readonly document: DocumentKey;
  readonly name: string;
  readonly documentKind?: DocumentKind;
  /** Absent for a document of the catalog. */
  readonly department?: OrgKey;
  readonly removed: boolean;
  /** What of its subjects the change touches; all of them when only the text did. In the written order. */
  readonly places: readonly AffectedDocumentPlace[];
  /** At least one, in the order of {@link AffectedDocumentReason}. */
  readonly reasons: readonly AffectedDocumentReason[];
  /** Whether the text is word for word the one of the older version. */
  readonly sameText: boolean;
}

/** An active process that is new or whose steps rest on other facts. */
export interface AffectedProcess {
  readonly process: ProcessKey;
  readonly name: string;
  readonly department: OrgKey;
  readonly change: "added" | "changed";
  /** It is on a value stream and nothing says how to do it, whatever the settings say about warnings (ADR-0050). */
  readonly instructionMissing: boolean;
  /** The test cases of the process and of its steps, by key. */
  readonly testCases: readonly DocumentKey[];
}

export interface AffectedDocuments {
  /** By key; those that were removed come last. */
  readonly documents: readonly AffectedDocument[];
  /** By key. */
  readonly processes: readonly AffectedProcess[];
}

export interface AffectedDocumentsOptions {
  /** What the app renamed from `before` to `after`. */
  readonly renamedKeys?: RenamedKeys;
  /** The branch `before` was left from, as it is now, and what the app renamed on it since. */
  readonly base?: { readonly model: CompanyModel; readonly renamedKeys?: RenamedKeys };
}

/**
 * The documents that the change from `before` to `after` touches, each with its reasons, and the processes that changed.
 * Told by facts, so a drawing that was only moved, another order of the steps and a renamed key touch nothing.
 */
export function affectedDocuments(
  before: ModelVersion,
  after: ModelVersion,
  options: AffectedDocumentsOptions = {},
): AffectedDocuments {
  const { renamedKeys = {}, base } = options;
  // Only the renames the diff follows: an old key that is still there names another element.
  const renames = new Map<string, ElementKey>();
  for (const [from, to] of Object.entries(renamedKeys)) {
    if (find(before.model, from) !== undefined && find(before.model, to) === undefined)
      if (find(after.model, to) !== undefined) renames.set(from, to as ElementKey);
  }
  const later: LaterKeys = (key) => [renames.get(key) ?? key];
  const former = new Map([...renames].map(([from, to]) => [to as string, from]));
  const formerOf = (key: ElementKey): ModelElement | undefined => {
    const from = former.get(key);
    if (from !== undefined) return find(before.model, from);
    return renames.has(key) ? undefined : find(before.model, key);
  };

  const changedElements = new Set<string>(
    diff(before.model, after.model, { renamedKeys })
      .changed.filter(({ fields }) => fields.some(({ path }) => path[0] !== "key"))
      .map(({ key }) => key),
  );

  const kept = new Set<string>();
  const documents: AffectedDocument[] = [];
  for (const document of elementsOfKind(after.model, "document")) {
    const old = formerOf(document.key);
    const previous = old?.kind === "document" ? old : undefined;
    if (previous !== undefined) kept.add(previous.key);
    const reasons: AffectedDocumentReason[] = [];
    if (previous === undefined) reasons.push({ reason: "added" });
    else {
      if (previous.content !== document.content) reasons.push({ reason: "text" });
      const basis = documentFacts(before.model, before.stepSequences, previous);
      const changes = documentChanges(after.model, after.stepSequences, document, basis, later);
      if (changes.length > 0) reasons.push({ reason: "facts", changes });
      const told = new Set<string>(changes.map(({ target }) => target));
      if (document.department === undefined) {
        for (const element of targetsOf(after.model, document)) {
          if (changedElements.has(element.key) && !told.has(element.key))
            reasons.push({ reason: "element", target: element.key, name: element.name });
        }
      }
    }
    if (reasons.length === 0) continue;
    const moved = base === undefined ? undefined : textMovedIn(base, previous, document);
    if (moved !== undefined) reasons.push({ reason: "base-text", document: moved });
    documents.push({
      ...headOf(document),
      removed: false,
      places: placesOf(before, after, document, reasons),
      reasons: reasons.sort((a, b) => rank(a) - rank(b)),
      sameText: previous !== undefined && previous.content === document.content,
    });
  }
  for (const document of elementsOfKind(before.model, "document")) {
    if (kept.has(document.key)) continue;
    documents.push({
      ...headOf(document),
      removed: true,
      places: placesOf(before, before, document, []),
      reasons: [{ reason: "removed" }],
      sameText: false,
    });
  }
  return {
    documents: documents.sort(
      (a, b) => Number(a.removed) - Number(b.removed) || compareElementKeys(a.document, b.document),
    ),
    processes: affectedProcesses(before, after, formerOf, later),
  };
}

function affectedProcesses(
  before: ModelVersion,
  after: ModelVersion,
  formerOf: (key: ElementKey) => ModelElement | undefined,
  later: LaterKeys,
): AffectedProcess[] {
  const missing = new Set(processesWithoutInstruction(after.model).map(({ process }) => process));
  const byElement = documentsByElement(after.model);
  return activeProcesses(after.model)
    .flatMap((process): AffectedProcess[] => {
      const previous = formerOf(process.key);
      const whole = (key: ProcessKey, department: OrgKey) => ({
        department,
        describes: [{ target: key }],
      });
      if (previous?.kind === "process") {
        const basis = documentFacts(
          before.model,
          before.stepSequences,
          whole(previous.key, previous.department),
        );
        const now = whole(process.key, process.department);
        const changes = documentChanges(after.model, after.stepSequences, now, basis, later);
        if (changes.length === 0) return [];
      }
      const testCases = (byElement[process.key] ?? [])
        .map(({ document }) => document)
        .filter((key) => after.model.elements[key]?.documentKind === "test_case");
      return [
        {
          process: process.key,
          name: process.name,
          department: process.department,
          change: previous?.kind === "process" ? "changed" : "added",
          instructionMissing: missing.has(process.key),
          testCases: [...new Set(testCases)],
        },
      ];
    })
    .sort((a, b) => compareElementKeys(a.process, b.process));
}

/** What the document is called on the branch, when that has a text by now that is neither the former one nor `document`'s. */
function textMovedIn(
  base: NonNullable<AffectedDocumentsOptions["base"]>,
  previous: ModelDocument | undefined,
  document: ModelDocument,
): DocumentKey | undefined {
  const key = previous?.key ?? document.key;
  const renamed = base.renamedKeys ?? {};
  const there = find(base.model, Object.hasOwn(renamed, key) ? (renamed[key] as string) : key);
  return there?.kind === "document" &&
    there.content !== undefined &&
    there.content !== previous?.content &&
    there.content !== document.content
    ? there.key
    : undefined;
}

const headOf = ({ key, name, documentKind, department }: ModelDocument) => ({
  document: key,
  name,
  ...(documentKind === undefined ? {} : { documentKind }),
  ...(department === undefined ? {} : { department }),
});

const RANKS = ["added", "removed", "text", "base-text", "facts", "element"] as const;
const rank = ({ reason }: AffectedDocumentReason) => RANKS.indexOf(reason);

function targetsOf(model: CompanyModel, document: ModelDocument): ModelElement[] {
  const targets = document.describes.flatMap(
    (line) => describedTarget(model, document, line) ?? [],
  );
  return [...new Set(targets)];
}

/** The lines of `document` that `reasons` name, else all of them, with the names of `after` or, once gone, of `before`. */
function placesOf(
  before: ModelVersion,
  after: ModelVersion,
  document: ModelDocument,
  reasons: readonly AffectedDocumentReason[],
): AffectedDocumentPlace[] {
  const named = reasons.flatMap((reason): { target: ElementKey; step?: string }[] =>
    reason.reason === "facts"
      ? reason.changes.map(({ target, step }) => ({
          target,
          ...(step === undefined ? {} : { step }),
        }))
      : reason.reason === "element"
        ? [{ target: reason.target }]
        : [],
  );
  const lines =
    named.length > 0
      ? named
      : document.describes.filter(
          (line) => describedTarget(after.model, document, line) !== undefined,
        );
  return lines.map(({ target, step }) => {
    const element = find(after.model, target) ?? find(before.model, target);
    const place = { target, name: element?.name ?? target.slice(target.indexOf(":") + 1) };
    if (step === undefined) return place;
    const stepName = stepNameIn(after, target, step) ?? stepNameIn(before, target, step) ?? step;
    return { ...place, step, stepName };
  });
}

function stepNameIn(version: ModelVersion, target: ElementKey, step: string): string | undefined {
  const process = find(version.model, target);
  if (process?.kind !== "process") return undefined;
  const line = { department: process.department, describes: [{ target: process.key, step }] };
  const [facts] = documentFacts(version.model, version.stepSequences, line);
  return facts?.parts[0]?.facts.find(({ fact }) => fact === "name")?.name;
}

function find(model: CompanyModel, key: string): ModelElement | undefined {
  return Object.hasOwn(model.elements, key)
    ? (model.elements as Readonly<Record<string, ModelElement>>)[key]
    : undefined;
}

/** A document of a step that runs in a system. */
export interface SystemStepDocument {
  readonly document: DocumentKey;
  readonly process: ProcessKey;
  readonly step: string;
}

/**
 * The work instructions and test cases of the steps that run in `system` or one of its modules, or in one module (#574):
 * one entry per document and step, by process, step and key. Whatever only describes a process as a whole is none.
 */
export function documentsOfSystemSteps(
  model: CompanyModel,
  system: ElementKey,
): SystemStepDocument[] {
  const runsIn = (key: ElementKey | undefined): boolean => {
    if (key === undefined) return false;
    if (key === system) return true;
    const element = find(model, key);
    return element !== undefined && "parent" in element && runsIn(element.parent as ElementKey);
  };
  return Object.entries(documentsByElement(model))
    .flatMap(([key, documents = []]) => {
      const process = find(model, key);
      if (process?.kind !== "process") return [];
      return documents.flatMap(({ document, step }): SystemStepDocument[] =>
        step !== undefined && runsIn(process.steps.find(({ id }) => id === step)?.system)
          ? [{ document, process: process.key, step }]
          : [],
      );
    })
    .sort(
      (a, b) =>
        compareElementKeys(a.process, b.process) ||
        compareStrings(a.step, b.step) ||
        compareElementKeys(a.document, b.document),
    );
}
