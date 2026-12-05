import { describe, expect, test } from "vitest";
import { vs001 } from "../../../src/rules/vs/vs-001";
import { model, stage, valueStream } from "../../builders";
import { compact } from "./fixture";

describe("C4V-VS-001: two stages of one value stream share a name", () => {
  test("the later stage, by order, with the first one of that name", () => {
    const found = vs001.check(
      model(
        valueStream("o2c"),
        stage("o2c.a", 0, { name: "Auftrag" }),
        stage("o2c.b", 1, { name: "Versand" }),
        stage("o2c.c", 2, { name: "auf-trag" }),
        valueStream("p2p"),
        stage("p2p.a", 0, { name: "Auftrag" }),
      ),
    );
    expect(compact(found)).toEqual([
      [
        "stage:o2c.c",
        { stage: "stage:o2c.c", otherStage: "stage:o2c.a", valueStream: "valueStream:o2c" },
      ],
    ]);
  });
});
