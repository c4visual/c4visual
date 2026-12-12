import { readdirSync, readFileSync, statSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import {
  type Audience,
  deriveView,
  layoutView,
  PROCESS_MAP_MANAGEMENT_ID,
  PROCESS_MAP_SUPPORT_ID,
  PROCESS_MAP_UNPLACED_ID,
  type ProcessMapRequest,
  textWidth,
  type ViewBox,
  type ViewGraph,
  ViewRequestError,
} from "@c4visual/views";
import { renderViewSvg } from "@c4visual/views/export";
import { beforeAll, describe, expect, test } from "vitest";
import { exportLabelText } from "./export-text";
import { expectOrthogonalRoutes, expectRoutesBetweenEndpoints, overlaps } from "./layout-checks";

// The process map (ADR-0043 §9, #231): derivation, filters, audiences, layout determinism and
// the SVG export, on a small workspace that has a sub-department, both bands, a process placed
// on no value stream, one placed on another stream only and one hand-off hint.

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }\n',
  "catalog/organization.c4v": 'company muster "Muster GmbH" {}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "catalog/data.c4v": [
    'transactionData auftrag "Kundenauftrag" { origin erp }',
    'transactionData lieferung "Lieferung" { origin erp }',
    "",
  ].join("\n"),
  "catalog/value-streams.c4v": [
    'valueStream o2c "Order-to-Cash" {',
    '  stage anfrage "Anfrage"',
    '  stage auftrag "Auftrag"',
    '  stage versand "Versand"',
    '  stage faktura "Faktura"',
    "}",
    'valueStream p2p "Procure-to-Pay" {',
    '  stage bestellung "Bestellung"',
    "}",
    "",
  ].join("\n"),
  "departments/vertrieb/vertrieb.c4v": [
    'department vertrieb "Vertrieb" {',
    '  process angebot "Angebot erstellen" {',
    "    category core",
    "    stage o2c.anfrage",
    "    triggers auftrag_erfassen",
    "  }",
    '  process strategie "Vertriebsstrategie festlegen" {',
    "    category management",
    "  }",
    "}",
    "",
  ].join("\n"),
  "departments/innendienst/innendienst.c4v": [
    'department innendienst "Innendienst" {',
    "  partOf vertrieb",
    '  process auftrag_erfassen "Auftrag erfassen" {',
    "    category core",
    "    stage o2c.auftrag",
    "    triggers lieferung_abwickeln",
    '    step anlegen "Auftrag anlegen" {',
    "      system erp",
    "      writes auftrag",
    "    }",
    "  }",
    '  process auftrag_aendern "Auftrag ändern" {',
    "    stage o2c.auftrag",
    '    step anpassen "Auftrag anpassen" {',
    "      system erp",
    "      reads auftrag",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n"),
  "departments/logistik/logistik.c4v": [
    'department logistik "Logistik" {',
    '  process lieferung_abwickeln "Lieferung abwickeln" {',
    "    category core",
    "    stage o2c.versand",
    "  }",
    '  process reklamation "Reklamation bearbeiten" {',
    "    category core",
    "  }",
    '  process it_betrieb "IT-Betrieb" {',
    "    category support",
    "  }",
    "}",
    "",
  ].join("\n"),
  "departments/einkauf/einkauf.c4v": [
    'department einkauf "Einkauf" {',
    '  process bestellen "Bestellung auslösen" {',
    "    category core",
    "    stage p2p.bestellung",
    "  }",
    "}",
    "",
  ].join("\n"),
};

let workspace: CompileResult;
beforeAll(async () => {
  workspace = await compile(new Map(Object.entries(FILES)));
});

function map(
  fields: Partial<Omit<ProcessMapRequest, "type">> = {},
  result: CompileResult = workspace,
): ViewGraph {
  return deriveView(
    result.model,
    { type: "processMap", audience: "keyUser", filters: {}, ref: "main", ...fields },
    result.diagnostics,
  );
}

