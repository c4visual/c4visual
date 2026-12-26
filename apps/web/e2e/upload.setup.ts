// The first-run journey, first half: the local admin signs in (the form of
// `/login?method=local`, next to OIDC) and uploads the example workspace into the empty `main`.
// The setup project of playwright.config.ts: the specs run after it, signed in with the state it
// saves.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { ADMIN_STATE, adminCredentials } from "./support/env";
import { exampleZip, expectedCounts } from "./support/example";
import { expect, test as setup } from "./support/test";
import { t } from "./support/texts";

setup("the local admin signs in and uploads the example workspace", async ({ page }) => {
  const admin = adminCredentials();

  await setup.step("sign in as the local admin", async () => {
    // OIDC is configured (the mock IdP, oidc.spec.ts), so the local form is the first-setup way
    // in: `?method=local`, back to `/` → `/r/main/landscape`.
    await page.goto("/login?method=local");
    await page.getByLabel(t("shell.signIn.local.username")).fill(admin.username);
    await page.getByLabel(t("shell.signIn.local.password")).fill(admin.password);
    await page.getByRole("button", { name: t("shell.signIn.local.submit"), exact: true }).click();
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
    await expect(
      page.getByRole("heading", { level: 1, name: t("shell.pages.landscape") }),
    ).toBeVisible();
    // A new install: `main` has no commit yet.
    await expect(page.getByText(t("explore.state.noModel"))).toBeVisible();
  });

  const dialog = page.getByRole("dialog", { name: t("review.upload.title") });
  /** The mode switcher's button named `label`, in the top bar. */
  const mode = (label: string) =>
    page
      .getByRole("group", { name: t("shell.mode.label") })
      .getByRole("button", { name: label, exact: true });

  await setup.step(
    "Management mode (the admin's default) offers no upload: Key-User mode",
    async () => {
      // Upload is an edit entry, hidden in Management mode whatever the role.
      const upload = page.getByRole("button", { name: t("review.upload.action"), exact: true });
      await expect(mode(t("audience.management.label"))).toHaveAttribute("aria-pressed", "true");
      await expect(upload).toHaveCount(0);
      await mode(t("audience.keyUser.label")).click();
      await expect(upload).toBeVisible();
    },
  );

  await setup.step("stage the zipped example: the preview has the README's findings", async () => {
    await page.getByRole("button", { name: t("review.upload.action"), exact: true }).click();
    await dialog.locator('input[type="file"]').setInputFiles(exampleZip());
    await dialog.getByRole("button", { name: t("review.upload.validate"), exact: true }).click();

    await expect(
      dialog.getByText(t("review.upload.preview.baseEmpty", { ref: "main" })),
    ).toBeVisible();
    const counts = expectedCounts();
    for (const severity of ["error", "warning", "info"] as const) {
      await expect(
        dialog.getByText(t(`review.diagnostics.count.${severity}`, { count: counts[severity] }), {
          exact: true,
        }),
      ).toBeVisible();
    }
    // The workspace files are new, a document's text among them; the README is outside the layout.
    const document = dialog
      .getByRole("listitem")
      .filter({ hasText: "catalog/anleitungen/edi-stoerungen.md" });
    await expect(document).toHaveCount(1);
    await expect(
      document.getByText(t("review.upload.preview.change.added"), { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText("c4visual.json", { exact: true })).toBeVisible();
    await expect(dialog.getByText("catalog/systems.c4v", { exact: true })).toBeVisible();
    await expect(dialog.getByText("README.md", { exact: true })).toBeVisible();
    // Key-User mode: although main has no model yet, the Medienbruch names its process and steps
    // (from the preview), not the DSL path `o2c` or BPMN ids `Task_…`.
    const medienbruch = dialog.locator('tr[data-code="C4V-PR-003"]');
    await expect(medienbruch).toBeVisible();
    await expect(medienbruch).not.toContainText("o2c");
    await expect(medienbruch).not.toContainText("Task_");
  });

  await setup.step("commit it to main", async () => {
    await dialog.getByRole("button", { name: t("review.upload.commit"), exact: true }).click();
    await expect(dialog.getByText(t("review.upload.done.title"), { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: t("review.upload.close"), exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  await setup.step("the landscape shows the uploaded model without a reload", async () => {
    const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
    await expect(diagram.locator('.react-flow__node[data-id="element:erp"]')).toBeVisible();
    await expect(page.getByText(t("explore.state.noModel"))).toBeHidden();
  });

  // The specs read as the admin in the admin's default mode. The mode follows the user on the
  // server, and the server's beats this browser's: wait for the Management write, then
  // clear the stored mode, so the admin has their role's default in every spec.
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      new URL(response.url()).pathname === "/api/v1/me/preferences",
  );
  await mode(t("audience.management.label")).click();
  expect((await saved).status()).toBe(200);
  await expect(mode(t("audience.management.label"))).toHaveAttribute("aria-pressed", "true");
  const reset = await page.request.put("/api/v1/me/preferences", { data: {} });
  expect(reset.status(), await reset.text()).toBe(200);

  mkdirSync(path.dirname(ADMIN_STATE), { recursive: true });
  await page.context().storageState({ path: ADMIN_STATE });
});
