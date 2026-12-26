import { readFileSync } from "node:fs";
import { diagnosticsDelta, type ModelDocument } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import * as ast from "../src/generated/ast.js";
import {
  createWorkspaceSession,
  type Diagnostic,
  isRenameFailure,
  type LinkedWorkspace,
  linkWorkspace,
  renameDeclaration,
  resolveReferenceText,
  workspaceDocumentUri,
} from "../src/index.js";
import { type DeclarationInfo, referenceAt, SYMBOL_KIND, semanticRoles } from "../src/lsp/index.js";
import { build, buildClean, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { fileOf, link, linkClean, only, summary, target, targets } from "./link-helpers.js";
import { type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// Documents (spec 1.6, ADR-0049): parsing, linking within the own department or the catalog, `kind`
// by place, the AST → model builder, the language server and the F2 rename. The files and steps a
// document names are checked by the rules of #556.

const SYSTEMS = "catalog/systems.c4v";
const GUIDES = "catalog/dokumente.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const EINKAUF_MORE = "departments/einkauf/dokumente.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    'system erp "ERP" {',
    '  module mm "Materialwirtschaft"',
    '  container app "App" {}',
    "}",
    'system wms "WMS" {}',
    // A system and an interface may share an id: the word `interface` says which is meant.
    'interface wms erp -> wms "Bestellungen" {}',
    "",
  ].join("\n"),
  [GUIDES]: [
    'document erp_fehler "Bekannte Fehler" {',
    "  kind system_guide",
    '  file "anleitungen/erp.md"',
    "  describes erp",
    "  describes erp.mm",
    "  describes wms",
    "  describes interface wms",
    "}",
    "",
  ].join("\n"),
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local system liste "Liste" {}',
    '  local interface export liste -> liste "Export" {}',
    '  role einkaeufer "Einkäufer"',
    '  process p2p "Beschaffung" {',
    '    step bestellen "Bestellen" {}',
    '    step "sid-4F2A" "Prüfen" {}',
    "  }",
    '  document bestellen "Bestellung anlegen" {',
    "    kind work_instruction",
    '    file "anleitungen/../anleitungen/bestellen.md"',
    '    describes p2p step "bestellen"',
    '    describes p2p step "sid-4F2A"',
    "    describes p2p",
    '    tags "ERP"',
    '    description "Kurz"',
    "  }",
    "}",
    "",
  ].join("\n"),
  [EINKAUF_MORE]: [
    "department einkauf {",
    '  document test "Testfall" {',
    "    kind test_case",
    '    url "https://dms.example/1"',
    "    describes p2p",
    "  }",
    "}",
    "",
  ].join("\n"),
  [LOGISTIK]: 'department logistik "Logistik" {\n  process versand "Versand" {}\n}\n',
};

/** The workspace with a document of Einkauf that holds `body` (from line 1, column 4). */
const inDepartment = (body: string): Readonly<Record<string, string>> => ({
  ...FILES,
  [EINKAUF_MORE]: `department einkauf {\n  document d "D" {\n    ${body}\n  }\n}\n`,
});
/** The workspace with a document of the catalog that holds `body`. */
const inCatalog = (body: string): Readonly<Record<string, string>> => ({
  ...FILES,
  [GUIDES]: `document d "D" {\n  ${body}\n}\n`,
});

const codes = (diagnostics: readonly Diagnostic[]) => diagnostics.map(({ code }) => code);

describe("linking (spec §4, §16)", () => {
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await linkClean(FILES);
  });

  test("a document of the catalog names systems, modules and interfaces", () => {
    expect(target(linked, GUIDES, "erp")).toBe("element:erp");
    expect(target(linked, GUIDES, "erp.mm")).toBe("element:erp.mm");
    expect(targets(linked, GUIDES, "wms")).toEqual(["element:wms", "interface:wms"]);
  });

  test("a document of a department names its processes, from every file of the department", () => {
    expect(targets(linked, EINKAUF, "p2p")).toEqual(["process:p2p", "process:p2p", "process:p2p"]);
    expect(target(linked, EINKAUF_MORE, "p2p")).toBe("process:p2p");
  });

  test("the planners' lookup answers as the linker's", () => {
    const document = fileOf(linked, EINKAUF_MORE).ast.declarations[0];
    const guide = fileOf(linked, GUIDES).ast.declarations[0];
    if (document === undefined || guide === undefined) throw new Error("no documents");
    const inBlock = { node: document, type: "DescribedElement" } as const;
    const inFile = { node: guide, type: "DescribedElement" } as const;
    expect(resolveReferenceText(linked, inBlock, "p2p")?.name).toBe("p2p");
    expect(resolveReferenceText(linked, inBlock, "versand")).toBeUndefined();
    expect(resolveReferenceText(linked, inBlock, "erp")).toBeUndefined();
    expect(resolveReferenceText(linked, inFile, "erp.mm")?.name).toBe("mm");
    expect(resolveReferenceText(linked, inFile, "p2p")).toBeUndefined();
  });

  test("a process with the id of a local system or a role is still the process", async () => {
    const built = await linkClean({
      [EINKAUF]:
        'department einkauf "E" {\n  local system p "P" {}\n  role p "P"\n  process p "P" {}\n' +
        '  document p "P" {\n    kind test_case\n    describes p\n  }\n}\n',
    });
    expect(target(built, EINKAUF, "p")).toBe("process:p");
  });
});

