// „Betroffene Dokumente“ (#574) through a scenario: a step moves to another system, so its instruction is not revised; a proposal
// makes it wait; its text comes in and it is taken over. Opened from the comparison, the proposal and Mein Bereich.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { commit } from "../support/documents";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, runId } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId("affected");
const slug = id.replaceAll("_", "-");
const SCENARIO = `scenario/${slug}`;
const REF = encodeURIComponent(SCENARIO);
const NAME = `Auftrag erfassen ${id}`;
const FILE = `departments/vertrieb/${id}.c4v`;
const TEXT = `departments/vertrieb/${id}.md`;
const KEY = `document:vertrieb.${id}`;

const department = (step: string) =>
  `department vertrieb {\n  process ${id} "Ablauf ${id}" {\n    step erfassen "Erfassen" { ${step} }\n  }\n  document ${id} "${NAME}" {\n    kind work_instruction\n    file "${id}.md"\n    describes ${id} step "erfassen"\n  }\n}\n`;

const row = (page: Page) => page.locator(`tr[data-affected="${KEY}"]`);
const link = (page: Page) =>
  page.getByRole("link", { name: t("documents.affected.title"), exact: true });

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    await commit(admin, "main", {
      upsert: [
        { path: FILE, content: department("system crm") },
        { path: TEXT, content: "Im CRM erfassen.\n" },
      ],
    });
    const made = await admin.post("/api/v1/scenarios", { data: { name: slug, from: "main" } });
    expect(made.status(), await made.text()).toBe(201);
    await commit(admin, SCENARIO, {
      upsert: [{ path: FILE, content: department("system erp") }],
    });
  });
});
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    await admin.post(`/api/v1/scenarios/${slug}/archive`, { data: {} });
    await commit(admin, "main", { delete: [FILE, TEXT] });
  });
});

test("from the comparison and Mein Bereich to the list, and the list as a file", async ({
  page,
}, info) => {
  await signIn(page, "keyuser-vertrieb", `/r/${REF}/landscape?changeList=true`);
  await page
    .locator("#comparison-changes")
    .getByRole("link", { name: t("documents.affected.title") })
    .click();
  await expect(row(page)).toHaveAttribute("data-state", "not-revised");
  await expect(row(page)).toContainText(t("documents.affected.state.notRevised"));
  await expect(row(page)).toContainText("Erfassen");
  await info.attach("list", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  await page.getByRole("button", { name: t("export.button"), exact: true }).click();
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: /CSV/ }).click(),
  ]);
  const csv = await readFile(await saved.path(), "utf8");
  expect(csv).toContain(NAME);
  expect(csv).toContain(t("documents.affected.state.notRevised"));

  await page.goto(`/r/${REF}/my-area?department=${encodeURIComponent("org:vertrieb")}`);
  await link(page).click();
  await expect(
    page.getByRole("combobox", { name: t("explore.filters.department.label") }),
  ).toHaveValue("org:vertrieb");
  await expect(row(page)).toBeVisible();
});

test("a proposal makes the document wait, and its text is taken over", async ({
  page,
  playwright,
}) => {
  const proposal = await asAdmin(playwright, async (admin) => {
    const refs = (await (await admin.get("/api/v1/refs")).json()) as {
      refs: { name: string; commit: string }[];
    };
    const sent = await admin.post("/api/v1/proposals", {
      data: {
        title: `Neuer Text ${id}`,
        target: SCENARIO,
        baseCommit: refs.refs.find(({ name }) => name === SCENARIO)?.commit,
        origin: "editor",
        changes: { upsert: [{ path: TEXT, content: "Im ERP erfassen.\n" }], delete: [] },
      },
    });
    expect(sent.status(), await sent.text()).toBe(201);
    return (await sent.json()) as { number: number; head: string };
  });
  await signIn(page, "viewer", `/r/${REF}/review/proposals/${proposal.number}`);
  await link(page).click();
  // The proposal's own list, compared with the scenario it is for.
  await expect(page.locator("tr[data-affected]")).toHaveCount(1);
  await expect(row(page)).toHaveAttribute("data-state", "waiting");

  await page.goto(`/r/${REF}/instructions/changes`);
  await expect(row(page)).toHaveAttribute("data-state", "waiting");
  await expect(
    row(page).getByRole("link", {
      name: t("documents.standing.proposal", { number: proposal.number }),
    }),
  ).toBeVisible();

  await asAdmin(playwright, async (admin) => {
    const refs = (await (await admin.get("/api/v1/refs")).json()) as {
      refs: { name: string; commit: string }[];
    };
    const merged = await admin.post(`/api/v1/proposals/${proposal.number}/merge`, {
      data: {
        expectedHead: proposal.head,
        expectedTargetHead: refs.refs.find(({ name }) => name === SCENARIO)?.commit,
      },
    });
    expect(merged.status(), await merged.text()).toBe(200);
  });
  await page.reload();
  await expect(row(page)).toHaveAttribute("data-state", "taken-over");
});
