// Somebody has a code from a ticket (#739): they paste it into the search, read what it means and go to the element.
// Also what only a browser shows: the explanation stands beside the list, on a phone below its row.
import { diagnosticHelp } from "@c4visual/i18n/diagnostic-help";
import { expect, test } from "./support/test";
import { LOCALE, t } from "./support/texts";

const CODE = "C4V-MD-003";
const { name, fix } = diagnosticHelp[LOCALE][CODE];

// Management mode, the admin's own, has no names in the list.
test.beforeEach(({ page }) =>
  page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "expert" } }),
  ),
);

test("a code is found by the search, explained, and leads to its element", async ({ page }) => {
  await page.goto("/r/main/diagnostics");
  await expect(page.locator("tr[data-code]").first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: t("shell.palette.title") });
  // `fill` brings the text in at once, as pasting does.
  await palette.getByRole("combobox").fill("MD-003");
  const entry = palette.getByRole("option", { name: new RegExp(name) });
  await expect(entry).toContainText(t("review.diagnostics.findings", { count: 1 }));
  await expect(entry).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`diagnostics\\?code=${CODE}&explain=${CODE}`));
  const explanation = page.getByRole("region", { name });
  await expect(explanation).toContainText(fix[0] ?? "");
  const row = page.locator(`tr[data-code="${CODE}"]`);
  await expect(row).toHaveCount(1);
  const [list, beside] = [await row.boundingBox(), await explanation.boundingBox()];
  expect(beside?.x).toBeGreaterThan((list?.x ?? 0) + (list?.width ?? 0));

  await page.keyboard.press("Escape");
  await expect(explanation).toHaveCount(0);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/r\/main\/e\//);
});

// #814: whoever works by keyboard or with a screen reader had to look for the explanation.
for (const [window, width] of [
  ["a wide window", 1440],
  ["a phone", 390],
] as const) {
  test(`by keyboard only, the explanation has the focus and Escape leads to the finding, on ${window}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    // From another page: the list and the explanation are still to load.
    await page.goto("/r/main/process");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("MD-003");
    const entry = page.getByRole("option", { name: new RegExp(name) });
    await expect(entry).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");

    const explanation = page.getByRole("region", { name });
    const row = page.locator(`tr[data-code="${CODE}"]`);
    await expect(row).toBeVisible();
    await expect(explanation.getByRole("heading", { name })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      explanation.getByRole("button", { name: t("review.diagnostics.explanation.close") }),
    ).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(explanation).toHaveCount(0);
    await expect(row.getByRole("button", { name: new RegExp(name) })).toBeFocused();
  });
}

test("on a phone the explanation stands below its row and fits the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/r/main/diagnostics?code=${CODE}`);
  const row = page.locator(`tr[data-code="${CODE}"]`);
  await row.getByRole("button", { name: new RegExp(name) }).click();
  const explanation = page.getByRole("region", { name });
  await expect(explanation).toBeVisible();
  const [above, box] = [await row.boundingBox(), await explanation.boundingBox()];
  expect(box?.y).toBeGreaterThanOrEqual((above?.y ?? 0) + (above?.height ?? 0));
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
});
