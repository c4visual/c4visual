// Which page of a new edition is which page of the old one (#663). Pure: the server hands over both sides of one file. A manual with one page inserted at
// the front has another page number on every page, so the reference, which carries the number, tells nothing. The order is the issue's: the text first,
// then the title at the same place in the tree, then the place between pages that are found already.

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

  const texts = alone(old, ({ textHash }) => textHash);
  for (const [hash, page] of alone(fresh, ({ textHash }) => textHash)) {
    const before = texts.get(hash);
    if (before !== undefined) pair(page, before);
  }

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

  const isSame = (page: Titled) => {
    const partner = old[places.get(partners.get(page.key) ?? "") ?? -1];
    return partner?.textHash === page.textHash && hasSameTitle(partner, page);
  };
  const keys = (pages: readonly EditionPage[]) => pages.map(({ key }) => key);
  const known = fresh.filter(({ key }) => partners.has(key));
  return {
    partners,
    same: keys(known.filter(isSame)),
    changed: keys(known.filter((page) => !isSame(page))),
    added: keys(fresh.filter(({ key }) => !partners.has(key))),
    gone: keys(old.filter(({ key }) => !taken.has(key))),
  };
}

/**
 * The address each page of the new edition gets: that of its partner, so a link still leads to it. A page that was not there keeps its own key only
 * when nobody has or had it (`taken`: every page in use and every one that is gone), else what `another` makes of it, again until it is free; so
 * `another` has to answer something new for each key. An old address never leads to another page.
 */
export function addressesOf(
  fresh: readonly Pick<EditionPage, "key">[],
  partners: EditionMatch["partners"],
  taken: ReadonlySet<string>,
  another: (key: string) => string,
): ReadonlyMap<string, string> {
  const given = new Set(partners.values());
  // First those that keep their own key: what `another` makes must not take it from them.
  const keeps = fresh.filter(({ key }) => !partners.has(key) && !taken.has(key) && !given.has(key));
  for (const { key } of keeps) given.add(key);
  const own = new Set(keeps.map(({ key }) => key));
  return new Map(
    fresh.map(({ key }) => {
      const partner = partners.get(key);
      if (partner !== undefined) return [key, partner];
      if (own.has(key)) return [key, key];
      let address = another(key);
      while (taken.has(address) || given.has(address)) address = another(address);
      given.add(address);
      return [key, address];
    }),
  );
}
