import { readdirSync, readFileSync } from "node:fs";
import type { ElementKey } from "@c4visual/model";
import type { AstNode } from "langium";
import { describe, expect, test } from "vitest";
import {
  addListItem,
  applyTextEdits,
  applyWorkspaceEdit,
  ast,
  blockSnippet,
  convertString,
  convertTextBlock,
  createWorkspaceEdit,
  expandDeclaration,
  findDeclaration,
  findDeclarations,
  insertAfterValue,
  insertStatement,
  isEmptyWorkspaceEdit,
  type LinkedWorkspace,
  prefixed,
  removeListItem,
  removeListItems,
  removeNode,
  removeNodes,
  removeValue,
  replaceListItems,
  replaceValue,
  SourceText,
  statementAnchor,
  statementsOf,
  stringLiteral,
  type TextEdit,
  textLiteral,
  valueTexts,
} from "../src/index.js";
import { type Plan, roundTrip, roundTripFile } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

const SYSTEMS = "catalog/systems.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
/** Departments that `owner` statements of the fixtures refer to. */
const DEPARTMENTS = {
  "departments/it/it.c4v": 'department it "IT" {}\n',
  "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {}\n',
};

/** The declaration with `key`; asserts its type. */
function declaration<T extends AstNode>(
  linked: LinkedWorkspace,
  key: ElementKey,
  guard: (node: unknown) => node is T,
): T {
  const node = findDeclaration(linked, key)?.node;
  if (!guard(node)) throw new Error(`no ${key}`);
  return node;
}

/** A plan that edits one file, given the linked workspace. */
function editing(file: string, edits: (linked: LinkedWorkspace) => TextEdit[]): Plan {
  return (linked) => createWorkspaceEdit({ files: [{ file, edits: edits(linked) }] });
}

/** Inserts `snippet` into the system `id` unless `present` finds it there (idempotent). */
function ensureInSystem(
  id: string,
  present: (system: ast.System) => boolean,
  snippet: Parameters<typeof insertStatement>[1],
  anchor?: (system: ast.System) => Parameters<typeof insertStatement>[2],
): Plan {
  return editing(SYSTEMS, (linked) => {
    const system = declaration(linked, `element:${id}`, ast.isSystem);
    return present(system) ? [] : insertStatement(system, snippet, anchor?.(system));
  });
}

function hasTag(node: AstNode, tag: string): boolean {
  return statementsOf(node, ast.isTagsStatement).some((statement) =>
    statement.values.includes(tag),
  );
}

/** Edits `SYSTEMS` (with the department files beside it); returns its new text. */
async function editSystems(text: string, plan: Plan): Promise<string> {
  const result = await roundTrip({ ...DEPARTMENTS, [SYSTEMS]: text }, plan);
  return result.files[SYSTEMS] ?? "";
}

function at(line: number, character: number) {
  return { line, character };
}

function edit(start: [number, number], end: [number, number], newText: string): TextEdit {
  return { range: { start: at(...start), end: at(...end) }, newText };
}

describe("applyTextEdits", () => {
  test("applies edits given in any order against the original text", () => {
    const text = "alpha\nbeta\ngamma\n";
    const edits = [
      edit([2, 0], [2, 5], "GAMMA"),
      edit([0, 0], [0, 5], "A"),
      edit([1, 4], [1, 4], "!"),
    ];
    expect(applyTextEdits(text, edits)).toBe("A\nbeta!\nGAMMA\n");
  });

  test("keeps the order of inserts at one position, before a replacement starting there", () => {
    const edits = [edit([0, 1], [0, 2], "X"), edit([0, 1], [0, 1], "1"), edit([0, 1], [0, 1], "2")];
    expect(applyTextEdits("abc", edits)).toBe("a12Xc");
  });

  test("throws on overlapping edits", () => {
    expect(() =>
      applyTextEdits("abcdef", [edit([0, 0], [0, 3], ""), edit([0, 2], [0, 4], "")]),
    ).toThrow("overlapping");
  });

  test("allows edits that touch", () => {
    expect(applyTextEdits("abcdef", [edit([0, 3], [0, 6], "Z"), edit([0, 0], [0, 3], "Y")])).toBe(
      "YZ",
    );
  });

  test("throws on positions outside the text and on reversed ranges", () => {
    expect(() => applyTextEdits("ab\ncd", [edit([2, 0], [2, 0], "x")])).toThrow(RangeError);
    expect(() => applyTextEdits("ab\ncd", [edit([0, 3], [0, 3], "x")])).toThrow(RangeError);
    expect(() => applyTextEdits("ab\ncd", [edit([1, 1], [0, 1], "x")])).toThrow(RangeError);
  });

  test("counts characters without the line break (\\r\\n, \\n, \\r)", () => {
    expect(applyTextEdits("ab\r\ncd\ref\ngh", [edit([0, 2], [3, 0], "|")])).toBe("ab|gh");
    expect(applyTextEdits("ab\r\ncd", [edit([0, 2], [0, 2], "!")])).toBe("ab!\r\ncd");
    expect(() => applyTextEdits("ab\r\ncd", [edit([0, 3], [0, 3], "!")])).toThrow(RangeError);
  });

  test("returns the text unchanged without edits", () => {
    expect(applyTextEdits("a\n", [])).toBe("a\n");
  });
});

describe("WorkspaceEdit", () => {
  test("createWorkspaceEdit joins a file's edits, drops empty ones and sorts by path", () => {
    const first = edit([0, 0], [0, 0], "1");
    const second = edit([0, 1], [0, 1], "2");
    const workspaceEdit = createWorkspaceEdit({
      files: [
        { file: "b.c4v", edits: [first] },
        { file: "a.c4v", edits: [] },
        { file: "b.c4v", edits: [second] },
      ],
      creates: [{ file: "d.c4v", text: "" }],
      deletes: ["c.c4v"],
      renamedKeys: { "element:y": "element:z", "element:a": "element:b" },
    });
    expect(workspaceEdit).toEqual({
      files: [{ file: "b.c4v", edits: [first, second] }],
      creates: [{ file: "d.c4v", text: "" }],
      deletes: ["c.c4v"],
      renamedKeys: { "element:a": "element:b", "element:y": "element:z" },
    });
    expect(Object.keys(workspaceEdit.renamedKeys)).toEqual(["element:a", "element:y"]);
    expect(isEmptyWorkspaceEdit(workspaceEdit)).toBe(false);
    expect(isEmptyWorkspaceEdit(createWorkspaceEdit({ files: [{ file: "a", edits: [] }] }))).toBe(
      true,
    );
  });

  test("createWorkspaceEdit refuses a path named twice", () => {
    expect(() =>
      createWorkspaceEdit({ creates: [{ file: "a.c4v", text: "" }], deletes: ["a.c4v"] }),
    ).toThrow("more than once");
  });

  test("applyWorkspaceEdit edits, creates and deletes files", () => {
    const files = applyWorkspaceEdit(
      [
        ["b.c4v", "bb"],
        ["a.c4v", "aa"],
      ],
      createWorkspaceEdit({
        files: [{ file: "b.c4v", edits: [edit([0, 2], [0, 2], "!")] }],
        creates: [{ file: "c.c4v", text: "cc" }],
        deletes: ["a.c4v"],
      }),
    );
    expect([...files]).toEqual([
      ["b.c4v", "bb!"],
      ["c.c4v", "cc"],
    ]);
  });

  test("applyWorkspaceEdit throws for missing or existing files", () => {
    const files: [string, string][] = [["a.c4v", ""]];
    expect(() => applyWorkspaceEdit(files, createWorkspaceEdit({ deletes: ["x.c4v"] }))).toThrow();
    expect(() =>
      applyWorkspaceEdit(files, createWorkspaceEdit({ creates: [{ file: "a.c4v", text: "" }] })),
    ).toThrow();
    expect(() =>
      applyWorkspaceEdit(
        files,
        createWorkspaceEdit({ files: [{ file: "x.c4v", edits: [edit([0, 0], [0, 0], "")] }] }),
      ),
    ).toThrow();
  });
});

