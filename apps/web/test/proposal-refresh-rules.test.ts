// The rules of a proposal refresh without React (web-proposal-conflicts): who refreshes how,
// what a refresh sends, the dialog's choices and resolutions, the marker and Unicode
// checks, how refusals read, the gate's verdict before sending, and the edits of
// non-conflicted files of the merge result. The page: proposal-refresh.test.tsx.
import type { ConflictFileType, ProposalConflict, RefreshPreview } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  carryOverWork,
  choiceHint,
  conflictChoices,
  conflictResolutions,
  conflictsLoadKey,
  defaultChoice,
  editsInDialog,
  headsMoved,
  initialStates,
  introducedErrorsOf,
  isCompileErrors,
  isEditedConflict,
  isEditedMergedFile,
  isValidUnicode,
  type MergedFileStates,
  mergedFileEdits,
  offerMergedFiles,
  refreshMode,
  refreshProblem,
  refreshRequest,
  refreshVerdict,
  shownMergedFiles,
  showsStaleNotice,
  startText,
} from "../src/features/proposals/proposal-refresh";
import { errorSource } from "../src/features/proposals/refresh-errors";
import { ApiRequestError } from "../src/lib/api";
import { HEAD } from "./proposal-fixtures";
import { conflictReview, proposalReview, TARGET_HEAD } from "./proposal-review-fixtures";
import { MEDIENBRUCH, REF_ERROR } from "./review-fixtures";

const AUTHOR = { id: "u-sabine", displayName: "Sabine Krüger" };
const OPEN = { status: "open" as const, createdBy: AUTHOR, origin: "form" as const };
/** Sabine started the interview herself (a self-started KeyUser) and submitted it. */
const INTERVIEW = { ...OPEN, origin: "interview" as const };
const STALE = proposalReview({ stale: true });
const CONFLICT = conflictReview();

function conflict(overrides: Partial<ProposalConflict> = {}): ProposalConflict {
  return {
    path: "catalog/interfaces.c4v",
    kind: "content",
    wholeFile: false,
    base: "a\n",
    proposal: "b\n",
    target: "c\n",
    files: { base: "text", proposal: "text", target: "text" },
    marked: "<<<<<<< proposal/10\nb\n=======\nc\n>>>>>>> main\n",
    ...overrides,
  };
}

describe("refreshMode", () => {
  const keyuserAuthor = { role: "keyuser", userId: "u-sabine", audience: "keyuser" } as const;
  const expert = { role: "expert", userId: "u-dirk", audience: "expert" } as const;

  test("a clean stale proposal: the author (keyuser or above) or an Expert refresh directly", () => {
    expect(refreshMode(OPEN, STALE, keyuserAuthor)).toBe("direct");
    expect(refreshMode(OPEN, STALE, expert)).toBe("direct");
    expect(refreshMode(OPEN, STALE, { ...expert, audience: "keyuser" })).toBe("direct");
    // Another Key-User, a viewer author, Management mode: none.
    expect(refreshMode(OPEN, STALE, { ...keyuserAuthor, userId: "u-kai" })).toBe("none");
    expect(refreshMode(OPEN, STALE, { ...keyuserAuthor, role: "viewer" })).toBe("none");
    expect(refreshMode(OPEN, STALE, { ...expert, audience: "management" })).toBe("none");
  });

  test("a conflict: only Experts and admins in Expert mode resolve it", () => {
    expect(refreshMode(OPEN, CONFLICT, expert)).toBe("resolve");
    expect(refreshMode(OPEN, CONFLICT, { ...expert, role: "admin" })).toBe("resolve");
    expect(refreshMode(OPEN, CONFLICT, { ...expert, audience: "keyuser" })).toBe("none");
    expect(refreshMode(OPEN, CONFLICT, { ...keyuserAuthor, audience: "expert" })).toBe("none");
  });

  test("nothing to refresh: up to date, closed, target gone, no shared history", () => {
    expect(refreshMode(OPEN, proposalReview(), expert)).toBe("none");
    expect(refreshMode({ ...OPEN, status: "merged" }, STALE, expert)).toBe("none");
    expect(refreshMode(OPEN, { ...STALE, targetHead: null }, expert)).toBe("none");
    expect(refreshMode(OPEN, { ...CONFLICT, mergeBase: null }, expert)).toBe("none");
  });

  test("an interview proposal: no author refresh, Experts and admins still do", () => {
    // ADR-0017: the server takes refreshes of an interview proposal from reviewers only.
    expect(refreshMode(INTERVIEW, STALE, keyuserAuthor)).toBe("none");
    expect(refreshMode(INTERVIEW, CONFLICT, { ...keyuserAuthor, audience: "expert" })).toBe("none");
    expect(refreshMode(INTERVIEW, STALE, expert)).toBe("direct");
    expect(refreshMode(INTERVIEW, STALE, { ...expert, role: "admin" })).toBe("direct");
    expect(refreshMode(INTERVIEW, CONFLICT, expert)).toBe("resolve");
    // An Expert who started the interview refreshes it as an Expert, not as its author.
    expect(refreshMode(INTERVIEW, STALE, { ...expert, userId: "u-sabine" })).toBe("direct");
  });

  test("the stale note is the Key-User author's direct refresh", () => {
    expect(showsStaleNotice("direct", "keyuser", true)).toBe(true);
    expect(showsStaleNotice("direct", "expert", true)).toBe(false);
    expect(showsStaleNotice("resolve", "keyuser", true)).toBe(false);
    expect(showsStaleNotice("none", "keyuser", true)).toBe(false);
    // An Expert in Key-User mode on someone else's proposal: "Ihr Vorschlag" is not theirs.
    expect(showsStaleNotice("direct", "keyuser", false)).toBe(false);
  });
});

