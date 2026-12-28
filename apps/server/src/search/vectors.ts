// The vectors of all passages in one block of memory, and which of them are nearest to a question (#665). Pure; runs in the worker of
// `vector-index.ts`, since comparing 200,000 of them takes 50 ms.
import type { KNOWLEDGE_VECTOR_BYTES } from "@c4visual/api-contract";

/** Written out, because the worker starts in a moment without the contract; the type keeps the two equal. */
const WIDTH: typeof KNOWLEDGE_VECTOR_BYTES = 256;

export interface VectorBatch {
  /** The numbers of the passages, and beside each whose passage it is: `p12` for a page, `d…` for a document. */
  readonly passages: Float64Array;
  readonly owners: readonly string[];
  /** Their vectors one after the other. */
  readonly vectors: Int8Array;
}

export interface Near {
  readonly owner: string;
  readonly passage: number;
  /** From -1 to 1, as the cosine. */
  readonly nearness: number;
}

/** A vector has the length 1, times this, so that its numbers fill a byte. */
const SCALE = 254;

export class VectorStore {
  private vectors = new Int8Array(0);
  private passages = new Float64Array(0);
  /** Of each vector the place of its owner in `names`. */
  private owners = new Int32Array(0);
  private readonly names: string[] = [];
  private readonly places = new Map<string, number>();
  size = 0;

  add({ passages, owners, vectors }: VectorBatch): void {
    const size = this.size + passages.length;
    if (size > this.passages.length) this.grow(Math.max(size, this.passages.length * 2, 1024));
    this.vectors.set(vectors, this.size * WIDTH);
    this.passages.set(passages, this.size);
    for (const [at, owner] of owners.entries()) {
      let place = this.places.get(owner);
      if (place === undefined) {
        place = this.names.push(owner) - 1;
        this.places.set(owner, place);
      }
      this.owners[this.size + at] = place;
    }
    this.size = size;
  }

  /** The nearest passage of each of the `limit` nearest owners among `allowed`, the nearest first. */
  nearest(question: Int8Array, allowed: readonly string[], limit: number): Near[] {
    const isAllowed = new Uint8Array(this.names.length);
    for (const owner of allowed) {
      const place = this.places.get(owner);
      if (place !== undefined) isAllowed[place] = 1;
    }
    const best = new Int32Array(this.names.length);
    const of = new Int32Array(this.names.length).fill(-1);
    const { vectors, owners } = this;
    for (let at = 0; at < this.size; at++) {
      const owner = owners[at] as number;
      if (isAllowed[owner] === 0) continue;
      let sum = 0;
      for (let from = at * WIDTH, number = 0; number < WIDTH; number++)
        sum += (question[number] as number) * (vectors[from + number] as number);
      if (of[owner] === -1 || sum > (best[owner] as number)) {
        best[owner] = sum;
        of[owner] = at;
      }
    }
    return [...of.entries()]
      .filter(([, at]) => at !== -1)
      .sort(
        ([a, first], [b, second]) => (best[b] as number) - (best[a] as number) || first - second,
      )
      .slice(0, limit)
      .map(([owner, at]) => ({
        owner: this.names[owner] as string,
        passage: this.passages[at] as number,
        nearness: (best[owner] as number) / (SCALE * SCALE),
      }));
  }

  private grow(room: number): void {
    const vectors = new Int8Array(room * WIDTH);
    vectors.set(this.vectors.subarray(0, this.size * WIDTH));
    const passages = new Float64Array(room);
    passages.set(this.passages.subarray(0, this.size));
    const owners = new Int32Array(room);
    owners.set(this.owners.subarray(0, this.size));
    Object.assign(this, { vectors, passages, owners });
  }
}
