import type { McpAccessRequest } from "@c4visual/mcp";
import { describe, expect, test } from "vitest";
import type { AuthContext } from "../src/auth/grants.ts";
import { TOKEN_SCOPES } from "../src/auth/permissions.ts";
import { ApiProblem } from "../src/errors.ts";
import {
  authorizeMcp,
  commentRefusal,
  mcpLocale,
  proposalReviewUrl,
  proposalsQueryOf,
  proposeRefusal,
  serverMcpContext,
  whyDeniedMcp,
} from "../src/mcp/context.ts";
import type { ModelService } from "../src/model/model-service.ts";
import type { ProposalService } from "../src/proposals/proposal-service.ts";

const caller = (role: AuthContext["role"], departments: string[] = []): AuthContext => ({
  userId: "u1",
  role,
  departments,
  via: "session",
  tokenId: null,
  scopes: TOKEN_SCOPES,
});

const read: McpAccessRequest = { permission: "read", tool: "get_process_journey", ref: "main" };
const propose = (paths: string[]): McpAccessRequest => ({
  permission: "propose",
  tool: "propose_change",
  ref: "main",
  paths,
});

describe("authorizeMcp", () => {
  test("read: every role, on every ref (overview §6); no role, nothing", () => {
    for (const role of ["viewer", "keyuser", "expert", "admin"] as const) {
      expect(authorizeMcp(caller(role), read)).toBe(true);
      expect(authorizeMcp(caller(role), { ...read, ref: "scenario/erp-2027" })).toBe(true);
      expect(authorizeMcp(caller(role), { permission: "read", tool: "list_refs" })).toBe(true);
    }
    expect(authorizeMcp(caller(null), read)).toBe(false);
    // validate_dsl compiles an overlay and writes nothing: a read, whatever the paths.
    expect(
      authorizeMcp(caller("viewer"), { ...read, tool: "validate_dsl", paths: ["catalog/x.c4v"] }),
    ).toBe(true);
  });

  test("propose: department scope, enforced like REST writes (authorizeChange)", () => {
    const einkauf = caller("keyuser", ["einkauf"]);
    expect(authorizeMcp(einkauf, propose(["departments/einkauf/einkauf.c4v"]))).toBe(true);
    expect(authorizeMcp(einkauf, propose(["departments/vertrieb/vertrieb.c4v"]))).toBe(false);
    expect(authorizeMcp(einkauf, propose(["catalog/systems.c4v"]))).toBe(false);
    expect(authorizeMcp(einkauf, propose(["departments/einkauf/../vertrieb/x.c4v"]))).toBe(false);
    expect(authorizeMcp(caller("viewer"), propose(["departments/einkauf/x.c4v"]))).toBe(false);
    expect(authorizeMcp(caller("expert"), propose(["catalog/systems.c4v"]))).toBe(true);
    expect(authorizeMcp(caller(null), propose([]))).toBe(false);
  });

  test("propose needs the token scope propose (ADR-0024); a [read] token only reads", () => {
    const token = (scopes: AuthContext["scopes"]): AuthContext => ({
      ...caller("keyuser", ["einkauf"]),
      via: "token",
      tokenId: "t1",
      scopes,
    });
    const path = ["departments/einkauf/einkauf.c4v"];
    expect(authorizeMcp(token(["read"]), propose(path))).toBe(false);
    expect(authorizeMcp(token(["read"]), read)).toBe(true);
    expect(authorizeMcp(token(["read", "propose"]), propose(path))).toBe(true);
    // An Expert's token proposes on the catalog too, but only with propose.
    const expert = { ...caller("expert"), via: "token" as const, tokenId: "t2" };
    expect(
      authorizeMcp({ ...expert, scopes: ["read", "commit"] }, propose(["catalog/x.c4v"])),
    ).toBe(false);
    expect(
      authorizeMcp({ ...expert, scopes: ["read", "propose"] }, propose(["catalog/x.c4v"])),
    ).toBe(true);
  });

  test("propose onto an open proposal: no target here, the department scope still", () => {
    // The tool names the proposal instead of a ref; ProposalService.append checks its target,
    // its author and the scope on what it changes.
    const append = (paths: string[]): McpAccessRequest => ({
      permission: "propose",
      tool: "propose_change",
      proposal: 42,
      paths,
    });
    const einkauf = caller("keyuser", ["einkauf"]);
    expect(authorizeMcp(einkauf, append(["departments/einkauf/einkauf.c4v"]))).toBe(true);
    expect(authorizeMcp(einkauf, append(["catalog/systems.c4v"]))).toBe(false);
    expect(authorizeMcp(caller("viewer"), append(["departments/einkauf/x.c4v"]))).toBe(false);
    expect(authorizeMcp(caller("expert"), append(["catalog/systems.c4v"]))).toBe(true);
  });

  test("comment: every role that reads, with the propose scope (ADR-0023, ADR-0024)", () => {
    const comment: McpAccessRequest = {
      permission: "comment",
      tool: "comment_on_proposal",
      proposal: 42,
    };
    // A viewer comments through a session, as in the web app; ProposalService.addComment checks
    // the proposal itself.
    for (const role of ["viewer", "keyuser", "expert", "admin"] as const) {
      expect(authorizeMcp(caller(role), comment), role).toBe(true);
    }
    expect(authorizeMcp(caller(null), comment)).toBe(false);
    const token = (scopes: AuthContext["scopes"]): AuthContext => ({
      ...caller("expert"),
      via: "token",
      tokenId: "t1",
      scopes,
    });
    expect(authorizeMcp(token(["read"]), comment)).toBe(false);
    expect(authorizeMcp(token(["read", "commit"]), comment)).toBe(false);
    expect(authorizeMcp(token(["read", "propose"]), comment)).toBe(true);
  });

  test("unknown permissions are denied", () => {
    const unknown = { permission: "admin", tool: "x" } as unknown as McpAccessRequest;
    expect(authorizeMcp(caller("admin"), unknown)).toBe(false);
  });
});

