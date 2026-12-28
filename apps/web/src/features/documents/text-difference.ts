/**
 * Two versions of a document's text as one text that says what was added, removed and rewritten (#570): blocks, entries of
 * a list and rows of a table first, then the words inside of what was only rewritten. Pure: the trees of `@c4visual/markdown`
 * in, a tree with the changes out (`text-difference-view.tsx` draws it). What reads the same is no change: `same-text.ts` says
 * when, and a part is only `rewritten` when something in it is marked.
 */
import { type Align, type Block, hasContent, type Inline, type ListItem } from "@c4visual/markdown";
import {
  blockKey,
  isBlank,
  itemKey,
  lineKey,
  merged,
  nested,
  rowKey,
  type Word,
  wordsOf,
} from "./same-text";

export type PartState = "same" | "added" | "removed";

type Picture = Extract<Inline, { kind: "picture" }>;

/** A piece of a line, in the order it is read. */
export interface Piece {
  readonly state: PartState;
  readonly nodes: readonly Inline[];
}

/** A picture that took the place of another one, or whose description changed. */
export interface PicturePair {
  readonly before: Picture;
  readonly after: Picture;
}

/** A line that was rewritten: its words, and the pictures that changed in it. */
export interface LineDifference {
  readonly pieces: readonly Piece[];
  readonly pictures: readonly PicturePair[];
}

export type RowDifference =
  | { readonly state: PartState; readonly cells: readonly (readonly Inline[])[] }
  | { readonly state: "rewritten"; readonly cells: readonly LineDifference[] };

export interface ItemDifference {
  /** `rewritten`: the entry stands on both sides, `blocks` say what changed in it. */
  readonly state: PartState | "rewritten";
  readonly item: ListItem;
  readonly blocks: readonly BlockDifference[];
  /** The entry's number in an ordered list, on the side it is on (the new one, unless it was removed). */
  readonly number: number;
}

export type BlockDifference =
  | { readonly state: PartState; readonly block: Block }
  | {
      readonly state: "rewritten";
      readonly kind: "line";
      /** The new block: a heading or a paragraph. */
      readonly block: Extract<Block, { kind: "heading" | "paragraph" }>;
      readonly line: LineDifference;
    }
  | {
      readonly state: "rewritten";
      readonly kind: "list";
      readonly block: Extract<Block, { kind: "list" }>;
      readonly items: readonly ItemDifference[];
    }
  | {
      readonly state: "rewritten";
      readonly kind: "table";
      readonly align: readonly Align[];
      readonly head: RowDifference;
      readonly rows: readonly RowDifference[];
    }
  | {
      readonly state: "rewritten";
      readonly kind: "quote";
      readonly blocks: readonly BlockDifference[];
    };

/** Comparisons of two parts at most, all together: some tenths of a second. A longer text stays coarser. */
const BUDGET = 8_000_000;
/** Looking up a word costs about this many of them. */
const WORD_COST = 20;
/** So many new parts are tried for each removed one: what was rewritten stands near its place. */
const NEAR = 25;

/** Two lines with less in common read better as one removed and one added. */
const ALIKE = 0.4;

/** What changed from `before` to `after`; `undefined` when the texts are too long to compare. */
export function textDifference(
  before: readonly Block[],
  after: readonly Block[],
  budget: Budget = { left: BUDGET },
): readonly BlockDifference[] | undefined {
  return blocksOf(before, after, budget);
}

/** Whether anything changed: a text can be written in another way and say the same. */
export function saysSomethingElse(parts: readonly BlockDifference[]): boolean {
  return parts.some(({ state }) => state !== "same");
}

export interface Budget {
  left: number;
}

