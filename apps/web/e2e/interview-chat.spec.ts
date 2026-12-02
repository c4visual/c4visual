// Built SPA/CSP + real OIDC identities; only interview transport DTOs are intercepted.
// The shared fixture runs the actual compiler/edit/BPMN pipeline. These checks prove browser
// rendering, keyboard, consent and scoped navigation, not provider quality or durable submission.
import {
  AcquireInterviewWriterRequest,
  ConfirmInterviewRequest,
  CorrectInterviewDraftRequest,
  InterviewConfirmation,
  InterviewDraftResponse,
  InterviewHeartbeatResponse,
  InterviewInvitation,
  InterviewSessionResponse,
  InterviewSubmission,
  InterviewWriterRequest,
  InterviewWriterResponse,
  PrepareInterviewConfirmationRequest,
  Session,
  SubmitInterviewRequest,
} from "@c4visual/api-contract";
import { summarizeOperation } from "@c4visual/engine";
import type { Locator, Page, TestInfo } from "@playwright/test";
import {
  CHAT_APPLIED,
  CHAT_OPEN_POINTS,
  CHAT_OPERATIONS,
  CHAT_PREVIEW,
  CHAT_PROCESS_SUMMARIES,
  CHAT_TEXT,
} from "../test/interview-chat-fixture";
import { INTERVIEW_NOTICE, INTERVIEW_STARTED } from "../test/interview-fixtures";
import { type OidcUsername, signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

test.use({ storageState: { cookies: [], origins: [] } });
const ID = "00000000-0000-4000-8000-000000000010";
const PREFIX = `/api/v1/interviews/${ID}`;
const AT = "2026-11-09T00:00:00.000Z";
const LATER = "2026-12-01T00:00:00.000Z";
const WRITER = { token: "a".repeat(43), generation: 1 };
const HISTORY = "Historische Antwort auf Deutsch";
const CORRECTED = "Corrected clerk";
const companyPath = (path: string) =>
  /^\/api\/v1\/(?:refs|model|workspace|proposals)(?:\/|$)/.test(path);
const literal = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

type Recorded = { path: string; method: string; body: unknown };
async function fixture(page: Page) {
  let row: InterviewInvitation | null = null;
  let state: NonNullable<InterviewSessionResponse["session"]> = {
    ...INTERVIEW_STARTED,
    revision: 0,
    generation: 1,
    summaries: [...CHAT_APPLIED.summaries],
    processSummaries: CHAT_PROCESS_SUMMARIES,
    openPoints: [...CHAT_OPEN_POINTS],
    transcript: [{ id: ID, role: "user", text: HISTORY, createdAt: AT, complete: true }],
  };
  let preview = structuredClone(CHAT_PREVIEW);
  let frozen: InterviewConfirmation | null = null;
  const requests: Recorded[] = [];
  const snapshot = () => {
    if (!row) throw new Error("Fixture requires the actual signed-in identity");
    return InterviewSessionResponse.parse({
      invitation: row,
      session: row.status === "submitted" ? null : state,
      aiAvailable: true,
      dataNotice: INTERVIEW_NOTICE,
    });
  };
  await page.route("**/api/v1/interviews**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body: unknown = method === "POST" ? request.postDataJSON() : undefined;
    requests.push({ path, method, body });
    if (path === "/api/v1/interviews")
      return route.fulfill({
        json: { items: row ? [InterviewInvitation.parse(row)] : [], nextCursor: null },
      });
    if (!row) throw new Error("Participant route requested before real identity binding");
    if (path === `${PREFIX}/participation`)
      return route.fulfill({ json: InterviewInvitation.parse(row) });
    if (path === PREFIX && method === "GET") return route.fulfill({ json: snapshot() });
    if (path === `${PREFIX}/writer`) {
      expect(AcquireInterviewWriterRequest.parse(body)).toEqual({ takeover: false });
      return route.fulfill({
        json: InterviewWriterResponse.parse({
          writable: true,
          writer: WRITER,
          leaseExpiresAt: LATER,
        }),
      });
    }
    if (path === `${PREFIX}/resume` || path === `${PREFIX}/heartbeat`) {
      expect(InterviewWriterRequest.parse(body)).toEqual({ writer: WRITER });
      return route.fulfill({
        json: path.endsWith("heartbeat")
          ? InterviewHeartbeatResponse.parse({ leaseExpiresAt: LATER })
          : snapshot(),
      });
    }
    if (path === `${PREFIX}/draft` && method === "GET")
      return route.fulfill({
        json: InterviewDraftResponse.parse({
          revision: state.revision,
          stale: false,
          preview,
          processSummaries: CHAT_PROCESS_SUMMARIES,
        }),
      });
    if (path === `${PREFIX}/draft` && method === "POST") {
      const parsed = CorrectInterviewDraftRequest.parse(body);
      expect(parsed.writer).toEqual(WRITER);
      expect(parsed.revision).toBe(state.revision);
      expect(parsed.operations).toEqual([
        { op: "updateRole", role: "role:sales.clerk", name: CORRECTED, count: 4 },
      ]);
      preview = {
        ...preview,
        elements: preview.elements.map((element) =>
          element.kind === "role" && element.key === "role:sales.clerk"
            ? { ...element, name: CORRECTED, count: 4 }
            : element,
        ),
      };
      state = {
        ...state,
        revision: state.revision + 1,
        summaries: [...state.summaries, ...parsed.operations.map(summarizeOperation)],
      };
      return route.fulfill({
        json: InterviewDraftResponse.parse({
          revision: state.revision,
          stale: false,
          preview,
          processSummaries: CHAT_PROCESS_SUMMARIES,
        }),
      });
    }
    if (path === `${PREFIX}/confirmation/prepare`) {
      expect(PrepareInterviewConfirmationRequest.parse(body)).toEqual({
        writer: WRITER,
        revision: state.revision,
      });
      state = { ...state, revision: state.revision + 1 };
      frozen = InterviewConfirmation.parse({
        id: "00000000-0000-4000-8000-000000000011",
        revision: state.revision,
        baseCommit: "a".repeat(40),
        planHash: preview.planHash,
        confirmationHash: "b".repeat(64),
        createdAt: AT,
        confirmedAt: null,
        summaries: state.summaries,
        openPoints: CHAT_OPEN_POINTS,
        processSummaries: CHAT_PROCESS_SUMMARIES,
        freeText: [{ operationIndex: 2, operation: CHAT_OPERATIONS[2] }],
        preview,
      });
      return route.fulfill({ json: frozen });
    }
    if (path === `${PREFIX}/confirmation`) {
      if (!frozen) throw new Error("No explicit frozen review");
      expect(ConfirmInterviewRequest.parse(body)).toEqual({
        writer: WRITER,
        revision: frozen.revision,
        confirmationId: frozen.id,
        confirmationHash: frozen.confirmationHash,
        accepted: true,
      });
      row = { ...row, status: "confirmed" };
      frozen = InterviewConfirmation.parse({ ...frozen, confirmedAt: AT });
      return route.fulfill({ json: frozen });
    }
    if (path === `${PREFIX}/submit`) {
      if (!frozen?.confirmedAt) throw new Error("No explicit human confirmation");
      expect(SubmitInterviewRequest.parse(body)).toEqual({
        writer: WRITER,
        revision: frozen.revision,
        confirmationId: frozen.id,
        confirmationHash: frozen.confirmationHash,
      });
      row = {
        ...row,
        status: "submitted",
        proposal: { number: 7, status: "open", changesRequested: false, canRead: true },
      };
      return route.fulfill({
        json: InterviewSubmission.parse({
          state: "submitted",
          attemptId: "00000000-0000-4000-8000-000000000012",
          proposalNumber: 7,
          commit: "c".repeat(40),
        }),
      });
    }
    throw new Error(`Unexpected intercepted interview request: ${method} ${path}`);
  });
  return {
    requests,
    bind: (userId: string) => {
      row = InterviewInvitation.parse({
        id: ID,
        userId,
        department: "org:sales",
        departmentName: "Sales",
        status: "active",
        invitedBy: null,
        createdAt: AT,
        updatedAt: AT,
        expiresAt: LATER,
        lastParticipantActivityAt: AT,
        proposal: null,
      });
    },
    frozen: () => frozen,
  };
}
async function screenshot(page: Page, info: TestInfo, filename: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: info.outputPath(filename), fullPage: true });
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  for (const field of await page.locator("button:not([data-bpmn-id]), input, textarea").all()) {
    if (!(await field.isVisible())) continue;
    const box = await field.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.x ?? 0).toBeGreaterThanOrEqual(-1);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
      (page.viewportSize()?.width ?? 1440) + 1,
    );
  }
}
async function diagramMetrics(diagram: Locator) {
  return diagram
    .locator('[data-element-id="Capture"] .djs-label')
    .first()
    .evaluate((element) => {
      const label = element as SVGGraphicsElement;
      const matrix = label.getScreenCTM();
      const box = label.getBoundingClientRect();
      const host = label.closest(".djs-container")?.getBoundingClientRect();
      if (!matrix || !host) throw new Error("Missing actual rendered BPMN geometry");
      const scale = Math.hypot(matrix.a, matrix.b);
      return {
        scale,
        font: Number.parseFloat(getComputedStyle(label).fontSize) * scale,
        translateX: matrix.e,
        x: box.x,
        y: box.y,
        right: box.right,
        bottom: box.bottom,
        host: { x: host.x, y: host.y, right: host.right, bottom: host.bottom },
      };
    });
}
/** Native SVG coordinates distinguish real diagram pan from HTML focus scrolling. */
async function taskFocusMetrics(diagram: Locator, id: string) {
  return diagram.locator(`button[data-bpmn-id="${id}"]`).evaluate((element) => {
    const host = element.closest(".djs-container");
    const viewport = host?.querySelector<SVGGElement>("svg .viewport");
    const matrix = viewport?.getCTM();
    if (!(host instanceof HTMLElement) || !viewport || !matrix)
      throw new Error("Missing actual BPMN task viewport");
    const box = element.getBoundingClientRect();
    const canvas = host.getBoundingClientRect();
    return {
      transform: viewport.getAttribute("transform"),
      nativeX: matrix.e,
      nativeY: matrix.f,
      scale: Math.hypot(matrix.a, matrix.b),
      focused: document.activeElement === element,
      htmlScroll: { left: host.scrollLeft, top: host.scrollTop },
      box: { x: box.x, y: box.y, right: box.right, bottom: box.bottom },
      canvas: { x: canvas.x, y: canvas.y, right: canvas.right, bottom: canvas.bottom },
    };
  });
}
function taskWithinCanvas(value: Awaited<ReturnType<typeof taskFocusMetrics>>) {
  return (
    value.box.x >= value.canvas.x - 1 &&
    value.box.y >= value.canvas.y - 1 &&
    value.box.right <= value.canvas.right + 1 &&
    value.box.bottom <= value.canvas.bottom + 1
  );
}
async function acceptance(
  page: Page,
  info: TestInfo,
  variant: { locale: "de" | "en"; theme: "light" | "dark"; width: number },
  username: OidcUsername = "invitee",
  send = true,
) {
  const { locale, theme, width } = variant;
  const text = locale === "de" ? t : tEn;
  const label = `${username}-${locale}-${theme}-${width}`;
  await page.addInitScript((value) => localStorage.setItem("c4v.locale", value), locale);
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width, height: 900 });
  const companyReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (companyPath(path)) companyReads.push(path);
  });
  const api = await fixture(page);
  await signIn(page, username, "/interviews");
  const actualIdentity = await page.request.get("/api/v1/identity");
  expect(actualIdentity.ok()).toBe(true);
  const identity = Session.parse(await actualIdentity.json());
  expect(identity.role).toBe(username === "invitee" ? null : "keyuser");
  if (username === "keyuser-vertrieb") expect(identity.departments).toEqual(["org:vertrieb"]);
  api.bind(identity.user.id);
  // A real KeyUser of Vertrieb can separately own this Sales interview. No ordinary Sales role,
  // company grant or renamed compiled model is fabricated by the intercepted invitation.
  await page.reload();
  await page.getByRole("link", { name: text("interview.next.resume"), exact: true }).click();
  await expect(page.getByRole("log")).toContainText(HISTORY);
  await page
    .getByRole("button", { name: text("interview.participant.continue"), exact: true })
    .click();
  const review = page.getByRole("button", {
    name: text("interview.confirmation.review"),
    exact: true,
  });
  await expect(review).toBeEnabled();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const shellCompanyPaths = new Set(companyReads);
  // The keyboard hint beside Send reads as the Interview design draws it, and short at
  // narrow width (InterviewNarrow design); the answer field's description names the visible text.
  const fullKeys = text("interview.answer.keyboard");
  const keys = width < 1024 ? text("interview.answer.keyboardShort") : fullKeys;
  const answerBox = page.getByRole("textbox", {
    name: text("interview.answer.label"),
    exact: true,
  });
  await expect(page.getByText(keys, { exact: true })).toBeVisible();
  await expect(answerBox).toHaveAccessibleDescription(literal(keys));
  if (keys !== fullKeys) {
    await expect(page.getByText(fullKeys, { exact: true })).toBeHidden();
    await expect(answerBox).not.toHaveAccessibleDescription(literal(fullKeys));
  }
  const draftTab = page.getByRole("tab", { name: text("interview.chat.draft"), exact: true });
  const pointsTab = page.getByRole("tab", { name: text("interview.chat.points"), exact: true });
  if (width < 1024) {
    const conversationTab = page.getByRole("tab", {
      name: text("interview.chat.title"),
      exact: true,
    });
    await conversationTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(draftTab).toBeFocused();
    await expect(draftTab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(pointsTab).toBeFocused();
    await expect(pointsTab).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByText("A repeated return needs clarification.", { exact: false }).first(),
    ).toBeVisible();
    await page.keyboard.press("Home");
    await expect(conversationTab).toBeFocused();
    await page.keyboard.press("ArrowRight");
  }
  await expect(page.getByRole("heading", { name: "Clerk", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Assistant role", exact: true })).toBeVisible();
  const localPanel = page
    .getByRole("heading", { name: text("interview.chat.local"), exact: true })
    .locator("xpath=ancestor::section[1]");
  await expect(localPanel.getByRole("heading", { name: "Sales sheet", exact: true })).toBeVisible();
  const process = page
    .getByRole("heading", { name: "Fulfil order", exact: true })
    .locator("xpath=ancestor::section[1]");
  await expect(process).toContainText("Capture order");
  await expect(process).toContainText("Approve order");
  await process.getByText(text("interview.chat.diagram"), { exact: true }).click();
  const diagram = page.getByRole("figure", {
    name: text("interview.chat.diagramLabel", { name: "Fulfil order" }),
    exact: true,
  });
  await expect(diagram.locator('[data-element-id="Capture"].djs-shape')).toBeVisible();
  await expect(diagram.locator('[data-element-id="Choice"].djs-shape')).toBeVisible();
  await expect(diagram.locator('[data-element-id="Clerk"].djs-shape')).toBeVisible();
  await expect(diagram.locator('[data-element-id="Assistant"].djs-shape')).toBeVisible();
  await expect(diagram.locator(".djs-palette")).toHaveCount(0);
  await diagram.scrollIntoViewIfNeeded();
  const initial = await diagramMetrics(diagram);
  expect(initial.font).toBeGreaterThanOrEqual(9);
  expect(initial.x).toBeGreaterThanOrEqual(initial.host.x - 1);
  expect(initial.right).toBeLessThanOrEqual(initial.host.right + 1);
  expect(initial.y).toBeGreaterThanOrEqual(initial.host.y - 1);
  expect(initial.bottom).toBeLessThanOrEqual(initial.host.bottom + 1);
  await expect(diagram.locator(".bjs-powered-by")).toBeVisible();
  await noOverflow(page);
  await screenshot(page, info, `chat-generated-xor-${label}.png`);
  const finishTask = diagram.locator('button[data-bpmn-id="Finish"]');
  const beforeTaskFocus = await taskFocusMetrics(diagram, "Finish");
  expect(beforeTaskFocus.transform).not.toBeNull();
  expect(taskWithinCanvas(beforeTaskFocus)).toBe(false);
  expect(beforeTaskFocus.htmlScroll).toEqual({ left: 0, top: 0 });
  await finishTask.focus();
  await expect(finishTask).toBeFocused();
  const immediatelyFocused = await taskFocusMetrics(diagram, "Finish");
  expect(immediatelyFocused.scale).toBeCloseTo(beforeTaskFocus.scale, 10);
  await info.attach("offscreen-task-focus-prerequisites", {
    body: JSON.stringify({ beforeTaskFocus, immediatelyFocused }),
    contentType: "application/json",
  });
  await expect
    .poll(async () => (await taskFocusMetrics(diagram, "Finish")).transform)
    .not.toBe(beforeTaskFocus.transform);
  await expect
    .poll(async () => {
      const value = await taskFocusMetrics(diagram, "Finish");
      return value.nativeX !== beforeTaskFocus.nativeX || value.nativeY !== beforeTaskFocus.nativeY;
    })
    .toBe(true);
  await expect
    .poll(async () => taskWithinCanvas(await taskFocusMetrics(diagram, "Finish")))
    .toBe(true);
  const afterTaskFocus = await taskFocusMetrics(diagram, "Finish");
  expect(afterTaskFocus.scale).toBeCloseTo(beforeTaskFocus.scale, 10);
  expect(afterTaskFocus.htmlScroll).toEqual(beforeTaskFocus.htmlScroll);
  await expect(finishTask).toBeFocused();
  const captureTask = diagram.locator('button[data-bpmn-id="Capture"]');
  await captureTask.focus();
  await expect(captureTask).toBeFocused();
  await expect
    .poll(async () => taskWithinCanvas(await taskFocusMetrics(diagram, "Capture")))
    .toBe(true);
  expect((await taskFocusMetrics(diagram, "Capture")).scale).toBeCloseTo(initial.scale, 10);
  expect((await taskFocusMetrics(diagram, "Capture")).htmlScroll).toEqual(
    beforeTaskFocus.htmlScroll,
  );
  const zoomIn = diagram.getByRole("button", { name: text("canvas.controls.zoomIn"), exact: true });
  const zoomOut = diagram.getByRole("button", {
    name: text("canvas.controls.zoomOut"),
    exact: true,
  });
  const fit = diagram.getByRole("button", { name: text("canvas.controls.fitView"), exact: true });
  await zoomIn.focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await diagramMetrics(diagram)).scale)
    .toBeGreaterThan(initial.scale);
  const enlarged = await diagramMetrics(diagram);
  await zoomOut.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await diagramMetrics(diagram)).scale).toBeLessThan(enlarged.scale);
  await fit.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await diagramMetrics(diagram)).scale).toBeLessThan(initial.scale);
  const fitted = await diagramMetrics(diagram);
  await diagram.locator(".djs-container > svg").focus();
  await page.keyboard.press("Control+ArrowRight");
  await expect
    .poll(async () => (await diagramMetrics(diagram)).translateX)
    .not.toBe(fitted.translateX);
  await page.keyboard.press("Control+ArrowLeft");
  await expect
    .poll(async () => Math.abs((await diagramMetrics(diagram)).translateX - fitted.translateX))
    .toBeLessThan(1);
  await zoomIn.focus();
  for (let step = 0; step < 20 && (await diagramMetrics(diagram)).font < 9; step++)
    await page.keyboard.press("Enter");
  expect((await diagramMetrics(diagram)).font).toBeGreaterThanOrEqual(9);
  await info.attach("actual-bpmn-viewport-metrics", {
    body: JSON.stringify({ initial, enlarged, fitted, beforeTaskFocus, afterTaskFocus }),
    contentType: "application/json",
  });
  const edit = page.getByRole("button", {
    name: text("interview.chat.editNamed", { name: "Clerk" }),
    exact: true,
  });
  await edit.click();
  const dialog = page.getByRole("dialog", {
    name: text("interview.chat.correctionTitle"),
    exact: true,
  });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(edit).toBeFocused();
  await edit.click();
  await dialog
    .getByRole("textbox", { name: text("interview.chat.name"), exact: true })
    .fill(CORRECTED);
  await dialog
    .getByRole("spinbutton", { name: text("interview.chat.count"), exact: true })
    .fill("4");
  await noOverflow(page);
  await screenshot(page, info, `role-correction-${label}.png`);
  await dialog.getByRole("button", { name: text("interview.chat.save"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: CORRECTED, exact: true })).toBeVisible();
  expect(
    api.requests.filter(
      (request) => request.path === `${PREFIX}/draft` && request.method === "POST",
    ),
  ).toHaveLength(1);
  await expect(review).toBeEnabled();
  await review.click();
  await expect(
    page.getByRole("heading", { name: text("interview.confirmation.title"), exact: true }),
  ).toBeFocused();
  const checkbox = page.getByRole("checkbox", {
    name: text("interview.confirmation.consent"),
    exact: true,
  });
  const sendButton = page.getByRole("button", {
    name: text("interview.confirmation.send"),
    exact: true,
  });
  await expect(checkbox).not.toBeChecked();
  await expect(sendButton).toBeDisabled();
  expect(
    api.requests.filter(
      (request) => request.path === `${PREFIX}/confirmation` || request.path === `${PREFIX}/submit`,
    ),
  ).toEqual([]);
  expect(
    api.frozen()?.preview.elements.find((element) => element.key === "role:sales.clerk")?.name,
  ).toBe(CORRECTED);
  await expect(
    page.getByText(text("interview.confirmation.freeText"), { exact: true }),
  ).toBeVisible();
  await page.getByText(text("interview.confirmation.showFreeText"), { exact: true }).click();
  expect(await page.locator("pre").textContent()).toBe(CHAT_TEXT);
  await expect(page.locator("pre script, pre textarea, pre [contenteditable=true]")).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(window, "NOT_EXECUTED"))).toBeUndefined();
  await expect(
    page.getByText("A repeated return needs clarification.", { exact: false }).first(),
  ).toBeVisible();
  await noOverflow(page);
  await screenshot(page, info, `frozen-consent-${label}.png`);
  if (send) {
    await checkbox.focus();
    await page.keyboard.press("Space");
    await expect(checkbox).toBeChecked();
    await expect(sendButton).toBeEnabled();
    await sendButton.click();
    const conversation = page.getByRole("link", {
      name: text("interview.participant.conversation"),
      exact: true,
    });
    await expect(conversation).toHaveAttribute("href", `/interviews/${ID}/proposal`);
    await expect(
      page.getByRole("heading", { name: text("interview.confirmation.sent"), exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: text("interview.participant.proposal", { number: 7 }),
        exact: true,
      }),
    ).toBeVisible();
    expect(
      api.requests.filter((request) => request.path === `${PREFIX}/confirmation`),
    ).toHaveLength(1);
    expect(api.requests.filter((request) => request.path === `${PREFIX}/submit`)).toHaveLength(1);
    await expect(
      page.getByRole("textbox", { name: text("interview.answer.label"), exact: true }),
    ).toHaveCount(0);
    await noOverflow(page);
    await screenshot(page, info, `verified-receipt-${label}.png`);
  }
  expect(api.requests.filter((request) => request.path.endsWith("/turn"))).toEqual([]);
  if (username === "invitee") expect(companyReads).toEqual([]);
  else {
    // Ordinary AppShell reads are real and allowed; the participant flow adds no new company URL.
    expect(companyReads.filter((path) => !shellCompanyPaths.has(path))).toEqual([]);
    expect(
      companyReads.filter(
        (path) =>
          /^\/api\/v1\/proposals(?:\/|$)/.test(path) &&
          (path !== "/api/v1/proposals/activity" || !shellCompanyPaths.has(path)),
      ),
    ).toEqual([]);
  }
}
for (const locale of ["de", "en"] as const)
  for (const theme of ["light", "dark"] as const)
    for (const width of [1440, 390] as const)
      test(`actual generated draft, correction and explicit consent (${locale}-${theme}-${width})`, async ({
        page,
      }, info) => {
        await acceptance(page, info, { locale, theme, width });
      });
test("ordinary scoped KeyUser separately owns a Sales interview and reviews its corrected draft", async ({
  page,
}, info) => {
  await acceptance(
    page,
    info,
    { locale: "en", theme: "light", width: 1440 },
    "keyuser-vertrieb",
    false,
  );
});
