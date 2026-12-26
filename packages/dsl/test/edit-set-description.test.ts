import { readdirSync, readFileSync } from "node:fs";
import type { EditOperation, ElementKey } from "@c4visual/model";
import { AstUtils } from "langium";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  createWorkspaceEdit,
  elementKeyOf,
  findDeclaration,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { type Plan, roundTrip, type SyncPlan } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

/** A plan of one operation; throws on a failure. */
function planned(operation: EditOperation): SyncPlan {
  return (linked) => {
    const result = planOperation(linked, operation);
    if (isEditFailure(result)) throw new Error(`${operation.op}: ${result.reason}`);
    return result;
  };
}

function setDescription(element: ElementKey, description: string | null): SyncPlan {
  return planned({ op: "setDescription", element, description });
}

/** The description the builder reads for `key` (every element kind has one). */
function descriptionOf(linked: LinkedWorkspace, key: ElementKey): unknown {
  for (const partial of buildPartialModels(linked)) {
    const element = partial.elements.find((candidate) => candidate.key === key);
    if (element !== undefined) return (element as { description?: string }).description;
  }
  throw new Error(`no element ${key}`);
}

/** Runs the plan on one file and returns its new text. */
async function editFile(
  text: string,
  plan: Plan,
  file = "catalog/systems.c4v",
  extra: Readonly<Record<string, string>> = {},
): Promise<string> {
  const result = await roundTrip({ ...extra, [file]: text }, plan);
  return result.files[file] ?? "";
}

const MULTILINE = 'Erste Zeile\nZweite Zeile mit "Zitat"';

describe("setDescription", () => {
  test("replaces the value of the description", async () => {
    const text = 'system erp "ERP" {\n  description "Alt" // bleibt\n  category erp\n}\n';
    expect(await editFile(text, setDescription("element:erp", "Neu"))).toBe(
      'system erp "ERP" {\n  description "Neu" // bleibt\n  category erp\n}\n',
    );
  });

  test("writes a value with line breaks as a text block, one level deeper", async () => {
    const text = 'system erp "ERP" {\n\tdescription "Alt"\n}\n';
    expect(await editFile(text, setDescription("element:erp", MULTILINE))).toBe(
      'system erp "ERP" {\n\tdescription """\n\t\tErste Zeile\n\t\tZweite Zeile mit "Zitat"\n\t\t"""\n}\n',
    );
  });

  test("inserts the description as the first statement, above the first child's comments", async () => {
    const text =
      'system erp "ERP" {\n    // Kategorie\n    category erp\n    module pps "PPS"\n}\n';
    expect(await editFile(text, setDescription("element:erp", "Neu"))).toBe(
      'system erp "ERP" {\n    description "Neu"\n    // Kategorie\n    category erp\n    module pps "PPS"\n}\n',
    );
  });

  test("inserts into empty, one-line and brace-less declarations", async () => {
    expect(await editFile('system erp "ERP" {}\n', setDescription("element:erp", "Neu"))).toBe(
      'system erp "ERP" { description "Neu" }\n',
    );
    expect(
      await editFile('system erp "ERP" { category erp }\n', setDescription("element:erp", "Neu")),
    ).toBe('system erp "ERP" { description "Neu" category erp }\n');
    expect(
      await editFile(
        'system erp "ERP" {\n  module pps "PPS" // Planung\n}\n',
        setDescription("element:erp.pps", "Neu"),
      ),
    ).toBe('system erp "ERP" {\n  module pps "PPS" {\n    description "Neu"\n  } // Planung\n}\n');
  });

  test("inserts a text block into a brace-less interface", async () => {
    const text = 'system a "A" {}\nsystem b "B" {}\ninterface a_b a -> b "A nach B"\n';
    const file = "catalog/interfaces.c4v";
    expect(await editFile(text, setDescription("interface:a_b", MULTILINE), file)).toBe(
      'system a "A" {}\nsystem b "B" {}\ninterface a_b a -> b "A nach B" {\n  description """\n    Erste Zeile\n    Zweite Zeile mit "Zitat"\n    """\n}\n',
    );
  });

  test("removes the description with its trailing comment; comments above stay", async () => {
    const text = 'system erp "ERP" {\n  // Doku\n  description "Alt" // weg\n  category erp\n}\n';
    expect(await editFile(text, setDescription("element:erp", null))).toBe(
      'system erp "ERP" {\n  // Doku\n  category erp\n}\n',
    );
    expect(
      await editFile('system erp "ERP" { description "Alt" }', setDescription("element:erp", null)),
    ).toBe('system erp "ERP" { }');
  });

  test("edits the first of repeated descriptions and removes them all", async () => {
    const text = 'system erp "ERP" {\n  description "Eins"\n  description "Zwei"\n}\n';
    expect(await editFile(text, setDescription("element:erp", "Neu"))).toBe(
      'system erp "ERP" {\n  description "Neu"\n  description "Zwei"\n}\n',
    );
    expect(await editFile(text, setDescription("element:erp", null))).toBe(
      'system erp "ERP" {\n}\n',
    );
  });

  test("changes nothing for the same value, however it is written, or nothing to remove", async () => {
    const linked = await link({
      "catalog/systems.c4v": `system erp "ERP" {\n  description """\n    ${MULTILINE.replace("\n", "\n    ")}\n    """\n}\nsystem crm "CRM" {}\n`,
    });
    const empty: WorkspaceEdit = { files: [], creates: [], deletes: [], renamedKeys: {} };
    const same = { op: "setDescription", element: "element:erp", description: MULTILINE } as const;
    expect(planOperation(linked, same)).toEqual(empty);
    expect(
      planOperation(linked, { op: "setDescription", element: "element:crm", description: null }),
    ).toEqual(empty);
  });

  test("keeps CRLF line breaks", async () => {
    const text = 'system erp "ERP" {\r\n  category erp\r\n}\r\n';
    expect(await editFile(text, setDescription("element:erp", MULTILINE))).toBe(
      'system erp "ERP" {\r\n  description """\r\n    Erste Zeile\r\n    Zweite Zeile mit "Zitat"\r\n    """\r\n  category erp\r\n}\r\n',
    );
  });

  test("edits a department's declaration block, not a contribution", async () => {
    const files = {
      "departments/einkauf/a-roles.c4v": 'department einkauf {\n  role einkaeufer "Einkäufer"\n}\n',
      "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {\n  partOf gf\n}\n',
      "departments/gf/gf.c4v": 'department gf "Geschäftsführung" {}\n',
    };
    const { edit, linked } = await roundTrip(files, setDescription("org:einkauf", "Neu"));
    expect(edit.files.map(({ file }) => file)).toEqual(["departments/einkauf/einkauf.c4v"]);
    expect(descriptionOf(linked, "org:einkauf")).toBe("Neu");
  });

  test("edits the first of duplicate declarations, the one the merge keeps", async () => {
    const files = {
      "catalog/a.c4v": 'system erp "ERP A" {}\n',
      "catalog/b.c4v": 'system erp "ERP B" {}\n',
    };
    const { edit } = await roundTrip(files, setDescription("element:erp", "Neu"));
    expect(edit.files.map(({ file }) => file)).toEqual(["catalog/a.c4v"]);
  });

  test("fails with not_found for an undeclared key or a department without declaration", async () => {
    const linked = await link({
      "departments/einkauf/einkauf.c4v": 'department einkauf {\n  role einkaeufer "Einkäufer"\n}\n',
    });
    for (const element of ["element:nope", "org:einkauf"] as const) {
      expect(planOperation(linked, { op: "setDescription", element, description: "x" })).toEqual({
        reason: "not_found",
        params: { element },
      });
    }
  });
});

