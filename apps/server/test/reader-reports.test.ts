import { randomUUID } from "node:crypto";
import { READER_REPORT_LIMITS } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { createSession } from "../src/auth/sessions.ts";
import { auditEvents, readerReportHelp, readerReports } from "../src/db/schema.ts";
import { seedProposals } from "./git-seed.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import {
  DOCUMENT,
  LAGER,
  lager,
  SCAN,
  SCENARIO,
  STEP,
  useReportWorld,
} from "./reader-report-world.ts";
import { eventually } from "./waiting.ts";

// Reports of readers (ADR-0052, #572): who sends and reads them, to whom they go, and where they stand when versions and names
// change. That nobody can find out who sent one: reader-report-privacy.test.ts.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const world = useReportWorld();

describe("reporting", () => {
  test("every signed-in reader on main, a scenario and an open proposal; never with a token or on a snapshot", async () => {
    const s = await world();
    const proposal = await s.propose(s.keyuser, { [SCAN]: "# Neu\n" });
    const ref = `proposal/${proposal.number}`;
    for (const who of [s.viewer, s.keyuser, s.expert, s.admin]) await s.report(who, DOCUMENT);
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO });
    await s.report(s.viewer, STEP, { ref, kind: "missing" });
    expect((await s.list(s.expert)).map(({ ref }) => ref).sort()).toEqual([
      "main",
      "main",
      "main",
      "main",
      ref,
      SCENARIO,
    ]);

    const snapshot = await s.call(s.expert, "POST", "/api/v1/snapshots", {
      name: "ist-2027",
      ref: "main",
    });
    expect(snapshot.status, JSON.stringify(snapshot.body)).toBe(201);
    const refused = await s.send(s.viewer, DOCUMENT, { ref: "snapshot/ist-2027" });
    expect([refused.status, refused.body.code]).toEqual([400, "bad_request"]);

    const { token } = await createApiToken(s.server.db, {
      userId: s.admin.userId,
      name: "Skript",
      scopes: ["read", "propose", "commit"],
      expiresInDays: 30,
    });
    for (const answer of [
      await s.send({ token }, DOCUMENT),
      await s.call({ token }, "GET", "/api/v1/reader-reports"),
      await s.call({ token }, "GET", "/api/v1/refs/main/reader-reports/open"),
    ]) {
      expect([answer.status, answer.body.code]).toEqual([403, "session_required"]);
    }
  });

  test("any element, a declared or drawn step; nothing that is not in the version that was read", async () => {
    const s = await world();
    const read = await s.head();
    for (const place of [
      DOCUMENT,
      STEP,
      { element: "process:annehmen", step: "buchen" },
      { element: "element:erp.wm" },
      { element: "data:artikel" },
      { element: "role:lager.lagerist" },
      { element: "org:lager" },
    ]) {
      await s.report(s.viewer, place);
    }
    for (const [place, status] of [
      [{ element: "document:lager.weg" }, 404],
      [{ element: "process:annehmen", step: "weg" }, 404],
      [{ element: "element:erp", step: "scannen" }, 400],
      [{ element: "kein schlüssel" }, 400],
    ] as const) {
      expect((await s.send(s.viewer, place)).status, JSON.stringify(place)).toBe(status);
    }
    const other = await s.send(s.viewer, DOCUMENT, { commit: await s.head(SCENARIO) });
    expect([other.status, other.body.code]).toEqual([409, "ref_changed"]);

    // A page left open: what it shows can be reported after the version moved on, also when the document is gone.
    await s.commit(
      s.expert,
      { [LAGER]: lager.replace(/ {2}document scan[^}]*\}\n\n/, "") },
      { delete: [SCAN] },
    );
    await s.report(s.viewer, DOCUMENT, { commit: read, text: "Vor dem Löschen gelesen" });
    const late = (await s.list(s.keyuser)).find(({ text }) => text.startsWith("Vor"));
    expect(late).toMatchObject({
      gone: "element",
      name: "Ware scannen",
      department: "org:lager",
      read: { ref: "main", commit: read },
    });
  });

  // Each limit by itself: two of them are the same number today.
  test("a person sends 30 an hour, however many sessions", async () => {
    let now = new Date("2027-03-03T08:00:00Z");
    const s = await world({ deps: { now: () => now } });
    // Two places, so that none of them is full.
    for (let index = 0; index < READER_REPORT_LIMITS.perHour; index++) {
      await s.report(s.viewer, index % 2 === 0 ? DOCUMENT : STEP);
    }
    const again = await s.send(s.viewer, STEP);
    expect([again.status, again.body.code]).toEqual([429, "rate_limited"]);
    const { token } = await createSession(
      s.server.db,
      { userId: s.viewer.userId, ttlHours: 1 },
      now,
    );
    const otherSession = {
      userId: s.viewer.userId,
      cookie: `c4v_session=${s.server.app.signCookie(token)}`,
    };
    expect((await s.send(otherSession, STEP)).status).toBe(429);
    // Somebody else is not held up.
    await s.report(s.keyuser, STEP);
    now = new Date("2027-03-03T09:00:01Z");
    await s.report(s.viewer, STEP);
  });

  /** An install where one report was sent and `count` more like it are open, at `element`. */
  async function filled(count: number, element?: string) {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    const [row] = await s.server.db.select().from(readerReports);
    if (row === undefined) throw new Error("no report");
    await s.server.db.insert(readerReports).values(
      Array.from({ length: count }, () => ({
        ...row,
        id: randomUUID(),
        ...(element === undefined ? {} : { elementKey: element }),
      })),
    );
    return s;
  }

  test("a place holds 30 open ones, and takes the next once one is closed", async () => {
    const s = await filled(READER_REPORT_LIMITS.openPerPlace - 2);
    await s.report(s.viewer, DOCUMENT);
    const full = await s.send(s.keyuser, DOCUMENT);
    expect([full.status, full.body.code, full.body.details]).toEqual([
      409,
      "conflict",
      { limit: "place", max: READER_REPORT_LIMITS.openPerPlace },
    ]);
    // Another place of the same version still does.
    await s.report(s.keyuser, STEP);
    const here = (await s.list(s.keyuser)).find(({ element }) => element === DOCUMENT.element);
    await s.ok(
      s.call(s.keyuser, "PUT", `/api/v1/reader-reports/${here?.id}/state`, { state: "done" }),
    );
    await s.report(s.keyuser, DOCUMENT);
  });

  test("a version holds 500 open ones, so nobody fills the table", async () => {
    const s = await filled(READER_REPORT_LIMITS.openPerVersion - 1, "element:erp");
    const full = await s.send(s.expert, { element: "data:artikel" });
    expect(full.body.details).toEqual({
      limit: "version",
      max: READER_REPORT_LIMITS.openPerVersion,
    });
  });
});

