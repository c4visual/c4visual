// The editor save's rules without the page: who saves where, the commitChanges, commitToProposal
// and createProposal bodies, the client's run of the write gate (diff, findings delta with renamed
// keys and moves) and the error mapping.
import { REFUSAL_REASONS, type RefInfo, type UserRole } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { type ElementKey, renamedKeysProblem } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { draftOf, readStoreChanges } from "../src/features/editor/editor-drafts";
import {
  answersStore,
  canPropose,
  canSave,
  changedSince,
  committedStore,
  createProposalRequest,
  EMPTY_SIDE,
  hasFileChanges,
  PROPOSAL_TITLE_MAX,
  proposalCommitRequest,
  proposalTitle,
  type SaveProblem,
  saveCheck,
  saveProblem,
  saveProblemParams,
  saveRequest,
  saveTarget,
  withCommitRenames,
} from "../src/features/editor/save";
import {
  createFile,
  createWorkingCopyStore,
  deleteFile,
  editFile,
  moveFile,
  recordRenamedKeys,
  type WorkingCopyStore,
  withChanges,
} from "../src/features/editor/working-copy-store";
import { HEAD_MISSING_KEY } from "../src/features/proposals/proposal-text";
import { createI18n } from "../src/i18n";
import { ApiRequestError } from "../src/lib/api";

const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const NEXT = `9b31e07${"0".repeat(33)}`;

/** A tiny workspace without findings: the actor uses the system, which a department owns. */
const FILES = [
  { path: "c4visual.json", content: '{ "dslVersion": "0" }\n' },
  { path: "catalog/actors.c4v", content: 'actor kunde "Kunde" {\n  uses erp\n}\n' },
  { path: "catalog/organization.c4v", content: 'company muster "Muster" {\n}\n' },
  { path: "catalog/systems.c4v", content: 'system erp "ERP" {\n  owner vertrieb\n}\n' },
  { path: "departments/vertrieb/vertrieb.c4v", content: 'department vertrieb "Vertrieb" {\n}\n' },
];

function loaded(commit: string | null = COMMIT): WorkingCopyStore {
  return createWorkingCopyStore("main", { commit, files: commit === null ? [] : FILES });
}

function created(store: WorkingCopyStore, path: string, content: string): WorkingCopyStore {
  const edit = createFile(store, path, content);
  if (!edit.ok) throw new Error(edit.problem);
  return edit.store;
}

async function compiled(store: WorkingCopyStore) {
  const result = await compile(store.files);
  return { model: result.model, diagnostics: result.diagnostics };
}

describe("canSave", () => {
  test("experts and admins on main, scenarios and proposals; nobody on tags or commit ids", () => {
    const roles: (UserRole | null | undefined)[] = [undefined, null, "viewer", "keyuser"];
    for (const role of roles) {
      expect(canSave(role, "main"), String(role)).toBe(false);
      expect(canSave(role, "proposal/12"), String(role)).toBe(false);
    }
    for (const role of ["expert", "admin"] as const) {
      expect(canSave(role, "main")).toBe(true);
      expect(canSave(role, "scenario/erp-2027")).toBe(true);
      expect(canSave(role, "proposal/12")).toBe(true);
      expect(canSave(role, "snapshot/2026-q3")).toBe(false);
      expect(canSave(role, COMMIT)).toBe(false);
    }
  });
});

describe("saveTarget", () => {
  const info = (name: string, proposal?: RefInfo["proposal"]): RefInfo => ({
    name,
    kind: "proposal",
    commit: COMMIT,
    committedAt: "2026-11-04T18:40:53.000Z",
    author: "Anna Weiß",
    ...(proposal === undefined ? {} : { proposal }),
  });

  test("main and scenarios are branches: commitChanges, and a proposal against them", () => {
    expect(saveTarget("expert", "main", undefined)).toEqual({ kind: "branch", ref: "main" });
    expect(saveTarget("admin", "scenario/erp-2027", [])).toEqual({
      kind: "branch",
      ref: "scenario/erp-2027",
    });
  });

  test("a proposal ref saves on its number: the ref list's, else the one in proposal/<n>", () => {
    expect(saveTarget("expert", "proposal/12", undefined)).toEqual({
      kind: "proposal",
      ref: "proposal/12",
      number: 12,
    });
    const refs = [info("proposal/neue-schnittstelle", { number: 14, title: "Schnittstelle" })];
    expect(saveTarget("expert", "proposal/neue-schnittstelle", refs)).toEqual({
      kind: "proposal",
      ref: "proposal/neue-schnittstelle",
      number: 14,
    });
    // A pushed slug without a registered proposal has no number to save on.
    expect(saveTarget("expert", "proposal/entwurf", [info("proposal/entwurf")])).toBeUndefined();
    expect(saveTarget("expert", "proposal/entwurf", undefined)).toBeUndefined();
  });

  test("nothing for keyusers and viewers, snapshots and commit ids", () => {
    expect(saveTarget("keyuser", "main", undefined)).toBeUndefined();
    expect(saveTarget("viewer", "proposal/12", undefined)).toBeUndefined();
    expect(saveTarget("expert", "snapshot/2026-q3", undefined)).toBeUndefined();
    expect(saveTarget("expert", COMMIT, undefined)).toBeUndefined();
  });

  test("“Als Vorschlag speichern” only on a branch with a commit", () => {
    const store = loaded();
    expect(canPropose({ kind: "branch", ref: "main" }, store)).toBe(true);
    expect(canPropose({ kind: "branch", ref: "main" }, loaded(null))).toBe(false);
    expect(canPropose({ kind: "proposal", ref: "proposal/12", number: 12 }, store)).toBe(false);
  });
});

