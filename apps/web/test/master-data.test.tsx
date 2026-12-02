// The Stammdaten map: the object view (data flow, check result) and the Datenhoheitsmatrix, with
// the Object | Matrix switch. The check result's links into the editor in Expert mode
// are tested on their own, in master-data-check-result.test.tsx.

import { compile } from "@c4visual/engine";
import { deriveMasterDataMatrix, leadingCounts } from "@c4visual/views";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { viewWorker } from "../src/features/views/worker/client";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { currentPath, renderApp } from "./helpers";
import { shown, viewsSettled } from "./settle";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

/**
 * The default orientation, a row per object (the example's 5 objects are fewer than
 * its 7 systems, so the systems go down unless the user chose), and the objects of `expanded`
 * opened into their groups: the user's stored preferences.
 */
function dataRows(...expanded: readonly string[]): void {
  localStorage.setItem("c4v.matrixRows.dataOwnership.u-dirk", "data");
  localStorage.setItem("c4v.matrixExpanded.dataOwnership.u-dirk", JSON.stringify(expanded));
}

/** The matrix row of a data key, by its `data-row` attribute. */
function row(table: HTMLElement, key: string): HTMLElement {
  const found = table.querySelector<HTMLElement>(`tr[data-row="${key}"]`);
  if (found === null) throw new Error(`no row ${key}`);
  return found;
}

