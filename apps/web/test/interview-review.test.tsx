import type { InterviewProposalReview } from "@c4visual/api-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { interviewReviewFixture as interviewEvidence } from "../e2e/support/interview-review";
import {
  interviewEvidenceLabels,
  interviewOperationText,
  interviewPointText,
} from "../src/features/interviews/interview-evidence-text";
import { createI18n } from "../src/i18n";
import { apiErrorResponse, currentPath, json, renderApp, session } from "./helpers";
import { proposalComments, proposalDetail, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";
import { holds, macrotask, queriesSettled, shown } from "./settle";

const ID = "00000000-0000-4000-8000-000000000010";
const VIEWER = "00000000-0000-4000-8000-000000000001";
const HASH = "a".repeat(64);
async function open(
  options: {
    role?: "expert" | "keyuser" | null;
    locale?: "de" | "en";
    scoped?: boolean;
    data?: InterviewProposalReview;
    origin?: "form" | "interview";
    description?: string;
  } = {},
) {
  let denied = false;
  const calls: string[] = [];
  const data = options.data ?? interviewEvidence();
  const proposal = proposalDetail({
    origin: options.origin ?? "interview",
    createdBy: { id: VIEWER, displayName: "Anna Weber" },
    ...(options.description === undefined ? {} : { description: options.description }),
  });
  const ordinary = proposalReviewRoutes({ detail: proposal });
  const refs = reviewRoutes();
  const app = await renderApp({
    url: options.scoped ? `/interviews/${ID}/proposal` : "/r/main/review/proposals/10",
    session: session({
      user: { id: VIEWER, displayName: "Anna Weber" },
      role: options.role === undefined ? "expert" : options.role,
      departments: ["org:vertrieb"],
    }),
    locale: options.locale ?? "de",
    routes: (request) => {
      const path = new URL(request.url, "http://test").pathname;
      calls.push(path);
      if (path === "/api/v1/proposals/10/interview")
        return denied ? apiErrorResponse(403, "forbidden") : json(200, data);
      if (path === `/api/v1/interviews/${ID}/proposal`)
        return denied ? apiErrorResponse(403, "forbidden") : json(200, proposal);
      if (path === `/api/v1/interviews/${ID}/proposal/comments`)
        return denied
          ? apiErrorResponse(403, "forbidden")
          : json(200, { comments: proposalComments() });
      return ordinary.routes(request) ?? refs(request);
    },
  });
  return {
    ...app,
    calls,
    deny: () => {
      denied = true;
    },
  };
}

test.each(["de", "en"] as const)(
  "typed XOR evidence, authored unsupported text and free-text snapshot render literally in %s",
  async (locale) => {
    const app = await open({ locale, role: "keyuser" });
    const region = await screen.findByRole("region", {
      name: locale === "de" ? "Aus dem Interview" : "From the interview",
    });
    await within(region).findByText("Bestellung prüfen");
    expect(region.textContent).toContain("Erster Schreiber");
    expect(region.textContent).toContain("Zweiter Schreiber");
    expect(region.textContent).toContain(
      locale === "de" ? "Datenübergaben bitte mit der IT prüfen" : "Review data handovers with IT",
    );
    expect(region.textContent).not.toContain(
      locale === "de" ? "Keine solche Näherung erkannt" : "No such approximation detected",
    );
    expect(region.textContent).toContain("Nach Freigabe wiederholen <unverändert>");
    expect(region.textContent).not.toContain("Choose");
    expect(region.textContent).not.toContain("Join");
    const caption = within(region).getByText(/Freitext —|Free text —/, { selector: "summary" });
    expect(caption.textContent).not.toContain("departments/vertrieb/notes.c4v");
    await app.user.click(caption);
    expect(region.textContent).toContain("<script>never run</script>");
    expect(region.querySelector("script")).toBeNull();
    expect(region.textContent).toContain(
      locale === "de" ? "Stand dieser Datei" : "This file as it stood",
    );
  },
);

test("KeyUser uses names, hides split IDs, and an unavailable transcript never includes its cached private text", async () => {
  const data = interviewEvidence();
  data.transcript = { state: "restricted" };
  await open({ role: "keyuser", data });
  const region = await screen.findByRole("region", { name: "Aus dem Interview" });
  await within(region).findByText("Bestellung prüfen");
  expect(region.textContent).toContain("Erster Schreiber");
  expect(region.textContent).not.toContain("Choose");
  expect(region.textContent).not.toContain("process:choice");
  expect(region.textContent).not.toContain("Private Interview-Antwort");
  expect(region.textContent).toContain("keinen Zugriff");
});

test("roleless scoped review performs no workspace query and withdraws transcript, reply text and focus on a failed final read", async () => {
  const app = await open({ role: null, scoped: true });
  const region = await screen.findByRole("region", { name: "Aus dem Interview" });
  await within(region).findByText("Bestellung prüfen");
  expect(within(region).getByText(/Freitext —/, { selector: "summary" }).textContent).not.toContain(
    "departments/vertrieb/notes.c4v",
  );
  await app.user.click(
    within(region).getByText("Interview-Transkript (nur lesen)", { selector: "summary" }),
  );
  const summary = within(region).getByText("Interview-Transkript (nur lesen)", {
    selector: "summary",
  });
  summary.focus();
  const reply = screen.getByRole("textbox");
  await app.user.type(reply, "Noch nicht gesendet");
  summary.focus();
  app.deny();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: ["proposals", 10, "interview", VIEWER] }),
  );
  await screen.findByText(/Das Gespräch ist hier nicht verfügbar|nicht mehr zugänglich/);
  await waitFor(() => expect(screen.queryByText("Private Interview-Antwort")).toBeNull());
  expect(screen.queryByRole("textbox")).toBeNull();
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  expect(
    app.calls.filter(
      (path) =>
        path.startsWith("/api/v1/refs") ||
        path === "/api/v1/proposals/10" ||
        path === "/api/v1/proposals/10/review",
    ),
  ).toEqual([]);
  expect(app.queryClient.getQueryData(["proposals", 10, "interview", VIEWER])).toBeUndefined();
});

