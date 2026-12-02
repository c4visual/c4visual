// The lineage diagram „Herkunft der Zahl(en)“ on the demo company:
// the Monatsbericht's diagram with its four lanes and the collapsed card of the KPIs not yet
// traced to a source (a click expands it, a chevron collapses it again), Nettoumsatz's in business
// words, the links „Herkunft als Diagramm“ of the KPI, report and table pages, and
// „Präsentieren“. The demo is compiled once while the file loads.
import { compile } from "@c4visual/engine";
import { LINEAGE_UNTRACED_ID } from "@c4visual/views";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { lineageColoring, parseLineageSearch } from "../src/features/kpis/lineage-search";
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
const workspace = { result: demo, files: DEMO_FILES, commit: "3".repeat(40) };
const EXPERT = session({ role: "expert" });
const VIEWER = session({ role: "viewer" });
const REPORT = "/r/main/kpis/report%3Amonatsbericht/lineage";
const FACT_SALES = "schema:bi_mart.fakt_umsatz";

function card(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
}

async function cardOf(id: string): Promise<HTMLElement> {
  await waitFor(() => expect(card(id)).not.toBeNull());
  return card(id) as HTMLElement;
}

describe("the search of the lineage diagram", () => {
  test("keeps „Einfärben nach“ System and the expanded untraced KPIs; drops the rest", () => {
    expect(parseLineageSearch({})).toEqual({});
    expect(parseLineageSearch({ colorBy: "system", untraced: "expanded" })).toEqual({
      colorBy: "system",
      untraced: "expanded",
    });
    expect(parseLineageSearch({ colorBy: "leadingSystem", untraced: "all", focus: "x" })).toEqual(
      {},
    );
    // Standard stays explicit, so a link reopens uncoloured.
    expect(parseLineageSearch({ colorBy: "standard" })).toEqual({ colorBy: "standard" });
  });

  test("starts by System; an explicit Standard colours nothing", () => {
    expect(lineageColoring({})).toBe("system");
    expect(lineageColoring({ colorBy: "system" })).toBe("system");
    expect(lineageColoring({ colorBy: "standard" })).toBeUndefined();
  });
});

describe("„Einfärben nach“ on the lineage diagram", () => {
  const facet = () =>
    card(FACT_SALES)?.querySelector("[data-property-facet]")?.getAttribute("data-property-facet");

  test("an invalid value in the URL is dropped: the diagram starts by System", async () => {
    // The router lays the validated search over the raw one: a dropped key would keep its value.
    const { router } = await renderApp({
      url: `${REPORT}?colorBy=leadingSystem&untraced=all`,
      session: EXPERT,
      workspace,
    });
    await screen.findByRole("region", { name: "Herkunftsdiagramm" });
    const search: Record<string, unknown> = router.state.location.search;
    expect(search.colorBy).toBeUndefined();
    expect(search.untraced).toBeUndefined();
    expect(screen.getByRole("combobox", { name: "Einfärben nach" })).toHaveProperty(
      "value",
      "system",
    );
  });

  test("starts by System; Standard goes into the URL and a link with it reopens uncoloured", async () => {
    const { router, queryClient, user } = await renderApp({
      url: REPORT,
      session: EXPERT,
      workspace,
    });
    await screen.findByRole("region", { name: "Herkunftsdiagramm" });
    await viewsSettled(queryClient);
    const select = screen.getByRole("combobox", { name: "Einfärben nach" });
    expect(select).toHaveProperty("value", "system");
    await cardOf(FACT_SALES);
    await waitFor(() => expect(facet()).toBeTruthy());
    await user.selectOptions(select, "standard");
    await waitFor(() => expect(router.state.location.search).toEqual({ colorBy: "standard" }));
    await viewsSettled(queryClient);
    await cardOf(FACT_SALES);
    await waitFor(() => expect(facet()).toBeUndefined());
    // A KPI's click keeps the explicit Standard.
    fireEvent.click(await cardOf("measure:deckungsbeitrag"));
    await waitFor(() => expect(router.state.location.search).toEqual({ colorBy: "standard" }));
  });
});

