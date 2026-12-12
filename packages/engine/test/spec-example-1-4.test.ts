import { readFileSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import {
  type FileSet,
  SOFT_KEYWORDS,
  stageTarget,
  valueStreamMaturity,
  valueStreamsInOrder,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";

// The spec's example of spec 1.4 (spec §19, beside spec 1.3's): the value stream states a target,
// every word spec 1.4 adds is used, the workspace compiles with zero diagnostics, and the target
// derives what the section says. The spec is a test input of this package
// (packages/engine/turbo.json).

const SPEC = new URL("../../../docs/reference/language-specification.md", import.meta.url);

/** The words spec 1.4 adds (value stream targets, ADR-0043 update 2026-12-12). */
const SOFT_KEYWORDS_1_4 = ["avoids", "expects", "guideline"];

/** The section `## 19. …` of the spec, as a workspace (as `spec-example-1-3.test.ts` reads it). */
function exampleFiles(): FileSet {
  const spec = readFileSync(SPEC, "utf8").replaceAll("\r\n", "\n");
  const section = spec.split(/^## 19\. /m)[1]?.split(/^## /m)[0];
  if (section === undefined) throw new Error("language-specification.md has no section 19");
  const files = new Map<string, string>();
  for (const [, language, body = ""] of section.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)) {
    if (language === "json") files.set("c4visual.json", body);
    else {
      const path = /^\/\/ (\S+\.c4v)\n/.exec(body)?.[1];
      if (path === undefined) throw new Error(`a c4v block names no file:\n${body}`);
      files.set(path, body);
    }
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

let files: FileSet;
let result: CompileResult;

beforeAll(async () => {
  files = exampleFiles();
  result = await compile(files);
});

describe("the spec's example of spec 1.4 (spec §19)", () => {
  test("compiles with zero diagnostics", () => {
    expect(result.diagnostics).toEqual([]);
  });

  test("uses every word spec 1.4 adds, and the forms they take", () => {
    expect(SOFT_KEYWORDS.filter((word) => SOFT_KEYWORDS_1_4.includes(word))).toEqual(
      SOFT_KEYWORDS_1_4,
    );
    const text = [...files.values()].join("\n");
    for (const form of [/\bexpects system\b/, /\bexpects category\b/, /\bavoids category\b/]) {
      expect(text).toMatch(form);
    }
    expect(text).toMatch(/\bguideline "/);
  });

  test("derives what the section says: the Angebot stage expects the CRM, the others the ERP", () => {
    const [stream] = valueStreamsInOrder(result.model);
    if (stream === undefined) throw new Error("no value stream");
    const targets = stream.stages.map((stage) => stageTarget(stream.valueStream, stage));
    expect(targets.map((target) => [target.expectsCategories, target.expectsSystems])).toEqual([
      [["crm"], []],
      [[], ["element:erp"]],
      [[], ["element:erp"]],
      [[], ["element:erp"]],
      [[], ["element:erp"]],
    ]);
    for (const target of targets) {
      expect(target.avoidsCategories).toEqual(["spreadsheet", "office"]);
    }
    expect(targets[0]?.guidelines).toHaveLength(2);
    const maturity = valueStreamMaturity(result.model, stream.valueStream.key);
    const fit =
      maturity?.assessable === true
        ? maturity.dimensions.find((dimension) => dimension.dimension === "targetFit")
        : undefined;
    expect(fit).toMatchObject({
      score: 1,
      criteria: [{ criterion: "stepsOnTarget", met: 6, total: 6 }],
    });
  });

  test("with „Angebot anlegen“ in the ERP, it gets the info the section names", async () => {
    const vertrieb = "departments/vertrieb/vertrieb.c4v";
    const changed = new Map(files);
    changed.set(
      vertrieb,
      (files.get(vertrieb) ?? "").replace(
        '    step angebot_anlegen "Angebot anlegen" {\n      system crm',
        '    step angebot_anlegen "Angebot anlegen" {\n      system erp',
      ),
    );
    const { diagnostics } = await compile(changed);
    expect(diagnostics.map((d) => [d.code, d.params])).toContainEqual([
      "C4V-VS-010",
      {
        process: "process:angebot_erstellen",
        step: "angebot_anlegen",
        stage: "stage:o2c.angebot",
        system: "element:erp",
        targetMiss: "outside",
        targets: ["crm"],
      },
    ]);
  });
});
