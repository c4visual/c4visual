// The commits a version contains, and what the app renamed or moved between two of them (ADR-0049 §7, #558). Pure: `histories.ts` reads
// the facts from git and the database, so every rule here is tested on parents and renames written by hand
// (`test/document-history.test.ts`).

/** What a history is told from. */
export interface HistoryFacts {
  /** Every commit with its parents, each before the ones it contains. */
  readonly parents: ReadonlyMap<string, readonly string[]>;
  /** What the app's own commits renamed, and the files they moved, oldest first. */
  readonly renames: readonly NameStep[];
  readonly moves: readonly NameStep[];
  /**
   * The app's own commits, merges among them, by their trailer alone: a pushed commit can claim it as well. Only for the ref's own
   * line, never for whom to trust (ADR-0021).
   */
  readonly own: ReadonlySet<string>;
  /** The commits a write was recorded for. */
  readonly recorded: readonly string[];
  /** The updates of `main` and the scenarios that brought merges made outside the app, in their order. */
  readonly updates: readonly RefMove[];
  /** The keys of the elements a version has. */
  readonly elements: (commit: string) => Promise<{ has(key: string): boolean }>;
}

/** A commit of the app that renamed keys or moved files: the later name by the earlier one. */
export interface NameStep {
  readonly commit: string;
  readonly later: ReadonlyMap<string, string>;
}

/** The steps of one kind, oldest first. */
class Steps {
  readonly all: readonly NameStep[];
  /** The steps that name something, as what it was or as what it became. */
  private readonly byName = new Map<string, NameStep[]>();

  constructor(all: readonly NameStep[]) {
    this.all = all;
    for (const step of this.all) {
      for (const [from, to] of step.later) {
        for (const name of new Set([from, to])) {
          const steps = this.byName.get(name);
          if (steps === undefined) this.byName.set(name, [step]);
          else steps.push(step);
        }
      }
    }
  }

  naming(name: string): readonly NameStep[] {
    return this.byName.get(name) ?? [];
  }
}

/** Every commit a head contains, and what the app renamed and moved in them. */
class Graph {
  readonly parents: ReadonlyMap<string, readonly string[]>;
  readonly keys: Steps;
  readonly paths: Steps;
  /** Where the ref stood before the update that brought each commit in, as far as it was recorded. */
  private readonly stoodOn = new Map<string, string>();
  /** The app's own commits and those a write was recorded for, one bit for each commit's number. */
  private readonly versions: Uint8Array;
  /** The app's merges: their first parent is the ref they were merged into. */
  private readonly ownMerges: ReadonlySet<string>;
  private readonly before = new Map<string, LineParent>();
  /** The histories of single commits of it, by their head. */
  readonly views = new Map<string, RefHistory>();
  private readonly numbers = new Map<string, number>();
  private readonly order: readonly string[];
  private readonly bases = new Map<string, string | undefined>();
  /** The elements of the versions two branches left from, as far as they were read. */
  private readonly elements = new Map<string, { has(key: string): boolean }>();
  private readonly read: (commit: string) => Promise<{ has(key: string): boolean }>;
  private asked = new Set<string>();
  private prepared = false;
  /** What a commit contains, one bit for each commit's number. */
  private readonly contained = new Map<string, Uint8Array>();

