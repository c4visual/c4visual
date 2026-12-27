// What waits for a department (#573), with two people in a scenario of the run's own: on `main` the Key-User sees that something waits
// there, confirms a text an Expert changed together with its step, and approves one of two proposals for the same text. The other
// one conflicts then: it stays in the department's list without the offer to approve it, and the Expert finds it at „Prüfung“.
import type { Page } from "@playwright/test";
import { commit } from "../support/documents";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const slug = id.replace(/_/g, "-");
const SCENARIO = `scenario/${slug}`;
const REF = encodeURIComponent(SCENARIO);
const REVISED = `Auftrag erfassen ${id}`;
const OTHER = `Auftrag ablegen ${id}`;
const FIRST = `Ablage im Archiv ${id}`;
const SECOND = `Ablage nach Kunde ${id}`;
const file = (name: string) => `departments/vertrieb/${id}_${name}.md`;

const declaration = (step: string) => `department vertrieb {
  process ${id} "Auftrag ${id}" {
    step erfassen "Auftrag erfassen" { ${step} }
    step ablegen "Auftrag ablegen" { manual }
  }
  document ${id}_erfassen "${REVISED}" {
    kind work_instruction
    file "${id}_erfassen.md"
    describes ${id} step "erfassen"
  }
  document ${id}_ablegen "${OTHER}" {
    kind work_instruction
    file "${id}_ablegen.md"
    describes ${id} step "ablegen"
  }
}
`;

const list = (page: Page) => page.getByRole("region", { name: t("waiting.title"), exact: true });
const kind = (page: Page, name: string) => list(page).locator(`[data-waiting-kind="${name}"]`);
const entry = (page: Page, action: string, name: string) =>
  list(page).getByRole("link", { name: `${action}: ${name}`, exact: true });

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const made = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
    const path = `departments/vertrieb/${id}.c4v`;
    await commit(admin, SCENARIO, {
      upsert: [
        { path, content: declaration("manual") },
        { path: file("erfassen"), content: "# Erfassen\n\n1. Formular ausfüllen\n" },
        { path: file("ablegen"), content: "# Ablegen\n\n1. Ordner öffnen\n" },
      ],
    });
    // The step and its text in one commit.
    await commit(admin, SCENARIO, {
      upsert: [
        { path, content: declaration("system erp") },
        { path: file("erfassen"), content: "# Erfassen\n\n1. Auftrag im ERP anlegen\n" },
      ],
    });
    const refs = (await (await admin.get("/api/v1/refs")).json()) as {
      refs: { name: string; commit: string }[];
    };
    for (const [title, line] of [
      [FIRST, "Im Archiv ablegen"],
      [SECOND, "Nach Kunde ablegen"],
    ]) {
      const sent = await admin.post("/api/v1/proposals", {
        data: {
          title,
          target: SCENARIO,
          baseCommit: refs.refs.find(({ name }) => name === SCENARIO)?.commit,
          origin: "editor",
          changes: {
            upsert: [{ path: file("ablegen"), content: `# Ablegen\n\n1. ${line}\n` }],
            delete: [],
          },
        },
      });
      expect(sent.status(), await sent.text()).toBe(201);
    }
  });
});
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, (admin) =>
    admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} }),
  );
});

test("the Key-User finds it from main, confirms one text and approves the other", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-vertrieb", "/r/main/my-area");
  await list(page).getByRole("link", { name: SCENARIO, exact: true }).click();
  // Worked out in the background: the entries come by themselves.
  await expect(entry(page, t("waiting.action.approve"), FIRST)).toBeVisible();
  await expect(entry(page, t("waiting.action.approve"), SECOND)).toBeVisible();
  await info.attach("my-area", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  const confirm = kind(page, "revised").getByRole("button", {
    name: `${t("documents.standing.confirm")}: ${REVISED}`,
    exact: true,
  });
  await confirm.click();
  await expect(kind(page, "revised")).toHaveCount(0);

  await entry(page, t("waiting.action.approve"), FIRST).click();
  await page
    .getByRole("button", { name: t("proposals.documents.approve.button"), exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: t("proposals.documents.approve.button"), exact: true })
    .click();
  await expect(page.locator("[data-closed-note]")).toContainText(
    OIDC_USERS["keyuser-vertrieb"].name,
  );

  await page.goto(`/r/${REF}/my-area`);
  await expect(entry(page, t("waiting.action.look"), SECOND)).toBeVisible();
  await expect(entry(page, t("waiting.action.approve"), SECOND)).toHaveCount(0);
  await expect(list(page).getByText(FIRST)).toHaveCount(0);
  await expect(kind(page, "approval")).toContainText(t("waiting.approval.conflict"));
  await info.attach("conflict", { body: await page.screenshot(), contentType: "image/png" });
});

test("the Expert finds the conflict at „Prüfung“", async ({ page }, info) => {
  await signIn(page, "expert", `/r/${REF}/review`);
  await page.getByRole("button", { name: t("waiting.title"), exact: true }).click();
  await expect(entry(page, t("waiting.action.resolve"), SECOND)).toBeVisible();
  await info.attach("experts", { body: await page.screenshot(), contentType: "image/png" });
  await entry(page, t("waiting.action.resolve"), SECOND).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(SECOND);
});
