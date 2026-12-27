import { describe, expect, test } from "vitest";
import {
  type Authorization,
  authorizeChange,
  type ChangeAction,
  type Grant,
  type PrincipalSource,
  principalFromAuth,
  type RefusalReason,
  requireRest,
  requireReviewer,
  TOKEN_SCOPES,
  type TokenScope,
  type Transport,
} from "../src/auth/permissions.ts";
import { ApiProblem } from "../src/errors.ts";

// authorizeChange (ADR-0021 "One authorization function"), table-driven:
// role × action × target × paths × transport × scopes.

const EINKAUF = "departments/einkauf/einkauf.c4v";
const EINKAUF_BPMN = "departments/einkauf/prozesse/bestellung.bpmn";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const CATALOG = "catalog/systems.c4v";
const CONFIG = "c4visual.json";

/** The ADR-0017 invitation of the Vertrieb department head: read and propose over the interview. */
const VERTRIEB_INVITATION: Grant = {
  actions: ["read", "propose"],
  department: "vertrieb",
  transport: "interview",
};

const SOURCES = {
  viewer: { userId: "v", role: "viewer", departments: [] },
  keyuser: { userId: "k", role: "keyuser", departments: ["einkauf"] },
  expert: { userId: "e", role: "expert", departments: [] },
  admin: { userId: "a", role: "admin", departments: [] },
  /** Logged in, no role, no grant. */
  nobody: { userId: "n", role: null, departments: [] },
  /** An Expert's API token with the scopes [read, propose] (ADR-0024). */
  expertProposeToken: {
    userId: "e",
    role: "expert",
    departments: [],
    scopes: ["read", "propose"],
    tokenId: "t1",
  },
  /** A viewer's read token. */
  viewerReadToken: { userId: "v", role: "viewer", departments: [], scopes: ["read"] },
  /** A keyuser's read-only token. */
  keyuserReadToken: { userId: "k", role: "keyuser", departments: ["einkauf"], scopes: ["read"] },
  /** Grant-only: the Vertrieb interview invitee, without a role. */
  vertriebInvitee: { userId: "i", role: null, departments: [], grants: [VERTRIEB_INVITATION] },
  /** A keyuser of Einkauf, also invited to the Vertrieb interview: grants add to the role. */
  keyuserVertriebInvitee: {
    userId: "kv",
    role: "keyuser",
    departments: ["einkauf"],
    grants: [VERTRIEB_INVITATION],
  },
  /** A viewer invited to the Vertrieb interview. */
  viewerVertriebInvitee: {
    userId: "vv",
    role: "viewer",
    departments: [],
    grants: [VERTRIEB_INVITATION],
  },
  /** The invitee's grant with a read-only scope cap (a hypothetical token). */
  vertriebInviteeReadOnly: {
    userId: "i",
    role: null,
    departments: [],
    grants: [VERTRIEB_INVITATION],
    scopes: ["read"],
  },
} as const satisfies Record<string, PrincipalSource>;

type Who = keyof typeof SOURCES;

interface Case {
  readonly who: Who;
  readonly action: ChangeAction;
  readonly target?: string;
  readonly paths: readonly string[];
  readonly transport: Transport;
  /** `true`, or the refusal reason. */
  readonly expected: true | RefusalReason;
}

