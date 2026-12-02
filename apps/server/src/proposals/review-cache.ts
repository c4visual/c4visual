import { createHash } from "node:crypto";
import type { ProposalReview } from "@c4visual/api-contract";
import { LruCache } from "../model/lru.ts";
import { type AppCommits, type ReviewHeads, reviewEtag } from "./review.ts";

// The proposal reviews kept in memory: a review page that polls without a matching ETag
// (another browser, another reader, a cleared cache) runs no git process for a proposal whose
// heads did not move. Before, each such request ran merge-tree and the merge base, a diff-tree
// per `.bpmn` whole-file rule and the `git log`s of the renamed keys and moves again, although
// `ModelService.compileTree` had kept the compile.
//
// A review is a pure function of what `reviewEtag` covers (status, both heads, the merge commit
// once merged, the compiler), of the proposal's fixed row (number, base commit) and of the commits
// the app wrote on it (`AppCommits`, whose renamed keys and moves count). The last is part of the
// key: a commit moves the branch before its `committed` event is stored, so a review read in
// between counts the commit as pushed, and must not stand for the head once the event is there.

/** Reviews kept; the least recently used goes first. A review is a few kilobytes of JSON. */
export const REVIEW_CACHE_MAX = 64;

/**
 * The cache key of the review at `heads` with `appCommits`: the proposal's number and base, the
 * review's ETag (`reviewEtag`) and a digest of the app's commits, sorted.
 */
export function reviewCacheKey(
  heads: ReviewHeads,
  engineVersion: string,
  appCommits: AppCommits,
): string {
  const commits = [...appCommits]
    .map(([commit, planned]) => `${commit}:${planned ? "planned" : "files"}`)
    .sort();
  const digest = createHash("sha256").update(commits.join("\n")).digest("hex");
  return `${heads.number}.${heads.row.baseCommit}.${reviewEtag(heads, engineVersion)}.${digest}`;
}

/** How often {@link ReviewCache.review} answered from memory and how often it reviewed. */
export interface ReviewCacheStats {
  readonly hits: number;
  readonly reviews: number;
}

/**
 * Proposal reviews by {@link reviewCacheKey}. Concurrent requests for one key share one review; a
 * failed review (a head gone after a partial restore, a git error) is not kept, the next request
 * reviews again.
 */
export class ReviewCache {
  private readonly reviews: LruCache<string, ProposalReview>;
  private readonly pending = new Map<string, Promise<ProposalReview>>();
  private counts = { hits: 0, reviews: 0 };

  constructor(max = REVIEW_CACHE_MAX) {
    this.reviews = new LruCache(max);
  }

  get stats(): ReviewCacheStats {
    return { ...this.counts };
  }

  /** The review kept for `key`, or `run`'s, then kept. */
  async review(key: string, run: () => Promise<ProposalReview>): Promise<ProposalReview> {
    const kept = this.reviews.get(key);
    if (kept !== undefined) {
      this.counts.hits++;
      return kept;
    }
    const inFlight = this.pending.get(key);
    if (inFlight !== undefined) {
      this.counts.hits++;
      return inFlight;
    }
    this.counts.reviews++;
    const promise = run().then((review) => {
      this.reviews.set(key, review);
      return review;
    });
    this.pending.set(key, promise);
    try {
      return await promise;
    } finally {
      this.pending.delete(key);
    }
  }
}
