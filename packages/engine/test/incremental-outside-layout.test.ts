import {
  createC4visualServices,
  createWorkspaceSession,
  workspaceDocumentUri,
} from "@c4visual/dsl";
import { type CompileResult, compile, createCompiler } from "@c4visual/engine";
import { describe, expect, test } from "vitest";

// A `.c4v` file outside the layout (C4V-FILE-006, spec §3) through the incremental compiler:
// added, edited, moved into the layout and back, removed. After every step the result deep-equals
// `compile()` of the current files (#356). On a language server's shared services the server
// builds a document for such a file too (an open buffer, a file event): `otherCaller` does what it
// does, and the compile still ignores the file.

const CONFIG = '{ "dslVersion": "0" }\n';
const SYSTEMS = "catalog/systems.c4v";
/** `notiz` is declared outside the layout only: C4V-REF-001. */
const SYSTEMS_TEXT = 'system erp "ERP" {}\ninterface erp_notiz erp -> notiz "Notizen" {}\n';
const NOTES = "notes.c4v";
/** A second `erp` (C4V-ID-001) and a system without an owner that nothing uses, were it compiled. */
const NOTES_TEXT = 'system notiz "Notiz" {}\nsystem erp "Zweites ERP" {}\n';
const DRAFT = "departments/draft.c4v";
const MOVED = "catalog/0-notes.c4v";

type Shared = ReturnType<typeof createC4visualServices>["shared"];

/** Builds or deletes a document as a language server does: not through the compiler. */
async function otherCaller(shared: Shared, path: string, text: string | undefined): Promise<void> {
  const uri = workspaceDocumentUri(path);
  const documents = shared.workspace.LangiumDocuments;
  await shared.workspace.WorkspaceLock.write(async (token) => {
    if (text === undefined) {
      await shared.workspace.DocumentBuilder.update([], [uri], token);
      return;
    }
    if (documents.hasDocument(uri)) documents.deleteDocument(uri);
    const document = shared.workspace.LangiumDocumentFactory.fromString(text, uri);
    documents.addDocument(document);
    await shared.workspace.DocumentBuilder.build([document], { validation: false }, token);
  });
}

function codesOf(result: CompileResult, file: string): string[] {
  return result.diagnostics
    .filter((diagnostic) => diagnostic.source?.file === file)
    .map((diagnostic) => diagnostic.code);
}

describe.each([
  ["on its own services", false],
  ["beside a language server's documents on shared services", true],
])("a .c4v file outside the layout, %s", (_name, serverBuilds) => {
  const { shared } = createC4visualServices();
  shared.workspace.DocumentBuilder.updateBuildOptions = { validation: false };
  const compiler = createCompiler({ session: createWorkspaceSession({ shared }) });
  const files = new Map<string, string>();

  /** Applies a change to the compiler (and as the server would), and checks it against `compile`. */
  async function step(upsert: Record<string, string>, deleted: string[] = []) {
    for (const path of deleted) files.delete(path);
    for (const [path, content] of Object.entries(upsert)) files.set(path, content);
    if (serverBuilds) {
      for (const path of deleted) await otherCaller(shared, path, undefined);
      for (const [path, content] of Object.entries(upsert)) {
        if (path.endsWith(".c4v")) await otherCaller(shared, path, content);
      }
    }
    const result = await compiler.update({ upsert: Object.entries(upsert), delete: deleted });
    expect(compiler.files()).toStrictEqual(files);
    expect(result).toStrictEqual(await compile(files));
    return result;
  }

  test("loaded with the workspace it is C4V-FILE-006, and its declarations are unknown", async () => {
    const loaded = new Map([
      ["c4visual.json", CONFIG],
      [SYSTEMS, SYSTEMS_TEXT],
      [NOTES, NOTES_TEXT],
    ]);
    for (const [path, content] of loaded) files.set(path, content);
    const result = await compiler.load(loaded);

    expect(result).toStrictEqual(await compile(files));
    expect(codesOf(result, NOTES)).toEqual(["C4V-FILE-006"]);
    expect(codesOf(result, SYSTEMS)).toContain("C4V-REF-001");
    expect(Object.keys(result.model.elements)).toEqual(["element:erp", "interface:erp_notiz"]);
  });

  test("edited, it stays ignored", async () => {
    const result = await step({ [NOTES]: `${NOTES_TEXT}system zettel "Zettel" {}\n` });

    expect(codesOf(result, NOTES)).toEqual(["C4V-FILE-006"]);
    expect(codesOf(result, SYSTEMS)).toContain("C4V-REF-001");
  });

  test("an edit of a layout file beside it compiles as a fresh compile does", async () => {
    await step({ [SYSTEMS]: `${SYSTEMS_TEXT}system mes "MES" {}\n` });
    await step({ [SYSTEMS]: SYSTEMS_TEXT });
  });

  test("a new one is ignored", async () => {
    const result = await step({ [DRAFT]: 'system entwurf "Entwurf" {}\n' });

    expect(codesOf(result, DRAFT)).toEqual(["C4V-FILE-006"]);
  });

  test("moved into the layout it is compiled", async () => {
    const result = await step({ [MOVED]: NOTES_TEXT }, [NOTES]);

    expect(codesOf(result, SYSTEMS)).not.toContain("C4V-REF-001");
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("C4V-ID-001");
    expect(Object.keys(result.model.elements)).toContain("element:notiz");
  });

  test("moved back it is ignored again", async () => {
    const result = await step({ [NOTES]: NOTES_TEXT }, [MOVED]);

    expect(codesOf(result, NOTES)).toEqual(["C4V-FILE-006"]);
    expect(Object.keys(result.model.elements)).not.toContain("element:notiz");
  });

  test("removed, its finding goes", async () => {
    const result = await step({}, [NOTES, DRAFT]);

    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("C4V-FILE-006");
  });
});
