import { AiSettingsResponse, ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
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

  test("an install on an earlier default hears of the new one, and nothing changes by itself (#549)", async () => {
    const stored = (model: string) => ({
      id: 1,
      settings: { ...defaultAiSettings(model), enabled: true },
    });
    const answered = async (model: string, defaultModel = "claude-opus-5-6") => {
      const server = await startServer({
        config: { ai: { apiKey: "test-key", defaultModel } },
      });
      await server.db
        .insert(aiSettings)
        .values(stored(model))
        .onConflictDoUpdate({
          target: aiSettings.id,
          set: stored(model),
        });
      const response = await server.app.inject({
        method: "GET",
        url,
        headers: { cookie: await login(server.app) },
      });
      return AiSettingsResponse.parse(response.json());
    };
    const old = await answered("claude-opus-5-5");
    expect(old.settings.model).toBe("claude-opus-5-5");
    expect(old.recommendedModel).toEqual({ model: "claude-opus-5-6", providerRetentionDays: 30 });
    // On the new default, or on a model the company chose, in the app or for the install: nothing.
    expect((await answered("claude-opus-5-6")).recommendedModel).toBeUndefined();
    expect((await answered("claude-chosen")).recommendedModel).toBeUndefined();
    expect((await answered("claude-opus-5-5", "claude-opus-5-5")).recommendedModel).toBeUndefined();
  });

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

  test("the session names an AI use only while its switch, the main switch and the key are all on (#577)", async () => {
    const uses = async (
      apiKey: string | null,
      stored: Partial<ReturnType<typeof defaultAiSettings>>,
    ) => {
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
      return session.json().aiUses;
    };
    const none = { documentDrafts: false, processDrafts: false };
    const both = { documentDraftsEnabled: true, processDraftsEnabled: true };
    expect(await uses("key", { enabled: true })).toEqual(none);
    expect(await uses("key", { enabled: false, ...both })).toEqual(none);
    expect(await uses(null, { enabled: true, ...both })).toEqual(none);
    expect(await uses("key", { enabled: true, documentDraftsEnabled: true })).toEqual({
      documentDrafts: true,
      processDrafts: false,
    });
    expect(await uses("key", { enabled: true, processDraftsEnabled: true })).toEqual({
      documentDrafts: false,
      processDrafts: true,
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
