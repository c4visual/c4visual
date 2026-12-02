// The coverage report „Herkunft der Kennzahlen“ on the demo company: the third tab
// of Kennzahlen with every KPI, untraced first, „ja“ or „nein“, the source columns (Expert) or
// systems (Management) of a traced KPI and the reason of an untraced one; the count line, the
// filters in the URL, the entries from the „Bis zur Quelle belegt“ tile and from the lineage
// diagram's grey card, and English. The demo is compiled once while the file loads.
import { compile } from "@c4visual/engine";
import { LINEAGE_UNTRACED_ID } from "@c4visual/views";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  coverageFilter,
  coverageSearch,
  parseCoverageSearch,
} from "../src/features/kpis/kpis-search";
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
const workspace = { result: demo, files: DEMO_FILES, commit: "4".repeat(40) };
const EXPERT = session({ role: "expert" });
const VIEWER = session({ role: "viewer" });
const URL = "/r/main/kpis/origin";

async function table(name = "Herkunft der Kennzahlen"): Promise<HTMLElement> {
  return screen.findByRole("table", { name });
}

function keys(element: HTMLElement): string[] {
  return [...element.querySelectorAll("tbody tr[data-measure]")].map(
    (row) => row.getAttribute("data-measure") ?? "",
  );
}

function cells(element: HTMLElement, measure: string): string[] {
  const row = element.querySelector(`tbody tr[data-measure="${measure}"]`);
  if (row === null) throw new Error(`no row ${measure}`);
  return [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? "");
}

function countLine(): string {
  return document.querySelector("[data-count]")?.textContent ?? "";
}

describe("the search of the coverage report", () => {
  test("keeps the text, Abteilung, Bericht and the segment; drops the rest", () => {
    expect(parseCoverageSearch({})).toEqual({});
    const search = parseCoverageSearch({
      q: "umsatz",
      department: "org:controlling",
      report: "report:monatsbericht",
      sourced: "no",
    });
    expect(search).toEqual({
      q: "umsatz",
      department: "org:controlling",
      report: "report:monatsbericht",
      sourced: "no",
    });
    expect(
      coverageSearch(
        parseCoverageSearch({
          q: " ",
          department: "element:erp",
          report: "measure:x",
          sourced: "maybe",
        }),
      ),
    ).toEqual({});
    expect(coverageFilter(search)).toEqual({
      text: "umsatz",
      department: "org:controlling",
      report: "report:monatsbericht",
      sourced: false,
    });
    // The count line's rows: without the segment.
    expect(coverageFilter(search, false)).toEqual({
      text: "umsatz",
      department: "org:controlling",
      report: "report:monatsbericht",
    });
  });
});

