import { readFileSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import {
  contentIdOf,
  documentsByElement,
  type FileSet,
  isDocumentPath,
  SOFT_KEYWORDS_BY_VERSION,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { documentsOf } from "./helpers";

// The spec's example of spec 1.6 (spec §21): the blocks of that section are one workspace, each
// `c4v` block in the file its first line names, the `json` block as `c4visual.json` and each
// `markdown` block in the file the line above it names. It uses the words spec 1.6 adds and
// compiles with zero diagnostics, so the reference never shows an example that the compiler
// reports. The spec is a test input of this package (packages/engine/turbo.json).

const SPEC = new URL("../../../docs/reference/language-specification.md", import.meta.url);

/** The section `## 21. …` of the spec: up to the next `## ` heading that is not inside a block. */
function exampleSection(): string {
  const lines = readFileSync(SPEC, "utf8").replaceAll("\r\n", "\n").split("\n");
  const start = lines.findIndex((line) => line.startsWith("## 21. "));
  if (start < 0) throw new Error("language-specification.md has no section 21");
  let fenced = false;
  let end = start + 1;
  for (; end < lines.length; end++) {
    const line = lines[end] ?? "";
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) break;
  }
  return lines.slice(start, end).join("\n");
}

/** The section's code blocks as a workspace. */
function exampleFiles(section: string): FileSet {
  const files = new Map<string, string>();
  const add = (path: string | undefined, body: string) => {
    if (path === undefined) throw new Error(`a block names no file:\n${body}`);
    expect(files.has(path), path).toBe(false);
    files.set(path, body);
  };
  let above = "";
  for (const part of section.split(/^(```\w+\n[\s\S]*?^```)$/gm)) {
    const [, language, body = ""] = /^```(\w+)\n([\s\S]*?)^```$/m.exec(part) ?? [];
    if (language === undefined) above = part;
    else if (language === "json") add("c4visual.json", body);
    else if (language === "c4v") add(/^\/\/ (\S+\.c4v)\n/.exec(body)?.[1], body);
    else {
      expect(language, "a block is c4v, json or markdown").toBe("markdown");
      // The last path the paragraph above the block starts with: `departments/…/x.md`.
      add([...above.matchAll(/^`(\S+\.md)`/gm)].at(-1)?.[1], body);
    }
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

let files: FileSet;
let result: CompileResult;

beforeAll(async () => {
  files = exampleFiles(exampleSection());
  result = await compile(files, documentsOf(files));
});

describe("the spec's example of spec 1.6 (spec §21)", () => {
  test("is one workspace: the settings, catalog and department files, and the texts", () => {
    expect([...files.keys()]).toEqual([
      "c4visual.json",
      "catalog/anleitungen/erp-fehler.md",
      "catalog/data.c4v",
      "catalog/interfaces.c4v",
      "catalog/organization.c4v",
      "catalog/systems.c4v",
      "catalog/value-streams.c4v",
      "departments/einkauf/anleitungen/bestellung-anlegen.md",
      "departments/einkauf/einkauf.c4v",
      "departments/einkauf/testfaelle/bestellung.md",
      "departments/it/it.c4v",
      "departments/logistik/logistik.c4v",
    ]);
  });

  test("compiles with zero diagnostics", () => {
    expect(result.diagnostics).toEqual([]);
    expect(result.stats.files).toMatchObject({ document: 3, ignored: 0 });
  });

  test("uses the words spec 1.6 adds", () => {
    const text = [...files]
      .filter(([path]) => path.endsWith(".c4v"))
      .map(([, body]) => body)
      .join("\n");
    for (const word of SOFT_KEYWORDS_BY_VERSION["1.6"])
      expect(text, word).toMatch(new RegExp(`\\b${word}\\b`));
  });

  test("derives what the section says: the keys and which document belongs where", () => {
    expect(Object.keys(result.model.elements).filter((key) => key.startsWith("document:"))).toEqual(
      [
        "document:einkauf.bestellung_anlegen",
        "document:einkauf.bestellung_testen",
        "document:einkauf.erp_anmelden",
        "document:erp_fehler",
        "document:logistik.lieferung_annehmen",
      ],
    );
    expect(documentsByElement(result.model)).toEqual({
      "element:erp": [{ document: "document:erp_fehler" }],
      "interface:erp_wms": [{ document: "document:erp_fehler" }],
      "process:material_bestellen": [
        { document: "document:einkauf.bestellung_anlegen", step: "bestellen" },
        { document: "document:einkauf.bestellung_testen" },
      ],
      "process:wareneingang_buchen": [
        { document: "document:logistik.lieferung_annehmen", step: "annehmen" },
      ],
    });
  });

  test("without an instruction, the process gets the warning the section names, and when", async () => {
    const without = async (id: string, setting = "") => {
      const changed = new Map(
        [...files].map(([path, text]) => [
          path,
          path === "c4visual.json"
            ? text.replace("{", `{${setting}`)
            : text.replace(new RegExp(`^  document ${id} "[^]*?^  }\n`, "m"), ""),
        ]),
      );
      const { diagnostics } = await compile(changed, documentsOf(changed));
      return diagnostics.filter(({ code }) => code === "C4V-DOC-006").map(({ target }) => target);
    };
    expect(await without("bestellung_anlegen")).toEqual(["process:material_bestellen"]);
    expect(await without("lieferung_annehmen")).toEqual([]);
    const always = ` "workInstructionWarnings": { "company": "always" },`;
    expect(await without("lieferung_annehmen", always)).toEqual(["process:wareneingang_buchen"]);
  });

  test("every document with a file carries the content id of its text", () => {
    const texts = Object.values(result.model.elements).flatMap((element) =>
      element.kind === "document" && element.file !== undefined
        ? [[element.file, element.content]]
        : [],
    );
    expect(texts.sort()).toEqual(
      [...files]
        .filter(([path]) => isDocumentPath(path))
        .map(([path, text]) => [path, contentIdOf(text)]),
    );
  });
});
