import { CommitEditsRequest, ProposalSummary } from "@c4visual/api-contract";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

// Each edit starts from the golden company's Order-to-Cash on a fresh scenario.
for (const action of ["save", "propose", "reject"] as const) {
  test(`hand-off dialog: ${action} the removal of Procure-to-Pay`, async ({ page, playwright }) => {
    const slug = runId("handoff").replaceAll("_", "-");
    const ref = `scenario/${slug}`;
    const path = (target: string) => `/r/${encodeURIComponent(target)}/process/o2c`;
    const followUps = page.locator('[data-hand-off-column="followUp"]');
    const purchasing = followUps.getByRole("link", { name: "Procure-to-Pay", exact: true });

    await asAdmin(playwright, async (admin) => {
      const created = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
      expect(created.status(), await created.text()).toBe(201);
      let proposalNumber: number | undefined;
      try {
        const before = await workspace(admin, ref);
        await signIn(page, action === "propose" ? "keyuser-vertrieb" : "expert", path(ref));
        await expect(purchasing).toBeVisible();
        await followUps
          .getByRole("button", {
            name: t("explore.handOffs.remove", { name: "Procure-to-Pay" }),
          })
          .click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.locator('[data-preview-state="ready"]')).toBeVisible();

        if (action === "propose") {
          await dialog
            .getByRole("textbox", { name: t("proposals.local.proposal.title") })
            .fill(slug);
          const response = page.waitForResponse(
            (r) => r.url().endsWith("/api/v1/proposals") && r.request().method() === "POST",
          );
          await dialog.getByRole("button", { name: t("edit.submit.propose"), exact: true }).click();
          const submitted = await response;
          expect(submitted.status(), await submitted.text()).toBe(201);
          const proposal = ProposalSummary.parse(await submitted.json());
          proposalNumber = proposal.number;
          expect(proposal).toMatchObject({ title: slug, status: "open", target: ref });
          await expect(dialog.getByRole("status")).toContainText(slug);
          await page.goto(path(proposal.ref));
          await expect(followUps.getByRole("link", { name: "Plan-to-Produce" })).toBeVisible();
          await expect(purchasing).toHaveCount(0);
        } else {
          if (action === "reject") {
            // The real server rejects a plan hash that differs from the preview it computed.
            await page.route(
              "**/refs/*/edits",
              (route) =>
                route.continue({
                  postData: JSON.stringify({
                    ...CommitEditsRequest.parse(route.request().postDataJSON()),
                    planHash: "0".repeat(64),
                  }),
                }),
              { times: 1 },
            );
          }
          await dialog.getByRole("button", { name: t("edit.submit.commit"), exact: true }).click();
          if (action === "reject") {
            await expect(dialog.getByRole("alert")).toContainText(
              t("edit.errors.refChanged", { ref }),
            );
          } else {
            await expect(dialog.getByRole("status")).toBeVisible();
          }
        }

        await page.goto(path(ref));
        await expect(followUps.getByRole("link", { name: "Plan-to-Produce" })).toBeVisible();
        const after = await workspace(admin, ref);
        if (action === "save") {
          await expect(purchasing).toHaveCount(0);
          expect(after.commit).not.toBe(before.commit);
        } else {
          await expect(purchasing).toBeVisible();
          expect(after.commit).toBe(before.commit);
        }
      } finally {
        if (proposalNumber !== undefined) {
          const declined = await admin.post(`/api/v1/proposals/${proposalNumber}/decline`, {
            data: { reason: `E2E ${slug} cleanup` },
          });
          expect(declined.status(), await declined.text()).toBe(200);
        }
        const archived = await admin.post(`/api/v1/scenarios/${slug}/archive`);
        expect(archived.status(), await archived.text()).toBe(200);
      }
    });
  });
}