const CASES: readonly Case[] = [
  // read: viewer and up, every ref, every transport.
  { who: "viewer", action: "read", target: "main", paths: [], transport: "rest", expected: true },
  {
    who: "viewer",
    action: "read",
    target: "proposal/7",
    paths: [],
    transport: "mcp",
    expected: true,
  },
  {
    who: "viewer",
    action: "read",
    target: "a1b2c3d",
    paths: [CATALOG],
    transport: "rest",
    expected: true,
  },
  { who: "viewer", action: "read", paths: [], transport: "git", expected: true },
  {
    who: "keyuser",
    action: "read",
    target: "scenario/erp-2027",
    paths: [],
    transport: "rest",
    expected: true,
  },
  {
    who: "viewerReadToken",
    action: "read",
    target: "main",
    paths: [],
    transport: "mcp",
    expected: true,
  },
  { who: "nobody", action: "read", target: "main", paths: [], transport: "rest", expected: "role" },
  {
    who: "viewer",
    action: "read",
    target: "main",
    paths: ["../outside.c4v"],
    transport: "mcp",
    expected: "path",
  },

  // propose: keyusers in their departments, experts and admins anywhere; onto main or scenario/*.
  {
    who: "viewer",
    action: "propose",
    target: "main",
    paths: [EINKAUF],
    transport: "rest",
    expected: "role",
  },
  {
    who: "keyuser",
    action: "propose",
    target: "main",
    paths: [EINKAUF, EINKAUF_BPMN],
    transport: "rest",
    expected: true,
  },
  {
    who: "keyuser",
    action: "propose",
    target: "scenario/erp-2027",
    paths: [EINKAUF],
    transport: "mcp",
    expected: true,
  },
  { who: "keyuser", action: "propose", paths: [EINKAUF], transport: "rest", expected: true },
  {
    who: "keyuser",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "rest",
    expected: "department",
  },
  {
    who: "keyuser",
    action: "propose",
    target: "main",
    paths: [EINKAUF, CATALOG],
    transport: "rest",
    expected: "department",
  },
  {
    who: "keyuser",
    action: "propose",
    target: "main",
    paths: [CONFIG],
    transport: "rest",
    expected: "department",
  },
  {
    who: "keyuser",
    action: "propose",
    target: "main",
    paths: ["departments/einkauf_alt/a.c4v"],
    transport: "rest",
    expected: "department",
  },
  {
    who: "keyuser",
    action: "propose",
    target: "main",
    paths: ["departments/einkauf/../vertrieb/a.c4v"],
    transport: "rest",
    expected: "path",
  },
  {
    who: "keyuser",
    action: "propose",
    target: "proposal/3",
    paths: [EINKAUF],
    transport: "rest",
    expected: "ref",
  },
  {
    who: "keyuser",
    action: "propose",
    target: "snapshot/2026-q4",
    paths: [EINKAUF],
    transport: "rest",
    expected: "ref",
  },
  {
    who: "keyuserReadToken",
    action: "propose",
    target: "main",
    paths: [EINKAUF],
    transport: "mcp",
    expected: "token-scope",
  },
  {
    who: "expert",
    action: "propose",
    target: "main",
    paths: [CATALOG, VERTRIEB, CONFIG],
    transport: "mcp",
    expected: true,
  },
  {
    who: "admin",
    action: "propose",
    target: "scenario/erp-2027",
    paths: [CATALOG],
    transport: "rest",
    expected: true,
  },
  {
    who: "expert",
    action: "propose",
    target: "main",
    paths: [".git/config"],
    transport: "rest",
    expected: "path",
  },
  {
    who: "admin",
    action: "propose",
    target: "main",
    paths: ["/etc/passwd"],
    transport: "rest",
    expected: "path",
  },
  {
    who: "expertProposeToken",
    action: "propose",
    target: "main",
    paths: [CATALOG],
    transport: "mcp",
    expected: true,
  },

  // commit: experts and admins on main or scenario/*, over rest or git only.
  {
    who: "expert",
    action: "commit",
    target: "main",
    paths: [CATALOG],
    transport: "rest",
    expected: true,
  },
  {
    who: "admin",
    action: "commit",
    target: "scenario/erp-2027",
    paths: [VERTRIEB],
    transport: "git",
    expected: true,
  },
  {
    who: "keyuser",
    action: "commit",
    target: "main",
    paths: [EINKAUF],
    transport: "rest",
    expected: "role",
  },
  {
    who: "viewer",
    action: "commit",
    target: "main",
    paths: [],
    transport: "rest",
    expected: "role",
  },
  {
    who: "expert",
    action: "commit",
    target: "main",
    paths: [CATALOG],
    transport: "mcp",
    expected: "transport",
  },
  {
    who: "expert",
    action: "commit",
    target: "main",
    paths: [CATALOG],
    transport: "interview",
    expected: "transport",
  },
  {
    who: "expert",
    action: "commit",
    target: "proposal/3",
    paths: [CATALOG],
    transport: "rest",
    expected: "ref",
  },
  {
    who: "expert",
    action: "commit",
    target: "snapshot/2026-q4",
    paths: [CATALOG],
    transport: "git",
    expected: "ref",
  },
  { who: "expert", action: "commit", paths: [CATALOG], transport: "rest", expected: "ref" },
  {
    who: "expert",
    action: "commit",
    target: "main",
    paths: ["C:\\Windows\\system.ini"],
    transport: "rest",
    expected: "path",
  },
  {
    who: "expertProposeToken",
    action: "commit",
    target: "main",
    paths: [CATALOG],
    transport: "rest",
    expected: "token-scope",
  },

  // merge: experts and admins, over rest only, into main or scenario/*.
  {
    who: "expert",
    action: "merge",
    target: "main",
    paths: [CATALOG],
    transport: "rest",
    expected: true,
  },
  {
    who: "admin",
    action: "merge",
    target: "scenario/erp-2027",
    paths: [],
    transport: "rest",
    expected: true,
  },
  {
    who: "keyuser",
    action: "merge",
    target: "main",
    paths: [EINKAUF],
    transport: "rest",
    expected: "role",
  },
  {
    who: "expert",
    action: "merge",
    target: "main",
    paths: [CATALOG],
    transport: "git",
    expected: "transport",
  },
  {
    who: "expert",
    action: "merge",
    target: "main",
    paths: [CATALOG],
    transport: "mcp",
    expected: "transport",
  },
  {
    who: "expert",
    action: "merge",
    target: "proposal/3",
    paths: [],
    transport: "rest",
    expected: "ref",
  },
  {
    who: "expertProposeToken",
    action: "merge",
    target: "main",
    paths: [CATALOG],
    transport: "rest",
    expected: "token-scope",
  },

  // A grant-only principal: read and propose in its department, over its transport, onto main.
  // Over another transport its principal holds no grant, so it is refused like one without a role.
  {
    who: "vertriebInvitee",
    action: "read",
    target: "main",
    paths: [],
    transport: "interview",
    expected: true,
  },
  {
    who: "vertriebInvitee",
    action: "read",
    target: "main",
    paths: [VERTRIEB],
    transport: "interview",
    expected: true,
  },
  {
    who: "vertriebInvitee",
    action: "read",
    target: "main",
    paths: [CATALOG],
    transport: "interview",
    expected: "department",
  },
  {
    who: "vertriebInvitee",
    action: "read",
    target: "scenario/erp-2027",
    paths: [],
    transport: "interview",
    expected: "ref",
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "interview",
    expected: true,
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "main",
    paths: ["departments/vertrieb/prozesse/angebot.bpmn"],
    transport: "interview",
    expected: true,
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    paths: [VERTRIEB],
    transport: "interview",
    expected: true,
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "main",
    paths: [EINKAUF],
    transport: "interview",
    expected: "department",
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB, CATALOG],
    transport: "interview",
    expected: "department",
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "scenario/erp-2027",
    paths: [VERTRIEB],
    transport: "interview",
    expected: "ref",
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "main",
    paths: ["departments/vertrieb/../einkauf/a.c4v"],
    transport: "interview",
    expected: "path",
  },
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "rest",
    expected: "role",
  },
  {
    who: "vertriebInvitee",
    action: "read",
    target: "main",
    paths: [],
    transport: "mcp",
    expected: "role",
  },
  // The interview grant creates no proposal over MCP either.
  {
    who: "vertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "mcp",
    expected: "role",
  },
  {
    who: "vertriebInvitee",
    action: "commit",
    target: "main",
    paths: [VERTRIEB],
    transport: "interview",
    expected: "transport",
  },
  {
    who: "vertriebInvitee",
    action: "commit",
    target: "main",
    paths: [VERTRIEB],
    transport: "rest",
    expected: "role",
  },
  {
    who: "vertriebInvitee",
    action: "merge",
    target: "main",
    paths: [VERTRIEB],
    transport: "rest",
    expected: "role",
  },
  {
    who: "vertriebInviteeReadOnly",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "interview",
    expected: "token-scope",
  },
  {
    who: "vertriebInviteeReadOnly",
    action: "read",
    target: "main",
    paths: [],
    transport: "interview",
    expected: true,
  },

  // Grants add to the role: the role decides first; where it refuses, a grant may allow.
  {
    who: "keyuserVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "interview",
    expected: true,
  },
  {
    who: "keyuserVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [EINKAUF],
    transport: "interview",
    expected: true,
  },
  {
    who: "keyuserVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [CATALOG],
    transport: "interview",
    expected: "department",
  },
  // Role and grant are not merged: one request stays in the role's or the grant's departments.
  {
    who: "keyuserVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [EINKAUF, VERTRIEB],
    transport: "interview",
    expected: "department",
  },
  // The grant is bound to the interview: over REST only the role counts.
  {
    who: "keyuserVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "rest",
    expected: "department",
  },
  // The grant proposes onto main only; the role's own departments may target a scenario.
  {
    who: "keyuserVertriebInvitee",
    action: "propose",
    target: "scenario/erp-2027",
    paths: [VERTRIEB],
    transport: "interview",
    expected: "department",
  },
  {
    who: "viewerVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "interview",
    expected: true,
  },
  {
    who: "viewerVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [EINKAUF],
    transport: "interview",
    expected: "department",
  },
  {
    who: "viewerVertriebInvitee",
    action: "propose",
    target: "main",
    paths: [VERTRIEB],
    transport: "rest",
    expected: "role",
  },
];

