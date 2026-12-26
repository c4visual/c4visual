// The documents (`.md`, ADR-0049) of the editor's working copy without the page: they are listed with
// content ids and without texts, a text that was only loaded is no change, no text is ever sent that
// is not there, and one changed on both sides is a choice between the two whole texts.
import { createHash } from "node:crypto";
import type { WorkspaceResponse } from "@c4visual/api-contract";
import { type DocumentFile, documentFileOf } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  conflictsOf,
  defaultResolutions,
  planRebase,
  type Resolutions,
  rebaseStore,
  resolutionsFor,
  unresolvedPaths,
} from "../src/features/editor/rebase";
import { changedSince, committedStore, hasFileChanges } from "../src/features/editor/save";
import { documentListOf, needsText } from "../src/features/editor/store-documents";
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
  editorTexts,
  fileChanges,
  filePaths,
  hasChanges,
  keepingTexts,
  movedPaths,
  moveFile,
  moveFolder,
  recordedMoves,
  storeChanges,
  textAt,
  unsentChange,
  type WorkingCopyStore,
  withChanges,
  withDocumentText,
} from "../src/features/editor/working-copy-store";

const COMMIT = "a".repeat(40);
const NEXT = "b".repeat(40);

const SYSTEMS = "catalog/systems.c4v";
const EDI = "catalog/anleitungen/edi.md";
const ANNAHME = "departments/logistik/anleitungen/annahme.md";
const TESTPLAN = "departments/logistik/testplan.md";
const LATIN = "departments/logistik/latin1.md";

const TEXTS: Readonly<Record<string, string>> = {
  [EDI]: "# EDI\n\nNeustart im Fehlerfall.\n",
  [ANNAHME]: "# Annahme\n\n1. Lieferschein prüfen  \n2. Buchen\n",
  [TESTPLAN]: "# Testplan\n",
};
const FILES = [
  { path: "c4visual.json", content: '{ "dslVersion": "0" }\n' },
  { path: SYSTEMS, content: 'system erp "ERP"\n' },
];

/** The workspace's answer with `texts` as its documents and one that is not UTF-8. */
function workspace(commit: string, texts: Readonly<Record<string, string>>): WorkspaceResponse {
  const documents: DocumentFile[] = Object.entries(texts).map(([path, text]) =>
    documentFileOf(path, text),
  );
  documents.push({ path: LATIN, id: null, unreadable: "encoding" });
  documents.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { commit, files: FILES, documents };
}

const listed = (): WorkingCopyStore => createWorkingCopyStore("main", workspace(COMMIT, TEXTS));

function load(store: WorkingCopyStore, ...paths: string[]): WorkingCopyStore {
  return paths.reduce(
    (next, path) => withDocumentText(next, COMMIT, path, TEXTS[path] ?? ""),
    store,
  );
}

function moved(store: WorkingCopyStore, from: string, to: string): WorkingCopyStore {
  const edit = moveFile(store, from, to);
  if (!edit.ok) throw new Error(edit.problem);
  return edit.store;
}

/** Git's id of the blob a save writes: LF, without a byte order mark. */
function gitId(text: string): string {
  return createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest("hex");
}

describe("listing and loading", () => {
  test("every document stands beside the files; an unloaded one has no text", () => {
    const store = listed();
    expect(filePaths(store)).toEqual(
      ["c4visual.json", EDI, SYSTEMS, ANNAHME, LATIN, TESTPLAN].sort(),
    );
    expect(textAt(store, EDI)).toBeUndefined();
    expect([...editorTexts(store).keys()]).toEqual(["c4visual.json", SYSTEMS]);
    expect(hasChanges(store)).toBe(false);
  });

  test("a loaded text is no change, and a late answer changes nothing", () => {
    const store = load(listed(), EDI);
    expect(textAt(store, EDI)).toBe(TEXTS[EDI]);
    expect(changedFiles(store)).toEqual([]);
    expect(fileChanges(store)).toEqual({ upsert: [], delete: [] });
    expect(withDocumentText(listed(), NEXT, EDI, "x")).toEqual(listed());
    const typed = editFile(store, EDI, "neu\n");
    expect(withDocumentText(typed, COMMIT, EDI, TEXTS[EDI] ?? "")).toBe(typed);
    expect(withDocumentText(deleteFile(store, EDI), COMMIT, EDI, "x")).toEqual(
      deleteFile(store, EDI),
    );
  });

  test("a file following a new commit keeps the texts of the same content only", () => {
    const loaded = load(listed(), EDI, ANNAHME);
    const next = createWorkingCopyStore("main", workspace(NEXT, { ...TEXTS, [EDI]: "anders\n" }));
    const kept = keepingTexts(next, loaded);
    expect(textAt(kept, ANNAHME)).toBe(TEXTS[ANNAHME]);
    expect(textAt(kept, EDI)).toBeUndefined();
    expect(needsText(kept.documents?.get(EDI))).toBe(true);
  });

  test("without a list from the server documents stay out, everything else as before", () => {
    const store = createWorkingCopyStore("main", { commit: COMMIT, files: FILES });
    expect(store.documents).toBeUndefined();
    expect(checkPath(store, EDI)).toBe("notWorkspaceFile");
    expect(checkPath(store, "catalog/x.c4v")).toBeUndefined();
    expect(unsentChange({ files: () => store.files, documents: () => undefined }, store)).toBe(
      undefined,
    );
  });
});

