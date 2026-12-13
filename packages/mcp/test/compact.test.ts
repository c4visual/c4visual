import { describe, expect, test } from "vitest";
import { compact } from "../src/format/compact";

// What `compact` leaves out of a tool's answer: source provenance (reported once as `source`),
// empty lists and objects, `false` flags; never data that happens to be named `provenance` (#441).

const provenance = {
  file: "catalog/systems.c4v",
  range: { start: { line: 1, character: 0 }, end: { line: 3, character: 1 } },
};

describe("compact", () => {
  test("a property named provenance stays; the declaration's provenance goes", () => {
    expect(
      compact({
        key: "process:auftrag",
        provenance,
        properties: { provenance: "digital", lifecycle: "active" },
        steps: [{ id: "erfassen", provenance, manual: false }],
        tags: [],
      }),
    ).toEqual({
      key: "process:auftrag",
      properties: { provenance: "digital", lifecycle: "active" },
      steps: [{ id: "erfassen" }],
    });
  });
});
