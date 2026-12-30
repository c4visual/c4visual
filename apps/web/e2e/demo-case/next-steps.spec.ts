// What helps a value stream next (#727, #826), on the demo company: the problems of both value streams, the way to the very step, the line about what is
// missing, and one put aside. In a scenario of its own: nothing the other cases change is seen here.
import type { APIRequestContext, Page } from "@playwright/test";
import { demoAdmin } from "../support/demo-case";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const SLUG = "naechste-schritte";
const PAGE = `/r/${encodeURIComponent(`scenario/${SLUG}`)}/process?stream=`;
const text = (key: string) => t(`explore.processMap.nextSteps.${key}` as never);

let admin: APIRequestContext;
test.beforeAll(async ({ playwright }) => {
  admin = await demoAdmin(playwright);
  const made = await admin.post("/api/v1/scenarios", { data: { name: SLUG, from: "main" } });
  expect(made.status(), await made.text()).toBe(201);
});
test.afterAll(async () => {
  await admin.post(`/api/v1/scenarios/${SLUG}/archive`, { data: {} });
  await admin.dispose();
});

const steps = (page: Page) =>
  page
    .locator("[data-next-step]")
    .evaluateAll((all) =>
      all.map(
        (one) => `${one.getAttribute("data-next-step")} ${one.getAttribute("data-next-step-of")}`,
      ),
    );

const BY_HAND = [
  "handover process:lead_gewinnen",
  "handover process:auftragsklaerung",
  "handover process:o2c",
];
const open = async (page: Page) => {
  const section = page.getByRole("region", { name: text("title") });
  // Always there, with the first problem; left open, it is open on the next visit.
  await expect(section.locator("[data-next-steps-line]")).toContainText(/\d/);
  if ((await section.getAttribute("data-next-steps")) === "closed")
    await section.getByRole("button", { name: text("title") }).click();
  return section;
};

test("the line stands above the map, and the map does not move when its answer comes", async ({
  page,
}) => {
  await signIn(page, "expert", `${PAGE}aftermarket`, t("shell.signIn.oidc.generic"));
  const line = page.locator("[data-next-steps-line]");
  const map = page.locator("[data-process-map]");
  // Where what stands below the line begins, in the card.
  const below = () =>
    map.evaluate((card) => {
      const next = card.querySelector("[data-next-steps]")?.nextElementSibling as HTMLElement;
      return next.getBoundingClientRect().top - card.getBoundingClientRect().top;
    });
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    let answer = () => {};
    const held = new Promise<void>((done) => {
      answer = done;
    });
    await page.route(/\/documents\/states$/, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`${PAGE}aftermarket`);
    await expect(line).toHaveText(text("loading"));
    // The map is there without it.
    if (width >= 1024)
      await expect(map.getByRole("button", { name: /Austauschantriebe/ })).toBeVisible();
    const before = await below();
    answer();
    await expect(line).toContainText(t("explore.processMap.nextSteps.line.count", { count: 3 }));
    expect(await below(), `${width}`).toBe(before);
    expect(before).toBeLessThan(120);
    await page.unroute(/\/documents\/states$/);

    // Left open, the room of its content is kept as well.
    const toggle = page.getByRole("button", { name: text("title"), exact: true });
    await toggle.click();
    await expect(page.locator("[data-next-step]")).toHaveCount(3);
    const opened = await below();
    const again = new Promise<void>((done) => {
      answer = done;
    });
    await page.route(/\/documents\/states$/, async (route) => {
      await again;
      await route.continue();
    });
    await page.reload();
    await expect(line).toHaveText(text("loading"));
    expect(await below(), `${width} open, loading`).toBe(opened);
    answer();
    await expect(page.locator("[data-next-step]")).toHaveCount(3);
    expect(await below(), `${width} open`).toBe(opened);
    await page.unroute(/\/documents\/states$/);
    await toggle.click();
  }
});

