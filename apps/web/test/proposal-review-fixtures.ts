// Fixtures for the review page of one proposal: proposal #10 of the Proposal designs (Messeleads),
// its review in each merge state, and a mocked API for `GET /api/v1/proposals/:number[/review]`.
import type {
  ApiErrorCode,
  ProposalComment,
  ProposalDetail,
  ProposalReview,
} from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import { type ApiRequest, apiErrorResponse, json } from "./helpers";
import { BASE, HEAD, proposal } from "./proposal-fixtures";
import { REF_ERROR, SHADOW_IT } from "./review-fixtures";

export const TARGET_HEAD = "9b31e07a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
export const MERGE_BASE = "a7c90f2a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
export const MERGE_COMMIT = "c0ffee0a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";

const SABINE = { id: "u-sabine", displayName: "Sabine Krüger" };
const DIRK = { id: "u-dirk", displayName: "Dirk Mertens" };

/** The Messeleads.xlsx finding the proposal introduces (C4V-LOC-001). */
export const LOCAL_MESSELEADS: Diagnostic = {
  ...SHADOW_IT,
  params: { element: "element:vertrieb.messeleads", department: "org:vertrieb" },
  target: "element:vertrieb.messeleads",
  source: {
    file: "departments/vertrieb/vertrieb.c4v",
    range: { start: { line: 14, character: 2 }, end: { line: 14, character: 12 } },
  },
};

/** Proposal #10 of Sabine Krüger (Vertrieb) with a Rückfrage of Dirk Mertens. */
export function proposalDetail(overrides: Partial<ProposalDetail> = {}): ProposalDetail {
  return {
    ...proposal(10, {
      title: "Messeleads.xlsx im Außendienst",
      origin: "form",
      createdBy: SABINE,
      reviewState: "changes_requested",
      commentCount: 2,
    }),
    description: "Auf Messen erfassen wir Leads in einer Excel-Liste.",
    events: [
      { type: "created", at: "2025-11-03T09:00:00.000Z", by: SABINE, commit: HEAD },
      {
        type: "commented",
        at: "2025-11-03T09:05:00.000Z",
        by: SABINE,
        comment: "c1",
        requestsChanges: false,
      },
      {
        type: "commented",
        at: "2025-11-03T09:12:00.000Z",
        by: DIRK,
        comment: "c2",
        requestsChanges: true,
      },
    ],
    ...overrides,
  };
}

/**
 * The thread of proposal #10 as on the Proposal designs: Sabine's comment (`c1`) and Dirk's
 * Rückfrage (`c2`) anchored to Messeleads.xlsx, matching the `commented` events of
 * `proposalDetail`.
 */
export function proposalComments(): ProposalComment[] {
  return [
    {
      id: "c1",
      proposal: 10,
      author: SABINE,
      body: "Die Liste füllt der Außendienst auf jeder Messe.\nDanach tippt der Innendienst die Leads ins CRM.",
      requestsChanges: false,
      createdAt: "2025-11-03T09:05:00.000Z",
      editedAt: null,
      deletedAt: null,
    },
    {
      id: "c2",
      proposal: 10,
      author: DIRK,
      body: "Bitte nehmen Sie die Übergabe ins CRM mit „Daten fließen anders“ auf.",
      elementKey: "element:vertrieb.messeleads",
      requestsChanges: true,
      createdAt: "2025-11-03T09:12:00.000Z",
      editedAt: null,
      deletedAt: null,
    },
  ];
}

/** A clean, mergeable review: one new system, a changed role and system, a removed element. */
export function proposalReview(overrides: Partial<ProposalReview> = {}): ProposalReview {
  const files: ProposalReview["files"] = overrides.files ?? [
    { path: "departments/einkauf/einkauf.c4v", change: "deleted" },
    { path: "departments/vertrieb/vertrieb.c4v", change: "modified" },
  ];
  return {
    number: 10,
    status: "open",
    head: HEAD,
    targetHead: TARGET_HEAD,
    mergeBase: BASE,
    stale: false,
    mergeable: true,
    conflicts: [],
    compared: "merge",
    from: TARGET_HEAD,
    files,
    textFiles: files,
    diff: {
      added: [{ key: "element:vertrieb.messeleads", kind: "system", department: "org:vertrieb" }],
      removed: [
        {
          key: "element:einkauf.lieferantenbewertung",
          kind: "system",
          department: "org:einkauf",
        },
      ],
      changed: [
        {
          key: "element:crm",
          kind: "system",
          fields: [{ type: "value", path: ["category"], before: "crm", after: "erp" }],
        },
        {
          key: "role:vertrieb.aussendienst",
          kind: "role",
          department: "org:vertrieb",
          fields: [
            { type: "value", path: ["count"], before: 10, after: 12 },
            {
              type: "items",
              path: ["uses"],
              // `Usage` records, as the engine's diff carries `uses` items.
              added: [{ target: "element:vertrieb.messeleads" }],
              removed: [{ purpose: "Leads pflegen", target: "element:crm" }],
            },
          ],
        },
      ],
    },
    diagnostics: { introduced: [LOCAL_MESSELEADS], resolved: [SHADOW_IT] },
    names: {
      "element:crm": "CRM",
      "element:einkauf.lieferantenbewertung": "Lieferantenbewertung.xlsx",
      "element:vertrieb.messeleads": "Messeleads.xlsx",
      "org:einkauf": "Einkauf",
      "org:vertrieb": "Vertrieb",
      "role:vertrieb.aussendienst": "Außendienst",
    },
    parents: {},
    steps: {},
    canMerge: true,
    ...overrides,
  };
}

