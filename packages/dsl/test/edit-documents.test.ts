// The document operations (ADR-0022 update 2026-12-27, ADR-0049, #562): where a new document goes, that a
// change leaves everything else as the author wrote it, and what a step or a process takes along when it goes.
import type { DocumentKey, DocumentTarget, EditFailure, EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  isEditFailure,
  type LinkedWorkspace,
  type PlanHints,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

const LAGER = "departments/lager/lager.c4v";
const MORE = "departments/lager/versand.c4v";
const SYSTEMS = "catalog/systems.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const GUIDES = "catalog/anleitungen.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: `// Die Systeme der IT.
system erp "ERP" {
  category erp
  module lager "Lagermodul" { }
}

system lvs "Lagerverwaltung" {
  category wms
}
`,
  [INTERFACES]: `interface lvs_erp lvs -> erp "Bestände" {
  protocol rest
}
`,
  [GUIDES]: `// Wenn nichts mehr geht.
document neustart "Systeme neu starten" {
  kind system_guide // für die IT
  file "neustart.md"
  // Zuerst das ERP.
  describes erp
  // Dann die Schnittstelle.
  describes interface lvs_erp
}
`,
  [LAGER]: `department lager "Lager" {
  description "Alles rund um die Ware."

  // Wer hier arbeitet.
  role lagerist "Lagerist/in"

  process annehmen "Ware annehmen" {
    bpmn "annehmen.bpmn"
    step scannen "Scannen" { system lvs }
    // Der Wareneingang.
    step buchen "Buchen" { system erp }
  }

  process alt "Alt" {
    step "auf papier" "Auf Papier" { manual }
  }

  // Für neue Kollegen.
  document scan "Lieferschein scannen" {
    kind work_instruction // die wichtigste
    file "anleitungen/scan.md"
    // Zuerst der Scan.
    describes annehmen step "scannen"
    // Dann die Prüfung am Bildschirm.
    describes annehmen step "pruefen"
  }

  document buchung "Wareneingang buchen" {
    kind work_instruction
    file "anleitungen/buchung.md"
    describes annehmen step "buchen"
  }
}
`,
  [MORE]: `department lager {
  process versenden "Versenden" {
    step packen "Packen" { system lvs }
  }
}
`,
  "departments/zoll/zoll.c4v": `department zoll "Zoll" {
  process verzollen "Verzollen" { step pruefen "Prüfen" { system erp } }
  local system zettel "Zettelkasten" { category file }
}
`,
};
const TEXTS = [
  "departments/lager/anleitungen/scan.md",
  "departments/lager/anleitungen/buchung.md",
  "catalog/neustart.md",
];
const HINTS: PlanHints = {
  drawnTasks: { "process:annehmen": ["scannen", "buchen", "pruefen"] },
  workspacePaths: new Set([...Object.keys(FILES), ...TEXTS, "departments/lager/annehmen.bpmn"]),
};
const url = "https://dms.example/1";

/** `FILES`, linked once. */
let workspace: LinkedWorkspace;
beforeAll(async () => {
  workspace = await link(FILES);
});

const planned = (linked: LinkedWorkspace, operation: EditOperation, hints = HINTS) =>
  planOperation(linked, operation, hints);

/** The file after the operation (default: the department's), and the whole plan. */
async function apply(
  operation: EditOperation,
  {
    file = LAGER,
    files = FILES,
    hints = HINTS,
    idempotent = false,
  }: {
    file?: string;
    files?: Readonly<Record<string, string>>;
    hints?: PlanHints;
    idempotent?: boolean;
  } = {},
) {
  const plans: WorkspaceEdit[] = [];
  const plan = (linked: LinkedWorkspace): WorkspaceEdit => {
    const result = planned(linked, operation, hints);
    if (isEditFailure(result)) throw new Error(JSON.stringify(result));
    plans.push(result);
    // The files of a workspace never hold the texts of documents: the engine deletes those.
    return { ...result, deletes: result.deletes.filter((path) => !path.endsWith(".md")) };
  };
  const linked = files === FILES ? { linked: workspace } : {};
  const result = await roundTrip(files, plan, { idempotent, ...linked });
  // The same operation once more has nothing left to delete.
  if (idempotent) expect(plans.map(({ deletes }) => deletes).slice(1)).toEqual([[]]);
  return { text: result.files[file] ?? "", edit: plans[0] as WorkspaceEdit };
}

