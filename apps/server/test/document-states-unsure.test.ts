// Right after a repository was adopted nothing is recorded about its texts. The list of documents looks up a few of them, says of all others that it does not know yet, and is right once
// the sweep was there (#823).
import { type DocumentStatesResponse, KnowledgeSearchResponse } from "@c4visual/api-contract";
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
  document a${at} "Anleitung ${at}" { kind work_instruction  file "a${at}.md"  describes p${at} step "s" }`,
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
/** What a test of the tries needs: the sweep that runs or waits, and a clock to set. */
const insideOf = (s: Started) => {
  const inside = s.app.documentApprovals as unknown as {
    records: { add: (...rows: unknown[]) => Promise<void> };
    recordsWith: (...all: unknown[]) => Promise<unknown>;
    sweeper: {
      now: () => Date;
      sweepHead: (head: string) => Promise<boolean>;
      failed: ReadonlyMap<string, { readonly tries: number }>;
      sweeping: Promise<void>;
    };
  };
  const { sweeper } = inside;
  const clock = { now: Date.now() };
  sweeper.now = () => new Date(clock.now);
  const isUnsure = async () => (await statesOf(s, "main")).some((one) => one.unsure);
  return { inside, sweeper, clock, isUnsure };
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

test("the search over everything says of the same documents that it does not know yet, and later what has changed", async () => {
  const { s } = await adopted();
  const search = async () => {
    const { status, body } = await call(s, s.expert, "POST", "/api/v1/knowledge/search", {
      ...{ queries: ["Text"], layers: ["documents"], limit: 50 },
    });
    expect(status, JSON.stringify(body)).toBe(200);
    return KnowledgeSearchResponse.parse(body).documents.hits.filter(({ document }) =>
      document.startsWith("document:lager."),
    );
  };
  const hits = await search();
  expect(hits).toHaveLength(TEXTS);
  const unsure = hits.filter((one) => one.unsure);
  const named = (all: readonly { readonly document: string }[]) =>
    all.map(({ document }) => document).sort();
  expect(unsure.length).toBeGreaterThan(0);
  expect(unsure.length).toBeLessThan(TEXTS);
  // The list may know more a moment later, since the sweep is on its way, but never less.
  const listed = (await statesOf(s, "main")).filter((one) => one.unsure);
  expect(named(unsure)).toEqual(expect.arrayContaining(named(listed)));
  // Not there at all where it does not hold, so an answer reads as it did before.
  expect(hits.filter((one) => "unsure" in one)).toEqual(unsure);

  await s.app.documentApprovals.sweep();
  const then = await search();
  // The system of each step has changed since: known now, and said.
  expect(then.map(({ state, changed }) => [state, changed])).toEqual(
    numbers.map(() => ["taken-over", true]),
  );
  expect(then.some((one) => "unsure" in one)).toBe(false);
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
  await s.app.documentApprovals.sweep();
  expect((await call(s, s.expert, "GET", url)).body.unsure).toBeUndefined();
});

test("a normal save leaves nothing to look up", async () => {
  const s = await start();
  const { documents } = (await call(s, s.expert, "GET", `${refUrl("main")}/documents/states`))
    .body as DocumentStatesResponse;
  expect(documents.length).toBeGreaterThan(0);
  expect(documents.some(({ unsure }) => unsure)).toBe(false);
});

test("a version whose sweep fails stays unsure, and the list that is open brings the next try after a minute", async () => {
  const { s } = await adopted();
  const { inside, sweeper, clock, isUnsure } = insideOf(s);
  const add = vi.spyOn(inside.records, "add").mockRejectedValue(new Error("no database"));
  for (let at = 0; at < 3; at++) {
    expect(await isUnsure()).toBe(true);
    await sweeper.sweeping;
  }
  // The main version once, and nothing more until a minute is over.
  const tried = add.mock.calls.length;
  expect(tried).toBeGreaterThanOrEqual(TEXTS);
  expect(await isUnsure()).toBe(true);
  await sweeper.sweeping;
  expect(add).toHaveBeenCalledTimes(tried);
  add.mockRestore();
  clock.now += 60_000;
  expect(await isUnsure()).toBe(true);
  await sweeper.sweeping;
  expect(await isUnsure()).toBe(false);
});

test("the open list alone brings each next try in time, one for all readers, and the last failure ends it (#904)", async () => {
  const { s } = await adopted();
  const { inside, sweeper, clock, isUnsure } = insideOf(s);
  const sweep = vi.spyOn(sweeper, "sweepHead").mockRejectedValue(new Error("no database"));
  const looks = vi.spyOn(inside, "recordsWith");
  const tries = () => [...sweeper.failed.values()].map((one) => one.tries);
  expect(await isUnsure()).toBe(true);
  await sweeper.sweeping;
  expect(tries()).toEqual([1]);
  const looked = looks.mock.calls.length;
  for (const [at, minutes] of [1, 5, 15].entries()) {
    clock.now += minutes * 60_000 - 1;
    expect(await isUnsure()).toBe(true);
    await sweeper.sweeping;
    expect(sweep).toHaveBeenCalledTimes(at + 1);
    // All that time they get the answer that is there: nobody looks into the history for it again.
    expect(looks).toHaveBeenCalledTimes(looked);
    clock.now += 1;
    const answers = await Promise.all([isUnsure(), isUnsure(), isUnsure()]);
    await sweeper.sweeping;
    expect(sweep).toHaveBeenCalledTimes(at + 2);
    // The last try may be over before the last of them has its answer.
    if (minutes === 15) continue;
    expect(answers).toEqual([true, true, true]);
    expect(tries()).toEqual([at + 2]);
  }
  expect(await isUnsure()).toBe(false);
  expect(tries()).toEqual([]);
  expect(sweep).toHaveBeenCalledTimes(4);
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
