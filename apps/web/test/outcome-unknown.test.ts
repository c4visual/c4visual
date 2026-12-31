import type { TFunction } from "i18next";
import { describe, expect, test } from "vitest";
import { tokenProblem } from "../src/features/account/errors";
import { profileProblem } from "../src/features/admin/colours";
import { accountActionProblem, createAccountProblem } from "../src/features/admin/local-accounts";
import { assignmentProblem } from "../src/features/admin/role-assignments";
import { mappingProblem } from "../src/features/admin/role-mappings";
import { saveProblemKey } from "../src/features/admin/work-instructions";
import { demoProblem } from "../src/features/demo/demo-load";
import { demoRefsProblem } from "../src/features/demo/demo-refs-load";
import { draftProblem, draftSaveProblem } from "../src/features/document-editor/ai-draft-data";
import { pictureProblem } from "../src/features/document-editor/picture-dialog";
import { editProblem } from "../src/features/edit/errors";
import { saveProblem } from "../src/features/editor/save";
import { importProblem, unknownOutcome } from "../src/features/import/errors";
import { invitationProblem } from "../src/features/interviews/invitations";
import { problemOf as siteProblem } from "../src/features/knowledge/site-dialog";
import {
  commentProblem,
  commentWriteProblem,
} from "../src/features/process-comments/comments-data";
import { draftErrorText } from "../src/features/process-journey/value-stream-idea-draft";
import { reportErrorText } from "../src/features/process-journey/value-stream-report";
import { counterChangeProblem } from "../src/features/proposals/counter-change";
import { actionProblem } from "../src/features/proposals/proposal-actions";
import { commentErrorKey } from "../src/features/proposals/proposal-conversation";
import { redactErrorKey } from "../src/features/proposals/proposal-redact";
import { refreshProblem } from "../src/features/proposals/proposal-refresh";
import { proposeProblem } from "../src/features/scenarios/propose-scenario";
import { followProblem } from "../src/features/scenarios/scenario-follow";
import { scenarioRefreshProblem } from "../src/features/scenarios/scenario-refresh";
import { writeProblem } from "../src/features/scenarios/scenarios";
import { startProblem } from "../src/features/start/start-workspace";
import { uploadProblem } from "../src/features/upload/errors";
import { readProblem } from "../src/features/word-import/errors";
import { ApiRequestError, orUnknown } from "../src/lib/api";

// Nobody could say whether a save came in (#961): every place that saves says that, and none that it failed.

const UNKNOWN = new ApiRequestError("outcome_unknown", 0, "POST /x failed");
const FAILED = new ApiRequestError("internal_error", 500, "no");
/** What a save that is not `once` gets: a broken connection, and the page of a proxy. */
const LOST = [
  new ApiRequestError("network_error", 0, "broke", undefined, undefined, true),
  new ApiRequestError("invalid_response", 504, "proxy", undefined, undefined, true),
];
/** The key as the text. */
const t = ((key: string) => key) as unknown as TFunction;
const write = (error: Error) => ({ error, isError: true });
const idle = { error: null, isError: false };