/** The longest run of equal parts in the same order, and between two of them what only one side has. */
export function align<T>(
  a: readonly T[],
  b: readonly T[],
  keyOf: (part: T) => string,
  budget: Budget,
): { readonly state: PartState; readonly part: T; readonly place: number }[] | undefined {
  const cells = a.length * b.length;
  if (cells > budget.left) return undefined;
  budget.left -= cells;
  const left = a.map(keyOf);
  const right = b.map(keyOf);
  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] =
        left[i] === right[j]
          ? (common[(i + 1) * width + j + 1] as number) + 1
          : Math.max(common[(i + 1) * width + j] as number, common[i * width + j + 1] as number);
    }
  }
  const parts: { state: PartState; part: T; place: number }[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && left[i] === right[j]) {
      parts.push({ state: "same", part: b[j] as T, place: j });
      i++;
      j++;
    } else if (
      i < a.length &&
      (j >= b.length ||
        (common[(i + 1) * width + j] as number) >= (common[i * width + j + 1] as number))
    ) {
      parts.push({ state: "removed", part: a[i] as T, place: i });
      i++;
    } else {
      parts.push({ state: "added", part: b[j] as T, place: j });
      j++;
    }
  }
  return parts;
}

interface Rewritten<T, D> {
  readonly before: T;
  readonly after: T;
  readonly place: number;
  readonly difference: D;
}

type Paired<T, D> =
  | { readonly state: PartState; readonly part: T; readonly place: number }
  | ({ readonly state: "rewritten" } & Rewritten<T, D>);

/**
 * {@link align}, and between two equal parts each removed one with the first added one after it that it was rewritten into
 * (`rewrite`), so the order of both sides stays.
 */
function pairUp<T, D>(
  a: readonly T[],
  b: readonly T[],
  keyOf: (part: T) => string,
  rewrite: (before: T, after: T) => D | undefined,
  budget: Budget,
): Paired<T, D>[] | undefined {
  const aligned = align(a, b, keyOf, budget);
  if (aligned === undefined) return undefined;
  const result: Paired<T, D>[] = [];
  let run: typeof aligned = [];
  const flush = () => {
    const removed = run.filter(({ state }) => state === "removed");
    const added = run.filter(({ state }) => state === "added");
    let next = 0;
    for (const old of removed) {
      let found: Rewritten<T, D> | undefined;
      let at = next;
      const end = Math.min(added.length, next + NEAR);
      for (; at < end && found === undefined; at++) {
        const { part, place } = added[at] as (typeof added)[number];
        const difference = rewrite(old.part, part);
        if (difference !== undefined) found = { before: old.part, after: part, place, difference };
      }
      if (found === undefined) result.push(old);
      else {
        for (const fresh of added.slice(next, at - 1)) result.push(fresh);
        result.push({ state: "rewritten", ...found });
        next = at;
      }
    }
    for (const fresh of added.slice(next)) result.push(fresh);
    run = [];
  };
  for (const part of aligned) {
    if (part.state === "same") {
      flush();
      result.push(part);
    } else run.push(part);
  }
  flush();
  return result;
}

function blocksOf(
  before: readonly Block[],
  after: readonly Block[],
  budget: Budget,
): BlockDifference[] | undefined {
  // An empty heading or paragraph is nothing to read, so nothing to mark either.
  const [old, now] = [before, after].map((blocks) => blocks.filter((one) => blockKey(one) !== ""));
  return pairUp(
    old as Block[],
    now as Block[],
    blockKey,
    (a, b) => rewriteBlock(a, b, budget),
    budget,
  )?.map((part) =>
    part.state === "rewritten" ? part.difference : { state: part.state, block: part.part },
  );
}

