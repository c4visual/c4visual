// The command palette's "Elemente" (Main design): systems, modules, processes, Stammdaten and
// capabilities of the compiled model; each opens its element page or its view.
import { type CompanyModel, KIND_NAMESPACE } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  FULL_TEXT_LIMITS,
  PALETTE_ELEMENT_KINDS,
  type PaletteElement,
  paletteElements,
  rankPaletteElements,
} from "../src/features/element/palette-elements";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { currentPath, renderApp } from "./helpers";
import { searchPaletteElements } from "./palette-search";
import { reviewRoutes } from "./review-fixtures";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

function palette(name = "Befehlspalette") {
  return screen.getByRole("dialog", { name });
}

/** The headings of the groups cmdk shows (it hides a group without a match). */
function groupHeadings(dialog: HTMLElement): string[] {
  return [...dialog.querySelectorAll("[cmdk-group]:not([hidden]) > [cmdk-group-heading]")].map(
    (node) => node.textContent ?? "",
  );
}

/**
 * The example's model with a value stream and one stage (spec 1.3): the example workspace gets
 * its value streams with their rules and expected findings (#229), the palette lists the kinds now.
 */
function withValueStream(model: CompanyModel): CompanyModel {
  const provenance = { ...Object.values(model.elements)[0].provenance, file: "catalog/o2c.c4v" };
  const common = { tags: [], properties: {}, provenance };
  const target = {
    expectsCategories: [],
    expectsSystems: [],
    avoidsCategories: [],
    avoidsSystems: [],
    guidelines: [],
  };
  return {
    ...model,
    elements: {
      ...model.elements,
      "valueStream:o2c": {
        kind: "valueStream",
        key: "valueStream:o2c",
        id: "o2c",
        name: "Order-to-Cash",
        ...common,
        ...target,
      },
      "stage:o2c.auftrag": {
        kind: "stage",
        key: "stage:o2c.auftrag",
        id: "auftrag",
        name: "Auftragsabwicklung",
        parent: "valueStream:o2c",
        order: 0,
        ...common,
        ...target,
      },
    },
  };
}

