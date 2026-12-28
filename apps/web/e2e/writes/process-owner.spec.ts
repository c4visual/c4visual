// Who answers for a process (#727): a KeyUser proposes it for the own department, and an Expert saves it at once.
import { ProposalSummary } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

/** Opens the dialog of Order-to-Cash at `ref`, writes `role` into it and waits for the preview. */
async function state(page: Page, role: string) {
  await page
    .locator("[data-process-owner]")
    .getByRole("button", { name: new RegExp(t("explore.processOwner.title").replace("?", "\\?")) })
    .click();
  const dialog = page.getByRole("dialog", { name: t("explore.processOwner.title") });
  await dialog.getByRole("combobox", { name: t("explore.processOwner.field") }).fill(role);
  await expect(dialog.locator('[data-preview-state="ready"]')).toBeVisible();
  return dialog;
}

test("who answers for a process is proposed by a KeyUser and saved by an Expert", async ({
  page,
  browser,
  playwright,
}) => {
  const slug = runId("owner").replaceAll("_", "-");
  const ref = `scenario/${slug}`;
  const path = (target: string) => `/r/${encodeURIComponent(target)}/process/o2c`;
  const line = (on: Page) => on.locator("[data-process-owner]");
  await asAdmin(playwright, async (admin) => {
    const created = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(created.status(), await created.text()).toBe(201);
    let number: number | undefined;
    try {
      await signIn(page, "keyuser-vertrieb", path(ref));
      await expect(line(page)).toContainText(t("explore.processOwner.none"));
      const proposing = await state(page, "Leitung Auftragszentrum");
      const answer = page.waitForResponse(
        (r) => r.url().endsWith("/api/v1/proposals") && r.request().method() === "POST",
      );
      await proposing.getByRole("button", { name: t("edit.submit.propose"), exact: true }).click();
      const proposal = ProposalSummary.parse(await (await answer).json());
      number = proposal.number;
      await page.goto(path(proposal.ref));
      await expect(line(page)).toContainText("Leitung Auftragszentrum");

      const other = await browser.newContext();
      try {
        const expert = await other.newPage();
        await signIn(expert, "expert", path(ref));
        await expect(line(expert)).toContainText(t("explore.processOwner.none"));
        const saving = await state(expert, "Vertriebsleitung");
        await saving.getByRole("button", { name: t("edit.submit.commit"), exact: true }).click();
        await expect(saving.getByRole("status")).toBeVisible();
        await expert.goto(path(ref));
        await expect(line(expert)).toContainText("Vertriebsleitung");
      } finally {
        await other.close();
      }
    } finally {
      if (number !== undefined) {
        const reason = `E2E ${slug} cleanup`;
        const declined = await admin.post(`/api/v1/proposals/${number}/decline`, {
          data: { reason },
        });
        expect(declined.status(), await declined.text()).toBe(200);
      }
      const archived = await admin.post(`/api/v1/scenarios/${slug}/archive`);
      expect(archived.status(), await archived.text()).toBe(200);
    }
  });
});
