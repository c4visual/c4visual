// "Kennzahlen": the sidebar entry and its tabs, the KPI catalogue
// (`/r/$ref/kpis`), the report inventory (`/r/$ref/kpis/reports`) and the page of one KPI or
// report (`/r/$ref/kpis/$key`) on the golden example: rows, filters in the URL, the alias search,
// „Nur ohne Daten“, the Kennzahlenhandbuch link, the Expert additions, the modes and English.

import { compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { elementsOfKind } from "@c4visual/model";
import { deriveMeasureCatalog, filterMeasureCatalog } from "@c4visual/views";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { templateUrl } from "../src/features/import/templates";
import {
  measuresFilter,
  measuresSearch,
  parseMeasuresSearch,
  parseReportsSearch,
  reportsFilter,
  reportsSearch,
} from "../src/features/kpis/kpis-search";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { currentPath, renderApp, session } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

function rows(table: HTMLElement, attribute: string): string[] {
  return [...table.querySelectorAll(`tbody tr[${attribute}]`)].map(
    (row) => row.getAttribute(attribute) ?? "",
  );
}

function cells(table: HTMLElement, selector: string): string[] {
  const row = table.querySelector(selector);
  if (row === null) throw new Error(`no row ${selector}`);
  return [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? "");
}

/** The definition list of a KPI or report page as [label, value] pairs. */
function facts(): [string, string][] {
  return [...document.querySelectorAll("[data-fact]")].map((fact) => [
    fact.querySelector("dt")?.textContent ?? "",
    fact.querySelector("dd")?.textContent ?? "",
  ]);
}

describe("search params of the tabs", () => {
  test("well-formed params stay, the rest is dropped", () => {
    expect(
      measuresSearch(
        parseMeasuresSearch({ q: "umsatz", department: "org:vertrieb", withoutData: "true" }),
      ),
    ).toEqual({ q: "umsatz", department: "org:vertrieb", withoutData: true });
    expect(
      measuresSearch(
        parseMeasuresSearch({ q: 7, department: "element:erp", withoutData: "yes", other: 1 }),
      ),
    ).toEqual({});
    expect(measuresSearch({ q: "  " })).toEqual({});
    expect(reportsSearch(parseReportsSearch({ q: "monat", department: "org:produktion" }))).toEqual(
      { q: "monat", department: "org:produktion" },
    );
    expect(reportsSearch(parseReportsSearch({ department: "produktion" }))).toEqual({});
  });

  test("the URL's params are the tables' filters; „Nur ohne Daten“ drops linked KPIs", async () => {
    expect(measuresFilter({ q: "net", withoutData: true })).toEqual({
      text: "net",
      withoutData: true,
    });
    expect(reportsFilter({ q: "monat", department: "org:produktion" })).toEqual({
      text: "monat",
      department: "org:produktion",
    });
    // Nettoumsatz and Lagerbestand name their data (`from`); Vertrieb's Umsatz does not.
    const { model, diagnostics } = await compiledExample();
    const catalog = deriveMeasureCatalog(model, diagnostics);
    expect(
      filterMeasureCatalog(catalog, measuresFilter({ withoutData: true })).map(
        (row) => row.measure,
      ),
    ).toEqual(["measure:umsatz"]);
  });
});

describe("Kennzahlen in the navigation", () => {
  test("the sidebar entry after Stammdaten; the tabs Kennzahlen | Berichte, each its own route", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      workspace: await workspace(),
    });
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    await user.click(within(nav).getByRole("link", { name: "Kennzahlen" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kennzahlen");
    const tabs = screen.getByRole("group", { name: "Kennzahlen" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => [tab.textContent, tab.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Kennzahlen", "true"],
      ["Berichte", "false"],
      // The example declares physical tables: the coverage report's tab.
      ["Herkunft", "false"],
    ]);

    await user.click(within(tabs).getByRole("button", { name: "Berichte" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis/reports"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Berichte");
    expect(
      within(screen.getByRole("navigation", { name: "Hauptnavigation" }))
        .getByRole("link", { name: "Kennzahlen" })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  test("the command palette opens both tabs", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.click(
      within(screen.getByRole("dialog", { name: "Befehlspalette" })).getByRole("option", {
        name: /^Berichte/,
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis/reports"));
    await user.keyboard("{Control>}k{/Control}");
    await user.click(
      within(screen.getByRole("dialog", { name: "Befehlspalette" })).getByRole("option", {
        name: /^Kennzahlen/,
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis"));
  });
});

describe("the KPI catalogue", () => {
  test("lists the example's KPIs with department, unit, target, reports, data status and findings", async () => {
    await renderApp({ url: "/r/main/kpis", workspace: await workspace() });
    const table = await screen.findByRole("table", { name: "Kennzahlen" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Kennzahl", "Abteilung", "Einheit", "Ziel", "Berichte", "Daten", "Befunde"]);
    expect(rows(table, "data-measure")).toEqual([
      "measure:gutschriftenquote",
      "measure:bestandsmenge",
      "measure:nettoumsatz",
      "measure:umsatz",
    ]);
    expect(cells(table, '[data-measure="measure:nettoumsatz"]')).toEqual([
      "Nettoumsatz",
      "Geschäftsführung",
      "EUR",
      "+5 % gegenüber dem Vorjahr",
      "Monatsbericht Geschäftsführung",
      "verknüpft",
      "1 Warnung",
    ]);
    expect(cells(table, '[data-measure="measure:umsatz"]')).toEqual([
      "Umsatz",
      "Vertrieb",
      "",
      "",
      "Monatsbericht Geschäftsführung",
      "ohne Daten",
      // A chip per severity: C4V-KPI-001 and -008, and C4V-KPI-002 (no data yet).
      "2 Warnungen1 Hinweis",
    ]);
    // „ohne Daten“ is a state, not a finding: text-3, no severity colour.
    const data = table.querySelector('[data-measure="measure:umsatz"] [data-linked]');
    expect(data?.className).toContain("text-text-3");
    // A formula over other KPIs is linked to data (spec 1.1).
    expect(cells(table, '[data-measure="measure:gutschriftenquote"]')[5]).toBe("verknüpft");
    expect(screen.getByText("4 Kennzahlen · 1 ohne Daten")).toBeTruthy();
    // The name opens the KPI page, a report its report page.
    const row = table.querySelector<HTMLElement>('[data-measure="measure:nettoumsatz"]');
    if (row === null) throw new Error("no row");
    expect(within(row).getByRole("link", { name: "Nettoumsatz" }).getAttribute("href")).toBe(
      "/r/main/kpis/measure%3Anettoumsatz",
    );
    expect(
      within(row)
        .getByRole("link", { name: "Monatsbericht Geschäftsführung" })
        .getAttribute("href"),
    ).toBe("/r/main/kpis/report%3Amonatsbericht");
    // DSL paths only in Expert mode.
    expect(within(table).queryByText("nettoumsatz")).toBeNull();
  });

  test("the search finds an alias; the department and „Nur ohne Daten“ live in the URL", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/kpis",
      workspace: await workspace(),
    });
    const table = await screen.findByRole("table", { name: "Kennzahlen" });
    await user.click(screen.getByRole("searchbox", { name: "Suchen: Kennzahl, anderer Name" }));
    await user.paste("Net sales");
    await waitFor(() =>
      expect(rows(screen.getByRole("table", { name: "Kennzahlen" }), "data-measure")).toEqual([
        "measure:nettoumsatz",
      ]),
    );
    expect(router.state.location.search).toEqual({ q: "Net sales" });
    // Nettoumsatz is linked to data: no „ohne Daten“ count.
    expect(screen.getByText("1 von 4 Kennzahlen")).toBeTruthy();

    await user.clear(screen.getByRole("searchbox", { name: "Suchen: Kennzahl, anderer Name" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(rows(table, "data-measure")).toHaveLength(4);

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Abteilung" }), "org:vertrieb");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ department: "org:vertrieb" }),
    );
    expect(rows(screen.getByRole("table", { name: "Kennzahlen" }), "data-measure")).toEqual([
      "measure:umsatz",
    ]);
    await user.click(screen.getByRole("checkbox", { name: "Nur ohne Daten" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        department: "org:vertrieb",
        withoutData: true,
      }),
    );
    // Umsatz has no data: it stays.
    expect(rows(screen.getByRole("table", { name: "Kennzahlen" }), "data-measure")).toEqual([
      "measure:umsatz",
    ]);
  });

  test("nothing found says so and resets", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/kpis?q=gibtsnicht",
      workspace: await workspace(),
    });
    expect(await screen.findByText("Keine Kennzahl passt zu diesen Filtern.")).toBeTruthy();
    await user.click(
      screen.getAllByRole("button", { name: "Filter zurücksetzen" }).at(-1) as HTMLElement,
    );
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(await screen.findByRole("table", { name: "Kennzahlen" })).toBeTruthy();
  });

  test("„Kennzahlenhandbuch herunterladen (.xlsx)“ is the import template of the ref", async () => {
    await renderApp({ url: "/r/main/kpis", workspace: await workspace() });
    await screen.findByRole("table", { name: "Kennzahlen" });
    const link = screen.getByRole("link", { name: "Kennzahlenhandbuch herunterladen (.xlsx)" });
    expect(link.getAttribute("href")).toBe(templateUrl("main", "xlsx", "measures", "de"));
    expect(link.getAttribute("href")).toBe(
      "/api/v1/refs/main/import/template?format=xlsx&locale=de",
    );
    // Management reads and downloads; the import is the Experts'.
    expect(screen.queryByRole("button", { name: "Aus Tabelle übernehmen" })).toBeNull();
  });

  test("Experts also see „Aus Tabelle übernehmen“, the DSL path and the source link", async () => {
    await renderApp({
      url: "/r/main/kpis",
      workspace: await workspace(),
      session: session({ role: "expert" }),
    });
    const table = await screen.findByRole("table", { name: "Kennzahlen" });
    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent)
          .slice(-2),
      ).toEqual(["DSL-Pfad", "Quelle"]),
    );
    expect(screen.getByRole("button", { name: "Aus Tabelle übernehmen" })).toBeTruthy();
    const row = table.querySelector<HTMLElement>('[data-measure="measure:umsatz"]');
    if (row === null) throw new Error("no row");
    expect(within(row).getByText("umsatz").className).toContain("font-mono");
    expect(
      within(row)
        .getByRole("link", { name: /^departments\/vertrieb\/vertrieb\.c4v:\d+$/ })
        .getAttribute("href"),
    ).toMatch(/^\/r\/main\/editor\?file=departments%2Fvertrieb%2Fvertrieb\.c4v/);
    // The finding codes are the chips' tooltip.
    expect(row.querySelector('[title="C4V-KPI-001, C4V-KPI-002, C4V-KPI-008"]')).not.toBeNull();
  });

  test("in English", async () => {
    await renderApp({ url: "/r/main/kpis", workspace: await workspace(), locale: "en" });
    const table = await screen.findByRole("table", { name: "KPIs" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("KPIs");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["KPI", "Department", "Unit", "Target", "Reports", "Data", "Findings"]);
    expect(cells(table, '[data-measure="measure:umsatz"]').slice(5)).toEqual([
      "no data",
      "2 warnings1 info",
    ]);
    expect(screen.getByText("4 KPIs · 1 without data")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download the KPI handbook (.xlsx)" })).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "KPIs" }))
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual(["KPIs", "Reports", "Origin"]);
  });
});

describe("the report inventory", () => {
  test("lists each report with department, tool (lokal), KPIs, recipients and rhythm", async () => {
    await renderApp({ url: "/r/main/kpis/reports", workspace: await workspace() });
    const table = await screen.findByRole("table", { name: "Berichte" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Bericht", "Abteilung", "Werkzeug", "Kennzahlen", "Empfänger", "Rhythmus"]);
    expect(rows(table, "data-report")).toEqual(["report:monatsbericht", "report:schichtbericht"]);
    expect(cells(table, '[data-report="report:monatsbericht"]')).toEqual([
      "Monatsbericht Geschäftsführung",
      "Geschäftsführung",
      "ERP",
      "Nettoumsatz, Umsatz",
      "Geschäftsführer/in, Vertrieb",
      "monatlich, 3. Werktag",
    ]);
    expect(cells(table, '[data-report="report:schichtbericht"]')).toEqual([
      "Schichtbericht",
      "Produktion",
      "Schichtplan.xlsxlokal",
      "",
      "Fertigungsplaner/in, Geschäftsführung",
      "wöchentlich",
    ]);
    expect(screen.getByText("2 Berichte · 1 lokal")).toBeTruthy();
    const row = table.querySelector<HTMLElement>('[data-report="report:monatsbericht"]');
    if (row === null) throw new Error("no row");
    expect(within(row).getByRole("link", { name: "Umsatz" }).getAttribute("href")).toBe(
      "/r/main/kpis/measure%3Aumsatz",
    );
    expect(within(row).getByRole("link", { name: "ERP" }).getAttribute("href")).toBe(
      "/r/main/e/element%3Aerp",
    );
  });

  test("the search and the department live in the URL", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/kpis/reports?department=org%3Aproduktion",
      workspace: await workspace(),
    });
    const table = await screen.findByRole("table", { name: "Berichte" });
    expect(rows(table, "data-report")).toEqual(["report:schichtbericht"]);
    expect(screen.getByText("1 von 2 Berichten · 1 lokal")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter · 1" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Abteilung" }), "");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await user.click(screen.getByRole("searchbox", { name: "Suchen: Bericht, anderer Name" }));
    await user.paste("monats");
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "monats" }));
    expect(rows(screen.getByRole("table", { name: "Berichte" }), "data-report")).toEqual([
      "report:monatsbericht",
    ]);
  });

  test("in English", async () => {
    await renderApp({ url: "/r/main/kpis/reports", workspace: await workspace(), locale: "en" });
    const table = await screen.findByRole("table", { name: "Reports" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Report", "Department", "Tool", "KPIs", "Recipients", "Frequency"]);
    expect(cells(table, '[data-report="report:schichtbericht"]')[2]).toBe("Schichtplan.xlsxlocal");
    expect(screen.getByText("2 reports · 1 local")).toBeTruthy();
  });
});

describe("the page of a KPI or a report", () => {
  test("a KPI page shows aliases, definition, unit, direction, target, owner, reports and findings", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Anettoumsatz",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nettoumsatz"),
    );
    expect(screen.getByText("auch:", { exact: false }).textContent).toBe("auch: Umsatz, Net sales");
    expect(facts()).toEqual([
      ["Definition", "Fakturierter Nettowert nach Gutschriften."],
      ["Einheit", "EUR"],
      ["Richtung", "Höher ist besser"],
      ["Ziel", "+5 % gegenüber dem Vorjahr"],
      ["Verantwortlich", "Geschäftsführung"],
      ["Zeitbezug", "Rechnungsdatum"],
      ["Aufgliederung", "Rechnungsempfänger → BrancheArtikelWährung"],
      ["Filter", "Rechnungsempfänger → Branche ist keiner von SO"],
      ["Berichte", "Monatsbericht Geschäftsführung"],
      ["Hinweise", "Gutschriften mindern den Monat, in dem sie gebucht werden."],
      ["Beispielfragen", "Wie hoch war der Nettoumsatz im letzten Quartal?"],
    ]);
    expect(screen.getByRole("link", { name: "Geschäftsführung" }).getAttribute("href")).toBe(
      "/r/main/e/org%3Ageschaeftsfuehrung",
    );
    expect(
      within(document.querySelector('[data-fact="reports"]') as HTMLElement)
        .getByRole("link", { name: "Monatsbericht Geschäftsführung" })
        .getAttribute("href"),
    ).toBe("/r/main/kpis/report%3Amonatsbericht");
    // The header's actions are secondary buttons with the sidebar's icons.
    for (const [name, icon] of [
      ["Im Datenmodell zeigen", "lucide-database"],
      ["Herkunft als Diagramm", "lucide-gauge"],
    ] as const) {
      const link = screen.getByRole("link", { name });
      expect(link.getAttribute("data-slot")).toBe("button");
      expect(link.querySelector(`svg.${icon}`)).not.toBeNull();
    }
    const findings = screen.getByRole("complementary", { name: "Befunde" });
    expect(findings.querySelector('[data-code="C4V-KPI-008"]')).not.toBeNull();
    // Codes, keys and source only in Expert mode.
    expect(within(findings).queryByText("C4V-KPI-008")).toBeNull();
    expect(screen.queryByText("measure:nettoumsatz")).toBeNull();
  });

  test("a KPI with a formula shows it with each operand as a link", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Agutschriftenquote",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Gutschriftenquote"),
    );
    expect(facts().find(([label]) => label === "Formel")?.[1]).toBe(
      "(Umsatz - Nettoumsatz) / Umsatz * 100",
    );
    const fact = document.querySelector('[data-fact="formula"]') as HTMLElement;
    expect(
      within(fact)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/r/main/kpis/measure%3Aumsatz",
      "/r/main/kpis/measure%3Anettoumsatz",
      "/r/main/kpis/measure%3Aumsatz",
    ]);
  });

  test("an unset field reads „nicht angegeben“; Experts see the key, the codes and the source", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Aumsatz",
      workspace: await workspace(),
      session: session({ role: "expert" }),
    });
    await waitFor(() => expect(screen.getByText("measure:umsatz")).toBeTruthy());
    expect(screen.queryByText("auch:", { exact: false })).toBeNull();
    expect(facts().slice(0, 4)).toEqual([
      ["Definition", "nicht angegeben"],
      ["Einheit", "nicht angegeben"],
      ["Richtung", "nicht angegeben"],
      ["Ziel", "nicht angegeben"],
    ]);
    const findings = screen.getByRole("complementary", { name: "Befunde" });
    expect(within(findings).getByText("C4V-KPI-001")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /^departments\/vertrieb\/vertrieb\.c4v:\d+$/ }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Im Editor öffnen" })).toBeTruthy();
  });

  test("a report page shows tool, KPIs, recipients and rhythm", async () => {
    await renderApp({
      url: "/r/main/kpis/report%3Amonatsbericht",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Monatsbericht Geschäftsführung",
      ),
    );
    expect(facts()).toEqual([
      ["Beschreibung", "Umsatz des Vormonats für die Geschäftsführung und den Vertrieb."],
      ["Verantwortlich", "Geschäftsführung"],
      ["Werkzeug", "ERP"],
      ["Kennzahlen", "Nettoumsatz, Umsatz"],
      ["Empfänger", "Geschäftsführer/in, Vertrieb"],
      ["Rhythmus", "monatlich, 3. Werktag"],
    ]);
    expect(screen.getByRole("link", { name: "Nettoumsatz" }).getAttribute("href")).toBe(
      "/r/main/kpis/measure%3Anettoumsatz",
    );
  });

  test("a report in Excel carries „lokal“ and its finding; in English", async () => {
    await renderApp({
      url: "/r/main/kpis/report%3Aschichtbericht",
      workspace: await workspace(),
      locale: "en",
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Schichtbericht"),
    );
    expect(facts()).toEqual([
      ["Owner", "Produktion"],
      ["Tool", "Schichtplan.xlsxlocal"],
      ["KPIs", "not given"],
      ["Recipients", "Fertigungsplaner/in, Geschäftsführung"],
      ["Frequency", "wöchentlich"],
    ]);
    const findings = screen.getByRole("complementary", { name: "Findings" });
    expect(findings.querySelector('[data-code="C4V-KPI-010"]')).not.toBeNull();
  });

  test("a unit path (`unit <field path>`) reads as its field on the page and in the catalogue", async () => {
    // Nettoumsatz with its unit row by row: the header's currency instead of "EUR".
    const file = "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v";
    const files = new Map(EXAMPLE_FILES);
    files.set(file, (files.get(file) as string).replace('unit "EUR"', "unit rechnung.waehrung"));
    const result = await compile(files);
    const measure = result.model.elements["measure:nettoumsatz"] as { unitPath?: unknown };
    expect(measure.unitPath).toEqual(["field:rechnung.waehrung"]);
    const unitPath = { result, files, commit: EXAMPLE_COMMIT };

    await renderApp({ url: "/r/main/kpis/measure%3Anettoumsatz", workspace: unitPath });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nettoumsatz"),
    );
    expect(facts().find(([label]) => label === "Einheit")).toEqual(["Einheit", "Währung"]);
    cleanup();

    await renderApp({ url: "/r/main/kpis", workspace: unitPath });
    const table = await screen.findByRole("table", { name: "Kennzahlen" });
    expect(cells(table, 'tr[data-measure="measure:nettoumsatz"]')[2]).toBe("Währung");
    cleanup();

    await renderApp({
      url: "/r/main/kpis",
      workspace: unitPath,
      session: session({ role: "expert" }),
    });
    const expert = await screen.findByRole("table", { name: "Kennzahlen" });
    expect(cells(expert, 'tr[data-measure="measure:nettoumsatz"]')[2]).toBe("rechnung.waehrung");
  });

  test("a KPI's element page sends to its KPI page; another key is not found", async () => {
    const { router } = await renderApp({
      url: "/r/main/e/measure%3Anettoumsatz",
      workspace: await workspace(),
    });
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/kpis/measure%3Anettoumsatz"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nettoumsatz");

    await router.navigate({ to: "/r/$ref/kpis/$key", params: { ref: "main", key: "element:erp" } });
    expect(await screen.findByText("Dieses Element gibt es in diesem Stand nicht.")).toBeTruthy();
  });
});