describe("„Herkunft der Kennzahlen“", () => {
  test("Expert: every KPI, untraced first, the source columns and the reasons", async () => {
    await renderApp({ url: URL, session: EXPERT, workspace });
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe(
      "Herkunft der Kennzahlen",
    );
    const tabs = screen.getByRole("group", { name: "Kennzahlen" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => [tab.textContent, tab.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Kennzahlen", "false"],
      ["Berichte", "false"],
      ["Herkunft", "true"],
    ]);
    const report = await table();
    expect(countLine()).toBe("15 von 19 Kennzahlen bis zur Quelle belegt");
    const rows = keys(report);
    expect(rows).toHaveLength(19);
    // The four the demo keeps untraced on purpose come first.
    expect(rows.slice(0, 4)).toEqual([
      "measure:bestandsreichweite",
      "measure:bestandswert",
      "measure:kundenzufriedenheit",
      "measure:lieferverzug",
    ]);
    // Then the traced ones by name: Versandte Lieferpositionen last.
    expect(rows.slice(-4)).toEqual([
      "measure:offene_forderungen",
      "measure:termingerechte_positionen",
      "measure:umsatz",
      "measure:lieferpositionen",
    ]);
    expect([...report.querySelectorAll("thead th")].map((head) => head.textContent ?? "")).toEqual([
      "Kennzahl",
      "Abteilung",
      "Berichte",
      "Bis zur Quelle belegt",
      "Gespeichert in",
    ]);
    expect(cells(report, "measure:deckungsbeitrag")).toEqual([
      "Deckungsbeitrag",
      "Controlling",
      "Monatsbericht Geschäftsführung",
      "ja",
      "ERP · RECHNUNGSPOS.NETTO, RECHNUNGSPOS.HERSTELLKOSTEN",
    ]);
    expect(cells(report, "measure:auftragseingang")).toEqual([
      "Auftragseingang",
      "Controlling",
      "Monatsbericht Geschäftsführung, Wochenbericht Vertrieb",
      "ja",
      "ERP · AUFTRAGSPOS.NETTO",
    ]);
    expect(cells(report, "measure:bestandswert")).toEqual([
      "Bestandswert",
      "Controlling",
      "Monatsbericht Geschäftsführung",
      "nein",
      "Bestandswert (Lagerbestand) in keiner Quelltabelle",
    ]);
    expect(cells(report, "measure:bestandsreichweite")[4]).toBe(
      "berechnet aus der nicht belegten Kennzahl Bestandswert",
    );
    expect(cells(report, "measure:lieferverzug")[4]).toBe(
      "Lieferverzug (Wareneingang) in keiner Quelltabelle",
    );
    expect(cells(report, "measure:kundenzufriedenheit")[4]).toBe("ohne Daten");
    // „nein“ is the neutral state chip, „ja“ plain text.
    const untraced = report.querySelector('tr[data-measure="measure:bestandswert"]');
    expect(untraced?.getAttribute("data-sourced")).toBe("false");
    expect(untraced?.querySelector('[data-tone="neutral"]')?.textContent).toBe("nein");
    expect(report.querySelector('tr[data-measure="measure:umsatz"] [data-tone]')).toBeNull();
    // The links: the operand to its KPI, the record to its page, the column to its table.
    const reasons = within(
      report.querySelector('tr[data-measure="measure:bestandsreichweite"]') as HTMLElement,
    );
    expect(reasons.getByRole("link", { name: "Bestandswert" }).getAttribute("href")).toBe(
      "/r/main/kpis/measure%3Abestandswert",
    );
    const traced = within(
      report.querySelector('tr[data-measure="measure:nettoumsatz"]') as HTMLElement,
    );
    expect(traced.getByRole("link", { name: "ERP" }).getAttribute("href")).toBe(
      "/r/main/e/element%3Aerp",
    );
    expect(traced.getByRole("link", { name: "RECHNUNGSPOS.NETTO" }).getAttribute("href")).toBe(
      "/r/main/e/data-sources/schema%3Aerp_dbo.rechnungsposition",
    );
    expect(
      within(report.querySelector('tr[data-measure="measure:bestandswert"]') as HTMLElement)
        .getByRole("link", { name: "Lagerbestand" })
        .getAttribute("href"),
    ).toBe("/r/main/masterdata/lagerbestand");
  });

  test("Management: a traced KPI names its system only", async () => {
    await renderApp({ url: URL, session: VIEWER, workspace });
    const report = await table();
    expect(cells(report, "measure:deckungsbeitrag")[4]).toBe("ERP");
    expect(cells(report, "measure:nettoumsatz")[4]).toBe("ERP");
    expect(report.textContent).not.toContain("RECHNUNGSPOS");
    expect(cells(report, "measure:bestandswert")[4]).toBe(
      "Bestandswert (Lagerbestand) in keiner Quelltabelle",
    );
    // A Bewegungsdaten record in a reason links in Management mode too.
    expect(
      within(report.querySelector('tr[data-measure="measure:bestandswert"]') as HTMLElement)
        .getByRole("link", { name: "Lagerbestand" })
        .getAttribute("href"),
    ).toBe("/r/main/masterdata/lagerbestand");
  });

  test("the segment narrows the rows, not the count; the filters live in the URL", async () => {
    const { user, router } = await renderApp({ url: URL, session: EXPERT, workspace });
    await table();
    const segment = screen.getByRole("group", { name: "Bis zur Quelle belegt" });
    await user.click(within(segment).getByRole("button", { name: "Belegt" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ sourced: "yes" }));
    expect(keys(await table())).toHaveLength(15);
    expect(countLine()).toBe("15 von 19 Kennzahlen bis zur Quelle belegt");
    await user.click(within(segment).getByRole("button", { name: "Nicht belegt" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ sourced: "no" }));
    expect(keys(await table())).toHaveLength(4);
    await user.type(screen.getByRole("searchbox", { name: "Suchen: Kennzahl, anderer Name" }), "x");
    await waitFor(() => expect(router.state.location.search).toEqual({ sourced: "no", q: "x" }));
    await user.click(within(segment).getByRole("button", { name: "Alle" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "x" }));
  });

  test("in English", async () => {
    await renderApp({ url: URL, session: EXPERT, workspace, locale: "en" });
    const report = await table("Origin of the KPIs");
    expect(countLine()).toBe("15 of 19 KPIs traced to the source");
    expect(cells(report, "measure:bestandswert").slice(3)).toEqual([
      "no",
      "Bestandswert (Lagerbestand) in no source table",
    ]);
    expect(cells(report, "measure:bestandsreichweite")[4]).toBe(
      "calculated from the untraced KPI Bestandswert",
    );
    expect(cells(report, "measure:umsatz")[3]).toBe("yes");
  });
});

describe("the entries", () => {
  test("the „Bis zur Quelle belegt“ tile opens the report on „Nicht belegt“", async () => {
    const { user, router } = await renderApp({ url: "/r/main/e", session: VIEWER, workspace });
    const section = await screen.findByRole("region", { name: "Berichtswesen" });
    await user.click(within(section).getByRole("link", { name: /^Bis zur Quelle belegt/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe(URL));
    expect(router.state.location.search).toEqual({ sourced: "no" });
    expect(keys(await table())).toHaveLength(4);
  });

  test("the grey card's open button: „Nicht belegt“ and its report", async () => {
    const { router, queryClient } = await renderApp({
      url: "/r/main/kpis/report%3Amonatsbericht/lineage",
      session: VIEWER,
      workspace,
    });
    await screen.findByRole("region", { name: "Herkunftsdiagramm" });
    await viewsSettled(queryClient);
    const open = await waitFor(() => {
      const button = document.querySelector<HTMLElement>(`[data-open="${LINEAGE_UNTRACED_ID}"]`);
      expect(button).not.toBeNull();
      return button as HTMLElement;
    });
    fireEvent.click(open);
    await waitFor(() => expect(router.state.location.pathname).toBe(URL));
    expect(router.state.location.search).toEqual({
      sourced: "no",
      report: "report:monatsbericht",
    });
    const report = await table();
    expect(countLine()).toBe("8 von 12 Kennzahlen bis zur Quelle belegt");
    expect(keys(report)).toHaveLength(4);
    expect(
      screen.getByRole("button", {
        name: "Filter entfernen: Bericht: Monatsbericht Geschäftsführung",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filter · 1" })).toBeTruthy();
  });
});

describe("the tab", () => {
  test("Kennzahlen and Berichte offer „Herkunft“ on a ref with physical tables", async () => {
    const { user, router } = await renderApp({ url: "/r/main/kpis/reports", workspace });
    await screen.findByRole("table", { name: "Berichte" });
    const tabs = screen.getByRole("group", { name: "Kennzahlen" });
    await user.click(within(tabs).getByRole("button", { name: "Herkunft" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(URL));
    expect(keys(await table())).toHaveLength(19);
  });
});
