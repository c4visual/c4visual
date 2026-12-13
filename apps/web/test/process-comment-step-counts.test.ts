// Open comments per step (#442): a step id is any BPMN id, also one that names a property every
// plain object inherits (`constructor`, `toString`), and only open comments count.
import type { ProcessComment } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  openCommentsOn,
  openCommentsPerStep,
} from "../src/features/process-comments/comments-data";

function comment(
  id: string,
  step: string,
  state: ProcessComment["state"] = "open",
): ProcessComment {
  return {
    id,
    process: "process:o2c",
    step,
    kind: "note",
    state,
    body: "x",
    author: { id: "u", displayName: null },
    createdAt: "2026-12-01T09:00:00.000Z",
    commit: "a".repeat(40),
    changedSince: false,
    stateChangedBy: null,
    stateChangedAt: null,
    replies: [],
    canResolve: false,
    canDelete: false,
  };
}

describe("open comments per step", () => {
  test.each(["constructor", "toString", "Task_Auftrag"])("%s counts 0, 1 and 2", (step) => {
    expect(openCommentsOn(openCommentsPerStep([]), step)).toBe(0);
    expect(openCommentsOn(openCommentsPerStep([comment("1", step)]), step)).toBe(1);
    const two = openCommentsPerStep([
      comment("1", step),
      comment("2", step),
      comment("3", step, "done"),
      comment("4", step, "rejected"),
    ]);
    expect(openCommentsOn(two, step)).toBe(2);
    expect(Object.keys(two)).toEqual([step]);
  });

  test("a step with only resolved comments has none, and others stay apart", () => {
    const counts = openCommentsPerStep([
      comment("1", "constructor", "done"),
      comment("2", "Task_Auftrag"),
    ]);
    expect(openCommentsOn(counts, "constructor")).toBe(0);
    expect(openCommentsOn(counts, "toString")).toBe(0);
    expect(openCommentsOn(counts, "Task_Auftrag")).toBe(1);
  });
});
