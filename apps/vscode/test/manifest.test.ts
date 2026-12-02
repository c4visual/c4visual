import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { SEMANTIC_TOKENS_LEGEND } from "@c4visual/dsl/semantic-tokens";
import { describe, expect, test } from "vitest";
import { manifestNls, nlsPlaceholders } from "../packaging/nls";
import { BUNDLE_PATHS, COMMANDS, LANGUAGE_ID } from "../src/index";
import { readSourceManifest } from "./helpers";

const manifest = readSourceManifest();
const require = createRequire(import.meta.url);
const languageConfiguration = JSON.parse(
  readFileSync(new URL("../language-configuration.json", import.meta.url), "utf8"),
);

describe("manifest", () => {
  test("registers the language for .c4v with its configuration and the generated grammar", () => {
    expect(manifest.contributes.languages).toEqual([
      expect.objectContaining({
        id: LANGUAGE_ID,
        extensions: [".c4v"],
        configuration: "./language-configuration.json",
      }),
    ]);
    const grammar = JSON.parse(readFileSync(require.resolve("@c4visual/dsl/textmate"), "utf8"));
    expect(manifest.contributes.grammars).toEqual([
      { language: LANGUAGE_ID, scopeName: grammar.scopeName, path: `./${BUNDLE_PATHS.grammar}` },
    ]);
    expect(grammar.scopeName).toBe("source.c4visual");
  });

  // The language server's semantic tokens: VS Code styles a type it does not know only
  // through its declaration, so every type of the legend that is not a standard one is declared,
  // with the standard type a theme falls back to, and so is every family modifier.
  test("declares the semantic token types and modifiers of the language server's legend", () => {
    const standard = ["string", "number", "operator", "comment"];
    expect(manifest.contributes.semanticTokenTypes.map(({ id }) => id)).toEqual(
      SEMANTIC_TOKENS_LEGEND.tokenTypes.filter((type) => !standard.includes(type)),
    );
    expect(
      Object.fromEntries(
        manifest.contributes.semanticTokenTypes.map(({ id, superType }) => [id, superType]),
      ),
    ).toEqual({
      declarationKeyword: "keyword",
      attributeKeyword: "keyword",
      fixedValue: "enumMember",
      declaredId: "variable",
      reference: "variable",
      unresolvedReference: "variable",
    });
    expect(manifest.contributes.semanticTokenModifiers.map(({ id }) => id)).toEqual(
      SEMANTIC_TOKENS_LEGEND.tokenModifiers,
    );
    for (const { id, description } of [
      ...manifest.contributes.semanticTokenTypes,
      ...manifest.contributes.semanticTokenModifiers,
    ]) {
      expect(description, id).toMatch(/^%semanticToken(Types|Modifiers)\.\w+%$/);
    }
  });

  test("activates in a workspace with c4visual.json and on a .c4v file", () => {
    expect([...manifest.activationEvents].sort()).toEqual([
      `onLanguage:${LANGUAGE_ID}`,
      "workspaceContains:**/c4visual.json",
    ]);
    expect(manifest.main).toBe(`./${BUNDLE_PATHS.extension}`);
  });

  test("runs in Restricted Mode, not in a virtual workspace", () => {
    // Restricted Mode: the server only parses .c4v, .bpmn and c4visual.json and runs no code of
    // the workspace (apps/vscode/CLAUDE.md, "Workspace trust"). A virtual workspace has no file:
    // URIs, and the server reads the checkout through the file system.
    expect(manifest.capabilities).toEqual({
      untrustedWorkspaces: { supported: true },
      virtualWorkspaces: { supported: false, description: "%capabilities.virtualWorkspaces%" },
    });
    expect(manifestNls("de")["capabilities.virtualWorkspaces"]).toContain("lokalen Dateisystem");
    expect(manifestNls("en")["capabilities.virtualWorkspaces"]).toContain("local file system");
  });

  test("contributes the two commands with localized titles", () => {
    expect(manifest.contributes.commands).toEqual([
      { command: COMMANDS.openPreview, title: "%commands.openPreview%", category: "C4visual" },
      { command: COMMANDS.restartServer, title: "%commands.restartServer%", category: "C4visual" },
    ]);
    expect(manifestNls("de")).toMatchObject({
      "commands.openPreview": "Vorschau öffnen",
      "commands.restartServer": "Sprachserver neu starten",
    });
    expect(manifestNls("en")).toMatchObject({
      "commands.openPreview": "Open Preview",
      "commands.restartServer": "Restart Language Server",
    });
  });

  test("every %key% has a text in English and German, and every text a %key%", () => {
    const placeholders = nlsPlaceholders(manifest);
    expect(placeholders).toEqual([
      "capabilities.virtualWorkspaces",
      "commands.openPreview",
      "commands.restartServer",
      "description",
      "displayName",
      "semanticTokenModifiers.architecture",
      "semanticTokenModifiers.data",
      "semanticTokenModifiers.physical",
      "semanticTokenTypes.attributeKeyword",
      "semanticTokenTypes.declarationKeyword",
      "semanticTokenTypes.declaredId",
      "semanticTokenTypes.fixedValue",
      "semanticTokenTypes.reference",
      "semanticTokenTypes.unresolvedReference",
    ]);
    expect(Object.keys(manifestNls("en"))).toEqual(placeholders);
    expect(Object.keys(manifestNls("de"))).toEqual(placeholders);
  });

  test("pins @types/vscode to the engine's minimum, so no newer API slips in", () => {
    const minimum = /^\^(\d+\.\d+)\.\d+$/.exec(manifest.engines.vscode)?.[1];
    expect(minimum).toBeDefined();
    expect(manifest.devDependencies["@types/vscode"]).toBe(`~${minimum}.0`);
  });

  test("pins @types/node and lib to Node 20, the extension host of the engine minimum", () => {
    expect(manifest.devDependencies["@types/node"]).toMatch(/^~20\.\d+\.\d+$/);
    const tsconfig = JSON.parse(readFileSync(new URL("../tsconfig.json", import.meta.url), "utf8"));
    // ES2024.String (`isWellFormed`, used by packages/dsl) is in Node 20 (V8 11.3), the rest
    // of ES2024 is not.
    expect(tsconfig.compilerOptions.lib).toEqual(["ES2023", "ES2024.String", "DOM"]);
  });

  test("the language configuration has the DSL's comments, brackets and pairs", () => {
    expect(languageConfiguration).toEqual({
      comments: { lineComment: "//", blockComment: ["/*", "*/"] },
      brackets: [["{", "}"]],
      autoClosingPairs: [
        { open: "{", close: "}" },
        { open: '"', close: '"', notIn: ["string", "comment"] },
      ],
      surroundingPairs: [
        ["{", "}"],
        ['"', '"'],
      ],
    });
  });
});
