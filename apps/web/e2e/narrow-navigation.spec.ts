// Actual reflow and focus at phone width and the effective viewport of a laptop at 200% zoom.
// No layout claims are inferred from jsdom. Existing desktop designs remain covered separately.
import { ProposalsResponse } from "@c4visual/api-contract";
import { proposal, page as proposalPage } from "../test/proposal-data";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 720, height: 450 },
] as const) {
  test.describe(`compact navigation at ${viewport.width}px`, () => {
    test.use({ viewport });
    test("content starts in view, tables scroll inside, the sheet navigates and returns focus", async ({
      page,
    }, info) => {
      // The read-only CI company has no proposals. Supply one validated row for table geometry;
      // identity, model, activity and other requests still use the real server. No server writes.
      const rows = ProposalsResponse.parse(
        proposalPage([
          proposal(1, {
            title: "Änderungsvorschlag für Vertrieb und Einkauf",
          }),
        ]),
      );
      await page.route(/\/api\/v1\/proposals(?:\?.*)?$/, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        await route.fulfill({ json: rows });
      });
      const capture = async (name: string, fullPage: boolean) => {
        const imagePath = info.outputPath(`${name}.png`);
        await page.screenshot({ path: imagePath, fullPage });
        await info.attach(name, { path: imagePath, contentType: "image/png" });
      };
      const navigation = page.getByRole("navigation", { name: t("shell.nav.label"), exact: true });
      const menu = page.getByRole("button", { name: t("shell.nav.open"), exact: true });
      for (const path of ["review", "masterdata/data-ownership"] as const) {
        await page.goto(`/r/main/${path}`);
        const heading = page.getByRole("heading", { level: 1 });
        await expect(heading).toBeVisible();
        await expect(menu).toBeVisible();
        await expect(navigation).toHaveCount(0);
        await expect(page.getByRole("table")).toBeVisible();
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        const box = await heading.boundingBox();
        if (box === null) throw new Error("The visible page heading has no bounding box");
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          )
          .toBeLessThanOrEqual(0);
        await capture(`content-${path.replaceAll("/", "-")}-${viewport.width}`, true);
      }
      await menu.click();
      const sheet = page.getByRole("dialog", { name: t("shell.nav.label"), exact: true });
      await expect(sheet).toBeVisible();
      await expect(
        sheet.getByRole("button", { name: t("shell.nav.close"), exact: true }),
      ).toBeFocused();
      // A short zoomed window can scroll the rail while keeping the close control available.
      const lastEntry = sheet.locator('a[href="/r/main/review"]');
      await lastEntry.scrollIntoViewIfNeeded();
      await expect(lastEntry).toBeInViewport();
      await expect(
        sheet.getByRole("button", { name: t("shell.nav.close"), exact: true }),
      ).toBeInViewport();
      await capture(`sheet-${viewport.width}`, false);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(menu).toBeFocused();
      await menu.click();
      await sheet.getByRole("link", { name: t("nav.processes"), exact: true }).click();
      await expect(page).toHaveURL(/\/r\/main\/process$/);
      await expect(
        page.getByRole("heading", { level: 1, name: t("explore.processes.title"), exact: true }),
      ).toBeVisible();
      await expect(sheet).toBeHidden();
      await expect(menu).toBeFocused();
    });
  });
}