describe("changing", () => {
  test("an edited line leaves the rest of the text as it was; typing it back is no change", () => {
    const store = load(listed(), ANNAHME);
    const text = (TEXTS[ANNAHME] ?? "").replace("Buchen", "Im ERP buchen");
    const edited = editFile(store, ANNAHME, text);
    expect(changedFiles(edited)).toEqual([{ path: ANNAHME, change: "modified" }]);
    expect(fileChanges(edited)).toEqual({ upsert: [{ path: ANNAHME, content: text }], delete: [] });
    expect(hasChanges(editFile(edited, ANNAHME, TEXTS[ANNAHME] ?? ""))).toBe(false);
    expect(edited.files).toBe(store.files);
  });

  test("a text that is not loaded cannot be edited or moved: the store never makes one up", () => {
    expect(editFile(listed(), EDI, "leer")).toEqual(listed());
    expect(() => moveFile(listed(), EDI, "catalog/edi.md")).toThrow(/not loaded/);
  });

  test("a new document has the id git gives its stored text", () => {
    const text = "\ufeffZeile 1\r\nZeile 2 mit ü\r\n";
    const created = createFile(listed(), "catalog/neu.md", text);
    if (!created.ok) throw new Error(created.problem);
    expect(created.store.documents?.get("catalog/neu.md")?.id).toBe(
      gitId("Zeile 1\nZeile 2 mit ü\n"),
    );
    expect(checkPath(created.store, "catalog/neu.md")).toBe("exists");
    expect(checkPath(created.store, "catalog/Neu.md")).toBe("caseTwin");
    expect(checkPath(created.store, "neu.md")).toBe("notWorkspaceFile");
  });

  test("a move carries the text and is recorded, also when the text changed", () => {
    const target = "catalog/anleitungen/edi-neustart.md";
    const store = moved(load(listed(), EDI), EDI, target);
    expect(changedFiles(store)).toEqual([{ path: target, change: "moved", from: EDI }]);
    expect(fileChanges(store)).toEqual({
      upsert: [{ path: target, content: TEXTS[EDI] }],
      delete: [EDI],
    });
    expect(recordedMoves(store)).toEqual({ [EDI]: target });
    expect(movedPaths(editFile(store, target, "neu\n"))).toEqual({ [EDI]: target });
    expect(hasChanges(moved(store, target, EDI))).toBe(false);
  });

  test("a deleted and re-created text counts as moved, as the server finds it", () => {
    const store = createFile(deleteFile(load(listed(), EDI), EDI), "catalog/edi.md", TEXTS[EDI]);
    if (!store.ok) throw new Error(store.problem);
    expect(movedPaths(store.store)).toEqual({ [EDI]: "catalog/edi.md" });
  });

  test("a text nobody can read is deleted or replaced, never moved", () => {
    const store = load(listed(), ANNAHME, TESTPLAN);
    expect(checkPath(store, "departments/logistik/l.md", LATIN)).toBe("unreadable");
    expect(checkFolderPath(store, "departments/logistik", "departments/lager")).toEqual({
      problem: "unreadable",
      path: LATIN,
    });
    const gone = deleteFile(store, LATIN);
    expect(fileChanges(gone)).toEqual({ upsert: [], delete: [LATIN] });
    const replaced = createFile(gone, LATIN, "lesbar\n");
    if (!replaced.ok) throw new Error(replaced.problem);
    expect(fileChanges(replaced.store)).toEqual({
      upsert: [{ path: LATIN, content: "lesbar\n" }],
      delete: [],
    });
    const folder = moveFolder(gone, "departments/logistik", "departments/lager");
    if (!folder.ok) throw new Error(folder.problem.problem);
    expect(fileChanges(folder.store).upsert.map(({ content }) => content)).toEqual([
      TEXTS[ANNAHME],
      TEXTS[TESTPLAN],
    ]);
  });

  test("a text typed past the limit is still sent, so the server names the reason", () => {
    const large = "x".repeat(1024 * 1024 + 1);
    const store = editFile(load(listed(), EDI), EDI, large);
    expect(store.documents?.get(EDI)).toMatchObject({ id: null, unreadable: "size" });
    expect(fileChanges(store).upsert).toEqual([{ path: EDI, content: large }]);
    expect(checkPath(store, "catalog/edi.md", EDI)).toBeUndefined();
  });

  test("a README beside a folder spelled otherwise keeps no model file from being written", () => {
    const readme = "departments/einkauf/Prozesse/README.md";
    const store = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: [...FILES, { path: "departments/einkauf/prozesse/a.bpmn", content: "<a/>" }],
      documents: [documentFileOf(readme, "alt\n")],
    });
    const created = "departments/einkauf/prozesse/neu.bpmn";
    expect(checkPath(store, created)).toBeUndefined();
    expect(checkPath(store, created, "departments/einkauf/prozesse/a.bpmn")).toBeUndefined();
    expect(checkFolderPath(store, "departments/einkauf/prozesse", "departments/einkauf/neu")).toBe(
      undefined,
    );
    const draft = { upsert: [[created, "<b/>"]], delete: [], moves: [], renamedKeys: [] } as const;
    expect(fileChanges(withChanges(store, draft)).upsert).toHaveLength(1);
    // A new document is compared with every file, as the server does.
    expect(checkPath(store, "departments/einkauf/prozesse/neu.md")).toBe("caseTwin");
    expect(checkPath(store, "departments/einkauf/Prozesse/README.md/x.md")).toBe("folder");
    expect(checkPath(store, "departments/einkauf/prozesse")).toBe("notWorkspaceFile");
  });

  test("a deleted folder and a discard: the loaded texts stay loaded", () => {
    const store = load(listed(), EDI);
    const gone = deleteFolder(editFile(store, EDI, "neu\n"), "departments/logistik");
    expect(changedFiles(gone).map(({ change }) => change)).toEqual([
      "modified",
      "deleted",
      "deleted",
      "deleted",
    ]);
    expect(hasChanges(discardChanges(gone))).toBe(false);
    const undone = discardChanges(deleteFile(store, TESTPLAN));
    expect(undone).toEqual(store);
  });
});

