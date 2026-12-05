import { describe, expect, test } from "vitest";
import { vs007 } from "../../../src/rules/vs/vs-007";
import { compact, proc, withStream } from "./fixture";

describe("C4V-VS-007: `triggers` and `notTriggers` of the same process", () => {
  test("one finding per such process, by key; naming itself is C4V-VS-003's", () => {
    const found = vs007.check(
      withStream(
        proc("p", { triggers: ["r", "q", "p"], notTriggers: ["q", "r", "r", "p", "s"] }),
        proc("q"),
        proc("r"),
        proc("s"),
      ),
    );
    expect(compact(found)).toEqual([
      ["process:p", { process: "process:p", followUp: "process:q" }],
      ["process:p", { process: "process:p", followUp: "process:r" }],
    ]);
  });
});
