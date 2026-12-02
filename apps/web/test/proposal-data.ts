// Pure proposal row/page data shared by component and browser layout checks. No test-runner imports.
import type { ProposalListItem, ProposalsResponse, ProposalTotals } from "@c4visual/api-contract";

export const HEAD = "e6d4f18a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
export const BASE = "5d0e2b4a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";

/** An open proposal of Kai Berger on `main` that changes Vertrieb's files; long ago; read. */
export function proposal(
  number: number,
  overrides: Partial<ProposalListItem> = {},
): ProposalListItem {
  return {
    number,
    ref: `proposal/${number}`,
    title: `Vorschlag ${number}`,
    status: "open",
    origin: "editor",
    target: "main",
    departments: ["org:vertrieb"],
    touchesCatalog: false,
    createdBy: { id: "u-kai", displayName: "Kai Berger" },
    createdAt: "2025-11-03T09:00:00.000Z",
    updatedAt: "2025-11-03T09:12:00.000Z",
    head: HEAD,
    base: BASE,
    stale: false,
    commentCount: 0,
    unread: false,
    ...overrides,
  };
}

/** One page; its `totals` count the given proposals by status unless the test names them. */
export function page(
  proposals: ProposalListItem[],
  nextCursor: string | null = null,
  totals: ProposalTotals = totalsOf(proposals),
): ProposalsResponse {
  return { proposals, nextCursor, totals };
}

/** The totals per status of `proposals`. */
export function totalsOf(proposals: readonly ProposalListItem[]): ProposalTotals {
  const totals = { open: 0, merged: 0, declined: 0, withdrawn: 0 };
  for (const proposal of proposals) totals[proposal.status]++;
  return totals;
}