describe("saveRequest", () => {
  test("the FileChanges on the loaded commit, origin editor, the trimmed message", () => {
    const store = editFile(loaded(), "catalog/systems.c4v", 'system erp "ERP 2"\n');
    expect(hasFileChanges(store)).toBe(true);
    expect(saveRequest(store, "  Name  ")).toEqual({
      expectedParent: COMMIT,
      changes: {
        upsert: [{ path: "catalog/systems.c4v", content: 'system erp "ERP 2"\n' }],
        delete: [],
      },
      origin: "editor",
      message: "Name",
    });
  });

  test("renamed keys go along; an empty message and no renamed keys are left out", () => {
    const renamed = recordRenamedKeys(
      editFile(loaded(), "catalog/systems.c4v", 'system sap "ERP"\n'),
      { "element:erp": "element:sap" } as Record<ElementKey, ElementKey>,
    );
    expect(saveRequest(renamed, " ")).toEqual({
      expectedParent: COMMIT,
      changes: {
        upsert: [{ path: "catalog/systems.c4v", content: 'system sap "ERP"\n' }],
        delete: [],
      },
      origin: "editor",
      renamedKeys: { "element:erp": "element:sap" },
    });
    expect(Object.keys(saveRequest(loaded(), ""))).toEqual(["expectedParent", "changes", "origin"]);
  });

  test("an empty main saves with expectedParent null", () => {
    const store = created(loaded(null), "c4visual.json", '{ "dslVersion": "0" }\n');
    expect(saveRequest(store, "").expectedParent).toBeNull();
    expect(hasFileChanges(loaded(null))).toBe(false);
  });
});

describe("proposalCommitRequest", () => {
  test("the FileChanges on the loaded head, origin editor, the trimmed message", () => {
    const store = editFile(loaded(), "catalog/systems.c4v", 'system erp "ERP 2"\n');
    expect(proposalCommitRequest(store, "  Name  ")).toEqual({
      expectedHead: COMMIT,
      changes: {
        upsert: [{ path: "catalog/systems.c4v", content: 'system erp "ERP 2"\n' }],
        delete: [],
      },
      origin: "editor",
      message: "Name",
    });
    expect(Object.keys(proposalCommitRequest(store, " "))).toEqual([
      "expectedHead",
      "changes",
      "origin",
    ]);
  });
});

describe("saves after a move of an edited file (movedPaths)", () => {
  const MOVED = "catalog/it/systems.c4v";
  const BROKEN = 'system erp "ERP" {\n  owner einkauf\n}\n';
  const EDITED = 'system erp "ERP 2" {\n  owner einkauf\n}\n';

  test("every save body carries the recorded move, and the save check counts it", async () => {
    // The loaded commit has an error already: the system's owner is no department.
    const store = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: FILES.map((file) =>
        file.path === "catalog/systems.c4v" ? { ...file, content: BROKEN } : file,
      ),
    });
    const move = moveFile(store, "catalog/systems.c4v", MOVED);
    if (!move.ok) throw new Error(move.problem);
    const edited = editFile(move.store, MOVED, EDITED);
    const before = await compiled(store);
    const after = await compiled(edited);
    expect(before.diagnostics.some((finding) => finding.severity === "error")).toBe(true);
    // The inherited error stays inherited at the new path, as the server's gate counts it.
    expect(saveCheck(before, after, edited).blocked).toBe(false);
    expect(saveCheck(before, after, { ...edited, moves: {} }).blocked).toBe(true);

    const movedPaths = { "catalog/systems.c4v": MOVED };
    expect(saveRequest(edited, "").movedPaths).toEqual(movedPaths);
    expect(proposalCommitRequest(edited, "").movedPaths).toEqual(movedPaths);
    expect(createProposalRequest(edited, "main", "", "Fallback").movedPaths).toEqual(movedPaths);
    // No move recorded: the bodies leave the field out.
    expect(Object.keys(saveRequest(editFile(store, "catalog/systems.c4v", EDITED), ""))).toEqual([
      "expectedParent",
      "changes",
      "origin",
    ]);
  });
});