describe("paletteElements", () => {
  test("all kinds with the existing contextual hints and their pages, sorted by name", async () => {
    const model = withValueStream((await exampleCompiled()).model);
    const elements = paletteElements(model, "de", "expert");
    const byKey = new Map(elements.map((element) => [element.key, element]));
    expect(byKey.get("interface:cad_plm")?.hint.params.direction).toBe("↔");
    expect(byKey.get("interface:crm_erp_kunde")?.hint.params.direction).toBe("→");
    expect(searchPaletteElements(elements, "mat").map(({ name }) => name)).toEqual([
      // The column MATERIAL_NR of BESTAND by its physical name, in Expert mode.
      "MATERIAL_NR",
      "Material- und Stücklistenfreigabe",
      "Materialstamm",
      "Einkauf & Materialwirtschaft",
      // The fields `rechnungsposition.material` and `lagerbestand.material`, by their path.
      "Artikel",
      "Artikel",
      "Dispositionsdaten",
      "Einkaufsdaten",
      "Konstruktionsdaten",
      "Vertriebsdaten",
      // Below every name/path match: "Rohmaterial" in the description.
      "Lieferant",
    ]);

    expect(byKey.get("data:material")).toEqual({
      key: "data:material",
      kind: "masterData",
      name: "Materialstamm",
      path: "material",
      keywords: ["Materialstamm"],
      fullText: ["Eigenfertigungs-, Kauf- und Ersatzteile"],
      hint: { key: "masterDataGroups", params: { count: 4 } },
      target: { page: "masterData", id: "material" },
    });
    expect(byKey.get("element:erp.einkauf")).toMatchObject({
      keywords: ["Einkauf & Materialwirtschaft", "ERP · Einkauf & Materialwirtschaft"],
      hint: { key: "module", params: { system: "ERP" } },
      target: { page: "element", key: "element:erp.einkauf" },
    });
    expect(byKey.get("element:erp")).toMatchObject({
      hint: { key: "system", params: {} },
      target: { page: "element", key: "element:erp" },
    });
    expect(byKey.get("process:o2c")).toMatchObject({
      name: "Order-to-Cash",
      hint: { key: "process", params: { department: "Vertrieb" } },
      target: { page: "process", id: "o2c" },
    });
    expect(byKey.get("capability:vertrieb_service")?.hint).toEqual({
      key: "capability",
      params: {},
    });
    expect(byKey.get("stage:o2c.auftrag")).toMatchObject({
      hint: { key: "stage", params: { valueStream: "Order-to-Cash" } },
      target: { page: "element", key: "stage:o2c.auftrag" },
    });
    // Spec 1.6: a department's document names it, one of the catalog only its kind.
    expect(byKey.get("document:logistik.lieferung_annehmen")).toMatchObject({
      hint: { key: "documentIn", params: { department: "Logistik" } },
      target: { page: "element", key: "document:logistik.lieferung_annehmen" },
    });
    expect(byKey.get("document:edi_stoerungen")?.hint).toEqual({ key: "document", params: {} });
    expect(byKey.get("capability:kundenbetreuung")).toMatchObject({
      hint: { key: "capabilityIn", params: { parent: "Vertrieb & Service" } },
      target: { page: "element", key: "capability:kundenbetreuung" },
    });

    // Every model kind, spec 1.2's physical schemas, tables and columns too.
    expect(new Set(PALETTE_ELEMENT_KINDS)).toEqual(new Set(Object.keys(KIND_NAMESPACE)));
    expect(new Set(elements.map((element) => element.kind))).toEqual(
      new Set(PALETTE_ELEMENT_KINDS),
    );
    const names = elements.map((element) => element.name);
    expect(names).toEqual([...names].sort(new Intl.Collator("de").compare));
  });

  test.each(PALETTE_ELEMENT_KINDS)(
    "%s is found by name and path and opens the correct target",
    async (kind) => {
      const model = withValueStream((await exampleCompiled()).model);
      const elements = paletteElements(model, "de", "expert");
      const entry = elements.find((element) =>
        kind === "attributeGroup" ? element.key === "data:material.dispo" : element.kind === kind,
      );
      expect(entry).toBeDefined();
      if (entry === undefined) throw new Error(`missing example kind ${kind}`);
      for (const query of [entry.name, entry.path.toUpperCase()]) {
        expect(searchPaletteElements(elements, query).map(({ key }) => key)).toContain(entry.key);
      }
      if (kind === "process") expect(entry.target).toEqual({ page: "process", id: entry.path });
      else if (kind === "masterData")
        expect(entry.target).toEqual({ page: "masterData", id: entry.path });
      else if (kind === "attributeGroup")
        expect(entry.target).toEqual({ page: "masterData", id: "material" });
      // A KPI or report opens its page under "Kennzahlen".
      else if (kind === "measure" || kind === "report")
        expect(entry.target).toEqual({ page: "kpi", key: entry.key });
      else expect(entry.target).toEqual({ page: "element", key: entry.key });
    },
  );

  test.each(["management", "keyuser", "expert"] as const)(
    "technical parts follow %s mode",
    async (audience) => {
      const { model } = await exampleCompiled();
      const kinds = new Set(paletteElements(model, "de", audience).map(({ kind }) => kind));
      expect(kinds.has("container")).toBe(audience === "expert");
      expect(kinds.has("component")).toBe(audience === "expert");
      expect(kinds.has("module")).toBe(true);
      expect(kinds.has("asset")).toBe(true);
    },
  );

  test("new entries keep qualified-parent matching without searching property keys or hint labels", async () => {
    const { model } = await exampleCompiled();
    const elements = paletteElements(model, "de", "expert");
    const keys = (query: string) => searchPaletteElements(elements, query).map(({ key }) => key);
    expect(keys("ERP REST-API")).toContain("element:erp.app.api");
    expect(keys("Materialstamm Dispositionsdaten")).toContain("data:material.dispo");
    // The vendor is a lower-ranked keyword; a hint label and a property key are not.
    expect(keys("Beispiel CRM GmbH")).toEqual(["element:crm"]);
    expect(keys("medienbruch")).toEqual([]);
    expect(keys("IT-System")).toEqual([]);
    expect(keys("vendor_support_until")).toEqual([]);
    expect(keys("sps")).toContain("element:sps_montage");
    expect(keys("Einkäufer")).toContain("role:einkauf.einkaeufer");
    expect(keys("Angebot")).toContain("data:angebot");
  });

  test("existing kinds retain name/qualified/path matching and rank order", async () => {
    const { model } = await exampleCompiled();
    const elements = paletteElements(model, "de", "expert").filter(({ kind }) =>
      ["system", "module", "process", "masterData", "capability"].includes(kind),
    );
    const names = (search: string) =>
      searchPaletteElements(elements, search).map((element) => element.name);

    expect(names("")).toEqual([]);
    expect(names("  ")).toEqual([]);
    // A name that starts with the search, then a word of the name, then the rest.
    expect(names("mat")).toEqual(["Materialstamm", "Einkauf & Materialwirtschaft"]);
    // Inside a word too, then in name order.
    expect(names("stamm")).toEqual(["Kundenstamm", "Lieferantenstamm", "Materialstamm"]);
    // Not fuzzy: no element has "diagnosen" in it, so the view keeps the highlight.
    expect(names("diagnosen")).toEqual([]);
    // Words in any order, across the module's system; the DSL path too. The ERP's description
    // names "Einkauf", so it follows, below the name match.
    expect(names("einkauf erp")).toEqual(["Einkauf & Materialwirtschaft", "ERP"]);
    expect(names("O2C")).toEqual(["Order-to-Cash"]);
    // Not the key's kind prefix: "data" or "process" does not list a whole kind.
    expect(names("data")).toEqual([]);
    expect(names("process")).toEqual([]);
    expect(names("element")).toEqual([]);
    expect(names("capab")).toEqual([]);
  });
});

