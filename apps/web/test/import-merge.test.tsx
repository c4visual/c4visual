// The proposals of one Word import in the review list (#564): the filter its mail opens, the marks, and accepting several
// in one go.
import type { MergeImportProposalsRequest, ProposalListItem } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { page, proposal, proposalRoutes } from "./proposal-fixtures";
import { reviewRoutes } from "./review-fixtures";
import { holds, shown } from "./settle";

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
  }).then((rendered) => ({ ...rendered, merges, lists }));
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

  test("the list without the filter offers no marks", async () => {
    await app(() => json(500, {}), "expert", "/r/main/review");
    await screen.findByRole("link", { name: "Dokumente 21" });
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
  });
});
