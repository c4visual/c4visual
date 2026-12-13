import type {
  InterviewInvitation,
  PendingInterviewInvitation,
  Session,
} from "@c4visual/api-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import {
  canStartInterview,
  interviewExpiry,
  interviewNextStep,
  isRevocableInvitation,
  knownAccountLabel,
  knownAccountLabels,
} from "../src/features/interviews/invitations";
import { invitationListQuery, knownInterviewUsersQuery } from "../src/features/interviews/queries";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiFixture,
  type ApiRequest,
  apiCalls,
  json,
  pasteInto,
  renderApp,
  session,
} from "./helpers";
import { INTERVIEW_NOTICE as NOTICE, INTERVIEW_STARTED as STARTED } from "./interview-fixtures";

const PAGE = "/r/main/review/interviews";
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EXPERT = session({
  role: "expert",
  aiAvailable: true,
  user: { id: UUID(99), displayName: "Expert" },
});
const KEYUSER = session({
  role: "keyuser",
  aiAvailable: true,
  departments: ["org:vertrieb"],
  user: { id: UUID(1), displayName: "Known person" },
});
const CREATED = "2026-11-08T12:00:00.000Z";
const EXPIRES = "2026-11-22T12:00:00.000Z";
const ACTIVITY = "2026-11-08T10:45:00.000Z";
const USERS = [
  { id: UUID(1), displayName: "Anna Weber", login: "anna.weber@example.com" },
  { id: UUID(2), displayName: null, login: null },
  { id: UUID(3), displayName: null, login: null },
];
function invitation(
  n = 10,
  userId = UUID(1),
  status: InterviewInvitation["status"] = "invited",
): InterviewInvitation {
  return {
    id: UUID(n),
    userId,
    department: "org:vertrieb",
    status,
    invitedBy: UUID(99),
    createdAt: CREATED,
    updatedAt: CREATED,
    expiresAt: EXPIRES,
  };
}
function pendingInvitation(
  n: number,
  email: string,
  department: `org:${string}` = "org:vertrieb",
): PendingInterviewInvitation {
  return {
    id: UUID(n),
    email,
    department,
    invitedBy: UUID(99),
    createdAt: CREATED,
    expiresAt: EXPIRES,
    focus: null,
  };
}
async function setup(
  options: {
    readonly person?: Session;
    readonly locale?: "de" | "en";
    readonly url?: string;
    readonly rows?: readonly InterviewInvitation[];
    readonly listSecondPage?: boolean;
    readonly usersSecondPage?: boolean;
    readonly createError?: string;
    readonly cancelError?: string;
    readonly startCreated?: boolean;
    readonly startOthers?: number;
    readonly mine?: readonly InterviewInvitation[];
    readonly reply?: ApiFixture["routes"];
    readonly pending?: readonly PendingInterviewInvitation[];
    readonly pendingError?: "known_account" | "pending_exists";
  } = {},
) {
  let rows = [...(options.rows ?? [invitation()])];
  let pending = [...(options.pending ?? [])];
  const calls: ApiRequest[] = [];
  const workspace = {
    result: await compiledExample(),
    files: EXAMPLE_FILES,
    commit: EXAMPLE_COMMIT,
  };
  const app = await renderApp({
    url: options.url ?? PAGE,
    session: options.person ?? EXPERT,
    locale: options.locale ?? "de",
    workspace,
    routes: async (request) => {
      const custom = await options.reply?.(request);
      if (custom !== undefined) return custom;
      const parsed = new URL(request.url, "http://test.local");
      if (!parsed.pathname.startsWith("/api/v1/interview")) return undefined;
      calls.push(request);
      if (parsed.pathname.endsWith("/users"))
        return json(200, {
          users: options.usersSecondPage
            ? parsed.searchParams.has("cursor")
              ? USERS.slice(1)
              : USERS.slice(0, 1)
            : USERS,
          nextCursor:
            options.usersSecondPage && !parsed.searchParams.has("cursor") ? UUID(1) : null,
        });
      if (parsed.pathname === "/api/v1/interview-invitations/pending" && request.method === "GET")
        return json(200, { items: pending, nextCursor: null });
      if (
        parsed.pathname === "/api/v1/interview-invitations/pending" &&
        request.method === "POST"
      ) {
        const body = request.body as { email: string; department: `org:${string}` };
        if (options.pendingError)
          return json(409, {
            code: "conflict",
            message: "internal detail must not be shown",
            details:
              options.pendingError === "known_account"
                ? { reason: "known_account", userId: UUID(2) }
                : { reason: "pending_exists" },
          });
        const row = pendingInvitation(40, body.email.trim().toLowerCase(), body.department);
        pending = [...pending, row];
        return json(201, { invitation: row });
      }
      if (parsed.pathname.startsWith("/api/v1/interview-invitations/pending/")) {
        const id = parsed.pathname.split("/").at(-1);
        pending = pending.filter((row) => row.id !== id);
        return new Response(null, { status: 204 });
      }
      if (parsed.pathname === "/api/v1/interview-invitations" && request.method === "GET")
        return json(200, {
          items:
            options.listSecondPage && !parsed.searchParams.has("cursor")
              ? rows.slice(0, 1)
              : options.listSecondPage
                ? rows.slice(1)
                : rows,
          nextCursor:
            options.listSecondPage && !parsed.searchParams.has("cursor")
              ? (rows[0]?.id ?? null)
              : null,
        });
      if (parsed.pathname === "/api/v1/interview-invitations" && request.method === "POST") {
        if (options.createError)
          return json(
            options.createError === "conflict"
              ? 409
              : options.createError === "forbidden"
                ? 403
                : options.createError === "not_found"
                  ? 404
                  : 503,
            { code: options.createError, message: "internal detail must not be shown" },
          );
        const body = request.body as { userId: string; department: `org:${string}` };
        const row = { ...invitation(20, body.userId), department: body.department };
        rows = [...rows, row];
        return json(201, { invitation: row, otherOpenInterviews: 1 });
      }
      if (parsed.pathname.endsWith("/cancel")) {
        if (options.cancelError)
          return json(options.cancelError === "conflict" ? 409 : 403, {
            code: options.cancelError,
            message: "internal detail must not be shown",
          });
        const id = parsed.pathname.split("/").at(-2);
        const row = rows.find((item) => item.id === id);
        if (!row) return json(404, { code: "not_found", message: "gone" });
        const cancelled = { ...row, status: "cancelled" as const };
        rows = rows.map((item) => (item.id === id ? cancelled : item));
        return json(200, cancelled);
      }
      if (parsed.pathname === "/api/v1/interviews" && request.method === "GET")
        return json(200, { items: options.mine ?? [], nextCursor: null });
      if (parsed.pathname === "/api/v1/interviews" && request.method === "POST")
        return json(200, {
          invitation: invitation(30, UUID(1), "paused"),
          otherOpenInterviews: options.startOthers ?? 2,
          created: options.startCreated ?? false,
        });
      return undefined;
    },
  });
  return { ...app, calls };
}

