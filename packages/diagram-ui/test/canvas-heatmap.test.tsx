// Capability heatmap: tiles and legend take their look and text from `graph.heatmap`'s buckets,
// for every `colorBy`. Node APIs read the stylesheets from disk (Vitest empties CSS imports).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  heatmapBuckets,
  heatmapTiles,
  TILE_LOOKS,
  type TileLook,
  tileLook,
  ViewCanvas,
} from "@c4visual/diagram-ui";
import type { CapabilityKey, LandscapeKey } from "@c4visual/model";
import {
  capabilityBadgeRoom,
  type HeatmapColorBy,
  type ViewBadge,
  type ViewElementRefs,
  type ViewGraph,
  type ViewHeatmapBucket,
  type ViewLabel,
  type ViewNode,
} from "@c4visual/views";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { TILE_SURFACE, TILE_TEXT, TILE_THIRD_TEXT } from "../src/canvas/heatmap";
import { createI18n, renderWithI18n, translator } from "./i18n";

const i18n = createI18n("de");
const t = translator(i18n);

type Spec = Omit<ViewNode, "element" | "kind" | "status" | "details" | "id"> & {
  readonly id: string;
  readonly details?: ViewNode["details"];
};

/** Supporting element keys (`details.supportedBy`). */
const supported = (...keys: string[]) =>
  keys as unknown as NonNullable<ViewNode["details"]["supportedBy"]>;

function capability(spec: Spec): ViewNode {
  return {
    status: [],
    kind: "capability",
    ...spec,
    element: spec.id as ViewNode["element"],
    details: spec.details ?? {},
  } as ViewNode;
}

/**
 * Two domain columns (Vertrieb, Produktion; Produktion with a nested capability that has children
 * itself) and a top-level tile without children, laid out as `layoutView` would.
 */
const NODES: readonly ViewNode[] = [
  capability({
    id: "capability:angebot",
    label: "Angebotserstellung",
    parent: "capability:vertrieb",
    details: {
      coverage: "single",
      supportedBy: supported("element:crm"),
      processes: ["process:o2c"] as unknown as NonNullable<ViewNode["details"]["processes"]>,
    },
    layout: { x: 12, y: 36, width: 196, height: 72 },
  }),
  capability({
    id: "capability:archiv",
    label: "Dokumentenarchivierung",
    details: { coverage: "single", supportedBy: supported("element:dms") },
    layout: { x: 500, y: 0, width: 200, height: 56 },
  }),
  capability({
    id: "capability:auftrag",
    label: "Auftragsabwicklung",
    parent: "capability:vertrieb",
    details: {
      coverage: "overlap",
      supportedBy: supported("element:erp.vertrieb", "element:kalkulation"),
    },
    layout: { x: 12, y: 104, width: 196, height: 56 },
  }),
  capability({
    id: "capability:feinplanung",
    label: "Feinplanung",
    parent: "capability:planung",
    details: { coverage: "single", supportedBy: supported("element:erp.pps") },
    layout: { x: 264, y: 140, width: 192, height: 56 },
  }),
  capability({
    id: "capability:planung",
    label: "Produktionsplanung",
    parent: "capability:produktion",
    details: { coverage: "single" },
    layout: { x: 252, y: 104, width: 216, height: 104 },
  }),
  capability({
    id: "capability:produktion",
    label: "Produktion",
    details: { coverage: "gap" },
    layout: { x: 240, y: 0, width: 240, height: 220 },
  }),
  capability({
    id: "capability:qualitaet",
    label: "Qualitätsprüfung",
    parent: "capability:produktion",
    severity: "info",
    details: { coverage: "gap" },
    layout: { x: 252, y: 36, width: 216, height: 56 },
  }),
  capability({
    id: "capability:vertrieb",
    label: "Vertrieb & Service",
    details: { coverage: "overlap" },
    layout: { x: 0, y: 0, width: 220, height: 172 },
  }),
];

const BADGES: readonly ViewBadge[] = [
  {
    id: "badge:capability:qualitaet:C4V-CAP-001",
    kind: "finding",
    target: "capability:qualitaet",
    label: { key: "views.badge.finding", params: { code: "C4V-CAP-001", count: 1 } },
    count: 1,
    code: "C4V-CAP-001",
    severity: "info",
  },
];

const key = (name: string) => `capability:${name}` as CapabilityKey;

