// The AI review of a value stream (ADR-0045) from the browser to `main`, with the stand-in
// provider's scripted answers behind the real SDK: the expert starts „KI-Bewertung erstellen“ on
// the process map, drafts a proposal from its idea, creates it, and merges it on its review page.
// The AI writes nothing: `main` stays as it is until the merge. The admin restores the changed
// file and the AI setting afterwards, so the other interview specs find the example as uploaded.
import { AiSettingsResponse, ValueStreamReport } from "@c4visual/api-contract";
import type { APIRequestContext } from "@playwright/test";
import { ADMIN_STATE, BASE_URL } from "../support/env";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { auditFor, confirmMerge, workspace } from "../support/writes";
import { mockState, programSteps } from "./scenario";

test.use({ storageState: { cookies: [], origins: [] } });

const PRODUKTION_FILE = "departments/produktion/produktion.c4v";
const STREAM = "Auftragsabwicklung";
const OVERALL = "Der Wertstrom ist bis zur Fertigung durchgängig beschrieben.";
const IDEA = "Beim Fertigen fehlt, dass der Schritt den Fertigungsauftrag liest.";
const EXPLANATION = "Der Schritt „Fertigen und Rückmelden“ liest den Fertigungsauftrag.";
const REPORT = {
  overall: OVERALL,
  strengths: [
    { text: "Jeder Prozess nennt seine Systeme.", refs: ["process:o2c"] },
    // Names nothing of the value stream: the server drops it.
    { text: "Ein erfundener Punkt.", refs: ["process:gibt_es_nicht"] },
  ].map((point) => ({ ...point, dimension: "systemSupport", severity: "low" })),
  weaknesses: [],
  ideas: [
    {
      text: IDEA,
      dimension: "data",
      severity: "medium",
      refs: ["process:plan_to_produce"],
    },
  ],
};
/** The one line the merged proposal adds to Produktion's file. */
const WRITTEN = [
  '    step fertigen "Fertigen und Rückmelden" {',
  "      system mes",
  "      reads fertigungsauftrag",
].join("\n");
const DRAFT = {
  explanation: EXPLANATION,
  operations: [
    {
      op: "linkStep",
      process: "process:plan_to_produce",
      step: "fertigen",
      reads: ["data:fertigungsauftrag"],
    },
  ],
};

let admin: APIRequestContext;
let enabledBefore = false;
let before = "";

async function setAi(enabled: boolean): Promise<boolean> {
  const read = await admin.get("/api/v1/admin/ai");
  expect(read.status(), await read.text()).toBe(200);
  const { settings } = AiSettingsResponse.parse(await read.json());
  const written = await admin.put("/api/v1/admin/ai", { data: { ...settings, enabled } });
  expect(written.status(), await written.text()).toBe(200);
  return settings.enabled;
}

test.beforeAll(async ({ playwright }) => {
  admin = await playwright.request.newContext({ baseURL: BASE_URL, storageState: ADMIN_STATE });
  before = (await workspace(admin, "main")).file(PRODUKTION_FILE);
  enabledBefore = await setAi(true);
});

test.afterAll(async () => {
  await setAi(enabledBefore);
  const main = await workspace(admin, "main");
  if (main.file(PRODUKTION_FILE) !== before) {
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: main.commit,
        changes: { upsert: [{ path: PRODUKTION_FILE, content: before }], delete: [] },
        message: "E2E: KI-Vorschlag zurücknehmen",
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
  }
  await admin.dispose();
});

test("an expert's AI review becomes a draft, a proposal and, reviewed, a commit", async ({
  page,
}) => {
  await signIn(page, "expert", "/r/main/process");
  const base = await workspace(page, "main");
  // The map stands above the panel: when it appears after the click that opens the panel, it pushes the panel down,
  // and the next click lands beside its button.
  await expect(page.locator("[data-process-map-corner]")).toBeVisible();
  await page.getByRole("button", { name: /^Reifegrad/ }).click();
  const panel = page.getByRole("region", {
    name: t("explore.processMap.maturity.title", { stream: STREAM }),
    exact: true,
  });

  await test.step("„KI-Bewertung erstellen“ shows the provider's answer, checked", async () => {
    await programSteps(admin, [{ text: JSON.stringify(REPORT) }]);
    const answered = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/v1/value-stream-reports") &&
        response.request().method() === "POST",
    );
    await panel
      .getByRole("button", { name: t("explore.processMap.report.start"), exact: true })
      .click();
    const response = await answered;
    expect(response.ok(), await response.text()).toBe(true);
    const { report } = (await response.json()) as { report: unknown };
    expect(ValueStreamReport.parse(report).commit).toBe(base.commit);
    await expect(panel.getByText(OVERALL, { exact: true })).toBeVisible();
    await expect(panel.getByText(IDEA, { exact: true })).toBeVisible();
    await expect(panel.getByText(REPORT.strengths[0]?.text ?? "", { exact: true })).toBeVisible();
    await expect(panel.getByText(REPORT.strengths[1]?.text ?? "", { exact: true })).toHaveCount(0);
    // One token count and one call, with the value stream's context.
    const { requests } = await mockState(admin);
    expect(requests.map((request) => request.path)).toEqual([
      "/v1/messages/count_tokens",
      "/v1/messages",
    ]);
    expect(JSON.stringify(requests[1]?.body)).toContain("process:plan_to_produce");
  });

  await test.step("„Als Vorschlag entwerfen“ plans the AI's operations; main stays", async () => {
    await programSteps(admin, [{ text: JSON.stringify(DRAFT) }]);
    await panel
      .getByRole("button", { name: t("explore.processMap.report.draft.action"), exact: true })
      .click();
    const draft = panel.getByRole("region", {
      name: t("explore.processMap.report.draft.title"),
      exact: true,
    });
    await expect(draft.getByText(EXPLANATION, { exact: true })).toBeVisible();
    await expect(draft.locator("[data-idea-draft-operations] li")).toHaveCount(1);
    await expect(draft.getByText(STREAM, { exact: true })).toBeVisible();
    await draft
      .getByRole("button", { name: t("explore.processMap.report.draft.create"), exact: true })
      .click();
  });

  const link = panel.locator("[data-idea-proposal]");
  await expect(link).toBeVisible();
  const number = Number(await link.getAttribute("data-idea-proposal"));
  expect((await workspace(page, "main")).commit).toBe(base.commit);
  const proposed = await auditFor(admin, { runId: `proposal/${number}`, origin: "ai" });
  expect(proposed).toHaveLength(1);

  await test.step("the expert merges it on its review page", async () => {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/review/proposals/${number}`));
    await confirmMerge(page);
    // The text without its markup: `<strong>…</strong>` as the page draws it.
    const merged = t("proposals.review.closed.merged", {
      name: OIDC_USERS.expert.name,
      target: "main",
    })
      .split(/<[^>]*>/)
      .join("");
    await expect(page.getByRole("status").filter({ hasText: merged })).toBeVisible();
    const main = await workspace(page, "main");
    expect(main.commit).not.toBe(base.commit);
    expect(main.file(PRODUKTION_FILE)).toContain(WRITTEN);
  });
});
