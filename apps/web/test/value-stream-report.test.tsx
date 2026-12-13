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
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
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

  test("a report made from a cut context says what was left out (#423)", async () => {
    const cut = { ...LATEST, cut: { processes: 12, processesWithStepsCut: 2, findings: 30 } };
    const { section } = await openPanel("viewer", server({ ...reports(), latest: cut }));
    expect(section.querySelector("[data-report-cut]")?.textContent).toBe(
      "Aus einem gekürzten Kontext bewertet, ausgelassen: Prozesse 12, Prozesse mit gekürzten Schritten 2, Befunde 30",
    );
  });

  test("a whole report has no such line", async () => {
    const { section } = await openPanel("viewer", server(reports()));
    expect(section.querySelector("[data-report-cut]")).toBeNull();
  });

  test("a limit that refused after the token count never says that nothing was sent (#423)", async () => {
    const api = server(reports(), async () =>
      apiErrorResponse(409, "ai_budget_exhausted", { scope: "report_month", sent: true }),
    );
    const { section, user } = await openPanel("expert", api);
    await user.click(within(section).getByRole("button", { name: "KI-Bewertung erstellen" }));
    await waitFor(() =>
      expect(section.querySelector('[data-report-error="budget"]')?.textContent).toBe(
        "Keine Bewertung: Sie würde die Monatsgrenze der Wertstrom-Bewertungen überschreiten. Der Kontext ging zum Zählen der Token an den KI-Anbieter; erstellt wurde nichts.",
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

  test("a recovered proposal shows as the draft's link, never a second „Vorschlag erstellen“ (#439)", async () => {
    const list = reports();
    const routes = (request: ApiRequest): Promise<Response | undefined> | undefined => {
      if (!request.url.startsWith("/api/v1/value-stream-report")) return undefined;
      if (request.method === "GET") return Promise.resolve(json(200, list));
      if (request.url === `/api/v1/value-stream-reports/${LATEST.id}/drafts`)
        return Promise.resolve(json(200, { draft: DRAFT, cached: false }));
      // An answer whose draft lacks the link the proposal has (a server before #439).
      if (request.url === `/api/v1/value-stream-report-drafts/${DRAFT.id}/proposal`)
        return Promise.resolve(
          json(200, { proposal: { number: 12, status: "open" }, draft: DRAFT }),
        );
      return undefined;
    };
    const { section, user } = await openPanel("expert", { requests: [], routes });
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    await user.click(within(idea).getByRole("button", { name: "Als Vorschlag entwerfen" }));
    const view = await waitFor(() => {
      const found = idea.querySelector('[data-idea-draft-view="ready"]') as HTMLElement | null;
      if (found === null) throw new Error("no draft yet");
      return found;
    });
    await user.click(within(view).getByRole("button", { name: "Vorschlag erstellen" }));
    expect(
      await within(idea).findByRole("link", { name: "Vorschlag #12 · in Prüfung" }),
    ).toBeTruthy();
    expect(within(idea).queryByRole("button", { name: "Vorschlag erstellen" })).toBeNull();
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

describe("the panel across stream and report switches, links and loads (#422)", () => {
  const SERVICE_LIST: ValueStreamReportsResponse = {
    valueStream: "valueStream:service",
    mainCommit: MAIN,
    reports: [],
    latest: null,
    start: { availability: "available", blocked: null },
  };
  const UNKNOWN = "6f1c2a3b-0000-4000-8000-0000000000ff";
  /** The reports by stream; the extra routes answer first. */
  function streams(
    extra: (request: ApiRequest) => Promise<Response | undefined> | undefined = () => undefined,
    list: ValueStreamReportsResponse = reports(),
  ) {
    const requests: ApiRequest[] = [];
    return {
      requests,
      routes: (request: ApiRequest): Promise<Response | undefined> | undefined => {
        if (!request.url.startsWith("/api/v1/value-stream-report")) return undefined;
        requests.push(request);
        const answered = extra(request);
        if (answered !== undefined) return answered;
        if (request.url.startsWith("/api/v1/value-stream-reports?"))
          return Promise.resolve(json(200, request.url.includes("service") ? SERVICE_LIST : list));
        if (request.url === `/api/v1/value-stream-reports/${FIRST.id}`)
          return Promise.resolve(json(200, FIRST));
        if (request.url === `/api/v1/value-stream-reports/${UNKNOWN}`)
          return Promise.resolve(apiErrorResponse(404, "not_found"));
        return undefined;
      },
    };
  }
  /** The Prozesse page at an address that opens the panel itself (`report=`). */
  async function openAt(url: string, role: Session["role"], api: Server) {
    const app = await renderApp({
      url,
      workspace: await workspace(),
      session: session({ role, aiAvailable: true }),
      routes: api.routes,
    });
    const panel = await screen.findByRole("region", { name: /^Reifegrad · / });
    const section = await waitFor(() => {
      const found = panel.querySelector("[data-value-stream-report]") as HTMLElement | null;
      if (found === null) throw new Error("no section yet");
      return found;
    });
    return { ...app, panel, section };
  }
  const report = (id: string) => document.querySelector(`[data-report="${id}"]`);
  const pickStream = async (
    app: { user: { selectOptions: (element: Element, value: string) => Promise<unknown> } },
    value: string,
  ) => {
    const select = document.querySelector("[data-process-map-stream]") as HTMLSelectElement;
    await app.user.selectOptions(select, value);
  };

  test("a report the address names leaves with its stream: the other stream's panel shows none", async () => {
    const app = await openAt(`/r/main/process?stream=o2c&report=${FIRST.id}`, "expert", streams());
    await waitFor(() => expect(report(FIRST.id)).not.toBeNull());
    await pickStream(app, "service");
    await screen.findByRole("region", { name: "Reifegrad · Service" });
    await waitFor(() => expect(document.querySelector("[data-report-none]")).not.toBeNull());
    expect(report(FIRST.id)).toBeNull();
    expect(report(LATEST.id)).toBeNull();
    expect((app.router.state.location.search as { report?: string }).report).toBeUndefined();
  });

  test("a running review and its error stay with their stream", async () => {
    let fail = () => {};
    const api = streams((request) =>
      request.method === "POST"
        ? new Promise<Response>((resolve) => {
            fail = () => resolve(apiErrorResponse(502, "ai_report_failed", { reason: "refused" }));
          })
        : undefined,
    );
    const app = await openAt(`/r/main/process?stream=o2c&report=${LATEST.id}`, "expert", api);
    await waitFor(() => expect(report(LATEST.id)).not.toBeNull());
    await app.user.click(
      within(app.section).getByRole("button", { name: "KI-Bewertung erstellen" }),
    );
    await waitFor(() => expect(document.querySelector("[data-report-progress]")).not.toBeNull());
    await pickStream(app, "service");
    const service = await screen.findByRole("region", { name: "Reifegrad · Service" });
    const start = await within(service).findByRole("button", { name: "KI-Bewertung erstellen" });
    expect((start as HTMLButtonElement).disabled).toBe(false);
    expect(document.querySelector("[data-report-progress]")).toBeNull();
    fail();
    await waitFor(() =>
      expect(
        api.requests.filter((request) => request.url.includes("service")).length,
      ).toBeGreaterThan(0),
    );
    expect(document.querySelector("[data-report-error]")).toBeNull();
  });

  test("an idea's draft stays with its report: another report's idea starts afresh", async () => {
    const draft = { ...DRAFT, report: FIRST.id, explanation: "Der Entwurf der ersten Bewertung." };
    const api = streams((request) =>
      request.url === `/api/v1/value-stream-reports/${FIRST.id}/drafts`
        ? Promise.resolve(json(200, { draft, cached: false }))
        : undefined,
    );
    const app = await openAt(`/r/main/process?stream=o2c&report=${FIRST.id}`, "expert", api);
    const first = await waitFor(() => {
      const found = report(FIRST.id) as HTMLElement | null;
      if (found === null) throw new Error("no report yet");
      return found;
    });
    await app.user.click(within(first).getByRole("button", { name: "Als Vorschlag entwerfen" }));
    await waitFor(() => expect(first.querySelector("[data-idea-draft-view]")).not.toBeNull());
    const list = app.section.querySelector("[data-report-list]") as HTMLDetailsElement;
    list.open = true;
    await app.user.click(list.querySelector(`[data-report-choice="${LATEST.id}"]`) as HTMLElement);
    const latest = await waitFor(() => {
      const found = report(LATEST.id) as HTMLElement | null;
      if (found === null) throw new Error("no report yet");
      return found;
    });
    expect(latest.querySelector("[data-idea-draft-view]")).toBeNull();
    expect(latest.textContent).not.toContain("Der Entwurf der ersten Bewertung.");
    expect(latest.querySelector("[data-idea-draft-start]")).not.toBeNull();
    expect(latest.querySelector("[data-idea-draft-toggle]")).toBeNull();
  });

  test("„KI-Bewertung erstellen“ shows the report the server answers, also a cached older one", async () => {
    const api = streams((request) =>
      request.method === "POST"
        ? Promise.resolve(json(200, { report: FIRST, cached: true }))
        : undefined,
    );
    const { section, user } = await openPanel("expert", api);
    await user.click(within(section).getByRole("button", { name: "KI-Bewertung erstellen" }));
    await waitFor(() => expect(report(FIRST.id)).not.toBeNull());
    expect(report(LATEST.id)).toBeNull();
  });

  test.each(["stored", "narrow"] as const)(
    "a report's link opens the map with its panel when the map would start hidden (%s)",
    async (why) => {
      // The window's own property, restored exactly: tests share workers (`isolate: false`).
      const width = Object.getOwnPropertyDescriptor(window, "innerWidth");
      if (why === "stored") localStorage.setItem("c4v.processMap.open", "false");
      else Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
      try {
        await openAt(`/r/main/process?stream=o2c&report=${FIRST.id}`, "expert", streams());
        await waitFor(() => expect(report(FIRST.id)).not.toBeNull());
        expect(document.querySelector("[data-maturity-panel]")).not.toBeNull();
        // The stored choice is the user's: the link does not change it.
        expect(localStorage.getItem("c4v.processMap.open")).toBe(why === "stored" ? "false" : null);
      } finally {
        if (width === undefined) Reflect.deleteProperty(window, "innerWidth");
        else Object.defineProperty(window, "innerWidth", width);
      }
    },
  );

  test("a value stream the ref does not have falls back to the first, with its picker", async () => {
    const app = await renderApp({
      url: "/r/main/process?stream=gibt_es_nicht",
      workspace: await workspace(),
      session: session({ role: "expert" }),
      routes: streams().routes,
    });
    await waitFor(() => expect(document.querySelector("[data-process-map-stream]")).not.toBeNull());
    expect((document.querySelector("[data-process-map-stream]") as HTMLSelectElement).value).toBe(
      "o2c",
    );
    await waitFor(() =>
      expect((app.router.state.location.search as { stream?: string }).stream).toBeUndefined(),
    );
    expect(await screen.findByRole("button", { name: /^Reifegrad/ })).toBeTruthy();
  });

  test("a report that cannot be loaded says so and shows the newest", async () => {
    await openAt(`/r/main/process?stream=o2c&report=${UNKNOWN}`, "expert", streams());
    await waitFor(() =>
      expect(document.querySelector("[data-report-not-found]")?.textContent).toBe(
        "Diese Bewertung ließ sich nicht laden; hier steht die neueste des Wertstroms.",
      ),
    );
    expect(report(LATEST.id)).not.toBeNull();
  });

  test("„veraltet“ waits for the list: a report read first is not marked", async () => {
    const api = streams((request) =>
      request.url.startsWith("/api/v1/value-stream-reports?") ? new Promise(() => {}) : undefined,
    );
    await openAt(`/r/main/process?stream=o2c&report=${FIRST.id}`, "expert", api);
    await waitFor(() => expect(report(FIRST.id)).not.toBeNull());
    expect(document.querySelector("[data-report-stale]")).toBeNull();
  });

  test("Management mode shows an idea's proposal but no draft action, also to an admin", async () => {
    const answer = {
      ...reports(),
      latest: {
        ...LATEST,
        drafts: [
          {
            idea: 0,
            draft: DRAFT.id,
            status: "ready" as const,
            proposal: { number: 7, status: "open" as const },
          },
        ],
      },
    };
    const { section } = await openPanel("admin", streams(undefined, answer));
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    expect(within(idea).getByRole("link", { name: "Vorschlag #7 · in Prüfung" })).toBeTruthy();
    expect(idea.querySelector("[data-idea-draft-start]")).toBeNull();
    expect(idea.querySelector("[data-idea-draft-toggle]")).toBeNull();
  });

  test("an admin in Management mode gets no „Als Vorschlag entwerfen“", async () => {
    const { section } = await openPanel("admin", server(reports()));
    expect(section.querySelector("[data-idea-draft-start]")).toBeNull();
  });

  test.each(["viewer", "keyuser"] as const)(
    "a %s sees an idea's proposal and its state, without draft actions",
    async (role) => {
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
      const { section } = await openPanel(role, streams(undefined, answer));
      const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
      expect(within(idea).getByRole("link", { name: "Vorschlag #7 · übernommen" })).toBeTruthy();
      expect(idea.querySelector("[data-idea-draft-start]")).toBeNull();
      expect(idea.querySelector("[data-idea-draft-toggle]")).toBeNull();
    },
  );

  test("the report's proposal state wins over a cached draft's older one", async () => {
    const answer = {
      ...reports(),
      latest: {
        ...LATEST,
        drafts: [
          {
            idea: 0,
            draft: DRAFT.id,
            status: "ready" as const,
            proposal: { number: 12, status: "merged" as const },
          },
        ],
      },
    };
    const api = streams(
      (request) =>
        request.url === `/api/v1/value-stream-report-drafts/${DRAFT.id}`
          ? Promise.resolve(json(200, { ...DRAFT, proposal: { number: 12, status: "open" } }))
          : undefined,
      answer,
    );
    const { section, user } = await openPanel("expert", api);
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    await user.click(within(idea).getByRole("button", { name: "Entwurf ansehen" }));
    await waitFor(() => expect(idea.querySelector("[data-idea-draft-view]")).not.toBeNull());
    expect(within(idea).getByRole("link", { name: "Vorschlag #12 · übernommen" })).toBeTruthy();
  });

  test("a draft that cannot be loaded says so", async () => {
    const answer = {
      ...reports(),
      latest: {
        ...LATEST,
        drafts: [{ idea: 0, draft: DRAFT.id, status: "ready" as const, proposal: null }],
      },
    };
    const api = streams(
      (request) =>
        request.url === `/api/v1/value-stream-report-drafts/${DRAFT.id}`
          ? Promise.resolve(apiErrorResponse(404, "not_found"))
          : undefined,
      answer,
    );
    const { section, user } = await openPanel("expert", api);
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    await user.click(within(idea).getByRole("button", { name: "Entwurf ansehen" }));
    await waitFor(() =>
      expect(idea.querySelector("[data-idea-draft-load-error]")?.textContent).toBe(
        "Der Entwurf konnte nicht geladen werden.",
      ),
    );
  });

  test("a planner's refusal of a draft is worded, never its code", async () => {
    const answer = {
      ...reports(),
      latest: {
        ...LATEST,
        drafts: [{ idea: 0, draft: DRAFT.id, status: "refused" as const, proposal: null }],
      },
    };
    const refused: ValueStreamIdeaDraft = {
      ...DRAFT,
      status: "refused",
      operations: [],
      preview: null,
      impact: [],
      refusal: {
        reason: "invalid_edit",
        index: 0,
        op: "linkStep",
        edit: { index: 0, reason: "not_found", params: { step: "Task_9" } },
      },
    };
    const api = streams(
      (request) =>
        request.url === `/api/v1/value-stream-report-drafts/${DRAFT.id}`
          ? Promise.resolve(json(200, refused))
          : undefined,
      answer,
    );
    const { section, user, i18n } = await openPanel("expert", api);
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    await user.click(within(idea).getByRole("button", { name: "Entwurf ansehen" }));
    const text = await waitFor(() => {
      const found = idea.querySelector('[data-idea-draft-refusal="invalid_edit"]');
      if (found === null) throw new Error("no refusal yet");
      return found.textContent ?? "";
    });
    expect(text).not.toContain("not_found");
    expect(text).toContain(i18n.t("edit.errors.invalid.not_found_step", { step: "Task_9" }));
  });

  test("a proposal made from a draft refreshes Prüfung's proposals", async () => {
    const api = streams((request) => {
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
    });
    const { section, user, queryClient } = await openPanel("expert", api);
    const idea = section.querySelector('[data-report-section="ideas"]') as HTMLElement;
    await user.click(within(idea).getByRole("button", { name: "Als Vorschlag entwerfen" }));
    const view = await waitFor(() => {
      const found = idea.querySelector("[data-idea-draft-view]") as HTMLElement | null;
      if (found === null) throw new Error("no draft yet");
      return found;
    });
    queryClient.setQueryData(["proposals", "probe"], 1);
    await user.click(within(view).getByRole("button", { name: "Vorschlag erstellen" }));
    await within(idea).findByRole("link", { name: "Vorschlag #12 · in Prüfung" });
    expect(queryClient.getQueryState(["proposals", "probe"])?.isInvalidated).toBe(true);
  });

  test("the schedule select shows the choice being saved and stays usable", async () => {
    let release = () => {};
    const routes = (request: ApiRequest): Promise<Response | undefined> | undefined => {
      if (request.url === "/api/v1/admin/value-stream-report-schedules" && request.method === "PUT")
        return new Promise((resolve) => {
          release = () =>
            resolve(
              json(200, {
                schedule: {
                  valueStream: "valueStream:o2c",
                  weekday: 4,
                  updatedAt: "2026-12-12T12:00:00.000Z",
                  nextRunAt: "2026-12-17T00:00:00.000Z",
                  lastRun: null,
                },
              }),
            );
        });
      return server(reports()).routes(request);
    };
    const { section, user } = await openPanel("admin", { requests: [], routes });
    const select = (await waitFor(() => {
      const found = section.querySelector("[data-report-schedule-select]");
      if (found === null) throw new Error("no select yet");
      return found;
    })) as HTMLSelectElement;
    await user.selectOptions(select, "4");
    expect(select.disabled).toBe(false);
    expect(select.value).toBe("4");
    release();
  });

  test("a schedule's save error stays with its stream", async () => {
    const routes = (request: ApiRequest): Promise<Response | undefined> | undefined => {
      if (request.url === "/api/v1/admin/value-stream-report-schedules" && request.method === "PUT")
        return Promise.resolve(apiErrorResponse(500, "internal_error"));
      if (
        request.url.startsWith("/api/v1/value-stream-reports?") &&
        request.url.includes("service")
      )
        return Promise.resolve(json(200, SERVICE_LIST));
      return server(reports()).routes(request);
    };
    const app = await openPanel("admin", { requests: [], routes });
    const select = (await waitFor(() => {
      const found = app.section.querySelector("[data-report-schedule-select]");
      if (found === null) throw new Error("no select yet");
      return found;
    })) as HTMLSelectElement;
    await app.user.selectOptions(select, "1");
    await waitFor(() =>
      expect(document.querySelector("[data-report-schedule-error]")).not.toBeNull(),
    );
    await pickStream(app, "service");
    await screen.findByRole("region", { name: "Reifegrad · Service" });
    await waitFor(() =>
      expect(document.querySelector("[data-report-schedule-select]")).not.toBeNull(),
    );
    expect(document.querySelector("[data-report-schedule-error]")).toBeNull();
  });

  test("the trend chart leaves Alt+Left and Alt+Right to the browser; its tooltip keeps one line", async () => {
    const { section, user } = await openPanel("viewer", server(reports()));
    const figure = section.querySelector("[data-report-trend]") as HTMLElement;
    const group = within(figure).getByRole("group", { name: "Verlauf des Reifegrads" });
    group.focus();
    expect(fireEvent.keyDown(group, { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(fireEvent.keyDown(group, { key: "ArrowRight", metaKey: true })).toBe(true);
    expect(figure.querySelector("[data-trend-tooltip]")).toBeNull();
    await user.keyboard("{End}");
    expect(figure.querySelector("[data-trend-tooltip]")?.className).toContain("whitespace-nowrap");
  });
});