test("refreshRequest names both heads, resolutions only when there are any", () => {
  const heads = { head: HEAD, targetHead: TARGET_HEAD };
  expect(refreshRequest(heads)).toEqual({ expectedHead: HEAD, expectedTargetHead: TARGET_HEAD });
  expect(refreshRequest(heads, [])).toEqual({
    expectedHead: HEAD,
    expectedTargetHead: TARGET_HEAD,
  });
  expect(refreshRequest(heads, [{ path: "a.c4v", take: "target" }])).toEqual({
    expectedHead: HEAD,
    expectedTargetHead: TARGET_HEAD,
    resolutions: [{ path: "a.c4v", take: "target" }],
  });
});

describe("the dialog's choices", () => {
  test("a text offers the edit as default; a `.bpmn` only a side and no default", () => {
    expect(conflictChoices(conflict())).toEqual(["proposal", "target", "edit"]);
    expect(defaultChoice(conflict())).toBe("edit");
    expect(conflictChoices(conflict({ wholeFile: true }))).toEqual(["proposal", "target"]);
    expect(defaultChoice(conflict({ wholeFile: true }))).toBeUndefined();
  });

  test("a side the server preselects is the default (a document when a scenario is updated)", () => {
    const document = conflict({ wholeFile: true, preselected: "proposal" });
    expect(defaultChoice(document)).toBe("proposal");
    expect(conflictResolutions([document], initialStates([document])).resolutions).toEqual([
      { path: document.path, take: "proposal" },
    ]);
  });

  test("a binary file, a symlink or a file too large to show only takes a side, with no default", () => {
    const sides = (proposal: ConflictFileType, target: ConflictFileType) =>
      conflict({
        proposal: null,
        target: null,
        marked: null,
        files: { base: "text", proposal, target },
      });
    for (const noText of [
      sides("binary", "binary"),
      sides("symlink", "text"),
      sides("text", "binary"),
      sides("none", "symlink"),
      sides("large", "text"),
      sides("none", "large"),
    ]) {
      expect(conflictChoices(noText)).toEqual(["proposal", "target"]);
      expect(defaultChoice(noText)).toBeUndefined();
      expect(choiceHint(noText, undefined)).toBe("noText");
    }
    // A side without the file still leaves the other side's text to edit; so does a binary base.
    expect(conflictChoices(sides("text", "none"))).toEqual(["proposal", "target", "edit"]);
    const binaryBase = conflict({ files: { base: "binary", proposal: "text", target: "text" } });
    expect(defaultChoice(binaryBase)).toBe("edit");
    // The dialog never sends a text for such a path: it starts unresolved, an edit is no choice.
    const image = { ...sides("binary", "binary"), path: "docs/logo.png" };
    expect(conflictResolutions([image], initialStates([image]))).toEqual({
      resolutions: [],
      unresolved: [image.path],
      markers: [],
      notUnicode: [],
    });
    const edited = { [image.path]: { choice: "edit" as const, text: "" } };
    expect(conflictResolutions([image], edited)).toMatchObject({
      resolutions: [],
      unresolved: [image.path],
    });
    const taken = { [image.path]: { choice: "target" as const, text: "" } };
    expect(conflictResolutions([image], taken).resolutions).toEqual([
      { path: image.path, take: "target" },
    ]);
  });

  test("the hint of a taken side: its version, a deletion, or a binary, symlinked or large file it keeps", () => {
    expect(choiceHint(conflict(), undefined)).toBe("bpmn");
    expect(choiceHint(conflict(), "edit")).toBe("edit");
    expect(choiceHint(conflict(), "proposal")).toBe("proposal");
    expect(choiceHint(conflict(), "target")).toBe("target");
    const files = (proposal: ConflictFileType, target: ConflictFileType) =>
      conflict({ proposal: null, target: null, files: { base: "none", proposal, target } });
    // A side without the file deletes it; one whose file is no text keeps it.
    expect(choiceHint(files("none", "binary"), "proposal")).toBe("proposalDeletes");
    expect(choiceHint(files("none", "binary"), "target")).toBe("targetBinary");
    expect(choiceHint(files("binary", "none"), "proposal")).toBe("proposalBinary");
    expect(choiceHint(files("binary", "none"), "target")).toBe("targetDeletes");
    expect(choiceHint(files("symlink", "symlink"), "proposal")).toBe("proposalSymlink");
    expect(choiceHint(files("symlink", "symlink"), "target")).toBe("targetSymlink");
    // A file too large to show is kept as that side has it.
    expect(choiceHint(files("large", "large"), "proposal")).toBe("proposalLarge");
    expect(choiceHint(files("large", "none"), "target")).toBe("targetDeletes");
    expect(choiceHint(files("text", "large"), "target")).toBe("targetLarge");
  });

  test("a document's hint says that its text is not merged, before and after the choice", () => {
    const path = "departments/einkauf/anleitungen/bestellen.md";
    const document = conflict({ path, wholeFile: true, marked: null });
    expect(conflictChoices(document)).toEqual(["proposal", "target"]);
    expect(defaultChoice(document)).toBeUndefined();
    expect(choiceHint(document, undefined)).toBe("document");
    expect(choiceHint(document, "proposal")).toBe("documentProposal");
    expect(choiceHint(document, "target")).toBe("documentTarget");
    // A side without the text still deletes it; one that cannot be read has no text to choose by.
    const gone = {
      ...document,
      files: { base: "text", proposal: "text", target: "none" },
    } as const;
    expect(choiceHint(gone, undefined)).toBe("document");
    expect(choiceHint(gone, "target")).toBe("targetDeletes");
    const large = {
      ...document,
      files: { base: "text", proposal: "text", target: "large" },
    } as const;
    expect(choiceHint(large, undefined)).toBe("noText");
    expect(choiceHint(large, "target")).toBe("targetLarge");
    // A Markdown file outside the layout is no document: git merges it.
    expect(choiceHint(conflict({ path: "README.md" }), "proposal")).toBe("proposal");
  });

  test("the edit starts from git's merge, else the proposal's, else the target's text", () => {
    expect(startText(conflict())).toContain("<<<<<<<");
    expect(startText(conflict({ marked: null }))).toBe("b\n");
    expect(startText(conflict({ marked: null, proposal: null }))).toBe("c\n");
    expect(startText(conflict({ marked: null, proposal: null, target: null }))).toBe("");
  });

  test("resolutions: one per conflict; unresolved and marked texts block sending", () => {
    const text = conflict();
    const diagram = conflict({ path: "departments/vertrieb/o2c.bpmn", wholeFile: true });
    const states = initialStates([text, diagram]);
    expect(conflictResolutions([text, diagram], states)).toEqual({
      resolutions: [],
      unresolved: ["departments/vertrieb/o2c.bpmn"],
      markers: ["catalog/interfaces.c4v"],
      notUnicode: [],
    });
    const chosen = {
      [text.path]: { choice: "edit" as const, text: "b\r\nc\r\n" },
      [diagram.path]: { choice: "target" as const, text: "" },
    };
    expect(conflictResolutions([text, diagram], chosen)).toEqual({
      resolutions: [
        { path: text.path, content: "b\nc\n" },
        { path: diagram.path, take: "target" },
      ],
      unresolved: [],
      markers: [],
      notUnicode: [],
    });
    // An edit is not a choice of a `.bpmn`.
    const edited = { ...chosen, [diagram.path]: { choice: "edit" as const, text: "x" } };
    expect(conflictResolutions([text, diagram], edited).unresolved).toEqual([diagram.path]);
  });

  test("an edited text with a lone surrogate blocks sending; an emoji is sent", () => {
    expect(isValidUnicode("a\ud800b")).toBe(false);
    expect(isValidUnicode("a\udc00")).toBe(false);
    expect(isValidUnicode("Vertrieb \u{1f680}")).toBe(true);
    const text = conflict();
    const broken = { [text.path]: { choice: "edit" as const, text: "b\ud800\n" } };
    expect(conflictResolutions([text], broken)).toEqual({
      resolutions: [],
      unresolved: [],
      markers: [],
      notUnicode: [text.path],
    });
    const emoji = { [text.path]: { choice: "edit" as const, text: "b \u{1f680}\r\n" } };
    expect(conflictResolutions([text], emoji)).toEqual({
      resolutions: [{ path: text.path, content: "b \u{1f680}\n" }],
      unresolved: [],
      markers: [],
      notUnicode: [],
    });
  });
});