describe("what every reader sees", () => {
  test("how many are open and since which day, never the text; it goes when they are settled", async () => {
    let now = new Date("2027-03-02T10:00:00Z");
    const s = await world({ deps: { now: () => now } });
    await s.report(s.viewer, DOCUMENT, { text: "Geheim" });
    await s.report(s.viewer, STEP);
    now = new Date("2027-03-03T10:00:00Z");
    await s.report(s.keyuser, DOCUMENT, { text: "Geheim" });
    const seen = await s.open(s.viewer);
    expect(seen.open).toEqual([
      { ...DOCUMENT, count: 2, latest: "2027-03-03" },
      { ...STEP, count: 1, latest: "2027-03-02" },
    ]);
    expect(JSON.stringify(seen)).not.toContain("Geheim");
    expect((await s.open(s.viewer, SCENARIO)).open).toEqual([]);

    const reports = await s.list(s.keyuser);
    for (const [index, { id }] of reports.entries()) {
      await s.ok(
        s.call(s.keyuser, "PUT", `/api/v1/reader-reports/${id}/state`, {
          state: index === 0 ? "done" : "dismissed",
        }),
      );
    }
    expect((await s.open(s.viewer)).open).toEqual([]);
  });

  test("the help an admin entered; only http, https and mailto open", async () => {
    const s = await world();
    expect((await s.open(s.viewer)).help).toEqual({ text: null, link: null });
    const url = "/api/v1/admin/reader-report-help";
    const help = { text: "Hotline 4711", link: "mailto:hilfe@example.com" };
    expect(await s.ok(s.call(s.admin, "PUT", url, help), 200)).toEqual(help);
    expect((await s.open(s.viewer)).help).toEqual(help);
    for (const link of ["javascript:alert(1)", "data:text/html,x", "ftp://x.example", "hilfe"]) {
      expect((await s.call(s.admin, "PUT", url, { text: null, link })).status, link).toBe(400);
    }
    expect((await s.call(s.expert, "PUT", url, help)).status).toBe(403);
    await s.ok(
      s.call(s.admin, "PUT", url, { text: null, link: "https://intranet.example/it" }),
      200,
    );
    expect(await s.server.db.select().from(readerReportHelp)).toHaveLength(1);
    expect((await s.server.db.select().from(auditEvents)).map(({ type }) => type)).toEqual([
      "reader-report-help",
      "reader-report-help",
    ]);
  });
});

