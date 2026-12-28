import type { InterviewInvitation, InterviewSessionResponse } from "@c4visual/api-contract";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { participantKey } from "../src/features/interviews/participant-queries";
import { sessionQuery } from "../src/lib/api";
import { apiCalls, currentPath, json, renderApp, session } from "./helpers";
import { INTERVIEW_NOTICE as NOTICE, INTERVIEW_STARTED as STARTED } from "./interview-fixtures";
import { macrotask } from "./settle";

const ID = "00000000-0000-4000-8000-000000000010";
const USER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-11-08T12:00:00.000Z";
const PERSON = session({
  user: { id: USER, displayName: "Anna Weber" },
  role: null,
  aiAvailable: true,
});
const ROW: InterviewInvitation = {
  id: ID,
  userId: USER,
  department: "org:vertrieb",
  departmentName: "Vertrieb",
  status: "invited",
  invitedBy: null,
  createdAt: AT,
  updatedAt: AT,
  expiresAt: "2026-11-22T12:00:00.000Z",
  lastParticipantActivityAt: null,
  proposal: null,
};
const PREFIX = `/api/v1/interviews/${ID}`;
const CONSENT = {
  de: "Ich habe die Hinweise gelesen und möchte das Interview beginnen",
  en: "I have read the notice and want to begin the interview",
} as const;
/** Ticks the notice's consent (ADR-0017, 2026-11-17); Begin is disabled until then. */
async function consent(
  app: { readonly user: { click(element: Element): Promise<void> } },
  locale: "de" | "en" = "de",
) {
  await app.user.click(await screen.findByRole("checkbox", { name: CONSENT[locale] }));
}
async function setup(
  options: {
    locale?: "de" | "en";
    url?: string;
    role?: "viewer" | null;
    available?: boolean;
    row?: InterviewInvitation;
    /** My Interviews' list instead of the one row. */
    rows?: readonly InterviewInvitation[];
    started?: boolean;
    /** The started session accepted an older data notice. */
    outdatedNotice?: boolean;
    blocked?: boolean;
    otherWriter?: boolean;
    /** The heartbeat fails: an outage (503) or a refused writer (another tab took over). */
    heartbeatError?: boolean | "writer_lost" | "forbidden";
    writerFailure?: "writer_lost";
    /** The first resume is refused while a reply runs, after the acquire renewed the lease. */
    resumeBusy?: boolean;
    displayName?: string | null;
    /** The server sends notification mails (the session's `mail`, ADR-0036). */
    mail?: boolean;
  } = {},
) {
  let row = { ...ROW, ...options.row };
  let saved = options.started
    ? { ...STARTED, ...(options.outdatedNotice && { noticeAccepted: false }) }
    : null;
  let blocked = !!options.blocked;
  let resumeBusy = !!options.resumeBusy;
  let metadataOverride: InterviewInvitation | undefined;
  let failing = false;
  let delayedSession:
    | { promise: Promise<Response>; release: () => void; entered: boolean }
    | undefined;
  const actions: { url: string; body: unknown }[] = [];
  const app = await renderApp({
    url: options.url ?? `/interviews/${ID}`,
    locale: options.locale ?? "de",
    session: {
      ...PERSON,
      ...(options.displayName !== undefined && {
        user: { id: USER, displayName: options.displayName },
      }),
      role: options.role ?? null,
      aiAvailable: options.available ?? true,
      ...(options.mail ? { mail: true } : {}),
    },
    routes: (request) => {
      const path = new URL(request.url, "http://local").pathname;
      if (path === "/api/v1/interviews" && request.method === "GET")
        return json(200, { items: options.rows ?? [row], nextCursor: null });
      if (failing && request.method === "GET" && path.startsWith(PREFIX))
        return json(503, { code: "service_unavailable", message: "unavailable" });
      if (path === `${PREFIX}/participation`) return json(200, metadataOverride ?? row);
      if (path === PREFIX && request.method === "GET" && delayedSession) {
        delayedSession.entered = true;
        return delayedSession.promise;
      }
      if (path === PREFIX && request.method === "GET")
        return blocked
          ? json(403, { code: "forbidden", message: "forbidden" })
          : json(200, {
              invitation: row,
              session: saved,
              aiAvailable: options.available ?? true,
              dataNotice: NOTICE,
            });
      if (request.method === "POST") {
        actions.push({ url: path, body: request.body });
        if (path.endsWith("/heartbeat") && options.heartbeatError === "writer_lost")
          return json(409, {
            code: "conflict",
            message: "private server reason",
            details: { reason: "writer_lost" },
          });
        if (path.endsWith("/heartbeat") && options.heartbeatError === "forbidden")
          return json(403, { code: "forbidden", message: "forbidden" });
        if (path.endsWith("/heartbeat") && options.heartbeatError)
          return json(503, { code: "service_unavailable", message: "unavailable" });
        if (path.endsWith("/heartbeat")) return json(200, { leaseExpiresAt: AT });
        if (path.endsWith("/begin")) {
          // Accepting the current notice again leaves a started session's status to resume.
          if (row.status === "invited") row = { ...row, status: "active" };
          saved = { ...STARTED };
          return json(200, {
            invitation: row,
            session: saved,
            aiAvailable: true,
            dataNotice: NOTICE,
          });
        }
        if (path.endsWith("/writer")) {
          if (options.writerFailure)
            return json(409, {
              code: "conflict",
              message: "private server reason",
              details: { reason: options.writerFailure },
            });
          if (options.otherWriter && (request.body as { takeover: boolean }).takeover === false)
            return json(200, { writable: false, writer: null, leaseExpiresAt: AT });
          if (saved) saved = { ...saved, generation: 2 };
          return json(200, {
            writable: true,
            writer: { token: "a".repeat(43), generation: 2 },
            leaseExpiresAt: AT,
          });
        }
        if (path.endsWith("/pause")) {
          row = { ...row, status: "paused" };
          return json(200, {
            invitation: row,
            session: saved,
            aiAvailable: true,
            dataNotice: NOTICE,
          });
        }
        if (path.endsWith("/resume") && resumeBusy) {
          resumeBusy = false;
          return json(409, {
            code: "conflict",
            message: "private server reason",
            details: { reason: "turn_running" },
          });
        }
        if (path.endsWith("/resume")) {
          row = { ...row, status: "active" };
          return json(200, {
            invitation: row,
            session: saved,
            aiAvailable: true,
            dataNotice: NOTICE,
          });
        }
      }
      return undefined;
    },
  });
  return {
    ...app,
    actions,
    /** The actions without the lease renewals, which run beside every writable workspace. */
    writes: () => actions.filter((call) => !call.url.endsWith("/heartbeat")),
    metadataStatus: (status: InterviewInvitation["status"]) => {
      metadataOverride = { ...row, status };
    },
    delaySession: () => {
      let release = () => {};
      const snapshot = {
        invitation: { ...row },
        session: saved,
        aiAvailable: true,
        dataNotice: NOTICE,
      };
      const promise = new Promise<Response>((resolve) => {
        release = () => resolve(json(200, snapshot));
      });
      delayedSession = { promise, release, entered: false };
      return { release, entered: () => delayedSession?.entered ?? false };
    },
    setGeneration: (value: number) => {
      if (saved) saved = { ...saved, generation: value };
    },
    setBlocked: (value: boolean) => {
      blocked = value;
    },
    /** Every read of the interview answers 503 (a restart, a short outage). */
    setFailing: (value: boolean) => {
      failing = value;
    },
    setStatus: (status: InterviewInvitation["status"]) => {
      row = { ...row, status };
    },
  };
}