describe("proposal saves after a rename (renamedKeys)", () => {
  const KUNDIN = 'actor kundin "Kunde" {\n  uses erp\n}\n';

  test("createProposal and commitToProposal carry the keys the server's gate maps through", async () => {
    // The loaded commit has an error already: the actor uses a system that does not exist.
    const store = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: FILES.map((file) =>
        file.path === "catalog/systems.c4v" ? { ...file, content: "// gone\n" } : file,
      ),
    });
    const renamed = recordRenamedKeys(editFile(store, "catalog/actors.c4v", KUNDIN), {
      "element:kunde": "element:kundin",
    } as Record<ElementKey, ElementKey>);
    // The dialog's 'Keine neuen Fehler' holds only with the keys, so the server needs them too.
    const before = await compiled(store);
    const after = await compiled(renamed);
    expect(saveCheck(before, after, renamed).blocked).toBe(false);
    expect(saveCheck(before, after, { ...renamed, renamedKeys: {} }).blocked).toBe(true);

    const renamedKeys = { "element:kunde": "element:kundin" };
    expect(createProposalRequest(renamed, "main", "Kundin", "Fallback")).toEqual({
      title: "Kundin",
      target: "main",
      baseCommit: COMMIT,
      changes: { upsert: [{ path: "catalog/actors.c4v", content: KUNDIN }], delete: [] },
      origin: "editor",
      renamedKeys,
      message: "Kundin",
    });
    expect(proposalCommitRequest(renamed, "")).toEqual({
      expectedHead: COMMIT,
      changes: { upsert: [{ path: "catalog/actors.c4v", content: KUNDIN }], delete: [] },
      origin: "editor",
      renamedKeys,
    });
  });

  test("a rename of an element the working copy created stays out of the bodies", async () => {
    // A new system, renamed with F2 before the save: the loaded commit never declared it.
    const store = loaded();
    const added = created(store, "catalog/neu.c4v", 'system neu "Neu"\n');
    const newOnly = recordRenamedKeys(editFile(added, "catalog/neu.c4v", 'system neu2 "Neu"\n'), {
      "element:neu": "element:neu2",
    } as Record<ElementKey, ElementKey>);
    const renamed = recordRenamedKeys(newOnly, {
      "element:kunde": "element:kundin",
    } as Record<ElementKey, ElementKey>);
    const both = editFile(renamed, "catalog/actors.c4v", KUNDIN);
    const before = await compiled(store);
    const after = await compiled(both);
    // Sent as is, the server would refuse the new system's pair.
    expect(renamedKeysProblem(before.model, after.model, both.renamedKeys)?.check).toBe(
      "from-not-declared",
    );
    const sent = withCommitRenames(both, before.model);
    expect(sent.renamedKeys).toEqual({ "element:kunde": "element:kundin" });
    expect(renamedKeysProblem(before.model, after.model, sent.renamedKeys)).toBeUndefined();
    expect(saveRequest(sent, "").renamedKeys).toEqual({ "element:kunde": "element:kundin" });
    // Only the new system renamed: no keys at all.
    const only = withCommitRenames(newOnly, before.model);
    expect(saveRequest(only, "")).not.toHaveProperty("renamedKeys");
    // Every pair a rename of the commit's elements: the same store.
    expect(withCommitRenames(sent, before.model)).toBe(sent);
  });

  test("without renamed keys both bodies leave the field out", () => {
    const store = editFile(loaded(), "catalog/systems.c4v", 'system erp "ERP 2"\n');
    expect(createProposalRequest(store, "main", "x", "y")).not.toHaveProperty("renamedKeys");
    expect(proposalCommitRequest(store, "x")).not.toHaveProperty("renamedKeys");
  });
});

describe("createProposalRequest", () => {
  const store = editFile(loaded(), "catalog/systems.c4v", 'system erp "ERP 2"\n');
  const changes = {
    upsert: [{ path: "catalog/systems.c4v", content: 'system erp "ERP 2"\n' }],
    delete: [],
  };

  test("the message is title and commit message; the base is the loaded commit", () => {
    expect(createProposalRequest(store, "main", "  ERP umbenannt ", "Fallback")).toEqual({
      title: "ERP umbenannt",
      target: "main",
      baseCommit: COMMIT,
      changes,
      origin: "editor",
      message: "ERP umbenannt",
    });
  });

  test("without a message the fallback title, and the server's default commit message", () => {
    expect(createProposalRequest(store, "scenario/erp-2027", "", "Änderung an x")).toEqual({
      title: "Änderung an x",
      target: "scenario/erp-2027",
      baseCommit: COMMIT,
      changes,
      origin: "editor",
    });
  });

  test("a short message with an s or several lines is no description", () => {
    const request = createProposalRequest(store, "main", "Schnittstelle ergänzt", "Fallback");
    expect(request).not.toHaveProperty("description");
    expect(request.title).toBe("Schnittstelle ergänzt");
    const lines = createProposalRequest(store, "main", "Schnittstelle\n  ergänzt", "Fallback");
    expect(lines).not.toHaveProperty("description");
    expect(lines.title).toBe("Schnittstelle ergänzt");
    expect(lines.message).toBe("Schnittstelle\n  ergänzt");
  });

  test("a long message is cut for the title and kept whole as the description", () => {
    const message = `${"Schnittstelle ".repeat(12)}dokumentiert`;
    const request = createProposalRequest(store, "main", message, "Fallback");
    expect(request.title).toHaveLength(PROPOSAL_TITLE_MAX);
    expect(request.title.endsWith("…")).toBe(true);
    expect(request.description).toBe(message);
    expect(request.message).toBe(message);
  });

  test("an empty main has no commit to propose on", () => {
    expect(() => createProposalRequest(loaded(null), "main", "", "x")).toThrow();
  });
});

