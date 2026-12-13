import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { SEMANTIC_TOKENS_LEGEND } from "@c4visual/dsl/semantic-tokens";
import { describe, expect, test } from "vitest";
import { manifestNls, nlsPlaceholders } from "../packaging/nls";
import { MAX_TAGS, vsixTags } from "../packaging/vsix";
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

  // The listing on the Visual Studio Marketplace and Open VSX (ADR-0047): both read it from the
  // .vsix, so everything they show comes from here and README.md.
  test("carries the registries' listing: id, icon, links, categories, keywords, banner", () => {
    expect(`${manifest.publisher}.${manifest.name}`).toBe("c4visual.c4visual-vscode");
    // A PNG of at least 128 × 128 pixels, square (the Marketplace refuses an SVG icon).
    expect(manifest.icon).toBe("media/icon.png");
    const icon = readFileSync(new URL(`../${manifest.icon}`, import.meta.url));
    expect([...icon.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const [width, height] = [icon.readUInt32BE(16), icon.readUInt32BE(20)];
    expect(width).toBe(height);
    expect(width).toBeGreaterThanOrEqual(128);
    expect(manifest.repository).toEqual({
      type: "git",
      url: "https://github.com/c4visual/c4visual.git",
      directory: "apps/vscode",
    });
    expect(manifest.bugs).toEqual({ url: "https://github.com/c4visual/c4visual/issues" });
    // The guide the details page links (scripts/docs.test.mjs checks its heading there).
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toContain(`(${manifest.homepage})`);
    // VS Code's own category names only.
    const categories = [
      "AI",
      "Azure",
      "Chat",
      "Data Science",
      "Debuggers",
      "Education",
      "Extension Packs",
      "Formatters",
      "Keymaps",
      "Language Packs",
      "Linters",
      "Machine Learning",
      "Notebooks",
      "Other",
      "Programming Languages",
      "SCM Providers",
      "Snippets",
      "Testing",
      "Themes",
      "Visualization",
    ];
    expect(manifest.categories.filter((category) => !categories.includes(category))).toEqual([]);
    expect(manifest.categories).toContain("Programming Languages");
    expect(manifest.keywords).toEqual(manifest.keywords.map((keyword) => keyword.toLowerCase()));
    expect(new Set(manifest.keywords).size).toBe(manifest.keywords.length);
    expect(vsixTags(manifest as never).length).toBeLessThanOrEqual(MAX_TAGS);
    expect(manifest.galleryBanner.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(["dark", "light"]).toContain(manifest.galleryBanner.theme);
  });

  test("README.md, the details page, links and shows only absolute https addresses, no SVG", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const targets = [...readme.matchAll(/!?\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)].map(([, url]) => url);
    expect(targets.length).toBeGreaterThan(0);
    for (const url of targets) expect(url, url).toMatch(/^https:\/\//);
    for (const [, url] of readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g))
      expect(url, url).not.toMatch(/\.svg(?:$|[?#])/i);
    expect(readme).not.toMatch(/<img\b/i);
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
