import type { Process } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { formerFingerprint, processFingerprint } from "../src/comments/fingerprint.ts";

// The content fingerprint of a process (ADR-0044): what it leaves out is source metadata (where
// the declaration stands, its key and id) and the review status, never a custom property that
// happens to be named `provenance` (#441).

const at = (line: number) => ({
  file: "departments/vertrieb/vertrieb.c4v",
  range: { start: { line, character: 2 }, end: { line: line + 4, character: 3 } },
  selectionRange: { start: { line, character: 10 }, end: { line, character: 17 } },
  department: "vertrieb",
});

function process(properties: Record<string, string>, line = 1): Process {
  return {
    kind: "process",
    key: "process:auftrag",
    id: "auftrag",
    name: "Auftrag",
    department: "org:vertrieb",
    properties,
    steps: [{ id: "erfassen", name: "Auftrag erfassen", provenance: at(line + 1) }],
    provenance: at(line),
  } as unknown as Process;
}

describe("processFingerprint", () => {
  test("who answers for the process is no change, and a comment of release 0.6.2 still finds its process", () => {
    const none = process({ provenance: "paper" });
    const one = process({ provenance: "paper", business_owner: "A" });
    const other = process({ provenance: "paper", business_owner: "B" });
    expect(processFingerprint(one, null)).toBe(processFingerprint(none, null));
    expect(processFingerprint(other, null)).toBe(processFingerprint(one, null));
    // Without an owner both are the same, so most old comments need nothing.
    expect(formerFingerprint(none, null)).toBe(processFingerprint(none, null));
    // As 0.6.2 has stored it.
    expect(formerFingerprint(one, null)).not.toBe(processFingerprint(one, null));
    expect(formerFingerprint(one, null)).not.toBe(formerFingerprint(other, null));
  });

  test("a custom property named provenance is content: changing it changes the fingerprint", () => {
    const paper = processFingerprint(process({ provenance: "paper" }), null);
    const digital = processFingerprint(process({ provenance: "digital" }), null);
    expect(digital).not.toBe(paper);
  });

  test("moved lines and the review status leave it unchanged", () => {
    const before = processFingerprint(process({ provenance: "paper" }), "<bpmn/>");
    expect(processFingerprint(process({ provenance: "paper" }, 40), "<bpmn/>")).toBe(before);
    expect(
      processFingerprint(process({ provenance: "paper", review_status: "rework" }), "<bpmn/>"),
    ).toBe(before);
    expect(processFingerprint(process({ provenance: "paper" }), "<bpmn changed/>")).not.toBe(
      before,
    );
  });
});
