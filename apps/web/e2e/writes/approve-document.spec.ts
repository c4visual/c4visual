// Two people and one instruction (#570, ADR-0051): an Expert corrects a sentence and swaps the picture, the Key-User of the
// department reads what changed and approves it; then they correct a word themselves and approve it in one step, and bring an
// earlier version back. All of it in a scenario of the run's own, so `main` stays as it is.
import type { Page } from "@playwright/test";
import { commit } from "../support/documents";
import { literal } from "../support/editor";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { screenPicture } from "../support/word";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const SCENARIO = `scenario/${slug}`;
const REF = encodeURIComponent(SCENARIO);
const NAME = `Auftrag erfassen ${id}`;
const TEXT = `departments/vertrieb/${id}.md`;
const PAGE = `/r/${REF}/e/documents/${encodeURIComponent(`document:vertrieb.${id}`)}`;
const EXPERT = OIDC_USERS.expert.name;
const KEYUSER = OIDC_USERS["keyuser-vertrieb"].name;

const text = (hash: string, how = "") => `# Schritte

1. Maske öffnen

   ![Die Maske](picture:${hash})

2. Kunde und Artikel eintragen
3. Menge${how} prüfen und speichern
`;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const versions = (page: Page) =>
  page.getByRole("region", { name: t("documents.versions.title"), exact: true });
const comparing = (page: Page) =>
  page.getByRole("dialog", { name: t("documents.versions.dialog.title"), exact: true });
const saving = (page: Page) =>
  page.getByRole("dialog", { name: t("documents.write.save.title"), exact: true });

let proposal = 0;

/** What a merge names: the commits of the proposal and of its target, as the page read them. */
async function heads(page: Page) {
  const refs = (await (await page.request.get("/api/v1/refs")).json()) as {
    refs: { name: string; commit: string }[];
  };
  const commitOf = (name: string) => refs.refs.find((ref) => ref.name === name)?.commit;
  return { head: commitOf(`proposal/${proposal}`), targetHead: commitOf(SCENARIO) };
}

test.beforeAll(async ({ playwright, browser }) => {
  const canvas = await browser.newPage();
  const pictures = [await screenPicture(canvas, `${id} alt`), await screenPicture(canvas, id)];
  await canvas.close();
  await asAdmin(playwright, async (admin) => {
    const made = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
    const hashes: string[] = [];
    for (const picture of pictures) {
      const stored = await admin.post("/api/v1/pictures", {
        data: { data: picture.toString("base64") },
      });
      expect(stored.status(), await stored.text()).toBe(201);
      hashes.push(((await stored.json()) as { hash: string }).hash);
    }
    const [old = "", now = ""] = hashes;
    await commit(admin, SCENARIO, {
      upsert: [
        {
          path: `departments/vertrieb/${id}.c4v`,
          content: `department vertrieb {\n  document ${id} "${NAME}" {\n    kind work_instruction\n    file "${id}.md"\n  }\n}\n`,
        },
        { path: TEXT, content: text(old) },
      ],
    });
    const refs = (await (await admin.get("/api/v1/refs")).json()) as {
      refs: { name: string; commit: string }[];
    };
    const sent = await admin.post("/api/v1/proposals", {
      data: {
        title: `Neue Maske ${id}`,
        target: SCENARIO,
        baseCommit: refs.refs.find(({ name }) => name === SCENARIO)?.commit,
        origin: "editor",
        changes: { upsert: [{ path: TEXT, content: text(now, " und Preis") }], delete: [] },
      },
    });
    expect(sent.status(), await sent.text()).toBe(201);
    proposal = ((await sent.json()) as { number: number }).number;
  });
});
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, (admin) =>
    admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} }),
  );
});

