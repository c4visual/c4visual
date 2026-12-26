import { checkDslVersion, compile, SUPPORTED_DSL_VERSIONS } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { at, fileSet } from "./helpers";

// Spec §3 and §15: without a supported `dslVersion` the engine cannot know the language of the
// files, so the compile stops with one C4V-FILE-005 and nothing else.

/** A workspace full of findings: a syntax error, an unknown reference and two companies. */
const BROKEN = {
  "catalog/org.c4v": `company a "A"\ncompany b "B"\nsystem erp "ERP" { owner itt }\nsystem {`,
  "departments/einkauf/einkauf.c4v": `department vertrieb "Vertrieb" { }`,
};

describe("an unsupported dslVersion yields a single error and nothing else", () => {
  test.each([
    ["an unknown version", `{ "dslVersion": "1" }`, "1"],
    ["an unknown version written as a number", `{ "dslVersion": 1 }`, "1"],
    ["a version that is neither a string nor a number", `{ "dslVersion": ["0"] }`, '["0"]'],
    ["an empty version", `{ "dslVersion": "" }`, ""],
    ["no dslVersion", `{ "defaultLocale": "de" }`, ""],
    ["malformed JSON", `{ "dslVersion": "0", }`, ""],
    ["a root that is not an object", `["0"]`, ""],
  ])("%s", async (_, config, dslVersion) => {
    const result = await compile(fileSet(BROKEN, config));
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      code: "C4V-FILE-005",
      severity: "error",
      params: { file: "c4visual.json", dslVersion, supported: ["0"] },
      source: { file: "c4visual.json" },
    });
    expect(result.diagnostics[0]).not.toHaveProperty("target");
    expect(result.model).toEqual({ elements: {} });
    expect(result.stepSequences).toEqual({});
    expect(result.bpmnCoverage).toEqual([]);
    expect(result.stats).toEqual({
      files: { config: 1, catalog: 1, department: 1, bpmn: 0, document: 0, ignored: 0 },
      elements: 0,
      diagnostics: { error: 1, warning: 0, info: 0 },
    });
  });

  test("a missing c4visual.json: no source, since there is no file to point at", async () => {
    const result = await compile(fileSet(BROKEN, null));
    expect(result.diagnostics).toEqual([
      {
        code: "C4V-FILE-005",
        severity: "error",
        params: { file: "c4visual.json", dslVersion: "", supported: ["0"] },
      },
    ]);
    expect(result.model).toEqual({ elements: {} });
  });
});

describe("checkDslVersion", () => {
  test("accepts the supported versions, with or without other settings and a BOM", () => {
    expect(SUPPORTED_DSL_VERSIONS).toEqual(["0"]);
    expect(checkDslVersion(`{ "dslVersion": "0" }`)).toBeUndefined();
    expect(
      checkDslVersion(`{\n  "dslVersion": "0",\n  "defaultLocale": "de"\n}\n`),
    ).toBeUndefined();
    const bom = String.fromCharCode(0xfeff);
    expect(checkDslVersion(`${bom}{ "dslVersion": "0" }`)).toBeUndefined();
    // Written as a JSON number: the same version, the message could not tell 0 from "0".
    expect(checkDslVersion(`{ "dslVersion": 0 }`)).toBeUndefined();
  });

  test("points at the dslVersion key, the last one when it is repeated", () => {
    const config = [
      `{`,
      `  "defaultLocale": "de",`,
      `  "nested": { "dslVersion": "0" },`,
      `  "list": ["dslVersion", { "dslVersion": "0" }],`,
      `  "note": "\\"dslVersion\\": 0",`,
      `  "dslVersion": "0",`,
      `  "dslVersion": "2"`,
      `}`,
    ].join("\r\n");
    const diagnostic = checkDslVersion(config);
    expect(diagnostic?.params).toEqual({
      file: "c4visual.json",
      dslVersion: "2",
      supported: ["0"],
    });
    expect(diagnostic?.source && at(diagnostic.source.range)).toBe("6:2-6:14");
  });

  test("points at the start of the file when there is no key to point at", () => {
    for (const config of [`{}`, `not json`, `[]`, `null`]) {
      expect(checkDslVersion(config)?.source, config).toEqual({
        file: "c4visual.json",
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      });
    }
  });

  test("renders a non-string value as its JSON text", () => {
    for (const [value, text] of [
      ["1", "1"],
      ["null", "null"],
      ["true", "true"],
      [`{ "major": 0 }`, `{"major":0}`],
    ]) {
      expect(checkDslVersion(`{ "dslVersion": ${value} }`)?.params.dslVersion, value).toBe(text);
    }
  });
});