test.each(["de", "en"] as const)(
  "roleless landing and history has only the scoped shell (%s), including AI off",
  async (locale) => {
    const app = await setup({
      locale,
      url: "/",
      available: false,
      row: { ...ROW, status: "expired" },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: locale === "de" ? "Meine Interviews" : "My Interviews",
    });
    expect(currentPath(app.router)).toBe("/interviews");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("group", { name: /Ansichtsmodus|View mode/ })).toBeNull();
    expect(screen.getByText("Vertrieb")).toBeTruthy();
    expect(screen.getByText(app.i18n.t("interview.participant.unavailable"))).toBeTruthy();
    expect(screen.queryByText(app.i18n.t("shell.noAccess.description"))).toBeNull();
    expect(
      apiCalls(app.fetchMock).some((call) =>
        /\/api\/v1\/(refs|proposals|interview-invitations)/.test(call),
      ),
    ).toBe(false);
    expect(screen.queryByText("org:vertrieb")).toBeNull();
  },
);

test.each([
  ["de", false],
  ["de", true],
  ["en", false],
  ["en", true],
] as const)(
  "a roleless person with no invitations sees the no-role explanation (%s, AI %s)",
  async (locale, available) => {
    const app = await setup({ url: "/", locale, available, rows: [] });
    await screen.findByText(app.i18n.t("shell.noAccess.description"));
    expect(screen.getByText(app.i18n.t("shell.noAccess.title"))).toBeTruthy();
    expect(screen.queryByText(app.i18n.t("interview.participant.empty"))).toBeNull();
    expect(screen.queryByText(app.i18n.t("interview.participant.unavailable"))).toBeNull();
    expect(currentPath(app.router)).toBe("/interviews");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(apiCalls(app.fetchMock).some((call) => /\/api\/v1\/(refs|proposals)/.test(call))).toBe(
      false,
    );
  },
);

test("an ordinary viewer with no interviews keeps the existing empty and AI-off messages", async () => {
  const app = await setup({ url: "/interviews", role: "viewer", available: false, rows: [] });
  await screen.findByText(app.i18n.t("interview.participant.empty"));
  expect(screen.getByText(app.i18n.t("interview.participant.unavailable"))).toBeTruthy();
  expect(screen.queryByText(app.i18n.t("shell.noAccess.description"))).toBeNull();
});

test("roleless direct workspace URL remains denied, while ordinary users keep their workspace shell", async () => {
  const app = await setup({ url: "/r/main/landscape" });
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kein Zugriff");
  expect(apiCalls(app.fetchMock).some((call) => call.includes("/api/v1/refs"))).toBe(false);
  await act(() => app.router.navigate({ to: "/interviews" }));
  await screen.findByRole("heading", { level: 1, name: "Meine Interviews" });
});

test("the mail choice beside the notice is off by default and sent with Begin (ADR-0036)", async () => {
  const app = await setup({ mail: true });
  await screen.findByRole("button", { name: "Interview beginnen" });
  const mail = screen.getByRole("checkbox", {
    name: "Per E-Mail Bescheid geben, wenn es zu meinem Vorschlag eine Rückfrage gibt",
  }) as HTMLInputElement;
  expect(mail.checked).toBe(false);
  expect(
    screen.getByText(/Freiwillig\. Die E-Mail geht an die Adresse aus Ihrer Anmeldung/),
  ).toBeTruthy();
  await app.user.click(mail);
  await consent(app);
  await app.user.click(screen.getByRole("button", { name: "Interview beginnen" }));
  await waitFor(() =>
    expect(app.actions[0]).toEqual({
      url: `${PREFIX}/begin`,
      body: { noticeVersion: "8", mailNotifications: true },
    }),
  );
});

