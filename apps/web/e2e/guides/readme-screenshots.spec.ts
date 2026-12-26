// The README's screenshots: the hero image and the shots of the "Look and feel"
// gallery that no guide shows, of the demo company, in English. The gallery also shows three of
// the guides' own screenshots (docs/img/). Part of the Playwright project `guides` (after `demo`
// on the same stack, `pnpm e2e --demo -- --project guides`, CI job e2e), after
// guide-screenshots.spec.ts and before readme-sent-proposal.spec.ts, which sends a change
// proposal that these screens must not show (one worker, files in alphabetical order). Compared
// with docs/img/readme/<name>.png pixel for pixel, as the guides' are, each retaining its
// real image as `readme-<name>-actual.png` (apps/web/notes/compose-interview-lifecycle.md, Guide
// screenshots).

import {
  fitDiagram,
  fixCommitIds,
  fixCommittedAt,
  growWindowTo,
  NODE,
  README_STATE,
  shootReadme,
  showMode,
  signInLocalAdmin,
} from "../support/guides";
import { expect, test } from "../support/test";
import { tEn as tr } from "../support/texts";

test.describe("the README screenshots", () => {
  test.use({ locale: "en", colorScheme: "light", storageState: README_STATE });

  test.beforeAll(async ({ browser }) => {
    await signInLocalAdmin(browser, "en", README_STATE);
  });

  test.beforeEach(async ({ page }) => {
    await fixCommittedAt(page);
  });

  test.describe("at the hero's width", () => {
    // About 1600px wide, as the README shows it full width; 1569px high, the window ends just
    // below the diagram's panel: the canvas is sized to the whole fitted graph, so the
    // page header, the strip „At a glance“ and every band of the overview are on one screen.
    test.use({ viewport: { width: 1600, height: 1569 } });

    test("the hero: the company landscape, its overview opened one level", async ({ page }) => {
      // Management's overview of collapsed bands, the operations band and the shop floor
      // opened: the business band of the demo company holds about 40 systems, too many to read
      // in one picture, so it stays one card.
      await page.goto("/r/main/landscape?collapsed=level:isa4,external");
      const diagram = page.getByRole("region", { name: tr("explore.landscape.diagram") });
      await expect(diagram.locator(`${NODE("group:level:isa4")} [data-collapsed]`)).toBeVisible();
      await expect(diagram.locator(NODE("element:mes"))).toBeVisible();
      await expect(page.getByText(tr("explore.landscape.kpi.medienbrueche"))).toBeVisible();
      await fitDiagram(page, diagram);
      await shootReadme(page, "hero");
    });
  });

  test.describe("at the hero's width", () => {
    test.use({ viewport: { width: 1600, height: 900 } });

    test("a system's context, one click from the landscape", async ({ page }) => {
      // Where the landscape's "Open" on the MES leads. Without the details sheet the
      // canvas has the page's width, and fitted to the whole context its system names are
      // readable at the README's size; the window ends below the diagram's panel. (The
      // ERP of the demo company talks to some 40 systems: its context is no picture for the
      // README.)
      await page.goto("/r/main/landscape?level=L2&focus=element:mes");
      await expect(page.getByRole("heading", { level: 1, name: "MES" })).toBeVisible();
      const diagram = page.getByRole("region", { name: tr("explore.landscape.diagram") });
      await expect(diagram.locator(NODE("element:erp"))).toBeVisible();
      await expect(page.locator("[data-sheet]")).toHaveCount(0);
      await fitDiagram(page, diagram);
      await growWindowTo(page, diagram);
      await fitDiagram(page, diagram);
      await growWindowTo(page, diagram);
      await shootReadme(page, "system-context");
    });
  });

  test.describe("wide enough for every leading system", () => {
    // The columns share the width, each at least as wide as its heading's
    // longest word; 2080 holds every leading one (they need about 2030).
    test.use({ viewport: { width: 2080, height: 900 } });

    test("the data ownership matrix, its leading systems", async ({ page }) => {
      // "Only leading systems": the columns of the systems that lead a piece of
      // Stammdaten, all of them beside each other at this width, so the picture ends on a whole
      // column, not on a cut-off name.
      await page.goto("/r/main/masterdata/data-ownership?leadingOnly=true");
      const matrix = page.getByRole("region", { name: tr("shell.pages.masterDataMatrix") });
      // A row per Stammdaten object, the systems across („Rows: Data“): the demo
      // company has more systems than objects, so the systems would go down by default.
      await matrix
        .getByRole("group", { name: tr("views.matrix.rows.label") })
        .getByRole("button", { name: tr("views.matrix.rows.data"), exact: true })
        .click();
      await expect(matrix.getByRole("columnheader", { name: "ERP", exact: true })).toBeVisible();
      await expect(matrix.locator('tr[data-row="data:material"]')).toBeVisible();
      const scroller = matrix.locator("[data-matrix-scroll]");
      const { scrollWidth, clientWidth } = await scroller.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));
      expect(scrollWidth, "every column beside the others").toBeLessThanOrEqual(clientWidth);
      await shootReadme(page, "master-data-matrix");
    });
  });

  test.describe("in dark theme", () => {
    // The theme preference is "system" by default, so the emulated scheme picks the theme.
    test.use({ colorScheme: "dark" });

    test("the DSL editor with the model's findings", async ({ page }) => {
      await showMode(page, "expert");
      // Of versand_export.c4v's two findings (the demo company's README) the one shown is the Medienbruch
      // of the order shipment on line 41: the packing list typed into the customs software, a warning
      // squiggle. The cursor there scrolls it into view, and the file tree counts every file's
      // findings.
      const search = new URLSearchParams({
        file: "departments/versand_export/versand_export.c4v",
        line: "41",
        column: "10",
      });
      await page.goto(`/r/main/editor?${search.toString()}`);
      await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
      await expect(page.locator(".monaco-editor .squiggly-warning")).toHaveCount(1);
      // The colours by role have arrived: only the language server's semantic tokens set
      // a declared id in SemiBold, Monaco's `bold` token class; before them the Monarch pass shows.
      await expect(page.locator(".monaco-editor .view-lines .mtkb").first()).toBeVisible();
      // The preview follows the cursor into the process: its journey, drawn.
      const preview = page.getByRole("region", { name: tr("editor.preview.label"), exact: true });
      const view = tr("editor.preview.view.journey", {
        name: "Getriebemotoren verpacken, verzollen und versenden",
      });
      await expect(
        preview.getByLabel(tr("editor.preview.canvas", { view }), { exact: true }),
      ).toBeVisible();
      await expect(preview.getByText(tr("explore.state.deriving"))).toHaveCount(0);
      // No cursor in the picture (Monaco blinks it while focused); the page from its top.
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        window.scrollTo(0, 0);
      });
      await expect(page.locator(".monaco-editor.focused")).toHaveCount(0);
      await fixCommitIds(page);
      await shootReadme(page, "editor-dark");
    });
  });
});
