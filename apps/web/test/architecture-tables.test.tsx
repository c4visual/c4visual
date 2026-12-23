// The two tables of "Architektur": the interface catalogue (`/r/$ref/e/interfaces`) and
// the process × system matrix (`/r/$ref/e/process-matrix`): the tabs, the filters in the URL, the
// links, the Expert additions, the empty states, de and en, and the CSV of the shown rows.

import { compile } from "@c4visual/engine";
import {
  deriveInterfaceCatalog,
  deriveProcessSystemMatrix,
  filterInterfaceCatalog,
  filterProcessSystemMatrix,
  tableCsv,
} from "@c4visual/views";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { interfaceCsvRows, processMatrixCsvRows } from "../src/features/catalog/table-texts";
import {
  interfacesFilter,
  interfacesFiltered,
  interfacesSearch,
  MAX_TEXT,
  parseInterfacesSearch,
  parseProcessMatrixSearch,
  processMatrixFilter,
} from "../src/features/catalog/tables-search";
import { landscapeKpis } from "../src/features/landscape/kpis";
import {
  parseJourneySystem,
  parseJourneySystemSearch,
} from "../src/features/process-journey/journey-search";
import type { Translate } from "../src/features/views/text";
import { createI18n } from "../src/i18n";
import { fileNamePart } from "../src/lib/download";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { currentPath, renderApp } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

function plain(locale: "de" | "en"): Translate {
  const i18n = createI18n(locale);
  return (key, options) => String(i18n.t(key as never, { ...options } as never));
}

/**
 * Catches the files a page saves: jsdom has no object URLs and follows no download link. Each
 * file's text keeps its byte order mark.
 */
function captureDownloads() {
  const files: { name: string; type: string; text: Promise<string> }[] = [];
  let blob: Blob | undefined;
  const url = URL as unknown as Record<string, unknown>;
  url.createObjectURL = (value: Blob) => {
    blob = value;
    return "blob:test";
  };
  url.revokeObjectURL = () => undefined;
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    if (blob !== undefined) {
      files.push({ name: this.download, type: blob.type, text: blobText(blob) });
    }
  });
  return {
    files,
    restore: () => {
      click.mockRestore();
      delete url.createObjectURL;
      delete url.revokeObjectURL;
    },
  };
}

