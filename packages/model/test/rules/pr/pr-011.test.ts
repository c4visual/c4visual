import { describe, expect, test } from "vitest";
import { pr011 } from "../../../src/rules/pr/pr-011";
import { model, process, range } from "../../builders";

const ARCHIVED = { department: "logistik", properties: { lifecycle: "end_of_life" } } as const;

describe("C4V-PR-011: an active process calls an archived one", () => {
  test("is a warning", () => {
    expect(pr011.code).toBe("C4V-PR-011");
    expect(pr011.severity).toBe("warning");
  });

  test("one finding per archived process called, at the first step that calls it", () => {
    const found = pr011.check(
      model(
        process("p", {
          department: "einkauf",
          line: 1,
          steps: [
            { id: "a", name: "A", calls: "alt_2", line: 2 },
            { id: "b", name: "B", calls: "alt_1", line: 3 },
            { id: "c", name: "C", calls: "alt_2", line: 4 },
          ],
        }),
        process("alt_1", ARCHIVED),
        process("alt_2", ARCHIVED),
      ),
    );
    const file = "departments/einkauf/einkauf.c4v";
    expect(found).toStrictEqual([
      {
        code: "C4V-PR-011",
        severity: "warning",
        params: { process: "process:p", calledProcess: "process:alt_2" },
        target: "process:p",
        source: { file, range: range(2) },
      },
      {
        code: "C4V-PR-011",
        severity: "warning",
        params: { process: "process:p", calledProcess: "process:alt_1" },
        target: "process:p",
        source: { file, range: range(3) },
      },
    ]);
  });

  test("a process being phased out, one without a lifecycle or an unknown one: none", () => {
    const found = pr011.check(
      model(
        process("p", {
          department: "einkauf",
          steps: [
            { id: "a", calls: "auslauf" },
            { id: "b", calls: "ohne" },
            { id: "c", calls: "fehlt" },
          ],
        }),
        process("auslauf", { department: "logistik", properties: { lifecycle: "phase_out" } }),
        process("ohne", { department: "logistik" }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("an archived process's own calls give none", () => {
    expect(
      pr011.check(
        model(
          process("alt", { ...ARCHIVED, steps: [{ id: "a", calls: "aelter" }] }),
          process("aelter", ARCHIVED),
        ),
      ),
    ).toEqual([]);
  });
});