test("a non-interview proposal makes no interview request", async () => {
  const app = await open({ origin: "form" });
  await screen.findByRole("heading", { level: 1, name: "Messeleads.xlsx im Außendienst" });
  expect(app.calls).not.toContain("/api/v1/proposals/10/interview");
});
test("unavailable retained evidence does not synthesize process facts", async () => {
  const data = interviewEvidence();
  data.evidence = {
    state: "unavailable",
    reason: "evidence_unavailable",
    confirmationHash: HASH,
    planHash: HASH,
    resultHash: HASH,
  };
  data.freeTextFiles = [];
  data.transcript = { state: "pruned" };
  await open({ data });
  const region = await screen.findByRole("region", { name: "Aus dem Interview" });
  await within(region).findByText(/ursprünglichen Interview-Belege können nicht verifiziert/);
  expect(region.textContent).not.toContain("Näherungsweise Analyse");
  expect(region.textContent).toContain(
    "Das Gespräch wurde gelöscht. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag.",
  );
});

test("Expert retains exact split/join/writer identifiers", async () => {
  await open();
  const region = await screen.findByRole("region", { name: "Aus dem Interview" });
  await within(region).findByText("choice");
  expect(region.textContent).toContain("Choose");
  expect(region.textContent).toContain("Join");
  expect(region.textContent).toContain("A, B");
  expect(within(region).getByText(/Freitext —/, { selector: "summary" }).textContent).toContain(
    "departments/vertrieb/notes.c4v",
  );
});

