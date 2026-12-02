// `layoutView(graph, { labelText })` sizes generated labels (i18n keys) by their text in one
// language: heatmap tiles, edge labels, badges and summary cards are as wide as the canvas draws
// them in German or English. Without a resolver the layout keeps the nominal lengths,
// which cover every translation (test/i18n.test.ts).
import { getResources, type Locale, locales } from "@c4visual/i18n";
import type { ElementKey } from "@c4visual/model";
import {
  deriveView,
  type LabelText,
  layoutView,
  type TileText,
  tileText,
  type ViewBadge,
  type ViewEdge,
  type ViewGraph,
  type ViewLabel,
  type ViewNode,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  badgeTextWidth,
  bucketTextWidth,
  edgeLabelSize,
  edgeTextLines,
  emptyGroupSize,
  labelWidth,
  laneLabelBox,
  laneMinWidth,
  laneTextWidth,
  nodeSize,
  textWidth,
  tileLineWidth,
  tileMinWidth,
  titleBadgeRoom,
  titleLineWidth,
} from "../src/layout/sizes";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";
import { heatmap } from "./request";

function lookup(tree: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        typeof node === "object" && node !== null && Object.hasOwn(node, part)
          ? (node as Record<string, unknown>)[part]
          : undefined,
      tree,
    );
}

/**
 * A label's text in `locale` as i18next renders the `ui` namespace (apps/web passes i18next's
 * own): the key, its plural form by `count` (de and en: one, other), `{{param}}` interpolated.
 */
function labelTextIn(locale: Locale): LabelText {
  const ui = getResources(locale, "ui");
  return (label: ViewLabel) => {
    if ("text" in label) return label.text;
    const params = label.params ?? {};
    const { count } = params;
    const key = count === undefined ? label.key : `${label.key}_${count === 1 ? "one" : "other"}`;
    const template = lookup(ui, key);
    if (typeof template !== "string") throw new Error(`no ${locale} text for ${key}`);
    return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]));
  };
}

const de = labelTextIn("de");
const en = labelTextIn("en");
const byLocale = { de, en } as const;

const single: ViewLabel = { key: "views.heatmap.coverage.single" };
const interfaces = (count: number): ViewLabel => ({
  key: "views.landscape.edge.interfaces",
  params: { count },
});

function findings(count: number): ViewBadge {
  return {
    kind: "findings",
    id: `badge:element:erp:findings`,
    target: "element:erp",
    severity: "warning",
    codes: ["C4V-PR-003"],
    count,
    label: { key: "views.badge.findings", params: { count } },
  };
}

function collapsed(count: number): ViewBadge {
  return {
    kind: "collapsed",
    id: `badge:element:halle:collapsed`,
    target: "element:halle",
    elementKind: "asset",
    count,
    label: { key: "views.badge.collapsed.asset", params: { count } },
  };
}

function finding(code: string, count: number): ViewBadge {
  return {
    kind: "finding",
    id: `badge:element:erp.vertrieb:${code}`,
    target: "element:erp.vertrieb",
    code: code as never,
    severity: "warning",
    count,
    label: { key: "views.badge.finding", params: { code, count } },
  };
}

