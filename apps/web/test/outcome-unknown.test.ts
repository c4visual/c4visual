import { describe, expect, test } from "vitest";
import { profileProblem } from "../src/features/admin/colours";
import { assignmentProblem } from "../src/features/admin/role-assignments";
import { mappingProblem } from "../src/features/admin/role-mappings";
import { demoProblem } from "../src/features/demo/demo-load";
import { demoRefsProblem } from "../src/features/demo/demo-refs-load";
import { editProblem } from "../src/features/edit/errors";
import { saveProblem } from "../src/features/editor/save";
import { importProblem, unknownOutcome } from "../src/features/import/errors";
import { invitationProblem } from "../src/features/interviews/invitations";
import { problemOf as siteProblem } from "../src/features/knowledge/site-dialog";
import { commentProblem } from "../src/features/process-comments/comments-data";
import { counterChangeProblem } from "../src/features/proposals/counter-change";
import { actionProblem } from "../src/features/proposals/proposal-actions";
import { commentErrorKey } from "../src/features/proposals/proposal-conversation";
import { refreshProblem } from "../src/features/proposals/proposal-refresh";
import { proposeProblem } from "../src/features/scenarios/propose-scenario";
import { followProblem } from "../src/features/scenarios/scenario-follow";
import { scenarioRefreshProblem } from "../src/features/scenarios/scenario-refresh";
import { writeProblem } from "../src/features/scenarios/scenarios";
import { startProblem } from "../src/features/start/start-workspace";
import { uploadProblem } from "../src/features/upload/errors";
import { ApiRequestError } from "../src/lib/api";

// Nobody could say whether a save came in (#961): every place that saves says that, and none that it failed.

const UNKNOWN = new ApiRequestError("outcome_unknown", 0, "POST /x failed");
const FAILED = new ApiRequestError("internal_error", 500, "no");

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
