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

const wordsOf = ({ title }: EditionPage) =>
  title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * What stands before the page's own number at the end of its title („Seite 12“): such a page is named after its place, and after an insertion that is
 * the title of another one. `undefined` for every other title.
 */
function placeName(page: EditionPage): string | undefined {
  const end = String(page.number ?? "");
  const words = wordsOf(page);
  if (end === "" || !words.endsWith(end)) return undefined;
  const name = words.slice(0, -end.length);
  return /\d$/.test(name) ? undefined : name;
}

/** Whether a title is still the same; one named after its place may have another number by now. */
function hasSameTitle(one: EditionPage, other: EditionPage): boolean {
  const name = placeName(one);
  return wordsOf(one) === wordsOf(other) || (name !== undefined && name === placeName(other));
}

/** Those of `pages` that stand alone under what `name` says of them; without a name a page counts for nothing. */
function alone(
  pages: readonly EditionPage[],
  name: (page: EditionPage) => string | null,
): Map<string, EditionPage> {
  const found = new Map<string, EditionPage | null>();
  for (const page of pages) {
    const id = name(page);
    if (id !== null) found.set(id, found.has(id) ? null : page);
  }
  return new Map([...found].flatMap(([id, page]) => (page === null ? [] : [[id, page]])));
}

export function matchEdition(
  old: readonly EditionPage[],
  fresh: readonly EditionPage[],
): EditionMatch {
  const partners = new Map<string, string>();
  const taken = new Set<string>();
  const pair = (now: EditionPage, before: EditionPage) => {
    partners.set(now.key, before.key);
    taken.add(before.key);
  };
  const left = () => ({
    old: old.filter(({ key }) => !taken.has(key)),
    fresh: fresh.filter(({ key }) => !partners.has(key)),
  });

  const texts = alone(old, ({ textHash }) => textHash);
  for (const [hash, page] of alone(fresh, ({ textHash }) => textHash)) {
    const before = texts.get(hash);
    if (before !== undefined) pair(page, before);
  }

  /** The same title below the same page. From the top down, so a page found here helps those below it in the same round. */
  const byTitle = () => {
    const rest = left();
    const name = (page: EditionPage) => {
      return placeName(page) === undefined ? `${page.parent ?? ""}\n${wordsOf(page)}` : null;
    };
    const before = alone(rest.old, name);
    const now = alone(rest.fresh, name);
    for (const page of rest.fresh) {
      const id = name(page);
      if (id === null || now.get(id) !== page) continue;
      const parent = page.parent === null ? "" : partners.get(page.parent);
      if (parent === undefined) continue;
      const partner = before.get(`${parent}\n${wordsOf(page)}`);
      if (partner !== undefined) pair(page, partner);
    }
  };

  /**
   * As many pages left on both sides between two neighbours that are found: they belong together in their order. The beginning and the end of the file
   * are such a neighbour, too, but not both at once: then nothing was found at all.
   */
  const byPlace = () => {
    const places = new Map(old.map(({ key }, at) => [key, at]));
    const partnerAt = (at: number) => places.get(partners.get(fresh[at]?.key ?? "") ?? "");
    for (let from = 0; from < fresh.length; from++) {
      if (partnerAt(from) !== undefined) continue;
      let to = from + 1;
      while (to < fresh.length && partnerAt(to) === undefined) to++;
      const before = from === 0 ? -1 : (partnerAt(from - 1) as number);
      const after = to === fresh.length ? old.length : (partnerAt(to) as number);
      const between = old.slice(before + 1, Math.max(before + 1, after));
      const isFound = from > 0 || to < fresh.length;
      if (isFound && between.length === to - from && between.every(({ key }) => !taken.has(key)))
        between.forEach((page, at) => {
          pair(fresh[from + at] as EditionPage, page);
        });
      // The page at `to` is found, or there is none.
      from = to;
    }
  };

  for (let round = 0, found = -1; round < ROUNDS && found !== partners.size; round++) {
    found = partners.size;
    byTitle();
    byPlace();
  }

  const before = new Map(old.map((page) => [page.key, page]));
  const isSame = (page: EditionPage) => {
    const partner = before.get(partners.get(page.key) ?? "");
    return (
      partner !== undefined && partner.textHash === page.textHash && hasSameTitle(partner, page)
    );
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
 * when nobody has or had it (`taken`: every page in use and every one that is gone), else what `another` makes of it. So an old address never leads to
 * another page.
 */
export function addressesOf(
  fresh: readonly Pick<EditionPage, "key">[],
  partners: EditionMatch["partners"],
  taken: ReadonlySet<string>,
  another: (key: string) => string,
): ReadonlyMap<string, string> {
  return new Map(
    fresh.map(({ key }) => [key, partners.get(key) ?? (taken.has(key) ? another(key) : key)]),
  );
}
