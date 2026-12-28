// A wiki on the internet becomes a knowledge source (ADR-0053, #662): an Expert looks at the site, starts the reading, and uses what the knowledge container has
// read. The container is the real program; the wiki is invented and handed to it in code (apps/knowledge/test/e2e).
import { KnowledgeSource } from "@c4visual/api-contract";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });

const SYSTEM = `/r/main/e/${encodeURIComponent("element:erp")}`;
const SOURCES = "/api/v1/knowledge/sources";

test("an Expert has a wiki read and uses it", async ({ page }) => {
  const name = `Wiki ${runId()}`;
  await signIn(page, "expert", SYSTEM);
  const made = await page.request.post(SOURCES, {
    data: {
      ...{ ref: "main", element: "element:erp", name, kind: "wiki", publisher: "vendor" },
      ...{ version: null, language: "en", licence: null, rightsHolder: null, responsible: null },
      ended: false,
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = KnowledgeSource.parse(await made.json());
  try {
    const answers = { basis: { basis: "licence", text: "Invented licence" }, ai: { ai: false } };
    for (const [question, data] of Object.entries(answers))
      expect((await page.request.put(`${SOURCES}/${id}/${question}`, { data })).status()).toBe(200);
    await page.reload();

    await page
      .getByRole("button", { name: t("knowledge.site.readNamed", { name }), exact: true })
      .click();
    const dialog = page.getByRole("dialog");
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
      t("knowledge.state.report", { pages: "3", added: "3", changed: "0", gone: "0" }),
    );
    await expect(state).toContainText(t("knowledge.state.unread", { count: 1, number: "1" }));
    const use = t("knowledge.state.use");
    await state.getByRole("button", { name: use, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: use, exact: true }).click();
    await expect(state).toHaveCount(0);

    // From the source to a page below another one, which has its picture, and on by a link in its text.
    await page.getByRole("link", { name, exact: true }).click();
    const tree = page.getByRole("navigation", { name: t("knowledge.page.tree.label") });
    await tree
      .getByRole("button", { name: t("knowledge.page.tree.below", { title: "Muster-ERP help" }) })
      .click();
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
