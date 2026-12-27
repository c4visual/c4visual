// „Betroffene Dokumente“ (#574) over REST on real git repositories: how far each document is in the newer version, from the
// approvals, the confirmations and the open proposals. The reasons have their tests in `packages/model`.
import { AffectedDocumentsResponse } from "@c4visual/api-contract";
import { describe, expect, test, vi } from "vitest";
import {
  call,
  commit,
  confirm,
  DOCUMENT,
  EINKAUF,
  einkauf,
  GUIDE,
  goLive,
  propose,
  SCENARIO,
  type Started,
  SYSTEMS,
  scenario,
  systems,
  TEXT,
  useStanding,
} from "./document-standing-fixtures.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const start = useStanding();
const ELSEWHERE = "document:einkauf.woanders";
const NEW_SYSTEM = { [EINKAUF]: einkauf({ order: "system neu" }) };

async function affected(s: Started, base = "main", head = SCENARIO, mode = "fork") {
  const query = new URLSearchParams({ base, head, mode });
  const url = `/api/v1/compare/documents?${query}`;
  const { status, body } = await call(s, { cookie: s.expert.cookie }, "GET", url);
  expect(status, JSON.stringify(body)).toBe(200);
  return AffectedDocumentsResponse.parse(body);
}

/** Each document with its state and its reasons: `not-revised: facts`. */
async function list(...args: Parameters<typeof affected>) {
  return Object.fromEntries(
    (await affected(...args)).documents.map(({ document, state, reasons }) => [
      document,
      `${state}: ${reasons.map(({ reason }) => reason).join(", ")}`,
    ]),
  );
}

/** `file` with a test case at the ordering step. */
const withTest = (file: string) =>
  file.replace(
    /\n\}\n$/,
    '\n  document pruefung "Prüfung" {\n    kind test_case\n    file "pruefung.md"\n    describes p2p step "bestellen"\n  }\n}\n',
  );

describe("the state of a document in a scenario", () => {
  test("from „nicht überarbeitet“ over its own text to ready, and back when the step changes again", async () => {
    const s = await start();
    await scenario(s);
    expect(await affected(s)).toMatchObject({ documents: [], processes: [] });
    await commit(s, SCENARIO, NEW_SYSTEM);
    expect(await list(s)).toEqual({
      [DOCUMENT]: "not-revised: facts",
      [ELSEWHERE]: "elsewhere: facts",
    });
    // An Expert's text for the new step: the department has not said that it is right.
    await commit(s, SCENARIO, { [TEXT]: "Im neuen ERP.\n" });
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "taken-over: text, facts" });
    await confirm(s, s.kai, SCENARIO);
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "ready: text, facts" });
    await commit(s, SCENARIO, { [EINKAUF]: einkauf({ order: "manual" }) });
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "step-changed: text, facts" });
  });

  test("the same text, confirmed for the new step: ready, and „Schritt seither geändert“ after the next change", async () => {
    const s = await start();
    await scenario(s);
    await commit(s, SCENARIO, NEW_SYSTEM);
    await confirm(s, s.kai, SCENARIO);
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "ready: facts" });
    await commit(s, SCENARIO, { [EINKAUF]: einkauf({ order: "manual" }) });
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "step-changed: facts" });
  });

  test("a word given before the scenario began says nothing about its steps", async () => {
    const s = await start();
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "manual" }) });
    await confirm(s);
    await scenario(s);
    await commit(s, SCENARIO, NEW_SYSTEM);
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "not-revised: facts" });
  });

  test("a document of the catalog, and one that is gone", async () => {
    const s = await start();
    await scenario(s);
    const gone = einkauf().replace(/\n {2}document woanders[\s\S]*?\n {2}\}/, "");
    await commit(s, SCENARIO, {
      [SYSTEMS]: systems('erp "ERP"', '  properties { "lifecycle" "phase_out" }\n'),
      [EINKAUF]: gone,
    });
    expect(await list(s)).toEqual({
      [GUIDE]: "not-revised: facts",
      [ELSEWHERE]: "null: removed",
    });
  });
});

describe("open proposals", () => {
  test("one for the scenario makes its document wait; one for main, or merged, does not", async () => {
    const s = await start();
    await scenario(s);
    await commit(s, SCENARIO, NEW_SYSTEM);
    await propose(s, { [TEXT]: "Für main.\n" });
    // Changes a process of the department and none of its documents.
    await propose(s, { [EINKAUF]: einkauf({ order: "system neu", release: "manual" }) }, SCENARIO);
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "not-revised: facts" });
    const { number, merge } = await propose(s, { [TEXT]: "Im neuen ERP.\n" }, SCENARIO);
    const waiting = (await affected(s)).documents.find(({ document }) => document === DOCUMENT);
    expect(waiting).toMatchObject({ state: "waiting", proposal: number });
    await merge();
    expect(await list(s)).toMatchObject({ [DOCUMENT]: "taken-over: text, facts" });
  });

  test("the list of a proposal: every document it changes itself waits", async () => {
    const s = await start();
    const files = {
      [EINKAUF]: einkauf({ order: "system neu" }),
      [SYSTEMS]: systems('erp "ERP 2027"'),
      [TEXT]: "Im neuen ERP.\n",
    };
    const { ref } = await propose(s, files);
    const { documents } = await affected(s, "main", ref);
    expect(documents.map(({ document, state, proposal }) => [document, state, proposal])).toEqual([
      [DOCUMENT, "waiting", null],
      [ELSEWHERE, "elsewhere", null],
      [GUIDE, "not-revised", null],
    ]);
  });
});

