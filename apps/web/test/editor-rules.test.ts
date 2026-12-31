// The editor's rules without Monaco: who edits where, the search params, the working-copy store
// (new, moved and deleted files, FileChanges, renamed keys), the reload stash, the tabs and the
// file tree model (rows, markers, typeahead, ignored files).
import type { UserRole } from "@c4visual/api-contract";
import { checkFileChanges, movedPathsProblem } from "@c4visual/api-contract";
import { parseBpmn } from "@c4visual/bpmn";
import { classifyFile, compile } from "@c4visual/engine";
import {
  type Diagnostic,
  movedPathsOf,
  type RenamedKeys,
  renamedKeysProblem,
  type Severity,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { editorAccess } from "../src/features/editor/access";
import {
  editorLanguageOf,
  editorPath,
  editorUriParts,
  isIgnoredPath,
  isSaveShortcut,
} from "../src/features/editor/editor-files";
import {
  editorRangeOf,
  editorSearchAt,
  fileToOpen,
  isClickReveal,
  parseEditorSearch,
  rangeSearch,
  revealState,
} from "../src/features/editor/editor-search";
import {
  closeTab,
  NO_TABS,
  openTab,
  renameTab,
  renameTabs,
  retainTabs,
} from "../src/features/editor/editor-tabs";
import {
  buildFileTree,
  findingCounts,
  typeaheadMatch,
  unsavedMarks,
  visibleRows,
} from "../src/features/editor/file-tree-model";
import { stashForReload, takeStash } from "../src/features/editor/reload-stash";
import {
  changedFiles,
  checkFolderPath,
  checkPath,
  createFile,
  createWorkingCopyStore,
  deleteFile,
  deleteFolder,
  discardChanges,
  editFile,
  fileChanges,
  folderFiles,
  hasChanges,
  movedPaths,
  moveFile,
  moveFolder,
  newFileContent,
  pruneRenamedKeys,
  recordedMoves,
  recordRenamedKeys,
  typedInto,
  unsavedPaths,
  type WorkingCopyStore,
  withChanges,
  withOrigins,
  workingCopyChange,
} from "../src/features/editor/working-copy-store";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

describe("editorAccess", () => {
  const refs = ["main", "scenario/erp-2027", "proposal/42", "snapshot/ist-2026-q4", COMMIT];

  test.each([
    ["viewer", ["viewer", "viewer", "viewer", "viewer", "viewer"]],
    ["keyuser", ["keyuser", "keyuser", "keyuser", "keyuser", "keyuser"]],
    ["expert", ["edit", "edit", "edit", "snapshot", "commit"]],
    ["admin", ["edit", "edit", "edit", "snapshot", "commit"]],
  ] as const)("%s: main, scenario, proposal, snapshot, commit id", (role, expected) => {
    const actual = refs.map((ref) => {
      const access = editorAccess(role as UserRole, ref);
      return access.writable ? "edit" : access.reason;
    });
    expect(actual).toEqual(expected);
  });

  test("without a known role the editor only reads", () => {
    expect(editorAccess(undefined, "main")).toEqual({ writable: false, reason: "viewer" });
    expect(editorAccess(null, "main")).toEqual({ writable: false, reason: "viewer" });
  });
});

describe("search and files", () => {
  test("parseEditorSearch keeps a path and positive positions, drops the rest", () => {
    expect(parseEditorSearch({ file: "catalog/systems.c4v", line: 12, column: "3" })).toEqual({
      file: "catalog/systems.c4v",
      line: 12,
      column: 3,
      endLine: undefined,
      endColumn: undefined,
    });
    expect(parseEditorSearch({ line: 12, column: 3, endLine: "14", endColumn: 7 })).toMatchObject({
      endLine: 14,
      endColumn: 7,
    });
    expect(
      parseEditorSearch({ file: "", line: 0, column: 1.5, endLine: -2, endColumn: "x" }),
    ).toEqual({
      file: undefined,
      line: undefined,
      column: undefined,
      endLine: undefined,
      endColumn: undefined,
    });
  });

  test("editorSearchAt: a source's whole range, 1-based; an empty range only its start", () => {
    const source = {
      file: "catalog/systems.c4v",
      range: { start: { line: 4, character: 7 }, end: { line: 6, character: 1 } },
    };
    expect(editorSearchAt(source)).toEqual({
      file: "catalog/systems.c4v",
      line: 5,
      column: 8,
      endLine: 7,
      endColumn: 2,
    });
    const point = {
      file: source.file,
      range: { start: source.range.start, end: source.range.start },
    };
    expect(editorRangeOf(point)).toEqual({ at: { line: 5, column: 8 } });
    expect(editorSearchAt(point)).toEqual({ file: "catalog/systems.c4v", line: 5, column: 8 });
    expect(rangeSearch({ at: { line: 1, column: 2 } })).toEqual({ line: 1, column: 2 });
  });

  test("a reveal counts up and takes the focus only in the page load of its click", () => {
    const first = revealState({});
    expect(first.reveal).toBe(1);
    expect(revealState(first).reveal).toBe(2);
    expect(isClickReveal(first)).toBe(true);
    // A pasted link with ?line has no reveal; a reload keeps the state of an earlier page load.
    expect(isClickReveal({})).toBe(false);
    expect(isClickReveal({ reveal: 1 })).toBe(false);
    expect(isClickReveal({ ...first, revealLoad: (first.revealLoad ?? 0) - 1 })).toBe(false);
  });

  test("fileToOpen: the named file, else c4visual.json, else the first", () => {
    const paths = ["c4visual.json", "catalog/systems.c4v"];
    expect(fileToOpen({ file: "catalog/systems.c4v" }, paths)).toEqual({
      path: "catalog/systems.c4v",
      exists: true,
    });
    expect(fileToOpen({ file: "catalog/x.c4v" }, paths)).toEqual({
      path: "catalog/x.c4v",
      exists: false,
    });
    expect(fileToOpen({}, paths)?.path).toBe("c4visual.json");
    expect(fileToOpen({}, ["catalog/a.c4v", "catalog/b.c4v"])?.path).toBe("catalog/a.c4v");
    expect(fileToOpen({}, [])).toBeUndefined();
  });

  test(".c4v is the DSL, everything else plain text; URIs are c4visual:/<path>", () => {
    expect(editorLanguageOf("catalog/systems.c4v")).toBe("c4visual");
    expect(editorLanguageOf("c4visual.json")).toBe("plaintext");
    expect(editorLanguageOf("departments/vertrieb/processes/o2c.bpmn")).toBe("plaintext");
    expect(editorUriParts("catalog/systems.c4v")).toEqual({
      scheme: "c4visual",
      path: "/catalog/systems.c4v",
    });
    expect(editorPath({ scheme: "c4visual", path: "/catalog/a b.c4v" })).toBe("catalog/a b.c4v");
    expect(editorPath({ scheme: "file", path: "/catalog/systems.c4v" })).toBeUndefined();
  });

  test("Ctrl+S and Cmd+S save; with Shift or Alt they do not", () => {
    const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
    expect(isSaveShortcut(key({ key: "s", ctrlKey: true }))).toBe(true);
    expect(isSaveShortcut(key({ key: "S", metaKey: true }))).toBe(true);
    expect(isSaveShortcut(key({ key: "s", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isSaveShortcut(key({ key: "s", ctrlKey: true, altKey: true }))).toBe(false);
    expect(isSaveShortcut(key({ key: "s" }))).toBe(false);
  });
});

describe("working-copy store", () => {
  const workspace = {
    commit: COMMIT,
    files: [
      { path: "c4visual.json", content: "{}\n" },
      { path: "catalog/systems.c4v", content: "system a {}\n" },
      { path: "departments/vertrieb/vertrieb.c4v", content: "department vertrieb {}\n" },
    ],
  };
  const SYSTEMS = "catalog/systems.c4v";
  const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

  function created(store: WorkingCopyStore, path: string, content?: string): WorkingCopyStore {
    const edit = createFile(store, path, content);
    if (!edit.ok) throw new Error(`create ${path}: ${edit.problem}`);
    return edit.store;
  }

  function moved(store: WorkingCopyStore, from: string, to: string): WorkingCopyStore {
    const edit = moveFile(store, from, to);
    if (!edit.ok) throw new Error(`move ${from}: ${edit.problem}`);
    return edit.store;
  }

  test("edits, unsaved paths and discard", () => {
    const store = createWorkingCopyStore("main", workspace);
    expect(store).toMatchObject({ ref: "main", base: COMMIT, moves: {}, renamedKeys: {} });
    expect(unsavedPaths(store)).toEqual([]);
    expect(hasChanges(store)).toBe(false);
    expect(editFile(store, SYSTEMS, "system a {}\n")).toBe(store);
    expect(editFile(store, "catalog/new.c4v", "x")).toBe(store);

    const edited = editFile(store, SYSTEMS, "system b {}\n");
    expect(unsavedPaths(edited)).toEqual([SYSTEMS]);
    expect(store.files.get(SYSTEMS)).toBe("system a {}\n");
    // Typing the old text back is no change.
    expect(unsavedPaths(editFile(edited, SYSTEMS, "system a {}\n"))).toEqual([]);

    const discarded = discardChanges(edited);
    expect(discarded.files).toEqual(store.files);
    expect(discardChanges(store)).toBe(store);
  });

  test("new, moved and deleted files give FileChanges, a move recorded as a move", () => {
    let store = createWorkingCopyStore("main", workspace);
    store = created(store, "catalog/interfaces.c4v");
    store = moved(store, SYSTEMS, "catalog/it/systems.c4v");
    store = editFile(store, "catalog/it/systems.c4v", "system b {}\n");
    store = deleteFile(store, VERTRIEB);

    expect([...store.files.keys()]).toEqual([
      "c4visual.json",
      "catalog/interfaces.c4v",
      "catalog/it/systems.c4v",
    ]);
    expect(fileChanges(store)).toEqual({
      upsert: [
        { path: "catalog/interfaces.c4v", content: "" },
        { path: "catalog/it/systems.c4v", content: "system b {}\n" },
      ],
      delete: [SYSTEMS, VERTRIEB],
    });
    // Moved and edited: no move by content (movedPathsOf), but the recorded move is one of the
    // change set, so the save sends it and the gate counts it.
    expect(store.moves).toEqual({ [SYSTEMS]: "catalog/it/systems.c4v" });
    expect(movedPathsOf(fileChanges(store), store.baseFiles)).toEqual({});
    expect(recordedMoves(store)).toEqual({ [SYSTEMS]: "catalog/it/systems.c4v" });
    expect(movedPaths(store)).toEqual({ [SYSTEMS]: "catalog/it/systems.c4v" });
    expect(changedFiles(store)).toEqual([
      { path: "catalog/interfaces.c4v", change: "added" },
      { path: "catalog/it/systems.c4v", change: "moved", from: SYSTEMS },
      { path: VERTRIEB, change: "deleted" },
    ]);
    expect(unsavedPaths(store)).toEqual(["catalog/interfaces.c4v", "catalog/it/systems.c4v"]);
    expect(checkFileChanges(fileChanges(store))).toBeUndefined();

    const discarded = discardChanges(store);
    expect(discarded.files).toBe(store.baseFiles);
    expect(discarded.moves).toEqual({});
  });

  test("the gate counts a recorded move only as ADR-0021 does", () => {
    const store = createWorkingCopyStore("main", workspace);
    const plain = moved(store, SYSTEMS, "catalog/it/systems.c4v");
    expect(movedPaths(plain)).toEqual({ [SYSTEMS]: "catalog/it/systems.c4v" });
    expect(movedPaths(plain)).toEqual(movedPathsOf(fileChanges(plain), plain.baseFiles));

    // Move A → B, then a new file at A: A is not deleted, so this is no move for the gate, and
    // the save does not send it (the server would refuse it: invalid-moved-path).
    const refilled = created(plain, SYSTEMS, "system c {}\n");
    expect(refilled.moves).toEqual({ [SYSTEMS]: "catalog/it/systems.c4v" });
    expect(recordedMoves(refilled)).toEqual({});
    expect(movedPaths(refilled)).toEqual({});
    expect(movedPathsOf(fileChanges(refilled), refilled.baseFiles)).toEqual({});
  });

  test("the recorded moves the save sends are the ones the server takes", () => {
    const store = createWorkingCopyStore("main", workspace);
    // Moved and edited, and a second file moved away with a new file at its loaded path.
    const edited = editFile(
      moved(store, SYSTEMS, "catalog/it/systems.c4v"),
      "catalog/it/systems.c4v",
      "system b {}\n",
    );
    const refilled = created(
      moved(edited, VERTRIEB, "departments/vertrieb/alt.c4v"),
      VERTRIEB,
      'department vertrieb "Vertrieb" {\n}\n',
    );
    expect(refilled.moves).toEqual({
      [SYSTEMS]: "catalog/it/systems.c4v",
      [VERTRIEB]: "departments/vertrieb/alt.c4v",
    });
    // VERTRIEB is not deleted (a file is there again): no move of the change set, left out.
    const sent = recordedMoves(refilled);
    expect(sent).toEqual({ [SYSTEMS]: "catalog/it/systems.c4v" });
    expect(movedPathsProblem(fileChanges(refilled), sent, refilled.baseFiles)).toBeUndefined();
    expect(
      movedPathsProblem(fileChanges(refilled), refilled.moves, refilled.baseFiles)?.details,
    ).toEqual({ reason: "invalid-moved-path", path: VERTRIEB });
  });

  test("moves chain, a move back is no move, and a new file only changes its path", () => {
    const store = createWorkingCopyStore("main", workspace);
    const twice = moved(moved(store, SYSTEMS, "catalog/a.c4v"), "catalog/a.c4v", "catalog/b.c4v");
    expect(twice.moves).toEqual({ [SYSTEMS]: "catalog/b.c4v" });
    const back = moved(twice, "catalog/b.c4v", SYSTEMS);
    expect(back.moves).toEqual({});
    expect(fileChanges(back)).toEqual({ upsert: [], delete: [] });
    expect(hasChanges(back)).toBe(false);

    const fresh = moved(created(store, "catalog/new.c4v", "x"), "catalog/new.c4v", "catalog/n.c4v");
    expect(fresh.moves).toEqual({});
    expect(changedFiles(fresh)).toEqual([{ path: "catalog/n.c4v", change: "added" }]);

    // Deleting a moved file deletes its loaded path.
    const gone = deleteFile(moved(store, SYSTEMS, "catalog/a.c4v"), "catalog/a.c4v");
    expect(gone.moves).toEqual({});
    expect(fileChanges(gone)).toEqual({ upsert: [], delete: [SYSTEMS] });
  });

  test("checkPath: a name Windows cannot check out is notPortable", () => {
    const store = createWorkingCopyStore("main", workspace);
    for (const path of [
      "catalog/aux.c4v",
      "catalog/COM1.c4v",
      "departments/con/con.c4v",
      "departments/einkauf/processes/nul.bpmn",
      "catalog/was ist das?.c4v",
      "catalog/a*b.c4v",
      "catalog/a|b.c4v",
      "catalog/<neu>.c4v",
      'catalog/"neu".c4v',
      "catalog/foo /x.c4v",
      "catalog/foo./x.c4v",
    ]) {
      expect(checkPath(store, path), path).toBe("notPortable");
      expect(createFile(store, path), path).toEqual({ ok: false, problem: "notPortable" });
      expect(moveFile(store, SYSTEMS, path), path).toEqual({ ok: false, problem: "notPortable" });
    }
    for (const path of ["catalog/auxiliary.c4v", "catalog/aux-2.c4v", "catalog/com10.c4v"]) {
      expect(checkPath(store, path), path).toBeUndefined();
    }
  });

  test("checkPath: a name that differs from a file or folder only in case is a caseTwin", () => {
    const store = createWorkingCopyStore("main", workspace);
    const check = (path: string, from?: string) => checkPath(store, path, from);
    expect(check("catalog/Systems.c4v")).toBe("caseTwin");
    expect(check("Catalog/new.c4v")).toBe("notWorkspaceFile");
    expect(check("departments/Vertrieb/new.c4v")).toBe("caseTwin");
    expect(check("catalog/SYSTEMS.c4v/x.c4v")).toBe("caseTwin");
    expect(moveFile(store, VERTRIEB, "catalog/Systems.c4v")).toEqual({
      ok: false,
      problem: "caseTwin",
    });
    // The file itself may change its letter case: the old path goes away with the move.
    expect(check("catalog/Systems.c4v", SYSTEMS)).toBeUndefined();
    expect(moveFile(store, SYSTEMS, "catalog/Systems.c4v").ok).toBe(true);
  });

  test("checkPath: inside the workspace, safe, not taken, no file and folder of one name", () => {
    const store = createWorkingCopyStore("main", workspace);
    const check = (path: string, from?: string) => checkPath(store, path, from);
    expect(check("catalog/new.c4v")).toBeUndefined();
    expect(check("departments/einkauf/processes/p2p.bpmn")).toBeUndefined();
    expect(check("")).toBe("empty");
    expect(check(SYSTEMS)).toBe("exists");
    expect(check(SYSTEMS, SYSTEMS)).toBe("unchanged");
    expect(check("catalog/systems.c4v/x.c4v")).toBe("folder");
    expect(checkPath(created(store, "catalog/a/b.c4v"), "catalog/a")).toBe("notWorkspaceFile");
    for (const path of [
      "/catalog/x.c4v",
      "../catalog/x.c4v",
      "catalog/../x.c4v",
      "catalog//x.c4v",
      "catalog/./x.c4v",
      "catalog\\x.c4v",
      "C:/catalog/x.c4v",
      "catalog/.git/x.c4v",
      "catalog/.GIT/x.c4v",
      "catalog/\u0001.c4v",
      `catalog/${"a".repeat(600)}.c4v`,
    ]) {
      expect(check(path), path).toBe("unsafe");
    }
    for (const path of [
      "README.md",
      "catalog/x.md",
      "departments/einkauf/x.md",
      "x.c4v",
      "catalog/x.bpmn",
      "catalog/x.txt",
      "departments/x.c4v",
      "departments/my-dept/x.c4v",
      "c4visual.yaml",
    ]) {
      expect(check(path), path).toBe("notWorkspaceFile");
    }
    // A refused create or move leaves the store as it was.
    expect(createFile(store, "../x.c4v")).toEqual({ ok: false, problem: "unsafe" });
    expect(moveFile(store, SYSTEMS, VERTRIEB)).toEqual({ ok: false, problem: "exists" });
  });

  describe("folders", () => {
    const EINKAUF = "departments/einkauf/einkauf.c4v";
    const P2P = "departments/einkauf/processes/p2p.bpmn";
    const folders = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: [
        ...workspace.files,
        { path: EINKAUF, content: "department einkauf {}\n" },
        { path: P2P, content: "<definitions/>\n" },
      ],
    });

    function folderMoved(store: WorkingCopyStore, from: string, to: string): WorkingCopyStore {
      const edit = moveFolder(store, from, to);
      if (!edit.ok) throw new Error(`move ${from}: ${edit.problem.problem}`);
      return edit.store;
    }

    test("a rename records one moveFile per file below the folder", () => {
      // A new file in the folder, and one of its files moved there before.
      const before = moved(created(folders, "departments/einkauf/neu.c4v"), SYSTEMS, P2P + ".c4v");
      expect(folderFiles(before, "departments/einkauf")).toEqual([
        EINKAUF,
        "departments/einkauf/neu.c4v",
        P2P,
        `${P2P}.c4v`,
      ]);
      expect(folderFiles(before, "departments/ein")).toEqual([]);

      const edit = moveFolder(before, "departments/einkauf", "departments/beschaffung");
      if (!edit.ok) throw new Error(edit.problem.problem);
      expect(edit.moved).toEqual([
        [EINKAUF, "departments/beschaffung/einkauf.c4v"],
        ["departments/einkauf/neu.c4v", "departments/beschaffung/neu.c4v"],
        [P2P, "departments/beschaffung/processes/p2p.bpmn"],
        [`${P2P}.c4v`, "departments/beschaffung/processes/p2p.bpmn.c4v"],
      ]);
      // The same store as one moveFile per file.
      const oneByOne = edit.moved.reduce((store, [from, to]) => moved(store, from, to), before);
      expect(edit.store).toEqual(oneByOne);
      expect(edit.store.moves).toEqual({
        [EINKAUF]: "departments/beschaffung/einkauf.c4v",
        [P2P]: "departments/beschaffung/processes/p2p.bpmn",
        [SYSTEMS]: "departments/beschaffung/processes/p2p.bpmn.c4v",
      });
      expect(recordedMoves(edit.store)).toEqual(edit.store.moves);
      expect(checkFileChanges(fileChanges(edit.store))).toBeUndefined();

      // Back again: the loaded files are no moves any more; the moved one stays moved.
      const back = folderMoved(edit.store, "departments/beschaffung", "departments/einkauf");
      expect(back.moves).toEqual({ [SYSTEMS]: `${P2P}.c4v` });
      expect(back.files).toEqual(before.files);
    });

    test("a folder moves into its own subfolder or onto another file's old path", () => {
      const deeper = folderMoved(folders, "departments/einkauf", "departments/einkauf/alt");
      expect([...deeper.files.keys()].filter((path) => path.includes("einkauf"))).toEqual([
        "departments/einkauf/alt/einkauf.c4v",
        "departments/einkauf/alt/processes/p2p.bpmn",
      ]);
      // processes/ moves up into einkauf/, where p2p.bpmn was the path of a file of its own.
      const up = folderMoved(folders, "departments/einkauf/processes", "departments/einkauf");
      expect(folderFiles(up, "departments/einkauf")).toEqual([
        EINKAUF,
        "departments/einkauf/p2p.bpmn",
      ]);
    });

    test("checkFolderPath: each new path as checkPath, the first problem with its file", () => {
      const check = (to: string) => checkFolderPath(folders, "departments/einkauf", to);
      expect(check("departments/beschaffung")).toBeUndefined();
      expect(check("")).toEqual({ problem: "empty" });
      expect(check("departments/einkauf")).toEqual({ problem: "unchanged" });
      expect(check("../einkauf")).toEqual({
        problem: "unsafe",
        path: "../einkauf/einkauf.c4v",
      });
      expect(check("departments/b/")).toMatchObject({ problem: "unsafe" });
      expect(check("catalog/einkauf")).toEqual({
        problem: "notWorkspaceFile",
        path: "catalog/einkauf/processes/p2p.bpmn",
      });
      expect(check("einkauf")).toEqual({
        problem: "notWorkspaceFile",
        path: "einkauf/einkauf.c4v",
      });
      // Into a folder with a file of the same name; below a file.
      const taken = created(folders, "departments/b/einkauf.c4v");
      expect(checkFolderPath(taken, "departments/einkauf", "departments/b")).toEqual({
        problem: "exists",
        path: "departments/b/einkauf.c4v",
      });
      expect(check("departments/vertrieb/vertrieb.c4v")).toEqual({
        problem: "folder",
        path: "departments/vertrieb/vertrieb.c4v/einkauf.c4v",
      });
      // A refused move leaves the store as it was.
      expect(moveFolder(folders, "departments/einkauf", "einkauf")).toEqual({
        ok: false,
        problem: { problem: "notWorkspaceFile", path: "einkauf/einkauf.c4v" },
      });
    });

    test("a delete removes every file below the folder, each as deleteFile does", () => {
      const before = moved(created(folders, "departments/einkauf/neu.c4v"), SYSTEMS, `${P2P}.c4v`);
      const gone = deleteFolder(before, "departments/einkauf");
      expect(folderFiles(gone, "departments/einkauf")).toEqual([]);
      expect(gone).toEqual(folderFiles(before, "departments/einkauf").reduce(deleteFile, before));
      expect(gone.moves).toEqual({});
      expect(fileChanges(gone)).toEqual({ upsert: [], delete: [SYSTEMS, EINKAUF, P2P] });
      expect(deleteFolder(folders, "departments/none")).toBe(folders);
    });
  });

  test("a new c4visual.json starts as a v0 workspace; other files start empty", () => {
    expect(JSON.parse(newFileContent("c4visual.json"))).toEqual({ dslVersion: "0" });
    expect(newFileContent("catalog/x.c4v")).toBe("");
    const empty = createWorkingCopyStore("main", { commit: null, files: [] });
    const first = created(empty, "c4visual.json");
    expect(fileChanges(first).upsert).toEqual([
      { path: "c4visual.json", content: '{\n  "dslVersion": "0"\n}\n' },
    ]);
  });

  test("renamed keys join chains and drop renames back", () => {
    const store = createWorkingCopyStore("main", workspace);
    const keys = (renamed: Record<string, string>) => renamed as RenamedKeys;
    const once = recordRenamedKeys(store, keys({ "element:a": "element:b" }));
    expect(once.renamedKeys).toEqual({ "element:a": "element:b" });
    expect(hasChanges(once)).toBe(true);
    const chained = recordRenamedKeys(once, keys({ "element:b": "element:c", "data:x": "data:y" }));
    expect(chained.renamedKeys).toEqual({ "data:x": "data:y", "element:a": "element:c" });
    const back = recordRenamedKeys(chained, keys({ "element:c": "element:a" }));
    expect(back.renamedKeys).toEqual({ "data:x": "data:y" });
    expect(discardChanges(back).renamedKeys).toEqual({});
  });

  test("renamed keys that no longer hold drop out after a compile (rename, undo)", async () => {
    const files = [
      { path: "c4visual.json", content: '{ "dslVersion": "0" }\n' },
      { path: SYSTEMS, content: 'system crm "CRM"\n' },
      { path: "catalog/actors.c4v", content: 'actor kunde "Kunde" {\n  uses crm\n}\n' },
    ];
    const loaded = createWorkingCopyStore("main", { commit: COMMIT, files });
    const keys = { "element:crm": "element:kundenmanagement" } as RenamedKeys;
    const renamed = recordRenamedKeys(
      editFile(
        editFile(loaded, SYSTEMS, 'system kundenmanagement "CRM"\n'),
        "catalog/actors.c4v",
        'actor kunde "Kunde" {\n  uses kundenmanagement\n}\n',
      ),
      keys,
    );
    // The rename holds: the new key is declared, the old one is not.
    const kept = pruneRenamedKeys(renamed, await compile(renamed.files));
    expect(kept).toBe(renamed);

    // A file broken while typing keeps the rename, although the new key is gone for now.
    const broken = editFile(renamed, SYSTEMS, "system kundenmanagement {\n");
    expect(pruneRenamedKeys(broken, await compile(broken.files)).renamedKeys).toEqual(keys);
    // So does an umlaut typed into the new id (C4V-SYN-003 only, no C4V-SYN-001).
    const umlaut = editFile(renamed, SYSTEMS, 'system kundenmanagemänt "CRM" {}\n');
    const umlautCompiled = await compile(umlaut.files);
    expect(umlautCompiled.diagnostics.map(({ code }) => code)).toContain("C4V-SYN-003");
    expect(umlautCompiled.diagnostics.map(({ code }) => code)).not.toContain("C4V-SYN-001");
    expect(pruneRenamedKeys(umlaut, umlautCompiled).renamedKeys).toEqual(keys);
    // And a keyword typed as the new id (C4V-SYN-004).
    const keyword = editFile(renamed, SYSTEMS, 'system vendor "CRM" {}\n');
    const keywordCompiled = await compile(keyword.files);
    expect(keywordCompiled.diagnostics.map(({ code }) => code)).toContain("C4V-SYN-004");
    expect(keywordCompiled.diagnostics.map(({ code }) => code)).not.toContain("C4V-SYN-003");
    expect(pruneRenamedKeys(keyword, keywordCompiled).renamedKeys).toEqual(keys);
    // Deleted (the files parse): the new key is gone, the rename drops out.
    const gone = editFile(renamed, SYSTEMS, "");
    expect(pruneRenamedKeys(gone, await compile(gone.files)).renamedKeys).toEqual({});

    // Ctrl+Z in both files: the old key is declared again.
    const undone = editFile(
      editFile(renamed, SYSTEMS, files[1]?.content ?? ""),
      "catalog/actors.c4v",
      files[2]?.content ?? "",
    );
    expect(changedFiles(undone)).toEqual([]);
    expect(hasChanges(undone)).toBe(true);
    const pruned = pruneRenamedKeys(undone, await compile(undone.files));
    expect(pruned.renamedKeys).toEqual({});
    expect(hasChanges(pruned)).toBe(false);

    // Never applied: the keys are recorded, the files are the loaded ones.
    const unapplied = recordRenamedKeys(loaded, keys);
    expect(pruneRenamedKeys(unapplied, await compile(unapplied.files)).renamedKeys).toEqual({});
  });

  test("a part's rename drops out with its owner's, so the server's check holds", async () => {
    const files = [
      { path: "c4visual.json", content: '{ "dslVersion": "0" }\n' },
      { path: SYSTEMS, content: 'system erp "ERP" {\n  module pps "PPS"\n}\n' },
    ];
    const loaded = createWorkingCopyStore("main", { commit: COMMIT, files });
    const keys = {
      "element:erp": "element:sap",
      "element:erp.pps": "element:sap.pps",
    } as RenamedKeys;
    const renamed = recordRenamedKeys(
      editFile(loaded, SYSTEMS, 'system sap "ERP" {\n  module pps "PPS"\n}\n'),
      keys,
    );
    const base = await compile(loaded.files);
    const kept = pruneRenamedKeys(renamed, await compile(renamed.files));
    expect(kept).toBe(renamed);
    expect(
      renamedKeysProblem(base.model, (await compile(kept.files)).model, kept.renamedKeys),
    ).toBe(undefined);

    // A new `erp` declared next to `sap`: the owner's rename drops out, and its part's with it.
    const again = editFile(
      renamed,
      SYSTEMS,
      'system sap "ERP" {\n  module pps "PPS"\n}\nsystem erp "Neu"\n',
    );
    const compiled = await compile(again.files);
    const pruned = pruneRenamedKeys(again, compiled);
    expect(pruned.renamedKeys).toEqual({});
    expect(renamedKeysProblem(base.model, compiled.model, pruned.renamedKeys)).toBeUndefined();
    // Without the cascade the part's pair alone would be refused.
    expect(
      renamedKeysProblem(base.model, compiled.model, {
        "element:erp.pps": "element:sap.pps",
      } as RenamedKeys)?.check,
    ).toBe("owner-not-followed");
  });

  test("composed F2 renames of a part and its owner pass the server's check", async () => {
    const files = [
      { path: "c4visual.json", content: '{ "dslVersion": "0" }\n' },
      { path: SYSTEMS, content: 'system erp "ERP" {\n  module x "X"\n}\n' },
    ];
    const loaded = createWorkingCopyStore("main", { commit: COMMIT, files });
    const after = editFile(loaded, SYSTEMS, 'system sap "ERP" {\n  module y "X"\n}\n');
    const base = (await compile(loaded.files)).model;
    const model = (await compile(after.files)).model;
    // The part first, then its owner, and the other way round.
    const partFirst = recordRenamedKeys(
      recordRenamedKeys(after, { "element:erp.x": "element:erp.y" } as RenamedKeys),
      { "element:erp": "element:sap", "element:erp.y": "element:sap.y" } as RenamedKeys,
    );
    const ownerFirst = recordRenamedKeys(
      recordRenamedKeys(after, {
        "element:erp": "element:sap",
        "element:erp.x": "element:sap.x",
      } as RenamedKeys),
      { "element:sap.x": "element:sap.y" } as RenamedKeys,
    );
    for (const store of [partFirst, ownerFirst]) {
      expect(store.renamedKeys).toEqual({
        "element:erp": "element:sap",
        "element:erp.x": "element:sap.y",
      });
      expect(renamedKeysProblem(base, model, store.renamedKeys)).toBeUndefined();
    }
  });

  test("workingCopyChange: what the worker needs to follow", () => {
    const before = new Map([
      ["a", "1"],
      ["b", "2"],
    ]);
    expect(workingCopyChange(before, before)).toBeUndefined();
    expect(workingCopyChange(before, new Map(before))).toBeUndefined();
    expect(
      workingCopyChange(
        before,
        new Map([
          ["a", "1"],
          ["c", "3"],
        ]),
      ),
    ).toEqual({ upsert: [["c", "3"]], delete: ["b"] });
  });

  test("the reload stash restores the work once, for the same user, ref and commit only", () => {
    let edited = editFile(
      createWorkingCopyStore("main", workspace),
      "c4visual.json",
      '{ "a": 1 }\n',
    );
    edited = moved(created(edited, "catalog/new.c4v", "x"), SYSTEMS, "catalog/it.c4v");
    edited = deleteFile(edited, VERTRIEB);
    edited = recordRenamedKeys(edited, { "element:a": "element:b" } as RenamedKeys);
    expect(stashForReload(edited, "u-anna")).toBe(true);

    const nothing = { upsert: [], delete: [], moves: [], renamedKeys: [] };
    expect(takeStash("scenario/x", COMMIT, "u-anna")).toEqual(nothing);
    expect(takeStash("main", COMMIT, "u-anna")).toEqual(nothing);

    // Another account signed in in this tab before the reload came back: not its work.
    expect(stashForReload(edited, "u-anna")).toBe(true);
    expect(takeStash("main", COMMIT, "u-bernd")).toEqual(nothing);
    expect(takeStash("main", COMMIT, "u-anna")).toEqual(nothing);

    expect(stashForReload(edited, "u-anna")).toBe(true);
    const changes = takeStash("main", COMMIT, "u-anna");
    expect(takeStash("main", COMMIT, "u-anna")).toEqual(nothing);
    const restored = withChanges(createWorkingCopyStore("main", workspace), changes);
    expect(restored.files).toEqual(edited.files);
    expect([...restored.files.keys()]).toEqual([...edited.files.keys()]);
    expect(restored.moves).toEqual(edited.moves);
    expect(restored.renamedKeys).toEqual(edited.renamedKeys);
    expect(changedFiles(restored)).toEqual(changedFiles(edited));
  });

  test("a broken or foreign stash is nothing, unusable entries are dropped", () => {
    const nothing = { upsert: [], delete: [], moves: [], renamedKeys: [] };
    sessionStorage.setItem("c4v.editor.reload", "{not json");
    expect(takeStash("main", COMMIT, "u-anna")).toEqual(nothing);
    sessionStorage.setItem(
      "c4v.editor.reload",
      JSON.stringify({ user: "u-anna", ref: "main", base: COMMIT, changes: null }),
    );
    expect(takeStash("main", COMMIT, "u-anna")).toEqual(nothing);
    sessionStorage.setItem(
      "c4v.editor.reload",
      JSON.stringify({
        user: "u-anna",
        ref: "main",
        base: COMMIT,
        changes: { upsert: [["a", 1], "b", ["c4visual.json", "{}"]], delete: [1, "x"] },
      }),
    );
    const changes = takeStash("main", COMMIT, "u-anna");
    expect(changes).toEqual({
      upsert: [["c4visual.json", "{}"]],
      delete: ["x"],
      moves: [],
      renamedKeys: [],
    });
    // An unsafe path from a tampered stash never enters the working copy.
    const store = withChanges(createWorkingCopyStore("main", workspace), {
      ...changes,
      upsert: [["../evil.c4v", "x"]],
      moves: [["nope.c4v", "catalog/x.c4v"]],
    });
    expect(store.files.has("../evil.c4v")).toBe(false);
    expect(store.moves).toEqual({});
  });
});

describe("where the texts come from (#1074)", () => {
  const load = (ref = "main") =>
    createWorkingCopyStore(ref, {
      ...{ ref, commit: COMMIT },
      files: [
        { path: "catalog/a.c4v", content: "a" },
        { path: "catalog/b.c4v", content: "b" },
      ],
    });

  test("each text that is loaded, moved or discarded has an origin of its own; typing keeps the ones there are", () => {
    const [loading, discard, move] = [{ is: "load" }, { is: "discard" }, { is: "move" }];
    const loaded = withOrigins(undefined, load(), loading) as WorkingCopyStore;
    expect(loaded.origins).toEqual(
      new Map([
        ["catalog/a.c4v", loading],
        ["catalog/b.c4v", loading],
      ]),
    );
    const typed = editFile(loaded, "catalog/a.c4v", "ax");
    expect(typed.origins).toBe(loaded.origins);

    // Only the text that changes.
    const discarded = withOrigins(typed, discardChanges(typed), discard);
    expect(discarded?.origins?.get("catalog/a.c4v")).toBe(discard);
    expect(discarded?.origins?.get("catalog/b.c4v")).toBe(loading);

    const moved = moveFile(typed, "catalog/a.c4v", "catalog/c.c4v");
    if (!moved.ok) throw new Error(moved.problem);
    expect([...(withOrigins(typed, moved.store, move)?.origins ?? [])]).toEqual([
      ["catalog/b.c4v", loading],
      ["catalog/c.c4v", move],
    ]);
  });

  test("what is typed on a text that has just been replaced does not take the newer one back", () => {
    const [loading, newer] = [{ is: "load" }, { is: "newer commit" }];
    const loaded = withOrigins(undefined, load(), loading) as WorkingCopyStore;
    // A colleague's text comes in; the editor still shows the one before, and somebody types into that.
    const updated = withOrigins(
      loaded,
      editFile(loaded, "catalog/a.c4v", "a, theirs"),
      newer,
    ) as WorkingCopyStore;
    expect(typedInto(updated, "catalog/a.c4v", "ax", loading)).toBe(updated);
    // Once the editor has it, typing goes on.
    const typed = typedInto(updated, "catalog/a.c4v", "a, theirsx", newer);
    expect(typed.files.get("catalog/a.c4v")).toBe("a, theirsx");
    // Another file is not concerned.
    expect(typedInto(updated, "catalog/b.c4v", "bx", loading).files.get("catalog/b.c4v")).toBe(
      "bx",
    );
  });

  test("another ref's texts are all from elsewhere, also equal ones; a store that stays the same stays the same", () => {
    const [one, two] = [{ is: "one" }, { is: "two" }];
    const main = withOrigins(undefined, load(), one);
    expect([...(withOrigins(main, load("scenario/x"), two)?.origins?.values() ?? [])]).toEqual([
      two,
      two,
    ]);
    expect(withOrigins(main, main, two)).toBe(main);
    expect(withOrigins(main, undefined, two)).toBeUndefined();
  });
});

describe("tabs", () => {
  test("open, close, rename and retain", () => {
    let tabs = openTab(NO_TABS, "a");
    tabs = openTab(openTab(tabs, "b"), "c");
    expect(tabs).toEqual({ paths: ["a", "b", "c"], active: "c" });
    expect(openTab(tabs, "c")).toBe(tabs);
    expect(openTab(tabs, "a")).toEqual({ paths: ["a", "b", "c"], active: "a" });
    expect(closeTab(tabs, "c")).toEqual({ paths: ["a", "b"], active: "b" });
    expect(closeTab(openTab(tabs, "a"), "a")).toEqual({ paths: ["b", "c"], active: "b" });
    expect(closeTab(tabs, "a")).toEqual({ paths: ["b", "c"], active: "c" });
    expect(closeTab(closeTab(closeTab(tabs, "a"), "b"), "c")).toEqual(NO_TABS);
    expect(renameTab(tabs, "c", "d")).toEqual({ paths: ["a", "b", "d"], active: "d" });
    expect(renameTab(tabs, "x", "y")).toBe(tabs);
    const files = new Map([
      ["a", ""],
      ["b", ""],
    ]);
    expect(retainTabs(tabs, files)).toEqual({ paths: ["a", "b"], active: "b" });
    expect(retainTabs(openTab(tabs, "a"), files)).toEqual({ paths: ["a", "b"], active: "a" });
  });

  test("a folder's tabs move in one pass, also when a target is another file's old path", () => {
    const A = "departments/x/a.c4v";
    const ZA = "departments/x/z/a.c4v";
    const ZZA = "departments/x/z/z/a.c4v";
    const store = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: [
        { path: A, content: "" },
        { path: ZA, content: "" },
      ],
    });
    const edit = moveFolder(store, "departments/x", "departments/x/z");
    if (!edit.ok) throw new Error(edit.problem.problem);
    expect(edit.moved).toEqual([
      [A, ZA],
      [ZA, ZZA],
    ]);
    const tabs = openTab(openTab(openTab(NO_TABS, "catalog/x.c4v"), ZA), A);
    expect(renameTabs(tabs, edit.moved)).toEqual({ paths: ["catalog/x.c4v", ZZA, ZA], active: ZA });
    expect(renameTabs({ ...tabs, active: ZA }, edit.moved).active).toBe(ZZA);
    expect(renameTabs(tabs, [["y", "w"]])).toBe(tabs);
    // Back to the loaded commit ("Verwerfen"): the reverse pairs, also in one pass.
    const back = Object.entries(edit.store.moves).map(([from, to]) => [to, from] as const);
    expect(renameTabs(renameTabs(tabs, edit.moved), back)).toEqual(tabs);
  });
});

