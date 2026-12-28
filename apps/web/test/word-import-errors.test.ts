// The refusals of the Word import that `word-import-rules.test.ts` does not name: each code of the server becomes the
// text that says what to do, and an answer that is lost is told from one that refuses. A wrong row would show the
// general "Das hat nicht geklappt" and nobody would notice.
import {
  INVALID_WORD_FILE_REASONS,
  type InvalidChangesDetails,
  type InvalidWordFileDetails,
  type PayloadTooLargeDetails,
  type WordImportFullDetails,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  isAnswerLost,
  isImportGone,
  isSessionEnded,
  readProblem,
  saveProblem,
} from "../src/features/word-import/errors";
import { ApiRequestError } from "../src/lib/api";

type Code = ConstructorParameters<typeof ApiRequestError>[0];
const MIB = 1024 * 1024;
const error = (code: Code, details?: unknown, status = 400) =>
  new ApiRequestError(code, status, "x", details);

describe("a file that is not read", () => {
  test.each(INVALID_WORD_FILE_REASONS)("%s has a text of its own", (reason) => {
    const details: InvalidWordFileDetails = { reason };
    expect(readProblem(error("invalid_word_file", details))).toEqual({
      key: `wordImport.errors.${reason}`,
    });
  });

  // A limit of files is a number of files, one of bytes is said in MB.
  test.each([
    [{ limit: "files", max: 200 }, 200],
    [{ limit: "total", max: 2048 * MIB }, 2048],
  ] satisfies [WordImportFullDetails, number][])("an import that is full: %o", (details, max) => {
    expect(readProblem(error("word_import_full", details))).toEqual({
      key: `wordImport.errors.full_${details.limit}`,
      max,
    });
  });

  const tooLarge: PayloadTooLargeDetails = { limit: "maxBytes", maxBytes: 50 * MIB, maxFiles: 1 };
  test.each<[string, Code, unknown, object]>([
    [
      "larger than an upload",
      "payload_too_large",
      tooLarge,
      { key: "wordImport.errors.tooLarge", max: 50 },
    ],
    [
      "too large, without a limit",
      "payload_too_large",
      undefined,
      { key: "wordImport.errors.unpacked_too_large" },
    ],
    [
      "the reader is busy",
      "service_unavailable",
      undefined,
      { key: "wordImport.errors.unavailable" },
    ],
    [
      "the import is gone",
      "word_import_not_found",
      undefined,
      { key: "wordImport.errors.word_import_not_found" },
    ],
    [
      "full, of what nobody knows",
      "word_import_full",
      { limit: "pages", max: 3 },
      { key: "wordImport.save.failed" },
    ],
    [
      "a reason of a newer server",
      "invalid_word_file",
      { reason: "new" },
      { key: "wordImport.errors.damaged" },
    ],
    // What reading shares with saving.
    ["being saved", "conflict", undefined, { key: "wordImport.errors.conflict" }],
    ["nobody signed in", "unauthenticated", undefined, { key: "wordImport.save.sessionEnded" }],
  ])("%s", (_name, code, details, problem) => {
    expect(readProblem(error(code, details))).toEqual(problem);
  });
});

describe("a proposal that is not made", () => {
  const moved: InvalidChangesDetails = { reason: "base-not-on-target" };
  const path: InvalidChangesDetails = { reason: "unsafe-path", path: "a" };
  test.each<[Code, unknown, string]>([
    ["element_not_found", undefined, "save.gone"],
    ["ref_not_found", undefined, "save.refGone"],
    ["invalid_changes", moved, "save.refChanged"],
    ["invalid_changes", path, "save.failed"],
    ["conflict", undefined, "errors.conflict"],
    ["word_import_not_found", undefined, "errors.word_import_not_found"],
    ["unauthenticated", undefined, "save.sessionEnded"],
    // Without the proposal it names, a conflict has no text of its own.
    ["merge_conflict", undefined, "save.failed"],
    ["invalid_response", undefined, "save.failed"],
  ])("%s %o", (code, details, key) => {
    expect(saveProblem(error(code, details))).toEqual({ key: `wordImport.${key}` });
    // As one of the refusals inside an answer: no error of a request, only its code.
    expect(saveProblem({ code, details })).toEqual({ key: `wordImport.${key}` });
  });

  test.each([undefined, null, "x", new Error("x")])("%o is no answer of the server", (thrown) => {
    expect(saveProblem(thrown)).toEqual({ key: "wordImport.save.failed" });
  });
});

test.each<[Code, number, boolean]>([
  ["network_error", 0, true],
  ["internal_error", 500, true],
  // A proxy between: no body of ours.
  ["invalid_response", 502, true],
  ["service_unavailable", 503, true],
  // It answered 200, and nobody can read what.
  ["invalid_response", 200, true],
  ["bad_request", 499, false],
  ["conflict", 409, false],
  ["word_import_not_found", 404, false],
])("whether the answer is lost: %s with %i is %s", (code, status, lost) => {
  expect(isAnswerLost(error(code, undefined, status))).toBe(lost);
});

test("what is no error of a request is neither lost, gone nor an ended session", () => {
  const code = "word_import_not_found";
  expect([isImportGone(error(code)), isSessionEnded(error("unauthenticated"))]).toEqual([
    true,
    true,
  ]);
  expect([isImportGone(error("unauthenticated")), isSessionEnded(error(code))]).toEqual([
    false,
    false,
  ]);
  for (const thrown of [new TypeError("x"), { code, status: 500 }, undefined])
    expect([isAnswerLost(thrown), isImportGone(thrown), isSessionEnded(thrown)]).toEqual([
      false,
      false,
      false,
    ]);
});
