import { expect, test } from "./support/test";
import { t } from "./support/texts";

// The process map on Prozesse (#232) over the golden example's „Auftragsabwicklung“:
// the value stream picker stands in the grid's corner; selecting a process marks its follow-ups (by tag, not colour alone) and names them in the
// details strip; an area chip narrows the map and the department list and is in the address; the
// map's hiding is remembered by the browser.
test("the process map: selection, area and hiding", async ({ page }) => {
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "keyuser" } }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/r/main/process");
  const map = page.locator("[data-process-map]");
  await expect(
    page.getByRole("heading", { level: 1, name: t("explore.processes.title"), exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: t("explore.processMap.title") })).toBeVisible();
  // The value stream picker sits in the grid's top-left corner; the legend's button stands at the
  // filter row's right end, and hiding the legend removes its row.
  await expect(
    map.locator("[data-process-map-corner]").getByRole("combobox", {
      name: t("explore.processMap.stream"),
    }),
  ).toHaveValue("auftragsabwicklung");
  const legendToggle = map.locator("[data-legend-toggle]");
  await legendToggle.click();
  await expect(legendToggle).toHaveAttribute("aria-expanded", "false");
  await expect(map.getByRole("region", { name: t("canvas.legend.title") })).toHaveCount(0);
  await legendToggle.click();
  await expect(map.getByRole("region", { name: t("canvas.legend.title") })).toBeVisible();

  const orderToCash = map.getByRole("button", { name: /Order-to-Cash/ });
  await orderToCash.click();
  await expect(page).toHaveURL(/[?&]process=o2c/);
  await expect(orderToCash).toHaveAttribute("aria-pressed", "true");
  await expect(map.getByRole("button", { name: /Procure-to-Pay/ })).toContainText(
    t("canvas.processMap.tag.followUp"),
  );
  const details = page.locator("[data-process-details]");
  await expect(details.locator('[data-process-relation="followUp"]')).toContainText(
    "Procure-to-Pay",
  );
  await expect(details.locator('[data-process-relation="predecessor"]')).toContainText(
    t("explore.processMap.starts"),
  );

  await map.getByRole("button", { name: "Einkauf", exact: true }).click();
  await expect(page).toHaveURL(/[?&]area=einkauf/);
  await expect(page.getByRole("region", { name: "Einkauf", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Vertrieb", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: t("explore.processMap.hide") }).click();
  await expect(map.getByText(t("explore.processMap.closed"))).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: t("explore.processMap.show") })).toBeVisible();
});
