import type { AdminApiToken, AuditEntry } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  filterAllTokens,
  ownerName,
  sortAllTokens,
  tokenCounts,
} from "../src/features/admin/all-tokens";
import {
  auditCommits,
  auditPaths,
  auditPerson,
  auditQuery,
  auditWhat,
  compactAuditSearch,
  isAuditFiltered,
  parseAuditSearch,
} from "../src/features/admin/audit";

const UUID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ANNA = { id: UUID(1), displayName: "Anna Weber", deleted: false };
const BEN = { id: UUID(2), displayName: "Ben Krause", deleted: false };
const NOW = Date.parse("2026-11-06T12:00:00.000Z");
const A = "a".repeat(40);
const B = "b".repeat(40);

function entry(overrides: Partial<AuditEntry>): AuditEntry {
  return {
    id: "1",
    at: "2026-11-06T10:00:00.000Z",
    type: "ref-update",
    actor: ANNA,
    token: null,
    transport: "rest",
    origin: "editor",
    ref: "main",
    old: A,
    new: B,
    paths: [],
    pathCount: 0,
    proposal: null,
    apiToken: null,
    roleMapping: null,
    roleAssignment: null,
    redaction: null,
    sessions: null,
    comment: null,
    ...overrides,
  };
}

test("AI configuration changes and mirror syncs have a specific audit sentence without values", () => {
  expect(
    auditWhat(entry({ type: "ai-settings-change", origin: null, ref: null, old: null, new: null })),
  ).toEqual({ key: "aiSettingsChanged" });
  const switches = { on: ["enabled" as const], off: [], unseen: false };
  const change = {
    type: "ai-settings-change",
    origin: null,
    ref: null,
    old: null,
    new: null,
  } as const;
  expect(auditWhat(entry({ ...change, aiSwitches: switches }))).toEqual({
    ...{ key: "aiSwitched", on: ["enabled"], off: [] },
  });
  expect(auditWhat(entry({ ...change, aiSwitches: { ...switches, unseen: true } }))).toMatchObject({
    key: "aiSwitchedUnseen",
  });
  expect(
    auditWhat(entry({ type: "mirror-sync", origin: null, ref: null, old: null, new: null })),
  ).toEqual({ key: "mirrorSynced" });
});

test("a connection check has a sentence with its outcome; an event without one is unknown", () => {
  const check = {
    type: "ai-connection-check",
    origin: null,
    ref: null,
    old: null,
    new: null,
  } as const;
  expect(auditWhat(entry({ ...check, aiCheck: { outcome: "key_refused" } }))).toEqual({
    key: "aiConnectionChecked",
    outcome: "key_refused",
  });
  expect(auditWhat(entry(check))).toEqual({ key: "unknown" });
});

test("a project briefing change names its action and version, never a text (ADR-0017)", () => {
  const change = {
    type: "interview-briefing-change",
    origin: null,
    ref: null,
    old: null,
    new: null,
  } as const;
  expect(
    auditWhat(entry({ ...change, briefing: { action: "save", version: 4, restoredFrom: null } })),
  ).toEqual({ key: "briefingSaved", version: 4, restoredFrom: null });
  expect(
    auditWhat(entry({ ...change, briefing: { action: "restore", version: 5, restoredFrom: 2 } })),
  ).toEqual({ key: "briefingRestored", version: 5, restoredFrom: 2 });
  expect(
    auditWhat(entry({ ...change, briefing: { action: "reset", version: 6, restoredFrom: null } })),
  ).toEqual({ key: "briefingReset", version: 6, restoredFrom: null });
  expect(auditWhat(entry(change))).toEqual({ key: "unknown" });
});

test("sign-ins have a sentence per method, failed ones with their number", () => {
  const signIn = { origin: null, ref: null, old: null, new: null } as const;
  expect(
    auditWhat(entry({ ...signIn, type: "login", login: { method: "local", count: 1 } })),
  ).toEqual({ key: "signedInLocal" });
  expect(
    auditWhat(entry({ ...signIn, type: "login", login: { method: "oidc", count: 1 } })),
  ).toEqual({ key: "signedInOidc" });
  expect(
    auditWhat(
      entry({
        ...signIn,
        type: "login-failed",
        actor: null,
        transport: null,
        login: { method: "local", count: 37 },
      }),
    ),
  ).toEqual({ key: "signInFailed", count: 37 });
  // An event without its details is unknown, as every other type.
  expect(auditWhat(entry({ ...signIn, type: "login" }))).toEqual({ key: "unknown" });
  expect(auditWhat(entry({ ...signIn, type: "login-failed" }))).toEqual({ key: "unknown" });
});

