import { readdirSync, readFileSync } from "node:fs";
import { merge } from "@c4visual/model";
import {
  type AstNode,
  AstUtils,
  createDefaultSharedCoreModule,
  EmptyFileSystem,
  inject,
  isReference,
} from "langium";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModel,
  buildPartialModels,
  createC4visualServices,
  createWorkspaceSession,
  type LinkedWorkspace,
  linkWorkspace,
  type ParsedFile,
  referenceKey,
  type WorkspaceLinkResult,
  workspaceDocumentUri,
  workspaceFilePath,
} from "../src/index.js";
import { only, summary } from "./link-helpers.js";

// A workspace session keeps the example linked across a scripted sequence of edits. After
// every step the session's result must equal a full `linkWorkspace` of the current files, and the
// files outside `relinked` must keep their previous `ParsedFile`. Scripted edits, no fuzzing:
// every step boots nothing, it relinks. The full link of a state is made once. The
// session loads the example once for the file, in `beforeAll`, beside the full link of it: the cold
// start is paid there, and each case checks one thing.

const root = new URL("../../../examples/muster-fertigung/", import.meta.url);
/** Every file of the example, `.bpmn` and `c4visual.json` included (the session skips them). */
const example: ReadonlyMap<string, string> = new Map(
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => /\.(c4v|bpmn|json)$/.test(name))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, root), "utf8")]),
);
const sourceFiles = [...example.keys()].filter((file) => file.endsWith(".c4v"));

const EINKAUF = "departments/einkauf/einkauf.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";
const SYSTEMS = "catalog/systems.c4v";
/** Sorts before `catalog/systems.c4v`, so its declarations come first (spec §4). */
const ARCHIVE = "catalog/archive.c4v";
const ARCHIVE_TEXT = 'system dms "Altes DMS" {\n  owner it\n}\n';

function text(file: string): string {
  const content = example.get(file);
  if (content === undefined) throw new Error(`no example file ${file}`);
  return content;
}

function replaced(file: string, search: string, replacement: string): string {
  const content = text(file);
  expect(content).toContain(search);
  return content.replace(search, replacement);
}

/**
 * What a linked workspace says, in comparable form: per file its text, diagnostics, partial model
 * and every reference with the file and offset of its target (duplicates share a key).
 */
function observable(linked: LinkedWorkspace): unknown {
  return {
    diagnostics: linked.diagnostics,
    files: linked.files.map((file) => ({
      file: file.file,
      text: file.ast.$cstNode?.text,
      diagnostics: file.diagnostics,
      model: buildPartialModel(file),
      references: references(file),
    })),
  };
}

function references(file: ParsedFile): unknown[] {
  const found: unknown[] = [];
  for (const node of AstUtils.streamAst(file.ast)) {
    for (const { reference } of AstUtils.streamReferences(node)) {
      if (!isReference(reference)) continue;
      found.push({
        text: reference.$refText,
        at: reference.$refNode?.offset,
        key: referenceKey(reference),
        target: targetOf(reference.ref),
      });
    }
  }
  return found;
}

function targetOf(node: AstNode | undefined): string | undefined {
  if (node === undefined) return undefined;
  return `${AstUtils.getDocument(node).uri.path}@${node.$cstNode?.offset}`;
}

/** The file (path and offset) that the references written as `refText` in `file` resolve to. */
function targetFiles(linked: LinkedWorkspace, file: string, refText: string): unknown[] {
  const parsed = linked.files.find((candidate) => candidate.file === file);
  if (parsed === undefined) throw new Error(`no file ${file}`);
  const files: unknown[] = [];
  for (const node of AstUtils.streamAst(parsed.ast)) {
    for (const { reference } of AstUtils.streamReferences(node)) {
      if (isReference(reference) && reference.$refText === refText) {
        const target = reference.ref;
        files.push(target === undefined ? undefined : AstUtils.getDocument(target).uri.path);
      }
    }
  }
  return files;
}

/** `observable` of a full link, per content of the `.c4v` files (their order does not matter). */
const fullLinks = new Map<string, Promise<unknown>>();

/**
 * `observable(await linkWorkspace(files))`, linked once per content: the steps back to files the
 * sequence had before (the example, most often) link nothing again.
 */
