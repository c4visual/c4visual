import { adminCredentials } from "../support/env";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

// demo-load seeds the company first. These actions read the real ref and preview without saving.
test("findings lead to the exact local tool, proposed successor and prefilled handover", async ({
  page,
}) => {
  const admin = adminCredentials();
  await page.route("**/api/v1/me/preferences", (route) =>
    route.fulfill({ json: { audience: "expert" } }),
  );
  await page.goto("/login?method=local");
  await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
  await page.getByLabel(t("shell.signIn.local.password"), { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
  await expect(page).toHaveURL(/\/r\/main\/landscape$/);

  await page.goto("/r/main/my-area?department=org%3Aarbeitsvorbereitung&flow=obsolete");
  await expect(page.getByText(t("review.diagnostics.action.flowUnavailable"))).toBeVisible();
  await expect(page.getByLabel(t("edit.forms.dataFlow.target"), { exact: true })).toHaveCount(0);

  await page.goto("/r/main/diagnostics");
  const link = (code: string, name: string) =>
    page.locator(`tr[data-code="${code}"]`).getByRole("link", { name, exact: true });
  const local = t("review.diagnostics.action.local");
  const successor = t("review.diagnostics.action.successor");
  const flow = t("explore.myArea.findings.recordDataFlow");
  await expect(page.getByRole("link", { name: local, exact: true })).toHaveCount(18);
  await expect(page.getByRole("link", { name: successor, exact: true })).toHaveCount(2);
  await expect(page.getByRole("link", { name: flow, exact: true })).toHaveCount(7);

  await link("C4V-MD-004", local).click();
  const tool = page.locator('[data-element="element:service.ersatzteilanfragen"]');
  await expect(tool).toBeFocused();
  await expect(
    tool.getByRole("button", { name: t("proposals.local.action.promote") }),
  ).toBeVisible();

  await page.goto("/r/main/diagnostics?code=C4V-VS-004");
  const hint = link("C4V-VS-004", successor).first();
  const href = await hint.getAttribute("href");
  const fragment = new URL(href ?? "", page.url()).hash.slice(1);
  await hint.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-hand-off-hint]:focus")).toHaveAttribute("id", fragment);
  await expect(
    page
      .locator("[data-hand-off-hint]:focus")
      .getByRole("button", { name: t("explore.handOffs.decline") }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/diagnostics\?code=C4V-VS-004$/);

  await page.goto("/r/main/diagnostics?code=C4V-PR-003");
  const handover = page
    .locator('tr[data-code="C4V-PR-003"]')
    .filter({ hasText: "Task_Kapazitaet" })
    .first();
  await handover.getByRole("link", { name: flow }).click();
  await expect(page.getByLabel(t("edit.forms.dataFlow.target"), { exact: true })).toHaveValue(
    "element:arbeitsvorbereitung.kapazitaetsplanung",
  );
  await expect(page.getByLabel(t("edit.forms.dataFlow.data"), { exact: true })).toHaveValue(
    "data:fertigungsauftrag",
  );
  await expect(page.getByLabel(t("edit.forms.dataFlow.source"), { exact: true })).toHaveValue(
    /^element:erp(?:\.pps)?$/,
  );
  await page.getByText(t("edit.forms.dataFlow.hows.manual"), { exact: true }).click();
  await expect(page.locator('[data-note="medienbruch-remains"]')).toBeVisible();
  await expect(page.locator('[data-preview-state="ready"]')).toBeVisible();
  await page.getByText(t("edit.forms.dataFlow.hows.file"), { exact: true }).click();
  await expect(page.locator('[data-note="medienbruch-remains"]')).toHaveCount(0);
  await expect(
    page.locator('[data-state="resolved"]').filter({ hasText: "C4V-PR-003" }).first(),
  ).toBeVisible();
  await expect(
    page.locator('[data-state="introduced"]').filter({ hasText: "C4V-LOC-001" }).first(),
  ).toBeVisible();
  await expect(page.locator('[data-preview-state="ready"]')).toBeVisible();
});