describe("audit search", () => {
  test("keeps valid filters, drops invalid ones", () => {
    expect(
      parseAuditSearch({
        period: "7d",
        kind: "model",
        origin: "git",
        ref: "main",
        actor: UUID(1),
      }),
    ).toEqual({ period: "7d", kind: "model", origin: "git", ref: "main", actor: UUID(1) });
    expect(
      parseAuditSearch({ period: "1y", kind: "x", origin: "fax", ref: "", actor: "anna" }),
    ).toEqual({
      period: undefined,
      kind: undefined,
      origin: undefined,
      ref: undefined,
      actor: undefined,
    });
  });

  test("the default period is no filter", () => {
    expect(compactAuditSearch({ period: "30d", origin: undefined })).toEqual({});
    expect(isAuditFiltered({ period: "30d" })).toBe(false);
    expect(isAuditFiltered({ period: "all" })).toBe(true);
    expect(isAuditFiltered({ ref: "main" })).toBe(true);
  });

  test("the query: the filters, and since counted back from now", () => {
    expect(auditQuery({}, NOW)).toEqual({ since: "2026-10-07T12:00:00.000Z" });
    expect(auditQuery({ period: "24h" }, NOW)).toEqual({ since: "2026-11-05T12:00:00.000Z" });
    expect(auditQuery({ period: "7d" }, NOW).since).toBe("2026-10-30T12:00:00.000Z");
    expect(
      auditQuery(
        { period: "all", kind: "api-tokens", origin: "mcp", ref: "main", actor: UUID(1) },
        NOW,
      ),
    ).toEqual({ kind: ["api-tokens"], origin: ["mcp"], ref: "main", actor: UUID(1) });
  });
});

