/** Every node of a resource tree that is an object, with its dotted path ("" for the root). */
export function objects(tree: unknown, path = ""): Array<[string, Record<string, unknown>]> {
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) return [];
  const node = tree as Record<string, unknown>;
  const children = Object.entries(node).flatMap(([key, value]) =>
    objects(value, path === "" ? key : `${path}.${key}`),
  );
  return [[path, node], ...children];
}

/** Every leaf of a resource tree as `[dotted path, value]`. Leaves may be anything but objects. */
export function leaves(tree: unknown, path = ""): Array<[string, unknown]> {
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) return [[path, tree]];
  return Object.entries(tree).flatMap(([key, value]) =>
    leaves(value, path === "" ? key : `${path}.${key}`),
  );
}

/** Param names of an i18next string, sorted and unique: `{{a}} {{- b}} {{c, number}}`. */
export function interpolationParams(text: string): string[] {
  const names = [...text.matchAll(/\{\{(.*?)\}\}/g)].map((match) =>
    (match[1] ?? "").replace(/^\s*-/, "").split(",")[0]?.trim(),
  );
  return [...new Set(names)].filter((name) => name !== undefined).sort();
}

/** Text left after removing well-formed `{{…}}` placeholders; stray braces mean a typo. */
export function withoutPlaceholders(text: string): string {
  return text.replace(/\{\{[^{}]*\}\}/g, "");
}
