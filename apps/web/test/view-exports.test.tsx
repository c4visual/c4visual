import { deriveMasterDataMatrix, filterMasterDataMatrix, foldableObjects } from "@c4visual/views";
import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { masterDataRows } from "../src/features/export/table-rows";
import { matrixFilterOf } from "../src/features/masterdata/matrix-search";
import { createI18n } from "../src/i18n";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { renderApp, session } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}
test.each(["de", "en"] as const)(
  "%s viewer can find every current catalog format without import rights",
  async (locale) => {
    const { user } = await renderApp({
      url: "/r/main/e",
      locale,
      workspace: await workspace(),
      session: session({ role: "viewer" }),
    });
    await user.click(
      await screen.findByRole("button", {
        name: locale === "de" ? "Katalog exportieren" : "Export catalog",
      }),
    );
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(6);
    const urls = items.map((item) => new URL(item.getAttribute("href") ?? "", location.origin));
    expect(
      urls.every(
        (url) =>
          url.pathname === "/api/v1/refs/main/import/template" &&
          url.searchParams.get("locale") === locale,
      ),
    ).toBe(true);
    expect(urls.filter((url) => url.searchParams.get("format") === "xlsx")).toHaveLength(1);
    expect(
      urls
        .filter((url) => url.searchParams.get("format") === "csv")
        .map((url) => url.searchParams.get("content")),
    ).toEqual(["systems", "masterData", "interfaces", "capabilities", "fields"]);
  },
);

test("an Expert also downloads the documents of the version with their pictures", async () => {
  const { user } = await renderApp({
    url: "/r/main/e",
    workspace: await workspace(),
    session: session({ role: "expert" }),
  });
  await user.click(await screen.findByRole("button", { name: "Katalog exportieren" }));
  const item = screen.getByRole("menuitem", { name: "Dokumente mit Bildern (.zip)" });
  expect(item.getAttribute("href")).toBe("/api/v1/refs/main/documents/archive?locale=de");
});

test.each(["de", "en"] as const)(
  "%s matrix export rows match the current filtered table's headers, row order and actual translated symbols",
  async (locale) => {
    const compiled = await compiledExample();
    // The matrix as shown: its filters of an empty URL, the default system order.
    const matrix = filterMasterDataMatrix(
      deriveMasterDataMatrix(compiled.model, compiled.diagnostics),
      matrixFilterOf({}),
    );
    const i18n = createI18n(locale);
    const rows = masterDataRows(
      (key, options) => String(i18n.t(key as never, options as never)),
      matrix,
    );
    // Exports stay at group level: the table matches them with every object expanded, a
    // row per object and data group.
    localStorage.setItem("c4v.matrixRows.dataOwnership.u-dirk", "data");
    localStorage.setItem(
      "c4v.matrixExpanded.dataOwnership.u-dirk",
      JSON.stringify(foldableObjects(matrix)),
    );
    const { user } = await renderApp({
      url: "/r/main/masterdata/data-ownership",
      locale,
      workspace: await workspace(),
    });
    const region = await screen.findByRole("region", {
      name: locale === "de" ? "Datenhoheitsmatrix" : "Data ownership matrix",
    });
    const table = within(region).getByRole("table");
    expect(rows[0]).toEqual(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    );
    expect(rows.slice(1)).toHaveLength(matrix.rows.length);
    const bodyRows = table.querySelectorAll("tbody tr");
    expect([...bodyRows].map((row) => row.getAttribute("data-row"))).toEqual(
      matrix.rows.map((row) => row.data),
    );
    for (const [index, row] of matrix.rows.entries()) {
      const actual = bodyRows[index];
      expect(actual).toBeTruthy();
      for (const cell of row.cells)
        expect(actual?.textContent).toContain(i18n.t(`views.matrix.cell.${cell.kind}.symbol`));
    }
    await user.click(
      screen.getByRole("button", { name: locale === "de" ? "Exportieren" : "Export" }),
    );
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "SVG (.svg)",
      "PNG (2×)",
      locale === "de" ? "PDF (Drucken…)" : "PDF (Print…)",
      "Excel (.xlsx)",
      "CSV (.csv)",
    ]);
  },
);
