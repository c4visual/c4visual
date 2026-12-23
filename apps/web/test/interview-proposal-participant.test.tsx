import type { ProposalComment, ProposalDetail } from "@c4visual/api-contract";
import { act, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { interviewReviewFixture } from "../e2e/support/interview-review";
import { avatarColour } from "../src/components/ui/avatar";
import { participantKey } from "../src/features/interviews/participant-queries";
import { apiCalls, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";

const ID = "00000000-0000-4000-8000-000000000010";
const USER = "00000000-0000-4000-8000-000000000001";
const URL = `/api/v1/interviews/${ID}/proposal`;
const AT = "2026-11-08T12:00:00.000Z";
async function setup(locale: "de" | "en" = "de") {
  let blocked = false;
  let detail: ProposalDetail = {
    ...proposal(10, {
      createdBy: { id: USER, displayName: "Anna" },
      origin: "interview",
      reviewState: "changes_requested",
    }),
    description: "",
    events: [],
  };
  let comments: ProposalComment[] = [
    {
      id: "q1",
      proposal: 10,
      author: { id: "expert", displayName: "Thomas Wagner" },
      body: "Welche Rolle prüft die Bestellung?",
      requestsChanges: true,
      createdAt: AT,
      editedAt: null,
      deletedAt: null,
    },
  ];
  const writes: unknown[] = [];
  const app = await renderApp({
    url: `/interviews/${ID}/proposal`,
    locale,
    session: session({ user: { id: USER, displayName: "Anna" }, role: null, aiAvailable: false }),
    routes: (request) => {
      if (request.url === "/api/v1/proposals/10/interview")
        return blocked
          ? json(403, { code: "forbidden", message: "forbidden" })
          : json(200, interviewReviewFixture());
      if (request.url !== URL && request.url !== `${URL}/comments`) return undefined;
      if (blocked) return json(403, { code: "forbidden", message: "forbidden" });
      if (request.method === "GET") return json(200, request.url === URL ? detail : { comments });
      writes.push(request.body);
      const answer: ProposalComment = {
        id: "reply",
        proposal: 10,
        author: { id: USER, displayName: "Anna" },
        body: (request.body as { body: string }).body,
        requestsChanges: false,
        createdAt: AT,
        editedAt: null,
        deletedAt: null,
      };
      comments = [...comments, answer];
      const { reviewState: _, ...reset } = detail;
      detail = reset;
      return json(201, answer);
    },
  });
  return {
    ...app,
    writes,
    revoke: () => {
      blocked = true;
    },
  };
}

test.each(["de", "en"] as const)(
  "roleless submitted invitee reads/replies only through scoped endpoints while AI is off (%s)",
  async (locale) => {
    const app = await setup(locale);
    await screen.findByText("Welche Rolle prüft die Bestellung?");
    expect(screen.queryByRole("navigation")).toBeNull();
    // The same avatar as everywhere: Thomas Wagner's initials in the colour of the name.
    const avatar = document.querySelector<HTMLElement>("article [data-avatar]");
    expect([avatar?.textContent, avatar?.dataset.avatar]).toEqual([
      "TW",
      avatarColour("Thomas Wagner"),
    ]);
    // ADR-0017: after submit only an Expert (IT) amends the proposal's files, never a Key User.
    const note = screen.getByText(
      locale === "de"
        ? "Sie können hier lesen und antworten. Dateiänderungen übernimmt die IT. Das Interview wird dadurch nicht wieder geöffnet."
        : "You can read and reply here. IT makes file changes. Replying does not reopen the interview.",
    );
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).not.toMatch(/Key[- ]User/);
    expect(
      screen.queryByRole("button", { name: /Vorschlag ändern|Change proposal|Übernehmen|Merge/ }),
    ).toBeNull();
    const box = screen.getByRole("textbox", { name: locale === "de" ? "Antwort" : "Reply" });
    await app.user.type(box, "Die Einkaufsleitung prüft.");
    await app.user.click(
      screen.getByRole("button", { name: locale === "de" ? "Antwort senden" : "Send reply" }),
    );
    await screen.findByText("Die Einkaufsleitung prüft.");
    expect(app.writes).toEqual([{ body: "Die Einkaufsleitung prüft." }]);
    const scopedProjection = "GET /api/v1/proposals/10/interview";
    expect(apiCalls(app.fetchMock)).toContain(scopedProjection);
    // This exact session-owner projection is not an ordinary proposal/model query.
    expect(
      apiCalls(app.fetchMock).some(
        (call) => /\/api\/v1\/(refs|proposals)/.test(call) && call !== scopedProjection,
      ),
    ).toBe(false);
    expect(screen.queryByText(/Ihre Antwort beendet|Your reply ends/)).toBeNull();
  },
);

test("closure/revocation removes cached thread, proposal title and composer", async () => {
  const app = await setup();
  await screen.findByText("Welche Rolle prüft die Bestellung?");
  await app.user.type(screen.getByRole("textbox", { name: "Antwort" }), "Unsaved private reply");
  app.revoke();
  await act(() => app.queryClient.invalidateQueries({ queryKey: participantKey(USER, ID) }));
  await screen.findByText(/Das Gespräch ist hier nicht verfügbar/);
  expect(screen.queryByText("Welche Rolle prüft die Bestellung?")).toBeNull();
  expect(screen.queryByText("Vorschlag 10")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  await waitFor(() =>
    expect(app.queryClient.getQueryData([...participantKey(USER, ID), "comments"])).toBeUndefined(),
  );
});

test("403 transfers focus only from the removed focused reply form to its outcome explanation", async () => {
  const app = await setup();
  await screen.findByText("Welche Rolle prüft die Bestellung?");
  const textarea = screen.getByRole("textbox", { name: "Antwort" });
  await app.user.type(textarea, "My unfinished reply");
  expect(document.activeElement).toBe(textarea);
  app.revoke();
  await act(() => app.queryClient.invalidateQueries({ queryKey: participantKey(USER, ID) }));
  const note = await screen.findByText(/Das Gespräch ist hier nicht verfügbar/);
  expect(document.activeElement).toBe(note.closest("section")?.parentElement);
  expect(screen.queryByRole("textbox")).toBeNull();
});
