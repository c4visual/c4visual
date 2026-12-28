import { describe, expect, test } from "vitest";
import {
  AI_CONNECTION_CHECK_INTERVAL_SECONDS,
  AI_CONNECTION_OUTCOMES,
  AI_PROVIDER_FAILURES,
  AiConnectionCheckRequest,
  AiConnectionCheckResponse,
  AiSettings,
  AiSettingsResponse,
  AUDIT_EVENT_TYPES,
  AuditAiCheck,
  INTERVIEW_TURN_STOP_REASONS,
  ROUTES,
  Session,
  UpdateAiSettingsRequest,
} from "../src/index";

const settings = {
  enabled: false,
  model: "claude-example",
  effort: "medium",
  interviewTokenLimit: 200000,
  monthlyTokenLimit: 2000000,
  maxOutputTokens: 8192,
  retention: {
    invitationExpiryDays: 14,
    activeInactivityDays: 7,
    pausedInactivityDays: 30,
    activeAbsoluteExpiryDays: 90,
    pausedAbsoluteExpiryDays: 90,
    cancelledCleanupDays: 30,
    expiredCleanupDays: 30,
    abandonedCleanupDays: 30,
    closedProposalTranscriptDays: 90,
  },
};
describe("AI configuration contract", () => {
  test("session-only admin routes share the strict settings schema", () => {
    for (const route of [ROUTES.aiSettings, ROUTES.updateAiSettings]) {
      expect(route).toMatchObject({
        role: "admin",
        tokenScope: "none",
        response: AiSettingsResponse,
      });
    }
    expect(ROUTES.updateAiSettings.request.body).toBe(UpdateAiSettingsRequest);
    expect(AiSettings.safeParse(settings).success).toBe(true);
  });
  test("a save names every field; only a stored row reads the newer ones as defaults, a use as off (#423, #577)", () => {
    const limits = {
      reportTokenLimit: 300_000,
      reportMonthlyTokenLimit: 500_000,
      documentDraftsEnabled: true,
      processDraftsEnabled: true,
      draftTokenLimit: 400_000,
      draftMonthlyTokenLimit: 600_000,
    };
    expect(UpdateAiSettingsRequest.safeParse(settings).success).toBe(false);
    expect(UpdateAiSettingsRequest.safeParse({ ...settings, reportTokenLimit: 1 }).success).toBe(
      false,
    );
    for (const field of Object.keys(limits)) {
      const { [field as keyof typeof limits]: _, ...older } = limits;
      expect(UpdateAiSettingsRequest.safeParse({ ...settings, ...older }).success).toBe(false);
    }
    expect(UpdateAiSettingsRequest.parse({ ...settings, ...limits })).toEqual({
      ...settings,
      ...limits,
    });
    expect(AiSettings.parse(settings)).toMatchObject({
      reportTokenLimit: 200_000,
      reportMonthlyTokenLimit: 5_000_000,
      documentDraftsEnabled: false,
      processDraftsEnabled: false,
      draftTokenLimit: 300_000,
      draftMonthlyTokenLimit: 10_000_000,
    });
    expect(
      UpdateAiSettingsRequest.safeParse({ ...settings, ...limits, interviewTokenLimit: 10 })
        .success,
    ).toBe(false);
  });
  test("rejects secrets, URLs, unknown fields and unbounded retention/limits", () => {
    for (const patch of [
      { apiKey: "secret" },
      { model: "https://provider.example" },
      { effort: "unbounded" },
      { interviewTokenLimit: 0 },
      { monthlyTokenLimit: 1.5 },
      { maxOutputTokens: 128001 },
      { interviewTokenLimit: 10 },
      { retention: { ...settings.retention, abandonedCleanupDays: 0 } },
      { retention: { ...settings.retention, secret: "value" } },
    ]) {
      expect(AiSettings.safeParse({ ...settings, ...patch }).success, JSON.stringify(patch)).toBe(
        false,
      );
    }
  });
  test("the connection check is a session-only admin route that takes a model and an effort only", () => {
    expect(ROUTES.checkAiConnection).toMatchObject({
      method: "POST",
      path: "/api/v1/admin/ai/check",
      role: "admin",
      tokenScope: "none",
      response: AiConnectionCheckResponse,
    });
    expect(ROUTES.checkAiConnection.request.body).toBe(AiConnectionCheckRequest);
    expect(AiConnectionCheckRequest.parse({ model: "claude-example", effort: "high" })).toEqual({
      model: "claude-example",
      effort: "high",
    });
    for (const body of [
      { model: "claude-example" },
      { model: "claude-example", effort: "unbounded" },
      { model: "https://provider.example", effort: "high" },
      { model: "claude-example", effort: "high", apiKey: "secret" },
    ])
      expect(AiConnectionCheckRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
  });
  test("the check answers ok with the model, a failure class without one, or throttled with the wait", () => {
    const checkedAt = "2026-11-14T10:00:00.000Z";
    expect(AI_CONNECTION_OUTCOMES).toEqual([
      "ok",
      "no_key",
      "key_refused",
      "model_unavailable",
      "request_rejected",
      "rate_limited",
      "provider_unavailable",
      "timeout",
      "network",
      "throttled",
    ]);
    expect(AI_CONNECTION_OUTCOMES.slice(2, -1)).toEqual([...AI_PROVIDER_FAILURES]);
    for (const outcome of AI_CONNECTION_OUTCOMES) {
      const answer = {
        outcome,
        model: outcome === "ok" ? "claude-example" : null,
        checkedAt,
        ...(outcome === "throttled"
          ? { retryAfterSeconds: AI_CONNECTION_CHECK_INTERVAL_SECONDS }
          : {}),
      };
      expect(AiConnectionCheckResponse.safeParse(answer).success, outcome).toBe(true);
      // No provider text, key or body has a place in the answer.
      expect(AiConnectionCheckResponse.safeParse({ ...answer, message: "x" }).success).toBe(false);
    }
    for (const answer of [
      { outcome: "ok", model: null, checkedAt },
      { outcome: "key_refused", model: "claude-example", checkedAt },
      { outcome: "throttled", model: null, checkedAt },
      { outcome: "ok", model: "claude-example", checkedAt, retryAfterSeconds: 3 },
      { outcome: "throttled", model: null, checkedAt, retryAfterSeconds: 11 },
    ])
      expect(AiConnectionCheckResponse.safeParse(answer).success, JSON.stringify(answer)).toBe(
        false,
      );
  });
  test("the settings answer carries the last failure's class and time only", () => {
    const base = {
      settings,
      keyConfigured: true,
      aiAvailable: false,
      availability: "disabled",
      usage: { month: "2026-11", consumedTokens: 0, reservedTokens: 0 },
      dataNotice: {
        version: "7",
        provider: "Anthropic",
        fields: [],
        retention: settings.retention,
      },
    };
    expect(AiSettingsResponse.parse(base).lastFailure).toBeUndefined();
    expect(AiSettingsResponse.parse({ ...base, lastFailure: null }).lastFailure).toBeNull();
    const lastFailure = { reason: "rate_limited", at: "2026-11-14T10:00:00.000Z" };
    expect(AiSettingsResponse.parse({ ...base, lastFailure }).lastFailure).toEqual(lastFailure);
    for (const bad of [
      { ...lastFailure, reason: "throttled" },
      { ...lastFailure, reason: "ok" },
      { ...lastFailure, message: "provider text" },
    ])
      expect(AiSettingsResponse.safeParse({ ...base, lastFailure: bad }).success).toBe(false);
  });
  test("a turn can stop with every provider failure class; the audit log records a check's outcome", () => {
    for (const failure of AI_PROVIDER_FAILURES)
      expect(INTERVIEW_TURN_STOP_REASONS, failure).toContain(failure);
    expect(AUDIT_EVENT_TYPES).toContain("ai-connection-check");
    expect(AuditAiCheck.parse({ outcome: "key_refused" })).toEqual({ outcome: "key_refused" });
    expect(AuditAiCheck.safeParse({ outcome: "throttled" }).success).toBe(false);
  });
  test("old sessions decode with AI unavailable", () => {
    expect(
      Session.parse({ user: { id: "one", displayName: null }, role: "viewer", departments: [] })
        .aiAvailable,
    ).toBe(false);
  });
});
