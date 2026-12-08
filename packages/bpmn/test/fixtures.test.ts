import { parseBpmn } from "@c4visual/bpmn";
import { expect, test } from "vitest";
import { fixture } from "./helpers";

/**
 * Every `.bpmn` file of the repository that this package's tests may read: its own fixtures and
 * the example workspaces (a test input of every package, root `turbo.json`). The two others, a
 * fixture of `packages/dsl` and one of `apps/web`'s E2E tests, are no input of this package.
 */
const repositoryFiles = import.meta.glob<string>(
  ["./fixtures/*.bpmn", "../../../examples/**/*.bpmn"],
  { eager: true, query: "?raw", import: "default" },
);

// `parseBpmn` refuses a file from which the parser would leave something out (#305, #357). No
// file of the repository is one: each is read whole, without a single parser warning.
test("every BPMN file of the repository is read without a warning", async () => {
  const paths = Object.keys(repositoryFiles).sort();
  expect(paths).toContain("./fixtures/signavio-reklamation.bpmn");
  expect(paths).toContain(
    "../../../examples/muster-fertigung/departments/vertrieb/processes/order-to-cash.bpmn",
  );
  expect(paths.filter((path) => path.includes("/examples/demo-company/")).length).toBeGreaterThan(
    20,
  );
  for (const path of paths) {
    const result = await parseBpmn(repositoryFiles[path] ?? "");
    expect({ path, ok: result.ok, warnings: result.warnings }).toEqual({
      path,
      ok: true,
      warnings: [],
    });
  }
});

const example = import.meta.glob<string>(
  "../../../examples/muster-fertigung/departments/vertrieb/processes/order-to-cash.bpmn",
  { eager: true, query: "?raw", import: "default" },
);

// The fixture is a copy so the unit tests stay stable; this keeps the copy honest.
test("fixtures/order-to-cash.bpmn is the example workspace's file", () => {
  const [xml] = Object.values(example);
  expect(xml).toBeDefined();
  expect(fixture("order-to-cash.bpmn")).toBe(xml);
});