const verdict = (expected: Case["expected"]): Authorization =>
  expected === true ? { allowed: true } : { allowed: false, reason: expected };

const label = ({ who, action, target, paths, transport }: Case) =>
  `${who} ${action} ${target ?? "(no target)"} [${paths.join(", ")}] over ${transport}`;

describe("authorizeChange", () => {
  test.each(CASES.map((row) => [label(row), row] as const))("%s", (_label, row) => {
    // The principal is built for the endpoint's transport, as access control does.
    const principal = principalFromAuth(SOURCES[row.who], row.transport);
    expect(
      authorizeChange(principal, {
        action: row.action,
        ...(row.target === undefined ? {} : { target: row.target }),
        paths: row.paths,
        transport: row.transport,
      }),
    ).toEqual(verdict(row.expected));
  });

  test.each([
    "viewer",
    "keyuser",
    "expert",
    "admin",
    "vertriebInvitee",
    "keyuserVertriebInvitee",
  ] as const)("refuses an interview token before the role or grants can allow %s", (who) => {
    const principal = principalFromAuth(
      {
        ...SOURCES[who],
        tokenId: "interview-token",
        scopes: TOKEN_SCOPES,
        grants: [VERTRIEB_INVITATION],
      },
      "interview",
    );
    for (const action of ["read", "propose"] as const) {
      const request = {
        action,
        target: "main",
        paths: [VERTRIEB],
        transport: "interview" as const,
      };
      expect(authorizeChange(principal, request)).toEqual({ allowed: false, reason: "transport" });
      expect(authorizeChange({ ...principal, tokenId: null }, request)).toEqual({ allowed: true });
    }
  });

  test.each(["rest", "mcp"] as const)(
    "an expert token still reads and proposes over %s",
    (transport) => {
      const principal = principalFromAuth(SOURCES.expertProposeToken, transport);
      for (const action of ["read", "propose"] as const) {
        expect(
          authorizeChange(principal, { action, target: "main", paths: [CATALOG], transport }),
        ).toEqual({ allowed: true });
      }
    },
  );

  test("the table covers every role, action, transport and refusal reason", () => {
    const roles = new Set(CASES.map((row) => SOURCES[row.who].role));
    expect(roles).toEqual(new Set(["viewer", "keyuser", "expert", "admin", null]));
    expect(new Set(CASES.map((row) => row.action))).toEqual(
      new Set(["read", "propose", "commit", "merge"]),
    );
    expect(new Set(CASES.map((row) => row.transport))).toEqual(
      new Set(["rest", "mcp", "git", "interview"]),
    );
    expect(new Set(CASES.map((row) => row.expected))).toEqual(
      new Set([true, "role", "department", "token-scope", "ref", "path", "transport"]),
    );
  });

  test("an Expert [read, propose] token is refused for commit and merge, on every write target", () => {
    const principal = principalFromAuth(SOURCES.expertProposeToken, "rest");
    for (const action of ["commit", "merge"] as const) {
      for (const target of ["main", "scenario/erp-2027"]) {
        expect(
          authorizeChange(principal, { action, target, paths: [CATALOG], transport: "rest" }),
        ).toEqual({ allowed: false, reason: "token-scope" });
      }
    }
  });

  test("a path outside the workspace is refused before anything else, for every role", () => {
    for (const who of Object.keys(SOURCES) as Who[]) {
      const principal = principalFromAuth(SOURCES[who], "mcp");
      expect(
        authorizeChange(principal, {
          action: "commit",
          target: "proposal/1",
          paths: [CATALOG, "../escape.c4v"],
          transport: "mcp",
        }),
      ).toEqual({ allowed: false, reason: "path" });
    }
  });
});

