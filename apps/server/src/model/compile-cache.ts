import type { CompileResult } from "@c4visual/engine";
import { and, desc, eq, lt, lte, ne, notInArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { compiledModels } from "../db/schema.ts";
import { LruCache } from "./lru.ts";

/** Where `CompileCache.get` found a result. */
export interface CompileCacheStats {
  /** Answered from the in-memory LRU. */
  readonly memoryHits: number;
  /** Loaded from `compiled_models`. */
  readonly databaseHits: number;
  /** Compiled, because neither had it. */
  readonly compiles: number;
}

interface Logger {
  warn(object: object, message: string): void;
}

/**
 * Which rows of the current engine version `CompileCache.prune` keeps, besides the
 * commits that refs point to: a row stays if it is one of the newest `keepNewest` or was used
 * within `maxAgeDays`.
 */
export interface CompileCachePrunePolicy {
  /** Rows kept by recency (`created_at`, newest first; ties by commit). 0 = none. */
  readonly keepNewest: number;
  /**
   * Rows used (`last_used_at`: stored or read, written at most once a day) within this many days
   * are kept. 0 = no age rule (only `keepNewest` counts).
   */
  readonly maxAgeDays: number;
}

/** Rows `CompileCache.prune` deleted. */
export interface CompileCachePruneResult {
  /** Rows of other engine versions (never served again). */
  readonly otherVersions: number;
  /** Rows of this version outside the policy and not at a ref. */
  readonly expired: number;
}

const DAY_MS = 24 * 60 * 60_000;

/** A result in memory and the time its row's `last_used_at` was last known to be written (ms). */
interface MemoryEntry {
  readonly result: CompileResult;
  usedAt: number;
}

export interface CompileCacheOptions {
  readonly db: Database;
  /** See `engineVersion()`; part of the key, so results of another compiler are never served. */
  readonly engineVersion: string;
  /** Results kept in memory. */
  readonly capacity: number;
  readonly log: Logger;
  /** Clock of `last_used_at`. Default: the system clock. */
  readonly now?: () => Date;
}

/**
 * Compile results by commit SHA (overview §4, invariant 1: derived data): an in-memory LRU in
 * front of the `compiled_models` table. A commit's tree never changes and compiling is
 * deterministic, so a SHA that either level holds is never compiled again, and concurrent
 * requests for the same SHA share one load or compile. The table is a cache: when it fails, the
 * request still gets its result (logged as a warning). A read from either level marks the row
 * used (`last_used_at`, at most once a day per row), which the prune's age rule counts from.
 *
 * Results are shared between callers: treat them as read-only.
 */
export class CompileCache {
  private readonly db: Database;
  private readonly version: string;
  private readonly log: Logger;
  private readonly now: () => Date;
  private readonly memory: LruCache<string, MemoryEntry>;
  private readonly pending = new Map<string, Promise<CompileResult>>();
  /** The same for {@link getAside}, whose results do not enter the memory. */
  private readonly pendingAside = new Map<string, Promise<CompileResult>>();
  private counts = { memoryHits: 0, databaseHits: 0, compiles: 0 };

  constructor(options: CompileCacheOptions) {
    this.db = options.db;
    this.version = options.engineVersion;
    this.log = options.log;
    this.now = options.now ?? (() => new Date());
    this.memory = new LruCache(options.capacity);
  }

  get engineVersion(): string {
    return this.version;
  }

  get stats(): CompileCacheStats {
    return { ...this.counts };
  }

  /** True if the result of `commit` is in memory (no IO). */
  has(commit: string): boolean {
    return this.memory.has(commit);
  }

  /**
   * The result for `commit`: from memory, else from the table, else from `compile` (then
   * stored in both). `compile` must compile exactly the tree of `commit`.
   */
  get(commit: string, compile: () => Promise<CompileResult>): Promise<CompileResult> {
    const cached = this.memory.get(commit);
    if (cached !== undefined) {
      this.counts.memoryHits++;
      const now = this.now();
      if (now.getTime() - cached.usedAt < DAY_MS) return Promise.resolve(cached.result);
      // A day since the row was last marked: mark it now, once (the entry takes the new time
      // first, so concurrent hits do not write again).
      cached.usedAt = now.getTime();
      return this.markUsed(commit, now).then(() => cached.result);
    }
    let loading = this.pending.get(commit);
    if (loading === undefined) {
      loading = this.load(commit, compile).finally(() => this.pending.delete(commit));
      this.pending.set(commit, loading);
    }
    return loading;
  }

  /**
   * The result for `commit` as {@link get} finds it, but not kept in memory: for a look at many versions (every open
   * proposal's), which must not push out the models the open pages need.
   */
  async getAside(commit: string, compile: () => Promise<CompileResult>): Promise<CompileResult> {
    if (this.memory.has(commit)) return this.get(commit, compile);
    let loading = this.pending.get(commit) ?? this.pendingAside.get(commit);
    if (loading === undefined) {
      loading = this.loadAside(commit, compile).finally(() => this.pendingAside.delete(commit));
      this.pendingAside.set(commit, loading);
    }
    return loading;
  }

  private async loadAside(commit: string, compile: () => Promise<CompileResult>) {
    const stored = await this.fetch(commit);
    if (stored !== undefined) {
      this.counts.databaseHits++;
      await this.markUsed(commit, this.now());
      return stored.result;
    }
    const result = await compile();
    this.counts.compiles++;
    await this.store(commit, result);
    return result;
  }

  /**
   * Stores a result computed elsewhere, e.g. the staged compile of an upload once it is committed:
   * the new commit's tree is exactly the files that were compiled.
   */
  async put(commit: string, result: CompileResult): Promise<void> {
    this.memory.set(commit, { result, usedAt: this.now().getTime() });
    await this.store(commit, result);
  }

  /**
   * Bounds the table: deletes the rows of other engine versions, then the rows of this
   * version that are neither among the newest `policy.keepNewest` (by `created_at`), nor used
   * within `policy.maxAgeDays` (`last_used_at`, at `now`), nor the result of a commit in
   * `refCommits()`: the commits branches and tags point to (open proposal heads and their targets
   * included). `refCommits` is called only if some row is outside the policy, so a small table
   * costs no git call. Throws what the table or `refCommits` throws; deleting a row only costs a
   * compile later.
   */
  async prune(
    policy: CompileCachePrunePolicy,
    refCommits: () => Promise<Iterable<string>>,
    now: Date = new Date(),
  ): Promise<CompileCachePruneResult> {
    const otherVersions = await this.db
      .delete(compiledModels)
      .where(ne(compiledModels.engineVersion, this.version))
      .returning({ commit: compiledModels.commitSha });
    const newest = this.db
      .select({ commit: compiledModels.commitSha })
      .from(compiledModels)
      .where(eq(compiledModels.engineVersion, this.version))
      .orderBy(desc(compiledModels.createdAt), desc(compiledModels.commitSha))
      .limit(policy.keepNewest);
    const outside = and(
      eq(compiledModels.engineVersion, this.version),
      notInArray(compiledModels.commitSha, newest),
      policy.maxAgeDays > 0
        ? lt(compiledModels.lastUsedAt, new Date(now.getTime() - policy.maxAgeDays * DAY_MS))
        : undefined,
    );
    const [candidate] = await this.db
      .select({ commit: compiledModels.commitSha })
      .from(compiledModels)
      .where(outside)
      .limit(1);
    if (candidate === undefined) return { otherVersions: otherVersions.length, expired: 0 };
    const keep = [...new Set(await refCommits())].sort();
    const expired = await this.db
      .delete(compiledModels)
      .where(and(outside, notInArray(compiledModels.commitSha, keep)))
      .returning({ commit: compiledModels.commitSha });
    return { otherVersions: otherVersions.length, expired: expired.length };
  }

  private async load(commit: string, compile: () => Promise<CompileResult>) {
    const stored = await this.fetch(commit);
    if (stored !== undefined) {
      this.counts.databaseHits++;
      const now = this.now();
      let usedAt = stored.lastUsedAt.getTime();
      if (now.getTime() - usedAt >= DAY_MS) {
        await this.markUsed(commit, now);
        usedAt = now.getTime();
      }
      this.memory.set(commit, { result: stored.result, usedAt });
      return stored.result;
    }
    const result = await compile();
    this.counts.compiles++;
    this.memory.set(commit, { result, usedAt: this.now().getTime() });
    await this.store(commit, result);
    return result;
  }

  private async fetch(
    commit: string,
  ): Promise<{ result: CompileResult; lastUsedAt: Date } | undefined> {
    try {
      const [row] = await this.db
        .select({ result: compiledModels.result, lastUsedAt: compiledModels.lastUsedAt })
        .from(compiledModels)
        .where(this.rowOf(commit));
      return row;
    } catch (error) {
      this.log.warn({ err: error, commit }, "compile cache: read failed");
      return undefined;
    }
  }

  private rowOf(commit: string) {
    return and(
      eq(compiledModels.commitSha, commit),
      eq(compiledModels.engineVersion, this.version),
    );
  }

  /**
   * Sets the row's `last_used_at` to `now` unless it was set within a day (also by another
   * process): at most one write a day per row. Never throws; a failure is logged as a warning.
   */
  private async markUsed(commit: string, now: Date): Promise<void> {
    try {
      await this.db
        .update(compiledModels)
        .set({ lastUsedAt: now })
        .where(
          and(this.rowOf(commit), lte(compiledModels.lastUsedAt, new Date(now.getTime() - DAY_MS))),
        );
    } catch (error) {
      this.log.warn({ err: error, commit }, "compile cache: use mark failed");
    }
  }

  private async store(commit: string, result: CompileResult): Promise<void> {
    try {
      const now = this.now();
      await this.db
        .insert(compiledModels)
        .values({ commitSha: commit, engineVersion: this.version, result, lastUsedAt: now })
        .onConflictDoNothing();
    } catch (error) {
      this.log.warn({ err: error, commit }, "compile cache: write failed");
    }
  }
}