describe("the help says what was seen, text and link as one statement (#1047)", () => {
  const url = "/api/v1/admin/reader-report-help";
  const NONE = { text: null, link: null };
  const IT = { text: "Hotline 4711", link: "https://intranet.example/it" };
  const put = async (s: Awaited<ReturnType<typeof world>>, body: object) => {
    const { status, body: answer } = await s.call(s.admin, "PUT", url, body);
    return status === 200 ? answer : { status, code: answer.code };
  };
  const REFUSED = { status: 409, code: "changed_meanwhile" };

  test("two who say it for the first time: the second one is told, and against what holds it is written", async () => {
    const s = await world();
    expect(await put(s, { ...IT, seen: NONE })).toEqual(IT);
    // Once more after an answer that got lost.
    expect(await put(s, { ...IT, seen: NONE })).toEqual(IT);
    const HR = { text: "Personalabteilung", link: null };
    expect(await put(s, { ...HR, seen: NONE })).toEqual(REFUSED);
    expect((await s.open(s.viewer)).help).toEqual(IT);
    expect(await put(s, { ...HR, seen: IT })).toEqual(HR);
  });

  test("another text and another link are no two changes that go together", async () => {
    const s = await world();
    await put(s, { ...IT, seen: NONE });
    await put(s, { ...IT, text: "Hotline 4712", seen: IT });
    expect(await put(s, { ...IT, link: "https://hr.example", seen: IT })).toEqual(REFUSED);
    // Nothing changed takes nothing back.
    expect(await put(s, { ...IT, seen: IT })).toEqual({ ...IT, text: "Hotline 4712" });
  });

  test("a page from before does not say what it saw, and is never refused", async () => {
    const s = await world();
    await put(s, { ...IT, seen: NONE });
    expect(await put(s, NONE)).toEqual(NONE);
  });
});

