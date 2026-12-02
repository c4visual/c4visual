import { createWorkspaceSession, type WorkspaceLinkResult } from "@c4visual/dsl";
import { type CompileResult, compile, createCompiler } from "@c4visual/engine";
import { beforeAll, describe, expect, test } from "vitest";
import { fileSet, readExample, summary } from "./helpers";

// The incremental compiler on a scripted sequence of edits on the example: after every step its
// result deep-equals a full `compile()` of the current files
// and survives a JSON round trip. Scripted edits, no fuzzing. The load and the full compile
// of the example run once for the file, in `beforeAll`: the cold start is paid there, and the load's
// cases each check one thing.

const example = readExample();

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const O2C_BPMN = "departments/vertrieb/processes/order-to-cash.bpmn";
const CONFIG = "c4visual.json";
/** Sorts before `catalog/systems.c4v`, so its `dms` comes first and takes over (C4V-ID-001). */
const ARCHIVE = "catalog/archive.c4v";
const ARCHIVE_TEXT = 'system dms "Altes DMS" {\n  owner it\n}\n';
/** A `.c4v` file outside `catalog/` and `departments/<id>/`: ignored. */
const STRAY = "notes/draft.c4v";

function text(path: string): string {
  const content = example.get(path);
  if (content === undefined) throw new Error(`no example file ${path}`);
  return content;
}

function replaced(content: string, search: string, replacement: string): string {
  expect(content).toContain(search);
  return content.replace(search, replacement);
}

function codes(result: CompileResult): string[] {
  return [...new Set(result.diagnostics.map((diagnostic) => diagnostic.code))].sort();
}

