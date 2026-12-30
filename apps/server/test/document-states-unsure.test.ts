// Right after a repository was adopted nothing is recorded about its texts. The list of documents looks up a few of them, says of all others that it does not know yet, and is right once
// the sweep was there (#823).
import {
  AffectedDocumentsResponse,
  type DocumentStatesResponse,
  WaitingResponse,
} from "@c4visual/api-contract";
import { expect, test, vi } from "vitest";
import {
  ADOPTER,
  call,
  refUrl,
  type Started,
  useApprovals,
} from "./document-approvals-fixtures.ts";
import { writeCommits } from "./git-seed.ts";
import { sessionFor } from "./helpers.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const { start, startServer } = useApprovals();
const TEXTS = 25;
const FILE = "departments/lager/lager.c4v";
const numbers = Array.from({ length: TEXTS }, (_, at) => at);

const lager = (system: string) => `department lager "Lager" {
  role r "Rolle"
${numbers
  .map(
    (at) => `  process p${at} "Prozess ${at}" { step s "Schritt" { role r  system ${system} } }
  document a${at} "Anleitung ${at}" { kind ${at % 2 === 0 ? "test_case" : "work_instruction"}  file "a${at}.md"  describes p${at} step "s" }`,
  )
  .join("\n")}
}
`;
const texts = (what: string) =>
  Object.fromEntries(numbers.map((at) => [`departments/lager/a${at}.md`, `${what} ${at}.\n`]));

/** 25 texts came in with somebody else's git, and then the system of each step changed. */
async function adopted() {
  const s = await start();
  const [base = ""] = await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent: s.main,
      files: { [FILE]: lager("erp"), ...texts("Text") },
      author: ADOPTER,
    },
    { ref: "main", parent: 0, files: { [FILE]: lager("neu") }, author: ADOPTER },
  ]);
  return { s, base };
}

const statesOf = async (s: Started, ref: string) => {
  const { documents } = (await call(s, s.expert, "GET", `${refUrl(ref)}/documents/states`))
    .body as DocumentStatesResponse;
  return documents.filter(({ document }) => document.startsWith("document:lager."));
};
/** What the page of the document says. */
const pageOf = async (s: Started, ref: string, document: string) => {
  const { body } = await call(
    s,
    s.expert,
    "GET",
    `${refUrl(ref)}/documents/${encodeURIComponent(document)}`,
  );
  return {
    state: body.approval?.state ?? "proposed",
    changed: body.approval !== null && body.standing.changes.length > 0,
  };
};

test("the list never contradicts the page of a document: it is right, or says that it does not know yet", async () => {
  const { s } = await adopted();
  const first = await statesOf(s, "main");
  expect(first).toHaveLength(TEXTS);
  const unsure = first.filter((one) => one.unsure);
  // One request looks up some at once; the rest waits for the sweep.
  expect(unsure.length).toBeGreaterThan(0);
  expect(unsure.length).toBeLessThan(TEXTS);
  for (const { document, state, changed, unsure: guess } of first)
    if (guess !== true) expect(await pageOf(s, "main", document)).toEqual({ state, changed });

  await s.app.documentApprovals.sweep();
  const then = await statesOf(s, "main");
  expect(then.filter((one) => one.unsure)).toEqual([]);
  expect(then.every(({ state, changed }) => state === "taken-over" && changed)).toBe(true);
  expect(await pageOf(s, "main", unsure[0]?.document ?? "")).toEqual({
    ...{ state: "taken-over", changed: true },
  });
});

test("asking for the list is enough: nobody has to wait for the next hour", async () => {
  const { s } = await adopted();
  expect((await statesOf(s, "main")).some((one) => one.unsure)).toBe(true);
  await expect
    .poll(async () => (await statesOf(s, "main")).some((one) => one.unsure), {
      timeout: 8000,
      interval: 100,
    })
    .toBe(false);
});

test("texts that only a branch of its own has are nobody's, once every shared version was looked at", async () => {
  const { s } = await adopted();
  await s.app.documentApprovals.sweep();
  const main = (await s.workspace.resolve("main")) as string;
  const [only = ""] = await writeCommits(s.repoPath, [
    { ref: "proposal/9", parent: main, files: texts("Nur Vorschlag"), author: ADOPTER },
  ]);
  const states = await statesOf(s, only);
  expect(states).toHaveLength(TEXTS);
  expect(states.every(({ state, unsure }) => state === "proposed" && unsure === undefined)).toBe(
    true,
  );
});