test.each(["expert", "admin"] as const)(
  "%s manages known-account invitations and revokes with real server-shaped responses",
  async (role) => {
    const app = await setup({
      person: { ...EXPERT, role },
      rows: [{ ...invitation(10, UUID(1), "paused"), lastParticipantActivityAt: ACTIVITY }],
    });
    expect(await screen.findByRole("heading", { name: "Interviews", level: 1 })).toBeTruthy();
    const existingRow = await screen.findByRole("row", { name: /Anna Weber/ });
    expect(screen.getByRole("columnheader", { name: "Letzte Aktivität" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Aktualisiert" })).toBeNull();
    // A started (paused) row shows the installation's deadlines instead of a date.
    expect([...existingRow.querySelectorAll("time")].map((time) => time.dateTime)).toEqual([
      ACTIVITY,
    ]);
    expect(within(existingRow).getByText("Laut Installationsfrist")).toBeTruthy();
    expect(existingRow.querySelector(`time[datetime="${CREATED}"]`)).toBeNull();
    await app.user.click(screen.getByRole("button", { name: "Einladen" }));
    const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
    const options = within(within(dialog).getByLabelText("Person")).getAllByRole("option");
    // The picker names a person with a human disambiguator, never the account id (2026-11-17).
    expect(options.map((item) => item.textContent)).toEqual([
      "Bekanntes Konto wählen",
      "Anna Weber · anna.weber@example.com",
      "Unbenanntes Konto",
      "Unbenanntes Konto (2)",
    ]);
    expect(options.some((item) => /[0-9a-f]{8}-[0-9a-f]{4}/.test(item.textContent ?? ""))).toBe(
      false,
    );
    await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(2));
    await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
    const send = within(dialog).getByRole("button", { name: "Einladen" });
    expect(send.parentElement?.className).toContain("border-t");
    await app.user.click(send);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/Einladung für Unbenanntes Konto/)).toBeTruthy();
    expect(screen.getByText(/läuft 1 weiteres Interview/)).toBeTruthy();
    expect(
      app.calls.filter(
        (call) => call.method === "POST" && call.url.endsWith("interview-invitations"),
      ),
    ).toHaveLength(1);
    const row = await screen.findByRole("row", { name: /Unbenanntes Konto/ });
    await app.user.click(within(row).getByRole("button", { name: "Widerrufen" }));
    const revoke = await screen.findByRole("dialog", { name: "Einladung widerrufen?" });
    expect(within(revoke).getByText(/Unabhängig vergebene Rollen/)).toBeTruthy();
    await app.user.click(within(revoke).getByRole("button", { name: "Widerrufen" }));
    expect(await screen.findByText("Der Zugang zu diesem Interview wurde beendet.")).toBeTruthy();
    expect(
      within(await screen.findByRole("row", { name: /Unbenanntes Konto/ })).queryByRole("button", {
        name: "Widerrufen",
      }),
    ).toBeNull();
  },
);

test.each(["viewer", "keyuser"] as const)(
  "direct invitation page denies %s and sends no management requests",
  async (role) => {
    const app = await setup({ person: { ...EXPERT, role } });
    expect(
      await screen.findByText("Einladungen verwalten nur Experten und Administratoren."),
    ).toBeTruthy();
    expect(app.calls).toEqual([]);
    expect(screen.queryByRole("button", { name: "Einladen" })).toBeNull();
  },
);

test("AI-off keeps invitation management/cancel reachable and hides new invitation controls", async () => {
  const app = await setup({ person: { ...EXPERT, aiAvailable: false } });
  const row = await screen.findByRole("row", { name: /Anna Weber/ });
  expect(screen.queryByRole("button", { name: "Einladen" })).toBeNull();
  expect(within(row).getByRole("button", { name: "Widerrufen" }).hasAttribute("disabled")).toBe(
    false,
  );
  expect(screen.getByText(/Bestehende Einladungen können Sie weiterhin verwalten/)).toBeTruthy();
  expect(app.calls.every((call) => call.method === "GET")).toBe(true);
});

test.each(["conflict", "not_found", "service_unavailable"])(
  "creation shows %s without clearing the chosen account/department or claiming success",
  async (code) => {
    const app = await setup({ createError: code });
    await app.user.click(await screen.findByRole("button", { name: "Einladen" }));
    const dialog = await screen.findByRole("dialog");
    await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(1));
    await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
    await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).not.toContain("internal detail");
    expect((within(dialog).getByLabelText("Person") as HTMLSelectElement).value).toBe(UUID(1));
    expect((within(dialog).getByLabelText("Abteilung") as HTMLSelectElement).value).toBe(
      "org:vertrieb",
    );
    expect(screen.queryByText(/Einladung für.*erstellt/)).toBeNull();
  },
);