// The matrix route derives the matrix from the compiled model and lays out no map: no view
// to wait for, the table comes with the model.
describe("Datenhoheitsmatrix", () => {
  test("lists objects and groups × systems with L/C cells and the legend", async () => {
    dataRows("data:material");
    const { queryClient } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Datenhoheitsmatrix");
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    // no view is derived, so none is laid out
    const views = queryClient.getQueryCache().findAll({ queryKey: ["view"] });
    expect(
      views.filter((query) => query.state.fetchStatus !== "idle" || query.state.dataUpdatedAt > 0),
    ).toEqual([]);
    const table = within(matrix).getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "ERP" })).toBeTruthy();
    // Materialstamm · Konstruktionsdaten is led by the PLM, maintained by Konstruktion.
    const konstruktion = row(table, "data:material.konstruktion");
    expect(konstruktion.textContent).toContain("Konstruktion");
    expect(within(konstruktion).getByTitle("führend").textContent).toContain("F");
    // The webshop gets Kundenstamm without an interface (C4V-MD-003): K!, in the shared warning
    // chip colours with the design's 1.5px orange line.
    const missing = within(table).getAllByTitle("ohne Schnittstelle");
    expect(missing.length).toBeGreaterThan(0);
    const missingCell = [...(missing[0]?.firstElementChild?.classList ?? [])];
    expect(missingCell).toEqual(
      expect.arrayContaining([
        "border-[1.5px]",
        "border-warning-line",
        "bg-warning-bg",
        "text-warning-text",
      ]),
    );
    expect(missingCell).not.toContain("border-warning-card-border");
    for (const label of ["führend", "Konsument", "nur manuell", "ohne Schnittstelle"]) {
      expect(within(matrix).getAllByText(label).length).toBeGreaterThan(0);
    }
    // Names lead to the object view: a group's to its object's.
    const link = within(konstruktion).getByRole("link", { name: "Konstruktionsdaten" });
    expect(link.getAttribute("href")).toBe("/r/main/masterdata/material");
  });

  test("scrolls inside its panel with the header row and the first column frozen", async () => {
    dataRows("data:material");
    await renderApp({ url: "/r/main/masterdata/data-ownership", workspace: await workspace() });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    const table = within(matrix).getByRole("table");
    const classes = (element: Element | null | undefined) => [...(element?.classList ?? [])];
    // The scroller is positioned (the cells' sr-only texts are absolutely placed: without it they
    // widened the page), scrolls both ways and never hands the wheel over to the page.
    const scroller = table.parentElement;
    expect(scroller?.hasAttribute("data-matrix-scroll")).toBe(true);
    expect(classes(scroller)).toEqual(
      expect.arrayContaining(["relative", "overflow-auto", "overscroll-contain"]),
    );
    // The page fills the window: the frame is the window's height, `main` the room
    // under the top bar, the panel and its body columns that shrink to what is left, and the
    // scroller takes the rest (`min-h-0`), no height bound of its own. jsdom has no layout: the
    // E2E check (e2e/demo/matrices-fit.spec.ts) measures it.
    expect(classes(scroller)).toContain("min-h-0");
    expect(classes(scroller).some((name) => name.startsWith("max-h-["))).toBe(false);
    expect(classes(scroller?.parentElement)).toEqual(
      expect.arrayContaining(["flex", "min-h-0", "flex-col"]),
    );
    expect(classes(matrix)).toEqual(expect.arrayContaining(["flex", "min-h-0", "flex-col"]));
    const main = document.getElementById("content");
    expect(classes(main)).toEqual(expect.arrayContaining(["min-h-0", "flex-1"]));
    expect(classes(main?.parentElement)).toContain("min-h-0");
    expect(document.querySelector(".h-dvh")?.contains(main ?? null)).toBe(true);
    // The header sticks to the top as a whole, above the frozen first column; every header cell
    // is on the surface, the corner also sticks to the left, above the cells scrolled under it.
    expect(classes(table.querySelector("thead"))).toEqual(
      expect.arrayContaining(["sticky", "top-0", "z-[2]"]),
    );
    const headers = within(table).getAllByRole("columnheader");
    for (const header of headers) expect(classes(header)).toContain("bg-surface");
    expect(classes(headers[0])).toEqual(expect.arrayContaining(["sticky", "left-0", "z-[1]"]));
    expect(classes(headers[1])).not.toContain("left-0");
    // The first cell of every row sticks to the left with the row's fill; "gepflegt von" does not.
    const konstruktion = row(table, "data:material.konstruktion");
    expect(classes(konstruktion)).toContain("bg-surface");
    const [first, maintainedBy] = [...konstruktion.children];
    expect(classes(first)).toEqual(
      expect.arrayContaining(["sticky", "left-0", "z-[1]", "bg-inherit"]),
    );
    expect(classes(maintainedBy)).not.toContain("sticky");
    // The lines are the cells' (a frozen cell takes its line along): the header's below it, every
    // row's but the first above it.
    expect(classes(table)).toContain("border-separate");
    expect(classes(headers[0])).toContain("border-b");
    const rows = [...table.querySelectorAll("tbody tr")];
    expect(classes(rows[0]?.firstElementChild)).not.toContain("border-t");
    expect(classes(rows[1]?.firstElementChild)).toContain("border-t");
  });

  test("Object opens the first object; English uses L and C", async () => {
    const { user, router, queryClient } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
      locale: "en",
    });
    const matrix = await screen.findByRole("region", { name: "Data ownership matrix" });
    expect(within(matrix).getAllByTitle("leading")[0]?.textContent).toContain("L");
    await user.click(screen.getByRole("button", { name: "Object" }));
    await waitFor(() => expect(currentPath(router)).toMatch(/^\/r\/main\/masterdata\/(?!matrix)/));
    // The object's map, so its layout does not run on into the next test.
    await screen.findByRole("button", { name: "Object", pressed: true });
    await viewsSettled(queryClient);
  });

  test.each([
    ["de", "Datenhoheitsmatrix", "Dieser Stand beschreibt noch keine Stammdaten."],
    ["en", "Data ownership matrix", "This version describes no master data yet."],
  ] as const)(
    "a model without Stammdaten says so (%s); there is no object to switch to",
    async (locale, title, empty) => {
      const files = new Map([
        ["c4visual.json", '{ "dslVersion": "0" }\n'],
        ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
        ["catalog/systems.c4v", 'system erp "ERP" {}\n'],
      ]);
      await renderApp({
        url: "/r/main/masterdata/data-ownership",
        workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
        locale,
      });
      const matrix = await screen.findByRole("region", { name: title });
      expect(matrix.textContent).toContain(empty);
      expect(within(matrix).queryByRole("table")).toBeNull();
      expect(
        screen.queryByRole("button", { name: locale === "de" ? "Objekt" : "Object" }),
      ).toBeNull();
    },
  );
});

/** The system columns of the matrix, in their order: every header after the first two. */
function systemColumns(table: HTMLElement): string[] {
  return within(table)
    .getAllByRole("columnheader")
    .slice(2)
    .map((header) => header.textContent ?? "");
}

