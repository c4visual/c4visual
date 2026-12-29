// Rare histories for whether a text is still approved for its step (#571): keys used again, lines given up on one side of a merge,
// versions nothing is recorded for. In each the list of a version says what the page of the document says.
import { isNotNull } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { documentApprovals, documentFactRows } from "../src/db/schema.ts";
import {
  BASE,
  call,
  commit,
  confirm,
  DOCUMENT,
  EINKAUF,
  einkauf,
  GUIDE,
  goLive,
  mark,
  ORDER,
  propose,
  proposeScenario,
  RELEASE,
  SCENARIO,
  type Started,
  SYSTEMS,
  scenario,
  states,
  systems,
  TEXT,
  textAt,
  useStanding,
} from "./document-standing-fixtures.ts";
import { writeCommits } from "./git-seed.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const start = useStanding();

const both = `${ORDER}\n    ${RELEASE}`;
const DOCS = "catalog/documents.c4v";
const guide = (system: string) =>
  (BASE[DOCS] as string).replace("describes erp", `describes ${system}`);
const more = (id: string, file: string, line = "") =>
  `department einkauf {\n  document ${id} "F" { kind test_case  file "${file}" ${line} }\n}\n`;

/** The same as the page of each document says it. */
async function pages(s: Started, ref: string): Promise<Record<string, string>> {
  const compiled = await s.app.models.getCompiled(ref);
  const found: Record<string, string> = {};
  for (const element of Object.values(compiled?.result.model.elements ?? {})) {
    if (element.kind !== "document" || element.content === undefined) continue;
    const { approval, standing } = await textAt(s, ref, s.expert, element.key);
    found[element.key] =
      `${approval?.state ?? "proposed"}${standing.changes.length > 0 ? "*" : ""}`;
  }
  return found;
}

/** The states of the list, which are what the page of each document says. */
async function agree(s: Started, ref: string) {
  const list = await states(s, ref);
  expect.soft(list, `list and page of ${ref}`).toEqual(await pages(s, ref));
  return list;
}

const refresh = async (s: Started, more: object = {}) => {
  const updated = await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    "/api/v1/scenarios/neues-erp/refresh",
    {
      expectedHead: await s.workspace.resolve(SCENARIO),
      expectedMainHead: await s.workspace.resolve("main"),
      ...more,
    },
  );
  expect(updated.status, JSON.stringify(updated.body)).toBe(200);
};

test("a system that takes the key of a deleted one is another system", async () => {
  const s = await start();
  await confirm(s);
  await commit(s, "main", {
    [EINKAUF]: einkauf({ order: "system neu", release: "manual" }),
    [DOCS]: guide("neu"),
    [SYSTEMS]: 'system neu "Neues ERP" {\n  category erp\n}\n',
  });
  expect(await mark(s)).toEqual(["Bestellen: system ERP -> Neues ERP"]);
  await commit(
    s,
    "main",
    {
      [EINKAUF]: einkauf({ order: "system erp", release: "manual" }),
      [DOCS]: guide("erp"),
      [SYSTEMS]: 'system erp "Neues ERP" {\n  category erp\n}\n',
    },
    { renamedKeys: { "element:neu": "element:erp" } },
  );
  await agree(s, "main");
  expect(await mark(s)).not.toEqual([]);
});

test("a scenario gives the old key to a new system: main says so after the go-live", async () => {
  const s = await start();
  await scenario(s);
  await commit(s, "main", { "catalog/stoerungen.md": "Anders.\n" });
  await confirm(s);
  await commit(
    s,
    SCENARIO,
    {
      [EINKAUF]: einkauf({ order: "system erp_alt", release: "system erp_alt" }),
      [DOCS]: guide("erp_alt"),
      [SYSTEMS]: systems('erp_alt "ERP"'),
    },
    { renamedKeys: { "element:erp": "element:erp_alt" } },
  );
  await commit(s, SCENARIO, {
    [EINKAUF]: einkauf({ order: "system erp", release: "system erp_alt" }),
    [SYSTEMS]: `${systems('erp_alt "ERP"')}system erp "ERP der Zukunft" {\n  category erp\n}\n`,
  });
  expect(await mark(s, SCENARIO)).toEqual(["Bestellen: system ERP -> ERP der Zukunft"]);
  await goLive(s);
  await agree(s, "main");
  expect(await mark(s)).toEqual(["Bestellen: system ERP -> ERP der Zukunft"]);
});