describe("whyDeniedMcp (#760)", () => {
  const token = (
    role: AuthContext["role"],
    scopes: AuthContext["scopes"],
    departments: string[] = [],
  ): AuthContext => ({ ...caller(role, departments), via: "token", tokenId: "t1", scopes });
  const own = "departments/einkauf/einkauf.c4v";
  const foreign = "departments/vertrieb/vertrieb.c4v";
  const comment: McpAccessRequest = {
    permission: "comment",
    tool: "comment_on_proposal",
    proposal: 42,
  };

  test("each reason alone, and the token first", () => {
    expect(whyDeniedMcp(token("keyuser", ["read"], ["einkauf"]), propose([own]))).toEqual({
      reasons: ["token"],
    });
    expect(whyDeniedMcp(token("expert", ["read", "commit"]), propose([foreign]))).toEqual({
      reasons: ["token"],
    });
    expect(whyDeniedMcp(caller("viewer"), propose([own]))).toEqual({ reasons: ["role"] });
    expect(whyDeniedMcp(token("viewer", ["read"]), propose([own]))).toEqual({
      reasons: ["token", "role"],
    });
    expect(whyDeniedMcp(token("viewer", ["read"]), comment)).toEqual({ reasons: ["token"] });
  });

  test("a department: only the paths outside, as they were sent, each once", () => {
    const einkauf = caller("keyuser", ["einkauf"]);
    const odd = "departments//vertrieb/x.c4v";
    expect(
      whyDeniedMcp(einkauf, propose([own, foreign, "catalog/systems.c4v", odd, foreign])),
    ).toEqual({ reasons: ["department"], outside: [foreign, "catalog/systems.c4v", odd] });
    expect(whyDeniedMcp(token("keyuser", ["read"], ["einkauf"]), propose([own, foreign]))).toEqual({
      reasons: ["token", "department"],
      outside: [foreign],
    });
  });

  test("another reason, a read and an unknown permission are not explained", () => {
    const unknown = { permission: "admin", tool: "x" } as unknown as McpAccessRequest;
    expect(whyDeniedMcp(caller("expert"), propose(["../x.c4v"]))).toBe(false);
    expect(whyDeniedMcp(caller("expert"), { ...propose([own]), ref: "snapshot/v1" })).toBe(false);
    expect(whyDeniedMcp(caller(null), read)).toBe(false);
    expect(whyDeniedMcp(token("viewer", ["read"]), unknown)).toBe(false);
  });

  test("the context allows exactly what authorizeMcp allows", async () => {
    const callers = [null, "viewer", "keyuser", "expert", "admin"].flatMap((role) =>
      [["read"], ["read", "propose"], ["propose"], TOKEN_SCOPES].flatMap((scopes) => [
        token(role as AuthContext["role"], scopes as AuthContext["scopes"], ["einkauf"]),
        { ...caller(role as AuthContext["role"], ["einkauf"]), scopes } as AuthContext,
      ]),
    );
    const paths = [[], [own], [foreign], [own, foreign], ["catalog/x.c4v"], ["../x.c4v"]];
    const refs = ["main", "scenario/erp-2027", "proposal/7", "snapshot/v1", undefined];
    const requests: McpAccessRequest[] = [
      read,
      comment,
      { permission: "admin", tool: "x" } as unknown as McpAccessRequest,
      ...paths.flatMap((list) =>
        refs.map((ref) => {
          const { ref: _main, ...request } = propose(list);
          return ref === undefined ? { ...request, proposal: 42 } : { ...request, ref };
        }),
      ),
    ];
    for (const auth of callers) {
      const ctx = serverMcpContext({
        auth,
        models: {} as ModelService,
        locale: "de",
        onError: () => {},
      });
      for (const request of requests) {
        const allowed = authorizeMcp(auth, request);
        const said = `${auth.role} ${auth.scopes} ${JSON.stringify(request)}`;
        expect((await ctx.authorize(request)) === true, said).toBe(allowed);
        // An explanation names at least one reason, and paths only of the call.
        const why = allowed ? false : whyDeniedMcp(auth, request);
        if (why === false) continue;
        expect(why.reasons.length, said).toBeGreaterThan(0);
        expect(why.reasons.includes("department"), said).toBe((why.outside ?? []).length > 0);
        expect(request.paths ?? [], said).toEqual(expect.arrayContaining([...(why.outside ?? [])]));
      }
    }
  });
});

