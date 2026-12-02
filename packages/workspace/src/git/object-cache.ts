/**
 * The default bound of a `GitWorkspace`'s memory of reads by full object id: 16 MiB. A
 * workspace of a few hundred `.c4v` and `.bpmn` files is about 1-3 MiB of blobs, so several
 * versions of it, their listings and diffs fit.
 */
export const DEFAULT_OBJECT_CACHE_BYTES = 16 * 1024 * 1024;

/** What one entry costs beside its bytes: the key, the map entry and the record. */
const ENTRY_OVERHEAD = 64;

/**
 * The answers of git reads that name every object by its full id: an object never changes,
 * so neither does its content, a listing of its tree or a diff of two of them. Least recently used
 * first out, bounded by bytes (the answers' lengths plus their keys); an answer larger than the
 * whole bound is not kept. `0` keeps nothing. Answers are kept as given: callers never write to a
 * buffer they got.
 */
export class ObjectCache<V> {
  private readonly entries = new Map<string, { readonly value: V; readonly bytes: number }>();
  private used = 0;
  private readonly limit: number;

  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new RangeError(`object cache bound must be a non-negative integer, got ${limit}`);
    }
    this.limit = limit;
  }

  /** The bytes the kept answers take. */
  get size(): number {
    return this.used;
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    // Used again: last out.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Keeps `value` (of `bytes` bytes), dropping the least recently used answers to make room. */
  set(key: string, value: V, bytes: number): void {
    const cost = bytes + key.length + ENTRY_OVERHEAD;
    const known = this.entries.get(key);
    if (known !== undefined) {
      this.entries.delete(key);
      this.used -= known.bytes;
    }
    if (cost > this.limit) return;
    for (const [oldest, entry] of this.entries) {
      if (this.used + cost <= this.limit) break;
      this.entries.delete(oldest);
      this.used -= entry.bytes;
    }
    this.entries.set(key, { value, bytes: cost });
    this.used += cost;
  }
}