  constructor({ parents, renames, moves, own, recorded, updates, elements }: HistoryFacts) {
    this.parents = parents;
    this.keys = new Steps(renames);
    this.paths = new Steps(moves);
    this.ownMerges = own;
    this.read = elements;
    this.order = [...parents.keys()];
    for (const commit of parents.keys()) this.numbers.set(commit, this.numbers.size);
    this.versions = new Uint8Array((this.numbers.size >> 3) + 1);
    for (const commit of [...own, ...recorded]) {
      const number = this.numbers.get(commit);
      if (number !== undefined) setBit(this.versions, number);
    }
    const seen = new Set<string>();
    for (const { from, to } of updates) {
      const open = [to];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        const before = parents.get(at);
        if (before === undefined || seen.has(at)) continue;
        seen.add(at);
        if (from !== null) this.stoodOn.set(at, from);
        open.push(...before);
      }
    }
  }

  /**
   * The version before `commit` on a ref: its first parent, but for a merge made outside the app the side on which the
   * ref stood before (a `git pull` that was pushed has it as the second parent). Where that was not recorded the
   * only side with versions of a ref; `open` when nothing tells, as in a repository adopted from elsewhere.
   */
  lineParent(commit: string): LineParent {
    let found = this.before.get(commit);
    if (found === undefined) {
      const [first, ...others] = this.parents.get(commit) ?? [];
      found = { parent: first, open: false };
      if (first !== undefined && others.length > 0 && !this.ownMerges.has(commit)) {
        found = this.sideOf(commit, first, others);
      }
      this.before.set(commit, found);
    }
    return found;
  }

  private sideOf(commit: string, first: string, others: readonly string[]): LineParent {
    const stood = this.stoodOn.get(commit);
    const known =
      stood === undefined
        ? undefined
        : [first, ...others].find((side) => this.reaches(side, stood));
    if (known !== undefined) return { parent: known, open: false };
    const here = others.some((other) => this.hasVersions(first, other));
    const there = others.filter((other) => this.hasVersions(other, first));
    if (here && there.length === 0) return { parent: first, open: false };
    // With nothing of its own the first parent is what the branch was merged into (`--no-ff`).
    const [only] = there;
    if (!here && only !== undefined && !this.reaches(only, first)) {
      return { parent: only, open: false };
    }
    return { parent: first, open: true };
  }

  /** Whether `side` contains a version of a ref that `other` does not. */
  private hasVersions(side: string, other: string): boolean {
    if (!this.prepared) {
      // The oldest first: each set is then made of the ones before.
      this.prepared = true;
      for (const commit of this.order.toReversed()) {
        const parents = this.parents.get(commit) ?? [];
        if (parents.length > 1 && !this.ownMerges.has(commit)) {
          for (const parent of parents) this.contentsOf(parent);
        }
      }
    }
    const [mine, theirs] = [this.contentsOf(side), this.contentsOf(other)];
    return this.versions.some(
      (bits, at) => (bits & (mine[at] as number) & ~(theirs[at] as number)) !== 0,
    );
  }

  /** The newest commit two commits both contain. */
  base(a: string, b: string): string | undefined {
    const pair = `${a} ${b}`;
    if (!this.bases.has(pair)) {
      const both = this.order.find((commit) => this.reaches(a, commit) && this.reaches(b, commit));
      this.bases.set(pair, both);
    }
    return this.bases.get(pair);
  }

  /** Whether the version `commit` has an element `key`; yes as long as {@link settle} has not read it. */
  existed(commit: string, key: string): boolean {
    const elements = this.elements.get(commit);
    if (elements === undefined) this.asked.add(commit);
    return elements?.has(key) ?? true;
  }

  /** Forgets which versions were asked for with {@link existed}. */
  listen(): void {
    this.asked = new Set();
  }

  /** Reads the versions that were asked for since {@link listen}; `false` when there are none. */
  async readAsked(): Promise<boolean> {
    const { asked } = this;
    for (const commit of asked) this.elements.set(commit, await this.read(commit));
    return asked.size > 0;
  }

  /** Whether `commit` is, or contains, `other`. */
  reaches(commit: string, other: string): boolean {
    const wanted = this.numbers.get(other);
    return wanted !== undefined && hasBit(this.contentsOf(commit), wanted);
  }

  private contentsOf(commit: string): Uint8Array {
    let bits = this.contained.get(commit);
    if (bits === undefined) {
      bits = new Uint8Array((this.numbers.size >> 3) + 1);
      const open = [commit];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        const number = this.numbers.get(at);
        if (number === undefined || hasBit(bits, number)) continue;
        const known = this.contained.get(at);
        if (known !== undefined) {
          for (const [index, byte] of known.entries()) bits[index] = (bits[index] as number) | byte;
          continue;
        }
        setBit(bits, number);
        open.push(...(this.parents.get(at) ?? []));
      }
      this.contained.set(commit, bits);
    }
    return bits;
  }
}