describe("proposeRefusal", () => {
  const invalid = (reason: string, path?: string) =>
    new ApiProblem("invalid_changes", "Invalid change", path ? { reason, path } : { reason });

  test("maps the ProposalService problems to the propose_change codes", () => {
    const cases: ReadonlyArray<[ApiProblem, string]> = [
      [new ApiProblem("forbidden", "x", { reason: "department" }), "forbidden"],
      [new ApiProblem("ref_not_found", "No branch scenario/x"), "unknown_ref"],
      [invalid("base-not-on-target"), "ref_changed"],
      [invalid("no-changes"), "no_changes"],
      [invalid("unsafe-path", "../x"), "invalid_path"],
      [invalid("not-workspace-file", "README.md"), "invalid_path"],
      [invalid("duplicate-path", "catalog/x.c4v"), "invalid_path"],
      [invalid("missing-delete", "catalog/x.c4v"), "not_found"],
      // A lone surrogate is a content problem, not a path problem.
      [invalid("not-unicode", "catalog/x.c4v"), "invalid_content"],
      [new ApiProblem("payload_too_large", "Too large", { limit: "maxBytes" }), "too_large"],
      // ProposalService.append.
      [new ApiProblem("proposal_not_found", "No proposal #7"), "not_found"],
      [new ApiProblem("proposal_not_open", "#7 is merged"), "proposal_closed"],
      [new ApiProblem("proposal_changed", "#7 moved; reload it"), "ref_changed"],
      // The branch and the head commit are gone: a partial restore.
      [new ApiProblem("proposal_head_missing", "#7's head is not in the repository"), "not_found"],
    ];
    for (const [problem, code] of cases) {
      expect(proposeRefusal(problem, "main"), code).toMatchObject({ status: "refused", code });
    }
    expect(proposeRefusal(invalid("missing-delete", "catalog/x.c4v"), "main")?.text).toEqual({
      key: "change.missingDelete",
      params: { path: "catalog/x.c4v" },
    });
    expect(proposeRefusal(invalid("not-unicode", "catalog/x.c4v"), "main")?.text).toEqual({
      key: "change.notUnicode",
      params: { path: "catalog/x.c4v" },
    });
    // The limit of the problem's details, not its English message.
    expect(
      proposeRefusal(
        new ApiProblem("payload_too_large", "Too large", {
          limit: "maxFiles",
          maxBytes: 5,
          maxFiles: 50,
        }),
        "main",
      )?.text,
    ).toEqual({ key: "changeTooLarge.maxFiles", params: { maxFiles: 50 } });
  });

  test("what the service refuses later names its own reason, and no path (#760)", () => {
    const text = (reason: string) =>
      proposeRefusal(new ApiProblem("forbidden", "x", { reason, paths: ["catalog/x.c4v"] }), "main")
        ?.text;
    expect(text("department")).toEqual({ key: "outsideScopeDepartment" });
    expect(text("role")).toEqual({ key: "outsideScopeProposal" });
    expect(text("ref")).toEqual({ key: "outsideScopeReason", params: { reason: "ref" } });
  });

  test("compile_errors carries the introduced findings", () => {
    const introduced = [{ code: "C4V-REF-001", severity: "error" as const, params: {} }];
    const refusal = proposeRefusal(
      new ApiProblem("compile_errors", "The change introduces 1 error", { introduced }),
      "main",
    );
    expect(refusal).toMatchObject({ code: "compile_errors", introduced });
  });

  test("anything else stays an internal error", () => {
    expect(proposeRefusal(new Error("git exploded"), "main")).toBeUndefined();
    expect(proposeRefusal(new ApiProblem("bad_request", "Invalid title"), "main")).toBeUndefined();
    expect(proposeRefusal(invalid("up-to-date"), "main")).toBeUndefined();
  });
});