describe("C4V-REF-001 and C4V-REF-002, each mistake once", () => {
  const at = (file: string, line: number, character: number) => `${file}:${line}:${character}`;
  const kind = { department: "kind work_instruction\n    ", catalog: "kind system_guide\n  " };

  test.each([
    [
      "an unknown process, with the closest one",
      "describes p2",
      { reference: "p2", suggestion: "p2p" },
    ],
    [
      "a process of another department, also when it exists",
      "describes versand",
      { reference: "versand", named: "process:versand" },
    ],
  ])("in a department: %s", async (_, body, params) => {
    const linked = await link(inDepartment(kind.department + body));
    expect(summary(linked.diagnostics)).toEqual([
      {
        code: "C4V-REF-001",
        params,
        at: at(EINKAUF_MORE, 3, 14),
        target: "document:einkauf.d",
      },
    ]);
  });

  test.each([
    ["a system", "describes erp", { reference: "erp", kind: "system", named: "element:erp" }],
    [
      "a role of the department",
      "describes einkaeufer",
      { reference: "einkaeufer", kind: "role", named: "role:einkauf.einkaeufer" },
    ],
    [
      "a document",
      "describes bestellen",
      { reference: "bestellen", kind: "document", named: "document:einkauf.bestellen" },
    ],
    [
      "the catalog's form",
      "describes interface wms",
      { reference: "wms", kind: "interface", named: "interface:wms" },
    ],
  ])("in a department: %s is a wrong kind", async (_, body, params) => {
    const linked = await link(inDepartment(kind.department + body));
    expect(summary(linked.diagnostics)).toMatchObject([
      { code: "C4V-REF-002", params: { ...params, keyword: "describes", expected: ["process"] } },
    ]);
  });

  test.each([
    ["document", (id: string) => `document ${id} "X" { kind test_case }`],
    ["role", (id: string) => `role ${id} "X"`],
    ["local system", (id: string) => `local system ${id} "X" {}`],
  ])(
    "a process of another department is C4V-REF-001 beside an own %s of its id",
    async (_, own) => {
      const linked = await link({
        ...FILES,
        [EINKAUF_MORE]: `department einkauf {\n  ${own("versand")}\n  document d "D" { kind test_case describes versand }\n}\n`,
      });
      expect(summary(linked.diagnostics)).toMatchObject([
        { code: "C4V-REF-001", params: { reference: "versand", named: "process:versand" } },
      ]);
    },
  );

  test("in a department: `describes interface` with a process", async () => {
    const linked = await link(inDepartment(`${kind.department}describes interface p2p`));
    expect(summary(linked.diagnostics)).toMatchObject([
      {
        code: "C4V-REF-002",
        params: { kind: "process", keyword: "describes interface", expected: ["interface"] },
      },
    ]);
  });

  test.each([
    ["a process", "describes p2p", { kind: "process", named: "process:p2p" }],
    ["a container", "describes erp.app", { kind: "container", named: "element:erp.app" }],
    [
      "a local system",
      "describes einkauf.liste",
      { kind: "local system", named: "element:einkauf.liste" },
    ],
    [
      "the department's form with a process",
      'describes p2p step "bestellen"',
      { kind: "process", named: "process:p2p" },
    ],
  ])("in the catalog: %s is a wrong kind", async (_, body, params) => {
    const linked = await link(inCatalog(kind.catalog + body));
    expect(summary(linked.diagnostics)).toMatchObject([
      {
        code: "C4V-REF-002",
        params: { ...params, keyword: "describes", expected: ["system", "module"] },
        at: at(GUIDES, 2, 12),
        target: "document:d",
      },
    ]);
  });

  test("in the catalog: a system with a step, a local interface, and an interface without the word", async () => {
    const step = await link(inCatalog(`${kind.catalog}describes erp step "x"`));
    expect(summary(step.diagnostics)).toMatchObject([
      {
        code: "C4V-REF-002",
        params: { kind: "system", keyword: "describes … step", expected: ["process"] },
      },
    ]);
    const local = await link(inCatalog(`${kind.catalog}describes interface einkauf.export`));
    expect(summary(local.diagnostics)).toMatchObject([
      {
        code: "C4V-REF-002",
        params: {
          kind: "local interface",
          keyword: "describes interface",
          expected: ["interface"],
        },
      },
    ]);
    const wordless = await link({
      ...inCatalog(`${kind.catalog}describes erp_wms`),
      "catalog/interfaces.c4v": 'interface erp_wms erp -> wms "X" {}\n',
    });
    expect(summary(wordless.diagnostics)).toMatchObject([
      { code: "C4V-REF-002", params: { kind: "interface", expected: ["system", "module"] } },
    ]);
  });

  test("in the catalog: an unknown name in both forms, a local one never suggested", async () => {
    const linked = await link(
      inCatalog(`${kind.catalog}describes list\n  describes interface expor\n  describes er`),
    );
    expect(only(linked, "C4V-REF-001")).toMatchObject([
      { params: { reference: "list" } },
      { params: { reference: "expor" } },
      { params: { reference: "er", suggestion: "erp" } },
    ]);
    expect(linked.diagnostics).toHaveLength(3);
    expect(linked.diagnostics[0]?.params).not.toHaveProperty("suggestion");
    expect(linked.diagnostics[1]?.params).not.toHaveProperty("suggestion");
  });
});