interface LineParent {
  readonly parent: string | undefined;
  readonly open: boolean;
}

const setBit = (bits: Uint8Array, number: number) => {
  bits[number >> 3] = (bits[number >> 3] as number) | (1 << (number & 7));
};

const hasBit = (bits: Uint8Array, number: number) =>
  ((bits[number >> 3] as number) & (1 << (number & 7))) !== 0;

/**
 * A commit with everything it contains. `line` is its own line of commits, itself first, each followed by the
 * version before ({@link Graph.lineParent}): the versions a ref had. A place on it is told by its index, so a larger one is older.
 */
export class RefHistory {
  readonly head: string;
  readonly line: readonly string[];
  /** The largest index whose version contains each commit. */
  private readonly since = new Map<string, number>();
  private readonly graph: Graph;
  private lastTurn: number | undefined;

  private constructor(head: string, graph: Graph) {
    this.head = head;
    this.graph = graph;
    const line: string[] = [];
    for (let at: string | undefined = head; at !== undefined; at = graph.lineParent(at).parent) {
      line.push(at);
    }
    this.line = line;
    // The oldest version first, so each commit is met at the first version that contains it.
    for (let index = line.length - 1; index >= 0; index--) {
      const open = [line[index] as string];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        if (this.since.has(at)) continue;
        this.since.set(at, index);
        open.push(...(graph.parents.get(at) ?? []));
      }
    }
  }

  /** The history of `head`, one of the commits of `facts`. */
  static of(head: string, facts: HistoryFacts): RefHistory {
    return new RefHistory(head, new Graph(facts));
  }

  /** The history of a commit this one contains. */
  at(commit: string): RefHistory {
    if (commit === this.head) return this;
    let view = this.graph.views.get(commit);
    if (view === undefined) {
      view = new RefHistory(commit, this.graph);
      this.graph.views.set(commit, view);
    }
    return view;
  }

  /** Whether the version at `index` contains `commit`. */
  contains(commit: string, index = 0): boolean {
    return (this.since.get(commit) ?? -1) >= index;
  }

  /** The index of the oldest version that contains `commit`, or `undefined`. */
  oldestWith(commit: string): number | undefined {
    return this.since.get(commit);
  }

  /** The place of a commit on the line, or `undefined`. */
  indexOf(commit: string): number | undefined {
    const index = this.since.get(commit);
    return index !== undefined && this.line[index] === commit ? index : undefined;
  }

  /** Whether the line leaves the first parents somewhere from `index` on: git's own log does not follow it. */
  turnsAfter(index: number): boolean {
    this.lastTurn ??= this.line.findLastIndex(
      (commit, at) =>
        at < this.line.length - 1 && this.graph.parents.get(commit)?.[0] !== this.line[at + 1],
    );
    return this.lastTurn >= index;
  }

  parentsOf(commit: string): readonly string[] {
    return this.graph.parents.get(commit) ?? [];
  }

  /**
   * The result of `work`, which asks for names ({@link laterKeys}, {@link earlierKeys}) and must do nothing else: it
   * runs again when an older version had to be read to tell whether two branches mean the same element.
   */
  settle<T>(work: () => T): Promise<T> {
    return settleAll([this], work);
  }

  /** For {@link settleAll}. */
  get commits(): Pick<Graph, "listen" | "readAsked"> {
    return this.graph;
  }

  /** Whether `commit` is a merge of which nobody can say which side is the ref's own. */
  isOpen(commit: string): boolean {
    return this.graph.lineParent(commit).open;
  }

  /** Whether `commit` is, or contains, `other`. */
  reaches(commit: string, other: string): boolean {
    return this.graph.reaches(commit, other);
  }

  /**
   * What `key`, as it was at `commit`, may be called in the version at `index`. Almost always one name; more
   * when it was renamed on one side of a merge only, or differently on both, where only the version tells;
   * the likely ones first.
   */
  laterKeys(key: string, commit: string, index = 0): ReadonlySet<string> {
    const names = [...this.later(this.graph.keys, key, commit, index)];
    return new Set(names.sort(([, a], [, b]) => Number(b) - Number(a)).map(([name]) => name));
  }

  /**
   * What an element may be called now that was once called `key`, when nobody knows in which version: what it became
   * after the last rename that took the name away. None when no recorded rename did.
   */
  keysSince(key: string): ReadonlySet<string> {
    const left = this.graph.keys.naming(key).findLast((step) => step.later.has(key));
    const before = left === undefined ? undefined : this.parentsOf(left.commit)[0];
    return before === undefined ? new Set() : this.laterKeys(key, before);
  }

  /**
   * What `key`, as it is in the version at `index`, may have been called at `older`, the likeliest first; none
   * when the name was free there or belonged to something else.
   */
  earlierKeys(key: string, older: string, index = 0): EarlierName[] {
    return this.earlier(this.graph.keys, key, older, index);
  }

  /** Where the file at `path` in the version at `index` may have lain at `older`, the likeliest first. */
  earlierPaths(path: string, older: string, index = 0): string[] {
    const moved = this.earlier(this.graph.paths, path, older, index).map(({ name }) => name);
    return [...new Set([...moved, path])];
  }

  /**
   * Follows the renames after `commit` along the graph; `false` for a name that is only possible. A rename on
   * another side of a merge is one of the same element when the version both sides left from had the name. It
   * is then the likely name; the old one stays possible, since a conflict may have been decided for it.
   */
  private later(
    steps: Steps,
    name: string,
    commit: string,
    index: number,
  ): ReadonlyMap<string, boolean> {
    if (steps.naming(name).length === 0) return new Map([[name, true]]);
    const names: KnownName[] = [
      { name, since: commit, until: undefined, gone: false, likely: true },
      ...this.formerNames(steps, name, commit),
    ];
    for (const step of steps.all) {
      if (!this.contains(step.commit, index) || this.reaches(commit, step.commit)) continue;
      const found: KnownName[] = [];
      for (const known of names) {
        const to = step.later.get(known.name);
        if (to === undefined) continue;
        const beside = !this.reaches(step.commit, known.since);
        // Beside a rename that was followed already this one is about another name.
        if (beside && known.since !== commit) continue;
        // A former name is known only where the rename that ended it is not.
        if (known.until !== undefined && (!beside || this.reaches(step.commit, known.until))) {
          continue;
        }
        // On the way to this rename the name was given away or given anew: another element's.
        const reused = steps.naming(known.name).some(
          (other) =>
            other !== step &&
            // The same rename on another side of a merge gave it to the same element.
            !names.some((one) => one.name === known.name && one.since === other.commit) &&
            this.reaches(step.commit, other.commit) &&
            !this.reaches(known.since, other.commit),
        );
        if (reused) continue;
        let { likely } = known;
        if (!beside) known.gone = true;
        else {
          const base = this.graph.base(commit, step.commit);
          if (base === undefined) continue;
          if (steps === this.graph.keys && !this.graph.existed(base, known.name)) continue;
          if (known.until === undefined) {
            // Given away and back, or anew, on this side: whether it is the same one is not told.
            likely = !steps
              .naming(name)
              .some(
                (other) =>
                  this.reaches(commit, other.commit) && !this.reaches(step.commit, other.commit),
              );
            if (likely) known.likely = false;
          }
        }
        found.push({ name: to, since: step.commit, until: undefined, gone: false, likely });
      }
      for (const known of names) {
        // Given to another element: whatever bore the name before was deleted. Not where it was still there, since a `local`
        // element mapped onto one of the catalog takes the name of that one without ending it.
        const given =
          !known.gone &&
          known.until === undefined &&
          this.reaches(step.commit, known.since) &&
          step.commit !== known.since &&
          [...step.later].some(
            ([from, to]) =>
              to === known.name && !names.some((one) => one.name === from && !one.gone),
          );
        if (!given) continue;
        const [before] = this.parentsOf(step.commit);
        if (steps !== this.graph.keys || before === undefined) continue;
        if (!this.graph.existed(before, known.name)) known.gone = true;
      }
      names.push(...found);
    }
    const later = new Map<string, boolean>();
    for (const known of names) {
      if (known.gone || known.until !== undefined) continue;
      later.set(known.name, known.likely || later.get(known.name) === true);
    }
    return later;
  }

  /** What `name` was called before `commit`: a branch that left before then knows it by such a name. */
  private formerNames(steps: Steps, name: string, commit: string): KnownName[] {
    const names: KnownName[] = [];
    let current = name;
    for (const step of steps.all.toReversed()) {
      if (!this.reaches(commit, step.commit)) continue;
      const from = [...step.later].find(([, to]) => to === current)?.[0];
      if (from !== undefined) {
        names.push({ name: from, since: commit, until: step.commit, gone: false, likely: true });
        current = from;
        // Given away there: whatever bears the name since is something new.
      } else if (step.later.has(current)) break;
    }
    return names;
  }

  private earlier(steps: Steps, name: string, older: string, index: number): EarlierName[] {
    if (steps.naming(name).length === 0) return [{ name, certain: true, instead: [] }];
    const names = new Set([name]);
    for (const step of steps.all.toReversed()) {
      if (!this.contains(step.commit, index) || this.reaches(older, step.commit)) continue;
      for (const [from, to] of step.later) if (names.has(to)) names.add(from);
    }
    // What the side of `older` made of these names itself.
    for (const step of steps.all) {
      if (!this.reaches(older, step.commit)) continue;
      for (const [from, to] of step.later) if (names.has(from)) names.add(to);
    }
    return [...names]
      .map((earlier) => ({ earlier, now: this.later(steps, earlier, older, index) }))
      .filter(({ now }) => now.has(name))
      .map(({ earlier, now }) => {
        const certain = now.get(name) === true;
        return {
          name: earlier,
          certain,
          instead: [...now].flatMap(([other, likely]) => (likely && other !== name ? [other] : [])),
          // Of two certain ones the renamed one: the element that bore the name itself is gone.
          rank: (certain ? 0 : 2) + ((earlier === name) === certain ? 1 : 0),
        };
      })
      .sort((a, b) => a.rank - b.rank)
      .map(({ rank: _, ...earlier }) => earlier);
  }
}

/**
 * {@link RefHistory.settle} for work that asks several histories: again until none of them had to read anything. One after the other would
 * not do, since what one of them answers can make the work ask the one before for something new.
 */
export async function settleAll<T>(histories: readonly RefHistory[], work: () => T): Promise<T> {
  const graphs = [...new Set(histories.map(({ commits }) => commits))];
  for (;;) {
    for (const graph of graphs) graph.listen();
    const result = work();
    const read = await Promise.all(graphs.map((graph) => graph.readAsked()));
    if (!read.includes(true)) return result;
  }
}

/** A name an element had, from `since` on. */
interface KnownName {
  readonly name: string;
  readonly since: string;
  /** For a former name: the commit whose rename ended it. */
  readonly until: string | undefined;
  gone: boolean;
  likely: boolean;
}

/** A name in an older version that may have become the asked one. */
export interface EarlierName {
  readonly name: string;
  /** It did, unless a conflict was decided against its rename. */
  readonly certain: boolean;
  /** The other names it more likely has now: where one of them exists, this is the earlier name of that one. */
  readonly instead: readonly string[];
}

/** One update of `main` or a scenario; `from` is `null` for a new branch. */
export interface RefMove {
  readonly from: string | null;
  readonly to: string;
}