describe("commentRefusal", () => {
  const request = { proposal: 7, body: "Danke.", element: "org:einkauf" };

  test("maps the ProposalService.addComment problems to the comment_on_proposal codes", () => {
    const cases: ReadonlyArray<[ApiProblem, string, string]> = [
      [new ApiProblem("proposal_not_found", "No proposal #7"), "not_found", "proposalNotFound"],
      [
        new ApiProblem("proposal_not_open", "#7 is merged"),
        "proposal_closed",
        "commentProposalClosed",
      ],
      [
        new ApiProblem("element_not_found", "#7 does not change org:einkauf"),
        "not_found",
        "commentElementNotChanged",
      ],
      [
        new ApiProblem("proposal_changed", "#7 moved; reload it"),
        "ref_changed",
        "commentProposalMoved",
      ],
      [
        new ApiProblem("forbidden", "Commenting needs the propose scope", {
          reason: "token-scope",
        }),
        "forbidden",
        "forbiddenProposal",
      ],
    ];
    for (const [problem, code, key] of cases) {
      expect(commentRefusal(problem, request), code).toMatchObject({
        status: "refused",
        code,
        text: { key },
      });
    }
    // The anchor the caller passed, never the problem's English message.
    expect(commentRefusal(new ApiProblem("element_not_found", "x"), request)?.text).toEqual({
      key: "commentElementNotChanged",
      params: { number: 7, element: "org:einkauf" },
    });
  });

  test("anything else stays an internal error", () => {
    expect(commentRefusal(new Error("database down"), request)).toBeUndefined();
    expect(
      commentRefusal(new ApiProblem("bad_request", "Invalid comment"), request),
    ).toBeUndefined();
    const unanchored = { proposal: 7, body: "Danke." };
    expect(commentRefusal(new ApiProblem("element_not_found", "x"), unanchored)).toBeUndefined();
  });
});

describe("proposalsQueryOf", () => {
  test("turns the list_proposals query into the service's filters", () => {
    expect(
      proposalsQueryOf({
        status: ["open", "merged"],
        target: "scenario/erp-2027",
        department: "org:einkauf",
        createdBy: "u1",
        changesRequested: true,
        limit: 20,
        cursor: "41",
      }),
    ).toEqual({
      status: ["open", "merged"],
      target: ["scenario/erp-2027"],
      department: ["org:einkauf"],
      createdBy: "u1",
      reviewState: ["changes_requested"],
      cursor: "41",
      limit: 20,
    });
    expect(proposalsQueryOf({ status: ["open"], limit: 5 })).toEqual({
      status: ["open"],
      limit: 5,
    });
  });

  test("a filter that matches nothing gives no query", () => {
    expect(proposalsQueryOf({ status: ["open"], target: "proposal/3", limit: 5 })).toBeUndefined();
    expect(proposalsQueryOf({ status: ["open"], department: "org:", limit: 5 })).toBeUndefined();
  });
});

