import * as index from "@c4visual/diagram-ui";
import * as canvas from "@c4visual/diagram-ui/canvas";
import { expect, test } from "vitest";

test("package index resolves through the exports map", () => {
  expect(index).toBeTypeOf("object");
});

test("the canvas export has the canvas' part of the index and no BPMN", () => {
  // A bundle that renders view graphs only (the VS Code preview) takes no bpmn-js.
  expect(canvas.ViewCanvas).toBe(index.ViewCanvas);
  for (const name of Object.keys(canvas)) {
    expect(index, name).toHaveProperty(name);
  }
  expect(Object.keys(canvas).some((name) => name.toLowerCase().includes("bpmn"))).toBe(false);
});
