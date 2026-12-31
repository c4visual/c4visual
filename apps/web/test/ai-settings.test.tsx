import type { AiSettingsResponse, UpdateAiSettingsRequest } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { aiSettingsQuery } from "../src/features/admin/ai-settings-query";
import { sessionQuery } from "../src/lib/api";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { holdRequest } from "./hold-request";
import { queriesSettled } from "./settle";

const URL = "/admin/ai-settings";
const API = "/api/v1/admin/ai";
function settings(options: { enabled?: boolean; key?: boolean } = {}): AiSettingsResponse {
  const enabled = options.enabled ?? false;
  const keyConfigured = options.key ?? false;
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
      enabled,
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
    keyConfigured,
    aiAvailable: enabled && keyConfigured,
    availability: !enabled ? "disabled" : keyConfigured ? "available" : "missing_key",
    usage: { month: "2026-11", consumedTokens: 12400, reservedTokens: 8000 },
    dataNotice: {
      version: "8",
      provider: "Anthropic",
      fields: ["answers", "department-excerpt", "catalog-summary", "pasted-notes"],
      retention,
    },
  };
}
function server(initial = settings(), options: { failSave?: boolean } = {}) {
  let current = initial;
  const requests: ApiRequest[] = [];
  const auth = session({ role: "admin", aiAvailable: initial.aiAvailable });
  const routes = (request: ApiRequest) => {
    // The project briefing's section (interview-briefing.test.tsx) loads beside the settings.
    if (request.url === `${API}/briefing`) return json(200, { current: null, versions: [] });
    if (request.url !== API) return undefined;
    requests.push(request);
    if (request.method === "GET") return json(200, current);
    if (request.method === "PUT") {
      if (options.failSave) return apiErrorResponse(500, "internal_error");
      const body = request.body as UpdateAiSettingsRequest;
      current = {
        ...current,
        settings: body,
        aiAvailable: body.enabled && current.keyConfigured,
        availability: !body.enabled
          ? "disabled"
          : current.keyConfigured
            ? "available"
            : "missing_key",
        dataNotice: { ...current.dataNotice, retention: body.retention },
      };
      auth.aiAvailable = current.aiAvailable;
      return json(200, current);
    }
    return undefined;
  };
  return {
    auth,
    routes,
    requests,
    /** What another admin saved meanwhile. */
    replace: (next: AiSettingsResponse) => {
      current = next;
    },
  };
}

