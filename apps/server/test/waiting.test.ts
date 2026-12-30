import {
  ProposalActivity,
  WaitingCountResponse,
  type WaitingEntry,
  WaitingResponse,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { readerReports, roleAssignments } from "../src/db/schema.ts";
import type { Places } from "../src/reader-reports/places.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import {
  DOCUMENT,
  LAGER,
  lager,
  type Person,
  SCAN,
  SCENARIO,
  STEP,
  useReportWorld,
} from "./reader-report-world.ts";

// „Zu erledigen“ (#573) over REST: what stands in the list of a department and of the Experts, what makes it go, and the numbers.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
const reportWorld = useReportWorld();

const MAIN = "/api/v1/refs/main/waiting";
const at = (ref: string) => `/api/v1/refs/${encodeURIComponent(ref)}/waiting`;
const MINUTE = 60_000;
/** The step buys another system in: the mark of every text about it. */
const withSystem = lager.replace("{ manual }", "{ system erp }");

async function world() {
  let later = 0;
  const now = () => new Date(Date.now() + later);
  const w = await reportWorld({ deps: { now, documentApprovals: { settleMs: 0 } } });
  await w.server.app.documentApprovals.sweep(undefined, 0);
  const settled = () => w.server.app.proposals.approvalsSettled();
  const list = async (who: Person, scope = "org:lager", ref = "main") => {
    // The first look asks for what is not known yet.
    await w.call(who, "GET", `${at(ref)}?for=${scope}`);
    await settled();
    const answer = await w.call(who, "GET", `${at(ref)}?for=${scope}`);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const parsed = WaitingResponse.parse(answer.body);
    expect(parsed.complete).toBe(true);
    return parsed;
  };
  const count = async (who: Person, ref = "main") => {
    const answer = await w.call(who, "GET", `${at(ref)}/count`);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return WaitingCountResponse.parse(answer.body).count;
  };
  const activity = async (who: Person) => {
    const answer = await w.call(who, "GET", "/api/v1/proposals/activity");
    return ProposalActivity.parse(answer.body).awaitingReview;
  };
  const wait = (ms: number) => {
    later += ms;
  };
  return { ...w, list, count, activity, settled, wait };
}

const kinds = (entries: readonly WaitingEntry[]) => entries.map(({ kind }) => kind);