describe("authorizeChange: the setMaintainedBy exception (ADR-0026)", () => {
  const MASTERDATA = "catalog/masterdata.c4v";
  /** The plan's answer: `catalog/masterdata.c4v` changes through `setMaintainedBy` of Einkauf. */
  const einkaufMaintains = [{ path: MASTERDATA, departments: ["einkauf"] }];
  const ask = (
    who: Who,
    request: {
      action?: ChangeAction;
      paths: readonly string[];
      transport?: Transport;
      maintainedBy?: readonly { path: string; departments: readonly string[] }[];
    },
  ) => {
    const transport = request.transport ?? "rest";
    return authorizeChange(principalFromAuth(SOURCES[who], transport), {
      action: request.action ?? "propose",
      target: "main",
      paths: request.paths,
      transport,
      maintainedBy: request.maintainedBy ?? einkaufMaintains,
    });
  };
  const refused = (reason: RefusalReason): Authorization => ({ allowed: false, reason });

  test("a keyuser proposes its own department's maintenance, alone or with its files", () => {
    expect(ask("keyuser", { paths: [MASTERDATA] })).toEqual({ allowed: true });
    // Any transport but git: whether a change is operation-sourced is the caller's plan or replay
    // (an MCP commit to such a proposal keeps its replayed catalog change in scope).
    expect(ask("keyuser", { paths: [MASTERDATA, EINKAUF], transport: "mcp" })).toEqual({
      allowed: true,
    });
    // Without the exception the catalog file is outside the department.
    expect(ask("keyuser", { paths: [MASTERDATA], maintainedBy: [] })).toEqual(
      refused("department"),
    );
  });

  test("another department's maintenance, another catalog file or a department path is refused", () => {
    const vertrieb = [{ path: MASTERDATA, departments: ["vertrieb"] }];
    expect(ask("keyuser", { paths: [MASTERDATA], maintainedBy: vertrieb })).toEqual(
      refused("department"),
    );
    const both = [{ path: MASTERDATA, departments: ["einkauf", "vertrieb"] }];
    expect(ask("keyuser", { paths: [MASTERDATA], maintainedBy: both })).toEqual(
      refused("department"),
    );
    expect(ask("keyuser", { paths: [MASTERDATA, CATALOG] })).toEqual(refused("department"));
    // Only catalog paths: a department file stays a path question.
    const foreign = [{ path: VERTRIEB, departments: ["einkauf"] }];
    expect(ask("keyuser", { paths: [VERTRIEB], maintainedBy: foreign })).toEqual(
      refused("department"),
    );
    // An entry needs a department, and a path outside the workspace is still refused.
    const empty = [{ path: MASTERDATA, departments: [] }];
    expect(ask("keyuser", { paths: [MASTERDATA], maintainedBy: empty })).toEqual(
      refused("department"),
    );
    expect(ask("keyuser", { paths: [MASTERDATA, "../x.c4v"] })).toEqual(refused("path"));
  });

  test("it widens only a propose, never over git, and the token scope still caps it", () => {
    expect(ask("keyuser", { paths: [MASTERDATA], transport: "git" })).toEqual(
      refused("department"),
    );
    expect(ask("keyuser", { action: "commit", paths: [MASTERDATA] })).toEqual(refused("role"));
    expect(ask("keyuserReadToken", { paths: [MASTERDATA] })).toEqual(refused("token-scope"));
    expect(ask("viewer", { paths: [MASTERDATA] })).toEqual(refused("role"));
  });

  test("an interview grant covers its department's maintenance, checked apart from the role", () => {
    const vertrieb = [{ path: MASTERDATA, departments: ["vertrieb"] }];
    const interview = { transport: "interview" as const, maintainedBy: vertrieb };
    expect(ask("vertriebInvitee", { paths: [MASTERDATA, VERTRIEB], ...interview })).toEqual({
      allowed: true,
    });
    expect(
      ask("vertriebInvitee", { paths: [MASTERDATA], ...interview, transport: "rest" }),
    ).toEqual(refused("role"));
    // Role (einkauf) and grant (vertrieb) are not merged into one department set.
    const both = [{ path: MASTERDATA, departments: ["einkauf", "vertrieb"] }];
    expect(
      ask("keyuserVertriebInvitee", {
        paths: [MASTERDATA],
        transport: "interview",
        maintainedBy: both,
      }),
    ).toEqual(refused("department"));
  });
});