describe("file tree model", () => {
  const PATHS = [
    "README.c4v",
    "departments/vertrieb/vertrieb.c4v",
    "departments/vertrieb/processes/o2c.bpmn",
    "catalog/systems.c4v",
    "catalog/actors.c4v",
    "c4visual.json",
    "departments/einkauf/einkauf.c4v",
  ];

  test("the layout first, folders before files, by name", () => {
    const tree = buildFileTree(PATHS);
    expect(tree.map((node) => node.path)).toEqual([
      "c4visual.json",
      "catalog",
      "departments",
      "README.c4v",
    ]);
    const vertrieb = tree[2]?.children[1];
    expect(vertrieb?.children.map((node) => `${node.kind} ${node.name}`)).toEqual([
      "folder processes",
      "file vertrieb.c4v",
    ]);
  });

  test("visible rows carry level, set size and position", () => {
    const rows = visibleRows(buildFileTree(PATHS), new Set(["catalog", "departments"]));
    expect(rows.map((row) => [row.node.path, row.level, row.posInSet, row.setSize])).toEqual([
      ["c4visual.json", 1, 1, 4],
      ["catalog", 1, 2, 4],
      ["catalog/actors.c4v", 2, 1, 2],
      ["catalog/systems.c4v", 2, 2, 2],
      ["departments", 1, 3, 4],
      ["departments/einkauf", 2, 1, 2],
      ["departments/vertrieb", 2, 2, 2],
      ["README.c4v", 1, 4, 4],
    ]);
    expect(rows.find((row) => row.node.path === "catalog")?.expanded).toBe(true);
    expect(rows.find((row) => row.node.path === "departments/einkauf")).toMatchObject({
      expanded: false,
      parent: "departments",
    });
  });

  test("finding counts sum up into folders; unsaved marks reach the folders", () => {
    const at = (file: string | undefined, severity: Severity): Diagnostic => ({
      code: "C4V-REF-001",
      severity,
      params: {},
      ...(file === undefined
        ? {}
        : {
            source: {
              file,
              range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
            },
          }),
    });
    const counts = findingCounts([
      at("departments/vertrieb/vertrieb.c4v", "warning"),
      at("departments/vertrieb/processes/o2c.bpmn", "error"),
      at("departments/vertrieb/vertrieb.c4v", "warning"),
      at("catalog/systems.c4v", "info"),
      at(undefined, "error"),
    ]);
    expect(Object.fromEntries(counts)).toEqual({
      catalog: { error: 0, warning: 0, info: 1 },
      "catalog/systems.c4v": { error: 0, warning: 0, info: 1 },
      departments: { error: 1, warning: 2, info: 0 },
      "departments/vertrieb": { error: 1, warning: 2, info: 0 },
      "departments/vertrieb/processes": { error: 1, warning: 0, info: 0 },
      "departments/vertrieb/processes/o2c.bpmn": { error: 1, warning: 0, info: 0 },
      "departments/vertrieb/vertrieb.c4v": { error: 0, warning: 2, info: 0 },
    });
    expect([...unsavedMarks(["departments/vertrieb/vertrieb.c4v"])].sort()).toEqual([
      "departments",
      "departments/vertrieb",
      "departments/vertrieb/vertrieb.c4v",
    ]);
  });

  test("typeahead finds the next row by name, wraps, and cycles on a repeated letter", () => {
    const rows = visibleRows(buildFileTree(PATHS), new Set(["catalog", "departments"]));
    const index = (path: string) => rows.findIndex((row) => row.node.path === path);
    expect(typeaheadMatch(rows, 0, "s")).toBe(index("catalog/systems.c4v"));
    expect(typeaheadMatch(rows, 0, "D")).toBe(index("departments"));
    expect(typeaheadMatch(rows, index("departments"), "d")).toBe(index("departments"));
    expect(typeaheadMatch(rows, 0, "c")).toBe(index("catalog"));
    expect(typeaheadMatch(rows, index("catalog"), "cc")).toBe(index("c4visual.json"));
    expect(typeaheadMatch(rows, index("catalog"), "cat")).toBe(index("catalog"));
    expect(typeaheadMatch(rows, 0, "ve")).toBe(index("departments/vertrieb"));
    expect(typeaheadMatch(rows, 0, "zz")).toBeUndefined();
  });

  test("ignored files are the ones the engine ignores", () => {
    for (const path of [
      ...PATHS,
      "README.md",
      "catalog/x.bpmn",
      "catalog/sub/x.c4v",
      "departments/x.c4v",
      "departments/x/notes.md",
      "departments/my-dept/a.c4v",
      "catalog.c4v",
      "c4visual.json.bak",
    ]) {
      expect(isIgnoredPath(path), path).toBe(classifyFile(path).kind === "ignored");
    }
  });
});

test("a new BPMN file is an editable diagram with a pool and start event", async () => {
  const xml = newFileContent("departments/vertrieb/processes/sales&returns.bpmn");
  const parsed = await parseBpmn(xml);
  if (!parsed.ok) throw new Error(parsed.error.message);
  expect(parsed.warnings).toEqual([]);
  expect(parsed.document.participants).toHaveLength(1);
  expect(parsed.document.participants[0]?.name).toBe("sales&returns");
  expect(parsed.document.flowNodes.map(({ type }) => type)).toEqual(["bpmn:StartEvent"]);
  expect(parsed.document.flowNodes[0]?.bounds).toBeDefined();
});
