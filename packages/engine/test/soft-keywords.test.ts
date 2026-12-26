import { readdirSync, readFileSync, statSync } from "node:fs";
import { compile } from "@c4visual/engine";
import { type FileSet, SOFT_KEYWORDS } from "@c4visual/model";
import { beforeAll, expect, test } from "vitest";

// The compatibility fixture of spec 1.1 to 1.6 (ADR-0040 §1, ADR-0042, ADR-0043, ADR-0048, ADR-0049): a
// workspace that uses every soft keyword (`SOFT_KEYWORDS`, the words of spec 1.1 to 1.6) as a declaration id, a
// reference, an unquoted property key and a BPMN id
// compiles with zero diagnostics, as it does under spec 1.0. The fixture lives with the grammar:
// packages/dsl/test/fixtures/soft-keywords.
const FIXTURE = new URL("../../dsl/test/fixtures/soft-keywords/", import.meta.url);

function readFixture(): FileSet {
  const paths = readdirSync(FIXTURE, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, FIXTURE)).isFile())
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(new URL(path, FIXTURE), "utf8")]));
}

let result: Awaited<ReturnType<typeof compile>>;
beforeAll(async () => {
  result = await compile(readFixture());
});

/** An element of the model by key, as plain data. */
function element(key: string): Record<string, unknown> {
  const found = (result.model.elements as Readonly<Record<string, unknown>>)[key];
  expect(found, key).toBeDefined();
  return found as Record<string, unknown>;
}

test("the compatibility fixture compiles with zero diagnostics", () => {
  expect(result.diagnostics).toEqual([]);
});

test("every soft keyword is a declaration id, a reference, a property key and a BPMN id", () => {
  // `overTime`, `loadsFrom`, `notTriggers` and `valueStream` are no lower_snake_case ids
  // (C4V-ID-002 since 1.0): they are declared as steps, whose ids are the BPMN file's.
  const camelCase = new Set(["overTime", "loadsFrom", "notTriggers", "valueStream"]);
  const declared = SOFT_KEYWORDS.filter((word) => !camelCase.has(word));
  const system = element("element:field");
  expect(system.supports).toEqual(declared.map((word) => `capability:${word}`).sort());
  for (const word of declared) expect(element(`capability:${word}`).kind).toBe("capability");
  expect(Object.keys(system.properties as object).sort()).toEqual([...SOFT_KEYWORDS].sort());
  const process = element("process:measures") as { steps: { id: string; name?: string }[] };
  expect(process.steps.map((step) => step.id)).toEqual([...SOFT_KEYWORDS]);
  expect(process.steps.map((step) => step.name)).toEqual(
    SOFT_KEYWORDS.map((word) => `Schritt ${word}`),
  );
  // A path segment and values: `field.unit`, `category type`, `protocol from`, `format where`;
  // of spec 1.2 `field.schema`, `sites in, landing`, `protocol dialect`, `format dbt`.
  expect(element("element:field.unit").kind).toBe("module");
  expect(element("element:field.schema").kind).toBe("module");
  expect(system.category).toBe("type");
  expect(system.sites).toEqual(["org:in", "org:landing"]);
  expect(element("interface:value")).toMatchObject({ protocol: "from", format: "where" });
  expect(element("interface:holds")).toMatchObject({ protocol: "dialect", format: "dbt" });
});
