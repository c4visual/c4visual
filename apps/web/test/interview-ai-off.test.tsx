// "With AI disabled or no API key, no AI UI is shown"; ADR-0017: "Without
// an API key the feature is hidden". The last tests pin its exceptions (role-less participants,
// revocable invitations).
import type { InterviewInvitation, Session } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { initials } from "../src/components/shell/user-avatar";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { INTERVIEW_NOTICE } from "./interview-fixtures";
import { page, proposalRoutes } from "./proposal-fixtures";
import { reviewRoutes } from "./review-fixtures";

const USER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-11-08T12:00:00.000Z";
const FUTURE = new Date(Date.now() + 14 * 86_400_000).toISOString();
const PAST = new Date(Date.now() - 86_400_000).toISOString();

function invitation(
  n: number,
  status: InterviewInvitation["status"],
  expiresAt = FUTURE,
): InterviewInvitation {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    userId: USER,
    department: "org:vertrieb",
    departmentName: "Vertrieb",
    status,
    invitedBy: null,
    createdAt: AT,
    updatedAt: AT,
    expiresAt,
    lastParticipantActivityAt: null,
    proposal: null,
  };
}

/** Role-less participants have no workspace shell; their account menu sits on My Interviews. */
async function accountMenu(person: Session) {
  const app = await renderApp({
    session: person,
    ...(person.role === null && {
      url: "/interviews",
      routes: (request: ApiRequest) =>
        new URL(request.url, "http://local").pathname === "/api/v1/interviews"
          ? json(200, { items: [], nextCursor: null })
          : undefined,
    }),
  });
  const name = person.user.displayName ?? "";
  await app.user.click(
    await screen.findByRole("button", { name: `${initials(name)} – Angemeldet als ${name}` }),
  );
  return screen.findByRole("menu");
}

test("AI off: a viewer's account menu offers no 'Meine Interviews' entry", async () => {
  const menu = await accountMenu(
    session({ user: { id: "u1", displayName: "Dirk Mertens" }, aiAvailable: false }),
  );
  expect(within(menu).queryByRole("menuitem", { name: /Meine Interviews/ })).toBeNull();
  expect(within(menu).getByRole("menuitem", { name: /API-Tokens/ })).toBeTruthy();
});

test.each([
  ["AI available, a viewer", { aiAvailable: true }],
  ["AI off, a role-less participant", { aiAvailable: false, role: null }],
] as const)("%s: the account menu offers 'Meine Interviews'", async (_name, overrides) => {
  const menu = await accountMenu(
    session({ user: { id: USER, displayName: "Anna Weber" }, ...overrides }),
  );
  expect(within(menu).getByRole("menuitem", { name: /Meine Interviews/ })).toBeTruthy();
});

/** Prüfung for an Expert; `rows` pages of the invitation list (null: the list is not served). */
async function review(aiAvailable: boolean, rows: InterviewInvitation[][] | null = []) {
  const proposals = proposalRoutes(() => page([]));
  const reviewApi = reviewRoutes();
  const listed: string[] = [];
  await renderApp({
    url: "/r/main/review",
    session: session({ role: "expert", aiAvailable }),
    routes: (request: ApiRequest) => {
      const url = new URL(request.url, "http://local");
      if (url.pathname === "/api/v1/interview-invitations" && rows !== null) {
        const cursor = url.searchParams.get("cursor");
        listed.push(cursor ?? "first");
        const index = cursor === null ? 0 : Number(cursor.slice(-2));
        return json(200, {
          items: rows[index] ?? [],
          nextCursor:
            index + 1 < rows.length
              ? `00000000-0000-4000-8000-0000000000${String(index + 1).padStart(2, "0")}`
              : null,
        });
      }
      return proposals.routes(request) ?? reviewApi(request);
    },
  });
  await screen.findByRole("button", { name: /^Vorschläge/ });
  return listed;
}

test("AI off: Prüfung offers Experts no 'Interviews' tab", async () => {
  await review(false);
  expect(screen.queryByRole("button", { name: "Interviews" })).toBeNull();
});

test("AI off: Prüfung offers no 'Interviews' tab when every invitation has ended or expired", async () => {
  const listed = await review(false, [
    [invitation(20, "submitted"), invitation(21, "cancelled")],
    [invitation(22, "expired"), invitation(23, "invited", PAST)],
  ]);
  await waitFor(() => expect(listed).toEqual(["first", expect.any(String)]));
  expect(screen.queryByRole("button", { name: "Interviews" })).toBeNull();
});

test("AI off: Prüfung keeps 'Interviews' while an open invitation can still be revoked", async () => {
  const listed = await review(false, [[invitation(20, "submitted")], [invitation(21, "paused")]]);
  await screen.findByRole("button", { name: "Interviews" });
  expect(listed).toHaveLength(2);
});

test("AI available: Prüfung offers Experts the 'Interviews' tab without reading invitations", async () => {
  const listed = await review(true);
  expect(screen.getByRole("button", { name: "Interviews" })).toBeTruthy();
  expect(listed).toEqual([]);
});

test("AI off: an invitation deep link shows the unavailable state, not a Begin control (InterviewAccess design)", async () => {
  const row = invitation(10, "invited");
  const app = await renderApp({
    url: `/interviews/${row.id}`,
    session: session({
      user: { id: USER, displayName: "Anna Weber" },
      role: null,
      aiAvailable: false,
    }),
    routes: (request) => {
      const path = new URL(request.url, "http://local").pathname;
      if (path === `/api/v1/interviews/${row.id}/participation`) return json(200, row);
      if (path === `/api/v1/interviews/${row.id}`)
        return json(200, {
          invitation: row,
          session: null,
          aiAvailable: false,
          dataNotice: INTERVIEW_NOTICE,
        });
      return undefined;
    },
  });
  await screen.findByRole("heading", { name: "Interview derzeit nicht verfügbar" });
  expect(screen.getByText(/für diese Installation nicht verfügbar/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Interview beginnen" })).toBeNull();
  expect(screen.queryByText(/Anthropic/)).toBeNull();
  const link = screen.getByRole("link", { name: "Zu meinen Interviews" });
  expect(link.getAttribute("href")).toBe("/interviews");
  expect(app.router.state.location.pathname).toBe(`/interviews/${row.id}`);
});