test("participant summaries and generic issues never expose missing technical keys, lane IDs or diagram paths", () => {
  const t = createI18n("de").t;
  const names = { names: {}, parents: {}, steps: {} };
  const summaries = [
    {
      op: "setProcessBpmn",
      params: { process: "process:missing", bpmn: "processes/private_generated.bpmn" },
    },
    {
      op: "setLanePerformer",
      params: {
        process: "process:missing",
        lane: "Private_Lane_42",
        performer: "role:sales.hidden",
      },
    },
    {
      op: "linkStep",
      params: {
        process: "process:missing",
        step: "Private_Task_43",
        system: "element:unavailable",
      },
    },
  ] as const;
  for (const summary of summaries) {
    const text = interviewOperationText(summary, names, "keyuser", t, "de");
    for (const token of [
      "private_generated.bpmn",
      "Private_Lane_42",
      "Private_Task_43",
      "sales.hidden",
      "unavailable",
      "process:missing",
    ])
      expect(text).not.toContain(token);
  }
  const issue = {
    kind: "replan",
    reason: "review_refused",
    path: "departments/private/path.c4v",
    operationIndex: 2,
  } as const;
  const plain = interviewPointText(issue, interviewEvidenceLabels(names, "keyuser", t), t);
  expect(plain).toContain("Klärung");
  expect(plain).toContain("Änderung 3");
  expect(plain).not.toContain("review_refused");
  expect(plain).not.toContain("departments/");
  const technical = interviewPointText(issue, interviewEvidenceLabels(names, "expert", t), t);
  expect(technical).toContain("review_refused");
  expect(technical).toContain(issue.path);
});

test("projection-only denial retains the focused reply reference when the evidence panel was never focused", async () => {
  const app = await open({ role: null, scoped: true });
  const panel = await screen.findByRole("region", { name: "Aus dem Interview" });
  await within(panel).findByText("Bestellung prüfen");
  const reply = screen.getByRole("textbox", { name: "Antwort" });
  await app.user.type(reply, "Only the reply was focused");
  expect(document.activeElement).toBe(reply);
  const previousCalls = app.calls.length;
  app.deny();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: ["proposals", 10, "interview", VIEWER] }),
  );
  const note = await screen.findByText(
    "Das Gespräch ist hier nicht verfügbar. Die Inhalte werden nicht mehr angezeigt.",
  );
  expect(app.calls.slice(previousCalls)).toEqual(["/api/v1/proposals/10/interview"]);
  expect(screen.queryByRole("textbox")).toBeNull();
  // The focus moves after the note renders: wait for it.
  await waitFor(() => expect(document.activeElement).toBe(note.closest("section")?.parentElement));
});

test("multiple participant free-text sections are numbered without hiding authored text", async () => {
  const data = interviewEvidence();
  data.freeTextFiles = [
    {
      path: "departments/vertrieb/notes.c4v",
      text: "Authored path departments/vertrieb/notes.c4v",
      truncated: false,
    },
    { path: "departments/vertrieb/second.c4v", text: "Second section", truncated: false },
  ];
  await open({ role: "keyuser", data });
  const region = await screen.findByRole("region", { name: "Aus dem Interview" });
  const first = await within(region).findByText("Freitextabschnitt 1 — besonders prüfen", {
    selector: "summary",
  });
  const second = within(region).getByText("Freitextabschnitt 2 — besonders prüfen", {
    selector: "summary",
  });
  expect(first.textContent).not.toContain("departments/");
  expect(second.textContent).not.toContain("departments/");
  expect(region.textContent).toContain("Authored path departments/vertrieb/notes.c4v");
});

/** Stored evidence with two named lanes of one process, as in a recorded capture. */
function namedLanes(laneNames = true): InterviewProposalReview {
  const data = interviewEvidence();
  data.names = {
    ...data.names,
    "role:vertrieb.clerk": "Sachbearbeitung",
    "org:vertrieb": "Vertrieb",
  };
  if (data.evidence === null || "state" in data.evidence) throw new Error("No verified evidence");
  data.evidence = {
    ...data.evidence,
    summaries: [
      ...data.evidence.summaries,
      {
        op: "setLanePerformer",
        params: { process: "process:independent", lane: "Lane", performer: "role:vertrieb.clerk" },
      },
      {
        op: "setLanePerformer",
        params: { process: "process:independent", lane: "Ship", performer: "org:vertrieb" },
      },
    ],
    processSummaries: data.evidence.processSummaries.map((summary) =>
      summary.process === "process:independent"
        ? {
            ...summary,
            lanes: 2,
            ...(laneNames
              ? {
                  laneNames: [
                    { id: "Lane", name: "Vertriebsinnendienst" },
                    { id: "Ship", name: "Versand: Zuständigkeit klären" },
                  ],
                }
              : {}),
          }
        : // Another process's lane of the same id never names this one.
          { ...summary, laneNames: [{ id: "Ship", name: "Fremde Lane" }] },
    ),
  };
  return data;
}

