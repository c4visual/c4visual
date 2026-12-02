import { MAX_CONFLICT_TEXT_BYTES } from "@c4visual/api-contract";
import type { MergeResolution, MergeStage, MergeTreeResult } from "@c4visual/workspace";
import { WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { ApiProblem } from "../src/errors.ts";
import {
  checkEditedSides,
  conflictBlobs,
  conflictTexts,
  editedBlobs,
  fileType,
  largeBlobs,
  markedPaths,
  resolvedFiles,
  takenBlobs,
} from "../src/proposals/refresh.ts";

// The texts of a refresh's conflicts read by blob id, without git: each side's stage, so a
// rename, a file/directory conflict and a file outside the workspace layout have their texts;
// and the files taking a side compiles, the taken stage's text at the conflicted path.

const oid = (digit: string): string => digit.repeat(40);
const file = (digit: string): MergeStage => ({ mode: "100644", oid: oid(digit) });

const RENAMED = "departments/vertrieb/vertrieb-inland.c4v";
const MOVED_ASIDE = `catalog~${oid("f")}`;

/** A rename (sides at other paths), a file moved aside by a directory, a README, a `.bpmn`, a symlink. */
const MERGE: MergeTreeResult = {
  status: "conflicted",
  ours: oid("a"),
  theirs: oid("b"),
  mergeBase: oid("c"),
  tree: oid("d"),
  conflicts: [
    { path: "README.md", kind: "add-add", stages: { ours: file("1"), theirs: file("2") } },
    { path: MOVED_ASIDE, kind: "file-directory", stages: { ours: file("3") } },
    {
      path: RENAMED,
      kind: "rename",
      stages: { base: file("4"), ours: file("5"), theirs: file("6") },
    },
    {
      path: "departments/vertrieb/o2c.bpmn",
      kind: "content",
      stages: { base: file("7"), ours: file("8"), theirs: file("9") },
    },
    {
      path: "link.c4v",
      kind: "other",
      stages: { ours: { mode: "120000", oid: oid("e") }, theirs: file("0") },
    },
  ],
};

const BLOBS = new Map<string, string | null>([
  [oid("1"), "Vorschlag\n"],
  [oid("2"), "Ziel\n"],
  [oid("3"), "Katalog als Datei\n"],
  [oid("4"), "Basis\n"],
  [oid("5"), "Vorschlag umbenannt\n"],
  [oid("6"), "Ziel umbenannt\n"],
  [oid("7"), "<bpmn/>\n"],
  [oid("8"), "<bpmn ours/>\n"],
  [oid("9"), "<bpmn theirs/>\n"],
  [oid("e"), "elsewhere.c4v"],
  [oid("0"), "system x\n"],
]);

describe("conflict texts by blob id", () => {
  test("every side's stage: a README, a file moved aside and a rename; no markers for a .bpmn", () => {
    expect(markedPaths(MERGE)).toEqual(["README.md", MOVED_ASIDE, RENAMED, "link.c4v"]);
    // The merged tree's files: git's merge at each path (here a side's blob, for brevity).
    const merged = new Map([
      ["README.md", file("1")],
      [RENAMED, file("6")],
      ["link.c4v", { mode: "120000", oid: oid("e") }],
    ]);
    // Symlinks are no texts; the merged tree's files are read with the stages.
    expect(conflictBlobs(MERGE, merged)).toEqual(
      ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "1", "6"].map(oid),
    );
    expect(conflictTexts(MERGE, { merged, blobs: BLOBS })).toEqual([
      {
        path: "README.md",
        kind: "add-add",
        wholeFile: false,
        base: null,
        proposal: "Vorschlag\n",
        target: "Ziel\n",
        files: { base: "none", proposal: "text", target: "text" },
        marked: "Vorschlag\n",
      },
      {
        path: MOVED_ASIDE,
        kind: "file-directory",
        wholeFile: false,
        base: null,
        proposal: "Katalog als Datei\n",
        target: null,
        files: { base: "none", proposal: "text", target: "none" },
        marked: null,
      },
      {
        path: RENAMED,
        kind: "rename",
        wholeFile: false,
        base: "Basis\n",
        proposal: "Vorschlag umbenannt\n",
        target: "Ziel umbenannt\n",
        files: { base: "text", proposal: "text", target: "text" },
        marked: "Ziel umbenannt\n",
      },
      {
        path: "departments/vertrieb/o2c.bpmn",
        kind: "content",
        wholeFile: true,
        base: "<bpmn/>\n",
        proposal: "<bpmn ours/>\n",
        target: "<bpmn theirs/>\n",
        files: { base: "text", proposal: "text", target: "text" },
        marked: null,
      },
      {
        path: "link.c4v",
        kind: "other",
        wholeFile: false,
        base: null,
        proposal: null,
        target: "system x\n",
        // A symlink has no text, but it is no deletion either.
        files: { base: "none", proposal: "symlink", target: "text" },
        marked: null,
      },
    ]);
    // A binary blob (readBlobs' `null`) has no text either; it is a binary file, not none.
    expect(
      conflictTexts(MERGE, { merged: new Map(), blobs: new Map([[oid("1"), null]]) })[0],
    ).toMatchObject({
      proposal: null,
      target: null,
      files: { base: "none", proposal: "binary", target: "binary" },
    });
  });

  test("a side's file type: none without a stage, a symlink by its mode, binary without text", () => {
    expect(fileType(undefined, null)).toBe("none");
    expect(fileType(file("1"), "text\n")).toBe("text");
    expect(fileType({ mode: "100755", oid: oid("1") }, "#!/bin/sh\n")).toBe("text");
    expect(fileType(file("1"), null)).toBe("binary");
    expect(fileType({ mode: "120000", oid: oid("1") }, null)).toBe("symlink");
    // A submodule's commit has no text either; a push never brings one (ADR-0024).
    expect(fileType({ mode: "160000", oid: oid("1") }, null)).toBe("binary");
  });

  test("a blob above the limit is not read: no text, a large file", () => {
    const sizes = new Map([
      [oid("4"), MAX_CONFLICT_TEXT_BYTES],
      [oid("5"), MAX_CONFLICT_TEXT_BYTES + 1],
      [oid("6"), 12],
    ]);
    // At the limit a text is read; above it not; an id without a size (no blob) is not large.
    expect(largeBlobs(["4", "5", "6", "7"].map(oid), sizes)).toEqual(new Set([oid("5")]));
    expect(largeBlobs(["4", "6"].map(oid), sizes, 10)).toEqual(new Set([oid("4"), oid("6")]));
    const large = new Set([oid("5"), oid("6"), oid("e")]);
    const blobs = new Map([...BLOBS].filter(([id]) => !large.has(id)));
    // git's marked merge (here the base's blob, for brevity) is small enough: only the sides are large.
    const merged = new Map([[RENAMED, file("4")]]);
    const [, , renamed, , link] = conflictTexts(MERGE, { merged, blobs, large });
    expect(renamed).toMatchObject({
      base: "Basis\n",
      proposal: null,
      target: null,
      files: { base: "text", proposal: "large", target: "large" },
      marked: "Basis\n",
    });
    // A symlink stays a symlink, whatever its size.
    expect(link?.files).toEqual({ base: "none", proposal: "symlink", target: "text" });
    expect(fileType(file("1"), null, true)).toBe("large");
    expect(fileType({ mode: "120000", oid: oid("1") }, null, true)).toBe("symlink");
    expect(fileType(undefined, null, true)).toBe("none");
  });

  test("git's marked merge alone above the limit makes the path take a side", () => {
    // Both sides are small enough, but their conflicting hunks push the marked file over the
    // limit: without markers an edit would start from the proposal and drop the target's changes.
    const markedMerge = file("f");
    const merged = new Map([
      [RENAMED, markedMerge],
      ["README.md", file("1")],
    ]);
    const large = new Set([markedMerge.oid]);
    const [readme, aside, renamed] = conflictTexts(MERGE, { merged, blobs: BLOBS, large });
    expect(renamed).toEqual({
      path: RENAMED,
      kind: "rename",
      wholeFile: false,
      base: null,
      proposal: null,
      target: null,
      files: { base: "large", proposal: "large", target: "large" },
      marked: null,
    });
    // Another path's marked merge is not large: its texts stay.
    expect(readme).toMatchObject({
      proposal: "Vorschlag\n",
      target: "Ziel\n",
      files: { base: "none", proposal: "text", target: "text" },
      marked: "Vorschlag\n",
    });
    expect(aside?.files).toEqual({ base: "none", proposal: "text", target: "none" });
  });

  test("a clean merge has no conflicts and reads nothing", () => {
    const clean: MergeTreeResult = { ...MERGE, status: "clean" } as MergeTreeResult;
    expect(markedPaths(clean)).toEqual([]);
    expect(conflictBlobs(clean, new Map())).toEqual([]);
    expect(conflictTexts(clean, { merged: new Map(), blobs: BLOBS })).toEqual([]);
  });
});

