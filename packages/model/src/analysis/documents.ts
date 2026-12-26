import { compareStrings, type DocumentKey, type ElementKey } from "../keys";
import { type CompanyModel, elementsOfKind, type ModelElement } from "../model";
import type { DocumentTarget, ModelDocument } from "../types/document";

/** A document that describes an element (spec §14 step 11). */
export interface DescribingDocument {
  readonly document: DocumentKey;
  /** The step of the process it describes; absent for the whole process. */
  readonly step?: string;
}

/**
 * The element a `describes` line relates its document to, or `undefined` when `describes` does not
 * accept the target at that place (spec §16): in a department only a process of that department, in the
 * catalog only a system, a module or an interface that is not `local`, never with a step.
 */
export function describedTarget(
  model: CompanyModel,
  document: Pick<ModelDocument, "department">,
  { target, step }: DocumentTarget,
): ModelElement | undefined {
  const element = Object.hasOwn(model.elements, target)
    ? (model.elements as Readonly<Record<string, ModelElement>>)[target]
    : undefined;
  if (element === undefined) return undefined;
  if (document.department !== undefined) {
    return element.kind === "process" && element.department === document.department
      ? element
      : undefined;
  }
  if (step !== undefined || element.provenance.local === true) return undefined;
  return element.kind === "system" || element.kind === "module" || element.kind === "interface"
    ? element
    : undefined;
}

/**
 * The documents that describe each process, system, module and interface, by its key (spec §14 step
 * 11): sorted by the document's key, the whole process before its steps, steps by their id. Elements
 * without a document are left out, as is a `describes` line that relates nothing
 * (`describedTarget`).
 */
export function documentsByElement(
  model: CompanyModel,
): Readonly<Partial<Record<ElementKey, readonly DescribingDocument[]>>> {
  const found = new Map<ElementKey, DescribingDocument[]>();
  for (const document of elementsOfKind(model, "document")) {
    for (const target of document.describes) {
      const element = describedTarget(model, document, target);
      if (element === undefined) continue;
      const entry = {
        document: document.key,
        ...(target.step === undefined ? {} : { step: target.step }),
      };
      const list = found.get(element.key);
      if (list === undefined) found.set(element.key, [entry]);
      else list.push(entry);
    }
  }
  const byKey = [...found].sort(([a], [b]) => compareStrings(a, b));
  for (const [, list] of byKey) {
    list.sort(
      (a, b) =>
        compareStrings(a.document, b.document) || compareStrings(a.step ?? "", b.step ?? ""),
    );
  }
  return Object.fromEntries(byKey);
}
