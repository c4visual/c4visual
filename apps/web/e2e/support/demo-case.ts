/** What the cases on the demo company share (Playwright project `demo-case`, `pnpm e2e --demo -- --project demo-case`). */
import type { APIRequestContext, Page, PlaywrightWorkerArgs } from "@playwright/test";
import { adminCredentials, BASE_URL } from "./env";
import { expect } from "./test";
import { t } from "./texts";

/** The local admin's session, with the demo company loaded: by this call, or by the case before on the same stack. */
export async function demoAdmin(
  playwright: PlaywrightWorkerArgs["playwright"],
): Promise<APIRequestContext> {
  const admin = await playwright.request.newContext({ baseURL: BASE_URL });
  expect((await admin.post("/api/v1/auth/login", { data: adminCredentials() })).status()).toBe(200);
  const loaded = await admin.post("/api/v1/admin/demo");
  expect([201, 409], await loaded.text()).toContain(loaded.status());
  return admin;
}

/** Saves and approves the open text in one step, as the department's Key-User. */
export async function saveAndApprove(page: Page) {
  await page
    .getByRole("button", { name: t("documents.write.saveButton"), exact: true })
    .first()
    .click();
  const saving = page.getByRole("dialog", { name: t("documents.write.save.title"), exact: true });
  await saving.getByRole("button", { name: t("edit.submit.approve"), exact: true }).click();
  await expect(saving.getByText(t("documents.write.save.approved"), { exact: true })).toBeVisible();
  await saving
    .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
    .click();
}