test("left unticked, Begin says no to the mail; without mail on the server there is no choice", async () => {
  const offered = await setup({ mail: true });
  await consent(offered);
  await offered.user.click(await screen.findByRole("button", { name: "Interview beginnen" }));
  await waitFor(() =>
    expect(offered.actions[0]?.body).toEqual({ noticeVersion: "8", mailNotifications: false }),
  );
  offered.unmount();

  const none = await setup();
  await screen.findByRole("button", { name: "Interview beginnen" });
  expect(screen.queryByRole("checkbox", { name: /Per E-Mail Bescheid geben/ })).toBeNull();
  await consent(none);
  await none.user.click(screen.getByRole("button", { name: "Interview beginnen" }));
  await waitFor(() => expect(none.actions[0]?.body).toEqual({ noticeVersion: "8" }));
});

test("ordinary viewer retains company navigation on My Interviews", async () => {
  await setup({ url: "/interviews", role: "viewer" });
  expect(screen.getByRole("navigation", { name: "Hauptnavigation" })).toBeTruthy();
});

test("opening an invitation makes no mutation; notice uses configured retention and Begin is explicit", async () => {
  const app = await setup();
  const begin = (await screen.findByRole("button", {
    name: "Interview beginnen",
  })) as HTMLButtonElement;
  expect(screen.getByText(/Für das Interview nutzt C4visual den KI-Dienst Anthropic/)).toBeTruthy();
  expect(
    screen.getByText(/Ihre Antworten und die Notizen.*bis 16\.000 Bytes je Antwort/),
  ).toBeTruthy();
  expect(screen.getByText(/Sobald Sie eine Antwort senden, geht sie an Anthropic/)).toBeTruthy();
  expect(screen.getByText(/Ohne Ihre Bestätigung kommt nichts ins Architekturmodell/)).toBeTruthy();
  expect(screen.getByText(/nach 12 Tagen.*nach 47 Tagen/).textContent).toBe(
    "Eine nicht begonnene Einladung läuft nach 12 Tagen ab. Ist der Vorschlag abgeschlossen, wird das Gespräch nach 47 Tagen gelöscht. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag. Beides sehen Sie vor dem Senden.",
  );
  expect(app.actions).toEqual([]);
  // Begin needs the explicit consent; a click before it starts nothing.
  expect(begin.disabled).toBe(true);
  await app.user.click(begin);
  expect(app.actions).toEqual([]);
  await consent(app);
  expect(begin.disabled).toBe(false);
  await app.user.click(begin);
  await screen.findByText("Nur meine gespeicherten Antworten");
  await waitFor(() => expect(screen.getByRole("button", { name: "Pausieren" })).toBeTruthy());
  expect(app.actions[0]).toEqual({ url: `${PREFIX}/begin`, body: { noticeVersion: "8" } });
  expect(app.actions[1]?.url).toBe(`${PREFIX}/writer`);
  await app.user.click(screen.getByRole("button", { name: "Pausieren" }));
  await waitFor(() => expect(currentPath(app.router)).toBe("/interviews"));
  expect(app.actions.at(-1)?.url).toBe(`${PREFIX}/pause`);
});

test.each([
  [
    "de",
    "Der Datenhinweis hat sich geändert",
    /die Namen anderer Abteilungen, ihre Rollennamen/,
    /Projektbriefing der Administration und der Schwerpunkt Ihrer Einladung lenken die Fragen/,
    "Interview beginnen",
    "Pausieren",
  ],
  [
    "en",
    "The data notice has changed",
    /other departments' names, their role names/,
    /project briefing by the administration and the focus of your invitation guide the questions/,
    "Begin interview",
    "Pause",
  ],
] as const)(
  "a paused interview that accepted an older notice shows the current notice before its next turn (%s)",
  async (locale, changed, roles, briefing, begin, pause) => {
    const app = await setup({
      locale,
      started: true,
      outdatedNotice: true,
      row: { ...ROW, status: "paused" },
    });
    await screen.findByText(new RegExp(changed));
    // The notice list and the sentence about the opening reply both name them.
    expect(screen.getAllByText(roles).length).toBeGreaterThan(0);
    // ADR-0017 (2026-11-16): that a project briefing guides the questions, never its text.
    expect(screen.getByText(briefing)).toBeTruthy();
    expect(screen.queryByText("Nur meine gespeicherten Antworten")).toBeNull();
    expect(screen.queryByRole("button", { name: /Fortsetzen|Continue/ })).toBeNull();
    expect(app.actions).toEqual([]);
    // The changed notice is accepted explicitly, too.
    expect((screen.getByRole("button", { name: begin }) as HTMLButtonElement).disabled).toBe(true);
    await consent(app, locale);
    await app.user.click(screen.getByRole("button", { name: begin }));
    await screen.findByText("Nur meine gespeicherten Antworten");
    await waitFor(() => expect(screen.getByRole("button", { name: pause })).toBeTruthy());
    expect(app.writes().map((action) => action.url)).toEqual([
      `${PREFIX}/begin`,
      `${PREFIX}/writer`,
      `${PREFIX}/resume`,
    ]);
    expect(app.actions[0]?.body).toEqual({ noticeVersion: "8" });
  },
);