test.each([
  [
    "de",
    "ordinary",
    "Vertrieb übernimmt die Lane Versand: Zuständigkeit klären in Getrennte Daten",
  ],
  [
    "en",
    "ordinary",
    "Vertrieb takes over the lane Versand: Zuständigkeit klären in Getrennte Daten",
  ],
  ["de", "scoped", "Vertrieb übernimmt die Lane Versand: Zuständigkeit klären in Getrennte Daten"],
  ["en", "scoped", "Vertrieb takes over the lane Versand: Zuständigkeit klären in Getrennte Daten"],
] as const)(
  "stored lane summaries name each lane by its original label (%s, %s review)",
  async (locale, review, ship) => {
    await open({
      locale,
      role: review === "scoped" ? null : "keyuser",
      scoped: review === "scoped",
      data: namedLanes(),
    });
    const region = await screen.findByRole("region", {
      name: locale === "de" ? "Aus dem Interview" : "From the interview",
    });
    await within(region).findByText(ship);
    within(region).getByText(
      locale === "de"
        ? "Sachbearbeitung übernimmt die Lane Vertriebsinnendienst in Getrennte Daten"
        : "Sachbearbeitung takes over the lane Vertriebsinnendienst in Getrennte Daten",
    );
    expect(region.textContent).not.toContain("Fremde Lane");
    expect(region.textContent).not.toMatch(/ohne verfügbaren Namen|without an available name/);
  },
);

test.each(["de", "en"] as const)(
  "evidence stored before lane labels reads the lane without a name, never a placeholder (%s)",
  (locale) => {
    const t = createI18n(locale).t;
    const data = namedLanes(false);
    if (data.evidence === null || "state" in data.evidence) throw new Error("No verified evidence");
    const { summaries, processSummaries } = data.evidence;
    const texts = summaries
      .filter((summary) => summary.op === "setLanePerformer")
      .map((summary) =>
        interviewOperationText(summary, data, "keyuser", t, locale, processSummaries),
      );
    const nameless = locale === "de" ? "übernimmt eine Lane in" : "takes over a lane in";
    expect(texts).toHaveLength(2);
    for (const text of texts) {
      expect(text).toContain(nameless);
      expect(text).not.toMatch(/ohne verfügbaren Namen|without an available name/);
      expect(text).not.toContain("Fremde Lane");
      expect(text).not.toContain("Ship");
    }
  },
);

test("an Expert keeps the lane's BPMN id; a label never replaces it", () => {
  const t = createI18n("de").t;
  const data = namedLanes();
  if (data.evidence === null || "state" in data.evidence) throw new Error("No verified evidence");
  const ship = data.evidence.summaries.find(
    (summary) => summary.op === "setLanePerformer" && summary.params.lane === "Ship",
  );
  if (ship === undefined) throw new Error("No lane summary");
  const text = interviewOperationText(
    ship,
    data,
    "expert",
    t,
    "de",
    data.evidence.processSummaries,
  );
  expect(text).toContain("Ship");
  expect(text).not.toContain("Versand: Zuständigkeit klären");
});

