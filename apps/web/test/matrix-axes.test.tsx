// The Datenhoheitsmatrix, the Busmatrix and
// „Prozesse × Systeme“ on the golden example. Each fills the width (its columns share it, each at
// least as wide as its heading needs and at least 96px), its headings are horizontal and
// wrap to two lines between words, an object's chevron inline before its name (the full name on
// hover and as the accessible name, no rotated text), and the one scroll area never hands the
// wheel over to the page. The Datenhoheitsmatrix has a column per object whose chevron expands it into its groups
// (a per-user preference); the Busmatrix names the roles as text and has no switch; „Zeilen: … |
// …“ stays on the other two. jsdom has no layout: e2e/demo/matrices-fit.spec.ts measures the
// window on the demo company.

import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { withFieldCounts } from "../src/features/masterdata/data-model-page";
import { firstColumnWidth, longerListDown } from "../src/features/masterdata/matrix-axes";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { renderApp, session } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });

/** The switch „Zeilen“ of the page and its pressed option. */
function rowsSwitch(): HTMLElement {
  return screen.getByRole("group", { name: "Zeilen" });
}

function pressed(): string | null | undefined {
  return within(rowsSwitch())
    .getAllByRole("button")
    .find((button) => button.getAttribute("aria-pressed") === "true")?.textContent;
}

function classes(element: Element | null | undefined): string[] {
  return [...(element?.classList ?? [])];
}

/** The values of `attribute` on the body rows and on the header cells that carry it. */
function axes(table: HTMLElement, attribute: string) {
  return {
    rows: [...table.querySelectorAll(`tbody tr[${attribute}]`)].length,
    columns: [...table.querySelectorAll(`thead th[${attribute}]`)].length,
  };
}

/**
 * The table fills the width and its columns share it: fixed layout, a first column of its own
 * width, each other column at least as wide as its heading needs and at least 96px (jsdom has no
 * room to share, so the columns take their minimums). Every column heading is horizontal
 * (nothing rotated), centred, at most two lines that break only between its words (no automatic
 * hyphen, each word an inline block), and names itself in full on hover.
 */
function expectFullWidth(table: HTMLElement): void {
  expect(classes(table)).toEqual(expect.arrayContaining(["w-full", "table-fixed"]));
  const columns = [...table.querySelectorAll<HTMLElement>("colgroup col")];
  const widths = columns.map((column) => Number.parseFloat(column.style.width));
  expect(widths[0]).toBeGreaterThanOrEqual(160);
  const text = table.querySelector<HTMLElement>("col[data-text-column]");
  const shared = widths.slice(text === null ? 1 : 2);
  expect(shared.length).toBeGreaterThan(0);
  for (const width of shared) expect(width).toBeGreaterThanOrEqual(96);
  expect(Number.parseFloat(table.style.minWidth)).toBe(
    widths.reduce((sum, width) => sum + width, 0),
  );
  const labels = [...table.querySelectorAll("thead [data-head-label]")];
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) {
    expect(classes(label)).toEqual(expect.arrayContaining(["line-clamp-2", "hyphens-manual"]));
    expect(classes(label)).not.toContain("hyphens-auto");
    expect(classes(label)).not.toContain("break-words");
    const words = [...label.querySelectorAll("[data-heading-word]")];
    expect(words.length).toBeGreaterThan(0);
    for (const word of words) expect(classes(word)).toContain("inline-block");
    const head = label.closest("th");
    expect(classes(head)).toContain("text-center");
    expect(head?.getAttribute("title")?.length).toBeGreaterThan(0);
  }
  expect(table.querySelector("[data-slanted]")).toBeNull();
  expect(table.innerHTML).not.toMatch(/rotate/u);
  expect(classes(table.querySelector("thead"))).toEqual(
    expect.arrayContaining(["sticky", "top-0"]),
  );
}