async function refusal(
  operation: EditOperation,
  files = FILES,
  hints = HINTS,
): Promise<EditFailure> {
  const result = planned(files === FILES ? workspace : await link(files), operation, hints);
  if (!isEditFailure(result)) throw new Error("not refused");
  return result;
}

const add = (more: Partial<Extract<EditOperation, { op: "addDocument" }>>): EditOperation => ({
  op: "addDocument",
  department: "org:lager",
  name: "Ware prüfen",
  kind: "work_instruction",
  url,
  ...more,
});

describe("addDocument", () => {
  test("goes directly after the process its first target names, its lines in the example's order", async () => {
    const { text } = await apply(
      add({
        describes: [
          { target: "process:annehmen", step: "pruefen" },
          { target: "process:alt" },
          { target: "process:annehmen", step: "pruefen" },
        ],
      }),
    );
    expect(text).toBe(
      FILES[LAGER]?.replace(
        `system erp }
  }

  process alt`,
        `system erp }
  }

  document ware_pruefen "Ware prüfen" {
    kind work_instruction
    url "https://dms.example/1"
    describes annehmen step "pruefen"
    describes alt
  }

  process alt`,
      ),
    );
  });

  test("a process in a contribution takes its document along, and the file is written from there", async () => {
    const { text, edit } = await apply(
      add({
        url: undefined,
        file: "departments/lager/anleitungen/packen.md",
        describes: [{ target: "process:versenden", step: "packen" }],
        kind: "test_case",
        id: "packen",
      }),
      { file: MORE },
    );
    expect(edit.files.map(({ file }) => file)).toEqual([MORE]);
    expect(edit.creates).toEqual([]);
    expect(text).toContain(`  }

  document packen "Ware prüfen" {
    kind test_case
    file "anleitungen/packen.md"
    describes versenden step "packen"
  }
}
`);
  });

  test("one of the whole department stands before its first declaration and that one's comment", async () => {
    const { text } = await apply(add({}));
    expect(text).toContain(`  description "Alles rund um die Ware."

  document ware_pruefen "Ware prüfen" {
    kind work_instruction
    url "https://dms.example/1"
  }

  // Wer hier arbeitet.
  role lagerist`);
  });

  test("a department without a declaration, on one line or with an empty block", async () => {
    for (const [block, expected] of [
      ['department leer "Leer" {\n}\n', 'department leer "Leer" {\n  document ware_pruefen'],
      ['department leer "Leer" {\n  tags "x"\n}\n', '  tags "x"\n\n  document ware_pruefen'],
    ] as const) {
      const file = "departments/leer/leer.c4v";
      const { text } = await apply(add({ department: "org:leer" }), {
        file,
        files: { ...FILES, [file]: block },
      });
      expect(text).toContain(expected);
    }
  });

  test("in the catalog after the system, for a module after its system, after the interface", async () => {
    const guide = { department: undefined, kind: "system_guide", name: "LVS neu starten" } as const;
    const body = (describes: string) =>
      `document lvs_neu_starten "LVS neu starten" {\n  kind system_guide\n  url "${url}"\n  ${describes}\n}\n`;
    const system = await apply(add({ ...guide, describes: [{ target: "element:lvs" }] }), {
      file: SYSTEMS,
    });
    expect(system.text).toBe(`${FILES[SYSTEMS]}\n${body("describes lvs")}`);
    const module = await apply(add({ ...guide, describes: [{ target: "element:erp.lager" }] }), {
      file: SYSTEMS,
    });
    expect(module.text).toMatch(
      /}\n\ndocument lvs_neu_starten[^}]*describes (erp\.)?lager\n}\n\nsystem lvs/,
    );
    const iface = await apply(
      add({
        ...guide,
        url: undefined,
        file: "catalog/anleitungen/x.md",
        describes: [{ target: "interface:lvs_erp" }],
      }),
      { file: INTERFACES },
    );
    expect(iface.text).toContain(
      '}\n\ndocument lvs_neu_starten "LVS neu starten" {\n  kind system_guide\n  file "anleitungen/x.md"\n  describes interface lvs_erp\n}\n',
    );
    const all = await apply(add(guide), { file: SYSTEMS });
    expect(all.text).toMatch(
      /^document lvs_neu_starten[^}]*}\n\n\/\/ Die Systeme der IT\.\nsystem erp/,
    );
    expect(all.edit.files).toHaveLength(1);
    // The catalog's ids are its own: a department's document of the same id is in nobody's way.
    const scan = await apply(add({ ...guide, id: "scan" }), { file: SYSTEMS });
    expect(scan.text).toContain("document scan ");
    const [first] = Object.entries(FILES).filter(([file]) => !file.startsWith("catalog/"));
    expect(await refusal(add(guide), Object.fromEntries([first ?? []]))).toEqual({
      reason: "not_found",
      params: { file: SYSTEMS },
    });
  });

  test("the id is unique in the department or the catalog, and only there", async () => {
    const { text } = await apply(add({ name: "Scan" }));
    expect(text).toContain('document scan_2 "Scan" {');
    expect(await refusal(add({ id: "scan" }))).toEqual({
      reason: "id_taken",
      params: { id: "scan", suggestion: "scan_2" },
    });
    expect((await refusal(add({ id: "process" }))).reason).toBe("invalid_id");
    const other = await apply(add({ department: "org:zoll", id: "scan" }), {
      file: "departments/zoll/zoll.c4v",
    });
    expect(other.text).toContain("document scan ");
  });

  test.each<[string, EditOperation, EditFailure]>([
    ["no text", add({ url: undefined }), { reason: "wrong_kind", params: { fields: [] } }],
    [
      "two texts",
      add({ file: "departments/lager/x.md" }),
      { reason: "wrong_kind", params: { fields: ["file", "url"] } },
    ],
    [
      "a kind of the catalog in a department",
      add({ kind: "system_guide" }),
      { reason: "wrong_kind", params: { kind: "system_guide" } },
    ],
    [
      "a kind of a department in the catalog",
      add({ department: undefined }),
      { reason: "wrong_kind", params: { kind: "work_instruction" } },
    ],
    [
      "another department's process",
      add({ describes: [{ target: "process:verzollen" }] }),
      { reason: "wrong_kind", params: { element: "process:verzollen" } },
    ],
    [
      "another department's process as the second target",
      add({ describes: [{ target: "process:alt" }, { target: "process:verzollen" }] }),
      { reason: "wrong_kind", params: { element: "process:verzollen" } },
    ],
    [
      "a system in a department",
      add({ describes: [{ target: "element:erp" }] }),
      { reason: "wrong_kind", params: { element: "element:erp" } },
    ],
    [
      "a step the process does not have",
      add({ describes: [{ target: "process:annehmen", step: "weg" }] }),
      { reason: "not_found", params: { element: "process:annehmen", step: "weg" } },
    ],
    [
      "a process nobody declares",
      add({ describes: [{ target: "process:weg" }] }),
      { reason: "not_found", params: { element: "process:weg" } },
    ],
    [
      "a text in another department",
      add({ url: undefined, file: "departments/zoll/x.md" }),
      { reason: "not_found", params: { file: "departments/zoll/x.md" } },
    ],
    [
      "a text that is no Markdown file",
      add({ url: undefined, file: "departments/lager/x.docx" }),
      { reason: "not_found", params: { file: "departments/lager/x.docx" } },
    ],
  ])("refuses %s", async (_, operation, failure) => {
    expect(await refusal(operation)).toEqual(failure);
  });

  const guide = (more: Partial<Extract<EditOperation, { op: "addDocument" }>>) =>
    add({ department: undefined, kind: "system_guide", name: "Hilfe", ...more });

  test("refuses an id another guide has", async () => {
    expect(await refusal(guide({ id: "neustart" }))).toEqual({
      reason: "id_taken",
      params: { id: "neustart", suggestion: "neustart_2" },
    });
  });

  test("refuses a guide's text outside the catalog", async () => {
    const file = "departments/lager/anleitungen/scan.md";
    expect(await refusal(guide({ url: undefined, file }))).toEqual({
      reason: "not_found",
      params: { file },
    });
  });

  // The first target also decides the place, so each stands first and second.
  test.each<[string, DocumentTarget, EditFailure["reason"]]>([
    ["a process", { target: "process:annehmen" }, "wrong_kind"],
    ["a step of a system", { target: "element:erp", step: "scannen" }, "wrong_kind"],
    ["a local system", { target: "element:zoll.zettel" }, "wrong_kind"],
    ["a system nobody declares", { target: "element:weg" }, "not_found"],
  ])("a guide refuses %s", async (_, target, reason) => {
    const failure = { reason, params: { element: target.target } };
    expect(await refusal(guide({ describes: [target] }))).toEqual(failure);
    expect(await refusal(guide({ describes: [{ target: "element:lvs" }, target] }))).toEqual(
      failure,
    );
  });

  test("a guide refuses a system that stands in a department's file", async () => {
    const files = { ...FILES, "departments/lager/it.c4v": 'system mes "MES" { category mes }\n' };
    const failure = { reason: "wrong_kind", params: { element: "element:mes" } };
    for (const describes of [
      [{ target: "element:mes" }],
      [{ target: "element:lvs" }, { target: "element:mes" }],
    ] as const)
      expect(await refusal(guide({ describes }), files)).toEqual(failure);
  });

  test("a step is not questioned while the drawing cannot be read", async () => {
    const operation = add({ describes: [{ target: "process:annehmen", step: "weg" }] });
    const { text } = await apply(operation, { hints: { drawnTasks: {} } });
    expect(text).toContain('describes annehmen step "weg"');
  });
});

