import { describe, expect, test } from "vitest";
import { vs009 } from "../../../src/rules/vs/vs-009";
import { compact, proc, withStream } from "./fixture";

const ARCHIVED = { properties: { lifecycle: "end_of_life" } } as const;

describe("C4V-VS-009: an active process triggers an archived one", () => {
  test("is a warning", () => {
    expect(vs009.code).toBe("C4V-VS-009");
    expect(vs009.severity).toBe("warning");
  });

  test("one finding per archived process named, by key, at the active process", () => {
    const found = vs009.check(
      withStream(
        proc("p", { triggers: ["z", "aktiv", "y", "z", "fehlt"] }),
        proc("aktiv", { properties: { lifecycle: "phase_out" } }),
        proc("y", ARCHIVED),
        proc("z", ARCHIVED),
      ),
    );
    expect(compact(found)).toEqual([
      ["process:p", { process: "process:p", followUp: "process:y" }],
      ["process:p", { process: "process:p", followUp: "process:z" }],
    ]);
  });

  test("an archived process's own triggers and a notTriggers give none", () => {
    const found = vs009.check(
      withStream(
        proc("alt", { ...ARCHIVED, triggers: ["aelter"] }),
        proc("aelter", ARCHIVED),
        proc("p", { notTriggers: ["alt"] }),
      ),
    );
    expect(found).toEqual([]);
  });
});
