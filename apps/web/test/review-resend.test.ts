// "Erneut versuchen" after a lost proposal create: which listed proposal the lost create made.
import type { CreateOperationsProposalRequest, ProposalListItem } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  CLOCK_SKEW_MS,
  isSentProposal,
  type SentProposal,
} from "../src/features/proposals/review-resend";
import { proposal } from "./proposal-data";

const AT = Date.parse("2026-12-02T10:00:00.000Z");

const REQUEST: CreateOperationsProposalRequest = {
  source: "operations",
  title: "Lieferantenbewertung.xlsx in den Katalog übernehmen",
  target: "main",
  base: "1111111111111111111111111111111111111111",
  operations: [{ op: "promoteLocal", local: "element:einkauf.lieferantenbewertung" }],
};

const SENT: SentProposal = { request: REQUEST, author: "u-dirk", at: AT };

function made(overrides: Partial<ProposalListItem> = {}): ProposalListItem {
  return proposal(14, {
    title: REQUEST.title,
    base: REQUEST.base,
    target: "main",
    origin: "review",
    createdBy: { id: "u-dirk", displayName: "Dirk Mertens" },
    createdAt: new Date(AT + 1000).toISOString(),
    changeSummary: {
      summaries: [
        { op: "promoteLocal", params: { local: "element:einkauf.lieferantenbewertung" } },
      ],
      count: 1,
    },
    ...overrides,
  });
}

describe("isSentProposal", () => {
  test("the user's open review proposal with the same title, base and operations", () => {
    expect(isSentProposal(made(), SENT)).toBe(true);
    // Within the clock skew the server may stamp it a little before the browser's time.
    expect(
      isSentProposal(made({ createdAt: new Date(AT - CLOCK_SKEW_MS + 1).toISOString() }), SENT),
    ).toBe(true);
  });

  test("anything else is another proposal", () => {
    expect(isSentProposal(made({ title: "Anders" }), SENT)).toBe(false);
    expect(isSentProposal(made({ base: "2".repeat(40) }), SENT)).toBe(false);
    expect(isSentProposal(made({ target: "scenario/erp-2027" }), SENT)).toBe(false);
    expect(isSentProposal(made({ origin: "form" }), SENT)).toBe(false);
    expect(isSentProposal(made({ status: "withdrawn" }), SENT)).toBe(false);
    expect(
      isSentProposal(made({ createdBy: { id: "u-kai", displayName: "Kai Berger" } }), SENT),
    ).toBe(false);
    // Made before the first attempt went out: an earlier proposal of the same change.
    expect(
      isSentProposal(made({ createdAt: new Date(AT - CLOCK_SKEW_MS - 1).toISOString() }), SENT),
    ).toBe(false);
    expect(
      isSentProposal(
        made({
          changeSummary: {
            summaries: [{ op: "mapLocal", params: { local: "element:einkauf.x" } }],
            count: 1,
          },
        }),
        SENT,
      ),
    ).toBe(false);
    expect(
      isSentProposal(
        made({
          changeSummary: {
            summaries: [
              { op: "promoteLocal", params: { local: "element:einkauf.lieferantenbewertung" } },
            ],
            count: 2,
          },
        }),
        SENT,
      ),
    ).toBe(false);
  });
});