describe("full-text keywords", () => {
  /** A copy of `model` with the given fields of one element replaced. */
  function withElement(
    model: CompanyModel,
    key: string,
    fields: Record<string, unknown>,
  ): CompanyModel {
    const element = model.elements[key as keyof typeof model.elements];
    if (element === undefined) throw new Error(`no element ${key}`);
    return { ...model, elements: { ...model.elements, [key]: { ...element, ...fields } } };
  }

  const LABELS: Record<string, string> = {
    "systemCategory.erp": "ERP-System",
    "processCategory.core": "Kernprozess",
  };
  const label = (set: string, value: string) => LABELS[`${set}.${value}`] ?? value;

  test("description, vendor, category (value and label), tags and property values, in that order", async () => {
    const { model } = await exampleCompiled();
    const byKey = new Map(
      paletteElements(model, "de", "expert", label).map((element) => [element.key, element]),
    );
    expect(byKey.get("element:erp")?.fullText).toEqual([
      "Zentrales ERP: Vertrieb, Einkauf, Disposition, Fertigungsaufträge, Finanzbuchhaltung",
      "Beispiel ERP AG",
      "erp",
      "ERP-System",
      "geschäftskritisch",
      "active",
      "2030-12-31",
      "hoch",
      "on_premises",
      "Leitung Auftragsabwicklung",
      "IT-Anwendungsbetreuung",
      "2032-12-31",
      "12",
      "121000",
      "170",
      "invest",
    ]);
    // Its review status (#402) is a property value like any other.
    expect(byKey.get("process:p2p")?.fullText).toEqual(["core", "Kernprozess", "in_review"]);
    // An asset's vendor; an element without any optional field has no full text.
    expect(byKey.get("element:cnc_01")?.fullText).toEqual(["Beispiel Werkzeugmaschinen AG"]);
    expect(byKey.get("element:erp.einkauf")?.fullText).toEqual([]);
    // Without labels the category is the value alone.
    expect(
      paletteElements(model, "de", "expert").find(({ key }) => key === "process:p2p")?.fullText,
    ).toEqual(["core", "in_review"]);
  });

  test("a full-text match is found below every name/path match, never instead of one", async () => {
    const { model } = await exampleCompiled();
    const elements = paletteElements(model, "de", "expert", label);
    const ranked = (search: string) =>
      rankPaletteElements(elements, search).map(({ element, rank }) => [element.key, rank]);

    expect(ranked("geschäftskritisch")).toEqual([["element:erp", 3]]);
    expect(ranked("Werkzeugmaschinen")).toEqual([["element:cnc_01", 3]]);
    // Every core process, by its category's label, in name order; the archived one too (#272:
    // it stays in search).
    expect(ranked("Kernprozess")).toEqual([
      ["process:auftrag_fax", 3],
      ["process:o2c", 3],
      ["process:plan_to_produce", 3],
      ["process:p2p", 3],
      ["process:ware_annehmen", 3],
    ]);
    expect(ranked("on_premises")).toContainEqual(["element:erp", 3]);
    // Words across fields: the vendor and the name.
    expect(ranked("beispiel erp")).toEqual([["element:erp", 3]]);
    // The exact name stays first; the elements that only mention it follow.
    const erp = ranked("ERP");
    expect(erp[0]).toEqual(["element:erp", 0]);
    const firstFullText = erp.findIndex(([, rank]) => rank === 3);
    expect(firstFullText).toBeGreaterThan(0);
    expect(erp.slice(firstFullText).every(([, rank]) => rank === 3)).toBe(true);
    // An exact DSL path keeps its element above the full-text matches.
    const path = ranked("material");
    expect(path.findIndex(([key]) => key === "data:material")).toBeLessThan(
      path.findIndex(([, rank]) => rank === 3),
    );
  });

  test("literal words, case-insensitive only; ties by name, then key", async () => {
    const { model } = await exampleCompiled();
    // Two elements with the same name and the same tag: ordered by key in both ranks.
    const twins = withElement(
      withElement(model, "element:plm", { name: "Zwilling", tags: ["gemeinsam"] }),
      "element:crm",
      { name: "Zwilling", tags: ["gemeinsam"] },
    );
    const elements = paletteElements(twins, "de", "expert");
    const keys = (search: string) => searchPaletteElements(elements, search).map(({ key }) => key);
    expect(keys("zwilling")).toEqual(["element:crm", "element:plm"]);
    expect(keys("GEMEINSAM")).toEqual(["element:crm", "element:plm"]);
    // No folding: "geschaftskritisch" is not "geschäftskritisch", "*" is no wildcard.
    expect(keys("geschaftskritisch")).toEqual([]);
    expect(keys("geschäfts*")).toEqual([]);
  });

  test("bounded: a description up to 1000 characters, a value up to 200, 2000 per element", async () => {
    const { model } = await exampleCompiled();
    const filler = (length: number) => "x".repeat(length);
    const long = withElement(model, "element:crm", {
      description: `${filler(FULL_TEXT_LIMITS.description - 20)} innerhalb ${filler(100)} ausserhalb`,
      vendor: `${filler(FULL_TEXT_LIMITS.value)} herstellerwort`,
      tags: Array.from({ length: 20 }, (_, index) => `${filler(150)} tag${index}`),
      properties: {},
    });
    const elements = paletteElements(long, "de", "expert");
    const crm = elements.find(({ key }) => key === "element:crm") as PaletteElement;
    expect(crm.fullText.join("").length).toBeLessThanOrEqual(FULL_TEXT_LIMITS.element);
    const keys = (search: string) => searchPaletteElements(elements, search).map(({ key }) => key);
    expect(keys("innerhalb")).toContain("element:crm");
    expect(keys("ausserhalb")).not.toContain("element:crm");
    expect(keys("herstellerwort")).not.toContain("element:crm");
    expect(keys("tag0")).toContain("element:crm");
    expect(keys("tag19")).not.toContain("element:crm");
  });

  test("a larger model: duplicate names in rank order, each rank by name, then key", async () => {
    const { model } = await exampleCompiled();
    // The example 40 times over, as a large company would have it: every name 40 times.
    const once = paletteElements(model, "de", "expert", label);
    const elements = once
      .flatMap((element) =>
        Array.from({ length: 40 }, (_, copy) => ({
          ...element,
          key: `${element.key}#${String(copy).padStart(2, "0")}`,
        })),
      )
      .sort((a, b) => a.name.localeCompare(b.name, "de") || (a.key < b.key ? -1 : 1));
    const matches = rankPaletteElements(elements, "daten");
    const ranks = matches.map(({ rank }) => rank);
    expect(ranks).toEqual([...ranks].sort());
    expect(ranks).toContain(3);
    // The same order as the example's own matches, each one 40 times in a row.
    expect(matches.map(({ element }) => element.key.split("#")[0])).toEqual(
      rankPaletteElements(once, "daten").flatMap(({ element }) =>
        Array.from({ length: 40 }, () => element.key),
      ),
    );
  });
});