describe("refreshProblem", () => {
  const error = (status: number, code: string, details?: unknown) =>
    new ApiRequestError(code as never, status, code, details);

  test("409s, a gone proposal or target and nothing to bring in reload the page", () => {
    const cases = [
      [error(409, "proposal_changed"), "proposals.actions.problem.proposalChanged"],
      [error(409, "ref_changed"), "proposals.actions.problem.targetChanged"],
      [error(409, "merge_conflict", { conflicts: [] }), "proposals.refresh.problem.conflict"],
      [
        error(409, "merge_conflict", { conflicts: [], reason: "unrelated-histories" }),
        "proposals.refresh.problem.unrelatedHistories",
      ],
      [error(409, "proposal_not_open"), "proposals.actions.problem.notOpen"],
      [error(404, "proposal_not_found"), "proposals.actions.problem.notFound"],
      [error(404, "ref_not_found"), "proposals.actions.problem.targetGone"],
      [
        error(422, "invalid_changes", { reason: "up-to-date" }),
        "proposals.refresh.problem.upToDate",
      ],
    ] as const;
    for (const [refusal, key] of cases) {
      expect(refreshProblem(refusal, "main")).toEqual({
        key,
        params: { target: "main" },
        reload: true,
      });
    }
  });

  test("resolutions, new errors and the rest stay where they happened", () => {
    expect(
      refreshProblem(
        error(422, "invalid_resolution", { reason: "conflict-markers", path: "a.c4v" }),
        "main",
      ),
    ).toEqual({
      key: "proposals.refresh.problem.markers",
      params: { target: "main", path: "a.c4v" },
      reload: false,
    });
    expect(
      refreshProblem(
        error(422, "invalid_resolution", { reason: "whole-file", path: "a.bpmn" }),
        "main",
      ).key,
    ).toBe("proposals.refresh.problem.wholeFile");
    expect(
      refreshProblem(
        error(422, "invalid_resolution", { reason: "whole-file", path: "catalog/erp.md" }),
        "main",
      ).key,
    ).toBe("proposals.refresh.problem.wholeDocument");
    expect(
      refreshProblem(
        error(422, "invalid_resolution", { reason: "not-unicode", path: "a.c4v" }),
        "main",
      ),
    ).toEqual({
      key: "proposals.refresh.problem.notUnicode",
      params: { target: "main", path: "a.c4v" },
      reload: false,
    });
    expect(
      refreshProblem(
        error(422, "invalid_resolution", { reason: "not-text", path: "docs/logo.png" }),
        "main",
      ),
    ).toEqual({
      key: "proposals.refresh.problem.notText",
      params: { target: "main", path: "docs/logo.png" },
      reload: false,
    });
    // An edit of a path the merge result holds no text file at.
    expect(
      refreshProblem(
        error(422, "invalid_resolution", { reason: "not-in-merge", path: "README.md" }),
        "main",
      ),
    ).toEqual({
      key: "proposals.refresh.problem.notInMerge",
      params: { target: "main", path: "README.md" },
      reload: false,
    });
    const stale = refreshProblem(
      error(422, "invalid_resolution", { reason: "unresolved", path: "a.c4v" }),
      "main",
    );
    expect(stale.key).toBe("proposals.refresh.problem.resolutionsStale");
    const compile = refreshProblem(
      error(422, "compile_errors", { introduced: [REF_ERROR] }),
      "main",
    );
    // The refusal carries the errors the server names, so the note lists them.
    expect(compile).toEqual({
      key: "proposals.refresh.problem.compileErrors",
      params: { target: "main", count: 1 },
      reload: false,
      errors: [REF_ERROR],
    });
    expect(isCompileErrors(compile)).toBe(true);
    // Only errors refuse: a warning in the list is neither counted nor listed.
    const mixed = refreshProblem(
      error(422, "compile_errors", { introduced: [MEDIENBRUCH, REF_ERROR] }),
      "main",
    );
    expect(mixed.params.count).toBe(1);
    expect(mixed.errors).toEqual([REF_ERROR]);
    expect(introducedErrorsOf({ introduced: [MEDIENBRUCH, REF_ERROR] })).toEqual([REF_ERROR]);
    // A body that does not parse counts none and lists none.
    const unknown = refreshProblem(error(422, "compile_errors", { introduced: "?" }), "main");
    expect(unknown.params.count).toBe(0);
    expect(unknown.errors).toEqual([]);
    expect(introducedErrorsOf(undefined)).toEqual([]);
    expect(isCompileErrors(stale)).toBe(false);
    // "file:line · code" for Experts; the code alone for a workspace-level finding.
    expect(errorSource(REF_ERROR)).toBe("departments/vertrieb/vertrieb.c4v:11 · C4V-REF-001");
    const { source: _source, ...workspaceLevel } = REF_ERROR;
    expect(errorSource(workspaceLevel)).toBe("C4V-REF-001");
    expect(refreshProblem(error(403, "forbidden"), "main").key).toBe(
      "proposals.actions.problem.forbidden",
    );
    // The header actions' text per refusal reason, the missing token scope in the params.
    expect(refreshProblem(error(403, "forbidden", { reason: "role" }), "main").key).toBe(
      "proposals.actions.problem.forbiddenRole",
    );
    expect(
      refreshProblem(error(403, "forbidden", { reason: "token-scope", scope: "propose" }), "main"),
    ).toEqual({
      key: "proposals.actions.problem.forbiddenTokenScope",
      params: { target: "main", scope: "propose" },
      reload: false,
    });
    expect(refreshProblem(error(0, "network_error"), "main").key).toBe(
      "proposals.actions.problem.network",
    );
    expect(refreshProblem(new Error("boom"), "main").key).toBe("proposals.actions.problem.failed");
  });

  test("resolutions past the server's limits: which limit, no reload, never 'try again'", () => {
    const limits = { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 };
    expect(
      refreshProblem(error(413, "payload_too_large", { limit: "maxBytes", ...limits }), "main"),
    ).toEqual({
      key: "proposals.refresh.problem.tooLargeBytes",
      params: { target: "main", max: 20 },
      reload: false,
    });
    expect(
      refreshProblem(error(413, "payload_too_large", { limit: "maxFiles", ...limits }), "main"),
    ).toEqual({
      key: "proposals.refresh.problem.tooManyFiles",
      params: { target: "main", max: 2000 },
      reload: false,
    });
    const unknown = refreshProblem(error(413, "payload_too_large"), "main");
    expect(unknown).toEqual({
      key: "proposals.refresh.problem.tooLarge",
      params: { target: "main" },
      reload: false,
    });
    // The preview refused the same way reads as refused, not as "checked on Aktualisieren".
    const settled = { ready: true, settled: true, preview: undefined };
    expect(refreshVerdict({ ...settled, error: error(413, "payload_too_large") }, "main")).toEqual({
      kind: "refused",
      problem: unknown,
    });
  });

  test("a head commit gone after a partial restore stays where it happened, with its own text", () => {
    const gone = refreshProblem(error(404, "proposal_head_missing"), "main");
    expect(gone).toEqual({
      key: "proposals.review.headMissingRestore",
      params: { target: "main" },
      reload: false,
    });
  });

  test("a failed conflicts request: the head commit gone has its text, the rest a retry", () => {
    expect(conflictsLoadKey(error(404, "proposal_head_missing"))).toBe(
      "proposals.review.headMissingRestore",
    );
    expect(conflictsLoadKey(error(0, "network_error"))).toBe("proposals.refresh.dialog.loadError");
    expect(conflictsLoadKey(error(500, "internal"))).toBe("proposals.refresh.dialog.loadError");
    expect(conflictsLoadKey(new Error("boom"))).toBe("proposals.refresh.dialog.loadError");
  });
});

