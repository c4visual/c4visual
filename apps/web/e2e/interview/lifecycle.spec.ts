// Actual browser -> OIDC -> bundled SDK/local HTTP -> worker -> SQL/Git -> review/merge.
// Only a deliberately lost delivery is intercepted; no application response DTO is fabricated.
import { createHash, randomUUID } from "node:crypto";
import {
  AiSettingsResponse,
  CommitToProposalRequest,
  CorrectInterviewDraftRequest,
  InterviewDraftResponse,
  InterviewInvitationResponse,
  InterviewSessionResponse,
  InterviewSubmission,
  InterviewTurnRequest,
  type InterviewWriter,
  InterviewWriterResponse,
  ProposalDetail,
  ProposalReview,
  Session,
  SubmitInterviewRequest,
  WorkspaceResponse,
} from "@c4visual/api-contract";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { editorUrl, saveFromDialog, source, tab, viewLine } from "../support/editor";
import { ADMIN_STATE, BASE_URL } from "../support/env";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, guardPage, test } from "../support/test";
import { t, tEn } from "../support/texts";
import { auditFor, confirmMerge, createToken, runId, tokenRequest } from "../support/writes";
import { mockState, programScenario } from "./scenario";

test.describe.configure({ mode: "serial" });
const run = runId("interview");
const FILE = "departments/vertrieb/vertrieb.c4v";
let ownerContext: BrowserContext, expertContext: BrowserContext;
let owner: Page, expert: Page, admin: APIRequestContext;
let checkOwner: () => void, checkExpert: () => void;
let identity: Session, invitation: InterviewInvitationResponse["invitation"];
let scenario: Awaited<ReturnType<typeof programScenario>>;
let writer: InterviewWriter;
let receipt: Extract<InterviewSubmission, { state: "submitted" }>;
let submitted: SubmitInterviewRequest;
let originalHead: string;
let generatedPath: string;
let pendingProposal: number | undefined;

test.beforeAll(async ({ browser, playwright }) => {
  admin = await playwright.request.newContext({ baseURL: BASE_URL, storageState: ADMIN_STATE });
  ownerContext = await browser.newContext({
    baseURL: BASE_URL,
    storageState: { cookies: [], origins: [] },
  });
  expertContext = await browser.newContext({
    baseURL: BASE_URL,
    storageState: { cookies: [], origins: [] },
  });
  owner = await ownerContext.newPage();
  expert = await expertContext.newPage();
  checkOwner = await guardPage(owner);
  checkExpert = await guardPage(expert);
  scenario = await programScenario(admin, run);
});
test.afterEach(() => {
  checkOwner?.();
  checkExpert?.();
});
test.afterAll(async () => {
  if (pendingProposal)
    await admin.post(`/api/v1/proposals/${pendingProposal}/decline`, {
      data: { reason: `Cleanup ${run}` },
    });
  await ownerContext?.close();
  await expertContext?.close();
  await admin?.dispose();
});
async function state() {
  const result = await owner.request.get(`/api/v1/interviews/${invitation.id}`);
  expect(result.status(), await result.text()).toBe(200);
  return InterviewSessionResponse.parse(await result.json());
}
async function settings(enabled: boolean) {
  const before = await admin.get("/api/v1/admin/ai");
  expect(before.status()).toBe(200);
  const current = AiSettingsResponse.parse(await before.json());
  const result = await admin.put("/api/v1/admin/ai", { data: { ...current.settings, enabled } });
  expect(result.status(), await result.text()).toBe(200);
  return AiSettingsResponse.parse(await result.json());
}