describe("sizes with the labels' texts", () => {
  test("the resolver gives the texts the canvas shows, in German and English", () => {
    expect(de(single)).toBe("ein System");
    expect(en(single)).toBe("one system");
    expect(de(interfaces(3))).toBe("3 Schnittstellen");
    expect(en(interfaces(1))).toBe("1 interface");
    expect(de(findings(2).label)).toBe("2 Befunde");
    expect(en(finding("C4V-MD-001", 2).label)).toBe("C4V-MD-001 (2×)");
  });

  test.each(locales)("a heatmap bucket is as wide as its %s text", (locale) => {
    const labelText = byLocale[locale];
    expect(bucketTextWidth({ label: single }, labelText)).toBe(textWidth(labelText(single), 12));
    // well below the nominal 17 letters: the tile "ein System" is about 40px narrower
    expect(bucketTextWidth({ label: single })).toBeGreaterThan(
      bucketTextWidth({ label: single }, labelText) + 35,
    );
    expect(bucketTextWidth({ label: single, count: 2 }, labelText)).toBeCloseTo(
      textWidth(`${labelText(single)} (2)`, 12),
      9,
    );
    // a short name: the bucket line (13px) sets the tile's narrowest width
    const bucketLine = { kind: "bucket", label: single } as const;
    expect(tileMinWidth("CRM", { second: bucketLine }, labelText)).toBe(
      Math.max(112, Math.ceil(textWidth(labelText(single), 13) + 27)),
    );
    expect(tileLineWidth(bucketLine, 13, labelText)).toBe(textWidth(labelText(single), 13));
    // "2 Systeme: PLM, CAD": the count's text and a space (semibold), the names (regular)
    const systems = {
      kind: "systems",
      label: { key: "views.heatmap.tile.systems", params: { count: 2 } },
      names: ["PLM", "CAD"],
    } as const;
    expect(tileLineWidth(systems, 13, labelText)).toBeCloseTo(
      textWidth(`${labelText(systems.label)} `, 13) + textWidth("PLM, CAD", 13, "regular"),
      9,
    );
    // names are measured as before
    expect(labelWidth({ text: "CRM" }, 12, 17, labelText)).toBe(textWidth("CRM", 12));
  });

  test.each(locales)("an edge's count label is as wide as its %s text", (locale) => {
    const labelText = byLocale[locale];
    for (const count of [1, 3, 12]) {
      const label = interfaces(count);
      const text = labelText(label);
      const lines = edgeTextLines(label, labelText);
      expect(lines.lines).toBe(1);
      expect(lines.width).toBeCloseTo(textWidth(text, 12), 9);
      expect(edgeLabelSize({ label, steps: [], badges: [] }, labelText)).toEqual({
        width: Math.ceil(textWidth(text, 12) + 8),
        height: 18,
      });
      expect(edgeTextLines(label, labelText).width).toBeLessThan(edgeTextLines(label).width);
    }
  });

  test.each(locales)("count badges are as wide as their %s text", (locale) => {
    const labelText = byLocale[locale];
    for (const badge of [findings(1), findings(12), collapsed(3)]) {
      const text = labelText(badge.label);
      expect(badgeTextWidth(badge, labelText), text).toBe(textWidth(text, 12));
      expect(badgeTextWidth(badge, labelText), text).toBeLessThanOrEqual(badgeTextWidth(badge));
    }
    // a finding badge shows its code in every language: the same width either way
    const code = finding("C4V-MD-001", 2);
    expect(badgeTextWidth(code, labelText)).toBe(badgeTextWidth(code));
    // the room a low card keeps beside its title follows the badges
    expect(titleBadgeRoom("module", [findings(3)], false, labelText)).toBeLessThan(
      titleBadgeRoom("module", [findings(3)], false),
    );
  });

  test.each(locales)("a lane's label row is as wide as its %s text", (locale) => {
    const labelText = byLocale[locale];
    const lane = { x: 100, y: 50, width: 600, height: 200 };
    const ot = { key: "views.landscape.group.level.ot" };
    // the uppercase text 16 px in from the left, 10 below the top, a 16 px line; the box keeps
    // 4 px before it and 8 px after it free
    expect(laneLabelBox({ label: ot }, [], lane, labelText)).toEqual({
      x: 112,
      y: 60,
      width: 4 + Math.ceil(laneTextWidth(labelText(ot))) + 8,
      height: 16,
    });
    // translated later, it takes its nominal length, which covers both texts
    expect(laneLabelBox({ label: ot }, [], lane).width).toBeGreaterThanOrEqual(
      laneLabelBox({ label: ot }, [], lane, labelText).width,
    );
    // a removed org unit's marker after its name, a changed one's chip, badges 8 px apart
    const name = { text: "Vertrieb" };
    const removed = laneLabelBox({ label: name, change: "removed" }, [], lane, labelText);
    const marker = labelText({ key: "canvas.change.removed" });
    expect(removed.width).toBe(4 + Math.ceil(laneTextWidth(`Vertrieb · ${marker}`)) + 8);
    const plain = laneLabelBox({ label: name }, [], lane, labelText).width;
    const changed = laneLabelBox({ label: name, change: "changed" }, [], lane, labelText);
    expect(changed.width).toBeGreaterThan(plain + 8);
    const badged = laneLabelBox({ label: name }, [findings(2)], lane, labelText);
    expect(badged.width).toBe(
      4 +
        Math.ceil(laneTextWidth("Vertrieb") + 8 + 30 + badgeTextWidth(findings(2), labelText)) +
        8,
    );
    expect(badged.height).toBe(20);
    // never wider than the row (the label truncates) and its margins, within the lane
    const narrow = { ...lane, width: 120 };
    expect(laneLabelBox({ label: ot }, [], narrow, labelText)).toMatchObject({
      x: 112,
      width: 100,
    });
  });

  test.each(locales)("a lane is as wide as its %s label row needs", (locale) => {
    const labelText = byLocale[locale];
    const ot = { key: "views.landscape.group.level.ot" };
    // the row's content between the 16 px insets on both sides
    expect(laneMinWidth({ label: ot }, [], labelText)).toBe(
      Math.ceil(laneTextWidth(labelText(ot))) + 32,
    );
    expect(laneMinWidth({ label: ot }, [])).toBeGreaterThanOrEqual(
      laneMinWidth({ label: ot }, [], labelText),
    );
    // with the change chip and badges, as the label row shows them
    const name = { text: "Vertrieb" };
    const lane = { x: 0, y: 0, width: 600, height: 200 };
    const badged = laneLabelBox({ label: name }, [findings(2)], lane, labelText);
    expect(laneMinWidth({ label: name }, [findings(2)], labelText)).toBe(badged.width - 12 + 32);
    // a lane with a severity or the focus also keeps room for its 1.5 px border on both sides
    const unbordered = laneMinWidth({ label: name }, [findings(2)], labelText);
    for (const bordered of [{ severity: "warning" }, { emphasis: "focus" }] as const) {
      expect(laneMinWidth({ label: name, ...bordered }, [findings(2)], labelText)).toBe(
        unbordered + 3,
      );
    }
    expect(laneMinWidth({ label: name, emphasis: "context" }, [findings(2)], labelText)).toBe(
      unbordered,
    );
    // a lane that wide shows the whole row: the box ends 8 px after it, 16 px before the edge
    const tight = {
      ...lane,
      width: laneMinWidth({ label: name, change: "changed" }, [], labelText),
    };
    expect(laneLabelBox({ label: name, change: "changed" }, [], tight, labelText).width).toBe(
      tight.width - 12 - 16 + 8,
    );
    // an empty group: at least 144 wide, 56 high, and as wide as a long name needs (no cap)
    expect(emptyGroupSize({ label: { text: "QS" } }, [], labelText)).toEqual({
      width: 144,
      height: 56,
    });
    const long = { text: "Fertigungsnetz Werk A und Logistikzentrum Süd" };
    const empty = emptyGroupSize({ label: long }, [], labelText);
    expect(empty.width).toBe(laneMinWidth({ label: long }, [], labelText));
    expect(empty.width).toBeGreaterThan(280);
  });

  test.each(locales)("a summary card's title is as wide as its %s text", (locale) => {
    const labelText = byLocale[locale];
    const label = { key: "views.landscape.summary.leadingData", params: { count: 5 } };
    const summary = { kind: "leadingData", label, elements: [] } as const;
    expect(titleLineWidth({ label: "", summary }, labelText)).toBe(textWidth(labelText(label), 14));
  });
});