test("a Key-User of another department reads it and cannot approve it, on the page or past it", async ({
  page,
}) => {
  await signIn(page, "keyuser-einkauf", `/r/${REF}/review/proposals/${proposal}`);
  const changed = page.getByRole("region", { name: t("proposals.documents.title"), exact: true });
  await expect(changed.locator("ins", { hasText: "und Preis" })).toBeVisible();
  // Worked out in the background. IT is named where the department's Key-User never signed in to this stack.
  const known = [
    t("proposals.documents.approver.department", { department: "Vertrieb" }),
    t("proposals.mine.status.open"),
  ];
  await expect(page.locator('[data-notice="approver"]')).toContainText(
    new RegExp(known.map(literal).join("|")),
  );
  await expect(button(page, t("proposals.documents.approve.button"))).toHaveCount(0);
  const { head, targetHead } = await heads(page);
  const refused = await page.request.post(`/api/v1/proposals/${proposal}/merge`, {
    data: { expectedHead: head, expectedTargetHead: targetHead },
  });
  expect(refused.status(), await refused.text()).toBe(403);
});

test("the Key-User reads what changed and approves it", async ({ page }, info) => {
  await signIn(page, "keyuser-vertrieb", `/r/${REF}/review/proposals/${proposal}`);
  const changed = page.getByRole("region", { name: t("proposals.documents.title"), exact: true });
  await expect(changed.locator("ins", { hasText: "und Preis" })).toBeVisible();
  await expect(changed.locator('[data-picture-change="picture"]').getByRole("img")).toHaveCount(2);
  // Worked out in the background: the button comes by itself.
  await button(page, t("proposals.documents.approve.button")).click();
  await info.attach("review", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  const dialog = page.getByRole("dialog", {
    name: t("proposals.documents.approve.title", { number: proposal }),
  });
  await dialog
    .getByRole("button", { name: t("proposals.documents.approve.button"), exact: true })
    .click();
  await expect(page.locator("[data-closed-note]")).toContainText(KEYUSER);

  await page.goto(PAGE);
  await expect(page.locator("[data-approval]")).toContainText(KEYUSER);
  await expect(versions(page).getByRole("listitem")).toHaveCount(2);
});

test("they correct it and approve that in one step, and the versions say so", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-vertrieb", PAGE);
  await page.getByRole("link", { name: t("documents.write.edit"), exact: true }).click();
  await page
    .getByRole("textbox", { name: t("documents.write.text") })
    .getByText("prüfen und speichern")
    .click();
  await page.keyboard.press("End");
  await page.keyboard.type(", dann ablegen");
  await page
    .getByRole("button", { name: t("documents.write.saveButton"), exact: true })
    .first()
    .click();
  await expect(
    saving(page).getByRole("button", { name: t("edit.submit.proposeAsExpert"), exact: true }),
  ).toBeEnabled();
  await info.attach("save-and-approve", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await saving(page)
    .getByRole("button", { name: t("edit.submit.approve"), exact: true })
    .click();
  await expect(
    saving(page).getByText(t("documents.write.save.approved"), { exact: true }),
  ).toBeVisible();
  await saving(page)
    .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
    .click();
  await expect(page.getByText("dann ablegen")).toBeVisible();
  await expect(versions(page).getByRole("listitem")).toHaveCount(3);
  await expect(versions(page).getByRole("listitem").first()).toContainText(
    t("documents.approval.approvedOwn"),
  );
});

test("an Expert compares two versions and proposes the earlier one again", async ({
  page,
}, info) => {
  await signIn(page, "expert", PAGE);
  await versions(page).getByRole("listitem").nth(1).getByRole("button", { name: /./ }).click();
  await expect(comparing(page).locator("ins", { hasText: "dann ablegen" })).toBeVisible();
  await info.attach("versions", { body: await page.screenshot(), contentType: "image/png" });
  await comparing(page)
    .getByRole("button", { name: t("documents.versions.dialog.again"), exact: true })
    .click();
  await saving(page)
    .getByRole("button", { name: t("edit.submit.proposeAsExpert"), exact: true })
    .click();
  await expect(saving(page).getByText(t("edit.sent.proposal"), { exact: true })).toBeVisible();
  await saving(page)
    .getByRole("link", { name: t("proposals.local.proposal.open") })
    .click();
  // The department is named, and an Expert may take it over all the same.
  await expect(page.locator('[data-notice="approver"]')).toContainText("Vertrieb");
  await expect(page.locator("del", { hasText: "dann ablegen" })).toBeVisible();
  await expect(button(page, t("proposals.actions.merge.button"))).toBeEnabled();
  await button(page, t("proposals.actions.merge.button")).click();
  await expect(page.locator('[data-merge-note="taken-over"]')).toContainText(EXPERT);
});
