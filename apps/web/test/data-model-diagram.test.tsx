// The data model diagram on the Datenmodell tab, on the golden example: „Diagramm |
// Busmatrix“ with the diagram the default, a
// record's click opening its star and the breadcrumb back to the overview, „Einfärben nach“
// Führendes System, „Präsentieren“, the palette's two entries, and the links „Im Datenmodell
// zeigen“ of the KPI page (also in Management mode), a record's page and Architektur's Überblick.

import { DATA_MODEL_COLOR_PROPERTY, dataModelColorValues } from "@c4visual/views";
import { standardColours } from "@c4visual/views/export";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { colourProperties } from "../src/features/admin/colours";
import { measureRecord } from "../src/features/kpis/kpi-page";
import {
  dataModelColoring,
  parseDataModelSearch,
} from "../src/features/masterdata/data-model-search";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { renderApp, session } from "./helpers";
import { viewsSettled } from "./settle";

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const VIEWER = session({ role: "viewer" });

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

function card(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
}

async function cardOf(id: string): Promise<HTMLElement> {
  await waitFor(() => expect(card(id)).not.toBeNull());
  return card(id) as HTMLElement;
}

describe("the search of the Datenmodell tab", () => {
  test("keeps the bus matrix, a record's star and the colouring; drops the rest", () => {
    expect(parseDataModelSearch({})).toEqual({});
    expect(parseDataModelSearch({ view: "busMatrix", focus: "data:rechnung" })).toEqual({
      view: "busMatrix",
    });
    expect(parseDataModelSearch({ focus: "data:rechnung", colorBy: "leadingSystem" })).toEqual({
      focus: "data:rechnung",
      colorBy: "leadingSystem",
    });
    expect(parseDataModelSearch({ view: "table", focus: "element:erp", colorBy: "x" })).toEqual({});
    // Standard stays explicit, so a link reopens uncoloured.
    expect(parseDataModelSearch({ colorBy: "standard" })).toEqual({ colorBy: "standard" });
  });

  test("an invalid param stays in the result as undefined, so the router's merge drops it", () => {
    // The router lays the validated search over the raw one: a missing key keeps the raw value.
    for (const raw of [
      { view: "table", focus: "element:erp", colorBy: "x" },
      { view: "busMatrix", focus: "data:rechnung", colorBy: "standard" },
      { focus: "data:a b" },
    ]) {
      const merged: Record<string, unknown> = { ...raw, ...parseDataModelSearch(raw) };
      expect(merged.view === undefined || merged.view === "busMatrix").toBe(true);
      expect(merged.focus === undefined || /^data:\S+$/u.test(String(merged.focus))).toBe(true);
      expect([undefined, "leadingSystem", "standard"]).toContain(merged.colorBy);
    }
    // With the bus matrix, a star's focus is dropped too.
    const busMatrix = { view: "busMatrix", focus: "data:rechnung" };
    expect({ ...busMatrix, ...parseDataModelSearch(busMatrix) }).toEqual({ view: "busMatrix" });
  });

  test("a focus that is no data key in the URL opens the overview", async () => {
    const { router, queryClient } = await renderApp({
      url: "/r/main/masterdata/data-model?focus=element%3Aerp&colorBy=nope",
      workspace: await workspace(),
    });
    const search = router.state.matches.at(-1)?.search as Record<string, unknown>;
    expect(search.focus).toBeUndefined();
    expect(search.colorBy).toBeUndefined();
    await viewsSettled(queryClient);
  });

  test("starts by Führendes System; an explicit Standard colours nothing", () => {
    expect(dataModelColoring({})).toBe("leadingSystem");
    expect(dataModelColoring({ colorBy: "leadingSystem" })).toBe("leadingSystem");
    expect(dataModelColoring({ colorBy: "standard" })).toBeUndefined();
  });
});

