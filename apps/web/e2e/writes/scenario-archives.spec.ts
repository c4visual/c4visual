// Real archive metadata/generations, private discovery, immutable opening and restore.
// No model/ref/index/restore responses are intercepted; only run-owned scenario refs change.
import { ArchivedScenario, ArchivedScenariosResponse, RefInfo } from "@c4visual/api-contract";
import { editorUrl, source } from "../support/editor";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test("archived generations open read-only and restore the original name without overwriting it", async ({
  page,
  playwright,
}, info) => {
  const slug = runId("archive").replaceAll("_", "-");
  const name = `scenario/${slug}`;
  let active = false;
  let commit = "";
  try {
    const first = await asAdmin(playwright, async (admin) => {
      const created = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
      expect(created.status(), await created.text()).toBe(201);
      active = true;
      commit = RefInfo.parse(await created.json()).commit;
      const response = await admin.post(`/api/v1/scenarios/${slug}/archive`);
      expect(response.status(), await response.text()).toBe(200);
      active = false;
      return ArchivedScenario.parse(await response.json());
    });
    await signIn(page, "expert", "/r/main/landscape");
    const expertMode = page
      .getByRole("group", { name: t("shell.mode.label") })
      .getByRole("button", { name: t("audience.expert.label"), exact: true });
    await expertMode.click();
    await expect(expertMode).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: t("review.upload.action"), exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: t("import.action"), exact: true })).toBeVisible();
    const openSwitcher = async () => {
      await page.getByRole("button", { name: /^Stand:/ }).click();
      return page.getByRole("dialog", { name: t("scenarios.switcher.label"), exact: true });
    };
    let dialog = await openSwitcher();
    const disclosure = dialog.getByRole("button", { name: /^Archiviert · \d+$/ });
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await expect(
      dialog.getByRole("button", {
        name: t("scenarios.archived.open", { name, generation: 1 }),
        exact: true,
      }),
    ).toHaveCount(0);
    await disclosure.click();
    const restore = dialog.getByRole("button", {
      name: t("scenarios.archived.restoreLabel", { name, generation: 1 }),
      exact: true,
    });
    await expect(restore).toBeVisible();
    const restored = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/scenarios/${slug}/restore`) &&
        response.request().method() === "POST",
    );
    await restore.click();
    const restoredResponse = await restored;
    expect(restoredResponse.status(), await restoredResponse.text()).toBe(201);
    active = true;
    expect(RefInfo.parse(await restoredResponse.json())).toMatchObject({ name, commit });
    await expect(page).toHaveURL(new RegExp(`/r/${encodeURIComponent(name)}/landscape$`));

    const second = await asAdmin(playwright, async (admin) => {
      const response = await admin.post(`/api/v1/scenarios/${slug}/archive`);
      expect(response.status(), await response.text()).toBe(200);
      active = false;
      const archived = ArchivedScenario.parse(await response.json());
      const listed = await admin.get("/api/v1/scenarios/archived");
      expect(listed.status(), await listed.text()).toBe(200);
      const own = ArchivedScenariosResponse.parse(await listed.json()).archives.filter(
        (row) => row.name === name,
      );
      expect(own.map((row) => ({ generation: row.generation, commit: row.commit }))).toEqual([
        { generation: 1, commit },
        { generation: 2, commit },
      ]);
      expect(own.every((row) => row.archivedAt !== null)).toBe(true);
      return archived;
    });
    expect(second.archiveRef).not.toBe(first.archiveRef);
    await page.goto(`/r/${encodeURIComponent(name)}/landscape`);
    await expect(
      page.getByText(t("editor.state.notFound", { ref: name }), { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: t("review.upload.action"), exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("import.action"), exact: true })).toHaveCount(
      0,
    );
    await page.getByRole("link", { name: t("editor.readOnly.toMain"), exact: true }).click();
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
    dialog = await openSwitcher();
    await dialog.getByRole("button", { name: /^Archiviert · \d+$/ }).click();
    const generation2 = dialog.getByRole("button", {
      name: t("scenarios.archived.open", { name, generation: 2 }),
      exact: true,
    });
    await expect(generation2).toBeVisible();
    await expect(generation2.locator("time")).toHaveAttribute("datetime", /T/);
    const screenshot = info.outputPath("archive-scenario-list.png");
    await dialog.screenshot({ path: screenshot });
    await info.attach("archive-scenario-list", { path: screenshot, contentType: "image/png" });
    await generation2.click();
    await expect(page).toHaveURL(new RegExp(`/r/${commit}/landscape$`));
    await page.goto(editorUrl("catalog/systems.c4v", { line: 1, column: 1 }, commit));
    await expect(page.getByText(t("editor.readOnly.label"), { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: t("editor.save.action"), exact: true }),
    ).toHaveCount(0);
    await source(page, "catalog/systems.c4v").focus();
    await page.keyboard.insertText("x");
    await expect(page.locator(".monaco-editor-overlaymessage")).toContainText(
      t("editor.panel.readOnlyMessage"),
    );
    await expect(
      page.getByText(t("editor.page.unsaved", { count: 1 }), { exact: false }),
    ).toHaveCount(0);
    dialog = await openSwitcher();
    await dialog.getByRole("button", { name: /^Archiviert · \d+$/ }).click();
    await asAdmin(playwright, async (admin) => {
      const created = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
      expect(created.status(), await created.text()).toBe(201);
      active = true;
    });
    const before = await workspace(page, name);
    const refused = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/scenarios/${slug}/restore`) &&
        response.request().method() === "POST",
    );
    await dialog
      .getByRole("button", {
        name: t("scenarios.archived.restoreLabel", { name, generation: 2 }),
        exact: true,
      })
      .click();
    const refusal = await refused;
    expect(refusal.status(), await refusal.text()).toBe(409);
    expect(await refusal.json()).toMatchObject({ code: "conflict", details: { ref: name } });
    await expect(dialog.getByRole("alert")).toHaveText(t("scenarios.archived.nameTaken"));
    expect((await workspace(page, name)).commit).toBe(before.commit);
    await expect(page).toHaveURL(new RegExp(`/r/${commit}/editor`));
  } finally {
    if (active)
      await asAdmin(playwright, async (admin) => {
        const archived = await admin.post(`/api/v1/scenarios/${slug}/archive`);
        expect(archived.status(), await archived.text()).toBe(200);
      });
  }
});
