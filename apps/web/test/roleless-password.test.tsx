import type { InterviewInvitation } from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { apiCalls, currentPath, json, renderApp, session } from "./helpers";

const PERSON = session({
  user: { id: "00000000-0000-4000-8000-000000000001", displayName: "Anna Weber" },
  role: null,
  localAccount: true,
});
const INVITATION: InterviewInvitation = {
  id: "00000000-0000-4000-8000-000000000010",
  userId: PERSON.user.id,
  department: "org:vertrieb",
  departmentName: "Vertrieb",
  status: "invited",
  invitedBy: null,
  createdAt: "2026-11-08T12:00:00.000Z",
  updatedAt: "2026-11-08T12:00:00.000Z",
  expiresAt: "2026-11-22T12:00:00.000Z",
  lastParticipantActivityAt: null,
  proposal: null,
};

/** Identity-only pages must not ask for company data or an interview grant. */
function expectPrivate(calls: readonly string[]) {
  expect(
    calls.filter((call) =>
      /\/api\/v1\/(refs|proposals|interview-invitations|admin)(?:[/?]|$)/.test(call),
    ),
  ).toEqual([]);
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByRole("group", { name: /^(Ansichtsmodus|View mode)$/ })).toBeNull();
}

test.each([false, true])(
  "the local roleless account menu works with an interview grant: %s",
  async (granted) => {
    const app = await renderApp({
      url: "/interviews",
      session: { ...PERSON, aiAvailable: granted },
      routes: ({ url }) =>
        new URL(url, "http://local").pathname === "/api/v1/interviews"
          ? json(200, { items: granted ? [INVITATION] : [], nextCursor: null })
          : undefined,
    });
    await screen.findByRole("heading", { level: 1, name: "Meine Interviews" });
    if (granted) await screen.findByRole("cell", { name: "Vertrieb" });
    else await screen.findByText(app.i18n.t("shell.noAccess.description"));
    const trigger = await screen.findByRole("button", { name: /^\S+ – Angemeldet als / });
    trigger.focus();
    await app.user.keyboard("{Enter}");
    const link = within(await screen.findByRole("menu")).getByRole("menuitem", {
      name: "Passwort ändern",
    });
    expect(link.getAttribute("href")).toBe("/interviews/password");
    await app.user.click(link);
    await screen.findByLabelText("Aktuelles Passwort");
    expect(currentPath(app.router)).toBe("/interviews/password");
    expectPrivate(apiCalls(app.fetchMock));
  },
);

test("a roleless local account changes its own password directly without an interview lookup", async () => {
  const bodies: unknown[] = [];
  const app = await renderApp({
    url: "/interviews/password",
    session: PERSON,
    locale: "en",
    routes: ({ url, body }) => {
      if (url !== "/api/v1/account/password") return undefined;
      bodies.push(body);
      return new Response(null, { status: 204 });
    },
  });
  await app.user.type(await screen.findByLabelText("Current password"), "my previous password");
  await app.user.type(screen.getByLabelText("New password"), "four new words today");
  await app.user.type(screen.getByLabelText("Repeat new password"), "four new words today");
  await app.user.click(screen.getByRole("button", { name: "Change password" }));
  await screen.findByText("Password changed. Your other sessions were ended.");
  expect(bodies).toEqual([
    { currentPassword: "my previous password", newPassword: "four new words today" },
  ]);
  for (const label of ["Current password", "New password", "Repeat new password"]) {
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe("");
  }
  expect(currentPath(app.router)).toBe("/interviews/password");
  expect(apiCalls(app.fetchMock).some((call) => /\/api\/v1\/interviews/.test(call))).toBe(false);
  expectPrivate(apiCalls(app.fetchMock));
});

test.each([false, undefined])(
  "a nonlocal roleless identity has no password form or menu entry (%s)",
  async (localAccount) => {
    const app = await renderApp({
      url: "/interviews/password",
      session: { ...PERSON, localAccount },
    });
    await screen.findByText(/wird nicht in C4visual verwaltet/);
    expect(screen.queryByLabelText("Aktuelles Passwort")).toBeNull();
    const trigger = await screen.findByRole("button", { name: /^\S+ – Angemeldet als / });
    trigger.focus();
    await app.user.keyboard("{Enter}");
    expect(
      within(await screen.findByRole("menu")).queryByRole("menuitem", { name: "Passwort ändern" }),
    ).toBeNull();
    expectPrivate(apiCalls(app.fetchMock));
  },
);

test("the existing account route still requires a company role", async () => {
  const app = await renderApp({ url: "/account/password", session: PERSON });
  await screen.findByRole("heading", { name: app.i18n.t("shell.noAccess.title") });
  expect(screen.queryByLabelText("Aktuelles Passwort")).toBeNull();
  expectPrivate(apiCalls(app.fetchMock));
});

test("the participant password route still requires a signed-in identity", async () => {
  const app = await renderApp({ url: "/interviews/password", session: null });
  await screen.findByRole("button", { name: /^Anmelden$/ });
  expect(currentPath(app.router)).toBe("/login");
  expect(app.router.state.location.search).toMatchObject({ returnTo: "/interviews/password" });
  expect(screen.queryByLabelText("Aktuelles Passwort")).toBeNull();
  expectPrivate(apiCalls(app.fetchMock));
});