test("AI-off/key-missing administration stays reachable and renders actual nonsecret settings/notices", async () => {
  const api = server();
  const { queryClient } = await renderApp({ url: URL, session: api.auth, routes: api.routes });
  expect(await screen.findByRole("heading", { level: 1, name: "KI-Assistent" })).not.toBeNull();
  await queriesSettled(queryClient);
  expect(screen.getByRole("link", { name: "KI-Assistent" }).getAttribute("aria-current")).toBe(
    "page",
  );
  expect((screen.getByRole("textbox", { name: "Modell" }) as HTMLInputElement).value).toBe(
    "claude-configured-model",
  );
  expect(
    (screen.getByRole("checkbox", { name: "KI-Assistent aktivieren" }) as HTMLInputElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("spinbutton", { name: "Grenze je Interview · Tokens" }) as HTMLInputElement)
      .value,
  ).toBe("43210");
  expect(
    (screen.getByRole("spinbutton", { name: "Unbegonnene Einladung · Tage" }) as HTMLInputElement)
      .value,
  ).toBe("19");
  const readonly = screen.getByRole("spinbutton", {
    name: "Begonnene Interviews: Ablauf nach Inaktivität · Tage",
  }) as HTMLInputElement;
  expect(readonly.value).toBe("8");
  expect(readonly.readOnly).toBe(true);
  // The German guide, since there is one.
  expect(screen.getByRole("link", { name: "Anleitung" }).getAttribute("href")).toBe(
    "/help/de/operate/ai-assistant#einrichten",
  );
  const guides = [
    screen.getByRole("link", { name: "Anleitung" }),
    screen.getByRole("link", { name: "Konfiguration und Umgang mit Interviewdaten" }),
  ];
  for (const help of guides) {
    expect(help.getAttribute("href")).toMatch(/^\/help\/de\/operate\//);
    expect(help.getAttribute("target")).toBe("_blank");
    expect(help.getAttribute("rel")).toContain("noopener");
    expect(help.getAttribute("rel")).toContain("noreferrer");
  }
  expect(
    screen
      .getByRole("link", { name: "Konfiguration und Umgang mit Interviewdaten" })
      .getAttribute("href"),
  ).toBe("/help/de/operate/ai-assistant#was-an-anthropic-gesendet-wird");
  expect(screen.queryByLabelText(/^API-Schlüssel$/)).toBeNull();
  expect(
    screen.getByText("Bei einem Interview werden die folgenden Daten an Anthropic übermittelt:"),
  ).not.toBeNull();
});

test("saving preserves loaded effort/output and all untouched retention values, then reloads availability", async () => {
  const initial = settings({ key: true });
  const api = server(initial);
  const { user, queryClient } = await renderApp({
    url: URL,
    session: api.auth,
    routes: api.routes,
  });
  await screen.findByRole("textbox", { name: "Modell" });
  const model = screen.getByRole("textbox", { name: "Modell" });
  await user.clear(model);
  await user.type(model, "claude-updated-model");
  await user.click(screen.getByRole("checkbox", { name: "KI-Assistent aktivieren" }));
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  await screen.findByText("Einstellungen gespeichert.");
  await queriesSettled(queryClient);
  expect(api.requests.filter(({ method }) => method === "PUT")).toHaveLength(1);
  expect(api.requests.find(({ method }) => method === "PUT")?.body).toEqual({
    ...initial.settings,
    enabled: true,
    model: "claude-updated-model",
  });
  expect(queryClient.getQueryData(sessionQuery.queryKey)).toMatchObject({ aiAvailable: true });
});

test("deactivation asks for confirmation and keeps the standard keyboard/dialog behavior", async () => {
  const api = server(settings({ enabled: true, key: true }));
  const { user, queryClient } = await renderApp({
    url: URL,
    session: api.auth,
    routes: api.routes,
  });
  await screen.findByRole("checkbox", { name: "KI-Assistent aktivieren" });
  await user.click(screen.getByRole("checkbox", { name: "KI-Assistent aktivieren" }));
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  const dialog = await screen.findByRole("dialog", { name: "KI-Assistent deaktivieren?" });
  expect(api.requests.filter(({ method }) => method === "PUT")).toHaveLength(0);
  await user.click(within(dialog).getByRole("button", { name: "Deaktivieren" }));
  await screen.findByText("Einstellungen gespeichert.");
  await queriesSettled(queryClient);
  expect(queryClient.getQueryData(sessionQuery.queryKey)).toMatchObject({ aiAvailable: false });
});

test("confirming a deactivation sends the draft as it is then, with a reload's newer values", async () => {
  const initial = settings({ enabled: true, key: true });
  const api = server(initial);
  const { user, queryClient } = await renderApp({
    url: URL,
    session: api.auth,
    routes: api.routes,
  });
  await user.click(await screen.findByRole("checkbox", { name: "KI-Assistent aktivieren" }));
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  const dialog = await screen.findByRole("dialog", { name: "KI-Assistent deaktivieren?" });
  // Another admin saves while the dialog is open, and the page reloads it.
  api.replace({
    ...initial,
    settings: { ...initial.settings, model: "claude-other-model", interviewTokenLimit: 50000 },
  });
  await queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
  await waitFor(() =>
    expect(
      (screen.getByRole("textbox", { name: "Modell", hidden: true }) as HTMLInputElement).value,
    ).toBe("claude-other-model"),
  );
  await user.click(within(dialog).getByRole("button", { name: "Deaktivieren" }));
  await screen.findByText("Einstellungen gespeichert.");
  const put = api.requests.find((request) => request.method === "PUT")?.body as
    | UpdateAiSettingsRequest
    | undefined;
  expect(put).toMatchObject({
    enabled: false,
    model: "claude-other-model",
    interviewTokenLimit: 50000,
  });
});

test.each([
  [
    "de",
    "KI-Assistent aktivieren",
    "Einstellungen speichern",
    "Deaktivieren",
    "Eingeschaltet",
    "Ausgeschaltet",
    "Gespeichert: Der KI-Assistent ist aus.",
  ],
  [
    "en",
    "Enable AI assistant",
    "Save settings",
    "Disable",
    "On",
    "Off",
    "Saved: the AI assistant is off.",
  ],
] as const)(
  "the settings show the saved on/off state, also right after confirming a deactivation (%s, 2026-11-17)",
  async (locale, enable, save, disable, on, off, hint) => {
    const api = server(settings({ enabled: true, key: true }));
    const { user } = await renderApp({ url: URL, locale, session: api.auth, routes: api.routes });
    const panel = (await screen.findByRole("checkbox", { name: enable })).closest("section");
    if (!(panel instanceof HTMLElement)) throw new Error("settings panel");
    expect(within(panel).getByText(on)).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: enable }));
    // Unsaved: the box is clear, the saved state still reads "on".
    expect(within(panel).getByText(on)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: save }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: disable }));
    expect(await within(panel).findByText(off)).toBeTruthy();
    expect(within(panel).getByText((text) => text.startsWith(hint))).toBeTruthy();
    expect(within(panel).queryByText(on)).toBeNull();
  },
);