describe("audit rows", () => {
  test("who: the name, a deleted user, or the server", () => {
    expect(auditPerson(ANNA)).toEqual({ kind: "name", name: "Anna Weber" });
    expect(auditPerson({ ...ANNA, displayName: null })).toEqual({ kind: "name", name: UUID(1) });
    expect(auditPerson({ ...ANNA, deleted: true })).toEqual({ kind: "deleted" });
    expect(auditPerson(null)).toEqual({ kind: "server" });
  });

  test("what: ref updates of main, scenarios and proposals, and merges", () => {
    expect(auditWhat(entry({}))).toEqual({ key: "refChanged", ref: "main" });
    expect(auditWhat(entry({ ref: "scenario/erp-2027", old: null }))).toEqual({
      key: "refCreated",
      ref: "scenario/erp-2027",
    });
    expect(auditWhat(entry({ ref: "scenario/erp-2027", new: null }))).toEqual({
      key: "refDeleted",
      ref: "scenario/erp-2027",
    });
    const proposal = { number: 12, title: "Neue Schnittstelle" };
    expect(auditWhat(entry({ ref: "proposal/12", old: null, proposal }))).toEqual({
      key: "proposalCreated",
      number: 12,
      title: "Neue Schnittstelle",
    });
    expect(auditWhat(entry({ ref: "proposal/12", proposal }))).toMatchObject({
      key: "proposalChanged",
    });
    expect(auditWhat(entry({ origin: "merge", proposal }))).toEqual({
      key: "proposalMerged",
      number: 12,
      title: "Neue Schnittstelle",
      ref: "main",
    });
  });

  test("what: a redaction names the proposal and its fields", () => {
    const redact = {
      type: "proposal-redact" as const,
      origin: null,
      ref: null,
      old: null,
      new: null,
      proposal: { number: 12, title: null },
    };
    expect(auditWhat(entry({ ...redact, redaction: { fields: ["title", "reason"] } }))).toEqual({
      key: "proposalRedacted",
      number: 12,
      title: null,
      fields: ["title", "reason"],
    });
    expect(auditWhat(entry({ ...redact, redaction: null }))).toEqual({ key: "unknown" });
    expect(auditCommits(entry({ ...redact, redaction: { fields: ["title"] } }))).toBeUndefined();
  });

  test("what: an edit of a proposal's texts names the proposal and the texts", () => {
    const edited = {
      type: "proposal-edit" as const,
      origin: null,
      ref: null,
      old: null,
      new: null,
      proposal: { number: 12, title: "CRM einführen" },
    };
    const edit = { fields: ["title" as const, "description" as const] };
    expect(auditWhat(entry({ ...edited, edit }))).toEqual({
      key: "proposalEdited",
      number: 12,
      title: "CRM einführen",
      fields: ["title", "description"],
    });
    // An entry without its details (none should be): no sentence is made up.
    expect(auditWhat(entry(edited))).toEqual({ key: "unknown" });
    expect(auditWhat(entry({ ...edited, edit: null }))).toEqual({ key: "unknown" });
    expect(auditWhat(entry({ ...edited, proposal: null, edit }))).toEqual({ key: "unknown" });
    expect(auditCommits(entry({ ...edited, edit }))).toBeUndefined();
  });

  test("what: an admin's comment delete names the proposal", () => {
    const deleted = {
      type: "comment-delete" as const,
      origin: null,
      ref: null,
      old: null,
      new: null,
      proposal: { number: 12, title: "Neue Schnittstelle" },
    };
    const comment = { id: "41", status: "withdrawn" as const };
    expect(auditWhat(entry({ ...deleted, comment }))).toEqual({
      key: "commentDeleted",
      number: 12,
      title: "Neue Schnittstelle",
    });
    expect(auditWhat(entry({ ...deleted, comment: null }))).toEqual({ key: "unknown" });
    expect(auditWhat(entry({ ...deleted, proposal: null, comment }))).toEqual({ key: "unknown" });
    expect(auditCommits(entry({ ...deleted, comment }))).toBeUndefined();
  });

  test("what: ending a person's sessions names whose and how many", () => {
    const ended = {
      type: "sessions-end" as const,
      origin: null,
      ref: null,
      old: null,
      new: null,
    };
    expect(auditWhat(entry({ ...ended, sessions: { user: BEN, count: 2 } }))).toEqual({
      key: "sessionsEnded",
      person: { kind: "name", name: "Ben Krause" },
      count: 2,
    });
    expect(
      auditWhat(entry({ ...ended, sessions: { user: { ...BEN, deleted: true }, count: 0 } })),
    ).toEqual({ key: "sessionsEnded", person: { kind: "deleted" }, count: 0 });
    expect(auditWhat(entry(ended))).toEqual({ key: "unknown" });
    expect(auditCommits(entry({ ...ended, sessions: { user: BEN, count: 1 } }))).toBeUndefined();
  });

  test("what: tokens name their owner when it is someone else's", () => {
    const apiToken = { id: UUID(5), name: "Laptop", owner: BEN, scopes: null, expiresAt: null };
    expect(auditWhat(entry({ type: "token-revoke", apiToken }))).toEqual({
      key: "tokenRevoked",
      token: "Laptop",
      owner: { kind: "name", name: "Ben Krause" },
    });
    expect(auditWhat(entry({ type: "token-create", actor: BEN, apiToken }))).toEqual({
      key: "tokenCreated",
      token: "Laptop",
      owner: undefined,
    });
    expect(auditWhat(entry({ type: "token-revoke", actor: null, apiToken }))).toMatchObject({
      owner: { kind: "name", name: "Ben Krause" },
    });
    expect(auditWhat(entry({ type: "token-revoke" }))).toEqual({ key: "unknown" });
  });

  test("what: role mappings", () => {
    const roleMapping = {
      id: UUID(6),
      group: "C4visual.Admin",
      role: "admin" as const,
      department: null,
    };
    expect(auditWhat(entry({ type: "role-mapping-delete", roleMapping }))).toEqual({
      key: "mappingDeleted",
      group: "C4visual.Admin",
      role: "admin",
      department: null,
    });
  });

  test("commits and paths of a ref update; none for other events", () => {
    expect(auditCommits(entry({}))).toEqual({ ref: "main", exists: true, old: A, new: B });
    expect(auditCommits(entry({ new: null }))).toMatchObject({ exists: false, new: null });
    // With the refs there are now, a ref exists only while it is listed: a closed proposal's
    // branch is gone, though its earlier events still name it.
    const proposal = entry({ ref: "proposal/12", old: null });
    expect(auditCommits(proposal, new Set(["main"]))).toMatchObject({ exists: false, new: B });
    expect(auditCommits(proposal, new Set(["main", "proposal/12"]))).toMatchObject({
      exists: true,
    });
    expect(auditCommits(entry({ new: null }), new Set(["main"]))).toMatchObject({ exists: false });
    expect(auditCommits(entry({ type: "token-create", ref: null }))).toBeUndefined();
    expect(auditPaths(entry({ paths: ["a.c4v", "b.c4v"], pathCount: 16 }))).toEqual({
      paths: ["a.c4v", "b.c4v"],
      total: 16,
      more: 14,
    });
  });
});

