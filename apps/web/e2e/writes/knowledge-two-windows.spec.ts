// Two people at one knowledge source, each in a window of their own (#1015): whoever saves an old window takes back nothing the other one has said since.
import { KnowledgeSource } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

const SOURCES = "/api/v1/knowledge/sources";
const NAME = `Wiki ${runId()}`;

/** Opens the source for correcting. */
async function edit(page: Page) {
  await page.goto("/r/main/e/element%3Aerp");
  await page
    .getByRole("button", { name: t("knowledge.editNamed", { name: NAME }), exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return {
    dialog,
    save: dialog.getByRole("button", { name: t("knowledge.save"), exact: true }),
    version: dialog.getByLabel(t("knowledge.field.version"), { exact: true }),
    text: dialog.getByLabel(t("knowledge.field.basisText"), { exact: true }),
    ai: (answer: "yes" | "no") =>
      dialog.locator("label").filter({ hasText: new RegExp(`^${t(`knowledge.ai.${answer}`)}$`) }),
  };
}

test("an old window takes back no „Nein“, and says so when both have changed the same", async ({
  page,
  browser,
}) => {
  await signIn(page, "expert");
  const made = await page.request.post(SOURCES, {
    data: {
      ...{ name: NAME, kind: "wiki", publisher: "vendor", version: "24", language: "de" },
      ...{ licence: null, rightsHolder: "Beispiel AG", responsible: null, ended: false },
      ...{ ref: "main", element: "element:erp" },
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = KnowledgeSource.parse(await made.json());
  const stored = async () =>
    KnowledgeSource.parse(await (await page.request.get(`${SOURCES}/${id}`)).json());
  const put = async (what: string, data: object) =>
    expect((await page.request.put(`${SOURCES}/${id}/${what}`, { data })).status()).toBe(200);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    await put("basis", { basis: "licence", text: "CC BY 4.0" });
    await put("ai", { ai: true });
    const other = await context.newPage();
    await signIn(other, "expert");

    const mine = await edit(page);
    const theirs = await edit(other);
    await theirs.ai("no").click();
    await theirs.save.click();
    await expect(theirs.dialog).toBeHidden();
    await mine.version.fill("25");
    await mine.save.click();
    await expect(mine.dialog).toBeHidden();
    expect(await stored()).toMatchObject({ ai: false, details: { version: "25" } });

    const again = await edit(page);
    const first = await edit(other);
    await first.text.fill("Vertrag 12");
    await first.save.click();
    await expect(first.dialog).toBeHidden();
    await again.text.fill("Vertrag 13");
    // The second half of the double click confirms nothing.
    await again.save.dblclick();
    const note = again.dialog.getByRole("alert");
    await expect(note).toContainText("CC BY 4.0");
    await expect(note).toContainText("Vertrag 12");
    await expect(again.text).toHaveValue("Vertrag 13");
    expect((await stored()).details?.maintenance?.basis?.text).toBe("Vertrag 12");
    await expect(again.save).toBeEnabled();
    await again.save.click();
    await expect(again.dialog).toBeHidden();
    expect((await stored()).details?.maintenance?.basis?.text).toBe("Vertrag 13");

    // A „Nein“ is saved also when the basis beside it is asked again (#1040).
    await put("ai", { ai: true });
    const no = await edit(page);
    await put("basis", { basis: "consent", text: "Brief 7" });
    await no.ai("no").click();
    await no.text.fill("Vertrag 14");
    await no.save.click();
    await expect(no.dialog.getByRole("alert")).toContainText("Brief 7");
    expect(await stored()).toMatchObject({
      ai: false,
      details: { maintenance: { basis: { text: "Brief 7" } } },
    });

    // And while a field is empty: only the „Nein“ goes out (#1059).
    await put("ai", { ai: true });
    const empty = await edit(page);
    await empty.ai("no").click();
    await empty.text.fill("");
    await empty.save.click();
    await expect(empty.dialog.getByRole("status")).toContainText(t("knowledge.since.nothingElse"));
    await expect(empty.text).toBeFocused();
    expect((await stored()).ai).toBe(false);
  } finally {
    await context.close();
    await page.request.delete(`${SOURCES}/${id}`);
  }
});

test("a „Nein“ is saved although somebody else has prepared files meanwhile, so that one's own are refused", async ({
  page,
}) => {
  await signIn(page, "expert");
  const name = `Handbuch ${runId()}`;
  const answers = { basis: "licence", text: "CC BY 4.0", rightsHolder: "Beispiel AG" };
  const made = await page.request.post(SOURCES, {
    data: {
      ...{ name, kind: "files", publisher: "vendor", version: null, language: "de" },
      ...{ licence: null, rightsHolder: "Beispiel AG", responsible: null, ended: false },
      ...{ ref: "main", element: "element:erp" },
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = KnowledgeSource.parse(await made.json());
  try {
    const { basis, text } = answers;
    for (const [what, data] of Object.entries({ basis: { basis, text }, ai: { ai: true } }))
      expect((await page.request.put(`${SOURCES}/${id}/${what}`, { data })).status()).toBe(200);
    await page.goto("/r/main/e/element%3Aerp");
    await page
      .locator(`[data-knowledge-source="${id}"]`)
      .getByRole("button", { name: t("knowledge.files.bringIn"), exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    const file = { name: "handbuch.pdf", mimeType: "application/pdf" };
    await dialog
      .locator("input[type=file]")
      .setInputFiles({ ...file, buffer: Buffer.from("%PDF-1.7") });
    const theirs = { name: "anderes.pdf", bytes: 5, title: "anderes", pictures: true };
    const opened = await page.request.post(`${SOURCES}/${id}/files`, {
      data: {
        ...{ ...answers, ai: true, stay: [] },
        files: [{ ...theirs, version: null, edition: null }],
      },
    });
    expect(opened.status(), await opened.text()).toBe(201);
    await dialog
      .locator("label")
      .filter({ hasText: new RegExp(`^${t("knowledge.ai.no")}$`) })
      .click();
    await dialog.getByRole("button", { name: t("knowledge.files.send"), exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(t("knowledge.files.error.open"));
    await expect(dialog.getByRole("status")).toContainText(t("knowledge.since.noSaid"));
    const stored = await page.request.get(`${SOURCES}/${id}`);
    expect(KnowledgeSource.parse(await stored.json()).ai).toBe(false);
  } finally {
    await page.request.delete(`${SOURCES}/${id}`);
  }
});