test("AI off deep link shows the unavailable state without the notice or a Begin control", async () => {
  const app = await setup({ available: false });
  await screen.findByRole("heading", { name: "Interview derzeit nicht verfügbar" });
  expect(screen.queryByRole("button", { name: "Interview beginnen" })).toBeNull();
  expect(screen.queryByText(/Anthropic/)).toBeNull();
  await app.user.click(screen.getByRole("link", { name: "Zu meinen Interviews" }));
  await waitFor(() => expect(currentPath(app.router)).toBe("/interviews"));
  expect(app.actions).toEqual([]);
});

test("revocation after a loaded conversation removes cached transcript immediately", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "active" } });
  await screen.findByText("Nur meine gespeicherten Antworten");
  app.setBlocked(true);
  await act(() => app.queryClient.invalidateQueries({ queryKey: participantKey(USER, ID) }));
  await screen.findByRole("alert");
  expect(screen.queryByText("Nur meine gespeicherten Antworten")).toBeNull();
  expect(screen.queryByRole("button", { name: "Fortsetzen" })).toBeNull();
});

test("paused resume and takeover use the real writer contract with Escape focus restoration", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "paused" }, otherWriter: true });
  await screen.findByRole("button", { name: "Fortsetzen" });
  await app.user.click(screen.getByRole("button", { name: "Fortsetzen" }));
  const take = await screen.findByRole("button", { name: "Hier übernehmen" });
  await app.user.click(take);
  await screen.findByRole("dialog");
  await app.user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(take);
  await app.user.click(take);
  const dialog = await screen.findByRole("dialog");
  const { within } = await import("@testing-library/react");
  await app.user.click(within(dialog).getByRole("button", { name: "Hier übernehmen" }));
  await waitFor(() => expect(app.writes().at(-1)?.url).toBe(`${PREFIX}/resume`));
  expect(
    app.actions.find(
      (call) => call.url.endsWith("/writer") && (call.body as { takeover: boolean }).takeover,
    ),
  ).toBeTruthy();
});

test("ordinary role withdrawal unmounts company navigation while retaining the own interview shell", async () => {
  const app = await setup({ url: "/interviews", role: "viewer" });
  expect(screen.getByRole("navigation", { name: "Hauptnavigation" })).toBeTruthy();
  await act(async () => {
    app.queryClient.setQueryData(sessionQuery.queryKey, { ...PERSON, role: null });
  });
  await waitFor(() => expect(screen.queryByRole("navigation")).toBeNull());
  expect(screen.getByRole("heading", { level: 1, name: "Meine Interviews" })).toBeTruthy();
});

test("expired direct link is a minimal outcome, never retained transcript or a new Begin", async () => {
  const app = await setup({ started: false, row: { ...ROW, status: "expired" } });
  await screen.findByText(/Dieses Interview ist beendet/);
  expect(screen.queryByRole("button", { name: "Interview beginnen" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Fortsetzen" })).toBeNull();
  expect(app.actions).toEqual([]);
});

test("last activity displays the actual participant time, independent of updatedAt", async () => {
  const app = await setup({
    url: "/interviews",
    row: { ...ROW, lastParticipantActivityAt: AT, updatedAt: "2026-11-09T13:00:00.000Z" },
  });
  await screen.findByText("Vertrieb");
  const { within } = await import("@testing-library/react");
  const row = screen.getByRole("row", { name: /Vertrieb/ });
  const cells = within(row).getAllByRole("cell");
  expect(cells[3]?.querySelector("time")?.dateTime).toBe(AT);
  expect(app.actions).toEqual([]);
});

test("an unclassified heartbeat outage keeps the tab writable and never invents another tab's ownership (#394)", async () => {
  const intervals = vi.spyOn(globalThis, "setInterval");
  try {
    const app = await setup({
      started: true,
      row: { ...ROW, status: "active" },
      heartbeatError: true,
    });
    await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
    await screen.findByRole("button", { name: "Pausieren" });
    const heartbeat = intervals.mock.calls.find(([, delay]) => delay === 20_000)?.[0];
    expect(typeof heartbeat).toBe("function");
    // One renewal at once (#421), the next from the interval.
    await waitFor(() =>
      expect(app.actions.filter((call) => call.url.endsWith("/heartbeat"))).toHaveLength(1),
    );
    await act(async () => {
      if (typeof heartbeat === "function") heartbeat();
    });
    await waitFor(() =>
      expect(app.actions.filter((call) => call.url.endsWith("/heartbeat"))).toHaveLength(2),
    );
    // The outage proves nothing about the lease: the next renewal tries again, still writable.
    await act(async () => {
      if (typeof heartbeat === "function") heartbeat();
    });
    await waitFor(() =>
      expect(app.actions.filter((call) => call.url.endsWith("/heartbeat"))).toHaveLength(3),
    );
    expect(screen.getByRole("button", { name: "Pausieren" })).toBeTruthy();
    expect(screen.queryByText(/Ein anderes Fenster bearbeitet/)).toBeNull();
    expect(screen.queryByText(/Dieses Interview ist nur lesbar/)).toBeNull();
    expect(app.actions.filter((call) => call.url.endsWith("/writer"))).toHaveLength(1);
  } finally {
    intervals.mockRestore();
  }
});

test("the tab renews its lease when it becomes visible again or back online, with its own writer (#394)", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "active" } });
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  await screen.findByRole("button", { name: "Pausieren" });
  const beats = () => app.actions.filter((call) => call.url.endsWith("/heartbeat"));
  // The workspace renews at once when it arms (#421).
  await waitFor(() => expect(beats()).toHaveLength(1));
  const visibility = vi.spyOn(document, "visibilityState", "get");
  try {
    // Hidden: a background tab's timers sleep, and hiding it renews nothing.
    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(beats()).toHaveLength(1);
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(beats()).toHaveLength(2));
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(beats()).toHaveLength(3));
  } finally {
    visibility.mockRestore();
  }
  for (const beat of beats())
    expect(beat.body).toEqual({ writer: { token: "a".repeat(43), generation: 2 } });
  // A renewal never takes the interview over: one acquisition, the one of „Fortsetzen“.
  expect(app.actions.filter((call) => call.url.endsWith("/writer"))).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Pausieren" })).toBeTruthy();
});

