import { describe, expect, test } from "vitest";
import {
  AnswerReaderReportRequest,
  CreateReaderReportRequest,
  HelpLink,
  OpenReaderReportsResponse,
  READER_REPORT_LIMITS,
  ReaderReport,
  ROUTES,
  takesReports,
} from "../src/index";

// Reports of readers (ADR-0052): what is sent, and that no answer has a place for a person or a time.

const COMMIT = "a".repeat(40);
const sent = { kind: "wrong", text: "Der Knopf heißt anders.", commit: COMMIT } as const;

describe("reports of readers", () => {
  test("a report names an element, or a step of a process, and nothing about the person", () => {
    const parse = (body: object) => CreateReaderReportRequest.safeParse(body).success;
    expect(parse({ ...sent, element: "document:lager.scan" })).toBe(true);
    expect(parse({ ...sent, element: "process:annehmen", step: "Task_Prüfung" })).toBe(true);
    expect(parse({ ...sent, element: "element:erp", step: "scannen" })).toBe(false);
    expect(parse({ ...sent, element: "document:lager.scan", author: "Vera" })).toBe(false);
    for (const text of ["", "  \n", "a\0b", "x".repeat(READER_REPORT_LIMITS.text + 1)]) {
      expect(parse({ ...sent, element: "element:erp", text }), JSON.stringify(text)).toBe(false);
    }
  });

  test("main, scenarios and proposals take reports; what cannot be corrected takes none", () => {
    expect(["main", "scenario/neu", "proposal/7"].every(takesReports)).toBe(true);
    expect(["snapshot/ist", "demo/main", COMMIT, "feature/x"].some(takesReports)).toBe(false);
  });

  test("a link opens only http, https and mailto", () => {
    const opens = (link: string) => HelpLink.safeParse(link).success;
    expect(["https://a.example/it", "http://intranet/it", "mailto:it@a.example"].every(opens)).toBe(
      true,
    );
    expect(
      ["javascript:alert(1)", "data:text/html,x", "file:///etc", "//a.example", "it"].some(opens),
    ).toBe(false);
  });

  test("the answers hold a day, no time and no person; every route takes a login session only", () => {
    expect(Object.keys(OpenReaderReportsResponse.shape.open.element.shape).sort()).toEqual([
      "count",
      "element",
      "latest",
      "step",
    ]);
    expect(
      Object.keys(ReaderReport.shape).filter((key) => /user|author|by|at$/i.test(key)),
    ).toEqual([]);
    expect(ReaderReport.shape.day.safeParse("2027-03-03T10:00:00Z").success).toBe(false);
    for (const [name, route] of Object.entries(ROUTES)) {
      if (/reader-report/.test(route.path)) expect(route.tokenScope, name).toBe("none");
    }
    expect(ROUTES.createReaderReport.status).toBe(204);
  });

  test("what was made from a report is a proposal or a commit, never both", () => {
    const parse = (body: object) => AnswerReaderReportRequest.safeParse(body).success;
    expect([parse({ proposal: 7 }), parse({ commit: COMMIT })]).toEqual([true, true]);
    expect([parse({ proposal: 7, commit: COMMIT }), parse({})]).toEqual([false, false]);
  });
});
