// Administration · KI-Assistent, "Verbindung prüfen" and the last provider failure: the
// page asks the server to check, shows every answer as a neutral chip with a sentence that says
// what to do (de and en), and never talks to a provider. Fake API answers only.
import {
  AI_CONNECTION_OUTCOMES,
  type AiConnectionCheckRequest,
  type AiConnectionCheckResponse,
  type AiConnectionOutcome,
  type AiSettingsResponse,
} from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";

const URL = "/admin/ai-settings";
const API = "/api/v1/admin/ai";
const CHECK = "/api/v1/admin/ai/check";
const AT = "2026-11-14T10:00:00.000Z";

function settings(patch: Partial<AiSettingsResponse> = {}): AiSettingsResponse {
  const retention = {
    invitationExpiryDays: 19,
    activeInactivityDays: 8,
    pausedInactivityDays: 31,
    activeAbsoluteExpiryDays: 91,
    pausedAbsoluteExpiryDays: 92,
    cancelledCleanupDays: 21,
    expiredCleanupDays: 22,
    abandonedCleanupDays: 23,
    closedProposalTranscriptDays: 97,
  };
  return {
    settings: {
      enabled: true,
      model: "claude-configured-model",
      effort: "high",
      interviewTokenLimit: 43210,
      monthlyTokenLimit: 765432,
      reportTokenLimit: 200000,
      reportMonthlyTokenLimit: 500000,
      documentDraftsEnabled: false,
      processDraftsEnabled: false,
      draftTokenLimit: 300000,
      draftMonthlyTokenLimit: 10000000,
      maxOutputTokens: 2048,
      retention,
    },
    keyConfigured: true,
    aiAvailable: true,
    availability: "available",
    usage: { month: "2026-11", consumedTokens: 12400, reservedTokens: 8000 },
    dataNotice: {
      version: "7",
      provider: "Anthropic",
      fields: ["answers", "department-excerpt", "catalog-summary", "pasted-notes"],
      retention,
    },
    lastFailure: null,
    ...patch,
  };
}
const answerOf = (outcome: AiConnectionOutcome, model: string): AiConnectionCheckResponse => ({
  outcome,
  model: outcome === "ok" ? model : null,
  checkedAt: AT,
  ...(outcome === "throttled" ? { retryAfterSeconds: 7 } : {}),
});
/** The settings and a check that answers the queued outcomes in order. */
function server(outcomes: readonly AiConnectionOutcome[], initial = settings()) {
  const checks: AiConnectionCheckRequest[] = [];
  const requests: ApiRequest[] = [];
  const queue = [...outcomes];
  const routes = (request: ApiRequest) => {
    if (request.url === API && request.method === "GET") return json(200, initial);
    if (request.url !== CHECK) return undefined;
    requests.push(request);
    const body = request.body as AiConnectionCheckRequest;
    checks.push(body);
    return json(200, answerOf(queue.shift() ?? "ok", body.model));
  };
  return { auth: session({ role: "admin", aiAvailable: true }), routes, checks, requests };
}
/** The key panel, where the button and its answer are. */
const keyPanel = (title: string) => {
  const heading = screen.getByRole("heading", { level: 2, name: title });
  const panel = heading.closest("section");
  if (!panel) throw new Error("The key panel is no section");
  return within(panel);
};

const MODEL = "claude-configured-model";
const TEXTS: Record<
  "de" | "en",
  { readonly action: string; readonly key: string } & Record<
    AiConnectionOutcome,
    readonly [chip: string, sentence: string]
  >