describe("the Monatsbericht's lineage", () => {
  test("four lanes, the collapsed card expands on a click and collapses by its chevron", async () => {
    const { router, queryClient } = await renderApp({
      url: REPORT,
      session: EXPERT,
      workspace,
    });
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe(
      "Herkunft der Zahlen",
    );
    const trail = screen.getByRole("navigation", { name: "Pfad zur Herkunft" });
    expect(
      within(trail).getByRole("link", { name: "Monatsbericht Geschäftsführung" }),
    ).toBeTruthy();
    const diagram = await screen.findByRole("region", { name: "Herkunftsdiagramm" });
    await viewsSettled(queryClient);
    for (const lane of ["Quelltabellen", "DWH-Tabellen", "Kennzahlen", "Berichte"]) {
      expect(within(diagram).getAllByText(lane).length).toBeGreaterThan(0);
    }
    expect((await cardOf(FACT_SALES)).textContent).toContain("Fakt · mart");
    expect(card("measure:nettoumsatz")?.textContent).toContain("bis zur Quelle belegt");
    // The legend.
    const legend = within(diagram).getByRole("region", { name: "Legende" });
    expect(legend.textContent).toContain("nicht bis zur Quelle belegt");
    expect(legend.textContent).toContain("ohne Schnittstelle");
    expect(legend.textContent).not.toContain("Kontext");
    // Coloured by System from the start: ERP, CRM and the BI platform are all Ebene 4, so every
    // table and the report take its blue and the legend names the kind once.
    expect(card(FACT_SALES)?.querySelector("[data-palette]")?.getAttribute("data-palette")).toBe(
      "blue",
    );
    expect(
      [...legend.querySelectorAll<HTMLElement>("[data-legend^='landscape:']")].map(
        (row) => row.dataset.legend,
      ),
    ).toEqual(["landscape:kind:isa4"]);
    expect(legend.textContent).toContain("Ebene 4 · Geschäft");

    const collapsed = await cardOf(LINEAGE_UNTRACED_ID);
    expect(collapsed.textContent).toContain("4 Kennzahlen noch nicht bis zur Quelle belegt");
    expect(collapsed.textContent).toContain("Bestandswert");
    await waitFor(() =>
      expect(document.querySelector(`[data-open="${LINEAGE_UNTRACED_ID}"]`)).not.toBeNull(),
    );
    fireEvent.click(collapsed);
    await waitFor(() => expect(router.state.location.search).toEqual({ untraced: "expanded" }));
    await viewsSettled(queryClient);
    expect((await cardOf("measure:bestandswert")).textContent).toContain(
      "nicht bis zur Quelle belegt",
    );
    expect(card(LINEAGE_UNTRACED_ID)).toBeNull();
    const chevron = await waitFor(() => {
      const button = document.querySelector<HTMLElement>('[data-toggle="measure:bestandswert"]');
      expect(button).not.toBeNull();
      return button as HTMLElement;
    });
    expect(chevron.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(chevron);
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  test("a KPI's click opens its own lineage", async () => {
    const { router, queryClient } = await renderApp({ url: REPORT, session: EXPERT, workspace });
    await screen.findByRole("region", { name: "Herkunftsdiagramm" });
    await viewsSettled(queryClient);
    fireEvent.click(await cardOf("measure:deckungsbeitrag"));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/r/main/kpis/measure%3Adeckungsbeitrag/lineage"),
    );
  });
});

describe("Nettoumsatz's lineage", () => {
  test("reads business words in Management mode, reached from the KPI page", async () => {
    const { router, queryClient, user } = await renderApp({
      url: "/r/main/kpis/measure%3Anettoumsatz",
      session: VIEWER,
      workspace,
    });
    await user.click(await screen.findByRole("link", { name: "Herkunft als Diagramm" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/r/main/kpis/measure%3Anettoumsatz/lineage"),
    );
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe(
      "Herkunft der Zahl",
    );
    await screen.findByRole("region", { name: "Herkunftsdiagramm" });
    await viewsSettled(queryClient);
    expect((await cardOf(FACT_SALES)).textContent).toContain("Rechnungsposition · DWH");
    expect(card("report:monatsbericht")).not.toBeNull();
    expect(card(LINEAGE_UNTRACED_ID)).toBeNull();
  });
});

describe("„Herkunft als Diagramm“", () => {
  test("on the report page and the table page", async () => {
    await renderApp({ url: "/r/main/kpis/report%3Amonatsbericht", session: EXPERT, workspace });
    expect(
      (await screen.findByRole("link", { name: "Herkunft als Diagramm" })).getAttribute("href"),
    ).toBe(REPORT);
  });

  test("on a DWH table's page: the lineage of the first KPI it feeds", async () => {
    await renderApp({
      url: `/r/main/e/data-sources/${encodeURIComponent(FACT_SALES)}`,
      session: EXPERT,
      workspace,
    });
    const link = await screen.findByRole("link", { name: "Herkunft als Diagramm" });
    expect(link.getAttribute("href")).toMatch(/^\/r\/main\/kpis\/measure%3A[a-z_]+\/lineage$/);
  });
});

describe("Präsentieren", () => {
  afterEach(() => {
    Reflect.deleteProperty(document, "fullscreenEnabled");
  });

  test("shows only the diagram with its path and „Alles einpassen“", async () => {
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: false });
    const { user, queryClient } = await renderApp({ url: REPORT, session: VIEWER, workspace });
    await screen.findByRole("region", { name: "Herkunftsdiagramm" });
    await viewsSettled(queryClient);
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    const diagram = screen.getByRole("region", { name: "Herkunftsdiagramm" });
    expect(diagram.dataset.focusMode).toBe("true");
    const bar = within(diagram).getByRole("group", { name: "Präsentationsleiste" });
    expect(within(bar).getByRole("button", { name: "Alles einpassen" })).toBeTruthy();
    expect(bar.textContent).toContain("Herkunft der Zahlen");
    expect(bar.textContent).toContain("Monatsbericht Geschäftsführung");
  });
});
