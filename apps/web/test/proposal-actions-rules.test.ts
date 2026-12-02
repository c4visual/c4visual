import { type Audience, REFUSAL_REASONS, type UserRole } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  type ActionProblem,
  type ActionViewer,
  actionProblem,
  editRequest,
  MAX_DESCRIPTION,
  MAX_TITLE,
  mergeRequest,
  proposalActions,
  showsSwitchModeHint,
  validReason,
  validTitle,
} from "../src/features/proposals/proposal-actions";
import { problemValues } from "../src/features/proposals/proposal-text";
import { createI18n } from "../src/i18n";
import { ApiRequestError } from "../src/lib/api";
import { HEAD } from "./proposal-fixtures";
import { proposalDetail, proposalReview, TARGET_HEAD } from "./proposal-review-fixtures";
import { REF_ERROR, SHADOW_IT } from "./review-fixtures";

/** Proposal #10 of Sabine Krüger (`u-sabine`). */
const OPEN = proposalDetail();

function viewer(role: UserRole | null, audience: Audience, userId = "u-dirk"): ActionViewer {
  return { role, audience, userId };
}

describe("showsSwitchModeHint: who reads where the actions are", () => {
  test("Experts and admins outside Expert mode, on an open proposal", () => {
    for (const role of ["expert", "admin"] as const) {
      expect(showsSwitchModeHint(OPEN, { role, audience: "management" })).toBe(true);
      expect(showsSwitchModeHint(OPEN, { role, audience: "keyuser" })).toBe(true);
      // Expert mode shows the actions themselves.
      expect(showsSwitchModeHint(OPEN, { role, audience: "expert" })).toBe(false);
    }
  });

  test("nobody who may not merge, whatever the mode", () => {
    for (const role of ["keyuser", "viewer", null, undefined] as const) {
      for (const audience of ["management", "keyuser", "expert"] as const) {
        expect(showsSwitchModeHint(OPEN, { role, audience })).toBe(false);
      }
    }
  });

  test("no closed proposal", () => {
    for (const status of ["merged", "declined", "withdrawn"] as const) {
      expect(showsSwitchModeHint({ status }, { role: "admin", audience: "management" })).toBe(
        false,
      );
    }
  });

  test("it shows exactly where the role would merge in Expert mode but the mode hides it", () => {
    for (const role of ["viewer", "keyuser", "expert", "admin"] as const) {
      for (const audience of ["management", "keyuser", "expert"] as const) {
        const here = proposalActions(OPEN, viewer(role, audience)).merge;
        const inExpertMode = proposalActions(OPEN, viewer(role, "expert")).merge;
        expect(showsSwitchModeHint(OPEN, { role, audience })).toBe(inExpertMode && !here);
      }
    }
  });
});