/** The UTF-8 text of a blob, the byte order mark kept as U+FEFF. */
function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(new TextDecoder("utf-8", { ignoreBOM: true }).decode(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function rows(table: HTMLElement, attribute: string): string[] {
  return [...table.querySelectorAll(`tbody tr[${attribute}]`)].map(
    (row) => row.getAttribute(attribute) ?? "",
  );
}

describe("search params of the tables", () => {
  test("interfaces: well-formed params stay, the rest is dropped", () => {
    expect(
      interfacesSearch(
        parseInterfacesSearch({
          q: "erp",
          from: "element:erp",
          to: "element:mes",
          department: "org:it",
          manual: true,
          findings: "true",
          local: true,
        }),
      ),
    ).toEqual({
      q: "erp",
      from: "element:erp",
      to: "element:mes",
      department: "org:it",
      manual: true,
      findings: true,
      local: true,
    });
    expect(
      interfacesSearch(
        parseInterfacesSearch({
          q: 7,
          from: "org:it",
          to: "erp",
          department: "element:erp",
          manual: "yes",
          findings: false,
          local: 1,
          other: "x",
        }),
      ),
    ).toEqual({});
    expect(interfacesSearch({ q: "   " })).toEqual({});
    expect(interfacesFiltered({})).toBe(false);
    expect(interfacesFiltered({ q: "" })).toBe(false);
    expect(interfacesFiltered({ local: true })).toBe(true);
  });

  test("the URL's params are the filter of the catalogue", () => {
    expect(interfacesFilter({ q: "erp", from: "element:erp", manual: true })).toEqual({
      text: "erp",
      from: "element:erp",
      manual: true,
    });
    expect(interfacesFilter({})).toEqual({});
    expect(processMatrixFilter(parseProcessMatrixSearch({ department: "org:einkauf" }))).toEqual({
      department: "org:einkauf",
    });
    expect(processMatrixFilter(parseProcessMatrixSearch({ department: "einkauf" }))).toEqual({});
  });

  test("the journey's system: an element key or none", () => {
    expect(parseJourneySystem("element:erp")).toBe("element:erp");
    expect(parseJourneySystem("none")).toBe("none");
    expect(parseJourneySystem("process:o2c")).toBeUndefined();
    expect(parseJourneySystem("nope")).toBeUndefined();
    expect(parseJourneySystem(undefined)).toBeUndefined();
    // An invalid value stays as `undefined`, so the router drops the raw one.
    expect(parseJourneySystemSearch({ system: "element:erp" })).toStrictEqual({
      system: "element:erp",
    });
    for (const system of ["nope", "process:o2c", 3, undefined]) {
      const search = parseJourneySystemSearch({ system });
      expect(search).toStrictEqual({ system: undefined });
      expect(Object.hasOwn(search, "system")).toBe(true);
    }
  });

  test("a ref as part of a file name", () => {
    expect(fileNamePart("main")).toBe("main");
    expect(fileNamePart("scenario/erp-2027")).toBe("scenario-erp-2027");
    expect(fileNamePart("snapshot/ist 2026/q4")).toBe("snapshot-ist-2026-q4");
  });
});

describe("CSV rows of the tables", () => {
  test("interfaces: the table's columns in the page's language; Experts get path and source", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const catalog = deriveInterfaceCatalog(model, diagnostics, new Intl.Collator("de").compare);
    // The counts are the landscape's KPIs.
    const kpis = landscapeKpis(model, diagnostics);
    expect(catalog.rows).toHaveLength(kpis.interfaces.total);
    expect(catalog.rows.filter((row) => row.manual)).toHaveLength(kpis.manual);

    const local = filterInterfaceCatalog(catalog, { local: true });
    expect(interfaceCsvRows(plain("de"), model, local, false)).toEqual([
      [
        "Name",
        "Von",
        "Nach",
        "Daten",
        "Art",
        "Format",
        "Auslöser",
        "Richtung",
        "Eigentümer / Abteilung",
        "Befunde",
      ],
      [
        "Umsätze je Lieferant",
        "ERP",
        "Lieferantenbewertung.xlsx",
        "Lieferantenstamm",
        "manuell",
        "Excel (XLSX)",
        "Manuell",
        "einseitig",
        "Einkauf (lokal)",
        "1 Warnung, 1 Hinweis",
      ],
    ]);
    const scheduled = filterInterfaceCatalog(catalog, { text: "erp_mes_fa" });
    const [header, row] = interfaceCsvRows(plain("en"), model, scheduled, true);
    expect(header?.slice(-2)).toEqual(["DSL path", "Source"]);
    expect(row?.slice(1, 9)).toEqual([
      "ERP",
      "MES",
      "Fertigungsauftrag, Materialstamm, Arbeitsplan, Stückliste · Fertigungsstückliste",
      "REST",
      "JSON",
      "Scheduled: alle 15 Minuten",
      "one way",
      "IT",
    ]);
    expect(row?.at(-2)).toBe("erp_mes_fa");
    expect(row?.at(-1)).toMatch(/^catalog\/interfaces\.c4v:\d+$/);
  });

  test("an element name that starts like a formula never runs in Excel (ADR-0032)", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const [first] = deriveInterfaceCatalog(model, diagnostics).rows;
    if (first === undefined) throw new Error("no interface");
    const csv = tableCsv(
      interfaceCsvRows(
        plain("de"),
        model,
        [{ ...first, name: '=HYPERLINK("http://x";"y")' }],
        false,
      ),
    );
    expect(csv.startsWith("\uFEFFName;Von;")).toBe(true);
    expect(csv).toContain('\r\n"\'=HYPERLINK(""http://x"";""y"")";');
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  test("the matrix: department, process, steps, one column per system, ohne IT, totals", async () => {
    const compiled = await exampleCompiled();
    const matrix = deriveProcessSystemMatrix(
      compiled.model,
      { stepSequences: compiled.stepSequences },
      new Intl.Collator("de").compare,
    );
    expect(processMatrixCsvRows(plain("de"), compiled.model, matrix, false)).toEqual([
      [
        "Abteilung",
        "Prozess",
        "Schritte",
        "CRM",
        "EDI-Konverter",
        "ERP",
        "Lagerverwaltung (LVS)",
        "MES",
        "ohne IT",
        "Systeme",
      ],
      ["Einkauf", "Procure-to-Pay", "6", "", "1", "3", "1", "", "1", "3"],
      ["Logistik", "Ware annehmen und einlagern", "2", "", "", "", "2", "", "", "1"],
      ["Produktion", "Plan-to-Produce", "4", "", "", "2", "", "2", "", "2"],
      ["Vertrieb", "Order-to-Cash", "6", "1", "", "3", "2", "", "", "3"],
      ["In Prozessen", "", "", "1", "1", "3", "3", "1", "1", ""],
    ]);
    // A department without steps on no system has no "ohne IT" column; Experts get the paths.
    const vertrieb = filterProcessSystemMatrix(matrix, { department: "org:vertrieb" });
    expect(processMatrixCsvRows(plain("en"), compiled.model, vertrieb, true)).toEqual([
      [
        "Department",
        "Process",
        "Steps",
        "CRM (crm)",
        "ERP (erp)",
        "Lagerverwaltung (LVS) (wms)",
        "Systems",
      ],
      ["Vertrieb", "Order-to-Cash (o2c)", "6", "1", "3", "2", "3"],
      ["In processes", "", "", "1", "1", "1", ""],
    ]);
  });
});

describe("Architektur tabs", () => {
  test("Überblick | Schnittstellen | Prozesse × Systeme, each its own route", async () => {
    const { user, router } = await renderApp({ url: "/r/main/e", workspace: await workspace() });
    const tabs = screen.getByRole("group", { name: "Architektur" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => [tab.textContent, tab.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Überblick", "true"],
      ["Schnittstellen", "false"],
      ["Prozesse × Systeme", "false"],
    ]);
    // The catalog stays under the tabs.
    expect(await screen.findByRole("complementary", { name: "Katalog" })).toBeTruthy();

    await user.click(within(tabs).getByRole("button", { name: "Schnittstellen" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/interfaces"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Schnittstellen");
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(
      within(nav).getByRole("link", { name: "Architektur" }).getAttribute("aria-current"),
    ).toBe("page");

    await user.click(
      within(screen.getByRole("group", { name: "Architektur" })).getByRole("button", {
        name: "Prozesse × Systeme",
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/process-matrix"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Prozesse × Systeme");

    await user.click(
      within(screen.getByRole("group", { name: "Architektur" })).getByRole("button", {
        name: "Überblick",
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e"));
  });

  test("the command palette opens both tables", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      workspace: await workspace(),
    });
    await user.keyboard("{Control>}k{/Control}");
    await user.click(
      within(screen.getByRole("dialog", { name: "Befehlspalette" })).getByRole("option", {
        name: /^Schnittstellen/,
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/interfaces"));
    await user.keyboard("{Control>}k{/Control}");
    await user.click(
      within(screen.getByRole("dialog", { name: "Befehlspalette" })).getByRole("option", {
        name: /^Prozesse × Systeme/,
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/process-matrix"));
  });
});

describe("Schnittstellen", () => {
  test("lists every interface by name with its endpoints, data, means, owner and findings", async () => {
    await renderApp({ url: "/r/main/e/interfaces", workspace: await workspace() });
    const table = await screen.findByRole("table", { name: "Schnittstellen" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "Name",
      "Von",
      "Nach",
      "Daten",
      "Art",
      "Format",
      "Auslöser",
      "Richtung",
      "Eigentümer / Abteilung",
      "Befunde",
    ]);
    const keys = rows(table, "data-interface");
    expect(keys).toHaveLength(20);
    expect(keys.slice(0, 2)).toEqual(["interface:erp_webshop_preise", "interface:bde_mes"]);
    expect(screen.getByText("20 Schnittstellen · 2 manuell")).toBeTruthy();

    const row = table.querySelector<HTMLElement>('[data-interface="interface:erp_mes_fa"]');
    if (row === null) throw new Error("no row");
    const cells = [...row.querySelectorAll("td")].map((cell) => cell.textContent);
    expect(cells).toEqual([
      "Fertigungsaufträge",
      "ERP",
      "MES",
      "Fertigungsauftrag, Materialstamm, Arbeitsplan, Stückliste · Fertigungsstückliste",
      "REST",
      "JSON",
      "Zeitgesteuert: alle 15 Minuten",
      "einseitig",
      "IT",
      "",
    ]);
    // Name and endpoints link to the element pages.
    expect(
      within(row)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/r/main/e/interface%3Aerp_mes_fa",
      "/r/main/e/element%3Aerp",
      "/r/main/e/element%3Ames",
    ]);

    // A manual, local interface: the neutral chip, the local marker, its findings as chips.
    const local = table.querySelector<HTMLElement>(
      '[data-interface="interface:einkauf.erp_bewertung"]',
    );
    if (local === null) throw new Error("no local row");
    expect(within(local).getByText("manuell").getAttribute("data-tone")).toBe("neutral");
    expect(within(local).getByText("lokal").getAttribute("data-tone")).toBe("warning");
    expect(within(local).getByText("1 Warnung").getAttribute("data-tone")).toBe("warning");
    expect(within(local).getByText("1 Hinweis").getAttribute("data-tone")).toBe("info");
    // A catalog interface without an owner says so; no technical ids outside Expert mode.
    const cnc = table.querySelector<HTMLElement>('[data-interface="interface:cnc_01_edge"]');
    expect(cnc?.textContent).toContain("Katalog");
    expect(table.textContent).not.toContain("erp_mes_fa");
    expect(table.textContent).not.toContain(".c4v");
  });

  test("the filters narrow the rows and live in the URL", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/interfaces",
      workspace: await workspace(),
    });
    const table = () => screen.getByRole("table", { name: "Schnittstellen" });
    await screen.findByRole("table", { name: "Schnittstellen" });

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(screen.getByRole("checkbox", { name: "Nur manuelle" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ manual: true }));
    expect(rows(table(), "data-interface")).toEqual([
      "interface:erp_webshop_preise",
      "interface:einkauf.erp_bewertung",
    ]);
    expect(screen.getByText("2 von 20 Schnittstellen · 2 manuell")).toBeTruthy();

    await user.click(screen.getByRole("checkbox", { name: "Nur lokale" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ manual: true, local: true }),
    );
    expect(rows(table(), "data-interface")).toEqual(["interface:einkauf.erp_bewertung"]);

    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(rows(table(), "data-interface")).toHaveLength(20);
    expect(screen.queryByRole("button", { name: "Filter zurücksetzen" })).toBeNull();
    // The reset button went with the last filter: focus is back on the trigger.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filter" }));

    // Von and Nach offer the systems interfaces start and end at; the department its owners.
    await user.selectOptions(screen.getByRole("combobox", { name: "Von" }), "element:wms");
    await waitFor(() => expect(router.state.location.search).toEqual({ from: "element:wms" }));
    expect(rows(table(), "data-interface")).toEqual([
      "interface:wms_spedition",
      "interface:wms_erp",
    ]);
    await user.selectOptions(screen.getByRole("combobox", { name: "Nach" }), "element:erp");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ from: "element:wms", to: "element:erp" }),
    );
    expect(rows(table(), "data-interface")).toEqual(["interface:wms_erp"]);
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));

    await user.selectOptions(screen.getByRole("combobox", { name: "Abteilung" }), "org:logistik");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ department: "org:logistik" }),
    );
    expect(rows(table(), "data-interface")).toEqual(["interface:wms_spedition"]);
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));

    await user.click(screen.getByRole("checkbox", { name: "Nur mit Befunden" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ findings: true }));
    expect(rows(table(), "data-interface")).toEqual([
      "interface:erp_webshop_preise",
      "interface:sps_erp_direkt",
      "interface:einkauf.erp_bewertung",
    ]);
  });

  test("the search finds names, systems and data; nothing found says so and resets", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/e/interfaces?q=edifact",
      workspace: await workspace(),
    });
    const table = await screen.findByRole("table", { name: "Schnittstellen" });
    const field = screen.getByRole("searchbox", { name: "Suchen: Name, System, Daten" });
    expect((field as HTMLInputElement).value).toBe("edifact");
    expect(rows(table, "data-interface")).toEqual([
      "interface:edi_lieferant_bestellung",
      "interface:erp_kunde_lieferavis",
    ]);

    await user.clear(field);
    await user.paste("gibt es nicht");
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "gibt es nicht" }));
    expect(screen.queryByRole("table", { name: "Schnittstellen" })).toBeNull();
    expect(screen.getByText("Keine Schnittstelle passt zu diesen Filtern.")).toBeTruthy();
    expect(screen.getByText("0 von 20 Schnittstellen")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Exportieren" })).toHaveProperty("disabled", true);

    // The reset under the message clears the field too.
    const reset = screen.getAllByRole("button", { name: "Filter zurücksetzen" });
    await user.click(reset[reset.length - 1] as HTMLElement);
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect((field as HTMLInputElement).value).toBe("");
    expect(
      rows(screen.getByRole("table", { name: "Schnittstellen" }), "data-interface"),
    ).toHaveLength(20);

    // What the Daten column shows is found: an attribute group by its Stammdaten object's name.
    await user.click(field);
    await user.paste("Kundenstamm");
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "Kundenstamm" }));
    const found = screen.getByRole("table", { name: "Schnittstellen" });
    expect(rows(found, "data-interface")).toEqual([
      "interface:erp_crm_kunde",
      "interface:crm_erp_kunde",
    ]);
    expect(found.textContent).toContain("Kundenstamm · Kontakt- und Vertriebsdaten");

    // The field takes no more than the URL keeps, so a long text never empties it.
    expect((field as HTMLInputElement).maxLength).toBe(MAX_TEXT);
    await user.clear(field);
    await user.paste("x".repeat(MAX_TEXT + 50));
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "x".repeat(MAX_TEXT) }));
    expect((field as HTMLInputElement).value).toBe("x".repeat(MAX_TEXT));
  });

  test("Experts also see the DSL path and the source link; the CSV holds the shown rows", async () => {
    const downloads = captureDownloads();
    const { user } = await renderApp({
      url: "/r/main/e/interfaces?local=true",
      workspace: await workspace(),
    });
    await screen.findByRole("table", { name: "Schnittstellen" });
    await user.click(screen.getByRole("button", { name: "Expert" }));
    const table = screen.getByRole("table", { name: "Schnittstellen" });
    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent)
          .slice(-2),
      ).toEqual(["DSL-Pfad", "Quelle"]),
    );
    const row = table.querySelector<HTMLElement>(
      '[data-interface="interface:einkauf.erp_bewertung"]',
    );
    if (row === null) throw new Error("no row");
    const path = within(row).getByText("einkauf.erp_bewertung");
    expect(path.className).toContain("font-mono");
    const source = within(row).getByRole("link", { name: /^departments\/einkauf\/.+\.c4v:\d+$/ });
    expect(source.getAttribute("href")).toMatch(
      /^\/r\/main\/editor\?file=departments%2Feinkauf%2F/,
    );
    // The path and the source wrap after a dot or slash instead of staying on one line.
    const sourceCell = source.closest("td");
    const pathCell = path.closest("td");
    expect(sourceCell?.className).not.toContain("whitespace-nowrap");
    expect(pathCell?.className).not.toContain("whitespace-nowrap");
    expect(sourceCell?.querySelectorAll("wbr").length ?? 0).toBeGreaterThan(0);
    expect(pathCell?.querySelectorAll("wbr").length ?? 0).toBeGreaterThan(0);
    // The finding codes are the chips' tooltip.
    expect(row.querySelector('[title="C4V-IF-002, C4V-LOC-001"]')).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Exportieren" }));
    await user.click(screen.getByRole("menuitem", { name: "CSV (.csv)" }));
    downloads.restore();
    expect(downloads.files).toHaveLength(1);
    expect(downloads.files[0]?.name).toMatch(/^schnittstellen-main-\d{4}-\d{2}-\d{2}\.csv$/u);
    expect(downloads.files[0]?.type).toBe("text/csv;charset=utf-8");
    // The byte order mark Excel needs comes first; then the header and the one shown row.
    const lines = (await downloads.files[0]?.text)?.split("\r\n") ?? [];
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      "\uFEFFName;Von;Nach;Daten;Art;Format;Auslöser;Richtung;Eigentümer / Abteilung;Befunde;DSL-Pfad;Quelle",
    );
    // A cell that holds a comma is quoted (ADR-0032, update of 2026-12-08).
    expect(lines[1]).toMatch(
      /^Umsätze je Lieferant;ERP;Lieferantenbewertung\.xlsx;Lieferantenstamm;manuell;Excel \(XLSX\);Manuell;einseitig;Einkauf \(lokal\);"1 Warnung, 1 Hinweis";einkauf\.erp_bewertung;departments\/einkauf\/.+\.c4v:\d+$/,
    );
    expect(lines[2]).toBe("");
  });

  test("in English", async () => {
    const { user } = await renderApp({
      url: "/r/main/e/interfaces?manual=true",
      workspace: await workspace(),
      locale: "en",
    });
    const table = await screen.findByRole("table", { name: "Interfaces" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Interfaces");
    expect(screen.getByText("2 of 20 interfaces · 2 manual")).toBeTruthy();
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "Name",
      "From",
      "To",
      "Data",
      "Type",
      "Format",
      "Trigger",
      "Direction",
      "Owner / department",
      "Findings",
    ]);
    const row = table.querySelector('[data-interface="interface:erp_webshop_preise"]');
    expect([...(row?.querySelectorAll("td") ?? [])].map((cell) => cell.textContent)).toEqual([
      "Artikel und Preise (Excel-Export)",
      "ERP",
      "Ersatzteil-Webshop",
      "Materialstamm · Vertriebsdaten",
      "manual",
      "Excel (XLSX)",
      "Manual",
      "one way",
      "Vertrieb",
      "1 info",
    ]);
    await user.click(screen.getByRole("button", { name: "Filters · 1" }));
    expect(screen.getByRole("checkbox", { name: "Manual only" })).toHaveProperty("checked", true);
    expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Architecture" }))
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual(["Overview", "Interfaces", "Processes × systems"]);
  });

  test("a model without interfaces says so in plain words", async () => {
    const files = new Map(
      [...EXAMPLE_FILES].filter(
        ([path]) => path === "c4visual.json" || path === "catalog/organization.c4v",
      ),
    );
    await renderApp({
      url: "/r/main/e/interfaces",
      workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
    });
    expect(
      await screen.findByText("Dieser Stand beschreibt noch keine Schnittstellen."),
    ).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Exportieren" })).toHaveProperty("disabled", true);
  });
});

