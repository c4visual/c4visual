import { readFileSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import {
  type FileSet,
  processCallers,
  processHandOffs,
  SOFT_KEYWORDS,
  valueStreamMaturity,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";

// The spec's example of spec 1.5 (spec §20): the blocks of that section are one workspace, each
// `c4v` block in the file its first line names and the `json` block as `c4visual.json`. It uses
// the word spec 1.5 adds and compiles with zero diagnostics, so the reference never shows an
// example that the compiler reports. The spec is a test input of this package
// (packages/engine/turbo.json).

const SPEC = new URL("../../../docs/reference/language-specification.md", import.meta.url);

/** The word spec 1.5 adds (linked processes, ADR-0048). */
const SOFT_KEYWORDS_1_5 = ["calls"];

/** The section `## 20. …` of the spec, up to the next `## ` heading or the end. */
function exampleSection(): string {
  const spec = readFileSync(SPEC, "utf8").replaceAll("\r\n", "\n");
  const section = spec.split(/^## 20\. /m)[1]?.split(/^## /m)[0];
  if (section === undefined) throw new Error("language-specification.md has no section 20");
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

describe("the spec's example of spec 1.5 (spec §20)", () => {
  test("is one workspace: the settings, catalog files and department files", () => {
    expect([...files.keys()]).toEqual([
      "c4visual.json",
      "catalog/data.c4v",
      "catalog/interfaces.c4v",
      "catalog/organization.c4v",
      "catalog/systems.c4v",
      "catalog/value-streams.c4v",
      "departments/einkauf/einkauf.c4v",
      "departments/it/it.c4v",
      "departments/logistik/logistik.c4v",
      "departments/qualitaet/qualitaet.c4v",
    ]);
  });

  test("compiles with zero diagnostics", () => {
    expect(result.diagnostics).toEqual([]);
  });

  test("uses the word spec 1.5 adds", () => {
    expect(SOFT_KEYWORDS.filter((word) => SOFT_KEYWORDS_1_5.includes(word))).toEqual(
      SOFT_KEYWORDS_1_5,
    );
    const text = [...files.values()].join("\n");
    for (const word of SOFT_KEYWORDS_1_5) expect(text, word).toMatch(new RegExp(`\\b${word}\\b`));
  });

  test("derives what the section says: who uses which process, and no follow-up", () => {
    const callers = processCallers(result.model);
    const steps = (key: `process:${string}`) =>
      callers[key]?.map((caller) => `${caller.process} ${caller.step}`);
    expect(steps("process:ware_pruefen")).toEqual([
      "process:retoure_annehmen pruefen",
      "process:wareneingang_buchen pruefen",
    ]);
    expect(steps("process:ware_einlagern")).toEqual(["process:wareneingang_buchen einlagern"]);
    expect(processHandOffs(result.model)["process:ware_pruefen"]).toMatchObject({
      followUps: [],
      predecessors: [],
      hints: [],
    });
    const maturity = valueStreamMaturity(result.model, "valueStream:p2p");
    if (maturity?.assessable !== true) throw new Error("p2p is not assessable");
    const losses = maturity.dimensions.flatMap((dimension) => dimension.losses);
    expect(losses).toContainEqual({
      reason: "processWithoutPredecessor",
      key: "process:ware_pruefen",
    });
    expect(losses.map((loss) => loss.reason)).not.toContain("processOffStream");
  });

  test("without its calls lines, it gets the three infos the section names", async () => {
    const without = new Map(
      [...files].map(([path, text]) => [path, text.replace(/^ +calls \w+\n/gm, "")]),
    );
    const { diagnostics } = await compile(without);
    expect(diagnostics.map((d) => [d.code, d.severity, d.target, d.params.followUp])).toEqual([
      ["C4V-VS-004", "info", "process:wareneingang_buchen", "process:ware_pruefen"],
      ["C4V-VS-006", "info", "process:ware_einlagern", undefined],
      ["C4V-VS-004", "info", "process:ware_pruefen", "process:wareneingang_buchen"],
    ]);
  });
});