test("the saved notice follows the PUT answer, not the session reload behind it", async () => {
  const api = server(settings({ enabled: true, key: true }));
  const { user, queryClient, fetchMock } = await renderApp({
    url: URL,
    session: api.auth,
    routes: api.routes,
  });
  await screen.findByRole("checkbox", { name: "KI-Assistent aktivieren" });
  await queriesSettled(queryClient);
  // From now on the session reload hangs until released, as on a busy server.
  const identity = holdRequest(fetchMock, "/api/v1/identity");
  await user.click(screen.getByRole("checkbox", { name: "KI-Assistent aktivieren" }));
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  const dialog = await screen.findByRole("dialog", { name: "KI-Assistent deaktivieren?" });
  await user.click(within(dialog).getByRole("button", { name: "Deaktivieren" }));
  await screen.findByText("Einstellungen gespeichert.");
  expect(queryClient.isFetching({ queryKey: sessionQuery.queryKey })).toBe(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  const save = screen.getByRole("button", { name: "Einstellungen speichern" });
  expect((save as HTMLButtonElement).disabled).toBe(false);
  expect(queryClient.getQueryData(sessionQuery.queryKey)).toMatchObject({ aiAvailable: false });
  identity.release();
  await queriesSettled(queryClient);
  expect(queryClient.getQueryData(sessionQuery.queryKey)).toMatchObject({ aiAvailable: false });
});

test("failed save keeps the entered values visible and sends no secret fields", async () => {
  const api = server(settings({ key: true }), { failSave: true });
  // An empty `main`: the briefing's org list shows no error of its own beside the form's.
  const { user } = await renderApp({
    url: URL,
    session: api.auth,
    routes: api.routes,
    workspace: "ref_not_found",
  });
  const model = await screen.findByRole("textbox", { name: "Modell" });
  await user.clear(model);
  await user.type(model, "claude-not-saved");
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Die Einstellungen konnten nicht gespeichert werden.",
  );
  expect((model as HTMLInputElement).value).toBe("claude-not-saved");
  expect(api.requests.find(({ method }) => method === "PUT")?.body).not.toHaveProperty(
    "keyConfigured",
  );
});

test("non-admins see the existing admin-only state without reading settings", async () => {
  const api = server();
  await renderApp({ url: URL, session: session({ role: "expert" }), routes: api.routes });
  expect(await screen.findByText(/Nur für Administratoren/)).not.toBeNull();
  expect(api.requests).toEqual([]);
});

test("English settings show the actual usage and disclosure without German fallback", async () => {
  const initial = settings({ key: true });
  initial.dataNotice.fields = ["answers", "catalog-summary"];
  const api = server(initial);
  await renderApp({ url: URL, locale: "en", session: api.auth, routes: api.routes });
  await screen.findByRole("textbox", { name: "Model" });
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AI assistant");
  expect(screen.getByText("12,400")).not.toBeNull();
  expect(screen.getByText("8,000")).not.toBeNull();
  expect(screen.getByText("Your conversation answers")).not.toBeNull();
  expect(screen.queryByText("Notes you paste")).toBeNull();
  expect(screen.getByText(/do not guarantee provider billing/)).not.toBeNull();
  expect(screen.getByRole("link", { name: "Guide" }).getAttribute("href")).toBe(
    "/help/operate/ai-assistant#set-it-up",
  );
  expect(
    screen
      .getByRole("link", { name: "Configuration and handling of interview data" })
      .getAttribute("href"),
  ).toBe("/help/operate/ai-assistant#what-is-sent-to-anthropic");
});