describe("changing a document", () => {
  const document = "document:lager.scan";

  test("renames it, its key and its file stay", async () => {
    const { text } = await apply(
      { op: "renameDocument", document, name: 'Der "Scan"' },
      { idempotent: true },
    );
    expect(text).toBe(
      FILES[LAGER]?.replace('scan "Lieferschein scannen"', 'scan "Der \\"Scan\\""'),
    );
  });

  test("its kind keeps the comment on the line", async () => {
    const { text } = await apply(
      { op: "setDocumentField", document, kind: "test_case" },
      { idempotent: true },
    );
    expect(text).toContain("    kind test_case // die wichtigste\n");
  });

  test("an address takes the place of the file, whose text goes when nobody else names it", async () => {
    const operation = { op: "setDocumentField", document, url } as const;
    const alone = await apply(operation, { idempotent: true });
    expect(alone.text).toBe(
      FILES[LAGER]?.replace('file "anleitungen/scan.md"', 'url "https://dms.example/1"'),
    );
    expect(alone.edit.deletes).toEqual(["departments/lager/anleitungen/scan.md"]);
    const shared = {
      ...FILES,
      [LAGER]: (FILES[LAGER] ?? "").replace("anleitungen/buchung.md", "./anleitungen/scan.md"),
    };
    expect((await apply(operation, { files: shared })).edit.deletes).toEqual([]);
  });

  test("a file takes the place of an address; the same file is no change", async () => {
    const files = {
      ...FILES,
      [LAGER]: (FILES[LAGER] ?? "").replace('file "anleitungen/scan.md"', `url "${url}"`),
    };
    const file = "departments/lager/anleitungen/scan.md";
    const { text, edit } = await apply(
      { op: "setDocumentField", document, file },
      { files, idempotent: true },
    );
    expect(text).toBe(FILES[LAGER]);
    expect(edit.deletes).toEqual([]);
  });

  test("the lines that stay keep their place and their comments, new ones follow", async () => {
    const { text } = await apply(
      {
        op: "setDocumentField",
        document,
        describes: [
          { target: "process:alt", step: "auf papier" },
          { target: "process:annehmen", step: "scannen" },
        ],
      },
      { idempotent: true },
    );
    expect(text).toContain(`    // Zuerst der Scan.
    describes annehmen step "scannen"
    // Dann die Prüfung am Bildschirm.
    describes alt step "auf papier"
  }
`);
    const none = await apply(
      { op: "setDocumentField", document, describes: [] },
      { idempotent: true },
    );
    expect(none.text).not.toContain('describes annehmen step "scannen"');
  });

  const unnamed = "departments/lager/anleitungen/neu.md";
  const foreign = "departments/zoll/scan.md";
  test.each<[string, object, EditFailure]>([
    ["no field", {}, { reason: "wrong_kind", params: { element: document, fields: [] } }],
    [
      "two fields",
      { url, kind: "test_case" },
      { reason: "wrong_kind", params: { element: document, fields: ["kind", "url"] } },
    ],
    [
      "a file and an address",
      { file: unnamed, url },
      { reason: "wrong_kind", params: { element: document, fields: ["file", "url"] } },
    ],
    [
      "a kind of the catalog",
      { kind: "system_guide" },
      { reason: "wrong_kind", params: { kind: "system_guide" } },
    ],
    [
      "a text in another department",
      { file: foreign },
      { reason: "not_found", params: { file: foreign } },
    ],
    [
      "a text in the catalog",
      { file: "catalog/neustart.md" },
      { reason: "not_found", params: { file: "catalog/neustart.md" } },
    ],
    [
      "a text that is no Markdown file",
      { file: "departments/lager/scan.docx" },
      { reason: "not_found", params: { file: "departments/lager/scan.docx" } },
    ],
    [
      "a path that leaves the folder",
      { file: "departments/lager/../zoll/scan.md" },
      { reason: "not_found", params: { file: "departments/lager/../zoll/scan.md" } },
    ],
    [
      "a system",
      { describes: [{ target: "element:erp" }] },
      { reason: "wrong_kind", params: { element: "element:erp" } },
    ],
    [
      "another department's process",
      { describes: [{ target: "process:verzollen" }] },
      { reason: "wrong_kind", params: { element: "process:verzollen" } },
    ],
    [
      "a step the process does not have",
      { describes: [{ target: "process:annehmen", step: "weg" }] },
      { reason: "not_found", params: { element: "process:annehmen", step: "weg" } },
    ],
  ])("setDocumentField refuses %s", async (_, fields, failure) => {
    expect(await refusal({ op: "setDocumentField", document, ...fields })).toEqual(failure);
  });

  test.each<[string, string, object, string, string[]]>([
    [
      "another file: the one before goes",
      'file "anleitungen/scan.md"',
      { file: unnamed },
      'file "anleitungen/neu.md"',
      ["departments/lager/anleitungen/scan.md"],
    ],
    [
      "another file, which a second document names",
      'file "anleitungen/scan.md"',
      { file: "departments/lager/anleitungen/buchung.md" },
      'file "anleitungen/buchung.md"',
      ["departments/lager/anleitungen/scan.md"],
    ],
    [
      "the same file, written in another way",
      'file "./anleitungen/scan.md"',
      { file: "departments/lager/anleitungen/scan.md" },
      'file "./anleitungen/scan.md"',
      [],
    ],
    ["another address", 'url "https://dms.example/0"', { url }, `url "${url}"`, []],
    ["a file where neither stands", "", { file: unnamed }, 'file "anleitungen/neu.md"', []],
    ["an address where neither stands", "", { url }, `url "${url}"`, []],
    [
      "a file where both stand",
      `url "${url}"\n    file "anleitungen/scan.md"`,
      { file: unnamed },
      'file "anleitungen/neu.md"',
      ["departments/lager/anleitungen/scan.md"],
    ],
    [
      "an address where both stand",
      'url "https://dms.example/0"\n    file "anleitungen/scan.md"',
      { url },
      `url "${url}"`,
      ["departments/lager/anleitungen/scan.md"],
    ],
  ])("the text becomes %s", async (_, before, fields, after, deletes) => {
    const line = '    file "anleitungen/scan.md"\n';
    const lager = FILES[LAGER] ?? "";
    const files = {
      ...FILES,
      [LAGER]: lager.replace(line, before === "" ? "" : `    ${before}\n`),
    };
    const { text, edit } = await apply(
      { op: "setDocumentField", document, ...fields },
      { files, idempotent: true },
    );
    expect(text).toBe(lager.replace(line, `    ${after}\n`));
    expect(edit.deletes).toEqual(deletes);
  });

  test("a document without a kind is a syntax error, so nothing in its file is written", async () => {
    const line = "    kind work_instruction // die wichtigste\n";
    const files = { ...FILES, [LAGER]: (FILES[LAGER] ?? "").replace(line, "") };
    expect(await refusal({ op: "setDocumentField", document, kind: "test_case" }, files)).toEqual({
      reason: "file_has_errors",
      params: { file: LAGER },
    });
  });

  test("an unknown document is not found", async () => {
    const weg = "document:lager.weg";
    for (const operation of [
      { op: "renameDocument", document: weg, name: "x" },
      { op: "setDocumentField", document: weg, url },
      { op: "removeDocument", document: weg },
    ] as const)
      expect(await refusal(operation)).toEqual({ reason: "not_found", params: { element: weg } });
  });

  test("removes it with its comments and its text, unless another document names the text", async () => {
    const { text, edit } = await apply({ op: "removeDocument", document });
    expect(text).toBe(
      FILES[LAGER]?.replace(/ {2}\/\/ Für neue Kollegen\.\n {2}document scan[^}]*}\n\n/, ""),
    );
    expect(edit.deletes).toEqual(["departments/lager/anleitungen/scan.md"]);
    const shared = {
      ...FILES,
      [LAGER]: (FILES[LAGER] ?? "").replace("anleitungen/buchung.md", "anleitungen/scan.md"),
    };
    expect(
      (await apply({ op: "removeDocument", document }, { files: shared })).edit.deletes,
    ).toEqual([]);
    // A text the workspace does not have is no deletion that would fail.
    const { edit: missing } = await apply(
      { op: "removeDocument", document },
      {
        hints: { ...HINTS, workspacePaths: new Set(Object.keys(FILES)) },
      },
    );
    expect(missing.deletes).toEqual([]);
  });
});