test("pagination is explicit and bounded for invitations and known accounts", async () => {
  const app = await setup({
    listSecondPage: true,
    usersSecondPage: true,
    rows: [invitation(), invitation(11, UUID(2), "expired")],
  });
  await screen.findByRole("row", { name: /Anna Weber/ });
  expect(app.calls.filter((call) => call.url.includes("cursor="))).toHaveLength(0);
  await app.user.click(screen.getByRole("button", { name: "Weitere Interviews laden" }));
  await screen.findByRole("row", { name: /Abgelaufen/ });
  expect(screen.queryByRole("button", { name: "Weitere Interviews laden" })).toBeNull();
  await app.user.click(screen.getByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByRole("option", { name: /Unbenanntes Konto/ })).toBeNull();
  await app.user.click(within(dialog).getByRole("button", { name: "Weitere Konten laden" }));
  expect(await within(dialog).findByRole("option", { name: "Unbenanntes Konto (2)" })).toBeTruthy();
  expect(
    app.calls
      .filter((call) => call.method === "GET")
      .every((call) => new URL(call.url, "http://test").searchParams.get("limit") === "50"),
  ).toBe(true);
});

test("state-changed revoke stays open and never claims access ended", async () => {
  const app = await setup({ cancelError: "conflict" });
  await app.user.click(
    within(await screen.findByRole("row", { name: /Anna Weber/ })).getByRole("button", {
      name: "Widerrufen",
    }),
  );
  const dialog = await screen.findByRole("dialog");
  await app.user.click(within(dialog).getByRole("button", { name: "Widerrufen" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain(
    "Der Zugang wurde nicht widerrufen",
  );
  expect(screen.queryByText("Der Zugang zu diesem Interview wurde beendet.")).toBeNull();
});

test("scoped main KeyUser start preserves the actual duplicate/count notice and opens the real participant route", async () => {
  const app = await setup({
    person: KEYUSER,
    url: "/r/main/my-area?department=org:vertrieb",
    reply: (request) => {
      const path = new URL(request.url, "http://local").pathname;
      const row = { ...invitation(30, UUID(1), "paused"), departmentName: "Vertrieb" };
      if (path === `/api/v1/interviews/${row.id}/participation`) return json(200, row);
      if (path === `/api/v1/interviews/${row.id}`)
        return json(200, {
          invitation: row,
          session: STARTED,
          aiAvailable: true,
          dataNotice: NOTICE,
        });
      return undefined;
    },
  });
  // No open interview yet: the one action is „Interview beginnen“ (2026-11-17).
  expect(screen.queryByRole("link", { name: /Interview/ })).toBeNull();
  await app.user.click(await screen.findByRole("button", { name: "Interview beginnen" }));
  expect(await screen.findByText(/Ihr bereits vorhandenes Interview wurde gefunden/)).toBeTruthy();
  expect(screen.getByText(/laufen 2 weitere Interviews/)).toBeTruthy();
  const posts = app.calls.filter((call) => call.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0]?.body).toEqual({ department: "org:vertrieb" });
  expect(app.router.state.location.pathname).toBe("/r/main/my-area");
  // The paused interview offers one action, and no second start.
  expect(screen.queryByRole("button", { name: "Interview beginnen" })).toBeNull();
  await app.user.click(screen.getByRole("link", { name: "Interview fortsetzen" }));
  await screen.findByText(/Dieses Interview ist nur lesbar/);
  expect(app.router.state.location.pathname).toBe(`/interviews/${UUID(30)}`);
  expect(apiCalls(app.fetchMock).some((call) => /anthropic|messages|count_tokens/.test(call))).toBe(
    false,
  );
});

test.each([
  ["invited", "Interview beginnen", `/interviews/${UUID(30)}`],
  ["active", "Interview fortsetzen", `/interviews/${UUID(30)}`],
  ["confirmed", "Interview fortsetzen", `/interviews/${UUID(30)}`],
] as const)(
  "Mein Bereich offers an own %s interview one action, %s, and no second start (2026-11-17)",
  async (status, label, href) => {
    await setup({
      person: KEYUSER,
      url: "/r/main/my-area?department=org:vertrieb",
      mine: [{ ...invitation(30, UUID(1), status), departmentName: "Vertrieb" }],
    });
    const link = await screen.findByRole("link", { name: label });
    expect(link.getAttribute("href")).toBe(href);
    const panel = link.closest("section") ?? document.body;
    expect(within(panel as HTMLElement).queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("link", { name: "Interview öffnen" })).toBeNull();
  },
);

test("Mein Bereich's „Interview beginnen“ goes straight in when nobody else is interviewed (2026-11-17)", async () => {
  const app = await setup({
    person: KEYUSER,
    url: "/r/main/my-area?department=org:vertrieb",
    startOthers: 0,
    startCreated: true,
    reply: (request) => {
      const path = new URL(request.url, "http://local").pathname;
      const row = { ...invitation(30, UUID(1), "paused"), departmentName: "Vertrieb" };
      if (path === `/api/v1/interviews/${row.id}/participation`) return json(200, row);
      if (path === `/api/v1/interviews/${row.id}`)
        return json(200, {
          invitation: row,
          session: STARTED,
          aiAvailable: true,
          dataNotice: NOTICE,
        });
      return undefined;
    },
  });
  await app.user.click(await screen.findByRole("button", { name: "Interview beginnen" }));
  await waitFor(() => expect(app.router.state.location.pathname).toBe(`/interviews/${UUID(30)}`));
});

test("English invitation labels and main-only navigation follow actual locale/route", async () => {
  const app = await setup({
    locale: "en",
    url: "/r/scenario%2Ferp-2027/review/interviews",
    rows: [{ ...invitation(10, UUID(1), "paused"), lastParticipantActivityAt: ACTIVITY }],
  });
  expect(await screen.findByRole("heading", { name: "Interviews", level: 1 })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Last activity" })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "Updated" })).toBeNull();
  const row = await screen.findByRole("row", { name: /Anna Weber/ });
  // A started interview no longer shows its invitation's expiry.
  expect([...row.querySelectorAll("time")].map((time) => time.dateTime)).toEqual([ACTIVITY]);
  expect(row.querySelector(`time[datetime="${CREATED}"]`)).toBeNull();
  expect(app.router.state.location.pathname).toBe("/r/main/review/interviews");
  await app.user.click(screen.getByRole("button", { name: "Invite" }));
  const dialog = await screen.findByRole("dialog", { name: "Invite to an interview" });
  // The rule below the department select (ADR-0017, update 2026-12-12).
  expect(
    within(dialog).getByText(
      "Only departments of the main state (main) can be invited. A new department gets there through the role mapping, the spreadsheet import, the editor or git.",
    ),
  ).toBeTruthy();
});

test.each([
  ["de", "Gültig bis", "22. November 2026"],
  ["en", "Expires", "22 November 2026"],
] as const)(
  "the invitations table shows the expiry as the InterviewAccess design's long date, without a time (%s)",
  async (locale, header, expires) => {
    await setup({ locale });
    const row = await screen.findByRole("row", { name: /Anna Weber/ });
    const headers = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(
      locale === "de"
        ? ["Person", "Abteilung", "Status", "Gültig bis", "Letzte Aktivität", "Aktion"]
        : ["Person", "Department", "Status", "Expires", "Last activity", "Action"],
    );
    const cell = within(row).getAllByRole("cell")[headers.indexOf(header)];
    expect(cell?.textContent).toBe(expires);
    expect(cell?.querySelector("time")?.dateTime).toBe(EXPIRES);
  },
);

test.each([
  ["de", "Gültig bis", "active", "Laut Installationsfrist"],
  ["de", "Gültig bis", "paused", "Laut Installationsfrist"],
  ["en", "Expires", "active", "Per installation policy"],
  ["en", "Expires", "paused", "Per installation policy"],
] as const)(
  "a started interview's expiry cell reads as the InterviewAccess design's paused row, not a date (%s, %s)",
  async (locale, header, status, text) => {
    await setup({
      locale,
      rows: [
        invitation(10, UUID(1)),
        { ...invitation(11, UUID(2), status), lastParticipantActivityAt: ACTIVITY },
      ],
    });
    const invited = await screen.findByRole("row", { name: /Anna Weber/ });
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    const started = rows.find((row) => row !== invited);
    const headers = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    const column = headers.indexOf(header);
    expect(within(invited).getAllByRole("cell")[column]?.querySelector("time")?.dateTime).toBe(
      EXPIRES,
    );
    const cell = started && within(started).getAllByRole("cell")[column];
    expect(cell?.textContent).toBe(text);
    expect(cell?.querySelector("time")).toBeNull();
  },
);

const ENDED = ["submitted", "cancelled", "expired", "abandoned"] as const;
test.each([
  ["de", "Gültig bis", "Laut Installationsfrist", "Entfällt"],
  ["en", "Expires", "Per installation policy", "Not applicable"],
] as const)(
  "an ended interview's expiry cell reads 'not applicable', with and without activity (%s)",
  async (locale, header, policy, notApplicable) => {
    // One table: an invited, an active and a paused row, then each ended status without and
    // with participant activity. The list keeps the server's order.
    const open = [
      invitation(10, UUID(1)),
      { ...invitation(11, UUID(1), "active"), lastParticipantActivityAt: ACTIVITY },
      { ...invitation(12, UUID(1), "paused"), lastParticipantActivityAt: ACTIVITY },
    ];
    const ended = ENDED.flatMap((status, index) => [
      { ...invitation(20 + 2 * index, UUID(1), status), lastParticipantActivityAt: null },
      { ...invitation(21 + 2 * index, UUID(1), status), lastParticipantActivityAt: ACTIVITY },
    ]);
    await setup({ locale, rows: [...open, ...ended] });
    await screen.findAllByRole("row", { name: /Anna Weber/ });
    const column = screen
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent)
      .indexOf(header);
    const cells = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[column]);
    expect(cells).toHaveLength(open.length + ended.length);
    expect(cells[0]?.querySelector("time")?.dateTime).toBe(EXPIRES);
    expect(cells.slice(1).map((cell) => cell?.textContent)).toEqual([
      policy,
      policy,
      ...ended.map(() => notApplicable),
    ]);
    for (const cell of cells.slice(1)) expect(cell?.querySelector("time")).toBeNull();
  },
);

test("entry predicates enforce availability/ref/audience and own scope independently of hidden controls", () => {
  expect(canStartInterview(KEYUSER, "org:vertrieb", "main", "keyuser")).toBe(true);
  for (const [person, department, ref, audience] of [
    [{ ...KEYUSER, aiAvailable: false }, "org:vertrieb", "main", "keyuser"],
    [KEYUSER, "org:einkauf", "main", "keyuser"],
    [KEYUSER, "org:vertrieb", "scenario/test", "keyuser"],
    [KEYUSER, "org:vertrieb", "main", "management"],
    [{ ...KEYUSER, role: "viewer" }, "org:vertrieb", "main", "keyuser"],
  ] as const)
    expect(canStartInterview(person, department, ref, audience)).toBe(false);
});

test("known accounts read as name and login, never as their account id (2026-11-17)", () => {
  const markus = { id: UUID(1), displayName: "Markus Becker", login: "m.becker@example.com" };
  expect(knownAccountLabel(markus, "Unnamed", true)).toBe("Markus Becker · m.becker@example.com");
  expect(knownAccountLabel(markus, "Unnamed")).toBe("Markus Becker");
  expect(knownAccountLabel({ id: UUID(9), displayName: "admin", login: "Admin" }, "U", true)).toBe(
    "admin",
  );
  expect(knownAccountLabel({ id: UUID(2), displayName: " ", login: "lager" }, "Unnamed")).toBe(
    "lager",
  );
  const labels = knownAccountLabels(
    [
      markus,
      { id: UUID(2), displayName: "Markus Becker", login: null },
      { id: UUID(3), displayName: "Markus Becker", login: null },
      { id: UUID(4), displayName: null, login: null },
      { id: UUID(5), displayName: null },
    ],
    "Unnamed",
  );
  expect([...labels.values()]).toEqual([
    "Markus Becker · m.becker@example.com",
    "Markus Becker",
    "Markus Becker (2)",
    "Unnamed",
    "Unnamed (2)",
  ]);
  for (const label of labels.values()) expect(label).not.toContain(UUID(1).slice(0, 8));
});

test("an own interview has one next step per state (2026-11-17)", () => {
  const at = (
    status: InterviewInvitation["status"],
    proposal?: InterviewInvitation["proposal"],
  ) => ({ status, proposal });
  expect(interviewNextStep(at("invited"))).toBe("begin");
  for (const status of ["active", "paused", "confirmed", "submitting"] as const)
    expect(interviewNextStep(at(status))).toBe("resume");
  const proposal = { number: 7, status: "open", changesRequested: false, canRead: true } as const;
  expect(interviewNextStep(at("submitted", proposal))).toBe("viewProposal");
  expect(interviewNextStep(at("submitted", { ...proposal, canRead: false }))).toBe("view");
  expect(interviewNextStep(at("submitted"))).toBe("view");
  for (const status of ["cancelled", "expired", "abandoned"] as const)
    expect(interviewNextStep(at(status))).toBe("view");
});

test("isRevocableInvitation: an unstarted invitation counts until it expires, a started one whatever its date", () => {
  const now = Date.parse(CREATED);
  const at = (status: InterviewInvitation["status"], expiresAt: string) => ({
    ...invitation(10, UUID(1), status),
    expiresAt,
  });
  const past = "2026-11-08T11:59:59.999Z";
  expect(isRevocableInvitation(at("invited", EXPIRES), now)).toBe(true);
  expect(isRevocableInvitation(at("invited", past), now)).toBe(false);
  expect(isRevocableInvitation(at("invited", CREATED), now)).toBe(false);
  for (const status of ["active", "paused", "confirmed"] as const)
    expect(isRevocableInvitation(at(status, past), now)).toBe(true);
  for (const status of ["submitting", "submitted", "cancelled", "expired", "abandoned"] as const)
    expect(isRevocableInvitation(at(status, EXPIRES), now)).toBe(false);
});

test("interviewExpiry: a date while invited, the installation's deadlines once begun, none once ended", () => {
  const at = (
    status: InterviewInvitation["status"],
    lastParticipantActivityAt?: string | null,
  ) => ({ ...invitation(10, UUID(1), status), lastParticipantActivityAt });
  for (const activity of [undefined, null, ACTIVITY]) {
    expect(interviewExpiry(at("invited", activity))).toBe("date");
    for (const status of ["active", "paused", "confirmed", "submitting"] as const)
      expect(interviewExpiry(at(status, activity))).toBe("installationPolicy");
    for (const status of ["submitted", "cancelled", "expired", "abandoned"] as const)
      expect(interviewExpiry(at(status, activity))).toBe("notApplicable");
  }
});

test.each([
  ["/r/main/my-area?department=org:einkauf", KEYUSER],
  ["/r/scenario%2Ferp-2027/my-area?department=org:vertrieb", KEYUSER],
  ["/r/main/my-area?department=org:vertrieb", { ...KEYUSER, aiAvailable: false }],
] as const)(
  "actual page %s withholds an unavailable/out-of-scope start and issues no interview request",
  async (url, person) => {
    const app = await setup({ url, person });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: "Interview beginnen" })).toBeNull();
    expect(app.calls).toEqual([]);
  },
);

