// The proposals of one Word import in the review list (#564): the filter its mail opens, the marks, and accepting several
// in one go.
import type { MergeImportProposalsRequest, ProposalListItem } from "@c4visual/api-contract";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { IMPORT_MARKS } from "../src/features/proposals/queries";
import { sessionQuery } from "../src/lib/api";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { page, proposal, proposalRoutes } from "./proposal-fixtures";
import { reviewRoutes } from "./review-fixtures";
import { holds, macrotask, shown } from "./settle";

const IMPORT = "00000000-0000-4000-8000-000000000001";
const item = (number: number, more: Partial<ProposalListItem> = {}) =>
  proposal(number, {
    title: `Dokumente ${number}`,
    origin: "import",
    import: IMPORT,
    documentsOnly: true,
    approval: {
      by: "department",
      department: "org:vertrieb",
      allowed: true,
      approves: { departments: [], catalog: true },
    },
    ...more,
  });
const LIST = [
  item(21),
  item(22),
  item(23),
  item(24, { documentsOnly: undefined, title: "Mit einer Rolle" }),
  item(25, { status: "merged", documentsOnly: undefined }),
];

function app(
  answer: (request: MergeImportProposalsRequest, call: number) => Response | Promise<Response>,
  role: "expert" | "keyuser" = "expert",
  url = `/r/main/review?import=${IMPORT}`,
  list = LIST,
) {
  const merges: MergeImportProposalsRequest[] = [];
  const lists: string[] = [];
  const proposals = proposalRoutes(() => page(list));
  const review = reviewRoutes();
  return renderApp({
    url,
    session: session({ role, departments: role === "keyuser" ? ["org:vertrieb"] : [] }),
    routes: (request: ApiRequest) => {
      if (request.url === "/api/v1/proposals/merge-import") {
        const body = request.body as MergeImportProposalsRequest;
        merges.push(body);
        return answer(body, merges.length);
      }
      if (request.url.startsWith("/api/v1/proposals?")) lists.push(request.url);
      return proposals.routes(request) ?? review(request);
    },
  }).then((rendered) => ({
    ...rendered,
    merges,
    lists,
  }));
}

const merged = (numbers: number[]) => numbers.map((number) => ({ number, commit: "c".repeat(40) }));