describe("palette group Elemente", () => {
  test("shows once the search has text, first as on the design; Enter opens the Stammdaten map", async () => {
    const { user, router } = await renderApp({ workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");
    expect(groupHeadings(palette())).not.toContain("Elemente");

    await user.keyboard("mat");

    const dialog = palette();
    await waitFor(() => expect(groupHeadings(dialog)[0]).toBe("Elemente"));
    const first = within(dialog).getAllByRole("option")[0];
    expect(first?.querySelector("b")?.textContent).toBe("Material- und Stücklistenfreigabe");
    expect(within(dialog).getByRole("option", { name: /^Materialstamm/ }).textContent).toContain(
      "Stammdaten · 4 Gruppen",
    );
    expect(
      within(dialog).getByRole("option", { name: /Einkauf & Materialwirtschaft/ }).textContent,
    ).toContain("Modul im ERP");

    // A more precise name selects the object among the new interface/group matches.
    await user.clear(within(dialog).getByRole("combobox"));
    await user.keyboard("Materialstamm");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/material"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("a full-text match: Weitere Elemente, last, in the same row; opens its page at the selected ref", async () => {
    const { user, router } = await renderApp({
      url: "/r/scenario%2Ferp-2027/landscape",
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("geschäftskritisch");

    const dialog = palette();
    const erp = await within(dialog).findByRole("option", { name: /^ERP/ });
    expect(groupHeadings(dialog)).toEqual(["Weitere Elemente"]);
    // The literal display name and the existing hint; not "Keine Treffer".
    expect(erp.querySelector("b")?.textContent).toBe("ERP");
    expect(erp.textContent).toContain("IT-System");
    expect(within(dialog).queryByText("Keine Treffer")).toBeNull();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentPath(router)).toBe("/r/scenario%2Ferp-2027/e/element%3Aerp"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("a full-text match never takes the place of a view or a name match", async () => {
    const { user } = await renderApp({ workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");
    const dialog = palette();
    const names = () =>
      within(dialog)
        .getAllByRole("option")
        .map((option) => option.querySelector("b")?.textContent);
    const selected = () => dialog.querySelector('[cmdk-item][aria-selected="true"] b')?.textContent;

    // The IT department's description "pflegt den Katalog": after the view "Katalog".
    await user.keyboard("Katalog");
    await waitFor(() => expect(names()).toContain("IT"));
    expect(names()[0]).toBe("Katalog");
    expect(selected()).toBe("Katalog");
    expect(groupHeadings(dialog)[0]).toBe("Ansichten");
    // Below it only the codes whose name has the word ("Bericht außerhalb des IT-Katalogs").
    expect(groupHeadings(dialog).slice(-2)).toEqual(["Weitere Elemente", "Befunde"]);

    // "Einkauf": the name matches first, the ERP, whose description names it, last.
    await user.clear(within(dialog).getByRole("combobox"));
    await user.keyboard("Einkauf");
    await waitFor(() => expect(names()).toContain("ERP"));
    expect(names()[0]).toBe("Einkauf");
    expect(groupHeadings(dialog)[0]).toBe("Elemente");
    expect(groupHeadings(dialog).at(-1)).toBe("Weitere Elemente");
    expect(names().at(-1)).toBe("ERP");

    // As the search turns it into a name match, the entry moves to "Elemente".
    await user.clear(within(dialog).getByRole("combobox"));
    await user.keyboard("ERP");
    await waitFor(() => expect(names()[0]).toBe("ERP"));
    expect(groupHeadings(dialog)[0]).toBe("Elemente");
  });

  test("a model that fails lists no element, and the diagnostic aliases still", async () => {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      routes: reviewRoutes({ model: 500 }),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("geschäftskritisch");
    const dialog = palette();
    expect(within(dialog).getByText("Keine Treffer")).toBeTruthy();
    expect(groupHeadings(dialog)).toEqual([]);

    await user.clear(within(dialog).getByRole("combobox"));
    await user.keyboard("Medienbruch");
    expect(await within(dialog).findByRole("option", { name: /^Medienbrüche/ })).toBeTruthy();
    expect(groupHeadings(dialog)).not.toContain("Elemente");
  });

  test("a model that still loads lists no element, and the diagnostic aliases already", async () => {
    const inner = reviewRoutes({});
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const { user } = await renderApp({
        url: "/r/main/diagnostics",
        routes: async (request) => {
          if (
            request.method === "GET" &&
            /\/model$/.test(new URL(request.url, "http://x").pathname)
          ) {
            await held;
          }
          return inner(request);
        },
      });
      await user.keyboard("{Control>}k{/Control}");
      await user.keyboard("geschäftskritisch");
      const dialog = palette();
      expect(groupHeadings(dialog)).toEqual([]);
      expect(within(dialog).queryByText("Weitere Elemente")).toBeNull();

      await user.clear(within(dialog).getByRole("combobox"));
      await user.keyboard("Medienbruch");
      expect(await within(dialog).findByRole("option", { name: /^Medienbrüche/ })).toBeTruthy();
      expect(within(dialog).queryByText("Elemente")).toBeNull();
    } finally {
      release();
    }
  });

  test("English: More elements", async () => {
    const { user } = await renderApp({ locale: "en", workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("geschäftskritisch");
    const dialog = palette("Command palette");
    expect((await within(dialog).findByRole("option", { name: /^ERP/ })).textContent).toContain(
      "System",
    );
    expect(groupHeadings(dialog)).toEqual(["More elements"]);
  });

  test.each([
    ["Order-to-Cash", "/r/scenario%2Ferp-2027/process/o2c"],
    ["CRM", "/r/scenario%2Ferp-2027/e/element%3Acrm"],
    ["Kundenbetreuung", "/r/scenario%2Ferp-2027/e/capability%3Akundenbetreuung"],
  ])("%s opens its page at the current ref", async (name, path) => {
    const { user, router } = await renderApp({
      url: "/r/scenario%2Ferp-2027/landscape",
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard(name);

    await user.click(
      await within(palette()).findByRole("option", { name: new RegExp(`^${name}`) }),
    );

    await waitFor(() => expect(currentPath(router)).toBe(path));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("English: Elements with the English hints", async () => {
    const { user } = await renderApp({ locale: "en", workspace: await workspace() });
    await user.keyboard("{Control>}k{/Control}");

    await user.keyboard("Materialstamm");

    const dialog = palette("Command palette");
    await waitFor(() => expect(groupHeadings(dialog)[0]).toBe("Elements"));
    expect(within(dialog).getByRole("option", { name: /^Materialstamm/ }).textContent).toContain(
      "Master data · 4 groups",
    );
  });

  test.each([
    ["sps_montage", /^SPS Montagelinie/, "/r/scenario%2Ferp-2027/e/element%3Asps_montage"],
    ["einkauf.einkaeufer", /^Einkäufer/, "/r/scenario%2Ferp-2027/e/role%3Aeinkauf.einkaeufer"],
    ["crm_erp_kunde", /^Kundenkontaktdaten/, "/r/scenario%2Ferp-2027/e/interface%3Acrm_erp_kunde"],
    ["angebot", /^Angebot.*Bewegungsdaten/, "/r/scenario%2Ferp-2027/e/data%3Aangebot"],
    ["material.dispo", /^Dispositionsdaten/, "/r/scenario%2Ferp-2027/masterdata/material"],
    ["erp.app.api", /^REST-API/, "/r/scenario%2Ferp-2027/e/element%3Aerp.app.api"],
  ])("%s opens the existing route at the selected ref", async (query, name, path) => {
    const { user, router } = await renderApp({
      preferences: { audience: "expert" },
      url: "/r/scenario%2Ferp-2027/landscape",
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard(query);
    await user.click(await within(palette()).findByRole("option", { name }));
    await waitFor(() => expect(currentPath(router)).toBe(path));
    const heading =
      query === "material.dispo" ? /^Materialstamm/ : query === "angebot" ? /^Angebot/ : name;
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test.each([
    [
      "de",
      "Befehlspalette",
      "Rolle · Einkauf",
      "Schnittstelle · CRM → ERP",
      "Datengruppe in Materialstamm",
    ],
    [
      "en",
      "Command palette",
      "Role · Einkauf",
      "Interface · CRM → ERP",
      "Attribute group in Materialstamm",
    ],
  ] as const)(
    "%s localizes contextual hints from shared kind labels",
    async (locale, title, role, connection, group) => {
      const { user } = await renderApp({ locale, workspace: await workspace() });
      await user.keyboard("{Control>}k{/Control}");
      const input = within(palette(title)).getByRole("combobox");
      for (const [query, hint, name] of [
        ["einkauf.einkaeufer", role, /^Einkäufer/],
        ["crm_erp_kunde", connection, /^Kundenkontaktdaten/],
        ["material.dispo", group, /^Dispositionsdaten/],
      ] as const) {
        await user.clear(input);
        await user.type(input, query ?? "");
        expect((await within(palette(title)).findByRole("option", { name })).textContent).toContain(
          hint,
        );
      }
    },
  );
});
