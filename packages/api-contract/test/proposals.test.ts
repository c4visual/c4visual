import {
  CLIENT_ORIGINS,
  CommentBody,
  CommentParams,
  CommitToProposalRequest,
  CreateCommentRequest,
  CreateProposalRequest,
  DeclineProposalRequest,
  EditCommentRequest,
  EditProposalRequest,
  MergeConflictDetails,
  MergeProposalRequest,
  MergeProposalResponse,
  ORIGINS,
  PROPOSAL_EDITABLE_FIELDS,
  PROPOSAL_EVENT_TYPES,
  PROPOSAL_LIST_SUMMARIES_MAX,
  PROPOSAL_ORIGINS,
  PROPOSAL_REDACTABLE_FIELDS,
  PROPOSAL_REDACTED_TEXT,
  PROPOSAL_SORTS,
  PROPOSAL_STATUSES,
  ProposalActivity,
  ProposalComment,
  ProposalCommentsResponse,
  ProposalDescription,
  ProposalDetail,
  ProposalEvent,
  ProposalListItem,
  ProposalNumber,
  ProposalParams,
  ProposalRef,
  ProposalSummary,
  ProposalsQuery,
  ProposalsResponse,
  ProposalTitle,
  ProposalTotals,
  parseRequest,
  RedactProposalRequest,
  RefInfo,
  ROUTES,
} from "@c4visual/api-contract";
import { describe, expect, expectTypeOf, test } from "vitest";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const BASE = "89abcdef0123456789abcdef0123456789abcdef";
const AT = "2026-11-05T09:30:00.000Z";
const eva = { id: "u-eva", displayName: "Eva Vertrieb" };
const otto = { id: "u-otto", displayName: null };

const summary = {
  number: 42,
  ref: "proposal/42",
  title: "Vertrieb: CRM-Nutzung ergänzen",
  status: "open",
  origin: "form",
  target: "main",
  departments: ["org:vertrieb"],
  touchesCatalog: false,
  createdBy: eva,
  createdAt: AT,
  updatedAt: AT,
  head: HEAD,
  base: BASE,
  stale: false,
  commentCount: 2,
} as const;

const changes = {
  upsert: [{ path: "departments/vertrieb/systems.c4v", content: "uses crm\n" }],
};

