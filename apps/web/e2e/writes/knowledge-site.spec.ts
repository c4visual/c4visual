// A wiki on the internet becomes a knowledge source (ADR-0053, #662): an Expert looks at the site, starts the reading, and uses what the knowledge container has
// read. The container is the real program; the wiki is invented and handed to it in code (apps/knowledge/test/e2e).
import { KnowledgeSource } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

const SYSTEM = `/r/main/e/${encodeURIComponent("element:erp")}`;
const SOURCES = "/api/v1/knowledge/sources";

/** A source on the page of the ERP, with both questions answered, as an Expert sees it. */
async function newSource(page: Page, about: { kind: string; language: string | null }) {
  const name = `${about.kind} ${runId()}`;
  await signIn(page, "expert", SYSTEM);
  const made = await page.request.post(SOURCES, {
    data: {
      ...{ ref: "main", element: "element:erp", name, publisher: "vendor", ...about },
      ...{ version: null, licence: null, rightsHolder: null, responsible: null, ended: false },
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = KnowledgeSource.parse(await made.json());
  const answers = { basis: { basis: "licence", text: "Invented licence" }, ai: { ai: false } };
  for (const [question, data] of Object.entries(answers))
    expect((await page.request.put(`${SOURCES}/${id}/${question}`, { data })).status()).toBe(200);
  await page.reload();
  return { id, name, dialog: page.getByRole("dialog") };
}

async function wikiSource(page: Page, language: string) {
  const source = await newSource(page, { kind: "wiki", language });
  const { name } = source;
  await page
    .getByRole("button", { name: t("knowledge.site.readNamed", { name }), exact: true })
    .click();
  return source;
}

/** From the step „Bestellung anlegen“, which runs in a module of the ERP, to everything there is about it. */
async function fromStep(page: Page) {
  await page.goto("/r/main/process/p2p?step=bestellen&rail=instructions");
  await page.locator("[data-step-knowledge]").getByRole("link").click();
  await expect(
    page.getByRole("heading", { level: 2, name: t("knowledge.section.title") }),
  ).toBeInViewport();
}

/** Reads what is in use again. Nothing speaks against the new state, so it takes the place of the old one by itself. */
async function update(page: Page, id: string, name: string) {
  const live = async () =>
    KnowledgeSource.parse(await (await page.request.get(`${SOURCES}/${id}`)).json()).details?.live;
  const before = await live();
  await page
    .getByRole("button", { name: t("knowledge.updates.nowNamed", { name }), exact: true })
    .click();
  await expect.poll(async () => (await live())?.state).not.toBe(before?.state);
  expect((await live())?.pages).toBe(before?.pages);
}

/** Uses the state that has been read. */
async function use(page: Page) {
  const state = page.locator('[data-knowledge-state="complete"]');
  const button = t("knowledge.state.use");
  await state.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
  await expect(state).toHaveCount(0);
}

test("an Expert has a wiki read and uses it", async ({ page }) => {
  const { id, name, dialog } = await wikiSource(page, "en");
  try {
    const address = dialog.getByLabel(t("knowledge.site.address"), { exact: true });

    // What the site forbids is not read, and there is no way around it.
    await address.fill("https://wiki.example.com/help/internal/notes");
    await dialog.getByRole("button", { name: t("knowledge.site.look"), exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(t("knowledge.site.closed.robots"));
    await expect(dialog.getByRole("button", { name: t("knowledge.site.start") })).toHaveCount(0);

    await address.fill("https://wiki.example.com/help/");
    await dialog.getByLabel(t("knowledge.site.pictures"), { exact: true }).check();
    await dialog.getByRole("button", { name: t("knowledge.site.look"), exact: true }).click();
    await expect(dialog).toContainText(t("knowledge.site.found", { title: "Muster-ERP help" }));
    await expect(dialog).toContainText("https://licence.example.com/open");
    await dialog.getByRole("button", { name: t("knowledge.site.start"), exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // Three pages; the fourth is forbidden and named as not read.
    const state = page.locator('[data-knowledge-state="complete"]');
    await expect(state).toContainText(
      t("knowledge.state.report", { count: 3, pages: "3", added: "3", changed: "0", gone: "0" }),
    );
    await expect(state).toContainText(t("knowledge.state.unread", { count: 1, number: "1" }));
    await use(page);
    await update(page, id, name);

    // The search of the system finds the page by a code in it, and opens it.
    await page
      .getByRole("searchbox", { name: t("knowledge.search.label", { name: "ERP" }) })
      .fill("ORD-REL");
    const hit = page.locator("[data-knowledge-results] li").filter({ hasText: name });
    await expect(hit).toContainText(t("knowledge.notApproved"));
    await hit.getByRole("link", { name: "Releasing an order", exact: true }).click();
    await expect(page.getByRole("article")).toContainText("ORD-REL");
    expect(page.url()).not.toContain("ORD-REL");

    // From a step to a page below another one, which has its picture, and on by a link in its text.
    await fromStep(page);
    await page.getByRole("link", { name, exact: true }).click();
    const tree = page.getByRole("navigation", { name: t("knowledge.page.tree.label") });
    // One page stands at the top, so the table of contents is unfolded already.
    await expect(
      tree.getByRole("button", {
        name: t("knowledge.page.tree.below", { title: "Muster-ERP help" }),
      }),
    ).toHaveAttribute("aria-expanded", "true");
    await tree.getByRole("link", { name: "Orders", exact: true }).click();
    const article = page.getByRole("article");
    await expect(article).toContainText("An order starts as a draft.");
    const picture = article.getByRole("img", { name: "The order form" });
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await article.getByRole("link", { name: "Releasing an order" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Releasing an order");
    await expect(article).toContainText("ORD-REL");
    await expect(article).not.toContainText("never run");
  } finally {
    expect((await page.request.delete(`${SOURCES}/${id}`)).status()).toBe(204);
  }
});

test("a MediaWiki over its interface: chosen, read and used", async ({ page }) => {
  const { id, name, dialog } = await wikiSource(page, "de");
  try {
    await dialog
      .getByLabel(t("knowledge.site.address"), { exact: true })
      .fill("https://hilfe.example.com/wiki/Hauptseite");
    await dialog.getByLabel(t("knowledge.site.pictures"), { exact: true }).check();
    await dialog.getByRole("button", { name: t("knowledge.site.look"), exact: true }).click();
    await expect(dialog).toContainText(t("knowledge.site.wayInterface"));
    await expect(dialog).toContainText(t("knowledge.site.articles", { count: 2, number: "2" }));
    await expect(dialog.getByRole("checkbox", { name: /^Englisch/ })).not.toBeChecked();
    const covers = t("knowledge.site.coversPictures", { licence: "CC BY-SA 4.0" });
    await expect(dialog.getByRole("checkbox", { name: covers })).not.toBeChecked();
    await dialog.getByRole("button", { name: t("knowledge.site.start"), exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-knowledge-state="complete"]')).toContainText(
      t("knowledge.state.report", { count: 2, pages: "2", added: "2", changed: "0", gone: "0" }),
    );
    await use(page);
    await update(page, id, name);

    await page.getByRole("link", { name, exact: true }).click();
    const tree = page.getByRole("navigation", { name: t("knowledge.page.tree.label") });
    await tree.getByRole("link", { name: "Hauptseite", exact: true }).click();
    // A redirect leads to the article itself, inside the app.
    await page.getByRole("article").getByRole("link", { name: "Auftrag", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Bestellung");
    const article = page.getByRole("article");
    await expect(article).toContainText("BST-FREI");
    // The picture with its licence below it, which leads to its page; the one that is not free is missing.
    await expect(article.getByRole("img")).toHaveCount(1);
    await expect(article.getByRole("link", { name: /^CC BY 4\.0/ })).toHaveAttribute(
      "href",
      "https://hilfe.example.com/wiki/Datei:Maske_1.png",
    );
    const lost = t("knowledge.page.lost.picture-not-free", { count: 1, number: "1" });
    await expect(page.getByRole("main")).toContainText(lost);
  } finally {
    expect((await page.request.delete(`${SOURCES}/${id}`)).status()).toBe(204);
  }
});

test("from a step to a column of the database, by the list an Expert has brought in", async ({
  page,
}) => {
  const { id, name, dialog } = await newSource(page, { kind: "dictionary", language: null });
  try {
    const source = page.locator(`[data-knowledge-source="${id}"]`);
    await source
      .getByRole("button", { name: t("knowledge.dictionary.bringIn"), exact: true })
      .click();
    await dialog.getByLabel(t("knowledge.dictionary.choose"), { exact: true }).setInputFiles({
      name: "columns.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Schema;Tabelle;Spalte;Datentyp;Beschreibung\ndbo;PO_HEADER;PO_NO;varchar(20);Number of the purchase order\ndbo;PO_HEADER;SUPPLIER;varchar(10);\ndbo;ITEM;ITEM_NO;varchar(18);\n",
      ),
    });
    await dialog.getByRole("button", { name: t("knowledge.dictionary.send"), exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await use(page);

    await fromStep(page);
    await page.getByRole("link", { name, exact: true }).click();
    await page.getByRole("searchbox").fill("purchase order");
    await page.getByRole("link", { name: "dbo.PO_HEADER", exact: true }).click();
    const table = page.getByRole("region", { name: "dbo.PO_HEADER", exact: true });
    await expect(table.getByRole("row", { name: /PO_NO/ })).toContainText(
      "Number of the purchase order",
    );
  } finally {
    expect((await page.request.delete(`${SOURCES}/${id}`)).status()).toBe(204);
  }
});
