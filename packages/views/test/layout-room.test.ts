import {
  AUDIENCES,
  COMPOUND_HEADER_HEIGHT,
  deriveView,
  HEATMAP_COLOR_BY,
  type HeatmapColorBy,
  LANDSCAPE_GROUPINGS,
  type LayoutEngine,
  layoutView,
  type TileText,
  tileText,
  type ViewBadge,
  type ViewBox,
  type ViewGraph,
  type ViewNode,
  type ViewRequest,
} from "@c4visual/views";
import type { ElkNode } from "elkjs/lib/elk-api";
import { beforeAll, describe, expect, test } from "vitest";
import {
  bucketTextWidth,
  CARD_CHROME,
  CARD_MAX_WIDTH,
  capabilityBadgeRoom,
  capabilityMinWidth,
  cardContentWidth,
  cardHeight,
  cardWidth,
  compoundHeaderBoxes,
  compoundHeaderHeight,
  EDGE_LABEL_TEXT_MAX_WIDTH,
  edgeLabelSize,
  edgeTextLines,
  ID_LINE_HEIGHT,
  idLineWidth,
  metaLineWidth,
  monoWidth,
  nodeSize,
  textWidth,
  tileMinWidth,
  tileNameLines,
  titleBadgeRoom,
} from "../src/layout/sizes";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";
import plexWidths from "./fixtures/plex-widths.json";
import {
  capabilityHeadingBox,
  cardTitleBox,
  expectBadgesClearOfTitles,
  expectCardsFitText,
} from "./layout-checks";
import { layoutOnce } from "./layout-once";
import { heatmap, journey, landscape, masterDataMap } from "./request";
import { warmUpLayout } from "./warm-up";

// The layout reserves room for what diagram-ui draws (edge label rows, compound headers,
// capability tiles, element cards). The chain: the text estimate is never below the real
// font (measured below), the nominal sizes of generated labels cover their translations
// (test/i18n.test.ts), and the laid-out example keeps every item clear of the others and every
// text in its box (this file, test/layout-budget.test.ts).

function derive(request: ViewRequest): ViewGraph {
  return deriveView(exampleModel(), request, exampleDiagnostics(), {
    stepSequences: exampleStepSequences(),
  });
}

/** The example's view for a request, laid out once in this file. */
const laidOut = layoutOnce(derive);

// One view per case, without a raised timeout; loading ELK and its first run go into
// the hook, and the small views (journeys, Stammdaten maps, heatmaps) come before the
// landscapes in each block.
beforeAll(warmUpLayout);

/** Every L0–L3 landscape family: one per audience and grouping. */
const landscapes = AUDIENCES.flatMap((audience) =>
  LANDSCAPE_GROUPINGS.map((grouping) => ({ audience, grouping })),
);