describe("who reads a report", () => {
  test("the department that owns the element, the Experts for the rest and for a department without a KeyUser", async () => {
    const s = await world();
    const goesTo = async (element: string, step?: string) => {
      await s.report(
        s.viewer,
        { element, ...(step === undefined ? {} : { step }) },
        { text: element },
      );
      const all = await s.list(s.expert);
      const found = all.find(({ text, step: at }) => text === element && at === step);
      const own = (await s.list(s.keyuser)).some(({ id }) => id === found?.id);
      return [found?.department, own];
    };
    expect(await goesTo("document:lager.scan")).toEqual(["org:lager", true]);
    expect(await goesTo("process:annehmen", "buchen")).toEqual(["org:lager", true]);
    expect(await goesTo("role:lager.lagerist")).toEqual(["org:lager", true]);
    expect(await goesTo("data:artikel")).toEqual(["org:lager", true]);
    expect(await goesTo("org:lager")).toEqual(["org:lager", true]);
    expect(await goesTo("element:erp")).toEqual([null, false]);
    expect(await goesTo("element:erp.wm")).toEqual([null, false]);
    expect(await goesTo("element:lager.liste")).toEqual([null, false]);
    // Zoll has nobody yet; once it does, the report is theirs.
    expect(await goesTo("document:zoll.merkblatt")).toEqual([null, false]);
    const zoe = await s.person("Zoe Zoll", [{ role: "keyuser", department: "zoll" }]);
    expect((await s.list(zoe)).map(({ department, element }) => [department, element])).toEqual([
      ["org:zoll", "document:zoll.merkblatt"],
    ]);
    expect((await s.list(s.admin)).length).toBe(9);
    expect((await s.call(s.viewer, "GET", "/api/v1/reader-reports")).status).toBe(403);
  });

  test("for everyone else a report does not exist, whatever they try with it", async () => {
    const s = await world();
    const zoe = await s.person("Zoe Zoll", [{ role: "keyuser", department: "zoll" }]);
    await s.report(s.viewer, DOCUMENT);
    const [report] = await s.list(s.expert);
    const at = `/api/v1/reader-reports/${report?.id}`;
    const tries = [
      ["PUT", "/state", { state: "done" }],
      ["PUT", "/department", { department: "org:zoll" }],
      ["PUT", "/answer", { commit: await s.head() }],
      ["DELETE", "", undefined],
    ] as const;
    for (const [method, path, body] of tries) {
      const answer = await s.call(zoe, method, `${at}${path}`, body);
      expect([answer.status, answer.body.code], path).toEqual([404, "not_found"]);
      const unknown = await s.call(
        zoe,
        method,
        `/api/v1/reader-reports/00000000-0000-4000-8000-000000000000${path}`,
        body,
      );
      expect(unknown.body, path).toEqual(answer.body);
      expect((await s.call(s.viewer, method, `${at}${path}`, body)).status, path).toBe(403);
    }
    expect(await s.list(s.expert)).toEqual([report]);
  });

  test("it is passed on, set and set again, answered and deleted for good", async () => {
    const s = await world();
    const zoe = await s.person("Zoe Zoll", [{ role: "keyuser", department: "zoll" }]);
    await s.report(s.viewer, DOCUMENT, { text: "Frau Meier weiß es" });
    const [report] = await s.list(s.keyuser);
    const at = `/api/v1/reader-reports/${report?.id}`;
    const unknown = await s.call(s.keyuser, "PUT", `${at}/department`, { department: "org:weg" });
    expect([unknown.status, unknown.body.code]).toEqual([404, "element_not_found"]);
    await s.ok(s.call(s.keyuser, "PUT", `${at}/department`, { department: "org:zoll" }));
    expect([(await s.list(s.keyuser)).length, (await s.list(zoe)).length]).toEqual([0, 1]);
    await s.ok(s.call(zoe, "PUT", `${at}/department`, { department: null }));
    expect([(await s.list(zoe)).length, (await s.list(s.expert)).length]).toEqual([0, 1]);

    await s.ok(s.call(s.expert, "PUT", `${at}/state`, { state: "done" }));
    await s.ok(s.call(s.expert, "PUT", `${at}/state`, { state: "open" }));
    expect((await s.list(s.expert))[0]).toMatchObject({ state: "open", answer: null });

    // The app offers to close it once the proposal made from it is in, and never closes it.
    const proposal = await s.propose(s.keyuser, { [SCAN]: "# Scannen\n\nRichtig.\n" });
    await s.ok(s.call(s.expert, "PUT", `${at}/answer`, { proposal: proposal.number }));
    const answer = async () => (await s.list(s.expert))[0];
    expect((await answer())?.answer).toEqual({ proposal: proposal.number, merged: false });
    await s.merge(s.keyuser, proposal);
    expect(await answer()).toMatchObject({
      state: "open",
      answer: { proposal: proposal.number, merged: true },
    });
    expect((await s.call(s.expert, "PUT", `${at}/answer`, { proposal: 999 })).body.code).toBe(
      "proposal_not_found",
    );

    await s.server.db.delete(auditEvents);
    await s.ok(s.call(s.expert, "DELETE", at));
    expect(await s.server.db.select().from(readerReports)).toEqual([]);
    const events = await s.call(s.admin, "GET", "/api/v1/admin/audit?kind=reader-reports");
    expect(events.body.events).toEqual([
      expect.objectContaining({
        type: "reader-report-delete",
        actor: expect.objectContaining({ id: s.expert.userId }),
        readerReport: { id: report?.id, element: DOCUMENT.element, step: null, state: "open" },
      }),
    ]);
    expect(JSON.stringify(events.body)).not.toContain("Meier");
  });
});