test("a renewal refused because another tab took over makes this tab read-only and says so (#394)", async () => {
  const app = await setup({
    started: true,
    row: { ...ROW, status: "active" },
    heartbeatError: "writer_lost",
  });
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  await screen.findByRole("button", { name: "Pausieren" });
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  await screen.findByText(/Ein anderes Fenster bearbeitet/);
  expect(screen.queryByRole("button", { name: "Pausieren" })).toBeNull();
  expect(screen.getByRole("button", { name: "Hier übernehmen" })).toBeTruthy();
});

test("the workspace renews its lease as soon as it arms, without waiting for the interval (#421)", async () => {
  const intervals = vi.spyOn(globalThis, "setInterval");
  try {
    const app = await setup({ started: true, row: { ...ROW, status: "active" } });
    await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
    await screen.findByRole("button", { name: "Pausieren" });
    await waitFor(() =>
      expect(app.actions.filter((call) => call.url.endsWith("/heartbeat"))).toHaveLength(1),
    );
    expect(intervals.mock.calls.some(([, delay]) => delay === 20_000)).toBe(true);
  } finally {
    intervals.mockRestore();
  }
});

test("a renewal refused with 403 just after the send shows the outcome, not a lost access (#421)", async () => {
  const app = await setup({
    started: true,
    row: { ...ROW, status: "active" },
    heartbeatError: "forbidden",
  });
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  // The send went through elsewhere: the grant is gone, both reads say submitted.
  app.setStatus("submitted");
  await waitFor(() =>
    expect(app.actions.filter((call) => call.url.endsWith("/heartbeat"))).toHaveLength(1),
  );
  await act(() => app.queryClient.refetchQueries({ queryKey: participantKey(USER, ID) }));
  await screen.findByText(app.i18n.t("interview.participant.ended"));
  expect(
    screen.queryByRole("heading", { name: app.i18n.t("interview.participant.accessLost") }),
  ).toBeNull();
  expect(screen.queryByText(app.i18n.t("interview.participant.failed"))).toBeNull();
});

test("a short outage of the interview's reads keeps the workspace, never the error page (#421)", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "active" } });
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  await screen.findByRole("button", { name: "Pausieren" });
  app.setFailing(true);
  await act(() =>
    app.queryClient.refetchQueries({ queryKey: participantKey(USER, ID) }).catch(() => {}),
  );
  // The failed reads reach the page in the next turn (React Query notifies in a macrotask).
  await act(macrotask);
  expect(screen.queryByText(app.i18n.t("interview.participant.failed"))).toBeNull();
  expect(screen.getByRole("button", { name: "Pausieren" })).toBeTruthy();
  app.setFailing(false);
  await act(() => app.queryClient.refetchQueries({ queryKey: participantKey(USER, ID) }));
  expect(screen.getByRole("button", { name: "Pausieren" })).toBeTruthy();
});

test("a malformed participant deep link offers the permitted My Interviews destination", async () => {
  const app = await setup({ url: "/interviews/not-a-session-id" });
  expect(screen.queryByRole("link", { name: "Zur Landschaft" })).toBeNull();
  const back = screen.getByRole("link", { name: "Meine Interviews" });
  await app.user.click(back);
  await screen.findByRole("heading", { level: 1, name: "Meine Interviews" });
  expect(currentPath(app.router)).toBe("/interviews");
  expect(screen.queryByRole("navigation")).toBeNull();
});

test("takeover moves focus from a removed writer action to its read-only explanation", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "active" } });
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  const pause = await screen.findByRole("button", { name: "Pausieren" });
  pause.focus();
  expect(document.activeElement).toBe(pause);
  app.setGeneration(3);
  await act(() => app.queryClient.invalidateQueries({ queryKey: participantKey(USER, ID) }));
  const note = await screen.findByText(/Ein anderes Fenster bearbeitet/);
  expect(document.activeElement).toBe(note.parentElement);
});

test("continuing an existing active session runs the actual moved-main resume check", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "active" } });
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  await screen.findByRole("button", { name: "Pausieren" });
  expect(app.writes().map((call) => call.url)).toEqual([`${PREFIX}/writer`, `${PREFIX}/resume`]);
});

