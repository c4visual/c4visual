// A file that takes the place of one that was read, before the state is used (#934, #946), with the stack's knowledge container: the next edition of a manual replaces the first one,
// and a damaged file does not. The files are those of examples/knowledge-material.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { KnowledgeSource } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

const SOURCES = "/api/v1/knowledge/sources";
const ERP = "/r/main/e/element%3Aerp";
const MANUAL = "mes-manual-de.pdf";
const OTHER = "beleg.pdf";
const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });
const material = (path: string) =>
  readFileSync(
    fileURLToPath(new URL(`../../../../examples/knowledge-material/${path}`, import.meta.url)),
  );
const FIRST = pdf(MANUAL, material(`mes-manual/${MANUAL}`));
const NEXT = pdf(MANUAL, material(`mes-manual-7.3/${MANUAL}`));
/** It says that it is a PDF, and its rest is missing. */
const DAMAGED = pdf(MANUAL, NEXT.buffer.subarray(0, 2000));
const SMALL = pdf(OTHER, material("pdf-samples/04-pdfkit.pdf"));

let made: string | undefined;
test.afterEach(async ({ playwright }) => {
  if (made !== undefined) await asAdmin(playwright, (admin) => admin.delete(`${SOURCES}/${made}`));
});

/** A source for files with both answers. */
async function sourceOf(page: Page, name: string): Promise<string> {
  const answer = await page.request.post(SOURCES, {
    data: {
      ...{ ref: "main", element: "element:erp", kind: "files", name, publisher: "vendor" },
      ...{ rightsHolder: "Beispiel MES GmbH", licence: null, version: null, language: "de" },
      ...{ responsible: null, ended: false },
    },
  });
  expect(answer.status()).toBe(201);
  const { id } = KnowledgeSource.parse(await answer.json());
  made = id;
  for (const [question, data] of [
    ["basis", { basis: "licence", text: "CC0-1.0" }],
    ["ai", { ai: false }],
  ] as const)
    expect((await page.request.put(`${SOURCES}/${id}/${question}`, { data })).status()).toBe(200);
  return id;
}

test("the next edition replaces a file that was read, a damaged one does not, and the question before the use says so", async ({
  page,
}) => {
  await signIn(page, "expert");
  const name = `Ersetzen ${runId()}`;
  const id = await sourceOf(page, name);
  const card = page.locator("[data-knowledge-source]").filter({ hasText: name });
  const row = (file: string) => card.locator("[data-knowledge-file]").filter({ hasText: file });
  const use = card.getByRole("button", { name: t("knowledge.state.use"), exact: true });
  const again = card.getByLabel(t("knowledge.files.chooseAgain", { count: 1, number: "1" }));

  // The second file waits for its turn all the time, so it can be chosen again after the page was loaded again, and others with it.
  const place = `**${SOURCES}/${id}/files/*/place`;
  await page.route(place, (route) =>
    route.request().postDataJSON().bytes === SMALL.buffer.length
      ? route.fulfill({ status: 409, json: { code: "knowledge_busy", message: "" } })
      : route.continue(),
  );
  // The container may need a moment after the start of the stack.
  const bringIn = card.getByRole("button", { name: t("knowledge.files.bringIn") });
  await expect(async () => {
    await page.goto(ERP);
    await expect(bringIn).toBeVisible({ timeout: 2000 });
  }).toPass();
  await bringIn.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t("knowledge.files.choose")).setInputFiles([FIRST, SMALL]);
  await dialog.getByRole("button", { name: t("knowledge.files.send") }).click();
  await expect(dialog).toBeHidden();
  // Only the first edition has a page that is a scan.
  const scan = t("knowledge.files.textless", { count: 1, number: "1", all: "10" });
  await expect(row(MANUAL)).toContainText(scan, { timeout: 60_000 });

  // The page is left while a file waits: it asks first, and here nobody is there to answer.
  page.once("dialog", (question) => void question.accept());
  await page.reload();
  await again.setInputFiles([NEXT]);
  await expect(row(MANUAL)).not.toContainText(scan, { timeout: 60_000 });
  await expect(row(MANUAL)).toHaveAttribute("data-knowledge-file", "read", { timeout: 60_000 });

  // It is no PDF any more: the one that was read stays, and the row says why.
  await again.setInputFiles([DAMAGED]);
  await expect(row(MANUAL)).toContainText(t("knowledge.files.former"), { timeout: 60_000 });
  await expect(row(MANUAL)).toContainText(t("knowledge.files.reason.damaged"));
  await expect(row(MANUAL)).toHaveAttribute("data-knowledge-file", "read");

  await use.click();
  const decision = page.getByRole("dialog");
  await expect(decision).toContainText(t("knowledge.files.formerUsed", { count: 1 }));
  await expect(decision.getByRole("listitem")).toHaveText([MANUAL]);
  await decision.getByRole("button", { name: t("knowledge.state.use"), exact: true }).click();
  await expect(card.locator("[data-knowledge-state]")).toHaveCount(0);

  // The next edition is in use, and nothing of the first one or of the damaged file.
  await card.getByRole("link", { name }).click();
  await expect(page.getByRole("link", { name: "9 Mobile Geräte" })).toBeVisible();
});