/** `heatmap.refs`: the supporting elements and processes, a module with its system. */
const REFS: ViewElementRefs = {
  "element:crm": { kind: "system", name: "CRM" },
  "element:dms": { kind: "system", name: "DMS" },
  "element:erp": { kind: "system", name: "ERP" },
  "element:erp.pps": { kind: "module", name: "PPS", system: "element:erp" as LandscapeKey },
  "element:erp.vertrieb": {
    kind: "module",
    name: "Vertrieb",
    system: "element:erp" as LandscapeKey,
  },
  "element:kalkulation": { kind: "system", name: "Kalkulation.xlsx" },
  "process:o2c": { kind: "process", name: "Order-to-Cash" },
};

function bucket(value: string | undefined, label: ViewLabel, names: string[]): ViewHeatmapBucket {
  return {
    ...(value === undefined ? {} : { value }),
    label,
    capabilities: names.map(key).sort(),
  };
}

/** The buckets as `deriveView` emits them: only non-empty ones, in legend order. */
const BUCKETS: Readonly<Record<HeatmapColorBy, readonly ViewHeatmapBucket[]>> = {
  coverage: [
    bucket("gap", { key: "views.heatmap.coverage.gap" }, ["produktion", "qualitaet"]),
    bucket("single", { key: "views.heatmap.coverage.single" }, [
      "angebot",
      "archiv",
      "feinplanung",
      "planung",
    ]),
    bucket("overlap", { key: "views.heatmap.coverage.overlap" }, ["auftrag", "vertrieb"]),
  ],
  local: [
    bucket("none", { key: "views.heatmap.local.none" }, ["angebot", "feinplanung", "planung"]),
    bucket("some", { key: "views.heatmap.local.some" }, ["auftrag", "vertrieb"]),
    bucket("all", { key: "views.heatmap.local.all" }, ["archiv"]),
    bucket("unsupported", { key: "views.heatmap.local.unsupported" }, ["produktion", "qualitaet"]),
  ],
  property: [
    bucket("hoch", { text: "hoch" }, ["auftrag", "qualitaet"]),
    bucket("mittel", { text: "mittel" }, ["angebot"]),
    bucket(undefined, { key: "views.heatmap.property.unset" }, [
      "archiv",
      "feinplanung",
      "planung",
      "produktion",
      "vertrieb",
    ]),
  ],
  systemProperty: [
    bucket("active", { text: "active" }, ["angebot", "feinplanung", "planung"]),
    bucket("phase_out", { text: "phase_out" }, ["archiv"]),
    {
      ...bucket(undefined, { key: "views.heatmap.property.mixed" }, ["auftrag", "vertrieb"]),
      mixed: true,
    },
    bucket(undefined, { key: "views.heatmap.property.unset" }, ["produktion", "qualitaet"]),
  ],
};

/** The `data-legend` key of a bucket (diagram-ui `bucketKey`). */
function legendKey(colorBy: HeatmapColorBy, b: ViewHeatmapBucket): string {
  if (b.mixed === true) return `${colorBy}/mixed`;
  return b.value === undefined ? colorBy : `${colorBy}:${b.value}`;
}

function heatmapGraph(colorBy: HeatmapColorBy): ViewGraph {
  return {
    type: "capabilityHeatmap",
    nodes: [...NODES],
    edges: [],
    groups: [],
    badges: [...BADGES],
    legend: [
      { facet: "kind", value: "capability", label: { key: "views.legend.kind.capability" } },
      { facet: "severity", value: "info", label: { key: "views.legend.severity.info" } },
    ],
    heatmap: {
      colorBy,
      // Own keys, which „Standard“ has no default colours for: the tile looks alone.
      ...(colorBy === "property" ? { property: "risiko" } : {}),
      ...(colorBy === "systemProperty" ? { property: "betrieb" } : {}),
      buckets: BUCKETS[colorBy],
      refs: REFS,
    },
    layout: { width: 700, height: 220 },
  };
}

function renderHeatmap(colorBy: HeatmapColorBy, lng: "de" | "en" = "de") {
  return renderWithI18n(<ViewCanvas graph={heatmapGraph(colorBy)} />, createI18n(lng));
}

/**
 * An own key with a declared order (`propertyScale risiko "niedrig", "mittel", "hoch"`):
 * the scale's values graded lowest first, a value outside it, then "not set".
 */
const GRADED: readonly ViewHeatmapBucket[] = [
  { ...bucket("niedrig", { text: "niedrig" }, ["archiv"]), grade: 1 },
  { ...bucket("mittel", { text: "mittel" }, ["angebot"]), grade: 2 },
  { ...bucket("hoch", { text: "hoch" }, ["auftrag", "qualitaet"]), grade: 3 },
  bucket("kritisch", { text: "kritisch" }, ["feinplanung"]),
  bucket(undefined, { key: "views.heatmap.property.unset" }, ["planung", "produktion", "vertrieb"]),
];