// The log follows the newest content: its end is in view (useFollowLog's slack is 48 px).
async function logAtEnd(page: Page) {
  const log = page.getByRole("log", { name: t("interview.participant.transcript"), exact: true });
  await expect
    .poll(() =>
      log.evaluate((element) => ({
        scrolls: element.scrollHeight > element.clientHeight,
        gap: element.scrollHeight - element.scrollTop - element.clientHeight,
      })),
    )
    .toEqual({ scrolls: true, gap: expect.any(Number) });
  expect(
    await log.evaluate(
      (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
    ),
  ).toBeLessThanOrEqual(48);
}

test("a real roleless owner begins the invited Vertrieb interview and the assistant opens it", async () => {
  await signIn(owner, "invitee", "/interviews");
  const session = await owner.request.get("/api/v1/identity");
  identity = Session.parse(await session.json());
  expect(identity.role).toBeNull();
  expect(identity.departments).toEqual([]);
  expect((await settings(true)).aiAvailable).toBe(true);
  const created = await admin.post("/api/v1/interview-invitations", {
    data: { userId: identity.user.id, department: "org:vertrieb" },
  });
  expect(created.status(), await created.text()).toBe(201);
  invitation = InterviewInvitationResponse.parse(await created.json()).invitation;
  await owner.goto(`/interviews/${invitation.id}`);
  expect((await mockState(admin)).requests).toHaveLength(0);
  const acquiring = owner.waitForResponse(
    (response) =>
      response.url().endsWith(`/interviews/${invitation.id}/writer`) &&
      response.request().method() === "POST",
  );
  // The explicit consent (ADR-0017, 2026-11-17) enables "Interview beginnen".
  await owner
    .getByRole("checkbox", { name: t("interview.participant.consent"), exact: true })
    .check();
  await owner.getByRole("button", { name: t("interview.participant.begin"), exact: true }).click();
  const acquired = InterviewWriterResponse.parse(await (await acquiring).json());
  if (!acquired.writer) throw new Error("No real writer");
  writer = acquired.writer;
  // "Interview beginnen" accepted the notice: the assistant opens with one counted call, beside
  // the script, in Markdown, and the long greeting leaves the log at its end.
  await expect(owner.locator("strong", { hasText: "Guten Tag." })).toBeVisible();
  await expect(
    owner.getByText("Wer erstellt bei Ihnen die Angebote?", { exact: true }),
  ).toBeVisible();
  await logAtEnd(owner);
  const opened = await mockState(admin);
  expect(opened.cursor).toBe(0);
  expect(opened.requests.map((request) => request.path)).toEqual([
    "/v1/messages/count_tokens",
    "/v1/messages",
  ]);
  const input = owner.getByRole("textbox", { name: t("interview.answer.label"), exact: true });
  await expect(input).toHaveJSProperty("readOnly", false);
  await input.fill(
    `Vertrieb ${run}: zwölf Personen im Innendienst. Angebot im CRM, Auftrag und Bestätigung im ERP Vertrieb, Kommissionieren und Versand im WMS durch Logistik, Rechnung im ERP Finanzbuchhaltung. Die Rechnung wird geschrieben. Bitte Order-to-Cash als sechs Schritte aufnehmen; fremde Zuständigkeit offen lassen.`,
  );
  expect((await mockState(admin)).requests).toHaveLength(2);
  await test.info().attach("real-roleless-open", {
    body: await owner.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("the real SDK count/tool loop creates and links the actual six-task BPMN draft", async () => {
  await owner.getByRole("button", { name: t("interview.answer.send"), exact: true }).click();
  await expect(
    owner.getByText(
      "Der Order-to-Cash-Entwurf ist gespeichert. Bitte prüfen Sie die Zusammenfassung und die offene Zuständigkeit der Logistik.",
      { exact: true },
    ),
  ).toBeVisible();
  // Streamed text is provisional; the composer frees the field only after terminal completion
  // and the canonical accepted-transcript refresh, after the final history revision is published.
  // The running turn already shows the field empty and locked, so the value is read only
  // once the field is writable again: a recovery state would put the sent text back.
  const input = owner.getByRole("textbox", { name: t("interview.answer.label"), exact: true });
  await expect(input).toHaveJSProperty("readOnly", false);
  await expect(input).toHaveValue("");
  await logAtEnd(owner);
  const draftResponse = await owner.request.get(`/api/v1/interviews/${invitation.id}/draft`);
  expect(draftResponse.status(), await draftResponse.text()).toBe(200);
  const draft = InterviewDraftResponse.parse(await draftResponse.json());
  expect(draft.stale).toBe(false);
  const process = draft.preview?.elements.find((element) => element.key === scenario.process);
  if (process?.kind !== "process") throw new Error("No actual generated process");
  expect(process.steps).toHaveLength(6);
  expect(draft.processSummaries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ process: scenario.process, tasks: 6, lanes: 2 }),
    ]),
  );
  const drawing = draft.preview?.bpmn.find((file) => file.process === scenario.process);
  if (!drawing) throw new Error("Missing actual linked BPMN");
  generatedPath = drawing.path;
  expect(drawing.content).toContain("bpmndi:BPMNDiagram");
  expect(drawing.content).not.toContain("extensionElements");
  const wire = await mockState(admin);
  await test.info().attach("actual-local-sdk-http-summary", {
    body: JSON.stringify({
      cursor: wire.cursor,
      countRequests: wire.requests.filter((request) => request.path === "/v1/messages/count_tokens")
        .length,
      generationRequests: wire.requests.filter((request) => request.path === "/v1/messages").length,
      requests: wire.requests.map((request) => ({
        path: request.path,
        bodySha256: createHash("sha256").update(JSON.stringify(request.body)).digest("hex"),
      })),
    }),
    contentType: "application/json",
  });
  expect(wire.cursor).toBe(3);
  // The opening reply's call, then the scripted turn's three.
  expect(wire.requests.map((request) => request.path)).toEqual(
    Array.from({ length: 4 }, () => ["/v1/messages/count_tokens", "/v1/messages"]).flat(),
  );
  const usage = AiSettingsResponse.parse(await (await admin.get("/api/v1/admin/ai")).json()).usage;
  expect(usage.consumedTokens).toBeGreaterThan(0);
  expect(usage.reservedTokens).toBe(0);
  const processPanel = owner
    .getByRole("heading", { level: 2, name: scenario.description.name, exact: true })
    .locator("xpath=ancestor::section[1]");
  await processPanel.getByText(t("interview.chat.diagram"), { exact: true }).click();
  const diagram = processPanel.getByRole("figure", {
    name: t("interview.chat.diagramLabel", { name: scenario.description.name }),
    exact: true,
  });
  await diagram.scrollIntoViewIfNeeded();
  const watermark = diagram.locator(".bjs-powered-by");
  await expect(watermark).toBeVisible();
  const geometry = await watermark.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const figure = element.closest("figure")?.getBoundingClientRect();
    if (!figure) throw new Error("No actual BPMN figure");
    const visible = {
      left: Math.max(0, figure.left),
      top: Math.max(0, figure.top),
      right: Math.min(innerWidth, figure.right),
      bottom: Math.min(innerHeight, figure.bottom),
    };
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const clip = parent.getBoundingClientRect();
      if (["auto", "scroll", "hidden", "clip"].includes(style.overflowX)) {
        visible.left = Math.max(visible.left, clip.left);
        visible.right = Math.min(visible.right, clip.right);
      }
      if (["auto", "scroll", "hidden", "clip"].includes(style.overflowY)) {
        visible.top = Math.max(visible.top, clip.top);
        visible.bottom = Math.min(visible.bottom, clip.bottom);
      }
    }
    return {
      box: {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      },
      visible,
    };
  });
  expect(geometry.box.width).toBeGreaterThan(0);
  expect(geometry.box.height).toBeGreaterThan(0);
  expect(geometry.box.left).toBeGreaterThanOrEqual(geometry.visible.left - 1);
  expect(geometry.box.right).toBeLessThanOrEqual(geometry.visible.right + 1);
  expect(geometry.box.top).toBeGreaterThanOrEqual(geometry.visible.top - 1);
  expect(geometry.box.bottom).toBeLessThanOrEqual(geometry.visible.bottom + 1);
  await test.info().attach("actual-visible-watermark-geometry", {
    body: JSON.stringify(geometry),
    contentType: "application/json",
  });
  await expect(diagram.locator('[data-element-id="Invoice"].djs-shape')).toBeVisible();
  await test.info().attach("real-generated-bpmn-de", {
    body: await owner.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("an admin's Verbindung prüfen reaches the provider through the real SDK and names the model", async ({
  page,
}) => {
  // The real route and the bundled SDK against the stand-in provider, which answers the
  // token count the check sends. One press: the install's rate limit admits one per 10 seconds.
  const before = (await mockState(admin)).requests.length;
  const current = AiSettingsResponse.parse(await (await admin.get("/api/v1/admin/ai")).json());
  await page.goto("/admin/ai-settings");
  const key = page
    .getByRole("heading", { level: 2, name: t("admin.aiSettings.key"), exact: true })
    .locator("xpath=ancestor::section[1]");
  await key.getByRole("button", { name: t("admin.aiSettings.check.action"), exact: true }).click();
  const answer = key.getByRole("status");
  await expect(answer).toContainText(t("admin.aiSettings.check.outcome.ok.chip"));
  await expect(answer).toContainText(
    t("admin.aiSettings.check.outcome.ok.text", { model: current.settings.model }),
  );
  const wire = await mockState(admin);
  // One token count and no generation: the script's cursor stays where the turn left it.
  expect(wire.requests).toHaveLength(before + 1);
  expect(wire.cursor).toBe(3);
  expect(wire.requests.at(-1)).toEqual({
    path: "/v1/messages/count_tokens",
    body: {
      model: current.settings.model,
      thinking: { type: "adaptive" },
      output_config: { effort: current.settings.effort },
      messages: [{ role: "user", content: "Connection check." }],
    },
  });
  // The check used no interview budget and is in the audit log with its outcome.
  const after = AiSettingsResponse.parse(await (await admin.get("/api/v1/admin/ai")).json());
  expect(after.usage).toEqual(current.usage);
  const log = await admin.get("/api/v1/admin/audit?type=ai-connection-check&limit=1");
  expect(log.status(), await log.text()).toBe(200);
  expect((await log.json()).events[0]).toMatchObject({
    type: "ai-connection-check",
    aiCheck: { outcome: "ok" },
  });
});

test("live own capability refuses foreign writes, workspace access and API-token authentication", async ({
  playwright,
}) => {
  const current = await state();
  const denied = await owner.request.post(`/api/v1/interviews/${invitation.id}/draft`, {
    data: CorrectInterviewDraftRequest.parse({
      writer,
      revision: current.session?.revision,
      requestId: randomUUID(),
      operations: [
        { op: "addRole", department: "org:einkauf", id: `${run}_foreign`, name: "Must not exist" },
      ],
    }),
  });
  expect(denied.status(), await denied.text()).toBe(403);
  expect((await owner.request.get("/api/v1/refs/main/workspace")).status()).toBe(403);
  expect((await owner.request.get("/api/v1/refs/main/model")).status()).toBe(403);
  const token = await createToken(admin, ["read", "propose", "commit"], { runId: run });
  const bearer = await tokenRequest(playwright, token.token);
  try {
    const read = await bearer.get(`/api/v1/interviews/${invitation.id}`);
    expect(read.status(), await read.text()).toBe(403);
    expect((await read.json()).code).toBe("session_required");
    const turn = await bearer.post(`/api/v1/interviews/${invitation.id}/turn`, {
      data: InterviewTurnRequest.parse({
        writer,
        revision: current.session?.revision,
        requestId: randomUUID(),
        locale: "de",
        text: "Token must not start generation",
      }),
    });
    expect(turn.status(), await turn.text()).toBe(403);
    expect((await turn.json()).code).toBe("session_required");
  } finally {
    await bearer.dispose();
  }
  expect((await mockState(admin)).cursor).toBe(3);
});

test("AI-off consent submits once; a lost real response and original-payload retry recover one receipt", async () => {
  // It waits once for the server's real 60-second writer lease to lapse (#394): no clock moves it.
  test.slow();
  expect((await settings(false)).availability).toBe("disabled");
  await owner.reload();
  const readonly = owner.waitForResponse(
    (response) =>
      response.url().endsWith(`/interviews/${invitation.id}/review/writer`) &&
      response.request().method() === "POST",
  );
  await owner
    .getByRole("button", { name: t("interview.participant.continue"), exact: true })
    .click();
  expect(InterviewWriterResponse.parse(await (await readonly).json()).writable).toBe(false);
  await expect(owner.getByText(t("interview.participant.otherTab"), { exact: true })).toBeVisible();
  await owner
    .getByRole("button", { name: t("interview.participant.takeover"), exact: true })
    .click();
  const dialog = owner.getByRole("dialog", {
    name: t("interview.participant.takeoverTitle"),
    exact: true,
  });
  const takingOver = owner.waitForResponse(
    (response) =>
      response.url().endsWith(`/interviews/${invitation.id}/review/writer`) &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: t("interview.participant.takeover"), exact: true })
    .click();
  const acquired = InterviewWriterResponse.parse(await (await takingOver).json());
  expect(acquired.writable).toBe(true);
  if (!acquired.writer) throw new Error("No actual AI-off review writer after explicit takeover");
  writer = acquired.writer;
  await expect(dialog).toBeHidden();
  await owner
    .getByRole("button", { name: t("interview.confirmation.review"), exact: true })
    .click();
  await expect(owner.getByText(t("interview.confirmation.gate"), { exact: true })).toBeVisible();
  // #394: the consent box, „Zurück“ and „Absenden“ stand in a bar at the foot of the window.
  const consent = owner.getByRole("checkbox", {
    name: t("interview.confirmation.consent"),
    exact: true,
  });
  await expect(consent).toBeInViewport();
  await expect(
    owner.getByRole("button", { name: t("interview.confirmation.send"), exact: true }),
  ).toBeInViewport();
  // The tab sleeps past its lease: no heartbeat reaches the server, and no other tab takes over.
  const heartbeat = `**/api/v1/interviews/${invitation.id}/heartbeat`;
  await owner.route(heartbeat, (route) => route.abort("failed"));
  await expect
    .poll(
      async () => {
        const lease = (await state()).session?.leaseExpiresAt;
        return typeof lease === "string" && Date.parse(lease) + 1_000 < Date.now();
      },
      { timeout: 100_000, intervals: [2_000] },
    )
    .toBe(true);
  // Coming back renews the lapsed lease of the same writer: the confirmation stays, and the
  // participant ticks and sends at once, without „Fortsetzen“ or a pause.
  await owner.unroute(heartbeat);
  const renewed = owner.waitForResponse(
    (response) =>
      response.url().endsWith(`/interviews/${invitation.id}/heartbeat`) &&
      response.request().method() === "POST",
  );
  await owner.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  expect((await renewed).status()).toBe(200);
  const renewedSession = (await state()).session;
  expect(renewedSession?.generation).toBe(writer.generation);
  expect(Date.parse(renewedSession?.leaseExpiresAt ?? "")).toBeGreaterThan(Date.now());
  await expect(owner.getByText(t("interview.participant.otherTab"), { exact: true })).toBeHidden();
  await expect(
    owner.getByRole("button", { name: t("interview.participant.continue"), exact: true }),
  ).toBeHidden();
  await consent.check();
  let dropped = false;
  await owner.route(`**/api/v1/interviews/${invitation.id}/submit`, async (route) => {
    submitted = SubmitInterviewRequest.parse(route.request().postDataJSON());
    const response = await route.fetch();
    expect(response.status(), await response.text()).toBe(200);
    const result = InterviewSubmission.parse(await response.json());
    if (result.state !== "submitted") throw new Error(`Actual submit ${result.state}`);
    receipt = result;
    pendingProposal = result.proposalNumber;
    originalHead = result.commit;
    dropped = true;
    await route.abort("failed");
  });
  await owner.getByRole("button", { name: t("interview.confirmation.send"), exact: true }).click();
  await expect.poll(() => dropped).toBe(true);
  await owner.unroute(`**/api/v1/interviews/${invitation.id}/submit`);
  await owner.reload();
  await expect(
    owner.getByRole("heading", { name: t("interview.confirmation.sent"), exact: true }),
  ).toBeVisible();
  const canonical = await owner.request.get(`/api/v1/interviews/${invitation.id}/submission`);
  expect(InterviewSubmission.parse(await canonical.json())).toEqual(receipt);
  const duplicate = await owner.request.post(`/api/v1/interviews/${invitation.id}/submit`, {
    data: submitted,
  });
  expect(duplicate.status(), await duplicate.text()).toBe(200);
  expect(InterviewSubmission.parse(await duplicate.json())).toEqual(receipt);
  expect((await mockState(admin)).cursor).toBe(3);
  expect((await state()).session).toBeNull();
  const refused = await owner.request.post(`/api/v1/interviews/${invitation.id}/draft`, {
    data: CorrectInterviewDraftRequest.parse({
      writer,
      revision: submitted.revision,
      requestId: randomUUID(),
      operations: [{ op: "updateRole", role: scenario.role, count: 99 }],
    }),
  });
  expect(refused.status()).toBe(403);
});

test("Expert Rückfrage reaches the English scoped owner; a reply restores no file rights", async () => {
  await signIn(expert, "expert", `/r/main/review/proposals/${receipt.proposalNumber}`);
  const review = ProposalReview.parse(
    await (await expert.request.get(`/api/v1/proposals/${receipt.proposalNumber}/review`)).json(),
  );
  expect(review.mergeable).toBe(true);
  await expert
    .getByRole("button", { name: t("proposals.actions.requestChanges"), exact: true })
    .click();
  const comment = expert.getByRole("form", {
    name: t("proposals.review.conversation.label"),
    exact: true,
  });
  await comment.getByRole("textbox").fill(`Rückfrage ${run}: Wer führt den Versand aus?`);
  await comment
    .getByRole("button", {
      name: t("proposals.review.conversation.requestChangesSubmit"),
      exact: true,
    })
    .click();
  await expect(
    expert.getByText(`Rückfrage ${run}: Wer führt den Versand aus?`, { exact: true }),
  ).toBeVisible();
  await owner.addInitScript(() => localStorage.setItem("c4v.locale", "en"));
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.emulateMedia({ colorScheme: "dark" });
  await owner.goto(`/interviews/${invitation.id}/proposal`);
  await expect(owner.getByRole("navigation")).toHaveCount(0);
  await expect(
    owner.getByText(`Rückfrage ${run}: Wer führt den Versand aus?`, { exact: true }),
  ).toBeVisible();
  await owner
    .getByRole("textbox", { name: tEn("interview.participant.reply"), exact: true })
    .fill(`Antwort ${run}: Die Logistik übernimmt den Versand.`);
  await owner.getByRole("button", { name: tEn("interview.participant.send"), exact: true }).click();
  await expect(
    owner.getByText(`Antwort ${run}: Die Logistik übernimmt den Versand.`, { exact: true }),
  ).toBeVisible();
  expect((await owner.request.get(`/api/v1/proposals/${receipt.proposalNumber}`)).status()).toBe(
    403,
  );
  expect(
    (
      await owner.request.post(`/api/v1/proposals/${receipt.proposalNumber}/commits`, {
        data: CommitToProposalRequest.parse({
          expectedHead: receipt.commit,
          changes: {
            upsert: [{ path: FILE, content: "// Forbidden participant file change" }],
            delete: [],
          },
          origin: "editor",
        }),
      })
    ).status(),
  ).toBe(403);
  await test.info().attach("real-scoped-reply-en-dark-narrow", {
    body: await owner.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("Expert amends through the real editor, then merges the linked diagram with audit evidence", async () => {
  const ref = `proposal/${receipt.proposalNumber}`;
  await expert.goto(editorUrl(FILE, undefined, encodeURIComponent(ref)));
  await expect(tab(expert, FILE)).toHaveAttribute("aria-selected", "true");
  const input = source(expert, FILE);
  await input.focus();
  await expert.keyboard.press("Control+Home");
  await expert.keyboard.insertText(`// Expert checked ${run}\n`);
  await expect(viewLine(expert, new RegExp(`Expert.checked.${run}`))).toHaveCount(1);
  await expert.keyboard.press("Control+s");
  await saveFromDialog(expert, [FILE], ref);
  const detail = ProposalDetail.parse(
    await (await expert.request.get(`/api/v1/proposals/${receipt.proposalNumber}`)).json(),
  );
  expect(detail.head).not.toBe(originalHead);
  await expert.goto(`/r/main/review/proposals/${receipt.proposalNumber}`);
  await confirmMerge(expert);
  await expect(
    expert.getByText(t("proposals.status.merged"), { exact: true }).first(),
  ).toBeVisible();
  const merged = ProposalDetail.parse(
    await (await expert.request.get(`/api/v1/proposals/${receipt.proposalNumber}`)).json(),
  );
  expect(merged.status).toBe("merged");
  pendingProposal = undefined;
  const workspace = WorkspaceResponse.parse(
    await (await admin.get("/api/v1/refs/main/workspace")).json(),
  );
  expect(workspace.files.find((file) => file.path === FILE)?.content).toContain(
    `Expert checked ${run}`,
  );
  expect(workspace.files.find((file) => file.path === FILE)?.content).toContain(scenario.processId);
  expect(workspace.files.find((file) => file.path === generatedPath)?.content).toContain(
    'id="Invoice"',
  );
  const interviewAudit = await auditFor(admin, { runId: run, origin: "interview" });
  expect(interviewAudit).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        ref: `proposal/${receipt.proposalNumber}`,
        actor: expect.objectContaining({ displayName: OIDC_USERS.invitee.name }),
      }),
    ]),
  );
  const mergeAudit = await auditFor(admin, { runId: run, origin: "merge" });
  expect(mergeAudit).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        ref: "main",
        actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
      }),
    ]),
  );
  await owner.reload();
  await expect(owner.getByRole("textbox")).toHaveCount(0);
  expect((await owner.request.get(`/api/v1/interviews/${invitation.id}/proposal`)).status()).toBe(
    403,
  );
  const retry = await owner.request.get(`/api/v1/interviews/${invitation.id}/submission`);
  expect(InterviewSubmission.parse(await retry.json())).toEqual(receipt);
});

test("revocation refuses an existing live invitation without starting another provider call", async () => {
  expect((await settings(true)).aiAvailable).toBe(true);
  const created = await admin.post("/api/v1/interview-invitations", {
    data: { userId: identity.user.id, department: "org:vertrieb" },
  });
  expect(created.status(), await created.text()).toBe(201);
  const revoked = InterviewInvitationResponse.parse(await created.json()).invitation;
  const cancelled = await admin.post(`/api/v1/interviews/${revoked.id}/cancel`);
  expect(cancelled.status(), await cancelled.text()).toBe(200);
  expect(
    (
      await owner.request.post(`/api/v1/interviews/${revoked.id}/begin`, {
        data: { noticeVersion: "7" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await owner.request.post(`/api/v1/interviews/${revoked.id}/writer`, {
        data: { takeover: false },
      })
    ).status(),
  ).toBe(403);
  expect((await mockState(admin)).cursor).toBe(3);
});