describe("authorizeChange: the key-user field exception (ADR-0041)", () => {
  const MASTERDATA = "catalog/masterdata.c4v";
  interface Change {
    readonly path: string;
    readonly departments: readonly string[];
    readonly fields?: readonly (readonly string[])[];
  }
  const ask = (who: Who, maintainedBy: readonly Change[], transport: Transport = "rest") =>
    authorizeChange(principalFromAuth(SOURCES[who], transport), {
      action: "propose",
      target: "main",
      paths: [MASTERDATA, EINKAUF],
      transport,
      maintainedBy,
    });
  const refused = (reason: RefusalReason): Authorization => ({ allowed: false, reason });
  const fields = (...lists: string[][]): Change[] => [
    { path: MASTERDATA, departments: [], fields: lists },
  ];

  test("one department of every field operation's list must be in the scope", () => {
    expect(ask("keyuser", fields(["einkauf"]))).toEqual({ allowed: true });
    // A group Einkauf maintains with Vertrieb: Einkauf's part is enough.
    expect(ask("keyuser", fields(["einkauf", "vertrieb"], ["einkauf"]))).toEqual({
      allowed: true,
    });
    expect(ask("keyuser", fields(["einkauf"], ["vertrieb"]))).toEqual(refused("department"));
    // An operation on nobody's data vouches for nothing.
    expect(ask("keyuser", fields(["einkauf"], []))).toEqual(refused("department"));
    // With setMaintainedBy on the same file, every department it names counts too.
    expect(
      ask("keyuser", [{ path: MASTERDATA, departments: ["vertrieb"], fields: [["einkauf"]] }]),
    ).toEqual(refused("department"));
  });

  test("never over git, and never beyond the propose right or the token scope", () => {
    expect(ask("keyuser", fields(["einkauf"]), "git")).toEqual(refused("department"));
    expect(ask("viewer", fields(["einkauf"]))).toEqual(refused("role"));
    expect(ask("keyuserReadToken", fields(["einkauf"]))).toEqual(refused("token-scope"));
  });
});