describe("serverMcpContext propose with proposal", () => {
  // The append's compare-and-swap expects the proposal head the client read (`base`).
  async function expectedHeadOf(request: { base?: string; baseCommit?: string }) {
    const heads: string[] = [];
    const append = async (input: Parameters<ProposalService["append"]>[0]) => {
      heads.push(input.expectedHead);
      return { number: 7, ref: "proposal/7", target: "main", head: "c".repeat(40) };
    };
    const ctx = serverMcpContext({
      auth: caller("keyuser", ["einkauf"]),
      models: {} as ModelService,
      locale: "en",
      onError: () => {},
      proposals: {
        service: { append } as unknown as ProposalService,
        author: async () => ({ name: "Anna", email: "anna@example.invalid" }),
        publicUrl: "https://c4visual.example.com",
      },
    });
    const outcome = await ctx.propose?.({
      ref: "main",
      title: "Antwort",
      changes: { upsert: [{ path: "departments/einkauf/a.c4v", content: "// a\n" }], delete: [] },
      proposal: 7,
      ...request,
    });
    expect(outcome).toMatchObject({ status: "appended", commit: "c".repeat(40) });
    return heads;
  }

  test("expects the client's base, else the head the tool checked", async () => {
    const [a, b] = ["a".repeat(40), "b".repeat(40)];
    expect(await expectedHeadOf({ base: a, baseCommit: b })).toEqual([a]);
    expect(await expectedHeadOf({ baseCommit: b })).toEqual([b]);
  });
});

describe("serverMcpContext getProposal files", () => {
  function contextWith(changedFiles: ProposalService["changedFiles"]) {
    const service = {
      read: async () => ({ number: 7 }),
      comments: async () => ({ comments: [] }),
      changedFiles,
    };
    return serverMcpContext({
      auth: caller("viewer"),
      models: {} as ModelService,
      locale: "en",
      onError: () => {},
      proposals: {
        service: service as unknown as ProposalService,
        author: async () => ({ name: "Anna", email: "anna@example.invalid" }),
        publicUrl: "https://c4visual.example.com",
      },
    });
  }

  test("names git's statuses as propose_change does", async () => {
    const ctx = contextWith(async () => [
      { path: "departments/einkauf/a.c4v", status: "A" },
      { path: "departments/einkauf/b.c4v", status: "D" },
      { path: "departments/einkauf/einkauf.c4v", status: "M" },
    ]);
    expect((await ctx.getProposal?.(7))?.files).toEqual([
      { path: "departments/einkauf/a.c4v", change: "created" },
      { path: "departments/einkauf/b.c4v", change: "deleted" },
      { path: "departments/einkauf/einkauf.c4v", change: "updated" },
    ]);
  });

  test("a head gone from the repository lists no files; the thread stays readable", async () => {
    const ctx = contextWith(async () => {
      throw new ApiProblem("proposal_head_missing", "The head of #7 is not in the repository");
    });
    expect(await ctx.getProposal?.(7)).toMatchObject({ comments: [], files: [] });
  });
});

describe("proposalReviewUrl", () => {
  test("the review page under the target, the ref URL-encoded", () => {
    expect(proposalReviewUrl("https://c4visual.example.com", "main", 42)).toBe(
      "https://c4visual.example.com/r/main/review/proposals/42",
    );
    expect(proposalReviewUrl("https://c4visual.example.com/", "scenario/erp-2027", 7)).toBe(
      "https://c4visual.example.com/r/scenario%2Ferp-2027/review/proposals/7",
    );
  });
});

describe("mcpLocale", () => {
  test.each([
    [undefined, undefined, "de"],
    [undefined, "*", "de"],
    [undefined, "en", "en"],
    [undefined, "en-US,en;q=0.9", "en"],
    [undefined, "de-AT", "de"],
    [undefined, "fr, en;q=0.5, de;q=0.7", "de"],
    [undefined, "en;q=0, de;q=0.1", "de"],
    [undefined, "fr, it", "de"],
    [undefined, "en;q=abc, de", "de"],
    ["en", "de", "en"],
    ["de", "en", "de"],
    ["fr", "en", "en"],
    [["en"], undefined, "de"],
  ])("lang %j, Accept-Language %j -> %s", (lang, header, expected) => {
    expect(mcpLocale(lang, header)).toBe(expected);
  });
});