describe("a report outlives its version", () => {
  test("a rename on main and one merged with a proposal; a step and a document that are gone", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    await s.report(s.viewer, STEP);
    const read = await s.head();
    const renamed = lager.replace("document scan", "document scannen");
    await s.commit(
      s.expert,
      { [LAGER]: renamed },
      { renamedKeys: { "document:lager.scan": "document:lager.scannen" } },
    );
    const places = async () =>
      (await s.list(s.keyuser)).map(({ element, step, gone }) => [element, step, gone]).sort();
    expect(await places()).toEqual([
      ["document:lager.scannen", undefined, null],
      ["process:annehmen", "scannen", null],
    ]);
    const process = renamed
      .replace("process annehmen", "process annahme")
      .replace("describes annehmen", "describes annahme");
    const proposal = await s.propose(
      s.expert,
      { [LAGER]: process },
      { renamedKeys: { "process:annehmen": "process:annahme" } },
    );
    await s.merge(s.expert, proposal);
    expect(await places()).toEqual([
      ["document:lager.scannen", undefined, null],
      ["process:annahme", "scannen", null],
    ]);
    expect((await s.open(s.viewer)).open.map(({ element }) => element)).toEqual([
      "document:lager.scannen",
      "process:annahme",
    ]);

    // Both go: the reports stay and say so, and a gone step still warns at its process.
    const bpmn = (await s.workspace.readFile("main", "departments/lager/annehmen.bpmn")) as string;
    await s.commit(
      s.expert,
      {
        [LAGER]: process
          .replace(/ {2}document scannen[^}]*\}\n\n/, "")
          .replace('    step scannen "Scannen" { manual }\n', ""),
        "departments/lager/annehmen.bpmn": bpmn.replace(/ *<bpmn:task id="scannen"[^>]*>\n/, ""),
      },
      { delete: [SCAN] },
    );
    const gone = await s.list(s.keyuser);
    expect(
      gone.map(({ element, gone, name, stepName }) => [element, gone, name, stepName]).sort(),
    ).toEqual([
      ["document:lager.scan", "element", "Ware scannen", null],
      ["process:annahme", "step", "Ware annehmen", "Scannen"],
    ]);
    expect(gone.every(({ read: { commit } }) => commit === read)).toBe(true);
    expect((await s.open(s.viewer)).open).toEqual([
      { element: "process:annahme", count: 1, latest: gone[0]?.day },
    ]);
  });

  test("a merged, a declined and a withdrawn proposal: to its target, also under a new name", async () => {
    const s = await world();
    const made = [];
    for (const end of ["merge", "decline", "withdraw"] as const) {
      const proposal = await s.propose(
        s.expert,
        { [LAGER]: lager.replace("document scan", `document scan_${end}`) },
        { renamedKeys: { "document:lager.scan": `document:lager.scan_${end}` } },
      );
      const ref = `proposal/${proposal.number}`;
      const read = await s.head(ref);
      await s.report(s.viewer, { element: `document:lager.scan_${end}` }, { ref, text: end });
      made.push({ end, proposal, ref, read });
    }
    const [merged, declined, withdrawn] = made as [
      (typeof made)[0],
      (typeof made)[0],
      (typeof made)[0],
    ];
    await s.ok(
      s.call(s.expert, "POST", `/api/v1/proposals/${declined.proposal.number}/decline`, {
        reason: "Nein.",
      }),
      200,
    );
    await s.ok(
      s.call(s.expert, "POST", `/api/v1/proposals/${withdrawn.proposal.number}/withdraw`),
      200,
    );
    expect((await s.open(s.viewer)).open).toEqual([
      expect.objectContaining({ element: "document:lager.scan", count: 2 }),
    ]);
    await s.merge(s.expert, merged.proposal);
    const reports = await s.list(s.keyuser, "main");
    expect(reports).toHaveLength(3);
    for (const { ref, read, end } of made) {
      expect(reports.find(({ text }) => text === end)).toMatchObject({
        ref: "main",
        element: "document:lager.scan_merge",
        gone: null,
        read: { ref, commit: read },
      });
    }
  });

  test("a scenario after its go-live, and what is read in it afterwards", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO });
    expect((await s.list(s.keyuser)).map(({ ref }) => ref)).toEqual([SCENARIO]);
    const made = await s.ok(
      s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/proposals", {
        title: "Go-live",
        expectedHead: await s.head(SCENARIO),
      }),
      201,
    );
    const proposal = made as Awaited<ReturnType<typeof s.propose>>;
    // Read in the proposal of the go-live itself: to main as well.
    await s.report(s.viewer, STEP, { ref: `proposal/${proposal.number}` });
    await s.merge(s.expert, proposal);
    expect((await s.list(s.keyuser)).map(({ ref }) => ref)).toEqual(["main", "main"]);
    // The scenario lives on; a text written in it later is not on main.
    await s.commit(s.expert, { [SCAN]: "# Nach dem Go-live\n" }, { ref: SCENARIO });
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO });
    expect((await s.list(s.keyuser)).map(({ ref }) => ref).sort()).toEqual([
      "main",
      "main",
      SCENARIO,
    ]);
  });

  test("a new scenario that has the name of a merged one keeps its reports, also after an update from main", async () => {
    const s = await world();
    const base = await s.head();
    const goLive = async () => {
      const made = await s.ok(
        s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/proposals", {
          title: "Go-live",
          expectedHead: await s.head(SCENARIO),
        }),
        201,
      );
      await s.merge(s.expert, made as Awaited<ReturnType<typeof s.propose>>);
    };
    await goLive();
    // The scenario still stands where it went live: what is read there is on main.
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO, text: "erstes" });
    const refs = async () =>
      Object.fromEntries((await s.list(s.keyuser)).map(({ text, ref }) => [text, ref]));
    expect(await refs()).toEqual({ erstes: "main" });

    await s.ok(s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/archive"), 200);
    // From an older version, as from a snapshot: the one that was merged contains it.
    await s.workspace.createBranch(SCENARIO, base);
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO, text: "zweites" });
    expect(await refs()).toEqual({ erstes: "main", zweites: SCENARIO });
    await s.commit(s.expert, { "catalog/neu.c4v": "// Neu\n" }, { ref: SCENARIO });
    await s.ok(
      s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
        expectedHead: await s.head(SCENARIO),
        expectedMainHead: await s.head(),
      }),
      200,
    );
    expect(await refs()).toEqual({ erstes: "main", zweites: SCENARIO });
    // Its own go-live takes them along.
    await goLive();
    expect(await refs()).toEqual({ erstes: "main", zweites: "main" });
  });

  test("an archived scenario: to main under main's name, and a new one of the same name does not get them", async () => {
    const s = await world();
    await s.commit(
      s.expert,
      {
        [LAGER]: lager
          .replace("document scan", "document einlesen")
          .replace(
            "  local system",
            '  document neu "Neu" { kind work_instruction url "https://x.example" }\n\n  local system',
          ),
      },
      { ref: SCENARIO, renamedKeys: { "document:lager.scan": "document:lager.einlesen" } },
    );
    await s.report(s.viewer, { element: "document:lager.einlesen" }, { ref: SCENARIO });
    await s.report(s.viewer, { element: "document:lager.neu" }, { ref: SCENARIO });
    await s.ok(s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/archive"), 200);
    await s.ok(
      s.call(s.expert, "POST", "/api/v1/scenarios", { name: "neues-erp", from: "main" }),
      201,
    );
    const reports = await s.list(s.keyuser);
    expect(
      reports.map(({ element, ref, gone, name }) => [element, ref, gone, name]).sort(),
    ).toEqual([
      ["document:lager.neu", "main", "element", "Neu"],
      ["document:lager.scan", "main", null, "Ware scannen"],
    ]);
    expect(reports.every(({ read: { ref } }) => ref === SCENARIO)).toBe(true);
  });

  test("a proposal made from it that is withdrawn is no answer any more", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    const [report] = await s.list(s.keyuser);
    const { number } = await s.propose(s.keyuser, { [SCAN]: "# Scannen\n\nRichtig.\n" });
    await s.ok(
      s.call(s.keyuser, "PUT", `/api/v1/reader-reports/${report?.id}/answer`, { proposal: number }),
    );
    const answer = async () => (await s.list(s.keyuser))[0]?.answer;
    expect(await answer()).toEqual({ proposal: number, merged: false });
    await s.ok(s.call(s.keyuser, "POST", `/api/v1/proposals/${number}/withdraw`), 200);
    expect(await answer()).toBeNull();
  });

  test("what an answer costs with reports in eight open proposals: no look into git for any of them", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    const [row] = await s.server.db.select().from(readerReports);
    if (row === undefined) throw new Error("no report");
    const numbers = Array.from({ length: 8 }, (_, index) => index + 1);
    const heads = await seedProposals(
      s.server,
      numbers.map((number) => ({
        number,
        base: row.commit,
        files: { [SCAN]: `# Vorschlag ${number}\n` },
        createdBy: s.expert.userId,
      })),
    );
    await s.server.db
      .insert(readerReports)
      .values(numbers.map((number) => ({ ...row, id: randomUUID(), ref: `proposal/${number}` })));
    const resolve = vi.spyOn(s.server.app.models, "resolve");
    const { histories } = s.server.app.documentApprovals;
    const reads = [vi.spyOn(histories, "aside"), vi.spyOn(histories, "at")];
    expect((await s.open(s.viewer)).open).toMatchObject([{ count: 1 }]);
    const looked = [resolve, ...reads].flatMap(({ mock }) => mock.calls.map(([of]) => of));
    expect(looked).toContain("main");
    expect(looked.filter((of) => of.startsWith("proposal/") || heads.includes(of))).toEqual([]);
  });

  test("a change made from it is in only where its version contains it: not on main when the scenario is given up", async () => {
    const s = await world();
    const text = { [SCAN]: "# Scannen im neuen ERP\n\nRichtig.\n" };
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO, text: "commit" });
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO, text: "proposal" });
    const reports = async () =>
      Object.fromEntries(
        (await s.list(s.keyuser)).map(({ text, ref, state, answer }) => [
          text,
          { ref, state, answer },
        ]),
      );
    const answer = async (text: string, made: object) => {
      const report = (await s.list(s.expert)).find((one) => one.text === text);
      await s.ok(s.call(s.expert, "PUT", `/api/v1/reader-reports/${report?.id}/answer`, made));
    };
    await s.commit(s.expert, text, { ref: SCENARIO });
    const commit = await s.head(SCENARIO);
    await answer("commit", { commit });
    const proposal = await s.propose(
      s.keyuser,
      { [SCAN]: "# Scannen im neuen ERP\n\nBesser.\n" },
      { target: SCENARIO },
    );
    await answer("proposal", { proposal: proposal.number });
    await s.merge(s.keyuser, proposal);
    const there = { ref: SCENARIO, state: "open" };
    expect(await reports()).toEqual({
      commit: { ...there, answer: { commit, merged: true } },
      proposal: { ...there, answer: { proposal: proposal.number, merged: true } },
    });
    await s.ok(s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/archive"), 200);
    const onMain = { ref: "main", state: "open", answer: null };
    expect(await reports()).toEqual({ commit: onMain, proposal: onMain });
  });

  test("a page opened while a rename is being saved does not lose the reports", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    const commitFiles = s.workspace.commit.bind(s.workspace);
    const during = vi.spyOn(s.workspace, "commit").mockImplementation(async (request) => {
      const result = await commitFiles(request);
      await s.open(s.viewer);
      return result;
    });
    await s.commit(
      s.expert,
      { [LAGER]: lager.replace("document scan", "document scannen") },
      { renamedKeys: { "document:lager.scan": "document:lager.scannen" } },
    );
    expect(during).toHaveBeenCalled();
    during.mockRestore();
    expect((await s.open(s.viewer)).open).toMatchObject([
      { element: "document:lager.scannen", count: 1 },
    ]);
  });

  test("a department renamed only in a scenario that is given up: main's department answers", async () => {
    const s = await world();
    const moved = await s.renamedDepartment(SCENARIO);
    await s.commit(s.expert, moved.files, { ...moved.options, ref: SCENARIO });
    await s.report(s.viewer, { element: "document:logistik.scan" }, { ref: SCENARIO });
    expect((await s.server.db.select().from(readerReports))[0]?.department).toBe("org:logistik");
    await s.ok(s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/archive"), 200);
    expect(await s.list(s.keyuser)).toEqual([
      expect.objectContaining({
        element: "document:lager.scan",
        department: "org:lager",
        gone: null,
      }),
    ]);
  });

  test("a department renamed on main: its KeyUser reads reports of a scenario that still has the old name", async () => {
    const s = await world();
    const moved = await s.renamedDepartment();
    await s.commit(s.expert, moved.files, moved.options);
    const lena = await s.person("Lena Logistik", [{ role: "keyuser", department: "logistik" }]);
    await s.report(s.viewer, DOCUMENT, { ref: SCENARIO, text: "im Szenario" });
    const proposal = await s.propose(s.expert, { [SCAN]: "# Neu\n" }, { target: SCENARIO });
    await s.report(s.viewer, DOCUMENT, {
      ref: `proposal/${proposal.number}`,
      text: "im Vorschlag",
    });
    const seen = async () =>
      (await s.list(lena)).map(({ text, ref, department }) => [text, ref, department]).sort();
    expect(await seen()).toEqual([
      ["im Szenario", SCENARIO, "org:logistik"],
      ["im Vorschlag", `proposal/${proposal.number}`, "org:logistik"],
    ]);
    await s.ok(s.call(s.expert, "POST", `/api/v1/proposals/${proposal.number}/withdraw`), 200);
    expect(await seen()).toEqual([
      ["im Szenario", SCENARIO, "org:logistik"],
      ["im Vorschlag", SCENARIO, "org:logistik"],
    ]);
  });

  test("a rename on main that is saved in the app takes the reports of the department along", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    const upkeep = vi.spyOn(s.server.app.readerReports, "upkeep");
    const moved = await s.renamedDepartment();
    await s.commit(s.expert, moved.files, moved.options);
    await eventually(async () => {
      const [row] = await s.server.db.select().from(readerReports);
      return row?.department === "org:logistik";
    });
    expect(upkeep).not.toHaveBeenCalled();
  });

  test("the department's own rename", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    await s.server.app.readerReports.followRenames({
      renamedKeys: { "org:lager": "org:logistik", "org:logistik": "org:versand" },
    });
    const department = async () => (await s.server.db.select().from(readerReports))[0]?.department;
    expect(await department()).toBe("org:logistik");
    // One that came in while the department was renamed follows with the upkeep.
    const moved = await s.renamedDepartment();
    await s.commit(s.expert, moved.files, moved.options);
    await s.server.db.update(readerReports).set({ department: "org:lager" });
    await s.server.app.readerReports.upkeep();
    expect(await department()).toBe("org:logistik");
  });
});

