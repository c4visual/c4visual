import { expect, test } from "vitest";
import { fixture } from "./helpers";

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
