// Which page of a new edition is which page of the old one (#663). Pure: the server hands over both sides of one file. A manual with one page inserted at
// the front has another page number on every page, so the reference, which carries the number, tells nothing. The order is the issue's: the text first,
// then the title at the same place in the tree, then the place between pages that are found already. Before all of them goes a page of a zip that has both
// its path and its title (#828).

/** A page of an edition, in the order of the file; what it stands below comes before it. */
export interface EditionPage {
  readonly key: string;
  /** The key of the page above, on the same side; `null` at the top. */
  readonly parent: string | null;
  readonly title: string;
  /** Its page or slide in the file. */
  readonly number?: number | undefined;
  /** `textHashOf`; `null` without a text. */
  readonly textHash: string | null;
  /** `contentHashOf`: whether a page that is found says the same; without it the hash of its text tells. */
  readonly contentHash?: string | null;
  /** Its reference names it in every edition, such as the path of a page in a zip; a number in it only says where it stands. */
  readonly isNamed?: boolean;
  /** Its title only repeats the name of its file: that says nothing its reference does not say. */
  readonly isCalledAfterFile?: boolean;
}

export interface EditionMatch {
  /** For each page of the new edition that was there before: the key it had. */
  readonly partners: ReadonlyMap<string, string>;
  /** Keys of the new edition. A page that only moved is the same. */
  readonly same: readonly string[];
  readonly changed: readonly string[];
  readonly added: readonly string[];
  /** Keys of the old edition. */
  readonly gone: readonly string[];
}

/** A tree is a few levels deep; this ends a file that is made to need a round for every page. */
const ROUNDS = 20;

/** A page with what is asked of its title again and again. */
interface Titled extends EditionPage {
  readonly words: string;
  /**
   * What stands before the page's own number at the end of its title („Seite 12“): such a page is named after its place, and after an insertion that is
   * the title of another one. `undefined` for every other title.
   */
  readonly placeName: string | undefined;
}

function titled(page: EditionPage): Titled {
  const words = page.title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  const end = String(page.number ?? "");
  const name = end !== "" && words.endsWith(end) ? words.slice(0, -end.length) : undefined;
  return { ...page, words, placeName: name === undefined || /\d$/.test(name) ? undefined : name };
}

/** Whether a title is still the same; one named after its place may have another number by now. */
const hasSameTitle = (one: Titled, other: Titled) =>
  one.words === other.words || (one.placeName !== undefined && one.placeName === other.placeName);

/**
 * A title without what counts in it: „Kapitel 2“, „Teil 2.1“, „Anhang B“, „II. Teil“, also where the first one goes without („Übersicht“, „Übersicht (2)“).
 * Two titles that differ in nothing else may both be named after their place. A word like „mild“ is taken for a number, too: then the text tells, as it does wherever a title says too little.
 */