test("invalid fields block PUT, link messages and focus the first refused control", async () => {
  const api = server(settings({ key: true }));
  const { user } = await renderApp({ url: URL, session: api.auth, routes: api.routes });
  const model = await screen.findByRole("textbox", { name: "Modell" });
  await user.clear(model);
  await user.type(model, "https://not-a-model");
  const limit = screen.getByRole("spinbutton", { name: "Grenze je Interview · Tokens" });
  await user.clear(limit);
  await user.type(limit, "100");
  const days = screen.getByRole("spinbutton", { name: "Unbegonnene Einladung · Tage" });
  await user.clear(days);
  await user.type(days, "3651");
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  expect(api.requests.filter(({ method }) => method === "PUT")).toHaveLength(0);
  expect(document.activeElement).toBe(model);
  expect(
    document.getElementById(limit.getAttribute("aria-describedby") ?? "")?.textContent,
  ).toContain("2048 Tokens");
  expect(days.getAttribute("aria-invalid")).toBe("true");
  expect(
    document.getElementById(model.getAttribute("aria-describedby") ?? "")?.textContent,
  ).toContain("Modellnamen");
});

test("Escape cancels disable and returns focus without writing; Tab stays in the dialog", async () => {
  const api = server(settings({ enabled: true, key: true }));
  const { user } = await renderApp({ url: URL, session: api.auth, routes: api.routes });
  await user.click(await screen.findByRole("checkbox", { name: "KI-Assistent aktivieren" }));
  const save = screen.getByRole("button", { name: "Einstellungen speichern" });
  await user.click(save);
  const dialog = await screen.findByRole("dialog");
  const back = within(dialog).getByRole("button", { name: "Zurück" });
  const confirm = within(dialog).getByRole("button", { name: "Deaktivieren" });
  expect(document.activeElement).toBe(back);
  await user.tab();
  expect(document.activeElement).toBe(confirm);
  await user.tab();
  expect(document.activeElement).toBe(back);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(save);
  expect(api.requests.filter(({ method }) => method === "PUT")).toHaveLength(0);
});

test("a missing key still allows saving model/limits and switching an enabled policy off", async () => {
  const api = server(settings({ enabled: true }));
  const { user, queryClient } = await renderApp({
    url: URL,
    session: api.auth,
    routes: api.routes,
  });
  const enabled = await screen.findByRole("checkbox", { name: "KI-Assistent aktivieren" });
  expect((enabled as HTMLInputElement).disabled).toBe(false);
  await user.click(enabled);
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  await user.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Deaktivieren" }),
  );
  await screen.findByText("Einstellungen gespeichert.");
  await queriesSettled(queryClient);
  expect(queryClient.getQueryData(sessionQuery.queryKey)).toMatchObject({ aiAvailable: false });
  expect(
    (screen.getByRole("checkbox", { name: "KI-Assistent aktivieren" }) as HTMLInputElement)
      .disabled,
  ).toBe(true);
});

test("GET forbidden replaces settings with the admin-only state", async () => {
  let calls = 0;
  await renderApp({
    url: URL,
    session: session({ role: "admin" }),
    routes: (request) => {
      if (request.url !== API) return undefined;
      calls++;
      return apiErrorResponse(403, "forbidden");
    },
  });
  await screen.findByText(/Nur für Administratoren/);
  expect(screen.queryByRole("textbox", { name: "Modell" })).toBeNull();
  expect(calls).toBe(1);
});

test("loading, retry and pending saves remain visible and do not duplicate writes", async () => {
  const api = server(settings({ key: true }));
  let releaseLoad!: () => void;
  const loading = new Promise<void>((resolve) => {
    releaseLoad = resolve;
  });
  let releaseSave!: () => void;
  const saving = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  let getCalls = 0;
  let putCalls = 0;
  const { user } = await renderApp({
    url: URL,
    session: api.auth,
    workspace: "ref_not_found",
    routes: async (request) => {
      if (request.url !== API) return api.routes(request);
      if (request.method === "GET") {
        getCalls++;
        if (getCalls === 1) {
          await loading;
          return apiErrorResponse(500, "internal_error");
        }
      }
      if (request.method === "PUT") {
        putCalls++;
        await saving;
      }
      return api.routes(request);
    },
  });
  await screen.findByText("Einstellungen werden geladen …");
  releaseLoad();
  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
  await screen.findByRole("textbox", { name: "Modell" });
  const save = screen.getByRole("button", { name: "Einstellungen speichern" });
  await user.click(save);
  const pending = await screen.findByRole("button", { name: "Wird gespeichert …" });
  expect((pending as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("textbox", { name: "Modell" }) as HTMLInputElement).disabled).toBe(true);
  await user.click(pending);
  expect(putCalls).toBe(1);
  releaseSave();
  await screen.findByText("Einstellungen gespeichert.");
});

