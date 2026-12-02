// „Standard“'s default colours (ADR-0039 update 2026-11-30): every
// built-in value of a well-known property with a closed value set has a palette colour, an alias
// takes its value's colour, and the capability map's property colourings draw them (and a
// profile's) on tiles and legend as the landscape does. "gemischt", "nicht angegeben", a value
// outside the set and a tile with a finding keep their looks.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ColourProfileProvider,
  PALETTE_COLOURS,
  useValueColours,
  ViewCanvas,
} from "@c4visual/diagram-ui";
import { type CapabilityKey, WELL_KNOWN_PROPERTIES } from "@c4visual/model";
import type { ViewGraph, ViewHeatmapBucket, ViewNode } from "@c4visual/views";
import { STANDARD_PROPERTY_COLOURS, standardColours } from "@c4visual/views/export";
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { createI18n, renderWithI18n, translator } from "./i18n";

const i18n = createI18n("de");
const t = translator(i18n);

/** What `useValueColours` returned last. */
let seen: Readonly<Record<string, string>> | undefined;
function Probe(props: { readonly property: string }) {
  seen = useValueColours(props.property);
  return null;
}

describe("the default colours", () => {
  test("every built-in value of every closed value set has a palette colour, an alias its value's", () => {
    const closed = WELL_KNOWN_PROPERTIES.filter((property) => property.type === "value");
    expect(Object.keys(STANDARD_PROPERTY_COLOURS).sort()).toEqual(
      closed.map((property) => property.key).sort(),
    );
    for (const property of closed) {
      const colours = standardColours(property.key);
      const values: readonly string[] = "values" in property ? property.values : [];
      for (const value of values) {
        expect(PALETTE_COLOURS, `${property.key}.${value}`).toContain(colours[value]);
      }
      // Within a property each value has its own colour, so the legend tells them apart.
      expect(new Set(values.map((value) => colours[value])).size, property.key).toBe(values.length);
      const aliases: Readonly<Record<string, string>> =
        "aliases" in property ? property.aliases : {};
      for (const [alias, value] of Object.entries(aliases)) {
        expect(colours[alias], alias).toBe(colours[value]);
      }
    }
    // The approved mapping: "from green to red".
    expect(standardColours("lifecycle")).toEqual({
      planned: "blue",
      active: "green",
      phase_out: "amber",
      end_of_life: "grey",
    });
    expect(standardColours("criticality")).toMatchObject({
      low: "green",
      medium: "amber",
      high: "orange",
      critical: "red",
      hoch: "orange",
    });
    expect(standardColours("hosting").saas).toBe("teal");
    expect(standardColours("disposition").retire).toBe("red");
    // Dates, numbers, text, own keys, and the system colourings without their systems: none.
    for (const key of ["lifecycle_until", "cost_per_year", "it_owner", "risiko", "leadingSystem"]) {
      expect(standardColours(key), key).toEqual({});
    }
  });

  test("each default's tint, border and text pass the palette's contrast in both themes", () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../src/theme/tokens.css"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    const tokensOf = (selector: string) => {
      const start = css.indexOf(`\n${selector} {\n`);
      const block = css.slice(start, css.indexOf("\n}\n", start));
      return new Map(
        [...block.matchAll(/^\s*--c4v-([a-z0-9-]+):\s*([^;]+);/gm)].map(([, name, value]) => [
          name ?? "",
          (value ?? "").trim(),
        ]),
      );
    };
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [x, y] = [luminance(a), luminance(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const used = new Set(
      Object.values(STANDARD_PROPERTY_COLOURS).flatMap((values) => Object.values(values)),
    );
    for (const [theme, selector] of [
      ["light", ":root"],
      ["dark", ".dark"],
    ] as const) {
      const tokens = tokensOf(selector);
      const token = (name: string) => tokens.get(name) as string;
      for (const colour of used) {
        const tint = token(`palette-${colour}-tint`);
        const where = `${theme} ${colour}`;
        expect(contrast(token(`palette-${colour}-text`), tint), where).toBeGreaterThanOrEqual(4.5);
        // The tile's name (`text`) and systems line (`text-muted`) on the tint.
        for (const text of ["text", "text-muted"]) {
          expect(contrast(token(text), tint), `${where} ${text}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(token(`palette-${colour}-border`), tint), where).toBeGreaterThanOrEqual(3);
        expect(
          contrast(token(`palette-${colour}-border`), token("surface")),
          where,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test("a profile overrides the defaults value by value; a name outside the palette does not", () => {
    render(<Probe property="lifecycle" />);
    expect(seen).toEqual(STANDARD_PROPERTY_COLOURS.lifecycle);
    render(
      <ColourProfileProvider colours={{ lifecycle: { active: "teal", planned: "#00ff00" } }}>
        <Probe property="lifecycle" />
      </ColourProfileProvider>,
    );
    expect(seen).toEqual({ ...STANDARD_PROPERTY_COLOURS.lifecycle, active: "teal" });
    render(<Probe property="risiko" />);
    expect(seen).toBeUndefined();
  });
});

const key = (name: string) => `capability:${name}` as CapabilityKey;

function tileNode(name: string, x: number, severity?: "warning"): ViewNode {
  return {
    id: key(name),
    element: key(name),
    kind: "capability",
    label: name,
    status: [],
    ...(severity === undefined ? {} : { severity }),
    details: { coverage: "single" },
    layout: { x, y: 0, width: 180, height: 72 },
  } as ViewNode;
}

function bucket(
  value: string | undefined,
  names: string[],
  extra: Partial<ViewHeatmapBucket> = {},
): ViewHeatmapBucket {
  return {
    ...(value === undefined ? {} : { value }),
    label:
      value === undefined
        ? { key: extra.mixed ? "views.heatmap.property.mixed" : "views.heatmap.property.unset" }
        : { text: value },
    capabilities: names.map(key),
    ...extra,
  };
}

/**
 * The supporting systems' `criticality` with the demo's own scale „niedrig, mittel, hoch“: the
 * scale's words alias the built-in values, „sehr hoch“ is a value outside the set.
 */
function criticalityMap(): ViewGraph {
  const names = ["a", "b", "c", "d", "e", "f"];
  return {
    type: "capabilityHeatmap",
    nodes: names.map((name, index) =>
      tileNode(name, index * 200, name === "f" ? "warning" : undefined),
    ),
    edges: [],
    groups: [],
    badges: [],
    legend: [],
    heatmap: {
      colorBy: "systemProperty",
      property: "criticality",
      scale: ["niedrig", "mittel", "hoch", "sehr hoch"],
      buckets: [
        bucket("niedrig", ["a"], { grade: 1 }),
        bucket("hoch", ["b", "f"], { grade: 2 }),
        bucket("sehr hoch", ["c"], { grade: 3 }),
        bucket(undefined, ["d"], { mixed: true }),
        bucket(undefined, ["e"]),
      ],
      refs: {},
    },
    layout: { width: 1200, height: 80 },
  };
}

function tile(name: string): HTMLElement {
  const node = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (element) => element.dataset.id === key(name),
  );
  const element = node?.querySelector<HTMLElement>("[data-kind='capability']");
  if (!element) throw new Error(`no tile ${name}`);
  return element;
}

function legendSample(entry: string): HTMLElement | null {
  return screen
    .getByRole("region", { name: t("canvas.legend.title") })
    .querySelector<HTMLElement>(`[data-legend='${entry}'] > span`);
}

describe("the capability map's property colourings", () => {
  test("tiles and legend take Standard's colours; the rest keeps its look", () => {
    renderWithI18n(<ViewCanvas graph={criticalityMap()} legend />, i18n);
    // An alias of the built-in value takes its colour, also over the grade of the own scale.
    expect(tile("a").dataset.palette).toBe("green");
    expect(tile("a").className).toContain("bg-palette-green-tint");
    expect(tile("a").className).toContain("border-palette-green-border");
    expect(tile("b").dataset.palette).toBe("orange");
    expect(tile("b").querySelector("[data-bucket-text]")?.className).toContain(
      "text-palette-orange-text",
    );
    // A value outside the set keeps its graded tint, "gemischt" the plain card, "nicht
    // angegeben" the neutral grey.
    expect(tile("c").dataset.palette).toBeUndefined();
    expect(tile("c").dataset.tile).toBe("grade3");
    expect(tile("d").dataset.palette).toBeUndefined();
    expect(tile("d").className).toContain("bg-surface");
    expect(tile("e").dataset.palette).toBeUndefined();
    expect(tile("e").className).toContain("bg-surface-subtle");
    // A tile with a warning keeps its finding look first.
    expect(tile("f").dataset.palette).toBeUndefined();
    expect(tile("f").className).not.toContain("bg-palette-orange-tint");
    // The legend's samples: the palette swatch, „gemischt“ and „nicht angegeben“ as before.
    expect(legendSample("systemProperty:niedrig")?.dataset.palette).toBe("green");
    expect(legendSample("systemProperty:hoch")?.className).toContain("bg-palette-orange-tint");
    expect(legendSample("systemProperty:sehr hoch")?.dataset.tile).toBe("grade3");
    expect(legendSample("systemProperty/mixed")?.dataset.tile).toBe("plain");
    expect(legendSample("systemProperty")?.dataset.tile).toBe("unset");
  });

  test("a colour profile wins value by value", () => {
    renderWithI18n(
      <ColourProfileProvider colours={{ criticality: { hoch: "violet", "sehr hoch": "red" } }}>
        <ViewCanvas graph={criticalityMap()} legend />
      </ColourProfileProvider>,
      i18n,
    );
    expect(tile("a").dataset.palette).toBe("green");
    expect(tile("b").dataset.palette).toBe("violet");
    expect(tile("c").dataset.palette).toBe("red");
    expect(legendSample("systemProperty:hoch")?.dataset.palette).toBe("violet");
  });

  test("coverage and the share of shadow IT colour by no property", () => {
    const graph = criticalityMap();
    renderWithI18n(
      <ColourProfileProvider colours={{ criticality: { single: "red" } }}>
        <ViewCanvas
          graph={{
            ...graph,
            heatmap: {
              colorBy: "coverage",
              buckets: [bucket("single", ["a", "b", "c", "d", "e", "f"])],
              refs: {},
            },
          }}
          legend
        />
      </ColourProfileProvider>,
      i18n,
    );
    expect(document.querySelector("[data-palette]")).toBeNull();
  });
});
