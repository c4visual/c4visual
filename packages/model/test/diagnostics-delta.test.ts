import {
  compareDiagnostics,
  type Diagnostic,
  diagnosticsDelta,
  type ElementKey,
  HINT_PARAMS,
  introducesErrors,
  movedPathsOf,
  type RenamedKeys,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { range } from "./builders";

const MASTERDATA = "catalog/masterdata.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

/** C4V-MD-002 on `data:material.dispo`, led by `systems`, reported in `file` at `line`. */
function md002(line: number, systems = ["element:erp", "element:plm"], file = MASTERDATA) {
  return {
    code: "C4V-MD-002",
    severity: "error",
    params: { data: "data:material.dispo", systems },
    target: "data:material.dispo",
    source: { file, range: range(line, 2, 8) },
  } satisfies Diagnostic;
}

/** C4V-LOC-001 on a local system of Einkauf. */
function loc001(line: number, system = "element:einkauf.tool", file = EINKAUF): Diagnostic {
  return {
    code: "C4V-LOC-001",
    severity: "warning",
    params: { element: system, department: "org:einkauf" },
    target: system as ElementKey,
    source: { file, range: range(line, 2, 6) },
  };
}

const ORG002: Diagnostic = { code: "C4V-ORG-002", severity: "warning", params: {} };

const empty = { introduced: [], resolved: [] };

describe("diagnosticsDelta", () => {
  test("a finding that only moved within its file is no change", () => {
    expect(diagnosticsDelta([md002(17)], [md002(42)])).toEqual(empty);
  });

  test("a new finding is introduced, a vanished one resolved, as the given objects", () => {
    const kept = loc001(3);
    const gone = md002(17);
    const added = loc001(9, "element:einkauf.excel");
    const delta = diagnosticsDelta([kept, gone], [loc001(4), added]);
    expect(delta.introduced).toEqual([added]);
    expect(delta.introduced[0]).toBe(added);
    expect(delta.resolved).toEqual([gone]);
    expect(delta.resolved[0]).toBe(gone);
  });

  test("code, severity, target, params and file each make a finding different", () => {
    const before = loc001(3);
    const variants: Diagnostic[] = [
      { ...before, code: "C4V-LOC-002" },
      { ...before, severity: "info" },
      { ...before, target: "element:einkauf.other" },
      { ...before, params: { ...before.params, department: "org:vertrieb" } },
      { ...before, source: { file: "departments/einkauf/more.c4v", range: range(3, 2, 6) } },
    ];
    for (const after of variants) {
      expect(diagnosticsDelta([before], [after])).toEqual({
        introduced: [after],
        resolved: [before],
      });
    }
  });

  describe("a renamed target with an inherited error", () => {
    // `element:erp` becomes `element:sap`: the inherited C4V-SYS-001 now targets the new key.
    const sys001 = (system: ElementKey): Diagnostic => ({
      code: "C4V-SYS-001",
      severity: "error",
      params: { system },
      target: system,
      source: { file: "catalog/systems.c4v", range: range(4, 7, 10) },
    });
    const before = sys001("element:erp");
    const after = sys001("element:sap");

    test("is no change when renamedKeys is given", () => {
      const delta = diagnosticsDelta([before], [after], {
        renamedKeys: { "element:erp": "element:sap" },
      });
      expect(delta).toEqual(empty);
      expect(introducesErrors(delta)).toBe(false);
    });

    test("is removed plus added without it", () => {
      const delta = diagnosticsDelta([before], [after]);
      expect(delta).toEqual({ introduced: [after], resolved: [before] });
      expect(introducesErrors(delta)).toBe(true);
    });
  });

  describe("a renamed key in the params of an inherited error", () => {
    // `element:erp` becomes `element:sap`: the inherited C4V-MD-002 now names the new key, and the
    // list it sits in is sorted again (`plm` before `sap`).
    const before = md002(17, ["element:erp", "element:plm"]);
    const after = md002(17, ["element:plm", "element:sap"]);

    test("is no change when renamedKeys is given", () => {
      const delta = diagnosticsDelta([before], [after], {
        renamedKeys: { "element:erp": "element:sap" },
      });
      expect(delta).toEqual(empty);
      expect(introducesErrors(delta)).toBe(false);
    });

    test("is removed plus added without it", () => {
      const delta = diagnosticsDelta([before], [after]);
      expect(delta).toEqual({ introduced: [after], resolved: [before] });
      expect(introducesErrors(delta)).toBe(true);
    });

    test("maps the target and string params too", () => {
      const renamed = loc001(3, "element:einkauf.tabelle");
      expect(
        diagnosticsDelta([loc001(3)], [renamed], {
          renamedKeys: { "element:einkauf.tool": "element:einkauf.tabelle" },
        }),
      ).toEqual(empty);
    });

    test("keeps the order of an unsorted list", () => {
      const unsorted = (systems: string[]): Diagnostic => ({
        code: "C4V-SYN-001",
        severity: "error",
        params: { expected: systems },
        source: { file: MASTERDATA, range: range(1) },
      });
      expect(
        diagnosticsDelta([unsorted(["element:x", "element:a"])], [unsorted(["element:x", "b"])], {
          renamedKeys: { "element:a": "element:b" },
        }).introduced,
      ).toHaveLength(1);
      expect(
        diagnosticsDelta(
          [unsorted(["element:x", "element:a"])],
          [unsorted(["element:x", "element:b"])],
          { renamedKeys: { "element:a": "element:b" } },
        ),
      ).toEqual(empty);
    });

    test("is one step, so a swap works", () => {
      expect(
        diagnosticsDelta(
          [loc001(3, "element:einkauf.a"), loc001(5, "element:einkauf.b")],
          [loc001(3, "element:einkauf.b"), loc001(5, "element:einkauf.a")],
          {
            renamedKeys: {
              "element:einkauf.a": "element:einkauf.b",
              "element:einkauf.b": "element:einkauf.a",
            },
          },
        ),
      ).toEqual(empty);
    });
  });

  describe("a renamed key whose declaration moved to another file (a promote)", () => {
    // `local masterData liste` of Einkauf goes to the catalog: `data:einkauf.liste.kopf` becomes
    // `data:liste.kopf`, and its findings are now reported in the catalog file.
    const md001 = (data: string, file: string): Diagnostic => ({
      code: "C4V-MD-001",
      severity: "error",
      params: { data },
      target: data as ElementKey,
      source: { file, range: range(3, 4, 8) },
    });
    const renamedKeys: RenamedKeys = {
      "data:einkauf.liste": "data:liste",
      "data:einkauf.liste.kopf": "data:liste.kopf",
    };

    test("keeps the element's own findings inherited, errors too", () => {
      const delta = diagnosticsDelta(
        [md001("data:einkauf.liste.kopf", EINKAUF)],
        [md001("data:liste.kopf", MASTERDATA)],
        { renamedKeys },
      );
      expect(delta).toEqual(empty);
      expect(introducesErrors(delta)).toBe(false);
    });

    test("keeps a finding that names the key in a param, in another file", () => {
      const named = (file: string, data: string): Diagnostic => ({
        code: "C4V-MD-003",
        severity: "warning",
        params: { data },
        source: { file, range: range(1) },
      });
      expect(
        diagnosticsDelta(
          [named(EINKAUF, "data:einkauf.liste")],
          [named(MASTERDATA, "data:liste")],
          {
            renamedKeys,
          },
        ),
      ).toEqual(empty);
    });

    test("keeps a finding on a promoted interface, its key in target and params", () => {
      // C4V-IF-002 of `local interface erp_bewertung` moves with it to the catalog file.
      const if002 = (key: ElementKey, file: string): Diagnostic => ({
        code: "C4V-IF-002",
        severity: "info",
        params: { interface: key },
        target: key,
        source: { file, range: range(19, 18, 31) },
      });
      const local: ElementKey = "interface:einkauf.erp_bewertung";
      const before = if002(local, EINKAUF);
      const after = if002("interface:erp_bewertung", "catalog/interfaces.c4v");
      const promoted = { renamedKeys: { [local]: "interface:erp_bewertung" } } as const;
      expect(diagnosticsDelta([before], [after], promoted)).toEqual(empty);
      // The file still counts for the same finding of another interface.
      const other = if002("interface:erp_webshop_preise", "catalog/interfaces.c4v");
      const moved = { ...other, source: { file: EINKAUF, range: range(3) } };
      expect(diagnosticsDelta([other], [moved], promoted)).toEqual({
        introduced: [moved],
        resolved: [other],
      });
      expect(diagnosticsDelta([before], [after])).toEqual({
        introduced: [after],
        resolved: [before],
      });
    });

    test("still compares by file when no renamed key is concerned", () => {
      const after = md002(17, undefined, EINKAUF);
      expect(diagnosticsDelta([md002(17)], [after], { renamedKeys })).toEqual({
        introduced: [after],
        resolved: [md002(17)],
      });
    });

    test("without renamedKeys is removed plus added", () => {
      const after = md001("data:liste.kopf", MASTERDATA);
      const delta = diagnosticsDelta([md001("data:einkauf.liste.kopf", EINKAUF)], [after]);
      expect(delta.introduced).toEqual([after]);
      expect(introducesErrors(delta)).toBe(true);
    });
  });

  describe("a file move", () => {
    const MOVED = "catalog/stammdaten.c4v";

    test("keeps its findings, also params naming the file", () => {
      const duplicate = (file: string, other: string): Diagnostic => ({
        code: "C4V-ID-001",
        severity: "error",
        params: { id: "erp", file: other },
        target: "element:erp",
        source: { file, range: range(4, 7, 10) },
      });
      const before = [md002(17), duplicate("catalog/systems.c4v", MASTERDATA)];
      const after = [md002(17, undefined, MOVED), duplicate("catalog/systems.c4v", MOVED)];
      expect(diagnosticsDelta(before, after, { movedPaths: { [MASTERDATA]: MOVED } })).toEqual(
        empty,
      );
    });

    test("without movedPaths is removed plus added", () => {
      const after = md002(17, undefined, MOVED);
      expect(diagnosticsDelta([md002(17)], [after])).toEqual({
        introduced: [after],
        resolved: [md002(17)],
      });
    });
  });

  test("ignores a changed suggestion, so a rename does not make an inherited error new", () => {
    // `uses sapp` stays broken while `sap` becomes `s4hana`: only the "did you mean" hint moves.
    const ref001 = (suggestion?: string): Diagnostic => ({
      code: "C4V-REF-001",
      severity: "error",
      params: { reference: "sapp", ...(suggestion === undefined ? {} : { suggestion }) },
      source: { file: EINKAUF, range: range(6, 7, 11) },
    });
    const renamedKeys: RenamedKeys = { "element:sap": "element:s4hana" };
    const delta = diagnosticsDelta([ref001("sap")], [ref001("s4hana")], { renamedKeys });
    expect(delta).toEqual(empty);
    expect(introducesErrors(delta)).toBe(false);
    expect(diagnosticsDelta([ref001()], [ref001("sap")])).toEqual(empty);
    expect(diagnosticsDelta([ref001()], [{ ...ref001(), params: { reference: "sab" } }])).toEqual({
      introduced: [{ ...ref001(), params: { reference: "sab" } }],
      resolved: [ref001()],
    });
  });

  test("a renamed prefix maps the written reference; prefix itself is a hint", () => {
    const ref001 = (reference: string, prefix?: string): Diagnostic => ({
      code: "C4V-REF-001",
      severity: "error",
      params: { reference, ...(prefix === undefined ? {} : { prefix }) },
      target: "element:kunde",
      source: { file: EINKAUF, range: range(6, 7, 11) },
    });
    const rename: RenamedKeys = {
      "element:erp": "element:sap",
      "element:erp.app": "element:sap.app",
    };
    // `erp.fehlt` becomes `sap.fehlt`; `erp.app.fehlt` follows its owner's rename.
    const full = diagnosticsDelta(
      [ref001("erp.fehlt", "element:erp"), ref001("erp.app.fehlt", "element:erp.app")],
      [ref001("sap.fehlt", "element:sap"), ref001("sap.app.fehlt", "element:sap.app")],
      { renamedKeys: rename },
    );
    expect(full).toEqual(empty);
    // A relative path (`app.fehlt` inside the system) keeps its text under the owner's rename,
    // and takes the part's new id under the part's.
    expect(
      diagnosticsDelta([ref001("app.fehlt", "element:erp.app")], [ref001("app.fehlt")], {
        renamedKeys: rename,
      }),
    ).toEqual(empty);
    expect(
      diagnosticsDelta([ref001("app.fehlt", "element:erp.app")], [ref001("server.fehlt")], {
        renamedKeys: { "element:erp.app": "element:erp.server" },
      }),
    ).toEqual(empty);
    // A promote or map changes the number of segments: the text stays as written.
    const promote: RenamedKeys = { "element:einkauf.liste": "element:liste" };
    const written = ref001("einkauf.liste.fehlt", "element:einkauf.liste");
    expect(
      diagnosticsDelta([written], [ref001("einkauf.liste.fehlt")], { renamedKeys: promote }),
    ).toEqual(empty);
    // Without a rename of the prefix, a new text is a new finding; a prefix that starts or stops
    // resolving (an added or removed element) changes nothing.
    expect(diagnosticsDelta([ref001("erp.fehlt")], [ref001("erp.fehlt", "element:erp")])).toEqual(
      empty,
    );
    expect(
      diagnosticsDelta([ref001("erp.fehlt", "element:erp")], [ref001("sap.fehlt")]).introduced,
    ).toEqual([ref001("sap.fehlt")]);
  });

  test("a renamed declaration keeps the wrong-kind reference that names it; named is a hint", () => {
    const ref002 = (reference: string, named?: string): Diagnostic => ({
      code: "C4V-REF-002",
      severity: "error",
      params: {
        reference,
        kind: "group",
        keyword: "uses",
        expected: ["system", "module", "container", "asset"],
        ...(named === undefined ? {} : { named }),
      },
      target: "element:kunde",
      source: { file: EINKAUF, range: range(6, 7, 11) },
    });
    const rename: RenamedKeys = {
      "data:erp": "data:erp_stamm",
      "data:erp.kopf": "data:erp_stamm.kopf",
    };
    // `erp.kopf` follows its owner's rename; the group's own rename takes the last segment.
    expect(
      diagnosticsDelta(
        [ref002("erp.kopf", "data:erp.kopf")],
        [ref002("erp_stamm.kopf", "data:erp_stamm.kopf")],
        { renamedKeys: rename },
      ),
    ).toEqual(empty);
    expect(
      diagnosticsDelta(
        [ref002("erp.kopf", "data:erp.kopf")],
        [ref002("erp.head", "data:erp.head")],
        { renamedKeys: { "data:erp.kopf": "data:erp.head" } },
      ),
    ).toEqual(empty);
    // A relative text names the end of the path: a bare id keeps its text under the owner's rename.
    expect(
      diagnosticsDelta([ref002("kopf", "data:erp.kopf")], [ref002("kopf", "data:erp_stamm.kopf")], {
        renamedKeys: rename,
      }),
    ).toEqual(empty);
    // The finding is the same by the key it names: a reference that named the owner is another
    // one than a reference that names the group.
    const other = ref002("erp_stamm.kopf", "data:erp_stamm.kopf");
    expect(
      diagnosticsDelta([ref002("erp.kopf", "data:erp")], [other], { renamedKeys: rename })
        .introduced,
    ).toEqual([other]);
    // Without a rename, a new text is a new finding; `named` alone changes nothing.
    expect(diagnosticsDelta([ref002("erp.kopf")], [ref002("erp.kopf", "data:erp.kopf")])).toEqual(
      empty,
    );
    expect(
      diagnosticsDelta([ref002("erp.kopf", "data:erp.kopf")], [ref002("erp_stamm.kopf")])
        .introduced,
    ).toEqual([ref002("erp_stamm.kopf")]);
  });

  test("a promote or map: a wrong-kind reference is the same by the key it names", () => {
    const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
    const ref002 = (reference: string, named?: string, file = VERTRIEB): Diagnostic => ({
      code: "C4V-REF-002",
      severity: "error",
      params: {
        reference,
        kind: "masterData",
        keyword: "uses",
        expected: ["system", "module", "container", "asset"],
        ...(named === undefined ? {} : { named }),
      },
      target: "org:vertrieb",
      source: { file, range: range(2, 7, 20) },
    });
    // A promote writes the new path, with fewer segments: `uses einkauf.liste` → `uses liste`.
    const promote: RenamedKeys = {
      "data:einkauf.liste": "data:liste",
      "data:einkauf.liste.kopf": "data:liste.kopf",
    };
    const promoted = diagnosticsDelta(
      [
        ref002("einkauf.liste", "data:einkauf.liste"),
        ref002("einkauf.liste.kopf", "data:einkauf.liste.kopf"),
      ],
      [ref002("liste.kopf", "data:liste.kopf"), ref002("liste", "data:liste")],
      { renamedKeys: promote },
    );
    expect(promoted).toEqual(empty);
    expect(introducesErrors(promoted)).toBe(false);
    // A map writes the target's text, whatever it is, also beside a reference that named the
    // target already.
    const map: RenamedKeys = { "data:einkauf.liste": "data:kunde" };
    expect(
      diagnosticsDelta(
        [ref002("einkauf.liste", "data:einkauf.liste"), ref002("kunde", "data:kunde")],
        [ref002("kunde", "data:kunde"), ref002("kunde", "data:kunde")],
        { renamedKeys: map },
      ),
    ).toEqual(empty);
    // A list that named both keeps the target once: one finding less, none new.
    expect(
      diagnosticsDelta(
        [ref002("einkauf.liste", "data:einkauf.liste"), ref002("kunde", "data:kunde")],
        [ref002("kunde", "data:kunde")],
        { renamedKeys: map },
      ),
    ).toEqual({ introduced: [], resolved: [ref002("kunde", "data:kunde")] });
    // Still the same place: another file, another kind or one more reference is a new finding.
    const elsewhere = ref002("kunde", "data:kunde", EINKAUF);
    expect(
      diagnosticsDelta([ref002("einkauf.liste", "data:einkauf.liste")], [elsewhere], {
        renamedKeys: map,
      }).introduced,
    ).toEqual([elsewhere]);
    const group = ref002("kunde", "data:kunde");
    const otherKind = { ...group, params: { ...group.params, kind: "group" } };
    expect(
      diagnosticsDelta([ref002("einkauf.liste", "data:einkauf.liste")], [otherKind], {
        renamedKeys: map,
      }).introduced,
    ).toEqual([otherKind]);
    expect(
      diagnosticsDelta(
        [ref002("einkauf.liste", "data:einkauf.liste")],
        [ref002("kunde", "data:kunde"), ref002("kunde", "data:kunde")],
        { renamedKeys: map },
      ).introduced,
    ).toHaveLength(1);
    // A reference that names another key than the change's keeps its text as its identity, and
    // a text that no longer names anything (C4V-REF-001) is a new finding.
    const other = ref002("lieferant", "data:lieferant");
    expect(
      diagnosticsDelta([ref002("artikel", "data:artikel")], [other], { renamedKeys: map })
        .introduced,
    ).toEqual([other]);
    const unknown: Diagnostic = {
      code: "C4V-REF-001",
      severity: "error",
      params: { reference: "einkauf.liste" },
      target: "org:vertrieb",
      source: { file: VERTRIEB, range: range(2, 7, 20) },
    };
    expect(
      introducesErrors(
        diagnosticsDelta([ref002("einkauf.liste", "data:einkauf.liste")], [unknown], {
          renamedKeys: promote,
        }),
      ),
    ).toBe(true);
  });

  test("documenting a Medienbruch as a manual interface neither resolves nor introduces it", () => {
    const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
    const pr003 = (line: number, manualInterfaces?: readonly string[]): Diagnostic => ({
      code: "C4V-PR-003",
      severity: "warning",
      params: {
        process: "process:o2c",
        data: "data:angebot",
        fromStep: "Task_Angebot",
        fromSystem: "element:crm",
        toStep: "Task_Auftrag",
        toSystem: "element:erp",
        ...(manualInterfaces === undefined ? {} : { manualInterfaces }),
      },
      target: "process:o2c",
      source: { file: VERTRIEB, range: range(line, 9, 21) },
    });
    const documented = pr003(41, ["interface:crm_erp_angebot"]);
    expect(diagnosticsDelta([pr003(36)], [documented])).toEqual(empty);
    expect(diagnosticsDelta([documented], [pr003(36)])).toEqual(empty);
    expect(diagnosticsDelta([documented], [pr003(36, ["interface:crm_erp_mail"])])).toEqual(empty);
    // Replacing the manual interface by an automated one resolves the finding.
    expect(diagnosticsDelta([documented], [])).toEqual({ introduced: [], resolved: [documented] });
    expect(HINT_PARAMS).toEqual(["manualInterfaces", "named", "prefix", "suggestion"]);
  });

  test("a cycle finding is the same while its element is on a cycle, whatever path it shows", () => {
    const cycle = (code: Diagnostic["code"], target: ElementKey, path: string[]): Diagnostic => ({
      code,
      severity: "error",
      params: { cycle: path },
      target,
      source: { file: MASTERDATA, range: range(3, 2, 8) },
    });
    const codes = [
      "C4V-KPI-005",
      // The param decides, not the code: a later cycle rule is compared like these.
      "C4V-LOC-001",
      "C4V-MD-007",
      "C4V-ORG-001",
      "C4V-PR-010",
      "C4V-SRC-006",
    ] as const;
    const before = codes.map((code) => cycle(code, "data:a", ["data:a", "data:b", "data:a"]));
    const after = codes.map((code) => cycle(code, "data:a", ["data:a", "data:c", "data:a"]));
    expect(diagnosticsDelta(before, after)).toEqual({ introduced: [], resolved: [] });
    // Another element on a cycle is another finding; renaming the element keeps it.
    const moved = codes.map((code) => cycle(code, "data:x", ["data:x", "data:x"]));
    expect(diagnosticsDelta(before, moved).introduced).toEqual(moved);
    const renamed = codes.map((code) => cycle(code, "data:z", ["data:z", "data:c", "data:z"]));
    expect(diagnosticsDelta(before, renamed, { renamedKeys: { "data:a": "data:z" } })).toEqual({
      introduced: [],
      resolved: [],
    });
  });

  test("compares multisets: duplicates count", () => {
    const two = [loc001(3), loc001(8)];
    expect(diagnosticsDelta(two, [loc001(3), loc001(8), loc001(12)])).toEqual({
      introduced: [loc001(12)],
      resolved: [],
    });
    expect(diagnosticsDelta(two, [loc001(5)])).toEqual({ introduced: [], resolved: [loc001(8)] });
    expect(diagnosticsDelta(two, [])).toEqual({ introduced: [], resolved: two });
  });

  test("ignores the order of params", () => {
    const reordered: Diagnostic = {
      ...md002(17),
      params: { systems: ["element:erp", "element:plm"], data: "data:material.dispo" },
    };
    expect(diagnosticsDelta([md002(17)], [reordered])).toEqual(empty);
  });

  test("matches findings without a source, and tells them from ones with a source", () => {
    expect(diagnosticsDelta([ORG002], [{ ...ORG002 }])).toEqual(empty);
    const placed: Diagnostic = {
      ...ORG002,
      source: { file: "catalog/company.c4v", range: range(0) },
    };
    expect(diagnosticsDelta([ORG002], [placed])).toEqual({
      introduced: [placed],
      resolved: [ORG002],
    });
    expect(
      diagnosticsDelta([ORG002], [ORG002], { movedPaths: { [MASTERDATA]: "catalog/x.c4v" } }),
    ).toEqual(empty);
  });

  test("is independent of the input order and sorts its output with compareDiagnostics", () => {
    const before = [
      md002(17),
      loc001(8),
      loc001(3),
      ORG002,
      { ...loc001(3), severity: "info" as const },
    ];
    const after = [
      loc001(30, "element:einkauf.excel"),
      { ...ORG002, severity: "error" as const },
      loc001(4),
      md002(2, ["element:erp"]),
      ORG002,
    ];
    const delta = diagnosticsDelta(before, after);
    expect(diagnosticsDelta([...before].reverse(), [...after].reverse())).toEqual(delta);
    expect(
      diagnosticsDelta(
        [before[2], before[0], before[4], before[1], before[3]] as Diagnostic[],
        [after[3], after[1], after[4], after[0], after[2]] as Diagnostic[],
      ),
    ).toEqual(delta);
    for (const list of [delta.introduced, delta.resolved]) {
      expect([...list].sort(compareDiagnostics)).toEqual(list);
    }
    expect(delta.introduced.map((d) => d.code)).toEqual([
      "C4V-ORG-002",
      "C4V-MD-002",
      "C4V-LOC-001",
    ]);
    // Of two equal LOC-001 findings in before, the earlier one stays matched.
    expect(delta.resolved).toEqual([md002(17), { ...loc001(3), severity: "info" }, loc001(8)]);
  });
});

describe("introducesErrors", () => {
  test("is true only for an introduced error", () => {
    expect(introducesErrors(empty)).toBe(false);
    expect(introducesErrors({ introduced: [loc001(3)], resolved: [md002(17)] })).toBe(false);
    expect(introducesErrors({ introduced: [loc001(3), md002(17)], resolved: [] })).toBe(true);
  });
});

describe("movedPathsOf", () => {
  const base = new Map([
    ["catalog/a.c4v", "system a {}\n"],
    ["catalog/b.c4v", "system b {}\n"],
    ["catalog/c.c4v", "same\n"],
    ["catalog/d.c4v", "same\n"],
    ["catalog/e.c4v", "system e {}\n"],
  ]);

  test("pairs a deleted path with a new path of identical content", () => {
    expect(
      movedPathsOf(
        {
          upsert: [
            { path: "catalog/x/a.c4v", content: "system a {}\n" },
            { path: "catalog/b2.c4v", content: "system b { }\n" },
          ],
          delete: ["catalog/a.c4v", "catalog/b.c4v"],
        },
        base,
      ),
    ).toEqual({ "catalog/a.c4v": "catalog/x/a.c4v" });
  });

  test("pairs equal contents in path order, independent of the input order", () => {
    const moved = { "catalog/c.c4v": "catalog/m.c4v", "catalog/d.c4v": "catalog/n.c4v" };
    const upsert = [
      { path: "catalog/n.c4v", content: "same\n" },
      { path: "catalog/m.c4v", content: "same\n" },
    ];
    expect(movedPathsOf({ upsert, delete: ["catalog/d.c4v", "catalog/c.c4v"] }, base)).toEqual(
      moved,
    );
    expect(
      movedPathsOf(
        { upsert: [...upsert].reverse(), delete: ["catalog/c.c4v", "catalog/d.c4v"] },
        base,
      ),
    ).toEqual(moved);
    // One deletion, two copies: only the first new path is the move.
    expect(movedPathsOf({ upsert, delete: ["catalog/d.c4v"] }, base)).toEqual({
      "catalog/d.c4v": "catalog/m.c4v",
    });
  });

  test("an overwritten file, an unknown deletion or no deletion is no move", () => {
    expect(
      movedPathsOf(
        {
          upsert: [{ path: "catalog/e.c4v", content: "system a {}\n" }],
          delete: ["catalog/a.c4v"],
        },
        base,
      ),
    ).toEqual({});
    expect(
      movedPathsOf(
        { upsert: [{ path: "catalog/z.c4v", content: "x\n" }], delete: ["catalog/missing.c4v"] },
        new Map([["catalog/y.c4v", "x\n"]]),
      ),
    ).toEqual({});
    expect(
      movedPathsOf(
        { upsert: [{ path: "catalog/z.c4v", content: "system a {}\n" }], delete: [] },
        base,
      ),
    ).toEqual({});
  });

  test("feeds diagnosticsDelta: a moved file keeps its findings", () => {
    const changes = {
      upsert: [{ path: "departments/einkauf/tools.c4v", content: "einkauf\n" }],
      delete: [EINKAUF],
    };
    const movedPaths = movedPathsOf(changes, new Map([[EINKAUF, "einkauf\n"]]));
    expect(
      diagnosticsDelta([loc001(3)], [loc001(3, undefined, "departments/einkauf/tools.c4v")], {
        movedPaths,
      }),
    ).toEqual(empty);
  });
});