test("PUT permission loss clears the editable page and never reports success", async () => {
  const api = server(settings({ key: true }));
  const { user } = await renderApp({
    url: URL,
    session: api.auth,
    routes: (request) =>
      request.url === API && request.method === "PUT"
        ? apiErrorResponse(403, "forbidden")
        : api.routes(request),
  });
  await screen.findByRole("textbox", { name: "Modell" });
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  await screen.findByText(/Nur für Administratoren/);
  expect(screen.queryByRole("textbox", { name: "Modell" })).toBeNull();
  expect(screen.queryByText("Einstellungen gespeichert.")).toBeNull();
});

test("missing-key disable cancellation can restore the loaded enabled policy without writing", async () => {
  const api = server(settings({ enabled: true }));
  const { user } = await renderApp({ url: URL, session: api.auth, routes: api.routes });
  const enabled = await screen.findByRole("checkbox", { name: "KI-Assistent aktivieren" });
  await user.click(enabled);
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  await user.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Zurück" }),
  );
  expect((enabled as HTMLInputElement).disabled).toBe(false);
  await user.click(enabled);
  expect((enabled as HTMLInputElement).checked).toBe(true);
  expect(api.requests.filter(({ method }) => method === "PUT")).toHaveLength(0);
});

test("open interviews near their limit are listed with who and how much, a refused one as reached", async () => {
  const api = server({
    ...settings({ enabled: true, key: true }),
    interviewsNearLimit: [
      {
        interviewId: "00000000-0000-4000-8000-000000000031",
        department: "org:einkauf",
        participant: "Alex Beispiel",
        status: "active",
        usedTokens: 43000,
        blocked: true,
      },
      {
        interviewId: "00000000-0000-4000-8000-000000000032",
        department: "org:vertrieb",
        participant: null,
        status: "paused",
        usedTokens: 36000,
        blocked: false,
      },
      {
        interviewId: "00000000-0000-4000-8000-000000000033",
        department: "org:alt",
        participant: "Kim Beispiel",
        status: "active",
        usedTokens: 35000,
        blocked: false,
      },
    ],
  });
  const app = await renderApp({
    url: URL,
    session: api.auth,
    routes: api.routes,
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
  });
  await queriesSettled(app.queryClient);
  const panel = (await screen.findByRole("heading", { name: "Interviews nahe am Limit" })).closest(
    "section",
  );
  if (!panel) throw new Error("No near-limit panel");
  const rows = within(panel).getAllByRole("row").slice(1);
  expect(
    rows.map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent)),
  ).toEqual([
    // By the name on main; a department main no longer declares by its id.
    ["Einkauf", "Alex Beispiel", expect.any(String), "Limit erreicht"],
    ["Vertrieb", "Unbekannte Person", expect.any(String), "83 %"],
    ["alt", "Kim Beispiel", expect.any(String), "80 %"],
  ]);
  expect(
    screen.getByText(
      /ein Interview mit 40 Antworten einer mittelgroßen Abteilung braucht etwa 8 Millionen Tokens/,
    ),
  ).toBeTruthy();
});

test("a failed background reload keeps the form and the draft and offers another try", async () => {
  const api = server(settings({ key: true }));
  let failReads = false;
  const { user, queryClient } = await renderApp({
    url: URL,
    session: api.auth,
    routes: (request) =>
      failReads && request.url === API && request.method === "GET"
        ? apiErrorResponse(500, "internal_error")
        : api.routes(request),
  });
  const model = (await screen.findByRole("textbox", { name: "Modell" })) as HTMLInputElement;
  await user.clear(model);
  await user.type(model, "claude-draft-model");
  failReads = true;
  await queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
  await screen.findByText(
    "Die Einstellungen konnten nicht neu geladen werden. Ihre Eingaben bleiben erhalten.",
  );
  expect((screen.getByRole("textbox", { name: "Modell" }) as HTMLInputElement).value).toBe(
    "claude-draft-model",
  );
  failReads = false;
  await user.click(screen.getAllByRole("button", { name: "Erneut versuchen" })[0] as HTMLElement);
  await waitFor(() => expect(screen.queryByText(/konnten nicht neu geladen werden/)).toBeNull());
  expect((screen.getByRole("textbox", { name: "Modell" }) as HTMLInputElement).value).toBe(
    "claude-draft-model",
  );
});