test("parallel and loop approximations read as their own notices in both locales", () => {
  const names = { names: {}, parents: {}, steps: {} };
  const point = (reason: "parallel_branch_writers" | "loop_writers") =>
    ({
      kind: "approximation",
      reason,
      process: "process:quote",
      split: "Loop_Split",
      join: "Loop_Join",
      data: "data:order",
      writers: ["Draft"],
    }) as const;
  for (const [locale, parallel, loop] of [
    ["de", "Alle laufen", "nächsten Durchlauf"],
    ["en", "All of them run", "next pass"],
  ] as const) {
    const t = createI18n(locale).t;
    const labels = interviewEvidenceLabels(names, "expert", t);
    expect(interviewPointText(point("parallel_branch_writers"), labels, t)).toContain(parallel);
    const text = interviewPointText(point("loop_writers"), labels, t);
    expect(text).toContain(loop);
    expect(text).toContain("Loop_Split");
  }
});

test.each([
  ["de", "Aus dem Interview", "Schwerpunkt der Einladung", "Prozesse prüfen"],
  ["en", "From the interview", "Focus of the invitation", "Process review"],
] as const)(
  "the review shows the invitation's focus read-only (%s, ADR-0017 2026-11-17)",
  async (locale, panel, heading, area) => {
    const data = {
      ...interviewEvidence(),
      focus: {
        areas: ["process-review" as const],
        note: "Bitte vor allem die Angebotskalkulation",
      },
    };
    await open({ locale, data });
    const region = await screen.findByRole("region", { name: panel });
    const title = await within(region).findByRole("heading", { name: heading });
    const section = title.closest("section");
    if (!section) throw new Error("No focus section");
    expect(within(section).getByText(area)).toBeTruthy();
    expect(within(section).getByText("Bitte vor allem die Angebotskalkulation")).toBeTruthy();
    expect(within(section).queryByRole("button")).toBeNull();
  },
);

test("a review without a focus shows no focus section", async () => {
  await open({ role: "keyuser" });
  const region = await screen.findByRole("region", { name: "Aus dem Interview" });
  await within(region).findByText("Bestellung prüfen");
  expect(within(region).queryByRole("heading", { name: "Schwerpunkt der Einladung" })).toBeNull();
});

/** The description an interview proposal is created with (`interview-submit.ts`). */
const CREATED_DESCRIPTION = "Interview e43089b1-f8dd-4ba2-aa89-f24fe715b459\nDepartment: vertrieb";

test.each([
  ["de", "keyuser"],
  ["en", "keyuser"],
  ["de", "expert"],
] as const)(
  "an interview proposal's created description reads as words with department, date and focus (%s, %s)",
  async (locale, role) => {
    const data = interviewEvidence();
    data.focus = { areas: ["process-review", "tools-and-spreadsheets"], note: "" };
    await open({ locale, role, data, description: CREATED_DESCRIPTION });
    const region = await screen.findByRole("region", {
      name: locale === "de" ? "Beschreibung" : "Description",
    });
    await within(region).findByText(
      locale === "de"
        ? /^Vorschlag aus dem Interview mit Vertrieb vom \S+\.$/
        : /^Proposal from the interview with Vertrieb on .+\.$/,
    );
    await within(region).findByText(
      locale === "de"
        ? "Schwerpunkt: Prozesse prüfen, Werkzeuge und Excel-Dateien."
        : "Focus: Process review, Tools and spreadsheets.",
      { exact: false },
    );
    expect(region.textContent).not.toContain("Department:");
    if (role === "expert")
      within(region).getByText("Interview e43089b1-f8dd-4ba2-aa89-f24fe715b459");
    else expect(region.textContent).not.toContain("e43089b1");
  },
);

type OpenedReview = Awaited<ReturnType<typeof open>>;
const REVIEW_PATH = "/r/main/review/proposals/10";
const LIST_PATH = "/r/main/review/proposals";

/** The interview review's query in the cache, if it is there. */
function cachedReview(app: OpenedReview) {
  return app.queryClient.getQueryCache().find({ queryKey: ["proposals", 10, "interview", VIEWER] });
}

/** Leaves the review for the proposal list, or comes back, and waits for that page's answers. */
async function go(app: OpenedReview, path: string) {
  await act(async () => app.router.history.push(path));
  await holds(() => currentPath(app.router) === path);
  await queriesSettled(app.queryClient);
}

