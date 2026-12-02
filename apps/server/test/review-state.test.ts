import { describe, expect, test } from "vitest";
import { reviewStateAfterDelete } from "../src/proposals/comments.ts";
import type { ProposalEventRecord, ProposalEventRow } from "../src/proposals/store.ts";

// The review state once a 'Rückfrage' is deleted (ADR-0023), on hand-written timelines: no
// database, no git.

const CREATOR = "00000000-0000-4000-8000-000000000001";
const EXPERT = "00000000-0000-4000-8000-000000000002";

let nextId = 1;

function event(
  type: ProposalEventRow["type"],
  actor: string,
  data: Record<string, unknown> = {},
): ProposalEventRecord {
  const id = nextId++;
  return {
    row: { id, number: 1, type, at: new Date(Date.UTC(2026, 10, 6, 0, 0, id)), actor, data },
    actor: null,
  };
}

const rueckfrage = (comment: string) =>
  event("commented", EXPERT, { comment, requestsChanges: true });

describe("reviewStateAfterDelete", () => {
  test("a live Rückfrage newer than the creator's last reply keeps changes_requested", () => {
    const events = [
      event("created", CREATOR),
      rueckfrage("1"),
      event("commented", CREATOR, { comment: "2", requestsChanges: false }),
      rueckfrage("3"),
      rueckfrage("4"),
    ];
    expect(reviewStateAfterDelete(events, CREATOR, new Set(["3"]))).toBe("changes_requested");
    expect(reviewStateAfterDelete(events, CREATOR, new Set(["1"]))).toBeNull();
  });

  test("a review_restarted event ends the search, whoever force-pushed", () => {
    const events = [
      event("created", CREATOR),
      rueckfrage("1"),
      event("review_restarted", EXPERT, { from: "a".repeat(40), to: "b".repeat(40) }),
      rueckfrage("2"),
    ];
    // Deleting the second Rückfrage: the first one was closed by the force push.
    expect(reviewStateAfterDelete(events, CREATOR, new Set(["1"]))).toBeNull();
  });
});
