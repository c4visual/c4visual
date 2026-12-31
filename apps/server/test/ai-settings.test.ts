import { AI_SWITCHES, type AiSettings, AiSettingsResponse, ROUTES } from "@c4visual/api-contract";
import { eq, sql } from "drizzle-orm";
import { describe, expect, onTestFinished, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { describeAiSettings, readAiSettings } from "../src/ai/settings.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { aiMonthlyUsage, aiSettings, auditEvents } from "../src/db/schema.ts";
import { login, sessionFor, useTestServer } from "./helpers.ts";

const startServer = useTestServer();
const url = ROUTES.aiSettings.path;

describe("session-only AI settings", () => {
  test("available to admins while off or missing a key; reports exact live session availability", async () => {
    const server = await startServer();
    const cookie = await login(server.app);
    let result = await server.app.inject({ method: "GET", url, headers: { cookie } });
    expect(result.statusCode).toBe(200);
    const off = AiSettingsResponse.parse(result.json());
    expect(off).toMatchObject({
      keyConfigured: false,
      aiAvailable: false,
      availability: "disabled",
      settings: defaultAiSettings(),
    });
    expect(off.dataNotice).toMatchObject({
      version: "8",
      provider: "Anthropic",
      fields: [
        "answers",
        "department-excerpt",
        "catalog-summary",
        "pasted-notes",
        "other-department-role-names",
        "project-briefing",
        "other-department-kpi-names",
        "department-data-fields",
        "other-department-names",
        "value-streams",
        "other-department-processes",
        "process-context",
        "chosen-documents",
      ],
      retention: off.settings.retention,
    });
    result = await server.app.inject({
      method: "PUT",
      url,
      headers: { cookie },
      payload: { ...off.settings, enabled: true },
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({
      aiAvailable: false,
      availability: "missing_key",
      settings: { enabled: true },
    });
    const session = await server.app.inject({
      method: "GET",
      url: ROUTES.session.path,
      headers: { cookie },
    });
    expect(session.json().aiAvailable).toBe(false);
    // Persisted changes are authoritative over the next startup's default model.
    expect((await readAiSettings(server.db, "claude-other-default")).enabled).toBe(true);
    expect((await readAiSettings(server.db, "claude-other-default")).model).toBe(
      off.settings.model,
    );
  });

  // On the new default, or on a model the company chose, in the app or for the install: it hears nothing.
  test.each([
    ["claude-opus-5-5", "claude-opus-5-6", { model: "claude-opus-5-6", providerRetentionDays: 30 }],
    ["claude-opus-5-6", "claude-opus-5-6", undefined],
    ["claude-chosen", "claude-opus-5-6", undefined],
    ["claude-opus-5-5", "claude-opus-5-5", undefined],
  ])(
    "an install on %s hears of the default %s, and nothing changes by itself (#549)",
    async (model, defaultModel, heard) => {
      const server = await startServer({ config: { ai: { apiKey: "test-key", defaultModel } } });
      const settings = { ...defaultAiSettings(model), enabled: true };
      await server.db
        .insert(aiSettings)
        .values({ id: 1, settings })
        .onConflictDoUpdate({ target: aiSettings.id, set: { settings } });
      const response = await server.app.inject({
        method: "GET",
        url,
        headers: { cookie: await login(server.app) },
      });
      const answer = AiSettingsResponse.parse(response.json());
      expect(answer.settings.model).toBe(model);
      expect(answer.recommendedModel).toEqual(heard);
    },
  );

  test("key alone does not enable AI; changes persist and never expose keys in responses, DB or audit", async () => {
    const server = await startServer({
      config: { ai: { apiKey: "test-secret-never-expose", defaultModel: "claude-installation" } },
    });
    const cookie = await login(server.app);
    const get = () => server.app.inject({ method: "GET", url, headers: { cookie } });
    expect((await get()).json()).toMatchObject({
      keyConfigured: true,
      aiAvailable: false,
      availability: "disabled",
      settings: { model: "claude-installation" },
    });
    const settings = {
      ...defaultAiSettings("claude-selected"),
      enabled: true,
      effort: "low",
      monthlyTokenLimit: 3000000,
    };
    const saved = await server.app.inject({
      method: "PUT",
      url,
      headers: { cookie },
      payload: settings,
    });
    expect(saved.statusCode).toBe(200);
    expect((await get()).json()).toMatchObject({
      settings,
      keyConfigured: true,
      aiAvailable: true,
      availability: "available",
    });
    expect(
      (
        await server.app.inject({ method: "GET", url: ROUTES.session.path, headers: { cookie } })
      ).json().aiAvailable,
    ).toBe(true);
    const log = await server.app.inject({
      method: "GET",
      url: "/api/v1/admin/audit?kind=ai-settings",
      headers: { cookie },
    });
    expect(log.statusCode).toBe(200);
    expect(log.json().events).toHaveLength(1);
    expect(log.json().events[0]).toMatchObject({
      type: "ai-settings-change",
      actor: { id: expect.any(String) },
      token: null,
      transport: "rest",
    });
    const rows = await server.db.select().from(aiSettings);
    const audit = await server.db.select().from(auditEvents);
    expect(JSON.stringify([saved.json(), rows, audit, server.logs])).not.toContain(
      "test-secret-never-expose",
    );
    const disabled = await server.app.inject({
      method: "PUT",
      url,
      headers: { cookie },
      payload: { ...settings, enabled: false },
    });
    expect(disabled.json()).toMatchObject({ availability: "disabled", aiAvailable: false });
  });

  describe("the session names an AI use only while its switch, the main switch and the key are all on (#577)", () => {
    const none = { documentDrafts: false, processDrafts: false };
    const both = { documentDraftsEnabled: true, processDraftsEnabled: true };
    test.each<
      [string, string | null, Partial<ReturnType<typeof defaultAiSettings>>, Partial<typeof none>]
    >([
      ["the main switch alone", "key", { enabled: true }, {}],
      ["without the main switch", "key", { enabled: false, ...both }, {}],
      ["without a key", null, { enabled: true, ...both }, {}],
      [
        "drafts of documents",
        "key",
        { enabled: true, documentDraftsEnabled: true },
        { documentDrafts: true },
      ],
      [
        "drafts of processes",
        "key",
        { enabled: true, processDraftsEnabled: true },
        { processDrafts: true },
      ],
    ])("%s", async (_, apiKey, stored, on) => {
      const server = await startServer({ config: { ai: { apiKey, defaultModel: "claude-x" } } });
      const settings = { ...defaultAiSettings("claude-x"), ...stored };
      await server.db
        .insert(aiSettings)
        .values({ id: 1, settings })
        .onConflictDoUpdate({ target: aiSettings.id, set: { settings } });
      const session = await server.app.inject({
        method: "GET",
        url: ROUTES.session.path,
        headers: { cookie: await login(server.app) },
      });
      expect(session.json().aiUses).toEqual({ ...none, ...on });
    });
  });

  test("denies API tokens even with an admin cookie and every scope; all lower roles denied", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "admin" }]);
    const token = await createApiToken(server.db, {
      userId,
      name: "admin-token",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    for (const method of ["GET", "PUT"] as const) {
      const payload = method === "PUT" ? defaultAiSettings() : undefined;
      const anonymous = await server.app.inject({ method, url, ...(payload ? { payload } : {}) });
      expect(anonymous.statusCode).toBe(401);
      const response = await server.app.inject({
        method,
        url,
        headers: { cookie, authorization: `Bearer ${token.token}` },
        ...(payload ? { payload } : {}),
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().code).toBe("session_required");
      for (const role of ["expert", "keyuser", "viewer"] as const) {
        const other = await sessionFor(server, [
          { role, ...(role === "keyuser" ? { department: "einkauf" } : {}) },
        ]);
        const forbidden = await server.app.inject({
          method,
          url,
          headers: { cookie: other.cookie },
          ...(payload ? { payload } : {}),
        });
        expect(forbidden.statusCode).toBe(403);
      }
    }
    expect(await server.db.select().from(auditEvents)).toHaveLength(0);
  });

  test("invalid settings neither persist nor audit; output allowance must fit limits", async () => {
    const server = await startServer();
    const cookie = await login(server.app);
    for (const patch of [
      { apiKey: "forbidden-secret" },
      { model: "https://untrusted.example" },
      { interviewTokenLimit: 0 },
      { maxOutputTokens: 200001 },
      { monthlyTokenLimit: 10 },
      { retention: { ...defaultAiSettings().retention, expiredCleanupDays: 0 } },
    ]) {
      const result = await server.app.inject({
        method: "PUT",
        url,
        headers: { cookie },
        payload: { ...defaultAiSettings(), ...patch },
      });
      expect(result.statusCode, JSON.stringify(patch)).toBe(400);
      expect(result.body).not.toContain("forbidden-secret");
    }
    expect(await readAiSettings(server.db)).toEqual(defaultAiSettings());
    expect(await server.db.select().from(auditEvents)).toHaveLength(0);
  });

  test("usage reads only the current UTC accounting month and separates settled from reserved tokens", async () => {
    const server = await startServer();
    await server.db.insert(aiMonthlyUsage).values([
      { month: "2026-10", consumedTokens: 900, reservedTokens: 100 },
      { month: "2026-11", consumedTokens: 50, reservedTokens: 25 },
    ]);
    const current = await describeAiSettings(
      server.db,
      false,
      undefined,
      new Date("2026-11-01T00:00:00Z"),
    );
    expect(current.usage).toEqual({
      month: "2026-11",
      consumedTokens: 50,
      reservedTokens: 25,
      reportConsumedTokens: 0,
      reportReservedTokens: 0,
      draftConsumedTokens: 0,
      draftReservedTokens: 0,
    });
    expect(
      (await describeAiSettings(server.db, false, undefined, new Date("2026-12-01T00:00:00Z")))
        .usage,
    ).toEqual({
      month: "2026-12",
      consumedTokens: 0,
      reservedTokens: 0,
      reportConsumedTokens: 0,
      reportReservedTokens: 0,
      draftConsumedTokens: 0,
      draftReservedTokens: 0,
    });
    await expect(server.db.insert(aiMonthlyUsage).values({ month: "2026-13" })).rejects.toThrow();
    await expect(
      server.db
        .update(aiMonthlyUsage)
        .set({ consumedTokens: -1 })
        .where(eq(aiMonthlyUsage.month, "2026-11")),
    ).rejects.toThrow();
  });
});

describe("a save says what the person saw, and only what they changed is written (#1047)", () => {
  const limits = { monthlyTokenLimit: 4_000_000 };
  /** What A and B both loaded; `save` sends what somebody says against what they saw. */
  const twoAdmins = async (loaded: Partial<AiSettings> = {}) => {
    const server = await startServer();
    const cookie = await login(server.app);
    const seen: AiSettings = { ...defaultAiSettings(), ...loaded };
    const put = async (payload: object) => {
      const answer = await server.app.inject({ method: "PUT", url, headers: { cookie }, payload });
      return { status: answer.statusCode, code: answer.json().code, now: answer.json().settings };
    };
    expect((await put(seen)).status).toBe(200);
    const audit = async () =>
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/admin/audit?kind=ai-settings",
          headers: { cookie },
        })
      ).json().events[0];
    return {
      ...{ server, seen, audit, put },
      save: (change: Partial<AiSettings>, saw: AiSettings = seen) =>
        put({ ...saw, ...change, seen: saw }),
      stored: () => readAiSettings(server.db),
    };
  };
  const on = { enabled: true, documentDraftsEnabled: true, processDraftsEnabled: true };

  test.each(AI_SWITCHES)(
    "%s stays off when an old window saves a limit, and off is never refused",
    async (name) => {
      const { save, stored, seen } = await twoAdmins(on);
      expect(await save({ [name]: false })).toMatchObject({ status: 200 });
      expect(await save(limits)).toMatchObject({ status: 200 });
      expect(await stored()).toEqual({ ...seen, ...limits, [name]: false });
      // Off once more, by a window that has not heard of it.
      expect(await save({ [name]: false })).toMatchObject({ status: 200 });
    },
  );

  test("each value is one for itself, the days too, and a save tried again is none that clashes", async () => {
    const { save, stored, seen } = await twoAdmins();
    const retention = { ...seen.retention, closedProposalTranscriptDays: 7 };
    await save({ retention });
    for (const _ of [1, 2])
      expect(await save({ model: "claude-other" })).toMatchObject({ status: 200 });
    expect(await save({ retention: { ...seen.retention, invitationExpiryDays: 3 } })).toMatchObject(
      { status: 200 },
    );
    expect(await stored()).toEqual({
      ...{ ...seen, model: "claude-other" },
      retention: { ...retention, invitationExpiryDays: 3 },
    });
  });

  test("two different numbers for the same: nothing is written, and against what holds now it is", async () => {
    const { save, stored, seen } = await twoAdmins();
    await save({ monthlyTokenLimit: 9_000_000 });
    expect(await save({ ...limits, model: "claude-other" })).toMatchObject({
      ...{ status: 409, code: "changed_meanwhile" },
    });
    const now = await stored();
    expect(now).toEqual({ ...seen, monthlyTokenLimit: 9_000_000 });
    expect(await save(limits, now)).toMatchObject({ status: 200, now: { ...now, ...limits } });
  });

  test("two changes that do not fit together write nothing: the output allowance is above a limit", async () => {
    const { save, stored } = await twoAdmins();
    await save({ maxOutputTokens: 50_000 });
    expect(await save({ interviewTokenLimit: 40_000 })).toMatchObject({
      code: "changed_meanwhile",
    });
    expect(await stored()).toMatchObject({ maxOutputTokens: 50_000 });
  });

  test("off and then the rest are two entries in this order, and the switch stands in the details an earlier version does not read", async () => {
    const { server, save, stored } = await twoAdmins(on);
    await save({ enabled: false });
    await save(limits, await stored());
    const rows = await server.db.select().from(auditEvents).orderBy(auditEvents.id);
    expect(rows.slice(-2).map(({ type, details }) => ({ type, details }))).toEqual([
      { type: "ai-settings-change", details: { on: [], off: ["enabled"], unseen: false } },
      { type: "ai-settings-change", details: {} },
    ]);
  });

  test("an off that finds it off already, and a save that changes nothing, make no entry", async () => {
    const { server, save } = await twoAdmins(on);
    await save({ enabled: false });
    const count = async () => (await server.db.select().from(auditEvents)).length;
    const before = await count();
    expect(await save({ enabled: false })).toMatchObject({ status: 200 });
    expect(await save({})).toMatchObject({ status: 200 });
    expect(await count()).toBe(before);
  });

  test("the entry is written with the settings, in one transaction, and one that fails does not hold back an off", async () => {
    const withTransaction: boolean[] = [];
    const server = await startServer({
      deps: {
        recordAudit: async (event, tx) => {
          if (event.type !== "ai-settings-change") return;
          withTransaction.push(tx !== undefined);
          throw new Error("audit down");
        },
      },
    });
    const cookie = await login(server.app);
    const seen = { ...defaultAiSettings(), enabled: true };
    for (const enabled of [true, false]) {
      const payload = { ...seen, enabled, seen: { ...seen, enabled: !enabled } };
      const answer = await server.app.inject({ method: "PUT", url, headers: { cookie }, payload });
      expect(answer.statusCode, answer.body).toBe(200);
      expect((await readAiSettings(server.db)).enabled).toBe(enabled);
    }
    expect(withTransaction).toEqual([true, true]);
  });

  test("an entry the database refuses does not take the off with it", async () => {
    const { server, save, stored } = await twoAdmins(on);
    await server.db.execute(
      sql`alter table audit_events add constraint test_full check (false) not valid`,
    );
    onTestFinished(
      () =>
        void server.db.execute(sql`alter table audit_events drop constraint if exists test_full`),
    );
    expect(await save({ enabled: false })).toMatchObject({ status: 200 });
    expect((await stored()).enabled).toBe(false);
    await server.db.execute(sql`alter table audit_events drop constraint test_full`);
  });

  test("a page from before says nothing of what it saw: it is saved as before, and the audit log names the switch", async () => {
    const { save, put, seen, stored, audit } = await twoAdmins(on);
    await save({ enabled: false });
    expect((await audit()).aiSwitches).toEqual({ on: [], off: ["enabled"], unseen: false });
    await save({ model: "claude-other" });
    expect(await audit()).not.toHaveProperty("aiSwitches");
    // Whatever somebody else has saved meanwhile, it is never refused.
    expect(await put({ ...seen, ...limits })).toMatchObject({ status: 200 });
    expect(await stored()).toEqual({ ...seen, ...limits });
    expect((await audit()).aiSwitches).toEqual({ on: ["enabled"], off: [], unseen: true });
  });
});