/** The scroller of a matrix page: the one scroll area, which keeps the wheel. */
function expectOneScrollArea(table: HTMLElement): HTMLElement {
  const scroller = table.parentElement;
  if (scroller === null) throw new Error("no scroller");
  expect(scroller.hasAttribute("data-matrix-scroll")).toBe(true);
  expect(classes(scroller)).toEqual(
    expect.arrayContaining(["overflow-auto", "overscroll-contain", "min-h-0"]),
  );
  // The page around it fills the window: `main` is the room under the top bar.
  expect(classes(document.getElementById("content"))).toEqual(
    expect.arrayContaining(["min-h-0", "flex-1"]),
  );
  expect(document.querySelector(".h-dvh")).not.toBeNull();
  return scroller;
}

/** The headings of each header line, by their hover text. */
function headingLines(table: HTMLElement): string[][] {
  return [...table.querySelectorAll("thead tr")].map((row) =>
    [...row.querySelectorAll("th")].map(
      (head) => head.getAttribute("title") ?? head.textContent ?? "",
    ),
  );
}

describe("which list goes down", () => {
  test("the longer one; the design's rows when both are as long", () => {
    expect(longerListDown(["data", "systems"], [13, 9])).toBe("data");
    expect(longerListDown(["data", "systems"], [5, 7])).toBe("systems");
    expect(longerListDown(["data", "systems"], [5, 5])).toBe("data");
  });

  test("the first column is as wide as its names, between 160 and 320px", () => {
    expect(firstColumnWidth("System", [{ name: "ERP" }])).toBe(160);
    const long = firstColumnWidth("System", [{ name: "Bearbeitungszentrum Großteile" }]);
    expect(long).toBeGreaterThan(160);
    expect(long).toBeLessThan(320);
    expect(firstColumnWidth("Prozess", [{ name: "x".repeat(200) }])).toBe(320);
  });
});