describe("authorizeChange: the review status exception (ADR-0046)", () => {
  const ask = (
    who: Who | PrincipalSource,
    request: {
      paths?: readonly string[];
      transport?: Transport;
      target?: string;
      reviewStatus?: boolean;
    } = {},
  ) => {
    const transport = request.transport ?? "rest";
    const source = typeof who === "string" ? SOURCES[who] : who;
    return authorizeChange(principalFromAuth(source, transport), {
      action: "commit",
      target: request.target ?? "main",
      paths: request.paths ?? [EINKAUF],
      transport,
      reviewStatus: request.reviewStatus ?? true,
    });
  };
  const refused = (reason: RefusalReason): Authorization => ({ allowed: false, reason });

  test("a keyuser commits the status of the own department's process, on main or a scenario", () => {
    expect(ask("keyuser")).toEqual({ allowed: true });
    expect(ask("keyuser", { target: "scenario/soll" })).toEqual({ allowed: true });
    // Without the exception a keyuser never commits.
    expect(ask("keyuser", { reviewStatus: false })).toEqual(refused("role"));
  });

  test("another department, a catalog path, a proposal ref, another transport or a token are refused", () => {
    expect(ask("keyuser", { paths: [VERTRIEB] })).toEqual(refused("department"));
    expect(ask("keyuser", { paths: [CATALOG] })).toEqual(refused("department"));
    expect(ask("keyuser", { target: "proposal/1" })).toEqual(refused("ref"));
    expect(ask("keyuser", { transport: "mcp" })).toEqual(refused("transport"));
    expect(ask("keyuser", { transport: "interview" })).toEqual(refused("transport"));
    expect(
      ask({
        userId: "k",
        role: "keyuser",
        departments: ["einkauf"],
        scopes: ["read", "propose"],
        tokenId: "t",
      }),
    ).toEqual(refused("token-scope"));
  });

  test("experts and admins commit as always; viewers and grants never", () => {
    expect(ask("expert", { paths: [VERTRIEB] })).toEqual({ allowed: true });
    expect(ask("admin", { paths: [CATALOG] })).toEqual({ allowed: true });
    expect(ask("viewer").allowed).toBe(false);
    expect(ask("vertriebInvitee", { paths: [VERTRIEB] }).allowed).toBe(false);
  });
});

