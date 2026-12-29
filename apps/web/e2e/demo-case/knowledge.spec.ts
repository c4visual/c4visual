// The case knowledge about systems is made for (#668): at the step „Bestellung anlegen“ an order cannot be saved. From the step somebody
// goes to the knowledge about its system and searches with the message and their own German words. The company's document stands first, below it the
// vendor's English page, marked as not approved; in Expert mode the table behind it as well.
//
// This stack has no knowledge container, and nothing of this needs one: what was brought in stays readable and is found by words.
import type { Page, TestInfo } from "@playwright/test";
import { demoAdmin } from "../support/demo-case";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

const STEP = "Bestellung anlegen";
/** The module of the ERP the step runs in. */
const MODULE = "Einkauf & Materialwirtschaft";
const WORDS = "EK-2140 Lieferant nicht freigegeben";
const DOCUMENT = "ERP: bekannte Fehlermeldungen";
const PAGE = "EK-2140: Supplier is not released for the receiving plant";
const TABLE = "ERPDB.dbo.LIEFERANT_FREIGABE";
const COLUMN = "FREIGABE_STATUS";

/** The groups of the results, in the order they stand in, without the names of other systems below them. */
const headings = (page: Page) =>
  page.locator("[data-knowledge-results]").getByRole("region").getByRole("heading", { level: 3 });

async function shot(page: Page, info: TestInfo, name: string) {
  await info.attach(name, {
    body: await page.screenshot({ fullPage: true, animations: "disabled" }),
    contentType: "image/png",
  });
}

test("from a step that fails to the company's own answer, the vendor's page and the table", async ({
  page,
  playwright,
}, info) => {
  const admin = await demoAdmin(playwright);
  await admin.dispose();
  await signIn(page, "keyuser-einkauf", "/r/main/process/p2p", t("shell.signIn.oidc.generic"));

  await page.getByRole("button", { name: STEP }).first().click();
  const rail = page.getByRole("region", { name: t("explore.rail.title"), exact: true });
  await rail.getByRole("button", { expanded: false }).click();
  await rail.getByRole("tab", { name: t("documents.process.title") }).click();
  await rail
    .getByRole("link", { name: t("knowledge.step.link", { name: MODULE }), exact: true })
    .click();
  const knowledge = page.locator("[data-knowledge-section]");
  await expect(knowledge).toBeInViewport();
  await knowledge.getByRole("searchbox").fill(WORDS);

  // Two groups, the company's own first; a list of tables is for Experts.
  await expect(headings(page)).toHaveText([t("knowledge.search.documents"), t("knowledge.title")]);
  const group = (name: string) => knowledge.getByRole("region", { name, exact: true });
  const documents = group(t("knowledge.search.documents")).getByRole("listitem");
  await expect(documents.first()).toContainText(DOCUMENT);
  await expect(documents.first()).toContainText("EK-2140");
  await expect(documents.first()).not.toContainText(t("knowledge.notApproved"));
  const vendor = group(t("knowledge.title")).getByRole("listitem");
  await expect(vendor.first()).toContainText(PAGE);
  await expect(vendor.first()).toContainText(t("knowledge.notApproved"));
  await shot(page, info, "1-search");

  // The vendor's page says itself that nobody approved it; „Zurück“ finds the search again.
  await vendor.first().getByRole("link", { name: PAGE, exact: true }).click();
  await expect(page.getByRole("heading", { name: PAGE }).first()).toBeVisible();
  await expect(page.getByText(t("knowledge.page.notApproved"), { exact: false })).toBeVisible();
  await expect(page.getByText(COLUMN).first()).toBeVisible();
  await shot(page, info, "2-vendor-page");
  await page.goBack();
  await expect(knowledge.getByRole("searchbox")).toHaveValue(WORDS);

  // It names a field of the database. In Expert mode the list of the ERP's tables says what that holds.
  await page.getByRole("button", { name: t("audience.expert.label"), exact: true }).click();
  await knowledge.getByRole("searchbox").fill(COLUMN);
  const tables = group(t("knowledge.tables.title")).getByRole("listitem");
  await tables.first().getByRole("link", { name: TABLE, exact: true }).click();
  await expect(page.getByRole("row", { name: COLUMN })).toContainText("90 gesperrt");
  await shot(page, info, "3-table");

  // The company's own answer, at the passage.
  await page.goBack();
  await knowledge.getByRole("searchbox").fill(WORDS);
  await documents.first().getByRole("link", { name: DOCUMENT, exact: true }).click();
  await expect(
    page.getByText("Die Einkaufsleitung gibt den Lieferanten für das Werk frei"),
  ).toBeVisible();
  await shot(page, info, "4-document");
});
