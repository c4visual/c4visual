// Fixed answers for the guide screenshots of app data the demo company does not hold (#443): the
// comments on Order-to-Cash and an AI review of the Maschinenauftrag. Comments and reviews are
// app data in PostgreSQL, never in git, and a review needs the AI provider: the guides show them
// as a review session leaves them, answered by `page.route`. Every time is fixed (the page's clock
// too, `GUIDE_NOW`), so an image never depends on the day it was taken.

import type {
  ProcessComment,
  ProcessCommentsResponse,
  ProcessReviewHistory,
  ValueStreamReport,
  ValueStreamReportsResponse,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import type { Page } from "@playwright/test";

/** The page's clock in the comment and review screenshots: a Monday in the review week. */
export const GUIDE_NOW = new Date("2026-11-16T15:30:00.000Z");

/** The commit the fixed answers name: the report is of it, and it is `main`'s head here. */
const COMMIT = "4f2a9c1e8b7d6a5c4b3a29180f7e6d5c4b3a2918";

const ANNA = { id: "7c2e4f10-0000-4000-8000-0000000000a1", displayName: "Anna Huber" };
const JONAS = { id: "7c2e4f10-0000-4000-8000-0000000000a2", displayName: "Jonas Weber" };
const JULIA = { id: "7c2e4f10-0000-4000-8000-0000000000a3", displayName: "Julia Schneider" };

function comment(
  id: string,
  fields: Partial<ProcessComment> & Pick<ProcessComment, "body" | "createdAt">,
): ProcessComment {
  return {
    id,
    process: "process:o2c",
    kind: "note",
    state: "open",
    author: ANNA,
    commit: COMMIT,
    changedSince: false,
    stateChangedBy: null,
    stateChangedAt: null,
    replies: [],
    canResolve: true,
    canDelete: false,
    ...fields,
  };
}

/** The remarks of a review of Order-to-Cash: on steps and on the process, one answered. */
const COMMENTS: readonly ProcessComment[] = [
  comment("101", {
    step: "Task_Angebot",
    kind: "change_request",
    body: "Das Angebot soll künftig aus dem CRM kommen, nicht mehr aus der Excel-Vorlage.",
    createdAt: "2026-11-16T13:05:00.000Z",
    author: JONAS,
    replies: [
      {
        id: "201",
        author: ANNA,
        body: "Ab Q1 im CRM, die Vorlage entfällt dann.",
        createdAt: "2026-11-16T13:40:00.000Z",
        canDelete: false,
      },
    ],
  }),
  comment("102", {
    step: "Task_Auftragsbestaetigung",
    kind: "question",
    body: "Wer bestätigt Termine bei Sonderausstattung, der Innendienst oder die AV?",
    createdAt: "2026-11-16T14:10:00.000Z",
    author: JULIA,
  }),
  comment("103", {
    kind: "note",
    body: "Rahmenverträge laufen ohne eigenes Angebot, direkt ab Auftrag erfassen.",
    createdAt: "2026-11-16T14:45:00.000Z",
  }),
];

/** Answers the comments of Order-to-Cash and the open counts with `COMMENTS`. */
export async function fixProcessComments(page: Page) {
  await page.route(
    (url) => url.pathname === "/api/v1/process-comments",
    async (route) => {
      const body: ProcessCommentsResponse = { commit: COMMIT, comments: [...COMMENTS] };
      await route.fulfill({ json: body });
    },
  );
  await page.route(
    (url) => url.pathname === "/api/v1/process-comments/open-counts",
    async (route) => {
      await route.fulfill({ json: { open: { "process:o2c": COMMENTS.length } } });
    },
  );
}

/**
 * Answers Order-to-Cash's „Statusverlauf“ with a fixed history ending in its status on `main`
 * (approved): the real one names the time the demo company was loaded and its commit, which
 * change with every load.
 */
export async function fixReviewHistory(page: Page) {
  const body: ProcessReviewHistory = {
    process: "process:o2c",
    entries: [
      {
        commit: "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3",
        at: "2026-11-12T16:20:00.000Z",
        old: "in_review",
        new: "approved",
        person: ANNA.displayName,
        channel: "rest",
        source: "log",
      },
      {
        commit: "1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e",
        at: "2026-11-05T09:45:00.000Z",
        old: "draft",
        new: "in_review",
        person: JONAS.displayName,
        channel: "rest",
        source: "log",
      },
    ],
    complete: true,
  };
  await page.route(
    (url) => url.pathname.endsWith("/review-history"),
    async (route) => {
      await route.fulfill({ json: body });
    },
  );
}

/** The id of the fixed review (`?report=` opens the map with its panel). */
export const GUIDE_REPORT_ID = "5b7e2d40-0000-4000-8000-000000000441";

const REPORT_TEXT: Record<
  Locale,
  Pick<ValueStreamReport, "overall" | "strengths" | "weaknesses" | "ideas">
> = {
  de: {
    overall:
      "Der Maschinenauftrag ist von der Anfrage bis zur Rechnung durchgängig beschrieben; die Schwächen liegen in der Kalkulation und in der Übergabe an die Fertigung.",
    strengths: [
      {
        text: "Kundenauftrag und Auftragsklärung laufen im ERP und übergeben sauber an die Planung.",
        dimension: "systemSupport",
        severity: "medium",
        refs: ["process:auftrag_anlegen", "process:auftragsklaerung"],
      },
    ],
    weaknesses: [
      {
        text: "Die Kalkulation des Angebots stützt sich auf eine Excel-Mappe, die der Wertstrom meiden soll.",
        dimension: "systemSupport",
        severity: "high",
        refs: ["process:angebot_kalkulieren"],
      },
    ],
    ideas: [
      {
        text: "Die Freigabe des Angebots direkt an die Auftragsanlage anschließen, statt sie per Mail zu übergeben.",
        dimension: "flow",
        severity: "medium",
        refs: ["process:angebot_freigeben", "process:auftrag_anlegen"],
      },
    ],
  },
  en: {
    overall:
      "The Maschinenauftrag is described end to end, from the enquiry to the invoice; its weaknesses lie in the costing and in the handover to production.",
    strengths: [
      {
        text: "The customer order and its clarification run in the ERP and hand over cleanly to planning.",
        dimension: "systemSupport",
        severity: "medium",
        refs: ["process:auftrag_anlegen", "process:auftragsklaerung"],
      },
    ],
    weaknesses: [
      {
        text: "Costing the quote relies on an Excel workbook, which the value stream should avoid.",
        dimension: "systemSupport",
        severity: "high",
        refs: ["process:angebot_kalkulieren"],
      },
    ],
    ideas: [
      {
        text: "Connect the quote's release directly to the order entry instead of handing it over by mail.",
        dimension: "flow",
        severity: "medium",
        refs: ["process:angebot_freigeben", "process:auftrag_anlegen"],
      },
    ],
  },
};

/**
 * Answers the Maschinenauftrag's reviews with one fixed report in `locale` and an earlier one,
 * both of `COMMIT`, which is `main`'s head in the answer: the report is current, never „veraltet“.
 */
export async function fixValueStreamReview(page: Page, locale: Locale) {
  const latest: ValueStreamReport = {
    id: GUIDE_REPORT_ID,
    valueStream: "valueStream:maschinenauftrag",
    commit: COMMIT,
    locale,
    promptVersion: "1",
    model: "claude-opus-5-5",
    score: 6.8,
    author: { kind: "schedule" },
    createdAt: "2026-11-16T06:10:00.000Z",
    ...REPORT_TEXT[locale],
    tokens: { input: 31200, output: 2100 },
    interviews: [],
    drafts: [],
  };
  const earlier = {
    id: "5b7e2d40-0000-4000-8000-000000000440",
    valueStream: latest.valueStream,
    commit: "0e1d2c3b4a5968778695a4b3c2d1e0f9a8b7c6d5",
    locale,
    promptVersion: "1",
    model: "claude-opus-5-5",
    score: 6.1,
    author: { kind: "schedule" as const },
    createdAt: "2026-11-09T06:10:00.000Z",
  };
  const { overall: _o, strengths: _s, weaknesses: _w, ideas: _i, tokens: _t, ...summary } = latest;
  const { interviews: _n, drafts: _d, ...latestSummary } = summary;
  const body: ValueStreamReportsResponse = {
    valueStream: latest.valueStream,
    mainCommit: COMMIT,
    reports: [latestSummary, earlier],
    latest,
    // The AI on, as where reviews are made; the shot never starts one.
    start: { availability: "available", blocked: null },
  };
  await page.route(
    (url) => url.pathname === "/api/v1/value-stream-reports",
    async (route) => {
      await route.fulfill({ json: body });
    },
  );
}