describe("numbers, refs and titles", () => {
  test("ProposalNumber is a positive safe integer", () => {
    expect(ProposalNumber.parse(1)).toBe(1);
    expect(ProposalNumber.parse(999_999_999_999_999)).toBe(999_999_999_999_999);
    for (const invalid of [0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER, Number.NaN]) {
      expect(ProposalNumber.safeParse(invalid).success, String(invalid)).toBe(false);
    }
  });

  test("ProposalParams takes the number as path text or as a number", () => {
    expect(ProposalParams.parse({ number: "42" })).toEqual({ number: 42 });
    expect(ProposalParams.parse({ number: 7 })).toEqual({ number: 7 });
    expectTypeOf(ProposalParams.parse({ number: "42" }).number).toEqualTypeOf<number>();
    for (const invalid of ["0", "042", "-1", "1e3", "4.2", "activity", "", "1234567890123456"]) {
      expect(ProposalParams.safeParse({ number: invalid }).success, invalid).toBe(false);
    }
    expect(ProposalParams.safeParse({ number: "1", extra: "x" }).success).toBe(false);
  });

  test("ProposalRef accepts proposal branches only, numbered or pushed by git", () => {
    expect(ProposalRef.parse("proposal/42")).toBe("proposal/42");
    expect(ProposalRef.parse("proposal/crm-usage")).toBe("proposal/crm-usage");
    for (const invalid of ["main", "scenario/erp-2027", "snapshot/ist-2026-q4", "proposal/"]) {
      expect(ProposalRef.safeParse(invalid).success, invalid).toBe(false);
    }
  });

  test("ProposalTitle is one trimmed line of 1-120 characters", () => {
    expect(ProposalTitle.parse("  CRM-Nutzung  ")).toBe("CRM-Nutzung");
    expect(ProposalTitle.parse("x".repeat(120))).toHaveLength(120);
    for (const invalid of ["", "   ", "x".repeat(121), "two\nlines", "cr\rhere"]) {
      expect(ProposalTitle.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });
});

describe("summary and detail", () => {
  test("ProposalSummary accepts an open proposal, with and without a review state", () => {
    expect(ProposalSummary.parse(summary)).toEqual(summary);
    const asked = { ...summary, reviewState: "changes_requested" };
    expect(ProposalSummary.parse(asked).reviewState).toBe("changes_requested");
    for (const status of PROPOSAL_STATUSES) {
      expect(ProposalSummary.safeParse({ ...summary, status }).success, status).toBe(true);
    }
    for (const origin of PROPOSAL_ORIGINS) {
      expect(ProposalSummary.safeParse({ ...summary, origin }).success, origin).toBe(true);
    }
    expect(ProposalSummary.safeParse({ ...summary, target: "scenario/erp-2027" }).success).toBe(
      true,
    );
  });

  test("ProposalSummary lists redacted texts, which read the fixed text", () => {
    const redacted = {
      ...summary,
      status: "declined",
      title: PROPOSAL_REDACTED_TEXT,
      redacted: ["title", "reason"],
    };
    expect(ProposalSummary.parse(redacted)).toEqual(redacted);
    expect(ProposalTitle.parse(PROPOSAL_REDACTED_TEXT)).toBe(PROPOSAL_REDACTED_TEXT);
    for (const invalid of [[], ["body"]]) {
      expect(ProposalSummary.safeParse({ ...summary, redacted: invalid }).success).toBe(false);
    }
  });

  test("ProposalSummary refuses wrong statuses, targets, refs and departments", () => {
    for (const invalid of [
      { ...summary, status: "closed" },
      { ...summary, reviewState: "approved" },
      { ...summary, origin: "rest" },
      { ...summary, origin: "ref" },
      { ...summary, target: "proposal/7" },
      { ...summary, target: "snapshot/ist-2026-q4" },
      { ...summary, ref: "main" },
      { ...summary, departments: ["vertrieb"] },
      { ...summary, head: "abc1234" },
      { ...summary, commentCount: -1 },
      { ...summary, createdAt: "today" },
      { ...summary, stale: undefined },
    ]) {
      expect(ProposalSummary.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  const events = [
    { type: "created", at: AT, by: eva, commit: BASE },
    { type: "committed", at: AT, by: eva, commit: HEAD, origin: "editor" },
    { type: "refreshed", at: AT, by: otto, commit: HEAD, targetHead: BASE, resolved: true },
    { type: "review_restarted", at: AT, by: eva, from: BASE, to: HEAD },
    { type: "commented", at: AT, by: otto, comment: "c1", requestsChanges: true },
    { type: "merged", at: AT, by: otto, commit: HEAD },
    { type: "declined", at: AT, by: otto, reason: "Gehört in den Katalog" },
    { type: "withdrawn", at: AT, by: eva },
    { type: "reconciled", at: AT, by: null, status: "declined" },
  ] as const;

  test("ProposalEvent has one shape per event type", () => {
    expect(events.map((event) => event.type)).toEqual([...PROPOSAL_EVENT_TYPES]);
    for (const event of events) expect(ProposalEvent.parse(event), event.type).toEqual(event);
    // The merge the server found after a restore; an older server does not name it.
    const found = { type: "reconciled", at: AT, by: null, status: "merged", commit: HEAD } as const;
    expect(ProposalEvent.parse(found)).toEqual(found);
  });

  test("ProposalEvent refuses unknown types and missing fields", () => {
    for (const invalid of [
      { type: "approved", at: AT, by: otto },
      { type: "committed", at: AT, by: eva, commit: HEAD },
      { type: "committed", at: AT, by: eva, commit: HEAD, origin: "rest" },
      { type: "committed", at: AT, by: eva, commit: HEAD, origin: "ref" },
      { type: "declined", at: AT, by: otto },
      { type: "reconciled", at: AT, by: null, status: "withdrawn" },
      { type: "withdrawn", at: AT },
    ]) {
      expect(ProposalEvent.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  test("ProposalDetail adds the description and the timeline to the summary", () => {
    const detail = { ...summary, description: "", events: [...events] };
    expect(ProposalDetail.parse(detail)).toEqual(detail);
    expectTypeOf<ProposalDetail>().toExtend<ProposalSummary>();
    expect(ProposalDetail.safeParse(summary).success).toBe(false);
    expect(ProposalDetail.safeParse({ ...detail, description: "x".repeat(4001) }).success).toBe(
      false,
    );
  });

  test("ProposalsResponse is one page with an opaque cursor or null, and the totals", () => {
    const item = { ...summary, unread: true };
    const totals = { open: 1, merged: 0, declined: 2, withdrawn: 0 };
    expect(
      ProposalsResponse.parse({ proposals: [item], nextCursor: "n41", totals }).nextCursor,
    ).toBe("n41");
    // List items carry the caller's unread marker; a bare summary is no list item.
    expect(ProposalListItem.parse(item).unread).toBe(true);
    expect(
      ProposalsResponse.safeParse({ proposals: [summary], nextCursor: null, totals }).success,
    ).toBe(false);
    expect(ProposalsResponse.parse({ proposals: [], nextCursor: null, totals }).totals).toEqual(
      totals,
    );
    expect(ProposalsResponse.safeParse({ proposals: [], totals }).success).toBe(false);
    expect(ProposalsResponse.safeParse({ proposals: [], nextCursor: "", totals }).success).toBe(
      false,
    );
    // Every status counts, never negative.
    expect(ProposalsResponse.safeParse({ proposals: [], nextCursor: null }).success).toBe(false);
    expect(ProposalTotals.safeParse({ open: 1, merged: 0, declined: 0 }).success).toBe(false);
    expect(ProposalTotals.safeParse({ ...totals, open: -1 }).success).toBe(false);
    expect(Object.keys(ProposalTotals.shape)).toEqual([...PROPOSAL_STATUSES]);
  });

  test("ProposalListItem carries a row's change summary, conflict, Rückfrage and close", () => {
    const addInterface = { op: "addInterface", params: { source: "element:crm" } } as const;
    const item = {
      ...summary,
      unread: false,
      changeSummary: { summaries: [addInterface], count: 3 },
      conflict: true,
      changesRequest: { by: otto, at: AT },
      closedBy: eva,
      closeReason: "Gehört in den Katalog",
    };
    expect(ProposalListItem.parse(item)).toEqual(item);
    // Every field is optional: a row of files only, closed or without a Rückfrage has none.
    expect(ProposalListItem.parse({ ...summary, unread: false })).toEqual({
      ...summary,
      unread: false,
    });
    const tooMany = Array.from({ length: PROPOSAL_LIST_SUMMARIES_MAX + 1 }, () => addInterface);
    // A proposal with a commit of files: the lines of its model diff.
    const diffLines = [
      { change: "added", key: "interface:crm_erp", kind: "interface", name: "CRM → ERP" },
      {
        change: "stepRenamed",
        key: "process:o2c",
        kind: "process",
        name: "Order-to-Cash",
        step: "Bonität prüfen",
        from: "Auftrag prüfen",
      },
    ];
    const fromFiles = { ...item, changeSummary: { summaries: diffLines, count: 7 } };
    expect(ProposalListItem.parse(fromFiles)).toEqual(fromFiles);
    // A value scale that differs is a line too: its property, no element.
    const scaleLines = [
      { change: "scaleAdded", property: "aufwand" },
      { change: "scaleChanged", property: "criticality" },
    ];
    const scales = { ...item, changeSummary: { summaries: scaleLines, count: 3 } };
    expect(ProposalListItem.parse(scales)).toEqual(scales);
    const removedScale = { change: "scaleRemoved", property: "lifecycle" };
    const mixed = { ...item, changeSummary: { summaries: [diffLines[0], removedScale], count: 2 } };
    expect(ProposalListItem.parse(mixed)).toEqual(mixed);
    const [added] = diffLines;
    for (const changeSummary of [
      { summaries: [], count: 0 },
      { summaries: tooMany, count: tooMany.length },
      { summaries: [addInterface, addInterface], count: 1 },
      { summaries: [{ op: "dropTable", params: {} }], count: 1 },
      { summaries: [{ ...added, change: "moved" }], count: 1 },
      { summaries: [{ ...added, kind: "spreadsheet" }], count: 1 },
      { summaries: [{ ...added, key: "crm_erp" }], count: 1 },
      { summaries: [{ ...added, params: {} }], count: 1 },
      { summaries: [{ change: "added", key: "interface:crm_erp", kind: "interface" }], count: 1 },
      // A scale line has a property and nothing of an element; an element line has no property.
      { summaries: [{ change: "scaleChanged" }], count: 1 },
      { summaries: [{ change: "scaleChanged", property: "" }], count: 1 },
      { summaries: [{ change: "changed", property: "criticality" }], count: 1 },
      { summaries: [{ ...added, change: "scaleAdded" }], count: 1 },
      { summaries: [{ ...added, property: "criticality" }], count: 1 },
      { summaries: [{ ...removedScale, name: "Lebenszyklus" }], count: 1 },
    ]) {
      expect(
        ProposalListItem.safeParse({ ...item, changeSummary }).success,
        JSON.stringify(changeSummary),
      ).toBe(false);
    }
    expect(ProposalListItem.safeParse({ ...item, changesRequest: { by: otto } }).success).toBe(
      false,
    );
  });
});

describe("activity", () => {
  test("ProposalActivity counts what waits for review and the caller's proposals with news", () => {
    expect(ProposalActivity.parse({ awaitingReview: 3, mineWithNews: 0 })).toEqual({
      awaitingReview: 3,
      mineWithNews: 0,
    });
    for (const wrong of [
      { awaitingReview: -1, mineWithNews: 0 },
      { awaitingReview: 1.5, mineWithNews: 0 },
      { awaitingReview: 0 },
    ]) {
      expect(ProposalActivity.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
  });
});

describe("proposal origins", () => {
  test("PROPOSAL_ORIGINS are ORIGINS without the audit-only ref, in their order", () => {
    expect(PROPOSAL_ORIGINS).toEqual(ORIGINS.filter((origin) => origin !== "ref"));
    expect(PROPOSAL_ORIGINS).not.toContain("ref");
  });
});

describe("list filters", () => {
  test("ProposalsQuery accepts single and repeated filters, a sort, a cursor and a limit", () => {
    expect(ProposalsQuery.parse({})).toEqual({});
    expect(
      ProposalsQuery.parse({
        status: "open",
        target: ["main", "scenario/erp-2027"],
        department: "org:vertrieb",
        origin: ["form", "interview"],
        createdBy: "u-eva",
        orDepartment: ["org:vertrieb", "org:einkauf"],
        reviewState: "changes_requested",
        sort: "updated",
        cursor: "n41",
        limit: "20",
      }),
    ).toEqual({
      status: ["open"],
      target: ["main", "scenario/erp-2027"],
      department: ["org:vertrieb"],
      origin: ["form", "interview"],
      createdBy: "u-eva",
      orDepartment: ["org:vertrieb", "org:einkauf"],
      reviewState: ["changes_requested"],
      sort: "updated",
      cursor: "n41",
      limit: 20,
    });
    expect(ProposalsQuery.parse({ limit: 100 }).limit).toBe(100);
    expect(PROPOSAL_SORTS).toEqual(["number", "updated"]);
  });

  test("ProposalsQuery refuses unknown values, limits out of range and unknown keys", () => {
    for (const invalid of [
      { status: "closed" },
      { target: "proposal/7" },
      { department: "vertrieb" },
      { origin: "rest" },
      // `ref` is an origin of the audit trail only; no proposal has it.
      { origin: "ref" },
      { origin: ["form", "ref"] },
      { limit: "0" },
      { limit: "101" },
      { limit: "ten" },
      { limit: 2.5 },
      { cursor: "" },
      { sort: "created" },
      { orDepartment: "vertrieb", createdBy: "u-eva" },
      // orDepartment widens createdBy: alone it has nothing to widen.
      { orDepartment: "org:vertrieb" },
      { author: "u-eva" },
    ]) {
      expect(ProposalsQuery.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });
});

describe("create, commit, withdraw and decline", () => {
  const create = {
    title: "CRM-Nutzung ergänzen",
    target: "main",
    baseCommit: BASE,
    changes,
    origin: "form",
  } as const;

  test("CreateProposalRequest takes a change set on a base commit of main or a scenario", () => {
    expect(CreateProposalRequest.parse(create)).toEqual({
      ...create,
      changes: { ...changes, delete: [] },
    });
    const full = {
      ...create,
      title: " CRM ",
      description: "Warum: …",
      target: "scenario/erp-2027",
      message: "Add CRM usage",
      requestId: "10000000-0000-4000-8000-000000000001",
    };
    expect(CreateProposalRequest.parse(full)).toMatchObject({
      title: "CRM",
      requestId: full.requestId,
      message: full.message,
    });
    for (const origin of CLIENT_ORIGINS) {
      expect(CreateProposalRequest.safeParse({ ...create, origin }).success, origin).toBe(true);
    }
  });

  test("CreateProposalRequest refuses server origins, a transport and bad fields", () => {
    for (const origin of ["mcp", "git", "merge", "interview"]) {
      expect(CreateProposalRequest.safeParse({ ...create, origin }).success, origin).toBe(false);
    }
    for (const invalid of [
      { ...create, transport: "rest" },
      { ...create, title: "" },
      { ...create, title: "x".repeat(121) },
      { ...create, description: "x".repeat(4001) },
      { ...create, target: "proposal/7" },
      { ...create, target: "snapshot/ist-2026-q4" },
      { ...create, baseCommit: "main" },
      { ...create, baseCommit: null },
      { ...create, changes: { upsert: [{ path: "x.c4v" }] } },
      { ...create, message: "" },
      { ...create, requestId: "again" },
      { title: create.title, target: "main", baseCommit: BASE, origin: "form" },
    ]) {
      expect(CreateProposalRequest.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
    expect(
      CreateProposalRequest.safeParse({ ...create, description: "x".repeat(4000) }).success,
    ).toBe(true);
  });

  test("CreateProposalRequest leaves the change-set rules to the handler", () => {
    // `invalid_changes` (422) and 413 come from checkFileChanges with the server's limits.
    const unsafe = { ...create, changes: { upsert: [{ path: "../x.c4v", content: "" }] } };
    expect(CreateProposalRequest.safeParse(unsafe).success).toBe(true);
  });

  test("both proposal writes take the editor's recorded moves, as commitChanges does", () => {
    const movedPaths = { "catalog/systems.c4v": "catalog/it/systems.c4v" };
    const commit = { expectedHead: HEAD, changes, origin: "editor" };
    expect(CreateProposalRequest.parse({ ...create, movedPaths }).movedPaths).toEqual(movedPaths);
    expect(CommitToProposalRequest.parse({ ...commit, movedPaths }).movedPaths).toEqual(movedPaths);
    expect(CreateProposalRequest.parse(create).movedPaths).toBeUndefined();
    expect(CreateProposalRequest.safeParse({ ...create, movedPaths: ["a.c4v"] }).success).toBe(
      false,
    );
  });

  test("both proposal writes take the editor's renamed keys, as commitChanges does", () => {
    const renamedKeys = { "element:erp": "element:sap" };
    const commit = { expectedHead: HEAD, changes, origin: "editor" };
    expect(CreateProposalRequest.parse({ ...create, renamedKeys }).renamedKeys).toEqual(
      renamedKeys,
    );
    expect(CommitToProposalRequest.parse({ ...commit, renamedKeys }).renamedKeys).toEqual(
      renamedKeys,
    );
    expect(CreateProposalRequest.parse(create).renamedKeys).toBeUndefined();
    for (const invalid of [{ erp: "element:sap" }, { "element:erp": "sap" }, ["element:erp"]]) {
      const body = JSON.stringify(invalid);
      expect(
        CreateProposalRequest.safeParse({ ...create, renamedKeys: invalid }).success,
        body,
      ).toBe(false);
      expect(
        CommitToProposalRequest.safeParse({ ...commit, renamedKeys: invalid }).success,
        body,
      ).toBe(false);
    }
  });

  test("CommitToProposalRequest needs the expected head and a client origin", () => {
    const commit = { expectedHead: HEAD, changes, origin: "editor" };
    expect(CommitToProposalRequest.parse(commit)).toEqual({
      ...commit,
      changes: { ...changes, delete: [] },
    });
    for (const invalid of [
      { changes, origin: "editor" },
      { ...commit, expectedHead: "abc" },
      { ...commit, origin: "mcp" },
      { ...commit, title: "x" },
    ]) {
      expect(CommitToProposalRequest.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });

  test("DeclineProposalRequest needs a reason of 1-4000 characters", () => {
    expect(DeclineProposalRequest.parse({ reason: " Doppelt " })).toEqual({ reason: "Doppelt" });
    for (const invalid of [{}, { reason: "" }, { reason: "  " }, { reason: "x".repeat(4001) }]) {
      expect(DeclineProposalRequest.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });

  test("RedactProposalRequest names 1-3 fields, each once; admins only, session only", () => {
    expect(PROPOSAL_REDACTABLE_FIELDS).toEqual(["title", "description", "reason"]);
    expect(RedactProposalRequest.parse({ fields: ["reason", "title"] })).toEqual({
      fields: ["reason", "title"],
    });
    for (const invalid of [
      {},
      { fields: [] },
      { fields: ["title", "title"] },
      { fields: ["body"] },
      { fields: ["title"], text: "x" },
    ]) {
      expect(RedactProposalRequest.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
    const route = ROUTES.redactProposal;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/proposals/:number/redact",
      "admin",
      "none",
      200,
    ]);
    expect(route.errors).toEqual(["proposal_not_found", "proposal_open"]);
  });

  test("EditProposalRequest takes a title, a description or both; keyuser, propose", () => {
    expect(PROPOSAL_EDITABLE_FIELDS).toEqual(["title", "description"]);
    expect(EditProposalRequest.parse({ title: "  CRM einführen " })).toEqual({
      title: "CRM einführen",
    });
    // An empty description empties it; it is kept as written.
    expect(EditProposalRequest.parse({ description: "" })).toEqual({ description: "" });
    expect(EditProposalRequest.parse({ title: "a", description: " b\nc " })).toEqual({
      title: "a",
      description: " b\nc ",
    });
    for (const invalid of [
      {},
      { title: "" },
      { title: "  " },
      { title: "Zwei\nZeilen" },
      { title: "x".repeat(121) },
      { description: "x".repeat(4001) },
      { title: "a", reason: "b" },
    ]) {
      expect(EditProposalRequest.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
    const route = ROUTES.editProposal;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "PATCH",
      "/api/v1/proposals/:number",
      "keyuser",
      "propose",
      200,
    ]);
    expect("grantAware" in route).toBe(false);
    expect(route.errors).toEqual(["proposal_not_found", "proposal_not_open"]);
    expect(
      parseRequest(ROUTES.editProposal, { params: { number: "42" }, body: { title: "Neu" } }),
    ).toEqual({ success: true, data: { params: { number: 42 }, body: { title: "Neu" } } });
  });

  test("MergeProposalRequest names both reviewed heads and an optional message", () => {
    const merge = { expectedHead: HEAD, expectedTargetHead: BASE };
    expect(MergeProposalRequest.parse(merge)).toEqual(merge);
    expect(MergeProposalRequest.parse({ ...merge, message: " Merge\n" })).toEqual({
      ...merge,
      message: "Merge",
    });
    for (const invalid of [
      { expectedHead: HEAD },
      { expectedTargetHead: BASE },
      { ...merge, expectedTargetHead: "main" },
      { ...merge, message: " " },
      { ...merge, message: "x".repeat(4001) },
      { ...merge, resolutions: {} },
    ]) {
      expect(MergeProposalRequest.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  test("MergeProposalResponse is the merged summary and the merge commit", () => {
    const answer = { proposal: { ...summary, status: "merged" }, commit: BASE };
    expect(MergeProposalResponse.parse(answer)).toEqual(answer);
    expect(MergeProposalResponse.safeParse({ ...answer, commit: "main" }).success).toBe(false);
  });

  test("MergeConflictDetails lists the paths, or says the histories are unrelated", () => {
    const conflicts = [{ path: "departments/vertrieb/o2c.bpmn", kind: "content" }];
    expect(MergeConflictDetails.parse({ conflicts })).toEqual({ conflicts });
    const unrelated = { conflicts: [], reason: "unrelated-histories" };
    expect(MergeConflictDetails.parse(unrelated)).toEqual(unrelated);
    expect(MergeConflictDetails.safeParse({ conflicts, reason: "other" }).success).toBe(false);
  });
});

describe("comments", () => {
  test("CreateCommentRequest takes text, an optional anchor and an optional 'Rückfrage'", () => {
    expect(CreateCommentRequest.parse({ body: "Passt." })).toEqual({ body: "Passt." });
    const asked = { body: "  Welche Daten?\n", elementKey: "element:crm", requestsChanges: true };
    expect(CreateCommentRequest.parse(asked)).toEqual(asked);
    expect(CreateCommentRequest.safeParse({ body: "x".repeat(4000) }).success).toBe(true);
  });

  test("CreateCommentRequest refuses empty or long text, bad anchors and unknown keys", () => {
    for (const invalid of [
      {},
      { body: "" },
      { body: " \n\t" },
      { body: "x".repeat(4001) },
      { body: "ok", elementKey: "crm" },
      { body: "ok", requestsChanges: "yes" },
      { body: "ok", html: "<b>ok</b>" },
    ]) {
      expect(CreateCommentRequest.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  test("EditCommentRequest changes the text only", () => {
    expect(EditCommentRequest.parse({ body: "Neu" })).toEqual({ body: "Neu" });
    expect(EditCommentRequest.safeParse({ body: "Neu", requestsChanges: true }).success).toBe(
      false,
    );
    expect(EditCommentRequest.safeParse({ body: "Neu", elementKey: "element:crm" }).success).toBe(
      false,
    );
  });

  test("CommentParams take the proposal number and an opaque comment id", () => {
    expect(CommentParams.parse({ number: "42", commentId: "c_01" })).toEqual({
      number: 42,
      commentId: "c_01",
    });
    for (const commentId of ["", "a/b", "x".repeat(65)]) {
      expect(CommentParams.safeParse({ number: "42", commentId }).success, commentId).toBe(false);
    }
  });

  const comment = {
    id: "c1",
    proposal: 42,
    author: otto,
    body: "Welche Daten liest das CRM?",
    elementKey: "element:crm",
    requestsChanges: true,
    createdAt: AT,
    editedAt: null,
    deletedAt: null,
  } as const;

  test("ProposalComment carries the anchor, the 'Rückfrage' mark and soft deletes", () => {
    expect(ProposalComment.parse(comment)).toEqual(comment);
    const { elementKey: _, ...unanchored } = comment;
    expect(ProposalComment.parse(unanchored).elementKey).toBeUndefined();
    const deleted = { ...comment, body: "", deletedAt: AT };
    expect(ProposalComment.parse(deleted).deletedAt).toBe(AT);
    expect(ProposalCommentsResponse.parse({ comments: [comment, deleted] }).comments).toHaveLength(
      2,
    );
    expect(ProposalComment.safeParse({ ...comment, requestsChanges: undefined }).success).toBe(
      false,
    );
    expect(ProposalComment.safeParse({ ...comment, editedAt: undefined }).success).toBe(false);
  });
});

describe("RefInfo.proposal", () => {
  const ref = {
    name: "proposal/42",
    kind: "proposal",
    commit: HEAD,
    committedAt: AT,
    author: "Anna Weiß",
  } as const;

  test("a proposal ref may name its open proposal's number and title", () => {
    const named = { ...ref, proposal: { number: 42, title: "CRM-Nutzung ergänzen" } };
    expect(RefInfo.parse(named)).toEqual(named);
    expect(RefInfo.parse(ref).proposal).toBeUndefined();
    expect(
      RefInfo.parse({ ...ref, name: "proposal/crm", proposal: { number: 7, title: "CRM" } }),
    ).toMatchObject({ proposal: { number: 7 } });
  });

  test("other ref kinds carry no proposal; number and title are checked", () => {
    const proposal = { number: 42, title: "CRM" };
    expect(RefInfo.safeParse({ ...ref, name: "main", kind: "main", proposal }).success).toBe(false);
    expect(RefInfo.safeParse({ ...ref, proposal: { number: 0, title: "CRM" } }).success).toBe(
      false,
    );
    expect(RefInfo.safeParse({ ...ref, proposal: { number: 42, title: "" } }).success).toBe(false);
    expect(RefInfo.safeParse({ ...ref, proposal: { number: 42 } }).success).toBe(false);
  });
});

test("proposal details retain strict summary-only operation batches and old file proposals", () => {
  const detail = { ...summary, description: "", events: [] };
  const batch = {
    commit: HEAD,
    summaries: [{ op: "setDescription", params: { element: "org:vertrieb" } }],
    extraPaths: ["departments/vertrieb/processes/o2c.bpmn"],
  };
  expect(ProposalDetail.parse({ ...detail, operations: [batch] })).toHaveProperty("operations", [
    batch,
  ]);
  expect(ProposalDetail.parse(detail)).not.toHaveProperty("operations");
  expect(
    ProposalDetail.safeParse({ ...detail, operations: [{ ...batch, operations: ["raw"] }] })
      .success,
  ).toBe(false);
  expect(
    ProposalDetail.safeParse({ ...detail, operations: [{ ...batch, extraPaths: ["../secret"] }] })
      .success,
  ).toBe(false);
});

describe("texts stored in PostgreSQL and git refuse NUL", () => {
  // PostgreSQL text columns and git messages hold no NUL: refused before anything is written,
  // as `SnapshotNote` and the interview briefing do.
  const nul = "Doppelt\u0000";
  const heads = { expectedHead: "a".repeat(40), expectedTargetHead: "b".repeat(40) };

  test("title, description, comment, decline reason and commit message", () => {
    expect(ProposalTitle.safeParse(nul).success).toBe(false);
    expect(ProposalDescription.safeParse(nul).success).toBe(false);
    expect(CommentBody.safeParse(nul).success).toBe(false);
    expect(DeclineProposalRequest.safeParse({ reason: nul }).success).toBe(false);
    expect(MergeProposalRequest.safeParse({ ...heads, message: nul }).success).toBe(false);
    expect(MergeProposalRequest.safeParse({ ...heads, message: "Doppelt" }).success).toBe(true);
  });

  test("line breaks and tabs stay as written", () => {
    expect(ProposalDescription.parse("Zeile 1\r\nZeile 2\t")).toBe("Zeile 1\r\nZeile 2\t");
    expect(CommentBody.parse("Siehe\nunten")).toBe("Siehe\nunten");
    expect(DeclineProposalRequest.parse({ reason: "Doppelt\nsiehe #6" }).reason).toBe(
      "Doppelt\nsiehe #6",
    );
  });
});
