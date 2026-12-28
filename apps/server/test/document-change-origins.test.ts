// Since when a document's step is not what its text was approved for (#571): the commit and the proposal that brought each change, over
// REST on real git repositories.
import { describe, expect, test, vi } from "vitest";
import { documentChangeOrigins } from "../src/db/schema.ts";
import { MAX_ORIGIN_VERSIONS } from "../src/documents/change-origins.ts";
import {
  commit,
  confirm,
  DOCUMENT,
  EINKAUF,
  einkauf,
  GUIDE,
  goLive,
  mark,
  ORDER,
  originsAt,
  propose,
  SCENARIO,
  SYSTEMS,
  scenario,
  states,
  systems,
  TEXT,
  useStanding,
} from "./document-standing-fixtures.ts";
import { writeCommits } from "./git-seed.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const start = useStanding();

const short = (origins: Awaited<ReturnType<typeof originsAt>>) =>
  origins.map(({ part, fact, origin }) => ({
    part,
    fact,
    commit: origin?.commit,
    proposal: origin?.proposal,
  }));

describe("since when", () => {
  test("names the proposal or the commit that brought each change, and keeps it", async () => {
    const s = await start();
    expect(await originsAt(s)).toEqual([]);
    await commit(s, "main", { "catalog/stoerungen.md": "1.\n" });
    const { number, merge } = await propose(s, { [EINKAUF]: einkauf({ order: "system neu" }) });
    const merged = await merge();
    await commit(s, "main", { "catalog/stoerungen.md": "2.\n" });
    const saved = await commit(s, "main", {
      [EINKAUF]: einkauf({ order: "system neu  reads bestellung" }),
      "catalog/data.c4v": 'transactionData bestellung "Bestellung" {\n}\n',
    });
    await commit(s, "main", { "catalog/stoerungen.md": "3.\n" });
    const expected = [
      { fact: "system", origin: { commit: merged, proposal: number } },
      { fact: "reads", origin: { commit: saved, proposal: null } },
    ];
    expect(await originsAt(s)).toMatchObject(expected);
    // Kept, also for the versions that follow: nothing is compiled for it any more.
    await commit(s, "main", { "catalog/stoerungen.md": "4.\n" });
    const old = vi.spyOn(s.app.models, "compileOld");
    expect(await originsAt(s)).toMatchObject(expected);
    expect(old).not.toHaveBeenCalled();
    // Derived: emptied, it is found again.
    await s.db.delete(documentChangeOrigins);
    expect(await originsAt(s)).toMatchObject(expected);
  });

  test("the mark compiles no older version; the search stays within its bound in a long history", async () => {
    const s = await start();
    const parent = (await s.workspace.resolve("main")) as string;
    const many = Array.from({ length: 300 }, (_, index) => ({
      ref: "main",
      parent: index === 0 ? parent : index - 1,
      files: {
        "catalog/stoerungen.md": `${index}\n`,
        ...(index === 100 ? { [EINKAUF]: einkauf({ order: "system neu" }) } : {}),
      },
    }));
    const commits = await writeCommits(s.repoPath, many);
    const compiled = vi.spyOn(s.app.models, "compiledCommit");
    const read = vi.spyOn(s.app.models, "readCompiled");
    const old = vi.spyOn(s.app.models, "compileOld");
    expect(await states(s)).toMatchObject({ [DOCUMENT]: "taken-over*" });
    for (const spy of [compiled, read]) {
      expect(new Set(spy.mock.calls.map(([commit]) => commit)).size).toBeLessThanOrEqual(1);
    }
    expect(old).not.toHaveBeenCalled();
    expect(await originsAt(s)).toMatchObject([{ origin: { commit: commits[100] } }]);
    expect(old.mock.calls.length).toBeLessThanOrEqual(MAX_ORIGIN_VERSIONS);
  });
});

test("looked at in the proposal first: main names the merge and the proposal", async () => {
  const s = await start();
  const { number, ref, merge } = await propose(s, { [EINKAUF]: einkauf({ order: "system neu" }) });
  expect(short(await originsAt(s, ref))).toMatchObject([{ fact: "system", proposal: null }]);
  const merged = await merge();
  const kept = short(await originsAt(s));
  expect(kept).toMatchObject([{ fact: "system", commit: merged, proposal: number }]);
  await s.db.delete(documentChangeOrigins);
  expect(short(await originsAt(s))).toEqual(kept);
});

test("looked at in the scenario first: main names the go-live", async () => {
  const s = await start();
  await scenario(s);
  await commit(s, SCENARIO, { [EINKAUF]: einkauf({ order: "system neu" }) });
  await originsAt(s, SCENARIO);
  await goLive(s);
  const kept = short(await originsAt(s));
  await s.db.delete(documentChangeOrigins);
  const fresh = short(await originsAt(s));
  expect(kept).toEqual(fresh);
});