describe("changing a guide of the catalog", () => {
  const document = "document:neustart";
  const guides = FILES[GUIDES] ?? "";
  const changed = (fields: object, options: { files?: Readonly<Record<string, string>> } = {}) =>
    apply(
      { op: "setDocumentField", document, ...fields },
      { ...options, file: GUIDES, idempotent: true },
    );

  test("renames it", async () => {
    const { text } = await apply(
      { op: "renameDocument", document, name: "Neustart" },
      { file: GUIDES, idempotent: true },
    );
    expect(text).toBe(guides.replace('"Systeme neu starten"', '"Neustart"'));
  });

  test("its kind stays: there is one for the catalog", async () => {
    expect((await changed({ kind: "system_guide" })).text).toBe(guides);
    expect(await refusal({ op: "setDocumentField", document, kind: "test_case" })).toEqual({
      reason: "wrong_kind",
      params: { kind: "test_case" },
    });
  });

  test("describes systems, modules and interfaces; what stays keeps its comment", async () => {
    const { text } = await changed({
      describes: [
        { target: "element:lvs" },
        { target: "element:erp.lager" },
        { target: "interface:lvs_erp" },
      ],
    });
    expect(text).toMatch(
      /\n {2}\/\/ Dann die Schnittstelle\.\n {2}describes interface lvs_erp\n {2}describes lvs\n {2}describes (erp\.)?lager\n}\n$/,
    );
    expect(text).not.toMatch(/describes erp\n/);
    expect((await changed({ describes: [] })).text).not.toContain("describes");
  });

  test.each<[string, object, EditFailure]>([
    [
      "a step",
      { describes: [{ target: "element:erp", step: "scannen" }] },
      { reason: "wrong_kind", params: { element: "element:erp" } },
    ],
    [
      "a local system",
      { describes: [{ target: "element:zoll.zettel" }] },
      { reason: "wrong_kind", params: { element: "element:zoll.zettel" } },
    ],
    [
      "a process",
      { describes: [{ target: "process:annehmen" }] },
      { reason: "wrong_kind", params: { element: "process:annehmen" } },
    ],
    [
      "an interface nobody declares",
      { describes: [{ target: "interface:weg" }] },
      { reason: "not_found", params: { element: "interface:weg" } },
    ],
    [
      "a department's text",
      { file: "departments/lager/anleitungen/scan.md" },
      { reason: "not_found", params: { file: "departments/lager/anleitungen/scan.md" } },
    ],
  ])("refuses %s", async (_, fields, failure) => {
    expect(await refusal({ op: "setDocumentField", document, ...fields })).toEqual(failure);
  });

  test("another text: the one before goes", async () => {
    const file = "catalog/hilfe/neustart.md";
    const { text, edit } = await changed({ file });
    expect(text).toBe(guides.replace('"neustart.md"', '"hilfe/neustart.md"'));
    expect(edit.deletes).toEqual(["catalog/neustart.md"]);
  });

  test("removes it with its comments and its text, unless another guide names the text", async () => {
    const operation = { op: "removeDocument", document } as const;
    const { text, edit } = await apply(operation, { file: GUIDES });
    expect(text.trim()).toBe("");
    expect(edit.deletes).toEqual(["catalog/neustart.md"]);
    const other = `document zweite "Zweite" {\n  kind system_guide\n  file "neustart.md"\n}\n`;
    const files = { ...FILES, [GUIDES]: `${guides}\n${other}` };
    const shared = await apply(operation, { file: GUIDES, files });
    expect(shared.text).toBe(other);
    expect(shared.edit.deletes).toEqual([]);
  });
});