describe("a save of which nobody knows whether it came in", () => {
  test.each<[string, (error: unknown) => unknown]>([
    [
      "a guided form",
      (error) => editProblem(error, { ref: "main", operations: [], technical: false }).key,
    ],
    ["the editors, a commit", (error) => saveProblem(error, "main").key],
    ["the editors, a proposal", (error) => saveProblem(error, "main", "propose").key],
    [
      "a spreadsheet",
      (error) => (unknownOutcome(error, "main", "commit") ?? importProblem(error, "main")).key,
    ],
    ["an upload", (error) => uploadProblem(error, "main").key],
    ["an upload as a proposal", (error) => uploadProblem(error, "main", { save: "propose" }).key],
    ["merging, declining or withdrawing a proposal", (error) => actionProblem(error, "main").key],
    ["refreshing a proposal", (error) => refreshProblem(error, "main").key],
    ["refreshing a scenario", (error) => scenarioRefreshProblem(error).key],
    ["a counter-change", counterChangeProblem],
    ["a proposal that follows its scenario", followProblem],
    ["archiving a scenario", (error) => writeProblem(error, "archive")],
    ["an invitation or an own interview", invitationProblem],
    ["reading a website or bringing it up to date", (error) => siteProblem(error as Error)],
    ["loading the demo company", demoProblem],
    ["loading the demo beside", demoRefsProblem],
    ["a comment on a proposal", commentErrorKey],
    ["a comment on a process", commentProblem],
    ["a scenario or a snapshot", (error) => writeProblem(error, "create")],
    ["a scenario's proposal", proposeProblem],
    ["the start of a workspace", startProblem],
    ["a role of a group", mappingProblem],
    ["a role of a person", assignmentProblem],
    ["a colour profile", profileProblem],
  ])("%s", (_, problemOf) => {
    expect(JSON.stringify(problemOf(UNKNOWN))).toMatch(/unknown/i);
    expect(JSON.stringify(problemOf(FAILED))).not.toMatch(/unknown/i);
  });

  test.each<[string, (error: Error) => unknown]>([
    ["a token", (error) => tokenProblem(error, "expert")],
    ["a local account", createAccountProblem],
    ["resetting, switching off or deleting an account", accountActionProblem],
    ["who is warned about missing instructions", saveProblemKey],
    ["editing a comment", (error) => commentErrorKey(error, "again")],
    ["deleting a comment", (error) => commentErrorKey(error, "page")],
    ["blacking out a text of a proposal", redactErrorKey],
    ["the title of a proposal", (error) => actionProblem(error, "main", "edit").key],
    ["a picture", (error) => pictureProblem(error, t)],
    ["a file for a draft by the AI", (error) => draftSaveProblem(t, error, "list")],
    ["a review by the AI", reportErrorText],
    ["a draft of an idea", (error) => draftErrorText(t, error)],
    [
      "closing a comment on a process",
      (error) => commentWriteProblem({ setState: write(error), remove: idle } as never),
    ],
    [
      "deleting a comment on a process",
      (error) => commentWriteProblem({ setState: idle, remove: write(error) } as never),
    ],
    ["everything without words of its own", (error) => orUnknown(error, "admin.errors.failed")],
  ])("%s, which the server does not keep (#1020)", (_, problemOf) => {
    for (const lost of LOST) expect(JSON.stringify(problemOf(lost))).toMatch(/unknown/i);
    expect(JSON.stringify(problemOf(FAILED))).not.toMatch(/unknown/i);
  });

  test("what is only read is not called a save that may have arrived", () => {
    for (const lost of LOST) expect(draftProblem(t, lost)).toBe("documents.aiDraft.errors.failed");
  });

  test("a draft of an idea and its proposal name different places to look", () => {
    expect([LOST[0], UNKNOWN].map((error) => draftErrorText(t, error))).toEqual([
      "shell.unknown.page",
      "shell.unknown.proposal",
    ]);
  });

  test("a Word file after the page of a proxy reads as after a broken connection", () => {
    expect(LOST.map((error) => readProblem(error).key)).toEqual(
      Array(2).fill("wordImport.save.network"),
    );
  });

  test("a guided form offers to send it again: the same request creates nothing twice", () => {
    const context = { ref: "main", operations: [], technical: false };
    expect(editProblem(UNKNOWN, context).retry).toBe(true);
  });

  test("an invitation is not kept by the server: a broken connection alone means that nobody knows", () => {
    const lost = new ApiRequestError("network_error", 0, "broke", undefined, undefined, true);
    expect(invitationProblem(lost)).toBe("interview.invitations.error.unknown");
  });

  test("what was typed or decided stays: nothing is closed or loaded again", () => {
    expect(actionProblem(UNKNOWN, "main").reload).toBe(false);
    expect(refreshProblem(UNKNOWN, "main").reload).toBe(false);
    expect(scenarioRefreshProblem(UNKNOWN).reload).toBe(false);
  });
});