describe("proposalTitle", () => {
  test("one line, at most 120 code units, never a broken surrogate pair", () => {
    expect(proposalTitle(" a \t b ", "x")).toBe("a b");
    expect(proposalTitle("   ", "Änderungen an 2 Dateien")).toBe("Änderungen an 2 Dateien");
    expect(proposalTitle("x".repeat(120), "")).toBe("x".repeat(120));
    expect(proposalTitle("x".repeat(121), "")).toBe(`${"x".repeat(119)}…`);
    // The 119th code unit is the first half of an emoji: the pair goes as a whole.
    expect(proposalTitle(`${"x".repeat(118)}\u{1F642}\u{1F642}`, "")).toBe(`${"x".repeat(118)}…`);
  });
});

describe("saveCheck", () => {
  test("the semantic diff and the findings delta; a new error blocks", async () => {
    const store = loaded();
    const before = await compiled(store);
    // A new system nobody uses: C4V-SYS-002, an info, which does not block.
    const added = created(store, "catalog/crm.c4v", 'system crm "CRM" {\n  owner vertrieb\n}\n');
    const ok = saveCheck(before, await compiled(added), added);
    expect(ok.diff.added.map((entry) => entry.key)).toEqual(["element:crm"]);
    expect(ok.blocked).toBe(false);

    // The actor's `uses erp` no longer resolves: C4V-REF-001, an error the base lacks.
    const broken = editFile(store, "catalog/systems.c4v", "// gone\n");
    const refused = saveCheck(before, await compiled(broken), broken);
    expect(refused.diff.removed.map((entry) => entry.key)).toEqual(["element:erp"]);
    expect(refused.delta.introduced.map((diagnostic) => diagnostic.code)).toContain("C4V-REF-001");
    expect(refused.blocked).toBe(true);
  });

  test("an inherited error does not block, also when its element is renamed with renamedKeys", async () => {
    const base = loaded();
    const broken = editFile(base, "catalog/systems.c4v", "// gone\n");
    // The loaded commit has the error already (the actor uses a missing system).
    const store = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: [...broken.files].map(([path, content]) => ({ path, content })),
    });
    const before = await compiled(store);
    const renamed = recordRenamedKeys(
      editFile(store, "catalog/actors.c4v", 'actor kundin "Kunde" {\n  uses erp\n}\n'),
      { "element:kunde": "element:kundin" } as Record<ElementKey, ElementKey>,
    );
    const after = await compiled(renamed);
    expect(saveCheck(before, after, renamed).blocked).toBe(false);
    expect(saveCheck(before, after, { ...renamed, renamedKeys: {} }).blocked).toBe(true);
  });

  test("a moved file keeps its findings: the delta maps them through the move", async () => {
    const base = editFile(loaded(), "catalog/systems.c4v", "// gone\n");
    const store = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: [...base.files].map(([path, content]) => ({ path, content })),
    });
    const before = await compiled(store);
    const edit = moveFile(store, "catalog/actors.c4v", "catalog/people/actors.c4v");
    if (!edit.ok) throw new Error(edit.problem);
    const check = saveCheck(before, await compiled(edit.store), edit.store);
    expect(check.delta).toEqual({ introduced: [], resolved: [] });
    expect(check.blocked).toBe(false);
  });

  test("a delete plus a new file with the same text is a move, recorded or not", async () => {
    const base = editFile(loaded(), "catalog/systems.c4v", "// gone\n");
    const store = createWorkingCopyStore("main", {
      commit: COMMIT,
      files: [...base.files].map(([path, content]) => ({ path, content })),
    });
    const before = await compiled(store);
    // The actor's file carries the inherited error; delete it and paste its text at a new path.
    const text = store.files.get("catalog/actors.c4v") ?? "";
    const recreated = created(deleteFile(store, "catalog/actors.c4v"), "catalog/people.c4v", text);
    expect(recreated.moves).toEqual({});
    const check = saveCheck(before, await compiled(recreated), recreated);
    expect(check.delta).toEqual({ introduced: [], resolved: [] });
    expect(check.blocked).toBe(false);
  });

  test("an F2 rename with renamedKeys is one changed element, without them a removal and an addition", async () => {
    const store = loaded();
    const before = await compiled(store);
    const renamed = recordRenamedKeys(
      editFile(store, "catalog/actors.c4v", 'actor kundin "Kunde" {\n  uses erp\n}\n'),
      { "element:kunde": "element:kundin" } as Record<ElementKey, ElementKey>,
    );
    const after = await compiled(renamed);
    const check = saveCheck(before, after, renamed);
    expect(check.diff.added).toEqual([]);
    expect(check.diff.removed).toEqual([]);
    expect(check.diff.changed.map((entry) => entry.key)).toEqual(["element:kundin"]);
    expect(check.diff.changed[0]?.fields).toContainEqual({
      type: "value",
      path: ["key"],
      before: "element:kunde",
      after: "element:kundin",
    });
    const plain = saveCheck(before, after, { ...renamed, renamedKeys: {} });
    expect(plain.diff.added.map((entry) => entry.key)).toEqual(["element:kundin"]);
    expect(plain.diff.removed.map((entry) => entry.key)).toEqual(["element:kunde"]);
  });

  test("against an empty main every element is new", async () => {
    const store = created(
      created(loaded(null), "c4visual.json", '{ "dslVersion": "0" }\n'),
      "catalog/systems.c4v",
      'system erp "ERP"\n',
    );
    const check = saveCheck(EMPTY_SIDE, await compiled(store), store);
    expect(check.diff.added.map((entry) => entry.key)).toEqual(["element:erp"]);
    expect(check.diff.removed).toEqual([]);
  });
});

