// Right after a repository was adopted nothing is recorded about its texts. The list of documents looks up a few of them, says of all others that it does not know yet, and is right once
// the sweep was there (#823).
import {
  AffectedDocumentsResponse,
  type DocumentStatesResponse,
  KnowledgeSearchResponse,
  WaitingResponse,
} from "@c4visual/api-contract";
import { expect, test, vi } from "vitest";
import { NO_RECORDS } from "../src/documents/standing.ts";
import { VersionTexts } from "../src/waiting/version-texts.ts";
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
/**
 * More texts than one request looks up. Each costs a walk through git of about a tenth of a second, so the tests have few and a small limit; the server's own is held by
 * the last test.
 */
const TEXTS = 6;
const LOOKED_UP = 3;
const FILE = "departments/lager/lager.c4v";
const numbersTo = (count: number) => Array.from({ length: count }, (_, at) => at);

const lager = (system: string, count: number) => `department lager "Lager" {
  role r "Rolle"
${numbersTo(count)
  .map(
    (at) => `  process p${at} "Prozess ${at}" { step s "Schritt" { role r  system ${system} } }
  document a${at} "Anleitung ${at}" { kind ${at % 2 === 0 ? "test_case" : "work_instruction"}  file "a${at}.md"  describes p${at} step "s" }`,
  )
  .join("\n")}
}
`;
const texts = (what: string, count = TEXTS) =>
  Object.fromEntries(
    numbersTo(count).map((at) => [`departments/lager/a${at}.md`, `${what} ${at}.\n`]),
  );

/** Texts came in with somebody else's git, and then the system of each step changed. */
async function adopted(
  count = TEXTS,
  options: Parameters<typeof start>[0] = { unrecordedMax: LOOKED_UP },
) {
  const s = await start(options);
  const [base = ""] = await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent: s.main,
      files: { [FILE]: lager("erp", count), ...texts("Text", count) },
      author: ADOPTER,
    },
    { ref: "main", parent: 0, files: { [FILE]: lager("neu", count) }, author: ADOPTER },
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
  expect(unsure).toHaveLength(TEXTS - LOOKED_UP);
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
    numbersTo(TEXTS).map(() => ["taken-over", true]),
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
  const first = await waiting();
  expect(first.complete).toBe(false);
  expect(first.changed).toBeLessThan(TEXTS);
  // That somebody asks brings the sweep („asking for the list is enough“); here it is waited for. Then nobody has to do anything but ask again.
  await s.app.documentApprovals.sweep();
  await expect
    .poll(waiting, { timeout: 5000, interval: 100 })
    .toEqual({ complete: true, changed: TEXTS });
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

test("„Zu erledigen“ alone brings each next try as well, and is complete after the last failure (#912)", async () => {
  const { s } = await adopted();
  const { inside, sweeper, clock } = insideOf(s);
  const sweep = vi.spyOn(sweeper, "sweepHead").mockRejectedValue(new Error("no database"));
  // What a few of the texts are looked up for each time costs a second and says nothing here.
  vi.spyOn(inside, "recordsWith").mockResolvedValue(NO_RECORDS);
  const head = (await s.workspace.resolve("main")) as string;
  const list = new VersionTexts({
    approvals: s.app.documentApprovals,
    log: { error: () => {} },
    now: () => new Date(clock.now),
  });
  const isComplete = async () => {
    const answer = await list.read([{ ref: "main", head }], "main", 5000);
    await sweeper.sweeping;
    return answer.get("main")?.current;
  };
  expect(await isComplete()).toBe(false);
  expect(sweep).toHaveBeenCalledTimes(1);
  // Looked at again, but too early for another try.
  clock.now += 10_000;
  expect(await isComplete()).toBe(false);
  expect(sweep).toHaveBeenCalledTimes(1);
  for (const [at, minutes] of [1, 5, 15].entries()) {
    clock.now += minutes * 60_000;
    expect(await isComplete()).toBe(false);
    expect(sweep).toHaveBeenCalledTimes(at + 2);
  }
  clock.now += 10_000;
  expect(await isComplete()).toBe(true);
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

test("without a setting of its own the server looks up twenty at once and says of the others that it does not know yet", async () => {
  const { s } = await adopted(25, {});
  const looks = vi.spyOn(insideOf(s).inside, "recordsWith").mockResolvedValue(NO_RECORDS);
  await statesOf(s, "main");
  expect(looks).toHaveBeenCalledTimes(20);
});