// A search field and the Filter button above the matrix (the tables' filter pattern).
describe("Datenhoheitsmatrix filters", () => {
  test("columns by leading count by default; Nach Kennung keeps the key order", async () => {
    dataRows();
    const compiled = await compiledExample();
    const derived = deriveMasterDataMatrix(compiled.model, compiled.diagnostics);
    const names = (keys: readonly string[]) => keys.map((key) => derived.refs[key]?.name);
    const { user } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    const table = () => within(matrix).getByRole("table");
    const counts = leadingCounts(derived);
    const byCount = [...derived.systems].sort(
      (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || (a < b ? -1 : 1),
    );
    expect(systemColumns(table())).toEqual(names(byCount));
    // The ERP leads most groups: it is the first system column.
    expect(systemColumns(table())[0]).toBe("ERP");
    expect(byCount).not.toEqual(derived.systems);

    await user.click(within(matrix).getByRole("button", { name: "Filter" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Spalten" }), "Nach Kennung");
    expect(systemColumns(table())).toEqual(names(derived.systems));
    const chip = within(matrix).getByRole("button", {
      name: "Filter entfernen: Spalten: Nach Kennung",
    });
    await user.click(chip);
    expect(systemColumns(table())).toEqual(names(byCount));
  });

  test("Nur führende Systeme drops the systems that lead nothing", async () => {
    dataRows();
    const compiled = await compiledExample();
    const derived = deriveMasterDataMatrix(compiled.model, compiled.diagnostics);
    const counts = leadingCounts(derived);
    const { user } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    const table = () => within(matrix).getByRole("table");
    const before = systemColumns(table());
    await user.click(within(matrix).getByRole("button", { name: "Filter" }));
    await user.click(screen.getByRole("checkbox", { name: "Nur führende Systeme" }));
    const leading = derived.systems.filter((system) => (counts.get(system) ?? 0) > 0);
    expect(systemColumns(table())).toHaveLength(leading.length);
    expect(leading.length).toBeLessThan(before.length);
    expect(within(matrix).getByRole("button", { name: "Filter · 1" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
    expect(systemColumns(table())).toEqual(before);
  });

  test("the search narrows the rows; nothing found offers Filter zurücksetzen", async () => {
    dataRows();
    const { user } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    const search = within(matrix).getByRole("searchbox", { name: "Suchen: Objekt, Datengruppe" });
    await user.type(search, "materialstamm");
    const rows = () =>
      [...within(matrix).getByRole("table").querySelectorAll("tbody tr")].map((element) =>
        element.getAttribute("data-row"),
      );
    // The object matches: its one row, collapsed.
    expect(rows()).toEqual(["data:material"]);
    expect(
      within(matrix).getByRole("button", {
        name: "Filter entfernen: Suchen: Objekt, Datengruppe: materialstamm",
      }),
    ).toBeTruthy();

    // A group matches, its object not: the object opens on that group.
    await user.clear(search);
    await user.type(search, "dispo");
    expect(rows()).toEqual(["data:material", "data:material.dispo"]);
    expect(
      within(matrix)
        .getByRole("button", { name: "Materialstamm zuklappen" })
        .getAttribute("aria-expanded"),
    ).toBe("true");

    await user.clear(search);
    await user.type(search, "nirgends");
    expect(within(matrix).queryByRole("table")).toBeNull();
    expect(within(matrix).getByRole("status").textContent).toBe(
      "Keine Zeile passt zu diesen Filtern.",
    );
    await user.click(within(matrix).getByRole("button", { name: "Filter zurücksetzen" }));
    expect(within(matrix).getByRole("table")).toBeTruthy();
    expect((search as HTMLInputElement).value).toBe("");
  });
});

// The filters live in the URL, as the interface catalogue's do: a link opens them, the
// object a row leads to keeps them, and Back brings the narrowed matrix back.
describe("Datenhoheitsmatrix filters in the URL", () => {
  test("a link sets them; the row's object and Back keep them; the reset clears them", async () => {
    dataRows();
    const { user, router } = await renderApp({
      url: "/r/main/masterdata/data-ownership?q=materialstamm&leadingOnly=true&order=key",
      workspace: await workspace(),
    });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    const search = within(matrix).getByRole("searchbox", { name: "Suchen: Objekt, Datengruppe" });
    expect((search as HTMLInputElement).value).toBe("materialstamm");
    expect(within(matrix).getByRole("button", { name: "Filter · 3" })).toBeTruthy();
    const table = within(matrix).getByRole("table");
    for (const element of table.querySelectorAll("tbody tr")) {
      expect(element.getAttribute("data-row")?.startsWith("data:material")).toBe(true);
    }

    await user.click(
      within(row(table, "data:material")).getByRole("link", { name: "Materialstamm" }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/material"));
    expect(router.state.location.search).toEqual({
      q: "materialstamm",
      leadingOnly: true,
      order: "key",
    });

    router.history.back();
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/masterdata/data-ownership"));
    const back = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    expect(within(back).getByRole("button", { name: "Filter · 3" })).toBeTruthy();

    await user.click(within(back).getByRole("button", { name: "Filter · 3" }));
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    // No default is written: the plain matrix keeps its plain URL.
    expect(router.state.location.searchStr).toBe("");
    const field = within(back).getByRole("searchbox", { name: "Suchen: Objekt, Datengruppe" });
    expect((field as HTMLInputElement).value).toBe("");
    await user.type(field, "kunde");
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "kunde" }));
  });
});

describe("object view", () => {
  test("shows the data flow, the check result and the matrix with the object's rows marked", async () => {
    dataRows();
    const { queryClient } = await renderApp({
      url: "/r/main/masterdata/kunde",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kundenstamm"),
    );
    // The object's data flow, laid out on the main thread in jsdom.
    await viewsSettled(queryClient);
    const check = await screen.findByRole("complementary", { name: "Befunde" });
    expect(within(check).getByText("0 Fehler")).toBeTruthy();
    expect(within(check).getByText("1 Warnung")).toBeTruthy();
    expect(check.querySelector('[data-code="C4V-MD-003"]')?.textContent).toContain("Webshop");
    expect(document.querySelector('a[href*="/editor"]')).toBeNull();
    expect(await screen.findByRole("region", { name: "Datenfluss Kundenstamm" })).toBeTruthy();
    expect(document.querySelector('.react-flow__node[data-id="data:kunde"]')).not.toBeNull();

    const table = within(screen.getByRole("region", { name: "Datenhoheitsmatrix" })).getByRole(
      "table",
    );
    expect(row(table, "data:kunde").className).toContain("bg-info-card");
    expect(row(table, "data:material").className).not.toContain("bg-info-card");
    expect(screen.getByRole("button", { name: "Objekt" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    // Its links into the editor in Expert mode: master-data-check-result.test.tsx, without the
    // layout of the Expert view.
  });

  test("an unknown object is not found", async () => {
    await renderApp({ url: "/r/main/masterdata/nope", workspace: await workspace() });
    expect(await screen.findByText("Dieses Element gibt es in diesem Stand nicht.")).toBeTruthy();
  });

  test("a card selected in one object's data flow stays there: another object shows its Befunde", async () => {
    const { queryClient, router } = await renderApp({
      url: "/r/main/masterdata/kunde",
      workspace: await workspace(),
    });
    await viewsSettled(queryClient);
    // The ERP, in Kundenstamm's flow and in Materialstamm's: its details take the rail's place.
    const erp = await shown(() =>
      document.querySelector<HTMLElement>('.react-flow__node[data-id="element:erp"]'),
    );
    fireEvent.click(erp);
    expect(await screen.findByRole("complementary", { name: "Details: ERP" })).toBeTruthy();
    const worker = viewWorker();
    const derive = worker.derive.bind(worker);
    const gate = Promise.withResolvers<void>();
    const spy = vi.spyOn(worker, "derive").mockImplementation(async (...args) => {
      await gate.promise;
      return derive(...args);
    });
    try {
      await act(() =>
        router.navigate({
          to: "/r/$ref/masterdata/$id",
          params: { ref: "main", id: "material" },
        }),
      );
      await waitFor(() =>
        expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Materialstamm"),
      );
      fireEvent.click(
        await shown(() =>
          document.querySelector<HTMLElement>('.react-flow__node[data-id="element:erp"]'),
        ),
      );
      expect(screen.queryByRole("complementary", { name: "Details: ERP" })).toBeNull();
    } finally {
      gate.resolve();
      spy.mockRestore();
    }
    await viewsSettled(queryClient);
    await shown(() =>
      document.querySelector<HTMLElement>('.react-flow__node[data-id="data:material"]'),
    );
    expect(screen.queryByRole("complementary", { name: "Details: ERP" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Befunde" })).toBeTruthy();
  });
});

test.each(["de", "en"] as const)(
  "the data matrix has explicit row and column headers (%s)",
  async (locale) => {
    dataRows("data:material");
    await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
      locale,
    });
    const table = await screen.findByRole("table");
    for (const header of within(table).getAllByRole("columnheader"))
      expect(header.getAttribute("scope")).toBe("col");
    const rows = [...table.querySelectorAll("tbody tr")];
    expect(rows.length).toBeGreaterThan(0);
    for (const bodyRow of rows) {
      const header = within(bodyRow as HTMLElement).getByRole("rowheader");
      expect(header).toBe(bodyRow.firstElementChild);
      expect(header.getAttribute("scope")).toBe("row");
    }
    expect(
      within(row(table, "data:material.konstruktion")).getByRole("rowheader").textContent,
    ).toContain("Materialstamm");
  },
);