/** An interview review whose description reads the focus: both observers of the query mounted. */
async function openWithDescription(): Promise<OpenedReview> {
  const data = interviewEvidence();
  data.focus = { areas: ["process-review"], note: "" };
  const app = await open({ data, description: CREATED_DESCRIPTION });
  const description = await screen.findByRole("region", { name: "Beschreibung" });
  await within(description).findByText("Schwerpunkt: Prozesse prüfen.", { exact: false });
  expect(screen.getByRole("region", { name: "Aus dem Interview" }).textContent).toContain(
    "Private Interview-Antwort",
  );
  return app;
}

test("the transcript leaves the cache with the review, also when the description read its focus", async () => {
  const app = await openWithDescription();
  expect(cachedReview(app)?.state.data).toBeDefined();

  await go(app, LIST_PATH);
  await macrotask();
  expect(document.body.textContent).not.toContain("Private Interview-Antwort");
  expect(cachedReview(app)).toBeUndefined();
});

test("the description's focus line leaves with the evidence when a poll is refused on the open review", async () => {
  const app = await openWithDescription();
  const description = screen.getByRole("region", { name: "Beschreibung" });
  app.deny();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: ["proposals", 10, "interview", VIEWER] }),
  );
  await shown(() => screen.queryByText("Diese Interview-Details sind nicht mehr zugänglich."));
  await queriesSettled(app.queryClient);
  await macrotask();
  expect(document.body.textContent).not.toContain("Private Interview-Antwort");
  expect(description.isConnected).toBe(true);
  expect(description.textContent).toContain("Vorschlag aus dem Interview mit");
  expect(description.textContent).not.toContain("Schwerpunkt:");
  expect(cachedReview(app)?.state.data).toBeUndefined();
});

test("a review opened again after access was revoked never renders the transcript it showed before", async () => {
  const app = await openWithDescription();
  await go(app, LIST_PATH);
  app.deny();
  let rendered = false;
  const observer = new MutationObserver(() => {
    rendered ||= document.body.textContent?.includes("Private Interview-Antwort") ?? false;
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  try {
    await go(app, REVIEW_PATH);
    await shown(() => screen.queryByText("Diese Interview-Details sind nicht mehr zugänglich."));
  } finally {
    observer.disconnect();
  }
  expect(rendered).toBe(false);
  expect(document.body.textContent).not.toContain("Private Interview-Antwort");
  expect(document.body.textContent).not.toContain("Schwerpunkt: Prozesse prüfen.");
  expect(cachedReview(app)?.state.data).toBeUndefined();
});

test("a process interview's review names its process and marks operations on another process (ADR-0017, 2026-12-12)", async () => {
  const base = interviewEvidence();
  const evidence = base.evidence;
  if (evidence === null || "state" in evidence) throw new Error("No evidence");
  const data: InterviewProposalReview = {
    ...base,
    process: "process:choice",
    evidence: {
      ...evidence,
      summaries: [
        {
          op: "linkStep",
          params: { process: "process:choice", step: "A", system: "element:erp" },
        },
        {
          op: "linkStep",
          params: { process: "process:independent", step: "C", system: "element:erp" },
        },
        {
          op: "addRole",
          params: { department: "org:vertrieb", id: "clerk", name: "Sachbearbeitung" },
        },
      ],
    },
  };
  await open({ data });
  const region = await screen.findByRole("region", { name: "Aus dem Interview" });
  expect(await within(region).findByText("Interview zum Prozess Bestellung prüfen")).toBeTruthy();
  const items = within(region)
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
  // The operation on another process is marked; the own process's and a role's are not.
  const marked = items.filter((text) => text.endsWith("(außerhalb des Interviewprozesses)"));
  expect(marked).toEqual([
    "Schritt C in independent mit erp verknüpfen (außerhalb des Interviewprozesses)",
  ]);
  expect(items).toContain("Schritt A in choice mit erp verknüpfen");
});
