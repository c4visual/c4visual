import { AstUtils, isReference, type Reference, URI } from "langium";
import { describe, expect, test } from "vitest";
import {
  type ast,
  createC4visualServices,
  type LinkedWorkspace,
  linkWorkspace,
  parseSource,
  referenceKey,
} from "../src/index.js";
import { fileOf } from "./link-helpers.js";

// Every set of services parses with one grammar parser and lexer per thread
// (`src/shared-parser.ts`); the workspaces stay apart: references resolve through the linker of
// their own services, and syntax errors keep their own expected tokens.

const systems = `system erp "ERP" {}`;
const actors = `actor kunde "Kunde" { uses erp }`;

/** `erp` resolves. */
const resolving = { "catalog/actors.c4v": actors, "catalog/systems.c4v": systems };
/** `erp` does not resolve (C4V-REF-001). */
const unresolved = { "catalog/actors.c4v": actors, "catalog/systems.c4v": `system crm "CRM" {}` };
/** A syntax error (C4V-SYN-001) with its expected tokens. */
const broken = { "catalog/actors.c4v": `actor kunde {}`, "catalog/systems.c4v": systems };

/** What a link result shows: diagnostics (code, file, params) and the target of each reference. */
function summary(workspace: LinkedWorkspace): unknown {
  return {
    diagnostics: workspace.diagnostics.map(({ code, source, params }) => [
      code,
      source.file,
      params,
    ]),
    targets: workspace.files.map(({ file, ast }) => [
      file,
      AstUtils.streamAst(ast)
        .flatMap((node) => AstUtils.streamReferences(node))
        .map(({ reference }) => (isReference(reference) ? referenceKey(reference) : undefined))
        .toArray(),
    ]),
  };
}

describe("the shared parser", () => {
  test("every set of services uses the one parser, lexer and error message provider", () => {
    const first = createC4visualServices().C4visual.parser;
    const second = createC4visualServices().C4visual.parser;
    expect(second.Lexer).toBe(first.Lexer);
    expect(second.ParserErrorMessageProvider).toBe(first.ParserErrorMessageProvider);
    expect(second.LangiumParser.getRule("SourceFile")).toBe(
      first.LangiumParser.getRule("SourceFile"),
    );
  });

  test("concurrent links of different workspaces equal their links one after another", async () => {
    const workspaces = [resolving, unresolved, broken];
    const sequential: unknown[] = [];
    for (const files of workspaces)
      sequential.push(summary(await linkWorkspace(Object.entries(files))));
    expect(sequential[0]).toMatchObject({ diagnostics: [] });
    expect(sequential[1]).toMatchObject({
      diagnostics: [["C4V-REF-001", "catalog/actors.c4v", {}]],
    });
    expect(sequential[2]).toMatchObject({
      diagnostics: [["C4V-SYN-001", "catalog/actors.c4v", { found: "{", expected: "STRING" }]],
    });

    const runs = [...workspaces, ...workspaces, ...workspaces];
    const concurrent = await Promise.all(runs.map((files) => linkWorkspace(Object.entries(files))));
    expect(concurrent.map(summary)).toEqual(runs.map((_, index) => sequential[index % 3]));
  });

  test("a resolved reference points into its own workspace", async () => {
    const [first, second] = await Promise.all([
      linkWorkspace(Object.entries(resolving)),
      linkWorkspace(Object.entries(resolving)),
    ]);
    for (const workspace of [first, second]) {
      const [actor] = fileOf(workspace, "catalog/actors.c4v").ast.declarations as ast.Actor[];
      const target = actor?.statements
        .flatMap((statement) => AstUtils.streamReferences(statement).toArray())
        .map(({ reference }) => reference as Reference)[0]?.ref;
      expect(target && AstUtils.findRootNode(target)).toBe(
        fileOf(workspace, "catalog/systems.c4v").ast,
      );
    }
  });

  test("a reference resolved lazily resolves through the linker of its own services", async () => {
    // Without eager linking, `reference.ref` asks the linker that built the reference: it has to
    // be the linker of the services that parsed, not one of the shared parser.
    const { shared } = createC4visualServices();
    const documents = Object.entries(resolving).map(([file, text]) => {
      const uri = URI.from({ scheme: "c4visual", path: `/${file}` });
      const document = shared.workspace.LangiumDocumentFactory.fromString<ast.SourceFile>(
        text,
        uri,
      );
      shared.workspace.LangiumDocuments.addDocument(document);
      return document;
    });
    // Another workspace parses in between.
    await linkWorkspace(Object.entries(unresolved));
    await shared.workspace.DocumentBuilder.build(documents, {
      eagerLinking: false,
      validation: false,
    });
    const [actorsFile] = documents;
    const references = AstUtils.streamAst(actorsFile?.parseResult.value ?? ({} as ast.SourceFile))
      .flatMap((node) => AstUtils.streamReferences(node))
      .map(({ reference }) => reference as Reference)
      .toArray();
    expect(references.map((reference) => reference.$refText)).toEqual(["erp"]);
    expect(references.map((reference) => referenceKey(reference))).toEqual(["element:erp"]);
  });

  test("a parse that throws drops the parser, and the next parse builds a new one", async () => {
    const earlier = createC4visualServices();
    const syntaxError = () =>
      parseSource(earlier.C4visual, "catalog/actors.c4v", "actor kunde {}").diagnostics.map(
        ({ code, params }) => [code, params],
      );
    expect(syntaxError()).toEqual([["C4V-SYN-001", { found: "{", expected: "STRING" }]]);
    const before = earlier.C4visual.parser.LangiumParser;
    expect(() => before.parse("actor kunde {}", { rule: "NoSuchRule" })).toThrow("NoSuchRule");
    const later = createC4visualServices().C4visual.parser;
    expect(later.LangiumParser.getRule("SourceFile")).not.toBe(before.getRule("SourceFile"));
    // The lexer and error message provider stay, so sets made before the throw keep working.
    expect(later.Lexer).toBe(earlier.C4visual.parser.Lexer);
    expect(later.ParserErrorMessageProvider).toBe(
      earlier.C4visual.parser.ParserErrorMessageProvider,
    );
    expect(syntaxError()).toEqual([["C4V-SYN-001", { found: "{", expected: "STRING" }]]);
    expect(summary(await linkWorkspace(Object.entries(broken)))).toMatchObject({
      diagnostics: [["C4V-SYN-001", "catalog/actors.c4v", { found: "{", expected: "STRING" }]],
    });
  });
});