describe("a scripted sequence of edits on the example", () => {
  const compiler = createCompiler();
  const files = new Map(example);
  let first: CompileResult;
  let compiled: CompileResult;
  let loadedFiles: ReadonlyMap<string, string>;

  beforeAll(async () => {
    first = await compiler.load(example);
    loadedFiles = new Map(compiler.files());
    compiled = await compile(example);
  });

  /** Applies a change to the compiler and to `files`, and checks the result against `compile`. */
  async function step(upsert: Record<string, string>, deleted: string[] = []) {
    for (const path of deleted) files.delete(path);
    for (const [path, content] of Object.entries(upsert)) files.set(path, content);
    const result = await compiler.update({ upsert: Object.entries(upsert), delete: deleted });
    await expectCompiled(result);
    return result;
  }

  async function expectCompiled(result: CompileResult) {
    expect(compiler.files()).toStrictEqual(files);
    expect(result).toStrictEqual(await compile(files));
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
  }

  test("load keeps the example's files", () => {
    expect(loadedFiles).toStrictEqual(example);
  });

  test("load compiles the example as compile() does", () => {
    expect(first).toStrictEqual(compiled);
  });

  test("the load's result survives a JSON round trip", () => {
    expect(JSON.parse(JSON.stringify(first))).toStrictEqual(first);
  });

  test("the example loads without errors", () => {
    expect(first.stats.diagnostics.error).toBe(0);
  });

  test("an unchanged file changes nothing", async () => {
    expect(await step({ [VERTRIEB]: text(VERTRIEB) })).toStrictEqual(first);
  });

  test("DSL edit: a reference to another system", async () => {
    const result = await step({
      [EINKAUF]: replaced(text(EINKAUF), "uses erp.einkauf, dms", "uses erp.vertrieb, dms"),
    });
    expect(result).not.toStrictEqual(first);
  });

  test("DSL edit: a syntax error and the references it breaks, then fixed", async () => {
    const broken = await step({
      [VERTRIEB]: replaced(text(VERTRIEB), 'process o2c "Order-to-Cash"', 'process "Order"'),
    });
    expect(codes(broken)).toContain("C4V-SYN-001");
    await step({ [VERTRIEB]: text(VERTRIEB) });
  });

  test("BPMN edit: a renamed task is the step's name", async () => {
    const result = await step({
      [O2C_BPMN]: replaced(text(O2C_BPMN), 'name="Angebot erstellen"', 'name="Angebot schreiben"'),
    });
    const o2c = result.model.elements["process:o2c"];
    expect(o2c?.kind === "process" && o2c.steps[0]).toMatchObject({
      id: "Task_Angebot",
      name: "Angebot schreiben",
    });
  });

  test("BPMN edit: an unreadable file (C4V-PR-007), then fixed", async () => {
    const broken = await step({ [O2C_BPMN]: "<bpmn:definitions" });
    expect(codes(broken)).toContain("C4V-PR-007");
    expect(broken.stepSequences).toStrictEqual({});
    await step({ [O2C_BPMN]: text(O2C_BPMN) });
  });

  test("add and delete a .c4v file: an earlier duplicate (C4V-ID-001), and back", async () => {
    const added = await step({ [ARCHIVE]: ARCHIVE_TEXT });
    expect(added.diagnostics).toContainEqual(
      expect.objectContaining({ code: "C4V-ID-001", target: "element:dms" }),
    );
    await step({}, [ARCHIVE]);
  });

  test("delete and restore a referenced department file (C4V-REF-001)", async () => {
    const LOGISTIK = "departments/logistik/logistik.c4v";
    const deleted = await step({}, [LOGISTIK]);
    expect(codes(deleted)).toContain("C4V-REF-001");
    await step({ [LOGISTIK]: text(LOGISTIK) });
  });

  test("delete and restore the BPMN file (C4V-PR-001)", async () => {
    const deleted = await step({}, [O2C_BPMN]);
    expect(codes(deleted)).toContain("C4V-PR-001");
    await step({ [O2C_BPMN]: text(O2C_BPMN) });
  });

  test("ignored files: a stray .c4v file and the README", async () => {
    const result = await step({
      [STRAY]: ARCHIVE_TEXT,
      "README.md": `${text("README.md")}\nMore notes.\n`,
    });
    expect(result.stats.files.ignored).toBe(2);
    await step({ "README.md": text("README.md") }, [STRAY]);
  });

  test("dslVersion broken, edits meanwhile, and fixed", async () => {
    const broken = await step({ [CONFIG]: '{ "dslVersion": "1" }' });
    expect(summary(broken.diagnostics)).toEqual(["error C4V-FILE-005 - @c4visual.json:0:2-0:14"]);
    // While the version is broken, edits go on: DSL and BPMN.
    await step({ [ARCHIVE]: ARCHIVE_TEXT });
    await step({
      [O2C_BPMN]: replaced(text(O2C_BPMN), 'name="Auftrag erfassen"', 'name="Auftrag anlegen"'),
    });
    const missing = await step({}, [CONFIG]);
    expect(codes(missing)).toEqual(["C4V-FILE-005"]);
    const fixed = await step({ [CONFIG]: text(CONFIG) });
    expect(fixed.diagnostics).toContainEqual(
      expect.objectContaining({ code: "C4V-ID-001", target: "element:dms" }),
    );
  });

  test("every edit reverted: the first result again", async () => {
    const result = await step({ [EINKAUF]: text(EINKAUF), [O2C_BPMN]: text(O2C_BPMN) }, [ARCHIVE]);
    expect(result).toStrictEqual(first);
  });

  test("load replaces the workspace", async () => {
    const small = fileSet({ "catalog/systems.c4v": 'system crm "CRM" {}\n' });
    files.clear();
    for (const [path, content] of small) files.set(path, content);
    await expectCompiled(await compiler.load(small));
    files.clear();
    for (const [path, content] of example) files.set(path, content);
    expect(await compiler.load(example)).toStrictEqual(first);
  });
});