test("one id and one text on two branches: the list says what the page says, also from a cold start", async () => {
  const s = await start();
  const kaiToo = await s.person("Kai Beides", [
    { role: "expert" },
    { role: "keyuser", department: "einkauf" },
  ]);
  await scenario(s);
  await commit({ ...s, expert: kaiToo }, "main", {
    "departments/einkauf/a.c4v": more("pruefen", "a.md"),
    "departments/einkauf/a.md": "Gleich.\n",
  });
  await commit(s, SCENARIO, {
    "departments/einkauf/b.c4v": more("pruefen", "b.md"),
    "departments/einkauf/b.md": "Gleich.\n",
  });
  await commit(
    s,
    SCENARIO,
    { "departments/einkauf/b.c4v": more("pruefen_neu", "b.md") },
    { renamedKeys: { "document:einkauf.pruefen": "document:einkauf.pruefen_neu" } },
  );
  await goLive(s);
  const parent = (await s.workspace.resolve("main")) as string;
  const written = await writeCommits(
    s.repoPath,
    Array.from({ length: 9 }, (_, i) => ({
      ref: "scenario/andere",
      parent: i === 0 ? parent : i - 1,
      files: { "x.txt": `${i}` },
    })),
  );
  // Nine other versions are looked at: the history of main's head leaves the memory (or a restart).
  for (const one of written) await states(s, one);
  const list = await agree(s, "main");
  expect(list["document:einkauf.pruefen_neu"]).toBe("taken-over");
});

test("an older version that nothing is recorded for", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  const [, second] = (await writeCommits(s.repoPath, [
    { ref: "main", parent, files: { [TEXT]: "Zwei.\n" } },
    { ref: "main", parent: 0, files: { [EINKAUF]: einkauf({ order: "system neu" }) } },
    { ref: "main", parent: 1, files: { [TEXT]: "Drei.\n" } },
  ])) as [string, string];
  await s.app.documentApprovals.sweep(undefined, 0);
  await agree(s, second);
});

test("a proposal's version by its commit id", async () => {
  const s = await start();
  const { ref } = await propose(s, { [TEXT]: "Vorschlag.\n" });
  await agree(s, ref);
  await agree(s, (await s.workspace.resolve(ref)) as string);
});

test("a line given up in the scenario before main's new text came: the step may go", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }) });
  await scenario(s);
  await commit(s, SCENARIO, { [EINKAUF]: einkauf({ describes: ORDER }) });
  await commit(s, "main", { [TEXT]: "Neuer Text.\n" });
  await refresh(s);
  expect(await mark(s, SCENARIO)).toEqual([]);
  await commit(s, SCENARIO, { [EINKAUF]: einkauf({ describes: ORDER, release: null }) });
  await agree(s, SCENARIO);
  expect(await mark(s, SCENARIO)).toEqual([]);
});

test("a proposal attaches a line again that was given up: nothing to compare yet", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }) });
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER }) });
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER, release: "system neu" }) });
  expect(await mark(s)).toEqual([]);
  const { ref, merge } = await propose(s, {
    [EINKAUF]: einkauf({ describes: both, release: "system neu" }),
  });
  await agree(s, ref);
  const proposed = await mark(s, ref);
  await merge();
  expect(await mark(s)).toEqual([]);
  expect(proposed).toEqual([]);
});

test("a process without steps that is gone is named by its id", async () => {
  const s = await start();
  const with2 = `${einkauf({ describes: "describes leer" }).replace(/\n}\n$/, "")}\n  process leer "Leer" {\n  }\n}\n`;
  await commit(s, "main", { [EINKAUF]: with2, [TEXT]: "Leer.\n" });
  expect((await textAt(s)).basis).toHaveLength(1);
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: "" }) });
  await agree(s, "main");
  expect(await mark(s)).toEqual(["leer: gone"]);
});

test("of two documents with one text one is removed and the other gets its key: no approval with it", async () => {
  const s = await start();
  const A = "departments/einkauf/a.c4v";
  const kopie = "document:einkauf.kopie";
  await commit(s, "main", {
    [A]: more("kopie", "kopie.md", RELEASE),
    "departments/einkauf/kopie.md": "Alt.\n",
  });
  await confirm(s);
  expect(await agree(s, "main")).toMatchObject({ [DOCUMENT]: "approved", [kopie]: "taken-over" });
  const without = einkauf().replace(/\n {2}document bestellen[\s\S]*?\n {2}\}/, "");
  await commit(s, "main", { [EINKAUF]: without }, { delete: [TEXT] });
  await commit(
    s,
    "main",
    { [A]: more("bestellen", "kopie.md", RELEASE) },
    { renamedKeys: { [kopie]: DOCUMENT } },
  );
  expect(await agree(s, "main")).toMatchObject({ [DOCUMENT]: "taken-over" });
});

