// biome-ignore-all lint/suspicious/noTemplateCurlyInString: snippet tab stops, not template literals.
// The declaration templates („Bausteine“): one for every declaration keyword,
// each parses once its tab stops are filled, in every place it fits; the place of a position read
// from the text alone; the snippet text the completion and the editor's panel insert.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  DECLARATION_KEYWORDS,
  DECLARATION_TEMPLATES,
  declarationPlaceAt,
  GROUP_HOMES,
  PLACEHOLDER_KEYS,
  PLACEHOLDER_ROLES,
  type PlaceholderKey,
  TEMPLATE_GROUPS,
  TEMPLATE_PLACES,
  type TemplatePlace,
  templateLine,
  templateParts,
  templateSnippet,
  templatesAt,
  templateText,
} from "../src/templates.js";
import { parse } from "./helpers.js";

/**
 * The declaration keywords read from the grammar itself (`c4visual.langium`): a rule's first
 * keyword when it is followed by `name=` (every keyed declaration, lane and step) or by
 * `property=` (`propertyScale`). A declaration added to the grammar without a template fails here.
 */
function grammarDeclarationKeywords(): string[] {
  const text = readFileSync(new URL("../src/c4visual.langium", import.meta.url), "utf8");
  const found = new Set<string>();
  for (const match of text.matchAll(/^\s+'([A-Za-z]+)'\s+(?:name|property)=/gm)) {
    found.add(match[1] as string);
  }
  return [...found].sort();
}

/** The text a template is parsed in: `<|>` stands for the template, at the place it fits. */
const WRAPPERS: Readonly<Record<Exclude<TemplatePlace, "otherFile">, string>> = {
  catalog: "<|>",
  departmentFile: "<|>",
  department: 'department d "D" {\n<|>\n}',
  system: 'system s "S" {\n<|>\n}',
  container: 'system s "S" {\ncontainer c "C" {\n<|>\n}\n}',
  company: 'company c "C" {\n<|>\n}',
  masterData: 'masterData m "M" {\n<|>\n}',
  group: 'masterData m "M" {\ngroup g "G" {\n<|>\n}\n}',
  transactionData: 'transactionData t "T" {\n<|>\n}',
  schema: 'schema p "P" {\nsystem s\n<|>\n}',
  table: 'schema p "P" {\nsystem s\ntable t "T" {\n<|>\n}\n}',
  process: 'department d "D" {\nprocess p "P" {\n<|>\n}\n}',
  capability: 'capability c "C" {\n<|>\n}',
  valueStream: 'valueStream v "V" {\n<|>\n}',
};

/** Fills a placeholder with a word of its role: ids, texts, references as plain names. */
function fill(key: PlaceholderKey, stop: number): string {
  const role = PLACEHOLDER_ROLES[key];
  if (role === "id") return `id${stop}`;
  if (role === "text") return `Text ${stop}`;
  if (key === "dataField" || key === "dataDate") return `objekt.feld${stop}`;
  return `ref${stop}`;
}