describe("no hard-coded strings", () => {
  /** The ui and enums resources with every string marked: unmarked text is hard-coded or data. */
  function markedI18n() {
    const mark = (node: unknown): unknown =>
      typeof node === "string"
        ? `⟦${node}⟧`
        : Object.fromEntries(
            Object.entries(node as object).map(([key, value]) => [key, mark(value)]),
          );
    const de: LocaleResources = {
      ...resources.de,
      ui: mark(resources.de.ui) as LocaleResources["ui"],
      enums: mark(resources.de.enums) as LocaleResources["enums"],
    };
    const i18n = createInstance();
    i18n.use(initReactI18next);
    void i18n.init({
      resources: { de },
      lng: "de",
      ns: ["ui", "diagnostics", "enums", "glossary"],
      defaultNS: "ui",
      initAsync: false,
      interpolation: { escapeValue: false },
    });
    return i18n;
  }

  /** Texts of the page with a letter that neither come from the resources nor from the model. */
  async function unmarked(): Promise<string[]> {
    const { model } = await compiledExample();
    const data = new Set<string>(["main", "DM", "C4visual"]);
    for (const element of Object.values(model.elements)) data.add(element.name);
    // The writing steps of „Woher kommt die Zahl?“ are named by their BPMN tasks.
    for (const process of elementsOfKind(model, "process")) {
      for (const step of process.steps) if (step.name !== undefined) data.add(step.name);
    }
    for (const measure of elementsOfKind(model, "measure")) {
      for (const value of [measure.description, measure.unit, measure.targetValue])
        if (value !== undefined) data.add(value);
      for (const value of [...measure.caveats, ...measure.questions]) data.add(value);
      data.add(measure.aliases.join(", "));
      // Zeitbezug, Aufgliederung and Filter read the paths' field names and the values.
      const path = (fields: readonly string[]) =>
        fields
          .map((field) => model.elements[field as keyof typeof model.elements]?.name)
          .join(" → ");
      for (const fields of [...(measure.time === undefined ? [] : [measure.time]), ...measure.by])
        data.add(path(fields));
      for (const filter of measure.where) {
        data.add(path(filter.path));
        data.add(filter.values.join(", "));
      }
    }
    for (const report of elementsOfKind(model, "report")) {
      if (report.description !== undefined) data.add(report.description);
      if (report.trigger?.kind === "schedule") data.add(report.trigger.schedule);
    }
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      // A finding's message is the diagnostics namespace's, rendered by diagnostic-text (ADR-0029).
      if (node.parentElement?.closest("[data-code]") != null) continue;
      const text = node.textContent?.trim() ?? "";
      if (/\p{L}/u.test(text) && !text.includes("⟦") && !data.has(text)) found.push(text);
    }
    for (const element of document.body.querySelectorAll("[aria-label], [title], [placeholder]")) {
      for (const attribute of ["aria-label", "title", "placeholder"]) {
        const value = element.getAttribute(attribute);
        if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦") && !data.has(value))
          found.push(value);
      }
    }
    return found;
  }

  test.each([
    ["/r/main/kpis", "table"],
    ["/r/main/kpis/reports", "table"],
    ["/r/main/kpis/origin", "table"],
    ["/r/main/kpis/measure%3Anettoumsatz", "[data-fact]"],
    ["/r/main/kpis/report%3Aschichtbericht", "[data-fact]"],
  ])("%s: every text comes from @c4visual/i18n or the model", async (url, shown) => {
    await renderApp({ url, workspace: await workspace(), i18n: markedI18n() });
    await waitFor(() => expect(document.querySelector(shown)).not.toBeNull());
    expect(await unmarked()).toEqual([]);
    cleanup();
  });
});
