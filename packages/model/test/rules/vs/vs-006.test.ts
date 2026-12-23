import { describe, expect, test } from "vitest";
import { vs006 } from "../../../src/rules/vs/vs-006";
import { model, stage, valueStream } from "../../builders";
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

  test("silent for a process that a process with a stage calls, whatever its category or stream", () => {
    const found = vs006.check(
      withStream(
        valueStream("p2p"),
        stage("p2p.bestellung", 0),
        proc("kern", { stages: ["o2c.auftrag"], calls: "a" }),
        proc("hilfe", { category: "support", stages: ["o2c.versand"], calls: "b" }),
        proc("einkaufen", { stages: ["p2p.bestellung"], calls: "c" }),
        proc("a"),
        proc("b"),
        proc("c", { department: "logistik" }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("a caller without a place, an archived caller and a self call do not place it", () => {
    const found = vs006.check(
      withStream(
        proc("hilfe", { category: "support", calls: "a" }),
        proc("unbekannt", { category: "support", stages: ["o2c.fehlt"], calls: "b" }),
        proc("alt", {
          stages: ["o2c.auftrag"],
          properties: { lifecycle: "end_of_life" },
          calls: "c",
        }),
        proc("a"),
        proc("b"),
        proc("c"),
        proc("selbst", { calls: "selbst" }),
      ),
    );
    expect(found.map((d) => d.target)).toEqual([
      "process:a",
      "process:b",
      "process:c",
      "process:selbst",
    ]);
  });

  test("direct calls only: a process called by a called one keeps the finding", () => {
    const found = vs006.check(
      withStream(
        proc("oben", { stages: ["o2c.auftrag"], calls: "mitte" }),
        proc("mitte", { calls: "unten" }),
        proc("unten"),
      ),
    );
    expect(found.map((d) => d.target)).toEqual(["process:unten"]);
  });
});
