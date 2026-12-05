import { describe, expect, test } from "vitest";
import { vs003 } from "../../../src/rules/vs/vs-003";
import { compact, proc, withStream } from "./fixture";

describe("C4V-VS-003: a process that names itself", () => {
  test("once per keyword, at the process", () => {
    const found = vs003.check(
      withStream(proc("p", { triggers: ["p", "q"], notTriggers: ["p"] }), proc("q")),
    );
    expect(compact(found)).toEqual([
      // Same place: by params, so `notTriggers` before `triggers`.
      ["process:p", { process: "process:p", keyword: "notTriggers" }],
      ["process:p", { process: "process:p", keyword: "triggers" }],
    ]);
  });
});