describe("the proposals of one Word import", () => {
  test("the link shows all of them, whoever opens it, and says what the list is", async () => {
    const { lists, user } = await app(() => json(500, {}), "keyuser");
    await shown(() => screen.queryByText("Vorschläge eines Word-Imports"));
    expect(new URL(lists[0] ?? "", "http://x").searchParams.toString()).toBe(
      new URLSearchParams({ import: IMPORT, limit: "100", sort: "updated" }).toString(),
    );
    const row = within(
      (await screen.findByRole("link", { name: "Dokumente 21" })).closest("tr") as HTMLElement,
    );
    expect(row.getByText("Word-Import")).toBeDefined();
    // Accepting is for Experts.
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Alle Vorschläge zeigen" }));
    await holds(() => lists.length > 1);
    expect(lists.at(-1)).not.toContain("import=");
    expect(screen.queryByText("Vorschläge eines Word-Imports")).toBeNull();
  });

  test("marked ones are accepted after one question; what stays open says why", async () => {
    const { merges, user } = await app((_, call) =>
      json(
        200,
        call === 1
          ? {
              merged: merged([21]),
              refused: [
                {
                  number: 22,
                  error: {
                    code: "merge_conflict",
                    message: "x",
                    details: { conflicts: [{ path: "a.c4v", kind: "content" }] },
                  },
                },
              ],
              waiting: [23],
            }
          : { merged: merged([23]), refused: [], waiting: [] },
      ),
    );
    await screen.findByRole("link", { name: "Dokumente 21" });
    // Nothing to mark on one that holds more, or that is closed.
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    expect(screen.queryByRole("checkbox", { name: "Vorschlag #24 markieren" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /^Alle markieren/ }));
    await user.click(screen.getByRole("button", { name: "3 Vorschläge übernehmen" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "3 Vorschläge in main übernehmen?" }),
    );
    // What an Expert's word means for the department's texts (ADR-0049 §7).
    expect(
      dialog.getByText(/^Über neuen Texten von Vertrieb steht danach „Übernommen von /),
    ).toBeDefined();
    // Enter on the button in the list accepts nothing yet.
    await waitFor(() =>
      expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Abbrechen" })),
    );
    expect(merges).toEqual([]);
    await user.click(dialog.getByRole("button", { name: "Übernehmen" }));
    await shown(() => screen.queryByText("2 Vorschläge übernommen."));
    expect(merges.map(({ proposals }) => proposals.map(({ number }) => number))).toEqual([
      [21, 22, 23],
      [23],
    ]);
    expect(merges[0]).toEqual({
      import: IMPORT,
      proposals: LIST.slice(0, 3).map(({ number, head }) => ({ number, expectedHead: head })),
    });
    expect(screen.getByText(/Er steht im Konflikt mit main/).textContent).toContain("#22");
  });

  test("nothing is said to be taken over where the server records the viewer's word as the department's", async () => {
    const approves = { departments: ["org:vertrieb" as const], catalog: true };
    const { user } = await app(() => json(500, {}), "expert", undefined, [
      item(21, {
        approval: { by: "department", department: "org:vertrieb", allowed: true, approves },
      }),
    ]);
    await user.click(await screen.findByRole("checkbox", { name: "Vorschlag #21 markieren" }));
    await user.click(screen.getByRole("button", { name: "1 Vorschlag übernehmen" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Übernehmen" })).toBeDefined();
    expect(dialog.queryByText(/steht danach „Übernommen von /)).toBeNull();
  });

  test("a broken connection says what was done and keeps the rest marked", async () => {
    const { user } = await app((_, call) =>
      call === 1
        ? json(200, { merged: merged([21]), refused: [], waiting: [22] })
        : Promise.reject(new TypeError("connection lost")),
    );
    await screen.findByRole("link", { name: "Dokumente 21" });
    for (const number of [21, 22])
      await user.click(screen.getByRole("checkbox", { name: `Vorschlag #${number} markieren` }));
    await user.click(screen.getByRole("button", { name: "2 Vorschläge übernehmen" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Übernehmen" }),
    );
    await shown(() => screen.queryByText(/Verbindung zum Server ist abgebrochen/));
    expect(screen.getByText("1 Vorschlag übernommen.")).toBeDefined();
    const box = (number: number) =>
      screen.getByRole<HTMLInputElement>("checkbox", { name: `Vorschlag #${number} markieren` });
    expect([21, 22, 23].map((number) => box(number).checked)).toEqual([false, true, false]);
    // The keyboard goes on from the result.
    expect(document.activeElement?.textContent).toContain("1 Vorschlag übernommen.");
  });

  test("a refusal of the whole request is no broken connection", async () => {
    const { user } = await app(() => json(403, { code: "forbidden", message: "x" }));
    await screen.findByRole("link", { name: "Dokumente 21" });
    await user.click(screen.getByRole("checkbox", { name: "Vorschlag #21 markieren" }));
    await user.click(screen.getByRole("button", { name: "1 Vorschlag übernehmen" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Übernehmen" }),
    );
    await shown(() => screen.queryByText("Dafür fehlen Ihnen die Rechte."));
    expect(screen.queryByText(/übernommen\./)).toBeNull();
  });

  const accept = async (user: Awaited<ReturnType<typeof app>>["user"]) => {
    await screen.findByRole("link", { name: "Dokumente 21" });
    await user.click(screen.getByRole("checkbox", { name: /^Alle markieren/ }));
    await user.click(screen.getByRole("button", { name: /Vorschläge übernehmen$/ }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Übernehmen" }),
    );
  };
  const isMarked = (number: number) =>
    screen.queryByRole<HTMLInputElement>("checkbox", { name: `Vorschlag #${number} markieren` })
      ?.checked;

  test("a server that keeps every proposal waiting is asked once, and all stay marked", async () => {
    const { merges, user } = await app(({ proposals }) =>
      json(200, { merged: [], refused: [], waiting: proposals.map(({ number }) => number) }),
    );
    await accept(user);
    await shown(() => screen.queryByText(/^Das hat nicht geklappt. Die übrigen Vorschläge/));
    expect(merges).toHaveLength(1);
    expect([21, 22, 23].map(isMarked)).toEqual([true, true, true]);
    expect(screen.queryByText(/übernommen\./)).toBeNull();
  });

  test("each refusal has its own reason", async () => {
    const details = { conflicts: [{ path: "a.c4v", kind: "content" }] };
    const refusals: [code: string, details: unknown, text: RegExp][] = [
      ["proposal_changed", undefined, /^#21 Er hat sich geändert, seit die Liste/],
      ["proposal_not_open", undefined, /^#22 Er ist schon geschlossen/],
      ["proposal_not_found", undefined, /^#23 Er ist schon geschlossen/],
      ["merge_conflict", details, /^#24 Er steht im Konflikt mit main/],
      ["compile_errors", undefined, /^#25 Er brächte neue Fehler/],
      ["ref_changed", undefined, /^#26 main wird gerade von anderen geändert/],
      ["conflict", { reason: "not-only-documents" }, /^#27 Er enthält mehr als Dokumente/],
      ["conflict", undefined, /^#28 Das hat nicht geklappt/],
      ["invalid_changes", { reason: "no-changes" }, /^#29 main enthält ihn schon/],
      ["invalid_changes", { reason: "path", path: "x" }, /^#30 Das hat nicht geklappt/],
      ["internal_error", undefined, /^#31 Das hat nicht geklappt/],
      ["ref_not_found", undefined, /^#32 main gibt es nicht mehr/],
      ["forbidden", { reason: "role" }, /^#33 Dafür fehlen Ihnen die Rechte/],
    ];
    const { user } = await app(
      () =>
        json(200, {
          merged: [],
          refused: refusals.map(([code, details], at) => ({
            number: 21 + at,
            error: { code, message: "x", ...(details === undefined ? {} : { details }) },
          })),
          waiting: [],
        }),
      "expert",
      undefined,
      refusals.map((_, at) => item(21 + at)),
    );
    await accept(user);
    const list = (await shown(() => screen.queryByText("Offen geblieben:"))).nextElementSibling;
    const said = [...(list?.children ?? [])].map(({ textContent }) => textContent);
    expect(said).toHaveLength(refusals.length);
    for (const [at, [, , text]] of refusals.entries()) expect(said[at]).toMatch(text);
  });

  test("a marked proposal that is closed meanwhile loses its mark", async () => {
    const list = [...LIST];
    const { queryClient, user } = await app(() => json(500, {}), "expert", undefined, list);
    await screen.findByRole("link", { name: "Dokumente 21" });
    await user.click(screen.getByRole("checkbox", { name: /^Alle markieren/ }));
    expect(screen.getByRole("button", { name: "3 Vorschläge übernehmen" })).toBeDefined();
    list[1] = item(22, { status: "merged", documentsOnly: undefined });
    await act(() => queryClient.invalidateQueries());
    await shown(() => screen.queryByRole("button", { name: "2 Vorschläge übernehmen" }));
    expect([21, 22, 23].map(isMarked)).toEqual([true, undefined, true]);
  });

  test("one that has moved on since the mark is not taken along, and the page says so (#1046)", async () => {
    const list = [...LIST];
    const { queryClient, user, merges } = await app(
      ({ proposals }) =>
        json(200, {
          merged: merged(proposals.map(({ number }) => number)),
          refused: [],
          waiting: [],
        }),
      "expert",
      undefined,
      list,
    );
    await screen.findByRole("link", { name: "Dokumente 21" });
    await user.click(screen.getByRole("checkbox", { name: /^Alle markieren/ }));
    list[1] = item(22, { head: "f".repeat(40) });
    await act(() => queryClient.invalidateQueries());
    const moved =
      /^#22 hat sich geändert, seit Sie ihn markiert haben, und wird nicht mit übernommen/;
    await shown(() => screen.queryByText(moved));
    expect([21, 22, 23].map(isMarked)).toEqual([true, false, true]);
    // The question names it as well.
    await user.click(screen.getByRole("button", { name: "2 Vorschläge übernehmen" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(moved)).toBeDefined();
    await user.click(dialog.getByRole("button", { name: "Abbrechen" }));
    // Marked anew, it goes with the head that is shown now.
    await user.click(screen.getByRole("checkbox", { name: "Vorschlag #22 markieren" }));
    expect(screen.queryByText(moved)).toBeNull();
    await user.click(screen.getByRole("button", { name: "3 Vorschläge übernehmen" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Übernehmen" }),
    );
    await waitFor(() => expect(merges).toHaveLength(1));
    expect(merges[0]?.proposals.map(({ expectedHead }) => expectedHead)[1]).toBe("f".repeat(40));
  });

  test("the question closes with its last mark, and does not come back with a new one (#1046)", async () => {
    const list = [...LIST];
    const { queryClient, user, merges } = await app(() => json(500, {}), "expert", undefined, list);
    await screen.findByRole("link", { name: "Dokumente 21" });
    await user.click(screen.getByRole("checkbox", { name: "Vorschlag #22 markieren" }));
    await user.click(screen.getByRole("button", { name: "1 Vorschlag übernehmen" }));
    await screen.findByRole("dialog");
    list[1] = item(22, { head: "f".repeat(40) });
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement?.textContent).toMatch(/^#22 hat sich geändert/),
    );
    await user.click(screen.getByRole("checkbox", { name: "Vorschlag #22 markieren" }));
    await screen.findByRole("button", { name: "1 Vorschlag übernehmen" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(merges).toEqual([]);
  });

  test("a mark is drawn within the click: a browser sets back a box whose value comes later", async () => {
    await app(() => json(500, {}));
    await screen.findByRole("link", { name: "Dokumente 21" });
    const box = (name: string | RegExp) => screen.getByRole<HTMLInputElement>("checkbox", { name });
    // No `await` between a click and the look at its box.
    const click = (name: string | RegExp) => {
      fireEvent.click(box(name));
      return box(name).checked;
    };
    expect(click(/^Alle markieren/)).toBe(true);
    expect([21, 22, 23].map(isMarked)).toEqual([true, true, true]);
    expect(click("Vorschlag #22 markieren")).toBe(false);
    expect(click("Vorschlag #22 markieren")).toBe(true);
    expect(click(/^Alle markieren/)).toBe(false);
  });

  test("whoever looks at that one comes back to the marks of the others", async () => {
    const list = [...LIST];
    const { queryClient, router, user } = await app(() => json(500, {}), "expert", undefined, list);
    await screen.findByRole("link", { name: "Dokumente 21" });
    await user.click(screen.getByRole("checkbox", { name: /^Alle markieren/ }));
    list[1] = item(22, { head: "f".repeat(40) });
    await act(() => queryClient.invalidateQueries());
    await shown(() => screen.queryByText(/^#22 hat sich geändert/));
    const { href } = router.state.location;
    await user.click(screen.getByRole("link", { name: "Dokumente 22" }));
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    await act(() => router.navigate({ href }));
    await screen.findByRole("link", { name: "Dokumente 21" });
    expect([21, 22, 23].map(isMarked)).toEqual([true, false, true]);
    expect(screen.getByText(/^#22 hat sich geändert/)).toBeDefined();
  });

  test("a marked one that holds more than documents by now is named as well", async () => {
    const list = [...LIST];
    const { queryClient, user } = await app(() => json(500, {}), "expert", undefined, list);
    await screen.findByRole("link", { name: "Dokumente 21" });
    await user.click(screen.getByRole("checkbox", { name: /^Alle markieren/ }));
    list[1] = item(22, { head: "f".repeat(40), documentsOnly: undefined });
    await act(() => queryClient.invalidateQueries());
    await shown(() => screen.queryByText(/^#22 hat sich geändert, seit Sie ihn markiert haben/));
    expect([21, 22, 23].map(isMarked)).toEqual([true, undefined, true]);
    // It has no box any more, so the note itself can be put away. The marks of the others stay.
    await user.click(screen.getByRole("button", { name: "Verstanden" }));
    expect(screen.queryByText(/^#22 hat sich geändert/)).toBeNull();
    expect([21, 22, 23].map(isMarked)).toEqual([true, undefined, true]);
    expect(document.activeElement?.textContent).toBe("2 Vorschläge übernehmen");
  });

  test("also when it was the only one that could be marked", async () => {
    const list = [item(21)];
    const { queryClient, user } = await app(() => json(500, {}), "expert", undefined, list);
    await user.click(await screen.findByRole("checkbox", { name: "Vorschlag #21 markieren" }));
    await user.click(screen.getByRole("button", { name: "1 Vorschlag übernehmen" }));
    await screen.findByRole("dialog");
    list[0] = item(21, { head: "f".repeat(40), documentsOnly: undefined });
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^#21 hat sich/));
    // None is left that could be marked.
    expect(screen.queryByRole<HTMLInputElement>("checkbox")?.disabled ?? true).toBe(true);
    await user.click(screen.getByRole("button", { name: "Verstanden" }));
    expect(screen.queryByText(/^#21 hat sich/)).toBeNull();
  });

  describe("a run outlives the list it was begun in", () => {
    /** A run whose first answer waits for `go`, and that needs a second request. */
    async function begun() {
      let go = (_: Response) => {};
      const given = await app((_, call) =>
        call === 1
          ? new Promise<Response>((done) => {
              go = done;
            })
          : json(200, { merged: merged([22, 23]), refused: [], waiting: [] }),
      );
      await accept(given.user);
      await holds(() => given.merges.length === 1);
      return {
        ...given,
        first: () =>
          act(async () => go(json(200, { merged: merged([21]), refused: [], waiting: [22, 23] }))),
      };
    }
    const PROGRESS = "0 von 3 Vorschlägen bearbeitet";

    test("whoever comes back finds its progress, locked boxes, and then its result", async () => {
      const { user, router, merges, first } = await begun();
      const { href } = router.state.location;
      await user.click(screen.getByRole("link", { name: "Dokumente 22" }));
      await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
      await act(() => router.navigate({ href }));
      await screen.findByRole("link", { name: "Dokumente 21" });
      expect(screen.getByText(PROGRESS)).toBeDefined();
      const boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
      expect(boxes.map(({ disabled }) => disabled)).toEqual(boxes.map(() => true));
      expect(screen.queryByRole("button", { name: /übernehmen$/ })).toBeNull();
      await first();
      await shown(() => screen.queryByText("3 Vorschläge übernommen."));
      expect(screen.queryByText(PROGRESS)).toBeNull();
      expect(merges.map(({ proposals }) => proposals.map(({ number }) => number))).toEqual([
        [21, 22, 23],
        [22, 23],
      ]);
    });

    /** Somebody else, as the server names them after a sign-in in another tab. */
    const other = () => {
      const { user, ...rest } = session({ role: "expert", departments: [] });
      return { ...rest, user: { ...user, id: `${user.id}-other` } };
    };

    test.each([
      ["another person", /^In diesem Browser ist jetzt eine andere Person/],
      // The page goes to the sign-in.
      ["nobody", /^Anmelden/],
      [
        "whoever the server does not name",
        /^Die Verbindung zum Server ist abgebrochen\. Was schon/,
      ],
    ] as const)("it stops when %s is signed in by then, and says so", async (who, text) => {
      const { endSession, fetchMock, queryClient, merges, first, startSession } = await begun();
      const person = queryClient.getQueryData(sessionQuery.queryKey)?.user.id;
      const answer = fetchMock.getMockImplementation();
      if (who === "another person") startSession(other());
      else if (who === "nobody") endSession();
      else
        fetchMock.mockImplementation(async (url, init) =>
          String(url) === "/api/v1/identity" || answer === undefined
            ? json(500, {})
            : answer(url, init),
        );
      await first();
      const kept = () =>
        queryClient.getQueryData<{ pending?: unknown; chosen: ReadonlyMap<number, string> }>([
          ...IMPORT_MARKS,
          person,
          IMPORT,
        ]);
      await holds(() => kept()?.pending === undefined);
      expect(merges).toHaveLength(1);
      // Nothing was sent for the rest, and it is still marked.
      expect([...(kept()?.chosen.keys() ?? [])]).toEqual([22, 23]);
      if (text.source !== ".") await shown(() => screen.queryAllByText(text)[0] ?? null);
    });

    test("nor does the first request go out in the name of somebody else", async () => {
      const { startSession, user, merges } = await app(() => json(500, {}));
      await screen.findByRole("link", { name: "Dokumente 21" });
      startSession(other());
      await accept(user);
      await shown(() => screen.queryByText(/^In diesem Browser ist jetzt eine andere Person/));
      expect(merges).toEqual([]);
    });

    test("a session that is only read again in that moment ends nothing", async () => {
      const { queryClient, merges, first } = await begun();
      act(() => void queryClient.resetQueries({ queryKey: sessionQuery.queryKey }));
      await first();
      await shown(() => screen.queryByText("3 Vorschläge übernommen."));
      expect(merges).toHaveLength(2);
    });

    test("another person sees nothing of it on this page: no mark, no progress, no result", async () => {
      const { queryClient, user } = await app(() =>
        json(200, { merged: merged([21]), refused: [], waiting: [] }),
      );
      await screen.findByRole("link", { name: "Dokumente 21" });
      await user.click(screen.getByRole("checkbox", { name: "Vorschlag #21 markieren" }));
      await user.click(screen.getByRole("button", { name: "1 Vorschlag übernehmen" }));
      const dialog = within(await screen.findByRole("dialog"));
      await user.click(dialog.getByRole("button", { name: "Übernehmen" }));
      await shown(() => screen.queryByText("1 Vorschlag übernommen."));
      await user.click(screen.getByRole("checkbox", { name: "Vorschlag #22 markieren" }));
      act(() => {
        queryClient.setQueryData(sessionQuery.queryKey, other());
      });
      await shown(() => screen.queryByRole("link", { name: "Dokumente 21" }));
      await holds(() => screen.queryByText("1 Vorschlag übernommen.") === null);
      expect(isMarked(22)).toBe(false);
    });

    test("and when the same person has signed out and in again meanwhile, it ends", async () => {
      const { queryClient, merges, first } = await begun();
      // What a sign-out drops.
      act(() => queryClient.removeQueries({ queryKey: IMPORT_MARKS }));
      await first();
      await macrotask();
      await macrotask();
      expect(merges).toHaveLength(1);
      expect(queryClient.getQueriesData({ queryKey: IMPORT_MARKS })).toEqual([]);
    });
  });

  describe("the result of a run", () => {
    const conflict = {
      code: "merge_conflict",
      message: "x",
      details: { conflicts: [{ path: "a.c4v", kind: "content" }] },
    };
    async function ended(mergedNumbers: number[], refusedNumbers: number[]) {
      const list = [...LIST];
      const given = await app(
        () =>
          json(200, {
            merged: merged(mergedNumbers),
            refused: refusedNumbers.map((number) => ({ number, error: conflict })),
            waiting: [],
          }),
        "expert",
        undefined,
        list,
      );
      await accept(given.user);
      await shown(() => screen.queryByText("Offen geblieben:"));
      return { ...given, list };
    }

    test("no longer names one that was accepted on its own page since", async () => {
      const { list, queryClient, router, user } = await ended([21, 23], [22]);
      const { href } = router.state.location;
      await user.click(screen.getByRole("link", { name: "Dokumente 22" }));
      await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
      list[1] = item(22, { status: "merged", documentsOnly: undefined });
      await act(() => queryClient.invalidateQueries());
      await act(() => router.navigate({ href }));
      await screen.findByRole("link", { name: "Dokumente 21" });
      await holds(() => screen.queryByText("Offen geblieben:") === null);
      expect(screen.getByText("2 Vorschläge übernommen.")).toBeDefined();
    });

    test("is gone when nothing was accepted and nothing is open any more", async () => {
      const { list, queryClient } = await ended([], [21, 22, 23]);
      for (const at of [0, 1, 2]) list[at] = item(21 + at, { status: "declined" });
      await act(() => queryClient.invalidateQueries());
      await holds(() => screen.queryByText("Offen geblieben:") === null);
      expect(screen.queryByText(/übernommen\.$/)).toBeNull();
    });

    test("can be put away", async () => {
      const { user } = await ended([21, 23], [22]);
      await user.click(screen.getByRole("button", { name: "Ergebnis ausblenden" }));
      expect(screen.queryByText("Offen geblieben:")).toBeNull();
      expect(screen.queryByText("2 Vorschläge übernommen.")).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
    });
  });

  test("the list without the filter offers no marks", async () => {
    await app(() => json(500, {}), "expert", "/r/main/review");
    await screen.findByRole("link", { name: "Dokumente 21" });
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
  });
});
