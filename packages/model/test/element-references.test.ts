import { describe, expect, test } from "vitest";
import { elementReferences } from "../src";
import { department, process } from "./builders";

// The typed references of an element (#440): what its reference fields, records, formulas, steps
// and lanes name, never free text that happens to spell a key.
const TOOL = "element:vertrieb.tool";

describe("elementReferences", () => {
  test("a usage's target, a step's system, reads and calls; not its purpose, description, tags or properties", () => {
    const sales = department("vertrieb", {
      description: TOOL,
      tags: [TOOL],
      properties: { owner_note: TOOL },
      uses: [{ target: TOOL, purpose: TOOL }],
    });
    expect(elementReferences(sales)).toEqual([{ path: ["uses"], key: TOOL }]);

    const order = process("auftrag", {
      department: "vertrieb",
      description: TOOL,
      capabilities: ["capability:vertrieb"],
      steps: [
        {
          id: "erfassen",
          description: TOOL,
          system: `${TOOL}.export`,
          reads: ["data:auftrag"],
          calls: "auftrag_pruefen",
        },
      ],
    });
    expect(elementReferences(order)).toEqual([
      { path: ["department"], key: "org:vertrieb" },
      { path: ["capabilities"], key: "capability:vertrieb" },
      { path: ["steps", "erfassen", "system"], key: `${TOOL}.export` },
      { path: ["steps", "erfassen", "reads"], key: "data:auftrag" },
      { path: ["steps", "erfassen", "calls"], key: "process:auftrag_pruefen" },
    ]);
  });
});