describe("the Datenhoheitsmatrix", () => {
  test("a column per object, full width, horizontal headings; a chevron opens an object's groups", async () => {
    const { user } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    // The example has 5 objects and 7 systems: the systems go down, an object per column.
    expect(pressed()).toBe("Systeme");
    let table = within(matrix).getByRole("table");
    expectOneScrollArea(table);
    expectFullWidth(table);
    expect(axes(table, "data-system").rows).toBe(7);
    expect(axes(table, "data-column").columns).toBe(5);
    expect(headingLines(table)).toHaveLength(1);
    // Materialstamm folds its four groups: the PLM leads one of them, so its cell is F.
    const material = table.querySelector<HTMLElement>('thead th[data-column="data:material"]');
    expect(material?.getAttribute("aria-label")).toBe(
      "Materialstamm · gepflegt von Einkauf, Konstruktion, Produktion, Vertrieb",
    );
    const cell = (system: string, data: string) =>
      within(matrix)
        .getByRole("table")
        .querySelector(`tr[data-system="${system}"] td[data-column="${data}"] [title]`)
        ?.getAttribute("title");
    expect(cell("element:plm", "data:material")).toBe("führend");
    expect(cell("element:erp", "data:material")).toBe("führend");
    // The chevron stands inline before the name, on its first line: inside the heading's
    // text, before the link, with the name's first word right after it; the chip stays below.
    const label = material?.querySelector("[data-head-label]");
    const chevron = label?.firstElementChild;
    expect(chevron?.matches("button[data-fold][data-inline]")).toBe(true);
    expect(classes(chevron)).toEqual(expect.arrayContaining(["inline-flex", "align-[-3px]"]));
    expect(chevron?.nextElementSibling?.tagName).toBe("A");
    expect(chevron?.nextElementSibling?.querySelector("[data-heading-word]")?.textContent).toBe(
      "Materialstamm",
    );
    expect(material?.querySelectorAll("[data-fold]")).toHaveLength(1);
    // An object without groups has no chevron.
    expect(table.querySelector('thead th[data-column="data:arbeitsplan"] [data-fold]')).toBeNull();

    await user.click(within(matrix).getByRole("button", { name: "Materialstamm aufklappen" }));
    table = within(matrix).getByRole("table");
    // A second heading line under the object: its own consumers („ganzes Objekt“), its groups.
    const [first = [], second = []] = headingLines(table);
    expect(first).toContain("Materialstamm");
    expect(second).toEqual([
      "Materialstamm · ganzes Objekt",
      "Materialstamm · Dispositionsdaten · gepflegt von Produktion",
      "Materialstamm · Einkaufsdaten · gepflegt von Einkauf",
      "Materialstamm · Konstruktionsdaten · gepflegt von Konstruktion",
      "Materialstamm · Vertriebsdaten · gepflegt von Vertrieb",
    ]);
    expect(
      table.querySelector('thead th[data-object="data:material"]')?.getAttribute("colspan"),
    ).toBe("5");
    // Each group keeps its own markers: the PLM leads only the Konstruktionsdaten.
    expect(cell("element:plm", "data:material.konstruktion")).toBe("führend");
    expect(cell("element:plm", "data:material.dispo")).toBeUndefined();
    expect(cell("element:erp", "data:material.konstruktion")).toBe("Konsument");
    expect(
      within(matrix)
        .getByRole("button", { name: "Materialstamm zuklappen" })
        .getAttribute("aria-expanded"),
    ).toBe("true");

    // The expanded set survives a reload.
    cleanup();
    const reloaded = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    const again = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    expect(again.querySelector('thead th[data-column="data:material.dispo"]')).not.toBeNull();

    // „Alle aufklappen“ and „Alle zuklappen“ beside the Filter button.
    await reloaded.user.click(within(again).getByRole("button", { name: "Alle aufklappen" }));
    expect(again.querySelectorAll('thead [data-fold][aria-expanded="true"]')).toHaveLength(3);
    expect(
      (within(again).getByRole("button", { name: "Alle aufklappen" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await reloaded.user.click(within(again).getByRole("button", { name: "Alle zuklappen" }));
    expect(headingLines(within(again).getByRole("table"))).toHaveLength(1);
    expect(localStorage.getItem("c4v.matrixExpanded.dataOwnership.u-dirk")).toBe("[]");
  });

  test("Zeilen: Daten | Systeme swaps the axes; the chevron sits in the row heading; the choice survives a reload", async () => {
    const first = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      workspace: await workspace(),
    });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    // The switch stands beside the Filter button, in the panel's header row.
    expect(rowsSwitch().closest("[data-rows-switch]")?.parentElement).toBe(
      screen.getByRole("button", { name: "Filter" }).closest("section > div"),
    );
    await first.user.click(within(rowsSwitch()).getByRole("button", { name: "Daten" }));
    expect(pressed()).toBe("Daten");
    let table = within(matrix).getByRole("table");
    expectFullWidth(table);
    expect(axes(table, "data-row").rows).toBe(5);
    expect(axes(table, "data-column").columns).toBe(7);
    // „gepflegt von“ is a text column of its own width.
    expect(table.querySelector("col[data-text-column]")).not.toBeNull();
    const kunde = table.querySelector<HTMLElement>('tr[data-row="data:kunde"]');
    if (kunde === null) throw new Error("no row");
    await first.user.click(within(kunde).getByRole("button", { name: "Kundenstamm aufklappen" }));
    table = within(matrix).getByRole("table");
    expect(
      [...table.querySelectorAll("tbody tr")]
        .map((row) => row.getAttribute("data-row"))
        .filter((key) => key?.startsWith("data:kunde")),
    ).toEqual(["data:kunde", "data:kunde.kaufmaennisch", "data:kunde.kontakt"]);
    // The CRM leads the Kontakt- und Vertriebsdaten.
    expect(
      table
        .querySelector('tr[data-row="data:kunde.kontakt"] td[data-column="element:crm"] [title]')
        ?.getAttribute("title"),
    ).toBe("führend");
    expect(first.router.state.location.search).toEqual({});

    // A reload: the same user sees the data down again, Kundenstamm open.
    cleanup();
    await renderApp({ url: "/r/main/masterdata/data-ownership", workspace: await workspace() });
    await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    expect(pressed()).toBe("Daten");
    expect(document.querySelector('tbody tr[data-row="data:kunde.kontakt"]')).not.toBeNull();
  });

  test("Experts see a small grey id under each row's name", async () => {
    await renderApp({
      url: "/r/main/masterdata/data-ownership",
      session: session({ role: "expert" }),
      workspace: await workspace(),
    });
    await waitFor(() => expect(document.querySelector("tbody tr[data-system]")).not.toBeNull());
    const erp = document.querySelector('tr[data-system="element:erp"] th');
    expect(erp?.querySelector(".font-mono")?.textContent).toBe("erp");
    // When the first column shrinks to its names, an id is cut, the full id on hover.
    expect(classes(erp?.querySelector(".font-mono"))).toContain("truncate");
    expect(erp?.querySelector(".font-mono")?.getAttribute("title")).toBe("erp");
    // The heading cells' padding is the table's, which shrinks before it scrolls sideways.
    const table = document.querySelector<HTMLElement>("[data-matrix-scroll] table");
    expect(table?.style.getPropertyValue("--c4v-matrix-pad")).toBe("8px");
    expect(table?.querySelector("colgroup")?.getAttribute("data-shrink")).toBe("none");
    expect(classes(erp)).toContain("px-[var(--c4v-matrix-pad,8px)]");
  });

  test("the object view keeps the switch; its matrix stays bounded on the scrolling page", async () => {
    localStorage.setItem("c4v.matrixRows.dataOwnership.u-dirk", "systems");
    await renderApp({ url: "/r/main/masterdata/kunde", workspace: await workspace() });
    const matrix = await screen.findByRole("region", { name: "Datenhoheitsmatrix" });
    expect(pressed()).toBe("Systeme");
    const scroller = matrix.querySelector("[data-matrix-scroll]");
    expect(classes(scroller).some((name) => name.startsWith("max-h-["))).toBe(true);
    expect(classes(scroller)).toContain("overscroll-contain");
    expect(classes(document.getElementById("content"))).not.toContain("flex-1");
    // The object's column is marked, as its row is the other way round.
    expect(matrix.querySelector('thead th[data-column="data:kunde"]')?.className).toContain(
      "bg-info-card",
    );
    expect(matrix.querySelector('thead th[data-column="data:material"]')?.className).not.toContain(
      "bg-info-card",
    );
  });
});

describe("the Busmatrix", () => {
  test("the longer list goes down without a switch; the cells name the roles as text", async () => {
    await renderApp({
      url: "/r/main/masterdata/data-model?view=busMatrix",
      session: KEYUSER,
      workspace: await workspace(),
    });
    const panel = await screen.findByRole("region", { name: "Busmatrix" });
    // The example's three records reach four dimensions: the dimensions go down.
    expect(screen.queryByRole("group", { name: "Zeilen" })).toBeNull();
    const table = within(panel).getByRole("table", { name: "Busmatrix" });
    expectOneScrollArea(table);
    expectFullWidth(table);
    expect(axes(table, "data-column").rows).toBe(4);
    expect(axes(table, "data-record").columns).toBe(3);
    const roles = table.querySelector(
      'tr[data-column="data:kunde"] td[data-record="data:rechnung"] [data-roles]',
    );
    expect(roles?.textContent).toBe("Rechnungsempfänger");
    expect(table.querySelector(".bg-track, .bg-accent-tint")).toBeNull();
    // A record's heading: its name, no fields.
    expect(
      table.querySelector('thead th[data-record="data:rechnung"]')?.getAttribute("title"),
    ).toBe("Ausgangsrechnung");
  });

  test("the export keeps its orientation and adds each record's field counts after its name", () => {
    const t = (key: string) =>
      ({ fields: "Felder", described: "mit Bedeutung" })[
        key.split(".").at(-1) as "fields" | "described"
      ];
    const rows = withFieldCounts(
      t as never,
      [
        ["Bewegungsdaten", "Kundenstamm"],
        ["Ausgangsrechnung", "Rechnungsempfänger"],
        ["Lagerbestand", ""],
      ],
      { rows: [{ fact: "data:rechnung" }, { fact: "data:lagerbestand" }] } as never,
      {
        facts: [
          { fact: "data:rechnung", fields: 8, described: 0 },
          { fact: "data:lagerbestand", fields: 4, described: 3 },
        ],
      } as never,
    );
    expect(rows).toEqual([
      ["Bewegungsdaten", "Felder", "mit Bedeutung", "Kundenstamm"],
      ["Ausgangsrechnung", "8", "0", "Rechnungsempfänger"],
      ["Lagerbestand", "4", "3", ""],
    ]);
  });
});

describe("Prozesse × Systeme", () => {
  test("Zeilen: Prozesse | Systeme; full width; the footnote stays outside the scroller", async () => {
    const first = await renderApp({
      url: "/r/main/e/process-matrix",
      workspace: await workspace(),
    });
    const table = await screen.findByRole("table", { name: "Prozesse × Systeme" });
    // Three processes, five systems and „ohne IT“: the systems go down.
    expect(pressed()).toBe("Systeme");
    const scroller = expectOneScrollArea(table);
    expectFullWidth(table);
    expect(
      [...table.querySelectorAll("tbody tr")].map((row) => row.getAttribute("data-system")),
    ).toEqual(["element:crm", "element:edi", "element:erp", "element:wms", "element:mes", "none"]);
    // A process's heading: its department and totals on hover and in its text for screen readers
    // (jsdom's accessible names drop the spaces around „·“, so the text is compared).
    const p2p = table.querySelector('thead th[data-row="process:p2p"]');
    expect(p2p?.getAttribute("title")).toBe("Procure-to-Pay · Einkauf · 6 Schritte · 3 Systeme");
    expect(p2p?.textContent).toBe("Procure-to-Pay · Einkauf · 6 Schritte · 3 Systeme");
    // A row heading: the name in bold; the totals on hover and for screen readers.
    const erp = table.querySelector('tr[data-system="element:erp"] th');
    expect(erp?.getAttribute("title")).toBe("ERP · in 3 Prozessen");
    expect(erp?.querySelector(".sr-only")?.textContent).toBe(" · in 3 Prozessen");
    expect(
      within(table).getByRole("link", {
        name: "Procure-to-Pay: 1 Schritt ohne IT",
      }),
    ).toBeTruthy();
    // The footnote is the panel's, under the scroller: it never scrolls away.
    const footnote = screen.getByText(
      "Zahl = Schritte des Prozesses im System · ein Klick öffnet die Journey mit diesen Schritten",
    );
    expect(scroller.contains(footnote)).toBe(false);
    expect(scroller.nextElementSibling).toBe(footnote);
    expect(classes(footnote)).toContain("shrink-0");
    expect(classes(scroller.parentElement)).toEqual(
      expect.arrayContaining(["flex", "min-h-0", "flex-col"]),
    );

    await first.user.click(within(rowsSwitch()).getByRole("button", { name: "Prozesse" }));
    await waitFor(() => expect(document.querySelectorAll("tbody tr[data-row]").length).toBe(3));
    expect(first.router.state.location.search).toEqual({});
    cleanup();
    await renderApp({ url: "/r/main/e/process-matrix", workspace: await workspace() });
    await screen.findByRole("table", { name: "Prozesse × Systeme" });
    expect(pressed()).toBe("Prozesse");
  });

  test("keyboard focus: the matrix's links in reading order, nothing reorders them", async () => {
    localStorage.setItem("c4v.matrixRows.processMatrix.u-dirk", "processes");
    await renderApp({ url: "/r/main/e/process-matrix", workspace: await workspace() });
    const table = await screen.findByRole("table", { name: "Prozesse × Systeme" });
    // No tab stop of its own and no positive tabindex: the order is the DOM's (the headings'
    // links first, then row by row the process and its counts).
    expect(table.querySelectorAll("[tabindex]").length).toBe(0);
    const links = within(table)
      .getAllByRole("link")
      .map((link) => link.getAttribute("aria-label") ?? link.textContent);
    expect(links.slice(0, 6)).toEqual([
      "CRM",
      "EDI-Konverter",
      "ERP",
      "Lagerverwaltung (LVS)",
      "MES",
      "Procure-to-Pay",
    ]);
    expect(links[6]).toBe("Procure-to-Pay · EDI-Konverter: 1 Schritt");
    // The switch comes before the matrix, after the filter.
    const order = [
      screen.getByRole("combobox", { name: "Abteilung" }),
      ...within(rowsSwitch()).getAllByRole("button"),
      within(table).getByRole("link", { name: "CRM" }),
    ];
    for (let index = 1; index < order.length; index += 1) {
      const before = order[index - 1];
      const after = order[index];
      if (before === undefined || after === undefined) throw new Error("missing");
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});
