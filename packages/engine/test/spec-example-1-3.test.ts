import { readFileSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import {
  elementsOfKind,
  type FileSet,
  processHandOffs,
  processReviewStatus,
  SOFT_KEYWORDS,
  valueStreamsInOrder,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";

// The spec's example of spec 1.3 (spec §19): the blocks of that section are one workspace, each
// `c4v` block in the file its first line names and the `json` block as `c4visual.json`. It uses
// every word spec 1.3 adds and compiles with zero diagnostics, so the reference never shows an
// example that the compiler reports. The spec is a test input of this package
// (packages/engine/turbo.json).

const SPEC = new URL("../../../docs/reference/language-specification.md", import.meta.url);

/** The words spec 1.3 adds (value streams, ADR-0043). */
const SOFT_KEYWORDS_1_3 = ["notTriggers", "stage", "triggers", "valueStream"];

/** The section `## 19. …` of the spec, up to the next `## ` heading or the end. */
function exampleSection(): string {
  const spec = readFileSync(SPEC, "utf8").replaceAll("\r\n", "\n");
  const section = spec.split(/^## 19\. /m)[1]?.split(/^## /m)[0];
  if (section === undefined) throw new Error("language-specification.md has no section 19");
  return section;
}

/** The section's code blocks as a workspace. */
function exampleFiles(section: string): FileSet {
  const files = new Map<string, string>();
  for (const [, language, body = ""] of section.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)) {
    if (language === "json") {
      files.set("c4visual.json", body);
      continue;
    }
    expect(language, "a block is c4v or json").toBe("c4v");
    const path = /^\/\/ (\S+\.c4v)\n/.exec(body)?.[1];
    if (path === undefined) throw new Error(`a c4v block names no file:\n${body}`);
    expect(files.has(path), path).toBe(false);
    files.set(path, body);
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

let files: FileSet;
let result: CompileResult;

beforeAll(async () => {
  files = exampleFiles(exampleSection());
  result = await compile(files);
});

describe("the spec's example of spec 1.3 (spec §19)", () => {
  test("is one workspace: the settings, catalog files and department files", () => {
    expect([...files.keys()]).toEqual([
      "c4visual.json",
      "catalog/data.c4v",
      "catalog/interfaces.c4v",
      "catalog/organization.c4v",
      "catalog/systems.c4v",
      "catalog/value-streams.c4v",
      "departments/buchhaltung/buchhaltung.c4v",
      "departments/it/it.c4v",
      "departments/logistik/logistik.c4v",
      "departments/vertrieb/vertrieb.c4v",
    ]);
  });

  test("compiles with zero diagnostics", () => {
    expect(result.diagnostics).toEqual([]);
  });

  test("uses every word spec 1.3 adds", () => {
    expect(SOFT_KEYWORDS.filter((word) => SOFT_KEYWORDS_1_3.includes(word))).toEqual(
      SOFT_KEYWORDS_1_3,
    );
    const text = [...files.values()].join("\n");
    for (const word of SOFT_KEYWORDS_1_3) expect(text, word).toMatch(new RegExp(`\\b${word}\\b`));
  });

  test("derives what the section says: the stages, places and predecessors, no hint", () => {
    const [stream] = valueStreamsInOrder(result.model);
    expect(stream?.stages.map((stage) => stage.id)).toEqual([
      "angebot",
      "auftrag",
      "versand",
      "faktura",
      "zahlung",
    ]);
    const handOffs = processHandOffs(result.model);
    expect(handOffs["process:lieferung_abwickeln"]?.predecessors).toEqual([
      "process:auftrag_aendern",
      "process:auftrag_erfassen",
    ]);
    expect(handOffs["process:angebot_erstellen"]?.predecessors).toEqual([]);
    expect(handOffs["process:auftrag_aendern"]?.predecessors).toEqual([]);
    expect(handOffs["process:kunden_pflegen"]?.places).toEqual([]);
    expect(Object.values(handOffs).flatMap((h) => h.hints)).toEqual([]);
  });

  test("carries the review statuses the section names (#402)", () => {
    const statuses = Object.fromEntries(
      elementsOfKind(result.model, "process").map((process) => [
        process.id,
        processReviewStatus(result.model, process) ?? null,
      ]),
    );
    expect(statuses).toEqual({
      angebot_erstellen: "approved",
      auftrag_aendern: "in_review",
      auftrag_erfassen: "approved",
      kunden_pflegen: null,
      lieferung_abwickeln: "draft",
      rechnung_stellen: null,
      zahlung_buchen: null,
    });
  });

  test("without its notTriggers line, the order entry gets the hint the section names", async () => {
    const vertrieb = "departments/vertrieb/vertrieb.c4v";
    const without = new Map(files);
    without.set(
      vertrieb,
      (files.get(vertrieb) ?? "").replace("    notTriggers auftrag_aendern\n", ""),
    );
    const { diagnostics } = await compile(without);
    expect(diagnostics.map((d) => [d.code, d.params])).toEqual([
      [
        "C4V-VS-004",
        {
          process: "process:auftrag_erfassen",
          followUp: "process:auftrag_aendern",
          data: ["data:kundenauftrag"],
        },
      ],
    ]);
  });
});