test("a writer conflict after Begin does not claim a duplicate invitation or undo the accepted start", async () => {
  const app = await setup({ writerFailure: "writer_lost" });
  await consent(app);
  await app.user.click(await screen.findByRole("button", { name: "Interview beginnen" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).not.toContain("offenes Interview");
  expect(alert.textContent).toContain("Interviewstand");
  expect(screen.queryByRole("button", { name: "Interview beginnen" })).toBeNull();
});

test("an older omitted activity value stays unknown instead of asserting the interview never started", async () => {
  const { lastParticipantActivityAt: _, ...older } = ROW;
  await setup({
    url: "/interviews",
    row: { ...older, status: "active", lastParticipantActivityAt: undefined },
  });
  await screen.findByText("Vertrieb");
  const { within } = await import("@testing-library/react");
  const cells = within(screen.getByRole("row", { name: /Vertrieb/ })).getAllByRole("cell");
  expect(cells[3]?.textContent).toBe("—");
});

test.each(["cancelled", "expired", "submitted", "submitting"] as const)(
  "terminal metadata masks a cached active session before and after its delayed older poll resolves (%s)",
  async (status) => {
    const app = await setup({ started: true, row: { ...ROW, status: "active" } });
    await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
    await screen.findByRole("button", { name: "Pausieren" });
    const delayed = app.delaySession();
    let pending: Promise<void> | undefined;
    try {
      pending = app.queryClient.invalidateQueries({
        queryKey: [...participantKey(USER, ID), "session"],
      });
      await waitFor(() => expect(delayed.entered()).toBe(true));
      app.metadataStatus(status);
      await act(() =>
        app.queryClient.invalidateQueries({ queryKey: [...participantKey(USER, ID), "metadata"] }),
      );
      // Prove terminal data reached the exact observed cache before diagnosing the rendered view.
      expect(
        app.queryClient.getQueryData<InterviewInvitation>([...participantKey(USER, ID), "metadata"])
          ?.status,
      ).toBe(status);
      await waitFor(() => {
        expect(screen.queryByText("Nur meine gespeicherten Antworten")).toBeNull();
        expect(screen.queryByRole("button", { name: "Pausieren" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Fortsetzen" })).toBeNull();
      });
      delayed.release();
      await act(async () => {
        await pending;
      });
      // The older active response really reached cache; it must still not regain disclosure.
      expect(
        app.queryClient.getQueryData<InterviewSessionResponse>([
          ...participantKey(USER, ID),
          "session",
        ])?.invitation.status,
      ).toBe("active");
      await waitFor(() =>
        expect(screen.queryByText("Nur meine gespeicherten Antworten")).toBeNull(),
      );
    } finally {
      delayed.release();
      await pending;
    }
  },
);

test.each([
  ["de", "Vorschlag #12", "Rückfrage"],
  ["en", "Proposal #12", "Changes requested"],
] as const)(
  "My Interviews marks a readable Rückfrage beside the proposal status (%s)",
  async (locale, label, chip) => {
    await setup({
      url: "/interviews",
      locale,
      row: {
        ...ROW,
        status: "submitted",
        lastParticipantActivityAt: AT,
        proposal: { number: 12, status: "open", changesRequested: true, canRead: true },
      },
    });
    const cell = await screen.findByText(new RegExp(label));
    expect(cell.textContent).toContain(chip);
    // A sent interview's one action leads to its proposal (2026-11-17).
    const view = screen.getByRole("link", {
      name: locale === "de" ? "Vorschlag ansehen" : "View proposal",
    });
    expect(view.getAttribute("href")).toBe(`/interviews/${ROW.id}/proposal`);
    expect(screen.getAllByRole("link", { name: /Interview|Vorschlag|proposal/i })).toHaveLength(1);
  },
);

test.each([
  ["no Rückfrage", { changesRequested: false, canRead: true }],
  ["no read access", { changesRequested: true, canRead: false }],
] as const)("My Interviews shows no Rückfrage chip with %s", async (_, flags) => {
  await setup({
    url: "/interviews",
    row: {
      ...ROW,
      status: "submitted",
      lastParticipantActivityAt: AT,
      proposal: { number: 12, status: "open", ...flags },
    },
  });
  const cell = await screen.findByText(/Vorschlag #12/);
  expect(cell.textContent).not.toContain("Rückfrage");
});

test.each([
  [
    "de",
    ["Abteilung", "Status", "Einladung gültig bis", "Letzte Aktivität", "Aktion"],
    "Eingeladen",
    "22. November 2026",
    "Interview beginnen",
  ],
  [
    "en",
    ["Department", "Status", "Invitation expires", "Last activity", "Action"],
    "Invited",
    "22 November 2026",
    "Begin interview",
  ],
] as const)(
  "My Interviews follows the InterviewAccess design: columns, neutral status chip, long expiry date, primary open (%s)",
  async (locale, headers, status, expires, open) => {
    await setup({ url: "/interviews", locale });
    const link = await screen.findByRole("link", { name: open });
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(
      headers,
    );
    const cells = screen.getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "Vertrieb",
      status,
      expires,
      locale === "de" ? "Noch nicht begonnen" : "Not started",
      open,
    ]);
    expect(cells[2]?.querySelector("time")?.getAttribute("dateTime")).toBe(ROW.expiresAt);
    const chip = screen.getByText(status);
    expect(chip.getAttribute("data-tone")).toBe("neutral");
    expect(link.className).toContain("bg-accent-fill");
  },
);

test.each([
  ["de", "active", "Aktiv", "Laut Installationsfrist"],
  ["de", "paused", "Pausiert", "Laut Installationsfrist"],
  ["en", "active", "Active", "Per installation policy"],
  ["en", "paused", "Paused", "Per installation policy"],
] as const)(
  "My Interviews shows a started interview's expiry by the installation's deadlines, not a date (%s, %s)",
  async (locale, status, chip, text) => {
    await setup({
      url: "/interviews",
      locale,
      row: { ...ROW, status, lastParticipantActivityAt: AT },
    });
    await screen.findByText(chip);
    const cells = screen.getAllByRole("cell");
    expect(cells[1]?.textContent).toBe(chip);
    expect(cells[2]?.textContent).toBe(text);
    expect(cells[2]?.querySelector("time")).toBeNull();
  },
);

test.each([
  ["de", "Laut Installationsfrist", "Entfällt"],
  ["en", "Per installation policy", "Not applicable"],
] as const)(
  "My Interviews shows 'not applicable' as an ended interview's expiry, with and without activity (%s)",
  async (locale, policy, notApplicable) => {
    // An invited, an active and a paused row, then each ended status without and with activity.
    const at = (n: number, status: InterviewInvitation["status"], activity: string | null) => ({
      ...ROW,
      id: `00000000-0000-4000-8000-0000000000${n}`,
      status,
      lastParticipantActivityAt: activity,
    });
    const ended = (["submitted", "cancelled", "expired", "abandoned"] as const).flatMap(
      (status, index) => [at(20 + 2 * index, status, null), at(21 + 2 * index, status, AT)],
    );
    const rows = [at(10, "invited", null), at(11, "active", AT), at(12, "paused", AT), ...ended];
    await setup({ url: "/interviews", locale, rows });
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(rows.length + 1));
    const cells = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelectorAll("td")[2]);
    expect(cells).toHaveLength(rows.length);
    expect(cells[0]?.querySelector("time")?.getAttribute("dateTime")).toBe(ROW.expiresAt);
    expect(cells.slice(1).map((cell) => cell?.textContent)).toEqual([
      policy,
      policy,
      ...ended.map(() => notApplicable),
    ]);
    for (const cell of cells.slice(1)) expect(cell?.querySelector("time")).toBeNull();
  },
);

test.each([
  ["de", "Rückfrage"],
  ["en", "Changes requested"],
] as const)(
  "My Interviews shows the Rückfrage as a neutral chip below the status chip (%s)",
  async (locale, label) => {
    await setup({
      url: "/interviews",
      locale,
      row: {
        ...ROW,
        status: "submitted",
        lastParticipantActivityAt: AT,
        proposal: { number: 12, status: "open", changesRequested: true, canRead: true },
      },
    });
    const chip = await screen.findByText(label);
    expect(chip.getAttribute("data-tone")).toBe("neutral");
    const status = screen.getByText(locale === "de" ? "Gesendet" : "Submitted");
    expect(status.getAttribute("data-tone")).toBe("neutral");
    // The proposal line with the Rückfrage stays below the status, in the same cell.
    expect(status.closest("td")).toBe(chip.closest("td"));
    expect(status.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  },
);

test.each([
  [
    "de",
    "Anna Weber · Ihre Einladungen und Gespräche",
    "Hier stehen Ihre eigenen Einladungen und Gespräche.",
    "Das Öffnen startet noch keine KI-Anfrage. Vor der ersten Antwort sehen Sie den Datenhinweis.",
  ],
  [
    "en",
    "Anna Weber · Your invitations and conversations",
    "Your own invitations and conversations appear here.",
    "Opening the invitation does not start an AI request. You will see the data notice before your first answer.",
  ],
] as const)(
  "My Interviews shows the InterviewAccess design's subtitle, intro line and opening notice (%s)",
  async (locale, subtitle, intro, notice) => {
    await setup({ url: "/interviews", locale });
    const table = await screen.findByRole("table");
    expect(screen.getByText(subtitle)).toBeTruthy();
    // The intro line stands above the table and the opening notice below it, in the same panel.
    const line = screen.getByText(intro);
    const status = screen.getByText(notice);
    expect(status.getAttribute("role")).toBe("status");
    const panel = table.closest("section");
    expect(panel?.contains(line) && panel.contains(status)).toBe(true);
    expect(line.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(table.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  },
);

test.each([
  ["de", "Ihre Einladungen und Gespräche"],
  ["en", "Your invitations and conversations"],
] as const)(
  "My Interviews keeps the subtitle without a name when the IdP gives none (%s)",
  async (locale, subtitle) => {
    await setup({ url: "/interviews", locale, displayName: null });
    await screen.findByRole("table");
    expect(screen.getByText(subtitle)).toBeTruthy();
    expect(screen.queryByText(/ · /)).toBeNull();
  },
);

test.each([
  [
    "de",
    "Heute geht es vor allem um …",
    ["Stammdaten", "Werkzeuge und Excel-Dateien"],
    "Hinweis aus der Einladung: Bitte vor allem die Angebotskalkulation",
  ],
  [
    "en",
    "Today the focus is on …",
    ["Master data", "Tools and spreadsheets"],
    "Note from the invitation: Bitte vor allem die Angebotskalkulation",
  ],
] as const)(
  "the start screen names the invitation's focus before Begin (%s, ADR-0017 2026-11-17)",
  async (locale, heading, areas, note) => {
    await setup({
      locale,
      row: {
        ...ROW,
        focus: {
          areas: ["master-data", "tools-and-spreadsheets"],
          note: "Bitte vor allem die Angebotskalkulation",
        },
      },
    });
    const title = await screen.findByRole("heading", { name: heading });
    const section = title.closest("section");
    if (!section) throw new Error("No focus section");
    expect([...section.querySelectorAll("li")].map((item) => item.textContent)).toEqual(areas);
    expect(screen.getByText(note)).toBeTruthy();
  },
);

test("without a focus the start screen shows none", async () => {
  await setup();
  await screen.findByRole("button", { name: "Interview beginnen" });
  expect(screen.queryByRole("heading", { name: "Heute geht es vor allem um …" })).toBeNull();
});

test("a resume refused while a reply runs keeps this tab's token for the next Fortsetzen", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "paused" }, resumeBusy: true });
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  await screen.findByRole("alert");
  expect(screen.queryByText(/Ein anderes Fenster bearbeitet/)).toBeNull();
  await app.user.click(screen.getByRole("button", { name: "Fortsetzen" }));
  await screen.findByRole("button", { name: "Pausieren" });
  const writers = app.actions.filter((call) => call.url.endsWith("/writer"));
  expect(writers).toHaveLength(2);
  expect(writers[1]?.body).toMatchObject({
    takeover: false,
    writer: { token: "a".repeat(43), generation: 2 },
  });
  expect(screen.queryByText(/Ein anderes Fenster bearbeitet/)).toBeNull();
});

test("a session that has begun is live while the slower metadata still says invited", async () => {
  const app = await setup({ started: true, row: { ...ROW, status: "active" } });
  await screen.findByRole("button", { name: "Fortsetzen" });
  app.metadataStatus("invited");
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: [...participantKey(USER, ID), "metadata"] }),
  );
  await waitFor(() =>
    expect(
      app.queryClient.getQueryData<InterviewInvitation>([...participantKey(USER, ID), "metadata"])
        ?.status,
    ).toBe("invited"),
  );
  expect(screen.queryByText(/Dieses Interview ist beendet/)).toBeNull();
  expect(screen.getByRole("button", { name: "Fortsetzen" })).toBeTruthy();
  expect(screen.getByText("Nur meine gespeicherten Antworten")).toBeTruthy();
});

