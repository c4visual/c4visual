import {
  AuditEventsResponse,
  INTERVIEW_BRIEFING_MAX_BYTES,
  INTERVIEW_BRIEFING_VERSIONS_KEPT,
  INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES,
  InterviewBriefingResponse,
  InterviewBriefingVersion,
  ROUTES,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { readBriefingForInterview } from "../src/ai/briefing.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents, interviewBriefingVersions, users } from "../src/db/schema.ts";
import { sessionFor, useTestServer } from "./helpers.ts";

// Administration → KI-Assistent → „Projektbriefing“ (ADR-0017, update 2026-11-16).
const startServer = useTestServer();
const URL = ROUTES.interviewBriefing.path;
const versionUrl = (version: number, restore = false) =>
  `${URL}/versions/${version}${restore ? "/restore" : ""}`;
const BRIEFING = [
  "# Projekt „Kompass“",
  "Die fiktive Beispiel GmbH (Pumpen, zwei Werke) gehört seit Oktober einem neuen Eigentümer.",
  "Ziel: in den ersten 100 Tagen die Abläufe und Systeme verstehen.",
].join("\n");
const NOTES = [
  { department: "org:vertrieb", note: "Angebotskalkulation in Excel" },
  { department: "org:einkauf", note: "Lieferantenbewertung" },
];

async function admin() {
  const server = await startServer();
  const session = await sessionFor(server, [{ role: "admin" }]);
  await server.db
    .update(users)
    .set({ displayName: "Ada Admin" })
    .where(eq(users.id, session.userId));
  const call = async (method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: unknown) =>
    server.app.inject({
      method,
      url,
      headers: { cookie: session.cookie },
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
  return { server, session, call };
}

describe("the project briefing routes", () => {
  test("start empty, save a version with sorted notes, and skip an unchanged save", async () => {
    const { server, session, call } = await admin();
    const empty = await call("GET", URL);
    expect(empty.statusCode, empty.body).toBe(200);
    expect(InterviewBriefingResponse.parse(empty.json())).toEqual({ current: null, versions: [] });
    // Saving nothing over nothing records nothing.
    expect((await call("PUT", URL, { briefing: "", departmentNotes: [] })).statusCode).toBe(200);
    expect(await server.db.select().from(interviewBriefingVersions)).toHaveLength(0);
    const saved = await call("PUT", URL, { briefing: BRIEFING, departmentNotes: NOTES });
    expect(saved.statusCode, saved.body).toBe(200);
    const body = InterviewBriefingResponse.parse(saved.json());
    expect(body.current).toMatchObject({
      version: 1,
      action: "save",
      restoredFrom: null,
      briefing: BRIEFING,
      author: { id: session.userId, displayName: "Ada Admin", deleted: false },
      briefingBytes: Buffer.byteLength(BRIEFING, "utf8"),
      noteCount: 2,
      departmentNotes: [NOTES[1], NOTES[0]],
    });
    expect(body.versions).toHaveLength(1);
    expect(body.versions[0]).not.toHaveProperty("briefing");
    // Stored by department id, never as org keys.
    const [row] = await server.db.select().from(interviewBriefingVersions);
    expect(row?.departmentNotes).toEqual({
      einkauf: "Lieferantenbewertung",
      vertrieb: "Angebotskalkulation in Excel",
    });
    const again = await call("PUT", URL, {
      briefing: BRIEFING,
      departmentNotes: [...NOTES].reverse(),
    });
    expect(InterviewBriefingResponse.parse(again.json()).versions).toHaveLength(1);
  });

  test("a save from an older version is refused and keeps another admin's notes (#428)", async () => {
    const { server, call } = await admin();
    const werk = { department: "org:werk_a", note: "Zwei Schichten" };
    const einkauf = { department: "org:einkauf", note: "Lieferantenbewertung" };
    expect(
      (await call("PUT", URL, { baseVersion: null, briefing: "B", departmentNotes: [] }))
        .statusCode,
    ).toBe(200);
    // Another admin saves version 2 from version 1.
    const other = await call("PUT", URL, {
      baseVersion: 1,
      briefing: "B",
      departmentNotes: [werk],
    });
    expect(other.statusCode, other.body).toBe(200);
    // A page still on version 1 saves its own note.
    const stale = await call("PUT", URL, {
      baseVersion: 1,
      briefing: "B",
      departmentNotes: [einkauf],
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json()).toMatchObject({ code: "conflict" });
    const current = InterviewBriefingResponse.parse((await call("GET", URL)).json()).current;
    expect(current).toMatchObject({ version: 2, departmentNotes: [werk] });
    expect(await server.db.select().from(interviewBriefingVersions)).toHaveLength(2);
    // Edited from the current version, it saves.
    const fresh = await call("PUT", URL, {
      baseVersion: 2,
      briefing: "B",
      departmentNotes: [einkauf, werk],
    });
    expect(fresh.statusCode, fresh.body).toBe(200);
  });

  test("history: view an old version, restore it as a new one, reset to empty", async () => {
    const { call } = await admin();
    await call("PUT", URL, { briefing: BRIEFING, departmentNotes: NOTES });
    await call("PUT", URL, { briefing: "Zweite Fassung", departmentNotes: [] });
    const old = await call("GET", versionUrl(1));
    expect(old.statusCode, old.body).toBe(200);
    expect(InterviewBriefingVersion.parse(old.json())).toMatchObject({
      version: 1,
      briefing: BRIEFING,
    });
    const restored = InterviewBriefingResponse.parse(
      (await call("POST", versionUrl(1, true))).json(),
    );
    expect(restored.current).toMatchObject({
      version: 3,
      action: "restore",
      restoredFrom: 1,
      briefing: BRIEFING,
      noteCount: 2,
    });
    const reset = await call("DELETE", URL);
    expect(reset.statusCode, reset.body).toBe(200);
    const after = InterviewBriefingResponse.parse(reset.json());
    expect(after.current).toMatchObject({
      version: 4,
      action: "reset",
      briefing: "",
      noteCount: 0,
    });
    expect(after.versions.map((version) => version.version)).toEqual([4, 3, 2, 1]);
    // An empty current version is no briefing for an interview.
    for (const missing of [99, 0]) {
      const response = await call("GET", `${URL}/versions/${missing}`);
      expect(response.statusCode).toBe(missing === 0 ? 400 : 404);
    }
    expect((await call("POST", versionUrl(99, true))).statusCode).toBe(404);
  });

  test("restoring and resetting replace the version their question named, and no other (#1047)", async () => {
    const { server, call } = await admin();
    const save = (briefing: string) => call("PUT", URL, { briefing, departmentNotes: [] });
    const restore = (version: number, replaces?: number) =>
      call(
        "POST",
        `${versionUrl(version, true)}${replaces === undefined ? "" : `?replaces=${replaces}`}`,
      );
    await save("Erste");
    await save("Zweite");
    // Another admin saves while the question is open.
    await save("Dritte");
    for (const answer of [await restore(1, 2), await call("DELETE", `${URL}?replaces=2`)]) {
      expect(answer.statusCode, answer.body).toBe(409);
      expect(answer.json()).toMatchObject({
        ...{ code: "conflict", details: { reason: "briefing_changed" } },
      });
    }
    expect(await server.db.select().from(interviewBriefingVersions)).toHaveLength(3);
    expect((await restore(1, 3)).json().current).toMatchObject({ version: 4, briefing: "Erste" });
    // Once more after an answer that got lost: it stands there already.
    expect((await restore(1, 3)).json().current).toMatchObject({ version: 4 });
    expect((await call("DELETE", `${URL}?replaces=4`)).json().current).toMatchObject({
      version: 5,
    });
    expect((await call("DELETE", `${URL}?replaces=4`)).statusCode).toBe(200);
    // A page from before names none, and is not refused.
    expect((await restore(1)).statusCode).toBe(200);
    expect((await call("DELETE", `${URL}?replaces=x`)).statusCode).toBe(400);
  });

  test("audits each new version without its text, kind ai-settings", async () => {
    const { server, session, call } = await admin();
    await call("PUT", URL, { briefing: BRIEFING, departmentNotes: NOTES });
    await call("PUT", URL, { briefing: BRIEFING, departmentNotes: NOTES });
    await call("POST", versionUrl(1, true));
    await call("DELETE", URL);
    const rows = await server.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.type, "interview-briefing-change"));
    // The unchanged save and the restore of the current content record nothing.
    expect(rows.map((row) => row.details)).toEqual([
      { action: "save", version: 1, restoredFrom: null },
      { action: "reset", version: 2, restoredFrom: null },
    ]);
    expect(JSON.stringify(rows)).not.toContain("Kompass");
    expect(JSON.stringify(rows)).not.toContain("Lieferantenbewertung");
    expect(rows.every((row) => row.actorId === session.userId && row.transport === "rest")).toBe(
      true,
    );
    const log = await call("GET", `${ROUTES.listAuditEvents.path}?kind=ai-settings`);
    const events = AuditEventsResponse.parse(log.json()).events;
    expect(events.map((event) => event.briefing)).toEqual([
      { action: "reset", version: 2, restoredFrom: null },
      { action: "save", version: 1, restoredFrom: null },
    ]);
  });

  test("takes notes on a site, a legal entity and the company; refuses other namespaces", async () => {
    const { server, call } = await admin();
    const notes = [
      { department: "org:mf_gmbh", note: "Gesellschaft" },
      { department: "org:muster", note: "Unternehmen" },
      { department: "org:werk_a", note: "Werk" },
    ];
    const saved = await call("PUT", URL, { briefing: "", departmentNotes: notes });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().current.departmentNotes).toEqual(notes);
    for (const department of ["element:erp", "process:order", "werk_a"]) {
      const refused = await call("PUT", URL, {
        briefing: "",
        departmentNotes: [{ department, note: "x" }],
      });
      expect(refused.statusCode, department).toBe(400);
    }
    expect(await server.db.select().from(interviewBriefingVersions)).toHaveLength(1);
  });

  test("refuses briefings and notes over their byte limits and keeps the current version", async () => {
    const { server, call } = await admin();
    await call("PUT", URL, { briefing: BRIEFING, departmentNotes: [] });
    for (const payload of [
      { briefing: "ü".repeat(INTERVIEW_BRIEFING_MAX_BYTES / 2 + 1), departmentNotes: [] },
      {
        briefing: "",
        departmentNotes: [
          { department: "org:einkauf", note: "x".repeat(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES + 1) },
        ],
      },
      { briefing: "a\u0000b", departmentNotes: [] },
      { briefing: "", departmentNotes: [{ department: "org:a.b", note: "x" }] },
    ]) {
      const response = await call("PUT", URL, payload);
      expect(response.statusCode, JSON.stringify(payload).slice(0, 80)).toBe(400);
    }
    expect(await server.db.select().from(interviewBriefingVersions)).toHaveLength(1);
    const largest = await call("PUT", URL, {
      briefing: "a".repeat(INTERVIEW_BRIEFING_MAX_BYTES),
      departmentNotes: [],
    });
    expect(largest.statusCode, largest.body).toBe(200);
  });

  test("keeps the newest versions only", async () => {
    const { server, call } = await admin();
    for (let i = 0; i <= INTERVIEW_BRIEFING_VERSIONS_KEPT + 1; i++)
      await call("PUT", URL, { briefing: `Fassung ${i}`, departmentNotes: [] });
    const body = InterviewBriefingResponse.parse((await call("GET", URL)).json());
    expect(body.versions).toHaveLength(INTERVIEW_BRIEFING_VERSIONS_KEPT);
    expect(body.versions.at(-1)?.version).toBe(3);
    expect((await call("GET", versionUrl(2))).statusCode).toBe(404);
    expect(await server.db.select().from(interviewBriefingVersions)).toHaveLength(
      INTERVIEW_BRIEFING_VERSIONS_KEPT,
    );
  });

  test("admins only, session only: tokens and every lower role are refused", async () => {
    const { server, session, call } = await admin();
    await call("PUT", URL, { briefing: BRIEFING, departmentNotes: [] });
    const token = await createApiToken(server.db, {
      userId: session.userId,
      name: "admin-token",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const routes = [
      ["GET", URL],
      ["GET", versionUrl(1)],
      ["PUT", URL],
      ["POST", versionUrl(1, true)],
      ["DELETE", URL],
    ] as const;
    const others = await Promise.all(
      (["expert", "keyuser", "viewer"] as const).map((role) =>
        sessionFor(server, [{ role, ...(role === "keyuser" ? { department: "einkauf" } : {}) }]),
      ),
    );
    for (const [method, url] of routes) {
      const payload = method === "PUT" ? { briefing: "x", departmentNotes: [] } : undefined;
      const withPayload = payload ? { payload } : {};
      expect((await server.app.inject({ method, url, ...withPayload })).statusCode).toBe(401);
      const tokened = await server.app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${token.token}` },
        ...withPayload,
      });
      expect(tokened.statusCode, `${method} ${url}`).toBe(403);
      expect(tokened.json().code).toBe("session_required");
      for (const other of others) {
        const forbidden = await server.app.inject({
          method,
          url,
          headers: { cookie: other.cookie },
          ...withPayload,
        });
        expect(forbidden.statusCode, `${method} ${url}`).toBe(403);
      }
    }
    expect(await server.db.select().from(interviewBriefingVersions)).toHaveLength(1);
  });

  test("an interview reads the current briefing and, without a model, its own note only", async () => {
    const { server, call } = await admin();
    expect(await readBriefingForInterview(server.db, "einkauf")).toBeNull();
    await call("PUT", URL, { briefing: `  ${BRIEFING}\n`, departmentNotes: NOTES });
    expect(await readBriefingForInterview(server.db, "einkauf")).toEqual({
      briefing: BRIEFING,
      orgNotes: [{ origin: "thisDepartment", name: "einkauf", note: "Lieferantenbewertung" }],
    });
    expect(await readBriefingForInterview(server.db, "produktion")).toEqual({
      briefing: BRIEFING,
      orgNotes: [],
    });
    await call("PUT", URL, { briefing: "", departmentNotes: [NOTES[1]] });
    expect(await readBriefingForInterview(server.db, "vertrieb")).toBeNull();
    await call("DELETE", URL);
    expect(await readBriefingForInterview(server.db, "einkauf")).toBeNull();
  });
});