test("a closed report is deleted after 90 days, an open one never", async () => {
  let now = new Date("2027-03-03T10:00:00Z");
  const s = await world({ deps: { now: () => now } });
  for (const text of ["offen", "erledigt"]) await s.report(s.viewer, DOCUMENT, { text });
  const done = (await s.list(s.keyuser)).find(({ text }) => text === "erledigt");
  await s.ok(
    s.call(s.keyuser, "PUT", `/api/v1/reader-reports/${done?.id}/state`, { state: "done" }),
  );
  now = new Date("2027-06-01T10:00:00Z");
  expect(await s.server.app.readerReports.upkeep()).toBe(0);
  now = new Date("2027-06-02T10:00:00Z");
  // Whatever else fails in the daily run, its time is over.
  const failing = vi
    .spyOn(s.server.app.models, "getCompiled")
    .mockRejectedValue(new Error("git is busy"));
  await expect(s.server.app.readerReports.upkeep()).rejects.toThrow("git is busy");
  failing.mockRestore();
  const left = await s.server.db.select().from(readerReports);
  expect(left.map(({ text }) => text)).toEqual(["offen"]);
});

test("a start after a long stop deletes the closed ones whose time is over", async () => {
  const s = await world({ deps: { now: () => new Date("2027-03-03T10:00:00Z") } });
  for (const text of ["offen", "erledigt"]) await s.report(s.viewer, DOCUMENT, { text });
  await s.server.db
    .update(readerReports)
    .set({ state: "done", closedOn: "2027-03-03" })
    .where(eq(readerReports.text, "erledigt"));
  // 91 days later, with the same database and repository.
  const later = new Date("2027-06-02T10:00:00Z");
  await s.restarted({ now: () => later });
  await eventually(async () => (await s.server.db.$count(readerReports)) === 1);
  expect((await s.server.db.select().from(readerReports))[0]?.text).toBe("offen");
});