describe("`kind` (spec §13), each mistake once", () => {
  test("missing: C4V-SYN-001 at the document", async () => {
    expect(summary((await link(inDepartment("describes p2p"))).diagnostics)).toEqual([
      {
        code: "C4V-SYN-001",
        params: { found: "document", expected: "'kind'" },
        at: `${EINKAUF_MORE}:1:11`,
        target: "document:einkauf.d",
      },
    ]);
    expect(summary((await link(inCatalog("describes erp"))).diagnostics)).toMatchObject([
      { code: "C4V-SYN-001", at: `${GUIDES}:0:9`, target: "document:d" },
    ]);
  });

  test("a value that does not fit the place: C4V-VAL-001 only, naming the allowed ones", async () => {
    const department = await link(inDepartment("kind system_guide"));
    expect(summary(department.diagnostics)).toEqual([
      {
        code: "C4V-VAL-001",
        params: {
          value: "system_guide",
          keyword: "kind",
          expected: ["work_instruction", "test_case"],
        },
        at: `${EINKAUF_MORE}:2:9`,
        target: "document:einkauf.d",
      },
    ]);
    const catalog = await link(inCatalog("kind test_case"));
    expect(summary(catalog.diagnostics)).toMatchObject([
      { code: "C4V-VAL-001", params: { value: "test_case", expected: ["system_guide"] } },
    ]);
    const typo = await link(inDepartment("kind test_cas"));
    expect(summary(typo.diagnostics)).toMatchObject([{ params: { suggestion: "test_case" } }]);
  });

  test("a second one: C4V-SYN-002, the first counts", async () => {
    const files = inDepartment("kind test_case\n    kind work_instruction");
    const built = await build(files);
    expect(codes(built.workspace.diagnostics)).toEqual(["C4V-SYN-002"]);
    expect(documentOf(built, "document:einkauf.d").documentKind).toBe("test_case");
  });

  test("another syntax error in the document is the finding, not a missing kind too", async () => {
    for (const files of [
      inDepartment("knd test_case"),
      inDepartment("kind"),
      { ...FILES, [EINKAUF_MORE]: 'department einkauf {\n  document d "D" {\n' },
      { ...FILES, [GUIDES]: 'document d "D" { describes erp' },
      { ...FILES, [GUIDES]: 'document d "D"\n' },
    ]) {
      const { diagnostics } = await link(files);
      expect(codes(diagnostics)).toEqual(["C4V-SYN-001"]);
      expect(diagnostics[0]?.params.expected).not.toBe("'kind'");
    }
  });

  test("the error of one document does not hide the missing kind of the next", async () => {
    const { diagnostics } = await link({
      ...FILES,
      [GUIDES]: 'document a "A" { kind system_guide owner it }\ndocument b "B" {}\n',
    });
    expect(diagnostics.map(({ code, target: key }) => [code, key])).toEqual([
      ["C4V-SYN-001", undefined],
      ["C4V-SYN-001", "document:b"],
    ]);
  });
});

