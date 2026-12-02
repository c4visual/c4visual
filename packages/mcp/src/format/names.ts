import { getResources, type Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  type ElementKind,
  isElementKey,
} from "@c4visual/model";

/** The display name of a key, or the key itself when it does not resolve (REF errors). */
export function displayName(model: CompanyModel, key: string): string {
  return isElementKey(key) ? (model.elements[key]?.name ?? key) : key;
}

/**
 * `{ key: display name }` for every element key that appears as a string value anywhere in
 * `value` and resolves in `model`, sorted by key. Tools return keys (for follow-up calls) and this
 * map once, instead of repeating names next to every key.
 */
export function namesOf(model: CompanyModel, value: unknown): Record<string, string> {
  const keys = new Set<ElementKey>();
  const visit = (item: unknown): void => {
    if (typeof item === "string") {
      if (isElementKey(item) && model.elements[item] !== undefined) keys.add(item);
    } else if (Array.isArray(item)) {
      for (const entry of item) visit(entry);
    } else if (typeof item === "object" && item !== null) {
      for (const entry of Object.values(item)) visit(entry);
    }
  };
  visit(value);
  return Object.fromEntries(
    [...keys].sort(compareElementKeys).map((key) => [key, model.elements[key]?.name ?? key]),
  );
}

/** `enums.elementKind` uses the DSL keyword; the model calls an attribute group `attributeGroup`. */
const KIND_LABEL_KEY: Partial<Record<ElementKind, string>> = { attributeGroup: "group" };

/** The localized label of an element kind (`System`, `Stammdaten`, …). */
export function kindLabel(kind: ElementKind, locale: Locale): string {
  const labels: Readonly<Record<string, string>> = getResources(locale, "enums").elementKind;
  const key = KIND_LABEL_KEY[kind] ?? kind;
  return Object.hasOwn(labels, key) ? (labels[key] as string) : kind;
}
