/** A small least-recently-used cache: `get` and `set` refresh an entry, the oldest one goes first. */
export class LruCache<K, V> {
  readonly capacity: number;
  private readonly entries = new Map<K, V>();

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`LRU capacity must be a positive integer, got ${capacity}`);
    }
    this.capacity = capacity;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: K): V | undefined {
    if (!this.entries.has(key)) return undefined;
    const value = this.entries.get(key) as V;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  set(key: K, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  delete(key: K): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * What `cache` has for `key`, else what `read` answers, kept while it is being read already, so that everybody who asks meanwhile gets the same.
 * One that fails is not kept: the next one who asks tries again.
 */
export function remembered<K, T>(
  cache: LruCache<K, Promise<T>>,
  key: K,
  read: () => Promise<T>,
): Promise<T> {
  const kept = cache.get(key);
  if (kept !== undefined) return kept;
  const reading = read();
  cache.set(key, reading);
  reading.catch(() => {
    // Somebody may have forgotten it and read it anew meanwhile.
    if (cache.get(key) === reading) cache.delete(key);
  });
  return reading;
}

/**
 * A least-recently-used cache bounded by bytes: each entry is set with its size, and the oldest
 * entries go first until the total fits `maxBytes`. An entry larger than `maxBytes` is not kept.
 */
export class ByteLruCache<K, V> {
  readonly maxBytes: number;
  private readonly entries = new Map<K, { readonly value: V; readonly bytes: number }>();
  private total = 0;

  constructor(maxBytes: number) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
      throw new RangeError(`LRU byte bound must be a non-negative integer, got ${maxBytes}`);
    }
    this.maxBytes = maxBytes;
  }

  /** The entries kept. */
  get size(): number {
    return this.entries.size;
  }

  /** The bytes of every entry kept, as they were set. */
  get bytes(): number {
    return this.total;
  }

  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  /** Keeps `value` as the newest entry (`bytes`: its size); false if it is larger than the bound. */
  set(key: K, value: V, bytes: number): boolean {
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      throw new RangeError(`LRU entry size must be a non-negative integer, got ${bytes}`);
    }
    this.delete(key);
    if (bytes > this.maxBytes) return false;
    this.entries.set(key, { value, bytes });
    this.total += bytes;
    while (this.total > this.maxBytes) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.delete(oldest.value);
    }
    return true;
  }

  delete(key: K): boolean {
    const entry = this.entries.get(key);
    if (entry === undefined) return false;
    this.entries.delete(key);
    this.total -= entry.bytes;
    return true;
  }
}