function gradedGraph(): ViewGraph {
  const graph = heatmapGraph("property");
  return {
    ...graph,
    heatmap: {
      colorBy: "property",
      property: "risiko",
      scale: ["niedrig", "mittel", "hoch"],
      buckets: GRADED,
      refs: REFS,
    },
  };
}

function flowNode(id: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no node ${id}`);
  return element;
}

/** The rendered capability (tile or column) of a node. */
function tile(name: string): HTMLElement {
  const element = flowNode(key(name)).querySelector<HTMLElement>("[data-kind='capability']");
  if (!element) throw new Error(`no capability ${name}`);
  return element;
}

function bucketText(name: string): string | null | undefined {
  return tile(name).querySelector("[data-bucket-text]")?.textContent;
}

/** A tile's line under its name that lists `kind`: systems or processes. */
function tileLine(name: string, kind: "systems" | "processes"): HTMLElement | null {
  return tile(name).querySelector<HTMLElement>(`[data-tile-line='${kind}']`);
}

/** What a tile by coverage shows on its second line: the gap, "n Systeme:" or the name. */
function coverageText(b: ViewHeatmapBucket, capability: string): string {
  if (b.value === "gap") return t("views.heatmap.tile.gap");
  if (b.value === "overlap") return t("views.heatmap.tile.systems", { count: 2 });
  const first = NODES.find((node) => node.id === capability)?.details.supportedBy?.[0];
  const ref = first === undefined ? undefined : REFS[first];
  if (ref === undefined) return "";
  const system = ref.system === undefined ? undefined : REFS[ref.system];
  return system === undefined ? ref.name : `${system.name} · ${ref.name}`;
}

function legend(): HTMLElement {
  return screen.getByRole("region", { name: t("canvas.legend.title") });
}

/** The look's classes are all on the element (no class merging: exactly these surface classes). */
function expectLook(element: Element | null | undefined, look: TileLook): void {
  expect(element?.getAttribute("data-tile")).toBe(look);
  const classes = element?.className.split(/\s+/) ?? [];
  for (const name of TILE_SURFACE[look].split(" ")) expect(classes, look).toContain(name);
}

/** The tiles (not the domain columns) of the fixture. */
const TILES = ["angebot", "archiv", "auftrag", "feinplanung", "planung", "qualitaet"];

describe("tile looks", () => {
  test("each bucket of each colorBy has a look; unknown values are plain cards", () => {
    expect(tileLook("coverage", "gap")).toBe("gap");
    expect(tileLook("coverage", "single")).toBe("plain");
    expect(tileLook("coverage", "overlap")).toBe("strong");
    expect(tileLook("local", "none")).toBe("plain");
    expect(tileLook("local", "some")).toBe("localSome");
    expect(tileLook("local", "all")).toBe("localAll");
    expect(tileLook("local", "unsupported")).toBe("gap");
    expect(tileLook("property", "hoch")).toBe("plain");
    expect(tileLook("property", "gap")).toBe("plain");
    expect(tileLook("property", undefined)).toBe("unset");
    expect(tileLook("systemProperty", "active")).toBe("plain");
    expect(tileLook("systemProperty", undefined, true)).toBe("plain");
    expect(tileLook("systemProperty", undefined)).toBe("unset");
    expect(tileLook("coverage", "toString")).toBe("plain");
    expect(tileLook("local", undefined)).toBe("plain");
    // A value of a declared order gets the look of its step, in both property modes.
    expect(tileLook("property", "niedrig", false, 1)).toBe("grade1");
    expect(tileLook("property", "mittel", false, 2)).toBe("grade2");
    expect(tileLook("systemProperty", "hoch", false, 3)).toBe("grade3");
    expect(tileLook("coverage", "gap", false, 3)).toBe("gap");
    expect(Object.keys(TILE_SURFACE).sort()).toEqual([...TILE_LOOKS].sort());
    expect(Object.keys(TILE_TEXT).sort()).toEqual([...TILE_LOOKS].sort());
  });

  test("every tile is in its bucket; without heatmap data the coverage decides", () => {
    const tiles = heatmapTiles(heatmapGraph("local"));
    expect(tiles.get(key("auftrag"))).toEqual({
      colorBy: "local",
      value: "some",
      label: { key: "views.heatmap.local.some" },
      look: "localSome",
    });
    expect([...tiles.keys()].sort()).toEqual(NODES.map((node) => node.id).sort());
    const unset = heatmapTiles(heatmapGraph("property")).get(key("archiv"));
    expect(unset).toEqual({
      colorBy: "property",
      label: { key: "views.heatmap.property.unset" },
      look: "unset",
    });
    expect(heatmapTiles(heatmapGraph("systemProperty")).get(key("auftrag"))).toEqual({
      colorBy: "systemProperty",
      mixed: true,
      label: { key: "views.heatmap.property.mixed" },
      look: "plain",
    });
    const { heatmap: _, ...plain } = heatmapGraph("coverage");
    expect(heatmapTiles(plain).get(key("qualitaet"))).toEqual({
      colorBy: "coverage",
      value: "gap",
      label: { key: "views.heatmap.coverage.gap" },
      look: "gap",
    });
    expect(heatmapBuckets(undefined)).toEqual([]);
  });

  test("looks that tell coverage or local buckets apart differ in more than colour", () => {
    // Border width and style, the hatch pattern and the font weight: cues without colour.
    const cues = (look: TileLook) =>
      `${TILE_SURFACE[look]} ${TILE_TEXT[look]}`
        .split(" ")
        .filter((name) =>
          /^(border|border-\[[\d.]+px\]|border-(solid|dashed)|c4v-hatch-.+|font-.+)$/.test(name),
        )
        .sort()
        .join(" ");
    for (const colorBy of ["coverage", "local"] as const) {
      const looks = BUCKETS[colorBy].map((b) => tileLook(colorBy, b.value));
      expect(new Set(looks.map(cues)).size, colorBy).toBe(looks.length);
    }
  });
});

describe("capability tiles", () => {
  test("coloured by coverage: the look, then the supporting systems and processes", () => {
    renderHeatmap("coverage");
    // The gap: "Lücke: kein System", semibold in `info-text` (design `Capabilities`).
    expectLook(tile("qualitaet"), "gap");
    expect(bucketText("qualitaet")).toBe(t("views.heatmap.tile.gap"));
    expect(t("views.heatmap.tile.gap")).toBe("Lücke: kein System");
    expect(tile("qualitaet").getAttribute("data-bucket")).toBe("gap");
    expect(tile("qualitaet").querySelector("[data-bucket-text]")?.className).toContain(
      "text-info-text",
    );
    expect(tileLine("qualitaet", "processes")).toBeNull();
    // One system: its name, 13px in `text-3`; then "Prozess: Order-to-Cash", 12px muted.
    expectLook(tile("angebot"), "plain");
    expect(bucketText("angebot")).toBeUndefined();
    const systems = tileLine("angebot", "systems");
    expect(systems?.textContent).toBe("CRM");
    expect(systems?.className).toContain("text-[13px]");
    expect(systems?.className).toContain("text-text-3");
    const processes = tileLine("angebot", "processes");
    expect(processes?.textContent).toBe("Prozess: Order-to-Cash");
    expect(processes?.className).toContain("text-xs");
    expect(processes?.className).toContain("text-text-muted");
    expect(processes?.title).toBe("Prozess: Order-to-Cash");
    // Every line keeps its line height in the layout's tight box (no clipped descenders); the
    // name wraps to at most two lines, the lines under it end in an ellipsis where
    // the box is too narrow (no overflow).
    const name = tile("angebot").querySelector("[data-tile-name]");
    expect(name?.className).toContain("line-clamp-2");
    expect(name?.className).not.toContain("truncate");
    expect(name?.getAttribute("title")).toBe(name?.textContent);
    for (const line of tile("angebot").querySelectorAll(":scope > span")) {
      expect(line.className).toContain("shrink-0");
      if (line !== name) expect(line.className).toContain("truncate");
    }
    // Several systems: "2 Systeme:" semibold in `text`, then the names; a module after its system.
    expectLook(tile("auftrag"), "strong");
    const several = tileLine("auftrag", "systems");
    expect(several?.textContent).toBe("2 Systeme: ERP · Vertrieb, Kalkulation.xlsx");
    expect(several?.title).toBe("2 Systeme: ERP · Vertrieb, Kalkulation.xlsx");
    const count = several?.querySelector("span");
    expect(count?.textContent).toBe("2 Systeme: ");
    expect(count?.className).toContain("font-semibold");
    expect(count?.className).toContain("text-text");
    expect(tileLine("auftrag", "processes")).toBeNull();
    // A nested capability with children keeps its bucket beside the name.
    expect(bucketText("planung")).toBe(t("views.heatmap.coverage.single"));
    expect(tileLine("planung", "systems")).toBeNull();
  });

  test("the systems and processes are in the tile's accessible name, display names only", () => {
    renderHeatmap("coverage");
    const label = flowNode(key("angebot")).getAttribute("aria-label") ?? "";
    expect(label).toContain(t("views.heatmap.coverage.single"));
    expect(label).toContain("CRM");
    expect(label).toContain("Prozess: Order-to-Cash");
    expect(flowNode(key("auftrag")).getAttribute("aria-label")).toContain(
      "2 Systeme: ERP · Vertrieb, Kalkulation.xlsx",
    );
    // No element keys on any tile.
    for (const name of TILES) {
      expect(tile(name).textContent, name).not.toMatch(/element:|process:/);
    }
  });

  test("without heatmap data (no refs) a tile shows its bucket's label, the gap its gap line", () => {
    const { heatmap: _, ...plain } = heatmapGraph("coverage");
    renderWithI18n(<ViewCanvas graph={plain} />, i18n);
    expect(bucketText("angebot")).toBe(t("views.heatmap.coverage.single"));
    expect(bucketText("auftrag")).toBe(t("views.heatmap.coverage.overlap"));
    expect(bucketText("qualitaet")).toBe(t("views.heatmap.tile.gap"));
    expect(tileLine("angebot", "systems")).toBeNull();
  });

  test("English: '2 systems:' and 'Process:'", () => {
    const en = translator(createI18n("en"));
    renderHeatmap("coverage", "en");
    expect(tileLine("auftrag", "systems")?.textContent).toBe(
      "2 systems: ERP · Vertrieb, Kalkulation.xlsx",
    );
    expect(tileLine("angebot", "processes")?.textContent).toBe("Process: Order-to-Cash");
    expect(bucketText("qualitaet")).toBe(en("views.heatmap.tile.gap"));
    expect(en("views.heatmap.tile.gap")).toBe("Gap: no system");
  });

  test("coloured by local share: none, some, all and unsupported", () => {
    renderHeatmap("local");
    const expected: Record<string, [TileLook, string]> = {
      angebot: ["plain", "none"],
      auftrag: ["localSome", "some"],
      archiv: ["localAll", "all"],
      qualitaet: ["gap", "unsupported"],
    };
    for (const [name, [look, share]] of Object.entries(expected)) {
      expectLook(tile(name), look);
      expect(tile(name).getAttribute("data-color-by")).toBe("local");
      expect(tile(name).getAttribute("data-bucket")).toBe(share);
      expect(bucketText(name), name).toBe(t(`views.heatmap.local.${share}`));
    }
    expect(tile("archiv").className).toContain("bg-local-bg");
    expect(tile("auftrag").className).not.toContain("bg-local-bg");
    expect(tile("auftrag").querySelector("[data-bucket-text]")?.className).toContain(
      "text-warning-text",
    );
    // No coverage text in another mode, also not the count of several systems.
    expect(tile("auftrag").textContent).not.toContain(t("views.heatmap.coverage.overlap"));
    expect(tile("auftrag").textContent).not.toContain(
      t("views.heatmap.tile.systems", { count: 2 }),
    );
    // The supporting systems on the third line, 12px muted (design `CapabilitiesLocal`); no
    // process line in this mode.
    const systems = tileLine("auftrag", "systems");
    expect(systems?.textContent).toBe("ERP · Vertrieb, Kalkulation.xlsx");
    expect(systems?.className).toContain("text-xs");
    expect(systems?.className).toContain("text-text-muted");
    expect(tileLine("archiv", "systems")?.textContent).toBe("DMS");
    expect(tileLine("angebot", "processes")).toBeNull();
    expect(tileLine("qualitaet", "systems")).toBeNull();
    // The bucket line is 13px, as on the design.
    expect(tile("auftrag").querySelector("[data-bucket-text]")?.className).toContain("text-[13px]");
  });

  test("coloured by a property: the value as text, 'not set' muted", () => {
    renderHeatmap("property");
    expectLook(tile("auftrag"), "plain");
    expect(bucketText("auftrag")).toBe("hoch");
    expect(bucketText("angebot")).toBe("mittel");
    expect(tile("angebot").getAttribute("data-bucket")).toBe("mittel");
    expectLook(tile("archiv"), "unset");
    expect(bucketText("archiv")).toBe(t("views.heatmap.property.unset"));
    expect(tile("archiv").hasAttribute("data-bucket")).toBe(false);
    expect(tile("archiv").querySelector("[data-bucket-text]")?.className).toContain(
      "text-text-muted",
    );
  });

  test("graded by a declared order: each step's look, the value as text, others plain", () => {
    renderWithI18n(<ViewCanvas graph={gradedGraph()} />, i18n);
    const expected: Record<string, [TileLook, string]> = {
      archiv: ["grade1", "niedrig"],
      angebot: ["grade2", "mittel"],
      auftrag: ["grade3", "hoch"],
      qualitaet: ["grade3", "hoch"],
      feinplanung: ["plain", "kritisch"],
      planung: ["unset", t("views.heatmap.property.unset")],
    };
    for (const [name, [look, text]] of Object.entries(expected)) {
      expectLook(tile(name), look);
      expect(bucketText(name), name).toBe(text);
    }
    expect(tile("auftrag").className).toContain("bg-info-card-border");
    expect(tile("auftrag").querySelector("[data-bucket-text]")?.className).toContain(
      "font-semibold",
    );
    expect(tile("archiv").querySelector("[data-bucket-text]")?.className).toContain(
      "text-info-text",
    );
    // The systems line keeps 4.5:1 on the strongest step: `text-3`, elsewhere `text-muted`.
    expect(tileLine("auftrag", "systems")?.className).toContain("text-text-3");
    expect(tileLine("archiv", "systems")?.className).toContain("text-text-muted");
    expect(Object.keys(TILE_THIRD_TEXT).sort()).toEqual([...TILE_LOOKS].sort());
    expect(heatmapTiles(gradedGraph()).get(key("angebot"))).toEqual({
      colorBy: "property",
      value: "mittel",
      grade: 2,
      label: { text: "mittel" },
      look: "grade2",
    });
    // The legend lists the steps lowest first, each with its tile's look as sample.
    expect(
      within(legend())
        .getAllByRole("listitem")
        .slice(2)
        .map((item) => item.textContent),
    ).toEqual(["niedrig", "mittel", "hoch", "kritisch", t("views.heatmap.property.unset")]);
    for (const b of GRADED) {
      const sample = legend().querySelector(
        `[data-legend='${legendKey("property", b)}']`,
      )?.firstElementChild;
      expectLook(sample, tileLook("property", b.value, b.mixed, b.grade));
    }
  });

  test("the steps get stronger from the lowest to the highest: fill, then border and weight", () => {
    const fill = (look: TileLook) => TILE_SURFACE[look].split(" ").find((c) => c.startsWith("bg-"));
    expect(["grade1", "grade2", "grade3"].map((look) => fill(look as TileLook))).toEqual([
      "bg-info-card",
      "bg-info-bg",
      "bg-info-card-border",
    ]);
    expect(TILE_SURFACE.grade3).toContain("border-[1.5px]");
    expect(TILE_SURFACE.grade3).toContain("border-info-line");
    expect(TILE_TEXT.grade3).toContain("font-semibold");
  });

  test("coloured by the systems' property: the common value, 'mixed' as text, 'not set' muted", () => {
    renderHeatmap("systemProperty");
    expectLook(tile("angebot"), "plain");
    expect(bucketText("angebot")).toBe("active");
    expect(tile("angebot").getAttribute("data-color-by")).toBe("systemProperty");
    expect(tile("angebot").getAttribute("data-bucket")).toBe("active");
    expectLook(tile("auftrag"), "plain");
    expect(bucketText("auftrag")).toBe(t("views.heatmap.property.mixed"));
    expect(tile("auftrag").hasAttribute("data-bucket")).toBe(false);
    expect(tile("auftrag").getAttribute("data-mixed")).toBe("true");
    expectLook(tile("qualitaet"), "unset");
    expect(bucketText("qualitaet")).toBe(t("views.heatmap.property.unset"));
    expect(tile("qualitaet").hasAttribute("data-mixed")).toBe(false);
  });

  test.each(["coverage", "local", "property", "systemProperty"] as const)(
    "by %s every tile shows its bucket's label (never colour alone)",
    (colorBy) => {
      renderHeatmap(colorBy);
      const labels = BUCKETS[colorBy].map((b) =>
        "text" in b.label ? b.label.text : t(b.label.key),
      );
      expect(new Set(labels).size).toBe(labels.length);
      for (const b of BUCKETS[colorBy]) {
        const label = "text" in b.label ? b.label.text : t(b.label.key);
        for (const capability of b.capabilities) {
          const name = capability.slice("capability:".length);
          if (!TILES.includes(name)) continue;
          // By coverage a tile names its systems instead: one, "n Systeme:" or the gap;
          // a nested capability with children keeps its bucket beside the name.
          const byBucket = colorBy !== "coverage" || name === "planung";
          const shown = byBucket
            ? bucketText(name)
            : (tileLine(name, "systems")?.textContent ?? bucketText(name));
          const expected = byBucket ? label : coverageText(b, capability);
          expect(expected, name).not.toBe("");
          expect(shown?.startsWith(expected), name).toBe(true);
          expect(flowNode(capability).getAttribute("aria-label"), name).toContain(label);
        }
      }
    },
  );

  test("a warning finding replaces the bucket's border with its own; the text stays", () => {
    const graph = heatmapGraph("local");
    const nodes = graph.nodes.map((node) =>
      node.id === key("auftrag") ? { ...node, severity: "warning" as const } : node,
    );
    renderWithI18n(<ViewCanvas graph={{ ...graph, nodes }} />, i18n);
    expect(tile("auftrag").className).toContain("border-warning-line");
    expect(tile("auftrag").className).not.toContain("border-local-border");
    expect(bucketText("auftrag")).toBe(t("views.heatmap.local.some"));
    // Info findings (C4V-CAP-001) keep the bucket look and add their badge.
    expectLook(tile("qualitaet"), "gap");
    expect(tile("qualitaet").querySelector("[data-badge='finding']")).toBeTruthy();
  });

  test("top-level capabilities with children are domain columns with their name", () => {
    renderHeatmap("local");
    const column = tile("vertrieb");
    expect(column.getAttribute("data-tile")).toBe("column");
    expect(column.className).toContain("bg-lane-capability");
    expect(column.className).not.toContain("border-dashed");
    expect(column.textContent).toBe("Vertrieb & Service");
    // The bucket is still in the accessible name.
    expect(flowNode(key("vertrieb")).getAttribute("aria-label")).toContain(
      t("views.heatmap.local.some"),
    );
    // A nested capability with children is a tile: name and bucket on one line.
    expectLook(tile("planung"), "plain");
    expect(tile("planung").className).toContain("items-baseline");
    expect(bucketText("planung")).toBe(t("views.heatmap.local.none"));
    // A top-level capability without children is a tile.
    expectLook(tile("archiv"), "localAll");
  });

  test("a nested capability with children keeps its badges' width free after its heading", () => {
    const badge: ViewBadge = {
      id: "badge:capability:planung:C4V-CAP-002",
      kind: "finding",
      target: "capability:planung",
      label: { key: "views.badge.finding", params: { code: "C4V-CAP-002", count: 1 } },
      count: 1,
      code: "C4V-CAP-002",
      severity: "warning",
    };
    const graph = heatmapGraph("coverage");
    renderWithI18n(<ViewCanvas graph={{ ...graph, badges: [...graph.badges, badge] }} />, i18n);
    // as the canvas shows the badge in its language, after `px-3`
    const room = capabilityBadgeRoom([badge], (label) =>
      "text" in label ? label.text : t(label.key, label.params),
    );
    expect(room).toBeGreaterThan(0);
    expect(tile("planung").style.paddingRight).toBe(`${12 + room}px`);
    expect(tile("planung").querySelector("[data-badge='finding']")).toBeTruthy();
    // the heading truncates before the badges
    expect(tile("planung").querySelector("[data-bucket-text]")?.className).toContain("truncate");
    // a tile without children centres its lines below the badges' reach: no room
    expect(tile("qualitaet").style.paddingRight).toBe("");
  });

  test("a focused domain column gets the emphasis border", () => {
    const graph = heatmapGraph("coverage");
    const nodes = graph.nodes.map((node) =>
      node.id === key("produktion") ? { ...node, emphasis: "focus" as const } : node,
    );
    renderWithI18n(<ViewCanvas graph={{ ...graph, nodes }} />, i18n);
    expect(tile("produktion").className).toContain("border-emphasis");
    expect(tile("vertrieb").className).not.toContain("border-emphasis");
  });
});

describe("heatmap legend", () => {
  test.each(["coverage", "local", "property", "systemProperty"] as const)(
    "by %s: the graph's entries, then every bucket with its label and tile sample",
    (colorBy) => {
      renderHeatmap(colorBy);
      const items = within(legend()).getAllByRole("listitem");
      const labels = BUCKETS[colorBy].map((b) =>
        "text" in b.label ? b.label.text : t(b.label.key),
      );
      expect(items.map((item) => item.textContent)).toEqual([
        t("views.legend.kind.capability"),
        t("views.legend.severity.info"),
        ...labels,
      ]);
      for (const b of BUCKETS[colorBy]) {
        const name = legendKey(colorBy, b);
        const sample = legend().querySelector(`[data-legend='${name}']`)?.firstElementChild;
        expectLook(sample, tileLook(colorBy, b.value, b.mixed));
      }
    },
  );

  test("several systems: tile and sample have the design's 1.5px card-overlap-border", () => {
    expect(TILE_SURFACE.strong).toBe(
      "border-[1.5px] border-solid border-card-overlap-border bg-surface",
    );
    renderHeatmap("coverage");
    const sample = legend().querySelector("[data-legend='coverage:overlap']")?.firstElementChild;
    for (const element of [tile("auftrag"), sample]) {
      expectLook(element, "strong");
      expect(element?.className).toContain("border-card-overlap-border");
      expect(element?.className).not.toContain("border-text-muted");
    }
  });

  test("samples and tiles of a bucket share the look", () => {
    renderHeatmap("local");
    for (const name of ["angebot", "auftrag", "archiv", "qualitaet"]) {
      const share = tile(name).getAttribute("data-bucket");
      const sample = legend().querySelector(`[data-legend='local:${share}']`)?.firstElementChild;
      expect(sample?.getAttribute("data-tile"), name).toBe(tile(name).getAttribute("data-tile"));
    }
  });

  test("a heatmap without other legend entries still lists its buckets", () => {
    renderWithI18n(<ViewCanvas graph={{ ...heatmapGraph("property"), legend: [] }} />, i18n);
    expect(
      within(legend())
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["hoch", "mittel", t("views.heatmap.property.unset")]);
  });

  test("English labels when the language is English", () => {
    const en = translator(createI18n("en"));
    renderHeatmap("local", "en");
    const region = screen.getByRole("region", { name: en("canvas.legend.title") });
    expect(region.textContent).toContain(en("views.heatmap.local.some"));
    expect(bucketText("archiv")).toBe(en("views.heatmap.local.all"));
    expect(en("views.heatmap.local.all")).not.toBe(t("views.heatmap.local.all"));
  });
});

const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(join(here, path), "utf8");

/** Custom properties declared in the first `<selector> {…}` block of a stylesheet. */
function declared(css: string, selector: string): Set<string> {
  const start = css.indexOf(`${selector} {`);
  const block = start < 0 ? "" : css.slice(start, css.indexOf("}", start));
  return new Set([...block.matchAll(/--c4v-([\w-]+)\s*:/g)].map((m) => m[1] as string));
}

describe("light and dark", () => {
  // The tokens (packages/diagram-ui/CLAUDE.md: styles).
  const tokens = read("../src/theme/tokens.css");
  const light = declared(tokens, ":root");
  const dark = declared(tokens, ".dark");
  /** Tailwind colour → token (`@theme inline`: `--color-<name>: var(--c4v-<token>)`). */
  const colours = new Map(
    [...tokens.matchAll(/--color-([\w-]+):\s*var\(--c4v-([\w-]+)\)/g)].map((m) => [
      m[1] as string,
      m[2] as string,
    ]),
  );
  const themed = (token: string) => light.has(token) && dark.has(token);

  /** Colour utilities among the classes (sizes, widths and styles are not colours). */
  function colourTokens(classes: readonly string[]): string[] {
    return classes.flatMap((name) => {
      const match = /^(?:bg|text|border|ring|ring-offset)-(.+)$/.exec(name);
      const value = match?.[1];
      if (value === undefined || /^(\[.*\]|xs|sm|base|lg|\d+|solid|dashed)$/.test(value)) {
        return [];
      }
      return [value];
    });
  }

  test("tiles, columns and legend samples use tokens with a light and a dark value", () => {
    expect(light.size).toBeGreaterThan(20);
    expect(dark.size).toBeGreaterThan(20);
    const used = new Set<string>();
    const graphs = [
      ...(["coverage", "local", "property", "systemProperty"] as const).map(heatmapGraph),
      gradedGraph(),
    ];
    for (const graph of graphs) {
      const { unmount } = renderWithI18n(<ViewCanvas graph={graph} />, i18n);
      for (const element of document.querySelectorAll(
        "[data-kind='capability'], [data-kind='capability'] *, [data-tile]",
      )) {
        for (const name of colourTokens(element.getAttribute("class")?.split(/\s+/) ?? [])) {
          used.add(name);
        }
      }
      unmount();
    }
    expect(used).toContain("lane-capability");
    expect(used).toContain("local-border");
    expect(used).toContain("info-card-border");
    for (const name of used) {
      const token = colours.get(name);
      expect(token, `${name} is a token colour`).toBeDefined();
      expect(themed(token as string), `${name} has light and dark values`).toBe(true);
    }
  });

  test("the gap hatch is drawn with themed tokens only", () => {
    const css = read("../src/canvas/view-canvas.css");
    const start = css.indexOf(".c4v-hatch-info {");
    expect(start).toBeGreaterThanOrEqual(0);
    const rule = css.slice(start, css.indexOf("}", start));
    const vars = [...rule.matchAll(/var\(--c4v-([\w-]+)\)/g)].map((m) => m[1] as string);
    expect(vars.length).toBeGreaterThan(0);
    for (const token of vars) expect(themed(token), token).toBe(true);
    expect(rule.replace(/var\(--c4v-[\w-]+\)/g, "")).not.toMatch(/#|rgb|hsl/);
  });
});
