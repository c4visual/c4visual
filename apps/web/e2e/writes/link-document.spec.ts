// „Vorhandenes Dokument verknüpfen“ and the question about a document that loses its place (#562) in the running app:
// a Key-User answers the warning in Mein Bereich with a proposal, the merge takes the warning away, and deleting the
// process asks what happens to the document. All of it in a scenario of its own, so `main` stays as it is.
import { ProposalSummary } from "@c4visual/api-contract";
import type { APIRequestContext, Page } from "@playwright/test";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const REF = encodeURIComponent(`scenario/${slug}`);
const NAME = `Auftrag erfassen ${id}`;
const ADDRESS = "https://dms.example.com/anleitungen/7";
const action = t("documents.link.action");

const finding = (page: Page) => page.locator('[data-code="C4V-DOC-006"]');
async function openProposal(request: APIRequestContext): Promise<ProposalSummary> {
  const response = await request.get("/api/v1/proposals?status=open");
  const { proposals } = (await response.json()) as { proposals: unknown[] };
  const found = proposals
    .map((entry) => ProposalSummary.parse(entry))
    .find(({ target }) => target === `scenario/${slug}`);
  if (found === undefined) throw new Error("no proposal for the scenario");
  return found;
}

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

test.describe("as a Key-User", () => {
  test("the warning in Mein Bereich becomes a proposal with the process filled in", async ({
    page,
  }, info) => {
    await signIn(page, "keyuser-vertrieb", `/r/${REF}/my-area`);
    await finding(page).getByRole("button", { name: action, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: action, exact: true });
    await dialog.getByLabel(t("documents.link.name"), { exact: true }).fill(NAME);
    await dialog.getByLabel(t("documents.link.url"), { exact: true }).fill(ADDRESS);
    // The drawing's tasks are steps, in the order of the flow.
    await dialog
      .getByLabel(t("documents.link.step"), { exact: true })
      .selectOption({ label: "Auftrag erfassen" });
    const send = dialog.getByRole("button", { name: t("edit.submit.propose"), exact: true });
    await expect(send).toBeEnabled();
    await info.attach("link-document", { body: await page.screenshot(), contentType: "image/png" });
    await send.click();
    // The button changes its text while the server works: only this says that it is done.
    await expect(dialog.getByText(t("edit.sent.proposal"), { exact: true })).toBeVisible();
  });
});

test("the merge puts the document at the process and takes the warning away", async ({
  page,
  playwright,
}) => {
  await asAdmin(playwright, async (request) => {
    const proposal = await openProposal(request);
    const refs = (await (await request.get("/api/v1/refs")).json()) as {
      refs: { name: string; commit: string }[];
    };
    const target = refs.refs.find(({ name }) => name === `scenario/${slug}`)?.commit;
    const merged = await request.post(`/api/v1/proposals/${proposal.number}/merge`, {
      data: { expectedHead: proposal.head, expectedTargetHead: target },
    });
    expect(merged.status(), await merged.text()).toBe(200);
  });
  await signIn(page, "expert", `/r/${REF}/my-area?department=org%3Avertrieb`);
  await expect(page.getByRole("link", { name: NAME, exact: true })).toBeVisible();
  await expect(finding(page)).toHaveCount(0);
});

test.describe("as an Expert", () => {
  test("deleting the process asks what happens to its document", async ({ page }, info) => {
    await signIn(page, "expert", `/r/${REF}/process/o2c`);
    await page.getByRole("button", { name: t("explore.removeProcess.menu"), exact: true }).click();
    await page
      .getByRole("menuitem", { name: t("explore.removeProcess.title"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: t("explore.removeProcess.title"),
      exact: true,
    });
    const question = dialog.getByRole("group", { name: NAME });
    const save = dialog.getByRole("button", { name: t("edit.submit.commit"), exact: true });
    for (const answer of await question.getByRole("radio").all())
      await expect(answer).not.toBeChecked();
    await expect(save).toBeDisabled();
    await info.attach("last-document", { body: await page.screenshot(), contentType: "image/png" });
    await question.getByRole("radio", { name: t("documents.last.keep") }).check();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog.getByText(t("edit.sent.committed"), { exact: true })).toBeVisible();
    await page.goto(`/r/${REF}/instructions`);
    await expect(
      page.getByRole("region", { name: t("documents.list.noProcess") }).getByText(NAME),
    ).toBeVisible();
  });
});