function adminToken(n: number, name: string, owner: Partial<AdminApiToken["owner"]>) {
  return {
    id: UUID(n),
    name,
    scopes: ["read"],
    createdAt: "2026-10-01T10:00:00.000Z",
    expiresAt: "2027-01-01T10:00:00.000Z",
    lastUsedAt: null,
    owner: { id: UUID(1), displayName: null, email: null, lastLoginAt: null, ...owner },
  } satisfies AdminApiToken;
}

describe("all tokens", () => {
  const anna = { id: UUID(1), displayName: "Anna Weber", email: "anna@example.com" };
  const ben = { id: UUID(2), displayName: "ben Krause" };
  const tokens = [
    adminToken(1, "Zeta", anna),
    adminToken(2, "CI-Pipeline", ben),
    adminToken(3, "Alpha", anna),
  ];

  test("owner names fall back to email, then id", () => {
    const owner = adminToken(1, "Zeta", anna).owner;
    expect(ownerName(owner)).toBe("Anna Weber");
    expect(ownerName({ ...owner, displayName: null })).toBe("anna@example.com");
    expect(ownerName({ ...owner, displayName: null, email: null })).toBe(UUID(1));
  });

  test("sorted by person, then name, ignoring case", () => {
    expect(sortAllTokens(tokens, "de").map((token) => token.name)).toEqual([
      "Alpha",
      "Zeta",
      "CI-Pipeline",
    ]);
  });

  test("the search matches person, email and token name", () => {
    const names = (search: string) =>
      filterAllTokens(tokens, search, "de").map((token) => token.name);
    expect(names("")).toEqual(["Zeta", "CI-Pipeline", "Alpha"]);
    expect(names("  KRAUSE ")).toEqual(["CI-Pipeline"]);
    expect(names("example.com")).toEqual(["Zeta", "Alpha"]);
    expect(names("pipe")).toEqual(["CI-Pipeline"]);
    expect(names("nobody")).toEqual([]);
  });

  test("counts tokens and people", () => {
    expect(tokenCounts(tokens)).toEqual({ tokens: 3, people: 2 });
  });
});

test("interview invitation audit names the person and department without draft/transcript content", () => {
  for (const [type, key] of [
    ["interview-invite", "interviewInvited"],
    ["interview-cancel", "interviewCancelled"],
    ["interview-proposal-revoke", "interviewProposalRevoked"],
  ] as const) {
    expect(
      auditWhat(entry({ type, interview: { id: UUID(3), user: BEN, department: "vertrieb" } })),
    ).toEqual({ key, person: auditPerson(BEN), department: "vertrieb" });
    expect(auditWhat(entry({ type }))).toEqual({ key: "unknown" });
  }
});

test("an invitation mail names the person or an address, and the department, never the address (ADR-0036, 2026-12-11)", () => {
  expect(
    auditWhat(
      entry({
        type: "interview-mail",
        invitationMail: {
          interviewId: UUID(3),
          pendingId: null,
          department: "vertrieb",
          user: BEN,
        },
      }),
    ),
  ).toEqual({ key: "invitationMailed", person: auditPerson(BEN), department: "vertrieb" });
  expect(
    auditWhat(
      entry({
        type: "interview-mail",
        invitationMail: {
          interviewId: null,
          pendingId: UUID(4),
          department: "vertrieb",
          user: null,
        },
      }),
    ),
  ).toEqual({ key: "invitationMailedAddress", department: "vertrieb" });
  expect(auditWhat(entry({ type: "interview-mail" }))).toEqual({ key: "unknown" });
});

test("an AI value stream review names its value stream and commit, never its text (ADR-0045)", () => {
  const made = {
    type: "value-stream-report",
    origin: null,
    ref: null,
    old: null,
    new: null,
  } as const;
  expect(
    auditWhat(
      entry({
        ...made,
        valueStreamReport: {
          id: "6f1c2a3b-0000-4000-8000-000000000001",
          valueStream: "valueStream:o2c",
          commit: "0123456789abcdef0123456789abcdef01234567",
        },
      }),
    ),
  ).toEqual({
    key: "valueStreamReportMade",
    valueStream: "valueStream:o2c",
    commit: "0123456789abcdef0123456789abcdef01234567",
  });
  expect(auditWhat(entry(made))).toEqual({ key: "unknown" });
});