test("missing selection focuses the first invalid field without sending an invitation", async () => {
  const app = await setup();
  await app.user.click(await screen.findByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog");
  // Below the department select: only main's departments can be invited, and how one gets there
  // (ADR-0017, update 2026-12-12).
  const rule = within(dialog).getByText(
    /^Nur Abteilungen des Hauptstands \(main\) lassen sich einladen\./,
  );
  expect(rule.textContent).toContain("Rollen-Zuordnung, den Tabellen-Import, den Editor oder git");
  expect(within(dialog).getByLabelText("Abteilung").getAttribute("aria-describedby")).toBe(rule.id);
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  expect(await within(dialog).findByRole("alert")).toBeTruthy();
  expect(document.activeElement).toBe(within(dialog).getByLabelText("Person"));
  expect(app.calls.some((call) => call.method === "POST")).toBe(false);
});

test.each(["list", "people"] as const)(
  "permission loss on a loaded %s refetch removes cached rows, pickers and actions and reloads the session",
  async (source) => {
    let denied = false;
    const app = await setup({
      reply: (request) =>
        denied &&
        request.method === "GET" &&
        new URL(request.url, "http://test").pathname ===
          (source === "list"
            ? "/api/v1/interview-invitations"
            : "/api/v1/interview-invitations/users")
          ? json(403, { code: "forbidden", message: "PRIVATE_PERMISSION_MESSAGE" })
          : undefined,
    });
    await screen.findByRole("row", { name: /Anna Weber/ });
    await app.user.click(screen.getByRole("button", { name: "Einladen" }));
    await screen.findByRole("dialog");
    const before = apiCalls(app.fetchMock).filter((call) => call === "GET /api/v1/identity").length;
    denied = true;
    await act(() =>
      app.queryClient.invalidateQueries({
        queryKey: (source === "list" ? invitationListQuery : knownInterviewUsersQuery)(
          EXPERT.user.id,
        ).queryKey,
      }),
    );
    await screen.findByText("Einladungen verwalten nur Experten und Administratoren.");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Einladen" })).toBeNull();
    expect(screen.queryByText(/Anna Weber|PRIVATE_PERMISSION_MESSAGE/)).toBeNull();
    await waitFor(() =>
      expect(
        apiCalls(app.fetchMock).filter((call) => call === "GET /api/v1/identity").length,
      ).toBeGreaterThan(before),
    );
  },
);

test.each(["create", "cancel"] as const)(
  "permission loss during %s removes the open dialog and cached table even when the session response is still stale",
  async (kind) => {
    const app = await setup(
      kind === "create" ? { createError: "forbidden" } : { cancelError: "forbidden" },
    );
    const row = await screen.findByRole("row", { name: /Anna Weber/ });
    const before = apiCalls(app.fetchMock).filter((call) => call === "GET /api/v1/identity").length;
    if (kind === "create") await app.user.click(screen.getByRole("button", { name: "Einladen" }));
    else await app.user.click(within(row).getByRole("button", { name: "Widerrufen" }));
    const dialog = await screen.findByRole("dialog");
    if (kind === "create") {
      await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(1));
      await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
    }
    await app.user.click(
      within(dialog).getByRole("button", { name: kind === "create" ? "Einladen" : "Widerrufen" }),
    );
    await screen.findByText("Einladungen verwalten nur Experten und Administratoren.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Einladen" })).toBeNull();
    expect(screen.queryByText(/erstellt|wurde beendet/)).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(
        document.activeElement?.contains(
          screen.getByRole("heading", { name: "Interviews", level: 1 }),
        ),
      ).toBe(true);
    });
    await waitFor(() =>
      expect(
        apiCalls(app.fetchMock).filter((call) => call === "GET /api/v1/identity").length,
      ).toBeGreaterThan(before),
    );
  },
);