describe("placement (spec §3)", () => {
  test("at the top level of a department file: C4V-FILE-002 only", async () => {
    const linked = await link({
      ...FILES,
      "departments/einkauf/x.c4v":
        'document d "D" {\n  kind work_instruction\n  describes p2p step "bestellen"\n}\ndocument e "E" {}\n',
    });
    expect(summary(linked.diagnostics)).toMatchObject([
      { code: "C4V-FILE-002", params: { kind: "document", id: "d" } },
      { code: "C4V-FILE-002", params: { kind: "document", id: "e" } },
    ]);
  });

  test("its id and a repeated statement are still checked there", async () => {
    const linked = await link({
      ...FILES,
      "departments/einkauf/x.c4v": 'document Dok "D" {\n  file "a.md"\n  file "b.md"\n}\n',
    });
    expect(codes(linked.diagnostics).sort()).toEqual(["C4V-FILE-002", "C4V-ID-002", "C4V-SYN-002"]);
  });

  test("never `local`", async () => {
    const linked = await link({
      ...FILES,
      [EINKAUF_MORE]: 'department einkauf {\n  local document d "D" { kind test_case }\n}\n',
    });
    expect(codes(linked.diagnostics)).toContain("C4V-SYN-001");
  });

  test("a step id is a string", async () => {
    const linked = await link(inDepartment("kind test_case\n    describes p2p step bestellen"));
    expect(codes(linked.diagnostics)).toEqual(["C4V-SYN-001"]);
  });
});

/** The document with `key` of a built workspace. */
function documentOf(built: Awaited<ReturnType<typeof build>>, key: string): ModelDocument {
  return elementOf(built, key as `document:${string}`, "document");
}

describe("the AST → model builder", () => {
  test("keys, owner, kind, text and targets in written order", async () => {
    const built = await buildClean(FILES);
    const { provenance, ...bestellen } = documentOf(built, "document:einkauf.bestellen");
    expect(bestellen).toEqual({
      kind: "document",
      key: "document:einkauf.bestellen",
      id: "bestellen",
      name: "Bestellung anlegen",
      department: "org:einkauf",
      documentKind: "work_instruction",
      file: "departments/einkauf/anleitungen/bestellen.md",
      describes: [
        { target: "process:p2p", step: "bestellen" },
        { target: "process:p2p", step: "sid-4F2A" },
        { target: "process:p2p" },
      ],
      description: "Kurz",
      tags: ["ERP"],
      properties: {},
    });
    expect(provenance).toMatchObject({ file: EINKAUF, department: "org:einkauf", local: false });
    expect(documentOf(built, "document:einkauf.test")).toMatchObject({
      department: "org:einkauf",
      documentKind: "test_case",
      url: "https://dms.example/1",
    });
    const guide = documentOf(built, "document:erp_fehler");
    expect(guide).toMatchObject({
      documentKind: "system_guide",
      file: "catalog/anleitungen/erp.md",
      describes: [
        { target: "element:erp" },
        { target: "element:erp.mm" },
        { target: "element:wms" },
        { target: "interface:wms" },
      ],
    });
    expect(guide).not.toHaveProperty("department");
    expect(guide).not.toHaveProperty("content");
    expect(guide.provenance.local).toBe(false);
  });

  test("the same target twice counts once, whatever stands between", async () => {
    const built = await buildClean(
      inDepartment(
        [
          "kind test_case",
          'describes p2p step "bestellen"',
          "describes p2p",
          'describes p2p step "bestellen"',
          "describes p2p",
        ].join("\n    "),
      ),
    );
    expect(documentOf(built, "document:einkauf.d").describes).toEqual([
      { target: "process:p2p", step: "bestellen" },
      { target: "process:p2p" },
    ]);
  });

  test("a refused target stays as written, a missing or refused kind is left out", async () => {
    const department = await build(
      inDepartment(
        "kind system_guide\n    describes versand\n    describes erp\n    describes interface wms",
      ),
    );
    const document = documentOf(department, "document:einkauf.d");
    expect(document).not.toHaveProperty("documentKind");
    expect(document.describes).toEqual([
      { target: "process:versand" },
      { target: "process:erp" },
      { target: "interface:wms" },
    ]);
    const catalog = await build(inCatalog('describes einkauf.liste\n  describes p2p step "x"'));
    expect(documentOf(catalog, "document:d")).toMatchObject({
      describes: [{ target: "element:einkauf.liste" }, { target: "element:p2p", step: "x" }],
    });
  });
});

