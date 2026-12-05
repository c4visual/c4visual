import { describe, expect, test } from "vitest";
import { vs005 } from "../../../src/rules/vs/vs-005";
import { stage, valueStream } from "../../builders";
import { compact, proc, withStream } from "./fixture";

describe("C4V-VS-005: a stage no process is placed on", () => {
  test("each unplaced stage; a second stage of a stream does not place", () => {
    const found = vs005.check(withStream(proc("p", { stages: ["o2c.auftrag", "o2c.versand"] })));
    expect(compact(found)).toEqual([
      ["stage:o2c.angebot", { stage: "stage:o2c.angebot", valueStream: "valueStream:o2c" }],
      ["stage:o2c.versand", { stage: "stage:o2c.versand", valueStream: "valueStream:o2c" }],
    ]);
  });
});