/** Open, but `main` changed the same file: compared from the merge base, no merge. */
export function conflictReview(): ProposalReview {
  return proposalReview({
    stale: true,
    mergeable: false,
    canMerge: false,
    compared: "head",
    from: MERGE_BASE,
    mergeBase: MERGE_BASE,
    conflicts: [{ path: "catalog/interfaces.c4v", kind: "content" }],
  });
}

/** Clean, but the merge result brings a new error to `main`. */
export function errorReview(): ProposalReview {
  return proposalReview({
    canMerge: false,
    diagnostics: { introduced: [REF_ERROR, LOCAL_MESSELEADS], resolved: [] },
  });
}

/** Merged: the merge commit's first parent → the merge commit. */
export function mergedReview(): ProposalReview {
  return proposalReview({
    status: "merged",
    compared: "merged",
    from: TARGET_HEAD,
    mergeable: false,
    canMerge: false,
  });
}

/** A merged proposal #10: the branch is gone, its head archived. */
export function mergedDetail(): ProposalDetail {
  const open = proposalDetail();
  return {
    ...open,
    status: "merged",
    reviewState: undefined,
    events: [
      ...open.events,
      { type: "merged", at: "2025-11-03T10:00:00.000Z", by: DIRK, commit: MERGE_COMMIT },
    ],
  };
}

/** A declined proposal #10 with the reviewer's reason. */
export function declinedDetail(): ProposalDetail {
  const open = proposalDetail();
  return {
    ...open,
    status: "declined",
    reviewState: undefined,
    events: [
      ...open.events,
      {
        type: "declined",
        at: "2025-11-03T10:00:00.000Z",
        by: DIRK,
        reason: "Die Liste gibt es nicht mehr.",
      },
    ],
  };
}

/** An error answer with a given code, e.g. 404 `proposal_head_missing` after a partial restore. */
export interface ReviewProblem {
  readonly problem: { readonly status: number; readonly code: ApiErrorCode };
}

/**
 * `GET /api/v1/proposals/:number`, `…/review` and `…/comments`: the detail, review and thread
 * given (default: no comments; a number fails the route with that status: 404
 * `proposal_not_found`, else `internal_error`; a `ReviewProblem` as `review` answers its own
 * error code). Records the paths.
 */
export function proposalReviewRoutes(
  options: {
    readonly detail?: ProposalDetail | number;
    /** A status answers 404 `proposal_not_found` or 500; a problem answers its own code. */
    readonly review?: ProposalReview | number | ReviewProblem;
    readonly comments?: readonly ProposalComment[] | number;
  } = {},
) {
  const requests: string[] = [];
  const answer = (
    value: ProposalDetail | ProposalReview | { comments: unknown } | number | ReviewProblem,
  ) =>
    typeof value === "number"
      ? apiErrorResponse(value, value === 404 ? "proposal_not_found" : "internal_error")
      : "problem" in value
        ? apiErrorResponse(value.problem.status, value.problem.code)
        : json(200, value);
  const routes = (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost");
    if (request.method !== "GET") return undefined;
    const match = /^\/api\/v1\/proposals\/(\d+)(\/review|\/comments)?$/.exec(url.pathname);
    if (match === null) return undefined;
    requests.push(url.pathname);
    if (match[2] === "/comments") {
      const comments = options.comments ?? [];
      return answer(typeof comments === "number" ? comments : { comments });
    }
    return match[2] === undefined
      ? answer(options.detail ?? proposalDetail())
      : answer(options.review ?? proposalReview());
  };
  return { routes, requests };
}
