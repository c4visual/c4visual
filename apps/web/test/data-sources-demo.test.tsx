// Architektur › „Datenquellen“ on the demo company: its tables, both lists
// and a DWH table's page; „Gespeichert in“ in the field tables and „Tabellen“ on the ERP's page;
// „Woher kommt die Zahl?“ down to the column and Berichtswesen's „Bis zur Quelle
// belegt“. The demo is compiled once while the file loads.
import { compile } from "@c4visual/engine";
import { semanticModel } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { renderApp, session } from "./helpers";
import { viewsSettled } from "./settle";

const PREFIX = "../../../examples/demo-company/";

const raw = import.meta.glob<string>(
  [
    "../../../examples/demo-company/**/*.c4v",
    "../../../examples/demo-company/**/*.bpmn",
    "../../../examples/demo-company/c4visual.json",
  ],
  { query: "?raw", import: "default", eager: true },
);

const DEMO_FILES: ReadonlyMap<string, string> = new Map(
  Object.entries(raw)
    .map(([path, content]) => [path.slice(PREFIX.length), content] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
);

const demo = await compile(DEMO_FILES);
const workspace = { result: demo, files: DEMO_FILES, commit: "2".repeat(40) };
const EXPERT = session({ role: "expert" });
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
/** The demo's KPIs whose origin reaches a source column (the physical model's coverage). */
const SOURCED = 15;

function firstColumn(table: HTMLElement): string[] {
  return [...table.querySelectorAll("tbody tr")].map(
    (row) => row.querySelector("td")?.textContent ?? "",
  );
}

describe("the demo company's tables", () => {
  test("„Quellsysteme“ lists the source tables, „DWH“ the warehouse's with DIM_CUSTOMER's finding", async () => {
    const { user } = await renderApp({
      url: "/r/main/e/data-sources",
      workspace,
      session: EXPERT,
    });
    const table = await screen.findByRole("table", { name: "Datenquellen" });
    const source = firstColumn(table);
    expect(source).toContain("ACCOUNT");
    expect(source).toContain("RECHNUNGSKOPF");
    expect(source).not.toContain("FACT_SALES");

    await user.click(
      within(screen.getByRole("group", { name: "Tabellen" })).getByRole("button", { name: "DWH" }),
    );
    const dwh = screen.getByRole("table", { name: "Datenquellen" });
    const names = firstColumn(dwh);
    expect(names).toContain("FACT_SALES");
    expect(names).toContain("DIM_DATE");
    const customer = within(dwh).getByText("DIM_CUSTOMER").closest("tr");
    if (customer === null) throw new Error("no DIM_CUSTOMER row");
    expect(customer.textContent).toMatch(/Warnung|Warnungen|1/);
  });

  test("a DWH table's page lists its columns, where it loads from and over which interface", async () => {
    await renderApp({
      url: "/r/main/e/data-sources/schema%3Abi_mart.fakt_umsatz",
      workspace,
      session: EXPERT,
    });
    const columns = await screen.findByRole("table", { name: "Spalten" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("FACT_SALES");
    expect(columns.querySelectorAll("tbody tr").length).toBeGreaterThan(0);
    expect(document.querySelector('[data-fact="loadsFrom"]')).not.toBeNull();
    expect(document.querySelector('[data-fact="loadedVia"]')).not.toBeNull();
  });
});

describe("a version without DWH tables", () => {
  test("„DWH“ says so for its side, not that no table exists", async () => {
    const files = new Map([...DEMO_FILES].filter(([path]) => path !== "catalog/schemas/bi.c4v"));
    const result = await compile(files);
    await renderApp({
      url: "/r/main/e/data-sources?side=dwh",
      workspace: { result, files, commit: "3".repeat(40) },
      session: EXPERT,
    });
    expect(await screen.findByText("Dieser Stand beschreibt keine Tabellen des DWH.")).toBeTruthy();
    expect(screen.queryByText("Dieser Stand beschreibt noch keine Tabellen.")).toBeNull();
  });
});

/** The „Gespeichert in“ lines of a field's row, one per system. */
function storedIn(field: string): string[] {
  const cell = document.querySelector(`tr[data-field="${field}"] [data-stored-in]`);
  if (cell === null) throw new Error(`no Gespeichert in for ${field}`);
  return [...cell.querySelectorAll("li")].map((line) => line.textContent ?? "");
}

describe("„Gespeichert in“", () => {
  test("Nettowert lives in RECHNUNGSPOS.NETTO and FACT_SALES.NET_AMOUNT, the origin system first", async () => {
    await renderApp({ url: "/r/main/masterdata/rechnungsposition", workspace, session: EXPERT });
    const table = await screen.findByRole("table", { name: "Felder" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toContain("Gespeichert in");
    expect(storedIn("field:rechnungsposition.nettowert")).toEqual([
      "ERP · RECHNUNGSPOS.NETTO",
      "Berichtsplattform (BI) · FACT_SALES.NET_AMOUNT",
    ]);
    const row = table.querySelector('tr[data-field="field:rechnungsposition.nettowert"]');
    const links = within(row as HTMLElement);
    expect(links.getByRole("link", { name: "ERP" }).getAttribute("href")).toBe(
      "/r/main/e/element%3Aerp",
    );
    expect(links.getByRole("link", { name: "RECHNUNGSPOS.NETTO" }).getAttribute("href")).toBe(
      "/r/main/e/data-sources/schema%3Aerp_dbo.rechnungsposition",
    );
    expect(links.getByRole("link", { name: "FACT_SALES.NET_AMOUNT" }).getAttribute("href")).toBe(
      "/r/main/e/data-sources/schema%3Abi_mart.fakt_umsatz",
    );
  });

  test("a Stammdaten object's groups: the leading CRM first; Key-User and Management read the systems only", async () => {
    const keyUser = await renderApp({
      url: "/r/main/masterdata/kunde",
      workspace,
      session: KEYUSER,
    });
    await screen.findByRole("region", { name: "Felder" });
    expect(storedIn("field:kunde.nummer")).toEqual(["CRM", "Berichtsplattform (BI)"]);
    expect(screen.queryByText(/ACCOUNT_NO/)).toBeNull();
    await viewsSettled(keyUser.queryClient);
    keyUser.unmount();

    const management = await renderApp({ url: "/r/main/masterdata/kunde", workspace });
    await screen.findByRole("region", { name: "Felder" });
    expect(storedIn("field:kunde.nummer")).toEqual(["CRM", "Berichtsplattform (BI)"]);
    expect(screen.queryByText(/ACCOUNT_NO/)).toBeNull();
    await viewsSettled(management.queryClient);
  });
});

describe("„Tabellen“ on the system page", () => {
  /** The section's rows as [label, value] pairs. */
  function tableFacts(section: HTMLElement): [string, string][] {
    return [...section.querySelectorAll("dl > div")].map((row) => [
      row.querySelector("dt")?.textContent ?? "",
      row.querySelector("dd")?.textContent ?? "",
    ]);
  }

  test("the ERP lists its schema with its tables, where they load into and the way to Datenquellen", async () => {
    await renderApp({ url: "/r/main/e/element%3Aerp", workspace, session: EXPERT });
    const section = await screen.findByRole("region", { name: "Tabellen" });
    const [schema, loaded] = tableFacts(section);
    expect(schema?.[0]).toBe("ERP-Datenbank");
    expect(schema?.[1]).toMatch(/^ERPDB · dbo/);
    expect([...section.querySelectorAll("[data-table]")].map((line) => line.textContent)).toEqual([
      "AUFTRAGSKOPF · Kundenauftrag · 6 Spalten",
      "AUFTRAGSPOS · Auftragsposition · 6 Spalten",
      "BESTAND_MONATSENDE · Lagerbestand · 5 Spalten",
      "BESTELLKOPF · Bestellung · 4 Spalten",
      "BESTELLPOS · Bestellposition · 7 Spalten",
      "LIEFERANT · Lieferantenstamm · 4 Spalten",
      "LIEFERSCHEINKOPF · Lieferschein · 4 Spalten",
      "LIEFERSCHEINPOS · Lieferscheinposition · 6 Spalten",
      "MATERIAL · Materialstamm · 5 Spalten",
      "OP_MONATSENDE · Offene Posten · 4 Spalten",
      "RECHNUNGSKOPF · Ausgangsrechnung · 6 Spalten",
      "RECHNUNGSPOS · Rechnungsposition · 5 Spalten",
      "RUECKMELDUNG · Rückmeldung · 8 Spalten",
      "WARENEINGANG · Wareneingang · 4 Spalten",
    ]);
    expect(within(section).getByRole("link", { name: "RECHNUNGSPOS" }).getAttribute("href")).toBe(
      "/r/main/e/data-sources/schema%3Aerp_dbo.rechnungsposition",
    );
    expect(loaded?.[0]).toBe("Geladen in");
    // The nine DWH tables its tables load into, by physical name.
    expect(loaded?.[1]).toBe(
      [
        "DIM_MATERIAL",
        "DIM_SUPPLIER",
        "FACT_CONFIRMATIONS",
        "FACT_DELIVERIES",
        "FACT_OPEN_ITEMS",
        "FACT_ORDERS",
        "FACT_PURCHASE_ORDERS",
        "FACT_SALES",
        "FACT_STOCK",
      ]
        .map((name) => `${name} · Berichtsplattform (BI)`)
        .join(""),
    );
    expect(tableFacts(section)).toHaveLength(2);
    // „In Datenquellen zeigen“ is a header button with Architektur's icon.
    const show = screen.getByRole("link", { name: "In Datenquellen zeigen" });
    expect(show.getAttribute("href")).toBe("/r/main/e/data-sources?system=element%3Aerp");
    expect(show.getAttribute("data-slot")).toBe("button");
    expect(show.querySelector("svg.lucide-code")).not.toBeNull();
    expect(section.contains(show)).toBe(false);
  });

  test("the BI system's page lists its DWH tables and opens Datenquellen on the DWH side", async () => {
    await renderApp({ url: "/r/main/e/element%3Abi", workspace, session: EXPERT });
    const section = await screen.findByRole("region", { name: "Tabellen" });
    const names = [...section.querySelectorAll("[data-table]")].map((line) => line.textContent);
    expect(names.some((name) => name?.startsWith("FACT_SALES"))).toBe(true);
    expect(names.some((name) => name?.startsWith("DIM_CUSTOMER"))).toBe(true);
    expect(screen.getByRole("link", { name: "In Datenquellen zeigen" }).getAttribute("href")).toBe(
      "/r/main/e/data-sources?system=element%3Abi&side=dwh",
    );
  });

  test("English in Expert mode; Key-User and Management mode have no section", async () => {
    const expert = await renderApp({
      url: "/r/main/e/element%3Aerp",
      workspace,
      session: EXPERT,
      locale: "en",
    });
    const section = await screen.findByRole("region", { name: "Tables" });
    expect(section.textContent).toContain("RECHNUNGSPOS · Rechnungsposition · 5 columns");
    expect(screen.getByRole("link", { name: "Show in data sources" })).toBeTruthy();
    expert.unmount();

    const keyUser = await renderApp({
      url: "/r/main/e/element%3Aerp",
      workspace,
      session: KEYUSER,
    });
    await screen.findByRole("complementary", { name: "Befunde" });
    expect(screen.queryByRole("region", { name: "Tabellen" })).toBeNull();
    expect(screen.queryByRole("link", { name: "In Datenquellen zeigen" })).toBeNull();
    keyUser.unmount();

    await renderApp({ url: "/r/main/e/element%3Aerp", workspace });
    await screen.findByRole("complementary", { name: "Befunde" });
    expect(screen.queryByRole("region", { name: "Tabellen" })).toBeNull();
  });
});

/** The rows of „Woher kommt die Zahl?“ as [label, value] pairs. */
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

describe("„Woher kommt die Zahl?“ down to the column", () => {
  test("Nettoumsatz: RECHNUNGSPOS.NETTO in the ERP, FACT_SALES.NET_AMOUNT in the DWH, loaded nightly", async () => {
    await renderApp({ url: "/r/main/kpis/measure%3Anettoumsatz", workspace, session: EXPERT });
    await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(hops().map(([label]) => label)).toEqual([
      "Feld",
      "Entsteht in",
      "Erfasst in",
      "Gespeichert in",
      "Im DWH",
      "Gezeigt in",
    ]);
    expect(hop("stored").querySelector("dd")?.textContent).toBe(
      "RECHNUNGSPOS.NETTO · ERP-Datenbank · ERP · DECIMAL(15,2)erp_dbo.rechnungsposition.nettowert",
    );
    const dwh = [...hop("dwh").querySelectorAll("li")].map((line) => line.textContent);
    expect(dwh[0]).toBe(
      "FACT_SALES.NET_AMOUNT · DWH · Berichtsplattform (BI)bi_mart.fakt_umsatz.nettowert",
    );
    expect(dwh[1]).toMatch(/^geladen aus RECHNUNGSPOS\.NETTO über .+ · nächtlich$/);
    expect(dwh[2]).toBe("Gutschriften sind negative Zeilen.");
    const href = (kind: string, name: string) =>
      within(hop(kind)).getAllByRole("link", { name })[0]?.getAttribute("href");
    expect(href("stored", "RECHNUNGSPOS.NETTO")).toBe(
      "/r/main/e/data-sources/schema%3Aerp_dbo.rechnungsposition",
    );
    expect(href("stored", "ERP")).toBe("/r/main/e/element%3Aerp");
    expect(href("dwh", "FACT_SALES.NET_AMOUNT")).toBe(
      "/r/main/e/data-sources/schema%3Abi_mart.fakt_umsatz",
    );
    expect(href("dwh", "Berichtsplattform (BI)")).toBe("/r/main/e/element%3Abi");
  });

  test("Management mode reads business words, no physical name", async () => {
    await renderApp({ url: "/r/main/kpis/measure%3Anettoumsatz", workspace });
    await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(hops().slice(3, 5)).toEqual([
      ["Gespeichert in", "im ERP"],
      ["Im DWH", "aus dem DWH der Berichtsplattform (BI), geladen aus dem ERP"],
    ]);
    expect(screen.queryByText(/RECHNUNGSPOS|FACT_SALES/)).toBeNull();
  });

  test("Key-User mode reads the same business words; English", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Anettoumsatz",
      workspace,
      session: KEYUSER,
      locale: "en",
    });
    await screen.findByRole("region", { name: "Where does the number come from?" });
    expect(hops().slice(3, 5)).toEqual([
      ["Stored in", "in ERP"],
      ["In the DWH", "from the DWH of Berichtsplattform (BI), loaded from ERP"],
    ]);
  });
});

describe("„Bis zur Quelle belegt“ on Überblick", () => {
  test("the tile shows the demo's count of KPIs reaching a source column", async () => {
    const semantic = semanticModel(demo.model);
    expect([semantic.physical.coverage.sourced.length, semantic.measures.length]).toEqual([
      SOURCED,
      19,
    ]);
    await renderApp({ url: "/r/main/e", workspace });
    const section = await screen.findByRole("region", { name: "Berichtswesen" });
    const tile = within(section).getByRole("link", { name: /^Bis zur Quelle belegt/ });
    expect(tile.textContent).toBe(`Bis zur Quelle belegt79 %${SOURCED} von 19 Kennzahlen`);
    // The coverage report on „Nicht belegt“.
    expect(tile.getAttribute("href")).toBe("/r/main/kpis/origin?sourced=no");
  });
});

describe("business words in Management mode", () => {
  test("the DWH list and a table's page name the tables as the lineage diagram's cards", async () => {
    await renderApp({ url: "/r/main/e/data-sources?side=dwh", workspace });
    const table = await screen.findByRole("table", { name: "Datenquellen" });
    const names = firstColumn(table);
    expect(names).toContain("Kundenstamm · DWH");
    expect(names).toContain("Kalender · DWH");
    expect(names).not.toContain("DIM_CUSTOMER");
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "de")));
  });

  test("DIM_CUSTOMER's page reads „Kundenstamm · DWH“, loaded from „Kundenstamm · CRM“", async () => {
    await renderApp({ url: "/r/main/e/data-sources/schema%3Abi_mart.dim_kunde", workspace });
    await screen.findByRole("table", { name: "Spalten" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kundenstamm · DWH");
    const loads = document.querySelector('[data-fact="loadsFrom"] dd');
    expect(loads?.textContent).toBe("Kundenstamm · CRM");
  });
});