> = {
  de: {
    action: "Verbindung prüfen",
    key: "API-Schlüssel",
    ok: [
      "Verbindung in Ordnung",
      `Der Anbieter hat den Schlüssel und das Modell „${MODEL}“ angenommen.`,
    ],
    no_key: [
      "Kein Schlüssel",
      "Auf dem Server ist kein Schlüssel hinterlegt. Richten Sie ihn nach der Anleitung ein und starten Sie den Server neu.",
    ],
    key_refused: [
      "Schlüssel abgelehnt",
      "Der Anbieter hat den Schlüssel abgelehnt. Prüfen Sie im Konto beim Anbieter, ob der Schlüssel gültig und aktiv ist und das Konto Guthaben hat. Hinterlegen Sie dann den richtigen Schlüssel auf dem Server und starten Sie ihn neu.",
    ],
    model_unavailable: [
      "Modell nicht verfügbar",
      `Der Anbieter kennt das Modell „${MODEL}“ nicht, oder der Schlüssel hat keinen Zugang dazu. Prüfen Sie die Schreibweise und den Zugang Ihres Kontos.`,
    ],
    request_rejected: [
      "Anfrage nicht angenommen",
      `Das Modell „${MODEL}“ nimmt die Anfrage nicht an, zum Beispiel weil es die eingestellte Denktiefe (effort) nicht unterstützt. Verwenden Sie ein Modell, das die Anleitung nennt, oder passen Sie die Einstellung an.`,
    ],
    rate_limited: [
      "Anfragelimit erreicht",
      "Der Anbieter meldet das Anfragelimit Ihres Kontos. Warten Sie kurz und prüfen Sie erneut. Bleibt es dabei, prüfen Sie die Limits im Konto beim Anbieter.",
    ],
    provider_unavailable: [
      "Anbieter nicht verfügbar",
      "Der Anbieter ist überlastet oder gerade nicht verfügbar. Prüfen Sie später erneut; die Statusseite des Anbieters zeigt Störungen.",
    ],
    timeout: [
      "Keine Antwort",
      "Der Anbieter hat nicht rechtzeitig geantwortet. Prüfen Sie erneut. Bleibt es dabei, prüfen Sie die ausgehende Verbindung des Servers.",
    ],
    network: [
      "Keine Verbindung",
      "Der Server erreicht den Anbieter nicht. Prüfen Sie, ob der Server ausgehend api.anthropic.com über HTTPS erreichen darf (Firewall, DNS).",
    ],
    throttled: [
      "Gerade erst geprüft",
      "Die Verbindung wurde gerade erst geprüft. Die nächste Prüfung ist in 7 Sekunden möglich.",
    ],
  },
  en: {
    action: "Check connection",
    key: "API key",
    ok: ["Connection works", `The provider accepted the key and the model “${MODEL}”.`],
    no_key: [
      "No key",
      "No key is configured on the server. Set it up as the guide describes and restart the server.",
    ],
    key_refused: [
      "Key refused",
      "The provider refused the key. Check in your provider account that the key is valid and active and that the account has credit. Then configure the right key on the server and restart it.",
    ],
    model_unavailable: [
      "Model not available",
      `The provider does not know the model “${MODEL}”, or the key has no access to it. Check the spelling and your account's access.`,
    ],
    request_rejected: [
      "Request not accepted",
      `The model “${MODEL}” does not accept the request, for example because it does not support the configured effort. Use a model the guide names, or change the setting.`,
    ],
    rate_limited: [
      "Rate limit reached",
      "The provider reports your account's rate limit. Wait a moment and check again. If it stays, review the limits in your provider account.",
    ],
    provider_unavailable: [
      "Provider unavailable",
      "The provider is overloaded or unavailable right now. Check again later; the provider's status page shows incidents.",
    ],
    timeout: [
      "No answer",
      "The provider did not answer in time. Check again. If it stays, check the server's outbound connection.",
    ],
    network: [
      "No connection",
      "The server cannot reach the provider. Check that the server may reach api.anthropic.com over HTTPS (firewall, DNS).",
    ],
    throttled: [
      "Checked just now",
      "The connection was checked just now. The next check is possible in 7 seconds.",
    ],
  },
};

test.each(["de", "en"] as const)(
  "%s: every answer of the check shows its chip and what to do",
  async (locale) => {
    const api = server(AI_CONNECTION_OUTCOMES);
    const { user } = await renderApp({ url: URL, locale, session: api.auth, routes: api.routes });
    const text = TEXTS[locale];
    const button = await screen.findByRole("button", { name: text.action });
    const panel = keyPanel(text.key);
    // Nothing is shown, and nothing asked, before the first press.
    expect(panel.getByRole("status").textContent).toBe("");
    expect(api.checks).toEqual([]);
    for (const outcome of AI_CONNECTION_OUTCOMES) {
      await user.click(button);
      const [chip, sentence] = text[outcome];
      await waitFor(() => expect(panel.getByRole("status").textContent).toBe(chip + sentence));
      // A neutral chip, as every chip of the page.
      expect(panel.getByText(chip).getAttribute("data-tone")).toBe("neutral");
    }
    expect(api.checks).toHaveLength(AI_CONNECTION_OUTCOMES.length);
    // The saved effort and the form's model; never a key.
    expect(api.checks[0]).toEqual({ model: MODEL, effort: "high" });
  },
);