describe("the soft keywords stay identifiers (spec §2, spec 1.6)", () => {
  test("as ids, references, values, properties keys and step ids, without findings", async () => {
    const built = await buildClean({
      [SYSTEMS]: [
        'system document "Dokumente" {',
        "  category document",
        '  module file "Datei"',
        '  properties { document "ja" file "ja" describes "ja" }',
        "}",
        'interface describes document -> document.file "X" { protocol file format document }',
        "",
      ].join("\n"),
      [EINKAUF]: [
        'department einkauf "Einkauf" {',
        "  uses document, document.file",
        '  role file "Ablage"',
        '  process document "Dokumentieren" {',
        '    step describes "Beschreiben" { system document role file via describes }',
        '    step file "Ablegen" { system document.file }',
        "  }",
        '  document document "D" {',
        "    kind test_case",
        '    file "file.md"',
        '    describes document step "file"',
        "  }",
        '  document file "F" { kind test_case describes document }',
        '  document describes "B" { kind test_case }',
        "}",
        "",
      ].join("\n"),
    });
    expect(documentOf(built, "document:einkauf.document")).toMatchObject({
      file: "departments/einkauf/file.md",
      describes: [{ target: "process:document", step: "file" }],
    });
    expect(elementOf(built, "process:document", "process").steps[0]).toMatchObject({
      id: "describes",
      system: "element:document",
      performer: "role:einkauf.file",
    });
  });

  test("an unfinished statement that takes one from the next line is C4V-SYN-001", async () => {
    const linked = await link({
      ...FILES,
      [EINKAUF]:
        'department einkauf "E" {\n  uses\n  document d "D" { kind test_case }\n  process p2p "P" {}\n}\n',
    });
    expect(only(linked, "C4V-SYN-001")[0]).toMatchObject({
      params: { found: "document", expected: "ID" },
    });
    expect(
      only(linked, "C4V-REF-001").filter((d) => JSON.stringify(d).includes("document ")),
    ).toEqual([]);
  });
});

describe("the workspace session", () => {
  test("a process that moves between departments relinks the documents that name it", async () => {
    const files = {
      ...FILES,
      [EINKAUF]: 'department einkauf "Einkauf" {}\n',
      "departments/einkauf/p.c4v": 'department einkauf {\n  process p2p "P" {}\n}\n',
      [EINKAUF_MORE]: inDepartment("kind test_case\n    describes p2p")[EINKAUF_MORE] ?? "",
      [GUIDES]: "",
    };
    const session = createWorkspaceSession();
    const { linked } = await session.load(Object.entries(files));
    expect(linked.diagnostics).toEqual([]);
    // Same id, same file, other department: only the block's id changes.
    const moved = 'department logistik {\n  process p2p "P" {}\n}\n';
    const update = await session.update({ upsert: [["departments/einkauf/p.c4v", moved]] });
    const full = await linkWorkspace(
      Object.entries({ ...files, "departments/einkauf/p.c4v": moved }),
    );
    expect(update.linked.diagnostics).toEqual(full.diagnostics);
    expect(codes(full.diagnostics)).toContain("C4V-REF-001");
  });
});

describe("the workspace session: another copy of a process in reach", () => {
  test("a process that moves into the department is the one its documents name", async () => {
    const text = (inEinkauf: boolean) =>
      inEinkauf
        ? 'department einkauf { process p2p "Erster" {} }\ndepartment logistik {}\n'
        : 'department einkauf {}\ndepartment logistik { process p2p "Erster" {} }\n';
    const files = {
      "departments/einkauf/a.c4v":
        'department einkauf "E" { document d "D" { kind test_case describes p2p } }\n',
      "departments/einkauf/b.c4v": text(false),
      "departments/einkauf/z.c4v": 'department einkauf { process p2p "Zweiter" {} }\n',
    };
    const named = (linked: LinkedWorkspace) =>
      fileOf(linked, "departments/einkauf/a.c4v")
        .ast.declarations.filter(ast.isDepartment)
        .flatMap((department) => department.documents)
        .flatMap((document) => document.statements.filter(ast.isDescribesStatement))
        .map((line) => {
          const process = line.target.ref;
          return ast.isProcess(process) ? process.displayName : undefined;
        });
    const session = createWorkspaceSession();
    expect(named((await session.load(Object.entries(files))).linked)).toEqual(["Zweiter"]);
    // The export keeps its name, file and place; only its department differs.
    const moved = await session.update({ upsert: [["departments/einkauf/b.c4v", text(true)]] });
    expect(named(moved.linked)).toEqual(["Erster"]);
    const full = await linkWorkspace(
      Object.entries({ ...files, "departments/einkauf/b.c4v": text(true) }),
    );
    expect(named(full)).toEqual(["Erster"]);
  });
});

