// The landscape's answers in a real browser, sampled in German/light and English/dark as the
// contrast checks sample them: "Einfärben nach" in the diagram panel's header row, the interfaces
// behind a line (a real pointer click on the line's route and Enter on the focused line), and
// "Umfeld zeigen" with "Alle zeigen". The header row is measured at 1280, 1440 and 1920 px, the
// widths it stays on one line at; each state is kept as a named PNG (`landscape-answers-*.png`),
// which CI's e2e job keeps in the `review-screenshots` artifact when the suite fails.
import type { Locator, Page } from "@playwright/test";
import { signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

/** The ERP's context; the admin starts in Management, which bundles a pair's interfaces. */
const ERP_CONTEXT = "/r/main/landscape?level=L2&focus=element%3Aerp";
const CRM_ERP = "edge:interface:element:crm|element:erp";
const NODE = (id: string) => `.react-flow__node[data-id="${id}"]`;
const WIDTHS = [1280, 1440, 1920] as const;

/** A named viewport PNG, kept beside the test's output and attached to the report. */
async function capture(page: Page, name: string) {
  await page.mouse.move(0, 0);
  const path = test.info().outputPath(`landscape-answers-${name}.png`);
  await page.screenshot({ path, animations: "disabled", caret: "hide" });
  await test.info().attach(`landscape-answers-${name}.png`, { path, contentType: "image/png" });
}

/**
 * How many lines the diagram panel's header row takes. Its children are centred on a line and
 * differ in height (a button, a text), so a child starts a new line only below the last line's
 * bottom.
 */
function headerLines(select: Locator): Promise<number> {
  return select.evaluate((element) => {
    const row = element.closest("div.flex-wrap");
    if (row === null) throw new Error("no header row");
    const boxes = [...row.children]
      .map((child) => child.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
      .sort((a, b) => a.top - b.top);
    let lines = 0;
    let bottom = Number.NEGATIVE_INFINITY;
    for (const box of boxes) {
      if (box.top >= bottom - 1) lines += 1;
      bottom = Math.max(bottom, box.bottom);
    }
    return lines;
  });
}

for (const [locale, colorScheme] of [
  ["de", "light"],
  ["en", "dark"],
] as const) {
  test.describe(`${locale} ${colorScheme}`, () => {
    test.use({ locale, colorScheme, storageState: { cookies: [], origins: [] } });

    test("colour by, the interfaces behind a line, the neighbourhood", async ({ page }) => {
      const tr = locale === "de" ? t : tEn;
      await signIn(page, "admin", ERP_CONTEXT);
      const diagram = page.getByRole("region", { name: tr("explore.landscape.diagram") });
      const select = diagram.getByRole("combobox", { name: tr("explore.landscape.colorBy") });
      // The landscape starts coloured by Lebenszyklus; the legend names the property.
      await expect(select).toHaveValue("property:lifecycle");
      await expect(diagram.locator(NODE("element:crm"))).toBeVisible();
      await expect(diagram.locator('[data-legend^="landscape:"]').first()).toBeVisible();
      await page.setViewportSize({ width: 1440, height: 900 });
      await capture(page, `${locale}-${colorScheme}-1440-start`);
      // Standard is an explicit value in the URL, so a copied link reopens uncoloured.
      await select.selectOption("standard");
      await expect.poll(() => new URL(page.url()).searchParams.get("colorBy")).toBe("standard");
      await expect(diagram.locator('[data-legend^="landscape:"]')).toHaveCount(0);

      // The header row with Standard (Filter, Einfärben nach, the collapse buttons) at three
      // widths: one line from 1440 px on, as for the capability map's select.
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await expect(select).toBeVisible();
        const lines = await headerLines(select);
        test.info().annotations.push({
          type: "header row",
          description: `${locale} ${colorScheme} ${width}px: ${lines} line(s)`,
        });
        if (width >= 1440) expect(lines, `header row at ${width}px`).toBe(1);
        await capture(page, `${locale}-${colorScheme}-${width}-standard`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });

      // Einfärben nach: the legend names the property.
      await select.selectOption("property:lifecycle");
      await expect.poll(() => new URL(page.url()).searchParams.get("property")).toBe("lifecycle");
      await expect(diagram.locator('[data-legend^="landscape:"]').first()).toBeVisible();
      await capture(page, `${locale}-${colorScheme}-1440-colour`);

      // A real click on a point of the line's route: hit-testing reaches the line there, no card
      // or label covers it. The point nearest the middle where the line itself is hit, clicked
      // with the mouse: a straight line's path has no height, which a locator's click takes for
      // not visible (the system's context is centred).
      const line = diagram.locator(`.react-flow__edge[data-id="${CRM_ERP}"]`);
      const route = line.locator(".react-flow__edge-interaction");
      const point = await route.evaluate((element) => {
        const path = element as SVGPathElement;
        path.scrollIntoView({ block: "nearest", inline: "nearest" });
        const matrix = path.getScreenCTM();
        if (matrix === null) throw new Error("the line is not drawn");
        for (const share of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
          const at = path.getPointAtLength(path.getTotalLength() * share);
          const screen = new DOMPoint(at.x, at.y).matrixTransform(matrix);
          if (document.elementFromPoint(screen.x, screen.y) === path)
            return { x: screen.x, y: screen.y };
        }
        throw new Error("no point of the line can be clicked");
      });
      await page.mouse.click(point.x, point.y);
      // The sheet stands beside the diagram's frame, not inside it (#449).
      const sheet = page.getByRole("complementary", {
        name: tr("explore.landscape.edgeInterfaces"),
      });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator("[data-interface]")).toHaveCount(2);
      await capture(page, `${locale}-${colorScheme}-1440-line`);
      // Escape closes it and puts the focus on the line; Enter there opens it again.
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(line).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: tr("explore.element.close") }).click();
      await expect(sheet).toBeHidden();

      // Umfeld zeigen keeps the CRM's neighbourhood; Alle zeigen shows everything again.
      await diagram.locator(NODE("element:crm")).click();
      await page.getByRole("button", { name: tr("explore.landscape.showNeighbourhood") }).click();
      await expect.poll(() => new URL(page.url()).searchParams.get("around")).toBe("element:crm");
      const hidden = diagram.getByRole("status").filter({ hasText: /ausgeblendet|hidden/ });
      await expect(hidden).toBeVisible();
      await capture(page, `${locale}-${colorScheme}-1440-neighbourhood`);
      await diagram.getByRole("button", { name: tr("explore.landscape.showAll") }).click();
      await expect.poll(() => new URL(page.url()).searchParams.get("around")).toBeNull();
      expect(new URL(page.url()).searchParams.get("property")).toBe("lifecycle");
    });
  });
}