describe("refreshVerdict", () => {
  const preview = (errors: RefreshPreview["introducedErrors"]): RefreshPreview => ({
    number: 10,
    head: HEAD,
    targetHead: TARGET_HEAD,
    introduced: errors,
    resolved: [],
    introducedErrors: errors,
    names: {},
    parents: {},
    steps: {},
    canRefresh: errors.length === 0,
  });
  const settled = { ready: true, settled: true, preview: undefined, error: null };

  test("waits for every choice, then checks until the choices settle and the answer is there", () => {
    expect(refreshVerdict({ ...settled, ready: false, preview: preview([]) }, "main")).toEqual({
      kind: "waiting",
    });
    expect(refreshVerdict({ ...settled, settled: false, preview: preview([]) }, "main")).toEqual({
      kind: "checking",
    });
    expect(refreshVerdict(settled, "main")).toEqual({ kind: "checking" });
  });

  test("the preview's verdict: no new errors, or the errors that would refuse the refresh", () => {
    expect(refreshVerdict({ ...settled, preview: preview([]) }, "main").kind).toBe("ok");
    expect(refreshVerdict({ ...settled, preview: preview([REF_ERROR]) }, "main")).toMatchObject({
      kind: "errors",
      errors: [REF_ERROR],
    });
  });

  test("a refusal reads as the refresh's; a failure leaves the check to the refresh", () => {
    const moved = new ApiRequestError("ref_changed", 409, "moved");
    expect(refreshVerdict({ ...settled, error: moved }, "main")).toEqual({
      kind: "refused",
      problem: refreshProblem(moved, "main"),
    });
    expect(refreshProblem(moved, "main").reload).toBe(true);
    for (const error of [
      new ApiRequestError("network_error", 0, "offline"),
      new ApiRequestError("internal_error", 500, "boom"),
    ]) {
      expect(refreshVerdict({ ...settled, error }, "main")).toEqual({ kind: "unavailable" });
    }
  });
});

