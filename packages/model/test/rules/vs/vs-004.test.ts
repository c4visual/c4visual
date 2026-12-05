import { describe, expect, test } from "vitest";
import { vs004 } from "../../../src/rules/vs/vs-004";
import { model, stage, valueStream } from "../../builders";
import { compact, DATA, proc, withStream } from "./fixture";

// C4V-VS-004 (info): the hand-off hints of ADR-0043 §4, rule by rule.

const erfassen = (options: Parameters<typeof proc>[1] = {}) =>
  proc("auftrag_erfassen", {
    stages: ["o2c.auftrag"],
    writes: ["kundenauftrag"],
    ...options,
  });
const liefern = (options: Parameters<typeof proc>[1] = {}) =>
  proc("lieferung_abwickeln", {
    department: "logistik",
    stages: ["o2c.versand"],
    reads: ["kundenauftrag"],
    ...options,
  });

describe("C4V-VS-004: a hand-off hint", () => {
  test("a later process reads transaction data the process writes: a hint at the writer", () => {
    expect(compact(vs004.check(withStream(erfassen(), liefern())))).toEqual([
      [
        "process:auftrag_erfassen",
        {
          process: "process:auftrag_erfassen",
          followUp: "process:lieferung_abwickeln",
          data: ["data:kundenauftrag"],
        },
      ],
    ]);
  });

  test("`triggers` or `notTriggers` answers it", () => {
    expect(
      vs004.check(withStream(erfassen({ triggers: ["lieferung_abwickeln"] }), liefern())),
    ).toEqual([]);
    expect(
      vs004.check(withStream(erfassen({ notTriggers: ["lieferung_abwickeln"] }), liefern())),
    ).toEqual([]);
  });

  test("a reader behind a declared chain, or one that reaches the writer, is no hint", () => {
    const pruefen = proc("auftrag_pruefen", {
      stages: ["o2c.auftrag"],
      triggers: ["lieferung_abwickeln"],
    });
    expect(
      vs004.check(withStream(erfassen({ triggers: ["auftrag_pruefen"] }), pruefen, liefern())),
    ).toEqual([]);
    // The reader hands over (through a chain) to the writer: the other way round.
    expect(
      vs004.check(withStream(erfassen(), liefern({ triggers: ["auftrag_erfassen"] }))),
    ).toEqual([]);
  });

  test("never backwards: a reader at an earlier stage gets no hint", () => {
    expect(vs004.check(withStream(erfassen(), liefern({ stages: ["o2c.angebot"] })))).toEqual([]);
    // The same stage is not before: a hint.
    expect(vs004.check(withStream(erfassen(), liefern({ stages: ["o2c.auftrag"] })))).toHaveLength(
      1,
    );
  });

  test("management and support processes give and get no hints; no category is core", () => {
    expect(vs004.check(withStream(erfassen(), liefern({ category: "support" })))).toEqual([]);
    expect(vs004.check(withStream(erfassen({ category: "management" }), liefern()))).toEqual([]);
    expect(vs004.check(withStream(erfassen({ category: "core" }), liefern()))).toHaveLength(1);
  });

  test("master data makes no hint; a header written hands over its lines", () => {
    expect(
      vs004.check(withStream(erfassen({ writes: ["kunde"] }), liefern({ reads: ["kunde"] }))),
    ).toEqual([]);
    expect(
      compact(vs004.check(withStream(erfassen(), liefern({ reads: ["auftragsposition"] })))),
    ).toMatchObject([[expect.anything(), { data: ["data:auftragsposition"] }]]);
  });

  test("no common value stream, an unplaced process or no value stream at all: no hint", () => {
    const other = [valueStream("p2p"), stage("p2p.bestellung", 0)];
    expect(
      vs004.check(withStream(erfassen(), liefern({ stages: ["p2p.bestellung"] }), ...other)),
    ).toEqual([]);
    expect(vs004.check(withStream(erfassen(), liefern({ stages: [] })))).toEqual([]);
    expect(vs004.check(model(...DATA, erfassen({ stages: [] }), liefern({ stages: [] })))).toEqual(
      [],
    );
  });

  test("the data of a hint are sorted; one hint per follow-up, at most 64 per process", () => {
    const writer = erfassen({ writes: ["lieferung", "kundenauftrag"] });
    const reader = liefern({ reads: ["lieferung", "kundenauftrag"] });
    expect(compact(vs004.check(withStream(writer, reader)))).toMatchObject([
      [expect.anything(), { data: ["data:kundenauftrag", "data:lieferung"] }],
    ]);
    const readers = Array.from({ length: 70 }, (_, n) =>
      proc(`leser_${String(n).padStart(2, "0")}`, {
        stages: ["o2c.versand"],
        reads: ["kundenauftrag"],
      }),
    );
    const found = vs004.check(withStream(erfassen(), ...readers));
    expect(found).toHaveLength(64);
    expect(found.at(-1)?.params.followUp).toBe("process:leser_63");
  });
});
