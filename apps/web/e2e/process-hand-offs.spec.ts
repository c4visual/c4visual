import { expect, test } from "./support/test";
import { t } from "./support/texts";

// „Vorher / Nachher“ (#233) on the golden example's Order-to-Cash: its follow-ups with their
// departments, the place in the header linking to the process map at that stage, and the ×
// of a follow-up opening the guided edit with its preview (cancelled: the data stays).
test("Vorher / Nachher: follow-ups, place link and the guided edit", async ({ page }) => {
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "expert" } }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/r/main/process/o2c");
  const section = page.locator("[data-hand-offs]");
  await expect(section.getByRole("heading", { name: t("explore.handOffs.title") })).toBeVisible();
  const followUps = section.locator('[data-hand-off-column="followUp"]');
  await expect(followUps).toContainText("Procure-to-Pay");
  await expect(followUps).toContainText("Plan-to-Produce");
  await expect(section.locator('[data-hand-off-column="predecessor"]')).toContainText(
    t("explore.handOffs.starts"),
  );

  await followUps
    .getByRole("button", { name: t("explore.handOffs.remove", { name: "Procure-to-Pay" }) })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    t("explore.handOffs.dialog.remove", { followUp: "Procure-to-Pay", process: "Order-to-Cash" }),
  );
  await expect(dialog.locator('[data-preview-state="ready"]')).toBeVisible();
  await dialog.getByRole("button", { name: t("proposals.actions.cancel") }).click();
  await expect(dialog).toHaveCount(0);

  await page.locator("[data-process-place]").first().click();
  await expect(page).toHaveURL(/\/r\/main\/process\?.*stage=auftrag/);
  await expect(page.locator("[data-process-details]")).toContainText("Order-to-Cash");
});