describe("drafts", () => {
  test("a draft restores edits, moves, new and deleted documents", () => {
    let store = load(listed(), EDI, ANNAHME);
    store = editFile(store, EDI, "neu\n");
    store = moved(store, ANNAHME, "departments/logistik/annahme.md");
    store = deleteFile(store, TESTPLAN);
    const draft = JSON.parse(JSON.stringify(storeChanges(store)));
    const restored = withChanges(listed(), draft);
    expect(fileChanges(restored)).toEqual(fileChanges(store));
    expect(recordedMoves(restored)).toEqual(recordedMoves(store));
  });

  test("a move whose new path no longer fits leaves the document where it was", () => {
    const restored = withChanges(listed(), {
      upsert: [["catalog/a:b.md", "x"]],
      delete: [EDI],
      moves: [[EDI, "catalog/a:b.md"]],
      renamedKeys: [],
    });
    expect(hasChanges(restored)).toBe(false);
    expect(restored.documents?.has(EDI)).toBe(true);
  });
});

describe("a save", () => {
  test("what it sent is loaded now; a later edit stays unsaved", () => {
    const saved = editFile(load(listed(), EDI), EDI, "gespeichert\n");
    const later = editFile(saved, EDI, "später\n");
    expect(changedSince(saved, saved)).toBe(false);
    expect(changedSince(later, saved)).toBe(true);
    expect(hasChanges(committedStore(saved, saved, NEXT))).toBe(false);
    const after = committedStore(later, saved, NEXT);
    expect(after.baseDocuments?.get(EDI)).toEqual(documentFileOf(EDI, "gespeichert\n"));
    expect(fileChanges(after)).toEqual({
      upsert: [{ path: EDI, content: "später\n" }],
      delete: [],
    });
  });

  test("a discard while it ran: what the commit has now, never a change without a text", () => {
    const target = "catalog/edi.md";
    const cases: [string, WorkingCopyStore][] = [
      ["edited", editFile(load(listed(), EDI), EDI, "gespeichert\n")],
      ["deleted unopened", deleteFile(listed(), EDI)],
      ["deleted unreadable", deleteFile(listed(), LATIN)],
      ["moved", moved(load(listed(), EDI), EDI, target)],
      ["moved and edited", editFile(moved(load(listed(), EDI), EDI, target), target, "neu\n")],
    ];
    for (const [name, saved] of cases) {
      // The discarded text is gone, as after an edit; a moved one is loaded again or not.
      const bare = { ...discardChanges(saved), documents: listed().documents };
      const after = committedStore(bare as WorkingCopyStore, saved, NEXT);
      expect(changedFiles(after), name).toEqual([]);
      expect(filePaths(after), name).toEqual(filePaths(saved));
      expect(hasFileChanges(after), name).toBe(false);
    }
  });

  test("a document moved while the save ran is a move of the new commit", () => {
    const saved = editFile(load(listed(), EDI), EDI, "gespeichert\n");
    const after = committedStore(moved(saved, EDI, "catalog/edi.md"), saved, NEXT);
    expect(recordedMoves(after)).toEqual({ [EDI]: "catalog/edi.md" });
  });
});

