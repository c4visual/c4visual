/**
 * Element names and the plain `t` signature, without React: what the diagnostic renderer
 * (`features/diagnostics/render.ts`) needs, so it also runs in the working-copy worker. `text.ts`
 * re-exports these for the view pages.
 */
import {
  type CompanyModel,
  type ElementKey,
  type ModelElement,
  parseElementKey,
} from "@c4visual/model";

/** `t` with a plain signature, for keys computed from model data (enum values, codes). */
export type Translate = (key: string, options?: Readonly<Record<string, unknown>>) => string;

function elementOf(model: CompanyModel, key: string): ModelElement | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return Object.hasOwn(elements, key) ? elements[key] : undefined;
}

/** The element of a key, if the model has it. */
export function findElement(model: CompanyModel, key: string): ModelElement | undefined {
  return elementOf(model, key);
}

/** The DSL path of a key (`element:erp.pps` → `erp.pps`); the key itself if it does not parse. */
export function dslPath(key: string): string {
  return parseElementKey(key as ElementKey)?.path ?? key;
}

/** The display name of an element; its DSL path when the model lacks it (dangling references). */
export function nameOf(model: CompanyModel, key: string): string {
  return elementOf(model, key)?.name ?? dslPath(key);
}

/**
 * Parts carry their system: "ERP · Vertrieb" (as the views' `ViewElementRef.system`). A column
 * (spec 1.2) carries its table as „TABELLE.SPALTE“ ("RECHNUNGSKOPF.RECHNUNG_NR"), so
 * the columns of one physical name in several tables read apart.
 */
export function qualifiedName(model: CompanyModel, key: string): string {
  const element = elementOf(model, key);
  if (element === undefined) return dslPath(key);
  if (element.kind === "column") {
    const table = elementOf(model, element.parent);
    if (table !== undefined) return `${table.name}.${element.name}`;
  }
  if (element.kind === "module" || element.kind === "container" || element.kind === "component") {
    const parent = elementOf(model, element.parent);
    if (parent !== undefined) return `${qualifiedName(model, parent.key)} · ${element.name}`;
  }
  if (element.kind === "attributeGroup") {
    const parent = elementOf(model, element.parent);
    if (parent !== undefined) return `${parent.name} · ${element.name}`;
  }
  return element.name;
}
