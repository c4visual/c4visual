import { AstUtils, DocumentState, isReference, type Reference } from "langium";
import { beforeEach, describe, expect, test } from "vitest";
import {
  createWorkspaceSession,
  type ParsedFile,
  referenceKey,
  type WorkspaceSession,
} from "../src/index.js";
import { linksOf } from "./links-of.js";

// `updateUnlinked` (#870): files stay unlinked after a change, and a reference is resolved when it is read, to what `update`
// would have linked. Many lists of changes are compared in packages/engine/test/compare-lists.ts.

const ERP = 'system erp "ERP" {\n}\n';
const SALES = 'department sales "Sales" {\n  uses erp, crm\n}\n';
const HALF = 'system half "Half" {\n  owner\n  unit\n}\n';

let session: WorkspaceSession;

beforeEach(async () => {
  session = createWorkspaceSession();
  await session.load([
    ["catalog/systems.c4v", ERP],
    ["catalog/half.c4v", HALF],
    ["departments/sales/sales.c4v", SALES],
  ]);
});

const fileOf = (files: readonly ParsedFile[], path: string): ParsedFile => {
  const found = files.find(({ file }) => file === path);
  if (found === undefined) throw new Error(path);
  return found;
};
const referencesOf = ({ ast }: ParsedFile): Reference[] =>
  AstUtils.streamAst(ast)
    .flatMap((node) => AstUtils.streamReferences(node))
    .map(({ reference }) => reference)
    .filter((reference) => isReference(reference))
    .toArray();
const states = () =>
  session.shared.workspace.LangiumDocuments.all.map(({ state }) => state).toArray();

const CRM = { upsert: [["catalog/systems.c4v", `${ERP}system crm "CRM" {\n}\n`] as const] };

describe("updateUnlinked", () => {
  test("a reference is linked when it is read, to what `update` links", async () => {
    const { files } = await session.updateUnlinked(CRM);
    expect(states()).toContain(DocumentState.ComputedScopes);
    expect(referencesOf(fileOf(files, "departments/sales/sales.c4v")).map(referenceKey)).toEqual([
      "element:erp",
      "element:crm",
    ]);
    const links = linksOf(files);
    expect(links).toEqual(linksOf((await session.update({})).linked.files));
  });

  test("after the next change the files throw, and so does a reference of a file parsed anew", async () => {
    const first = await session.updateUnlinked({
      upsert: [["departments/sales/sales.c4v", `${SALES}\n`]],
    });
    const held = referencesOf(fileOf(first.files, "departments/sales/sales.c4v"));
    expect(held.map(referenceKey)).toEqual(["element:erp", undefined]);

    await session.updateUnlinked({ upsert: [["departments/sales/sales.c4v", `${SALES}\n\n`]] });
    expect(() => first.files).toThrow("read after a change");
    // Also the one that was read before: its answer was about the state then.
    for (const reference of held) expect(() => reference.ref).toThrow("parsed anew");
  });

  test("a reference of a file that was not parsed anew answers for the state now", async () => {
    const { files } = await session.updateUnlinked({
      upsert: [["catalog/systems.c4v", `${ERP}\n`]],
    });
    const [, crm] = referencesOf(fileOf(files, "departments/sales/sales.c4v"));
    expect(crm?.ref).toBeUndefined();
    await session.updateUnlinked(CRM);
    expect(crm && referenceKey(crm)).toBe("element:crm");
  });

  test("`update` ends it as well", async () => {
    const unlinked = await session.updateUnlinked(CRM);
    await session.update({});
    expect(() => unlinked.files).toThrow("read after a change");
  });

  test("a syntax error that depends on links is there while nothing has the name", async () => {
    const codes = (files: readonly ParsedFile[]) =>
      fileOf(files, "catalog/half.c4v").diagnostics.map(({ code }) => code);
    expect(codes((await session.updateUnlinked(CRM)).files)).toEqual(["C4V-SYN-001"]);
    const unit = {
      upsert: [["departments/unit/unit.c4v", 'department unit "Unit" {}\n'] as const],
    };
    expect(codes((await session.updateUnlinked(unit)).files)).toEqual([]);
  });

  test("a path both upserted and deleted is rejected", async () => {
    const change = {
      upsert: [["catalog/systems.c4v", ERP] as const],
      delete: ["catalog/systems.c4v"],
    };
    await expect(session.updateUnlinked(change)).rejects.toThrow("both upserted and deleted");
  });
});

describe("`load` and `update`, which editors and the compiler use", () => {
  test("link every file at once, also after `updateUnlinked`, whose changes no listener hears of", async () => {
    let heard = 0;
    session.onLinked(() => {
      heard++;
    });
    const linked = () => states().every((state) => state >= DocumentState.IndexedReferences);
    expect(linked()).toBe(true);
    await session.updateUnlinked(CRM);
    expect([linked(), heard]).toEqual([false, 0]);
    // Also of a change that leaves every file linked.
    await session.update({});
    heard = 0;
    await session.updateUnlinked({ delete: ["catalog/half.c4v"] });
    expect([linked(), heard]).toEqual([true, 0]);
    const { linked: files } = await session.update({});
    expect([linked(), heard]).toEqual([true, 1]);
    expect(files.files.map(({ file }) => file)).toEqual([
      "catalog/systems.c4v",
      "departments/sales/sales.c4v",
    ]);
    await session.update({ upsert: [["catalog/systems.c4v", ERP]] });
    expect([linked(), heard]).toEqual([true, 2]);
  });
});
