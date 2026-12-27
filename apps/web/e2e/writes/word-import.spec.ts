// Many Word files at once (#564) in the running app: an Expert brings ten fictional files into a scenario of the run's own,
// says for several of them at once where they belong, looks at one, and sends them; the review list opens on this import,
// where they are accepted in one go. `main` stays as it is. A Key-User sees the same page on a phone.
import { ProposalSummary } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { savedByWord, screenPicture, type UploadedFile, wordFile } from "../support/word";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const SCENARIO = `scenario/${slug}`;
const REF = encodeURIComponent(SCENARIO);

const SAVED_BY_WORD = "Schulung_neue_Kollegen";

/** Ten files; two of them have the same name, as in two folders of a network drive. */
const filesWith = (picture?: Buffer): UploadedFile[] =>
  [
    "Auftrag_erfassen",
    "Auftrag_bestaetigen",
    "Drucker_einrichten",
    "Bestellung_anlegen",
    "Bestellung_freigeben",
    "Drucker_einrichten",
    "Monatsabschluss",
    "Neustart_nach_Stoerung",
    "Schulung_neue_Kollegen",
    "Ladeliste_pruefen",
  ].map((name, index) =>
    // One of them was saved by Word itself.
    name === SAVED_BY_WORD
      ? savedByWord(`${name}.docx`)
      : wordFile(
          `${name}.docx`,
          name.replaceAll("_", " "),
          ["Öffnen Sie die Maske.", "Prüfen Sie die Angaben.", "Speichern Sie den Vorgang."],
          index === 0 ? picture : undefined,
        ),
  );

const row = (page: Page, index: number) => page.locator("[data-file]").nth(index);
const bar = (page: Page, count: number) =>
  page.getByRole("region", { name: t("wordImport.page.bulk", { count }) });

async function mark(page: Page, rows: readonly number[]) {
  for (const index of rows) await row(page, index).getByRole("checkbox").check();
}

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const made = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
  });
});
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const list = await admin.get(
      `/api/v1/proposals?status=open&target=${encodeURIComponent(SCENARIO)}`,
    );
    const { proposals } = (await list.json()) as { proposals: unknown[] };
    for (const entry of proposals) {
      const { number } = ProposalSummary.parse(entry);
      await admin.post(`/api/v1/proposals/${number}/decline`, { data: { reason: "e2e" } });
    }
    await admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} });
  });
});

