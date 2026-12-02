// Carrying the editor's working copy over to a newer head of its ref, without the
// page: which files changed on which side, which are conflicts and what they offer, and what the
// update does with each resolution. File level only; nothing is merged inside a file.
import type { WorkspaceResponse } from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  conflictsOf,
  defaultResolution,
  defaultResolutions,
  planRebase,
  type Resolutions,
  rebaseStore,
  resolutionsFor,
  unresolvedPaths,
} from "../src/features/editor/rebase";
import {
  changedFiles,
  createFile,
  createWorkingCopyStore,
  deleteFile,
  editFile,
  fileChanges,
  hasChanges,
  moveFile,
  recordRenamedKeys,
  type WorkingCopyStore,
} from "../src/features/editor/working-copy-store";

const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const NEXT = `9b31e07${"0".repeat(33)}`;

const SETTINGS = "c4visual.json";
const INTERFACES = "catalog/interfaces.c4v";
const SYSTEMS = "catalog/systems.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const O2C = "departments/vertrieb/order-to-cash.bpmn";

const BASE: Readonly<Record<string, string>> = {
  [SETTINGS]: '{ "dslVersion": "0" }\n',
  [INTERFACES]: 'interface angebot "Angebot" {\n  from crm\n  to erp\n}\n',
  [SYSTEMS]: 'system erp "ERP" {\n}\n',
  [VERTRIEB]: 'department vertrieb "Vertrieb" {\n}\n',
  [O2C]: '<definitions>\n  <task id="a" name="A"/>\n  <task id="b" name="B"/>\n</definitions>\n',
};

function workspace(commit: string, files: Readonly<Record<string, string>>): WorkspaceResponse {
  return {
    commit,
    files: Object.entries(files)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, content]) => ({ path, content })),
  };
}

const loaded = (): WorkingCopyStore => createWorkingCopyStore("main", workspace(COMMIT, BASE));

/** The new head: `BASE` with `changes` (a `null` deletes the path). */
function head(changes: Readonly<Record<string, string | null>>): WorkspaceResponse {
  const files: Record<string, string> = { ...BASE };
  for (const [path, content] of Object.entries(changes)) {
    if (content === null) delete files[path];
    else files[path] = content;
  }
  return workspace(NEXT, files);
}

function edited(store: WorkingCopyStore, edits: Readonly<Record<string, string>>) {
  return Object.entries(edits).reduce((next, [path, text]) => editFile(next, path, text), store);
}

const MINE_SYSTEMS = 'system erp "ERP" {\n  owner vertrieb\n}\n';
const THEIRS_SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n';
const THEIRS_INTERFACES =
  'interface angebot "Angebot" {\n  from crm\n  to erp\n  protocol rest\n}\n';
const MINE_VERTRIEB = 'department vertrieb "Vertrieb und Service" {\n}\n';

