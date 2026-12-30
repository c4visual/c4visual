import { expect, test } from "./support/test";
import { t } from "./support/texts";

// What a dialog answers to its buttons stands above them, whatever the length of its scrolled body (#961): at the end of
// the body a long list hid it, and without `shrink-0` a long body pressed it down to nothing. jsdom shows neither.

const ROWS = 60;
const LIST = [
  "ID;Name;Kategorie",
  ...Array.from({ length: ROWS }, (_, at) => `answer_${at};Antwort ${at};MES`),
].join("\n");

test("under a long list the answer of a dialog is to be seen, wide and on a phone", async ({
  page,
}) => {
  // The save is refused here and never reaches the server: `main` stays as it is.
  await page.route("**/api/v1/refs/main/import", (route) =>
    route.fulfill({ status: 403, json: { code: "forbidden", message: "refused by the test" } }),
  );
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "expert", locale: "de", theme: "light" } }),
  );
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto("/r/main/diagnostics");
  await page.getByRole("button", { name: t("import.action"), exact: true }).click();
  const dialog = page.getByRole("dialog", { name: t("import.dialog.title"), exact: true });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "liste.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(LIST),
  });
  const check = dialog.getByRole("button", { name: t("import.dialog.validate"), exact: true });
  await expect(check).toBeEnabled();
  await check.click();
  const save = dialog.getByRole("button", { name: t("import.dialog.commit"), exact: true });
  await save.click();
  const answer = dialog.getByRole("alert");
  await expect(answer).toHaveText(t("import.errors.forbidden", { ref: "main" }));

  const body = dialog.locator("[tabindex='-1']").first();
  for (const width of [1200, 390]) {
    await page.setViewportSize({ width, height: 800 });
    // The list is longer than its place, or this says nothing.
    expect(await body.evaluate((it) => it.scrollHeight > it.clientHeight)).toBe(true);
    await expect(answer).toBeInViewport({ ratio: 1 });
    const [said, button] = [await answer.boundingBox(), await save.boundingBox()];
    expect(said?.height).toBeGreaterThan(30);
    expect((said?.y ?? 0) + (said?.height ?? 0)).toBeLessThanOrEqual(button?.y ?? 0);
  }
});