test("own start permission loss withholds cached status and reloads the session", async () => {
  const app = await setup({
    person: KEYUSER,
    url: "/r/main/my-area?department=org:vertrieb",
    reply: (request) =>
      request.method === "POST" && request.url === "/api/v1/interviews"
        ? json(403, { code: "forbidden", message: "PRIVATE_PERMISSION_MESSAGE" })
        : undefined,
  });
  const action = await screen.findByRole("button", { name: "Interview beginnen" });
  const before = apiCalls(app.fetchMock).filter((call) => call === "GET /api/v1/identity").length;
  await app.user.click(action);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Interview beginnen" })).toBeNull(),
  );
  expect(screen.queryByText(/PRIVATE_PERMISSION_MESSAGE|Interview wurde gefunden/)).toBeNull();
  await waitFor(() =>
    expect(
      apiCalls(app.fetchMock).filter((call) => call === "GET /api/v1/identity").length,
    ).toBeGreaterThan(before),
  );
});

test.each(["Back", "Escape"] as const)(
  "dialog restores connected invitation and revoke openers after %s",
  async (method) => {
    const app = await setup();
    const invite = await screen.findByRole("button", { name: "Einladen" });
    const row = await screen.findByRole("row", { name: /Anna Weber/ });
    const revoke = within(row).getByRole("button", { name: "Widerrufen" });
    for (const opener of [invite, revoke]) {
      await app.user.click(opener);
      const dialog = await screen.findByRole("dialog");
      if (method === "Back")
        await app.user.click(within(dialog).getByRole("button", { name: "Zurück" }));
      else await app.user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(opener));
    }
  },
);