test("a change that went away and came back is the last one, also when it was looked at in between", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  await originsAt(s);
  await commit(s, "main", { [EINKAUF]: einkauf() });
  expect(await mark(s)).toEqual([]);
  const last = await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  const kept = short(await originsAt(s));
  expect(kept).toMatchObject([{ fact: "system", commit: last, proposal: null }]);
});

test("a change that went away and came back is the last one", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  await commit(s, "main", { "catalog/stoerungen.md": "1.\n" });
  await commit(s, "main", { "catalog/stoerungen.md": "2.\n" });
  await commit(s, "main", { [EINKAUF]: einkauf() });
  expect(await mark(s)).toEqual([]);
  const last = await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  expect(short(await originsAt(s))).toMatchObject([
    { fact: "system", commit: last, proposal: null },
  ]);
});

test("approved on main after the proposal began", async () => {
  const s = await start();
  const { number, ref, merge } = await propose(s, { [EINKAUF]: einkauf({ order: "system neu" }) });
  await commit(s, "main", { "catalog/stoerungen.md": "1.\n" });
  await confirm(s);
  // The proposal itself brings the change, although main got the word after it began.
  expect((await originsAt(s, ref))[0]?.origin).toMatchObject({ proposal: null });
  const merged = await merge();
  const kept = short(await originsAt(s));
  expect(kept).toMatchObject([{ fact: "system", commit: merged, proposal: number }]);
});

test("a version that is not UTF-8 in between is passed over", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  const c = await writeCommits(s.repoPath, [
    { ref: "main", parent, files: { [EINKAUF]: einkauf({ order: "system neu" }) } },
    {
      ref: "main",
      parent: 0,
      entries: {
        "departments/einkauf/x.c4v": {
          mode: "100644",
          content: new Uint8Array([0xff, 0xfe, 0x80]),
        },
      },
    },
    { ref: "main", parent: 1, delete: ["departments/einkauf/x.c4v"] },
  ]);
  expect(short(await originsAt(s))[0]?.commit).toBe(c[0]);
  await commit(s, "main", { "catalog/stoerungen.md": "1.\n" });
  await commit(s, "main", { "catalog/stoerungen.md": "2.\n" });
  expect(short(await originsAt(s))[0]?.commit).toBe(c[0]);
});

test("a version with broken syntax in between is passed over", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  const neu = einkauf({ order: "system neu" });
  const c = await writeCommits(s.repoPath, [
    { ref: "main", parent, files: { [EINKAUF]: neu } },
    { ref: "main", parent: 0, files: { [EINKAUF]: neu.replace("process p2p", "prozess p2p") } },
    { ref: "main", parent: 1, files: { [EINKAUF]: neu } },
  ]);
  const found = short(await originsAt(s));
  expect(found[0]?.commit).toBe(c[0]);
});

test("several changes in a long history, each with its own commit, within the bound", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  const whole = (order: string, release: string) =>
    einkauf({ describes: "describes p2p", order, release });
  const files = (i: number): Record<string, string> => ({
    "catalog/stoerungen.md": `${i}\n`,
    ...(i === 40 ? { [EINKAUF]: whole("system neu", "system erp") } : {}),
    ...(i === 160 ? { [EINKAUF]: whole("system neu", "manual") } : {}),
  });
  const commits = await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent,
      files: { [EINKAUF]: whole("system erp", "system erp"), [TEXT]: "Ganz.\n" },
    },
    ...Array.from({ length: 300 }, (_, i) => ({ ref: "main", parent: i, files: files(i) })),
  ]);
  const old = vi.spyOn(s.app.models, "compileOld");
  expect(short(await originsAt(s))).toMatchObject([
    { part: "bestellen", fact: "system", commit: commits[41] },
    { part: "freigeben", fact: "system", commit: commits[161] },
    { part: "freigeben", fact: "manual", commit: commits[161] },
  ]);
  // Only the two versions around each commit that changed the step's file.
  expect(old.mock.calls.length).toBeLessThanOrEqual(4);
});

test("more changes of the file than are looked at: since the approval, and found again once it can be", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  await writeCommits(
    s.repoPath,
    Array.from({ length: MAX_ORIGIN_VERSIONS + 5 }, (_, i) => ({
      ref: "main",
      parent: i === 0 ? parent : i - 1,
      files: { [EINKAUF]: einkauf({ order: "system neu", comment: `// ${i}\n` }) },
    })),
  );
  const old = vi.spyOn(s.app.models, "compileOld");
  expect(await originsAt(s)).toMatchObject([{ fact: "system", origin: null }]);
  expect(old.mock.calls.length).toBeLessThanOrEqual(MAX_ORIGIN_VERSIONS);
  await commit(s, "main", { [EINKAUF]: einkauf() });
  const again = await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  expect(await originsAt(s)).toMatchObject([{ fact: "system", origin: { commit: again } }]);
});

