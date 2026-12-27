// One case from start to end on the demo company (#565), which later releases extend: Einkauf brings in a Word file for
// a step of Procure-to-Pay, an Expert merges the proposal, and a viewer finds the instruction, reads it and sees who
// took it over, on its page and beside the process. The department says that the text holds; then its step gets another
// system, the text says so by itself, and the department confirms it again (#571). In the scenario a step moves to a new
// ERP: the department revises and approves its instruction, a viewer reports a mistake, and it is corrected (#575).
//
// The Playwright project `demo-case` on a stack of its own (`pnpm e2e --demo -- --project demo-case`, CI job e2e): the
// case changes `main`, and the guides' screenshots of the other demo stack show `main` as it was loaded.
import type { Page, TestInfo } from "@playwright/test";
import { adminCredentials, BASE_URL } from "../support/env";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { screenPicture, wordFile } from "../support/word";
import { confirmMerge, workspace } from "../support/writes";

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
/** The document's page. */
let address = "";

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
  address = new URL(page.url()).pathname;
  await shot(page, info, "4-document");

  await page.goto("/r/main/process/p2p");
  await page.getByRole("button", { name: STEP }).first().click();
  const rail = page.getByRole("region", { name: t("explore.rail.title"), exact: true });
  await rail.getByRole("button", { expanded: false }).click();
  await rail.getByRole("tab", { name: t("documents.process.title") }).click();
  await reads(rail);
  await shot(page, info, "5-beside-the-process");
});

const KEYUSER = OIDC_USERS["keyuser-einkauf"].name;
/** A text of the page up to its date. */
const upToDate = (key: "documents.approval.approved" | "documents.standing.confirmed") =>
  (t(key, { person: KEYUSER, date: "|" }).split("|")[0] as string).trim();

test("the Key-User says that the text holds: it is approved", async ({ page }, info) => {
  await signIn(page, "keyuser-einkauf", address, COMPANY);
  await page.getByRole("button", { name: t("documents.standing.confirm"), exact: true }).click();
  await expect(page.locator("[data-approval]")).toContainText(
    upToDate("documents.approval.approved"),
  );
  await expect(page.locator("[data-document-standing]")).toHaveAttribute(
    "data-document-standing",
    "holds",
  );
  // The list of versions beside it names the same person.
  const versions = page.getByRole("region", { name: t("documents.versions.title"), exact: true });
  await expect(versions.getByRole("listitem").first()).toContainText(
    upToDate("documents.approval.approved"),
  );
  await shot(page, info, "6-approved");
});

