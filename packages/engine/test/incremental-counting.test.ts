import type * as Bpmn from "@c4visual/bpmn";
import type * as Dsl from "@c4visual/dsl";
import { type CompileResult, compile, createCompiler } from "@c4visual/engine";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { readExample } from "./helpers";

// What the incremental compiler rebuilds: only the partial models of the files the session
// relinked, and a BPMN file only when its content changed. `buildPartialModel` and `parseBpmn` are
// wrapped to count their calls; they still do the real work, so every result is checked against
// `compile()` as well. The example is loaded once, in `beforeAll`, and each case runs at most one
// `compile()` of the files for comparison.

const calls = vi.hoisted(() => ({ partials: [] as string[], bpmn: 0 }));

vi.mock("@c4visual/dsl", async (importOriginal) => {
  const actual = await importOriginal<typeof Dsl>();
  return {
    ...actual,
    buildPartialModel: (file: Parameters<typeof actual.buildPartialModel>[0]) => {
      calls.partials.push(file.file);
      return actual.buildPartialModel(file);
    },
  };
});

vi.mock("@c4visual/bpmn", async (importOriginal) => {
  const actual = await importOriginal<typeof Bpmn>();
  return {
    ...actual,
    parseBpmn: (xml: string) => {
      calls.bpmn++;
      return actual.parseBpmn(xml);
    },
  };
});

const example = readExample();
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
/**
 * A department file nothing refers into: a local tool of Vertrieb. It sorts after vertrieb.c4v,
 * so the references to `vertrieb` keep resolving there (spec §4).
 */
const TOOLS = "departments/vertrieb/werkzeuge.c4v";
const O2C_BPMN = "departments/vertrieb/processes/order-to-cash.bpmn";
const SOURCE_FILES = [...example.keys()].filter((path) => path.endsWith(".c4v"));

function text(path: string): string {
  const content = example.get(path);
  if (content === undefined) throw new Error(`no example file ${path}`);
  return content;
}

function tools(description: string): string {
  return [
    "department vertrieb {",
    '  local system preisliste "Preisliste (Excel)" {',
    `    description "${description}"`,
    "  }",
    "}",
    "",
  ].join("\n");
}

describe("an edit rebuilds only what it touches", () => {
  const compiler = createCompiler();
  const files = new Map(example);
  /** The files the session relinked in the last update. */
  let relinked: readonly string[] = [];
  compiler.session.onLinked((result) => {
    relinked = result.relinked;
  });

  /** What `load` returned and what it built. */
  let loaded: CompileResult;
  let loadCounted: { partials: string[]; bpmn: number };
  beforeAll(async () => {
    calls.partials = [];
    calls.bpmn = 0;
    loaded = await compiler.load(example);
    loadCounted = { partials: [...calls.partials], bpmn: calls.bpmn };
  });

  /** Applies a change without checking it, for a case that only sets the stage. */
  async function prepare(upsert: Record<string, string>): Promise<void> {
    for (const [path, content] of Object.entries(upsert)) files.set(path, content);
    await compiler.update({ upsert: Object.entries(upsert) });
  }

  /** Applies a change, checks the result against `compile` and returns what it rebuilt. */
  async function step(upsert: Record<string, string>) {
    calls.partials = [];
    calls.bpmn = 0;
    for (const [path, content] of Object.entries(upsert)) files.set(path, content);
    const result = await compiler.update({ upsert: Object.entries(upsert) });
    const counted = { partials: [...calls.partials], bpmn: calls.bpmn };
    expect(result).toStrictEqual(await compile(files));
    return counted;
  }

  test("load builds every partial model and parses the linked BPMN file", () => {
    expect([...loadCounted.partials].sort()).toEqual([...SOURCE_FILES].sort());
    expect(loadCounted.bpmn).toBe(1);
  });

  test("load returns what compile() returns", async () => {
    expect(loaded).toStrictEqual(await compile(example));
  });

  test("an edit in a department file nothing refers into rebuilds only its partial model", async () => {
    await prepare({ [TOOLS]: tools("Preise je Kunde") });
    expect(await step({ [TOOLS]: tools("Preise je Kunde und Jahr") })).toEqual({
      partials: [TOOLS],
      bpmn: 0,
    });
    expect(relinked).toEqual([TOOLS]);
  });

  test("an edit in a department file others refer into: its partial model and theirs", async () => {
    const edited = text(VERTRIEB).replace(
      'description "Vertrieb von Komponenten und Ersatzteilen"',
      'description "Vertrieb von Komponenten"',
    );
    expect(edited).not.toBe(text(VERTRIEB));
    const counted = await step({ [VERTRIEB]: edited });
    // The catalog files refer to Vertrieb's roles and Geschäftsführung's report to its measure
    // and the department (spec 1.1); the other departments stay as they were.
    expect(relinked).toEqual([
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      "catalog/systems.c4v",
      "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
      VERTRIEB,
    ]);
    expect(counted).toEqual({ partials: relinked, bpmn: 0 });
  });

  test("an unchanged text rebuilds nothing", async () => {
    expect(await step({ [O2C_BPMN]: text(O2C_BPMN) })).toEqual({ partials: [], bpmn: 0 });
  });

  test("a BPMN edit parses that file again and rebuilds no partial model", async () => {
    const edited = text(O2C_BPMN).replace('name="Angebot erstellen"', 'name="Angebot schreiben"');
    expect(edited).not.toBe(text(O2C_BPMN));
    expect(await step({ [O2C_BPMN]: edited })).toEqual({ partials: [], bpmn: 1 });
  });
});