const uncounted = (words: string) =>
  words
    .replace(/[\p{L}\p{N}]+/gu, (word) =>
      /^(?:\p{L}|[ivxlcdm]+|\d.*)$/u.test(word) ? "#" : word.replace(/\d+/g, "#"),
    )
    .replace(/#(?:[^\p{L}\p{N}#]*#)+/gu, "#")
    .replace(/^[^\p{L}#]*#[^\p{L}]*|[^\p{L}#]*#[^\p{L}]*$/gu, "");

/** Those of `pages` that stand alone under what `name` says of them; without a name a page counts for nothing. */
function alone(
  pages: readonly Titled[],
  name: (page: Titled) => string | null,
): Map<string, Titled> {
  const found = new Map<string, Titled | null>();
  for (const page of pages) {
    const id = name(page);
    if (id !== null) found.set(id, found.has(id) ? null : page);
  }
  return new Map([...found].flatMap(([id, page]) => (page === null ? [] : [[id, page]])));
}

export function matchEdition(
  oldPages: readonly EditionPage[],
  freshPages: readonly EditionPage[],
  /** Pages whose partner is known from the start, by their keys: new, old. */
  known: ReadonlyMap<string, string> = new Map(),
): EditionMatch {
  const old = oldPages.map(titled);
  const fresh = freshPages.map(titled);
  const places = new Map(old.map(({ key }, at) => [key, at]));
  const partners = new Map<string, string>();
  const taken = new Set<string>();
  const pair = (now: Titled, before: Titled) => {
    partners.set(now.key, before.key);
    taken.add(before.key);
  };
  const left = () => ({
    old: old.filter(({ key }) => !taken.has(key)),
    fresh: fresh.filter(({ key }) => !partners.has(key)),
  });
  /** Where the partner of the page at `at` stands in the old edition. */
  const partnerAt = (at: number) => places.get(partners.get(fresh[at]?.key ?? "") ?? "");

  for (const page of fresh) {
    const before = old[places.get(known.get(page.key) ?? "") ?? -1];
    if (before !== undefined) pair(page, before);
  }

  const byText = () => {
    const rest = left();
    const texts = alone(rest.old, ({ textHash }) => textHash);
    return [...alone(rest.fresh, ({ textHash }) => textHash)].flatMap(([hash, now]) => {
      const before = texts.get(hash);
      return before === undefined ? [] : [{ now, before }];
    });
  };
  const byName = () => {
    const rest = left();
    const names = new Map(rest.old.map((page) => [page.key, page]));
    return rest.fresh.flatMap((now) => {
      const before = now.isNamed === true ? names.get(now.key) : undefined;
      return before === undefined ? [] : [{ now, before }];
    });
  };

  // A page with its path and its title is the one it was, also when its text stands elsewhere now. Not when it went along with the same title, or with one
  // that only counts further: in an export that numbers its files, both then stay at the place, and only the text tells that a chapter was put in.
  // The same when text after text went one path further and every title stayed, whatever the titles say („Erster Teil“, „Zweiter Teil“).
  // A title that stands there more than once may be at the same path by chance: then the pages its texts went to and came from have to be ones that stayed, too.
  const ownTitle = (page: Titled) => (page.isCalledAfterFile === true ? null : page.words);
  const titles = { old: alone(old, ownTitle), fresh: alone(fresh, ownTitle) };
  const moved = byText();
  const went = new Map(moved.map(({ now, before }) => [before.key, now]));
  const came = new Map(moved.map(({ now, before }) => [now.key, before]));
  const stayed = new Set(
    byName().flatMap(({ now, before }) => (now.words === before.words ? [now.key] : [])),
  );
  const further = new Set<string>();
  for (const start of stayed) {
    // Pages that only changed places are a ring, which has no start.
    if (stayed.has(came.get(start)?.key ?? "")) continue;
    const way = [start];
    for (let to = went.get(start); to !== undefined; to = went.get(to.key)) {
      way.push(to.key);
      if (!stayed.has(to.key)) break;
    }
    if (way.length > 2) for (const key of way) further.add(key);
  }
  for (const { now, before } of byName()) {
    if (now.isCalledAfterFile === true || !stayed.has(now.key) || further.has(now.key)) continue;
    const others = [went.get(before.key), came.get(now.key)].filter((page) => page !== undefined);
    const title = uncounted(now.words);
    const isOne = titles.old.has(now.words) && titles.fresh.has(now.words);
    if (others.every(({ key, words }) => uncounted(words) !== title && (isOne || stayed.has(key))))
      pair(now, before);
  }
  for (const { now, before } of moved)
    if (!partners.has(now.key) && !taken.has(before.key)) pair(now, before);
  // A title that stands once in each edition and waits for its page at another path goes before the path, as it goes before a place below. One that
  // stands there more than once („Übersicht“ in every folder) says nothing against it. A page with others below it is found at once: their titles count only
  // below a page that is found, and the page of the file has them all.
  const above = new Set(fresh.map(({ parent }) => parent));
  const waits = (words: string) => {
    const [before, now] = [titles.old.get(words), titles.fresh.get(words)];
    return (
      before !== undefined && now !== undefined && !taken.has(before.key) && !partners.has(now.key)
    );
  };
  const named = byName().filter(
    ({ now, before }) =>
      now.words === before.words ||
      above.has(now.key) ||
      !(waits(now.words) || waits(before.words)),
  );
  for (const { now, before } of named) pair(now, before);

  /** A text that stands there more than once („Diese Seite ist leer.“): right beside a page that is found, in both editions, it is the same page. */
  const byNeighbour = () => {
    for (const step of [1, -1]) {
      const start = step === 1 ? 0 : fresh.length - 1;
      for (let at = start; at >= 0 && at < fresh.length; at += step) {
        const beside = partnerAt(at);
        const now = fresh[at + step];
        const before = beside === undefined ? undefined : old[beside + step];
        if (now === undefined || before === undefined) continue;
        if (now.textHash === null || now.textHash !== before.textHash) continue;
        if (!partners.has(now.key) && !taken.has(before.key)) pair(now, before);
      }
    }
  };

  /** The same title below the same page. From the top down, so a page found here helps those below it in the same round. */
  const byTitle = () => {
    const rest = left();
    const name = ({ parent, words, placeName }: Titled) =>
      placeName === undefined ? `${parent ?? ""}\n${words}` : null;
    const before = alone(rest.old, name);
    const now = alone(rest.fresh, name);
    for (const page of rest.fresh) {
      const id = name(page);
      if (id === null || now.get(id) !== page) continue;
      const parent = page.parent === null ? "" : partners.get(page.parent);
      if (parent === undefined) continue;
      const partner = before.get(`${parent}\n${page.words}`);
      if (partner !== undefined) pair(page, partner);
    }
  };

  /**
   * As many pages left on both sides between two neighbours that are found: they belong together in their order. The beginning and the end of the file
   * are such a neighbour, too, but not both at once: then nothing was found at all. What a title says goes before what a place says:
   *
   * - A page whose title waits for a partner on the other side is left to its title in the next round.
   * - More than one page in a row counts only when no more pages are in the row than are found by now, and with other titles only when half of the pages
   *   are found: one page two manuals share says nothing about all the others.
   */
  const byPlace = () => {
    const rest = left();
    const titles = {
      old: new Set(rest.old.flatMap((page) => (page.placeName === undefined ? [page.words] : []))),
      fresh: new Set(
        rest.fresh.flatMap((page) => (page.placeName === undefined ? [page.words] : [])),
      ),
    };
    const found = partners.size;
    const isSameBook = found * 2 >= Math.min(old.length, fresh.length);
    const belongs = (now: Titled, before: Titled, count: number) => {
      if (hasSameTitle(now, before)) return true;
      if (count > 1 && !isSameBook) return false;
      return !titles.old.has(now.words) && !titles.fresh.has(before.words);
    };
    for (let from = 0; from < fresh.length; from++) {
      if (partnerAt(from) !== undefined) continue;
      let to = from + 1;
      while (to < fresh.length && partnerAt(to) === undefined) to++;
      const count = to - from;
      const before = from === 0 ? -1 : (partnerAt(from - 1) as number);
      const after = to === fresh.length ? old.length : (partnerAt(to) as number);
      const isBeside = from > 0 || to < fresh.length;
      if (isBeside && after - before - 1 === count && (count === 1 || count <= found)) {
        const between = old.slice(before + 1, after);
        if (between.every(({ key }) => !taken.has(key)))
          between.forEach((page, at) => {
            const now = fresh[from + at] as Titled;
            if (belongs(now, page, count)) pair(now, page);
          });
      }
      // The page at `to` is found, or there is none.
      from = to;
    }
  };

  for (let round = 0, found = -1; round < ROUNDS && found !== partners.size; round++) {
    found = partners.size;
    byNeighbour();
    byTitle();
    byPlace();
  }
  // What no title found after all: a path still says more than nothing.
  for (const { now, before } of byName()) pair(now, before);

  const isSame = (page: Titled) => {
    const partner = old[places.get(partners.get(page.key) ?? "") ?? -1];
    return (
      partner !== undefined &&
      (partner.contentHash ?? partner.textHash) === (page.contentHash ?? page.textHash) &&
      hasSameTitle(partner, page)
    );
  };
  const keys = (pages: readonly EditionPage[]) => pages.map(({ key }) => key);
  const found = fresh.filter(({ key }) => partners.has(key));
  return {
    partners,
    same: keys(found.filter(isSame)),
    changed: keys(found.filter((page) => !isSame(page))),
    added: keys(fresh.filter(({ key }) => !partners.has(key))),
    gone: keys(old.filter(({ key }) => !taken.has(key))),
  };
}