test("ten Word files become proposals of a scenario and are accepted together", async ({
  page,
}, info) => {
  const window = page.viewportSize();
  const files = filesWith(await screenPicture(page, id));
  if (window !== null) await page.setViewportSize(window);
  await signIn(page, "expert", `/r/${REF}/instructions`);
  await page.getByRole("link", { name: t("wordImport.page.action"), exact: true }).click();
  await expect(page.getByLabel(t("wordImport.page.target"), { exact: true })).toHaveValue(SCENARIO);
  await page.locator("[data-word-files]").setInputFiles(files);
  await expect(page.locator("[data-file]")).toHaveCount(10);
  const missing = page.getByText(t("wordImport.page.missing", { count: 10 }), { exact: true });
  await expect(missing).toBeVisible();

  const apply = async (rows: readonly number[], label: string, option: string) => {
    await mark(page, rows);
    const bulk = bar(page, rows.length);
    await bulk.getByLabel(label, { exact: true }).selectOption({ label: option });
    await info.attach(`bulk-${rows[0]}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await bulk.getByRole("button", { name: t("wordImport.page.bulkApply"), exact: true }).click();
    for (const index of rows) await row(page, index).getByRole("checkbox").uncheck();
  };
  const place = t("wordImport.page.bulkPlace");
  await apply([0, 1, 2], place, "Order-to-Cash");
  await apply([3, 4, 5], place, "Procure-to-Pay");
  await apply([7], t("wordImport.page.bulkSystem"), "ERP");
  await apply([6, 8, 9], place, t("wordImport.page.bulkWholeDepartment", { name: "Logistik" }));

  await row(page, 0)
    .getByRole("button", {
      name: t("wordImport.page.previewOf", { file: "Auftrag_erfassen.docx" }),
    })
    .click();
  const preview = page.getByRole("dialog", { name: "Auftrag_erfassen.docx" });
  await expect(preview.getByRole("heading", { name: "Auftrag erfassen" })).toBeVisible();
  await expect(preview.getByRole("listitem")).toHaveCount(3);
  const picture = preview.getByRole("img", { name: "Bildschirmmaske" });
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(640);
  await info.attach("preview", { body: await page.screenshot(), contentType: "image/png" });
  await preview.getByRole("button", { name: t("wordImport.page.close"), exact: true }).click();
  await row(page, 8)
    .getByRole("button", {
      name: t("wordImport.page.previewOf", { file: `${SAVED_BY_WORD}.docx` }),
    })
    .click();
  const word = page.getByRole("dialog", { name: `${SAVED_BY_WORD}.docx` });
  await expect(word.getByRole("heading").nth(1)).toBeVisible();
  // A long text scrolls inside the dialog, and the way out stays in sight.
  const close = word.getByRole("button", { name: t("wordImport.page.close"), exact: true });
  await expect(close).toBeInViewport({ ratio: 1 });
  await info.attach("preview-word", { body: await page.screenshot(), contentType: "image/png" });
  await close.click();
  await info.attach("table", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  await page
    .getByRole("button", { name: t("wordImport.page.save", { count: 10 }), exact: true })
    .click();
  // Two processes, one department, one system.
  await expect(
    page.getByText(t("wordImport.page.sent", { count: 4 }), { exact: true }),
  ).toBeVisible();
  await expect(page.locator("[data-file]")).toHaveCount(0);
  await info.attach("sent", { body: await page.screenshot(), contentType: "image/png" });

  await page.getByRole("link", { name: t("wordImport.page.open"), exact: true }).click();
  await expect(page.locator("[data-proposal]")).toHaveCount(4);
  await page.getByRole("checkbox", { name: t("proposals.import.all") }).check();
  await info.attach("list", { body: await page.screenshot(), contentType: "image/png" });
  await page
    .getByRole("button", { name: t("proposals.import.take", { count: 4 }), exact: true })
    .click();
  await page
    .getByRole("dialog", {
      name: t("proposals.import.dialogTitle", { count: 4, target: SCENARIO }),
    })
    .getByRole("button", { name: t("proposals.import.confirm"), exact: true })
    .click();
  await expect(
    page.getByText(t("proposals.import.done", { count: 4 }), { exact: true }),
  ).toBeVisible();
  await info.attach("accepted", { body: await page.screenshot(), contentType: "image/png" });

  await page.goto(`/r/${REF}/instructions?q=Drucker`);
  await expect(page.getByRole("link", { name: "Drucker einrichten", exact: true })).toHaveCount(2);
  const main = await page.request.get("/api/v1/refs/main/model");
  expect(await main.text()).not.toContain("drucker_einrichten");
});

test("on a phone the page never scrolls sideways", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "keyuser-vertrieb", `/r/${REF}/instructions/import`);
  await page.locator("[data-word-files]").setInputFiles(filesWith().slice(0, 2));
  // The name is there already: the import of the Expert.
  await expect(row(page, 0).getByText(t("wordImport.page.exists"))).toBeVisible();
  const widths = () =>
    page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
  const [content, window] = await widths();
  expect(content).toBe(window);
  await info.attach("phone", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  // Nothing is sent: the files go with the page.
  await row(page, 0).getByRole("checkbox").check();
  await row(page, 1).getByRole("checkbox").check();
  await page.getByRole("button", { name: t("wordImport.page.bulkRemove"), exact: true }).click();
  await expect(page.locator("[data-file]")).toHaveCount(0);
});