test("a process interview's start screen names the process and its two passes; the notice and My Interviews name it too (ADR-0017, 2026-12-12)", async () => {
  const process = { process: "process:o2c" as const, processName: "Order-to-Cash" };
  await setup({ row: { ...ROW, ...process } });
  await screen.findByRole("button", { name: "Interview beginnen" });
  expect(screen.getByRole("heading", { name: "Interview zum Prozess Order-to-Cash" })).toBeTruthy();
  expect(screen.getByText(/zuerst Schritt für Schritt mit Ihnen durch/)).toBeTruthy();
  expect(
    screen.getByText(/bei einem Interview zu einem Prozess: dieser Prozess vollständig/),
  ).toBeTruthy();
  cleanup();
  await setup({ url: "/interviews", rows: [{ ...ROW, ...process }] });
  expect(await screen.findByText("Interview zum Prozess Order-to-Cash")).toBeTruthy();
});

test("an interview from documents names them before it begins, and the notice their texts (#579)", async () => {
  const documents = [
    { document: "document:vertrieb.a" as const, name: "Auftrag anlegen" },
    { document: "document:vertrieb.weg" as const, name: null },
  ];
  await setup({ row: { ...ROW, documents } });
  await screen.findByRole("button", { name: "Interview beginnen" });
  const heading = screen.getByRole("heading", { name: "Diese Anleitungen liest der Assistent" });
  expect(heading.parentElement?.textContent).toContain("Auftrag anlegen");
  expect(heading.parentElement?.textContent).toContain("Eine Anleitung, die es nicht mehr gibt");
  expect(
    screen.getByText(/bei einem Interview zu Anleitungen: die vollständigen Texte/),
  ).toBeTruthy();
  // An older server sends no sizes: the names only, no choice.
  expect(within(heading.parentElement as HTMLElement).queryByRole("checkbox")).toBeNull();
  cleanup();
  await setup({ url: "/interviews", rows: [{ ...ROW, documents }] });
  expect(await screen.findByText("Interview zu 2 Anleitungen")).toBeTruthy();
});

