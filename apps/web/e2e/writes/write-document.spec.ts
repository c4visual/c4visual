// Writing a document (#568) in the running app and under its Content-Security-Policy: a Key-User writes one for a step,
// typing, with a list and a pasted picture, and proposes it; after the merge an Expert reads it, corrects and renames it.
// What was not saved is back in a new tab. All of it in a scenario of the run's own, so `main` stays as it is.
import { ProposalSummary } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { draftKept } from "../support/drafts";
import { signIn } from "../support/oidc";
import { expect, guardPage, test } from "../support/test";
import { t } from "../support/texts";
import { screenPicture } from "../support/word";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const REF = encodeURIComponent(`scenario/${slug}`);
const NAME = `Auftrag prüfen ${id}`;
const RENAMED = `Auftrag prüfen und ablegen ${id}`;
const PICTURE = "Maske mit dem ausgefüllten Auftrag";

const editor = (page: Page) => page.getByRole("textbox", { name: t("documents.write.text") });
const save = (page: Page) =>
  page.getByRole("button", { name: t("documents.write.saveButton"), exact: true }).first();
const saving = (page: Page) =>
  page.getByRole("dialog", { name: t("documents.write.save.title"), exact: true });

/** The app's address of the document, once the first test has made it. */
let address = "";

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const made = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
  });
});
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, (admin) =>
    admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} }),
  );
});

test("a Key-User writes an instruction with a pasted picture and proposes it", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-vertrieb", `/r/${REF}/my-area`);
  // From the warning that the process has none, with the process filled in.
  await page
    .locator('[data-code="C4V-DOC-006"]')
    .getByRole("link", { name: t("documents.write.action"), exact: true })
    .click();
  await page.getByLabel(t("documents.write.details.name"), { exact: true }).fill(NAME);
  await page
    .getByLabel(t("documents.write.details.stepNumber", { number: 1 }), { exact: true })
    .selectOption({ label: "Auftrag erfassen" });
  await page
    .getByRole("button", { name: t("documents.write.template.names.instruction"), exact: true })
    .click();
  // The cursor stands under the first heading.
  await page.keyboard.type("Der Auftrag stimmt mit dem Angebot überein.");
  await editor(page)
    .getByRole("heading", { name: t("documents.write.template.steps"), exact: true })
    .click();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("1. Auftrag öffnen");
  // The browser's own paste event, with a picture as a screenshot tool leaves it.
  const canvas = await page.context().newPage();
  const picture = (await screenPicture(canvas, id)).toString("base64");
  await canvas.close();
  await editor(page).evaluate((element, data) => {
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([bytes], "image.png", { type: "image/png" }));
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
    );
  }, picture);
  const dialog = page.getByRole("dialog", {
    name: t("documents.write.picture.title"),
    exact: true,
  });
  await expect(dialog.getByText(t("documents.write.picture.privacy"))).toBeVisible();
  await dialog.getByLabel(t("documents.write.picture.description")).fill(PICTURE);
  await dialog
    .getByRole("button", { name: t("documents.write.picture.insert"), exact: true })
    .click();
  await expect(editor(page).getByRole("img", { name: PICTURE })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Menge und Preis vergleichen");
  await expect(editor(page).getByRole("listitem")).toHaveCount(2);
  await info.attach("write-document", { body: await page.screenshot(), contentType: "image/png" });

  await save(page).click();
  await expect(saving(page).getByText(t("documents.write.save.privacy"))).toBeVisible();
  const send = saving(page).getByRole("button", {
    name: t("edit.submit.proposeAsExpert"),
    exact: true,
  });
  await expect(send).toBeEnabled();
  await send.click();
  await expect(saving(page).getByText(t("edit.sent.proposal"), { exact: true })).toBeVisible();
});

test("after the merge an Expert finds it, and what they did not save is back in a new tab", async ({
  page,
  playwright,
}) => {
  await asAdmin(playwright, async (request) => {
    const list = await request.get(
      `/api/v1/proposals?status=open&target=${encodeURIComponent(`scenario/${slug}`)}`,
    );
    const { proposals } = (await list.json()) as { proposals: unknown[] };
    const proposal = ProposalSummary.parse(proposals[0]);
    const refs = (await (await request.get("/api/v1/refs")).json()) as {
      refs: { name: string; commit: string }[];
    };
    const target = refs.refs.find(({ name }) => name === `scenario/${slug}`)?.commit;
    const merged = await request.post(`/api/v1/proposals/${proposal.number}/merge`, {
      data: { expectedHead: proposal.head, expectedTargetHead: target },
    });
    expect(merged.status(), await merged.text()).toBe(200);
  });
  await signIn(page, "expert", `/r/${REF}/instructions`);
  await page.getByRole("link", { name: NAME, exact: true }).click();
  await expect(page.getByRole("img", { name: PICTURE })).toBeVisible();
  await page.getByRole("link", { name: t("documents.write.edit"), exact: true }).click();
  await editor(page).getByText("Menge und Preis vergleichen").click();
  address = page.url();
  await page.keyboard.press("End");
  await page.keyboard.type(", dann ablegen");
  await expect(save(page)).toBeEnabled();
  await draftKept(page, "dann ablegen");
  const again = await page.context().newPage();
  const check = await guardPage(again);
  await page.close();
  await again.goto(address);
  await expect(editor(again).getByText("vergleichen, dann ablegen")).toBeVisible();
  await expect(again.getByText(t("editor.drafts.restored.label"))).toBeVisible();

  // The text and a new name are one commit.
  await again
    .getByRole("button", { name: t("documents.write.details.change"), exact: true })
    .click();
  await again.getByLabel(t("documents.write.details.name"), { exact: true }).fill(RENAMED);
  await save(again).click();
  const commit = saving(again).getByRole("button", { name: t("edit.submit.commit"), exact: true });
  await expect(commit).toBeEnabled();
  await commit.click();
  await expect(saving(again).getByText(t("edit.sent.committed"), { exact: true })).toBeVisible();
  await saving(again)
    .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
    .click();
  await expect(again.getByRole("heading", { level: 1, name: RENAMED })).toBeVisible();
  await expect(again.getByText("vergleichen, dann ablegen")).toBeVisible();
  check();
});