describe("proposalActions: visibility by role, author and mode", () => {
  test("Experts and admins in Expert mode merge, decline and ask a Rückfrage", () => {
    for (const role of ["expert", "admin"] as const) {
      expect(proposalActions(OPEN, viewer(role, "expert"))).toEqual({
        merge: true,
        decline: true,
        requestChanges: true,
        withdraw: false,
        editTexts: true,
      });
    }
  });

  test("an Expert author keeps the reviewer's actions and withdraws, but asks no Rückfrage", () => {
    expect(proposalActions(OPEN, viewer("expert", "expert", "u-sabine"))).toEqual({
      merge: true,
      decline: true,
      requestChanges: false,
      withdraw: true,
      editTexts: true,
    });
  });

  test("a Key-User author withdraws and edits the texts; another Key-User gets nothing", () => {
    const author = {
      merge: false,
      decline: false,
      requestChanges: false,
      withdraw: true,
      editTexts: true,
    };
    expect(proposalActions(OPEN, viewer("keyuser", "keyuser", "u-sabine"))).toEqual(author);
    // Expert mode does not give a keyuser the reviewer's actions: the role decides.
    expect(proposalActions(OPEN, viewer("keyuser", "expert", "u-sabine"))).toEqual(author);
    expect(proposalActions(OPEN, viewer("keyuser", "keyuser", "u-kai"))).toEqual({
      ...author,
      withdraw: false,
      editTexts: false,
    });
  });

  test("an Expert in Key-User mode sees only the author's actions", () => {
    expect(proposalActions(OPEN, viewer("expert", "keyuser"))).toEqual({
      merge: false,
      decline: false,
      requestChanges: false,
      withdraw: false,
      editTexts: false,
    });
    expect(proposalActions(OPEN, viewer("expert", "keyuser", "u-sabine"))).toMatchObject({
      withdraw: true,
      editTexts: true,
    });
  });

  test("nobody withdraws an interview proposal, also its author; reviewers still decline it and edit its texts", () => {
    const interview = { ...OPEN, origin: "interview" as const };
    expect(proposalActions(interview, viewer("keyuser", "keyuser", "u-sabine"))).toEqual({
      merge: false,
      decline: false,
      requestChanges: false,
      withdraw: false,
      editTexts: false,
    });
    expect(proposalActions(interview, viewer("expert", "expert", "u-sabine"))).toEqual({
      merge: true,
      decline: true,
      requestChanges: false,
      withdraw: false,
      editTexts: true,
    });
    // In Key-User mode the reviewer's actions are hidden, and its author has none.
    expect(proposalActions(interview, viewer("expert", "keyuser", "u-sabine")).editTexts).toBe(
      false,
    );
    expect(proposalActions(interview, viewer("admin", "expert"))).toEqual({
      merge: true,
      decline: true,
      requestChanges: true,
      withdraw: false,
      editTexts: true,
    });
  });

  test("Management mode, viewers, users without a role and closed proposals carry no actions", () => {
    const none = {
      merge: false,
      decline: false,
      requestChanges: false,
      withdraw: false,
      editTexts: false,
    };
    expect(proposalActions(OPEN, viewer("admin", "management", "u-sabine"))).toEqual(none);
    expect(proposalActions(OPEN, viewer("viewer", "expert", "u-sabine"))).toEqual(none);
    expect(proposalActions(OPEN, viewer(null, "expert", "u-sabine"))).toEqual(none);
    expect(
      proposalActions(OPEN, { role: undefined, audience: "expert", userId: undefined }),
    ).toEqual(none);
    for (const status of ["merged", "declined", "withdrawn"] as const) {
      expect(proposalActions({ ...OPEN, status }, viewer("admin", "expert", "u-sabine"))).toEqual(
        none,
      );
    }
  });
});

describe("editRequest: the texts that differ", () => {
  const proposal = { title: "Messeleads", description: "Die Liste der Messe." };

  test("only what changed, the title trimmed, the description as written", () => {
    expect(
      editRequest(proposal, { title: "  CRM einführen ", description: "Die Liste der Messe." }),
    ).toEqual({ title: "CRM einführen" });
    expect(
      editRequest(proposal, { title: "Messeleads", description: " Neu\nZwei Zeilen " }),
    ).toEqual({ description: " Neu\nZwei Zeilen " });
    expect(editRequest(proposal, { title: "Neu", description: "  " })).toEqual({
      title: "Neu",
      description: "",
    });
  });

  test("nothing to send: the same texts, or a title the server refuses", () => {
    expect(
      editRequest(proposal, { title: " Messeleads ", description: "Die Liste der Messe." }),
    ).toBeUndefined();
    expect(
      editRequest({ title: "A", description: "" }, { title: "A", description: " " }),
    ).toBeUndefined();
    for (const title of ["", "  ", "x".repeat(MAX_TITLE + 1), "Zwei\nZeilen"]) {
      expect(validTitle(title), JSON.stringify(title)).toBe(false);
      expect(editRequest(proposal, { title, description: "Neu" })).toBeUndefined();
    }
    expect(validTitle("x".repeat(MAX_TITLE))).toBe(true);
    expect(
      editRequest(proposal, { title: "Neu", description: "x".repeat(MAX_DESCRIPTION + 1) }),
    ).toBeUndefined();
  });
});

describe("mergeRequest: both reviewed heads", () => {
  test("the review's proposal head and target head", () => {
    expect(mergeRequest(proposalReview())).toEqual({
      expectedHead: HEAD,
      expectedTargetHead: TARGET_HEAD,
    });
  });

  test("nothing without a target", () => {
    expect(mergeRequest(proposalReview({ targetHead: null }))).toBeUndefined();
  });
});

