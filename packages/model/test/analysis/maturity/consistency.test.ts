import { describe, expect, test } from "vitest";
import { model, process, stage, valueStream } from "../../builders";
import { counts, dimensionOf, O2C, proc, withStream } from "./fixture";

// Consistency (#396): the warnings and errors of C4V-VS-001, -002, -003, -007 and -008 on the
// stream, its stages and its processes.

describe("maturity: consistency", () => {
  test("counts the stream, its stages and processes without a finding", () => {
    const consistency = dimensionOf(
      model(
        ...O2C,
        // C4V-VS-001: a second stage named „Angebot“.
        stage("o2c.angebot2", 3, { name: "Angebot" }),
        // C4V-VS-002: two stages of one stream; C4V-VS-003: names itself.
        proc("erfassen", { stages: ["o2c.auftrag", "o2c.versand"], triggers: ["erfassen"] }),
        // C4V-VS-007: the same process in triggers and notTriggers.
        proc("liefern", {
          stages: ["o2c.versand"],
          triggers: ["erfassen"],
          notTriggers: ["erfassen"],
        }),
        process("anbieten", { department: "vertrieb", stages: ["o2c.angebot"] }),
      ),
      "consistency",
    );
    // The stream, four stages, three processes: three of them have findings.
    expect(counts(consistency)).toEqual([["withoutFindings", 5, 8]]);
    expect(consistency.losses).toEqual([
      { reason: "finding", key: "process:erfassen", code: "C4V-VS-002" },
      { reason: "finding", key: "process:erfassen", code: "C4V-VS-003" },
      { reason: "finding", key: "process:liefern", code: "C4V-VS-007" },
      { reason: "finding", key: "stage:o2c.angebot2", code: "C4V-VS-001" },
    ]);
    expect(consistency.score).toBe(0.625);
  });

  test("findings of another stream do not count", () => {
    const consistency = dimensionOf(
      withStream(
        proc("erfassen", { stages: ["o2c.auftrag"] }),
        valueStream("andere"),
        stage("andere.eins", 0, { name: "Eins" }),
        stage("andere.zwei", 1, { name: "Eins" }),
      ),
      "consistency",
    );
    expect(consistency.score).toBe(1);
  });
});