describe("the language server", () => {
  let workspace: LspWorkspace;
  beforeAll(async () => {
    workspace = await lspWorkspace(
      {
        ...FILES,
        [SYSTEMS]: (FILES[SYSTEMS] ?? "").replace("system erp", "system e<|>rp"),
        [GUIDES]: (FILES[GUIDES] ?? "")
          .replace("describes erp\n", "describes e<|>rp\n")
          .replace("describes erp.mm", "describes erp.m<|>m")
          .replace("interface wms", "interface w<|>ms"),
        [EINKAUF]: (FILES[EINKAUF] ?? "")
          .replace("process p2p", "process p<|>2p")
          .replace("document bestellen", "document best<|>ellen"),
        [EINKAUF_MORE]: (FILES[EINKAUF_MORE] ?? "").replace("describes p2p", "describes p2<|>p"),
      },
      { formatHover: (info) => JSON.stringify(info) },
    );
  });

  test("go to definition", async () => {
    expect(await workspace.definition(EINKAUF_MORE)).toEqual([`${EINKAUF}:5 p2p`]);
    expect(await workspace.definition(GUIDES, 0)).toEqual([`${SYSTEMS}:1 erp`]);
    expect(await workspace.definition(GUIDES, 1)).toEqual([`${SYSTEMS}:2 mm`]);
    expect(await workspace.definition(GUIDES, 2)).toEqual([`${SYSTEMS}:6 wms`]);
  });

  test("find references", async () => {
    expect(await workspace.references(EINKAUF, 0)).toEqual([
      `${EINKAUF_MORE}:5 p2p`,
      `${EINKAUF}:12 p2p`,
      `${EINKAUF}:13 p2p`,
      `${EINKAUF}:14 p2p`,
    ]);
    // The system in `describes erp` and as the first segment of `describes erp.mm`.
    expect(await workspace.references(SYSTEMS, 0)).toEqual(
      expect.arrayContaining([`${GUIDES}:4 erp`, `${GUIDES}:5 erp`]),
    );
    expect(await workspace.references(EINKAUF, 1)).toEqual([]);
  });

  test("hover: a document's kind, text and targets, its department as owner", async () => {
    const info = JSON.parse((await workspace.hover(EINKAUF, 1)) ?? "{}") as DeclarationInfo;
    expect(info).toEqual({
      name: "Bestellung anlegen",
      kind: "document",
      key: "document:einkauf.bestellen",
      owner: { key: "org:einkauf", name: "Einkauf" },
      description: "Kurz",
      facts: [
        { name: "documentKind", values: [{ code: "work_instruction" }] },
        { name: "text", values: [{ text: "anleitungen/../anleitungen/bestellen.md" }] },
        { name: "describes", values: [{ key: "process:p2p", name: "Beschaffung" }] },
      ],
      file: EINKAUF,
    });
  });

  test("hover: a text in another system, and an interface among the targets", async () => {
    const facts = async (file: string, text: string) => {
      await workspace.write(file, text);
      return (JSON.parse((await workspace.hover(file)) ?? "{}") as DeclarationInfo).facts;
    };
    expect(
      await facts(
        EINKAUF_MORE,
        (FILES[EINKAUF_MORE] ?? "").replace("document test", "document te<|>st"),
      ),
    ).toContainEqual({ name: "text", values: [{ text: "https://dms.example/1" }] });
    const guide = await facts(
      GUIDES,
      (FILES[GUIDES] ?? "").replace("document erp_fehler", "document erp_<|>fehler"),
    );
    expect(guide).toContainEqual({
      name: "describes",
      values: [
        { key: "element:erp", name: "ERP" },
        { key: "element:erp.mm", name: "Materialwirtschaft" },
        { key: "element:wms", name: "WMS" },
        { key: "interface:wms", name: "Bestellungen" },
      ],
    });
  });

  test("the position the cursor is in: what `describes` accepts there, also while typing", async () => {
    const accepts = async (file: string, marked: string) => {
      const offset = marked.indexOf("<|>");
      await workspace.write(file, marked);
      const document = workspace.services.shared.workspace.LangiumDocuments.getDocument(
        workspaceDocumentUri(file),
      );
      if (document === undefined) throw new Error(`no document ${file}`);
      const position = referenceAt(document, offset);
      return [position?.keyword, position?.accepts, position?.department ?? position?.catalogOnly];
    };
    const inBlock = (body: string) =>
      `department einkauf {\n  document d "D" {\n    ${body}\n  }\n}\n`;
    const inFile = (body: string) => `document d "D" {\n  ${body}\n}\n`;
    expect(await accepts(EINKAUF_MORE, inBlock("describes <|>"))).toEqual([
      "describes",
      ["process"],
      "org:einkauf",
    ]);
    expect(await accepts(EINKAUF_MORE, inBlock("describes p2<|>p"))).toEqual([
      "describes",
      ["process"],
      "org:einkauf",
    ]);
    expect(await accepts(GUIDES, inFile("describes <|>"))).toEqual([
      "describes",
      ["system", "module"],
      true,
    ]);
    expect(await accepts(GUIDES, inFile("describes interface <|>"))).toEqual([
      "describes interface",
      ["interface"],
      true,
    ]);
    // The word as an ID or inside a text, and other keywords inside a document's texts, start none.
    const none = [undefined, undefined, undefined];
    expect(await accepts(GUIDES, inFile("kind <|>"))).toEqual(none);
    expect(await accepts(GUIDES, inFile('url "https://dms.example/site/12<|>"'))).toEqual(none);
    expect(await accepts(GUIDES, 'system x "X" {\n  // describes orders <|>\n}\n')).toEqual(none);
    const text = 'department einkauf {\n  role r "R" { description "what describes a <|>" }\n}\n';
    expect(await accepts(EINKAUF_MORE, text)).toEqual(none);
    const id = 'department einkauf {\n  role r "R" {\n    uses describes, <|>\n  }\n}\n';
    expect((await accepts(EINKAUF_MORE, id))[0]).toBe("uses");
  });

  test("the outline shows a document as a file, its id is a declared id", async () => {
    await workspace.write(GUIDES, 'document d "D" { kind system_guide describes erp }\n');
    const document = workspace.services.shared.workspace.LangiumDocuments.getDocument(
      workspaceDocumentUri(GUIDES),
    );
    const root = document?.parseResult.value;
    if (root === undefined) throw new Error("no root");
    const kinds = workspace.services.shared.lsp.NodeKindProvider;
    expect(kinds.getSymbolKind({ $type: "Document" } as never)).toBe(SYMBOL_KIND.File);
    const roles = semanticRoles(root).map(({ offset, end, type, family }) => [
      root.$cstNode?.text.slice(offset, end),
      type,
      family,
    ]);
    expect(roles.slice(0, 2)).toEqual([
      ["document", "declarationKeyword", undefined],
      ["d", "declaredId", "architecture"],
    ]);
    expect(roles).toContainEqual(["describes", "attributeKeyword", undefined]);
    expect(roles).toContainEqual(["erp", "reference", "architecture"]);
  });

  const labelsAt = async (file: string, text: string) => {
    await workspace.write(file, text);
    return (await workspace.completion(file, 0)).map((item) => item.label);
  };
  const department = (body: string) =>
    labelsAt(EINKAUF_MORE, `department einkauf {\n  document d "D" {\n    ${body}\n  }\n}\n`);
  const catalog = (body: string) => labelsAt(GUIDES, `document d "D" {\n  ${body}\n}\n`);

  test("completion in a department: statements, kinds, own processes, step ids", async () => {
    expect(await department("<|>")).toEqual(
      expect.arrayContaining(["describes", "description", "file", "kind", "tags", "url"]),
    );
    expect(await department("kind <|>")).toEqual(["work_instruction", "test_case"]);
    expect(await department("kind test_case\n    describes <|>")).toEqual(["p2p"]);
    expect(await department("kind test_case\n    describes p2p <|>")).toContain("step");
    expect(await department("kind test_case\n    describes p2p step <|>")).toEqual([
      '"bestellen"',
      '"sid-4F2A"',
    ]);
    expect(await labelsAt(EINKAUF_MORE, "department einkauf {\n  <|>\n}\n")).toContain("document");
  });

  test("completion in the catalog: systems and modules, no local one; interfaces after the word", async () => {
    expect(await catalog("kind <|>")).toEqual(["system_guide"]);
    expect(await catalog("kind system_guide\n  describes <|>")).toEqual([
      "erp",
      "erp.mm",
      "wms",
      "interface",
    ]);
    expect(await catalog("kind system_guide\n  describes interface <|>")).toEqual(["wms"]);
    expect(await catalog("kind system_guide\n  describes erp <|>")).not.toContain("step");
    expect(await labelsAt(GUIDES, "<|>")).toContain("document");
  });
});

