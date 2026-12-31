import {
  type AiSettings,
  type AiSettingsResponse,
  mergeSeen,
  type UpdateAiSettingsRequest,
} from "@c4visual/api-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { flatSettings } from "../src/features/admin/ai-settings";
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
/** What the server stores of a request; `undefined`: somebody else has changed the same. */
function savedOf(
  now: AiSettings,
  { seen, ...said }: UpdateAiSettingsRequest,
): AiSettings | undefined {
  if (seen === undefined) return said;
  const { stored, clashes } = mergeSeen(flatSettings(now), flatSettings(seen), flatSettings(said));
  if (clashes.length > 0) return undefined;
  const days = Object.keys(now.retention);
  const pick = (isDay: boolean) =>
    Object.fromEntries(Object.entries(stored).filter(([name]) => days.includes(name) === isDay));
  return { ...pick(false), retention: pick(true) } as AiSettings;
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
      const body = savedOf(current.settings, request.body as UpdateAiSettingsRequest);
      if (body === undefined) return apiErrorResponse(409, "changed_meanwhile");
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
    seen: initial.settings,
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
  async function open(
    outcome: string,
    options: {
      key?: boolean;
      /** `save`: it does not come in; `answer`: it does. */
      loses?: "check" | "save" | "answer";
    } = {},
  ) {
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
        if (request.method !== "PUT" || !["save", "answer"].includes(options.loses ?? ""))
          return answer;
        if (options.loses === "save") api.replace({ ...initial, recommendedModel: RECOMMENDED });
        return new Response("<h1>504</h1>", { status: 504 });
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
      {
        ...{ ...settings({ enabled: true, key: true }).settings, model: "claude-new-model" },
        seen: settings({ enabled: true, key: true }).settings,
      },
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

  test("a save that came in although its answer got lost: the page asks again and says that it is switched (#1047)", async () => {
    const { user, puts } = await open("ok", { loses: "answer" });
    await user.click(button());
    await screen.findByText("Auf claude-new-model umgestellt.");
    expect(puts()).toHaveLength(1);
  });

  test("the model somebody has typed before does not clash with their own click", async () => {
    const api = server({
      ...{ ...settings({ enabled: true, key: false }), recommendedModel: RECOMMENDED },
    });
    const { user } = await renderApp({
      url: URL,
      session: api.auth,
      // The server recommends nothing any more once the model is the recommended one.
      routes: async (request) => {
        const answer = await api.routes(request)?.json();
        if (answer === undefined) return undefined;
        const isChosen = answer.settings?.model === RECOMMENDED.model;
        return json(200, isChosen ? { ...answer, recommendedModel: undefined } : answer);
      },
    });
    const model = await screen.findByRole("textbox", { name: "Modell" });
    await user.clear(model);
    await user.type(model, "claude-typed");
    await user.click(button());
    await screen.findByText("Auf claude-new-model umgestellt.");
    await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
    await screen.findByText("Einstellungen gespeichert.");
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
  });

  test("after a refused click the model is nobody's own: a third admin who chooses it later is not replaced without a word", async () => {
    const initial = settings({ enabled: true, key: false });
    const api = server({ ...initial, recommendedModel: RECOMMENDED });
    const { user, queryClient } = await renderApp({
      ...{ url: URL, session: api.auth, routes: api.routes },
    });
    const choose = (model: string) =>
      api.replace({ ...initial, settings: { ...initial.settings, model } });
    const field = await screen.findByRole("textbox", { name: "Modell" });
    await user.clear(field);
    await user.type(field, "claude-typed");
    choose("claude-theirs");
    await user.click(screen.getByRole("button", { name: /umstellen/ }));
    await screen.findByText(/^Nicht umgestellt: Jemand anderes/);
    choose(RECOMMENDED.model);
    await queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
    await screen.findByText(/inzwischen claude-new-model eingestellt/);
    await user.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
    await screen.findByText(/Inzwischen geändert: Modell/);
    const answer = await api.routes({ method: "GET", url: API } as ApiRequest);
    expect((await answer?.json())?.settings.model).toBe(RECOMMENDED.model);
  });

  test("a model another admin has chosen meanwhile stays, and the page says so", async () => {
    const initial = settings({ enabled: true, key: false });
    const api = server({ ...initial, recommendedModel: RECOMMENDED });
    const { user } = await renderApp({ url: URL, session: api.auth, routes: api.routes });
    const change = await screen.findByRole("button", { name: /umstellen/ });
    api.replace({ ...initial, settings: { ...initial.settings, model: "claude-theirs" } });
    await user.click(change);
    await screen.findByText(
      "Nicht umgestellt: Jemand anderes hat inzwischen claude-theirs eingestellt.",
    );
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Modell" }).value).toBe(
      "claude-theirs",
    );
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

describe("two admins at the settings: only what somebody changed is written (#1047)", () => {
  const SAVE = "Einstellungen speichern";
  const MONTH = "Monatsgrenze · Tokens";
  const DAYS = "Gespräch nach Abschluss des Vorschlags · Tage";
  /** The page as A has it open, and `other`: what B saves meanwhile, of which A hears nothing. */
  async function open(on: Partial<AiSettings> = {}) {
    const loaded = settings({ enabled: true, key: true });
    const initial = { ...loaded, settings: { ...loaded.settings, ...on } };
    const api = server(initial);
    const rendered = await renderApp({
      ...{ url: URL, session: api.auth, routes: api.routes, workspace: "ref_not_found" },
    });
    await screen.findByRole("textbox", { name: "Modell" });
    const { user } = rendered;
    return {
      ...{ ...rendered, api, before: initial.settings },
      other: (change: Partial<AiSettings>) =>
        api.replace({ ...initial, settings: { ...initial.settings, ...change } }),
      type: async (name: string, value: string) => {
        // A field that is wrong says so in its label.
        const field = screen.getByRole("spinbutton", { name: new RegExp(`^${name}`) });
        await user.clear(field);
        await user.type(field, value);
      },
      /** After a refusal the button waits a moment. */
      save: async () => {
        const button = screen.getByRole<HTMLButtonElement>("button", { name: SAVE });
        await waitFor(() => expect(button.disabled).toBe(false), { timeout: 3000 });
        await user.click(button);
      },
      off: async (name: string) => {
        await user.click(screen.getByRole("checkbox", { name }));
        await user.click(screen.getByRole("button", { name: SAVE }));
      },
      confirm: async () => {
        const dialog = await screen.findByRole("dialog", { name: "KI-Assistent deaktivieren?" });
        await user.click(within(dialog).getByRole("button", { name: "Deaktivieren" }));
      },
      stored: async () => (await api.routes({ method: "GET", url: API } as ApiRequest))?.json(),
      puts: () =>
        api.requests.flatMap(({ method, body }) =>
          method === "PUT" ? [body as UpdateAiSettingsRequest] : [],
        ),
    };
  }

  test("what B has switched off stays off when A saves a limit, and A sees it", async () => {
    const { other, type, save, stored } = await open();
    other({ enabled: false });
    await type(MONTH, "900000");
    await save();
    await screen.findByText("Einstellungen gespeichert.");
    expect((await stored()).settings).toMatchObject({ enabled: false, monthlyTokenLimit: 900000 });
    expect(screen.getByText("Ausgeschaltet")).toBeTruthy();
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", { name: "KI-Assistent aktivieren" }).checked,
    ).toBe(false);
  });

  test.each([
    ["KI-Assistent aktivieren", "enabled"],
    ["Dokumente mit KI entwerfen", "documentDraftsEnabled"],
    ["Prozesse aus Anleitungen entwerfen", "processDraftsEnabled"],
  ] as const)("„%s“ goes off although another field is wrong", async (label, name) => {
    const w = await open({ documentDraftsEnabled: true, processDraftsEnabled: true });
    const field = screen.getByRole<HTMLInputElement>("spinbutton", { name: MONTH });
    await w.type(MONTH, "0");
    await w.off(label);
    if (name === "enabled") await w.confirm();
    await screen.findByText("Das Ausschalten ist gespeichert, das Übrige noch nicht.");
    expect(w.puts()).toEqual([{ ...w.before, [name]: false, seen: { ...w.before, [name]: true } }]);
    expect(field.value).toBe("0");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(field));
    // Put right, only the rest is sent.
    await w.type(MONTH, "900000");
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: SAVE }));
    expect(w.puts()).toHaveLength(2);
    expect((await w.stored()).settings).toMatchObject({ [name]: false, monthlyTokenLimit: 900000 });
  });

  test("off holds although the rest is refused; the box says from what to what, and saving again replaces it", async () => {
    const w = await open();
    w.other({ monthlyTokenLimit: 5_000_000, model: "claude-other" });
    await w.type(MONTH, "900000");
    await w.off("KI-Assistent aktivieren");
    await w.confirm();
    const note = await screen.findByRole("alert");
    expect(note.textContent).toContain("Noch nicht alles gespeichert");
    expect(note.textContent).toContain(
      "Inzwischen geändert: Monatsgrenze · Tokens, vorher 765.432, jetzt 5.000.000.",
    );
    expect(note.textContent).toContain("Ihre eigenen Änderungen stehen noch hier.");
    expect(document.activeElement?.contains(note)).toBe(true);
    screen.getByText("Das Ausschalten ist gespeichert, das Übrige noch nicht.");
    expect((await w.stored()).settings).toMatchObject({
      ...{ enabled: false, monthlyTokenLimit: 5_000_000 },
    });
    // What A has not touched shows what B has saved, and A's own number still stands there.
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Modell" }).value).toBe(
      "claude-other",
    );
    expect(screen.getByRole<HTMLInputElement>("spinbutton", { name: MONTH }).value).toBe("900000");
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect((await w.stored()).settings).toMatchObject({
      ...{ enabled: false, monthlyTokenLimit: 900000, model: "claude-other" },
    });
  });

  test("what holds now cannot be loaded after the refusal: the page says that, and what was switched off is off", async () => {
    let cannotLoad = false;
    const initial = settings({ enabled: true, key: true });
    const api = server(initial);
    const { user } = await renderApp({
      ...{ url: URL, session: api.auth, workspace: "ref_not_found" },
      routes: (request) =>
        cannotLoad && request.url === API && request.method === "GET"
          ? apiErrorResponse(500, "internal_error")
          : api.routes(request),
    });
    const month = await screen.findByRole("spinbutton", { name: MONTH });
    await user.clear(month);
    await user.type(month, "900000");
    api.replace({ ...initial, settings: { ...initial.settings, monthlyTokenLimit: 5_000_000 } });
    cannotLoad = true;
    await user.click(screen.getByRole("checkbox", { name: "KI-Assistent aktivieren" }));
    await user.click(screen.getByRole("button", { name: SAVE }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Deaktivieren" }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Jemand anderes hat inzwischen etwas geändert. Was jetzt gilt, konnte nicht geladen werden. Bitte versuchen Sie es noch einmal.",
    );
    screen.getByText("Das Ausschalten ist gespeichert, das Übrige noch nicht.");
  });

  const SWITCH = "KI-Assistent aktivieren";
  const isOn = () => screen.getByRole<HTMLInputElement>("checkbox", { name: SWITCH }).checked;
  const click = (w: Awaited<ReturnType<typeof open>>) =>
    w.user.click(screen.getByRole("checkbox", { name: SWITCH }));
  /** The page has heard of what is stored, and shows it. */
  const load = async (w: Awaited<ReturnType<typeof open>>, shows: string) => {
    await w.queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
    await screen.findByText(shows);
  };

  test("off is written whatever has happened since: another admin off, loaded, and on again", async () => {
    const w = await open();
    await click(w);
    w.other({ enabled: false });
    await load(w, "Ausgeschaltet");
    w.other({ enabled: true });
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect((await w.stored()).settings.enabled).toBe(false);
    expect(isOn()).toBe(false);
  });

  test("a switch clicked to and fro is no change: what another admin has switched off stays off, and nobody is asked", async () => {
    const w = await open();
    await click(w);
    await click(w);
    await w.type(MONTH, "900000");
    w.other({ enabled: false });
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(isOn()).toBe(false);
    expect((await w.stored()).settings).toMatchObject({
      enabled: false,
      monthlyTokenLimit: 900000,
    });
  });

  /** The page of A with the AI off, whose first save comes in while its answer does not. */
  const openLosing = async (
    how: "network" | "500",
    on: Partial<AiSettings> = {},
    /** The page cannot ask what holds now either. */
    cannotAsk = false,
  ) => {
    const loaded = settings({ enabled: false, key: true });
    const api = server({ ...loaded, settings: { ...loaded.settings, ...on } });
    let loses = true;
    let isCut = false;
    const { user } = await renderApp({
      ...{ url: URL, session: api.auth, workspace: "ref_not_found" },
      routes: async (request) => {
        if (isCut && request.url === API && request.method === "GET")
          return apiErrorResponse(503, "internal_error");
        const answer = await api.routes(request);
        if (!loses || request.url !== API || request.method !== "PUT") return answer;
        loses = false;
        isCut = cannotAsk;
        if (how === "500") return apiErrorResponse(500, "internal_error");
        throw new TypeError("Failed to fetch");
      },
    });
    await screen.findByRole("checkbox", { name: SWITCH });
    const puts = () => api.requests.filter(({ method }) => method === "PUT");
    const now = async (): Promise<AiSettings> => {
      const answer = await api.routes({ method: "GET", url: API } as ApiRequest);
      if (answer === undefined) throw new Error("No answer");
      return ((await answer.json()) as AiSettingsResponse).settings;
    };
    const save = () => user.click(screen.getByRole("button", { name: SAVE }));
    return {
      user,
      heal: () => {
        isCut = false;
      },
      puts,
      now,
      save,
      click: (name: string) => user.click(screen.getByRole("checkbox", { name })),
    };
  };

  test.each(["network", "500"] as const)(
    "a yes whose answer got lost (%s), then no: it is off, and the last word counts",
    async (how) => {
      const w = await openLosing(how);
      await w.click(SWITCH);
      await w.save();
      // The page has asked what is stored: it came in.
      await screen.findByText("Einstellungen gespeichert.");
      await screen.findByText("Eingeschaltet");
      await w.click(SWITCH);
      await w.save();
      await w.user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "Deaktivieren" }),
      );
      await screen.findByText("Einstellungen gespeichert.");
      expect((await w.now()).enabled).toBe(false);
      expect(isOn()).toBe(false);
    },
  );

  test("a number whose answer got lost, then another one: it is no clash with oneself", async () => {
    const w = await openLosing("network");
    const month = screen.getByRole("spinbutton", { name: MONTH });
    await w.user.clear(month);
    await w.user.type(month, "900000");
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    await waitFor(async () => expect((await w.now()).monthlyTokenLimit).toBe(900000));
    await screen.findAllByText("900.000");
    await w.user.clear(month);
    // Back to what it was before the save that got lost: that is the last word.
    await w.user.type(month, "765432");
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
    expect((await w.now()).monthlyTokenLimit).toBe(765432);
  });

  test("taking back one's own no does not take back the no of somebody else that came in between: the box names it", async () => {
    const DRAFTS = "Dokumente mit KI entwerfen";
    const w = await open({ documentDraftsEnabled: true });
    const drafts = () => screen.getByRole<HTMLInputElement>("checkbox", { name: DRAFTS });
    await w.user.click(drafts());
    w.other({ documentDraftsEnabled: false, model: "claude-theirs" });
    await w.queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
    await waitFor(() =>
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Modell" }).value).toBe(
        "claude-theirs",
      ),
    );
    await w.user.click(drafts());
    await w.save();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Inzwischen geändert: Dokumente mit KI entwerfen, vorher Eingeschaltet, jetzt Ausgeschaltet.",
    );
    expect((await w.stored()).settings.documentDraftsEnabled).toBe(false);
    // Whoever saves again now means it.
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect((await w.stored()).settings.documentDraftsEnabled).toBe(true);
  });

  test("a no whose answer got lost, then yes, and the page could not ask: the last word counts", async () => {
    const DRAFTS = "Dokumente mit KI entwerfen";
    const w = await openLosing("network", { enabled: true, documentDraftsEnabled: true }, true);
    await w.click(DRAFTS);
    await w.save();
    await screen.findByText(/^Ob das angekommen ist/);
    expect((await w.now()).documentDraftsEnabled).toBe(false);
    await w.click(DRAFTS);
    w.heal();
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect((await w.now()).documentDraftsEnabled).toBe(true);
  });

  test("a yes whose answer got lost, then no, while the page cannot ask anything: an off waits for nothing", async () => {
    const w = await openLosing("network", {}, true);
    await w.click(SWITCH);
    await w.save();
    await screen.findByText(/^Ob das angekommen ist/);
    expect((await w.now()).enabled).toBe(true);
    await w.click(SWITCH);
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect((await w.now()).enabled).toBe(false);
  });

  test("a no that did not come in, of which the page has heard by a later load: taken back, another admin's no after it stays", async () => {
    const DRAFTS = "Dokumente mit KI entwerfen";
    const loaded = settings({ enabled: true, key: true });
    const api = server({
      ...{ ...loaded, settings: { ...loaded.settings, documentDraftsEnabled: true } },
    });
    let left = 2;
    const { user, queryClient } = await renderApp({
      ...{ url: URL, session: api.auth, workspace: "ref_not_found" },
      routes: (request) => {
        if (request.url !== API || (left === 2 && request.method === "GET") || left === 0)
          return api.routes(request);
        // The save fails, and so does the question after it.
        left -= 1;
        return apiErrorResponse(500, "internal_error");
      },
    });
    const drafts = () => screen.getByRole<HTMLInputElement>("checkbox", { name: DRAFTS });
    await user.click(await screen.findByRole("checkbox", { name: DRAFTS }));
    await user.click(screen.getByRole("button", { name: SAVE }));
    await screen.findByText("Die Einstellungen konnten nicht gespeichert werden.");
    await queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
    await queriesSettled(queryClient);
    await user.click(drafts());
    api.replace(loaded);
    const month = screen.getByRole("spinbutton", { name: MONTH });
    await user.clear(month);
    await user.type(month, "900000");
    await user.click(screen.getByRole("button", { name: SAVE }));
    await screen.findByText("Einstellungen gespeichert.");
    expect(drafts().checked).toBe(false);
  });

  test("a no that did not come in, taken back: another admin's no after it stays (#1047)", async () => {
    const DRAFTS = "Dokumente mit KI entwerfen";
    const loaded = settings({ enabled: true, key: true });
    const stored = { ...loaded, settings: { ...loaded.settings, documentDraftsEnabled: true } };
    const api = server(stored);
    let fails = true;
    const { user } = await renderApp({
      ...{ url: URL, session: api.auth, workspace: "ref_not_found" },
      routes: (request) => {
        if (!fails || request.url !== API || request.method !== "PUT") return api.routes(request);
        fails = false;
        return apiErrorResponse(500, "internal_error");
      },
    });
    const drafts = () => screen.getByRole<HTMLInputElement>("checkbox", { name: DRAFTS });
    await user.click(await screen.findByRole("checkbox", { name: DRAFTS }));
    await user.click(screen.getByRole("button", { name: SAVE }));
    await screen.findByText("Die Einstellungen konnten nicht gespeichert werden.");
    await user.click(drafts());
    api.replace(loaded);
    const month = screen.getByRole("spinbutton", { name: MONTH });
    await user.clear(month);
    await user.type(month, "900000");
    await user.click(screen.getByRole("button", { name: SAVE }));
    await screen.findByText("Einstellungen gespeichert.");
    expect(drafts().checked).toBe(false);
    const answer = await api.routes({ method: "GET", url: API } as ApiRequest);
    expect(await answer?.json()).toMatchObject({
      settings: { documentDraftsEnabled: false, monthlyTokenLimit: 900000 },
    });
  });

  test("a number whose answer got lost, typed back, and the page could not ask: that is the last word", async () => {
    const w = await openLosing("network", {}, true);
    const month = screen.getByRole("spinbutton", { name: MONTH });
    await w.user.clear(month);
    await w.user.type(month, "900000");
    await w.save();
    await screen.findByText(/^Ob das angekommen ist/);
    await w.user.clear(month);
    await w.user.type(month, "765432");
    // As long as the page cannot ask it sends nothing, and says so.
    await w.save();
    await screen.findAllByRole("alert");
    expect(w.puts()).toHaveLength(1);
    w.heal();
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
    expect((await w.now()).monthlyTokenLimit).toBe(765432);
  });

  test("a number whose answer got lost, then another one, and the page could not ask: nobody else is named", async () => {
    const w = await openLosing("network", {}, true);
    const month = screen.getByRole("spinbutton", { name: MONTH });
    await w.user.clear(month);
    await w.user.type(month, "900000");
    await w.save();
    await screen.findByText(/^Ob das angekommen ist/);
    await w.user.type(month, "0");
    // The answer to the refusal is there again.
    w.heal();
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
    expect((await w.now()).monthlyTokenLimit).toBe(9000000);
  });

  test.each([
    [SWITCH, "enabled"],
    ["Dokumente mit KI entwerfen", "documentDraftsEnabled"],
    ["Prozesse aus Anleitungen entwerfen", "processDraftsEnabled"],
  ] as const)(
    "„%s“ clicked on and off to be sure goes off, although the page has not heard that somebody switched it on",
    async (label, name) => {
      const w = await open({ enabled: name !== "enabled" });
      w.other({ enabled: true, [name]: true });
      const box = () => screen.getByRole("checkbox", { name: label });
      await w.user.click(box());
      await w.user.click(box());
      await w.save();
      await screen.findByText("Einstellungen gespeichert.");
      expect((await w.stored()).settings[name]).toBe(false);
    },
  );

  test("the second half of a double click replaces nothing the note has just named, nor does Enter", async () => {
    const w = await open();
    w.other({ retention: { ...w.before.retention, closedProposalTranscriptDays: 30 } });
    await w.type(DAYS, "60");
    const button = screen.getByRole<HTMLButtonElement>("button", { name: SAVE });
    await w.user.click(button);
    await screen.findByText(/Inzwischen geändert/);
    expect(button.disabled).toBe(true);
    await w.user.click(button);
    // Nor when the save itself was made with Enter: the note has the keyboard.
    expect(document.activeElement?.textContent).toContain("Inzwischen geändert");
    await w.user.type(screen.getByRole("spinbutton", { name: DAYS }), "{Enter}");
    expect(w.puts()).toHaveLength(1);
    expect((await w.stored()).settings.retention.closedProposalTranscriptDays).toBe(30);
    await waitFor(() => expect(button.disabled).toBe(false), { timeout: 3000 });
    screen.getByText(/Inzwischen geändert/);
    await w.user.click(button);
    await screen.findByText("Einstellungen gespeichert.");
    expect((await w.stored()).settings.retention.closedProposalTranscriptDays).toBe(60);
  });

  test("saved with Enter and refused: the note takes the keyboard out of the field", async () => {
    const w = await open();
    w.other({ monthlyTokenLimit: 5_000_000 });
    await w.type(MONTH, "900000{Enter}");
    const note = await screen.findByText(/Inzwischen geändert/);
    await waitFor(() => expect(document.activeElement?.contains(note)).toBe(true));
  });

  test("an older answer that arrives after the save does not bring back what was stored before", async () => {
    const api = server(settings({ enabled: true, key: true }));
    let gets = 0;
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const { user, router, queryClient } = await renderApp({
      ...{ url: URL, session: api.auth, workspace: "ref_not_found" },
      routes: async (request) => {
        const answer = api.routes(request);
        if (request.url !== API || request.method !== "GET") return answer;
        gets += 1;
        if (gets === 2) await arrived;
        return answer;
      },
    });
    await screen.findByRole("checkbox", { name: SWITCH });
    await act(() => router.navigate({ to: "/admin/colours" }));
    await act(() => router.navigate({ to: "/admin/ai-settings" }));
    await user.click(await screen.findByRole("checkbox", { name: SWITCH }));
    await waitFor(() => expect(gets).toBe(2));
    await user.click(screen.getByRole("button", { name: SAVE }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Deaktivieren" }),
    );
    await screen.findByText("Ausgeschaltet");
    arrive();
    await queriesSettled(queryClient);
    expect(screen.queryByText("Eingeschaltet")).toBeNull();
    expect(isOn()).toBe(false);
  });

  test("clicked on and off again after another admin has switched on: it goes off, also with a wrong field", async () => {
    const w = await open({ enabled: false });
    await click(w);
    w.other({ enabled: true });
    await load(w, "Eingeschaltet");
    await click(w);
    await w.type(MONTH, "0");
    await w.save();
    await w.confirm();
    await screen.findByText("Das Ausschalten ist gespeichert, das Übrige noch nicht.");
    expect((await w.stored()).settings.enabled).toBe(false);
  });

  test("a number typed back while another one is saved: the box does not say that nothing is", async () => {
    const w = await open();
    await w.type(MONTH, "900000");
    w.other({ monthlyTokenLimit: 5_000_000 });
    await w.type(MONTH, "765432");
    await w.type(DAYS, "60");
    await w.save();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Noch nicht alles gespeichert",
    );
    expect((await w.stored()).settings.retention.closedProposalTranscriptDays).toBe(60);
  });

  test("a number typed back to what it was does not give way without a word", async () => {
    const w = await open();
    await w.type(MONTH, "900000");
    w.other({ monthlyTokenLimit: 5_000_000 });
    await w.type(MONTH, "765432");
    await w.save();
    expect((await screen.findByRole("alert")).textContent).toContain("jetzt 5.000.000");
    expect(screen.queryByText("Einstellungen gespeichert.")).toBeNull();
    await w.save();
    await screen.findByText("Einstellungen gespeichert.");
    expect((await w.stored()).settings.monthlyTokenLimit).toBe(765432);
  });

  test("a reload meanwhile does not hide that both have changed the same", async () => {
    const w = await open();
    await w.type(MONTH, "900000");
    w.other({ monthlyTokenLimit: 5_000_000 });
    await w.queryClient.refetchQueries({ queryKey: aiSettingsQuery.queryKey, exact: true });
    await w.save();
    expect((await screen.findByRole("alert")).textContent).toContain("vorher 765.432");
    expect((await w.stored()).settings.monthlyTokenLimit).toBe(5_000_000);
  });

  test.each([
    [
      30,
      "Gespräche werden jetzt schon 30 Tage nach dem Abschluss ihres Vorschlags gelöscht, nicht erst nach 97. Was gelöscht ist, kommt nicht zurück.",
    ],
    [
      1,
      "Gespräche werden jetzt schon 1 Tag nach dem Abschluss ihres Vorschlags gelöscht, nicht erst nach 97.",
    ],
    [
      365,
      "Gespräche bleiben jetzt 365 Tage nach dem Abschluss ihres Vorschlags gespeichert, nicht nur 97.",
    ],
  ])(
    "of the days after which conversations are deleted it says what follows: %i",
    async (days, text) => {
      const w = await open();
      w.other({ retention: { ...w.before.retention, closedProposalTranscriptDays: days } });
      await w.type(DAYS, "60");
      await w.save();
      expect((await screen.findByRole("alert")).textContent).toContain(text);
      expect((await w.stored()).settings.retention.closedProposalTranscriptDays).toBe(days);
    },
  );
});
