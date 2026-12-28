// PDF files into a knowledge source (#661) with the real knowledge container: an Expert names a source for the ERP, brings two invented files in, one of
// them protected by a password, looks at a page, uses the new state, and a Viewer reads it. With the container stopped the page says so, and what is there
// stays to be read. The files are those of examples/knowledge-material.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { KnowledgeSourcesResponse } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const CONTAINER = process.env.C4V_E2E_KNOWLEDGE ?? "";
test.skip(CONTAINER === "", "The stack has no knowledge container");

const NAME = `Handbuch ${runId()}`;
const ERP = "/r/main/e/element%3Aerp";
const material = (path: string) =>
  fileURLToPath(new URL(`../../../../examples/knowledge-material/${path}`, import.meta.url));
const MANUAL = "mes-manual-de.pdf";
const LOCKED = "09-encrypted.pdf";
const docker = promisify(execFile);

const card = (page: Page) => page.locator("[data-knowledge-source]").filter({ hasText: NAME });
const row = (page: Page, name: string) =>
  card(page).locator("[data-knowledge-file]").filter({ hasText: name });

test.afterAll(async ({ playwright }) => {
  if (CONTAINER === "") return;
  await docker("docker", ["start", CONTAINER]);
  await asAdmin(playwright, async (admin) => {
    const list = await admin.get("/api/v1/knowledge/sources?ref=main&element=element%3Aerp");
    for (const { id, name } of KnowledgeSourcesResponse.parse(await list.json()).sources)
      if (name === NAME) await admin.delete(`/api/v1/knowledge/sources/${id}`);
  });
});

test("an Expert brings two files in, looks at them and uses the new state", async ({ page }) => {
  await signIn(page, "expert");
  await page.goto(ERP);
  await page.getByRole("button", { name: t("knowledge.add") }).click();
  const naming = page.getByRole("dialog");
  await naming.getByLabel(t("knowledge.field.name"), { exact: true }).fill(NAME);
  await naming.getByLabel(t("knowledge.field.basis")).selectOption("licence");
  await naming.getByLabel(t("knowledge.field.basisText")).fill("CC0-1.0");
  await naming.getByRole("button", { name: t("knowledge.save") }).click();
  await expect(naming).toBeHidden();

  // The container may need a moment after the start of the stack.
  const bringIn = card(page).getByRole("button", { name: t("knowledge.files.bringIn") });
  await expect(async () => {
    await page.reload();
    await expect(bringIn).toBeVisible({ timeout: 2000 });
  }).toPass();
  await bringIn.click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel(t("knowledge.files.choose"))
    .setInputFiles([material(`mes-manual/${MANUAL}`), material(`pdf-samples/${LOCKED}`)]);
  await dialog.getByLabel(t("knowledge.files.rightsHolder")).fill("Beispiel MES GmbH");
  await page.screenshot({ path: test.info().outputPath("dialog.png") });
  await dialog.getByRole("button", { name: t("knowledge.files.send") }).click();
  await expect(dialog).toBeHidden();

  await expect(row(page, MANUAL)).toHaveAttribute("data-knowledge-file", "read", {
    timeout: 60_000,
  });
  await expect(row(page, MANUAL)).toContainText(
    t("knowledge.files.textless", { count: 1, number: "1", all: "10" }),
  );
  await expect(row(page, LOCKED)).toContainText(t("knowledge.files.reason.encrypted"), {
    timeout: 60_000,
  });

  const name = t("knowledge.files.correctNamed", { name: MANUAL });
  await row(page, MANUAL).getByRole("button", { name }).click();
  await page.getByLabel(t("knowledge.files.versionField"), { exact: true }).fill("4.2");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: t("knowledge.save") })
    .click();
  await expect(row(page, MANUAL)).toContainText(t("knowledge.files.version", { version: "4.2" }));

  await card(page).screenshot({ path: test.info().outputPath("files.png") });
  await card(page)
    .getByRole("button", { name: t("knowledge.state.use") })
    .click();
  const decision = page.getByRole("dialog");
  await expect(decision).toContainText("Beispiel MES GmbH");
  await decision.getByRole("button", { name: t("knowledge.state.use") }).click();
  await expect(card(page).getByRole("link", { name: NAME })).toBeVisible();
  await expect(card(page).locator("[data-knowledge-state]")).toHaveCount(0);
  // From here on nobody needs it any more; the server takes 90 seconds to call it gone.
  await docker("docker", ["stop", CONTAINER]);
});

test("a Viewer reads the pages, and finds the way to the original in them", async ({ page }) => {
  await signIn(page, "viewer");
  await page.goto(ERP);
  await card(page).getByRole("link", { name: NAME }).click();
  // The file is one line of the table of contents, its chapters stand below it.
  await page.getByRole("button", { name: /mes-manual-de/ }).click();
  await page.getByRole("link", { name: "3 Störungen und Stillstände" }).click();
  await expect(
    page.getByRole("heading", { name: /Störungen und Stillstände/ }).first(),
  ).toBeVisible();
  await expect(page.getByText(t("knowledge.place.page", { file: MANUAL, page: 4 }))).toBeVisible();
});

test("with the container stopped nothing new comes in, and what is there stays", async ({
  page,
}) => {
  test.slow();
  await signIn(page, "expert");
  await expect(async () => {
    await page.goto(ERP);
    await expect(page.getByText(t("knowledge.waits"))).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 120_000 });
  await expect(card(page).getByRole("button", { name: t("knowledge.files.replace") })).toHaveCount(
    0,
  );
  await card(page).getByRole("link", { name: NAME }).click();
  await expect(page.getByRole("link", { name: "mes-manual-de", exact: true })).toBeVisible();
});