describe("the catalogue", () => {
  test("every declaration keyword of the grammar starts a template", () => {
    expect([...DECLARATION_KEYWORDS].sort()).toEqual(grammarDeclarationKeywords());
    const starts = new Set(
      DECLARATION_TEMPLATES.map((template) => template.keyword.replace(/^local /, "")),
    );
    for (const keyword of DECLARATION_KEYWORDS) expect(starts, keyword).toContain(keyword);
    // The four `local` declarations of a department block (spec §12).
    expect(
      DECLARATION_TEMPLATES.filter((template) => template.keyword.startsWith("local ")).map(
        (template) => template.keyword,
      ),
    ).toEqual(["local system", "local interface", "local masterData", "local transactionData"]);
  });

  test("ids are unique, groups and places known, the group homes are templates", () => {
    const ids = DECLARATION_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const template of DECLARATION_TEMPLATES) {
      expect(TEMPLATE_GROUPS).toContain(template.group);
      for (const place of template.places) expect(TEMPLATE_PLACES).toContain(place);
      expect(template.lines[0]?.startsWith(`${template.keyword} `), template.id).toBe(true);
    }
    for (const [group, id] of Object.entries(GROUP_HOMES)) {
      expect(DECLARATION_TEMPLATES.find((template) => template.id === id)?.group).toBe(group);
    }
    // In the panel's order: the groups as TEMPLATE_GROUPS lists them.
    const order = DECLARATION_TEMPLATES.map((template) => TEMPLATE_GROUPS.indexOf(template.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("tab stops count from 1 without gaps; a mirror repeats an earlier stop; keys are known", () => {
    for (const template of DECLARATION_TEMPLATES) {
      const seen: number[] = [];
      for (const line of template.lines) {
        for (const part of templateParts(line)) {
          if ("text" in part) continue;
          if (part.mirror === true) {
            expect(seen, template.id).toContain(part.stop);
            continue;
          }
          expect(part.stop, template.id).toBe(seen.length + 1);
          seen.push(part.stop);
          if (part.key !== undefined) expect(PLACEHOLDER_KEYS).toContain(part.key);
        }
      }
      expect(seen.length, template.id).toBeGreaterThanOrEqual(2);
    }
  });

  test("each template parses once its tab stops are filled, in every place it fits", () => {
    for (const template of DECLARATION_TEMPLATES) {
      const text = templateText(template, fill);
      expect(text).not.toMatch(/\$\{|\$\d/);
      for (const place of template.places) {
        if (place === "otherFile") continue;
        const source = WRAPPERS[place].replace("<|>", text);
        expect(parse(source).diagnostics, `${template.id} in ${place}:\n${source}`).toEqual([]);
      }
    }
  });
});

describe("snippets", () => {
  const system = DECLARATION_TEMPLATES.find((template) => template.id === "system");
  const zones = DECLARATION_TEMPLATES.find((template) => template.id === "zoneAndAsset");
  const local = DECLARATION_TEMPLATES.find((template) => template.id === "localSystem");
  if (system === undefined || zones === undefined || local === undefined) {
    throw new Error("missing templates");
  }

  test("without words: empty tab stops, values as written, mirrors as $n", () => {
    expect(templateSnippet(system)).toBe(
      'system $1 "$2" {\n\tcategory ${3:erp}\n\tvendor "$4"\n\towner $5\n}',
    );
    expect(templateSnippet(zones)).toContain("\tzone $1\n");
  });

  test("with words: placeholders pre-selected, $ } \\ escaped; `skip` leaves out `local `", () => {
    const words: Partial<Record<PlaceholderKey, string>> = { name: "Na}me", vendor: "$5 \\ x" };
    const snippet = templateSnippet(system, (key) => words[key] ?? key);
    expect(snippet).toBe(
      'system ${1:id} "${2:Na\\}me}" {\n\tcategory ${3:erp}\n\tvendor "${4:\\$5 \\\\ x}"\n\towner ${5:department}\n}',
    );
    expect(templateSnippet(local, () => "", "local ")).toMatch(/^system \$1 "\$2" \{/);
  });

  test("a line for display: declaration keyword, attribute keywords, strings, stops", () => {
    expect(templateLine('local system ${1:id} "${2:name}" {')).toEqual([
      { text: "local", role: "declarationKeyword" },
      { text: " ", role: "plain" },
      { text: "system", role: "declarationKeyword" },
      { text: " ", role: "plain" },
      { stop: 1, key: "id" },
      { text: " ", role: "plain" },
      { text: '"', role: "string" },
      { stop: 2, key: "name" },
      { text: '"', role: "string" },
      { text: " ", role: "plain" },
      { text: "{", role: "operator" },
    ]);
    // A statement that starts with a declaration keyword stays an attribute keyword.
    expect(templateLine("\tsystem ${7:system}")[1]).toEqual({
      text: "system",
      role: "attributeKeyword",
    });
    expect(templateLine('\ttrigger schedule "${6:schedule}"')[3]).toEqual({
      text: "schedule",
      role: "fixedValue",
    });
  });
});

/** The place at `<|>` in `text` written as `path`. */
function placeAt(path: string, text: string) {
  const offset = text.indexOf("<|>");
  return declarationPlaceAt(path, text.replace("<|>", ""), offset);
}

describe("the place of a position", () => {
  test("the file's kind at the top level", () => {
    expect(placeAt("catalog/systems.c4v", "<|>")).toEqual({
      file: "catalog",
      depth: 0,
      place: "catalog",
    });
    expect(placeAt("departments/einkauf/p.c4v", "x\n<|>")).toEqual({
      file: "department",
      depth: 0,
      place: "departmentFile",
    });
    expect(placeAt("model.c4v", "<|>")).toEqual({
      file: "other",
      depth: 0,
      place: "otherFile",
    });
    expect(placeAt("c4visual.json", "{<|>")).toEqual({ file: "none", depth: 0 });
  });

  test("the innermost open block, its keyword and id", () => {
    const department =
      'department controlling "Controlling" {\n  measure m "M" { unit "EUR" }\n<|>\n}';
    expect(placeAt("departments/controlling/k.c4v", department)).toEqual({
      file: "department",
      depth: 1,
      block: { keyword: "department", name: "controlling" },
      place: "department",
    });
    // A contribution block without a display name, a local system, a nested block.
    expect(placeAt("departments/e/p.c4v", "department e {\n<|>").place).toBe("department");
    expect(
      placeAt("departments/e/p.c4v", 'department e {\nlocal system x "X" {\n<|>\n}\n}'),
    ).toEqual({
      file: "department",
      depth: 2,
      block: { keyword: "system", name: "x" },
      place: "system",
    });
    expect(placeAt("catalog/s.c4v", 'system erp "ERP" {\ncontainer app "App" {\n<|>').place).toBe(
      "container",
    );
    expect(placeAt("catalog/s.c4v", 'schema p "P" {\ntable t "T" {\n<|>').place).toBe("table");
  });

  test("blocks where no declaration stands: properties, interface, step, relationship", () => {
    expect(placeAt("catalog/s.c4v", 'system erp "ERP" {\nproperties {\n<|>')).toEqual({
      file: "catalog",
      depth: 2,
      block: { keyword: "properties" },
    });
    expect(placeAt("catalog/i.c4v", 'interface i erp.pps -> crm "I" {\n<|>')).toEqual({
      file: "catalog",
      depth: 1,
      block: { keyword: "interface", name: "i" },
    });
    expect(placeAt("catalog/s.c4v", 'system erp "ERP" {\napp -> db "liest" {\n<|>')).toEqual({
      file: "catalog",
      depth: 2,
      block: { keyword: "" },
    });
    const step = 'department e {\nprocess p "P" {\nstep s1 "S" {\n<|>';
    expect(placeAt("departments/e/p.c4v", step).block).toEqual({ keyword: "step", name: "s1" });
    expect(placeAt("departments/e/p.c4v", step).place).toBeUndefined();
  });

  test("braces in strings, text blocks and comments do not count; a closed block is left", () => {
    const text = [
      'system erp "ERP {" {',
      '  description """ { """',
      "  // }",
      "  /* } */",
      "<|>",
    ].join("\n");
    expect(placeAt("catalog/s.c4v", text).place).toBe("system");
    expect(placeAt("catalog/s.c4v", 'system erp "ERP" {\n}\n<|>').place).toBe("catalog");
  });

  test("the templates of each place, in the catalogue's order", () => {
    const ids = (place: TemplatePlace) => templatesAt(place).map((template) => template.id);
    expect(ids("catalog")).toEqual([
      "system",
      "zoneAndAsset",
      "asset",
      "propertyScale",
      "systemGuide",
      "interface",
      "capability",
      "valueStream",
      "masterData",
      "transactionData",
      "schemaWithTable",
      "company",
      "actor",
    ]);
    expect(ids("departmentFile")).toEqual(["department"]);
    expect(ids("otherFile")).toEqual([...ids("catalog"), "department"]);
    expect(ids("department")).toEqual([
      "localSystem",
      "localInterface",
      "process",
      "document",
      "localMasterData",
      "localTransactionData",
      "measureFromData",
      "measureFormula",
      "report",
      "role",
    ]);
    expect(ids("process")).toEqual(["lane", "step"]);
    expect(ids("valueStream")).toEqual(["stage"]);
    expect(templatesAt(undefined)).toEqual([]);
    const every = new Set(
      TEMPLATE_PLACES.flatMap((place) => templatesAt(place).map((template) => template.id)),
    );
    expect(every.size).toBe(DECLARATION_TEMPLATES.length);
  });
});