describe("actionProblem: texts and reloads", () => {
  const error = (code: ConstructorParameters<typeof ApiRequestError>[0], details?: unknown) =>
    new ApiRequestError(code, 409, code, details);

  test("every 409 reloads", () => {
    expect(actionProblem(error("proposal_changed"), "main")).toEqual({
      key: "proposals.actions.problem.proposalChanged",
      params: { target: "main" },
      reload: true,
    });
    expect(actionProblem(error("ref_changed"), "main").key).toBe(
      "proposals.actions.problem.targetChanged",
    );
    expect(actionProblem(error("proposal_not_open"), "main")).toMatchObject({
      key: "proposals.actions.problem.notOpen",
      reload: true,
    });
    expect(
      actionProblem(
        error("merge_conflict", {
          conflicts: [
            { path: "catalog/interfaces.c4v", kind: "content" },
            { path: "processes/o2c.bpmn", kind: "content" },
          ],
        }),
        "scenario/erp-2027",
      ),
    ).toEqual({
      key: "proposals.actions.problem.mergeConflict",
      params: { target: "scenario/erp-2027", count: 2 },
      reload: true,
    });
    expect(
      actionProblem(
        error("merge_conflict", { conflicts: [], reason: "unrelated-histories" }),
        "main",
      ),
    ).toMatchObject({ key: "proposals.actions.problem.unrelatedHistories", reload: true });
  });

  test("new errors count only errors and reload; a gone proposal or target reloads", () => {
    expect(
      actionProblem(error("compile_errors", { introduced: [REF_ERROR, SHADOW_IT] }), "main"),
    ).toEqual({
      key: "proposals.actions.problem.compileErrors",
      params: { target: "main", count: 1 },
      reload: true,
    });
    expect(actionProblem(error("proposal_not_found"), "main").reload).toBe(true);
    expect(actionProblem(error("ref_not_found"), "main").key).toBe(
      "proposals.actions.problem.targetGone",
    );
    expect(actionProblem(error("invalid_changes"), "main").key).toBe(
      "proposals.actions.problem.nothingToMerge",
    );
  });

  test("forbidden, a bad reason, the network and anything else stay where they are", () => {
    expect(actionProblem(error("forbidden"), "main")).toMatchObject({
      key: "proposals.actions.problem.forbidden",
      reload: false,
    });
    expect(actionProblem(error("bad_request"), "main").key).toBe(
      "proposals.actions.problem.invalidReason",
    );
    // An edit of the texts sent no reason: its 400 names the title and the description.
    expect(actionProblem(error("bad_request"), "main", "edit")).toMatchObject({
      key: "proposals.actions.problem.invalidTexts",
      reload: false,
    });
    expect(actionProblem(error("proposal_not_open"), "main", "edit")).toMatchObject({
      key: "proposals.actions.problem.notOpen",
      reload: true,
    });
    expect(actionProblem(error("network_error"), "main").key).toBe(
      "proposals.actions.problem.network",
    );
    expect(actionProblem(error("internal_error"), "main")).toMatchObject({
      key: "proposals.actions.problem.failed",
      reload: false,
    });
    expect(actionProblem(new Error("boom"), "main").key).toBe("proposals.actions.problem.failed");
  });

  // Every reason `authorizeChange` gives (ADR-0021) has its own text in both languages, in
  // the upload dialog's words; the note names a missing token scope by its label.
  describe("a 403 forbidden names its reason", () => {
    const text = (locale: "de" | "en", problem: ActionProblem) => {
      const i18n = createI18n(locale);
      return i18n.t(
        problem.key,
        problemValues(problem.params, (key) => i18n.t(key)),
      );
    };
    const cases: readonly [string, unknown, string, string][] = [
      [
        "role",
        { reason: "role" },
        "<b>Ihre Rolle erlaubt diese Aktion nicht.</b> Wenden Sie sich an die IT, wenn Sie sie brauchen.",
        "<b>Your role does not allow this action.</b> Ask IT if you need it.",
      ],
      [
        "department",
        { reason: "department" },
        "<b>Die Aktion reicht über Ihre Abteilungen hinaus.</b> Als Key-User handeln Sie nur für Dateien Ihrer Abteilungen (departments/…).",
        "<b>The action reaches beyond your departments.</b> As a key user you act only on files of your departments (departments/…).",
      ],
      [
        "token-scope",
        { reason: "token-scope", scope: "commit" },
        "<b>Ihrem API-Token fehlt dafür die Berechtigung „Ändern“.</b>",
        "<b>Your API token lacks the permission “Commit” for this.</b>",
      ],
      [
        "a missing scope from the access hook",
        { scope: "propose" },
        "<b>Ihrem API-Token fehlt dafür die Berechtigung „Vorschlagen“.</b>",
        "<b>Your API token lacks the permission “Propose” for this.</b>",
      ],
      [
        "ref",
        { reason: "ref" },
        "<b>Dieser Stand nimmt diese Änderung nicht an.</b> Übernehmen und Aktualisieren gehen nur nach main und in Szenarien.",
        "<b>This version takes no such change.</b> Only main and scenarios take merges and updates.",
      ],
      [
        "path",
        { reason: "path" },
        "<b>Ein Pfad der Änderung liegt außerhalb des Workspace.</b>",
        "<b>A path of the change lies outside the workspace.</b>",
      ],
      [
        "transport",
        { reason: "transport" },
        "<b>Über diesen Zugang ist die Aktion nicht erlaubt.</b>",
        "<b>The action is not allowed over this access.</b>",
      ],
      [
        "no reason (the route's role)",
        undefined,
        "<b>Dafür fehlen Ihnen die Rechte.</b> Der Server hat die Aktion abgelehnt.",
        "<b>You lack the rights for this.</b> The server refused the action.",
      ],
    ];
    test.each(cases)("%s", (_name, details, de, en) => {
      const problem = actionProblem(new ApiRequestError("forbidden", 403, "x", details), "main");
      expect(problem.reload).toBe(false);
      expect(text("de", problem)).toBe(de);
      expect(text("en", problem)).toBe(en);
    });

    test("every reason of the contract has a text of its own", () => {
      const keys = REFUSAL_REASONS.map(
        (reason) =>
          actionProblem(new ApiRequestError("forbidden", 403, "x", { reason }), "main").key,
      );
      expect(new Set(keys).size).toBe(REFUSAL_REASONS.length);
      expect(keys).not.toContain("proposals.actions.problem.forbidden");
    });
  });

  test("an archive ref at another commit (conflict) names both commits for an admin and reloads nothing", () => {
    const ref = "refs/archive/proposal/7";
    const archived = "a".repeat(40);
    const head = "b".repeat(40);
    const problem = actionProblem(
      error("conflict", { reason: "archive-taken", ref, archived, head }),
      "main",
    );
    expect(problem).toEqual({
      key: "proposals.actions.problem.archiveTaken",
      params: { target: "main", ref, archived, head },
      reload: false,
    });
    for (const locale of ["de", "en"] as const) {
      const i18n = createI18n(locale);
      const shown = i18n.t(
        problem.key,
        problemValues(problem.params, (key) => i18n.t(key)),
      );
      for (const value of [ref, archived, head]) expect(shown).toContain(value);
    }
    // Other details: the generic text.
    expect(actionProblem(error("conflict"), "main").key).toBe("proposals.actions.problem.failed");
  });

  test("a gone head commit (proposal_head_missing) names the admin restore and reloads nothing", () => {
    // As the refresh, the conflicts and an anchored comment, not the generic text.
    expect(actionProblem(error("proposal_head_missing"), "main")).toEqual({
      key: "proposals.review.headMissingRestore",
      params: { target: "main" },
      reload: false,
    });
  });
});

test("validReason: 1-4000 characters after trimming", () => {
  expect(validReason("")).toBe(false);
  expect(validReason("   \n")).toBe(false);
  expect(validReason("Die Liste gibt es nicht mehr.")).toBe(true);
  expect(validReason(` ${"x".repeat(4000)} `)).toBe(true);
  expect(validReason("x".repeat(4001))).toBe(false);
});
