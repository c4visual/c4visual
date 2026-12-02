/**
 * The names map every chunk but the header carries (`names`): a chunk can be read on its own.
 */

import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  isElementKey,
} from "@c4visual/model";

/** `{ key: display name }` for every element key a chunk names, by key. */
export type ContextPackNames = Readonly<Record<string, string>>;

/**
 * `{ key: display name }` for every element key that appears as a string value anywhere in
 * `value` and resolves in `model`, by key: a chunk can be read on its own.
 */
export function namesOf(model: CompanyModel, value: unknown): ContextPackNames {
  const keys = new Set<ElementKey>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item === "string") {
      if (isElementKey(item) && model.elements[item] !== undefined) keys.add(item);
    } else if (Array.isArray(item)) {
      stack.push(...item);
    } else if (typeof item === "object" && item !== null) {
      stack.push(...Object.values(item));
    }
  }
  return Object.fromEntries(
    [...keys].sort(compareElementKeys).map((key) => [key, model.elements[key]?.name ?? key]),
  );
}