function overlaps(a: ViewBox, b: ViewBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function finding(code: string, count = 1): ViewBadge {
  return {
    kind: "finding",
    id: `badge:edge:${code}`,
    target: "edge",
    code,
    severity: "warning",
    count,
    label: { key: "views.badge.finding", params: { code, count } },
  } as ViewBadge;
}

describe("text estimate", () => {
  // The example's de/en texts as Chromium draws them in the bundled IBM Plex, measured by
  // `node scripts/text-widths.mjs measure` (re-run it after an IBM Plex upgrade). The estimate is
  // never below the real width, and at most 6 % + 1px above it: each glyph's advance may round up
  // to whole pixels (at most 0.5px, for renderers without subpixel positioning) and pairs Plex
  // kerns closer keep their room. Short texts of narrow glyphs or closely kerned pairs come
  // nearest to the bound: "Schritt-Nr." (400, 13px) and "UMSATZ_TAG" (600, 13px) are estimated
  // 5.2 % and 5.3 % + 1px above.
  // Chromium sizes the text in 1/64 px, rounded up (`LayoutUnit`); the layout rounds every size
  // it reserves up to whole pixels, so the estimate is compared in 1/64 px too.
  const BOUND = { factor: 1.06, px: 1 };
  const layoutUnits = (px: number) => Math.ceil(px * 64 - 1e-9) / 64;
  const faces = plexWidths.faces.map((face) => ({
    ...face,
    set: face.texts,
    texts: plexWidths.texts[face.texts as "sans" | "upper" | "mono"],
  }));

  test.each(faces)(
    "$family $weight at $size px ($set) is never estimated below Chromium, at most 6 % + 1px above",
    ({ family, weight, size, texts, widths }) => {
      expect(texts.length).toBeGreaterThan(0);
      expect(widths).toHaveLength(texts.length);
      const estimate = (text: string) =>
        layoutUnits(
          family === "IBM Plex Mono"
            ? monoWidth(text, size)
            : textWidth(text, size, weight === 400 ? "regular" : "semibold"),
        );
      for (const [i, text] of texts.entries()) {
        const real = widths[i] as number;
        expect(estimate(text), `${text}: ${real}px`).toBeGreaterThanOrEqual(real);
        // …and not much above it (the layout would spread and routes detour for nothing).
        expect(estimate(text), `${text}: ${real}px`).toBeLessThanOrEqual(
          real * BOUND.factor + BOUND.px,
        );
      }
    },
  );

  test("the fixture holds the names, labels and ids of the example (de and en)", () => {
    const { sans, upper, mono } = plexWidths.texts;
    for (const text of [
      "Fertigungsnetz Werk A",
      "Kaufmännische Kundendaten",
      "Datenhoheitsmatrix",
      "Data ownership matrix",
      // texts the example gained after the first measurement
      "+5 % gegenüber dem Vorjahr",
      "Schritt-Nr.",
      "UMSATZ_TAG",
    ]) {
      expect(sans).toContain(text);
    }
    expect(upper).toContain("FERTIGUNGSNETZ WERK A");
    expect(mono).toContain("kunde.kaufmaennisch");
  });

  test("Sans weights: 600 bounds text drawn in either weight, 400 is narrower", () => {
    for (const text of ["Angebot", "Bestellungen (EDIFACT ORDERS)", "Kaufmännische Kundendaten"]) {
      expect(textWidth(text, 12, "regular")).toBeLessThan(textWidth(text, 12, "semibold"));
    }
    expect(textWidth("Angebot", 12)).toBe(textWidth("Angebot", 12, "semibold"));
  });

  test("whole-pixel rounding and positive kerning only add room", () => {
    // "i" is 0.25 em in Plex Sans 400: 3px at 12px, 3.25px at 13px (rounded up would be 3, kept)
    expect(textWidth("i", 12, "regular")).toBe(3);
    expect(textWidth("i", 13, "regular")).toBe(3.25);
    // 0.534 em "a" at 12px is 6.408px: kept; 0.58 em "b" at 12px is 6.96px: 7px without subpixel
    // positioning, so 7
    expect(textWidth("a", 12, "regular")).toBeCloseTo(6.408, 9);
    expect(textWidth("b", 12, "regular")).toBe(7);
    // Plex Sans 400 moves "Te" closer (left out) and '"T' apart (added)
    expect(textWidth("Te", 12, "regular")).toBe(
      textWidth("T", 12, "regular") + textWidth("e", 12, "regular"),
    );
    expect(textWidth('"T', 12, "regular")).toBeGreaterThan(
      textWidth('"', 12, "regular") + textWidth("T", 12, "regular"),
    );
  });

  test("the glyphs the canvas's faces draw beyond Latin-1 have their own advance and kerning", () => {
    // "‰" is 1.306 em in Plex Sans 400 and 1.359 em at 600 (13.59px at 10px, 14 without
    // subpixel positioning): wider than the em a glyph outside the table takes
    expect(textWidth("‰", 10, "regular")).toBeCloseTo(13.06, 9);
    expect(textWidth("‰", 10, "semibold")).toBe(14);
    // a no-break space is a space; "Ł" (no base letter to fall back to) its own 0.508 em
    expect(textWidth("\u00a0", 12, "regular")).toBe(textWidth(" ", 12, "regular"));
    expect(textWidth("Ł", 10, "regular")).toBeCloseTo(5.08, 9);
    // Plex Sans moves "rť" apart: the kerning of the Latin Extended-A letters is added too
    expect(textWidth("rť", 12, "regular")).toBeGreaterThan(
      textWidth("r", 12, "regular") + textWidth("ť", 12, "regular"),
    );
  });

  test("IBM Plex Mono: 0.6 em a glyph", () => {
    expect(monoWidth("lieferantenbewertung", 12)).toBeCloseTo(144, 9);
    expect(monoWidth("edge_werk_b", 12)).toBeCloseTo(79.2, 9);
  });
});

describe("edge label boxes hold the text, step chips and badges", () => {
  test("text, one chip per step and the badges, gap-1 apart; 20px high with chips", () => {
    // "Angebot" 47.8 + 8 padding, chip "2" 20, badge C4V-PR-003 70.8 + 30, two gaps of 4.
    expect(
      edgeLabelSize({ label: { text: "Angebot" }, steps: [2], badges: [finding("C4V-PR-003")] }),
    ).toEqual({ width: 185, height: 20 });
    expect(edgeLabelSize({ label: { text: "Angebot" }, steps: [], badges: [] })).toEqual({
      width: 56,
      height: 18,
    });
    // two-digit steps take more than the 20px minimum (Plex's digits are 0.6 em)
    expect(edgeLabelSize({ steps: [6], badges: [] }).width).toBe(20);
    expect(edgeLabelSize({ steps: [12], badges: [] }).width).toBe(25);
    expect(edgeLabelSize({ steps: [4, 6], badges: [] })).toEqual({ width: 44, height: 20 });
    // a repeated finding shows its count
    expect(edgeLabelSize({ steps: [], badges: [finding("C4V-PR-003", 2)] }).width).toBeGreaterThan(
      edgeLabelSize({ steps: [], badges: [finding("C4V-PR-003")] }).width,
    );
  });

  // A long name wraps to two lines instead of widening the row; diagram-ui `CanvasEdge` draws the
  // text at most
  // `EDGE_LABEL_TEXT_MAX_WIDTH` wide (`px-1` included) and clamps it to two lines.
  test.each([
    "Bestellungen (EDIFACT ORDERS)",
    "Material- und Stücklistenfreigabe",
    "Artikel und Preise (Excel-Export)",
    "Angebote und Auftragsbestätigungen ablegen",
  ])("%s wraps to two lines at most 140px wide, 34px high", (text) => {
    expect(EDGE_LABEL_TEXT_MAX_WIDTH).toBe(140);
    expect(textWidth(text, 12) + 8).toBeGreaterThan(EDGE_LABEL_TEXT_MAX_WIDTH);
    const lines = edgeTextLines({ text });
    expect(lines.lines).toBe(2);
    const size = edgeLabelSize({ label: { text }, steps: [], badges: [] });
    expect(size).toEqual({ width: Math.ceil(lines.width + 8), height: 34 });
    expect(size.width).toBeLessThanOrEqual(EDGE_LABEL_TEXT_MAX_WIDTH);
  });

  test("the text breaks greedily at spaces, as the browser does; a short one keeps one line", () => {
    const space = textWidth(" ", 12);
    /** The lines `text` wraps to and its widest line (the sum of its words' and spaces' widths). */
    const expectLines = (text: string, width: number, lines: number) => {
      const wrapped = edgeTextLines({ text });
      expect(wrapped.lines, text).toBe(lines);
      expect(wrapped.width, text).toBeCloseTo(width, 9);
    };
    expectLines(
      "Bestellungen (EDIFACT ORDERS)",
      Math.max(textWidth("Bestellungen", 12), textWidth("(EDIFACT ORDERS)", 12)),
      2,
    );
    expectLines(
      "Material- und Stücklistenfreigabe",
      Math.max(
        textWidth("Material-", 12) + space + textWidth("und", 12),
        textWidth("Stücklistenfreigabe", 12),
      ),
      2,
    );
    // up to 132px of text (140 with `px-1`) stays on one line
    expectLines("Warenbewegungen", textWidth("Warenbewegungen", 12), 1);
    // a generated label stays on one line: its nominal length fits (test/i18n.test.ts)
    expect(edgeTextLines({ key: "views.landscape.edge.interfaces", params: { count: 2 } })).toEqual(
      { width: 16 * 0.61 * 12, lines: 1 },
    );
  });

  test("a name for more than two lines, or a word wider than a line, takes both lines in full", () => {
    // the canvas ends it in an ellipsis (`line-clamp-2`) and breaks the long word (`break-words`)
    const full = { width: EDGE_LABEL_TEXT_MAX_WIDTH - 8, lines: 2 };
    const long = "Rückmeldungen der Fertigungsaufträge und Materialentnahmen je Schicht";
    expect(edgeTextLines({ text: long })).toEqual(full);
    const word = "Betriebsdatenerfassungsschnittstelle";
    expect(edgeTextLines({ text: word })).toEqual(full);
    expect(edgeLabelSize({ label: { text: word }, steps: [], badges: [] })).toEqual({
      width: EDGE_LABEL_TEXT_MAX_WIDTH,
      height: 34,
    });
  });

  test("a wrapped text sets the row's height beside step chips and badges", () => {
    const text = "Bestellungen (EDIFACT ORDERS)";
    const alone = edgeLabelSize({ label: { text }, steps: [], badges: [] });
    const row = edgeLabelSize({ label: { text }, steps: [3], badges: [finding("C4V-PR-003")] });
    expect(row.height).toBe(34);
    // + gap 4, chip 20, gap 4, badge C4V-PR-003 71 + 30 (whole px: ±1)
    expect(row.width - alone.width).toBeGreaterThanOrEqual(128);
    expect(row.width - alone.width).toBeLessThanOrEqual(130);
  });

  const medienbruch = "edge:handover:element:crm|element:erp.vertrieb";

  test("the o2c Medienbruch label row is 185 × 20 in the laid-out journey", async () => {
    const graph = await laidOut(journey("process:o2c"));
    const box = graph.edges.find((edge) => edge.id === medienbruch)?.layout?.label;
    expect(box).toMatchObject({ width: 185, height: 20 });
  });

  // A second run of the journey, in a case of its own after the one above laid it out.
  test("the o2c Medienbruch label reaches ELK with its chips and badge, deterministically", async () => {
    const seen: ElkNode[] = [];
    const bundled = (await import("elkjs/lib/elk.bundled.js")).default;
    const elk = new bundled();
    const engine: LayoutEngine = {
      layout: (input) => {
        seen.push(JSON.parse(JSON.stringify(input)));
        return elk.layout(input);
      },
    };
    const injected = await layoutView(derive(journey("process:o2c")), { engine });
    expect(await laidOut(journey("process:o2c"))).toEqual(injected);
    const id = medienbruch;
    const label = seen[0]?.edges?.find((edge) => edge.id === id)?.labels?.[0];
    expect(label).toEqual({ id: `${id}#label`, text: "Angebot", width: 185, height: 20 });
    const box = injected.edges.find((edge) => edge.id === id)?.layout?.label;
    expect(box).toMatchObject({ width: 185, height: 20 });
  });

  const expectNoOverlap = (graph: ViewGraph) => {
    const boxes = graph.edges.flatMap((edge) =>
      edge.layout?.label ? [[edge.id, edge.layout.label] as const] : [],
    );
    expect(boxes.length).toBeGreaterThan(0);
    for (const [i, [id, box]] of boxes.entries()) {
      for (const [other, otherBox] of boxes.slice(i + 1)) {
        expect(overlaps(box, otherBox), `${id} / ${other}`).toBe(false);
      }
    }
  };

  test.each(AUDIENCES)("no two label rows overlap in the o2c journey (%s)", async (audience) => {
    expectNoOverlap(await laidOut(journey("process:o2c", { audience })));
  });

  test("an edge with badges but no label gets a box for them", async () => {
    const graph = await laidOut(masterDataMap());
    const id = "edge:consumes:data:kunde|element:webshop";
    const edge = graph.edges.find((candidate) => candidate.id === id);
    expect(edge?.label).toBeUndefined();
    expect(graph.badges.some((badge) => badge.target === id)).toBe(true);
    expect(edge?.layout?.label).toMatchObject({ height: 20 });
  });

  test("the laid-out L3 landscape of the ERP keeps a long name whole in a two-line box", async () => {
    const graph = await laidOut(
      landscape({
        level: "L3",
        grouping: "department",
        audience: "management",
        focus: "element:erp",
      }),
    );
    const id = "edge:interface:element:erp|element:webshop";
    const edge = graph.edges.find((candidate) => candidate.id === id);
    expect(edge?.label).toEqual({ text: "Artikel und Preise (Excel-Export)" });
    const box = edge?.layout?.label;
    expect(box?.height).toBe(34);
    // the text in at most 140px, then the edge's badges: narrower than the name on one line
    const badges = graph.badges.filter((badge) => badge.target === id);
    expect(badges.length).toBeGreaterThan(0);
    const label = { text: "Artikel und Preise (Excel-Export)" };
    expect(box?.width).toBe(edgeLabelSize({ label, steps: [], badges }).width);
    const oneLine = textWidth(label.text, 12) + 8 + 4 + edgeLabelSize({ steps: [], badges }).width;
    expect(box?.width).toBeLessThan(oneLine - 50);
  });

  // One case per landscape: all nine in one test took up to 20 s on the 2-vCPU CI runner during
  // the parallel full run, against a 20 s limit. One takes 0.3-0.5 s there (CI runs two
  // packages' tests at a time).
  test.each(landscapes)(
    "no two label rows overlap in the L0 landscape ($audience, $grouping)",
    async ({ audience, grouping }) => {
      expectNoOverlap(await laidOut(landscape({ level: "L0", grouping, audience })));
    },
  );

  test("a Management label with text only gets no box, one with a badge keeps its box", async () => {
    const graph = await laidOut(landscape({ audience: "management" }));
    const onDemand = graph.edges.filter((edge) => edge.labelOnDemand);
    expect(onDemand.length).toBeGreaterThan(0);
    for (const edge of onDemand) expect(edge.layout?.label, edge.id).toBeUndefined();
    const badged = graph.edges.find(
      (edge) => edge.id === "edge:interface:element:einkauf.lieferantenbewertung|element:erp",
    );
    expect(badged?.label).toBeDefined();
    expect(badged?.layout?.label).toMatchObject({ height: 20 });
  });
});

describe("compound element cards keep their header free", () => {
  /** Children start below the header (with an Expert id, 16px lower); a child's badge too. */
  const expectHeadersFree = (graph: ViewGraph): number => {
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const badged = new Set(graph.badges.map((badge) => badge.target));
    let children = 0;
    for (const node of graph.nodes) {
      const parent = node.parent === undefined ? undefined : nodes.get(node.parent);
      if (parent === undefined || node.layout === undefined || parent.layout === undefined)
        continue;
      children++;
      const top = node.layout.y - (badged.has(node.id) ? 10 : 0);
      expect(top, `${node.id} in ${parent.id}`).toBeGreaterThanOrEqual(
        parent.layout.y + compoundHeaderHeight(parent),
      );
    }
    return children;
  };

  test.each(AUDIENCES)(
    "in the o2c journey (ERP › Vertrieb, Finanzbuchhaltung; %s)",
    async (audience) => {
      const graph = await laidOut(journey("process:o2c", { audience }));
      expect(expectHeadersFree(graph)).toBeGreaterThanOrEqual(2);
    },
  );

  const masterDataMaps = (["keyUser", "expert"] as const).flatMap((audience) =>
    ([undefined, "data:material"] as const).map((focus) => ({ audience, focus })),
  );

  test.each(masterDataMaps)(
    "in the Stammdaten map ($audience, focus $focus)",
    async ({ audience, focus }) => {
      const graph = await laidOut(masterDataMap({ audience, focus }));
      expect(expectHeadersFree(graph)).toBeGreaterThanOrEqual(4);
    },
  );

  // One case per view: all of them in one test took 17-20 s on the 2-vCPU CI runner during the
  // parallel full run, against a 20 s limit; an L2/L3 pair per case needed a raised
  // timeout. Every L3 view of the ERP has children in a compound card.
  test.each(
    landscapes.flatMap(({ audience, grouping }) =>
      (["L2", "L3"] as const).map((level) => ({ level, audience, grouping })),
    ),
  )(
    "in the $level landscape of the ERP ($audience, $grouping)",
    async ({ level, audience, grouping }) => {
      const graph = await laidOut(landscape({ level, grouping, audience, focus: "element:erp" }));
      const children = expectHeadersFree(graph);
      if (level === "L3") expect(children).toBeGreaterThan(0);
    },
  );

  // The ERP's Stammdaten are one summary card; the PLM's are drawn object by object.
  test.each([
    ["the ERP (a zone with its asset)", "element:erp", 1],
    ["the PLM (Stammdaten objects with their groups)", "element:plm", 2],
  ] as const)("in the key user's L2 landscape of %s", async (_name, focus, children) => {
    const l2 = await laidOut(landscape({ level: "L2", grouping: "isa95", focus }));
    expect(expectHeadersFree(l2)).toBeGreaterThanOrEqual(children);
  });
});

describe("capability tiles fit their lines", () => {
  /** `px-3` on both sides and the 1.5px border of the strong, gap and local looks. */
  const TILE_INSET = 27;

  /** The lines under a tile's name (diagram-ui `TileLines`), by capability. */
  function textsOf(graph: ViewGraph): Map<string, TileText> {
    const result = new Map<string, TileText>();
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const colorBy = graph.heatmap?.colorBy ?? "coverage";
    for (const bucket of graph.heatmap?.buckets ?? []) {
      for (const capability of bucket.capabilities) {
        const node = nodes.get(capability);
        if (node) result.set(capability, tileText(node, colorBy, bucket, graph.heatmap?.refs));
      }
    }
    return result;
  }

  const requests = (colorBy: HeatmapColorBy) =>
    colorBy === "property"
      ? { colorBy, property: "criticality" }
      : colorBy === "systemProperty"
        ? { colorBy, property: "lifecycle" }
        : { colorBy };

  const heatmaps = HEATMAP_COLOR_BY.flatMap((colorBy) =>
    AUDIENCES.map((audience) => [colorBy, audience] as const),
  );

  test.each(heatmaps)(
    "colorBy %s (%s): every tile holds its name and its lines' whole parts",
    async (colorBy, audience) => {
      const graph = await laidOut(heatmap({ audience, ...requests(colorBy) }));
      const texts = textsOf(graph);
      const parents = new Set(graph.nodes.map((node) => node.parent));
      const tiles = graph.nodes.filter((node) => !parents.has(node.id));
      expect(tiles.length).toBeGreaterThan(10);
      for (const tile of tiles) {
        const box = tile.layout;
        expect(box, tile.id).toBeDefined();
        if (box === undefined) continue;
        const text = texts.get(tile.id);
        expect(text, tile.id).toBeDefined();
        // the name in at most two lines, a bucket line whole, a line of names its label
        expect(box.width, tile.id).toBeGreaterThanOrEqual(tileMinWidth(tile.label, text));
        const lines = Math.min(2, tileNameLines(tile.label, box.width - TILE_INSET));
        // 18px per name line, 18px second line (13px), 16px third line (12px), 6px padding top
        // and bottom, 1.5px border
        const third = text?.third === undefined ? 0 : 16;
        expect(box.height, tile.id).toBeGreaterThanOrEqual(18 * lines + 18 + third + 12 + 3);
      }
      for (const column of graph.nodes.filter((node) => node.parent === undefined)) {
        const width = column.layout?.width ?? 0;
        // 15px heading, 14px from both sides
        expect(width, column.id).toBeGreaterThanOrEqual(textWidth(column.label, 15) + 28);
      }
    },
  );

  test("pins the tile size: every tile as wide as the widest needs, a long name on two lines", async () => {
    const graph = await laidOut(heatmap());
    const box = (id: string) => graph.nodes.find((node) => node.id === id)?.layout;
    // the widest heading, "Entwicklung & Konstruktion", sets every column's width
    const column = Math.ceil(textWidth("Entwicklung & Konstruktion", 15) + 28);
    expect(box("capability:entwicklung")?.width).toBe(column);
    const width = column - 24;
    expect(width).toBeGreaterThanOrEqual(
      tileMinWidth("Betriebs- und Maschinendatenerfassung", undefined),
    );
    // "Betriebs- und Maschinendatenerfassung" takes two lines; MES and "Prozess: Plan-to-Produce"
    // add a third line
    expect(box("capability:bde_mde")).toMatchObject({ width, height: 56 + 18 + 16 });
    expect(box("capability:produktentwicklung")).toMatchObject({ width, height: 56 });
    // two long system names: the line truncates (its tooltip keeps it whole)
    expect(box("capability:bestandsfuehrung")).toMatchObject({ width, height: 56 });
  });
});

describe("element cards fit their title and meta line", () => {
  const card = (
    label: string,
    details: ViewNode["details"] = {},
    status: ViewNode["status"] = [],
    kind: ViewNode["kind"] = "system",
  ) => ({ kind, label, status, details });

  test("as wide as the longer of the title (14px semibold) and the meta line (12px)", () => {
    // "Lagerverwaltung (LVS)": the meta line "Warehouse management (WMS)" (25 letters) is longer
    const wms = card("Lagerverwaltung (LVS)", { systemCategory: "wms" });
    expect(nodeSize(wms)).toEqual({ width: 234, height: 56 });
    expect(cardWidth(wms)).toBe(Math.ceil(metaLineWidth(wms) + CARD_CHROME));
    // a short title and category: the 112px minimum
    expect(cardWidth(card("CRM", { systemCategory: "crm" }))).toBe(112);
    // the title is longer than the meta line ("IT-System")
    const archive = card("Dokumentenarchivierung");
    expect(cardWidth(archive)).toBe(
      Math.ceil(textWidth("Dokumentenarchivierung", 14) + CARD_CHROME),
    );
  });

  test("the meta line: local marker, category or kind; the Expert id in mono on a line of its own", () => {
    const local = card("Lieferantenbewertung.xlsx", { systemCategory: "spreadsheet" }, ["local"]);
    const expert = card(
      "Lieferantenbewertung.xlsx",
      { systemCategory: "spreadsheet", id: "lieferantenbewertung" },
      ["local"],
    );
    // the id is not on the meta line but below it: the card is as wide as for Key users and
    // ID_LINE_HEIGHT higher (it was 363px wide with "lokal · Tabellenkalkulation · lieferantenbewertung")
    expect(metaLineWidth(expert)).toBe(metaLineWidth(local));
    expect(idLineWidth(expert)).toBe(monoWidth("lieferantenbewertung", 12));
    expect(idLineWidth(local)).toBe(0);
    expect(cardWidth(expert)).toBe(cardWidth(local));
    expect(ID_LINE_HEIGHT).toBe(16);
    expect(nodeSize(expert)).toEqual({ ...nodeSize(local), height: nodeSize(local).height + 16 });
    expect(compoundHeaderHeight(expert)).toBe(COMPOUND_HEADER_HEIGHT + 16);
    expect(compoundHeaderHeight(local)).toBe(COMPOUND_HEADER_HEIGHT);
    // an id longer than title and meta line sets the width
    const long = card("ERP", { systemCategory: "erp", id: "kundenauftragsabwicklung" });
    expect(cardWidth(long)).toBe(
      Math.ceil(monoWidth("kundenauftragsabwicklung", 12) + CARD_CHROME),
    );
    // the widest card of the example needs 242px in every audience; the cap is just above it
    expect(CARD_MAX_WIDTH).toBe(250);
    // a category outside the known set and a container's technology are shown as written
    expect(metaLineWidth(card("Wiki", { systemCategory: "plantwiki" }))).toBe(
      textWidth("plantwiki", 12, "regular"),
    );
    const container = card(
      "ERP-Datenbank",
      { technology: "Microsoft SQL Server" },
      [],
      "container",
    );
    expect(metaLineWidth(container)).toBe(textWidth("Microsoft SQL Server", 12, "regular"));
    // without a category the element kind ("Transaction data", 14 letters)
    const data = card("Fertigungsauftrag", {}, [], "transactionData");
    expect(metaLineWidth(data)).toBeCloseTo(14 * 0.61 * 12);
  });

  test("beyond the cap the card stops growing (the canvas truncates with the full name as tooltip)", () => {
    const long = card(
      "Betriebs- und Maschinendatenerfassung mit Schnittstellen zur Instandhaltung",
    );
    expect(cardWidth(long)).toBe(CARD_MAX_WIDTH);
  });

  // The laid-out views: test/layout-budget.test.ts lays out every example view (L0-L3 for every
  // grouping, journeys, Stammdaten maps; every audience) and checks every card's box against
  // this estimate (`expectCardsFitText`), so no extra layouts run here.

  test("a compound card is as wide as its header, even with a narrow child", async () => {
    // "Fertigungsnetz Werk A" holds one PLC in the L2 view of the ERP; ELK takes the width
    // from `elk.nodeSize.minimum` (see compoundOptions in layout-view.ts)
    const graph = await laidOut(landscape({ level: "L2", focus: "element:erp" }));
    const zone = graph.nodes.find((node) => node.id === "element:ot_werk_a");
    const children = graph.nodes.filter((node) => node.parent === "element:ot_werk_a");
    expect(children).toHaveLength(1);
    expect(zone?.layout?.width).toBe(zone && cardWidth(zone));
    expect(zone?.layout?.width).toBeGreaterThan((children[0]?.layout?.width ?? 0) + 24);
    // 16 cards: the Stammdaten the ERP leads are folded into one summary card
    expect(expectCardsFitText(graph)).toBeGreaterThan(15);
  });
});

describe("finding badges never cover a card's title", () => {
  // Badges sit at `-top-2.5 right-2`: from 10px above a card to 10px into it. A card without
  // children lower than 54px (34px of text, centred) and every compound header (title 8px from
  // the top) start their title within that reach; there the card keeps the badges' width free
  // after the title line. Hand-built graph: one badged card of each low kind and a high one.
  const badge = (target: string, code: string, count = 1): ViewBadge =>
    ({
      kind: "finding",
      id: `badge:${target}:${code}`,
      target,
      code,
      severity: "warning",
      count,
      label: { key: "views.badge.finding", params: { code, count } },
    }) as ViewBadge;
  const element = (
    id: string,
    kind: ViewNode["kind"],
    label: string,
    parent?: string,
  ): ViewNode => ({
    id,
    element: id as ViewNode["element"],
    kind,
    label,
    ...(parent === undefined ? {} : { parent }),
    status: [],
    details: {},
  });
  const nodes = [
    element("element:erp", "system", "ERP"),
    element("element:erp.vertrieb", "module", "Vertriebsabwicklung", "element:erp"),
    element("element:erp.einkauf", "module", "Einkauf", "element:erp"),
    element("element:material", "masterData", "Materialstamm"),
    element(
      "element:material.dispo",
      "attributeGroup",
      "Disposition und Planung",
      "element:material",
    ),
    element("element:fertigungsauftrag", "transactionData", "Fertigungsauftrag"),
    element("element:presse", "asset", "Hydraulikpresse 7"),
    element("element:mes", "system", "Fertigungsleitsystem"),
  ];
  const badges = [
    badge("element:erp", "C4V-SYS-001", 3),
    badge("element:erp.vertrieb", "C4V-PR-003", 2),
    badge("element:material.dispo", "C4V-MD-001"),
    badge("element:material.dispo", "C4V-MD-002"),
    badge("element:fertigungsauftrag", "C4V-TD-001"),
    badge("element:presse", "C4V-OT-001"),
    badge("element:mes", "C4V-SYS-002"),
  ];
  const graph: ViewGraph = {
    type: "landscape",
    nodes: [...nodes].sort((a, b) => (a.id < b.id ? -1 : 1)),
    edges: [],
    groups: [],
    badges: [...badges].sort((a, b) => (a.id < b.id ? -1 : 1)),
    legend: [],
  };
  const own = (id: string) => badges.filter((candidate) => candidate.target === id);
  const byId = (id: string) => nodes.find((candidate) => candidate.id === id) as ViewNode;

  test("low cards and compound headers keep the badges' width beside the title", () => {
    for (const kind of ["module", "attributeGroup", "transactionData", "asset"] as const) {
      expect(cardHeight(kind), kind).toBeLessThan(54);
      expect(titleBadgeRoom(kind, own("element:erp.vertrieb"), false), kind).toBeGreaterThan(0);
    }
    // systems, actors and zones (56px) keep their title below the badges
    for (const kind of ["system", "actor", "zone"] as const) {
      expect(cardHeight(kind), kind).toBeGreaterThanOrEqual(54);
      expect(titleBadgeRoom(kind, own("element:mes"), false), kind).toBe(0);
    }
    // a compound header always: its title starts 8px from the top
    expect(titleBadgeRoom("system", own("element:erp"), true)).toBeGreaterThan(0);
    // no badges, no room
    expect(titleBadgeRoom("module", [], false)).toBe(0);
    // the room is the badge row's width: two badges, gap-1 apart
    const group = byId("element:material.dispo");
    const [, row] = compoundHeaderBoxes(group, own(group.id), {
      x: 0,
      y: 0,
      width: 300,
      height: 36,
    });
    const room = titleBadgeRoom("attributeGroup", own(group.id), false);
    expect(room).toBe((row?.width ?? 0) - 8);
    // the card grows by it; a high card does not
    expect(nodeSize(group, own(group.id)).width).toBe(cardWidth(group, room));
    expect(cardWidth(group, room)).toBeGreaterThan(cardWidth(group));
    const mes = byId("element:mes");
    expect(nodeSize(mes, own(mes.id))).toEqual(nodeSize(mes));
  });

  test("without that room the badge covered the title of a module and an attribute group", () => {
    for (const id of ["element:erp.vertrieb", "element:material.dispo"]) {
      const card = byId(id);
      const box = { x: 0, y: 0, width: cardWidth(card), height: cardHeight(card.kind) };
      const [, row] = compoundHeaderBoxes(card, own(id), box);
      expect(overlaps(cardTitleBox(card, box, false), row as ViewBox), id).toBe(true);
    }
  });

  test("laid out, no badge overlaps its card's title: modules, an attribute group, compounds", async () => {
    const laidOut = await layoutView(graph);
    expect(expectBadgesClearOfTitles(laidOut)).toBe(6);
    expect(expectCardsFitText(laidOut)).toBe(nodes.length);
    for (const id of ["element:erp.vertrieb", "element:material.dispo", "element:erp"]) {
      const card = laidOut.nodes.find((candidate) => candidate.id === id);
      expect(card?.layout?.width, id).toBeGreaterThan(cardWidth(byId(id)));
    }
  });

  test("the room comes on top of the widest card; beyond it the title truncates before the badges", () => {
    const long = element(
      "element:erp.lang",
      "module",
      "Betriebs- und Maschinendatenerfassung mit Schnittstellen zur Instandhaltung",
    );
    const room = titleBadgeRoom(long.kind, own("element:erp.vertrieb"), false);
    expect(room).toBeGreaterThan(0);
    expect(cardWidth(long)).toBe(CARD_MAX_WIDTH);
    expect(cardWidth(long, room)).toBe(CARD_MAX_WIDTH + room);
    // two badges beside a title that alone fits: the card grows past the cap, the title stays whole
    const group = byId("element:material.dispo");
    const two = titleBadgeRoom(group.kind, own(group.id), false);
    expect(cardWidth(group) + two).toBeGreaterThan(CARD_MAX_WIDTH);
    expect(cardWidth(group, two)).toBe(Math.ceil(cardContentWidth(group, two)));
    // diagram-ui sets `room` as the title row's right padding (test/view-canvas.test.tsx): the
    // row ends `room` + 12px (`px-3`) + the border before the card's edge, so at least 5px before
    // the badge row, which ends 8px (`right-2`) before the edge and is `room` wide.
  });
});

describe("finding badges never cover a nested capability's heading", () => {
  // A nested capability with children draws its name and bucket on one line 8px from the top
  // (`items-baseline py-2`), within the reach of its badges (`-top-2.5 right-2`). Hand-built
  // heatmap: a domain column, in it a nested capability with two badges and a short tile, so that
  // ELK makes the nested capability exactly its minimum width.
  const badge = (target: string, code: string): ViewBadge =>
    ({
      kind: "finding",
      id: `badge:${target}:${code}`,
      target,
      code,
      severity: "warning",
      count: 1,
      label: { key: "views.badge.finding", params: { code, count: 1 } },
    }) as ViewBadge;
  const capability = (id: string, label: string, parent?: string): ViewNode => ({
    id,
    element: id as ViewNode["element"],
    kind: "capability",
    label,
    ...(parent === undefined ? {} : { parent }),
    status: [],
    details: { coverage: "gap" },
  });
  const nested = capability(
    "capability:produktion.steuerung",
    "Fertigungssteuerung",
    "capability:produktion",
  );
  const badges = [
    badge("capability:produktion", "C4V-CAP-001"),
    badge(nested.id, "C4V-CAP-002"),
    badge(nested.id, "C4V-CAP-003"),
  ];
  const graph: ViewGraph = {
    type: "capabilityHeatmap",
    nodes: [
      capability("capability:produktion", "Produktion"),
      nested,
      capability("capability:produktion.steuerung.bde", "BDE", nested.id),
    ],
    edges: [],
    groups: [],
    badges,
    legend: [],
  };
  const own = badges.filter((candidate) => candidate.target === nested.id);
  const bucket = { label: { key: "views.heatmap.coverage.gap" } };

  test("the minimum width keeps the badge row's width after the name and bucket", () => {
    const room = capabilityBadgeRoom(own);
    expect(room).toBeGreaterThan(0);
    expect(capabilityBadgeRoom([])).toBe(0);
    const bare = capabilityMinWidth(nested.label, false, bucket, []);
    expect(capabilityMinWidth(nested.label, false, bucket, own)).toBe(bare + room);
    // name, gap-2, bucket text, px-3 on both sides and the 1.5px borders
    expect(bare).toBe(Math.ceil(textWidth(nested.label, 14) + 8 + bucketTextWidth(bucket) + 27));
  });

  test("without that room the badges covered the heading at the minimum width", () => {
    const box = {
      x: 0,
      y: 0,
      width: capabilityMinWidth(nested.label, false, bucket, []),
      height: 100,
    };
    const [, row] = compoundHeaderBoxes(nested, own, box);
    expect(overlaps(capabilityHeadingBox(graph, nested, box), row as ViewBox)).toBe(true);
  });

  test("laid out at its minimum width, no badge overlaps the heading", async () => {
    const laidOut = await layoutView(graph);
    const box = laidOut.nodes.find((node) => node.id === nested.id)?.layout;
    // the compound sits at its minimum width: its tile alone would leave it narrower
    expect(box?.width).toBe(capabilityMinWidth(nested.label, false, bucket, own));
    expect(expectBadgesClearOfTitles(laidOut)).toBe(1);
  });
});
