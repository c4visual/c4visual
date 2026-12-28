// The purchasing case with drafts by the AI (#581), on the demo company with the stand-in AI: in the scenario the step „Bestellung
// anlegen“ runs in a new ERP, and nobody has revised its instruction and its test case. A Key-User of Einkauf gets a revision of
// each from „Betroffene Dokumente“, corrects and approves them, and has a further test case drafted for an exception. Then all
// three are ready, and so are the test cases of the process.
//
// In a scenario of its own, made from the demo's: `scenario/soll-2027` stays as it was loaded, for work-instructions.spec.ts
// after it and for everybody who tries the revision.
import { AiSettingsResponse } from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page, TestInfo } from "@playwright/test";
import { mockState, programSteps } from "../interview/scenario";
import {
  EXCEPTION,
  furtherTestCases,
  HANDED_ON,
  INSTRUCTION_POINTS,
  revisedInstruction,
  revisedTest,
  TEST_POINT,
} from "../support/ai-drafts";
import { demoAdmin, saveAndApprove } from "../support/demo-case";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";

test.describe.configure({ mode: "serial" });

const SLUG = "soll-2027-mit-ki";
const SCENARIO = `/r/${encodeURIComponent(`scenario/${SLUG}`)}`;
const AFFECTED = `${SCENARIO}/instructions/changes`;
const ORDER = "Bestellung anlegen";
const ORDER_TEST = "Testfall: Bestellung anlegen";
const COMPANY = t("shell.signIn.oidc.generic");

let admin: APIRequestContext;
let before: AiSettingsResponse["settings"] | undefined;

test.beforeAll(async ({ playwright }) => {
  admin = await demoAdmin(playwright);
  const made = await admin.post("/api/v1/scenarios", {
    data: { name: SLUG, from: "scenario/soll-2027" },
  });
  expect(made.status(), await made.text()).toBe(201);
  const read = await admin.get("/api/v1/admin/ai");
  expect(read.status(), await read.text()).toBe(200);
  before = AiSettingsResponse.parse(await read.json()).settings;
  // The demo company comes with the AI switched off.
  expect(before).toMatchObject({ enabled: false, documentDraftsEnabled: false });
  const data = { ...before, enabled: true, documentDraftsEnabled: true };
  expect((await admin.put("/api/v1/admin/ai", { data })).status()).toBe(200);
});
test.afterAll(async () => {
  if (before !== undefined) await admin.put("/api/v1/admin/ai", { data: before });
  await admin.post(`/api/v1/scenarios/${SLUG}/archive`, { data: {} });
  await admin.dispose();
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: Page, name: string) =>
  page.locator("tr[data-affected]").filter({ has: page.getByRole("link", { name, exact: true }) });
const written = (page: Page) => page.getByRole("textbox", { name: t("documents.write.text") });

async function shot(page: Page, info: TestInfo, name: string) {
  await info.attach(name, {
    body: await page.screenshot({ fullPage: true, animations: "disabled" }),
    contentType: "image/png",
  });
}

/** Writes `settled` in place of the paragraph with the open point `open`; „Offen:“ stands in bold there. */
async function settle(page: Page, text: Locator, open: string, settled: string) {
  await text.getByText(open).click({ clickCount: 3 });
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type(settled);
  await expect(text.getByText(settled)).toBeVisible();
  await expect(text.getByText(open)).toHaveCount(0);
}

/** From the list to the document, and from there to a revision by the AI. It opens with what the AI changed. */
async function revise(page: Page, name: string, answer: { readonly text: string }) {
  await expect(row(page, name)).toHaveAttribute("data-state", "not-revised");
  await row(page, name).getByRole("link", { name, exact: true }).click();
  await page.getByRole("link", { name: t("documents.aiDraft.revise"), exact: true }).click();
  await programSteps(admin, [answer]);
  const start = button(page, t("documents.aiDraft.start"));
  await expect(start).toBeDisabled();
  await page.getByRole("checkbox", { name: t("documents.aiDraft.notice.confirmText") }).check();
  await start.click();
  await expect(page.locator("[data-ai-draft]")).toBeVisible();
}
/** From the changes to the text, to correct it. */
const toText = (page: Page) =>
  page
    .getByRole("group", { name: t("documents.write.view"), exact: true })
    .getByRole("button", { name: t("documents.write.visual"), exact: true })
    .click();
const openPoints = (page: Page, count: number) =>
  expect(page.locator(`[data-ai-draft] [data-open-points="${count}"]`)).toBeVisible();

test("a Key-User has the instruction revised for the new ERP, corrects and approves it", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-einkauf", AFFECTED, COMPANY);
  await revise(page, ORDER, revisedInstruction);
  // The AI was told what the model says about the step now.
  const { requests } = await mockState(admin);
  expect(JSON.stringify(requests.at(-1)?.body.messages)).toContain("Neues ERP");

  await expect(page.locator("[data-text-difference]")).toContainText("neuen ERP");
  await openPoints(page, 2);
  await shot(page, info, "1-revision");
  await toText(page);
  const text = written(page);
  await expect(text.getByText(HANDED_ON)).toBeVisible();
  for (const { open, settled } of INSTRUCTION_POINTS) await settle(page, text, open, settled);
  await openPoints(page, 0);
  await shot(page, info, "2-corrected");
  await saveAndApprove(page);
  await expect(page.getByText(INSTRUCTION_POINTS[0].settled)).toBeVisible();

  await page.goto(AFFECTED);
  await expect(row(page, ORDER)).toHaveAttribute("data-state", "ready");
});

