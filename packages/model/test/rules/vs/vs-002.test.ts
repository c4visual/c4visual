import { describe, expect, test } from "vitest";
import { vs002 } from "../../../src/rules/vs/vs-002";
import { stage, valueStream } from "../../builders";
import { compact, proc, withStream } from "./fixture";

describe("C4V-VS-002: a process on two stages of one value stream", () => {
  test("one finding per further stage; the first written counts", () => {
    const found = vs002.check(
      withStream(proc("p", { stages: ["o2c.auftrag", "o2c.versand", "o2c.angebot"] })),
    );
    expect(compact(found)).toEqual([
      // Same place: by params, so by the ignored stage's key.
      [
        "process:p",
        {
          process: "process:p",
          stage: "stage:o2c.angebot",
          firstStage: "stage:o2c.auftrag",
          valueStream: "valueStream:o2c",
        },
      ],
      [
        "process:p",
        {
          process: "process:p",
          stage: "stage:o2c.versand",
          firstStage: "stage:o2c.auftrag",
          valueStream: "valueStream:o2c",
        },
      ],
    ]);
  });

  test("the same stage again, stages of two streams or an unknown stage: none", () => {
    const p2p = [valueStream("p2p"), stage("p2p.bestellung", 0)];
    expect(
      vs002.check(
        withStream(
          proc("p", { stages: ["o2c.auftrag", "o2c.auftrag", "p2p.bestellung", "o2c.fehlt"] }),
          ...p2p,
        ),
      ),
    ).toEqual([]);
  });
});