/**
 * „Prozesse × Systeme“ with a row per process, as the design draws it: the example has more systems
 * than processes, so the systems go down unless the user chose (matrix-axes.test).
 */
function processesDown(): void {
  localStorage.setItem("c4v.matrixRows.processMatrix.u-dirk", "processes");
}

describe("Prozesse × Systeme", () => {
  test("rows per department, a column per system, step counts that open the journey", async () => {
    processesDown();
    await renderApp({ url: "/r/main/e/process-matrix", workspace: await workspace() });
    const table = await screen.findByRole("table", { name: "Prozesse × Systeme" });
    expect(screen.getByText("4 Prozesse · 5 Systeme")).toBeTruthy();
    // Catalog systems by name, each with its total; then "ohne IT".
    expect([...table.querySelectorAll("thead th")].map((header) => header.textContent)).toEqual([
      "Prozess",
      "CRM · in 1 Prozess",
      "EDI-Konverter · in 1 Prozess",
      "ERP · in 3 Prozessen",
      "Lagerverwaltung (LVS) · in 3 Prozessen",
      "MES · in 1 Prozess",
      "ohne IT",
    ]);
    expect(within(table).getByRole("link", { name: "ERP" }).getAttribute("href")).toBe(
      "/r/main/e/element%3Aerp",
    );
    // Grouped by the owning department.
    expect(
      [...table.querySelectorAll("tbody tr")].map(
        (row) => row.getAttribute("data-department") ?? row.getAttribute("data-row"),
      ),
    ).toEqual([
      "org:einkauf",
      "process:p2p",
      "org:logistik",
      "process:ware_annehmen",
      "org:produktion",
      "process:plan_to_produce",
      "org:vertrieb",
      "process:o2c",
    ]);
    expect(table.querySelector('[data-department="org:einkauf"]')?.textContent).toBe("Einkauf");

    const p2p = table.querySelector<HTMLElement>('[data-row="process:p2p"]');
    if (p2p === null) throw new Error("no row");
    // A row heading is the name; its totals are on hover and for screen readers.
    expect(p2p.querySelector("th")?.textContent).toBe("Procure-to-Pay · 6 Schritte · 3 Systeme");
    expect(p2p.querySelector("th")?.getAttribute("title")).toBe(
      "Procure-to-Pay · 6 Schritte · 3 Systeme",
    );
    expect(within(p2p).getByRole("link", { name: "Procure-to-Pay" }).getAttribute("href")).toBe(
      "/r/main/process/p2p",
    );
    expect([...p2p.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual([
      "",
      "1",
      "3",
      "1",
      "",
      "1",
    ]);
    // A cell names its steps and the modules that roll up, and opens the journey with them.
    const erp = within(p2p).getByRole("link", {
      name: "Procure-to-Pay · ERP: 3 Schritte (Einkauf & Materialwirtschaft, Finanzbuchhaltung, Produktionsplanung (PPS))",
    });
    expect(erp.textContent).toBe("3");
    expect(erp.getAttribute("href")).toBe("/r/main/process/p2p?system=element%3Aerp");
    expect(erp.getAttribute("title")).toBe(erp.getAttribute("aria-label"));
    const edi = within(p2p).getByRole("link", {
      name: "Procure-to-Pay · EDI-Konverter: 1 Schritt",
    });
    expect(edi.getAttribute("href")).toBe("/r/main/process/p2p?system=element%3Aedi");
    const manual = within(p2p).getByRole("link", { name: "Procure-to-Pay: 1 Schritt ohne IT" });
    expect(manual.getAttribute("href")).toBe("/r/main/process/p2p?system=none");
    // The header and the first column stay while the matrix scrolls in its panel.
    expect(table.parentElement?.className).toContain("overflow-auto");
    expect(table.querySelector("thead th")?.className).toContain("sticky");
    expect(p2p.querySelector("th")?.className).toContain("sticky");
    // No technical ids outside Expert mode.
    expect(table.textContent).not.toContain("plan_to_produce");
  });

  test("the department filter lives in the URL; Experts see the DSL paths; the CSV holds the shown rows", async () => {
    const downloads = captureDownloads();
    processesDown();
    const { user, router } = await renderApp({
      url: "/r/main/e/process-matrix",
      workspace: await workspace(),
    });
    await screen.findByRole("table", { name: "Prozesse × Systeme" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Abteilung" }), "org:produktion");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ department: "org:produktion" }),
    );
    const table = screen.getByRole("table", { name: "Prozesse × Systeme" });
    expect(rows(table, "data-row")).toEqual(["process:plan_to_produce"]);
    expect([...table.querySelectorAll("thead th")].map((header) => header.textContent)).toEqual([
      "Prozess",
      "ERP · in 1 Prozess",
      "MES · in 1 Prozess",
    ]);
    expect(screen.getByText("1 Prozess · 2 Systeme")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Expert" }));
    await waitFor(() =>
      expect(table.querySelector('[data-row="process:plan_to_produce"] th')?.textContent).toBe(
        "Plan-to-Produceplan_to_produce · 4 Schritte · 2 Systeme",
      ),
    );
    // A column heading keeps the name; the id is on hover.
    const erpHead = table.querySelector('thead th[data-system="element:erp"]');
    expect(erpHead?.textContent).toBe("ERP · in 1 Prozess");
    expect(erpHead?.getAttribute("title")).toBe("ERP · erp · in 1 Prozess");

    await user.click(screen.getByRole("button", { name: "Exportieren" }));
    await user.click(screen.getByRole("menuitem", { name: "CSV (.csv)" }));
    downloads.restore();
    expect(downloads.files[0]?.name).toMatch(/^prozesse-systeme-main-\d{4}-\d{2}-\d{2}\.csv$/u);
    expect(await downloads.files[0]?.text).toBe(
      [
        "﻿Abteilung;Prozess;Schritte;ERP (erp);MES (mes);Systeme",
        "Produktion;Plan-to-Produce (plan_to_produce);4;2;2;2",
        "In Prozessen;;;1;1;",
        "",
      ].join("\r\n"),
    );
  });

  test("a department without processes says so and resets; in English", async () => {
    processesDown();
    const { user, router } = await renderApp({
      url: "/r/main/e/process-matrix?department=org%3Ait",
      workspace: await workspace(),
      locale: "en",
    });
    expect(await screen.findByText("No processes are described for IT.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    const table = await screen.findByRole("table", { name: "Processes × systems" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Processes × systems");
    expect(screen.getByText("4 processes · 5 systems")).toBeTruthy();
    expect(table.querySelector('thead th[data-system="element:erp"]')?.textContent).toBe(
      "ERP · in 3 processes",
    );
    expect(table.querySelector('thead th[data-system="none"]')?.textContent).toBe("without IT");
    expect(
      within(table).getByRole("link", { name: "Order-to-Cash · CRM: 1 step" }).getAttribute("href"),
    ).toBe("/r/main/process/o2c?system=element%3Acrm");
    expect(
      screen.getByText(
        "Number = steps of the process on the system · a click opens the journey with these steps",
      ),
    ).toBeTruthy();
  });
});
