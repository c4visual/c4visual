import {
  type Audience,
  OrgKeySchema,
  PROPOSALS_PAGE_MAX,
  ProposalContents,
  type ProposalListItem,
  ProposalOrigin,
  type ProposalStatus,
  type ProposalsQuery,
  type ProposalsResponse,
  type ProposalTotals,
  WritableRef,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { z } from "zod";

/** Which proposals the status filter keeps: the open ones, the closed ones, or both. */
export const LIST_STATUSES = ["open", "closed", "all"] as const;

export type ListStatus = (typeof LIST_STATUSES)[number];

/**
 * Whose proposals: `mine` is "Meine und <Abteilung>" of the Key-User design (the caller's own
 * proposals and those that change their departments' files), `all` every proposal.
 */
export const LIST_SCOPES = ["mine", "all"] as const;

export type ListScope = (typeof LIST_SCOPES)[number];

/**
 * Search params of `/r/$ref/review` (tab Vorschläge): status, scope and one department, origin
 * and target, all optional; a missing one takes the audience's default (`listDefaults`). Unknown
 * or invalid values are dropped, so old links still open the list; so is the origin `ref`, which
 * no proposal has (`PROPOSAL_ORIGINS`).
 */
export const ProposalListSearch = z.object({
  status: z.enum(LIST_STATUSES).optional().catch(undefined),
  scope: z.enum(LIST_SCOPES).optional().catch(undefined),
  department: OrgKeySchema.optional().catch(undefined),
  origin: ProposalOrigin.optional().catch(undefined),
  target: WritableRef.optional().catch(undefined),
  /** The proposals of one Word import: what its mail and its page open. */
  import: z.uuid().optional().catch(undefined),
  /** `documents`: only proposals about documents and nothing else (#570). */
  contents: ProposalContents.optional().catch(undefined),
});

export type ProposalListSearch = z.infer<typeof ProposalListSearch>;

/**
 * `validateSearch` of the route. An invalid value stays in the result as `undefined`: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseProposalListSearch(search: Record<string, unknown>): ProposalListSearch {
  return ProposalListSearch.parse(search);
}

/** The search without its `undefined` entries, for the URL. */
export function compactSearch(search: ProposalListSearch): ProposalListSearch {
  return Object.fromEntries(
    Object.entries(search).filter(([, value]) => value !== undefined),
  ) as ProposalListSearch;
}

/** The filters the list applies: the search with the audience's defaults filled in. */
export interface ListFilters {
  readonly status: ListStatus;
  readonly scope: ListScope;
  readonly department?: OrgKey;
  readonly origin?: ProposalOrigin;
  readonly target?: WritableRef;
  readonly import?: string;
  readonly contents?: ProposalContents;
}

/**
 * Defaults per audience mode (docs/design/README.md, "Prüfung"): Experts review the open
 * proposals of everyone; Key-Users see their own and their departments' proposals, open and
 * closed; Management (and viewers) see the same list for all departments. Of one Word import everyone sees every
 * proposal, whatever became of it.
 */
export function listDefaults(
  audience: Audience,
  search: Pick<ProposalListSearch, "import"> = {},
): Pick<ListFilters, "status" | "scope"> {
  if (search.import !== undefined) return { status: "all", scope: "all" };
  switch (audience) {
    case "expert":
      return { status: "open", scope: "all" };
    case "keyuser":
      return { status: "all", scope: "mine" };
    case "management":
      return { status: "all", scope: "all" };
  }
}

export function listFilters(search: ProposalListSearch, audience: Audience): ListFilters {
  const defaults = listDefaults(audience, search);
  return {
    status: search.status ?? defaults.status,
    scope: search.scope ?? defaults.scope,
    ...(search.department === undefined ? {} : { department: search.department }),
    ...(search.origin === undefined ? {} : { origin: search.origin }),
    ...(search.target === undefined ? {} : { target: search.target }),
    ...(search.import === undefined ? {} : { import: search.import }),
    ...(search.contents === undefined ? {} : { contents: search.contents }),
  };
}

/** True when the list shows less than the audience's defaults: "Filter zurücksetzen" applies. */
export function isFiltered(search: ProposalListSearch, audience: Audience): boolean {
  const defaults = listDefaults(audience, search);
  return (
    (search.status !== undefined && search.status !== defaults.status) ||
    (search.scope !== undefined && search.scope !== defaults.scope) ||
    search.department !== undefined ||
    search.origin !== undefined ||
    search.target !== undefined ||
    search.import !== undefined ||
    search.contents !== undefined
  );
}

const CLOSED_STATUSES = ["merged", "declined", "withdrawn"] as const satisfies ProposalStatus[];

const STATUS_QUERY: Readonly<Record<ListStatus, readonly ProposalStatus[] | undefined>> = {
  open: ["open"],
  closed: CLOSED_STATUSES,
  all: undefined,
};

/** Who asks: the user id (`createdBy`) and the departments of their scope. */
export interface ListViewer {
  readonly userId: string;
  readonly departments: readonly OrgKey[];
}

/** Proposals per page. */
export const PROPOSAL_PAGE_SIZE = 50;

/**
 * The query of `GET /api/v1/proposals` that makes up the list, most recently updated first
 * (`sort=updated`, the Review design's "zuletzt geändert zuerst"). The scope `mine` ("my
 * proposals or my departments'") is `createdBy` widened by `orDepartment`, so one request answers
 * it and its `totals` count it exactly; a department filter, also one outside the viewer's
 * scope, narrows that further.
 */
export function listQuery(filters: ListFilters, viewer: ListViewer): ProposalsQuery {
  const status = STATUS_QUERY[filters.status];
  const base: ProposalsQuery = {
    ...(status === undefined ? {} : { status: [...status] }),
    ...(filters.department === undefined ? {} : { department: [filters.department] }),
    ...(filters.origin === undefined ? {} : { origin: [filters.origin] }),
    ...(filters.target === undefined ? {} : { target: [filters.target] }),
    ...(filters.import === undefined ? {} : { import: filters.import }),
    ...(filters.contents === undefined ? {} : { contents: filters.contents }),
    sort: "updated",
    // All of an import at once, so that they can be marked together.
    limit: filters.import === undefined ? PROPOSAL_PAGE_SIZE : PROPOSALS_PAGE_MAX,
  };
  if (filters.scope === "all") return base;
  return {
    ...base,
    createdBy: viewer.userId,
    ...(viewer.departments.length === 0 ? {} : { orDepartment: [...viewer.departments] }),
  };
}

/** How many proposals of `totals` the status filter keeps: "Offen · n", the footer's count. */
export function statusTotal(totals: ProposalTotals, status: ListStatus): number {
  const closed = totals.merged + totals.declined + totals.withdrawn;
  switch (status) {
    case "open":
      return totals.open;
    case "closed":
      return closed;
    case "all":
      return totals.open + closed;
  }
}

/**
 * The proposals of the loaded pages in the server's order, each once (a proposal updated while
 * the pages load moves to the front, so a later page cannot repeat it; kept once all the same),
 * whether more pages wait, and the `totals` of the latest page: the list's counts.
 */
export function listedProposals(pages: readonly ProposalsResponse[]): {
  readonly proposals: ProposalListItem[];
  readonly hasMore: boolean;
  readonly totals: ProposalTotals | undefined;
} {
  const seen = new Set<number>();
  const proposals: ProposalListItem[] = [];
  for (const page of pages) {
    for (const proposal of page.proposals) {
      if (seen.has(proposal.number)) continue;
      seen.add(proposal.number);
      proposals.push(proposal);
    }
  }
  const last = pages.at(-1);
  return { proposals, hasMore: (last?.nextCursor ?? null) !== null, totals: last?.totals };
}
