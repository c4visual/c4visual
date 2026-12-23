import { describe, expect, test } from "vitest";
import { processHandOffs } from "../../../src/analysis/process-handoffs";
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

  test("a call in either direction answers it, also beside `triggers` or `notTriggers`", () => {
    const calls = { calls: "lieferung_abwickeln" };
    for (const processes of [
      [erfassen(calls), liefern()],
      [erfassen(), liefern({ calls: "auftrag_erfassen" })],
      [erfassen({ ...calls, triggers: ["lieferung_abwickeln"] }), liefern()],
      [erfassen({ ...calls, notTriggers: ["lieferung_abwickeln"] }), liefern()],
    ]) {
      expect(vs004.check(withStream(...processes))).toEqual([]);
    }
    // It is no follow-up: the called process has no predecessor, the caller no follow-up.
    const handOffs = processHandOffs(withStream(erfassen(calls), liefern()));
    expect(handOffs["process:auftrag_erfassen"]).toMatchObject({ followUps: [], hints: [] });
    expect(handOffs["process:lieferung_abwickeln"]?.predecessors).toEqual([]);
  });

  test("only a direct call of an active process answers it", () => {
    // auftrag_erfassen calls packen, and packen calls the reader: nothing direct between the two.
    expect(
      vs004.check(
        withStream(
          erfassen({ calls: "packen" }),
          proc("packen", { calls: "lieferung_abwickeln" }),
          liefern(),
        ),
      ),
    ).toHaveLength(1);
    // The called process hands the data on itself: its own hint stays.
    const drucken = proc("drucken", { stages: ["o2c.auftrag"], writes: ["kundenauftrag"] });
    expect(
      vs004
        .check(withStream(erfassen({ calls: "drucken" }), drucken, liefern()))
        .map((d) => d.target),
    ).toEqual(["process:auftrag_erfassen", "process:drucken"]);
    // An archived process that calls both says nothing about them.
    const alt = proc("alt", {
      properties: { lifecycle: "end_of_life" },
      calls: "lieferung_abwickeln",
    });
    expect(vs004.check(withStream(erfassen(), alt, liefern()))).toHaveLength(1);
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
    // Six of them call the writer: the cap counts the open hints only, so 64 remain.
    const calling = readers.map((reader, n) =>
      n < 6
        ? proc(reader.id, {
            stages: ["o2c.versand"],
            reads: ["kundenauftrag"],
            calls: "auftrag_erfassen",
          })
        : reader,
    );
    const open = vs004.check(withStream(erfassen(), ...calling));
    expect(open).toHaveLength(64);
    expect(open.at(0)?.params.followUp).toBe("process:leser_06");
    expect(open.at(-1)?.params.followUp).toBe("process:leser_69");
  });
});