describe("edits of the merge result", () => {
  const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
  const SYSTEMS = "catalog/systems.c4v";
  const offered = [
    { path: VERTRIEB, merged: "department vertrieb {}\n", target: null },
    { path: SYSTEMS, merged: "system erp\n", target: "system erp\nsystem crm\n" },
  ];

  test("a preview's files join at the merged result; a known file keeps its first texts", () => {
    const first = offerMergedFiles({}, offered);
    expect(first[VERTRIEB]).toEqual({
      choice: "merged",
      merged: "department vertrieb {}\n",
      target: null,
      text: "department vertrieb {}\n",
    });
    const editing: MergedFileStates = {
      ...first,
      [VERTRIEB]: { ...(first[VERTRIEB] as NonNullable<MergedFileStates[string]>), choice: "edit" },
    };
    // A later preview's merged text holds the edit: the state keeps the first one.
    const later = offerMergedFiles(editing, [{ path: VERTRIEB, merged: "edited\n", target: null }]);
    expect(later).toBe(editing);
    // A preview naming the target's text fills the comparison's other side, the texts stay.
    const named = offerMergedFiles(editing, [
      { path: VERTRIEB, merged: "edited\n", target: "department vertrieb { uses erp }\n" },
    ]);
    expect(named[VERTRIEB]).toEqual({
      ...editing[VERTRIEB],
      target: "department vertrieb { uses erp }\n",
    });
  });

  test("shown: the offered files and the ones being edited, sorted; sent: the edits, LF", () => {
    const states = offerMergedFiles({}, offered);
    expect(shownMergedFiles(states, [VERTRIEB, SYSTEMS])).toEqual([SYSTEMS, VERTRIEB]);
    expect(shownMergedFiles(states, [])).toEqual([]);
    const edited: MergedFileStates = {
      ...states,
      [VERTRIEB]: {
        ...(states[VERTRIEB] as NonNullable<MergedFileStates[string]>),
        choice: "edit",
        text: "department vertrieb {\r\n}\r\n",
      },
    };
    expect(shownMergedFiles(edited, [])).toEqual([VERTRIEB]);
    expect(mergedFileEdits(edited)).toEqual({
      resolutions: [{ path: VERTRIEB, content: "department vertrieb {\n}\n" }],
      markers: [],
      notUnicode: [],
    });
    const marked: MergedFileStates = {
      ...edited,
      [SYSTEMS]: {
        ...(edited[SYSTEMS] as NonNullable<MergedFileStates[string]>),
        choice: "edit",
        text: "<<<<<<< ours\n",
      },
    };
    expect(mergedFileEdits(marked)).toMatchObject({ markers: [SYSTEMS], notUnicode: [] });
  });

  test("the dialog for new errors: Experts and admins in Expert mode", () => {
    const compile = { key: "proposals.refresh.problem.compileErrors" } as const;
    const scenario = { key: "scenarios.refresh.problem.compileErrors" } as const;
    expect(editsInDialog(compile, { role: "expert", audience: "expert" })).toBe(true);
    expect(editsInDialog(scenario, { role: "admin", audience: "expert" })).toBe(true);
    expect(editsInDialog(compile, { role: "expert", audience: "keyuser" })).toBe(false);
    expect(editsInDialog(compile, { role: "keyuser", audience: "expert" })).toBe(false);
    expect(
      editsInDialog(
        { key: "proposals.refresh.problem.upToDate" },
        {
          role: "expert",
          audience: "expert",
        },
      ),
    ).toBe(false);
  });
});