describe("principalFromAuth", () => {
  test("a session (no scopes given) carries every scope and no token", () => {
    const principal = principalFromAuth(SOURCES.keyuser, "rest");
    expect(principal).toEqual({
      userId: "k",
      role: "keyuser",
      departments: ["einkauf"],
      scopes: TOKEN_SCOPES,
      grants: [],
      tokenId: null,
    });
  });

  test("keeps a token's scopes and id", () => {
    const principal = principalFromAuth(SOURCES.expertProposeToken, "mcp");
    expect(principal.scopes).toEqual(["read", "propose"] satisfies TokenScope[]);
    expect(principal.tokenId).toBe("t1");
  });

  test("keeps only the grants bound to the endpoint's transport", () => {
    const grants: Grant[] = [
      VERTRIEB_INVITATION,
      { actions: ["read"], department: "einkauf", transport: "mcp" },
    ];
    const source = { userId: "i", role: null, departments: [], grants };
    expect(principalFromAuth(source, "interview").grants).toEqual([VERTRIEB_INVITATION]);
    expect(principalFromAuth(source, "mcp").grants).toEqual([grants[1]]);
    expect(principalFromAuth(source, "rest").grants).toEqual([]);
    // The REST principal of the invitee has no grant, so it is refused as without a role.
    expect(
      authorizeChange(principalFromAuth(source, "rest"), {
        action: "propose",
        target: "main",
        paths: [VERTRIEB],
        transport: "rest",
      }),
    ).toEqual({ allowed: false, reason: "role" });
  });
});

