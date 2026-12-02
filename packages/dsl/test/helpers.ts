import type { AstNode, Reference } from "langium";
import { expect } from "vitest";
import { type ast, createC4visualServices, type ParsedFile, parseSource } from "../src/index.js";

export const services = createC4visualServices().C4visual;

/** Parses `text` as the file `test.c4v`, with or without syntax errors. */
export function parse(text: string): ParsedFile {
  return parseSource(services, "test.c4v", text);
}

/** Parses `text` and asserts that it has no syntax errors. */
export function parseValid(text: string): ast.SourceFile {
  const result = parse(text);
  expect(result.diagnostics).toEqual([]);
  return result.ast;
}

/** Parses `text`, asserts that it is one valid declaration of the guarded type and returns it. */
export function parseOne<T extends AstNode>(text: string, guard: (node: unknown) => node is T): T {
  const declarations = parseValid(text).declarations;
  expect(declarations).toHaveLength(1);
  const [declaration] = declarations;
  if (!guard(declaration)) throw new Error(`unexpected declaration ${declaration?.$type}`);
  return declaration;
}

/** The statements of `node` that pass `guard`, in source order. */
export function statements<T extends AstNode>(
  node: { readonly statements: readonly AstNode[] },
  guard: (node: unknown) => node is T,
): T[] {
  return node.statements.filter(guard);
}

/** The only statement of `node` that passes `guard`. */
export function statement<T extends AstNode>(
  node: { readonly statements: readonly AstNode[] },
  guard: (node: unknown) => node is T,
): T {
  const matches = statements(node, guard);
  expect(matches).toHaveLength(1);
  const [match] = matches;
  if (match === undefined) throw new Error("no matching statement");
  return match;
}

/** Reference texts as written, e.g. `erp.pps`. References are not linked in these tests. */
export function refs(references: readonly Reference[]): string[] {
  return references.map((reference) => reference.$refText);
}
