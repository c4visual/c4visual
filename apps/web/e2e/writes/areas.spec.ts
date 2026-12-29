// Administration · Funktionen (ADR-0055, #751): an admin switches areas off and on again; menu, old links and the pages of others follow, and nothing is lost.

import { SWITCHABLE_AREAS } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const title = (area: (typeof SWITCHABLE_AREAS)[number]) =>
  t("areas.off.title", { area: t(`areas.names.${area}`) });

async function switchAll(page: Page, baseURL: string | undefined, on: boolean) {
  for (const area of SWITCHABLE_AREAS) {
    const answer = await page.request.put(`/api/v1/admin/areas/${area}`, {
      data: { on },
      headers: { origin: new URL(baseURL as string).origin },
    });
    expect(answer.ok()).toBe(true);
  }
}

// The specs after this one need every area.
test.afterEach(({ page, baseURL }) => switchAll(page, baseURL, true));

test("an admin switches areas off and on again", async ({ page }) => {
  const toggle = (area: "processComments" | "valueStreams") =>
    page.getByRole("switch", { name: t(`areas.names.${area}`) });
  const switchOff = async (area: "processComments" | "valueStreams") => {
    await toggle(area).click();
    await page.getByRole("button", { name: t("admin.areas.ask.confirm") }).click();
    await expect(toggle(area)).toHaveAttribute("aria-checked", "false");
  };

  await page.goto("/admin/areas");
  await expect(toggle("processComments")).toHaveAttribute("aria-checked", "true");
  // Name, state and the way there, from left to right.
  const row = page.locator('[data-elsewhere="mail"] > *');
  const at = await row.evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().x));
  expect(at).toEqual([...at].sort((a, b) => a - b));
  await switchOff("processComments");
  await switchOff("valueStreams");
  await page.goto("/r/main/e");
  const tabs = page.getByRole("group", { name: t("nav.architecture") });
  await expect(tabs.getByText(t("explore.catalog.tabs.overview"))).toBeVisible();
  await expect(tabs.getByText(t("explore.catalog.tabs.comments"))).toHaveCount(0);

  // An old link says what happened; the list of processes stands without the map.
  await page.goto("/r/main/e/comments");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title("processComments"));
  await page.goto("/r/main/process");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("explore.processes.allTitle"));
  await expect(page.locator("[data-maturity-badge]")).toHaveCount(0);

  // On again, from the page itself: everything is there as before.
  await page.goto("/admin/areas");
  for (const area of ["processComments", "valueStreams"] as const) {
    await toggle(area).click();
    await expect(toggle(area)).toHaveAttribute("aria-checked", "true");
  }
  await page.goto("/r/main/e/comments");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    t("explore.comments.page.title"),
  );
  await page.goto("/r/main/process");
  await expect(page.locator("[data-maturity-badge]")).toBeVisible();
});

test("with every area off the others stand, and on again all is back", async ({
  page,
  baseURL,
}) => {
  const heading = page.getByRole("heading", { level: 1 });
  const menu = page.getByRole("navigation", { name: t("shell.nav.label") });
  const own = { kpis: "/r/main/kpis", capabilities: "/r/main/capabilities" } as const;
  await switchAll(page, baseURL, false);

  await page.goto("/admin/areas");
  await expect(page.getByRole("switch", { checked: false })).toHaveCount(SWITCHABLE_AREAS.length);
  for (const path of [
    ...["landscape", "my-area", "process", "process/o2c", "instructions", "e"],
    ...["masterdata/data-ownership", "masterdata/data-model", "masterdata/transaction-data"],
    ...[
      "e/element:erp",
      "e/interfaces",
      "e/data-sources",
      "diagnostics",
      "review",
      "review/waiting",
    ],
  ]) {
    await page.goto(`/r/main/${path}`);
    await expect(heading, path).toBeVisible();
    for (const area of SWITCHABLE_AREAS) await expect(heading, path).not.toHaveText(title(area));
  }
  for (const area of ["kpis", "capabilities"] as const) {
    await expect(menu.getByRole("link", { name: t(`nav.${area}`) })).toHaveCount(0);
    await page.goto(own[area]);
    await expect(heading).toHaveText(title(area));
  }

  await switchAll(page, baseURL, true);
  for (const area of ["kpis", "capabilities"] as const) {
    await page.goto(own[area]);
    await expect(heading).toBeVisible();
    await expect(heading).not.toHaveText(title(area));
    await expect(menu.getByRole("link", { name: t(`nav.${area}`) })).toBeVisible();
  }
});

test("the page fits a phone, and every switch can be reached with the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/admin/areas");
  const switches = page.getByRole("switch");
  await expect(switches).toHaveCount(SWITCHABLE_AREAS.length);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(375);
  await switches.first().focus();
  for (let at = 1; at < SWITCHABLE_AREAS.length; at++) {
    await page.keyboard.press("Tab");
    await expect(switches.nth(at)).toBeFocused();
  }
  for (let at = 1; at < SWITCHABLE_AREAS.length; at++) await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(switches.first()).toBeFocused();
  await expect(switches.first()).toHaveAttribute("aria-checked", "true");
});