function rewriteBlock(before: Block, after: Block, budget: Budget): BlockDifference | undefined {
  if (
    (before.kind === "heading" && after.kind === "heading" && before.level === after.level) ||
    (before.kind === "paragraph" && after.kind === "paragraph")
  ) {
    const line = rewriteLine(before.children, after.children, budget);
    return line && { state: "rewritten", kind: "line", block: after, line };
  }
  if (before.kind === "list" && after.kind === "list" && before.ordered === after.ordered) {
    // Every entry has another number then.
    if (after.ordered && before.start !== after.start) return undefined;
    const items = pairUp(
      before.items,
      after.items,
      itemKey,
      (a, b) => rewriteItem(a, b, budget),
      budget,
    );
    if (items === undefined || !items.some(({ state }) => isKept(state))) return undefined;
    return {
      state: "rewritten",
      kind: "list",
      block: after,
      items: items.map((part): ItemDifference => {
        const number = (part.state === "removed" ? before.start : after.start) + part.place;
        return part.state === "rewritten"
          ? { state: "rewritten", item: part.after, blocks: part.difference, number }
          : { state: part.state, item: part.part, blocks: [], number };
      }),
    };
  }
  if (before.kind === "table" && after.kind === "table") {
    const rows = pairUp(
      before.rows,
      after.rows,
      rowKey,
      (a, b) => rewriteRow(a, b, budget),
      budget,
    )?.map(rowOf);
    if (rows === undefined) return undefined;
    const sameHead = rowKey(before.head) === rowKey(after.head);
    const head = sameHead ? undefined : rewriteRow(before.head, after.head, budget);
    if (!sameHead && head === undefined) return undefined;
    return {
      state: "rewritten",
      kind: "table",
      align: after.align,
      head:
        head === undefined
          ? { state: "same", cells: after.head }
          : { state: "rewritten", cells: head },
      rows,
    };
  }
  if (before.kind === "quote" && after.kind === "quote") {
    const blocks = blocksOf(before.blocks, after.blocks, budget);
    if (blocks === undefined || !blocks.some(({ state }) => isKept(state))) return undefined;
    return { state: "rewritten", kind: "quote", blocks };
  }
  return undefined;
}

const isKept = (state: PartState | "rewritten") => state === "same" || state === "rewritten";

function rowOf(part: Paired<readonly (readonly Inline[])[], LineDifference[]>): RowDifference {
  return part.state === "rewritten"
    ? { state: "rewritten", cells: part.difference }
    : { state: part.state, cells: part.part };
}

function rewriteItem(
  before: ListItem,
  after: ListItem,
  budget: Budget,
): readonly BlockDifference[] | undefined {
  // A tick is no word: such an entry stands there twice, once with it and once without.
  if (before.checked !== after.checked) return undefined;
  const blocks = blocksOf(before.blocks, after.blocks, budget);
  return blocks?.some(({ state }) => isKept(state)) === true ? blocks : undefined;
}

function rewriteRow(
  before: readonly (readonly Inline[])[],
  after: readonly (readonly Inline[])[],
  budget: Budget,
): LineDifference[] | undefined {
  if (before.length !== after.length) return undefined;
  const same = before.filter((cell, index) => lineKey(cell) === lineKey(after[index] ?? [])).length;
  const cells = before.map((cell, index) => differenceOfLine(cell, after[index] ?? [], budget));
  if (cells.some((cell) => cell === undefined)) return undefined;
  const lines = cells as LineDifference[];
  return same > 0 || lines.some(isAlike) ? lines : undefined;
}

function rewriteLine(
  before: readonly Inline[],
  after: readonly Inline[],
  budget: Budget,
): LineDifference | undefined {
  if (!mayBeAlike(before, after, budget)) return undefined;
  const line = differenceOfLine(before, after, budget);
  return line !== undefined && isAlike(line) ? line : undefined;
}

/** {@link isAlike} can only be true when both lines have enough words in common, in whatever order: that is told quickly. */
function mayBeAlike(before: readonly Inline[], after: readonly Inline[], budget: Budget): boolean {
  const [ours, theirs] = [wordsOf(before), wordsOf(after)];
  const cost = (ours.length + theirs.length) * WORD_COST;
  if (cost > budget.left) return false;
  budget.left -= cost;
  const words = new Map<string, number>();
  let [common, old, now] = [0, 0, 0];
  for (const { piece } of ours) {
    if (!("text" in piece)) continue;
    old += piece.text.trim().length;
    words.set(piece.text, (words.get(piece.text) ?? 0) + 1);
  }
  for (const { piece } of theirs) {
    if (!("text" in piece)) continue;
    now += piece.text.trim().length;
    const left = words.get(piece.text) ?? 0;
    if (left === 0) continue;
    words.set(piece.text, left - 1);
    common += piece.text.trim().length;
  }
  const most = Math.max(old, now);
  return most === 0 || common / most >= ALIKE;
}

