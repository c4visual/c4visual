// Real keyless normal stack: no route interception, no provider and no policy mutation.
import { AiSettingsResponse, Session } from "@c4visual/api-contract";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

test("missing provider key leaves admin configuration usable and AI creation unavailable", async ({
  page,
}) => {
  const response = await page.request.get("/api/v1/admin/ai");
  expect(response.status(), await response.text()).toBe(200);
  const settings = AiSettingsResponse.parse(await response.json());
  expect(settings.keyConfigured).toBe(false);
  expect(settings.aiAvailable).toBe(false);
  const identity = Session.parse(await (await page.request.get("/api/v1/identity")).json());
  expect(identity.aiAvailable).toBe(false);
  await page.goto("/admin/ai-settings");
  await expect(
    page.getByRole("heading", { name: t("admin.aiSettings.title"), exact: true }),
  ).toBeVisible();
  await expect(page.getByText(t("admin.aiSettings.keyMissing"), { exact: true })).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: t("admin.aiSettings.fields.model"), exact: true }),
  ).toBeEditable();
  await page.goto("/r/main/review/interviews");
  await expect(
    page.getByRole("button", { name: t("interview.invitations.invite"), exact: true }),
  ).toHaveCount(0);
});
