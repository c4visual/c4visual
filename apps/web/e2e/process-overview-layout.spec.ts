import { expect, test } from "./support/test";
import { t } from "./support/texts";

test("the process overview packs departments and limits description previews", async ({ page }) => {
  const description =
    "Review the incoming request and confirm the requirements with the responsible department. "
      .repeat(9)
      .trim();
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "expert" } }),
  );
  await page.route("**/api/v1/refs/main/model", async (route) => {
    const body = await (await route.fetch()).json();
    const elements = body.model.elements;
    elements["process:o2c"].description = description;
    for (let i = 0; i < 5; i++) {
      const key = `process:sample_${i}`;
      elements[key] = { ...elements["process:p2p"], key, id: `sample_${i}`, name: `Sample ${i}` };
      const dept = `org:empty_${i}`;
      elements[dept] = {
        ...elements["org:einkauf"],
        key: dept,
        id: `empty_${i}`,
        name: `Empty ${i}`,
      };
    }
    await route.fulfill({ json: body });
  });
  // Two columns: the tall Einkauf card is beside the three shorter departments.
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto("/r/main/process");
  const department = (name: string) => page.getByRole("region", { name, exact: true });
  const sales = department("Vertrieb");
  const card = sales.getByRole("link", { name: /Order-to-Cash/ });
  const preview = card.getByText(description, { exact: true });
  await expect(preview).toBeVisible();
  const size = await preview.evaluate((element) => ({
    height: element.clientHeight,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
    fullHeight: element.scrollHeight,
  }));
  expect(size.height).toBeLessThanOrEqual(3 * size.lineHeight + 1);
  expect(size.fullHeight).toBeGreaterThan(size.height);
  await expect(card).toContainText(t("explore.processes.steps", { count: 6 }));
  const salesBox = await sales.boundingBox();
  const production = await department("Produktion").boundingBox();
  const purchasing = await department("Einkauf").boundingBox();
  const empty = department(t("explore.processes.emptyDepartments"));
  const emptyBox = await empty.boundingBox();
  if (!salesBox || !production || !purchasing || !emptyBox) throw new Error("Missing department");
  expect(salesBox.x).toBe(production.x);
  expect(salesBox.y).toBeLessThan(purchasing.y + purchasing.height);
  expect(emptyBox.y).toBeGreaterThanOrEqual(purchasing.y + purchasing.height - 1);
  await expect(
    empty
      .getByRole("region", { name: "Empty 0" })
      .getByRole("button", { name: t("edit.newProcess.open") }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await card.click();
  await expect(
    page.getByRole("heading", { name: t("explore.processes.description") }),
  ).toBeVisible();
  const full = page.getByText(description, { exact: true });
  await expect(full).toBeVisible();
  expect(await full.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(
    true,
  );
});
