// Finding an instruction without knowing C4visual (#560): as a viewer from the first page after signing in, in at most
// three clicks, on a desktop and on a phone; a link from an intranet that names a department and a role.
import { signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

test.use({ storageState: { cookies: [], origins: [] } });

const NAME = "Lieferung annehmen";

for (const { name, size } of [
  { name: "desktop", size: { width: 1280, height: 800 } },
  { name: "phone", size: { width: 390, height: 844 } },
]) {
  test(`a viewer finds an instruction in at most three clicks, ${name}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await signIn(page, "viewer", "/");
    await expect(page).toHaveURL(/\/landscape/);
    let clicks = 0;
    const click = async (role: "button" | "link", label: string) => {
      await page.getByRole(role, { name: label, exact: true }).first().click();
      clicks++;
    };
    if (name === "phone") await click("button", t("shell.nav.open"));
    await click("link", t("nav.instructions"));
    await expect(
      page.getByRole("heading", { level: 1, name: t("documents.list.title"), exact: true }),
    ).toBeVisible();
    await info.attach(`instructions-${name}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await click("link", NAME);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(NAME);
    await expect(page.getByText("Lieferschein scannen.")).toBeVisible();
    expect(clicks).toBeLessThanOrEqual(3);
    // Nothing is wider than the page.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      size.width,
    );
  });
}

test("an address names the department and the role; the choice is there again on the next visit", async ({
  page,
}) => {
  await signIn(page, "viewer", "/r/main/instructions");
  const department = page.getByLabel(t("explore.filters.department.label"), { exact: true });
  await department.selectOption({ label: "Logistik" });
  await expect(page).toHaveURL(/department=org(%3A|:)logistik/);
  await page.goto("/r/main/landscape");
  await page.getByRole("link", { name: t("nav.instructions"), exact: true }).click();
  await expect(page).toHaveURL(/department=org(%3A|:)logistik/);
  await expect(page.getByRole("link", { name: NAME, exact: true })).toBeVisible();

  await page.goto("/r/main/instructions?role=role:logistik.versand");
  await expect(page.getByText(t("documents.list.noMatch"))).toBeVisible();
});