test("the documents of one step share the older versions", async () => {
  const s = await start();
  await commit(s, "main", {
    "departments/einkauf/a.c4v": `department einkauf {\n  document zweites "Z" {\n    kind test_case\n    file "z.md"\n    ${ORDER}\n  }\n}\n`,
    "departments/einkauf/z.md": "Zwei.\n",
  });
  const changed = await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  const old = vi.spyOn(s.app.models, "compileOld");
  for (const key of [DOCUMENT, "document:einkauf.zweites"]) {
    expect(short(await originsAt(s, "main", key))).toMatchObject([{ commit: changed }]);
  }
  expect(old.mock.calls.length).toBe(1);
});

test("a pushed commit that only claims a proposal names none", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  const [pushed] = await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent,
      files: { [EINKAUF]: einkauf({ order: "system neu" }) },
      message: "Neues System\n\nC4visual-Origin: merge\nC4visual-Proposal: 7\n",
    },
  ]);
  expect(short(await originsAt(s))).toMatchObject([
    { fact: "system", commit: pushed, proposal: null },
  ]);
});

test("a step that was removed: the commit that took it away", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ comment: "// vorher\n" }) });
  const gone = await commit(s, "main", { [EINKAUF]: einkauf({ order: null }) });
  await commit(s, "main", { [EINKAUF]: einkauf({ order: null, comment: "// nachher\n" }) });
  expect(await mark(s)).toEqual(["Bestellen: gone"]);
  expect(short(await originsAt(s))).toMatchObject([{ commit: gone, proposal: null }]);
});

test("a guide to a system: since when it is another state of its life", async () => {
  const s = await start();
  const phaseOut = (name: string) =>
    systems(`erp "${name}"`, '  properties { "lifecycle" "phase_out" }\n');
  const changed = await commit(s, "main", { [SYSTEMS]: phaseOut("ERP") });
  const renamed = await commit(s, "main", { [SYSTEMS]: phaseOut("ERP 2027") });
  const origins = short(await originsAt(s, "main", GUIDE));
  expect(new Map(origins.map(({ fact, commit: at }) => [fact, at]))).toEqual(
    new Map([
      ["lifecycle", changed],
      ["name", renamed],
    ]),
  );
});

test("what the step names is renamed after the change: still the commit of the change", async () => {
  const s = await start();
  const changed = await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  await commit(
    s,
    "main",
    {
      [SYSTEMS]: systems().replace("system neu ", "system s4 "),
      [EINKAUF]: einkauf({ order: "system s4" }),
    },
    { renamedKeys: { "element:neu": "element:s4" } },
  );
  expect(short(await originsAt(s))).toMatchObject([{ fact: "system", commit: changed }]);
});

test("a first change that uses up the bound leaves the second for the next look", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  const other = (system: string) =>
    `department einkauf {\n  process p2 "Zweiter" { step pruefen "Prüfen" { system ${system} } }\n}\n`;
  const OTHER = "departments/einkauf/a.c4v";
  const both = `${ORDER}\n    describes p2 step "pruefen"`;
  const file = (order: string, i: number) =>
    einkauf({ order, describes: both, comment: `// ${i}\n` });
  const commits = await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent,
      files: { [EINKAUF]: file("system erp", -1), [OTHER]: other("erp"), [TEXT]: "Zwei.\n" },
    },
    { ref: "main", parent: 0, files: { [OTHER]: other("neu") } },
    ...Array.from({ length: MAX_ORIGIN_VERSIONS + 5 }, (_, i) => ({
      ref: "main",
      parent: i + 1,
      files: { [EINKAUF]: file("system neu", i) },
    })),
  ]);
  const found = async () =>
    Object.fromEntries(short(await originsAt(s)).map(({ part, commit: at }) => [part, at]));
  expect(await found()).toEqual({ bestellen: undefined, pruefen: undefined });
  expect(await found()).toEqual({ bestellen: undefined, pruefen: commits[1] });
});

test("what was found for a text that no branch holds any more goes with the hourly look", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  const found = await originsAt(s);
  const kept = () => s.db.select().from(documentChangeOrigins);
  await s.app.documentSearch.sweep();
  expect(await kept()).toHaveLength(1);
  await commit(s, "main", { [TEXT]: "Neu.\n" });
  await s.app.documentSearch.sweep();
  expect(await kept()).toEqual([]);
  expect(found).toHaveLength(1);
});