test("a reload after a failed one brings another admin's values into untouched fields only", async () => {
  const initial = settings({ key: true });
  const api = server(initial);
  let failReads = false;
  const { user, queryClient } = await renderApp({
    url: URL,
    session: api.auth,
    routes: (request) =>
      failReads && request.url === API && request.method === "GET"
        ? apiErrorResponse(500, "internal_error")
        : api.routes(request),
  });
  const monthly = (await screen.findByRole("spinbutton", {
    name: "Monatsgrenze · Tokens",
  })) as HTMLInputElement;
  await user.clear(monthly);
  await user.type(monthly, "900000");
  failReads = true;
  await queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
  await screen.findByText(/konnten nicht neu geladen werden/);
  // Another admin saves meanwhile; the retry reads it.
  api.replace({
    ...initial,
    settings: { ...initial.settings, model: "claude-other-model", interviewTokenLimit: 50000 },
  });
  failReads = false;
  await user.click(screen.getAllByRole("button", { name: "Erneut versuchen" })[0] as HTMLElement);
  await waitFor(() =>
    expect((screen.getByRole("textbox", { name: "Modell" }) as HTMLInputElement).value).toBe(
      "claude-other-model",
    ),
  );
  expect(
    (screen.getByRole("spinbutton", { name: "Grenze je Interview · Tokens" }) as HTMLInputElement)
      .value,
  ).toBe("50000");
  // The admin's own edit stays, and saving writes the other admin's values, not the old ones.
  expect(monthly.value).toBe("900000");
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  await screen.findByText("Einstellungen gespeichert.");
  const put = api.requests.find((request) => request.method === "PUT")?.body as
    | UpdateAiSettingsRequest
    | undefined;
  expect(put?.model).toBe("claude-other-model");
  expect(put?.interviewTokenLimit).toBe(50000);
  expect(put?.monthlyTokenLimit).toBe(900000);
});

test("without interviews near their limit no such panel shows", async () => {
  const api = server();
  await renderApp({ url: URL, session: api.auth, routes: api.routes });
  await screen.findByRole("heading", { level: 1, name: "KI-Assistent" });
  expect(screen.queryByRole("heading", { name: "Interviews nahe am Limit" })).toBeNull();
});

test("the value stream reviews' limits are edited and saved, and their month's use shows (ADR-0045)", async () => {
  const initial = settings({ enabled: true, key: true });
  const api = server({
    ...initial,
    usage: { ...initial.usage, reportConsumedTokens: 52000, reportReservedTokens: 3000 },
  });
  const { user } = await renderApp({ url: URL, session: api.auth, routes: api.routes });
  const perReport = (await screen.findByRole("spinbutton", {
    name: "Grenze je Wertstrom-Bewertung · Tokens",
  })) as HTMLInputElement;
  expect(perReport.value).toBe("200000");
  const monthly = screen.getByRole("spinbutton", {
    name: "Monatsgrenze Wertstrom-Bewertungen · Tokens",
  }) as HTMLInputElement;
  expect(monthly.value).toBe("500000");
  const usage = document.querySelector("[data-report-usage]") as HTMLElement;
  expect(usage.textContent).toContain("Wertstrom-Bewertungen in diesem Monat · Tokens");
  expect(usage.textContent).toContain("55.000");
  await user.clear(perReport);
  await user.type(perReport, "300000");
  await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
  await screen.findByText("Einstellungen gespeichert.");
  const put = api.requests.find((request) => request.method === "PUT")?.body as
    | UpdateAiSettingsRequest
    | undefined;
  expect(put?.reportTokenLimit).toBe(300000);
  expect(put?.reportMonthlyTokenLimit).toBe(500000);
});