function fullLink(files: ReadonlyMap<string, string>): Promise<unknown> {
  const key = JSON.stringify(
    [...files].filter(([file]) => file.endsWith(".c4v")).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  let found = fullLinks.get(key);
  if (found === undefined) {
    found = linkWorkspace(files).then(observable);
    fullLinks.set(key, found);
  }
  return found;
}

/** Asserts that `result` equals a full link of `files` and that unrelinked files were reused. */
async function expectLinked(
  result: WorkspaceLinkResult,
  files: ReadonlyMap<string, string>,
  previous?: WorkspaceLinkResult,
): Promise<void> {
  expect(observable(result.linked)).toEqual(await fullLink(files));
  if (previous === undefined) return;
  for (const file of result.linked.files) {
    const before = previous.linked.files.find((candidate) => candidate.file === file.file);
    if (!result.relinked.includes(file.file)) expect(file, file.file).toBe(before);
  }
}

describe("a scripted sequence of edits on the example", () => {
  const session = createWorkspaceSession();
  const files = new Map(example);
  let last: WorkspaceLinkResult | undefined;
  let loaded: WorkspaceLinkResult | undefined;

  // The load and the full link of the example, once for the file: `load` compares with the full
  // link, the steps back to the example reuse it.
  beforeAll(async () => {
    loaded = await session.load(example);
    last = loaded;
    await fullLink(example);
  });

  /** Applies a change to the session and to `files`, and checks the result against a full link. */
  async function step(upsert: Record<string, string>, deleted: string[] = []) {
    for (const file of deleted) files.delete(file);
    for (const [file, content] of Object.entries(upsert)) files.set(file, content);
    const result = await session.update({ upsert: Object.entries(upsert), delete: deleted });
    await expectLinked(result, files, last);
    last = result;
    return result;
  }

  test("load links every .c4v file of the example", () => {
    expect((loaded ?? never()).relinked).toEqual(sourceFiles);
  });

  test("load links the example without diagnostics", () => {
    expect((loaded ?? never()).linked.diagnostics).toEqual([]);
  });

  test("load equals a full link of the example", async () => {
    expect(observable((loaded ?? never()).linked)).toEqual(await fullLink(example));
  });

  test("an unchanged text relinks nothing", async () => {
    const result = await step({ [SYSTEMS]: text(SYSTEMS) });
    expect(result.relinked).toEqual([]);
  });

  test("edit a reference: only the edited file and the files referring into it", async () => {
    const result = await step({
      [EINKAUF]: replaced(EINKAUF, "uses erp.einkauf, dms", "uses erp.vertrieb, dms"),
    });
    // catalog/masterdata.c4v refers into einkauf.c4v (`maintainedBy einkauf`), vertrieb.c4v too
    // (`triggers p2p`, spec 1.3).
    expect(result.relinked).toEqual([
      "catalog/masterdata.c4v",
      EINKAUF,
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(targetFiles(result.linked, EINKAUF, "erp.vertrieb")).toEqual([`/${SYSTEMS}`]);
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("delete a referenced file: C4V-REF-001, and back", async () => {
    const deleted = await step({}, [LOGISTIK]);
    expect(deleted.relinked).toEqual([
      "catalog/interfaces.c4v",
      SYSTEMS,
      EINKAUF,
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(only(deleted.linked, "C4V-REF-001")).toContainEqual(
      expect.objectContaining({ params: { reference: "logistik.lager" } }),
    );
    expect(deleted.linked.files.map((file) => file.file)).not.toContain(LOGISTIK);

    const restored = await step({ [LOGISTIK]: text(LOGISTIK) });
    expect(restored.relinked).toContain(LOGISTIK);
    expect(restored.linked.diagnostics).toEqual([]);
  });

  test("an earlier duplicate id takes over the references (C4V-ID-001), and back", async () => {
    expect(targetFiles((last ?? never()).linked, EINKAUF, "dms")).toEqual([`/${SYSTEMS}`]);
    const added = await step({ [ARCHIVE]: ARCHIVE_TEXT });
    // Langium alone relinks only the files that refer into a changed file or have unresolved
    // references. These refer to `dms` in catalog/systems.c4v, nothing else changes.
    expect(added.relinked).toEqual([
      ARCHIVE,
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      EINKAUF,
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(targetFiles(added.linked, EINKAUF, "dms")).toEqual([`/${ARCHIVE}`]);
    expect(merge(buildPartialModels(added.linked)).diagnostics).toContainEqual(
      expect.objectContaining({ code: "C4V-ID-001", target: "element:dms" }),
    );

    const removed = await step({}, [ARCHIVE]);
    expect(targetFiles(removed.linked, EINKAUF, "dms")).toEqual([`/${SYSTEMS}`]);
    expect(merge(buildPartialModels(removed.linked)).diagnostics).toEqual([]);
  });

  test("move a department file into another folder: C4V-FILE-001, and back", async () => {
    const moved = "departments/logistik/einkauf.c4v";
    const content = files.get(EINKAUF) ?? never();
    const result = await step({ [moved]: content }, [EINKAUF]);
    expect(summary(result.linked.diagnostics)).toEqual([
      {
        code: "C4V-FILE-001",
        params: { department: "org:einkauf", folder: "logistik" },
        at: `${moved}:0:11`,
        target: "org:einkauf",
      },
    ]);

    const back = await step({ [EINKAUF]: content }, [moved]);
    expect(back.linked.diagnostics).toEqual([]);
  });

  test("break and fix a syntax error: C4V-SYN-001 and the references it breaks", async () => {
    const broken = await step({ [SYSTEMS]: replaced(SYSTEMS, 'system plm "PLM"', 'system "PLM"') });
    const codes = new Set(broken.linked.diagnostics.map((diagnostic) => diagnostic.code));
    expect(codes).toEqual(new Set(["C4V-SYN-001", "C4V-REF-001"]));
    expect(only(broken.linked, "C4V-REF-001")).toContainEqual(
      expect.objectContaining({ params: { reference: "plm" } }),
    );

    const fixed = await step({ [SYSTEMS]: text(SYSTEMS) });
    expect(fixed.linked.diagnostics).toEqual([]);
  });

  test("the edited reference, reverted", async () => {
    const result = await step({ [EINKAUF]: text(EINKAUF) });
    expect(observable(result.linked)).toEqual(await fullLink(example));
  });

  test("a path that is upserted and deleted is rejected", async () => {
    await expect(
      session.update({ upsert: [[ARCHIVE, ARCHIVE_TEXT]], delete: [ARCHIVE] }),
    ).rejects.toThrow(`${ARCHIVE} is both upserted and deleted`);
  });
});

describe("builds by other callers on shared services", () => {
  const { shared } = createC4visualServices();
  const session = createWorkspaceSession({ shared });
  const results: WorkspaceLinkResult[] = [];
  session.onLinked((result) => results.push(result));

  test("the session publishes its own updates", async () => {
    const result = await session.load(example);
    expect(results).toEqual([result]);
  });

  test("a document another caller adds with build() relinks what its names affect", async () => {
    const uri = workspaceDocumentUri(ARCHIVE);
    const document = shared.workspace.LangiumDocumentFactory.fromString(ARCHIVE_TEXT, uri);
    shared.workspace.LangiumDocuments.addDocument(document);
    await shared.workspace.DocumentBuilder.build([document], { validation: false });

    const result = results.at(-1) ?? never();
    expect(results).toHaveLength(2);
    expect(result.relinked).toContain(ARCHIVE);
    expect(result.relinked).toContain(EINKAUF);
    await expectLinked(result, new Map([...example, [ARCHIVE, ARCHIVE_TEXT]]), results[0]);
    expect(targetFiles(result.linked, EINKAUF, "dms")).toEqual([`/${ARCHIVE}`]);
  });

  test("a document another caller deletes with update()", async () => {
    await shared.workspace.DocumentBuilder.update([], [workspaceDocumentUri(ARCHIVE)]);
    const result = results.at(-1) ?? never();
    expect(results).toHaveLength(3);
    await expectLinked(result, example, results[1]);
    expect(targetFiles(result.linked, EINKAUF, "dms")).toEqual([`/${SYSTEMS}`]);
  });

  test("a disposed listener is not called", async () => {
    const calls: WorkspaceLinkResult[] = [];
    const subscription = session.onLinked((result) => calls.push(result));
    subscription.dispose();
    const result = await session.update({ upsert: [[ARCHIVE, ARCHIVE_TEXT]] });
    expect(calls).toEqual([]);
    expect(results).toHaveLength(4);
    // These shared services validate on update, so only the changed documents are rebuilt.
    await expectLinked(result, new Map([...example, [ARCHIVE, ARCHIVE_TEXT]]), results[2]);
  });

  test("another caller deletes a file nothing depends on: a build that links nothing", async () => {
    const unused = "catalog/zz-unused.c4v";
    const added = await session.update({
      upsert: [[unused, 'system unused_tool "Unbenutzt" {\n  owner it\n}\n']],
    });
    expect(added.relinked).toEqual([unused]);
    const count = results.length;

    await shared.workspace.DocumentBuilder.update([], [workspaceDocumentUri(unused)]);
    const result = results.at(-1) ?? never();
    expect(results).toHaveLength(count + 1);
    expect(result.relinked).toEqual([]);
    expect(result.linked.files.map(({ file }) => file)).not.toContain(unused);
    await expectLinked(result, new Map([...example, [ARCHIVE, ARCHIVE_TEXT]]), added);
  });
});

describe("files that the new names affect, without referring into the changed file", () => {
  const before = {
    "catalog/systems.c4v": 'system dms "DMS" {}\n',
    "departments/einkauf/einkauf.c4v":
      'department einkauf "Einkauf" {\n  role einkaeufer "Einkäufer" {\n    uses dms\n  }\n}\n',
  };

  async function relinkAfter(upsert: Record<string, string>): Promise<WorkspaceLinkResult> {
    const session = createWorkspaceSession();
    const loaded = await session.load(Object.entries(before));
    const result = await session.update({ upsert: Object.entries(upsert) });
    await expectLinked(result, new Map(Object.entries({ ...before, ...upsert })), loaded);
    expect(result.relinked).toContain("departments/einkauf/einkauf.c4v");
    return result;
  }

  test("a department-local declaration in another file shadows the global one", async () => {
    const tools = "departments/einkauf/tools.c4v";
    const result = await relinkAfter({
      [tools]: 'department einkauf {\n  local system dms "Lokales DMS" {}\n}\n',
    });
    expect(targetFiles(result.linked, "departments/einkauf/einkauf.c4v", "dms")).toEqual([
      `/${tools}`,
    ]);
  });

  test("a top-level element with the id of the department (C4V-ID-003)", async () => {
    const result = await relinkAfter({ "catalog/more.c4v": 'system einkauf "E" {}\n' });
    expect(only(result.linked, "C4V-ID-003")).toEqual([
      expect.objectContaining({ at: "departments/einkauf/einkauf.c4v:0:11" }),
    ]);
  });

  test("a data object with the id of the department (C4V-ID-003)", async () => {
    const result = await relinkAfter({ "catalog/more.c4v": 'transactionData einkauf "E"\n' });
    expect(only(result.linked, "C4V-ID-003")).toEqual([
      expect.objectContaining({
        at: "departments/einkauf/einkauf.c4v:0:11",
        params: { department: "org:einkauf", element: "data:einkauf" },
      }),
    ]);
  });
});

describe("a changed `partOf` header that a field path's hop in another file goes through", () => {
  // A hop resolves among the fields of an object and of its `partOf` chain (spec §4). The hop's
  // file holds no reference into the file whose header changed, and no exported name changes.
  const A = "catalog/a.c4v";
  const C = "catalog/c.c4v";
  const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
  const AUFTRAG = 'transactionData auftrag "A" {\n';
  const before: Record<string, string> = {
    [A]:
      `${AUFTRAG}  field nummer "N" { key }\n  field waehrung "W" { type code }\n}\n` +
      'transactionData bestellung "B" {\n  field nummer "N" { key }\n}\n',
    "catalog/b.c4v":
      'transactionData lieferposition "L" {\n  field pos "P" { key }\n' +
      '  field auftragspos "AP" { references auftragsposition }\n' +
      '  field menge "M" { type quantity }\n}\n',
    [C]: 'transactionData auftragsposition "AP" {\n  partOf auftrag\n  field pos "P" { key }\n}\n',
    "catalog/d.c4v":
      'transactionData kopf "K" {\n  field nummer "N" { key }\n  field waehrung "W" { type code }\n}\n',
    [VERTRIEB]:
      'department vertrieb "Vertrieb" {\n  measure menge "Menge" {\n' +
      "    from lieferposition.menge\n    aggregation sum\n" +
      "    by lieferposition.auftragspos -> waehrung\n  }\n}\n",
  };

  function edited(files: Record<string, string>, file: string, search: string, by: string) {
    const content = files[file] ?? "";
    expect(content).toContain(search);
    return content.replace(search, by);
  }

  /** Loads `start`, applies `upsert`, and checks the result against a full link. */
  async function relinkAfter(
    upsert: Record<string, string>,
    start: Record<string, string> = before,
  ): Promise<WorkspaceLinkResult> {
    const session = createWorkspaceSession();
    const loaded = await session.load(Object.entries(start));
    expect(only(loaded.linked, "C4V-REF-001")).toEqual([]);
    const result = await session.update({ upsert: Object.entries(upsert) });
    await expectLinked(result, new Map(Object.entries({ ...start, ...upsert })), loaded);
    expect(result.relinked).toContain(VERTRIEB);
    return result;
  }

  test("another header: the hop no longer reaches the old header's field (C4V-REF-001)", async () => {
    const result = await relinkAfter({
      [C]: edited(before, C, "partOf auftrag", "partOf bestellung"),
    });
    expect(only(result.linked, "C4V-REF-001")).toEqual([
      expect.objectContaining({ at: `${VERTRIEB}:4:37`, params: { reference: "waehrung" } }),
    ]);
  });

  test("the header removed", async () => {
    const result = await relinkAfter({ [C]: edited(before, C, "  partOf auftrag\n", "") });
    expect(only(result.linked, "C4V-REF-001")).toHaveLength(1);
  });

  test("an earlier duplicate of the hop's object with another header takes over", async () => {
    const earlier = "catalog/0.c4v";
    const result = await relinkAfter({
      [earlier]:
        'transactionData auftragsposition "AP" {\n  partOf bestellung\n  field pos "P" { key }\n}\n',
    });
    expect(only(result.linked, "C4V-REF-001")).toEqual([
      expect.objectContaining({ at: `${VERTRIEB}:4:37` }),
    ]);
  });

  test("the header's header removed in a third file: the hop and a field's `unit`", async () => {
    // `teil` → `auftragsposition` → `auftrag` → `kopf`: the unit reaches `kopf.waehrung`, and
    // `teil`'s file refers only into `c.c4v` (its header) and `d.c4v` (the unit's field).
    const TEIL = "catalog/e.c4v";
    const chained = {
      ...before,
      [A]: edited(
        before,
        A,
        `${AUFTRAG}  field nummer "N" { key }\n  field waehrung "W" { type code }\n`,
        `${AUFTRAG}  partOf kopf\n  field nummer "N" { key }\n`,
      ),
      [TEIL]:
        'transactionData teil "T" {\n  partOf auftragsposition\n  field nr "N" { key }\n' +
        '  field betrag "B" { type amount  unit waehrung }\n}\n',
    };
    const result = await relinkAfter({ [A]: edited(chained, A, "  partOf kopf\n", "") }, chained);
    expect(result.relinked).toContain(TEIL);
    expect(only(result.linked, "C4V-REF-001")).toEqual([
      expect.objectContaining({ at: `${TEIL}:3:39` }),
      expect.objectContaining({ at: `${VERTRIEB}:4:37` }),
    ]);
  });
});

describe("incremental equals a fresh link for edits to records, headers and duplicates", () => {
  // A small workspace of transaction data whose texts follow from a state: headers, fields that
  // a `->` hop and a field's `unit` may reach through the header chain, and a duplicate of the
  // hop's object (C4V-ID-001: the first in the file is the one references resolve to). Beside
  // them a line `position` whose header a field path's start names (`position.order`), and a
  // department-local `position` in another file of the department that shadows it, with or
  // without that header (`lokal`).
  interface State {
    readonly cHeader: string;
    readonly aHeader: string;
    readonly aField: string;
    readonly cField: string;
    readonly dup: string;
    readonly dField: string;
    readonly lokal: string;
  }
  const OPTIONS: { readonly [K in keyof State]: readonly string[] } = {
    cHeader: ["auftrag", "bestellung", ""],
    aHeader: ["kopf", ""],
    aField: ["waehrung", ""],
    cField: ["waehrung", ""],
    dup: ["before", "after", ""],
    dField: ["waehrung", ""],
    lokal: ["", "plain", "header"],
  };
  const START: State = {
    cHeader: "auftrag",
    aHeader: "",
    aField: "waehrung",
    cField: "",
    dup: "",
    dField: "waehrung",
    lokal: "",
  };
  const TEIL = "catalog/e.c4v";
  const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
  const LOKAL = "departments/vertrieb/lokal.c4v";
  /** The measure whose path starts at `position.order`, in a file without a hop. */
  const ORDERS = "departments/vertrieb/orders.c4v";

  const line = (text: string, on: boolean) => (on ? `  ${text}\n` : "");
  function render(state: State): Map<string, string> {
    const main =
      'transactionData auftragsposition "AP" {\n' +
      line(`partOf ${state.cHeader}`, state.cHeader !== "") +
      '  field pos "P" { key }\n' +
      line(`field ${state.cField} "W" { type code }`, state.cField !== "") +
      "}\n";
    const dup =
      'transactionData auftragsposition "AP2" {\n  partOf bestellung\n  field pos "P" { key }\n' +
      '  field waehrung "W" { type code }\n}\n';
    return new Map([
      [
        "catalog/a.c4v",
        'transactionData auftrag "A" {\n' +
          line(`partOf ${state.aHeader}`, state.aHeader !== "") +
          '  field nummer "N" { key }\n' +
          line(`field ${state.aField} "W" { type code }`, state.aField !== "") +
          '}\ntransactionData bestellung "B" {\n  field nummer "N" { key }\n}\n',
      ],
      [
        "catalog/b.c4v",
        'transactionData lieferposition "L" {\n  field pos "P" { key }\n' +
          '  field auftragspos "AP" { references auftragsposition }\n' +
          '  field menge "M" { type quantity }\n}\n',
      ],
      [
        "catalog/c.c4v",
        state.dup === "before" ? dup + main : state.dup === "after" ? main + dup : main,
      ],
      [
        "catalog/d.c4v",
        'transactionData kopf "K" {\n  field nummer "N" { key }\n' +
          line(`field ${state.dField} "W" { type code }`, state.dField !== "") +
          "}\n",
      ],
      [
        TEIL,
        'transactionData teil "T" {\n  partOf auftragsposition\n  field nr "N" { key }\n' +
          '  field betrag "B" { type amount  unit waehrung }\n}\n',
      ],
      [
        "catalog/f.c4v",
        'transactionData order "O" {\n  field nr "N" { key }\n  field datum "D" { type date }\n}\n' +
          'transactionData position "P" {\n  partOf order\n  field pos "P" { key }\n}\n',
      ],
      [
        VERTRIEB,
        'department vertrieb "Vertrieb" {\n  measure menge "Menge" {\n' +
          "    from lieferposition.menge\n    aggregation sum\n" +
          "    by lieferposition.auftragspos -> waehrung\n  }\n}\n",
      ],
      [
        ORDERS,
        'department vertrieb {\n  measure orders "Orders" {\n    from order.nr\n' +
          "    aggregation count\n    by position.order\n  }\n}\n",
      ],
      [
        LOKAL,
        "department vertrieb {\n" +
          (state.lokal === ""
            ? ""
            : '  local transactionData position "LP" {\n' +
              line(`  partOf order`, state.lokal === "header") +
              '    field pos "P" { key }\n  }\n') +
          "}\n",
      ],
    ]);
  }

  /**
   * Loads the first state, then updates the session to each next one (only the files whose text
   * changed) and checks every result against a full link of the same texts.
   */
  async function walk(states: readonly State[]): Promise<WorkspaceLinkResult[]> {
    const [first, ...rest] = states;
    if (first === undefined) return [];
    const session = createWorkspaceSession();
    let files = render(first);
    let previous = await session.load(files);
    await expectLinked(previous, files);
    const results = [previous];
    for (const state of rest) {
      const next = render(state);
      const upsert = [...next].filter(([file, text]) => files.get(file) !== text);
      const result = await session.update({ upsert });
      await expectLinked(result, next, previous);
      results.push(result);
      files = next;
      previous = result;
    }
    return results;
  }

  test("a field's `unit`: a nearer inherited field added, renamed and removed", async () => {
    // `teil` → `auftragsposition` → `auftrag` → `kopf`: the unit reaches `kopf.waehrung` until
    // `auftrag` (whose file `teil`'s file does not refer into) gets a `waehrung` of its own.
    const far: State = { ...START, aHeader: "kopf", aField: "" };
    const [, added, renamed] = await walk([
      far,
      { ...far, aField: "waehrung" },
      { ...far, aField: "waehrungx" },
      far,
    ]);
    expect(added?.relinked).toContain(TEIL);
    expect(renamed?.relinked).toContain(TEIL);
  });

  test("duplicates of the hop's object swapped in their file", async () => {
    const [, swapped, back] = await walk([
      { ...START, dup: "after" },
      { ...START, dup: "before" },
      { ...START, dup: "after" },
    ]);
    expect(swapped?.relinked).toContain(VERTRIEB);
    expect(back?.relinked).toContain(VERTRIEB);
  });

  test("a department-local line in another file shadows the one a path's start names", async () => {
    // `by position.order` names the header of the catalog's `position` until a local `position`
    // without that header shadows it (C4V-REF-001), and again once it is removed.
    const [, added, , removed] = await walk([
      START,
      { ...START, lokal: "plain" },
      { ...START, lokal: "header" },
      START,
    ]);
    expect(added?.relinked).toContain(ORDERS);
    expect(removed?.relinked).toContain(ORDERS);
    expect(only(added?.linked ?? never(), "C4V-REF-001")).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ reference: "position.order" }) }),
    ]);
  });

  test("every state, one change at a time (a mixed-radix Gray code)", async () => {
    // No fuzzing: the reflected Gray code over the parts of the state visits every state once
    // and changes one part per step, each part through all its values in every context of the
    // slower parts. The faster parts come first; the others keep their value of `START`.
    const keys: (keyof State)[] = ["lokal", "aField", "dup", "aHeader", "cHeader"];
    const digits = keys.map(() => 0);
    const directions = keys.map(() => 1);
    const stateOf = (): State => {
      const state: Record<string, string> = { ...START };
      keys.forEach((key, at) => {
        state[key] = OPTIONS[key][digits[at] ?? 0] ?? "";
      });
      return state as unknown as State;
    };
    const states: State[] = [stateOf()];
    for (;;) {
      // The fastest part that can still move in its direction moves; the faster ones turn.
      let at = 0;
      while (at < keys.length) {
        const value = (digits[at] ?? 0) + (directions[at] ?? 1);
        if (value >= 0 && value < OPTIONS[keys[at] as keyof State].length) {
          digits[at] = value;
          break;
        }
        directions[at] = -(directions[at] ?? 1);
        at++;
      }
      if (at === keys.length) break;
      states.push(stateOf());
    }
    const total = keys.reduce((product, key) => product * OPTIONS[key].length, 1);
    expect(new Set(states.map((state) => JSON.stringify(state))).size).toBe(total);
    expect(await walk(states)).toHaveLength(total);
  });
});

describe("createWorkspaceSession", () => {
  test("rejects shared services without the C4visual language", () => {
    const shared = inject(createDefaultSharedCoreModule(EmptyFileSystem));
    expect(() => createWorkspaceSession({ shared })).toThrow(
      "the shared services have no C4visual language services",
    );
  });

  test("workspace URIs map to workspace-relative paths and back", () => {
    const uri = workspaceDocumentUri("catalog/systems.c4v");
    expect(uri.toString()).toBe("c4visual:/catalog/systems.c4v");
    expect(workspaceFilePath(uri)).toBe("catalog/systems.c4v");
  });
});

describe("a session limited to some paths (limitTo)", () => {
  const SYSTEMS_TEXT = 'system erp "ERP" {}\ninterface erp_notiz erp -> notiz "Notizen" {}\n';
  const NOTES = "notes.c4v";
  const NOTES_TEXT = 'system notiz "Notiz" {}\ninterface notiz_erp notiz -> erp "Zurück" {}\n';
  const files = new Map([[SYSTEMS, SYSTEMS_TEXT]]);
  const { shared } = createC4visualServices();
  const session = createWorkspaceSession({ shared });
  session.limitTo((file) => file.startsWith("catalog/"));
  const results: WorkspaceLinkResult[] = [];
  session.onLinked((result) => results.push(result));

  /** Builds `NOTES` as a language server does for an open buffer: not through the session. */
  async function otherCallerBuilds(text: string): Promise<void> {
    const uri = workspaceDocumentUri(NOTES);
    const documents = shared.workspace.LangiumDocuments;
    if (documents.hasDocument(uri)) documents.deleteDocument(uri);
    const document = shared.workspace.LangiumDocumentFactory.fromString(text, uri);
    documents.addDocument(document);
    await shared.workspace.DocumentBuilder.build([document], { validation: false });
  }

  function notes() {
    const document = shared.workspace.LangiumDocuments.getDocument(workspaceDocumentUri(NOTES));
    return document ?? never();
  }

  test("load and update skip a path outside the limit", async () => {
    const loaded = await session.load([...files, [NOTES, NOTES_TEXT]]);
    await expectLinked(loaded, files, undefined);
    expect(shared.workspace.LangiumDocuments.hasDocument(workspaceDocumentUri(NOTES))).toBe(false);

    const updated = await session.update({ upsert: [[NOTES, NOTES_TEXT]] });
    await expectLinked(updated, files, loaded);
    expect(shared.workspace.LangiumDocuments.hasDocument(workspaceDocumentUri(NOTES))).toBe(false);
  });

  test("a document outside it that another caller builds is no workspace document", async () => {
    await otherCallerBuilds(NOTES_TEXT);

    const result = results.at(-1) ?? never();
    expect(result.linked.files.map(({ file }) => file)).toEqual([SYSTEMS]);
    expect(result.relinked).toEqual([]);
    await expectLinked(result, files, results.at(-2));
    // No reference of the workspace reaches its declarations …
    expect(targetFiles(result.linked, SYSTEMS, "notiz")).toEqual([undefined]);
    // … while its own references reach the workspace's.
    const references = AstUtils.streamAst(notes().parseResult.value)
      .flatMap((node) => AstUtils.streamReferences(node))
      .map(({ reference }) => (isReference(reference) ? reference.ref !== undefined : false))
      .toArray();
    expect(references).toEqual([false, true]);
  });

  test("a change of the workspace beside it links as a full link does", async () => {
    files.set(SYSTEMS, `${SYSTEMS_TEXT}system notiz "Notiz im Katalog" {}\n`);
    const before = results.at(-1);
    const result = await session.update({ upsert: [...files] });

    await expectLinked(result, files, before);
    expect(targetFiles(result.linked, SYSTEMS, "notiz")).toEqual([`/${SYSTEMS}`]);
  });

  test("its change and its deletion relink nothing", async () => {
    await otherCallerBuilds('system erp "Zweites ERP" {}\n');
    expect(results.at(-1)?.relinked).toEqual([]);
    await expectLinked(results.at(-1) ?? never(), files, results.at(-2));

    await shared.workspace.DocumentBuilder.update([], [workspaceDocumentUri(NOTES)]);
    expect(results.at(-1)?.relinked).toEqual([]);
    await expectLinked(results.at(-1) ?? never(), files, results.at(-2));
  });
});

function never(): never {
  throw new Error("unexpected");
}

describe("unclosed files: a finding at the end of a file depends only on its own file", () => {
  // Every error at the end of a file has the parser's one end-of-file token and often the same
  // message; `diagnosticsDelta` compares the params, so repairing one file must not change them
  // in another.
  const INTERFACES = "catalog/a.c4v";
  const DEPARTMENT = "departments/lo/a.c4v";
  const unclosed: ReadonlyMap<string, string> = new Map([
    [INTERFACES, 'interface x erp -> erp "X" {'],
    ["catalog/s.c4v", 'system erp "E" {}'],
    [DEPARTMENT, 'department lo "L" {'],
  ]);
  const session = createWorkspaceSession();
  const files = new Map(unclosed);

  /** The `expected` of the one finding of `file`. */
  function expected(result: WorkspaceLinkResult, file: string): string {
    const found = result.linked.files.find((candidate) => candidate.file === file)?.diagnostics;
    expect(found).toHaveLength(1);
    return String(found?.[0]?.params.expected);
  }

  async function step(file: string, content: string): Promise<WorkspaceLinkResult> {
    files.set(file, content);
    const result = await session.update({ upsert: [[file, content]] });
    await expectLinked(result, files);
    return result;
  }

  test("load, repair the other file, break it again, edit the file itself", async () => {
    const loaded = await session.load(unclosed);
    await expectLinked(loaded, files);
    const own = expected(loaded, INTERFACES);
    expect(own).toMatch(/^'protocol', 'format', 'trigger', /);
    expect(expected(loaded, DEPARTMENT)).toMatch(/^'role', 'local', 'process', /);

    const repaired = await step(DEPARTMENT, 'department lo "L" {}');
    expect(expected(repaired, INTERFACES)).toBe(own);
    const broken = await step(DEPARTMENT, 'department lo "L" { ');
    expect(expected(broken, INTERFACES)).toBe(own);
    const edited = await step(INTERFACES, 'interface x erp -> erp "Y" {');
    expect(expected(edited, INTERFACES)).toBe(own);
    expect(expected(edited, DEPARTMENT)).toBe(expected(loaded, DEPARTMENT));
  });
});