describe("a newer head", () => {
  const mine = () => editFile(load(listed(), EDI), EDI, "meine\n");
  const head = (texts: Readonly<Record<string, string | undefined>>) =>
    workspace(
      NEXT,
      Object.fromEntries(
        Object.entries({ ...TEXTS, ...texts }).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
    );

  function updated(store: WorkingCopyStore, to: WorkspaceResponse, resolutions: Resolutions = {}) {
    return rebaseStore(store, to, resolutions).store;
  }

  test("a document changed on one side takes that side without its text being loaded", () => {
    const to = head({ [ANNAHME]: "neue Fassung\n" });
    expect(planRebase(mine(), to).files.map(({ path, change }) => [path, change])).toEqual([
      [EDI, "mine"],
      [ANNAHME, "theirs"],
    ]);
    const store = updated(mine(), to);
    expect(fileChanges(store)).toEqual({ upsert: [{ path: EDI, content: "meine\n" }], delete: [] });
    expect(store.documents?.get(ANNAHME)).toEqual(documentFileOf(ANNAHME, "neue Fassung\n"));
  });

  test("changed on both sides: the two whole texts, none chosen, never side by side", () => {
    const to = head({ [EDI]: "ihre\n" });
    const plan = planRebase(mine(), to);
    const [conflict] = conflictsOf(plan);
    expect(conflict?.path).toBe(EDI);
    expect(conflict && resolutionsFor(conflict)).toEqual(["mine", "theirs"]);
    expect(defaultResolutions(plan)).toEqual({});
    expect(unresolvedPaths(plan, {})).toEqual([EDI]);
    expect(fileChanges(updated(mine(), to, { [EDI]: "mine" })).upsert).toEqual([
      { path: EDI, content: "meine\n" },
    ]);
    const theirs = updated(mine(), to, { [EDI]: "theirs" });
    expect(hasChanges(theirs)).toBe(false);
    expect(needsText(theirs.documents?.get(EDI))).toBe(true);
  });

  test("the same text on both sides, and a deletion on either", () => {
    expect(planRebase(mine(), head({ [EDI]: "meine\n" })).files).toEqual([]);
    const deleted = updated(mine(), head({ [EDI]: undefined }), { [EDI]: "theirs" });
    expect(deleted.documents?.has(EDI)).toBe(false);
    const kept = updated(mine(), head({ [EDI]: undefined }), { [EDI]: "mine" });
    expect(fileChanges(kept).upsert).toEqual([{ path: EDI, content: "meine\n" }]);
    const removed = updated(deleteFile(listed(), EDI), head({ [EDI]: "ihre\n" }), {
      [EDI]: "mine",
    });
    expect(fileChanges(removed)).toEqual({ upsert: [], delete: [EDI] });
  });

  test("a move stays recorded; an answer without a list keeps the documents", () => {
    const target = "catalog/edi.md";
    const store = moved(load(listed(), EDI), EDI, target);
    expect(recordedMoves(updated(store, head({ [ANNAHME]: "neu\n" })))).toEqual({ [EDI]: target });
    const old = updated(mine(), { commit: NEXT, files: FILES });
    expect(fileChanges(old).upsert).toEqual([{ path: EDI, content: "meine\n" }]);
    expect(old.documents?.size).toBe(4);
  });
});

test("the worker gets the whole list when an id changed, and nothing for a loaded text", () => {
  const store = load(listed(), EDI);
  const list = documentListOf(listed().documents);
  const worker = { files: () => store.files, documents: () => list };
  expect(unsentChange(worker, store)).toBeUndefined();
  const change = unsentChange(worker, editFile(store, EDI, "neu\n"));
  expect(change?.upsert).toBeUndefined();
  expect(change?.documents).toHaveLength(4);
  expect(change?.documents?.find(({ path }) => path === EDI)?.id).toBe(gitId("neu\n"));
});