/** The go-live, with its conflict decided for the file of main. */
async function goLiveKeepingMain(s: Started) {
  const made = await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    "/api/v1/scenarios/neues-erp/proposals",
    { title: "Go-live", expectedHead: await s.workspace.resolve(SCENARIO) },
  );
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const updated = await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    `/api/v1/proposals/${made.body.number}/refresh`,
    {
      expectedHead: made.body.head,
      expectedTargetHead: await s.workspace.resolve("main"),
      resolutions: [{ path: EINKAUF, take: "target" }],
    },
  );
  expect(updated.status, JSON.stringify(updated.body)).toBe(200);
  await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    `/api/v1/proposals/${made.body.number}/merge`,
    {
      expectedHead: await s.workspace.resolve(`proposal/${made.body.number}`),
      expectedTargetHead: await s.workspace.resolve("main"),
    },
  ).then(({ status, body }) => expect(status, JSON.stringify(body)).toBe(200));
}

test("given up in the scenario, kept by the go-live's conflict: the step that goes counts", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }) });
  await scenario(s);
  await commit(s, SCENARIO, { [EINKAUF]: einkauf({ describes: ORDER }) });
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: `${both}\n    // bleibt` }) });
  await goLiveKeepingMain(s);
  expect((await textAt(s)).basis).toHaveLength(2);
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER, release: null }) });
  await agree(s, "main");
  expect(await mark(s)).toEqual(["Freigeben: gone"]);
});

test("a line main kept in the go-live's conflict stays confirmed for its step of now", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }) });
  await scenario(s);
  await commit(s, SCENARIO, { [EINKAUF]: einkauf({ describes: ORDER }) });
  await commit(s, "main", {
    [EINKAUF]: einkauf({ describes: `${both}\n    // bleibt`, release: "system neu" }),
  });
  expect(await mark(s)).toEqual(["Freigeben: system ERP -> Neues ERP"]);
  await confirm(s);
  await goLiveKeepingMain(s);
  await agree(s, "main");
  expect(await mark(s)).toEqual([]);
});

test.each([
  ["the step goes with the first save after the upgrade", false],
  ["the step was gone before the upgrade", true],
])("a line given up with 0.6.0, which did not record it: %s", async (_, before) => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }) });
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER }) });
  const forget = () => s.db.delete(documentFactRows).where(isNotNull(documentFactRows.line));
  if (!before) await forget();
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER, release: null }) });
  if (before) {
    await forget();
    s.app.documentApprovals.records.changed();
    // Nothing tells until the sweep, which every start makes, has looked it up.
    expect(await mark(s)).toEqual(["Freigeben: gone"]);
    await s.app.documentApprovals.sweep(undefined, 0);
  }
  expect(await agree(s, "main")).toMatchObject({ [DOCUMENT]: "taken-over" });
});

test("an adopted repository with an older branch: main gave the line up before its step went", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  await writeCommits(s.repoPath, [
    { ref: "main", parent, files: { [EINKAUF]: einkauf({ describes: both }), [TEXT]: "Neu.\n" } },
    { ref: "main", parent: 0, files: { [EINKAUF]: einkauf({ describes: ORDER }) } },
    { ref: "main", parent: 1, files: { [EINKAUF]: einkauf({ describes: ORDER, release: null }) } },
    { ref: "scenario/alt", parent: 0, files: { "catalog/stoerungen.md": "Alt.\n" } },
  ]);
  await s.app.documentApprovals.sweep(undefined, 0);
  await agree(s, "main");
  expect(await mark(s)).toEqual([]);
});

test("two documents of one text in a version nothing is recorded for are both marked", async () => {
  const s = await start();
  const parent = (await s.workspace.resolve("main")) as string;
  const [, second] = (await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent,
      files: {
        [TEXT]: "Zwei.\n",
        "departments/einkauf/a.c4v": more("kopie", "kopie.md", ORDER),
        "departments/einkauf/kopie.md": "Zwei.\n",
      },
    },
    { ref: "main", parent: 0, files: { [EINKAUF]: einkauf({ order: "system neu" }) } },
    {
      ref: "main",
      parent: 1,
      files: { [TEXT]: "Drei.\n", "departments/einkauf/kopie.md": "Vier.\n" },
    },
  ])) as [string, string];
  await s.app.documentApprovals.sweep(undefined, 0);
  expect(await agree(s, second)).toMatchObject({
    [DOCUMENT]: "taken-over*",
    "document:einkauf.kopie": "taken-over*",
  });
});