describe("planRebase: file classification", () => {
  test("changed only by me, only at the head, on both sides, and the same on both sides", () => {
    const store = edited(loaded(), {
      [SYSTEMS]: MINE_SYSTEMS,
      [VERTRIEB]: MINE_VERTRIEB,
      [SETTINGS]: '{ "dslVersion": "0", "name": "Muster" }\n',
    });
    const upstream = head({
      [SYSTEMS]: THEIRS_SYSTEMS,
      [INTERFACES]: THEIRS_INTERFACES,
      [SETTINGS]: '{ "dslVersion": "0", "name": "Muster" }\n',
    });

    const plan = planRebase(store, upstream);

    expect(plan.from).toBe(COMMIT);
    expect(plan.to).toBe(NEXT);
    // Sorted by path; the settings both sides changed alike no longer differ.
    expect(plan.files.map((file) => [file.path, file.change])).toEqual([
      [INTERFACES, "theirs"],
      [SYSTEMS, "conflict"],
      [VERTRIEB, "mine"],
    ]);
    expect(conflictsOf(plan)).toEqual([
      { path: SYSTEMS, change: "conflict", mine: MINE_SYSTEMS, theirs: THEIRS_SYSTEMS },
    ]);
  });

  test("new, deleted and moved files on either side", () => {
    let store = loaded();
    store = deleteFile(store, VERTRIEB);
    const create = createFile(store, "catalog/crm.c4v", 'system crm "CRM" {\n}\n');
    if (!create.ok) throw new Error(create.problem);
    const move = moveFile(create.store, INTERFACES, "catalog/flows.c4v");
    if (!move.ok) throw new Error(move.problem);
    store = move.store;
    const upstream = head({
      [SYSTEMS]: null,
      "catalog/mes.c4v": 'system mes "MES" {\n}\n',
      // Added on both sides with other texts: a conflict.
      "catalog/crm.c4v": 'system crm "CRM (neu)" {\n}\n',
      // Deleted by me, changed at the head: a conflict without a text of mine.
      [VERTRIEB]: MINE_VERTRIEB,
    });

    const plan = planRebase(store, upstream);

    expect(plan.files.map((file) => [file.path, file.change])).toEqual([
      ["catalog/crm.c4v", "conflict"],
      // A move is a deletion and a new file at the file level.
      ["catalog/flows.c4v", "mine"],
      [INTERFACES, "mine"],
      ["catalog/mes.c4v", "theirs"],
      [SYSTEMS, "theirs"],
      [VERTRIEB, "conflict"],
    ]);
    const deleted = plan.files.find((file) => file.path === VERTRIEB);
    expect(deleted).toMatchObject({ mine: undefined, theirs: MINE_VERTRIEB });
    expect(plan.files.find((file) => file.path === SYSTEMS)).toMatchObject({
      mine: BASE[SYSTEMS],
      theirs: undefined,
    });
  });

  test("a .bpmn changed on both sides is a conflict even when the edits do not overlap", () => {
    // Mine renames task a, theirs task b: two separate hunks, still one whole-file conflict.
    const mine = BASE[O2C]?.replace('name="A"', 'name="Angebot"') ?? "";
    const theirs = BASE[O2C]?.replace('name="B"', 'name="Bestellung"') ?? "";
    const plan = planRebase(edited(loaded(), { [O2C]: mine }), head({ [O2C]: theirs }));

    const [conflict] = conflictsOf(plan);
    expect(conflict).toMatchObject({ path: O2C, mine, theirs });
    if (conflict === undefined) throw new Error("no conflict");
    // Mine or theirs only, never edited or merged as text (ADR-0025), and no default.
    expect(resolutionsFor(conflict)).toEqual(["mine", "theirs"]);
    expect(defaultResolution(conflict)).toBeUndefined();
    expect(unresolvedPaths(plan, defaultResolutions(plan))).toEqual([O2C]);
    expect(unresolvedPaths(plan, { [O2C]: "edit" })).toEqual([O2C]);
    expect(unresolvedPaths(plan, { [O2C]: "theirs" })).toEqual([]);
  });

  test("what a conflict offers: the comparison where both sides have a text, as the default", () => {
    const store = deleteFile(edited(loaded(), { [SYSTEMS]: MINE_SYSTEMS }), VERTRIEB);
    const plan = planRebase(
      store,
      head({ [SYSTEMS]: THEIRS_SYSTEMS, [VERTRIEB]: MINE_VERTRIEB.replace("und", "&") }),
    );
    const conflict = (path: string) => {
      const file = conflictsOf(plan).find((each) => each.path === path);
      if (file === undefined) throw new Error(`no conflict ${path}`);
      return file;
    };
    const systems = conflict(SYSTEMS);
    const vertrieb = conflict(VERTRIEB);

    expect(resolutionsFor(systems)).toEqual(["mine", "theirs", "edit"]);
    expect(defaultResolution(systems)).toBe("edit");
    // Deleted on one side: nothing to compare.
    expect(resolutionsFor(vertrieb)).toEqual(["mine", "theirs"]);
    expect(defaultResolutions(plan)).toEqual({ [SYSTEMS]: "edit" });
    expect(unresolvedPaths(plan, defaultResolutions(plan))).toEqual([VERTRIEB]);
  });
});