describe("documents to approve", () => {
  test("stand in the department's list until they are merged, and do not count for the Experts", async () => {
    const w = await world();
    expect(await w.list(w.keyuser)).toMatchObject({
      entries: [],
      // The text came with the first commit: nobody of the department has said that it holds.
      unconfirmed: { count: 1, changed: 0 },
      elsewhere: [],
    });
    const proposal = await w.propose(w.expert, { [SCAN]: "# Scannen, neu\n" });
    const { entries } = await w.list(w.keyuser);
    expect(entries).toEqual([
      {
        kind: "approval",
        ref: "main",
        department: "org:lager",
        proposal: proposal.number,
        title: "Anleitung",
        author: "Emil Expert",
        updatedAt: expect.any(String),
        conflict: false,
        byDepartment: true,
      },
    ]);
    expect(await w.count(w.keyuser)).toBe(1);
    expect(await w.activity(w.admin)).toBe(0);
    expect((await w.list(w.admin, "experts")).entries).toEqual([]);
    // An Expert sees the department's list as it is, and has no number of their own at it.
    expect((await w.list(w.admin)).entries).toHaveLength(1);
    expect(await w.count(w.admin)).toBe(0);

    await w.merge(w.keyuser, proposal);
    expect(await w.list(w.keyuser)).toMatchObject({ entries: [], unconfirmed: { count: 0 } });
    expect(await w.count(w.keyuser)).toBe(0);
  });

  test("a process change makes it the Experts'", async () => {
    const w = await world();
    await w.propose(w.keyuser, { [SCAN]: "# Neu\n", [LAGER]: withSystem });
    expect((await w.list(w.keyuser)).entries).toEqual([]);
    expect(await w.activity(w.expert)).toBe(1);
    // Not about documents alone: the list of proposals has it, not this one.
    expect((await w.list(w.expert, "experts")).entries).toEqual([]);
  });

  test("two on the same document: the second conflicts, counts for the Experts and is the department's after the refresh", async () => {
    const w = await world();
    const first = await w.propose(w.expert, { [SCAN]: "# Eins\n" });
    const second = await w.propose(w.expert, { [SCAN]: "# Zwei\n" });
    expect(kinds((await w.list(w.keyuser)).entries)).toEqual(["approval", "approval"]);
    await w.merge(w.keyuser, first);
    const { entries } = await w.list(w.keyuser);
    expect(entries).toMatchObject([{ kind: "approval", proposal: second.number, conflict: true }]);
    expect(await w.count(w.keyuser)).toBe(1);
    expect(await w.activity(w.admin)).toBe(1);
    expect((await w.list(w.expert, "experts")).entries).toMatchObject([
      { proposal: second.number, conflict: true, department: "org:lager" },
    ]);

    await w.ok(
      w.call(w.expert, "POST", `/api/v1/proposals/${second.number}/refresh`, {
        expectedHead: second.head,
        expectedTargetHead: await w.head(),
        resolutions: [{ path: SCAN, take: "proposal" }],
      }),
      200,
    );
    expect((await w.list(w.keyuser)).entries).toMatchObject([
      { proposal: second.number, conflict: false },
    ]);
    expect(await w.activity(w.admin)).toBe(0);
    expect((await w.list(w.expert, "experts")).entries).toEqual([]);
  });

  test("one by the department's only KeyUser is the Experts' turn, and stays in the department's list", async () => {
    const w = await world();
    const { number } = await w.propose(w.keyuser, { [SCAN]: "# Bitte einmal lesen\n" });
    expect((await w.list(w.expert, "experts")).entries).toMatchObject([
      { kind: "approval", proposal: number, department: "org:lager", byDepartment: false },
    ]);
    expect(await w.activity(w.expert)).toBe(1);
    // They may still approve it themselves.
    expect((await w.list(w.keyuser)).entries).toMatchObject([
      { kind: "approval", proposal: number, conflict: false },
    ]);
    const own = await w.call(w.keyuser, "GET", `/api/v1/proposals/${number}`);
    expect(own.body).toMatchObject({
      approval: { by: "department", asksExperts: true, allowed: true },
    });

    // A colleague joins, and leaves again.
    const kim = await w.person("Kim Lager", [{ role: "keyuser", department: "lager" }]);
    expect((await w.list(w.expert, "experts")).entries).toEqual([]);
    expect(await w.activity(w.expert)).toBe(0);
    expect((await w.list(kim)).entries).toHaveLength(1);
    const listed = await w.call(w.keyuser, "GET", "/api/v1/proposals");
    const [shared] = (listed.body as { proposals: { approval: object }[] }).proposals;
    expect(shared?.approval).toEqual({
      by: "department",
      department: "org:lager",
      allowed: true,
      approves: { departments: ["org:lager"], catalog: false },
    });
    await w.server.db.delete(roleAssignments).where(eq(roleAssignments.userId, kim.userId));
    expect(await w.activity(w.expert)).toBe(1);
  });

  test("with a Rückfrage it waits for its author, who is named", async () => {
    const w = await world();
    const proposal = await w.propose(w.expert, { [SCAN]: "# Neu\n" });
    await w.list(w.keyuser);
    await w.ok(
      w.call(w.keyuser, "POST", `/api/v1/proposals/${proposal.number}/comments`, {
        body: "Welche Maske?",
        requestsChanges: true,
      }),
      201,
    );
    const { entries } = await w.list(w.keyuser);
    expect(entries).toMatchObject([
      {
        kind: "question",
        proposal: proposal.number,
        author: "Emil Expert",
        asked: { by: "Lena Lager" },
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain("Maske");
  });

  test("while the answer for new heads is worked out an entry keeps its place", async () => {
    const w = await world();
    await w.propose(w.expert, { [SCAN]: "# Neu\n" });
    await w.list(w.keyuser);
    await w.commit(w.expert, { "catalog/teile.c4v": 'system neu "Neu" { category erp }\n' });
    const answer = await w.call(w.keyuser, "GET", `${MAIN}?for=org:lager`);
    const parsed = WaitingResponse.parse(answer.body);
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.complete).toBe(false);
    expect(await w.activity(w.admin)).toBe(0);
    await w.settled();
  });
});

describe("texts whose step changed", () => {
  test("an approved one is listed until somebody says that it still holds", async () => {
    const w = await world();
    await w.merge(w.keyuser, await w.propose(w.keyuser, { [SCAN]: "# Scannen, geprüft\n" }));
    await w.commit(w.expert, { [LAGER]: withSystem });
    const { entries } = await w.list(w.keyuser);
    expect(entries).toEqual([
      {
        kind: "changed",
        ref: "main",
        department: "org:lager",
        document: "document:lager.scan",
        name: "Ware scannen",
        person: "Lena Lager",
        since: expect.any(String),
      },
    ]);
    const text = await w.call(w.keyuser, "GET", "/api/v1/refs/main/documents/document:lager.scan");
    const { confirm } = (text.body as { standing: { confirm: string } }).standing;
    await w.ok(
      w.call(w.keyuser, "POST", "/api/v1/refs/main/documents/document:lager.scan/confirmation", {
        confirm,
      }),
      200,
    );
    expect((await w.list(w.keyuser)).entries).toEqual([]);
    expect(await w.count(w.keyuser)).toBe(0);
  });

  test("one an Expert changed together with its step has the click beside it, for the department only", async () => {
    const w = await world();
    await w.commit(w.expert, { [LAGER]: withSystem, [SCAN]: "# Scannen im ERP\n" });
    const { entries, unconfirmed } = await w.list(w.keyuser);
    expect(entries).toMatchObject([
      {
        kind: "revised",
        document: "document:lager.scan",
        person: "Emil Expert",
        changed: false,
        confirm: expect.any(String),
      },
    ]);
    expect(unconfirmed).toEqual({ count: 0, changed: 0, places: [] });
    expect((await w.list(w.admin)).entries).toMatchObject([{ kind: "revised", confirm: null }]);
    const [entry] = entries;
    await w.ok(
      w.call(w.keyuser, "POST", "/api/v1/refs/main/documents/document:lager.scan/confirmation", {
        confirm: entry?.kind === "revised" ? entry.confirm : "",
      }),
      200,
    );
    expect((await w.list(w.keyuser)).entries).toEqual([]);
  });

  test("nor does the list confirm a second change of the step, which it does not show", async () => {
    const w = await world();
    await w.commit(w.expert, { [LAGER]: withSystem, [SCAN]: "# Scannen im ERP\n" });
    await w.commit(w.expert, { [LAGER]: withSystem.replace("system erp", "system erp.wm") });
    expect((await w.list(w.keyuser)).entries).toMatchObject([
      { kind: "revised", changed: true, confirm: null },
    ]);
    // The document's page shows the change, and there it can be confirmed.
    const text = await w.call(w.keyuser, "GET", "/api/v1/refs/main/documents/document:lager.scan");
    const { standing } = text.body as { standing: { confirm: string; changes: unknown[] } };
    expect(standing.changes).toHaveLength(1);
    await w.ok(
      w.call(w.keyuser, "POST", "/api/v1/refs/main/documents/document:lager.scan/confirmation", {
        confirm: standing.confirm,
      }),
      200,
    );
    expect((await w.list(w.keyuser)).entries).toEqual([]);
  });

  test("a text a KeyUser approved before they left is settled by an Expert's word", async () => {
    const w = await world();
    await w.merge(w.keyuser, await w.propose(w.keyuser, { [SCAN]: "# Geprüft\n" }));
    await w.server.db.delete(roleAssignments).where(eq(roleAssignments.userId, w.keyuser.userId));
    await w.commit(w.expert, { [LAGER]: withSystem });
    expect((await w.list(w.expert, "experts")).entries).toMatchObject([{ kind: "changed" }]);
    const text = await w.call(w.expert, "GET", "/api/v1/refs/main/documents/document:lager.scan");
    await w.ok(
      w.call(w.expert, "POST", "/api/v1/refs/main/documents/document:lager.scan/confirmation", {
        confirm: (text.body as { standing: { confirm: string } }).standing.confirm,
      }),
      200,
    );
    expect(await w.list(w.expert, "experts")).toMatchObject({
      entries: [],
      unconfirmed: { count: 0 },
    });
  });

  test("a text taken over without its step is only counted, with the mark and without", async () => {
    const w = await world();
    await w.commit(w.expert, { [SCAN]: "# Vom Experten\n" });
    expect(await w.list(w.keyuser)).toMatchObject({
      entries: [],
      unconfirmed: { count: 1, changed: 0 },
    });
    await w.commit(w.expert, { [LAGER]: withSystem });
    expect(await w.list(w.keyuser)).toMatchObject({
      entries: [],
      unconfirmed: { count: 1, changed: 1 },
    });
    expect(await w.count(w.keyuser)).toBe(0);
  });

  test("without a KeyUser the Experts have the list, and an Expert's word counts", async () => {
    const w = await world();
    await w.server.db.delete(roleAssignments).where(eq(roleAssignments.userId, w.keyuser.userId));
    await w.commit(w.expert, { [LAGER]: withSystem });
    const scope = "experts";
    expect(await w.list(w.expert, scope)).toMatchObject({
      entries: [],
      unconfirmed: { count: 1, changed: 1 },
    });
    const confirm = async () => {
      const text = await w.call(w.expert, "GET", "/api/v1/refs/main/documents/document:lager.scan");
      await w.ok(
        w.call(w.expert, "POST", "/api/v1/refs/main/documents/document:lager.scan/confirmation", {
          confirm: (text.body as { standing: { confirm: string } }).standing.confirm,
        }),
        200,
      );
    };
    await confirm();
    expect(await w.list(w.expert, scope)).toMatchObject({ entries: [], unconfirmed: { count: 0 } });
    await w.commit(w.expert, { [LAGER]: withSystem.replace("system erp", "system erp.wm") });
    expect((await w.list(w.expert, scope)).entries).toMatchObject([
      { kind: "changed", department: "org:lager", person: "Emil Expert" },
    ]);
  });
});

describe("reports of readers", () => {
  test("one entry for each place, only for those who answer for it", async () => {
    const w = await world();
    await w.report(w.viewer, STEP);
    await w.report(w.viewer, STEP, { text: "Und der Scanner fehlt." });
    await w.report(w.viewer, DOCUMENT);
    await w.report(w.viewer, { element: "element:erp" });
    const { entries } = await w.list(w.keyuser);
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual({
      kind: "report",
      ref: "main",
      department: "org:lager",
      at: "main",
      element: "process:annehmen",
      step: "scannen",
      name: "Ware annehmen",
      stepName: "Scannen",
      count: 2,
      latest: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
      gone: null,
    });
    // Never the text: the place itself has it, for the same people.
    expect(JSON.stringify(entries)).not.toContain("Scanner");
    expect((await w.list(w.expert, "experts")).entries).toMatchObject([
      { kind: "report", element: "element:erp", department: null },
    ]);
  });
});

describe("other versions", () => {
  test("on main a KeyUser sees that two instructions wait in a scenario", async () => {
    const w = await world();
    const zweite = lager.replace(
      "  local system",
      '  document buchen "Ware buchen" {\n    kind work_instruction\n    file "buchen.md"\n    describes annehmen\n  }\n\n  local system',
    );
    await w.commit(
      w.expert,
      { [LAGER]: zweite, "departments/lager/buchen.md": "# Buchen\n" },
      { ref: SCENARIO },
    );
    await w.propose(w.keyuser, { [SCAN]: "# Eins\n" }, { target: SCENARIO });
    await w.propose(w.keyuser, { "departments/lager/buchen.md": "# Zwei\n" }, { target: SCENARIO });
    await w.report(w.viewer, DOCUMENT, { ref: SCENARIO });
    await w.commit(
      w.expert,
      { [LAGER]: zweite.replace("{ manual }", "{ system erp }") },
      { ref: SCENARIO },
    );
    const main = await w.list(w.keyuser);
    expect(main.entries).toEqual([]);
    expect(main.elsewhere).toEqual([{ ref: SCENARIO, proposals: 2, reports: 1, changed: 2 }]);
    expect(await w.count(w.keyuser)).toBe(0);
    const there = await w.list(w.keyuser, "org:lager", SCENARIO);
    expect(kinds(there.entries)).toEqual(["approval", "approval", "report"]);
    expect(there.unconfirmed).toEqual({
      count: 2,
      changed: 2,
      places: [{ department: "org:lager", list: "instructions", count: 2, changed: 2 }],
    });
    expect(there.elsewhere).toEqual([]);
    expect(await w.count(w.keyuser, SCENARIO)).toBe(3);
  });
});

describe("the texts nobody has confirmed", () => {
  test("are counted by where „Anleitungen“ lists them", async () => {
    const w = await world();
    await w.commit(w.expert, {
      [LAGER]: lager.replace(
        "  local system",
        '  document probe "Probe" {\n    kind test_case\n    file "probe.md"\n    describes annehmen\n  }\n\n  local system',
      ),
      "departments/lager/probe.md": "# Probe\n",
    });
    const place = { department: "org:lager", count: 1, changed: 0 };
    expect((await w.list(w.keyuser)).unconfirmed).toEqual({
      count: 2,
      changed: 0,
      places: [
        { ...place, list: "instructions" },
        { ...place, list: "tests" },
      ],
    });
  });
});

describe("for the weekly mail", () => {
  test("a new scenario adds nothing: the texts it brings along are counted once", async () => {
    const w = await world();
    await w.merge(w.keyuser, await w.propose(w.keyuser, { [SCAN]: "# Geprüft\n" }));
    await w.commit(w.expert, { [LAGER]: withSystem });
    await w.list(w.keyuser);
    const person = { role: "keyuser", departments: ["lager"], via: "session" } as const;
    const before = (await w.server.app.waiting.everything())(person);
    expect([...before.counts]).toEqual([["changed", 1]]);
    await w.ok(w.call(w.expert, "POST", "/api/v1/scenarios", { name: "kopie", from: "main" }), 201);
    await w.list(w.keyuser);
    const after = (await w.server.app.waiting.everything())(person);
    expect(after).toMatchObject({ complete: true, open: { ref: "main", experts: false } });
    expect([...after.counts]).toEqual([["changed", 1]]);
    expect(after.ids).toEqual(before.ids);
  });

  test("a version left out after three failures counts with nothing, not with the texts it had before", async () => {
    const w = await world();
    await w.merge(w.keyuser, await w.propose(w.keyuser, { [SCAN]: "# Geprüft\n" }));
    await w.commit(w.expert, { [LAGER]: withSystem });
    await w.list(w.keyuser);
    const mail = async () => {
      const person = { role: "keyuser", departments: ["lager"], via: "session" } as const;
      const { counts, complete, partial } = (await w.server.app.waiting.everything())(person);
      return { counts: [...counts], complete, partial };
    };
    expect(await mail()).toEqual({ counts: [["changed", 1]], complete: true, partial: false });
    await w.commit(w.expert, { "departments/lager/neu.c4v": "// neu\n" });
    vi.spyOn(w.server.app.documentApprovals, "textsAt").mockRejectedValue(new Error("no compile"));
    // No mail goes out while the list is not complete.
    const waits = { counts: [["changed", 1]], complete: false, partial: false };
    expect(await mail()).toEqual(waits);
    w.wait(MINUTE);
    expect(await mail()).toEqual(waits);
    w.wait(MINUTE);
    expect(await mail()).toEqual({ counts: [], complete: true, partial: true });
  });
});

describe("a version that cannot be read", () => {
  test("the list names the versions whose texts could not be read, once nobody waits for them any more", async () => {
    const w = await world();
    const { documentApprovals } = w.server.app;
    const textsAt = documentApprovals.textsAt.bind(documentApprovals);
    const broken = new Set(["main", SCENARIO]);
    vi.spyOn(documentApprovals, "textsAt").mockImplementation((ref, head) =>
      broken.has(ref) ? Promise.reject(new Error("no compile")) : textsAt(ref, head),
    );
    const said = async (ref: string) => {
      const answer = await w.ok(w.call(w.keyuser, "GET", `${at(ref)}?for=org:lager`), 200);
      const { complete, unread } = WaitingResponse.parse(answer);
      return { complete, unread };
    };
    for (let failure = 1; failure < 3; failure++) {
      expect(await said("main")).toEqual({ complete: false, unread: [] });
      w.wait(MINUTE);
    }
    const both = { complete: true, unread: ["main", SCENARIO] };
    expect(await said("main")).toEqual(both);
    expect(await said(SCENARIO)).toEqual(both);
    broken.delete("main");
    w.wait(10 * MINUTE);
    expect(await said("main")).toEqual({ complete: true, unread: [SCENARIO] });
  });

  test("a version that cannot be read keeps its own last reports and costs the others nothing", async () => {
    const w = await world();
    await w.report(w.viewer, STEP);
    await w.report(w.viewer, DOCUMENT, { ref: SCENARIO });
    await w.list(w.keyuser);
    expect(await w.count(w.keyuser)).toBe(1);
    // Another head of the scenario, whose compile fails each time.
    await w.commit(w.expert, { "departments/lager/neu.c4v": "// neu\n" }, { ref: SCENARIO });
    const broken = await w.server.app.models.resolve(SCENARIO);
    const { models } = w.server.app;
    const compiledAside = models.compiledAside.bind(models);
    const compiles = vi
      .spyOn(models, "compiledAside")
      .mockImplementation((commit) =>
        commit === broken ? Promise.reject(new Error("no compile")) : compiledAside(commit),
      );
    // A new one on `main` shows at once.
    await w.report(w.viewer, DOCUMENT);
    const { reports, unread } = await w.server.app.readerReports.waiting();
    expect(unread).toEqual([SCENARIO]);
    expect(reports.map(({ report }) => report.ref).sort()).toEqual(["main", "main", SCENARIO]);
    const tried = compiles.mock.calls.filter(([commit]) => commit === broken).length;
    expect(tried).toBeGreaterThan(0);
    // Nor is it tried with every look.
    await w.server.app.readerReports.waiting();
    expect(compiles.mock.calls.filter(([commit]) => commit === broken)).toHaveLength(tried);
    await w.server.db.delete(readerReports).where(eq(readerReports.ref, SCENARIO));
    expect(await w.server.app.readerReports.waiting()).toMatchObject({
      ...{ reports: [{}, {}], unread: [] },
    });
  });

  test("its reports that nobody could place are missing: the list and the mail are told so, until they can be read", async () => {
    const w = await world();
    await w.report(w.viewer, DOCUMENT, { ref: SCENARIO });
    await w.list(w.keyuser);
    // Only the places of the reports: the texts of the version can be read.
    const places = Reflect.get(w.server.app.readerReports, "places") as Places;
    const placeAt = places.at.bind(places);
    const head = await w.server.app.models.resolve(SCENARIO);
    const failing = vi
      .spyOn(places, "at")
      .mockImplementation((version, read) =>
        version === head ? Promise.reject(new Error("no compile")) : placeAt(version, read),
      );
    await w.report(w.viewer, STEP, { ref: SCENARIO });
    const said = async (ref: string) => {
      const { complete, unread, entries } = await w.list(w.keyuser, "org:lager", ref);
      return { complete, unread, reports: entries.filter(({ kind }) => kind === "report").length };
    };
    const mail = async () => {
      const person = { role: "keyuser", departments: ["lager"], via: "session" } as const;
      const { partial, counts } = (await w.server.app.waiting.everything())(person);
      return { partial, reports: counts.get("report") };
    };
    // The one that was known stays.
    expect(await said(SCENARIO)).toEqual({ complete: true, unread: [SCENARIO], reports: 1 });
    expect(await said("main")).toEqual({ complete: true, unread: [SCENARIO], reports: 0 });
    expect(await mail()).toEqual({ partial: true, reports: 1 });
    failing.mockRestore();
    w.wait(5 * MINUTE);
    expect(await said(SCENARIO)).toEqual({ complete: true, unread: [], reports: 2 });
    expect(await mail()).toEqual({ partial: false, reports: 2 });
  });

  test("reports about a proposal are missing in the version it goes to", async () => {
    const w = await world();
    const { number } = await w.propose(w.expert, { [SCAN]: "# Neu\n" });
    await w.report(w.viewer, DOCUMENT, { ref: `proposal/${number}` });
    const places = Reflect.get(w.server.app.readerReports, "places") as Places;
    vi.spyOn(places, "at").mockRejectedValue(new Error("no compile"));
    expect((await w.list(w.keyuser)).unread).toEqual(["main"]);
  });

  test("reports that cannot be read cost nobody the list, which has those last known", async () => {
    const w = await world();
    await w.propose(w.keyuser, { [SCAN]: "# Neu\n" });
    await w.report(w.viewer, STEP);
    await w.list(w.keyuser);
    vi.spyOn(w.server.app.readerReports, "waiting").mockRejectedValue(new Error("no compile"));
    const answer = await w.call(w.keyuser, "GET", `${MAIN}?for=org:lager`);
    expect(answer.status).toBe(200);
    expect(WaitingResponse.parse(answer.body)).toMatchObject({ complete: false, unread: [] });
    expect(await w.count(w.keyuser)).toBe(2);
    // Nobody waits for them for ever.
    const later = await w.call(w.keyuser, "GET", `${MAIN}?for=org:lager`);
    expect(WaitingResponse.parse(later.body)).toMatchObject({
      ...{ complete: true, unread: ["main", SCENARIO] },
    });
  });
});

describe("who may ask", () => {
  test("KeyUsers for their own departments, Experts for all, nobody else", async () => {
    const w = await world();
    const zoll = await w.person("Zoe Zoll", [{ role: "keyuser", department: "zoll" }]);
    const ask = async (who: Person, scope: string) =>
      (await w.call(who, "GET", `${MAIN}?for=${scope}`)).status;
    expect(await ask(zoll, "org:zoll")).toBe(200);
    expect(await ask(zoll, "org:lager")).toBe(403);
    expect(await ask(zoll, "experts")).toBe(403);
    expect(await ask(w.viewer, "org:lager")).toBe(403);
    expect(await ask(w.expert, "org:zoll")).toBe(200);
    expect(await ask(w.expert, "alles")).toBe(400);
    expect(
      (await w.call(w.expert, "GET", `${at("scenario/gibt-es-nicht")}?for=experts`)).status,
    ).toBe(404);
    // Of two departments the number is the sum.
    await w.server.db
      .insert(roleAssignments)
      .values({ userId: zoll.userId, role: "keyuser", department: "lager" });
    await w.propose(w.keyuser, { [SCAN]: "# Neu\n" });
    await w.list(zoll);
    const answer = await w.call(zoll, "GET", `${MAIN}/count`);
    expect(WaitingCountResponse.parse(answer.body)).toEqual({
      count: 1,
      departments: [{ department: "org:lager", count: 1 }],
      complete: true,
    });
  });
});