test("a draft proposal from an idea names the value stream and the commit, never the idea (#690)", () => {
  const drafted = {
    type: "value-stream-idea-draft",
    origin: null,
    ref: null,
    old: null,
    new: null,
  } as const;
  const about = {
    valueStream: "valueStream:o2c",
    commit: "0123456789abcdef0123456789abcdef01234567",
  };
  expect(auditWhat(entry({ ...drafted, valueStreamIdeaDraft: about }))).toEqual({
    key: "valueStreamIdeaDrafted",
    ...about,
  });
  expect(auditWhat(entry(drafted))).toEqual({ key: "unknown" });
});

test("a value stream's report schedule names the stream and the weekday, or that it went off (#398)", () => {
  const made = {
    type: "value-stream-report-schedule",
    origin: null,
    ref: null,
    old: null,
    new: null,
  } as const;
  expect(
    auditWhat(
      entry({ ...made, valueStreamReportSchedule: { valueStream: "valueStream:o2c", weekday: 1 } }),
    ),
  ).toEqual({ key: "valueStreamScheduleSet", valueStream: "valueStream:o2c", weekday: 1 });
  expect(
    auditWhat(
      entry({
        ...made,
        valueStreamReportSchedule: { valueStream: "valueStream:o2c", weekday: null },
      }),
    ),
  ).toEqual({ key: "valueStreamScheduleOff", valueStream: "valueStream:o2c" });
  expect(auditWhat(entry(made))).toEqual({ key: "unknown" });
});

test("documents, pictures and readers' reports: what it was about, and no guess when the details are missing (#635)", () => {
  const made = { origin: null, ref: null, old: null, new: null } as const;
  const what = (more: Partial<AuditEntry>) => auditWhat(entry({ ...made, ...more }));
  expect(
    what({
      type: "document-confirmation",
      documentConfirmation: { document: "document:lager.scan", state: "approved" },
    }),
  ).toEqual({ key: "documentConfirmed", document: "document:lager.scan" });
  const readerReport = { id: UUID(5), element: "process:annehmen", step: "scannen", state: "open" };
  const deleted = (step: string | null) =>
    what({ type: "reader-report-delete", readerReport: { ...readerReport, step } as never });
  expect(deleted("scannen")).toEqual({
    key: "readerReportDeleted",
    place: "process:annehmen · scannen",
  });
  expect(deleted(null)).toEqual({ key: "readerReportDeleted", place: "process:annehmen" });
  expect(what({ type: "reader-report-help" })).toEqual({ key: "readerReportHelp" });
  const hash = "0123456789abcdef".repeat(4);
  expect(
    (["remove", "remove-unused", "allow"] as const).map((action) =>
      what({ type: "picture", picture: { action, hash } }),
    ),
  ).toEqual([
    { key: "pictureRemoved", hash: "0123456789ab" },
    { key: "pictureRemovedUnused", hash: "0123456789ab" },
    { key: "pictureAllowed", hash: "0123456789ab" },
  ]);
  for (const type of ["document-confirmation", "reader-report-delete", "picture"] as const)
    expect(what({ type }), type).toEqual({ key: "unknown" });
});

test("a review status change: the process, both statuses, the channel and its one commit (#402)", () => {
  const reviewStatus = {
    process: "process:o2c",
    old: "draft",
    new: "approved",
    role: "keyuser",
  } as const;
  const change = entry({
    type: "process-review-status",
    origin: null,
    old: null,
    transport: "mcp",
    reviewStatus,
  });
  expect(auditWhat(change)).toEqual({
    key: "reviewStatusSet",
    process: "process:o2c",
    old: "draft",
    new: "approved",
    channel: "mcp",
  });
  expect(auditWhat({ ...change, reviewStatus: { ...reviewStatus, new: null } }).key).toBe(
    "reviewStatusRemoved",
  );
  expect(auditCommits(change)).toEqual({
    ref: "main",
    exists: true,
    old: null,
    new: B,
    single: true,
  });
  expect(auditWhat(entry({ type: "process-review-status" }))).toEqual({ key: "unknown" });
});
