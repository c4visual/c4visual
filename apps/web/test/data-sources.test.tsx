// Architektur › „Datenquellen“: the tab and its palette
// entry in Expert mode, the list of the golden example's tables with the filter „Quellsysteme |
// DWH“ and its filters in the URL, „Tabellenliste herunterladen (.xlsx)“ (the import template of
// the ref) and „Aus Tabelle übernehmen“, the page of a table with its definition list, its
// „Befunde“ and its „Spalten“, a table's element page sending there, the modes and English.

import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  dataSourcesFilter,
  dataSourcesSearch,
  parseDataSourcesSearch,
} from "../src/features/catalog/tables-search";
import { templateUrl } from "../src/features/import/templates";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { currentPath, renderApp, session } from "./helpers";

const example = await compiledExample();

function workspace() {
  return { result: example, files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

const EXPERT = session({ role: "expert" });

function headers(table: HTMLElement): string[] {
  return within(table)
    .getAllByRole("columnheader")
    .map((header) => header.textContent ?? "");
}

/** Each body row's cells as text. */
function rows(table: HTMLElement): string[][] {
  return [...table.querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? ""),
  );
}

/** The definition list of a table page as [label, value] pairs. */
function facts(): [string, string][] {
  return [...document.querySelectorAll("[data-fact]")].map((fact) => [
    fact.querySelector("dt")?.textContent ?? "",
    fact.querySelector("dd")?.textContent ?? "",
  ]);
}

describe("search params", () => {
  test("well-formed params stay, the rest is dropped; „Quellsysteme“ is the default list", () => {
    expect(
      dataSourcesSearch(
        parseDataSourcesSearch({
          q: "kunde",
          side: "dwh",
          system: "element:erp",
          findings: "true",
        }),
      ),
    ).toEqual({ q: "kunde", side: "dwh", system: "element:erp", findings: true });
    expect(
      dataSourcesSearch(
        parseDataSourcesSearch({ q: 7, side: "source", system: "org:vertrieb", findings: "ja" }),
      ),
    ).toEqual({});
    expect(dataSourcesFilter({})).toEqual({ side: "source" });
    expect(dataSourcesFilter({ q: "netto", side: "dwh" })).toEqual({ side: "dwh", text: "netto" });
  });
});

describe("the tab and the palette", () => {
  test("Experts see „Datenquellen“ after „Schnittstellen“; it keeps Architektur active", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/interfaces",
      workspace: workspace(),
      session: EXPERT,
    });
    const tabs = screen.getByRole("group", { name: "Architektur" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual([
      "Überblick",
      "Schnittstellen",
      "Datenquellen",
      "Prozesse × Systeme",
      // ADR-0044: the comments' analysis, for Experts and admins.
      "Kommentare",
    ]);
    await user.click(within(tabs).getByRole("button", { name: "Datenquellen" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/data-sources"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Datenquellen");
    expect(
      within(screen.getByRole("navigation", { name: "Hauptnavigation" }))
        .getByRole("link", { name: "Architektur" })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  test("Management sees no tab; the palette lists „Datenquellen“ in Expert mode only", async () => {
    const management = await renderApp({ url: "/r/main/e/interfaces", workspace: workspace() });
    expect(
      within(screen.getByRole("group", { name: "Architektur" }))
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual(["Überblick", "Schnittstellen", "Prozesse × Systeme"]);
    await management.user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    expect(within(dialog).queryByRole("option", { name: /^Datenquellen/ })).toBeNull();
    management.unmount();

    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      workspace: workspace(),
      session: EXPERT,
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.click(
      within(screen.getByRole("dialog", { name: "Befehlspalette" })).getByRole("option", {
        name: /^Datenquellen/,
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/data-sources"));
  });
});

describe("the list", () => {
  test("„Quellsysteme“ lists the source tables with system, schema, data, columns and loads", async () => {
    await renderApp({ url: "/r/main/e/data-sources", workspace: workspace(), session: EXPERT });
    const table = await screen.findByRole("table", { name: "Datenquellen" });
    expect(headers(table)).toEqual([
      "Tabelle",
      "System / Schema",
      "Bildet ab",
      "Spalten",
      "Geladen in",
      "Befunde",
      "DSL-Pfad",
    ]);
    expect(rows(table)).toEqual([
      [
        "KUNDE",
        "ERP › ERP-DatenbankERPDB · dbo",
        "Kundenstamm",
        "2",
        "DIM_KUNDE",
        "",
        "erp_dbo.kunde",
      ],
      [
        "KUNDE",
        "Lagerverwaltung (LVS)dbo",
        "Kundenstamm",
        "2",
        "DIM_KUNDE",
        "1 Warnung",
        "wms_dbo.kunde",
      ],
      [
        "RECHNUNGSKOPF",
        "ERP › ERP-DatenbankERPDB · dbo",
        "Ausgangsrechnung",
        "3",
        "UMSATZ, UMSATZ_TAG",
        "",
        "erp_dbo.rechnungskopf",
      ],
      [
        "RECHNUNGSPOS",
        "ERP › ERP-DatenbankERPDB · dbo",
        "Rechnungsposition",
        "3",
        "UMSATZ",
        "",
        "erp_dbo.rechnungsposition",
      ],
      ["WERK", "ERP › ERP-DatenbankERPDB · dbo", "Werk", "2", "", "", "erp_dbo.werk"],
    ]);
    expect(screen.getByText("5 Tabellen in 2 Systemen · 12 Spalten")).toBeTruthy();
    // The filter „Quellsysteme | DWH“ without a label of its own, „Quellsysteme“ chosen.
    const sides = screen.getByRole("group", { name: "Tabellen" });
    expect(
      within(sides)
        .getAllByRole("button")
        .map((side) => [side.textContent, side.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Quellsysteme", "true"],
      ["DWH", "false"],
    ]);
  });

  test("„DWH“ lists the DWH tables with role, loads and dbt model, in the URL", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/data-sources",
      workspace: workspace(),
      session: EXPERT,
    });
    await screen.findByRole("table", { name: "Datenquellen" });
    await user.click(
      within(screen.getByRole("group", { name: "Tabellen" })).getByRole("button", { name: "DWH" }),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ side: "dwh" }));
    const table = screen.getByRole("table", { name: "Datenquellen" });
    expect(headers(table)).toEqual([
      "Tabelle",
      "System / Schema",
      "Rolle",
      "Bildet ab",
      "Lädt aus",
      "dbt-Modell",
      "Befunde",
      "DSL-Pfad",
    ]);
    expect(rows(table).map((row) => [row[0], row[2], row[3], row[4], row[5]])).toEqual([
      ["BESTAND", "Fakt", "Lagerbestand", "", ""],
      ["DIM_DATUM", "Datum", "Kalender", "", ""],
      [
        "DIM_KUNDE",
        "Dimension",
        "Kundenstamm",
        "KUNDE, KUNDE (Lagerverwaltung (LVS))",
        "dim_kunde",
      ],
      ["UMSATZ", "Fakt", "Rechnungsposition", "RECHNUNGSKOPF, RECHNUNGSPOS", "fct_umsatz"],
      ["UMSATZ_TAG", "Fakt", "Ausgangsrechnung", "RECHNUNGSKOPF", ""],
    ]);
    expect(screen.getByText("5 Tabellen in 1 DWH · 21 Spalten")).toBeTruthy();
    // The finding codes are the chips' tooltip.
    expect(
      table.querySelector('[data-table="schema:erp_report.dim_kunde"] [title]'),
    ).not.toBeNull();
  });

  test("the search finds a column; a table opens its page", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/data-sources?q=netto",
      workspace: workspace(),
      session: EXPERT,
    });
    const table = await screen.findByRole("table", { name: "Datenquellen" });
    expect(rows(table).map((row) => row[0])).toEqual(["RECHNUNGSPOS"]);
    expect(screen.getByText("1 von 5 Tabellen in 1 System · 3 Spalten")).toBeTruthy();
    await user.click(within(table).getByRole("link", { name: "RECHNUNGSPOS" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/main/e/data-sources/schema%3Aerp_dbo.rechnungsposition"),
    );
  });

  test("system and findings filters from the URL; no match offers the reset", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/data-sources?system=element%3Awms",
      workspace: workspace(),
      session: EXPERT,
    });
    const table = await screen.findByRole("table", { name: "Datenquellen" });
    expect(rows(table).map((row) => row[6])).toEqual(["wms_dbo.kunde"]);
    await user.click(
      within(screen.getByRole("group", { name: "Tabellen" })).getByRole("button", { name: "DWH" }),
    );
    // The system falls away with the side: the DWH has other systems.
    await waitFor(() => expect(router.state.location.search).toEqual({ side: "dwh" }));
  });

  test("an empty filter result offers the reset, which keeps the side", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/data-sources?side=dwh&q=nichtda",
      workspace: workspace(),
      session: EXPERT,
    });
    expect(await screen.findByText("Keine Tabelle passt zu diesen Filtern.")).toBeTruthy();
    await user.click(
      screen.getAllByRole("button", { name: "Filter zurücksetzen" }).at(-1) as HTMLElement,
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ side: "dwh" }));
    expect(await screen.findByRole("table", { name: "Datenquellen" })).toBeTruthy();
  });

  test("„Tabellenliste herunterladen (.xlsx)“ is the import template of the ref", async () => {
    await renderApp({ url: "/r/main/e/data-sources", workspace: workspace(), session: EXPERT });
    await screen.findByRole("table", { name: "Datenquellen" });
    const link = screen.getByRole("link", { name: "Tabellenliste herunterladen (.xlsx)" });
    expect(link.getAttribute("href")).toBe(templateUrl("main", "xlsx", "tables", "de"));
    expect(link.getAttribute("href")).toBe(
      "/api/v1/refs/main/import/template?format=xlsx&locale=de",
    );
    // Experts also import.
    expect(screen.getByRole("button", { name: "Aus Tabelle übernehmen" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Exportieren" })).toBeTruthy();
  });

  test("opened by its address in Management mode: no import, no technical columns, business names", async () => {
    await renderApp({ url: "/r/scenario%2Ferp-2027/e/data-sources", workspace: workspace() });
    const table = await screen.findByRole("table", { name: "Datenquellen" });
    expect(headers(table)).toEqual([
      "Tabelle",
      "System",
      "Bildet ab",
      "Spalten",
      "Geladen in",
      "Befunde",
    ]);
    // Management names a table by what it holds and its system, „<Daten> · <System>“, sorted by
    // that name.
    expect(rows(table).map((row) => row[0])).toEqual([
      "Ausgangsrechnung · ERP",
      "Kundenstamm · ERP",
      "Kundenstamm · Lagerverwaltung (LVS)",
      "Rechnungsposition · ERP",
      "Werke · ERP",
    ]);
    expect(rows(table)[0]?.[1]).toBe("ERP › ERP-Datenbank");
    expect(rows(table)[0]?.[4]).toBe("Rechnungsposition · DWH, Ausgangsrechnung · DWH");
    expect(within(table).queryByText("RECHNUNGSKOPF")).toBeNull();
    const link = screen.getByRole("link", { name: "Tabellenliste herunterladen (.xlsx)" });
    expect(link.getAttribute("href")).toBe(
      templateUrl("scenario/erp-2027", "xlsx", "tables", "de"),
    );
    expect(screen.queryByRole("button", { name: "Aus Tabelle übernehmen" })).toBeNull();
  });
});

describe("the page of a table", () => {
  test("a DWH table: its facts, its loads, joins, KPIs and caveat, its columns", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/data-sources/schema%3Aerp_report.umsatz",
      workspace: workspace(),
      session: EXPERT,
    });
    const columns = await screen.findByRole("table", { name: "Spalten" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "UMSATZ · schema:erp_report.umsatz",
    );
    expect(screen.getByText("Architektur · Datenquellen · DWH-Tabelle")).toBeTruthy();
    expect(document.querySelector("[data-table-facts]")?.textContent).toBe(
      "Schlüssel: RECHNUNG_NR, POS_NR · System: ERP",
    );
    expect(facts()).toEqual([
      ["System", "ERP › ERP-Datenbank · Microsoft SQL Server"],
      ["Datenbank / Schema", "ERPDB · report"],
      ["Rolle", "Fakt (hält Bewegungsdaten)"],
      ["Bildet ab", "Rechnungsposition mit Kopf Ausgangsrechnung"],
      ["Körnung", "Eine Zeile je Rechnungsposition"],
      ["Lädt aus", "RECHNUNGSKOPF · ERPRECHNUNGSPOS · ERP"],
      [
        "Verknüpft mit",
        "DIM_KUNDE über KUNDE_KEY · Rolle RechnungsempfängerDIM_DATUM über DATUM_KEY · Rolle Rechnungsdatum",
      ],
      ["dbt-Modell", "fct_umsatz"],
      ["Kennzahlen", "Nettoumsatz"],
      ["Hinweise", "Gutschriften sind negative Zeilen."],
    ]);
    expect(headers(columns)).toEqual([
      "Spalte",
      "Datentyp",
      "Schlüssel",
      "Verweis auf",
      "Bildet ab",
      "Lädt aus",
      "Hinweise",
      "DSL-Pfad",
    ]);
    expect(rows(columns)).toEqual([
      [
        "RECHNUNG_NR",
        "",
        "ja",
        "",
        "Rechnungsnummer · Ausgangsrechnung",
        "RECHNUNGSKOPF.RECHNUNG_NR",
        "",
        "erp_report.umsatz.rechnung",
      ],
      [
        "POS_NR",
        "",
        "ja",
        "",
        "Position · Rechnungsposition",
        "RECHNUNGSPOS.POS_NR",
        "",
        "erp_report.umsatz.position",
      ],
      [
        "KUNDE_KEY",
        "",
        "",
        "DIM_KUNDE.KUNDE_KEY",
        "Rechnungsempfänger (Rolle)",
        "Schlüssel des DWH",
        "",
        "erp_report.umsatz.kunde_key",
      ],
      [
        "DATUM_KEY",
        "",
        "",
        "DIM_DATUM.DATUM_KEY",
        "Rechnungsdatum (Rolle)",
        "Schlüssel des DWH",
        "",
        "erp_report.umsatz.datum_key",
      ],
      [
        "RECHNUNGSDATUM",
        "DATE",
        "",
        "",
        "Rechnungsdatum · Ausgangsrechnung",
        "RECHNUNGSKOPF.RECHNUNGSDATUM",
        "",
        "erp_report.umsatz.datum",
      ],
      [
        "NETTO",
        "DECIMAL(15,2)",
        "",
        "",
        "Nettowert · Rechnungsposition",
        "RECHNUNGSPOS.NETTO",
        "In der Belegwährung der Rechnung, nicht umgerechnet.",
        "erp_report.umsatz.nettowert",
      ],
    ]);
    expect(screen.getByText("6 Spalten")).toBeTruthy();
    // „Befunde“ counts the findings on the table and its columns (the list's two infos).
    const check = screen.getByRole("complementary", { name: "Befunde" });
    expect(within(check).getByText("2 Hinweise")).toBeTruthy();
    // „Bildet ab“ links the field; „Verweis auf“ and „Lädt aus“ open the other table's page.
    const netto = columns.querySelector<HTMLElement>(
      '[data-column="schema:erp_report.umsatz.nettowert"]',
    );
    if (netto === null) throw new Error("no NETTO");
    expect(within(netto).getByRole("link", { name: "Nettowert" }).getAttribute("href")).toBe(
      "/r/main/e/field%3Arechnungsposition.nettowert",
    );
    await user.click(within(columns).getByRole("link", { name: "DIM_KUNDE.KUNDE_KEY" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/main/e/data-sources/schema%3Aerp_report.dim_kunde"),
    );
    // DIM_KUNDE loads the customer from the warehouse without an interface (C4V-SRC-005).
    await screen.findByRole("table", { name: "Spalten" });
    expect(facts().find(([name]) => name === "Geladen über")).toEqual([
      "Geladen über",
      "ohne Schnittstelle",
    ]);
  });

  test("a source table: where it loads into; Management mode hides the technical parts and names in business words", async () => {
    await renderApp({
      url: "/r/main/e/data-sources/schema%3Aerp_dbo.rechnungskopf",
      workspace: workspace(),
    });
    const columns = await screen.findByRole("table", { name: "Spalten" });
    // Management names the table, its columns and the tables it names in business words.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ausgangsrechnung · ERP");
    expect(document.querySelector("[data-table-facts]")?.textContent).toBe(
      "Schlüssel: Rechnungsnummer · System: ERP",
    );
    expect(rows(columns).map((row) => row[0])).toEqual([
      "Rechnungsnummer",
      "Rechnungsdatum",
      "Rechnungsempfänger",
    ]);
    expect(screen.getByText("Architektur · Datenquellen · Quelltabelle")).toBeTruthy();
    expect(facts().map(([name]) => name)).toEqual([
      "System",
      "Rolle",
      "Bildet ab",
      "Körnung",
      "Geladen in",
      "Verknüpft mit",
    ]);
    expect(facts().find(([name]) => name === "Geladen in")?.[1]).toBe(
      "Rechnungsposition · DWHAusgangsrechnung · DWH",
    );
    expect(facts().find(([name]) => name === "Verknüpft mit")?.[1]).toBe(
      "Kundenstamm · ERP über Rechnungsempfänger · Rolle Rechnungsempfänger",
    );
    expect(headers(columns)).toEqual([
      "Spalte",
      "Schlüssel",
      "Verweis auf",
      "Bildet ab",
      "Lädt aus",
      "Hinweise",
    ]);
    expect(screen.queryByRole("button", { name: "Im Editor öffnen" })).toBeNull();
  });

  test("a table's element page sends to its page; an unknown key reads „not found“", async () => {
    const { router } = await renderApp({
      url: "/r/main/e/schema%3Aerp_dbo.rechnungskopf",
      workspace: workspace(),
      session: EXPERT,
    });
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/main/e/data-sources/schema%3Aerp_dbo.rechnungskopf"),
    );
    expect(await screen.findByRole("table", { name: "Spalten" })).toBeTruthy();
  });

  test("an unknown table reads „not found“", async () => {
    await renderApp({
      url: "/r/main/e/data-sources/schema%3Aerp_dbo.nichtda",
      workspace: workspace(),
      session: EXPERT,
    });
    expect(await screen.findByText("Dieses Element gibt es in diesem Stand nicht.")).toBeTruthy();
  });
});