test("the check uses the model in the form before it is saved; an invalid model is refused in the form", async () => {
  const api = server(["model_unavailable"]);
  const { user } = await renderApp({ url: URL, session: api.auth, routes: api.routes });
  const model = await screen.findByRole("textbox", { name: "Modell" });
  const button = screen.getByRole("button", { name: "Verbindung prüfen" });
  await user.clear(model);
  await user.type(model, "https://not-a-model");
  await user.click(button);
  expect(api.checks).toEqual([]);
  expect(document.activeElement).toBe(model);
  expect(
    document.getElementById(model.getAttribute("aria-describedby") ?? "")?.textContent,
  ).toContain("Modellnamen");
  await user.clear(model);
  await user.type(model, "claude-new-model");
  await user.click(button);
  await screen.findByText("Modell nicht verfügbar");
  expect(api.checks).toEqual([{ model: "claude-new-model", effort: "high" }]);
  expect(keyPanel("API-Schlüssel").getByRole("status").textContent).toContain("„claude-new-model“");
  // Nothing was saved: only the check's request left the page.
  expect(api.requests.map((request) => request.method)).toEqual(["POST"]);
  expect(JSON.stringify(api.requests)).not.toMatch(/key|secret/i);
});

test("a running check shows that it runs and cannot be started twice", async () => {
  const api = server(["ok"]);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const { user } = await renderApp({
    url: URL,
    session: api.auth,
    routes: async (request) => {
      if (request.url === CHECK) {
        calls++;
        await held;
      }
      return api.routes(request);
    },
  });
  await user.click(await screen.findByRole("button", { name: "Verbindung prüfen" }));
  const pending = await screen.findByRole("button", { name: "Wird geprüft …" });
  expect((pending as HTMLButtonElement).disabled).toBe(true);
  await user.click(pending);
  expect(calls).toBe(1);
  release();
  await screen.findByText("Verbindung in Ordnung");
  expect(screen.getByRole("button", { name: "Verbindung prüfen" })).not.toBeNull();
});

test("a check that could not run says so; a lost permission shows the admin-only state", async () => {
  const api = server([]);
  let status = 500;
  const { user } = await renderApp({
    url: URL,
    session: api.auth,
    routes: (request) =>
      request.url === CHECK
        ? apiErrorResponse(status, status === 500 ? "internal_error" : "forbidden")
        : api.routes(request),
  });
  const button = await screen.findByRole("button", { name: "Verbindung prüfen" });
  await user.click(button);
  await screen.findByText("Prüfung nicht möglich");
  expect(keyPanel("API-Schlüssel").getByRole("status").textContent).toBe(
    "Prüfung nicht möglichDie Prüfung konnte nicht ausgeführt werden. Versuchen Sie es erneut.",
  );
  status = 403;
  await user.click(button);
  await screen.findByText(/Nur für Administratoren/);
  expect(screen.queryByRole("button", { name: "Verbindung prüfen" })).toBeNull();
});

test.each([
  ["de", "Letzter Fehler eines Interviews beim Anbieter:", "Anfragelimit erreicht", "Nutzung"],
  ["en", "Last provider failure of an interview:", "Rate limit reached", "Usage"],
] as const)(
  "%s: the usage panel names the last provider failure's class and time",
  async (locale, label, chip, usage) => {
    const api = server([], settings({ lastFailure: { reason: "rate_limited", at: AT } }));
    await renderApp({ url: URL, locale, session: api.auth, routes: api.routes });
    await screen.findByRole("button", { name: TEXTS[locale].action });
    const panel = keyPanel(usage);
    expect(panel.getByText(label)).not.toBeNull();
    expect(panel.getByText(chip).getAttribute("data-tone")).toBe("neutral");
    const time = panel.getByText(/14.11.2026|14 Nov 2026/);
    expect(time.tagName).toBe("TIME");
    expect(time.getAttribute("dateTime")).toBe(AT);
  },
);

test("without a failure the usage panel says nothing about one, also for an older server's answer", async () => {
  for (const lastFailure of [null, undefined]) {
    const initial = settings();
    if (lastFailure === undefined) delete initial.lastFailure;
    const api = server([], initial);
    const view = await renderApp({ url: URL, session: api.auth, routes: api.routes });
    await screen.findByRole("button", { name: "Verbindung prüfen" });
    expect(screen.queryByText("Letzter Fehler eines Interviews beim Anbieter:")).toBeNull();
    expect(keyPanel("Nutzung").queryByRole("time")).toBeNull();
    view.unmount();
  }
});
