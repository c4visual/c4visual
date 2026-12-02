// The palette of „Einfärben nach“ (ADR-0039): ten colours, each a fill tint, a border and a text
// token per theme in src/theme/tokens.css, contrast-checked here for every pair the canvas draws:
// the palette text and every card text token on the tint at least 4.5:1, the border at least 3:1
// against the tint and the card surface (WCAG 2.2, 1.4.3 and 1.4.11). Then the canvas and the
// legend draw a profile's colour for the values it colours, Standard's default colour for
// the well-known values it leaves out and the Standard look for the rest.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ColourProfileProvider,
  facetColour,
  PALETTE_CLASSES,
  PALETTE_COLOURS,
  ViewCanvas,
  ViewLegend,
} from "@c4visual/diagram-ui";
import type { ViewGraph, ViewNode, ViewPropertyFacet } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { cardSurface } from "../src/canvas/nodes";
import { createI18n, renderWithI18n } from "./i18n";

// A path, not a URL: jsdom replaces the global URL class.
const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/theme/tokens.css"),
  "utf8",
).replace(/\r\n/g, "\n");

/** The `--c4v-*` declarations of the block that opens with `selector {`. */
function tokensOf(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {\n`);
  expect(start, selector).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf("\n}\n", start));
  return new Map(
    [...block.matchAll(/^\s*--c4v-([a-z0-9-]+):\s*([^;]+);/gm)].map(([, name, value]) => [
      name ?? "",
      (value ?? "").trim(),
    ]),
  );
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const THEMES = { light: tokensOf(":root"), dark: tokensOf(".dark") };
/** The texts a coloured card or lane draws on its tint: title, meta, id, lane label. */
const CARD_TEXTS = ["text", "text-2", "text-3", "text-muted"];

describe("palette tokens", () => {
  test.each(Object.keys(THEMES) as (keyof typeof THEMES)[])(
    "%s: every colour has a tint, border and text; the pairs pass their contrast",
    (theme) => {
      const tokens = THEMES[theme];
      const token = (name: string) => {
        const value = tokens.get(name);
        expect(value, `${theme} ${name}`).toMatch(/^#[0-9a-f]{6}$/);
        return value as string;
      };
      for (const colour of PALETTE_COLOURS) {
        const tint = token(`palette-${colour}-tint`);
        const border = token(`palette-${colour}-border`);
        const text = token(`palette-${colour}-text`);
        const where = `${theme} ${colour}`;
        expect(contrast(text, tint), `${where} text on tint`).toBeGreaterThanOrEqual(4.5);
        for (const card of CARD_TEXTS) {
          expect(contrast(token(card), tint), `${where} ${card} on tint`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
        expect(contrast(border, tint), `${where} border on tint`).toBeGreaterThanOrEqual(3);
        expect(
          contrast(border, token("surface")),
          `${where} border on surface`,
        ).toBeGreaterThanOrEqual(3);
      }
      // The tints differ from each other and from the neutral "nicht angegeben" grey.
      const tints = PALETTE_COLOURS.map((colour) => token(`palette-${colour}-tint`));
      expect(new Set([...tints, token("surface-subtle"), token("surface")]).size).toBe(
        tints.length + 2,
      );
    },
  );

  test("the classes name the tokens, and Tailwind maps each of them", () => {
    for (const colour of PALETTE_COLOURS) {
      expect(PALETTE_CLASSES[colour]).toEqual({
        fill: `bg-palette-${colour}-tint`,
        border: `border-palette-${colour}-border`,
        text: `text-palette-${colour}-text`,
      });
      for (const part of ["tint", "border", "text"]) {
        expect(css).toContain(
          `--color-palette-${colour}-${part}: var(--c4v-palette-${colour}-${part});`,
        );
      }
    }
  });
});

const saas: ViewPropertyFacet = {
  value: "saas",
  grade: 2,
  label: { key: "hosting.saas", params: { ns: "enums" } },
};
const onPrem: ViewPropertyFacet = {
  value: "on_premises",
  grade: 1,
  label: { key: "hosting.on_premises", params: { ns: "enums" } },
};
const unset: ViewPropertyFacet = { label: { key: "views.heatmap.property.unset" } };

function card(
  id: `element:${string}`,
  label: string,
  facet: ViewPropertyFacet,
  x: number,
): ViewNode {
  return {
    id,
    element: id,
    kind: "system",
    label,
    status: [],
    details: {},
    propertyFacet: facet,
    layout: { x, y: 0, width: 200, height: 72 },
  };
}

const graph: ViewGraph = {
  type: "landscape",
  nodes: [
    card("element:crm", "CRM", saas, 0),
    card("element:erp", "ERP", onPrem, 240),
    card("element:mes", "MES", unset, 480),
  ],
  edges: [],
  groups: [],
  badges: [],
  legend: [],
  propertyColoring: {
    property: "hosting",
    label: { key: "wellKnownProperty.hosting", params: { ns: "enums" } },
    scale: ["on_premises", "private_cloud", "saas", "hybrid", "external_provider"],
    buckets: [
      { ...onPrem, items: ["element:erp"] },
      { ...saas, items: ["element:crm"] },
      { ...unset, items: ["element:mes"] },
    ],
  },
  layout: { width: 700, height: 100 },
};

const PROFILE = { hosting: { saas: "red" }, criticality: { high: "violet" } };

function cardOf(container: HTMLElement, name: string): HTMLElement {
  const title = [...container.querySelectorAll("[data-kind]")].find((element) =>
    element.textContent?.includes(name),
  );
  if (!(title instanceof HTMLElement)) throw new Error(`no card ${name}`);
  return title;
}

describe("a colour profile on the canvas and the legend", () => {
  test("the profile's value takes its colour; the others take Standard's default or look", () => {
    const { container } = renderWithI18n(
      <ColourProfileProvider colours={PROFILE}>
        <ViewCanvas graph={graph} legend />
      </ColourProfileProvider>,
      createI18n("de"),
    );
    const crm = cardOf(container, "CRM");
    expect(crm.dataset.palette).toBe("red");
    expect(crm.className).toContain("bg-palette-red-tint");
    expect(crm.querySelector("[data-property-facet]")?.className).toContain(
      "text-palette-red-text",
    );
    // On-premises falls back to Standard's default blue; "nicht angegeben" stays the neutral grey.
    const erp = cardOf(container, "ERP");
    expect(erp.dataset.palette).toBe("blue");
    expect(erp.className).toContain("bg-palette-blue-tint");
    expect(cardOf(container, "MES").dataset.palette).toBeUndefined();
    expect(cardOf(container, "MES").className).toContain("bg-surface-subtle");

    const legend = container.querySelector('[data-legend="landscape:property:saas"] span');
    expect(legend?.getAttribute("data-palette")).toBe("red");
    expect(legend?.className).toContain("border-palette-red-border");
    expect(legend?.className).toContain("bg-palette-red-tint");
    expect(
      container
        .querySelector('[data-legend="landscape:property:on_premises"] span')
        ?.getAttribute("data-palette"),
    ).toBe("blue");
    expect(
      container.querySelector('[data-legend="landscape:property"] span')?.getAttribute("data-tile"),
    ).toBe("unset");
  });

  test("without a provider or for another property, everything is Standard with its defaults", () => {
    const palettes = (container: HTMLElement) =>
      [...container.querySelectorAll<HTMLElement>("[data-palette]")]
        .map((element) => element.dataset.palette)
        .sort();
    const { container, unmount } = renderWithI18n(
      <ViewCanvas graph={graph} legend />,
      createI18n("en"),
    );
    // CRM SaaS teal, ERP On-Premises blue, on the cards and in the legend; MES "not set" none.
    expect(cardOf(container, "CRM").dataset.palette).toBe("teal");
    expect(cardOf(container, "MES").dataset.palette).toBeUndefined();
    expect(cardOf(container, "ERP").dataset.palette).toBe("blue");
    const legendSamples = container.querySelectorAll("[data-legend] [data-palette]");
    expect([...legendSamples].map((element) => element.getAttribute("data-palette"))).toEqual([
      "blue",
      "teal",
    ]);
    unmount();
    const other = renderWithI18n(
      <ColourProfileProvider colours={{ criticality: { high: "violet" } }}>
        <ViewLegend entries={[]} propertyColoring={graph.propertyColoring} className="legend" />
      </ColourProfileProvider>,
      createI18n("en"),
    );
    expect(palettes(other.container)).toEqual(["blue", "teal"]);
    // An own key without a profile's colours keeps the Standard look.
    const own = renderWithI18n(
      <ViewLegend
        entries={[]}
        propertyColoring={{ ...graph.propertyColoring, property: "betreiber" } as never}
        className="legend"
      />,
      createI18n("en"),
    );
    expect(own.container.querySelector("[data-palette]")).toBeNull();
  });

  test("never for 'nicht angegeben', 'gemischt' or a name outside the palette", () => {
    expect(facetColour(saas, { saas: "red" })).toBe("red");
    expect(facetColour(unset, { saas: "red" })).toBeUndefined();
    expect(facetColour({ mixed: true }, { saas: "red" })).toBeUndefined();
    expect(facetColour(saas, { saas: "#ff0000" })).toBeUndefined();
    expect(facetColour(saas, { toString: "red" } as never)).toBeUndefined();
    // A ghost of a comparison or a local card keeps its own look.
    expect(cardSurface({ ...card("element:x", "X", saas, 0), change: "added" }, "red")).toContain(
      "bg-accent-tint",
    );
  });
});
