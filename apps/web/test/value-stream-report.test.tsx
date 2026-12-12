// The AI review report of a value stream in the maturity panel (#397, ADR-0045): who sees
// „KI-Bewertung erstellen“, why it is disabled, the report with its sections, linked elements,
// „veraltet“, „betrifft auch“ and the process interview link, the earlier reports, and a start;
// „Als Vorschlag entwerfen“ on an idea, its draft with the impact on every value stream, and the
// proposal made from it (#399).
import type {
  Session,
  ValueStreamIdeaDraft,
  ValueStreamReport,
  ValueStreamReportSchedulesResponse,
  ValueStreamReportsResponse,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { formatDate, formatDateTime } from "../src/features/account/api-tokens";
import { trendLayout, trendPoints } from "../src/features/process-journey/score-trend";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";

const FILES = new Map<string, string>([
  ["c4visual.json", '{\n  "dslVersion": "0",\n  "defaultLocale": "de"\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [
    "catalog/value-streams.c4v",
    [
      'valueStream o2c "Order-to-Cash" {',
      '  stage auftrag "Auftrag"',
      '  stage versand "Versand"',
      "}",
      'valueStream service "Service" {',
      '  stage annahme "Annahme"',
      "}",
      "",
    ].join("\n"),
  ],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
  [
    "departments/vertrieb/vertrieb.c4v",
    [
      'department vertrieb "Vertrieb" {',
      '  process erfassen "Auftrag erfassen" {',
      "    stage o2c.auftrag",
      "    stage service.annahme",
      "    triggers liefern",
      '    step anlegen "Anlegen" {',
      "      system erp",
      "    }",
      "  }",
      '  process liefern "Liefern" {',
      "    stage o2c.versand",
      '    step packen "Packen"',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

const MAIN = "3333333333333333333333333333333333333333";
const OLDER = "1111111111111111111111111111111111111111";
const compiled = compile(FILES);

async function workspace(files: ReadonlyMap<string, string> = FILES) {
  return {
    result: files === FILES ? await compiled : await compile(files),
    files,
    commit: MAIN,
  };
}

const LATEST: ValueStreamReport = {
  id: "6f1c2a3b-0000-4000-8000-000000000002",
  valueStream: "valueStream:o2c",
  commit: OLDER,
  locale: "de",
  promptVersion: "1",
  model: "claude-opus-5-5",
  score: 6.7,
  author: { kind: "user", id: "6f1c2a3b-0000-4000-8000-0000000000aa", name: "Erik Experte" },
  createdAt: "2026-12-12T10:00:00.000Z",
  overall: "Der Wertstrom ist durchgängig, aber Liefern hat kein System.",
  strengths: [
    {
      text: "Auftrag erfassen übergibt sauber an Liefern.",
      dimension: "flow",
      severity: "medium",
      refs: ["process:erfassen", "process:liefern"],
    },
  ],
  weaknesses: [
    {
      text: "Packen läuft ohne System.",
      dimension: "systemSupport",
      severity: "high",
      refs: ["process:liefern", "element:gibt_es_nicht"],
    },
  ],
  ideas: [
    {
      text: "Die Übergabe an Liefern automatisieren.",
      dimension: "flow",
      severity: "low",
      refs: ["process:erfassen"],
      alsoAffects: ["valueStream:service"],
    },
  ],
  tokens: { input: 30000, output: 4000 },
  interviews: [{ process: "process:liefern", startedAt: "2026-12-13T09:00:00.000Z" }],
  drafts: [],
};

const FIRST: ValueStreamReport = {
  ...LATEST,
  id: "6f1c2a3b-0000-4000-8000-000000000001",
  score: 5.9,
  createdAt: "2026-12-01T10:00:00.000Z",
  overall: "Die erste Bewertung.",
  author: { kind: "schedule" },
  interviews: [],
};

function summary(report: ValueStreamReport) {
  const {
    overall: _o,
    strengths: _s,
    weaknesses: _w,
    ideas: _i,
    tokens: _t,
    interviews: _n,
    drafts: _d,
    ...rest
  } = report;
  return rest;
}

function reports(
  start: ValueStreamReportsResponse["start"] = { availability: "available", blocked: null },
): ValueStreamReportsResponse {
  return {
    valueStream: "valueStream:o2c",
    mainCommit: MAIN,
    reports: [summary(LATEST), summary(FIRST)],
    latest: LATEST,
    start,
  };
}

interface Server {
  readonly requests: ApiRequest[];
  readonly routes: (request: ApiRequest) => Promise<Response | undefined> | undefined;
}

function server(
  list: ValueStreamReportsResponse,
  create?: (request: ApiRequest) => Promise<Response>,
  schedules: ValueStreamReportSchedulesResponse = { schedules: [], active: true, mail: true },
): Server {
  const requests: ApiRequest[] = [];
  let scheduled = schedules;
  return {
    requests,
    routes: (request) => {
      if (request.url === "/api/v1/admin/value-stream-report-schedules") {
        requests.push(request);
        if (request.method === "PUT") {
          const body = request.body as { valueStream: string; weekday: number | null };
          const schedule =
            body.weekday === null
              ? null
              : {
                  valueStream: body.valueStream,
                  weekday: body.weekday,
                  updatedAt: "2026-12-12T12:00:00.000Z",
                  nextRunAt: "2026-12-14T00:00:00.000Z",
                  lastRun: null,
                };
          scheduled = {
            ...scheduled,
            schedules: schedule === null ? [] : [schedule as never],
          };
          return Promise.resolve(json(200, { schedule }));
        }
        return Promise.resolve(json(200, scheduled));
      }
      if (!request.url.startsWith("/api/v1/value-stream-reports")) return undefined;
      requests.push(request);
      if (request.method === "POST") return create?.(request) ?? Promise.resolve(undefined);
      if (request.url.startsWith("/api/v1/value-stream-reports?"))
        return Promise.resolve(json(200, list));
      if (request.url === `/api/v1/value-stream-reports/${FIRST.id}`)
        return Promise.resolve(json(200, FIRST));
      return Promise.resolve(undefined);
    },
  };
}

async function openPanel(
  role: Session["role"],
  api: Server,
  options: { readonly aiAvailable?: boolean; readonly files?: ReadonlyMap<string, string> } = {},
) {
  const app = await renderApp({
    url: "/r/main/process",
    workspace: await workspace(options.files),
    session: session({ role, aiAvailable: options.aiAvailable ?? true }),
    routes: api.routes,
  });
  await app.user.click(await screen.findByRole("button", { name: /^Reifegrad/ }));
  const panel = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
  const section = await waitFor(() => {
    const found = panel.querySelector("[data-value-stream-report]") as HTMLElement | null;
    if (found?.querySelector("[data-report]") == null) throw new Error("no report yet");
    return found;
  });
  return { ...app, panel, section };
}

describe("the AI review report of a value stream", () => {
  test("an Expert reads the newest report: sections, linked elements, „veraltet“, „betrifft auch“, interviews", async () => {
    const api = server(reports());
    const { section } = await openPanel("expert", api);
    expect(api.requests[0]?.url).toBe("/api/v1/value-stream-reports?valueStream=valueStream%3Ao2c");
    const start = within(section).getByRole("button", { name: "KI-Bewertung erstellen" });
    expect((start as HTMLButtonElement).disabled).toBe(false);
    expect(section.textContent).toContain(
      "Der Wertstrom ist durchgängig, aber Liefern hat kein System.",
    );
    expect(within(section).getByText("Stand 1111111 von main", { exact: false })).toBeTruthy();
    // main has moved since the report's commit.
    expect(section.querySelector("[data-report-stale]")?.textContent).toBe("veraltet");
    expect(
      within(section)
        .getAllByRole("heading", { level: 5 })
        .map((heading) => heading.textContent),
    ).toEqual(["Stärken", "Schwächen", "Ideen"]);
    const weakness = section.querySelector(
      '[data-report-section="weaknesses"] [data-report-point]',
    ) as HTMLElement;
    expect(weakness.textContent).toContain("Packen läuft ohne System.");
    expect(weakness.textContent).toContain("Systemunterstützung · hoch");
    expect(within(weakness).getByRole("link", { name: "Liefern" }).getAttribute("href")).toBe(
      "/r/main/process/liefern",
    );
    // A key the model does not have is plain text, not a link.
    expect(within(weakness).queryByRole("link", { name: "element:gibt_es_nicht" })).toBeNull();
    // Experts get the interview link of #400, and see that one was started after the report.
    const interview = within(weakness).getByRole("link", {
      name: "Interview zu diesem Prozess: Liefern",
    });
    expect(interview.getAttribute("href")).toBe(
      "/r/main/review/interviews?inviteDepartment=org%3Avertrieb&inviteProcess=process%3Aliefern",
    );
    expect(
      weakness.querySelector('[data-report-interview-started="process:liefern"]')?.textContent,
    ).toBe(`Interview gestartet am ${formatDate("de", "2026-12-13T09:00:00.000Z")}`);
    // Strengths offer no interview.
    const strength = section.querySelector('[data-report-section="strengths"]') as HTMLElement;
    expect(strength.querySelector("[data-report-interview]")).toBeNull();
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    expect(idea.querySelector("[data-report-also-affects]")?.textContent).toBe(
      "betrifft auch: Service",
    );
  });

  test("the earlier reports are listed with date, score and author, and one opens", async () => {
    const api = server(reports());
    const { section, user } = await openPanel("expert", api);
    const list = section.querySelector("[data-report-list]") as HTMLDetailsElement;
    list.open = true;
    const choices = within(list).getAllByRole("button");
    // Dates in the browser's time zone.
    expect(choices.map((choice) => choice.textContent)).toEqual([
      `${formatDateTime("de", LATEST.createdAt)} · Stand 1111111 · Reifegrad 6,7 · Erik Experte`,
      `${formatDateTime("de", FIRST.createdAt)} · Stand 1111111 · Reifegrad 5,9 · Zeitplan`,
    ]);
    await user.click(choices[1] as HTMLElement);
    await waitFor(() => expect(section.textContent).toContain("Die erste Bewertung."));
    expect(api.requests.some((request) => request.url.endsWith(FIRST.id))).toBe(true);
  });

  test.each([
    [
      { availability: "disabled", blocked: null },
      "disabled",
      "Der KI-Assistent ist ausgeschaltet.",
    ],
    [{ availability: "missing_key", blocked: null }, "missing_key", "kein Schlüssel"],
    [{ availability: "available", blocked: "report_month" }, "report_month", "in diesem Monat"],
  ] as const)("the button is disabled with the reason: %o", async (start, block, reason) => {
    const { section } = await openPanel("admin", server(reports(start)));
    const button = within(section).getByRole("button", { name: "KI-Bewertung erstellen" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    const text = section.querySelector(`[data-report-block="${block}"]`) as HTMLElement;
    expect(text.textContent).toContain(reason);
    expect(button.getAttribute("aria-describedby")).toBe(text.id);
  });

  test("no interview link while AI is off, and none to an archived process (#426)", async () => {
    const off = await openPanel("expert", server(reports()), { aiAvailable: false });
    expect(off.section.querySelector("[data-report-interview]")).toBeNull();
    cleanup();
    const archived = new Map(FILES);
    archived.set(
      "departments/vertrieb/vertrieb.c4v",
      (FILES.get("departments/vertrieb/vertrieb.c4v") as string).replace(
        "    stage o2c.versand\n",
        '    stage o2c.versand\n    properties { lifecycle "end_of_life" }\n',
      ),
    );
    const { section } = await openPanel("expert", server(reports()), { files: archived });
    const weakness = section.querySelector('[data-report-section="weaknesses"]') as HTMLElement;
    expect(within(weakness).getByRole("link", { name: "Liefern" })).toBeTruthy();
    expect(weakness.querySelector("[data-report-interview]")).toBeNull();
  });

  test.each(["viewer", "keyuser"] as const)(
    "a %s reads the report but starts none and gets no interview link",
    async (role) => {
      const { section } = await openPanel(role, server(reports()));
      expect(within(section).queryByRole("button", { name: "KI-Bewertung erstellen" })).toBeNull();
      expect(section.querySelector("[data-report-interview]")).toBeNull();
      expect(section.textContent).toContain("Packen läuft ohne System.");
    },
  );

  test("starting shows the progress, then the reason a limit refused it", async () => {
    let answer!: (response: Response) => void;
    const api = server(
      reports(),
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const { section, user } = await openPanel("expert", api);
    await user.click(within(section).getByRole("button", { name: "KI-Bewertung erstellen" }));
    await waitFor(() => expect(section.querySelector("[data-report-progress]")).not.toBeNull());
    expect(within(section).getByRole("button", { name: "Wird erstellt …" })).toBeTruthy();
    const post = api.requests.find((request) => request.method === "POST");
    expect(post?.body).toEqual({ valueStream: "valueStream:o2c", locale: "de" });
    answer(apiErrorResponse(409, "ai_budget_exhausted", { scope: "report" }));
    await waitFor(() =>
      expect(section.querySelector('[data-report-error="budget"]')?.textContent).toBe(
        "Keine Bewertung: Sie würde die Token-Grenze je Wertstrom-Bewertung überschreiten. Nichts wurde gesendet.",
      ),
    );
  });

  test("a new report replaces the list's newest after it is made", async () => {
    let list = reports();
    const made: ValueStreamReport = {
      ...LATEST,
      id: "6f1c2a3b-0000-4000-8000-000000000003",
      commit: MAIN,
      overall: "Die neue Bewertung.",
    };
    const api = server(list, async () => {
      list = { ...list, latest: made, reports: [summary(made), ...list.reports] };
      return json(200, { report: made, cached: false });
    });
    const routes = api.routes;
    const wrapped: Server = {
      requests: api.requests,
      routes: (request) =>
        request.method === "GET" && request.url.startsWith("/api/v1/value-stream-reports?")
          ? Promise.resolve(json(200, list))
          : routes(request),
    };
    const { section, user } = await openPanel("expert", wrapped);
    await user.click(within(section).getByRole("button", { name: "KI-Bewertung erstellen" }));
    await waitFor(() => expect(section.textContent).toContain("Die neue Bewertung."));
    // Judged on main's commit: not outdated.
    await waitFor(() => expect(section.querySelector("[data-report-stale]")).toBeNull());
  });

  test("a proxy's timeout reloads the list, so a review the server finished shows (#430)", async () => {
    let list = reports();
    const made: ValueStreamReport = {
      ...LATEST,
      id: "6f1c2a3b-0000-4000-8000-000000000004",
      commit: MAIN,
      overall: "Die Bewertung hinter dem Timeout.",
    };
    const api = server(list, async () => {
      // The server goes on and stores the review; the proxy answers 504 meanwhile.
      list = { ...list, latest: made, reports: [summary(made), ...list.reports] };
      return new Response("Gateway Timeout", { status: 504 });
    });
    const routes = api.routes;
    const wrapped: Server = {
      requests: api.requests,
      routes: (request) =>
        request.method === "GET" && request.url.startsWith("/api/v1/value-stream-reports?")
          ? Promise.resolve(json(200, list))
          : routes(request),
    };
    const { section, user } = await openPanel("expert", wrapped);
    await user.click(within(section).getByRole("button", { name: "KI-Bewertung erstellen" }));
    await waitFor(() => expect(section.textContent).toContain("Die Bewertung hinter dem Timeout."));
  });
});

const DRAFT: ValueStreamIdeaDraft = {
  id: "6f1c2a3b-0000-4000-8000-0000000000d1",
  report: LATEST.id,
  idea: 0,
  valueStream: "valueStream:o2c",
  baseCommit: MAIN,
  locale: "de",
  promptVersion: "1",
  model: "claude-opus-5-5",
  author: { kind: "user", id: "6f1c2a3b-0000-4000-8000-0000000000aa", name: "Erik Experte" },
  createdAt: "2026-12-12T11:00:00.000Z",
  status: "ready",
  explanation: "Liefern folgt auf Auftrag erfassen.",
  operations: [{ op: "addFollowUp", process: "process:erfassen", followUp: "process:liefern" }],
  refusal: null,
  preview: {
    baseCommit: MAIN,
    planHash: "plan-hash-0001",
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: { "process:erfassen": "Auftrag erfassen", "process:liefern": "Liefern" },
    parents: {},
    steps: {},
    summaries: [
      { op: "addFollowUp", params: { process: "process:erfassen", followUp: "process:liefern" } },
    ],
    canSubmit: true,
  },
  impact: [
    {
      valueStream: "valueStream:o2c",
      primary: true,
      before: 6.7,
      after: 7.2,
      followUps: { added: [], removed: [], cut: 0 },
      hints: {
        added: [],
        removed: [{ from: "process:erfassen", to: "process:liefern", data: [] }],
        cut: 0,
      },
    },
    {
      valueStream: "valueStream:service",
      primary: false,
      before: null,
      after: null,
      followUps: {
        added: [{ from: "process:erfassen", to: "process:liefern" }],
        removed: [],
        cut: 0,
      },
      hints: { added: [], removed: [], cut: 0 },
    },
  ],
  proposal: null,
  tokens: { input: 30000, output: 1000 },
};

describe("„Als Vorschlag entwerfen“ on an idea (#399)", () => {
  test("an Expert drafts an idea, reads its impact on every value stream and creates the proposal", async () => {
    const list = reports();
    const requests: ApiRequest[] = [];
    const routes = (request: ApiRequest): Promise<Response | undefined> | undefined => {
      if (!request.url.startsWith("/api/v1/value-stream-report")) return undefined;
      requests.push(request);
      if (request.method === "GET") return Promise.resolve(json(200, list));
      if (request.url === `/api/v1/value-stream-reports/${LATEST.id}/drafts`)
        return Promise.resolve(json(200, { draft: DRAFT, cached: false }));
      if (request.url === `/api/v1/value-stream-report-drafts/${DRAFT.id}/proposal`)
        return Promise.resolve(
          json(200, {
            proposal: { number: 12, status: "open" },
            draft: { ...DRAFT, proposal: { number: 12, status: "open" } },
          }),
        );
      return undefined;
    };
    const { section, user } = await openPanel("expert", { requests, routes });
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    // Only ideas offer a draft.
    expect(section.querySelectorAll("[data-idea-draft-start]")).toHaveLength(1);
    await user.click(within(idea).getByRole("button", { name: "Als Vorschlag entwerfen" }));
    const view = await waitFor(() => {
      const found = idea.querySelector('[data-idea-draft-view="ready"]') as HTMLElement | null;
      if (found === null) throw new Error("no draft yet");
      return found;
    });
    expect(requests.find((request) => request.method === "POST")?.body).toEqual({
      idea: 0,
      locale: "de",
    });
    expect(view.textContent).toContain("Liefern folgt auf Auftrag erfassen.");
    // Experts read the operations with the DSL ids, as on the review page.
    expect(view.querySelector("[data-idea-draft-operations]")?.textContent).toBe(
      "liefern als Nachfolger von Prozess erfassen eintragen",
    );
    const o2c = view.querySelector('[data-impact="valueStream:o2c"]') as HTMLElement;
    expect(o2c.textContent).toContain("Reifegrad 6,7 → 7,2");
    expect(o2c.querySelector('[data-impact-edges="hintsRemoved"]')?.textContent).toBe(
      "Entfallende Übergabehinweise: Auftrag erfassen → Liefern",
    );
    expect(o2c.querySelector("[data-impact-also-affects]")).toBeNull();
    const service = view.querySelector('[data-impact="valueStream:service"]') as HTMLElement;
    expect(service.querySelector("[data-impact-also-affects]")?.textContent).toBe(
      "betrifft auch: Service",
    );
    expect(service.textContent).toContain("Reifegrad nicht bewertbar → nicht bewertbar");
    expect(service.querySelector('[data-impact-edges="followUpsAdded"]')?.textContent).toBe(
      "Neue Folgeprozesse: Auftrag erfassen → Liefern",
    );
    await user.click(within(view).getByRole("button", { name: "Vorschlag erstellen" }));
    const link = await within(idea).findByRole("link", { name: "Vorschlag #12 · in Prüfung" });
    expect(link.getAttribute("href")).toBe("/r/main/review/proposals/12");
    expect(requests.find((request) => request.url.endsWith("/proposal"))?.body).toEqual({
      planHash: "plan-hash-0001",
    });
  });

  test("a proxy's timeout on a draft reloads the report, so a draft the server stored shows (#430)", async () => {
    let list = reports();
    const routes = (request: ApiRequest): Promise<Response | undefined> | undefined => {
      if (!request.url.startsWith("/api/v1/value-stream-report")) return undefined;
      if (request.method === "GET") return Promise.resolve(json(200, list));
      if (request.url === `/api/v1/value-stream-reports/${LATEST.id}/drafts`) {
        list = {
          ...list,
          latest: {
            ...LATEST,
            drafts: [{ idea: 0, draft: DRAFT.id, status: "ready", proposal: null }],
          },
        };
        return Promise.resolve(new Response("Gateway Timeout", { status: 504 }));
      }
      return undefined;
    };
    const { section, user } = await openPanel("expert", { requests: [], routes });
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    await user.click(within(idea).getByRole("button", { name: "Als Vorschlag entwerfen" }));
    await waitFor(() =>
      expect(section.querySelector('[data-idea-draft-state="ready"]')).not.toBeNull(),
    );
  });

  test("a refused draft says why and offers no proposal", async () => {
    const refused: ValueStreamIdeaDraft = {
      ...DRAFT,
      status: "refused",
      operations: [],
      preview: null,
      impact: [],
      refusal: { reason: "operation_not_allowed", index: 0, op: "addProcess" },
    };
    const list = reports();
    const withState = (state: ValueStreamReport["drafts"]) => ({
      ...list,
      latest: { ...LATEST, drafts: state },
    });
    const answer = withState([{ idea: 0, draft: DRAFT.id, status: "refused", proposal: null }]);
    const routes = (request: ApiRequest): Promise<Response | undefined> | undefined => {
      if (!request.url.startsWith("/api/v1/value-stream-report")) return undefined;
      if (request.url === `/api/v1/value-stream-report-drafts/${DRAFT.id}`)
        return Promise.resolve(json(200, refused));
      return Promise.resolve(json(200, answer));
    };
    const { section, user } = await openPanel("expert", { requests: [], routes });
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    expect(idea.querySelector('[data-idea-draft-state="refused"]')?.textContent).toBe(
      "Entwurf nicht möglich",
    );
    await user.click(within(idea).getByRole("button", { name: "Entwurf ansehen" }));
    await waitFor(() =>
      expect(
        idea.querySelector('[data-idea-draft-refusal="operation_not_allowed"]')?.textContent,
      ).toContain("(addProcess)"),
    );
    expect(within(idea).queryByRole("button", { name: "Vorschlag erstellen" })).toBeNull();
  });

  test("an idea with a proposal links it with its state instead of drafting anew", async () => {
    const answer = {
      ...reports(),
      latest: {
        ...LATEST,
        drafts: [
          {
            idea: 0,
            draft: DRAFT.id,
            status: "ready" as const,
            proposal: { number: 7, status: "merged" as const },
          },
        ],
      },
    };
    const routes = (request: ApiRequest): Promise<Response | undefined> | undefined =>
      request.url.startsWith("/api/v1/value-stream-report")
        ? Promise.resolve(json(200, answer))
        : undefined;
    const merged = await openPanel("admin", { requests: [], routes });
    const mergedIdea = merged.section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    expect(
      within(mergedIdea).getByRole("link", { name: "Vorschlag #7 · übernommen" }),
    ).toBeTruthy();
    expect(mergedIdea.querySelector("[data-idea-draft-start]")).toBeNull();
  });

  test.each(["viewer", "keyuser"] as const)("a %s gets no draft action", async (role) => {
    const { section } = await openPanel(role, server(reports()));
    expect(section.querySelector("[data-idea-draft]")).toBeNull();
  });
});

describe("the weekly schedule (#398)", () => {
  test("an admin schedules the review weekly and reads the next and the last check", async () => {
    const api = server(reports(), undefined, {
      schedules: [
        {
          valueStream: "valueStream:o2c",
          weekday: 3,
          updatedAt: "2026-12-01T10:00:00.000Z",
          nextRunAt: "2026-12-16T00:00:00.000Z",
          lastRun: {
            at: "2026-12-09T01:00:00.000Z",
            outcome: "skipped",
            reason: "report_month",
            report: null,
          },
        },
      ],
      active: false,
      mail: false,
    });
    const { section, user } = await openPanel("admin", api);
    const select = (await within(section).findByLabelText(
      "Automatisch bewerten",
    )) as HTMLSelectElement;
    expect(select.value).toBe("3");
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Aus",
      "Wöchentlich am Montag",
      "Wöchentlich am Dienstag",
      "Wöchentlich am Mittwoch",
      "Wöchentlich am Donnerstag",
      "Wöchentlich am Freitag",
      "Wöchentlich am Samstag",
      "Wöchentlich am Sonntag",
    ]);
    expect(section.querySelector("[data-report-schedule-last]")?.textContent).toBe(
      `Letzte Prüfung am ${formatDateTime("de", "2026-12-09T01:00:00.000Z")}: übersprungen (Monatsgrenze der Bewertungen aufgebraucht)`,
    );
    expect(section.querySelector("[data-report-schedule-inactive]")).not.toBeNull();
    expect(section.querySelector("[data-report-schedule-no-mail]")).not.toBeNull();
    expect(section.querySelector("[data-report-schedule-next]")?.textContent).toContain(
      formatDateTime("de", "2026-12-16T00:00:00.000Z"),
    );

    await user.selectOptions(select, "1");
    await waitFor(() =>
      expect(api.requests.find((request) => request.method === "PUT")?.body).toEqual({
        valueStream: "valueStream:o2c",
        weekday: 1,
      }),
    );
    await waitFor(() => expect(select.value).toBe("1"));
    await user.selectOptions(select, "off");
    await waitFor(() =>
      expect(api.requests.filter((request) => request.method === "PUT").at(-1)?.body).toEqual({
        valueStream: "valueStream:o2c",
        weekday: null,
      }),
    );
    await waitFor(() => expect(section.querySelector("[data-report-schedule-next]")).toBeNull());
  });

  test.each(["viewer", "keyuser", "expert"] as const)(
    "a %s sees no schedule and never asks for it",
    async (role) => {
      const api = server(reports());
      const { section } = await openPanel(role, api);
      expect(section.querySelector("[data-report-schedule]")).toBeNull();
      expect(api.requests.some((request) => request.url.includes("/admin/"))).toBe(false);
    },
  );
});

describe("the score trend (#398)", () => {
  test("the reviews with a score, oldest first, placed in proportion to their time", () => {
    const points = trendPoints([
      summary(LATEST),
      { ...summary(FIRST), score: null },
      summary(FIRST),
      {
        ...summary(FIRST),
        id: "6f1c2a3b-0000-4000-8000-000000000009",
        createdAt: "2026-12-06T22:00:00.000Z",
        score: 10,
      },
    ]);
    expect(points.map((point) => point.score)).toEqual([5.9, 10, 6.7]);
    const layout = trendLayout(points);
    // 1 Dec, 6 Dec 22:00 and 12 Dec: the middle one stands at half the width.
    const [first, middle, last] = layout as [
      { x: number; y: number },
      { x: number; y: number },
      { x: number; y: number },
    ];
    expect((middle.x - first.x) / (last.x - first.x)).toBeCloseTo(0.5, 5);
    // 10 is at the top, higher scores higher up.
    expect(middle.y).toBeLessThan(last.y);
    expect(last.y).toBeLessThan(first.y);
    // One instant spreads evenly.
    const same = trendLayout(
      trendPoints([summary(LATEST), { ...summary(FIRST), createdAt: LATEST.createdAt }]),
    );
    expect(same[1]?.x).toBeGreaterThan(same[0]?.x ?? 0);
  });

  test("the chart: one point per scored review, the newest labelled, date, commit and score by keyboard", async () => {
    const { section, user } = await openPanel("viewer", server(reports()));
    const figure = section.querySelector("[data-report-trend]") as HTMLElement;
    expect(figure.querySelector("figcaption")?.textContent).toBe("Verlauf des Reifegrads");
    expect(figure.querySelectorAll("[data-trend-point]")).toHaveLength(2);
    const chart = within(figure).getByRole("img");
    expect(chart.getAttribute("aria-label")).toBe(
      `Reifegrad von 2 Bewertungen zwischen ${formatDate("de", FIRST.createdAt)} und ${formatDate("de", LATEST.createdAt)}, zuletzt 6,7 von 10`,
    );
    const group = within(figure).getByRole("group", { name: "Verlauf des Reifegrads" });
    group.focus();
    await user.keyboard("{ArrowRight}");
    expect(figure.querySelector("[data-trend-tooltip]")?.textContent).toBe(
      `${formatDateTime("de", FIRST.createdAt)} · Stand 1111111 · Reifegrad 5,9`,
    );
    expect(figure.querySelector("[data-trend-crosshair]")).not.toBeNull();
    await user.keyboard("{End}");
    expect(figure.querySelector("[data-trend-tooltip]")?.textContent).toContain("Reifegrad 6,7");
    await user.keyboard("{Escape}");
    expect(figure.querySelector("[data-trend-tooltip]")).toBeNull();
  });

  test("no chart for fewer than two scored reviews", async () => {
    const one = { ...reports(), reports: [summary(LATEST)] };
    const { section } = await openPanel("expert", server(one));
    expect(section.querySelector("[data-report-trend]")).toBeNull();
  });
});

test("every text of the report section comes from @c4visual/i18n, the report's own texts aside", async () => {
  const mark = (node: unknown): unknown =>
    typeof node === "string"
      ? `⟦${node}⟧`
      : Object.fromEntries(
          Object.entries(node as object).map(([key, value]) => [key, mark(value)]),
        );
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] } },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  const api = server(reports());
  const { user } = await renderApp({
    i18n,
    url: "/r/main/process",
    workspace: await workspace(),
    session: session({ role: "expert" }),
    routes: api.routes,
  });
  await user.click(await screen.findByRole("button", { name: /Reifegrad/ }));
  const section = await waitFor(() => {
    const found = document.querySelector("[data-value-stream-report]") as HTMLElement | null;
    if (found?.querySelector("[data-report]") == null) throw new Error("no report yet");
    return found;
  });
  // The report's texts, element names and keys are data.
  const data = new Set([
    LATEST.overall,
    ...[...LATEST.strengths, ...LATEST.weaknesses, ...LATEST.ideas].map((point) => point.text),
    "Auftrag erfassen",
    "Liefern",
    "element:gibt_es_nicht",
    "gibt_es_nicht",
    "process:erfassen",
    "process:liefern",
    ",",
  ]);
  const unmarked: string[] = [];
  const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    if (/\p{L}/u.test(text) && !text.includes("⟦") && !data.has(text)) unmarked.push(text);
  }
  expect(unmarked).toEqual([]);
});