test("the person leaves a document out before the interview begins; texts that grew too long wait for it (#579)", async () => {
  const documents = [
    { document: "document:vertrieb.a" as const, name: "Auftrag anlegen", bytes: 60_000 },
    { document: "document:vertrieb.b" as const, name: "Auftrag freigeben", bytes: 60_000 },
    { document: "document:vertrieb.weg" as const, name: null, bytes: null },
  ];
  const app = await setup({ row: { ...ROW, documents } });
  const begin = await screen.findByRole("button", { name: "Interview beginnen" });
  const box = (name: RegExp) => screen.getByRole<HTMLInputElement>("checkbox", { name });
  await app.user.click(box(/Ich habe die Hinweise gelesen/));
  expect(screen.getByRole("alert").textContent).toBe(
    "Die Texte sind seit der Einladung gewachsen und zusammen zu lang (120 von 100 KB). Lassen Sie eine Anleitung weg, gekürzt wird nichts.",
  );
  expect(begin).toHaveProperty("disabled", true);
  const gone = box(/Eine Anleitung, die es nicht mehr gibt/);
  expect([gone.checked, gone.disabled]).toEqual([false, true]);
  await app.user.click(box(/Auftrag anlegen/));
  expect(screen.queryByRole("alert")).toBeNull();
  await app.user.click(begin);
  await waitFor(() =>
    expect(app.actions.find(({ url }) => url.endsWith("/begin"))?.body).toMatchObject({
      noticeVersion: "8",
      documents: ["document:vertrieb.b"],
    }),
  );
});

test("a process main no longer has promises no walk through it (#426)", async () => {
  await setup({ row: { ...ROW, process: "process:o2c", processName: null } });
  await screen.findByRole("button", { name: "Interview beginnen" });
  expect(
    screen.getByRole("heading", {
      name: "Interview zu einem Prozess, der nicht mehr im Hauptstand ist",
    }),
  ).toBeTruthy();
  expect(screen.queryByText(/zuerst Schritt für Schritt mit Ihnen durch/)).toBeNull();
  expect(screen.getByText("Das Interview umfasst stattdessen die ganze Abteilung.")).toBeTruthy();
});

test("a department interview's start screen names no process", async () => {
  await setup();
  await screen.findByRole("button", { name: "Interview beginnen" });
  expect(screen.queryByText(/Interview zum Prozess/)).toBeNull();
});