test("account lookup not on the first picker page stays unresolved until the real named account is loaded", async () => {
  const named = { id: UUID(2), displayName: "Named second-page account", login: null };
  const app = await setup({
    rows: [invitation(10, named.id)],
    reply: (request) => {
      const url = new URL(request.url, "http://test");
      return url.pathname.endsWith("/interview-invitations/users")
        ? json(200, {
            users: url.searchParams.has("cursor") ? [named] : USERS.slice(0, 1),
            nextCursor: url.searchParams.has("cursor") ? null : UUID(1),
          })
        : undefined;
    },
  });
  const row = await screen.findByRole("row", { name: /Konto \(Name nicht geladen\)/ });
  expect(row.textContent).not.toContain(named.id);
  expect(row.textContent).not.toContain("Unbenanntes Konto");
  await app.user.click(screen.getByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog");
  await app.user.click(within(dialog).getByRole("button", { name: "Weitere Konten laden" }));
  await within(dialog).findByRole("option", { name: new RegExp(named.displayName) });
  await app.user.click(within(dialog).getByRole("button", { name: "Zurück" }));
  expect(await screen.findByRole("row", { name: new RegExp(named.displayName) })).toBeTruthy();
});

test.each(["pending", "failed"] as const)(
  "department lookup %s is unresolved rather than falsely removed from main",
  async (state) => {
    let resolve!: (value: Response | undefined) => void;
    const wait = new Promise<Response | undefined>((done) => {
      resolve = done;
    });
    const app = await setup({
      rows: [{ ...invitation(), department: "org:unresolved" }],
      reply: (request) =>
        request.url === "/api/v1/refs/main/model"
          ? state === "pending"
            ? wait
            : json(500, { code: "internal_error", message: "PRIVATE_COMPILE_MESSAGE" })
          : undefined,
    });
    try {
      const row = await screen.findByRole("row", { name: /Anna Weber/ });
      expect(row.textContent).toContain("Abteilung (org:unresolved)");
      expect(row.textContent).not.toContain("Nicht mehr im Hauptstand");
      if (state === "failed")
        await screen.findByText("Namen oder Abteilungen konnten nicht vollständig geladen werden.");
    } finally {
      await act(async () => {
        resolve(undefined);
      });
    }
    if (state === "pending")
      expect(await screen.findByText("Nicht mehr im Hauptstand: org:unresolved")).toBeTruthy();
    app.queryClient.clear();
  },
);

test("the invitation's focus: chips and a note are sent, a note over 500 characters is refused first, the list shows it (ADR-0017, 2026-11-17)", async () => {
  const app = await setup();
  await app.user.click(await screen.findByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(1));
  await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  const chips = within(within(dialog).getByRole("group", { name: "Schwerpunkt" })).getAllByRole(
    "button",
  );
  expect(chips.map((chip) => chip.textContent)).toEqual([
    "Prozesse prüfen",
    "Stammdaten",
    "Systeme",
    "Werkzeuge und Excel-Dateien",
    "Rollen und Personen",
    "Fähigkeiten",
    "Kennzahlen und Berichte",
    "Prozesskette und Übergaben",
  ]);
  expect(chips.every((chip) => chip.getAttribute("aria-pressed") === "false")).toBe(true);
  const roles = within(dialog).getByRole("button", { name: "Rollen und Personen" });
  await app.user.click(roles);
  expect(roles.getAttribute("aria-pressed")).toBe("true");
  expect(
    within(dialog).getByText(/Kompetenzen einzelner Personen kann das Modell nicht/),
  ).toBeTruthy();
  // Chosen in another order, sent in the contract's order.
  await app.user.click(within(dialog).getByRole("button", { name: "Werkzeuge und Excel-Dateien" }));
  const note = within(dialog).getByRole("textbox", { name: "Hinweis zum Schwerpunkt (optional)" });
  await app.user.click(note);
  await app.user.paste("x".repeat(501));
  expect(within(dialog).getByText("Zu lang: höchstens 500 Zeichen.")).toBeTruthy();
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  expect(note.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(note);
  const posts = () =>
    app.calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("interview-invitations"),
    );
  expect(posts()).toEqual([]);
  await app.user.clear(note);
  await app.user.paste("  Bitte vor allem die Angebotskalkulation ");
  expect(within(dialog).getByText("39 von 500 Zeichen")).toBeTruthy();
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.body).toEqual({
    userId: UUID(1),
    department: "org:vertrieb",
    focus: {
      areas: ["tools-and-spreadsheets", "roles-and-people"],
      note: "Bitte vor allem die Angebotskalkulation",
    },
  });
});