/** The rows top to bottom as `<group>@<depth>`. */
function rows(graph: ViewGraph): string[] {
  return (graph.processMap?.lanes ?? []).map((lane) => `${lane.group}@${lane.depth}`);
}

/** The cards of a row, by key. */
function cardsIn(graph: ViewGraph, group: string): string[] {
  return graph.nodes.filter((node) => node.parent === group).map((node) => node.id);
}

describe("deriving the process map", () => {
  test("the workspace compiles without errors", () => {
    expect(workspace.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  test("columns are the first value stream's stages in order, rows run with the stream", () => {
    const graph = map();
    expect(graph.processMap?.valueStream).toBe("valueStream:o2c");
    expect(graph.processMap?.valueStreams).toEqual(["valueStream:o2c", "valueStream:p2p"]);
    expect(graph.processMap?.stages).toEqual([
      "stage:o2c.anfrage",
      "stage:o2c.auftrag",
      "stage:o2c.versand",
      "stage:o2c.faktura",
    ]);
    expect(rows(graph)).toEqual([
      `${PROCESS_MAP_MANAGEMENT_ID}@0`,
      "group:org:vertrieb@0",
      "group:org:innendienst@1",
      "group:org:logistik@0",
      `${PROCESS_MAP_UNPLACED_ID}@0`,
      `${PROCESS_MAP_SUPPORT_ID}@0`,
    ]);
    expect(graph.processMap?.lanes.find((lane) => lane.group === "group:org:innendienst")).toEqual({
      group: "group:org:innendienst",
      kind: "department",
      depth: 1,
      partOf: "org:vertrieb",
    });
    expect(graph.processMap?.columns).toEqual({
      "process:angebot": 0,
      "process:auftrag_aendern": 1,
      "process:auftrag_erfassen": 1,
      "process:lieferung_abwickeln": 2,
    });
    expect(cardsIn(graph, "group:org:innendienst")).toEqual([
      "process:auftrag_aendern",
      "process:auftrag_erfassen",
    ]);
    expect(cardsIn(graph, PROCESS_MAP_MANAGEMENT_ID)).toEqual(["process:strategie"]);
    expect(cardsIn(graph, PROCESS_MAP_UNPLACED_ID)).toEqual(["process:reklamation"]);
    expect(cardsIn(graph, PROCESS_MAP_SUPPORT_ID)).toEqual(["process:it_betrieb"]);
    // A process placed only on another value stream belongs to that map.
    expect(graph.nodes.some((node) => node.id === "process:bestellen")).toBe(false);
    expect(graph.groups.map((group) => [group.id, group.kind])).toEqual([
      ["group:managementBand", "managementBand"],
      ["group:org:innendienst", "department"],
      ["group:org:logistik", "department"],
      ["group:org:vertrieb", "department"],
      ["group:stage:o2c.anfrage", "valueStage"],
      ["group:stage:o2c.auftrag", "valueStage"],
      ["group:stage:o2c.faktura", "valueStage"],
      ["group:stage:o2c.versand", "valueStage"],
      ["group:supportBand", "supportBand"],
      ["group:unplaced", "unplaced"],
    ]);
  });

  test("a stage head carries its stage's target for the tooltip (spec 1.4)", async () => {
    const targeted = await compile(
      new Map(
        Object.entries({
          ...FILES,
          "catalog/value-streams.c4v": [
            'valueStream o2c "Order-to-Cash" {',
            "  expects category erp",
            "  avoids category spreadsheet",
            '  guideline "Aufträge nur im ERP."',
            '  stage anfrage "Anfrage" { expects system erp }',
            '  stage auftrag "Auftrag"',
            "}",
            'valueStream p2p "Procure-to-Pay" {',
            '  stage bestellung "Bestellung"',
            "}",
            "",
          ].join("\n"),
        }),
      ),
    );
    const stages = map({}, targeted).groups.filter((group) => group.kind === "valueStage");
    expect(stages.map((group) => [group.element, group.stageTarget])).toEqual([
      [
        "stage:o2c.anfrage",
        {
          expectsCategories: [],
          expectsSystems: ["ERP"],
          avoidsCategories: ["spreadsheet"],
          avoidsSystems: [],
          guidelines: ["Aufträge nur im ERP."],
        },
      ],
      [
        "stage:o2c.auftrag",
        {
          expectsCategories: ["erp"],
          expectsSystems: [],
          avoidsCategories: ["spreadsheet"],
          avoidsSystems: [],
          guidelines: ["Aufträge nur im ERP."],
        },
      ],
    ]);
    // Without a target the stage heads carry none.
    expect(map().groups.some((group) => group.stageTarget !== undefined)).toBe(false);
  });

  test("an archived process (lifecycle end_of_life, #272) is no card and relates to nothing", async () => {
    const archived = await compile(
      new Map(
        Object.entries({
          ...FILES,
          "departments/logistik/archiv.c4v": [
            "department logistik {",
            '  process lieferschein_fax "Lieferschein per Fax" {',
            "    category core",
            "    stage o2c.versand",
            '    properties { lifecycle "end_of_life" }',
            '    step abtippen "Auftrag abtippen" { manual reads auftrag }',
            "  }",
            "}",
            "",
          ].join("\n"),
        }),
      ),
    );
    expect(archived.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const graph = map({}, archived);
    expect(graph.nodes.some((node) => node.id === "process:lieferschein_fax")).toBe(false);
    expect(graph.processMap?.columns).toEqual(map().processMap?.columns);
    expect(graph.processMap?.relations).toEqual(map().processMap?.relations);
  });

  test("follow-ups, predecessors and hints are relations; lines join drawn cards", () => {
    const graph = map();
    const relation = graph.processMap?.relations.find(
      (entry) => entry.process === "process:auftrag_erfassen",
    );
    expect(relation).toEqual({
      process: "process:auftrag_erfassen",
      predecessors: ["process:angebot"],
      followUps: ["process:lieferung_abwickeln"],
      hints: [{ process: "process:auftrag_aendern", data: ["data:auftrag"] }],
    });
    expect(graph.edges.map((edge) => [edge.id, edge.kind, edge.details])).toEqual([
      ["followUp:process:angebot->process:auftrag_erfassen", "followUp", {}],
      ["followUp:process:auftrag_erfassen->process:lieferung_abwickeln", "followUp", {}],
      [
        "handOffHint:process:auftrag_erfassen->process:auftrag_aendern",
        "handOffHint",
        { carries: ["data:auftrag"] },
      ],
    ]);
    expect(graph.processMap?.departments["process:angebot"]).toBe("org:vertrieb");
    expect(graph.processMap?.refs["process:lieferung_abwickeln"]).toEqual({
      kind: "process",
      name: "Lieferung abwickeln",
    });
    // The legend: the card kind and the hint; a follow-up line is a selection's only.
    expect(graph.legend.map((entry) => `${entry.facet}:${entry.value}`)).toContain(
      "edge:handOffHint",
    );
    expect(graph.legend.some((entry) => entry.value === "followUp")).toBe(false);
  });

  test("the value-stream findings are badges on their process or stage", () => {
    const graph = map({ audience: "expert" });
    const codes = (target: string) =>
      graph.badges
        .filter((badge) => badge.target === target)
        .flatMap((badge) => (badge.kind === "finding" ? [badge.code] : []));
    expect(codes("process:reklamation")).toEqual(["C4V-VS-006"]);
    // The hint is the card's count tag, not a badge as well.
    expect(codes("process:auftrag_erfassen")).toEqual([]);
    expect(codes("group:stage:o2c.faktura")).toEqual(["C4V-VS-005"]);
    expect(
      graph.badges.every((badge) => badge.kind !== "finding" || badge.code.startsWith("C4V-VS-")),
    ).toBe(true);
  });
});

describe("audiences", () => {
  test.each<[Audience, boolean]>([
    ["management", false],
    ["keyUser", true],
    ["expert", true],
  ])("%s: hints and counts %s", (audience, detailed) => {
    const graph = map({ audience });
    expect(graph.processMap?.hints).toBe(detailed);
    expect(graph.edges.some((edge) => edge.kind === "handOffHint")).toBe(detailed);
    // Every audience gets the counts (#265); Management sees no hints, so none counted.
    expect(graph.processMap?.counts).toEqual({
      stages: 4,
      processes: 5,
      departments: 3,
      hints: detailed ? 1 : 0,
    });
    const card = graph.nodes.find((node) => node.id === "process:auftrag_erfassen");
    expect(card?.details).toEqual(audience === "expert" ? { id: "auftrag_erfassen" } : {});
    // Follow-ups are relations for every audience.
    expect(graph.edges.filter((edge) => edge.kind === "followUp")).toHaveLength(2);
  });
});

describe("request parameters", () => {
  test("an area is a department and its sub-departments", () => {
    const graph = map({ area: "org:vertrieb" });
    // Both bands frame every map, the support band here empty.
    expect(rows(graph)).toEqual([
      `${PROCESS_MAP_MANAGEMENT_ID}@0`,
      "group:org:vertrieb@0",
      "group:org:innendienst@1",
      `${PROCESS_MAP_SUPPORT_ID}@0`,
    ]);
    expect(cardsIn(graph, PROCESS_MAP_SUPPORT_ID)).toEqual([]);
    // A sub-department alone stands at the top.
    expect(rows(map({ area: "org:innendienst" }))).toEqual([
      `${PROCESS_MAP_MANAGEMENT_ID}@0`,
      "group:org:innendienst@0",
      `${PROCESS_MAP_SUPPORT_ID}@0`,
    ]);
  });

  test("another value stream, hints off and a stage focus", () => {
    expect(rows(map({ valueStream: "valueStream:p2p" }))).toEqual([
      `${PROCESS_MAP_MANAGEMENT_ID}@0`,
      "group:org:einkauf@0",
      `${PROCESS_MAP_UNPLACED_ID}@0`,
      `${PROCESS_MAP_SUPPORT_ID}@0`,
    ]);
    const quiet = map({ hints: false });
    expect(quiet.edges.some((edge) => edge.kind === "handOffHint")).toBe(false);
    expect(quiet.processMap?.relations.every((entry) => entry.hints.length === 0)).toBe(true);
    const focused = map({ stage: "stage:o2c.auftrag" });
    const emphasis = (id: string) =>
      focused.nodes.find((node) => node.id === id)?.emphasis ??
      focused.groups.find((group) => group.id === id)?.emphasis;
    expect(emphasis("process:auftrag_erfassen")).toBe("focus");
    expect(emphasis("process:angebot")).toBe("context");
    expect(emphasis("process:strategie")).toBe("context");
    expect(emphasis("group:stage:o2c.auftrag")).toBe("focus");
    expect(emphasis("group:stage:o2c.anfrage")).toBe("context");
  });

  test.each<[Partial<ProcessMapRequest>, string]>([
    [{ valueStream: "valueStream:nirgends" }, "focusNotFound"],
    [{ valueStream: "process:angebot" as never }, "focusKind"],
    [{ area: "org:muster" }, "focusKind"],
    [{ area: "org:nirgends" }, "focusNotFound"],
    [{ stage: "stage:p2p.bestellung" }, "focusKind"],
  ])("%j is refused (%s)", (fields, code) => {
    let error: unknown;
    try {
      map(fields);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(ViewRequestError);
    expect((error as ViewRequestError).code).toBe(code);
  });

  test("a workspace without a value stream gives an empty map", async () => {
    const result = await compile(
      new Map([
        ["c4visual.json", FILES["c4visual.json"] as string],
        ["catalog/organization.c4v", FILES["catalog/organization.c4v"] as string],
      ]),
    );
    const graph = map({}, result);
    expect(graph.nodes).toEqual([]);
    expect(graph.processMap?.valueStream).toBeUndefined();
    expect((await layoutView(graph)).layout).toEqual({ width: 0, height: 0 });
  });
});

describe("layout", () => {
  test("is deterministic and arithmetic: cards under their header, inside their row", async () => {
    const graph = map();
    const first = await layoutView(graph);
    expect(await layoutView(graph)).toEqual(first);
    const box = (id: string) =>
      (first.nodes.find((node) => node.id === id) ?? first.groups.find((g) => g.id === id))
        ?.layout as ViewBox;
    const inside = (inner: ViewBox, outer: ViewBox) =>
      inner.x >= outer.x &&
      inner.y >= outer.y &&
      inner.x + inner.width <= outer.x + outer.width &&
      inner.y + inner.height <= outer.y + outer.height;
    for (const node of first.nodes) {
      expect(inside(node.layout as ViewBox, box(node.parent as string)), node.id).toBe(true);
      const column = first.processMap?.columns[node.id];
      if (column !== undefined) {
        const stage = first.processMap?.stages[column] as string;
        // A card stands 10px inside its stage's column.
        expect(node.layout?.x, node.id).toBe(box(`group:${stage}`).x + 10);
        expect(node.layout?.width).toBe(box(`group:${stage}`).width - 20);
      }
    }
    // No two cards and no two rows overlap; the rows follow `lanes` top to bottom.
    for (const [index, a] of first.nodes.entries())
      for (const b of first.nodes.slice(index + 1))
        expect(overlaps(a.layout as ViewBox, b.layout as ViewBox), `${a.id} ${b.id}`).toBe(false);
    const lanes = (first.processMap?.lanes ?? []).map((lane) => box(lane.group));
    for (const [index, lane] of lanes.entries()) {
      const above = lanes[index - 1];
      if (above !== undefined) expect(lane.y).toBeGreaterThanOrEqual(above.y + above.height);
    }
    // Two cards of one cell stand one below the other.
    const [aendern, erfassen] = ["process:auftrag_aendern", "process:auftrag_erfassen"].map(box);
    expect(erfassen?.y).toBeGreaterThan((aendern?.y ?? 0) + (aendern?.height ?? 0));
    expect(first.edges.every((edge) => edge.layout !== undefined)).toBe(true);
    // One grid edge to edge: the label column, then the stage columns, no padding.
    const grid = first.processMap?.grid;
    expect(grid?.labelWidth).toBeGreaterThanOrEqual(164);
    expect(grid?.columns[0]?.x).toBe(grid?.labelWidth);
    const last = grid?.columns.at(-1);
    expect(first.layout?.width).toBe((last?.x ?? 0) + (last?.width ?? 0));
    for (const lane of lanes) expect(lane.x).toBe(0);
    // A stage with a badge gets room for it on its arrow's top edge: the header grows by 14px.
    const stageBadged = first.badges.some((badge) =>
      (first.processMap?.stages ?? []).some((stage) => badge.target === `group:${stage}`),
    );
    expect(grid?.stageTop).toBe(stageBadged ? 20 : 6);
    expect(box(`group:${first.processMap?.stages[0]}`).height).toBe(stageBadged ? 58 : 44);
    // Vertrieb holds processes and Innendienst below it: its row opens with the group's heading.
    expect(
      first.processMap?.lanes.find((lane) => lane.group === "group:org:vertrieb"),
    ).toMatchObject({
      titled: true,
    });
    // A line runs through no other card.
    for (const edge of first.edges) {
      const points = edge.layout?.points ?? [];
      for (const node of first.nodes) {
        if (node.id === edge.source || node.id === edge.target) continue;
        const card = node.layout as ViewBox;
        for (const [index, to] of points.slice(1).entries()) {
          const from = points[index] as { x: number; y: number };
          const through =
            Math.max(from.x, to.x) > card.x + 1 &&
            Math.min(from.x, to.x) < card.x + card.width - 1 &&
            Math.max(from.y, to.y) > card.y + 1 &&
            Math.min(from.y, to.y) < card.y + card.height - 1;
          expect(through, `${edge.id} through ${node.id}`).toBe(false);
        }
      }
    }
    expectOrthogonalRoutes(first);
    expectRoutesBetweenEndpoints(first);
  });

  test("a small change moves little: another card in a cell grows only its row", async () => {
    const before = await layoutView(map());
    const changed = await compile(
      new Map(
        Object.entries({
          ...FILES,
          "departments/logistik/zusatz.c4v": [
            "department logistik {",
            '  process verpacken "Verpacken" {',
            "    stage o2c.versand",
            "  }",
            "}",
            "",
          ].join("\n"),
        }),
      ),
    );
    const after = await layoutView(map({}, changed));
    const at = (graph: ViewGraph, id: string) => graph.nodes.find((node) => node.id === id)?.layout;
    expect(at(after, "process:angebot")).toEqual(at(before, "process:angebot"));
    expect(at(after, "process:auftrag_erfassen")).toEqual(at(before, "process:auftrag_erfassen"));
  });
});

describe("export", () => {
  test("draws the stage arrows, rows, cards and the hint tag, with a legend", async () => {
    const graph = await layoutView(map());
    const options = {
      labelText: exportLabelText("de"),
      metadata: {
        company: "Muster GmbH",
        view: "Prozesslandkarte",
        ref: "main",
        commit: "abc1234",
        date: "2026-12-05",
        asOf: "Stand",
      },
    };
    const { svg } = renderViewSvg(graph, options);
    expect(renderViewSvg(graph, options).svg).toBe(svg);
    for (const text of [
      "Anfrage",
      "Faktura",
      "Managementprozesse",
      "Nicht zugeordnet",
      "ohne Abschnitt",
      "Order-to-Cash",
      "Innendienst",
      "Unterstützungsprozesse",
      "Auftrag erfassen",
      "1 Hinweis",
      "Hinweis: aus Datenflüssen abgeleitet, nicht eingetragen",
    ])
      expect(svg, text).toContain(text);
    // Lines are drawn for a selection only.
    expect(svg).not.toContain("data-edge");
  });
});

describe("the golden example", () => {
  const EXAMPLE = new URL("../../../examples/muster-fertigung/", import.meta.url);

  test("Auftragsabwicklung: Vertrieb, Einkauf and Produktion along the stream", async () => {
    const files = new Map(
      readdirSync(EXAMPLE, { recursive: true, encoding: "utf8" })
        .map((name) => name.replaceAll("\\", "/"))
        .filter((name) => statSync(new URL(name, EXAMPLE)).isFile())
        .sort()
        .map((path) => [path, readFileSync(new URL(path, EXAMPLE), "utf8")] as const),
    );
    const example = await compile(files);
    const graph = map({}, example);
    expect(graph.processMap?.valueStream).toBe("valueStream:auftragsabwicklung");
    // The departments are part of the Geschäftsführung, which holds no process: it gets no row,
    // and they are the map's top departments (#253).
    expect(rows(graph).filter((row) => row.startsWith("group:org:"))).toEqual([
      "group:org:vertrieb@0",
      "group:org:einkauf@0",
      "group:org:produktion@0",
    ]);
    expect(graph.processMap?.counts?.departments).toBe(3);
    const laidOut = await layoutView(graph);
    expect(laidOut.layout?.width).toBeGreaterThan(0);
    const height = (id: string) => laidOut.groups.find((group) => group.id === id)?.layout?.height;
    expect(height("group:org:geschaeftsfuehrung")).toBeUndefined();
    expect(graph.processMap?.lanes[1]).toMatchObject({ group: "group:org:vertrieb", depth: 0 });
    expect(graph.processMap?.lanes[1]?.partOf).toBeUndefined();
    expect(height("group:org:vertrieb")).toBeGreaterThanOrEqual(58);
  });
});

describe("the header row", () => {
  test("grows by 14px for a stage's badge, which then sits on the arrow's top edge", async () => {
    const base = map();
    const stage = `group:${base.processMap?.stages[0]}`;
    const plain = await layoutView({
      ...base,
      badges: base.badges.filter((badge) => !badge.target.startsWith("group:stage:")),
    });
    const badged = await layoutView({
      ...base,
      badges: [
        ...base.badges.filter((badge) => !badge.target.startsWith("group:stage:")),
        {
          id: "b1",
          target: stage,
          kind: "finding",
          code: "C4V-VS-005",
          severity: "info",
          label: { text: "C4V-VS-005" },
          count: 1,
        },
      ],
    });
    expect(plain.processMap?.grid?.stageTop).toBe(6);
    expect(badged.processMap?.grid?.stageTop).toBe(20);
    const height = (graph: typeof plain) => graph.layout?.height ?? 0;
    expect(height(badged) - height(plain)).toBe(14);
  });
});

describe("the grid in its card (#250)", () => {
  test("a map narrower than the canvas widens its columns and cards to fill it", async () => {
    const graph = map();
    const natural = await layoutView(graph);
    const naturalWidth = natural.layout?.width ?? 0;
    const wide = await layoutView(graph, { width: naturalWidth + 400 });
    const grid = wide.processMap?.grid;
    const columns = grid?.columns.length ?? 1;
    // The grid ends within one px per column of the canvas's edge.
    expect(wide.layout?.width).toBeLessThanOrEqual(naturalWidth + 400);
    expect(wide.layout?.width).toBeGreaterThan(naturalWidth + 400 - columns);
    // Cards fill their wider column, 5px inside it.
    for (const node of wide.nodes) {
      const column = wide.processMap?.columns[node.id];
      if (column === undefined) continue;
      const cell = grid?.columns[column];
      expect(node.layout?.x, node.id).toBe((cell?.x ?? 0) + 10);
      expect(node.layout?.width, node.id).toBe((cell?.width ?? 0) - 20);
    }
    // A canvas narrower than the map changes nothing: the canvas scales the map down instead.
    expect(await layoutView(graph, { width: naturalWidth - 200 })).toEqual(natural);
  });

  test("the label column fits the corner picker's longest value stream name", async () => {
    const graph = map();
    const long = "Aftermarket-Auftrag mit einem langen Namen";
    const named = await layoutView({
      ...graph,
      processMap: {
        ...(graph.processMap as NonNullable<typeof graph.processMap>),
        valueStreams: [...(graph.processMap?.valueStreams ?? []), "valueStream:lang"],
        refs: {
          ...graph.processMap?.refs,
          "valueStream:lang": { name: long, kind: "valueStream" },
        } as NonNullable<typeof graph.processMap>["refs"],
      },
    });
    const plain = await layoutView(graph);
    expect(named.processMap?.grid?.labelWidth).toBeGreaterThan(
      plain.processMap?.grid?.labelWidth ?? 0,
    );
    expect(named.processMap?.grid?.labelWidth).toBeLessThanOrEqual(280);
  });

  test("a sub-department's long name shows whole beyond 220px, at most 280px", async () => {
    const graph = map();
    const lane = graph.processMap?.lanes.find((row) => row.kind === "department" && row.depth > 0);
    expect(lane).toBeDefined();
    const renamed = (name: string) =>
      layoutView({
        ...graph,
        groups: graph.groups.map((group) =>
          group.id === lane?.group ? { ...group, label: { text: name } } : group,
        ),
      });
    // „Angebotswesen und Kalkulation“ at its indent needs more than the old 220px.
    const long = await renamed("Angebotswesen und Kalkulation");
    expect(long.processMap?.grid?.labelWidth).toBeGreaterThan(220);
    const tooLong = await renamed("Angebotswesen, Kalkulation und Projektierung der Sonderanlagen");
    expect(tooLong.processMap?.grid?.labelWidth).toBe(280);
  });
});

describe("a heading above all departments (#253)", () => {
  /** The workspace with every department below `gf`, which holds `own` (if given) itself. */
  async function underGf(own?: string): Promise<CompileResult> {
    const files = new Map(Object.entries(FILES));
    for (const id of ["vertrieb", "logistik", "einkauf"]) {
      const path = `departments/${id}/${id}.c4v`;
      const text = files.get(path) ?? "";
      files.set(path, text.replace(/^(department \w+ "[^"]*" \{)/, "$1\n  partOf gf"));
    }
    const gf = ['department gf "Geschäftsführung" {', ...(own === undefined ? [] : [own]), "}"];
    files.set("departments/gf/gf.c4v", `${gf.join("\n")}\n`);
    return compile(files);
  }

  test("gets no row; the departments below it are the top departments", async () => {
    const graph = map({}, await underGf());
    expect(rows(graph).filter((row) => row.startsWith("group:org:"))).toEqual([
      "group:org:vertrieb@0",
      "group:org:innendienst@1",
      "group:org:logistik@0",
    ]);
    const lane = (id: string) => graph.processMap?.lanes.find((row) => row.group === id);
    expect(lane("group:org:gf")).toBeUndefined();
    // Vertrieb holds processes and Innendienst below it: its group opens with its heading.
    expect(lane("group:org:vertrieb")).toMatchObject({ titled: true });
    // Logistik has no sub-department: its area opens with its strip as well (#255).
    expect(lane("group:org:logistik")).toMatchObject({ titled: true });
    expect(lane("group:org:innendienst")?.titled).toBeUndefined();
  });

  test("with core processes of its own it is the one top department", async () => {
    const own = ['  process ziele "Ziele vereinbaren" {', "    stage o2c.anfrage", "  }"].join(
      "\n",
    );
    const graph = map({}, await underGf(own));
    expect(rows(graph).filter((row) => row.startsWith("group:org:"))).toEqual([
      "group:org:gf@0",
      "group:org:vertrieb@1",
      "group:org:innendienst@2",
      "group:org:logistik@1",
    ]);
  });
});

describe("room for the text as a browser draws it (#253)", () => {
  // A chip, a row name and a card's longest word get a few pixels beyond the measured advances
  // (3%), room for a browser's own rounding.
  test("a chip, the label column and a card leave room beyond the measured text", async () => {
    const laidOut = await layoutView(map());
    const chip = laidOut.nodes.find((node) => node.id === "process:strategie");
    expect(chip?.layout?.width).toBeGreaterThanOrEqual(
      textWidth("Vertriebsstrategie festlegen", 12.5) * 1.025 + 2 * 10,
    );
    const card = laidOut.nodes.find((node) => node.id === "process:lieferung_abwickeln");
    expect(card?.layout?.width).toBeGreaterThanOrEqual(textWidth("Lieferung", 11.5) * 1.025 + 16);
    const longest = "Angebotswesen und Kalkulation";
    const graph = map();
    const renamed = await layoutView({
      ...graph,
      groups: graph.groups.map((group) =>
        group.id === "group:org:logistik" ? { ...group, label: { text: longest } } : group,
      ),
    });
    expect(renamed.processMap?.grid?.labelWidth).toBeGreaterThanOrEqual(
      14 + textWidth(longest, 12.5) * 1.025,
    );
  });
});