describe("examples/muster-fertigung: setDescription on every keyed declaration", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => name.endsWith(".c4v"))
      .sort()
      .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
  );
  // Linked in `beforeAll`: a link at collection time would fail the whole file, outside
  // every test and hook timeout. The cases per file are named by the sources, before the link.
  let example: LinkedWorkspace;
  const keys = new Set<ElementKey>();
  /** The keys declared in each file, sorted. */
  const byFile = new Map<string, ElementKey[]>();
  /** The keys whose element has a description in the example. */
  const described = new Set<ElementKey>();
  beforeAll(async () => {
    example = await linkWorkspace(Object.entries(sources));
    for (const { ast } of example.files) {
      for (const node of AstUtils.streamAst(ast)) {
        const key = elementKeyOf(node);
        if (key !== undefined) keys.add(key);
      }
    }
    for (const key of [...keys].sort()) {
      const file = findDeclaration(example, key)?.file ?? "";
      byFile.set(file, [...(byFile.get(file) ?? []), key]);
    }
    for (const element of buildPartialModels(example).flatMap((partial) => partial.elements)) {
      if ((element as { description?: string }).description !== undefined) {
        described.add(element.key);
      }
    }
  });

  test("covers every kind of keyed declaration", () => {
    const kinds = new Set([...keys].map((key) => findDeclaration(example, key)?.node.$type));
    expect([...kinds].sort()).toEqual([
      "Actor",
      "Asset",
      "AttributeGroup",
      "Capability",
      "Column",
      "Company",
      "Component",
      "Container",
      "DataField",
      "Department",
      "Document",
      "Interface",
      "LegalEntity",
      "MasterData",
      "Measure",
      "Module",
      "Process",
      "Report",
      "Role",
      "Schema",
      "Site",
      "Stage",
      "System",
      "Table",
      "TransactionData",
      "ValueStream",
      "Zone",
    ]);
  });

  // Per file, one plan sets (or removes) the description of every declaration in it: each
  // operation is planned on its own, and the edits are joined (they must not overlap). A
  // description changes no reference, so the round trip needs only that file (the harness counts
  // new findings only); the model check covers every key.
  const hadDescription = (key: ElementKey) => described.has(key);

  test("replaces existing descriptions and inserts missing ones", () => {
    expect([...keys].filter(hadDescription).length).toBeGreaterThan(30);
    expect([...keys].filter((key) => !hadDescription(key)).length).toBeGreaterThan(30);
  });

  test("every file declares keys", () => {
    expect([...byFile.keys()].sort()).toEqual(Object.keys(sources));
  });

  test.each(Object.keys(sources))("%s: replace or insert, remove, insert", async (file) => {
    const fileKeys = byFile.get(file) ?? [];
    expect(fileKeys.length, file).toBeGreaterThan(0);
    const everyKey =
      (description: string | null): Plan =>
      (linked) =>
        createWorkspaceEdit({
          files: fileKeys.flatMap((key) => setDescription(key, description)(linked).files),
        });
    const files = { [file]: sources[file] ?? "" };
    const set = await roundTrip(files, everyKey("Neue Beschreibung"));
    const removed = await roundTrip(set.files, everyKey(null));
    const inserted = await roundTrip(removed.files, everyKey(MULTILINE));
    for (const key of fileKeys) {
      expect(descriptionOf(set.linked, key), key).toBe("Neue Beschreibung");
      expect(descriptionOf(removed.linked, key), key).toBeUndefined();
      expect(descriptionOf(inserted.linked, key), key).toBe(MULTILINE);
    }
  });
});
