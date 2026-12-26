import { MAX_DOCUMENT_BYTES } from "@c4visual/model";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, EXAMPLE_FILES, exampleContext } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

const EINKAUF = "departments/einkauf/einkauf.c4v";

describe("validate_dsl", () => {
  test("an unchanged file is valid and reports its own findings", async () => {
    const content = EXAMPLE_FILES.get(EINKAUF) as string;
    const { json } = await session.call("validate_dsl", { files: [{ path: EINKAUF, content }] });
    expect(json).toMatchObject({
      ref: "main",
      valid: true,
      counts: { error: 0, warning: 15, info: 13 },
      resolved: 0,
      total: 3,
    });
    expect(
      json.diagnostics.map((d: { code: string; file: string }) => `${d.code} ${d.file}`).sort(),
    ).toEqual([`C4V-IF-002 ${EINKAUF}`, `C4V-LOC-001 ${EINKAUF}`, `C4V-LOC-001 ${EINKAUF}`]);
  });

  test("a new interface closes the Medienbruch without saving anything", async () => {
    const ctx = exampleContext();
    const local = await connect(ctx);
    const { json } = await local.call("validate_dsl", {
      files: [
        {
          path: "catalog/angebote.c4v",
          content: [
            'interface crm_erp_angebot crm -> erp "Angebotsübernahme" {',
            "  protocol rest",
            "  carries angebot",
            "  owner it",
            "}",
            "",
          ].join("\n"),
        },
      ],
    });
    const after = await local.call("list_diagnostics", { code: ["C4V-PR-003"] });
    await local.close();
    expect(json).toMatchObject({ valid: true, resolved: 1, total: 0, diagnostics: [] });
    expect(json.counts).toEqual({ error: 0, warning: 14, info: 13 });
    expect(ctx.compiledRefs).toContain("overlay:main");
    // The ref itself is unchanged.
    expect(after.json.total).toBe(1);
  });

  test("a syntax error makes it invalid, with a localized message and line", async () => {
    const german = await connect(exampleContext({ locale: "de" }));
    const { json } = await german.call("validate_dsl", {
      files: [{ path: EINKAUF, content: 'department einkauf "Einkauf" {\n  role {\n}\n' }],
    });
    await german.close();
    expect(json.valid).toBe(false);
    expect(json.counts.error).toBeGreaterThan(0);
    const syntax = json.diagnostics.find((d: { code: string }) => d.code === "C4V-SYN-001");
    expect(syntax).toMatchObject({ severity: "error", file: EINKAUF, line: 2 });
    expect(syntax.message).toMatch(/^Syntaxfehler/);
    // The local elements and their findings are gone with the old content.
    expect(json.resolved).toBeGreaterThanOrEqual(3);
  });

  test("findings the change introduces elsewhere are listed too", async () => {
    // Dropping the IT department breaks every `owner it` in the catalog.
    const { json } = await session.call("validate_dsl", {
      files: [{ path: "departments/it/it.c4v", content: "// IT moved out\n" }],
    });
    expect(json.valid).toBe(false);
    const files = new Set(json.diagnostics.map((d: { file?: string }) => d.file));
    expect([...files].some((file) => String(file).startsWith("catalog/"))).toBe(true);
    expect(json.total).toBe(json.diagnostics.length);
  });

  test("files outside the workspace layout are listed as ignored, a .c4v one with FILE-006", async () => {
    const { json } = await session.call("validate_dsl", {
      files: [
        { path: "notes/ideas.c4v", content: "system x {}\n" },
        { path: "notes/ideas.md", content: "# Ideen\n" },
      ],
    });
    expect(json).toMatchObject({
      valid: true,
      ignored: ["notes/ideas.c4v", "notes/ideas.md"],
      total: 1,
      diagnostics: [
        {
          code: "C4V-FILE-006",
          severity: "warning",
          file: "notes/ideas.c4v",
          line: 1,
          params: { file: "notes/ideas.c4v" },
        },
      ],
    });
  });

  test("the text of a document goes to the compile, whole up to 1 MiB, and is not ignored", async () => {
    const ctx = exampleContext();
    const overlays: ReadonlyMap<string, string>[] = [];
    const local = await connect({
      ...ctx,
      compileOverlay(ref, files, deleted) {
        overlays.push(files);
        return ctx.compileOverlay(ref, files, deleted);
      },
    });
    const path = "departments/einkauf/bestellen.md";
    const content = "x".repeat(MAX_DOCUMENT_BYTES);
    const { json } = await local.call("validate_dsl", { files: [{ path, content }] });
    await local.close();
    expect(json).toMatchObject({ valid: true, total: 0, resolved: 0 });
    expect(json).not.toHaveProperty("ignored");
    expect(overlays).toEqual([new Map([[path, content]])]);
  });

  test("a document above 1 MiB answers too_large; other files keep 1,000,000 characters", async () => {
    const ctx = exampleContext();
    const local = await connect(ctx);
    const validate = (path: string, content: string) =>
      local.call("validate_dsl", { files: [{ path, content }] });
    // Fewer characters than the limit, more bytes.
    const bytes = await validate("catalog/gross.md", "ä".repeat(MAX_DOCUMENT_BYTES / 2 + 1));
    const dsl = await validate("catalog/gross.c4v", "x".repeat(1_000_001));
    await local.close();
    expect(bytes.json.error).toEqual({
      code: "too_large",
      message:
        'The text of the document "catalog/gross.md" is too large: at most 1048576 bytes (1 MB) are allowed.',
    });
    expect(dsl.text).toMatch(/Input validation error/);
    expect(ctx.compiledRefs).toEqual([]);
  });

  test.each([
    ["../outside.c4v"],
    ["/catalog/systems.c4v"],
    ["catalog\\systems.c4v"],
    ["C:/catalog/systems.c4v"],
    ["catalog//systems.c4v"],
    ["catalog/./systems.c4v"],
    [".git/config"],
    ["departments/einkauf/.GIT/einkauf.c4v"],
  ])("rejects the unsafe path %s", async (path) => {
    const { json } = await session.call("validate_dsl", { files: [{ path, content: "" }] });
    expect(json.error.code).toBe("invalid_path");
  });

  test("rejects a path given twice", async () => {
    const file = { path: EINKAUF, content: "" };
    const { json } = await session.call("validate_dsl", { files: [file, file] });
    expect(json.error).toMatchObject({
      code: "invalid_path",
      message: expect.stringMatching(/twice/),
    });
  });

  test("the ref moving between the two compiles gives ref_changed, never a mixed comparison", async () => {
    const ctx = exampleContext();
    const moved = await connect({
      ...ctx,
      async compileOverlay(ref, files, deleted) {
        const result = await ctx.compileOverlay(ref, files, deleted);
        return result && !("refused" in result) ? { ...result, commit: "0".repeat(40) } : result;
      },
    });
    const content = EXAMPLE_FILES.get(EINKAUF) as string;
    const { json } = await moved.call("validate_dsl", { files: [{ path: EINKAUF, content }] });
    await moved.close();
    expect(json.error).toMatchObject({
      code: "ref_changed",
      message: expect.stringMatching(/validate_dsl/),
    });
  });

  test("needs at least one file", async () => {
    const outcome = await session.call("validate_dsl", { files: [] });
    expect(outcome.isError).toBe(true);
  });
});
