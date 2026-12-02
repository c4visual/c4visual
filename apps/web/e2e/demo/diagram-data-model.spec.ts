// The data model diagram on the demo company:
// Stammdaten · Datenmodell opens on „Diagramm“, the overview of the records and their Stammdaten; a
// click on the Rechnungsposition opens its star, the breadcrumb returns to the overview;
// „Präsentieren“ shows only the diagram on the whole screen and „Alles einpassen“ fits every card
// into it; Esc ends it. The KPI page of Nettoumsatz links into the star of its record.
//
// Part of the Playwright project `demo` (`pnpm e2e --demo`, CI job e2e), after demo-load.spec.ts
// (one worker, files in alphabetical order: „diagram-…“ after „demo-load“): it needs the demo
// company on main. It writes nothing and switches no mode, so the admin's stored preferences stay
// as the guides' screenshots that follow on the same stack expect.
import type { Page } from "@playwright/test";
import { adminCredentials } from "../support/env";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const NODE = (id: string) => `.react-flow__node[data-id="${id}"]`;
const LINES = "data:rechnungsposition";

/** The local admin's sign-in: `?method=local`, the form alone (the stack has a mock IdP too). */
async function signInAsAdmin(page: Page): Promise<void> {
  const admin = adminCredentials();
  await page.goto("/login?method=local");
  await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);
}

/** How far (px) the boxes of `inner` reach outside the box of `outer`; at most 0 when inside. */
async function outside(page: Page, outer: string, inner: string): Promise<number> {
  return page.evaluate(
    ([outerSelector, innerSelector]) => {
      const frame = document.querySelector(outerSelector)?.getBoundingClientRect();
      if (frame === undefined) return Number.POSITIVE_INFINITY;
      let worst = Number.NEGATIVE_INFINITY;
      for (const element of document.querySelectorAll(innerSelector)) {
        const box = element.getBoundingClientRect();
        worst = Math.max(
          worst,
          frame.left - box.left,
          frame.top - box.top,
          box.right - frame.right,
          box.bottom - frame.bottom,
        );
      }
      return worst;
    },
    [outer, inner] as const,
  );
}

test.use({ viewport: { width: 1920, height: 1080 } });

test("the data model diagram: the overview by default, a record's star, Präsentieren with Alles einpassen", async ({
  page,
}) => {
  await signInAsAdmin(page);

  await test.step("the diagram opens by default, the page scrolls only down", async () => {
    await page.goto("/r/main/masterdata/data-model");
    const views = page.getByRole("group", {
      name: t("explore.dataModel.views.label"),
      exact: true,
    });
    await expect(
      views.getByRole("button", { name: t("explore.dataModel.views.diagram"), exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const diagram = page.getByRole("region", { name: t("explore.dataModel.diagram"), exact: true });
    await expect(diagram.locator(NODE(LINES))).toBeVisible();
    await expect(diagram.locator(NODE("data:kunde"))).toBeAttached();
    await expect(page.getByRole("table", { name: t("explore.dataModel.busMatrix") })).toHaveCount(
      0,
    );
    // No sideways scrolling of the page: the canvas pans inside its panel.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });

  await test.step("a click on the Rechnungsposition opens its star; the breadcrumb returns", async () => {
    const diagram = page.getByRole("region", { name: t("explore.dataModel.diagram"), exact: true });
    await diagram.locator(NODE(LINES)).click();
    await expect(page).toHaveURL(
      /\/r\/main\/masterdata\/data-model\?focus=data(%3A|:)rechnungsposition$/,
    );
    await expect(page.getByRole("heading", { level: 1, name: "Rechnungsposition" })).toBeVisible();
    // The record with its KPIs in the middle, its Stammdaten around it.
    await expect(diagram.locator(NODE("measure:nettoumsatz"))).toBeVisible();
    await expect(diagram.locator(NODE("data:material"))).toBeVisible();
    await page
      .getByRole("navigation", { name: t("explore.dataModel.breadcrumb") })
      .getByRole("link", { name: t("explore.dataModel.title"), exact: true })
      .click();
    await expect(page).toHaveURL(/\/r\/main\/masterdata\/data-model$/);
    await page.goBack();
    await expect(page).toHaveURL(/focus=data(%3A|:)rechnungsposition$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/r\/main\/masterdata\/data-model$/);
  });

  await test.step("Präsentieren shows only the diagram; Alles einpassen fits every card", async () => {
    const diagram = page.getByRole("region", { name: t("explore.dataModel.diagram"), exact: true });
    await expect(diagram.locator(NODE(LINES))).toBeVisible();
    const heading = page.getByRole("heading", { level: 1, name: t("explore.dataModel.title") });
    await page.getByRole("button", { name: t("explore.present.start"), exact: true }).click();
    const focus = page.locator('[data-focus-mode="true"]');
    await expect(focus).toBeVisible();
    await expect(heading).toBeHidden();
    const size = page.viewportSize() ?? { width: 1920, height: 1080 };
    await expect
      .poll(() => focus.boundingBox())
      .toEqual({ x: 0, y: 0, width: size.width, height: size.height });
    const bar = focus.getByRole("group", { name: t("explore.present.bar") });
    await bar.getByRole("button", { name: t("canvas.controls.fitView"), exact: true }).click();
    const shown = '[data-focus-mode="true"]';
    await expect
      .poll(() => outside(page, shown, `${shown} .react-flow__node`))
      .toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(page.locator(shown)).toHaveCount(0);
    await expect(heading).toBeVisible();
  });

  await test.step("the KPI page of Nettoumsatz links to the star of its record", async () => {
    await page.goto("/r/main/kpis/measure:nettoumsatz");
    await page.getByRole("link", { name: t("explore.dataModel.show"), exact: true }).click();
    await expect(page).toHaveURL(
      /\/r\/main\/masterdata\/data-model\?focus=data(%3A|:)rechnungsposition$/,
    );
    await expect(
      page
        .getByRole("region", { name: t("explore.dataModel.diagram"), exact: true })
        .locator(NODE(LINES)),
    ).toBeVisible();
  });
});