describe("committedStore", () => {
  test("the saved files become the loaded ones at the new commit; later edits stay unsaved", () => {
    const edit = moveFile(
      recordRenamedKeys(editFile(loaded(), "catalog/systems.c4v", 'system erp "ERP 2"\n'), {
        "element:erp": "element:sap",
      } as Record<ElementKey, ElementKey>),
      "catalog/actors.c4v",
      "catalog/people.c4v",
    );
    if (!edit.ok) throw new Error(edit.problem);
    const saved = edit.store;
    const after = committedStore(saved, saved, NEXT);
    expect(after).toMatchObject({ ref: "main", base: NEXT, moves: {}, renamedKeys: {} });
    expect(after.baseFiles).toBe(saved.files);
    expect(hasFileChanges(after)).toBe(false);

    const later = editFile(saved, "catalog/systems.c4v", 'system erp "ERP 3"\n');
    const kept = committedStore(later, saved, NEXT);
    expect(saveRequest(kept, "").changes).toEqual({
      upsert: [{ path: "catalog/systems.c4v", content: 'system erp "ERP 3"\n' }],
      delete: [],
    });
    expect(saveRequest(kept, "").expectedParent).toBe(NEXT);
  });

  test("renames recorded after the submit stay, chained onto the saved ones", () => {
    const keys = (entries: Record<string, string>) => entries as Record<ElementKey, ElementKey>;
    const saved = recordRenamedKeys(loaded(), keys({ "element:erp": "element:sap" }));
    // After the submit: the saved rename goes on (sap → s4), and another key is renamed.
    const later = recordRenamedKeys(
      saved,
      keys({ "element:sap": "element:s4", "actor:kunde": "actor:client" }),
    );
    expect(committedStore(later, saved, NEXT).renamedKeys).toEqual({
      "actor:kunde": "actor:client",
      "element:sap": "element:s4",
    });
    // Renamed back after the submit: the new commit's key goes back to the old one.
    const back = recordRenamedKeys(saved, keys({ "element:sap": "element:erp" }));
    expect(committedStore(back, saved, NEXT).renamedKeys).toEqual({
      "element:sap": "element:erp",
    });
    // Nothing after the submit: nothing to record.
    expect(committedStore(saved, saved, NEXT).renamedKeys).toEqual({});
  });

  test("moves made after the submit stay, from the file's path in the new commit", () => {
    const move = (store: WorkingCopyStore, from: string, to: string) => {
      const edit = moveFile(store, from, to);
      if (!edit.ok) throw new Error(edit.problem);
      return edit.store;
    };
    const saved = move(loaded(), "catalog/actors.c4v", "catalog/people.c4v");
    // After the submit: the moved file moves on, another file moves.
    const later = move(
      move(saved, "catalog/people.c4v", "catalog/persons.c4v"),
      "catalog/systems.c4v",
      "catalog/it.c4v",
    );
    const after = committedStore(later, saved, NEXT);
    expect(after.moves).toEqual({
      "catalog/people.c4v": "catalog/persons.c4v",
      "catalog/systems.c4v": "catalog/it.c4v",
    });
    expect(saveRequest(after, "").movedPaths).toEqual(after.moves);
    // Moved back after the submit: from the new commit's path back to the old one.
    const back = move(saved, "catalog/people.c4v", "catalog/actors.c4v");
    expect(committedStore(back, saved, NEXT).moves).toEqual({
      "catalog/people.c4v": "catalog/actors.c4v",
    });
    // Nothing after the submit: no moves.
    expect(committedStore(saved, saved, NEXT).moves).toEqual({});
  });

  describe("a file the save added, moved and edited after the submit", () => {
    const BROKEN = 'system erp "ERP" {\n  owner einkauf\n}\n';
    const EDITED = 'system erp "ERP 2" {\n  owner einkauf\n}\n';
    const ADDED = "catalog/erp.c4v";
    const MOVED = "catalog/it/erp.c4v";
    // The loaded commit has an error already (the owner is no department); the save in flight
    // carries its text into a new file (a delete and a new file of the same text).
    const broken = (): WorkingCopyStore =>
      deleteFile(
        createWorkingCopyStore("main", {
          commit: COMMIT,
          files: FILES.map((file) =>
            file.path === "catalog/systems.c4v" ? { ...file, content: BROKEN } : file,
          ),
        }),
        "catalog/systems.c4v",
      );

    /** The commit of `saved` with the file moved and edited after the submit; the next save's gate. */
    async function nextSave(saved: WorkingCopyStore) {
      // After the submit: the new file moves and is edited.
      const move = moveFile(saved, ADDED, MOVED);
      if (!move.ok) throw new Error(move.problem);
      const later = editFile(move.store, MOVED, EDITED);
      const after = committedStore(later, saved, NEXT);
      expect(after.moves).toEqual({ [ADDED]: MOVED });
      expect(saveRequest(after, "").movedPaths).toEqual({ [ADDED]: MOVED });
      // The next save, against the new commit (the saved files): the error stays inherited.
      const before = await compiled(saved);
      const next = await compiled(after);
      expect(before.diagnostics.some((finding) => finding.severity === "error")).toBe(true);
      expect(saveCheck(before, next, after).blocked).toBe(false);
      expect(saveCheck(before, next, { ...after, moves: {} }).blocked).toBe(true);
    }

    test("the next save's gate pairs it", async () => {
      await nextSave(created(broken(), ADDED, BROKEN));
    });

    test("also after a temporary file at its path was created and deleted before", async () => {
      const temporary = deleteFile(created(broken(), ADDED, "// tmp\n"), ADDED);
      await nextSave(created(temporary, ADDED, BROKEN));
    });

    test("also after a temporary file at its path was moved away and deleted before", async () => {
      const moved = moveFile(created(broken(), ADDED, "// tmp\n"), ADDED, "catalog/tmp.c4v");
      if (!moved.ok) throw new Error(moved.problem);
      await nextSave(created(deleteFile(moved.store, "catalog/tmp.c4v"), ADDED, BROKEN));
    });

    test("also when it was restored from a browser draft before the save started", async () => {
      const work = created(broken(), ADDED, BROKEN);
      // The draft as the browser keeps it (plain data), opened on the same commit again.
      const stored = JSON.parse(JSON.stringify(draftOf("u-dirk", work, new Date()))) as {
        changes: unknown;
      };
      const changes = readStoreChanges(stored.changes);
      if (changes === undefined) throw new Error("the draft's changes did not read");
      const reopened = withChanges(
        createWorkingCopyStore("main", {
          commit: COMMIT,
          files: [...work.baseFiles].map(([path, content]) => ({ path, content })),
        }),
        changes,
      );
      expect(reopened.files).toEqual(work.files);
      await nextSave(reopened);
    });
  });

  test("a new file's moves follow its own id; another file at its path is not it", () => {
    const move = (store: WorkingCopyStore, from: string, to: string) => {
      const edit = moveFile(store, from, to);
      if (!edit.ok) throw new Error(edit.problem);
      return edit.store;
    };
    // Created and moved before the submit, moved on after it: from the saved path.
    const saved = move(created(loaded(), "catalog/a.c4v", "x"), "catalog/a.c4v", "catalog/b.c4v");
    expect(
      committedStore(move(saved, "catalog/b.c4v", "catalog/c.c4v"), saved, NEXT).moves,
    ).toEqual({ "catalog/b.c4v": "catalog/c.c4v" });
    // Moved back to where it was created after the submit.
    expect(
      committedStore(move(saved, "catalog/b.c4v", "catalog/a.c4v"), saved, NEXT).moves,
    ).toEqual({ "catalog/b.c4v": "catalog/a.c4v" });
    // Created after the submit and moved: still a new file, no move of the new commit.
    const fresh = move(created(saved, "catalog/n.c4v", "y"), "catalog/n.c4v", "catalog/m.c4v");
    expect(committedStore(fresh, saved, NEXT).moves).toEqual({});
    // The saved file moves away, another new file takes its old path and moves: only the first
    // is a move of the new commit; the second stays new.
    const reused = move(
      created(move(saved, "catalog/b.c4v", "catalog/c.c4v"), "catalog/a.c4v", "z"),
      "catalog/a.c4v",
      "catalog/d.c4v",
    );
    expect(committedStore(reused, saved, NEXT).moves).toEqual({ "catalog/b.c4v": "catalog/c.c4v" });
    // Deleted after the submit, another new file at its path moved: no move from the saved path.
    const replaced = move(
      created(deleteFile(saved, "catalog/b.c4v"), "catalog/b.c4v", "w"),
      "catalog/b.c4v",
      "catalog/e.c4v",
    );
    expect(committedStore(replaced, saved, NEXT).moves).toEqual({});
  });
});