test("without an area or a note the invitation sends no focus, and a row with one shows it compactly", async () => {
  const focus = { areas: ["master-data" as const], note: "Materialstamm und Excel-Listen" };
  const app = await setup({ rows: [{ ...invitation(), focus }] });
  const row = await screen.findByRole("row", { name: /Anna Weber/ });
  expect(within(row).getByText("Stammdaten")).toBeTruthy();
  expect(within(row).getByText("Materialstamm und Excel-Listen").getAttribute("title")).toBe(
    "Materialstamm und Excel-Listen",
  );
  await app.user.click(screen.getByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(2));
  await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  await app.user.click(
    within(dialog).getByRole("textbox", { name: "Hinweis zum Schwerpunkt (optional)" }),
  );
  await app.user.paste("   ");
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  await waitFor(() =>
    expect(
      app.calls.filter(
        (call) => call.method === "POST" && call.url.endsWith("interview-invitations"),
      ),
    ).toHaveLength(1),
  );
  expect(
    app.calls.find((call) => call.method === "POST" && call.url.endsWith("interview-invitations"))
      ?.body,
  ).toEqual({ userId: UUID(2), department: "org:vertrieb" });
});

test("an Expert invites an email address that has not signed in, sees it wait and revokes it (ADR-0017, 2026-12-10)", async () => {
  const app = await setup({ rows: [] });
  await app.user.click(await screen.findByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  await app.user.click(within(dialog).getByRole("radio", { name: "E-Mail-Adresse" }));
  const address = within(dialog).getByLabelText("E-Mail-Adresse der Firmenanmeldung");
  await pasteInto(app.user, address, "kein-at-zeichen");
  await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  expect(within(dialog).getByRole("alert").textContent).toContain("gültige E-Mail-Adresse");
  expect(document.activeElement).toBe(address);
  expect(app.calls.some((call) => call.url.endsWith("/pending") && call.method === "POST")).toBe(
    false,
  );
  await app.user.clear(address);
  await pasteInto(app.user, address, "Anna.Berg@Example.com");
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const post = app.calls.find((call) => call.url.endsWith("/pending") && call.method === "POST");
  expect(post?.body).toEqual({ email: "Anna.Berg@Example.com", department: "org:vertrieb" });

  // C4visual sends no mail: the Expert gets a text with the link to My Interviews.
  expect(await screen.findByText(/wartet auf die erste Anmeldung/)).toBeTruthy();
  const text = screen.getByLabelText("Text für die eingeladene Person") as HTMLTextAreaElement;
  expect(text.value).toContain(`${window.location.origin}/interviews`);
  expect(text.value).toContain("Meine Interviews");

  const panel = (
    await screen.findByRole("heading", { name: "Warten auf erste Anmeldung" })
  ).closest("section") as HTMLElement;
  const row = within(panel).getByRole("row", { name: /anna\.berg@example\.com/ });
  expect(within(row).getByText("Wartet auf Anmeldung")).toBeTruthy();
  await app.user.click(within(row).getByRole("button", { name: "Widerrufen" }));
  const revoke = await screen.findByRole("dialog", { name: "Einladung widerrufen?" });
  expect(revoke.textContent).toContain("anna.berg@example.com");
  await app.user.click(within(revoke).getByRole("button", { name: "Widerrufen" }));
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Warten auf erste Anmeldung" })).toBeNull(),
  );
  expect(
    app.calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/pending/${UUID(40)}`)),
  ).toBe(true);
});

test("an address of a known account switches the dialog to that account; a waiting one is named (ADR-0017, 2026-12-10)", async () => {
  const known = await setup({ rows: [], pendingError: "known_account" });
  await known.user.click(await screen.findByRole("button", { name: "Einladen" }));
  let dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  await known.user.click(within(dialog).getByRole("radio", { name: "E-Mail-Adresse" }));
  await pasteInto(
    known.user,
    within(dialog).getByLabelText("E-Mail-Adresse der Firmenanmeldung"),
    "anna@example.com",
  );
  await known.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  await known.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  expect(await within(dialog).findByText(/unter Bekanntes Konto gewählt/)).toBeTruthy();
  expect(
    (within(dialog).getByRole("radio", { name: "Bekanntes Konto" }) as HTMLInputElement).checked,
  ).toBe(true);
  expect((within(dialog).getByLabelText("Person") as HTMLSelectElement).value).toBe(UUID(2));
  known.unmount();

  const waiting = await setup({ rows: [], pendingError: "pending_exists" });
  await waiting.user.click(await screen.findByRole("button", { name: "Einladen" }));
  dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  await waiting.user.click(within(dialog).getByRole("radio", { name: "E-Mail-Adresse" }));
  await pasteInto(
    waiting.user,
    within(dialog).getByLabelText("E-Mail-Adresse der Firmenanmeldung"),
    "ben@example.com",
  );
  await waiting.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  await waiting.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain(
    "wartet in dieser Abteilung bereits",
  );
});

test("with email notifications on, the dialog and the note say an invitation email goes out (ADR-0036, 2026-12-11)", async () => {
  const app = await setup({ rows: [], person: { ...EXPERT, mail: true } });
  await app.user.click(await screen.findByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  expect(dialog.textContent).toContain("Einladungs-E-Mail mit dem Link zu Meine Interviews");
  expect(dialog.textContent).not.toContain("versendet keine E-Mail");
  await app.user.click(within(dialog).getByRole("radio", { name: "E-Mail-Adresse" }));
  await pasteInto(
    app.user,
    within(dialog).getByLabelText("E-Mail-Adresse der Firmenanmeldung"),
    "anna.berg@example.com",
  );
  await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  expect(await screen.findByText(/Sie können diesen Text auch selbst schicken/)).toBeTruthy();
});

test("a process interview: the „Prozess“ select offers the department's active processes, sends the key and the list names it (ADR-0017, 2026-12-12)", async () => {
  const app = await setup({
    rows: [
      { ...invitation(), process: "process:o2c", processName: "Order-to-Cash" },
      { ...invitation(11, UUID(2)), process: "process:weg", processName: null },
    ],
  });
  const row = await screen.findByRole("row", { name: /Anna Weber/ });
  expect(within(row).getByText("Interview zum Prozess Order-to-Cash")).toBeTruthy();
  expect(
    screen.getByText("Interview zu einem Prozess, der nicht mehr im Hauptstand ist"),
  ).toBeTruthy();
  await app.user.click(screen.getByRole("button", { name: "Einladen" }));
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  // No department, no process select.
  expect(within(dialog).queryByLabelText("Prozess (optional)")).toBeNull();
  await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(1));
  await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  const select = within(dialog).getByLabelText("Prozess (optional)");
  // The archived „Auftragsannahme per Fax“ is not offered.
  expect(
    within(select)
      .getAllByRole("option")
      .map((item) => item.textContent),
  ).toEqual(["Ganze Abteilung", "Order-to-Cash"]);
  await app.user.selectOptions(select, "process:o2c");
  // Another department leaves no process of the first chosen.
  await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:einkauf");
  expect((within(dialog).getByLabelText("Prozess (optional)") as HTMLSelectElement).value).toBe("");
  await app.user.selectOptions(within(dialog).getByLabelText("Abteilung"), "org:vertrieb");
  await app.user.selectOptions(within(dialog).getByLabelText("Prozess (optional)"), "process:o2c");
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  await waitFor(() =>
    expect(
      app.calls.filter(
        (call) => call.method === "POST" && call.url.endsWith("interview-invitations"),
      ),
    ).toHaveLength(1),
  );
  expect(
    app.calls.find((call) => call.method === "POST" && call.url.endsWith("interview-invitations"))
      ?.body,
  ).toEqual({ userId: UUID(1), department: "org:vertrieb", process: "process:o2c" });
});

test("the deep link opens the invite dialog with the department and the process filled in (ADR-0017, 2026-12-12)", async () => {
  const app = await setup({ url: `${PAGE}?inviteProcess=process%3Ao2c` });
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  // The process alone names its department.
  expect((within(dialog).getByLabelText("Abteilung") as HTMLSelectElement).value).toBe(
    "org:vertrieb",
  );
  expect((within(dialog).getByLabelText("Prozess (optional)") as HTMLSelectElement).value).toBe(
    "process:o2c",
  );
  // The address no longer opens it: a reload or Back does not invite twice.
  await waitFor(() => expect(app.router.state.location.search).toEqual({}));
  await app.user.click(within(dialog).getByRole("button", { name: "Zurück" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("a linked process no longer offered falls back to the whole department, with a note (#426)", async () => {
  const app = await setup({
    url: `${PAGE}?inviteDepartment=org%3Avertrieb&inviteProcess=process%3Aauftrag_fax`,
  });
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  // The archived process is not offered: the select shows „Ganze Abteilung“ and says why.
  expect((within(dialog).getByLabelText("Prozess (optional)") as HTMLSelectElement).value).toBe("");
  expect(dialog.querySelector("[data-invite-process-gone]")?.textContent).toBe(
    "Der verlinkte Prozess wird nicht mehr angeboten: Er ist archiviert oder nicht mehr im Hauptstand. Die Einladung gilt der ganzen Abteilung, oder Sie wählen einen anderen Prozess.",
  );
  await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(1));
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  await waitFor(() =>
    expect(
      app.calls.find((call) => call.method === "POST" && call.url.endsWith("interview-invitations"))
        ?.body,
    ).toEqual({ userId: UUID(1), department: "org:vertrieb" }),
  );
  expect(within(dialog).queryByText(/gehört im Hauptstand nicht zu dieser Abteilung/)).toBeNull();
});

test("a refused process names why: archived or not the department's (ADR-0017, 2026-12-12)", async () => {
  const app = await setup({
    url: `${PAGE}?inviteDepartment=org%3Avertrieb&inviteProcess=process%3Ao2c`,
    reply: async (request) =>
      request.method === "POST" && request.url.endsWith("/api/v1/interview-invitations")
        ? json(404, {
            code: "not_found",
            message: "internal detail must not be shown",
            details: { reason: "process_archived" },
          })
        : undefined,
  });
  const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  await app.user.selectOptions(within(dialog).getByLabelText("Person"), UUID(1));
  await app.user.click(within(dialog).getByRole("button", { name: "Einladen" }));
  expect(
    await within(dialog).findByText(/Der Prozess ist archiviert. Zu ihm wird kein Interview/),
  ).toBeTruthy();
});