test("the Aftermarket-Auftrag: typed by hand twice, and no instruction for the remote service", async ({
  page,
}) => {
  await signIn(page, "expert", `${PAGE}aftermarket`, t("shell.signIn.oidc.generic"));
  const section = await open(page);
  await expect
    .poll(() => steps(page))
    .toEqual([
      "handover process:ersatzteilauftrag",
      "handover process:auftragsversand",
      "writeInstruction process:fernwartung",
    ]);
  const shop = section.locator("[data-next-step]").first();
  await expect(shop.locator("[data-way]")).toHaveAttribute(
    "data-way",
    "element:webshop data:kundenauftrag element:erp",
  );
  // What the web shop never gets either is said there, and is no step of its own.
  await expect(shop).toContainText("Kunde");
  await expect(section.locator("[data-next-steps-more]")).toHaveCount(0);
  // The button leads to the step itself.
  await shop.getByRole("link", { name: text("action.handover") }).click();
  await expect(page).toHaveURL(/\/process\/ersatzteilauftrag\?step=Task_Erfassen$/);
});

test("the Maschinenauftrag: three of seven, the others unfold, and one is put aside", async ({
  page,
}) => {
  await signIn(page, "expert", `${PAGE}maschinenauftrag`, t("shell.signIn.oidc.generic"));
  const section = await open(page);
  await expect.poll(() => steps(page)).toEqual(BY_HAND);
  await expect(section.locator("[data-next-step]").first()).not.toContainText("%");
  const more = section.locator("[data-next-steps-more]");
  await expect(more.locator("li").first()).toBeHidden();
  await more.locator("summary").click();
  await expect(more.locator("li")).toHaveCount(4);

  // The line about missing entries leads to the table, which it opens.
  await section.getByRole("button", { name: text("toTable") }).click();
  await expect(section.getByText(text("table.title"), { exact: true })).toBeFocused();
  await expect(section.locator('[data-standing="process:o2c"]')).toContainText(
    text("table.complete"),
  );

  // Ticks and badges stand in the middle of their cell, also in a row of several lines.
  const offCentre = await section.locator("[data-check]").evaluateAll((cells) =>
    Math.max(
      ...cells.map((cell) => {
        const [box, mark] = [cell, cell.querySelector("svg, [data-tone]") as Element].map((one) =>
          one.getBoundingClientRect(),
        ) as [DOMRect, DOMRect];
        const across = box.left + box.right - mark.left - mark.right;
        const down = box.top + box.bottom - mark.top - mark.bottom;
        return Math.max(Math.abs(across), Math.abs(down)) / 2;
      }),
    ),
  );
  expect(offCentre).toBeLessThan(2);

  // On a phone and a tablet everything stays within the page; only the table scrolls in itself.
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(section.locator("[data-next-step]")).toHaveCount(3);
    const widest = await section
      .locator("h2, li, li button, li a, [data-way], [data-way] > *, details")
      .evaluateAll((all) => Math.max(...all.map((one) => one.getBoundingClientRect().right)));
    expect(widest).toBeLessThanOrEqual(width);
    // The table scrolls instead of breaking a stage's name: every one stands on one line.
    const lines = await section
      .locator("[data-standing] > td:first-child > span")
      .evaluateAll((names) => names.map((name) => name.getClientRects().length));
    expect(new Set(lines)).toEqual(new Set([1]));
    const whole = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(whole).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Put aside in this browser only, also after a reload; and back again.
  await section
    .getByRole("button", { name: new RegExp(`^${text("putAside")}: `) })
    .first()
    .click();
  const after = [...BY_HAND.slice(1), "handover process:fertigung_planen"];
  await expect.poll(() => steps(page)).toEqual(after);
  await expect(section.getByRole("button", { name: text("title") })).toBeFocused();
  await page.reload();
  await open(page);
  await expect.poll(() => steps(page)).toEqual(after);
  await section.getByRole("button", { name: text("showAgain") }).click();
  await expect.poll(() => steps(page)).toEqual(BY_HAND);
});