describe("business words in Management mode", () => {
  test("a DWH table, its columns and the columns it names; Key-User mode keeps the physical names", async () => {
    const management = await renderApp({
      url: "/r/main/e/data-sources/schema%3Aerp_report.umsatz",
      workspace: workspace(),
    });
    const columns = await screen.findByRole("table", { name: "Spalten" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Rechnungsposition · DWH");
    expect(document.title).toBe("Rechnungsposition · DWH · C4visual");
    expect(facts().find(([name]) => name === "Lädt aus")?.[1]).toBe(
      "Ausgangsrechnung · ERPRechnungsposition · ERP",
    );
    expect(facts().find(([name]) => name === "Verknüpft mit")?.[1]).toBe(
      "Kundenstamm · DWH über Rechnungsempfänger · Rolle Rechnungsempfänger" +
        "Kalender · DWH über Rechnungsdatum · Rolle Rechnungsdatum",
    );
    // A column by the field it maps; a column of another table with that table („Verweis auf“,
    // „Lädt aus“); a surrogate key maps nothing and keeps its physical name.
    expect(rows(columns).map((row) => [row[0], row[2], row[4]])).toEqual([
      ["Rechnungsnummer", "", "Rechnungsnummer · Ausgangsrechnung · ERP"],
      ["Position", "", "Position · Rechnungsposition · ERP"],
      ["Rechnungsempfänger", "KUNDE_KEY · Kundenstamm · DWH", "Schlüssel des DWH"],
      ["Rechnungsdatum", "DATUM_KEY · Kalender · DWH", "Schlüssel des DWH"],
      ["Rechnungsdatum", "", "Rechnungsdatum · Ausgangsrechnung · ERP"],
      ["Nettowert", "", "Nettowert · Rechnungsposition · ERP"],
    ]);
    expect(
      within(columns)
        .getByRole("link", { name: "KUNDE_KEY · Kundenstamm · DWH" })
        .getAttribute("href"),
    ).toBe("/r/main/e/data-sources/schema%3Aerp_report.dim_kunde");
    management.unmount();

    await renderApp({
      url: "/r/main/e/data-sources/schema%3Aerp_report.umsatz",
      workspace: workspace(),
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    });
    const physical = await screen.findByRole("table", { name: "Spalten" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("UMSATZ");
    expect(rows(physical)[0]?.[0]).toBe("RECHNUNG_NR");
  });

  test("the list sorts and finds tables by their business name", async () => {
    await renderApp({ url: "/r/main/e/data-sources?side=dwh&q=kalender", workspace: workspace() });
    const table = await screen.findByRole("table", { name: "Datenquellen" });
    expect(rows(table).map((row) => row[0])).toEqual(["Kalender · DWH"]);
  });
});

describe("in English", () => {
  test("the list and a table page", async () => {
    const { user } = await renderApp({
      url: "/r/main/e/data-sources?side=dwh",
      workspace: workspace(),
      session: EXPERT,
      locale: "en",
    });
    const table = await screen.findByRole("table", { name: "Data sources" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Data sources");
    expect(screen.getByRole("link", { name: "Download the table list (.xlsx)" })).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Tables" }))
        .getAllByRole("button")
        .map((side) => side.textContent),
    ).toEqual(["Source systems", "DWH"]);
    expect(screen.getByText("5 tables in 1 DWH · 21 columns")).toBeTruthy();
    await user.click(within(table).getByRole("link", { name: "UMSATZ" }));
    expect(await screen.findByText("Architecture · Data sources · DWH table")).toBeTruthy();
    expect(facts().map(([name]) => name)).toEqual([
      "System",
      "Database / schema",
      "Role",
      "Maps",
      "Grain",
      "Loads from",
      "Joined with",
      "dbt model",
      "KPIs",
      "Caveats",
    ]);
  });
});