describe("a newer recommended model (#549)", () => {
  const RECOMMENDED = { model: "claude-new-model", providerRetentionDays: 30 };
  async function open(outcome: string, options: { key?: boolean; loses?: "check" | "save" } = {}) {
    const initial = settings({ enabled: true, key: options.key ?? true });
    const api = server({ ...initial, recommendedModel: RECOMMENDED });
    const checks: unknown[] = [];
    const rendered = await renderApp({
      url: URL,
      session: api.auth,
      routes: (request) => {
        if (request.url === `${API}/check`) {
          checks.push(request.body);
          if (options.loses === "check") return new Response("<h1>504</h1>", { status: 504 });
          const ok = outcome === "ok";
          return json(200, {
            outcome,
            model: ok ? RECOMMENDED.model : null,
            checkedAt: "2026-12-25T10:00:00Z",
          });
        }
        // The server recommends nothing any more once the model is the recommended one.
        if (request.method === "PUT") api.replace({ ...initial });
        const answer = api.routes(request);
        return options.loses === "save" && request.method === "PUT"
          ? new Response("<h1>504</h1>", { status: 504 })
          : answer;
      },
    });
    await screen.findByRole("heading", { name: "Neueres Modell empfohlen" });
    const puts = () => api.requests.filter((request) => request.method === "PUT");
    return { ...rendered, checks, puts };
  }
  const button = () =>
    screen.getByRole("button", { name: "Prüfen und auf claude-new-model umstellen" });

  test("says what changes; the button checks, then saves only the model, and unsaved input stays", async () => {
    const { user, checks, puts } = await open("ok");
    expect(screen.getByText(/Anthropic bewahrt Anfragen an dieses Modell 30 Tage/)).not.toBeNull();
    const limit = screen.getByRole("spinbutton", { name: "Monatsgrenze · Tokens" });
    await user.clear(limit);
    await user.type(limit, "999999");
    expect(puts()).toEqual([]);
    await user.click(button());
    const done = await screen.findByText("Auf claude-new-model umgestellt.");
    expect(document.activeElement).toBe(done);
    expect(checks).toEqual([{ model: "claude-new-model", effort: "high" }]);
    expect(puts().map((put) => put.body)).toEqual([
      { ...settings({ enabled: true, key: true }).settings, model: "claude-new-model" },
    ]);
    expect(screen.queryByRole("heading", { name: "Neueres Modell empfohlen" })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Modell" }) as HTMLInputElement).value).toBe(
      "claude-new-model",
    );
    expect((limit as HTMLInputElement).value).toBe("999999");
  });

  test("a model the provider refuses is not saved, and the page says why", async () => {
    const { user, puts } = await open("model_unavailable");
    await user.click(button());
    await screen.findByText(/Nicht umgestellt, claude-configured-model bleibt eingestellt\./);
    expect(puts()).toEqual([]);
    expect((button() as HTMLButtonElement).disabled).toBe(false);
  });

  test.each([
    ["the check", "check", "Die Einstellungen konnten nicht gespeichert werden."],
    ["the save", "save", "Ob das angekommen ist, ist nicht bekannt"],
  ] as const)("an answer to %s that got lost (#1020)", async (_, loses, text) => {
    const { user, checks, puts } = await open("ok", { loses });
    await user.click(button());
    expect((await screen.findByText(new RegExp(`^${text}`))).getAttribute("role")).toBe("alert");
    expect(puts()).toHaveLength(loses === "check" ? 0 : 1);
    // The provider accepted the model already: the server would refuse to ask it again so soon, and the page would say that nothing was changed.
    await user.click(button());
    await waitFor(() => expect(puts()).toHaveLength(loses === "check" ? 0 : 2));
    expect(checks).toHaveLength(loses === "check" ? 2 : 1);
    if (loses === "check") return;
    // Later it is asked again: the key may be another one by then (#1041).
    const now = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => now + 11_000);
    onTestFinished(() => void vi.restoreAllMocks());
    await user.click(button());
    await waitFor(() => expect(puts()).toHaveLength(3));
    expect(checks).toHaveLength(2);
  });

  test("without a key there is nothing to check: the model is saved for later", async () => {
    const { user, checks, puts } = await open("no_key", { key: false });
    await user.click(button());
    await screen.findByText("Auf claude-new-model umgestellt.");
    expect(checks).toEqual([]);
    expect(puts()).toHaveLength(1);
  });

  test("without a recommendation there is no notice", async () => {
    const api = server(settings({ enabled: true, key: true }));
    await renderApp({ url: URL, session: api.auth, routes: api.routes });
    await screen.findByRole("textbox", { name: "Modell" });
    expect(screen.queryByRole("heading", { name: "Neueres Modell empfohlen" })).toBeNull();
  });
});
