// Drafted test cases (#578) from the browser to the approved documents, with the stand-in provider's scripted answers behind the real
// SDK: a Key-User sees what is open, has test cases proposed, picks two, corrects one and saves both in one step. All of it in a
// scenario of the run's own, so `main` stays as it is; the admin restores the AI settings.
import { AiSettingsResponse, TestCaseDraftBasis } from "@c4visual/api-contract";
import type { APIRequestContext, Page } from "@playwright/test";
import { draftKept } from "../support/drafts";
import { ADMIN_STATE, BASE_URL } from "../support/env";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";
import { mockState, programSteps } from "./scenario";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const REF = encodeURIComponent(`scenario/${slug}`);
const PROCESS = `/r/${REF}/process/o2c`;
const NORMAL = `Auftrag ohne Rückfrage ${id}`;
const CORRECTED = `Auftrag im Normalfall ${id}`;
const EXCEPTION = `Kunde ist gesperrt ${id}`;
const LEFT_OUT = `Bleibt weg ${id}`;
const QUESTION = "Welche Meldung erscheint?";

let admin: APIRequestContext;
let before: AiSettingsResponse["settings"];

test.beforeAll(async ({ playwright }) => {
  admin = await playwright.request.newContext({ baseURL: BASE_URL, storageState: ADMIN_STATE });
  const read = await admin.get("/api/v1/admin/ai");
  expect(read.status(), await read.text()).toBe(200);
  before = AiSettingsResponse.parse(await read.json()).settings;
  const data = { ...before, enabled: true, documentDraftsEnabled: true };
  expect((await admin.put("/api/v1/admin/ai", { data })).status()).toBe(200);
  await asAdmin(playwright, async (request) => {
    const made = await request.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
    const { commit } = (await made.json()) as { commit: string };
    // An instruction to take expected results from: the example has none for this process.
    const saved = await request.post(`/api/v1/refs/${REF}/commits`, {
      data: {
        expectedParent: commit,
        message: "Anleitung für die Testfälle",
        origin: "editor",
        changes: {
          upsert: [
            {
              path: "departments/vertrieb/angebot-anleitung.c4v",
              content: `department vertrieb {\n  document ${id} "Angebot im ERP erstellen" {\n    kind work_instruction\n    file "angebot-${slug}.md"\n    describes o2c step "Task_Angebot"\n  }\n}\n`,
            },
            {
              path: `departments/vertrieb/angebot-${slug}.md`,
              content: "Nach dem Speichern erscheint die Auftragsnummer.\n",
            },
          ],
          delete: [],
        },
      },
    });
    expect(saved.status(), await saved.text()).toBe(201);
  });
});
test.afterAll(async () => {
  await admin.put("/api/v1/admin/ai", { data: before });
  await admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} });
  await admin.dispose();
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** „Anleitungen“ beside the diagram: alone in a scenario, folded at first and then as the person left it. */
async function openInstructions(page: Page) {
  const fold = page.getByRole("button", { name: t("explore.rail.collapseInstructions") });
  const unfold = page.getByRole("button", { name: t("explore.rail.expandInstructions") });
  await expect(fold.or(unfold)).toBeVisible();
  if (await unfold.isVisible()) await unfold.click();
  await expect(fold).toBeVisible();
}
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("a Key-User has test cases proposed, picks, corrects and approves them in one step", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-vertrieb", PROCESS);
  await openInstructions(page);
  await page.getByRole("link", { name: t("testCases.page.action"), exact: true }).click();

  // What the page says is open is what the server's rule says.
  const answer = await page.request.get(
    `/api/v1/refs/${REF}/processes/process%3Ao2c/test-case-draft?locale=de`,
  );
  const basis = TestCaseDraftBasis.parse(await answer.json());
  expect(basis.coverage.untested.length).toBeGreaterThan(1);
  await expect(page.locator("[data-untested-step]")).toHaveCount(basis.coverage.untested.length);
  await expect(page.locator("[data-ai-sent] li")).toHaveCount(
    basis.documents.filter(({ missing }) => missing === undefined).length + 1,
  );
  await info.attach("test-cases-open", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  const [first, second] = basis.steps.map((step) => step.id);
  const source = `document:vertrieb.${id}`;
  expect(basis.documents.map(({ key }) => key)).toContain(source);
  const row = { action: "Auftrag speichern", expected: "Die Auftragsnummer erscheint.", source };
  const open = { action: "Kunden wählen", expected: QUESTION, source: "" };
  const about = { branches: [], initial: "Der Kunde ist angelegt.", data: "Ein Artikel auf Lager" };
  await programSteps(admin, [
    {
      text: JSON.stringify({
        cases: [
          { ...about, name: EXCEPTION, kind: "exception", steps: [first], rows: [open] },
          { ...about, name: LEFT_OUT, kind: "exception", steps: [second], rows: [open] },
          { ...about, name: NORMAL, kind: "normal", steps: [first, second], rows: [row, open] },
        ],
      }),
    },
  ]);
  const start = button(page, t("testCases.run.start"));
  await expect(start).toBeDisabled();
  await page.getByRole("checkbox", { name: t("testCases.notice.confirm") }).check();
  await start.click();

  // The normal case first, and nothing chosen for the person.
  const proposals = page.locator("[data-proposed-case]");
  await expect(proposals).toHaveCount(3);
  await expect(proposals.first()).toContainText(NORMAL);
  await expect(page.locator("[data-proposed-case] input:checked")).toHaveCount(0);
  const { requests } = await mockState(admin);
  expect(requests.map(({ path }) => path)).toEqual(["/v1/messages/count_tokens", "/v1/messages"]);
  expect(requests[1]?.body.tools).toBeUndefined();
  await page.getByRole("checkbox", { name: NORMAL }).check();
  await page.getByRole("checkbox", { name: EXCEPTION }).check();
  await info.attach("test-cases-pick", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  await button(page, t("testCases.pick.edit", { count: 2 })).click();

  const name = page.getByLabel(t("documents.write.details.name"), { exact: true });
  await expect(name).toHaveValue(NORMAL);
  await name.fill(CORRECTED);
  const text = page.getByRole("textbox", { name: t("documents.write.text") });
  await expect(text.getByText("Die Auftragsnummer erscheint.")).toBeVisible();
  await info.attach("test-cases-write", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  // A reload loses neither the answer nor the correction.
  await draftKept(page, CORRECTED);
  await page.reload();
  await expect(name).toHaveValue(CORRECTED);
  await region(page, t("testCases.write.cases"))
    .getByRole("button", { name: new RegExp(`^${EXCEPTION}`) })
    .click();
  await expect(text.getByText(QUESTION)).toBeVisible();

  await button(page, t("testCases.write.save")).click();
  const dialog = page.getByRole("dialog", { name: t("documents.write.save.title"), exact: true });
  // Two test cases: the dialog says where the open points are, and the title names the process.
  const [count, end] = t("documents.write.openPointsIn", { count: 2, names: "\n" }).split("\n");
  await expect(dialog.getByText(count ?? "")).toContainText(
    `${t("documents.write.quoted", { name: EXCEPTION })}${end}`,
  );
  await expect(dialog.getByRole("textbox")).toHaveValue(
    t("testCases.write.title", { count: 2, process: "Order-to-Cash" }),
  );
  const approve = dialog.getByRole("button", { name: t("edit.submit.approve"), exact: true });
  await expect(approve).toBeEnabled();
  await info.attach("test-cases-save", { body: await page.screenshot(), contentType: "image/png" });
  await approve.click();
  await dialog
    .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
    .click();

  // Back at the process: both are its test cases, and the server has nothing left of the draft.
  await expect(page).toHaveURL(/\/process\/o2c$/);
  await openInstructions(page);
  for (const saved of [CORRECTED, EXCEPTION])
    await expect(page.getByRole("button", { name: saved }).first()).toBeVisible();
  await expect(page.getByText(LEFT_OUT)).toHaveCount(0);
  const after = await page.request.get(
    `/api/v1/refs/${REF}/processes/process%3Ao2c/test-case-draft?locale=de`,
  );
  const now = TestCaseDraftBasis.parse(await after.json());
  expect(now.draft).toBeNull();
  expect(now.coverage.untested.map((step) => step.id)).not.toContain(first);
});

test("the instruction of a called process goes out only after the notice named it with that process (#695)", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-einkauf", `/r/${REF}/instructions/test-cases?process=process%3Ap2p`);
  await expect(page.locator("[data-ai-sent] li").last()).toHaveText(
    "der Text von „Lieferung annehmen“ aus dem Prozess „Ware annehmen und einlagern“, den ein Schritt aufruft",
  );
  await info.attach("test-cases-called", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  const about = { branches: [], initial: "", data: "", kind: "normal", steps: ["wareneingang"] };
  const rows = [
    {
      action: "Buchen",
      expected: "Etikett",
      source: "document:logistik.lieferung_annehmen",
    },
  ];
  await programSteps(admin, [
    { text: JSON.stringify({ cases: [{ ...about, name: "Fall", rows }] }) },
  ]);
  await page.getByRole("checkbox", { name: t("testCases.notice.confirm") }).check();
  await button(page, t("testCases.run.start")).click();
  await expect(page.locator("[data-proposed-case]")).toContainText("Lieferung annehmen");
  const { requests } = await mockState(admin);
  const sent = JSON.stringify(requests.at(-1)?.body);
  expect(sent).toContain("document:logistik.lieferung_annehmen");
  expect(sent).not.toContain("wareneingang_testen");
  await button(page, t("testCases.discard.action")).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: t("documents.aiDraft.discard.confirm"), exact: true })
    .click();
  await expect(button(page, t("testCases.run.start"))).toBeVisible();
});

test("the saved text says that it came from the AI", async ({ page }) => {
  await signIn(page, "expert", `/r/${REF}/instructions/changes?compare=main`);
  const row = page.locator("[data-affected]", { hasText: CORRECTED });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: CORRECTED, exact: true }).click();
  const versions = region(page, t("documents.versions.title"));
  await expect(versions.getByText(t("documents.aiDraft.mark"), { exact: true })).toBeVisible();
});