describe("a changed `partOf` header that a hop in another file goes through", () => {
  // The measure's file refers only into `a.c4v` and `b.c4v`; the line whose header changes is in
  // `c.c4v`, and no exported name changes (spec §4: a hop reaches the header's fields).
  const LINE = "catalog/c.c4v";
  const files = fileSet({
    "catalog/a.c4v":
      'transactionData auftrag "A" {\n  field nummer "N" { key }\n  field waehrung "W" { type code }\n}\n' +
      'transactionData bestellung "B" {\n  field nummer "N" { key }\n}\n',
    "catalog/b.c4v":
      'transactionData lieferposition "L" {\n  field pos "P" { key }\n' +
      '  field auftragspos "AP" { references auftragsposition }\n' +
      '  field menge "M" { type quantity }\n}\n',
    [LINE]:
      'transactionData auftragsposition "AP" {\n  partOf auftrag\n  field pos "P" { key }\n}\n',
    "departments/vertrieb/vertrieb.c4v":
      'department vertrieb "Vertrieb" {\n  measure menge "Menge" {\n' +
      "    from lieferposition.menge\n    aggregation sum\n" +
      "    by lieferposition.auftragspos -> waehrung\n  }\n}\n",
  });

  test.each([
    ["another header", "partOf auftrag", "partOf bestellung"],
    ["the header removed", "  partOf auftrag\n", ""],
  ])("%s: the update equals compile() (C4V-REF-001 at the hop)", async (_, search, by) => {
    const compiler = createCompiler();
    const loaded = await compiler.load(files);
    expect(loaded).toStrictEqual(await compile(files));
    expect(codes(loaded)).not.toContain("C4V-REF-001");
    const line = replaced(files.get(LINE) ?? "", search, by);
    const result = await compiler.update({ upsert: [[LINE, line]] });
    expect(result).toStrictEqual(await compile(new Map([...files, [LINE, line]])));
    expect(codes(result)).toContain("C4V-REF-001");
  });
});

describe("createCompiler", () => {
  test("files() is a copy", async () => {
    const compiler = createCompiler();
    await compiler.load(fileSet({ "catalog/systems.c4v": 'system crm "CRM" {}\n' }));
    const files = compiler.files() as Map<string, string>;
    files.clear();
    expect([...compiler.files().keys()]).toEqual(["c4visual.json", "catalog/systems.c4v"]);
  });

  test("an update before any load starts from an empty workspace", async () => {
    const compiler = createCompiler();
    const files = fileSet({ "catalog/systems.c4v": 'system crm "CRM" {}\n' });
    expect(await compiler.update({ upsert: files })).toStrictEqual(await compile(files));
  });

  test("a path that is upserted and deleted is rejected, and nothing changes", async () => {
    const compiler = createCompiler();
    const files = fileSet({ "catalog/systems.c4v": 'system crm "CRM" {}\n' });
    await compiler.load(files);
    await expect(
      compiler.update({ upsert: [[ARCHIVE, ARCHIVE_TEXT]], delete: [ARCHIVE] }),
    ).rejects.toThrow(`${ARCHIVE} is both upserted and deleted`);
    expect(compiler.files()).toStrictEqual(files);
  });

  test("concurrent updates run one after another, in call order", async () => {
    const compiler = createCompiler();
    const base = fileSet({ "catalog/systems.c4v": 'system crm "CRM" {}\n' });
    const loading = compiler.load(base);
    const adding = compiler.update({ upsert: [[ARCHIVE, ARCHIVE_TEXT]] });
    const removing = compiler.update({ delete: [ARCHIVE] });
    const [loaded, added, removed] = await Promise.all([loading, adding, removing]);
    expect(loaded).toStrictEqual(await compile(base));
    expect(added).toStrictEqual(await compile(new Map([...base, [ARCHIVE, ARCHIVE_TEXT]])));
    expect(removed).toStrictEqual(loaded);
  });

  test("a given session links the .c4v files: the catalog and department ones only", async () => {
    const session = createWorkspaceSession();
    const links: WorkspaceLinkResult[] = [];
    session.onLinked((result) => links.push(result));
    const compiler = createCompiler({ session });
    expect(compiler.session).toBe(session);
    const files = fileSet({ "catalog/systems.c4v": 'system crm "CRM" {}\n', [STRAY]: "oops" });
    expect(await compiler.load(files)).toStrictEqual(await compile(files));
    expect(links.at(-1)?.linked.files.map(({ file }) => file)).toEqual(["catalog/systems.c4v"]);
  });
});
