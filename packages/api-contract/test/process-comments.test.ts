import { describe, expect, test } from "vitest";
import {
  AUDIT_EVENT_TYPES,
  AUDIT_KINDS,
  AuditEntry,
  CreateProcessCommentReplyRequest,
  CreateProcessCommentRequest,
  DEFAULT_PROCESS_COMMENT_KIND,
  PROCESS_COMMENT_KINDS,
  PROCESS_COMMENT_STATES,
  ProcessComment,
  ProcessCommentParams,
  ProcessCommentsQuery,
  ROUTES,
  SetProcessCommentStateRequest,
} from "../src/index";

const COMMIT = "a".repeat(40);

describe("process comments contract (ADR-0044)", () => {
  test("the routes: every reading role reads and writes; writes take the propose scope", () => {
    const shape = (name: keyof typeof ROUTES) => {
      const route = ROUTES[name];
      return [route.method, route.path, route.role, route.tokenScope, route.status];
    };
    expect({
      listProcessComments: shape("listProcessComments"),
      processCommentCounts: shape("processCommentCounts"),
      createProcessComment: shape("createProcessComment"),
      replyToProcessComment: shape("replyToProcessComment"),
      setProcessCommentState: shape("setProcessCommentState"),
      deleteProcessComment: shape("deleteProcessComment"),
      deleteProcessCommentReply: shape("deleteProcessCommentReply"),
    }).toEqual({
      listProcessComments: ["GET", "/api/v1/process-comments", "viewer", "read", 200],
      processCommentCounts: ["GET", "/api/v1/process-comments/open-counts", "viewer", "read", 200],
      createProcessComment: ["POST", "/api/v1/process-comments", "viewer", "propose", 201],
      replyToProcessComment: [
        "POST",
        "/api/v1/process-comments/:id/replies",
        "viewer",
        "propose",
        201,
      ],
      setProcessCommentState: [
        "PUT",
        "/api/v1/process-comments/:id/state",
        "viewer",
        "propose",
        200,
      ],
      deleteProcessComment: ["DELETE", "/api/v1/process-comments/:id", "viewer", "propose", 204],
      deleteProcessCommentReply: [
        "DELETE",
        "/api/v1/process-comments/:id/replies/:replyId",
        "viewer",
        "propose",
        204,
      ],
    });
  });

  test("kinds and states are the decided ones; the default kind is „Hinweis“", () => {
    expect(PROCESS_COMMENT_KINDS).toEqual(["change_request", "question", "note", "problem"]);
    expect(PROCESS_COMMENT_STATES).toEqual(["open", "done", "rejected"]);
    expect(DEFAULT_PROCESS_COMMENT_KIND).toBe("note");
  });

  test("a comment takes a process key, an optional step and kind, and plain text", () => {
    expect(
      CreateProcessCommentRequest.safeParse({
        process: "process:auftragsabwicklung",
        step: "Task_Pruefen-1.a",
        kind: "question",
        body: "Freigabe läuft hier eigentlich per Mail",
      }).success,
    ).toBe(true);
    expect(
      CreateProcessCommentRequest.safeParse({ process: "process:x", body: "Hinweis" }).success,
    ).toBe(true);
    // A BPMN id with a non-ASCII letter, as the edit contract takes it (#425).
    expect(
      CreateProcessCommentRequest.safeParse({
        process: "process:o2c",
        step: "Task_Prüfung",
        body: "x",
      }).success,
    ).toBe(true);
    const refused = [
      { process: "element:erp", body: "x" },
      { process: "process:x", body: "   " },
      { process: "process:x", body: "" },
      { process: "process:x", body: "x".repeat(2001) },
      { process: "process:x", body: "a\u0000b" },
      { process: "process:x", body: "x", step: "1abc" },
      { process: "process:x", body: "x", step: "a b" },
      { process: "process:x", body: "x", kind: "praise" },
      { process: "process:x", body: "x", extra: true },
    ];
    for (const body of refused) {
      expect(CreateProcessCommentRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(CreateProcessCommentReplyRequest.safeParse({ body: "Ja" }).success).toBe(true);
    expect(CreateProcessCommentReplyRequest.safeParse({ body: " " }).success).toBe(false);
    expect(SetProcessCommentStateRequest.safeParse({ state: "done" }).success).toBe(true);
    expect(SetProcessCommentStateRequest.safeParse({ state: "closed" }).success).toBe(false);
    expect(ProcessCommentParams.safeParse({ id: "12" }).success).toBe(true);
    expect(ProcessCommentParams.safeParse({ id: "012" }).success).toBe(false);
  });

  test("the list query takes a process and states, one or repeated", () => {
    expect(ProcessCommentsQuery.parse({ state: "open" })).toEqual({ state: ["open"] });
    expect(ProcessCommentsQuery.parse({ process: "process:x", state: ["open", "done"] })).toEqual({
      process: "process:x",
      state: ["open", "done"],
    });
    expect(ProcessCommentsQuery.safeParse({ state: "closed" }).success).toBe(false);
  });

  test("an answered comment carries its anchor, state, replies and what the caller may do", () => {
    const comment = {
      id: "1",
      process: "process:auftragsabwicklung",
      step: "Task_1",
      kind: "note",
      state: "open",
      body: "Schritt 4 fällt bei Rahmenverträgen weg",
      author: { id: "u1", displayName: "Anna" },
      createdAt: "2026-12-12T10:00:00.000Z",
      commit: COMMIT,
      changedSince: false,
      stateChangedBy: null,
      stateChangedAt: null,
      replies: [
        {
          id: "2",
          author: { id: "u2", displayName: null },
          body: "Stimmt",
          createdAt: "2026-12-12T10:05:00.000Z",
          canDelete: false,
        },
      ],
      canResolve: true,
      canDelete: false,
    };
    expect(ProcessComment.parse(comment)).toEqual(comment);
  });

  test("a deleted comment is audited without its text", () => {
    expect(AUDIT_EVENT_TYPES).toContain("process-comment-delete");
    expect(AUDIT_KINDS).toContain("process-comments");
    const entry = AuditEntry.parse({
      id: "1",
      at: "2026-12-12T10:00:00.000Z",
      type: "process-comment-delete",
      actor: null,
      token: null,
      transport: "rest",
      origin: null,
      ref: null,
      old: null,
      new: null,
      paths: [],
      pathCount: 0,
      proposal: null,
      apiToken: null,
      roleMapping: null,
      roleAssignment: null,
      redaction: null,
      sessions: null,
      comment: null,
      processComment: { id: "3", process: "process:x", reply: null },
    });
    expect(entry.processComment).toEqual({ id: "3", process: "process:x", reply: null });
  });
});