describe("the files a resolution compiles", () => {
  const resolutions = new Map<string, MergeResolution>([
    ["README.md", { take: "theirs" }],
    [RENAMED, { take: "ours" }],
    ["departments/vertrieb/o2c.bpmn", { take: "theirs" }],
    ["link.c4v", { take: "ours" }],
  ]);

  test("a taken side is its stage's text at the conflicted path, a rename too", () => {
    // Workspace paths only, and no symlink: the README and the link are not read.
    expect(takenBlobs(MERGE, resolutions)).toEqual([oid("5"), oid("9")]);
    expect(resolvedFiles(MERGE, resolutions, BLOBS)).toEqual({
      upsert: [
        { path: RENAMED, content: "Vorschlag umbenannt\n" },
        { path: "departments/vertrieb/o2c.bpmn", content: "<bpmn theirs/>\n" },
      ],
      // A symlink is no workspace file (readTree skips it): the compile has none there.
      delete: ["link.c4v"],
    });
  });

  test("a side without the file deletes it, an edited text is kept without its BOM", () => {
    const merge: MergeTreeResult = {
      ...MERGE,
      conflicts: [
        {
          path: "catalog/old.c4v",
          kind: "modify-delete",
          stages: { base: file("4"), ours: file("5") },
        },
        {
          path: "catalog/new.c4v",
          kind: "add-add",
          stages: { ours: file("1"), theirs: file("2") },
        },
      ],
    } as MergeTreeResult;
    expect(
      resolvedFiles(
        merge,
        new Map<string, MergeResolution>([
          ["catalog/old.c4v", { take: "theirs" }],
          ["catalog/new.c4v", { content: "﻿system neu\n" }],
        ]),
        new Map(),
      ),
    ).toEqual({
      upsert: [{ path: "catalog/new.c4v", content: "system neu\n" }],
      delete: ["catalog/old.c4v"],
    });
  });

  test("a taken text that is not UTF-8 or missing is refused, as readTree refuses it", () => {
    const taken = new Map<string, MergeResolution>([[RENAMED, { take: "ours" }]]);
    const failure = (blobs: Map<string, string | null>) => {
      try {
        resolvedFiles(MERGE, taken, blobs);
      } catch (error) {
        expect(error).toBeInstanceOf(WorkspaceError);
        return (error as WorkspaceError).code;
      }
      throw new Error("expected a refusal");
    };
    expect(failure(new Map([[oid("5"), null]]))).toBe("invalid-encoding");
    expect(failure(new Map())).toBe("git-failed");
  });
});

