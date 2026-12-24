import { describe, expect, test } from "vitest";
import { processHandOffs, valueStreamsInOrder } from "../../src/analysis/process-handoffs";
import { model, stage, valueStream } from "../builders";
import { proc, withStream } from "../rules/vs/fixture";

// What spec §14 step 9 derives per process (spec 1.3, ADR-0043): places, follow-ups,
// predecessors, declined processes and hints.

describe("processHandOffs", () => {
  const handOffs = processHandOffs(
    withStream(
      proc("erfassen", {
        stages: ["o2c.auftrag", "o2c.versand"],
        triggers: ["liefern", "liefern", "erfassen", "fehlt"],
        notTriggers: ["liefern", "aendern", "aendern"],
      }),
      proc("aendern", { stages: ["o2c.auftrag"], triggers: ["liefern"] }),
      proc("liefern", { department: "logistik", stages: ["o2c.versand"] }),
    ),
  );

  test("follow-ups: written order, each once, no self, only existing processes", () => {
    expect(handOffs["process:erfassen"]?.followUps).toEqual(["process:liefern"]);
  });

  test("predecessors: the inverse of follow-ups, by key", () => {
    expect(handOffs["process:liefern"]?.predecessors).toEqual([
      "process:aendern",
      "process:erfassen",
    ]);
    expect(handOffs["process:erfassen"]?.predecessors).toEqual([]);
  });

  test("declined: notTriggers without the follow-ups, each once", () => {
    expect(handOffs["process:erfassen"]?.declined).toEqual(["process:aendern"]);
  });

  test("places: the first stage per value stream", () => {
    expect(handOffs["process:erfassen"]?.places).toEqual([
      { valueStream: "valueStream:o2c", stage: "stage:o2c.auftrag", order: 1 },
    ]);
  });

  test("one model has one result, shared by every caller; another model its own", () => {
    const workspace = () => withStream(proc("erfassen", { stages: ["o2c.auftrag"] }));
    const first = workspace();
    expect(processHandOffs(first)).toBe(processHandOffs(first));
    expect(processHandOffs(workspace())).not.toBe(processHandOffs(first));
    expect(processHandOffs(workspace())).toEqual(processHandOffs(first));
  });

  test("the record is keyed in key order", () => {
    expect(Object.keys(handOffs)).toEqual([
      "process:aendern",
      "process:erfassen",
      "process:liefern",
    ]);
  });
});

describe("valueStreamsInOrder", () => {
  test("by file path, then position; the stages by their order", () => {
    const at = (file: string, line: number) => ({ file, line });
    const ordered = valueStreamsInOrder(
      model(
        valueStream("b", at("catalog/a.c4v", 9)),
        valueStream("a", at("catalog/b.c4v", 1)),
        valueStream("c", at("catalog/a.c4v", 2)),
        stage("c.zwei", 1),
        stage("c.eins", 0),
      ),
    );
    expect(ordered.map(({ valueStream: stream }) => stream.key)).toEqual([
      "valueStream:c",
      "valueStream:b",
      "valueStream:a",
    ]);
    expect(ordered[0]?.stages.map((s) => s.key)).toEqual(["stage:c.eins", "stage:c.zwei"]);
  });
});