describe("serverMcpContext files", () => {
  test("listFiles and readFile use ModelService.listFiles and readFile, never readFiles", async () => {
    const commit = "a".repeat(40);
    const calls: string[] = [];
    const models = {
      resolve: async (ref: string) => (ref === "main" ? commit : null),
      listFiles: async (at: string) => {
        calls.push(`listFiles ${at}`);
        return [{ path: "catalog/systems.c4v", size: 21 }];
      },
      readFile: async (at: string, path: string) => {
        calls.push(`readFile ${at} ${path}`);
        return path === "catalog/systems.c4v" ? "system erp {}\n" : null;
      },
      readFiles: async () => {
        throw new Error("reads every blob");
      },
    } as unknown as ModelService;
    const ctx = serverMcpContext({
      auth: caller("viewer"),
      models,
      locale: "en",
      onError: () => {},
    });

    // The size is the listing's (the blob's), passed on as it is.
    expect(await ctx.listFiles("main")).toEqual({
      ref: "main",
      commit,
      files: [{ path: "catalog/systems.c4v", size: 21 }],
    });
    expect(await ctx.readFile("main", "catalog/systems.c4v")).toEqual({
      ref: "main",
      commit,
      content: "system erp {}\n",
    });
    expect(await ctx.readFile("main", "catalog/none.c4v")).toMatchObject({ content: null });
    expect(await ctx.listFiles("scenario/nope")).toBeUndefined();
    expect(await ctx.readFile("scenario/nope", "catalog/systems.c4v")).toBeUndefined();
    expect(calls).toEqual([
      `listFiles ${commit}`,
      `readFile ${commit} catalog/systems.c4v`,
      `readFile ${commit} catalog/none.c4v`,
    ]);
  });
});

describe("serverMcpContext texts of documents", () => {
  test("readFile tells an unreadable text from a missing one, and asks only for those", async () => {
    const commit = "a".repeat(40);
    const lists: string[] = [];
    const models = {
      resolve: async () => commit,
      readFile: async (_at: string, path: string) => (path === "catalog/lf.md" ? "Text\n" : null),
      readDocuments: async (at: string) => {
        lists.push(at);
        return [
          { path: "catalog/gross.md", id: null, unreadable: "size" },
          { path: "catalog/latin1.md", id: null, unreadable: "encoding" },
          { path: "catalog/lf.md", id: "b".repeat(40), unreadable: "name" },
        ];
      },
    } as unknown as ModelService;
    const ctx = serverMcpContext({
      auth: caller("viewer"),
      models,
      locale: "en",
      onError: () => {},
    });
    const read = (path: string) => ctx.readFile("main", path);
    expect(await read("catalog/lf.md")).toEqual({ ref: "main", commit, content: "Text\n" });
    expect(await read("catalog/none.c4v")).toEqual({ ref: "main", commit, content: null });
    expect(lists).toEqual([]);

    const unreadable = { ref: "main", commit, content: null };
    expect(await read("catalog/gross.md")).toEqual({ ...unreadable, unreadable: "size" });
    expect(await read("catalog/latin1.md")).toEqual({ ...unreadable, unreadable: "encoding" });
    expect(await read("catalog/none.md")).toEqual(unreadable);
  });
});

describe("serverMcpContext listRefs", () => {
  test("passes a snapshot's date, author and note on; a note of null is left out", async () => {
    const commit = "a".repeat(40);
    const committedAt = "2026-11-12T15:58:00.000Z";
    const taken = { createdAt: "2026-11-12T16:00:00.000Z", createdBy: "Jonas Weber" };
    const models = {
      listRefs: async () => [
        { name: "main", kind: "main", commit, committedAt },
        {
          name: "proposal/7",
          kind: "proposal",
          commit,
          committedAt,
          proposal: { number: 7, title: "Not for MCP" },
        },
        {
          name: "snapshot/2026-q4",
          kind: "snapshot",
          commit,
          committedAt,
          snapshot: { ...taken, note: "Stand vor dem ERP-Wechsel" },
        },
        {
          name: "snapshot/ohne-notiz",
          kind: "snapshot",
          commit,
          committedAt,
          snapshot: { ...taken, note: null },
        },
        { name: "snapshot/leicht", kind: "snapshot", commit, committedAt },
      ],
    } as unknown as ModelService;
    const ctx = serverMcpContext({
      auth: caller("viewer"),
      models,
      locale: "en",
      onError: () => {},
    });

    expect(await ctx.listRefs()).toEqual([
      { name: "main", kind: "main", commit, committedAt },
      { name: "proposal/7", kind: "proposal", commit, committedAt },
      {
        name: "snapshot/2026-q4",
        kind: "snapshot",
        commit,
        committedAt,
        snapshot: { ...taken, note: "Stand vor dem ERP-Wechsel" },
      },
      { name: "snapshot/ohne-notiz", kind: "snapshot", commit, committedAt, snapshot: taken },
      { name: "snapshot/leicht", kind: "snapshot", commit, committedAt },
    ]);
  });
});