describe("a save's late answer", () => {
  test("answersStore: the same ref and loaded commit; another ref or a rebase does not", () => {
    const saved = editFile(loaded(), "catalog/systems.c4v", 'system erp "ERP 2"\n');
    expect(answersStore(saved, saved)).toBe(true);
    expect(answersStore(editFile(saved, "catalog/actors.c4v", "x\n"), saved)).toBe(true);
    expect(answersStore(undefined, saved)).toBe(false);
    // The editor switched to another ref meanwhile.
    const other = createWorkingCopyStore("scenario/ziel", { commit: COMMIT, files: FILES });
    expect(answersStore(other, saved)).toBe(false);
    // The working copy was rebased onto a newer head meanwhile.
    expect(answersStore({ ...saved, base: NEXT }, saved)).toBe(false);
  });

  test("changedSince: a text, a new, a deleted or a moved file; renamed keys alone do not", () => {
    const saved = editFile(loaded(), "catalog/systems.c4v", 'system erp "ERP 2"\n');
    expect(changedSince(saved, saved)).toBe(false);
    expect(changedSince({ ...saved }, saved)).toBe(false);
    const later = editFile(saved, "catalog/systems.c4v", 'system erp "ERP 3"\n');
    expect(changedSince(later, saved)).toBe(true);
    expect(changedSince(created(saved, "catalog/more.c4v", ""), saved)).toBe(true);
    expect(changedSince(deleteFile(saved, "catalog/actors.c4v"), saved)).toBe(true);
    const moved = moveFile(saved, "catalog/actors.c4v", "catalog/people.c4v");
    if (!moved.ok) throw new Error(moved.problem);
    expect(changedSince(moved.store, saved)).toBe(true);
    const renamed = recordRenamedKeys(saved, {
      "element:erp": "element:sap",
    } as Record<ElementKey, ElementKey>);
    expect(changedSince(renamed, saved)).toBe(false);
  });
});

