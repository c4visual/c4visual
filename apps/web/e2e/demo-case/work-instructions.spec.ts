// One case from start to end on the demo company (#565), which later releases extend: Einkauf brings in a Word file for
// a step of Procure-to-Pay, an Expert merges the proposal, and a viewer finds the instruction, reads it and sees who
// took it over, on its page and beside the process.
//
// The Playwright project `demo-case` on a stack of its own (`pnpm e2e --demo -- --project demo-case`, CI job e2e): the
// case changes `main`, and the guides' screenshots of the other demo stack show `main` as it was loaded.
import type { Page, TestInfo } from "@playwright/test";
import { adminCredentials, BASE_URL } from "../support/env";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { screenPicture, wordFile } from "../support/word";
import { confirmMerge } from "../support/writes";

// Each test needs what the one before made; after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

const FILE = "Bestellung_an_den_Lieferanten_senden.docx";
const NAME = "Bestellung an den Lieferanten senden";
const PROCESS = "Procure-to-Pay";
const STEP = "Bestellung an Lieferanten senden";
const LINES = [
  "Im ERP die freigegebene Bestellung öffnen.",
  "Als Weg EDI wählen und die Bestellung senden.",
  "Nach zehn Minuten im Protokoll nachsehen, ob der Lieferant sie erhalten hat.",
];

/** The stack has local accounts too, so the sign-in page asks how to sign in. */
const COMPANY = t("shell.signIn.oidc.generic");

let proposal = "";

async function shot(page: Page, info: TestInfo, name: string) {
  await info.attach(name, {
    body: await page.screenshot({ fullPage: true, animations: "disabled" }),
    contentType: "image/png",
  });
}

test("the admin loads the demo company", async ({ playwright }) => {
  const admin = await playwright.request.newContext({ baseURL: BASE_URL });
  expect((await admin.post("/api/v1/auth/login", { data: adminCredentials() })).status()).toBe(200);
  const loaded = await admin.post("/api/v1/admin/demo");
  expect(loaded.status(), await loaded.text()).toBe(201);
  await admin.dispose();
});

test("a Key-User of Einkauf brings in a Word file for a step", async ({ page }, info) => {
  const window = page.viewportSize();
  const file = wordFile(FILE, NAME, LINES, await screenPicture(page, "4500012866"));
  if (window !== null) await page.setViewportSize(window);
  await signIn(page, "keyuser-einkauf", "/r/main/instructions", COMPANY);
  await page.getByRole("link", { name: t("wordImport.page.action"), exact: true }).click();

  // The template is there to download, from the install itself.
  const template = page.getByRole("link", { name: t("wordImport.page.template"), exact: true });
  const [download] = await Promise.all([page.waitForEvent("download"), template.click()]);
  expect(download.suggestedFilename()).toBe("vorlage-arbeitsanweisung.docx");

  await page.locator("[data-word-files]").setInputFiles([file]);
  const named = page.getByLabel(t("wordImport.page.name", { file: FILE }), { exact: true });
  await expect(named).toHaveValue(NAME);
  await page
    .getByLabel(t("wordImport.page.processOf", { file: FILE }), { exact: true })
    .selectOption({ label: PROCESS });
  await page
    .getByLabel(t("wordImport.page.stepOf", { file: FILE }), { exact: true })
    .selectOption({ label: STEP });
  await expect(
    page.getByRole("button", { name: t("wordImport.page.previewOf", { file: FILE }) }),
  ).toBeVisible();
  await shot(page, info, "1-import");
  await page
    .getByRole("button", { name: t("wordImport.page.save", { count: 1 }), exact: true })
    .click();
  await expect(
    page.getByText(t("wordImport.page.sent", { count: 1 }), { exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: t("wordImport.page.open"), exact: true }).click();
  await expect(page.locator("[data-proposal]")).toHaveCount(1);
  proposal = (await page.locator("[data-proposal]").getAttribute("data-proposal")) ?? "";
  expect(proposal).toMatch(/^\d+$/);
});

test("an Expert merges the proposal", async ({ page }, info) => {
  await signIn(page, "expert", `/r/main/review/proposals/${proposal}`, COMPANY);
  await expect(
    page.getByRole("button", { name: t("proposals.actions.merge.button"), exact: true }),
  ).toBeEnabled();
  await shot(page, info, "2-proposal");
  await confirmMerge(page);
  await expect(
    page.getByText(
      t("proposals.review.closed.merged", {
        name: OIDC_USERS.expert.name,
        target: "main",
      }).replace(/<\/?b>/g, ""),
    ),
  ).toBeVisible();
});

test("a viewer finds the instruction, on its page and beside the process", async ({
  page,
}, info) => {
  await signIn(page, "viewer", "/r/main/landscape", COMPANY);
  await page.getByRole("link", { name: t("nav.instructions"), exact: true }).click();
  // By words that stand only in its text (#566); they enter no address.
  const words = "zehn Minuten Protokoll nachsehen";
  await page.getByRole("searchbox").fill(words);
  const found = page.getByRole("region", { name: t("documents.search.titleAlone"), exact: true });
  await expect(found.getByRole("link", { name: NAME, exact: true })).toBeVisible();
  await expect(found.locator("mark", { hasText: "Protokoll" }).first()).toBeVisible();
  expect(decodeURIComponent(page.url())).not.toContain("Protokoll");
  await shot(page, info, "3-search");
  // The command palette finds it the same way.
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill(words);
  await expect(
    page.getByRole("group", { name: t("documents.search.palette") }).getByText(NAME),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("searchbox").fill("Lieferanten senden");
  await shot(page, info, "3-instructions");
  await page.getByRole("link", { name: NAME, exact: true }).click();

  /** The text, its picture and who took it over, wherever the text is shown. */
  const reads = async (root: Page | ReturnType<Page["getByRole"]>) => {
    for (const line of LINES) await expect(root.getByText(line)).toBeVisible();
    const picture = root.getByRole("img", { name: "Bildschirmmaske" });
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(640);
    // „Übernommen von …“, not „Freigegeben“: an Expert merged it, not the department.
    const [takenOver = ""] = t("documents.approval.takenOver", {
      person: OIDC_USERS.expert.name,
      date: "|",
    }).split("|");
    await expect(root.locator("[data-approval]")).toContainText(takenOver.trim());
  };
  await expect(page.getByRole("heading", { level: 1 })).toContainText(NAME);
  await reads(page);
  await shot(page, info, "4-document");

  await page.goto("/r/main/process/p2p");
  await page.getByRole("button", { name: STEP }).first().click();
  const rail = page.getByRole("region", { name: t("explore.rail.title"), exact: true });
  await rail.getByRole("button", { expanded: false }).click();
  await rail.getByRole("tab", { name: t("documents.process.title") }).click();
  await reads(rail);
  await shot(page, info, "5-beside-the-process");
});
