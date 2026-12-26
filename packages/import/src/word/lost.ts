import { WORD_LOST_KINDS, type WordLost, type WordLostKind } from "@c4visual/api-contract";

/** Counts what a text leaves out. */
export class LostContent {
  private readonly counts = new Map<WordLostKind, number>();
  /** The place each kind was last counted at, see {@link addAt}. */
  private readonly places = new Map<WordLostKind, unknown>();

  add(kind: WordLostKind): void {
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1);
  }

  /** Counts a kind once per place: Word cuts one struck-out sentence into any number of runs. */
  addAt(kind: WordLostKind, place: unknown): void {
    if (this.counts.has(kind) && this.places.get(kind) === place) return;
    this.places.set(kind, place);
    this.add(kind);
  }

  /** What was counted, in the order of `WORD_LOST_KINDS`. */
  list(): WordLost[] {
    return WORD_LOST_KINDS.flatMap((kind) => {
      const count = this.counts.get(kind);
      return count === undefined ? [] : [{ kind, count }];
    });
  }
}
