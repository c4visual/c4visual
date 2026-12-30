// Files into a knowledge source (#661) with the stack's knowledge container: an Expert names a source for the ERP, brings a manual, a slide deck and a file
// protected by a password in, looks at what was read, corrects it and uses the new state, and a Viewer reads it. Then the next edition of the manual takes the
// place of the old one (#668). The files are those of examples/knowledge-material.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { KnowledgeSourcesResponse } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { knowledgeReport, t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const NAME = `Handbuch ${runId()}`;
const ERP = "/r/main/e/element%3Aerp";
const material = (path: string) =>
  fileURLToPath(new URL(`../../../../examples/knowledge-material/${path}`, import.meta.url));
const MANUAL = "mes-manual-de.pdf";
const DECK = "crm-grundlagen-de.pptx";
const LOCKED = "09-encrypted.pdf";

const card = (page: Page) => page.locator("[data-knowledge-source]").filter({ hasText: NAME });
const row = (page: Page, name: string) =>
  card(page).locator("[data-knowledge-file]").filter({ hasText: name });

test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const list = await admin.get("/api/v1/knowledge/sources?ref=main&element=element%3Aerp");
    for (const { id, name } of KnowledgeSourcesResponse.parse(await list.json()).sources)
      if (name === NAME) await admin.delete(`/api/v1/knowledge/sources/${id}`);
  });
});

test("an Expert brings three files in, looks at them and uses the new state", async ({ page }) => {
  await signIn(page, "expert");
  await page.goto(ERP);
  await page.getByRole("button", { name: t("knowledge.add") }).click();
  const naming = page.getByRole("dialog");
  // Its body scrolls and not the dialog as well: something hidden in the body once stretched it.
  const scrolls = (dialog: Element) => dialog.scrollHeight > dialog.clientHeight;
  await expect(naming.getByRole("radio")).toHaveCount(2);
  expect(await naming.evaluate(scrolls)).toBe(false);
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
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  expect(await dialog.evaluate(scrolls)).toBe(false);
  await dialog
    .getByLabel(t("knowledge.files.choose"))
    .setInputFiles([
      material(`mes-manual/${MANUAL}`),
      material(`crm-slides/${DECK}`),
      material(`pdf-samples/${LOCKED}`),
    ]);
  await dialog.getByLabel(t("knowledge.files.rightsHolder")).fill("Beispiel MES GmbH");
  await dialog.getByRole("button", { name: t("knowledge.files.send") }).click();
  await expect(dialog).toBeHidden();

  await expect(row(page, MANUAL)).toHaveAttribute("data-knowledge-file", "read", {
    timeout: 60_000,
  });
  await expect(row(page, MANUAL)).toContainText(
    t("knowledge.files.textless", { count: 1, number: "1", all: "10" }),
  );
  await expect(row(page, DECK)).toHaveAttribute("data-knowledge-file", "read", { timeout: 60_000 });
  await expect(row(page, DECK)).toContainText(
    t("knowledge.page.lost.hidden-slide", { count: 1, number: "1" }),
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

  await card(page)
    .getByRole("button", { name: t("knowledge.state.use") })
    .click();
  const decision = page.getByRole("dialog");
  await expect(decision).toContainText("Beispiel MES GmbH");
  await decision.getByRole("button", { name: t("knowledge.state.use") }).click();
  await expect(card(page).getByRole("link", { name: NAME })).toBeVisible();
  await expect(card(page).locator("[data-knowledge-state]")).toHaveCount(0);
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
  await page.goBack();
  await page.getByRole("button", { name: /crm-grundlagen-de/ }).click();
  await page.getByRole("link", { name: "Wenn der Abgleich hakt" }).click();
  await expect(page.getByRole("cell", { name: "CRM-E15" })).toBeVisible();
  await expect(page.getByText(t("knowledge.place.slide", { file: DECK, slide: 6 }))).toBeVisible();
});

test("a new edition replaces the manual: what is new, changed and gone, and a page keeps its address", async ({
  page,
}) => {
  await signIn(page, "expert");
  await page.goto(ERP);
  await card(page).getByRole("link", { name: NAME }).click();
  await page.getByRole("button", { name: /mes-manual-de/ }).click();
  await page.getByRole("link", { name: "8 Kennzahlen" }).click();
  await expect(page.getByText(t("knowledge.place.page", { file: MANUAL, page: 10 }))).toBeVisible();
  const address = page.url();

  await page.goto(ERP);
  await card(page)
    .getByRole("button", { name: t("knowledge.files.replace") })
    .click();
  const dialog = page.getByRole("dialog");
  const stays = dialog.getByRole("group", { name: t("knowledge.files.stay") });
  await expect(stays.getByRole("checkbox")).toHaveCount(2);
  await dialog.getByLabel(t("knowledge.files.choose")).setInputFiles({
    name: MANUAL,
    mimeType: "application/pdf",
    buffer: readFileSync(material(`mes-manual-7.3/${MANUAL}`)),
  });
  // One of the same name takes the place of the old one, and the slides stay without being sent again.
  await expect(stays).toContainText(t("knowledge.files.stayReplaced"));
  await dialog.getByRole("button", { name: t("knowledge.files.send") }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, MANUAL)).toHaveAttribute("data-knowledge-file", "read", {
    timeout: 60_000,
  });
  // The first page and the reasons for a standstill say something else, the scan is gone, and the last chapter is new.
  await expect(card(page)).toContainText(
    knowledgeReport({ pages: 20, added: 1, changed: 2, gone: 1 }),
  );
  // Each number leads to its pages (#805), and the table of contents says which they are.
  await card(page).getByRole("button", { name: "1 neu" }).click();
  const added = card(page).getByRole("region", { name: t("knowledge.state.changes.added") });
  await added.getByRole("link", { name: "9 Mobile Geräte" }).click();
  const contents = page.getByRole("navigation", { name: t("knowledge.page.tree.label") });
  const mark = t("knowledge.state.changes.mark.added");
  await expect(contents.getByRole("link", { name: `9 Mobile Geräte ${mark}` })).toBeVisible();
  await page.goto(ERP);
  const use = t("knowledge.state.use");
  await card(page).getByRole("button", { name: use }).click();
  await page.getByRole("dialog").getByRole("button", { name: use }).click();
  await expect(card(page).locator("[data-knowledge-state]")).toHaveCount(0);

  // The chapter has moved up by a page, and the old link still leads to it.
  await page.goto(address);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("8 Kennzahlen");
  await expect(page.getByText(t("knowledge.place.page", { file: MANUAL, page: 9 }))).toBeVisible();
  await page.goto(ERP);
  await page
    .getByRole("searchbox", { name: t("knowledge.search.label", { name: "ERP" }) })
    .fill("Tablet koppeln");
  const hit = page.locator("[data-knowledge-results] li").filter({ hasText: NAME });
  await expect(hit.getByRole("link", { name: "9 Mobile Geräte" })).toBeVisible();
});