describe("findDeclarations", () => {
  test("finds every block of a department, parts, roles and locals", async () => {
    const linked = await link({
      [SYSTEMS]: 'system erp "ERP" {\n  module pps "PPS"\n}\n',
      [EINKAUF]:
        'department einkauf "Einkauf" {\n  role einkaeufer "Einkäufer"\n  local system tabelle "T" {}\n}\n',
      "departments/einkauf/more.c4v": 'department einkauf {\n  tags "x"\n}\n',
    });
    const blocks = findDeclarations(linked, "org:einkauf");
    expect(blocks.map(({ file, node }) => [file, node.$type])).toEqual([
      [EINKAUF, "Department"],
      ["departments/einkauf/more.c4v", "Department"],
    ]);
    expect(findDeclaration(linked, "element:erp.pps")?.node.$type).toBe("Module");
    expect(findDeclaration(linked, "role:einkauf.einkaeufer")?.node.$type).toBe("Role");
    expect(findDeclaration(linked, "element:einkauf.tabelle")?.file).toBe(EINKAUF);
    expect(findDeclarations(linked, "element:sap")).toEqual([]);
    const contribution = blocks[1]?.node;
    expect(contribution && statementsOf(contribution, ast.isTagsStatement)).toHaveLength(1);
  });
});

