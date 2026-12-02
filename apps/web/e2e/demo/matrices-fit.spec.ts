// The matrices fit the window on the demo company: the
// Datenhoheitsmatrix, the Busmatrix and „Prozesse × Systeme“ each show one scroll area, the
// matrix's, at most one vertical and one horizontal scrollbar, both on the table. The page itself
// never scrolls (`document.scrollingElement.scrollHeight <= innerHeight`), the wheel at the end of
// the matrix never hands over to the page (`overscroll-behavior: contain`), and the footnote of
// „Prozesse × Systeme“ stays in the window. Each table fills the width (it scrolls sideways
// only when its columns, each as wide as its heading needs, do not fit), no heading is
// rotated, and the Busmatrix names the roles as text. At 1920×1080 and in a 4K window at 150 %
// scaling (3840×1875 device pixels: 2560×1250 CSS pixels). Before a table scrolls sideways its
// padding, its first column and its headings' two-line fit shrink, so at 2000×975 with the menu
// folded the Datenhoheitsmatrix shows
// every object column whole without a horizontal scrollbar; 1920×1080 and 2000×975 run with the
// menu open and folded (the room changes, the columns follow). jsdom has no layout:
// test/matrix-axes.test.tsx checks the classes, the switch and the headings,
// test/matrix-headings.test.ts the shrink order.
//
// Part of the Playwright project `demo` (`pnpm e2e --demo`, CI job e2e), after demo-load.spec.ts
// (one worker, files in alphabetical order): it needs the demo company on main. It writes nothing
// and switches no mode: the axis choice stays in this browser (localStorage), so the admin's
// stored preferences stay as the guides' screenshots that follow on the same stack expect.
import type { Locator, Page } from "@playwright/test";
import { adminCredentials } from "../support/env";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

/** The local admin's sign-in: `?method=local`, the form alone (the stack has a mock IdP too). */
async function signInAsAdmin(page: Page): Promise<void> {
  const admin = adminCredentials();
  await page.goto("/login?method=local");
  await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);
}

interface Scrolling {
  readonly matrix: boolean;
  readonly across: boolean;
  readonly down: boolean;
  readonly what: string;
}

/** Every element that scrolls (overflow auto or scroll with more to show), and the page's room. */
async function scrollAreas(page: Page) {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    const areas: Scrolling[] = [];
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      const style = getComputedStyle(element);
      const across =
        /auto|scroll/u.test(style.overflowX) && element.scrollWidth > element.clientWidth;
      const down =
        /auto|scroll/u.test(style.overflowY) && element.scrollHeight > element.clientHeight;
      if (across || down) {
        areas.push({
          matrix: element.hasAttribute("data-matrix-scroll"),
          across,
          down,
          what: `${element.tagName.toLowerCase()}.${element.className}`.slice(0, 120),
        });
      }
    }
    return {
      down: root.scrollHeight - window.innerHeight,
      across: root.scrollWidth - window.innerWidth,
      areas,
    };
  });
}

/**
 * One scroll area, the matrix's: the page has no room to scroll either way, no other element
 * scrolls, and the wheel at the end of the matrix leaves the page where it is.
 */
async function expectOneScrollArea(page: Page, region: Locator): Promise<void> {
  const scroller = region.locator("[data-matrix-scroll]");
  await expect(scroller).toBeVisible();
  const report = await scrollAreas(page);
  expect(report.down, "the page scrolls down").toBeLessThanOrEqual(0);
  expect(report.across, "the page scrolls sideways").toBeLessThanOrEqual(0);
  expect(report.areas.filter((area) => !area.matrix)).toEqual([]);
  expect(report.areas.filter((area) => area.matrix).length).toBeLessThanOrEqual(1);
  expect(await scroller.evaluate((element) => getComputedStyle(element).overscrollBehaviorY)).toBe(
    "contain",
  );
  // The wheel scrolls the matrix to its end and stops there: the page stays at the top.
  await scroller.hover();
  await page.mouse.wheel(0, 20_000);
  await expect
    .poll(() =>
      scroller.evaluate(
        (element) => element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
      ),
    )
    .toBe(true);
  await page.mouse.wheel(0, 2_000);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  // Header row and first column stay in the window (the frozen panes).
  await expect(region.locator("thead th").first()).toBeInViewport();
}

/**
 * The table fills the scroller's width; it scrolls sideways exactly when its columns' minimum
 * (`min-width`) is wider than the room; no heading is rotated.
 */
async function expectFullWidth(region: Locator): Promise<void> {
  const report = await region.locator("[data-matrix-scroll]").evaluate((scroller) => {
    const table = scroller.querySelector("table");
    const style = getComputedStyle(scroller);
    const room =
      scroller.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    return {
      room,
      width: table?.getBoundingClientRect().width ?? 0,
      minimum: Number.parseFloat(table?.style.minWidth ?? "0"),
      across: scroller.scrollWidth > scroller.clientWidth,
      rotated: [...(table?.querySelectorAll("thead, thead *") ?? [])].filter(
        (element) => getComputedStyle(element).transform !== "none",
      ).length,
    };
  });
  expect(report.width, "the table fills the width").toBeGreaterThanOrEqual(report.room - 1);
  expect(report.across, "scrolls sideways only when the columns do not fit").toBe(
    report.minimum > report.room + 1,
  );
  expect(report.rotated, "no rotated heading").toBe(0);
}