describe("rebaseStore: resolution", () => {
  const store = edited(loaded(), {
    [SYSTEMS]: MINE_SYSTEMS,
    [VERTRIEB]: MINE_VERTRIEB,
  });
  const upstream = head({ [SYSTEMS]: THEIRS_SYSTEMS, [INTERFACES]: THEIRS_INTERFACES });

  test("the base becomes the new head; mine is kept, theirs taken over", () => {
    const { store: next, compare } = rebaseStore(store, upstream, { [SYSTEMS]: "mine" });

    expect(next.ref).toBe("main");
    expect(next.base).toBe(NEXT);
    expect(Object.fromEntries(next.baseFiles)).toEqual({
      ...BASE,
      [SYSTEMS]: THEIRS_SYSTEMS,
      [INTERFACES]: THEIRS_INTERFACES,
    });
    expect(next.files.get(INTERFACES)).toBe(THEIRS_INTERFACES);
    expect(next.files.get(VERTRIEB)).toBe(MINE_VERTRIEB);
    expect(next.files.get(SYSTEMS)).toBe(MINE_SYSTEMS);
    expect(compare).toEqual([]);
    // What a save sends now: my files against the new head, nothing of theirs undone.
    expect(fileChanges(next)).toEqual({
      upsert: [
        { path: SYSTEMS, content: MINE_SYSTEMS },
        { path: VERTRIEB, content: MINE_VERTRIEB },
      ],
      delete: [],
    });
    // The input stays as it was (Abbrechen keeps it).
    expect(store.base).toBe(COMMIT);
    expect(store.files.get(SYSTEMS)).toBe(MINE_SYSTEMS);
  });

  test("theirs drops my text of that file; edit keeps it and opens the comparison", () => {
    const theirs = rebaseStore(store, upstream, { [SYSTEMS]: "theirs" }).store;
    expect(theirs.files.get(SYSTEMS)).toBe(THEIRS_SYSTEMS);
    expect(changedFiles(theirs)).toEqual([{ path: VERTRIEB, change: "modified" }]);

    const edit = rebaseStore(store, upstream, { [SYSTEMS]: "edit" });
    expect(edit.store.files.get(SYSTEMS)).toBe(MINE_SYSTEMS);
    expect(edit.compare).toEqual([SYSTEMS]);
  });

  test("a conflict without a valid resolution keeps my text: nothing typed is lost", () => {
    const cases: readonly Resolutions[] = [{}, { [SYSTEMS]: "edit" }];
    for (const resolutions of cases) {
      const deleted = deleteFile(store, SYSTEMS);
      const { store: next, compare } = rebaseStore(deleted, upstream, resolutions);
      expect(next.files.has(SYSTEMS)).toBe(false);
      expect(compare).toEqual([]);
    }
    expect(rebaseStore(store, upstream, {}).store.files.get(SYSTEMS)).toBe(MINE_SYSTEMS);
  });

  test("deletions follow their side; moves still recorded at the new head; renamed keys stay", () => {
    const move = moveFile(store, VERTRIEB, "departments/vertrieb/organisation.c4v");
    if (!move.ok) throw new Error(move.problem);
    const renamed = recordRenamedKeys(move.store, {
      "element:erp": "element:erp_neu",
    } as Record<ElementKey, ElementKey>);
    const { store: next } = rebaseStore(renamed, head({ [INTERFACES]: null }), {});

    expect(next.files.has(INTERFACES)).toBe(false);
    expect(next.moves).toEqual({ [VERTRIEB]: "departments/vertrieb/organisation.c4v" });
    expect(next.renamedKeys).toEqual({ "element:erp": "element:erp_neu" });
    expect(changedFiles(next).map((file) => [file.path, file.change])).toEqual([
      [SYSTEMS, "modified"],
      ["departments/vertrieb/organisation.c4v", "moved"],
    ]);

    // The head deleted the moved file's loaded path: the move no longer holds, the file is new.
    const gone = rebaseStore(renamed, head({ [VERTRIEB]: null }), {}).store;
    expect(gone.moves).toEqual({});
    expect(changedFiles(gone).map((file) => [file.path, file.change])).toEqual([
      [SYSTEMS, "modified"],
      ["departments/vertrieb/organisation.c4v", "added"],
    ]);
  });

  test("taking every side of the head leaves nothing unsaved", () => {
    const { store: next } = rebaseStore(
      edited(loaded(), { [SYSTEMS]: MINE_SYSTEMS }),
      head({ [SYSTEMS]: THEIRS_SYSTEMS }),
      { [SYSTEMS]: "theirs" },
    );
    expect(hasChanges(next)).toBe(false);
  });
});