describe("insertStatement", () => {
  const twoSpaces = [
    'system erp "ERP" {',
    "  category erp",
    '  tags "kritisch"',
    "  owner it",
    "",
    '  module pps "PPS"',
    "}",
    'system crm "CRM" { owner it }',
    'system dms "DMS" {}',
    "",
  ].join("\n");

  test("goes after the last statement of its kind", async () => {
    const text = await editSystems(
      twoSpaces,
      ensureInSystem(
        "erp",
        (system) => hasTag(system, "cloud"),
        'tags "cloud"',
        (system) => statementAnchor(system, ast.isTagsStatement),
      ),
    );
    expect(text).toContain('  tags "kritisch"\n  tags "cloud"\n  owner it\n');
  });

  test("goes after the last statement by default, before nested declarations", async () => {
    const text = await editSystems(
      twoSpaces,
      ensureInSystem(
        "erp",
        (system) => statementsOf(system, ast.isVendorStatement).length > 0,
        'vendor "SAP"',
      ),
    );
    expect(text).toContain('  owner it\n  vendor "SAP"\n\n  module pps "PPS"\n');
  });

  test("stays on the line of a one-line block", async () => {
    const tagged = await editSystems(
      twoSpaces,
      ensureInSystem("crm", (system) => hasTag(system, "x"), 'tags "x"'),
    );
    expect(tagged).toContain('system crm "CRM" { owner it tags "x" }\n');
    const filled = await editSystems(
      twoSpaces,
      ensureInSystem("dms", (system) => hasTag(system, "x"), 'tags "x"'),
    );
    expect(filled).toContain('system dms "DMS" { tags "x" }\n');
  });

  test("breaks a one-line block for a multi-line snippet", async () => {
    const description = prefixed("description ", textLiteral("Zeile 1\nZeile 2"));
    const text = await editSystems(
      twoSpaces,
      ensureInSystem(
        "crm",
        (system) => statementsOf(system, ast.isDescriptionStatement).length > 0,
        description,
      ),
    );
    expect(text).toContain(
      'system crm "CRM" { owner it\n  description """\n    Zeile 1\n    Zeile 2\n    """\n}\n',
    );
    const empty = await editSystems(
      twoSpaces,
      ensureInSystem(
        "dms",
        (system) => statementsOf(system, ast.isDescriptionStatement).length > 0,
        description,
      ),
    );
    expect(empty).toContain('system dms "DMS" {\n  description """\n    Zeile 1\n');
  });

  test("indents with tabs in a tab-indented file", async () => {
    const tabs = 'system erp "ERP" {\n\tcategory erp\n\tmodule pps "PPS" {\n\t\turl "x"\n\t}\n}\n';
    const text = await editSystems(
      tabs,
      ensureInSystem(
        "erp",
        (system) => statementsOf(system, ast.isOwnerStatement).length > 0,
        "owner it",
      ),
    );
    expect(text).toBe(
      'system erp "ERP" {\n\tcategory erp\n\towner it\n\tmodule pps "PPS" {\n\t\turl "x"\n\t}\n}\n',
    );
    const nested = await editSystems(
      tabs,
      editing(SYSTEMS, (linked) => {
        const module = declaration(linked, "element:erp.pps", ast.isModule);
        return hasTag(module, "x") ? [] : insertStatement(module, 'tags "x"');
      }),
    );
    expect(nested).toContain('\t\turl "x"\n\t\ttags "x"\n\t}\n');
  });

  test("goes above the comments of the first child in a four-space file", async () => {
    const fourSpaces = [
      'department einkauf "Einkauf" {',
      "    // Rollen",
      '    role einkaeufer "Einkäufer/in"',
      "",
      '    local system tabelle "Tabelle.xlsx" {',
      "        category spreadsheet",
      "    }",
      "}",
      "",
    ].join("\n");
    const text = await roundTripFile(
      EINKAUF,
      fourSpaces,
      editing(EINKAUF, (linked) => {
        const department = declaration(linked, "org:einkauf", ast.isDepartment);
        return statementsOf(department, ast.isDescriptionStatement).length > 0
          ? []
          : insertStatement(department, 'description "Einkauf"');
      }),
    );
    expect(text).toBe(
      fourSpaces.replace("{\n    // Rollen", '{\n    description "Einkauf"\n    // Rollen'),
    );

    const beforeLocal = await roundTripFile(
      EINKAUF,
      fourSpaces,
      editing(EINKAUF, (linked) => {
        const department = declaration(linked, "org:einkauf", ast.isDepartment);
        const local = department.locals[0];
        if (local === undefined || department.roles.length > 1) return [];
        return insertStatement(department, 'role pruefer "Prüfer/in"', { before: local });
      }),
    );
    expect(beforeLocal).toContain('\n\n    role pruefer "Prüfer/in"\n    local system tabelle');
  });

  test("appends a nested declaration at the end of a four-space block", async () => {
    const department = [
      'department einkauf "Einkauf" {',
      '    role einkaeufer "Einkäufer/in" {',
      "        count 6",
      "    }",
      "}",
      "",
    ].join("\n");
    const text = await roundTripFile(
      EINKAUF,
      department,
      editing(EINKAUF, (linked) => {
        const node = declaration(linked, "org:einkauf", ast.isDepartment);
        if (node.roles.length > 1) return [];
        const role = blockSnippet('role pruefer "Prüfer/in" {', [
          "count 2",
          prefixed("description ", textLiteral("Prüft\nRechnungen")),
        ]);
        return insertStatement(node, role, "end");
      }),
    );
    expect(text).toBe(
      [
        'department einkauf "Einkauf" {',
        '    role einkaeufer "Einkäufer/in" {',
        "        count 6",
        "    }",
        '    role pruefer "Prüfer/in" {',
        "        count 2",
        '        description """',
        "            Prüft",
        "            Rechnungen",
        '            """',
        "    }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("fills an empty multi-line block with the block's indentation plus the file's unit", async () => {
    const text = await editSystems(
      'system erp "ERP" {\n    category erp\n}\nsystem crm "CRM" {\n}\n',
      ensureInSystem("crm", (system) => hasTag(system, "x"), 'tags "x"'),
    );
    expect(text).toBe(
      'system erp "ERP" {\n    category erp\n}\nsystem crm "CRM" {\n    tags "x"\n}\n',
    );
  });

  test("keeps a trailing comment on the line of the anchor", async () => {
    const commented =
      'system erp "ERP" {\n  // Portfolio\n  category erp // laut Liste\n\n  owner it\n}\n';
    const text = await editSystems(
      commented,
      ensureInSystem(
        "erp",
        (system) => hasTag(system, "x"),
        'tags "x"',
        (system) => statementAnchor(system, ast.isCategoryStatement),
      ),
    );
    expect(text).toBe(
      'system erp "ERP" {\n  // Portfolio\n  category erp // laut Liste\n  tags "x"\n\n  owner it\n}\n',
    );
  });

  test("keeps a file without a final line break without one", async () => {
    const text = await editSystems(
      'system erp "ERP" {\n  owner it\n}\nsystem crm "CRM" { owner it }',
      (linked) =>
        createWorkspaceEdit({
          files: [
            {
              file: SYSTEMS,
              edits: ["erp", "crm"].flatMap((id) => {
                const system = declaration(linked, `element:${id}`, ast.isSystem);
                return hasTag(system, "x") ? [] : insertStatement(system, 'tags "x"');
              }),
            },
          ],
        }),
    );
    expect(text).toBe(
      'system erp "ERP" {\n  owner it\n  tags "x"\n}\nsystem crm "CRM" { owner it tags "x" }',
    );
  });

  test("writes the file's line break", async () => {
    const text = await editSystems(
      'system erp "ERP" {\r\n  owner it\r\n}\r\n',
      ensureInSystem(
        "erp",
        (system) => statementsOf(system, ast.isDescriptionStatement).length > 0,
        prefixed("description ", textLiteral("a\nb")),
      ),
    );
    expect(text).toBe(
      'system erp "ERP" {\r\n  owner it\r\n  description """\r\n    a\r\n    b\r\n    """\r\n}\r\n',
    );
    const linked = await link({ [SYSTEMS]: text });
    const system = declaration(linked, "element:erp", ast.isSystem);
    expect(statementsOf(system, ast.isDescriptionStatement)[0]?.value).toBe("a\nb");
  });

  test("refuses an anchor outside the block", async () => {
    const linked = await link({ [SYSTEMS]: twoSpaces });
    const erp = declaration(linked, "element:erp", ast.isSystem);
    const crm = declaration(linked, "element:crm", ast.isSystem);
    expect(() => insertStatement(erp, 'tags "x"', { after: crm })).toThrow("not a child");
  });
});

describe("expandDeclaration", () => {
  const department = [
    'department einkauf "Einkauf" {',
    '    role einkaeufer "Einkäufer/in" // Team A',
    '    role pruefer "Prüfer/in"',
    "}",
    "",
  ].join("\n");

  test("gives a brace-less declaration a block one unit deeper", async () => {
    const text = await roundTripFile(
      EINKAUF,
      department,
      editing(EINKAUF, (linked) => {
        const role = declaration(linked, "role:einkauf.pruefer", ast.isRole);
        return statementsOf(role, ast.isCountStatement).length > 0
          ? []
          : insertStatement(role, "count 2");
      }),
    );
    expect(text).toContain('    role pruefer "Prüfer/in" {\n        count 2\n    }\n}\n');
  });

  test("keeps a trailing comment after the new block", async () => {
    const text = await roundTripFile(
      EINKAUF,
      department,
      editing(EINKAUF, (linked) => {
        const role = declaration(linked, "role:einkauf.einkaeufer", ast.isRole);
        return statementsOf(role, ast.isCountStatement).length > 0
          ? []
          : expandDeclaration(role, [
              { depth: 0, text: "count 6" },
              { depth: 0, text: 'tags "a"' },
            ]);
      }),
    );
    expect(text).toContain(
      '    role einkaeufer "Einkäufer/in" {\n        count 6\n        tags "a"\n    } // Team A\n',
    );
  });

  test("throws for a declaration with a block", async () => {
    const linked = await link({ [SYSTEMS]: 'system erp "ERP" {}\n' });
    expect(() => expandDeclaration(declaration(linked, "element:erp", ast.isSystem), "x")).toThrow(
      "block already",
    );
  });
});

describe("replaceValue", () => {
  const systems = 'system erp "ERP" {\n  description "Kurz"\n  owner it\n}\n';

  test("replaces a reference", async () => {
    const text = await editSystems(
      systems,
      editing(SYSTEMS, (linked) => {
        const owner = statementsOf(
          declaration(linked, "element:erp", ast.isSystem),
          ast.isOwnerStatement,
        )[0];
        return owner === undefined ? [] : replaceValue(owner, "target", "vertrieb");
      }),
    );
    expect(text).toBe('system erp "ERP" {\n  description "Kurz"\n  owner vertrieb\n}\n');
  });

  test("turns a string into a text block and back", async () => {
    const setDescription = (value: string): Plan =>
      editing(SYSTEMS, (linked) => {
        const system = declaration(linked, "element:erp", ast.isSystem);
        const description = statementsOf(system, ast.isDescriptionStatement)[0];
        return description === undefined
          ? []
          : replaceValue(description, "value", textLiteral(value));
      });
    const block = await editSystems(systems, setDescription("Zeile 1\n  eingerückt\n\nZeile 4"));
    expect(block).toBe(
      'system erp "ERP" {\n  description """\n    Zeile 1\n      eingerückt\n\n    Zeile 4\n    """\n  owner it\n}\n',
    );
    const linked = await link({ ...DEPARTMENTS, [SYSTEMS]: block });
    const system = declaration(linked, "element:erp", ast.isSystem);
    expect(statementsOf(system, ast.isDescriptionStatement)[0]?.value).toBe(
      "Zeile 1\n  eingerückt\n\nZeile 4",
    );
    expect(await editSystems(block, setDescription("Kurz"))).toBe(systems);
  });

  test("replaces a display name and leaves an equal value alone", async () => {
    const linked = await link({ [SYSTEMS]: systems });
    const system = declaration(linked, "element:erp", ast.isSystem);
    expect(replaceValue(system, "displayName", stringLiteral("ERP"))).toEqual([]);
    expect(replaceValue(system, "displayName", stringLiteral("SAP S/4"))).toEqual([
      edit([0, 11], [0, 16], '"SAP S/4"'),
    ]);
    expect(() => replaceValue(system, "label", '"x"')).toThrow("no label");
  });
});

describe("removeNode", () => {
  const commented = [
    'system erp "ERP" {',
    "  // Kategorie laut Portfolio",
    "  category erp // trailing",
    "  owner it",
    "}",
    'system crm "CRM" { owner it tags "x" }',
    'system dms "DMS" {',
    "  owner it",
    '  tags "x" }',
    "",
  ].join("\n");

  function removing(
    id: string,
    guard: (node: unknown) => node is AstNode,
    leadingComments = false,
  ): Plan {
    return editing(SYSTEMS, (linked) => {
      const statement = statementsOf(declaration(linked, `element:${id}`, ast.isSystem), guard)[0];
      return statement === undefined ? [] : removeNode(statement, { leadingComments });
    });
  }

  test("removes whole lines with the trailing comment; the comment above stays", async () => {
    const text = await editSystems(commented, removing("erp", ast.isCategoryStatement));
    expect(text).toContain('system erp "ERP" {\n  // Kategorie laut Portfolio\n  owner it\n}\n');
  });

  test("removes the comments above on request", async () => {
    const text = await editSystems(commented, removing("erp", ast.isCategoryStatement, true));
    expect(text).toContain('system erp "ERP" {\n  owner it\n}\n');
  });

  test("removes only the statement from a shared line", async () => {
    expect(await editSystems(commented, removing("crm", ast.isTagsStatement))).toContain(
      'system crm "CRM" { owner it }\n',
    );
    expect(await editSystems(commented, removing("crm", ast.isOwnerStatement))).toContain(
      'system crm "CRM" { tags "x" }\n',
    );
    expect(await editSystems(commented, removing("dms", ast.isTagsStatement))).toContain(
      'system dms "DMS" {\n  owner it\n  }\n',
    );
  });

  test("removes the last declaration of a file without a final line break", async () => {
    const result = await roundTrip(
      { [SYSTEMS]: 'system erp "ERP" {}\n\nsystem crm "CRM" {\n  url "x"\n}' },
      editing(SYSTEMS, (linked) => {
        const crm = findDeclaration(linked, "element:crm")?.node;
        return crm === undefined ? [] : removeNode(crm);
      }),
    );
    expect(result.files[SYSTEMS]).toBe('system erp "ERP" {}\n');
  });

  test("removes a local declaration from its local keyword", async () => {
    const department = [
      'department einkauf "Einkauf" {',
      '    role einkaeufer "Einkäufer/in"',
      "    // Schatten-IT",
      '    local system tabelle "Tabelle.xlsx" {',
      "        category spreadsheet",
      "    }",
      "}",
      "",
    ].join("\n");
    const text = await roundTripFile(
      EINKAUF,
      department,
      editing(EINKAUF, (linked) => {
        const local = findDeclaration(linked, "element:einkauf.tabelle")?.node;
        return local === undefined ? [] : removeNode(local, { leadingComments: true });
      }),
    );
    expect(text).toBe('department einkauf "Einkauf" {\n    role einkaeufer "Einkäufer/in"\n}\n');
  });
});

describe("removeNodes", () => {
  const text = [
    'system erp "ERP" {',
    '  owner it tags "x"',
    "  category erp",
    "}",
    'system crm "CRM" { owner it tags "x" category crm }',
    "",
  ].join("\n");

  function removingAll(id: string, guards: ((node: unknown) => node is AstNode)[]): Plan {
    return editing(SYSTEMS, (linked) => {
      const system = declaration(linked, `element:${id}`, ast.isSystem);
      const nodes = guards.flatMap((guard) => statementsOf(system, guard));
      return removeNodes([...nodes, ...nodes]);
    });
  }

  test("removes neighbours on one line as one run, so the line goes as a whole", async () => {
    const both = removingAll("erp", [ast.isTagsStatement, ast.isOwnerStatement]);
    expect(await editSystems(text, both)).toContain('system erp "ERP" {\n  category erp\n}\n');
    const all = removingAll("erp", [
      ast.isOwnerStatement,
      ast.isTagsStatement,
      ast.isCategoryStatement,
    ]);
    expect(await editSystems(text, all)).toContain('system erp "ERP" {\n}\n');
  });

  test("removes neighbours inside a one-line block; no nodes, no edits", async () => {
    const both = removingAll("crm", [ast.isOwnerStatement, ast.isTagsStatement]);
    expect(await editSystems(text, both)).toContain('system crm "CRM" { category crm }\n');
    const apart = removingAll("crm", [ast.isOwnerStatement, ast.isCategoryStatement]);
    expect(await editSystems(text, apart)).toContain('system crm "CRM" { tags "x" }\n');
    expect(removeNodes([])).toEqual([]);
  });

  test("removes neighbours that both take the blank line between them as one run", async () => {
    const collapsed = editing(SYSTEMS, (linked) => {
      const system = declaration(linked, "element:erp", ast.isSystem);
      const nodes: AstNode[] = [
        ...statementsOf(system, ast.isTagsStatement),
        ...statementsOf(system, ast.isOwnerStatement),
      ];
      return removeNodes(nodes, { blankLines: "collapse" });
    });
    const shared = 'system erp "ERP" {\n  owner it\n\n  tags "x"\n}\n';
    expect(await editSystems(shared, collapsed)).toBe('system erp "ERP" {\n}\n');
    const spaced = 'system erp "ERP" {\n\n  owner it\n  tags "x"\n\n  category erp\n}\n';
    expect(await editSystems(spaced, collapsed)).toBe('system erp "ERP" {\n\n  category erp\n}\n');
  });

  test("removes the last lines of a file without a final line break as one run", async () => {
    const text = 'system erp "ERP" {}\nsystem crm "CRM" {}\n// DMS\nsystem dms "DMS" {}';
    const lastTwo = (leadingComments: boolean) =>
      editing(SYSTEMS, (linked) =>
        removeNodes(
          (["element:dms", "element:crm"] as const)
            .map((key) => findDeclaration(linked, key)?.node)
            .filter(ast.isSystem),
          { leadingComments },
        ),
      );
    expect(await editSystems(text, lastTwo(true))).toBe('system erp "ERP" {}');
    expect(await editSystems(text, lastTwo(false))).toBe('system erp "ERP" {}\n// DMS');
  });
});

describe("list items", () => {
  const files = {
    [SYSTEMS]: 'system erp "ERP" {}\nsystem crm "CRM" {}\nsystem dms "DMS" {}\n',
    [EINKAUF]: [
      'department einkauf "Einkauf" {',
      '  uses crm "Angebote"',
      '  role a "A" { uses erp,crm }',
      '  role b "B" {',
      "    uses erp, crm, dms // alle",
      "  }",
      "}",
      "",
    ].join("\n"),
  };

  function usesOf(linked: LinkedWorkspace, key: ElementKey): ast.UsesStatement {
    const node = findDeclaration(linked, key)?.node;
    const uses = node && statementsOf(node, ast.isUsesStatement)[0];
    if (uses === undefined) throw new Error(`no uses in ${key}`);
    return uses;
  }

  function adding(key: ElementKey, item: string): Plan {
    return editing(EINKAUF, (linked) => {
      const uses = usesOf(linked, key);
      return uses.targets.some((target) => target.$refText === item)
        ? []
        : addListItem(uses, "targets", item);
    });
  }

  function removing(key: ElementKey, item: string): Plan {
    return editing(EINKAUF, (linked) => {
      const node = findDeclaration(linked, key)?.node;
      const uses = node && statementsOf(node, ast.isUsesStatement)[0];
      const index = uses?.targets.findIndex((target) => target.$refText === item) ?? -1;
      return uses === undefined || index < 0 ? [] : removeListItem(uses, "targets", index);
    });
  }

  async function edited(plan: Plan): Promise<string> {
    return (await roundTrip(files, plan)).files[EINKAUF] ?? "";
  }

  function removingAll(key: ElementKey, removed: readonly string[]): Plan {
    return editing(EINKAUF, (linked) => {
      const node = findDeclaration(linked, key)?.node;
      const uses = node && statementsOf(node, ast.isUsesStatement)[0];
      if (uses === undefined) return [];
      const indices = uses.targets.flatMap((target, index) =>
        removed.includes(target.$refText) ? [index] : [],
      );
      return removeListItems(uses, "targets", indices);
    });
  }

  test("appends after the last item, before the purpose", async () => {
    expect(await edited(adding("org:einkauf", "dms"))).toContain('  uses crm, dms "Angebote"\n');
  });

  test("keeps the separator the author wrote", async () => {
    expect(await edited(adding("role:einkauf.a", "dms"))).toContain("{ uses erp,crm,dms }");
  });

  test("removes the first, a middle and the last item with its separator", async () => {
    expect(await edited(removing("role:einkauf.b", "erp"))).toContain(
      "    uses crm, dms // alle\n",
    );
    expect(await edited(removing("role:einkauf.b", "crm"))).toContain(
      "    uses erp, dms // alle\n",
    );
    expect(await edited(removing("role:einkauf.b", "dms"))).toContain(
      "    uses erp, crm // alle\n",
    );
  });

  test("removes several items, leading, apart or trailing, with their separators", async () => {
    expect(await edited(removingAll("role:einkauf.b", ["erp", "crm"]))).toContain(
      "    uses dms // alle\n",
    );
    expect(await edited(removingAll("role:einkauf.b", ["erp", "dms"]))).toContain(
      "    uses crm // alle\n",
    );
    expect(await edited(removingAll("role:einkauf.b", ["crm", "dms"]))).toContain(
      "    uses erp // alle\n",
    );
    expect(await edited(removingAll("role:einkauf.a", ["erp"]))).toContain("{ uses crm }");
  });

  test("removes the statement with all its items, and nothing for no items", async () => {
    expect(await edited(removingAll("role:einkauf.b", ["erp", "crm", "dms"]))).toBe(
      (files[EINKAUF] ?? "").replace("    uses erp, crm, dms // alle\n", ""),
    );
    expect(await edited(removingAll("role:einkauf.b", []))).toBe(files[EINKAUF]);
  });

  test("removes the statement with its only item", async () => {
    expect(await edited(removing("org:einkauf", "crm"))).toBe(
      (files[EINKAUF] ?? "").replace('  uses crm "Angebote"\n', ""),
    );
  });

  function replacing(key: ElementKey, items: readonly string[]): Plan {
    return editing(EINKAUF, (linked) => replaceListItems(usesOf(linked, key), "targets", items));
  }

  test("replaceListItems edits only the part that differs", async () => {
    const b = "role:einkauf.b";
    const cases: [readonly string[], string][] = [
      [["erp", "crm", "dms"], "    uses erp, crm, dms // alle\n"],
      [["dms", "erp", "crm", "dms"], "    uses dms, erp, crm, dms // alle\n"],
      [["erp", "dms"], "    uses erp, dms // alle\n"],
      [["crm", "dms"], "    uses crm, dms // alle\n"],
      [["erp"], "    uses erp // alle\n"],
      [["dms", "crm", "erp"], "    uses dms, crm, erp // alle\n"],
    ];
    for (const [items, expected] of cases) {
      const result = await roundTrip(files, replacing(b, items), { idempotent: false });
      expect(result.files[EINKAUF], items.join()).toContain(expected);
    }
    const tight = await roundTrip(files, replacing("role:einkauf.a", ["erp", "dms", "crm"]), {
      idempotent: false,
    });
    expect(tight.files[EINKAUF]).toContain("{ uses erp,dms,crm }");
    const linked = await link(files);
    expect(replaceListItems(usesOf(linked, b), "targets", ["erp", "crm", "dms"])).toEqual([]);
    expect(() => replaceListItems(usesOf(linked, b), "targets", [])).toThrow(RangeError);
  });

  test("valueTexts are the items as written", async () => {
    const linked = await link(files);
    expect(valueTexts(usesOf(linked, "role:einkauf.a"), "targets")).toEqual(["erp", "crm"]);
  });

  test("insertAfterValue on a list goes after its last item", async () => {
    const purpose = (key: ElementKey): Plan =>
      editing(EINKAUF, (linked) => {
        const uses = usesOf(linked, key);
        return uses.purpose === undefined ? insertAfterValue(uses, "targets", '"Alle"') : [];
      });
    expect(await edited(purpose("role:einkauf.b"))).toContain(
      '    uses erp, crm, dms "Alle" // alle\n',
    );
    expect(await edited(purpose("role:einkauf.a"))).toContain('{ uses erp,crm "Alle" }');
    const linked = await link(files);
    expect(() => insertAfterValue(usesOf(linked, "org:einkauf"), "label", '"x"')).toThrow(
      "has no label",
    );
  });
});

describe("optional values", () => {
  const FILE = "departments/d/d.c4v";
  const text =
    'department d "D" {\n  process p "P" {\n    step a // A\n    step b  "B" { manual }\n  }\n}\n';

  function stepOf(linked: LinkedWorkspace, id: string): ast.Step {
    const process = declaration(linked, "process:p", ast.isProcess);
    const step = process.steps.find(({ name }) => name === id);
    if (step === undefined) throw new Error(`no step ${id}`);
    return step;
  }

  test("insertAfterValue adds a value after the id, before a trailing comment", async () => {
    const plan = editing(FILE, (linked) => {
      const step = stepOf(linked, "a");
      return step.displayName === undefined ? insertAfterValue(step, "name", '"A"') : [];
    });
    expect(await roundTripFile(FILE, text, plan)).toContain('    step a "A" // A\n');
  });

  test("removeValue removes the value with the spaces in front of it", async () => {
    const plan = editing(FILE, (linked) => removeValue(stepOf(linked, "b"), "displayName"));
    expect(await roundTripFile(FILE, text, plan)).toContain("    step b { manual }\n");
  });
});

describe("list items with comments", () => {
  /** The role's `uses` lines; the result's lines between `role b "B" {` and `}`. */
  async function removed(
    lines: readonly string[],
    items: readonly string[],
    eol = "\n",
  ): Promise<string> {
    const text = ['department einkauf "Einkauf" {', '  role b "B" {', ...lines, "  }", "}", ""];
    const files = {
      [SYSTEMS]: 'system erp "ERP" {}\nsystem crm "CRM" {}\nsystem dms "DMS" {}\n',
      [EINKAUF]: text.join(eol),
    };
    const plan = editing(EINKAUF, (linked) => {
      const node = findDeclaration(linked, "role:einkauf.b")?.node;
      const uses = node && statementsOf(node, ast.isUsesStatement)[0];
      if (uses === undefined) return [];
      const indices = uses.targets.flatMap((target, index) =>
        items.includes(target.$refText) ? [index] : [],
      );
      return removeListItems(uses, "targets", indices);
    });
    const after = (await roundTrip(files, plan)).files[EINKAUF] ?? "";
    const body = after.split(eol);
    return body.slice(2, body.indexOf("  }")).join(eol);
  }

  test("keeps a comment between the separator and the removed last item", async () => {
    expect(await removed(["    uses erp, // note", "      crm"], ["crm"])).toBe(
      "    uses erp // note",
    );
    expect(await removed(["    uses erp, // note", "      crm"], ["crm"], "\r\n")).toBe(
      "    uses erp // note",
    );
    expect(await removed(["    uses erp,// note", "      crm, dms"], ["crm", "dms"])).toBe(
      "    uses erp // note",
    );
  });

  test("code after the removed item moves below a line comment", async () => {
    expect(await removed(["    uses erp, // note", '      crm "Angebote"'], ["crm"])).toBe(
      '    uses erp // note\n      "Angebote"',
    );
    expect(await removed(["    uses erp, // note", "      crm // crm"], ["crm"])).toBe(
      "    uses erp // note\n      // crm",
    );
  });

  test("keeps own-line comments and several comments in order", async () => {
    expect(await removed(["    uses erp,", "      // about crm", "      crm"], ["crm"])).toBe(
      "    uses erp\n      // about crm",
    );
    expect(
      await removed(["    uses erp, // a", "      crm, // b", "      dms"], ["crm", "dms"]),
    ).toBe("    uses erp // a\n      // b");
  });

  test("a run between staying items takes the commas behind it", async () => {
    expect(
      await removed(["    uses erp, // note erp", "      crm, // note crm", "      dms"], ["crm"]),
    ).toBe("    uses erp, // note erp\n      // note crm\n      dms");
    expect(await removed(["    uses erp, // note erp", "      crm,", "      dms"], ["crm"])).toBe(
      "    uses erp, // note erp\n      dms",
    );
    expect(await removed(["    uses erp, /* a */ crm, dms"], ["crm"])).toBe(
      "    uses erp, /* a */ dms",
    );
  });

  test("a run at the start keeps its comments before the first staying item", async () => {
    expect(await removed(["    uses erp, // note erp", "      crm"], ["erp"])).toBe(
      "    uses // note erp\n      crm",
    );
    expect(await removed(["    uses erp,", "      // about crm", "      crm"], ["erp"])).toBe(
      "    uses\n      // about crm\n      crm",
    );
    expect(await removed(["    uses erp /* x */, crm, dms"], ["erp"])).toBe(
      "    uses /* x */ crm, dms",
    );
  });

  test("block comments on the line stay; lists without comments are unchanged", async () => {
    expect(await removed(["    uses erp, /* a */ crm, dms"], ["crm", "dms"])).toBe(
      "    uses erp /* a */",
    );
    expect(await removed(["    uses erp,crm, dms"], ["crm"])).toBe("    uses erp, dms");
  });

  test("replaceListItems keeps the comments of the items it removes", async () => {
    const files = {
      [SYSTEMS]: 'system erp "ERP" {}\nsystem crm "CRM" {}\nsystem dms "DMS" {}\n',
      [EINKAUF]: [
        'department einkauf "Einkauf" {',
        "  uses erp, // note erp",
        "    crm, // note crm",
        "    dms",
        "}",
        "",
      ].join("\n"),
    };
    const plan = editing(EINKAUF, (linked) => {
      const node = findDeclaration(linked, "org:einkauf")?.node;
      const uses = node && statementsOf(node, ast.isUsesStatement)[0];
      return uses === undefined ? [] : replaceListItems(uses, "targets", ["erp", "dms"]);
    });
    expect((await roundTrip(files, plan)).files[EINKAUF]).toBe(
      'department einkauf "Einkauf" {\n  uses erp, // note erp\n    // note crm\n    dms\n}\n',
    );
  });

  test("replaceListItems replaces item by item where comments lie between the items", async () => {
    async function replaced(list: string, items: readonly string[]): Promise<string> {
      const files = {
        [SYSTEMS]: ["erp", "crm", "dms", "mes", "plm"]
          .map((id) => `system ${id} "${id.toUpperCase()}" {}\n`)
          .join(""),
        [EINKAUF]: `department einkauf "Einkauf" {\n  uses ${list}\n}\n`,
      };
      const plan = editing(EINKAUF, (linked) => {
        const node = findDeclaration(linked, "org:einkauf")?.node;
        const uses = node && statementsOf(node, ast.isUsesStatement)[0];
        return uses === undefined ? [] : replaceListItems(uses, "targets", items);
      });
      const after = (await roundTrip(files, plan)).files[EINKAUF] ?? "";
      return after.split("\n")[1] ?? "";
    }
    // As many new items as old ones: each takes an old one's place.
    expect(await replaced("erp, /* a */ crm, dms", ["erp", "dms", "crm"])).toBe(
      "  uses erp, /* a */ dms, crm",
    );
    // More: the surplus follows the last replaced item.
    expect(await replaced("erp, crm /* c */, dms", ["erp", "mes", "plm", "dms"])).toBe(
      "  uses erp, mes, plm /* c */, dms",
    );
    // Fewer: the surplus old items go as `removeListItems` removes them.
    expect(await replaced("erp, crm /* c */, dms, mes", ["erp", "plm", "mes"])).toBe(
      "  uses erp, plm /* c */, mes",
    );
    // Without comments the differing part is written as one.
    expect(await replaced("erp,crm,  dms", ["mes", "plm", "dms"])).toBe("  uses mes,  plm,  dms");
  });
});

describe("one-line blocks: separators and emptied blocks", () => {
  const text = 'system erp "ERP" { owner it  category erp  tags "x" }\n';

  test("insertStatement writes the given separator on a shared line", async () => {
    const after = await editSystems(
      text,
      ensureInSystem("erp", (system) => hasTag(system, "y"), 'tags "y"'),
    );
    expect(after).toBe('system erp "ERP" { owner it  category erp  tags "x" tags "y" }\n');
    const separated = await editSystems(
      text,
      editing(SYSTEMS, (linked) => {
        const system = declaration(linked, "element:erp", ast.isSystem);
        if (hasTag(system, "y")) return [];
        const [owner] = statementsOf(system, ast.isOwnerStatement);
        return [
          ...insertStatement(system, 'tags "y"', undefined, { separator: "  " }),
          ...insertStatement(
            system,
            'description "D"',
            { before: owner as AstNode },
            { separator: "  " },
          ),
        ];
      }),
    );
    expect(separated).toBe(
      'system erp "ERP" { description "D"  owner it  category erp  tags "x"  tags "y" }\n',
    );
  });

  test("removeNodes with oneLineBlock compact keeps the separators and drops an emptied block", async () => {
    function removing(guards: ((node: unknown) => node is AstNode)[]): Plan {
      return editing(SYSTEMS, (linked) => {
        const system = declaration(linked, "element:erp", ast.isSystem);
        const nodes = guards.flatMap((guard) => statementsOf(system, guard));
        return removeNodes(nodes, { oneLineBlock: "compact" });
      });
    }
    expect(await editSystems(text, removing([ast.isOwnerStatement]))).toBe(
      'system erp "ERP" { category erp  tags "x" }\n',
    );
    expect(await editSystems(text, removing([ast.isCategoryStatement]))).toBe(
      'system erp "ERP" { owner it  tags "x" }\n',
    );
    expect(await editSystems(text, removing([ast.isCategoryStatement, ast.isTagsStatement]))).toBe(
      'system erp "ERP" { owner it }\n',
    );
    // An emptied block loses its braces (a one-line column, test/edit-schema.test.ts); a
    // comment keeps them; a multi-line block is removed from as ever.
    const all = [ast.isOwnerStatement, ast.isCategoryStatement, ast.isTagsStatement];
    expect(await editSystems('system erp "ERP" { /* bleibt */ owner it }\n', removing(all))).toBe(
      'system erp "ERP" { /* bleibt */ }\n',
    );
    expect(
      await editSystems('system erp "ERP" {\n  owner it\n}\n', removing([ast.isOwnerStatement])),
    ).toBe('system erp "ERP" {\n}\n');
  });
});

describe("removeNode with blankLines: collapse", () => {
  function removingRole(id: string): Plan {
    return editing(EINKAUF, (linked) => {
      const role = findDeclaration(linked, `role:einkauf.${id}`)?.node;
      return role === undefined ? [] : removeNode(role, { blankLines: "collapse" });
    });
  }

  async function removed(lines: readonly string[], id: string): Promise<string> {
    return roundTripFile(EINKAUF, lines.join("\n"), removingRole(id));
  }

  test("takes the blank line above when the line below is blank, a } line or the end", async () => {
    expect(
      await removed(
        ["department einkauf {", '  role x "X"', "", '  role a "A"', "", '  role b "B"', "}", ""],
        "a",
      ),
    ).toBe('department einkauf {\n  role x "X"\n\n  role b "B"\n}\n');
    expect(
      await removed(["department einkauf {", '  role x "X"', "", '  role a "A"', "}", ""], "a"),
    ).toBe('department einkauf {\n  role x "X"\n}\n');
  });

  test("takes the blank line below after a { line; keeps blank lines between code", async () => {
    expect(
      await removed(["department einkauf {", '  role a "A"', "", '  role b "B"', "}", ""], "a"),
    ).toBe('department einkauf {\n  role b "B"\n}\n');
    expect(
      await removed(
        ["department einkauf {", '  role x "X"', '  role a "A"', "", '  role b "B"', "}", ""],
        "a",
      ),
    ).toBe('department einkauf {\n  role x "X"\n\n  role b "B"\n}\n');
  });

  test("keeps CRLF; blank lines that do not touch the removed lines stay", async () => {
    expect(
      await roundTripFile(
        EINKAUF,
        'department einkauf {\r\n  role x "X"\r\n\r\n  role a "A"\r\n\r\n  role b "B"\r\n}\r\n',
        removingRole("a"),
      ),
    ).toBe('department einkauf {\r\n  role x "X"\r\n\r\n  role b "B"\r\n}\r\n');
    expect(
      await roundTripFile(EINKAUF, 'department einkauf {\n  role x "X"\n}\n\n', removingRole("x")),
    ).toBe("department einkauf {\n}\n\n");
  });
});

describe("literals", () => {
  const values = [
    "",
    "Werk B",
    'Sag "Hallo"',
    "C:\\temp\\x",
    "C:\\new",
    "ende\\",
    "a\\\\b",
    'a\\"b',
    "zwei\nZeilen",
    "\\\u2028",
  ];

  test.each(values)("stringLiteral(%j) reads back as the value", (value) => {
    expect(convertString(stringLiteral(value))).toBe(value);
  });

  test("stringLiteral keeps backslashes that start no escape", () => {
    expect(stringLiteral("C:\\temp")).toBe('"C:\\temp"');
    expect(stringLiteral("C:\\new")).toBe('"C:\\\\new"');
    expect(stringLiteral("a\r\nb\rc")).toBe('"a\\nb\\nc"');
  });

  test.each([
    "Zeile 1\nZeile 2",
    "  eingerückt\nnicht",
    "\nleere erste Zeile",
    "leere letzte Zeile\n",
    "Absatz\n\nAbsatz",
    'mit "Anführungszeichen" und \\ Backslash',
  ])("textLiteral(%j) reads back as the value", (value) => {
    const lines = textLiteral(value);
    const text = lines
      .map((line) => (line.text === "" ? "" : `${"  ".repeat(line.depth + 1)}${line.text}`))
      .join("\n")
      .trimStart();
    const read = text.startsWith('"""') ? convertTextBlock(text) : convertString(text);
    expect(read).toBe(value);
  });

  test("textLiteral writes a text block only where it holds the value exactly", () => {
    expect(textLiteral("eine Zeile")).toEqual([{ depth: 0, text: '"eine Zeile"' }]);
    expect(textLiteral('a\n"""b')).toEqual([{ depth: 0, text: '"a\\n\\"\\"\\"b"' }]);
    expect(textLiteral("a  \nb")).toEqual([{ depth: 0, text: '"a  \\nb"' }]);
    expect(textLiteral("a\r\nb")).toEqual([
      { depth: 0, text: '"""' },
      { depth: 1, text: "a" },
      { depth: 1, text: "b" },
      { depth: 1, text: '"""' },
    ]);
  });
});

describe("SourceText", () => {
  test.each([
    ["two spaces", "a {\n  b {\n    c\n  }\n}\n", "  "],
    ["four spaces", "a {\n    b\n}\n", "    "],
    ["tabs", "a {\n\tb {\n\t\tc\n\t}\n}\n", "\t"],
    [
      "the most frequent step",
      "a {\n    b\n    c {\n      x\n    }\n    d {\n        e\n    }\n}\n",
      "    ",
    ],
    ["no indentation", "a {}\n", "  "],
  ])("detects the indentation unit: %s", (_name, text, unit) => {
    expect(new SourceText(text).unit).toBe(unit);
  });

  test.each([
    ["a\r\nb\n", "\r\n"],
    ["a\nb\r\n", "\n"],
    ["a\rb", "\r"],
    ["a", "\n"],
  ])("detects the line break of %j", (text, eol) => {
    expect(new SourceText(text).eol).toBe(eol);
  });
});

describe("on the example workspace", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const files = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => name.endsWith(".c4v"))
      .sort()
      .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
  );
  const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

  test("several primitives in two files keep everything else", async () => {
    const plan: Plan = (linked) => {
      const vertrieb: TextEdit[] = [];
      const role = declaration(linked, "role:vertrieb.aussendienst", ast.isRole);
      const uses = statementsOf(role, ast.isUsesStatement)[0];
      if (uses !== undefined && !uses.targets.some((target) => target.$refText === "dms")) {
        vertrieb.push(...addListItem(uses, "targets", "dms"));
      }
      const process = declaration(linked, "process:o2c", ast.isProcess);
      const versand = process.steps.find((step) => step.name === "Task_Versand");
      const via = versand && statementsOf(versand, ast.isViaStatement)[0];
      if (via !== undefined) vertrieb.push(...removeNode(via));
      const description = statementsOf(process, ast.isDescriptionStatement)[0];
      if (description !== undefined) {
        vertrieb.push(...replaceValue(description, "value", textLiteral("Anfrage bis Rechnung.")));
      }
      const erp = declaration(linked, "element:erp", ast.isSystem);
      const systems = hasTag(erp, "kern") ? [] : insertStatement(erp, 'tags "kern"');
      return createWorkspaceEdit({
        files: [
          { file: VERTRIEB, edits: vertrieb },
          { file: SYSTEMS, edits: systems },
        ],
      });
    };
    const result = await roundTrip(files, plan);
    const vertrieb = files[VERTRIEB] ?? "";
    expect(result.files[VERTRIEB]).toBe(
      vertrieb
        .replace("    uses crm\n", "    uses crm, dms\n")
        .replace("      via wms_spedition\n", "")
        .replace(
          'description """\n      Von der Kundenanfrage bis zur Rechnung.\n      Die Fakturierung übernimmt der Vertriebsinnendienst.\n      """',
          'description "Anfrage bis Rechnung."',
        ),
    );
    expect(result.files[SYSTEMS]).not.toBe(files[SYSTEMS]);
    expect(result.linked.diagnostics).toEqual([]);
  });
});

