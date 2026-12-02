// The views at company size, in a real browser: jsdom has no layout, so the unit tests
// (test/master-data.test.tsx, test/landscape-kpis.test.tsx, test/capabilities-width.test.ts)
// only check classes, links and the numbers behind the rules.
// - The Datenhoheitsmatrix scrolls inside its panel, with the header row and the first column
//   frozen; the page itself never scrolls sideways. In a small window the example's matrix
//   (a row per object, every object expanded into its groups: 13 rows × 7 system columns of at
//   least 96px) is larger than its panel in both directions, as a company's is in any.
// - The capability map starts readable in a narrow window, with its whole width; the
//   demo company's map at 3840, 1920 and 1440px is demo/map-capability-columns.spec.ts.
// - A KPI tile of the landscape is a link to where its number is listed.
import type { Locator } from "@playwright/test";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

/** The element's left and top edge in the window, rounded: frozen cells keep them. */
async function place(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("no box");
  return { x: Math.round(box.x), y: Math.round(box.y) };
}

test.describe("the Datenhoheitsmatrix in a small window", () => {
  // Narrow enough that the example's seven columns of at least 96px
  // overflow the panel.
  test.use({ viewport: { width: 820, height: 560 } });

  test("scrolls inside its panel; the header row and the first column stay in place", async ({
    page,
  }) => {
    await page.goto("/r/main/masterdata/data-ownership");
    const matrix = page.getByRole("region", { name: t("shell.pages.masterDataMatrix") });
    // A row per object and data group: „Zeilen: Daten“ and „Alle aufklappen“.
    await matrix
      .getByRole("group", { name: t("views.matrix.rows.label") })
      .getByRole("button", { name: t("views.matrix.rows.data"), exact: true })
      .click();
    await matrix
      .getByRole("button", { name: t("views.matrix.fold.expandAll"), exact: true })
      .click();
    const corner = matrix.getByRole("columnheader", { name: t("views.matrix.column.data") });
    const erp = matrix.getByRole("columnheader", { name: "ERP", exact: true });
    const row = matrix.locator('tr[data-row="data:material.konstruktion"]');
    const name = row.getByRole("rowheader");
    // The name is now a th; after the maintenance td, keep testing the same first system cell.
    const cell = row.getByRole("cell").nth(1);
    await expect(erp).toBeVisible();

    // The page itself never scrolls sideways (the cells' hidden texts widened it).
    const sideways = () =>
      page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      });
    expect(await sideways()).toBeLessThanOrEqual(0);

    // The table is larger than its panel both ways: the panel scrolls, not the page.
    const scroller = matrix.locator("[data-matrix-scroll]");
    const room = await scroller.evaluate((element) => ({
      across: element.scrollWidth - element.clientWidth,
      down: element.scrollHeight - element.clientHeight,
    }));
    expect(room.across).toBeGreaterThan(50);
    expect(room.down).toBeGreaterThan(50);

    const before = {
      corner: await place(corner),
      erp: await place(erp),
      name: await place(name),
      cell: await place(cell),
    };
    await scroller.evaluate((element) => element.scrollTo(element.scrollWidth, 60));
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(60);

    // The corner stays; the header row stays at the top and moves across with its columns; the
    // first column stays at the left and moves down with its rows; a plain cell moves both ways.
    expect(await place(corner)).toEqual(before.corner);
    const erpAfter = await place(erp);
    expect(erpAfter.y).toBe(before.erp.y);
    expect(erpAfter.x).toBeLessThan(before.erp.x - 50);
    const nameAfter = await place(name);
    expect(nameAfter.x).toBe(before.name.x);
    expect(nameAfter.y).toBe(before.name.y - 60);
    const cellAfter = await place(cell);
    expect(cellAfter.x).toBeLessThan(before.cell.x - 50);
    expect(cellAfter.y).toBe(before.cell.y - 60);
    // While cells are scrolled under it, the frozen column is marked (it draws its edge line).
    await expect(scroller).toHaveAttribute("data-scrolled", "");
    expect(await sideways()).toBeLessThanOrEqual(0);
  });
});

test.describe("the capability map in a narrow window", () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test("starts readable, with its whole width; the domains flow into the columns that fit", async ({
    page,
  }) => {
    await page.goto("/r/main/capabilities");
    const map = page.getByRole("region", { name: t("shell.pages.capabilities") });
    const viewport = map.locator(".react-flow__viewport");
    await expect(map.locator('.react-flow__node[data-id="capability:entwicklung"]')).toBeVisible();
    // The domains flow
    // into as many columns as fit the panel at the readable zoom (0.8), and the map starts with
    // all of them.
    const zoom = await viewport.evaluate((element) =>
      Number(/scale\(([\d.]+)\)/.exec((element as HTMLElement).style.transform)?.[1]),
    );
    expect(zoom).toBeGreaterThanOrEqual(0.795);
    expect(zoom).toBeLessThanOrEqual(1);
    const panel = await map.locator(".react-flow").boundingBox();
    const lefts = new Set<number>();
    let right = 0;
    for (const id of [
      "capability:vertrieb_service",
      "capability:entwicklung",
      "capability:supply_chain",
      "capability:fertigung",
      "capability:finanzen_verwaltung",
    ]) {
      const box = await map.locator(`.react-flow__node[data-id="${id}"]`).boundingBox();
      if (box === null || panel === null) throw new Error(`no box for ${id}`);
      lefts.add(Math.round(box.x));
      right = Math.max(right, box.x + box.width);
    }
    expect(lefts.size).toBeGreaterThan(1);
    expect(lefts.size).toBeLessThan(5);
    // the last column ends inside the panel
    expect(right).toBeLessThanOrEqual((panel?.x ?? 0) + (panel?.width ?? 0));
  });
});

test("a KPI tile of the landscape leads to where its number is listed", async ({ page }) => {
  await page.goto("/r/main/landscape");
  const tiles = page.getByRole("region", { name: t("explore.landscape.kpi.label") });
  // One Medienbruch, in Order-to-Cash: the tile opens that process.
  await tiles.getByRole("link", { name: t("explore.landscape.kpi.medienbrueche") }).click();
  await expect(page).toHaveURL(/\/r\/main\/process\/o2c$/);
  await expect(page.getByRole("heading", { level: 1, name: "Order-to-Cash" })).toBeVisible();

  // The shadow IT to review opens the review tab "Lokale Elemente".
  await page.goto("/r/main/landscape");
  await tiles.getByRole("link", { name: t("explore.landscape.kpi.shadowIt") }).click();
  await expect(page).toHaveURL(/\/r\/main\/review\/local$/);
});