describe("an edited text needs text on both sides", () => {
  const edit = (...paths: string[]) =>
    new Map<string, MergeResolution>(paths.map((path) => [path, { content: "x\n" }]));
  const refusal = (resolutions: Map<string, MergeResolution>, blobs = BLOBS) => {
    try {
      checkEditedSides(MERGE, resolutions, blobs);
    } catch (error) {
      expect(error).toBeInstanceOf(ApiProblem);
      return [(error as ApiProblem).code, (error as ApiProblem).details];
    }
    return undefined;
  };

  test("reads both sides of each edited path that is a regular file, nothing for a taken side", () => {
    expect(editedBlobs(MERGE, edit("README.md", RENAMED, "link.c4v"))).toEqual(
      ["1", "2", "5", "6", "0"].map(oid),
    );
    expect(editedBlobs(MERGE, new Map([["README.md", { take: "ours" }]]))).toEqual([]);
    expect(editedBlobs({ ...MERGE, status: "clean" } as MergeTreeResult, edit(RENAMED))).toEqual(
      [],
    );
  });

  test("texts and a missing side pass; a symlink or a binary side is refused (not-text)", () => {
    expect(refusal(edit("README.md", MOVED_ASIDE, RENAMED))).toBeUndefined();
    expect(refusal(edit(RENAMED, "link.c4v"))).toEqual([
      "invalid_resolution",
      { reason: "not-text", path: "link.c4v" },
    ]);
    const binary = new Map([...BLOBS, [oid("2"), null]]);
    expect(refusal(edit("README.md"), binary)).toEqual([
      "invalid_resolution",
      { reason: "not-text", path: "README.md" },
    ]);
    // Taking a side of such a path is no edit: it passes.
    expect(refusal(new Map([["link.c4v", { take: "ours" }]]))).toBeUndefined();
  });
});