describe("the role floors beside authorizeChange", () => {
  /** The refusal's code, message and details; `null` when it passes. */
  const refusal = (run: () => void) => {
    try {
      run();
      return null;
    } catch (error) {
      if (!(error instanceof ApiProblem)) throw error;
      return { code: error.code, message: error.message, details: error.details };
    }
  };

  test("requireReviewer lets Experts and admins pass, by role alone", () => {
    const check = (who: Who) =>
      refusal(() => requireReviewer(principalFromAuth(SOURCES[who], "rest"), "Experts only"));
    for (const who of ["expert", "admin", "expertProposeToken"] as const)
      expect(check(who), who).toBeNull();
    for (const who of ["viewer", "keyuser", "nobody", "vertriebInvitee"] as const)
      expect(check(who), who).toEqual({
        code: "forbidden",
        message: "Experts only",
        details: { reason: "role" },
      });
  });

  test("requireRest refuses every other transport", () => {
    expect(refusal(() => requireRest("rest", "REST only"))).toBeNull();
    for (const transport of ["mcp", "git", "interview"] as const)
      expect(
        refusal(() => requireRest(transport, "REST only")),
        transport,
      ).toEqual({ code: "forbidden", message: "REST only", details: { reason: "transport" } });
  });
});

describe("authorizeChange: the documents of a department (ADR-0051)", () => {
  const TEXT = "departments/einkauf/anleitungen/bestellen.md";
  const ask = (
    who: Who | PrincipalSource,
    request: {
      paths?: readonly string[];
      transport?: Transport;
      target?: string;
      documentsOf?: string | undefined;
      action?: "merge" | "commit";
    } = {},
  ) => {
    const transport = request.transport ?? "rest";
    const source = typeof who === "string" ? SOURCES[who] : who;
    return authorizeChange(principalFromAuth(source, transport), {
      action: request.action ?? "merge",
      target: request.target ?? "main",
      paths: request.paths ?? [EINKAUF, TEXT],
      transport,
      documentsOf: "documentsOf" in request ? request.documentsOf : "einkauf",
    });
  };
  const refused = (reason: RefusalReason): Authorization => ({ allowed: false, reason });

  test("a keyuser merges their department's documents, into main or a scenario", () => {
    expect(ask("keyuser")).toEqual({ allowed: true });
    expect(ask("keyuser", { target: "scenario/soll" })).toEqual({ allowed: true });
    // Without the server's word a keyuser merges nothing, and it is a word about merges only.
    expect(ask("keyuser", { documentsOf: undefined })).toEqual(refused("role"));
    expect(ask("keyuser", { action: "commit" })).toEqual(refused("role"));
  });

  test("another department, a path elsewhere, a proposal ref, another transport or a token are refused", () => {
    expect(ask("keyuser", { documentsOf: "vertrieb", paths: [VERTRIEB] })).toEqual(
      refused("department"),
    );
    expect(ask("keyuser", { paths: [EINKAUF, VERTRIEB] })).toEqual(refused("department"));
    expect(ask("keyuser", { paths: [CATALOG] })).toEqual(refused("department"));
    expect(ask("keyuser", { paths: ["README.md"] })).toEqual(refused("department"));
    expect(ask("keyuser", { target: "proposal/1" })).toEqual(refused("ref"));
    for (const transport of ["mcp", "git", "interview"] as const) {
      expect(ask("keyuser", { transport }), transport).toEqual(refused("transport"));
    }
    const token = { userId: "k", role: "keyuser", departments: ["einkauf"], tokenId: "t" } as const;
    expect(ask({ ...token, scopes: ["read", "propose"] })).toEqual(refused("token-scope"));
    // Kept from an earlier Expert role: still no session.
    expect(ask({ ...token, scopes: ["read", "propose", "commit"] })).toEqual(
      refused("token-scope"),
    );
  });

  test("a keyuser of two departments approves one of them at a time", () => {
    const both = { userId: "k", role: "keyuser", departments: ["einkauf", "vertrieb"] } as const;
    expect(ask(both)).toEqual({ allowed: true });
    expect(ask(both, { paths: [EINKAUF, VERTRIEB] })).toEqual(refused("department"));
  });

  test("experts and admins merge as always; viewers and grants never", () => {
    expect(ask("expert", { documentsOf: undefined, paths: [CATALOG] })).toEqual({ allowed: true });
    expect(ask("admin", { documentsOf: "vertrieb" })).toEqual({ allowed: true });
    expect(ask("viewer")).toEqual(refused("role"));
    expect(ask("vertriebInvitee", { documentsOf: "vertrieb", paths: [VERTRIEB] }).allowed).toBe(
      false,
    );
  });
});