describe("the round-trip harness", () => {
  const files = { [SYSTEMS]: 'system erp "ERP" {\n  url "x"\n}\n' };

  test("fails on a new syntax error", async () => {
    const broken = editing(SYSTEMS, (linked) => {
      const system = declaration(linked, "element:erp", ast.isSystem);
      return hasTag(system, "x") ? [] : insertStatement(system, "tags");
    });
    await expect(roundTrip(files, broken)).rejects.toThrow("new SYN/REF findings");
  });

  test("fails on a new unresolved reference", async () => {
    const dangling = editing(SYSTEMS, (linked) => {
      const system = declaration(linked, "element:erp", ast.isSystem);
      return statementsOf(system, ast.isOwnerStatement).length > 0
        ? []
        : insertStatement(system, "owner nobody");
    });
    await expect(roundTrip(files, dangling)).rejects.toThrow("new SYN/REF findings");
  });

  test("fails on a plan that is not idempotent", async () => {
    const twice = editing(SYSTEMS, (linked) =>
      insertStatement(declaration(linked, "element:erp", ast.isSystem), 'tags "x"'),
    );
    await expect(roundTrip(files, twice)).rejects.toThrow("planning twice");
    await expect(roundTrip(files, twice, { idempotent: false })).resolves.toBeDefined();
  });
});