/** Enough of the line stays to read it as one, or it holds nothing but pictures on both sides. */
function isAlike({ pieces, pictures }: LineDifference): boolean {
  const lengths = { same: 0, added: 0, removed: 0 };
  for (const { state, nodes } of pieces) lengths[state] += lengthOf(nodes);
  const most = lengths.same + Math.max(lengths.added, lengths.removed);
  return most === 0 ? pictures.length > 0 : lengths.same / most >= ALIKE;
}

function lengthOf(nodes: readonly Inline[]): number {
  return nodes.reduce((sum, node) => {
    if ("children" in node) return sum + lengthOf(node.children);
    return sum + (node.kind === "text" || node.kind === "code" ? node.text.trim().length : 0);
  }, 0);
}

function differenceOfLine(
  before: readonly Inline[],
  after: readonly Inline[],
  budget: Budget,
): LineDifference | undefined {
  const aligned = align(wordsOf(before), wordsOf(after), ({ key }) => key, budget);
  if (aligned === undefined) return undefined;
  const pictureOf = (state: PartState) =>
    aligned.flatMap(({ state: is, part }) =>
      is === state && part.piece.kind === "picture" ? [part.piece] : [],
    );
  const added = pictureOf("added");
  // The same picture on both sides was moved or got a link: it is gone in one place and new in the other.
  const pictures = pictureOf("removed").flatMap((before, index): PicturePair[] => {
    const after = added[index];
    return after === undefined || (before.hash === after.hash && before.alt === after.alt)
      ? []
      : [{ before, after }];
  });
  const paired = new Set<unknown>(pictures.flatMap(({ before, after }) => [before, after]));
  const runs: { state: PartState; words: Word[] }[] = [];
  const push = (state: PartState, words: readonly Word[]) => {
    const last = runs.at(-1);
    if (last?.state === state) last.words.push(...words);
    else runs.push({ state, words: [...words] });
  };
  // All that was removed between two words that stay, then all that was added: "rot blau" reads better than
  // "rot" struck, one new word, "blau" struck. A space alone between two changes belongs to both.
  let gone: Word[] = [];
  let fresh: Word[] = [];
  let blanks: Word[] = [];
  const flush = () => {
    // A space both changes end with stays.
    const [last, other] = [gone.at(-1), fresh.at(-1)];
    if (last !== undefined && other !== undefined && blanks.length === 0) {
      if (last.key === other.key && isBlank(other)) {
        gone.pop();
        blanks = [fresh.pop() as Word];
      }
    }
    if (gone.length > 0) push("removed", gone);
    if (fresh.length > 0) push("added", fresh);
    if (blanks.length > 0) push("same", blanks);
    [gone, fresh, blanks] = [[], [], []];
  };
  for (const { state, part } of aligned) {
    if (paired.has(part.piece)) continue;
    if (state === "same") {
      if (isBlank(part) && gone.length + fresh.length > 0) {
        blanks.push(part);
        continue;
      }
      flush();
      push("same", [part]);
      continue;
    }
    if (blanks.length > 0 && gone.length > 0 && fresh.length > 0) {
      gone.push(...blanks);
      fresh.push(...blanks);
      blanks = [];
    } else if (blanks.length > 0) flush();
    (state === "removed" ? gone : fresh).push(part);
  }
  flush();
  return {
    pieces: runs.map(({ state, words }) => ({ state, nodes: joined(words) })),
    pictures,
  };
}

/** The words as inline nodes again: neighbours with the same marks in one node. */
const joined = (words: readonly Word[]): Inline[] =>
  withoutBareLinks(nested(merged(words.map(({ key: _, ...run }) => run))));

/** A space that was cut out of a link is no link: one without a label would show its address. */
function withoutBareLinks(nodes: readonly Inline[]): Inline[] {
  return nodes.flatMap((node): Inline[] => {
    if (!("children" in node)) return [node];
    const children = withoutBareLinks(node.children);
    return node.kind === "link" && !hasContent(children) ? children : [{ ...node, children }];
  });
}