describe("a document in the wrong place", () => {
  const text = (id: string) =>
    `document ${id} "Falsch" {\n  kind work_instruction\n  url "https://x"\n}\n`;
  test.each<[string, string, string, DocumentKey]>([
    [
      "a guide in a department's file",
      "departments/lager/falsch.c4v",
      text("falsch"),
      "document:falsch",
    ],
    [
      "a department's document in the catalog",
      "catalog/falsch.c4v",
      `department lager {\n${text("falsch")}}\n`,
      "document:lager.falsch",
    ],
    [
      "a department's document in another department's file",
      "departments/zoll/falsch.c4v",
      `department lager {\n${text("falsch")}}\n`,
      "document:lager.falsch",
    ],
  ])("%s is left alone", async (_, file, content, document) => {
    const files = { ...FILES, [file]: content };
    for (const operation of [
      { op: "renameDocument", document, name: "x" },
      { op: "setDocumentField", document, url },
      { op: "removeDocument", document },
    ] as const)
      expect(await refusal(operation, files)).toEqual({
        reason: "not_department_owned",
        params: { element: document },
      });
  });
});

describe("a step that goes", () => {
  const remove = (step: string, more: object = {}): EditOperation => ({
    op: "removeStep",
    process: "process:annehmen",
    step,
    ...more,
  });
  const drawn = (...tasks: string[]): PlanHints => ({
    ...HINTS,
    drawnTasks: { "process:annehmen": tasks },
  });

  test("keeps its line while the task is drawn, or the drawing cannot be read", async () => {
    for (const hints of [
      HINTS,
      { ...HINTS, drawnTasks: {} },
      { workspacePaths: new Set<string>() },
    ]) {
      const { text } = await apply(remove("scannen"), { hints, idempotent: true });
      expect(text).not.toContain('step scannen "Scannen"');
      expect(text).toContain('describes annehmen step "scannen"');
    }
  });

  test("takes its line along; a document with another line is not asked about", async () => {
    const { text, edit } = await apply(remove("scannen"), {
      hints: drawn("buchen", "pruefen"),
      idempotent: true,
    });
    expect(text).toBe(
      FILES[LAGER]
        ?.replace('    step scannen "Scannen" { system lvs }\n', "")
        .replace('    describes annehmen step "scannen"\n', ""),
    );
    expect(edit.deletes).toEqual([]);
  });

  test("a drawn task without a step takes its line along when it leaves the drawing", async () => {
    const { text } = await apply(remove("pruefen"), {
      hints: drawn("buchen", "scannen"),
      idempotent: true,
    });
    expect(text).toBe(FILES[LAGER]?.replace('    describes annehmen step "pruefen"\n', ""));
  });

  test("asks when a document would lose its last line, and does as it is told", async () => {
    const hints = drawn("scannen", "pruefen");
    expect(await refusal(remove("buchen"), FILES, hints)).toEqual({
      reason: "documents_unanswered",
      params: { documents: ["document:lager.buchung"] },
    });
    const kept = await apply(remove("buchen", { keepDocuments: ["document:lager.buchung"] }), {
      hints,
    });
    expect(kept.text).toContain(
      'document buchung "Wareneingang buchen" {\n    kind work_instruction\n    file "anleitungen/buchung.md"\n  }',
    );
    expect(kept.edit.deletes).toEqual([]);
    const gone = await apply(remove("buchen", { removeDocuments: ["document:lager.buchung"] }), {
      hints,
    });
    expect(gone.text).not.toContain("buchung");
    expect(gone.text).toContain('step "pruefen"\n  }\n}\n');
    expect(gone.edit.deletes).toEqual(["departments/lager/anleitungen/buchung.md"]);
  });

  test.each(["", '\n  document c "c" {\n    kind work_instruction\n    url "https://x"\n  }\n'])(
    "two documents at the start of a block go together (%j behind them)",
    async (behind) => {
      const one = (id: string) =>
        `  document ${id} "${id}" {\n    kind work_instruction\n    url "https://x"\n    describes annehmen step "buchen"\n  }\n`;
      const files = {
        ...FILES,
        "departments/lager/docs.c4v": `department lager {\n${one("a")}\n${one("b")}${behind}}\n`,
      };
      const removeDocuments = ["document:lager.a", "document:lager.b", "document:lager.buchung"];
      const { text } = await apply(remove("buchen", { removeDocuments }), {
        files,
        hints: drawn("scannen", "pruefen"),
        file: "departments/lager/docs.c4v",
      });
      expect(text).toBe(`department lager {${behind === "" ? "\n" : behind}}\n`);
    },
  );

  test("an answer for a document that keeps a line, or in both lists, never removes it", async () => {
    const other = await apply(remove("scannen", { removeDocuments: ["document:lager.scan"] }), {
      hints: drawn("buchen", "pruefen"),
    });
    expect(other.text).toContain("document scan ");
    const both = await apply(
      remove("buchen", {
        keepDocuments: ["document:lager.buchung"],
        removeDocuments: ["document:lager.buchung"],
      }),
      { hints: drawn("scannen", "pruefen") },
    );
    expect(both.text).toContain("document buchung ");
  });
});