describe("new heads under the conflict dialog's work", () => {
  test("a moved head: the branch, the target or a scenario's", () => {
    const error = (status: number, code: string) =>
      new ApiRequestError(code as never, status, code);
    expect(headsMoved(refreshProblem(error(409, "proposal_changed"), "main"))).toBe(true);
    expect(headsMoved(refreshProblem(error(409, "ref_changed"), "main"))).toBe(true);
    expect(headsMoved({ key: "scenarios.refresh.problem.moved" })).toBe(true);
    expect(headsMoved(refreshProblem(error(409, "proposal_not_open"), "main"))).toBe(false);
  });

  test("only what the user changed carries over: a changed choice and text, an edit of a path no longer in conflict", () => {
    const text = conflict();
    const other = conflict({ path: "catalog/systems.c4v", target: "system erp\n" });
    const untouched = conflict({ path: "catalog/data.c4v", marked: null, proposal: "old\n" });
    const taken = conflict({ path: "catalog/roles.c4v" });
    const diagram = conflict({
      path: "departments/vertrieb/o2c.bpmn",
      wholeFile: true,
      marked: null,
    });
    const old = [text, other, untouched, taken, diagram];
    const before = initialStates(old);
    const work = {
      initial: before,
      states: {
        ...before,
        [text.path]: { choice: "edit" as const, text: "mine\n" },
        [other.path]: { choice: "edit" as const, text: "gone\n" },
        // Only the side changed: the text stays the old heads' start.
        [taken.path]: { choice: "proposal" as const, text: before[taken.path]?.text ?? "" },
        // A choice the new conflict does not offer (a diagram only takes a side).
        [diagram.path]: { choice: "edit" as const, text: "x" },
      },
      mergedFiles: {},
      targets: Object.fromEntries(old.map((each) => [each.path, each.target])),
    };
    // On the new heads `untouched` and `other` merge cleanly; the rest still conflicts, with
    // new texts.
    const fresh = [
      conflict({ marked: "new\n" }),
      conflict({ path: taken.path, marked: "new taken\n" }),
      diagram,
    ];
    const initial = initialStates(fresh);
    const carried = carryOverWork(work, fresh, initial);
    expect(carried.states).toEqual({
      // The edit keeps the text it started from on the old heads.
      [text.path]: { choice: "edit", text: "mine\n", start: before[text.path]?.text },
      [taken.path]: { choice: "proposal", text: "new taken\n" },
      [diagram.path]: initial[diagram.path],
    });
    // The untouched file's old start text is never sent: only the edited one carries over, with
    // its start and the old conflict's target text as the comparison's other side.
    expect(carried.mergedFiles).toEqual({
      [other.path]: {
        choice: "edit",
        merged: before[other.path]?.text,
        target: "system erp\n",
        text: "gone\n",
      },
    });
    expect(carried.initial).toBe(initial);
    expect(carried.targets).toEqual({
      [text.path]: "c\n",
      [taken.path]: "c\n",
      [diagram.path]: "c\n",
    });
  });

  test("a text put back to its start is no edit: an undo never carries over an old text", () => {
    const systems = conflict({ path: "catalog/systems.c4v" });
    const text = conflict();
    const before = initialStates([systems, text]);
    const restored = { choice: "edit" as const, text: before[systems.path]?.text ?? "" };
    expect(isEditedConflict(restored, before[systems.path])).toBe(false);
    const work = {
      initial: before,
      // Systems edited and put back (undo); the interfaces really edited.
      states: {
        ...before,
        [systems.path]: restored,
        [text.path]: { choice: "edit" as const, text: "mine\n" },
      },
      mergedFiles: {
        "catalog/kept.c4v": { choice: "edit" as const, merged: "m\n", target: "t\n", text: "m\n" },
      },
      targets: {},
    };
    // On the new heads a colleague's commit merged systems cleanly.
    const fresh = [conflict()];
    const carried = carryOverWork(work, fresh, initialStates(fresh));
    expect(carried.mergedFiles).toEqual({});
    expect(Object.keys(carried.states)).toEqual([text.path]);
    // A carried edit put back to its first start is no edit either, on any later heads.
    const later = carried.states[text.path];
    expect(later !== undefined && isEditedConflict(later, initialStates(fresh)[text.path])).toBe(
      true,
    );
    expect(
      isEditedConflict(
        { choice: "edit", text: before[text.path]?.text ?? "", start: before[text.path]?.text },
        initialStates(fresh)[text.path],
      ),
    ).toBe(false);
    expect(isEditedMergedFile({ choice: "edit", merged: "m\n", target: null, text: "m\n" })).toBe(
      false,
    );
  });

  test("an edited merged file: stays an edit, or becomes the edit of its new conflict, never both", () => {
    const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
    const EINKAUF = "departments/einkauf/einkauf.c4v";
    const KEPT = "catalog/kept.c4v";
    const edited = { choice: "edit" as const, merged: "m\n", target: "t\n", text: "fixed\n" };
    const work = {
      initial: {},
      states: {},
      mergedFiles: {
        [VERTRIEB]: edited,
        [EINKAUF]: { ...edited, text: "einkauf\n" },
        // Offered, never edited: nothing to carry.
        [KEPT]: { ...edited, choice: "merged" as const, text: "m\n" },
        "catalog/opened.c4v": { ...edited, text: "m\n" },
      },
      targets: {},
    };
    const fresh = [conflict({ path: VERTRIEB })];
    const carried = carryOverWork(work, fresh, initialStates(fresh));
    expect(carried.states).toEqual({
      [VERTRIEB]: { choice: "edit", text: "fixed\n", start: "m\n" },
    });
    expect(carried.mergedFiles).toEqual({ [EINKAUF]: { ...edited, text: "einkauf\n" } });
    // A new conflict without an edit (a diagram) starts at its own choice.
    const diagram = [conflict({ path: VERTRIEB, wholeFile: true, marked: null })];
    const sides = carryOverWork(work, diagram, initialStates(diagram));
    expect(sides.states).toEqual(initialStates(diagram));
    expect(Object.keys(sides.mergedFiles)).toEqual([EINKAUF]);
  });

  test("an emptied file is an edit: it carries over and stays work across a second carry-over", () => {
    const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
    const text = conflict();
    const first = initialStates([text]);
    // The interfaces emptied on purpose; on the new heads they no longer conflict.
    const emptied = carryOverWork(
      {
        initial: first,
        states: { [text.path]: { choice: "edit", text: "" } },
        mergedFiles: {},
        targets: { [text.path]: "c\n" },
      },
      [],
      {},
    );
    const carried = emptied.mergedFiles[text.path];
    expect(carried).toEqual({
      choice: "edit",
      merged: first[text.path]?.text,
      target: "c\n",
      text: "",
    });
    expect(carried !== undefined && isEditedMergedFile(carried)).toBe(true);
    // A second change of heads keeps it again.
    const again = carryOverWork(emptied, [], {});
    expect(again.mergedFiles[text.path]).toEqual(carried);
    // An empty text whose start was empty too is no edit: nothing changed.
    const blank = conflict({ path: VERTRIEB, marked: null, proposal: "", target: "x\n" });
    const start = initialStates([blank]);
    expect(start[VERTRIEB]?.text).toBe("");
    expect(isEditedConflict({ choice: "edit", text: "" }, start[VERTRIEB])).toBe(false);
    expect(isEditedConflict({ choice: "edit", text: "x" }, start[VERTRIEB])).toBe(true);
  });
});