describe("saveProblem", () => {
  function error(code: string, status: number, details?: unknown) {
    return new ApiRequestError(code as never, status, code, details);
  }

  test("ref_changed starts the rebase flow, with the commit the ref is at", () => {
    expect(
      saveProblem(error("ref_changed", 409, { expected: COMMIT, actual: NEXT }), "main"),
    ).toEqual({
      key: "editor.save.errors.refChanged",
      params: { ref: "main" },
      refChanged: { actual: NEXT },
    });
    expect(saveProblem(error("ref_changed", 409), "main").refChanged).toEqual({ actual: null });
  });

  test("proposal_changed is the same reload on a proposal; not found and closed get texts", () => {
    expect(
      saveProblem(
        error("proposal_changed", 409, { expected: COMMIT, actual: NEXT }),
        "proposal/12",
      ),
    ).toEqual({
      key: "editor.save.errors.refChanged",
      params: { ref: "proposal/12" },
      refChanged: { actual: NEXT },
    });
    expect(saveProblem(error("proposal_not_found", 404), "proposal/12")).toEqual({
      key: "editor.save.errors.proposalNotFound",
      params: { ref: "proposal/12" },
    });
    expect(saveProblem(error("proposal_not_open", 409), "proposal/12")).toEqual({
      key: "editor.save.errors.proposalNotOpen",
      params: { ref: "proposal/12" },
    });
  });

  test("proposal_head_missing: the proposals' restore note, no reload", () => {
    const found = saveProblem(error("proposal_head_missing", 404), "proposal/12");
    expect(found).toEqual({ key: HEAD_MISSING_KEY, params: {} });
    // Reloading cannot bring the head back: no rebase flow starts.
    expect(found.refChanged).toBeUndefined();
  });

  test("compile_errors carries the server's new errors", () => {
    const introduced = [{ code: "C4V-REF-001", severity: "error", params: {} }];
    expect(saveProblem(error("compile_errors", 422, { introduced }), "main")).toEqual({
      key: "editor.save.errors.compileErrors",
      params: {},
      introduced,
    });
    expect(saveProblem(error("compile_errors", 422), "main").introduced).toEqual([]);
  });

  // Every reason `authorizeChange` gives (ADR-0021) has its own text in both languages, in
  // the upload dialog's words (its token-scope and department texts as they are).
  describe("a 403 forbidden names its reason", () => {
    const text = (locale: "de" | "en", problem: SaveProblem) => {
      const i18n = createI18n(locale);
      return i18n.t(
        problem.key,
        saveProblemParams(problem, (key) => i18n.t(key)),
      );
    };
    const cases: readonly [string, unknown, string, string, string][] = [
      [
        "role",
        { reason: "role" },
        "main",
        "Ihre Rolle erlaubt das Speichern in main nicht.",
        "Your role does not allow saving to main.",
      ],
      [
        "role, onto a proposal",
        { reason: "role" },
        "proposal/4",
        "Änderungen zu proposal/4 fügen nur die Autorin oder der Autor des Vorschlags und die IT hinzu.",
        "Only the proposal's author and IT add changes to proposal/4.",
      ],
      [
        "department",
        { reason: "department" },
        "main",
        "Einige Dateien liegen außerhalb Ihrer Bereiche. Als Key-User senden Sie nur Dateien Ihrer Abteilungen (departments/…).",
        "Some files lie outside your areas. As a key user you send only files of your departments (departments/…).",
      ],
      [
        "token-scope",
        { reason: "token-scope", scope: "commit" },
        "main",
        "Ihrem API-Token fehlt dafür die Berechtigung „Ändern“.",
        "Your API token lacks the permission “Commit” for this.",
      ],
      [
        "a missing scope from the access hook",
        { scope: "propose" },
        "scenario/erp-2027",
        "Ihrem API-Token fehlt dafür die Berechtigung „Vorschlagen“.",
        "Your API token lacks the permission “Propose” for this.",
      ],
      [
        "ref",
        { reason: "ref" },
        "snapshot/v1",
        "snapshot/v1 nimmt dieses Speichern nicht an. Änderungen gehen nach main, in ein Szenario oder als weiterer Stand in einen offenen Vorschlag.",
        "snapshot/v1 does not take this save. Changes go to main, to a scenario or, as one more version, to an open proposal.",
      ],
      [
        "path",
        { reason: "path" },
        "main",
        "Ein Pfad der Änderungen liegt außerhalb des Workspace.",
        "A path of the changes lies outside the workspace.",
      ],
      [
        "transport",
        { reason: "transport" },
        "main",
        "Über diesen Zugang ist das Speichern nicht erlaubt.",
        "Saving is not allowed over this access.",
      ],
      [
        "no reason (the route's role)",
        undefined,
        "main",
        "Sie dürfen in main nicht speichern.",
        "You may not save to main.",
      ],
      [
        "an unknown reason",
        { reason: "something-new" },
        "main",
        "Sie dürfen in main nicht speichern.",
        "You may not save to main.",
      ],
    ];
    test.each(cases)("%s", (_name, details, ref, de, en) => {
      const problem = saveProblem(error("forbidden", 403, details), ref);
      expect(text("de", problem)).toBe(de);
      expect(text("en", problem)).toBe(en);
    });

    test("every reason of the contract has a text of its own", () => {
      const keys = REFUSAL_REASONS.map(
        (reason) => saveProblem(error("forbidden", 403, { reason }), "main").key,
      );
      expect(new Set(keys).size).toBe(REFUSAL_REASONS.length);
      expect(keys).not.toContain("editor.save.errors.forbidden");
    });
  });

  test("a missing ref, invalid_changes per reason, 413 per limit, the rest", () => {
    const key = (value: unknown) => saveProblem(value, "main").key;
    expect(key(error("ref_not_found", 404))).toBe("editor.save.errors.refNotFound");
    const reasons = {
      "no-changes": "noChanges",
      "duplicate-path": "duplicatePath",
      "unsafe-path": "unsafePath",
      "not-workspace-file": "notWorkspaceFile",
      "missing-delete": "missingDelete",
      "base-not-on-target": "invalidChanges",
      "up-to-date": "noChanges",
      "not-unicode": "notUnicode",
      "invalid-renamed-key": "invalidRenamedKey",
      "invalid-moved-path": "invalidMovedPath",
      "document-too-large": "documentTooLarge",
    };
    for (const [reason, text] of Object.entries(reasons)) {
      expect(key(error("invalid_changes", 422, { reason, path: "a/b.c4v" }))).toBe(
        `editor.save.errors.${text}`,
      );
    }
    expect(
      saveProblem(error("invalid_changes", 422, { reason: "unsafe-path", path: "../x" }), "main")
        .params,
    ).toEqual({ ref: "main", path: "../x" });
    expect(key(error("invalid_changes", 422, { reason: "unknown" }))).toBe(
      "editor.save.errors.invalidChanges",
    );
    // A client rename the server does not take names the pair; onto a key the loaded
    // commit still declares, the message says to save in two steps.
    const renamed = { reason: "invalid-renamed-key", from: "element:a", to: "element:b" };
    expect(
      saveProblem(
        error("invalid_changes", 422, { ...renamed, check: "from-still-declared" }),
        "main",
      ),
    ).toEqual({
      key: "editor.save.errors.invalidRenamedKey",
      params: { ref: "main", path: "", from: "element:a", to: "element:b" },
    });
    expect(key(error("invalid_changes", 422, { ...renamed, check: "to-declared-before" }))).toBe(
      "editor.save.errors.renamedKeyTaken",
    );
    expect(
      saveProblem(
        error("payload_too_large", 413, {
          limit: "maxBytes",
          maxBytes: 20 * 1024 * 1024,
          maxFiles: 2000,
        }),
        "main",
      ),
    ).toEqual({ key: "editor.save.errors.tooLargeBytes", params: { max: 20 } });
    expect(
      saveProblem(
        error("payload_too_large", 413, { limit: "maxFiles", maxBytes: 1024, maxFiles: 2000 }),
        "main",
      ),
    ).toEqual({ key: "editor.save.errors.tooManyFiles", params: { max: 2000 } });
    // Fastify's body limit answers 413 without the size check's details.
    expect(key(error("payload_too_large", 413))).toBe("editor.save.errors.tooLarge");
    expect(key(error("network_error", 0))).toBe("editor.save.errors.network");
    expect(key(error("internal_error", 500))).toBe("editor.save.errors.failed");
    expect(key(new Error("boom"))).toBe("editor.save.errors.failed");
  });
});