describe("the diagram", () => {
  test("opens by default; a record's click opens its star, the breadcrumb returns", async () => {
    const { router, queryClient } = await renderApp({
      url: "/r/main/masterdata/data-model",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const views = await screen.findByRole("group", { name: "Darstellung" });
    expect(
      within(views)
        .getAllByRole("button")
        .map((button) => [button.textContent, button.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Diagramm", "true"],
      ["Busmatrix", "false"],
    ]);
    const diagram = await screen.findByRole("region", { name: "Diagramm des Datenmodells" });
    await viewsSettled(queryClient);
    // The records grouped by area, the Stammdaten they reach; a record names its grain.
    const record = await cardOf("data:rechnungsposition");
    expect(record.textContent).toContain("Eine Zeile je Rechnungsposition");
    expect(card("data:kunde")).not.toBeNull();
    expect(within(diagram).getAllByText("Rechnungsempfänger").length).toBeGreaterThan(0);
    // No bus matrix on the diagram's page.
    expect(screen.queryByRole("table", { name: "Busmatrix" })).toBeNull();

    fireEvent.click(record);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ focus: "data:rechnungsposition" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Rechnungsposition"),
    );
    await viewsSettled(queryClient);
    // The star: the record in the middle with its KPI inside its card.
    await waitFor(() => expect(card("measure:nettoumsatz")).not.toBeNull());
    const trail = screen.getByRole("navigation", { name: "Pfad im Datenmodell" });
    fireEvent.click(within(trail).getByRole("link", { name: "Datenmodell" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Datenmodell"),
    );
  });

  test("a click on Stammdaten shows its details; Busmatrix switches to the matrix", async () => {
    const { router, queryClient, user } = await renderApp({
      url: "/r/main/masterdata/data-model?focus=data:rechnungsposition",
      session: KEYUSER,
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    fireEvent.click(await cardOf("data:kunde"));
    const sheet = await screen.findByRole("complementary", { name: /^Details: / });
    expect(sheet.textContent).toContain("Kundenstamm");
    expect(router.state.location.search).toEqual({ focus: "data:rechnungsposition" });

    const views = screen.getByRole("group", { name: "Darstellung" });
    await user.click(within(views).getByRole("button", { name: "Busmatrix" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ view: "busMatrix" }));
    expect(await screen.findByRole("table", { name: "Busmatrix" })).toBeTruthy();
  });

  test("„Einfärben nach“ Führendes System colours the cards through the URL; English", async () => {
    // The diagram starts coloured by the leading system.
    const { router, queryClient, user } = await renderApp({
      url: "/r/main/masterdata/data-model",
      session: KEYUSER,
      workspace: await workspace(),
      locale: "en",
    });
    expect(await screen.findByRole("region", { name: "Data model diagram" })).toBeTruthy();
    await viewsSettled(queryClient);
    const select = screen.getByRole("combobox", { name: "Colour by" });
    expect(select).toHaveProperty("value", "leadingSystem");
    const facet = () =>
      card("data:rechnung")
        ?.querySelector("[data-property-facet]")
        ?.getAttribute("data-property-facet");
    await waitFor(() => expect(facet()).toBe("element:erp"));
    // Without a saved profile the card takes its system's kind's colour, the ERP Level 4's
    // blue, and the legend names the kind.
    const palette = () =>
      card("data:rechnung")?.querySelector("[data-palette]")?.getAttribute("data-palette");
    expect(palette()).toBe("blue");
    const legend = screen.getByRole("region", { name: "Legend" });
    expect(
      legend
        .querySelector('[data-legend="landscape:kind:isa4"] span')
        ?.getAttribute("data-palette"),
    ).toBe("blue");
    expect(legend.textContent).toContain("Level 4 · Business");
    // Standard is kept in the URL, so a copied link reopens uncoloured.
    await user.selectOptions(select, "standard");
    await waitFor(() => expect(router.state.location.search).toEqual({ colorBy: "standard" }));
    await viewsSettled(queryClient);
    await waitFor(() => expect(card("data:rechnung")).not.toBeNull());
    await waitFor(() => expect(facet()).toBeUndefined());
    await user.selectOptions(select, "leadingSystem");
    await waitFor(() => expect(router.state.location.search).toEqual({ colorBy: "leadingSystem" }));
    await viewsSettled(queryClient);
    await waitFor(() => expect(facet()).toBe("element:erp"));
  });
});

describe("Administration · Farben", () => {
  test("offers the data model's leading systems to colour (ADR-0039)", async () => {
    const { model } = await compiledExample();
    const property = colourProperties(model, {}).find(
      (entry) => entry.key === DATA_MODEL_COLOR_PROPERTY,
    );
    expect(property?.values.map((facet) => facet.value)).toEqual(
      dataModelColorValues(model).map((facet) => facet.value),
    );
    expect(property?.values.length).toBeGreaterThan(0);
    // „Standard“ shows each system's default: its kind's colour.
    expect(standardColours(DATA_MODEL_COLOR_PROPERTY, property?.values)["element:erp"]).toBe(
      "blue",
    );
    // Without a model, only the landscape's fields.
    expect(
      colourProperties(undefined, {}).some((entry) => entry.key === DATA_MODEL_COLOR_PROPERTY),
    ).toBe(false);
  });
});

describe("Präsentieren", () => {
  afterEach(() => {
    Reflect.deleteProperty(document, "fullscreenEnabled");
  });

  test("shows only the diagram, with „Alles einpassen“ in the bar, and ends with Esc", async () => {
    // Without the browser's full screen the focus layout fills the window (presentation.tsx).
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: false });
    const { user, queryClient } = await renderApp({
      url: "/r/main/masterdata/data-model",
      session: KEYUSER,
      workspace: await workspace(),
    });
    await screen.findByRole("region", { name: "Diagramm des Datenmodells" });
    await viewsSettled(queryClient);
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    const diagram = screen.getByRole("region", { name: "Diagramm des Datenmodells" });
    expect(diagram.dataset.focusMode).toBe("true");
    const bar = within(diagram).getByRole("group", { name: "Präsentationsleiste" });
    expect(within(bar).getByRole("button", { name: "Alles einpassen" })).toBeTruthy();
    // The page's header and tabs are hidden behind it.
    expect(
      document.querySelector("[data-presented-content]")?.classList.contains("invisible"),
    ).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Diagramm des Datenmodells" }).dataset.focusMode,
      ).toBeUndefined(),
    );
  });
});

describe("the palette", () => {
  test("lists Datenmodell and Busmatrix after Bewegungsdaten; Busmatrix opens the matrix", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/masterdata/transaction-data",
      session: KEYUSER,
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    const options = within(dialog).getAllByRole("option");
    const names = options.map((option) => option.textContent ?? "");
    const transactions = names.findIndex((name) => name.startsWith("Bewegungsdaten"));
    expect(names[transactions + 1]).toMatch(/^Datenmodell/);
    expect(names[transactions + 2]).toMatch(/^Busmatrix/);
    const busMatrix = options[transactions + 2];
    if (busMatrix === undefined) throw new Error("no Busmatrix entry");
    await user.click(busMatrix);
    await waitFor(() => expect(router.state.location.search).toEqual({ view: "busMatrix" }));
  });
});

describe("the links into the diagram", () => {
  test("the KPI page links to the star of its record, also in Management mode", async () => {
    const { model } = await compiledExample();
    expect(measureRecord(model, "measure:nettoumsatz")).toBe("data:rechnungsposition");
    await renderApp({
      url: "/r/main/kpis/measure:nettoumsatz",
      session: VIEWER,
      workspace: await workspace(),
    });
    const link = await screen.findByRole("link", { name: "Im Datenmodell zeigen" });
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toBe(
      "/r/main/masterdata/data-model?focus=data:rechnungsposition",
    );
  });

  test("a record's page links to its star", async () => {
    await renderApp({
      url: "/r/main/masterdata/rechnung",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const link = await screen.findByRole("link", { name: "Im Datenmodell zeigen" });
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toBe(
      "/r/main/masterdata/data-model?focus=data:rechnung",
    );
  });

  test("Berichtswesen on Architektur's Überblick links to the overview, in English too", async () => {
    await renderApp({
      url: "/r/main/e",
      session: VIEWER,
      workspace: await workspace(),
      locale: "en",
    });
    await waitFor(() => expect(document.querySelector("[data-reporting]")).not.toBeNull());
    const reporting = document.querySelector<HTMLElement>("[data-reporting]");
    const link = within(reporting as HTMLElement).getByRole("link", {
      name: "Show in the data model",
    });
    expect(link.getAttribute("href")).toBe("/r/main/masterdata/data-model");
  });
});
