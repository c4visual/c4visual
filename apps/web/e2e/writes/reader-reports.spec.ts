// Reports of readers (ADR-0052, #572) in the running app: a viewer reports that a step lacks an instruction and that something about a system is
// missing, nobody else's page shows more than their number, and an Expert writes the system's document from the report and closes
// it. While a report is sent the page asks the server for nothing else. All in a scenario of the run's own.
import { ReaderReportsResponse } from "@c4visual/api-contract";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const REF = encodeURIComponent(`scenario/${slug}`);
const SYSTEM = `/r/${REF}/e/${encodeURIComponent("element:erp")}`;
const QUESTION = `Meldung M7 021 beim Buchen, was hilft? ${id}`;
const NAME = `Meldung M7 021 ${id}`;

const reportButton = (page: Page) =>
  page.getByRole("button", { name: t("readerReports.button"), exact: true });
const line = (page: Page | Locator) => page.locator("[data-open-reports]");

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const made = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
  });
});
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    // What is left would move to `main` with the archived scenario.
    const listed = await admin.get(`/api/v1/reader-reports?ref=${REF}`);
    for (const report of ReaderReportsResponse.parse(await listed.json()).reports) {
      expect((await admin.delete(`/api/v1/reader-reports/${report.id}`)).status()).toBe(204);
    }
    await admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} });
  });
});

/** Fills in the open dialog and sends it; answers what the page asked the server for meanwhile. */
async function send(page: Page, kind: "wrong" | "missing", text: string): Promise<string[]> {
  const dialog = page.getByRole("dialog", { name: t("readerReports.title"), exact: true });
  await expect(dialog.getByText(t("readerReports.noName"))).toBeVisible();
  await dialog.getByText(t(`readerReports.kind.${kind}`), { exact: true }).click();
  await dialog.getByLabel(t("readerReports.text"), { exact: true }).fill(text);
  const asked: string[] = [];
  const listen = (request: { method(): string; url(): string }) =>
    asked.push(`${request.method()} ${new URL(request.url()).pathname}`);
  page.on("request", listen);
  await dialog.getByRole("button", { name: t("readerReports.send"), exact: true }).click();
  await expect(page.getByText(t("readerReports.sent.title"), { exact: true })).toBeVisible();
  await page.getByRole("button", { name: t("readerReports.sent.close"), exact: true }).click();
  await expect(line(page).first()).toBeVisible();
  page.off("request", listen);
  return asked;
}

test("a viewer reports a step without an instruction and a gap about a system", async ({
  page,
}, info) => {
  const sent = [`POST /api/v1/refs/${REF}/reader-reports`];
  await signIn(page, "viewer", `/r/${REF}/process/o2c`);
  await page.getByRole("button", { name: t("explore.rail.expandInstructions") }).click();
  await reportButton(page).click();
  expect(await send(page, "missing", `Wie wird storniert? ${id}`)).toEqual(sent);

  await page.goto(SYSTEM);
  await reportButton(page).click();
  await info.attach("report-dialog", { body: await page.screenshot(), contentType: "image/png" });
  expect(await send(page, "missing", QUESTION)).toEqual(sent);
  // After a reload the number is the server's, and the text is nowhere.
  await page.reload();
  await expect(line(page)).toHaveAttribute("data-open-reports", "1");
  await expect(page.getByText(QUESTION)).toHaveCount(0);
});

test("a Key-User reads the department's report, not the one about the system", async ({ page }) => {
  await signIn(page, "keyuser-vertrieb", SYSTEM);
  await expect(line(page)).toHaveAttribute("data-open-reports", "1");
  await expect(page.locator("[data-reader-reports]")).toHaveCount(0);
  await page.goto(`/r/${REF}/process/o2c`);
  await page.getByRole("button", { name: t("explore.rail.expandInstructions") }).click();
  const card = page.locator("[data-reader-report]");
  await expect(card).toContainText(`Wie wird storniert? ${id}`);
  await card.getByRole("button", { name: t("readerReports.action.dismiss"), exact: true }).click();
  await expect(line(page)).toHaveCount(0);
});

test("an Expert writes the document about the system from the report and closes it", async ({
  page,
}, info) => {
  await signIn(page, "expert", SYSTEM);
  const card = page.locator("[data-reader-report]").filter({ hasText: QUESTION });
  await info.attach("report-card", { body: await page.screenshot(), contentType: "image/png" });
  await card.getByRole("link", { name: t("documents.write.action"), exact: true }).click();
  await expect(page.getByText(QUESTION)).toBeVisible();
  await page.getByLabel(t("documents.write.details.name"), { exact: true }).fill(NAME);
  await page
    .getByRole("button", { name: t("documents.write.template.names.error"), exact: true })
    .click();
  await page.keyboard.type("M7 021: Bestand reicht nicht.");
  await page
    .getByRole("button", { name: t("documents.write.saveButton"), exact: true })
    .first()
    .click();
  const saving = page.getByRole("dialog", {
    name: t("documents.write.save.title"),
    exact: true,
  });
  const commit = saving.getByRole("button", { name: t("edit.submit.commit"), exact: true });
  await expect(commit).toBeEnabled();
  await commit.click();
  await expect(saving.getByText(t("edit.sent.committed"), { exact: true })).toBeVisible();
  await saving
    .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
    .click();

  // The app asks; the person decides.
  const closing = page.getByRole("dialog", { name: t("readerReports.close.title"), exact: true });
  await expect(closing.getByText(QUESTION)).toBeVisible();
  await closing
    .getByRole("button", { name: t("readerReports.close.confirm"), exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  await page.goto(SYSTEM);
  await expect(page.locator("[data-reader-reports]")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
});