test("the step gets another system: the text says so, and the department confirms it again", async ({
  page,
  browser,
}, info) => {
  await signIn(page, "expert", "/r/main/landscape", COMPANY);
  const { commit, files } = await workspace(page, "main");
  const path = "departments/einkauf/einkauf.c4v";
  const before = files.get(path) ?? "";
  const changed = before.replace(/(step versenden "[^"]*" \{\s+system )edi/, "$1erp.einkauf");
  expect(changed).not.toBe(before);
  const made = await page.request.post("/api/v1/proposals", {
    data: {
      title: "Bestellungen gehen direkt aus dem ERP hinaus",
      target: "main",
      baseCommit: commit,
      changes: { upsert: [{ path, content: changed }] },
      origin: "editor",
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { number, head } = await made.json();
  const merged = await page.request.post(`/api/v1/proposals/${number}/merge`, {
    data: { expectedHead: head, expectedTargetHead: commit },
  });
  expect(merged.status(), await merged.text()).toBe(200);

  // Everybody sees it: in „Anleitungen“, found by the state, and on the page with what changed and since when.
  await page.goto("/r/main/instructions");
  await page
    .getByLabel(t("documents.standing.filter.label"), { exact: true })
    .selectOption({ label: t("documents.standing.filter.changed") });
  await expect(page).toHaveURL(/state=changed/);
  const mark = t("documents.standing.step.approved");
  await expect(page.locator("[data-standing-mark]")).toHaveText([mark]);
  await shot(page, info, "7-instructions-changed");
  await page.getByRole("link", { name: NAME, exact: true }).click();
  const standing = page.locator("[data-document-standing]");
  await expect(standing.getByText(mark, { exact: true })).toBeVisible();
  const line = standing.getByRole("listitem");
  await expect(line).toHaveCount(1);
  await expect(line).toContainText(STEP);
  await expect(
    line.getByRole("link", { name: t("documents.standing.proposal", { number }), exact: true }),
  ).toBeVisible();
  // An Expert reads it, but the department has a Key-User who confirms.
  const click = { name: t("documents.standing.confirm"), exact: true };
  await expect(page.getByRole("button", click)).toHaveCount(0);

  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const theirs = await other.newPage();
  await signIn(theirs, "keyuser-einkauf", address, COMPANY);
  await expect(theirs.getByRole("button", click)).toBeVisible();
  await shot(theirs, info, "8-changed");
  await theirs.getByRole("button", click).click();
  await expect(theirs.locator("[data-confirmation]")).toContainText(
    upToDate("documents.standing.confirmed"),
  );
  await expect(theirs.getByRole("button", click)).toHaveCount(0);
  await shot(theirs, info, "9-confirmed");
  await other.close();
});

// The same department while a system changes (#575): in the demo's scenario the step „Bestellung anlegen“ runs in a new ERP.
const SCENARIO = `/r/${encodeURIComponent("scenario/soll-2027")}`;
const ORDER = "Bestellung anlegen";
const row = (page: Page, id: string) => page.locator(`tr[data-affected="document:einkauf.${id}"]`);
const openReports = (page: Page) => page.locator("[data-open-reports]");
const MISTAKE = "Im neuen ERP gibt es keinen Knopf „Sichern“. Er heißt „Speichern“.";

/** Writes `words` at the end of the short line `line` of the open text, then saves and approves it in one step. */
async function writeAndApprove(page: Page, line: string, words: string) {
  await page
    .getByRole("textbox", { name: t("documents.write.text") })
    .getByText(line)
    .click();
  await page.keyboard.press("End");
  await page.keyboard.type(words);
  await page
    .getByRole("button", { name: t("documents.write.saveButton"), exact: true })
    .first()
    .click();
  const saving = page.getByRole("dialog", { name: t("documents.write.save.title"), exact: true });
  await saving.getByRole("button", { name: t("edit.submit.approve"), exact: true }).click();
  await expect(saving.getByText(t("documents.write.save.approved"), { exact: true })).toBeVisible();
  await saving
    .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
    .click();
}

test("the scenario moves a step to a new ERP: the Key-User revises its instruction and approves it", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-einkauf", `${SCENARIO}/instructions/changes`, COMPANY);
  await expect(row(page, "bestellung_anlegen")).toHaveAttribute("data-state", "not-revised");
  await expect(row(page, "bestellung_testen")).toHaveAttribute("data-state", "not-revised");
  // The approval by signature stays as it is, and so does its instruction.
  await expect(row(page, "bestellung_freigeben")).toHaveCount(0);
  await shot(page, info, "10-affected");

  await row(page, "bestellung_anlegen").getByRole("link", { name: ORDER, exact: true }).click();
  const standing = page.locator("[data-document-standing]");
  await expect(standing.getByText(t("documents.standing.step.takenOver"))).toBeVisible();
  await expect(standing.getByRole("listitem")).toContainText("Neues ERP");
  await shot(page, info, "11-step-changed");

  await page.getByRole("link", { name: t("documents.write.edit"), exact: true }).click();
  await writeAndApprove(
    page,
    "Das ERP vergibt die Bestellnummer.",
    " Das neue ERP gibt die Bestellung sofort an das heutige weiter.",
  );
  await expect(page.getByText("sofort an das heutige weiter")).toBeVisible();
  await expect(page.locator("[data-approval]")).toContainText(
    upToDate("documents.approval.approved"),
  );
  await expect(standing).toHaveAttribute("data-document-standing", "holds");

  await page.goto(`${SCENARIO}/instructions/changes`);
  await expect(row(page, "bestellung_anlegen")).toHaveAttribute("data-state", "ready");
  await expect(row(page, "bestellung_testen")).toHaveAttribute("data-state", "not-revised");
  await shot(page, info, "12-ready");
});

test("a viewer reports a mistake in it, without a name", async ({ page }, info) => {
  await signIn(page, "viewer", `${SCENARIO}/instructions`, COMPANY);
  await page.getByRole("link", { name: ORDER, exact: true }).click();
  await page.getByRole("button", { name: t("readerReports.button"), exact: true }).click();
  const dialog = page.getByRole("dialog", { name: t("readerReports.title"), exact: true });
  await dialog.getByText(t("readerReports.kind.wrong"), { exact: true }).click();
  await dialog.getByLabel(t("readerReports.text"), { exact: true }).fill(MISTAKE);
  await shot(page, info, "13-report");
  await dialog.getByRole("button", { name: t("readerReports.send"), exact: true }).click();
  await expect(page.getByText(t("readerReports.sent.title"), { exact: true })).toBeVisible();
  await page.getByRole("button", { name: t("readerReports.sent.close"), exact: true }).click();
  await expect(openReports(page)).toHaveAttribute("data-open-reports", "1");
});

test("the Key-User corrects the text from the report, approves it and closes the report", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-einkauf", `${SCENARIO}/instructions`, COMPANY);
  await page.getByRole("link", { name: ORDER, exact: true }).click();
  const card = page.locator("[data-reader-report]");
  await expect(card).toContainText(MISTAKE);
  await expect(card).not.toContainText(OIDC_USERS.viewer.name);
  await expect(page.getByText("sofort an das heutige weiter")).toBeVisible();
  await shot(page, info, "14-report-card");
  await card.getByRole("link", { name: t("readerReports.action.correct"), exact: true }).click();
  await expect(page.getByText(MISTAKE)).toBeVisible();
  await writeAndApprove(
    page,
    "Das ERP vergibt die Bestellnummer.",
    " Der Knopf heißt dort Speichern.",
  );

  const closing = page.getByRole("dialog", { name: t("readerReports.close.title"), exact: true });
  await closing
    .getByRole("button", { name: t("readerReports.close.confirm"), exact: true })
    .click();
  await expect(page.getByText("Der Knopf heißt dort Speichern.")).toBeVisible();
  await expect(openReports(page)).toHaveCount(0);
  await shot(page, info, "15-corrected");
});
