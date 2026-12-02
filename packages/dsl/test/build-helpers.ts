import type {
  ElementKey,
  ElementKind,
  ElementOfKind,
  ModelElement,
  PartialModel,
  SourceRange,
} from "@c4visual/model";
import { expect } from "vitest";
import { buildPartialModels, type LinkedWorkspace } from "../src/index.js";
import { link } from "./link-helpers.js";

/** A linked workspace and its partial models. */
export interface Built {
  readonly workspace: LinkedWorkspace;
  readonly partials: readonly PartialModel[];
}

/** Links the files (workspace-relative path → content) and builds their partial models. */
export async function build(files: Readonly<Record<string, string>>): Promise<Built> {
  const workspace = await link(files);
  return { workspace, partials: buildPartialModels(workspace) };
}

/** Like `build`, but asserts that linking reported no diagnostics. */
export async function buildClean(files: Readonly<Record<string, string>>): Promise<Built> {
  const built = await build(files);
  expect(built.workspace.diagnostics).toEqual([]);
  return built;
}

/** Every element of every partial model, in file order, then source order. */
export function elementsOf(built: Built): readonly ModelElement[] {
  return built.partials.flatMap((partial) => partial.elements);
}

/** The only element with `key`, asserted to be of `kind`. */
export function elementOf<K extends ElementKind>(
  built: Built,
  key: ElementKey,
  kind: K,
): ElementOfKind<K> {
  const matches = elementsOf(built).filter((element) => element.key === key);
  expect(
    matches.map((element) => element.kind),
    key,
  ).toEqual([kind]);
  return matches[0] as ElementOfKind<K>;
}

/** `line:character-line:character` (zero-based), for compact range assertions. */
export function at(range: SourceRange): string {
  return `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`;
}

/** A JSON copy with every source range written as `at(range)`. */
export function compactRanges(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) => (isRange(item) ? at(item) : item)),
  );
}

function isRange(value: unknown): value is SourceRange {
  return (
    typeof value === "object" &&
    value !== null &&
    "start" in value &&
    "end" in value &&
    Object.keys(value).length === 2
  );
}