function derive(colorBy: "coverage" | "local"): ViewGraph {
  return deriveView(exampleModel(), heatmap({ colorBy }), exampleDiagnostics(), {
    stepSequences: exampleStepSequences(),
  });
}

function widths(graph: ViewGraph): Map<string, number> {
  return new Map(graph.nodes.map((node) => [node.id, node.layout?.width ?? 0]));
}

describe("layoutView with labelText", () => {
  test("heatmap tiles are at least as wide as their text needs in each language, deterministically", async () => {
    const graph = derive("coverage");
    const [inGerman, inEnglish, again] = await Promise.all([
      layoutView(graph, { labelText: de }),
      layoutView(graph, { labelText: en }),
      layoutView(graph, { labelText: de }),
    ]);
    // the same language, the same layout
    expect(again).toEqual(inGerman);

    const texts = new Map<string, TileText>();
    const parents = new Set(graph.nodes.map((node) => node.parent));
    for (const bucket of graph.heatmap?.buckets ?? []) {
      for (const capability of bucket.capabilities) {
        const node = graph.nodes.find((candidate) => candidate.id === capability);
        if (node === undefined || parents.has(node.id)) continue;
        texts.set(node.id, tileText(node, "coverage", bucket, graph.heatmap?.refs));
      }
    }
    const tiles = graph.nodes.filter((node) => texts.has(node.id));
    expect(tiles.length).toBeGreaterThan(10);
    for (const [labelText, laidOut] of [
      [de, inGerman],
      [en, inEnglish],
    ] as const) {
      const box = widths(laidOut);
      for (const tile of tiles) {
        // the name in at most two lines, the bucket line and a line's label in this language
        const text = texts.get(tile.id) as TileText;
        expect(box.get(tile.id), tile.id).toBeGreaterThanOrEqual(
          tileMinWidth(tile.label, text, labelText),
        );
      }
    }
  });

  function card(id: string, kind: ViewNode["kind"]): ViewNode {
    return {
      id,
      element: id as ElementKey,
      kind,
      label: id.replace("element:", "").toUpperCase(),
      status: [],
      details: {},
    };
  }

  const link: ViewEdge = {
    id: "edge:uses:element:crm|element:erp",
    kind: "uses",
    source: "element:crm",
    target: "element:erp",
    elements: [],
    bidirectional: false,
    status: [],
    details: {},
    label: interfaces(3),
  };

  /** Two systems, three interfaces between them, a module with findings. */
  const small: ViewGraph = {
    type: "landscape",
    nodes: [
      card("element:crm", "system"),
      card("element:erp", "system"),
      card("element:mod", "module"),
    ],
    edges: [link],
    groups: [],
    badges: [{ ...findings(2), id: "badge:element:mod:findings", target: "element:mod" }],
    legend: [],
  };

  /** A lane with one narrow module whose label is wider than it, and a lane without members. */
  const lanes: ViewGraph = {
    type: "landscape",
    nodes: [{ ...card("element:mod", "module"), parent: "group:level:ot" }],
    edges: [],
    groups: [
      { id: "group:level:ot", kind: "level", label: { key: "views.landscape.group.level.ot" } },
      {
        id: "group:element:qs",
        kind: "department",
        label: { text: "Qualitätssicherung Werk B" },
      },
    ],
    badges: [{ ...findings(2), id: "badge:group:level:ot:findings", target: "group:level:ot" }],
    legend: [],
  };

  test.each(locales)("lanes are as wide as their %s label row", async (locale) => {
    const labelText = byLocale[locale];
    const laidOut = await layoutView(lanes, { labelText });
    for (const group of laidOut.groups) {
      const own = laidOut.badges.filter((badge) => badge.target === group.id);
      expect(group.layout?.width, group.id).toBeGreaterThanOrEqual(
        laneMinWidth(group, own, labelText),
      );
    }
    const module = laidOut.nodes[0]?.layout?.width ?? 0;
    expect(laidOut.groups[0]?.layout?.width).toBeGreaterThan(module + 2 * 20);
  });

  test.each(locales)("edge labels and badges get the room of their %s text", async (locale) => {
    const labelText = byLocale[locale];
    const [nominal, translated] = await Promise.all([
      layoutView(small),
      layoutView(small, { labelText }),
    ]);
    const labelBox = (graph: ViewGraph) => graph.edges[0]?.layout?.label;
    expect(labelBox(translated)).toMatchObject(
      edgeLabelSize({ label: interfaces(3), steps: [], badges: [] }, labelText),
    );
    expect(labelBox(translated)?.width).toBeLessThan(labelBox(nominal)?.width ?? 0);
    const module = (graph: ViewGraph) => graph.nodes.find((node) => node.id === "element:mod");
    const own = small.badges;
    const expected = nodeSize(card("element:mod", "module"), own, labelText);
    expect(module(translated)?.layout).toMatchObject(expected);
    expect(expected.width).toBeLessThan(nodeSize(card("element:mod", "module"), own).width);
    expect(module(nominal)?.layout?.width).toBe(nodeSize(card("element:mod", "module"), own).width);
  });
});