test("the same for the test case at this step", async ({ page }, info) => {
  await signIn(page, "keyuser-einkauf", AFFECTED, COMPANY);
  await revise(page, ORDER_TEST, revisedTest);
  await openPoints(page, 1);
  await toText(page);
  await settle(page, written(page), TEST_POINT.open, TEST_POINT.settled);
  await openPoints(page, 0);
  await shot(page, info, "3-test-case");
  await saveAndApprove(page);

  await page.goto(AFFECTED);
  await expect(row(page, ORDER_TEST)).toHaveAttribute("data-state", "ready");
});

test("a further test case for an exception: then everything at this step is ready", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-einkauf", AFFECTED, COMPANY);
  const process = page.locator('tr[data-affected-process="process:p2p"]');
  await process.getByRole("link", { name: new RegExp(`^${t("testCases.page.action")}`) }).click();
  await programSteps(admin, [furtherTestCases]);
  await page.getByRole("checkbox", { name: t("testCases.notice.confirm") }).check();
  await button(page, t("testCases.run.start")).click();
  // Its first result comes from the instruction approved before, the second one is open.
  await expect(page.locator("[data-proposed-case]")).toHaveCount(1);
  await expect(page.locator("[data-proposed-case]")).toContainText(ORDER);
  await page.getByRole("checkbox", { name: EXCEPTION.name }).check();
  await shot(page, info, "4-proposed");
  await button(page, t("testCases.pick.edit", { count: 1 })).click();
  await settle(page, written(page), EXCEPTION.question, EXCEPTION.settled);
  await shot(page, info, "5-corrected");
  await button(page, t("testCases.write.save")).click();
  const dialog = page.getByRole("dialog", { name: t("documents.write.save.title"), exact: true });
  await dialog.getByRole("button", { name: t("edit.submit.approve"), exact: true }).click();
  await expect(dialog.getByText(t("documents.write.save.approved"), { exact: true })).toBeVisible();
  await dialog
    .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
    .click();

  await page.goto(AFFECTED);
  for (const name of [ORDER, ORDER_TEST, EXCEPTION.name])
    await expect(row(page, name)).toHaveAttribute("data-state", "ready");
  await expect(process).toContainText(t("documents.affected.processes.testsReady", { count: 2 }));
  await shot(page, info, "6-ready");
});
