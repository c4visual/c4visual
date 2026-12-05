import { describe, expect, test } from "vitest";
import { vs006 } from "../../../src/rules/vs/vs-006";
import { model } from "../../builders";
import { compact, DATA, proc, withStream } from "./fixture";

describe("C4V-VS-006: a core process on no value stream", () => {
  test("silent while the workspace has no value stream", () => {
    expect(vs006.check(model(...DATA, proc("p")))).toEqual([]);
  });

  test("core and uncategorized processes without a place; not support or management", () => {
    const found = vs006.check(
      withStream(
        proc("core", { category: "core" }),
        proc("none"),
        proc("hilfe", { category: "support" }),
        proc("fuehrung", { category: "management" }),
        proc("placed", { stages: ["o2c.auftrag"] }),
        proc("unknown", { stages: ["o2c.fehlt"] }),
      ),
    );
    expect(compact(found)).toEqual([
      ["process:core", { process: "process:core" }],
      ["process:none", { process: "process:none" }],
      ["process:unknown", { process: "process:unknown" }],
    ]);
  });
});
