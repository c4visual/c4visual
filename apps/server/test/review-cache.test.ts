import type { ProposalReview } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import type { ReviewHeads } from "../src/proposals/review.ts";
import { ReviewCache, reviewCacheKey } from "../src/proposals/review-cache.ts";
import type { ProposalRow } from "../src/proposals/store.ts";

// The review cache without git: what its key covers, shared and failed reviews, the bound.

const HEAD = "a".repeat(40);
const TARGET = "b".repeat(40);
const BASE = "c".repeat(40);

function headsOf(
  overrides: Partial<ReviewHeads> = {},
  row: Partial<ProposalRow> = {},
): ReviewHeads {
  return {
    number: 7,
    status: "open",
    head: HEAD,
    targetHead: TARGET,
    row: { baseCommit: BASE, mergeCommit: null, ...row } as ProposalRow,
    ...overrides,
  };
}

/** A stand-in review: the cache keeps whatever a review answered. */
const review = (number: number) => ({ number }) as unknown as ProposalReview;

describe("reviewCacheKey", () => {
  const key = (heads: ReviewHeads, commits: [string, boolean][] = [], engine = "1") =>
    reviewCacheKey(heads, engine, new Map(commits));

  test("covers the number, the base, the status, both heads, the merge commit and the compiler", () => {
    const keys = [
      key(headsOf()),
      key(headsOf({ number: 8 })),
      key(headsOf({}, { baseCommit: "d".repeat(40) })),
      key(headsOf({ status: "declined" })),
      key(headsOf({ head: "e".repeat(40) })),
      key(headsOf({ targetHead: null })),
      key(headsOf({ status: "merged" }, { mergeCommit: "f".repeat(40) })),
      key(headsOf({ status: "merged" })),
      key(headsOf(), [], "2"),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(key(headsOf())).toBe(key(headsOf()));
  });

  test("covers the app's commits, in any order, and whether each was planned", () => {
    const one: [string, boolean] = [HEAD, true];
    const two: [string, boolean] = [BASE, false];
    // A commit's `committed` event is stored after the branch moved: before it, a review counts
    // the commit as pushed, and that review must not stand for the head afterwards.
    expect(key(headsOf(), [two])).not.toBe(key(headsOf(), [one, two]));
    expect(key(headsOf(), [one, two])).toBe(key(headsOf(), [two, one]));
    expect(key(headsOf(), [[HEAD, false], two])).not.toBe(key(headsOf(), [one, two]));
  });
});

describe("ReviewCache", () => {
  test("answers a kept review from memory and shares one in flight", async () => {
    const cache = new ReviewCache();
    let runs = 0;
    const run = async () => {
      runs++;
      await new Promise((resolve) => setImmediate(resolve));
      return review(runs);
    };
    const [first, second] = await Promise.all([cache.review("k", run), cache.review("k", run)]);
    expect(second).toBe(first);
    expect(await cache.review("k", run)).toBe(first);
    expect(runs).toBe(1);
    expect(cache.stats).toEqual({ hits: 2, reviews: 1 });
  });

  test("keeps no failed review", async () => {
    const cache = new ReviewCache();
    await expect(
      cache.review("k", () => Promise.reject(new Error("head missing"))),
    ).rejects.toThrow("head missing");
    expect(await cache.review("k", async () => review(1))).toEqual(review(1));
    expect(cache.stats).toEqual({ hits: 0, reviews: 2 });
  });

  test("forgets the least recently used review beyond its bound", async () => {
    const cache = new ReviewCache(2);
    await cache.review("a", async () => review(1));
    await cache.review("b", async () => review(2));
    await cache.review("a", async () => review(3));
    await cache.review("c", async () => review(4));
    expect(await cache.review("a", async () => review(5))).toEqual(review(1));
    expect(await cache.review("b", async () => review(6))).toEqual(review(6));
  });
});
