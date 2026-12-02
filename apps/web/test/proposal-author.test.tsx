// `useProposalAuthor` and the list it reads: the session user's open proposals and the open
// interview proposals, every page of `GET /api/v1/proposals` (`listEveryProposal`), so an older
// proposal of the user's own is still theirs behind a full first page of newer ones.
import { PROPOSALS_PAGE_MAX, type ProposalListItem, type Session } from "@c4visual/api-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, test } from "vitest";
import { useProposalAuthor } from "../src/features/process-edit/proposal-author";
import { listEveryProposal, myProposalsQuery } from "../src/features/proposals/queries";
import { createQueryClient } from "../src/lib/query-client";
import { mockApi, session } from "./helpers";
import { page, proposal, proposalRoutes } from "./proposal-fixtures";

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const KAI = { id: "u-kai", displayName: "Kai Berger" };

/**
 * `GET /api/v1/proposals` as the server pages `found` (newest number first): `PROPOSALS_PAGE_MAX`
 * a page, the next page's cursor `page-<n>`. `filter` picks the proposals a query matches.
 */
function pagedRoutes(
  found: readonly ProposalListItem[],
  filter: (query: URLSearchParams, item: ProposalListItem) => boolean = () => true,
) {
  return proposalRoutes((query) => {
    const matching = found.filter((item) => filter(query, item));
    const index = Number(query.get("cursor")?.replace("page-", "") ?? "0");
    const start = index * PROPOSALS_PAGE_MAX;
    const rest = matching.slice(start, start + PROPOSALS_PAGE_MAX);
    const more = start + PROPOSALS_PAGE_MAX < matching.length;
    return page(rest, more ? `page-${index + 1}` : null);
  });
}

/** `count` open proposals of the session user, numbers `from` downwards (newest first). */
function own(from: number, count: number): ProposalListItem[] {
  return Array.from({ length: count }, (_, index) =>
    proposal(from - index, { origin: "form", createdBy: KEYUSER.user }),
  );
}

/** Matches the list's filters as the server does: `createdBy`, `origin`, `status`. */
function serverFilter(query: URLSearchParams, item: ProposalListItem): boolean {
  const createdBy = query.get("createdBy");
  if (createdBy !== null && item.createdBy.id !== createdBy) return false;
  const origins = query.getAll("origin");
  if (origins.length > 0 && !origins.includes(item.origin)) return false;
  const statuses = query.getAll("status");
  return statuses.length === 0 || statuses.includes(item.status);
}

function renderAuthor(sessionValue: Session, ref: string) {
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useProposalAuthor(sessionValue, ref), { wrapper });
}

describe("listEveryProposal", () => {
  test("follows nextCursor to the last page and joins the pages, newest number first", async () => {
    const proposals = own(250, 250);
    const routes = pagedRoutes(proposals);
    mockApi({ routes: routes.routes });
    const answer = await listEveryProposal({ createdBy: "u-dirk", status: ["open"] });
    expect(answer.nextCursor).toBeNull();
    expect(answer.proposals.map((item) => item.number)).toEqual(
      proposals.map((item) => item.number),
    );
    // The same filters on every page, each page as large as the server allows.
    expect(routes.queries).toEqual([
      "createdBy=u-dirk&limit=100&status=open",
      "createdBy=u-dirk&cursor=page-1&limit=100&status=open",
      "createdBy=u-dirk&cursor=page-2&limit=100&status=open",
    ]);
  });

  test("one request when the first page is the last", async () => {
    const routes = pagedRoutes(own(3, 3));
    mockApi({ routes: routes.routes });
    const answer = await listEveryProposal({ origin: ["interview"], status: ["open"] });
    expect(answer.proposals).toHaveLength(3);
    expect(routes.queries).toEqual(["limit=100&origin=interview&status=open"]);
  });

  test("a cursor the server repeats fails the request rather than loop", async () => {
    const routes = proposalRoutes(() => page(own(1, 1), "again"));
    mockApi({ routes: routes.routes });
    await expect(listEveryProposal({ status: ["open"] })).rejects.toThrow(/repeated the cursor/);
    expect(routes.queries).toHaveLength(2);
  });

  test("a failing page fails the whole list", async () => {
    const routes = proposalRoutes((query) => (query.has("cursor") ? 500 : page(own(1, 1), "c")));
    mockApi({ routes: routes.routes });
    await expect(listEveryProposal({ status: ["open"] })).rejects.toThrow();
  });
});

describe("useProposalAuthor reads every page", () => {
  test("a KeyUser's own proposal behind a full page of newer ones is theirs", async () => {
    // proposal/12 is the 101st open proposal of the KeyUser: on the second page.
    const routes = pagedRoutes(own(112, 101), serverFilter);
    mockApi({ session: KEYUSER, routes: routes.routes });
    const { result } = renderAuthor(KEYUSER, "proposal/12");
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current).toEqual({ author: KEYUSER.user.id, interview: false, pending: false });
    expect(routes.queries).toContain("createdBy=u-dirk&cursor=page-1&limit=100&status=open");
  });

  test("their own interview proposal on the second page is an interview's, with no author", async () => {
    const proposals = [
      ...own(112, 100),
      proposal(12, { origin: "interview", createdBy: KEYUSER.user }),
    ];
    mockApi({ session: KEYUSER, routes: pagedRoutes(proposals, serverFilter).routes });
    const { result } = renderAuthor(KEYUSER, "proposal/12");
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current).toEqual({ author: null, interview: true, pending: false });
  });

  test("someone else's interview proposal behind a full page of interview proposals is one", async () => {
    const interviews = Array.from({ length: 101 }, (_, index) =>
      proposal(200 - index, { origin: "interview", createdBy: KAI }),
    );
    mockApi({ session: KEYUSER, routes: pagedRoutes(interviews, serverFilter).routes });
    const { result } = renderAuthor(KEYUSER, "proposal/100");
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current).toEqual({ author: null, interview: true, pending: false });
  });

  test("someone else's ordinary proposal stays someone else's", async () => {
    const proposals = [...own(212, 150), proposal(12, { origin: "form", createdBy: KAI })];
    mockApi({ session: KEYUSER, routes: pagedRoutes(proposals, serverFilter).routes });
    const { result } = renderAuthor(KEYUSER, "proposal/12");
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current).toEqual({ author: null, interview: false, pending: false });
  });
});

describe("myProposalsQuery reads every page of the open Rückfragen", () => {
  test("an open Rückfrage behind a full page of newer ones is listed", async () => {
    const asked = Array.from({ length: 101 }, (_, index) =>
      proposal(300 - index, {
        origin: "form",
        createdBy: KEYUSER.user,
        reviewState: "changes_requested",
      }),
    );
    const routes = pagedRoutes(asked, (query, item) =>
      query.has("reviewState") ? serverFilter(query, item) : false,
    );
    mockApi({ session: KEYUSER, routes: routes.routes });
    const answer = await createQueryClient().fetchQuery(myProposalsQuery(KEYUSER.user.id));
    expect(answer.proposals.map((item) => item.number)).toContain(200);
    expect(routes.queries).toContain(
      "createdBy=u-dirk&cursor=page-1&limit=100&reviewState=changes_requested&status=open",
    );
  });
});