test("the documents a change touches say of how many the state is a guess", async () => {
  const { s, base } = await adopted();
  const url = `/api/v1/compare/documents?base=${base}&head=main&mode=direct`;
  const { status, body } = await call(s, s.expert, "GET", url);
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.unsure).toBeGreaterThan(0);
  // A test case stands beside its process as well, and says the same there.
  const marked = ({ documents, processes }: AffectedDocumentsResponse) => {
    const tests = processes.flatMap(({ testCases }) => testCases);
    const unsure = new Set(documents.flatMap(({ document, unsure }) => (unsure ? [document] : [])));
    expect(tests.map(({ document, unsure }) => [document, unsure])).toEqual(
      tests.map(({ document }) => [document, unsure.has(document) ? true : undefined]),
    );
    return tests.filter(({ unsure }) => unsure).length;
  };
  expect(marked(AffectedDocumentsResponse.parse(body))).toBeGreaterThan(0);
  await s.app.documentApprovals.sweep();
  const then = (await call(s, s.expert, "GET", url)).body;
  expect(then.unsure).toBeUndefined();
  expect(marked(AffectedDocumentsResponse.parse(then))).toBe(0);
});

test("„Zu erledigen“ is not complete while a state is a guess, and counts right by itself afterwards", async () => {
  const { s } = await adopted();
  const waiting = async () => {
    const url = `${refUrl("main")}/waiting?for=experts`;
    const { status, body } = await call(s, s.expert, "GET", url);
    expect(status, JSON.stringify(body)).toBe(200);
    const { complete, unconfirmed } = WaitingResponse.parse(body);
    return { complete, changed: unconfirmed.changed };
  };
  /** The first answer that is complete; one before it never says more than is known. */
  const first = await waiting();
  expect(first.complete).toBe(false);
  expect(first.changed).toBeLessThan(TEXTS);
  // Nobody sweeps here: that somebody asks is enough.
  await expect.poll(waiting, { timeout: 15_000, interval: 200 }).toMatchObject({ complete: true });
  expect(await waiting()).toEqual({ complete: true, changed: TEXTS });
});

test("a normal save leaves nothing to look up", async () => {
  const s = await start();
  const { documents } = (await call(s, s.expert, "GET", `${refUrl("main")}/documents/states`))
    .body as DocumentStatesResponse;
  expect(documents.length).toBeGreaterThan(0);
  expect(documents.some(({ unsure }) => unsure)).toBe(false);
});

test("a version whose sweep fails stays unsure and is tried again, but not at every question", async () => {
  const { s } = await adopted();
  const records = s.app.documentApprovals as unknown as {
    records: { add: (...rows: unknown[]) => Promise<void> };
  };
  const add = vi.spyOn(records.records, "add").mockRejectedValue(new Error("no database"));
  expect((await statesOf(s, "main")).some((one) => one.unsure)).toBe(true);
  await expect
    .poll(() => add.mock.calls.length, { timeout: 8000, interval: 50 })
    .toBeGreaterThanOrEqual(TEXTS);
  for (let at = 0; at < 3; at++)
    expect((await statesOf(s, "main")).some((one) => one.unsure)).toBe(true);
  await s.app.documentApprovals.sweep([]);
  // The main version once, and nothing more until a minute is over.
  const tried = add.mock.calls.length;
  await statesOf(s, "main");
  await s.app.documentApprovals.sweep([]);
  expect(add).toHaveBeenCalledTimes(tried);
  add.mockRestore();
  await s.app.documentApprovals.sweep();
  expect((await statesOf(s, "main")).some((one) => one.unsure)).toBe(false);
});

test("an answer during which the sweep came to its end says that it is old", async () => {
  const { s } = await adopted();
  const inside = s.app.documentApprovals as unknown as {
    recordsWith: (...all: unknown[]) => Promise<unknown>;
  };
  const real = inside.recordsWith.bind(inside);
  let isFirst = true;
  const walk = vi.spyOn(inside, "recordsWith").mockImplementation(async (...all) => {
    if (isFirst) {
      isFirst = false;
      await s.app.documentApprovals.sweep();
    }
    return real(...all);
  });
  const states = await statesOf(s, "main");
  walk.mockRestore();
  for (const { document, state, changed, unsure } of states)
    if (unsure !== true) expect(await pageOf(s, "main", document)).toEqual({ state, changed });
  expect(
    (await statesOf(s, "main")).every(({ changed, unsure }) => changed && unsure === undefined),
  ).toBe(true);
});

test("after a restart an install that has its records shows no guess, not even in its first answer", async () => {
  const { s } = await adopted();
  await s.app.documentApprovals.sweep();
  // The same data and repository in a new server, which has looked at nothing yet.
  const again = await startServer({
    config: { repoPath: s.repoPath },
    database: s.server,
    deps: { workspace: s.workspace, documentApprovals: { settleMs: 60_000 } },
  });
  await again.app.ready();
  const sweep = vi.spyOn(again.app.documentApprovals, "sweep");
  const { cookie } = await sessionFor(again, [{ role: "expert" }]);
  const answer = await again.app.inject({
    method: "GET",
    url: `${refUrl("main")}/documents/states`,
    headers: { cookie },
  });
  const { documents } = answer.json() as DocumentStatesResponse;
  const mine = documents.filter(({ document }) => document.startsWith("document:lager."));
  expect(mine).toHaveLength(TEXTS);
  expect(mine.every(({ changed, unsure }) => changed && unsure === undefined)).toBe(true);
  expect(sweep).not.toHaveBeenCalled();
});
