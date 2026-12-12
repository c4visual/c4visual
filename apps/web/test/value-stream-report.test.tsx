// The AI review report of a value stream in the maturity panel (#397, ADR-0045): who sees
// „KI-Bewertung erstellen“, why it is disabled, the report with its sections, linked elements,
// „veraltet“, „betrifft auch“ and the process interview link, the earlier reports, and a start.
import type {
  Session,
  ValueStreamReport,
  ValueStreamReportsResponse,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { formatDate, formatDateTime } from "../src/features/account/api-tokens";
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

async function workspace() {
  return { result: await compiled, files: FILES, commit: MAIN };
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
): Server {
  const requests: ApiRequest[] = [];
  return {
    requests,
    routes: (request) => {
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

async function openPanel(role: Session["role"], api: Server) {
  const app = await renderApp({
    url: "/r/main/process",
    workspace: await workspace(),
    session: session({ role }),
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
      `${formatDateTime("de", LATEST.createdAt)} · Reifegrad 6,7 · Erik Experte`,
      `${formatDateTime("de", FIRST.createdAt)} · Reifegrad 5,9 · Zeitplan`,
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