test("a line given up on main before the scenario's text went live: the step may go", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }) });
  await scenario(s);
  await commit(s, SCENARIO, { [TEXT]: "Vom Szenario.\n" });
  await confirm(s, s.kai, SCENARIO);
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER }) });
  await goLive(s);
  expect(await agree(s, "main")).toMatchObject({ [DOCUMENT]: "approved" });
  await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER, release: null }) });
  expect(await agree(s, "main")).toMatchObject({ [DOCUMENT]: "approved" });
});

test("a list read while a rename is being saved is not kept", async () => {
  const s = await start();
  await confirm(s);
  const commitFiles = s.workspace.commit.bind(s.workspace);
  const during = vi.spyOn(s.workspace, "commit").mockImplementation(async (request) => {
    const result = await commitFiles(request);
    // Another person's page asks for the list right now.
    await states(s);
    return result;
  });
  await commit(
    s,
    "main",
    {
      [SYSTEMS]: systems('erp2 "ERP"'),
      [EINKAUF]: einkauf({ order: "system erp2", release: "system erp2" }),
      [DOCS]: guide("erp2"),
    },
    { renamedKeys: { "element:erp": "element:erp2" } },
  );
  during.mockRestore();
  expect(await agree(s, "main")).toEqual({ [DOCUMENT]: "approved", [GUIDE]: "taken-over" });
});

test("one new key on both sides of a merge: list and page agree without the history in memory", async () => {
  const s = await start();
  await scenario(s);
  await commit(s, "main", { "catalog/z.c4v": 'system zus "Z" {\n  category erp\n}\n' });
  await commit(
    s,
    "main",
    { "catalog/z.c4v": 'system zus2 "Z" {\n  category erp\n}\n' },
    { renamedKeys: { "element:zus": "element:zus2" } },
  );
  await commit(s, SCENARIO, {
    "catalog/y.c4v": 'system zus "Y" {\n  category erp\n}\n',
    [EINKAUF]: einkauf({ order: "system zus" }),
    [TEXT]: "Szenario.\n",
  });
  await goLive(s);
  await commit(s, "main", { [EINKAUF]: einkauf({ order: "system zus2" }) });
  // As after a restart, or eight other versions.
  s.app.documentApprovals.histories.clear();
  s.app.documentApprovals.records.changed();
  const list = await states(s);
  expect(await mark(s)).toEqual(["Bestellen: system Y -> Z"]);
  s.app.documentApprovals.records.changed();
  const after = await states(s);
  expect(list).toEqual(after);
});

test.each(["scenario first", "main first"])(
  "a line attached on both sides, %s: the facts that fit count",
  async (order) => {
    const s = await start();
    await scenario(s);
    const inScenario = async () => {
      await commit(s, SCENARIO, { [EINKAUF]: einkauf({ release: "system neu" }) });
      await commit(s, SCENARIO, { [EINKAUF]: einkauf({ describes: both, release: "system neu" }) });
    };
    const onMain = () => commit(s, "main", { [EINKAUF]: einkauf({ describes: both }) });
    if (order === "scenario first") {
      await inScenario();
      await onMain();
    } else {
      await onMain();
      await inScenario();
    }
    expect(await mark(s, SCENARIO)).toEqual([]);
    await goLive(s);
    await agree(s, "main");
    expect(await mark(s)).toEqual([]);
  },
);

describe("texts nothing is recorded for yet, in a proposal", () => {
  /** As in an adopted repository, or after a crash, before the sweep has run. */
  const unrecorded = async (s: Started) => {
    await s.db.delete(documentApprovals);
    await s.db.delete(documentFactRows);
    s.app.documentApprovals.records.changed();
  };

  test("the list says what the page says: only what the proposal changes is nobody's yet", async () => {
    const s = await start();
    const { ref } = await propose(s, { [TEXT]: "Neu.\n" });
    await unrecorded(s);
    expect(await agree(s, ref)).toEqual({ [DOCUMENT]: "proposed", [GUIDE]: "taken-over" });
  });

  test("also for a text its target has by now", async () => {
    const s = await start();
    const { ref } = await propose(s, { [TEXT]: "Neu.\n" });
    await commit(s, "main", { [TEXT]: "Neu.\n" });
    await unrecorded(s);
    expect(await agree(s, ref)).toEqual({ [DOCUMENT]: "taken-over", [GUIDE]: "taken-over" });
  });

  test("and for one made from a scenario", async () => {
    const s = await start();
    await scenario(s);
    await commit(s, SCENARIO, { [TEXT]: "Im Szenario.\n" });
    const { ref } = await proposeScenario(s);
    await unrecorded(s);
    expect(await agree(s, ref)).toEqual({ [DOCUMENT]: "taken-over", [GUIDE]: "taken-over" });
  });
});
