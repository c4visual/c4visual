// The „Bausteine | Elemente“ panel's rules without React: the groups at a place with their
// notes, the filter, the elements' order (what fits first), the cursor's offset, where an insert
// goes, the remembered state, and every template's snippet in Monaco's own snippet parser.
import {
  DECLARATION_TEMPLATES,
  type DeclarationTemplate,
  type PlaceholderKey,
  templateSnippet,
  templateText,
} from "@c4visual/dsl/templates";
import { compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import { SnippetParser } from "monaco-editor/editor/contrib/snippet/browser/snippetParser";
import { afterEach, describe, expect, test } from "vitest";
import {
  blockGroups,
  ELEMENT_KIND_ORDER,
  elementResults,
  elsewhereKey,
  initialBlocksState,
  offsetAt,
  saveBlocksState,
} from "../src/features/editor/blocks";
import {
  BLOCKS_OPEN_FILES_FROM,
  BLOCKS_OPEN_MEDIUM_FROM,
  BLOCKS_OPEN_WIDE_FROM,
  BLOCKS_RAIL_MEDIUM_FROM,
  BLOCKS_RAIL_WIDE_FROM,
  BLOCKS_RAIL_WIDTH,
  BLOCKS_WIDTH,
  EDITOR_BLOCKS_OPEN_LAYOUT,
  EDITOR_BLOCKS_RAIL_LAYOUT,
  EDITOR_LAYOUT,
  EDITOR_MIN_WIDTH,
  editorLayout,
  editorLayoutClasses,
  FILES_WIDTH,
  PANEL_GAP,
  PREVIEW_WIDTH,
} from "../src/features/editor/editor-layout";
import { elementInsertText, snippetPlacement } from "../src/features/editor/monaco/insert";
import {
  PALETTE_ELEMENT_KINDS,
  type PaletteElement,
} from "../src/features/element/palette-elements";

/** A template's "name and line": its id, so the filter's matches are plain to read. */
const NAMES = (template: DeclarationTemplate) => template.id;

describe("blockGroups", () => {
  const rows = (place: Parameters<typeof blockGroups>[0], filter = "") =>
    blockGroups(place, filter, NAMES).map(
      (group) =>
        `${group.group}: ${group.templates.map((template) => template.id).join(" ")}${group.elsewhere ? " (elsewhere)" : ""}`,
    );

  test("the seven groups in their order, what fits, a note where a group belongs", () => {
    expect(rows("department")).toEqual([
      "systems: localSystem",
      "interfaces: localInterface",
      "processes: process document",
      "masterData: localMasterData localTransactionData",
      "measures: measureFromData measureFormula report",
      "sources:  (elsewhere)",
      "organization: role",
    ]);
    expect(rows("catalog")).toEqual([
      "systems: system zoneAndAsset asset propertyScale systemGuide",
      "interfaces: interface",
      "processes: capability valueStream (elsewhere)",
      "masterData: masterData transactionData",
      "measures:  (elsewhere)",
      "sources: schemaWithTable",
      "organization: company actor",
    ]);
    // No file, or a block without declarations: every group says where it belongs.
    expect(rows(undefined).every((row) => row.endsWith(" (elsewhere)"))).toBe(true);
  });

  test("at a department file's top level only a department fits; processes and KPIs point into its block", () => {
    expect(rows("departmentFile")).toContain("processes:  (elsewhere)");
    expect(rows("departmentFile")).toContain("measures:  (elsewhere)");
    expect(elsewhereKey("processes", "departmentFile")).toBe(
      "editor.blocks.groups.processes.elsewhereInDepartmentFile",
    );
    expect(elsewhereKey("measures", "departmentFile")).toBe(
      "editor.blocks.groups.measures.elsewhereInDepartmentFile",
    );
    expect(elsewhereKey("processes", "catalog")).toBe("editor.blocks.groups.processes.elsewhere");
    expect(elsewhereKey("systems", "departmentFile")).toBe(
      "editor.blocks.groups.systems.elsewhere",
    );
  });

  test("a filter keeps the matching templates by name, line or keyword, and drops the notes", () => {
    expect(rows("department", "local inter")).toEqual(["interfaces: localInterface"]);
    expect(rows("department", "MEASURE")).toEqual(["measures: measureFromData measureFormula"]);
    expect(rows("department", "zzz")).toEqual([]);
  });
});

function element(kind: PaletteElement["kind"], path: string, name = path): PaletteElement {
  return {
    key: `${kind}:${path}`,
    kind,
    name,
    path,
    keywords: [name],
    fullText: [],
    hint: { key: "system", params: {} },
    target: { page: "element", key: `${kind}:${path}` },
  };
}

describe("elementResults", () => {
  const elements = [
    element("system", "rechnungswesen", "Rechnungswesen"),
    element("interface", "erp_kunde_rechnung", "Ausgangsrechnungen"),
    element("transactionData", "rechnung", "Ausgangsrechnung"),
    element("field", "rechnung.datum", "Rechnungsdatum"),
    element("field", "rechnung.nummer", "Rechnungsnummer"),
    element("table", "erp_dbo.rechnungskopf", "RECHNUNGSKOPF"),
  ];
  const groups = (search: string, accepts: readonly string[] = []) =>
    elementResults(elements, search, accepts).groups.map(
      (group) =>
        `${group.kind}${group.fits ? "*" : ""}: ${group.elements.map((each) => each.path).join(" ")}`,
    );

  test("the kinds the reference accepts first, then their family, then the rest", () => {
    expect(groups("rechnung", ["field"])).toEqual([
      "field*: rechnung.datum rechnung.nummer",
      "transactionData: rechnung",
      "system: rechnungswesen",
      "interface: erp_kunde_rechnung",
      "table: erp_dbo.rechnungskopf",
    ]);
    // `group` is the palette's attributeGroup; a kind without matches has no group.
    expect(groups("rechnung", ["masterData", "group", "transactionData"])[0]).toBe(
      "transactionData*: rechnung",
    );
    expect(elementResults(elements, "rechnung", ["field"]).count).toBe(6);
  });

  test("an empty search lists what fits, nothing without a reference; at most `limit` rows", () => {
    expect(groups("", ["field"])).toEqual(["field*: rechnung.datum rechnung.nummer"]);
    expect(groups("")).toEqual([]);
    const limited = elementResults(elements, "rechnung", [], 2);
    expect(limited.count).toBe(6);
    expect(limited.groups.flatMap((group) => group.elements)).toHaveLength(2);
    expect(new Set(ELEMENT_KIND_ORDER).size).toBe(ELEMENT_KIND_ORDER.length);
  });

  test("a fitting kind lists only what is in reach of the position (spec 1.6)", () => {
    const entry = (key: string, kind: PaletteElement["kind"], department?: string) =>
      ({
        ...(elements[0] as PaletteElement),
        key,
        kind,
        name: key,
        path: key.slice(key.indexOf(":") + 1),
        keywords: [key],
        fullText: [],
        ...(department === undefined ? {} : { department }),
      }) satisfies PaletteElement;
    const all = [
      entry("process:p2p", "process", "org:einkauf"),
      entry("process:versand", "process", "org:logistik"),
      entry("element:erp", "system"),
      entry("element:einkauf.liste", "system", "org:einkauf"),
    ];
    const keys = (search: string, accepts: string[], reach: Parameters<typeof elementResults>[4]) =>
      elementResults(all, search, accepts, undefined, reach).groups.flatMap((group) =>
        group.elements.map((element) => element.key),
      );
    expect(keys("", ["process"], { department: "org:einkauf" })).toEqual(["process:p2p"]);
    expect(keys("versand", ["process"], { department: "org:einkauf" })).toEqual([]);
    expect(keys("", ["system", "module"], { catalogOnly: true })).toEqual(["element:erp"]);
    // Every other position as before, and other kinds are never left out.
    expect(keys("", ["process"], {})).toEqual(["process:p2p", "process:versand"]);
    expect(keys("liste", ["process"], { department: "org:logistik" })).toEqual([
      "element:einkauf.liste",
    ]);
  });

  test("every kind of the search has its place in the order and its heading in both languages", () => {
    expect([...ELEMENT_KIND_ORDER].sort()).toEqual([...PALETTE_ELEMENT_KINDS].sort());
    for (const locale of ["de", "en"] as const) {
      const { kinds } = getResources(locale, "ui").editor.blocks.elements;
      expect(Object.keys(kinds).sort(), locale).toEqual([...PALETTE_ELEMENT_KINDS].sort());
    }
  });
});

test("offsetAt counts 1-based lines and columns", () => {
  expect(offsetAt("ab\ncd\n", 1, 1)).toBe(0);
  expect(offsetAt("ab\ncd\n", 2, 2)).toBe(4);
  expect(offsetAt("ab\ncd\n", 9, 1)).toBe(6);
});

test("a snippet goes on its own line at the block's depth; a path after a word gets a space", () => {
  expect(snippetPlacement("   ", 1, "  ")).toEqual({ replaceLine: true, text: "  " });
  expect(snippetPlacement("  owner it", 2, "\t")).toEqual({ replaceLine: false, text: "\n\t\t" });
  expect(elementInsertText("  by", "rechnung.datum")).toBe(" rechnung.datum");
  expect(elementInsertText("  by ", "rechnung.datum")).toBe("rechnung.datum");
  expect(elementInsertText("  by rechnung.", "datum")).toBe("datum");
});

describe("the remembered state", () => {
  afterEach(() => localStorage.removeItem("c4v.editorBlocks"));

  test("open where the wide layout fits, else the rail, until the user chooses", () => {
    expect(initialBlocksState(1652, BLOCKS_OPEN_WIDE_FROM)).toBe("open");
    expect(initialBlocksState(1012, BLOCKS_OPEN_WIDE_FROM)).toBe("closed");
    saveBlocksState("closed");
    expect(initialBlocksState(1652, BLOCKS_OPEN_WIDE_FROM)).toBe("closed");
    saveBlocksState("open");
    expect(initialBlocksState(1012, BLOCKS_OPEN_WIDE_FROM)).toBe("open");
  });
});

describe("the layout with the panel", () => {
  test("the breakpoints keep the editor at its 500px beside the panel", () => {
    expect(BLOCKS_OPEN_MEDIUM_FROM).toBe(BLOCKS_WIDTH + PANEL_GAP + EDITOR_MIN_WIDTH);
    expect(BLOCKS_OPEN_FILES_FROM).toBe(FILES_WIDTH + PANEL_GAP + BLOCKS_OPEN_MEDIUM_FROM);
    expect(BLOCKS_OPEN_WIDE_FROM).toBe(BLOCKS_OPEN_FILES_FROM + PANEL_GAP + PREVIEW_WIDTH);
    expect(BLOCKS_RAIL_MEDIUM_FROM).toBe(
      FILES_WIDTH + PANEL_GAP + BLOCKS_RAIL_WIDTH + PANEL_GAP + EDITOR_MIN_WIDTH,
    );
    expect([
      BLOCKS_OPEN_MEDIUM_FROM,
      BLOCKS_OPEN_FILES_FROM,
      BLOCKS_OPEN_WIDE_FROM,
      BLOCKS_RAIL_MEDIUM_FROM,
      BLOCKS_RAIL_WIDE_FROM,
    ]).toEqual([804, 1052, 1452, 812, 1212]);
    // 1920 with the sidebar: the wide layout with the panel open; 1280: the rail
    // beside the editor, the panel open in the file list's column.
    expect(1920 - 220 - 48).toBeGreaterThanOrEqual(BLOCKS_OPEN_WIDE_FROM);
    expect(editorLayout(1280 - 220 - 48)).toBe("medium");
    expect(1280 - 220 - 48).toBeLessThan(BLOCKS_OPEN_FILES_FROM);
    expect(1280 - 220 - 48).toBeGreaterThanOrEqual(BLOCKS_RAIL_MEDIUM_FROM);
  });

  test("the classes query the same breakpoints; the page without the panel keeps its own", () => {
    const queries = (classes: Record<string, string>) =>
      [
        ...new Set(
          Object.values(classes)
            .join(" ")
            .split(" ")
            .flatMap((name) => /^@min-\[(\d+)px\]:/.exec(name)?.slice(1) ?? [])
            .map(Number),
        ),
      ].sort((a, b) => a - b);
    expect(queries(EDITOR_BLOCKS_OPEN_LAYOUT)).toEqual([
      BLOCKS_OPEN_MEDIUM_FROM,
      BLOCKS_OPEN_FILES_FROM,
      BLOCKS_OPEN_WIDE_FROM,
    ]);
    expect(queries(EDITOR_BLOCKS_RAIL_LAYOUT)).toEqual([
      BLOCKS_RAIL_MEDIUM_FROM,
      BLOCKS_RAIL_WIDE_FROM,
    ]);
    expect(EDITOR_BLOCKS_OPEN_LAYOUT.workspace).toContain(
      `@min-[${BLOCKS_OPEN_FILES_FROM}px]:grid-cols-[${FILES_WIDTH}px_${BLOCKS_WIDTH}px_minmax(0,1fr)]`,
    );
    expect(EDITOR_BLOCKS_RAIL_LAYOUT.workspace).toContain(
      `@min-[${BLOCKS_RAIL_MEDIUM_FROM}px]:grid-cols-[${FILES_WIDTH}px_${BLOCKS_RAIL_WIDTH}px_minmax(0,1fr)]`,
    );
    expect(EDITOR_BLOCKS_OPEN_LAYOUT.preview).toContain(
      `@min-[${BLOCKS_OPEN_WIDE_FROM}px]:w-[${PREVIEW_WIDTH}px]`,
    );
    expect(editorLayoutClasses(false, "open")).toBe(EDITOR_BLOCKS_OPEN_LAYOUT);
    expect(editorLayoutClasses(false, "closed")).toBe(EDITOR_BLOCKS_RAIL_LAYOUT);
    expect(editorLayoutClasses(false)).toBe(EDITOR_LAYOUT);
    expect(EDITOR_LAYOUT.filesArea).toBe("contents");
    expect(Object.keys(EDITOR_BLOCKS_OPEN_LAYOUT).sort()).toEqual(
      Object.keys(EDITOR_LAYOUT).sort(),
    );
  });
});

test.each(locales)(
  "%s: the zone and asset starter links its own zone in an empty catalog",
  async (locale) => {
    const template = DECLARATION_TEMPLATES.find((entry) => entry.id === "zoneAndAsset");
    if (!template) throw new Error("Missing zone and asset starter");
    const words = getResources(locale, "ui").editor.blocks.placeholders;
    const source = templateText(template, (key) => words[key]);
    const result = await compile(
      new Map([
        ["c4visual.json", '{"dslVersion":"0"}'],
        ["catalog/organization.c4v", 'company example "Example" {}'],
        ["catalog/ot.c4v", source],
      ]),
    );
    expect(result.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(source).toContain(`zone ${words.zoneId}`);
    expect(
      Object.values(result.model.elements).find((element) => element.kind === "asset")?.zone,
    ).toBe(`element:${words.zoneId}`);
  },
);

describe("every template's snippet in Monaco's snippet parser", () => {
  test.each(locales)(
    "%s: the placeholders' words pre-selected, the text as the dsl fills it",
    (locale) => {
      const words = getResources(locale, "ui").editor.blocks.placeholders as Readonly<
        Record<PlaceholderKey, string>
      >;
      for (const template of DECLARATION_TEMPLATES) {
        const snippet = new SnippetParser().parse(
          templateSnippet(template, (key) => words[key]),
          true,
        );
        expect(snippet.toString(), template.id).toBe(templateText(template, (key) => words[key]));
        const stops = new Set(snippet.placeholders.map((placeholder) => placeholder.index));
        expect(stops.size, template.id).toBeGreaterThanOrEqual(3);
        // The UI names every template.
        expect(
          getResources(locale, "ui").editor.blocks.templates[template.id as "system"]?.name,
        ).toBeTruthy();
      }
    },
  );
});
