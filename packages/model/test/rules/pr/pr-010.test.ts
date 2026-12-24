import { describe, expect, test } from "vitest";
import { diagnosticsDelta } from "../../../src/diagnostics-delta";
import { MAX_CYCLE_KEYS } from "../../../src/rules/cycles";
import { pr010, processesOnCallLoops } from "../../../src/rules/pr/pr-010";
import { model, type ProcessOptions, process, range } from "../../builders";

/** A process of `department` (default Logistik) with one step per called process. */
function calling(
  id: string,
  calls: readonly string[],
  options: Partial<ProcessOptions> & { readonly line?: number } = {},
) {
  return process(id, {
    department: "logistik",
    ...options,
    steps: calls.map((target, index) => ({ id: `s${index}`, name: "Schritt", calls: target })),
  });
}

const ARCHIVED = { properties: { lifecycle: "end_of_life" } } as const;

describe("C4V-PR-010: a process that calls itself", () => {
  test("is a warning", () => {
    expect(pr010.code).toBe("C4V-PR-010");
    expect(pr010.severity).toBe("warning");
  });

  test("a step that calls its own process: one finding at the process", () => {
    expect(pr010.check(model(calling("p", ["p"], { line: 3 })))).toStrictEqual([
      {
        code: "C4V-PR-010",
        severity: "warning",
        params: { process: "process:p", cycle: ["process:p", "process:p"] },
        target: "process:p",
        source: { file: "departments/logistik/logistik.c4v", range: range(3) },
      },
    ]);
  });

  test("a loop over three processes of two departments: each gets the loop from itself", () => {
    const found = pr010.check(
      model(
        calling("wareneingang", ["ware_pruefen"], { line: 1 }),
        calling("ware_pruefen", ["sperrlager"], { department: "qualitaet", line: 1 }),
        calling("sperrlager", ["wareneingang"], { line: 9 }),
      ),
    );
    expect(found.map((d) => [d.target, d.source?.file, d.params])).toEqual([
      [
        "process:wareneingang",
        "departments/logistik/logistik.c4v",
        {
          process: "process:wareneingang",
          cycle: [
            "process:wareneingang",
            "process:ware_pruefen",
            "process:sperrlager",
            "process:wareneingang",
          ],
        },
      ],
      [
        "process:sperrlager",
        "departments/logistik/logistik.c4v",
        {
          process: "process:sperrlager",
          cycle: [
            "process:sperrlager",
            "process:wareneingang",
            "process:ware_pruefen",
            "process:sperrlager",
          ],
        },
      ],
      [
        "process:ware_pruefen",
        "departments/qualitaet/qualitaet.c4v",
        {
          process: "process:ware_pruefen",
          cycle: [
            "process:ware_pruefen",
            "process:sperrlager",
            "process:wareneingang",
            "process:ware_pruefen",
          ],
        },
      ],
    ]);
  });

  test("the shortest of two loops; two steps that call one process count once", () => {
    // a → b → a and a → c → d → a.
    const found = pr010.check(
      model(
        calling("a", ["c", "b", "b"], { line: 1 }),
        calling("b", ["a"], { line: 2 }),
        calling("c", ["d"], { line: 3 }),
        calling("d", ["a"], { line: 4 }),
      ),
    );
    expect(found.map((d) => d.params.cycle)).toEqual([
      ["process:a", "process:b", "process:a"],
      ["process:b", "process:a", "process:b"],
      ["process:c", "process:d", "process:a", "process:c"],
      ["process:d", "process:a", "process:c", "process:d"],
    ]);
  });

  test("a process that only leads into a loop, a shared process and a dangling call: none", () => {
    const found = pr010.check(
      model(
        calling("davor", ["a"], { line: 1 }),
        calling("a", ["b"], { line: 2 }),
        calling("b", ["a", "danach"], { line: 3 }),
        calling("danach", ["fehlt"], { line: 4 }),
      ),
    );
    expect(found.map((d) => d.target)).toEqual(["process:a", "process:b"]);
  });

  test("an archived process breaks the loop, and its own self call is none", () => {
    expect(
      pr010.check(
        model(
          calling("a", ["alt"]),
          calling("alt", ["b", "alt"], ARCHIVED),
          calling("b", ["a"], { department: "qualitaet" }),
        ),
      ),
    ).toEqual([]);
  });

  test("a ring of `triggers` is no loop, nor is a call back to the process that starts this one", () => {
    expect(
      pr010.check(
        model(calling("a", ["b"], { triggers: ["b"] }), calling("b", [], { triggers: ["a"] })),
      ),
    ).toEqual([]);
  });

  test("a long ring is found without recursion, its path capped", () => {
    const length = 2000;
    const found = pr010.check(
      model(
        ...Array.from({ length }, (_, index) =>
          calling(`p${index}`, [`p${(index + 1) % length}`], { line: index + 1 }),
        ),
      ),
    );
    expect(found).toHaveLength(length);
    for (const diagnostic of found) {
      expect((diagnostic.params.cycle as readonly string[]).length).toBeLessThanOrEqual(
        MAX_CYCLE_KEYS,
      );
    }
  });

  test("the same model gives the same findings, whatever the element order", () => {
    const elements = [
      calling("b", ["a"], { line: 2 }),
      calling("a", ["b"], { line: 1 }),
      calling("c", ["c"], { line: 3 }),
    ];
    expect(pr010.check(model(...[...elements].reverse()))).toEqual(pr010.check(model(...elements)));
  });

  test("fixing one of two loops resolves its process only and introduces nothing", () => {
    // a ↔ b and a ↔ c: a shows a → b → a until b is fixed, then a → c → a.
    const loops = (b: readonly string[]) =>
      pr010.check(
        model(
          calling("a", ["b", "c"], { line: 1 }),
          calling("b", b, { line: 2 }),
          calling("c", ["a"], { line: 3 }),
        ),
      );
    const delta = diagnosticsDelta(loops(["a"]), loops([]));
    expect(delta.introduced).toEqual([]);
    expect(delta.resolved.map((d) => d.target)).toEqual(["process:b"]);
  });
});

describe("processesOnCallLoops: the processes on a loop, without some steps' calls", () => {
  // a → b → a, a → c → a; d only leads into a loop.
  const workspace = model(
    calling("a", ["b", "c"]),
    calling("b", ["a"]),
    calling("c", ["a"]),
    calling("d", ["a"]),
    calling("selbst", ["selbst"]),
  );
  const without = (process: "process:a" | "process:selbst", ...steps: string[]) =>
    [...processesOnCallLoops(workspace, { process, steps: new Set(steps) })].sort();

  test("the processes C4V-PR-010 names", () => {
    expect([...processesOnCallLoops(workspace)].sort()).toEqual(
      pr010
        .check(workspace)
        .map((found) => found.target)
        .sort(),
    );
  });

  test("without a step's call only the loops it does not close stay", () => {
    expect(without("process:a", "s0")).toEqual(["process:a", "process:c", "process:selbst"]);
    expect(without("process:a", "s0", "s1")).toEqual(["process:selbst"]);
    expect(without("process:selbst", "s0")).toEqual(["process:a", "process:b", "process:c"]);
  });
});