test("a text that main changed as well, under the name it has there", async () => {
  const s = await start();
  await scenario(s);
  await commit(s, SCENARIO, { [TEXT]: "Im neuen ERP.\n" });
  await commit(
    s,
    "main",
    {
      [EINKAUF]: einkauf().replace(
        'document bestellen "Bestellen"',
        'document anlegen "Bestellen"',
      ),
      [TEXT]: "Korrigiert.\n",
    },
    { renamedKeys: { [DOCUMENT]: "document:einkauf.anlegen" } },
  );
  const [document] = (await affected(s)).documents;
  expect(document?.reasons).toEqual([
    { reason: "text" },
    { reason: "base-text", document: "document:einkauf.anlegen" },
  ]);
});

test("after an update from main that kept the scenario's text, main's correction is still named", async () => {
  const s = await start();
  await scenario(s);
  const written = await commit(s, SCENARIO, { [TEXT]: "Im neuen ERP.\n" });
  const main = await commit(s, "main", { [TEXT]: "Korrigiert.\n" });
  const url = "/api/v1/scenarios/neues-erp/refresh";
  const body = {
    expectedHead: written,
    expectedMainHead: main,
    resolutions: [{ path: TEXT, take: "proposal" }],
  };
  const updated = await call(s, { cookie: s.expert.cookie }, "POST", url, body);
  expect(updated.status, JSON.stringify(updated.body)).toBe(200);
  expect(await list(s)).toEqual({ [DOCUMENT]: "taken-over: text, base-text" });
  // Main's text taken over by hand: nothing is left to compare.
  await commit(s, SCENARIO, { [TEXT]: "Korrigiert.\n" });
  expect(await list(s)).toEqual({});
});

test("a proposal that only renames a process does not make its documents wait", async () => {
  const s = await start();
  await scenario(s);
  await commit(s, SCENARIO, NEW_SYSTEM);
  const renamed = (NEW_SYSTEM[EINKAUF] as string).replaceAll("p2p", "beschaffen");
  const sent = await call(s, { cookie: s.expert.cookie }, "POST", "/api/v1/proposals", {
    title: "Umbenennen",
    target: SCENARIO,
    baseCommit: await s.workspace.resolve(SCENARIO),
    origin: "editor",
    changes: { upsert: [{ path: EINKAUF, content: renamed }] },
    renamedKeys: { "process:p2p": "process:beschaffen" },
  });
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
  expect(await list(s)).toMatchObject({ [DOCUMENT]: "not-revised: facts" });
  expect(await list(s, SCENARIO, `proposal/${sent.body.number}`)).toEqual({});
});

test("many open proposals leave the models of the open pages in memory", async () => {
  const s = await start();
  await scenario(s);
  await commit(s, SCENARIO, NEW_SYSTEM);
  for (const index of [1, 2, 3]) {
    await propose(s, { [TEXT]: `Fassung ${index}.\n` }, SCENARIO);
  }
  const { models } = s.app;
  const kept = vi.spyOn(models, "compiledCommit");
  const aside = vi.spyOn(models, "compiledAside");
  const waiting = (await affected(s)).documents.find(({ document }) => document === DOCUMENT);
  expect(waiting).toMatchObject({ state: "waiting" });
  const heads = await s.workspace.resolveAll(["proposal/1", "proposal/2", "proposal/3"]);
  expect(aside.mock.calls.map(([commit]) => commit)).toEqual(expect.arrayContaining(heads));
  expect(kept.mock.calls.filter(([commit]) => heads.includes(commit))).toEqual([]);
  // Asked again, also after the scenario moved on: what each proposal changes is known.
  aside.mockClear();
  await commit(s, SCENARIO, { [EINKAUF]: einkauf({ order: "manual" }) });
  await affected(s);
  expect(aside).not.toHaveBeenCalled();
});

test("the processes that changed: their test cases, the review status and a missing instruction", async () => {
  const s = await start();
  await scenario(s);
  const reviewed = withTest(einkauf({ order: "system neu" })).replace(
    'process p2p "Purchase-to-Pay" {',
    `process p2p "Purchase-to-Pay" {\n    properties { "review_status" "in_review" }`,
  );
  await commit(s, SCENARIO, {
    [EINKAUF]: reviewed,
    "departments/einkauf/pruefung.md": "Prüfen.\n",
  });
  const changed = async () => (await affected(s)).processes;
  const test = { document: "document:einkauf.pruefung", name: "Prüfung" };
  expect(await changed()).toEqual([
    {
      process: "process:p2p",
      name: "Purchase-to-Pay",
      department: "org:einkauf",
      change: "changed",
      instructionMissing: false,
      reviewStatus: "in_review",
      testCases: [{ ...test, state: "taken-over" }],
    },
  ]);
  await confirm(s, s.kai, SCENARIO, test.document);
  expect((await changed())[0]?.testCases).toEqual([{ ...test, state: "ready" }]);
});

test("two versions compared directly, and what cannot be compared", async () => {
  const s = await start();
  await scenario(s);
  await commit(s, SCENARIO, NEW_SYSTEM);
  const before = await s.workspace.resolve("main");
  await goLive(s);
  expect(await list(s, before as string, "main", "direct")).toMatchObject({
    [DOCUMENT]: "not-revised: facts",
  });
  expect(await list(s, "main", "main", "direct")).toEqual({});
  const url = "/api/v1/compare/documents?base=main&head=scenario/fehlt";
  expect(await call(s, { cookie: s.kai.cookie }, "GET", url)).toMatchObject({
    status: 404,
    body: { code: "ref_not_found" },
  });
});