describe("a process that goes", () => {
  const files = {
    ...FILES,
    [MORE]: `department lager {
  process versenden "Versenden" {
    step packen "Packen" { system lvs }
  }
  document packen "Packen" {
    kind work_instruction
    file "anleitungen/packen.md"
    describes versenden step "packen"
    describes versenden
  }
  document beides "Annehmen und versenden" {
    kind work_instruction
    url "https://dms.example/9"
    describes versenden
    describes annehmen
  }
}
`,
  };
  const hints = {
    ...HINTS,
    workspacePaths: new Set([
      ...(HINTS.workspacePaths ?? []),
      "departments/lager/anleitungen/packen.md",
    ]),
  };
  const remove = (more: object = {}): EditOperation => ({
    op: "removeProcess",
    process: "process:versenden",
    ...more,
  });

  test("asks about the documents that describe nothing else", async () => {
    expect(await refusal(remove(), files, hints)).toEqual({
      reason: "documents_unanswered",
      params: { documents: ["document:lager.packen"] },
    });
  });

  test("a document right behind it goes with it, its text too", async () => {
    const { text, edit } = await apply(remove({ removeDocuments: ["document:lager.packen"] }), {
      files,
      hints,
      file: MORE,
    });
    expect(text).toBe(`department lager {
  document beides "Annehmen und versenden" {
    kind work_instruction
    url "https://dms.example/9"
    describes annehmen
  }
}
`);
    expect(edit.deletes).toEqual(["departments/lager/anleitungen/packen.md"]);
  });

  test("or stays for the department", async () => {
    const { text, edit } = await apply(remove({ keepDocuments: ["document:lager.packen"] }), {
      files,
      hints,
      file: MORE,
    });
    expect(text).toContain(
      '  document packen "Packen" {\n    kind work_instruction\n    file "anleitungen/packen.md"\n  }\n',
    );
    expect(edit.deletes).toEqual([]);
  });
});