/**
 * The menu as the window's test wants it: folded to the rail or open (a choice of this browser,
 * so it never reaches the stored preferences of the stack).
 */
async function setMenu(page: Page, menu: "open" | "folded"): Promise<void> {
  const toggle = page.getByRole("button", {
    name: t(menu === "folded" ? "shell.nav.collapse" : "shell.nav.expand"),
    exact: true,
  });
  const done = page.getByRole("button", {
    name: t(menu === "folded" ? "shell.nav.expand" : "shell.nav.collapse"),
    exact: true,
  });
  // Wait for the shell: right after the sign-in neither toggle may be drawn yet, and counting then
  // finds none, so the menu would stay as it was.
  await expect(toggle.or(done)).toBeVisible();
  if ((await toggle.count()) > 0) await toggle.click();
  await expect(
    page.getByRole("button", {
      name: t(menu === "folded" ? "shell.nav.expand" : "shell.nav.collapse"),
      exact: true,
    }),
  ).toBeVisible();
}

/** Every column heading of the table stands whole inside the scroller. */
async function expectColumnsWhole(region: Locator): Promise<void> {
  const report = await region.locator("[data-matrix-scroll]").evaluate((scroller) => {
    const edge = scroller.getBoundingClientRect().right;
    const heads = [...scroller.querySelectorAll<HTMLElement>("thead th[data-column]")];
    return {
      heads: heads.length,
      across: scroller.scrollWidth > scroller.clientWidth,
      cut: heads
        .filter((head) => head.getBoundingClientRect().right > edge + 1)
        .map((head) => head.title),
    };
  });
  expect(report.heads).toBeGreaterThan(0);
  expect(report.across, "no horizontal scrollbar").toBe(false);
  expect(report.cut, "every column whole").toEqual([]);
}

const WINDOWS = [
  {
    name: "1920×1080",
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    menu: "open",
  },
  {
    name: "1920×1080, the menu folded",
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    menu: "folded",
  },
  { name: "2000×975", viewport: { width: 2000, height: 975 }, deviceScaleFactor: 1, menu: "open" },
  {
    name: "2000×975, the menu folded",
    viewport: { width: 2000, height: 975 },
    deviceScaleFactor: 1,
    menu: "folded",
    // 76px too wide without the columns' shrinking.
    ownershipFits: true,
  },
  {
    name: "4K at 150 %",
    viewport: { width: 2560, height: 1250 },
    deviceScaleFactor: 1.5,
    menu: "open",
  },
] as const;

for (const size of WINDOWS) {
  test.describe(`the matrices fit a window of ${size.name}`, () => {
    test.use({ viewport: size.viewport, deviceScaleFactor: size.deviceScaleFactor });

    test("Datenhoheitsmatrix, Busmatrix and Prozesse × Systeme: one scroll area, the page never scrolls", async ({
      page,
    }) => {
      await signInAsAdmin(page);
      await setMenu(page, size.menu);

      await test.step("the Datenhoheitsmatrix", async () => {
        await page.goto("/r/main/masterdata/data-ownership");
        const matrix = page.getByRole("region", { name: t("views.matrix.title"), exact: true });
        await expect(matrix.getByRole("table")).toBeVisible();
        await expectOneScrollArea(page, matrix);
        await expectFullWidth(matrix);
        // A column per Stammdaten object, its groups folded in.
        await expect(matrix.locator('thead th[data-column="data:material"]')).toBeVisible();
        if ("ownershipFits" in size) await expectColumnsWhole(matrix);
        // Both orientations fit: the switch beside the Filter button swaps the axes.
        const rows = matrix.getByRole("group", { name: t("views.matrix.rows.label") });
        const data = rows.getByRole("button", { name: t("views.matrix.rows.data"), exact: true });
        await data.click();
        await expect(data).toHaveAttribute("aria-pressed", "true");
        await page.mouse.move(0, 0);
        await expectOneScrollArea(page, matrix);
        await expectFullWidth(matrix);
      });

      await test.step("the Busmatrix", async () => {
        await page.goto("/r/main/masterdata/data-model?view=busMatrix");
        const matrix = page.getByRole("region", {
          name: t("explore.dataModel.busMatrix"),
          exact: true,
        });
        await expect(matrix.getByRole("table")).toBeVisible();
        await expectOneScrollArea(page, matrix);
        await expectFullWidth(matrix);
        // The cells name the roles as text, never counts; the Busmatrix has no switch.
        await expect(
          matrix.locator('tr[data-record="data:rechnungsposition"] [data-role]').first(),
        ).toHaveText(/\p{L}/u);
        await expect(matrix.locator("[data-rows-switch]")).toHaveCount(0);
      });

      await test.step("Prozesse × Systeme, its footnote in the window", async () => {
        await page.goto("/r/main/e/process-matrix");
        const matrix = page.getByRole("region", {
          name: t("explore.processMatrix.title"),
          exact: true,
        });
        await expect(matrix.getByRole("table")).toBeVisible();
        await expectOneScrollArea(page, matrix);
        await expectFullWidth(matrix);
        await expect(
          matrix.getByText(t("explore.processMatrix.hint"), { exact: true }),
        ).toBeInViewport();
      });
    });
  });
}
