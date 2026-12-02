// The golden example: the Stammdaten tab „Datenmodell“ (the bus matrix with
// its roles under the coverage line, the fields per record; KeyUser and Expert mode, its own
// route, in the palette), „Woher kommt die Zahl?“ on the KPI page (field → system → writing step
// → reports, Management mode in business words, a formula and a KPI without data) and
// „Berichtswesen“ on Architektur's Überblick (the counts and the linked share).

import { compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { type Diagnostic, elementsOfKind, semanticModel } from "@c4visual/model";
import { deriveBusMatrix } from "@c4visual/views";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { originChain } from "../src/features/kpis/origin";
import { linkedShare, reportingOverview } from "../src/features/kpis/reporting-overview";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { currentPath, renderApp, session } from "./helpers";

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

/** The rows of the origin chain as [label, value] pairs. */
function hops(): [string, string][] {
  return [...document.querySelectorAll("[data-hop]")].map((hop) => [
    hop.querySelector("dt")?.textContent ?? "",
    hop.querySelector("dd")?.textContent ?? "",
  ]);
}

function hop(kind: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-hop="${kind}"]`);
  if (element === null) throw new Error(`no hop ${kind}`);
  return element;
}

describe("the tab Datenmodell", () => {
  test("Datenhoheit | Bewegungsdaten | Datenmodell in KeyUser mode; the palette lists it", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/masterdata/transaction-data",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const tabs = await screen.findByRole("group", { name: "Stammdaten" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual(["Datenhoheit", "Bewegungsdaten", "Datenmodell"]);
    await user.click(within(tabs).getByRole("button", { name: "Datenmodell" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/data-model"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Datenmodell");
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    const names = within(dialog)
      .getAllByRole("option")
      .map((option) => option.textContent ?? "");
    const transactions = names.findIndex((name) => name.startsWith("Bewegungsdaten"));
    expect(names[transactions + 1]).toMatch(/^Datenmodell/);
  });

  test("the bus matrix shows the records × dimensions with their roles under the coverage line", async () => {
    const { model } = await compiledExample();
    await renderApp({
      url: "/r/main/masterdata/data-model?view=busMatrix",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const panel = await screen.findByRole("region", { name: "Busmatrix" });
    expect(panel.querySelector("[data-coverage-line]")?.textContent).toBe(
      "4 Kennzahlen · 3 mit Daten verknüpft · 3 mit Definition · 2 mit Zeitbezug",
    );
    const table = within(panel).getByRole("table", { name: "Busmatrix" });
    const expected = deriveBusMatrix(model, semanticModel(model), new Intl.Collator("de").compare);
    // The example's records reach four dimensions, one more than there are records: the
    // dimensions go down (no switch), a column per record.
    expect(
      [...table.querySelectorAll("tbody tr")].map((row) => row.getAttribute("data-column")),
    ).toEqual(["data:kunde", "data:material", "site", "time"]);
    expect([...table.querySelectorAll("thead th")].map((head) => head.textContent)).toEqual([
      "Dimension",
      ...expected.rows.map((row) => row.name),
    ]);
    // A cell names the roles as text.
    const cell = (record: string, column: string) =>
      table.querySelector(`tr[data-column="${column}"] td[data-record="${record}"]`)?.textContent ??
      "";
    expect(cell("data:rechnung", "data:kunde")).toBe("Rechnungsempfänger");
    expect(cell("data:rechnung", "site")).toBe("Lieferwerk");
    expect(cell("data:lagerbestand", "data:material")).toBe("Artikel");
    expect(cell("data:lagerbestand", "data:kunde")).toBe("");
    expect(cell("data:lagerbestand", "time")).toBe("Stichtag");
    // A line reaches its header's dimensions: in one tone, marked on hover and for screen readers.
    const viaHeader = table.querySelector(
      'tr[data-column="data:kunde"] td[data-record="data:rechnungsposition"] [data-role]',
    );
    expect(viaHeader?.textContent).toBe("Rechnungsempfänger (über den Kopf Ausgangsrechnung)");
    expect(viaHeader?.getAttribute("title")).toBe("über den Kopf Ausgangsrechnung");
    expect(viaHeader?.className ?? "").not.toContain("text-text-3");
    expect(within(table).getByRole("link", { name: "Ausgangsrechnung" }).getAttribute("href")).toBe(
      "/r/main/masterdata/rechnung",
    );
    // The fields per record are on its page, not on the matrix; DSL paths only in Expert
    // mode.
    expect(table.querySelector("[data-fields-line]")).toBeNull();
    expect(table.textContent).not.toContain("Felder");
    expect(screen.queryByRole("group", { name: "Zeilen" })).toBeNull();
    expect(screen.queryByText("rechnungsposition")).toBeNull();
  });

  test("Experts also see the DSL paths; English", async () => {
    await renderApp({
      url: "/r/main/masterdata/data-model?view=busMatrix",
      session: EXPERT,
      workspace: await workspace(),
      locale: "en",
    });
    const panel = await screen.findByRole("region", { name: "Bus matrix" });
    expect(panel.querySelector("[data-coverage-line]")?.textContent).toBe(
      "4 KPIs · 3 linked to data · 3 with a definition · 2 with a time field",
    );
    expect(
      [...panel.querySelectorAll("tbody tr th")].map((head) => head.textContent).slice(-2),
    ).toEqual(["Site", "Time"]);
    // A row heading: the name and its small grey id, no source link.
    const customer = panel.querySelector('tr[data-column="data:kunde"] th');
    expect(customer?.querySelector(".font-mono")?.textContent).toBe("kunde");
    expect(panel.querySelector("table")?.textContent).not.toMatch(/.c4v:d+/u);
  });
});

describe("„Woher kommt die Zahl?“ on the KPI page", () => {
  test("Nettoumsatz: field → origin → the writing step → reports", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Anettoumsatz",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const section = await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(hops()).toEqual([
      ["Feld", "Nettowert · Rechnungsposition"],
      ["Entsteht in", "ERP"],
      ["Erfasst in", "Rechnung stellen · Order-to-Cash · Vertrieb · schreibt Ausgangsrechnung"],
      // The example's DWH tables lie in the ERP itself.
      ["Gespeichert in", "im ERP"],
      ["Im DWH", "aus dem DWH im ERP"],
      ["Gezeigt in", "Monatsbericht Geschäftsführung"],
    ]);
    const href = (kind: string, name: string) =>
      within(hop(kind)).getByRole("link", { name }).getAttribute("href");
    expect(href("field", "Nettowert")).toBe("/r/main/e/field%3Arechnungsposition.nettowert");
    expect(href("field", "Rechnungsposition")).toBe("/r/main/masterdata/rechnungsposition");
    expect(href("system", "ERP")).toBe("/r/main/e/element%3Aerp");
    expect(href("steps", "Order-to-Cash")).toBe("/r/main/process/o2c");
    expect(href("steps", "Vertrieb")).toBe("/r/main/e/org%3Avertrieb");
    expect(href("steps", "Ausgangsrechnung")).toBe("/r/main/masterdata/rechnung");
    expect(href("reports", "Monatsbericht Geschäftsführung")).toBe(
      "/r/main/kpis/report%3Amonatsbericht",
    );
    expect(section.getAttribute("data-origin")).toBe("data");
    // The page's other rows: Zeitbezug, Aufgliederung and Filter.
    const fact = (name: string) =>
      document.querySelector(`[data-fact="${name}"] dd`)?.textContent ?? "";
    expect(fact("time")).toBe("Rechnungsdatum");
    expect(
      [...document.querySelectorAll('[data-fact="breakdowns"] li')].map((item) => item.textContent),
    ).toEqual(["Rechnungsempfänger → Branche", "Artikel", "Währung"]);
    expect(fact("filters")).toBe("Rechnungsempfänger → Branche ist keiner von SO");
  });

  test("a step that writes the lines and their header is one line", async () => {
    // writtenBy holds one entry per data a step writes: the line and its header here.
    const file = "departments/vertrieb/vertrieb.c4v";
    const files = new Map(EXAMPLE_FILES);
    files.set(
      file,
      (files.get(file) as string).replace(
        /writes rechnung$/m,
        "writes rechnung, rechnungsposition",
      ),
    );
    const result = await compile(files);
    await renderApp({
      url: "/r/main/kpis/measure%3Anettoumsatz",
      session: KEYUSER,
      workspace: { result, files, commit: EXAMPLE_COMMIT },
    });
    await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(hop("steps").querySelectorAll("li")).toHaveLength(1);
    // It writes the KPI's data itself: no „schreibt Ausgangsrechnung“.
    expect(hops().find(([label]) => label === "Erfasst in")).toEqual([
      "Erfasst in",
      "Rechnung stellen · Order-to-Cash · Vertrieb",
    ]);
  });

  test("Management mode reads the system in business words and links no record page", async () => {
    await renderApp({ url: "/r/main/kpis/measure%3Anettoumsatz", workspace: await workspace() });
    await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(hops()).toEqual([
      ["Feld", "Nettowert · Rechnungsposition"],
      ["Herkunft", "aus dem führenden System ERP"],
      ["Erfasst in", "Rechnung stellen · Order-to-Cash · Vertrieb"],
      ["Gespeichert in", "im ERP"],
      ["Im DWH", "aus dem DWH im ERP"],
      ["Gezeigt in", "Monatsbericht Geschäftsführung"],
    ]);
    expect(within(hop("field")).queryByRole("link", { name: "Rechnungsposition" })).toBeNull();
  });

  test("Experts see the field's DSL path and the step's id; English", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Anettoumsatz",
      session: EXPERT,
      workspace: await workspace(),
      locale: "en",
    });
    await screen.findByRole("region", { name: "Where does the number come from?" });
    expect(hops().map(([label]) => label)).toEqual([
      "Field",
      "Created in",
      "Recorded in",
      "Stored in",
      "In the DWH",
      "Shown in",
    ]);
    expect(hop("field").textContent).toContain("rechnungsposition.nettowert");
    expect(hop("steps").textContent).toContain("Task_Rechnung");
    expect(document.querySelector('[data-fact="filters"] dd')?.textContent).toBe(
      'rechnung.kunde -> branche not in "SO"',
    );
  });

  test("a formula names its KPIs; a KPI without data says so", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Agutschriftenquote",
      workspace: await workspace(),
    });
    await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(hops()).toEqual([
      ["Berechnet aus", "Nettoumsatz, Umsatz"],
      ["Gezeigt in", "in keinem Bericht"],
    ]);
    cleanup();
    await renderApp({ url: "/r/main/kpis/measure%3Aumsatz", workspace: await workspace() });
    const section = await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(
      within(section).getByText("Diese Kennzahl ist noch mit keinen Daten verknüpft."),
    ).toBeTruthy();
    expect(hops()).toEqual([["Gezeigt in", "Monatsbericht Geschäftsführung"]]);
  });

  test("a report has no chain", async () => {
    await renderApp({ url: "/r/main/kpis/report%3Amonatsbericht", workspace: await workspace() });
    await waitFor(() => expect(document.querySelector("[data-fact]")).not.toBeNull());
    expect(screen.queryByRole("region", { name: "Woher kommt die Zahl?" })).toBeNull();
  });

  test("the chain's findings are those on its field, data, group and reports", async () => {
    const { model } = await compiledExample();
    const measure = semanticModel(model).measures.find(
      (entry) => entry.measure === "measure:nettoumsatz",
    );
    if (measure === undefined) throw new Error("no measure");
    const finding = (target: Diagnostic["target"], code: Diagnostic["code"]): Diagnostic => ({
      code,
      severity: "warning",
      params: {},
      target,
    });
    const onField = finding("field:rechnungsposition.nettowert", "C4V-KPI-011");
    const onReport = finding("report:monatsbericht", "C4V-KPI-012");
    const elsewhere = finding("data:kunde", "C4V-MD-003");
    const onMeasure = finding("measure:nettoumsatz", "C4V-KPI-008");
    expect(originChain(model, measure, [elsewhere, onField, onMeasure, onReport]).findings).toEqual(
      [onField, onReport],
    );
  });
});

describe("„Berichtswesen“ on Überblick", () => {
  test("the counts and the linked share", async () => {
    const { model } = await compiledExample();
    const overview = reportingOverview(model);
    expect(overview).toEqual({ measures: 4, reports: 2, localReports: 1, linked: 3, sourced: 1 });
    expect(overview === undefined ? undefined : linkedShare(overview, "de")).toBe("75 %");
    expect(overview === undefined ? undefined : linkedShare(overview, "en")).toBe("75%");
    expect(elementsOfKind(model, "measure")).toHaveLength(4);
  });

  test("Kennzahlen · Berichte (davon lokal) · Mit Daten verknüpft, each a link", async () => {
    await renderApp({ url: "/r/main/e", workspace: await workspace() });
    const section = await screen.findByRole("region", { name: "Berichtswesen" });
    const tiles = within(section).getAllByRole("link");
    expect(tiles.map((tile) => [tile.textContent, tile.getAttribute("href")])).toEqual([
      ["Kennzahlen4", "/r/main/kpis"],
      ["Berichte2davon 1 lokal (Excel)", "/r/main/kpis/reports"],
      ["Mit Daten verknüpft75 %3 von 4 Kennzahlen", "/r/main/kpis"],
      // On a ref with physical tables.
      ["Bis zur Quelle belegt25 %1 von 4 Kennzahlen", "/r/main/kpis/origin?sourced=no"],
      // A report on a platform with a contract end: the ERP's, until 2030.
      [
        "Auf Plattform mit Vertragsende1Bericht auf ERP, Vertrag bis 31.12.2030",
        "/r/main/e/element%3Aerp#dependents",
      ],
      // The data model diagram's overview.
      ["Im Datenmodell zeigen", "/r/main/masterdata/data-model"],
    ]);
  });

  test("in English", async () => {
    await renderApp({ url: "/r/main/e", workspace: await workspace(), locale: "en" });
    const section = await screen.findByRole("region", { name: "Reporting" });
    expect(
      within(section)
        .getAllByRole("link")
        .map((tile) => tile.textContent),
    ).toEqual([
      "KPIs4",
      "Reports2of which 1 local (Excel)",
      "Linked to data75%3 of 4 KPIs",
      "Traced to the source25%1 of 4 KPIs",
      "On a platform with a contract end1Report on ERP, contract until 31 Dec 2030",
      "Show in the data model",
    ]);
  });
});

describe("no hard-coded strings", () => {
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
    const { model, diagnostics } = await compiledExample();
    const labels = diagnosticLabels(model, "keyuser");
    const messages = new Set(
      diagnostics.map((diagnostic) => diagnosticMessage("de", diagnostic, labels)),
    );
    const data = new Set<string>(["main", "DM", "C4visual"]);
    for (const element of Object.values(model.elements)) {
      data.add(element.name);
      if (element.description !== undefined) data.add(element.description);
      if (element.kind === "transactionData" && element.grain !== undefined)
        data.add(element.grain);
    }
    for (const process of elementsOfKind(model, "process")) {
      for (const step of process.steps) if (step.name !== undefined) data.add(step.name);
    }
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.parentElement?.closest("[data-code]") != null) continue;
      // React Flow's attribution is the library's own link (its licence asks for it).
      if (node.parentElement?.closest(".react-flow__attribution") != null) continue;
      const text = node.textContent?.trim() ?? "";
      if (/\p{L}/u.test(text) && !text.includes("⟦") && !data.has(text)) found.push(text);
    }
    for (const element of document.body.querySelectorAll("[aria-label], [title], [placeholder]")) {
      if (element.closest(".react-flow__attribution") != null) continue;
      // A finding badge's title is the finding's message (diagnostic-text, ADR-0029).
      if (element.closest(".react-flow__node") != null && element.hasAttribute("title")) {
        const title = element.getAttribute("title") ?? "";
        if (title.split("\n").every((line) => messages.has(line))) continue;
      }
      for (const attribute of ["aria-label", "title", "placeholder"]) {
        const value = element.getAttribute(attribute);
        if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦") && !data.has(value))
          found.push(value);
      }
    }
    return found;
  }

  test.each([
    ["/r/main/masterdata/data-model?view=busMatrix", "[data-record]"],
    ["/r/main/masterdata/data-model", '.react-flow__node[data-id="data:rechnung"]'],
    [
      "/r/main/masterdata/data-model?focus=data:rechnung",
      '.react-flow__node[data-id="data:kunde"]',
    ],
    ["/r/main/e", "[data-reporting]"],
  ])("%s: every text comes from @c4visual/i18n or the model", async (url, shown) => {
    await renderApp({ url, session: KEYUSER, workspace: await workspace(), i18n: markedI18n() });
    await waitFor(() => expect(document.querySelector(shown)).not.toBeNull());
    expect(await unmarked()).toEqual([]);
    cleanup();
  });
});