describe("F2 rename (invariant 3)", () => {
  const renamed = async (key: `${string}:${string}`, id: string) =>
    roundTrip(
      FILES,
      async (linked) => {
        const result = await renameDeclaration(linked, key as "process:p2p", id);
        if (isRenameFailure(result)) throw new Error(JSON.stringify(result));
        return result;
      },
      { idempotent: false },
    );

  test("a process: every `describes` naming it, in every file; step ids stay", async () => {
    const { files, edit } = await renamed("process:p2p", "beschaffen");
    expect(files[EINKAUF]).toBe(
      FILES[EINKAUF]
        ?.replace("process p2p", "process beschaffen")
        .replaceAll("describes p2p", "describes beschaffen"),
    );
    expect(files[EINKAUF_MORE]).toContain("describes beschaffen\n");
    expect(edit.renamedKeys).toEqual({ "process:p2p": "process:beschaffen" });
  });

  test("a system (also in a module's path), a module and an interface", async () => {
    const system = await renamed("element:erp", "sap");
    expect(system.files[GUIDES]).toContain("describes sap\n  describes sap.mm\n");
    const module = await renamed("element:erp.mm", "einkauf_modul");
    expect(module.files[GUIDES]).toContain("describes erp\n  describes erp.einkauf_modul\n");
    // The system of the same id keeps its line.
    const iface = await renamed("interface:wms", "erp_wms");
    expect(iface.files[GUIDES]).toContain("describes wms\n  describes interface erp_wms\n");
  });

  test("a document of a department and one of the catalog", async () => {
    const own = await renamed("document:einkauf.bestellen", "bestellung_anlegen");
    expect(own.files[EINKAUF]).toBe(
      FILES[EINKAUF]?.replace("document bestellen", "document bestellung_anlegen"),
    );
    expect(own.edit.renamedKeys).toEqual({
      "document:einkauf.bestellen": "document:einkauf.bestellung_anlegen",
    });
    const guide = await renamed("document:erp_fehler", "erp_hilfe");
    expect(guide.edit.renamedKeys).toEqual({ "document:erp_fehler": "document:erp_hilfe" });
  });

  test.each(["process:versand", "document:einkauf.versand"] as const)(
    "%s, where a document describes another department's process: no new finding",
    async (key) => {
      const files = {
        ...FILES,
        [EINKAUF_MORE]:
          'department einkauf {\n  document versand "V" { kind test_case describes versand }\n}\n',
      };
      const {
        files: after,
        linked,
        edit,
      } = await roundTrip(
        files,
        async (workspace) => {
          const result = await renameDeclaration(workspace, key, "lieferung");
          if (isRenameFailure(result)) throw new Error(JSON.stringify(result));
          return result;
        },
        { idempotent: false },
      );
      const renamed = key === "process:versand";
      expect(after[EINKAUF_MORE]).toContain(renamed ? "describes lieferung" : "describes versand");
      const delta = diagnosticsDelta((await link(files)).diagnostics, linked.diagnostics, {
        renamedKeys: edit.renamedKeys,
      });
      expect(delta).toEqual({ introduced: [], resolved: [] });
    },
  );

  test("an id another document of the department has is refused", async () => {
    const result = await renameDeclaration(await link(FILES), "document:einkauf.bestellen", "test");
    expect(result).toEqual({
      reason: "id_taken",
      params: { id: "test", key: "document:einkauf.test" },
    });
  });
});

describe("spec §16 (the grammar summary) matches the grammar", () => {
  // The spec is a test input of this package (packages/dsl/turbo.json).
  const spec = readFileSync(
    new URL("../../../docs/reference/language-specification.md", import.meta.url),
    "utf8",
  ).replaceAll("\r\n", "\n");
  const summaryText = spec.split(/^## 16\. /m)[1]?.split(/^## /m)[0] ?? "";
  const grammar = readFileSync(new URL("../src/c4visual.langium", import.meta.url), "utf8");

  test("the document of spec 1.6", () => {
    expect(summaryText).toMatch(
      /Document\s+= "document" Id STRING "\{" \{ "kind" Value \| "file" STRING \| Describes\s*\| Common \} "\}" ;/,
    );
    expect(summaryText).toMatch(
      /Describes\s+= "describes" \( Ref \[ "step" STRING \] \| "interface" Ref \) ;/,
    );
    expect(grammar).toMatch(
      /'describes' target=\[DescribedElement:QualifiedName\] \('step' step=STRING\)\?;/,
    );
    expect(grammar).toMatch(/'describes' 'interface' target=\[Interface:QualifiedName\];/);
  });
});
