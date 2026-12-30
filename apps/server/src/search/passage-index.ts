import { createHash } from "node:crypto";
import { compareStrings, type DocumentKey, elementsOfKind } from "@c4visual/model";
import { sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  knowledgeSources,
  knowledgeStatePages,
  searchPassages,
  searchVectors,
} from "../db/schema.ts";
import { searchableText } from "../documents/search-text.ts";
import type { CompiledRef, ModelService } from "../model/model-service.ts";
import { type Schedule, schedule } from "../schedule.ts";
import { type Passage, passagesOf } from "./passages.ts";
import { SEARCH_MODEL } from "./vector-index.ts";
import { isGerman, PART, partsOf, wordsOf } from "./words.ts";

// The index of the search in the knowledge base (#665): the passages of all pages of sources, and of the documents on `main`,
// each with its words. Nobody tells it that something changed: it looks what is missing, so after a merge, a restore or a
// new edition nothing has to be done. The one writer of `search_passages`, `search_terms` and `search_totals`.

/** Raise it when `passagesOf` or the words change: the passages are made again, and the old ones used until then. */
export const PASSAGE_FORMAT = 1;
/** The words of a passage's path count so often: they say what it is about. */
const PATH_TIMES = 2;

export const PASSAGE_SWEEP_INTERVAL_MS = 60_000;
export const PASSAGE_START_DELAY_MS = 12_000;

/** Texts, and characters of them, that are cut and written together. */
const BATCH_TEXTS = 50;
const BATCH_LENGTH = 500_000;
/** Passages of one transaction, and rows of one insert. */
const BATCH_PASSAGES = 1000;
const ROWS = 500;
/** Words whose basic form is remembered. */
const FORMS_MAX = 100_000;

/** The basic form of a word in German and in English; empty for one that says nothing, such as „der“. */
export interface WordForms {
  readonly german: string;
  readonly english: string;
}

/** A word with one of these is compared as it is written: no code has a plural. */
const IS_CODE = /[\d_./]/;

interface Owner {
  readonly page: number | null;
  readonly document: string | null;
  readonly title: string;
  readonly text: string;
}

/** A page without passages, and the length of its text. */
interface Missing {
  readonly id: number;
  readonly length: number;
}

/** Which pages in use were looked through and have their passages. */
interface LookedThrough {
  /** The states that were in use. */
  readonly states: string;
  /** Up to this number every page there will ever be was seen. */
  readonly page: number;
  /** Up to this one all that could be seen: a transaction before `until` may still bring in a page with a lower number. */
  readonly open: { readonly page: number; readonly until: bigint } | null;
}

const NONE: LookedThrough = { states: "", page: -1, open: null };

export interface PassageIndexDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly log: { error(object: object, message: string): void };
  /** After a change: `gone` when passages there were have gone. */
  readonly changed?: (gone: boolean) => void;
}

export class PassageIndex {
  private readonly deps: PassageIndexDeps;
  private readonly db: Database;
  private readonly forms = new Map<string, WordForms>();
  private working: Promise<boolean> | undefined;
  private isClosing = false;
  /** Somebody waits for the work to pause. */
  private isWanted = false;
  /** Runs {@link sweep} at once, when a timer has it. */
  private again: () => void = () => {};
  /** The commit whose documents all have their passages. */
  private commit: string | null = null;
  /** The pages in use that have theirs. */
  private inUse: LookedThrough = NONE;
  /** Counts how often the index was thrown away: what was looked up before says nothing afterwards. */
  private made = 0;

  constructor(deps: PassageIndexDeps) {
    this.deps = deps;
    this.db = deps.db;
  }

  /**
   * Makes what a search could find and does not yet, for `budgetMs` at most, and says whether none of it is missing now. Pages that are only prepared are left to
   * {@link sweep}. One at a time: whoever comes while another one is at work makes nothing, searches in what is there and is told whether that is all. `false` when it fails.
   */
  async fill(main: CompiledRef | null, budgetMs = Number.POSITIVE_INFINITY): Promise<boolean> {
    if (this.working !== undefined) {
      const isThere = async () =>
        (main?.commit ?? null) === this.commit && (await this.missingInUse()).length === 0;
      return this.logged(isThere);
    }
    const until = performance.now() + budgetMs;
    const isOver = () => this.isClosing || this.isWanted || performance.now() > until;
    return this.alone(() => this.make(async () => main, isOver, false));
  }

  /**
   * Everything that is missing, what can be found first, then the prepared pages, and also what a search would not notice; what no text on `main` needs goes, and
   * with it the words nobody has any more.
   */
  async sweep(): Promise<void> {
    const mainNow = () => this.deps.models().getCompiled("main");
    // Compiled before it is the turn of this one: that may take a while.
    await mainNow();
    if (this.working !== undefined) return;
    this.inUse = NONE;
    if (!(await this.alone(() => this.make(mainNow, () => this.isClosing || this.isWanted, true))))
      return;
    if (this.working !== undefined) return;
    await this.alone(async () => {
      const main = await mainNow();
      if (main !== null)
        await this.db.execute(sql`
          delete from ${searchPassages} where document is not null and document <> all(${sql.param([...documentsOf(main).keys()])}::text[])`);
      await this.recount();
      return true;
    });
  }

  /** Throws the index away and starts anew; until it is there, a search finds what there is and says so. */
  async rebuild(): Promise<void> {
    this.isWanted = true;
    try {
      while (this.working !== undefined) await this.working.catch(() => {});
      await this.alone(async () => {
        // Before and after: nobody is told that all is there while it goes, nor by what was looked up before.
        this.forget();
        // Deleted and not truncated: that would wait for a backup, and every search behind it.
        await this.db.execute(sql`delete from ${searchPassages}`);
        this.forget();
        await this.recount();
        return false;
      });
    } finally {
      this.isWanted = false;
    }
    this.again();
  }

  private forget(): void {
    this.made += 1;
    this.commit = null;
    this.inUse = NONE;
  }

  /** Runs `work` as the only one; its answer says whether nothing is missing. An error is logged and means that something is. */
  private async alone(work: () => Promise<boolean>): Promise<boolean> {
    this.working = work();
    const { working } = this;
    try {
      return await this.logged(() => working);
    } finally {
      this.working = undefined;
    }
  }

  private async logged(work: () => Promise<boolean>): Promise<boolean> {
    try {
      return await work();
    } catch (error) {
      this.deps.log.error({ err: error }, "knowledge search: index not brought up to date");
      return false;
    }
  }

  /**
   * Counts the words anew when passages have gone since: with a page, without anybody telling. 160,000 passages take PostgreSQL a second, and searches read the old
   * numbers meanwhile.
   */
  private async recount(): Promise<void> {
    let gone = false;
    await this.db.transaction(async (tx) => {
      const { rows } = (await tx.execute(sql`
        select (select count(*) from ${searchPassages}) = coalesce((select passages from search_totals), 0) as same`)) as unknown as {
        rows: { same: boolean }[];
      };
      if (rows[0]?.same === true) return;
      gone = true;
      await tx.execute(sql`delete from search_terms`);
      await tx.execute(sql`delete from search_totals`);
      await tx.execute(sql`
        insert into search_terms select term, count(*) from ${searchPassages}, unnest(terms) as term group by term`);
      await tx.execute(sql`
        insert into search_totals (passages, words) select count(*), coalesce(sum(length), 0) from ${searchPassages}`);
    });
    if (gone) this.deps.changed?.(true);
  }

  /**
   * How much of what can be found is there now: passages of the pages in use and of the documents on `main`, those of them with numbers of their meaning, and whether
   * none of these texts lacks its own. Looked up each time and never remembered: a text that has just come in is missing at once. Of a prepared state nobody can find anything.
   */
  async progress(
    main: CompiledRef | null,
  ): Promise<{ readonly passages: number; readonly vectors: number; readonly complete: boolean }> {
    const documents = main === null ? [] : [...documentsOf(main).keys()];
    const { rows } = (await this.db.execute(sql`
      with owners as materialized (
        select distinct sp.page, null::text as document from ${knowledgeStatePages} sp
          join ${knowledgeSources} s on s.live_state = sp.state where s.deleted_at is null
        union all select null, d from unnest(${sql.param(documents)}::text[]) as d
      ), found as (
        select p.id, p.format, p.page, p.document from owners o join ${searchPassages} p on p.page = o.page
        union all select p.id, p.format, p.page, p.document from owners o join ${searchPassages} p on p.document = o.document
      )
      select count(*) as passages,
        (select count(*) from found f join ${searchVectors} v on v.passage = f.id and v.model = ${SEARCH_MODEL}) as vectors,
        (select count(*) from owners)
          = count(distinct page) filter (where format = ${PASSAGE_FORMAT}) + count(distinct document) filter (where format = ${PASSAGE_FORMAT}) as complete
      from found`)) as unknown as {
      rows: { passages: string | number; vectors: string | number; complete: boolean }[];
    };
    const [row] = rows;
    return {
      passages: Number(row?.passages ?? 0),
      vectors: Number(row?.vectors ?? 0),
      complete: row?.complete === true,
    };
  }

  schedule(intervalMs = PASSAGE_SWEEP_INTERVAL_MS): Schedule {
    const sweep = schedule({
      job: () => this.sweep(),
      intervalMs,
      startDelayMs: PASSAGE_START_DELAY_MS,
      onError: (error) =>
        this.deps.log.error({ err: error }, "knowledge search: index not brought up to date"),
    });
    // Twice: a run that is just ending has looked already.
    this.again = () => void sweep.run().then(() => (this.isClosing ? undefined : sweep.run()));
    return {
      ...sweep,
      stop: () => {
        this.isClosing = true;
        this.again = () => {};
        return sweep.stop();
      },
    };
  }

  /** The basic forms of these words, as PostgreSQL's own dictionaries give them. */
  async formsOf(words: Iterable<string>): Promise<ReadonlyMap<string, WordForms>> {
    const wanted = new Set(words);
    if (this.forms.size + wanted.size > FORMS_MAX) this.forms.clear();
    const found = new Map<string, WordForms>();
    const unknown: string[] = [];
    for (const word of wanted) {
      const known = IS_CODE.test(word) ? { german: word, english: word } : this.forms.get(word);
      if (known === undefined) unknown.push(word);
      else found.set(word, known);
    }
    if (unknown.length === 0) return found;
    const { rows } = (await this.db.execute(sql`
      select word, (ts_lexize('pg_catalog.german_stem', word))[1] as german, (ts_lexize('pg_catalog.english_stem', word))[1] as english
      from unnest(${sql.param(unknown)}::text[]) as word`)) as unknown as {
      rows: { word: string; german: string | null; english: string | null }[];
    };
    for (const { word, german, english } of rows) {
      const forms = { german: german ?? "", english: english ?? "" };
      this.forms.set(word, forms);
      found.set(word, forms);
    }
    return found;
  }

  /** `everything`: the prepared pages as well, and the documents looked through again. */
  private async make(
    mainNow: () => Promise<CompiledRef | null>,
    isOver: () => boolean,
    everything: boolean,
  ): Promise<boolean> {
    let isFirst = true;
    while (true) {
      // What can be found is looked up before each batch: while the pages of a large state are made, somebody merges or uses another state.
      const main = await mainNow();
      const commit = main?.commit ?? null;
      if (main !== null && ((everything && isFirst) || commit !== this.commit)) {
        if (!(await this.fillDocuments(main, isOver))) return false;
      }
      this.commit = commit;
      isFirst = false;
      const inUse = await this.missingInUse();
      const missing = inUse.length > 0 || !everything ? inUse : await this.missingPages();
      if (missing.length === 0) return true;
      if (isOver()) return false;
      await this.fillPages(missing);
    }
  }

  private async fillDocuments(main: CompiledRef, isOver: () => boolean): Promise<boolean> {
    const documents = documentsOf(main);
    const { rows } = (await this.db.execute(sql`
      select owner from unnest(${sql.param([...documents.keys()])}::text[]) as owner
      where not exists (select 1 from ${searchPassages} p where p.document = owner and p.format = ${PASSAGE_FORMAT})
      order by owner`)) as unknown as { rows: { owner: string }[] };
    // Until they are there, also for a search that comes meanwhile.
    if (rows.length > 0) this.commit = null;
    const models = this.deps.models();
    for (let at = 0; at < rows.length; at += BATCH_TEXTS) {
      if (isOver()) return false;
      const some = rows.slice(at, at + BATCH_TEXTS).flatMap(({ owner }) => {
        const found = documents.get(owner);
        return found === undefined ? [] : [{ owner, ...found }];
      });
      const texts = await models.readBlobs(some.map(({ content }) => content));
      const owners: Owner[] = [];
      for (const { owner, content, file, name } of some) {
        // The id is that of the text as the app stores it; a file with other line ends has another blob.
        const text = texts.get(content) ?? (await models.readFile(main.commit, file)) ?? "";
        owners.push({ page: null, document: owner, title: name, text });
      }
      await this.store(owners);
    }
    return true;
  }

  /**
   * The first pages in use without passages. Every search asks, so what was looked through is remembered: a state in use gets no other pages, but for new ones, which
   * have higher numbers.
   */
  private async missingInUse(): Promise<Missing[]> {
    const { made } = this;
    const { rows: now } = (await this.db.execute(sql`
      select coalesce((select string_agg(live_state::text, ',' order by live_state) from ${knowledgeSources} where deleted_at is null), '') as states,
        coalesce((select max(id) from knowledge_pages), -1) as last,
        pg_snapshot_xmin(pg_current_snapshot())::text as oldest, pg_snapshot_xmax(pg_current_snapshot())::text as next`)) as unknown as {
      rows: { states: string; last: string | number; oldest: string; next: string }[];
    };
    const [row] = now;
    if (row === undefined || row.states === "") return [];
    const { states } = row;
    const last = Number(row.last);
    const known = states === this.inUse.states ? this.inUse : NONE;
    if (last <= known.page) return [];
    // A page gets its number before its transaction ends, so a lower one may come after a higher one. A number counts as looked through once every transaction
    // has ended that was open when it was the last.
    const isOver = (until: bigint) => BigInt(row.oldest) >= until;
    const before = known.open;
    const isClosed = before !== null && isOver(before.until);
    const until = BigInt(row.next);
    const looked: LookedThrough = isOver(until)
      ? { states, page: last, open: null }
      : isClosed
        ? { states, page: before.page, open: { page: last, until } }
        : // An older look stays the one that is waited for: else a new transaction each time would put the end off for ever.
          { states, page: known.page, open: before ?? { page: last, until } };
    const { rows } = (await this.db.execute(sql`
      select id, length(text) as length from knowledge_pages k
      where id > ${known.page}
        and id in (select sp.page from ${knowledgeStatePages} sp join ${knowledgeSources} s on s.live_state = sp.state where s.deleted_at is null)
        and not exists (select 1 from ${searchPassages} p where p.page = k.id and p.format = ${PASSAGE_FORMAT})
      order by id limit ${BATCH_TEXTS}`)) as unknown as { rows: { id: string; length: number }[] };
    if (rows.length === 0 && made === this.made) this.inUse = looked;
    return rows.map(({ id, length }) => ({ id: Number(id), length }));
  }

  private async missingPages(): Promise<Missing[]> {
    const { rows } = (await this.db.execute(sql`
      select id, length(text) as length from knowledge_pages k
      where not exists (select 1 from ${searchPassages} p where p.page = k.id and p.format = ${PASSAGE_FORMAT})
      order by id limit ${BATCH_TEXTS}`)) as unknown as { rows: { id: string; length: number }[] };
    return rows.map(({ id, length }) => ({ id: Number(id), length }));
  }

  private async fillPages(missing: readonly Missing[]): Promise<void> {
    let ids: number[] = [];
    let length = 0;
    const write = async () => {
      if (ids.length === 0) return;
      const { rows } = (await this.db.execute(sql`
        select id, title, text from knowledge_pages where id = any(${sql.param(ids)}::bigint[]) order by id`)) as unknown as {
        rows: { id: string; title: string; text: string }[];
      };
      await this.store(
        rows.map(({ id, title, text }) => ({ page: Number(id), document: null, title, text })),
      );
      ids = [];
      length = 0;
    };
    for (const page of missing) {
      if (length + page.length > BATCH_LENGTH) await write();
      ids.push(page.id);
      length += page.length;
    }
    await write();
  }

  /** Cuts texts and writes their passages. One that cannot be cut or stored gets one passage with its title, so it holds up no other. */
  private async store(owners: readonly Owner[]): Promise<void> {
    let cut: Cut[] = [];
    const write = async () => {
      const some = cut;
      cut = [];
      if (some.length === 0) return;
      try {
        await this.write(some);
      } catch (error) {
        for (const one of some)
          if (some.length > 1)
            await this.write([one]).catch((reason) => this.writeTitle(one.owner, reason));
          else await this.writeTitle(one.owner, error);
      }
    };
    let passages = 0;
    for (const owner of owners) {
      const one = this.cut(owner);
      if (passages + one.passages.length > BATCH_PASSAGES) {
        await write();
        passages = 0;
      }
      cut.push(one);
      passages += one.passages.length;
      // Other requests get their turn between two texts.
      await new Promise((resolve) => setImmediate(resolve));
    }
    await write();
  }

  private cut(owner: Owner): Cut {
    try {
      // PostgreSQL stores neither a NUL nor half a character.
      const clean = (text: string) => text.replaceAll("\0", " ").toWellFormed();
      const text = clean(owner.text);
      return {
        owner,
        // Told by the whole text: a short passage may have no small word at all.
        language: isGerman(wordsOf(text)) ? "german" : "english",
        passages: passagesOf(clean(owner.title), text).map((passage) => ({
          ...passage,
          words: wordsOf(searchableText(passage.text).plain),
          pathWords: wordsOf(passage.path.join(" ")),
        })),
      };
    } catch (error) {
      this.logFailed(owner, error);
      return titleOnly(owner);
    }
  }

  private async writeTitle(owner: Owner, error: unknown): Promise<void> {
    this.logFailed(owner, error);
    await this.write([titleOnly(owner)]);
  }

  private logFailed({ page, document }: Owner, error: unknown): void {
    this.deps.log.error(
      { err: error, page, document },
      "knowledge search: a text is not searchable",
    );
  }

  private async write(cut: readonly Cut[]): Promise<void> {
    const all = new Set<string>();
    for (const { passages } of cut)
      for (const { words, pathWords } of passages)
        for (const word of [...words, ...pathWords]) {
          all.add(word);
          for (const part of partsOf(word) ?? []) all.add(part);
        }
    const forms = await this.formsOf(all);
    const rows = cut.flatMap(({ owner, language, passages }) =>
      passages.map(({ path, heading, text, words, pathWords }, number) => ({
        page: owner.page,
        document: owner.document,
        format: PASSAGE_FORMAT,
        number,
        path: [...path],
        heading,
        text,
        ...countOf(words, pathWords, (word) => forms.get(word)?.[language] ?? ""),
      })),
    );
    await this.db.transaction(async (tx) => {
      const pages = cut.flatMap(({ owner }) => owner.page ?? []);
      const documents = cut.flatMap(({ owner }) => owner.document ?? []);
      // A page may have gone meanwhile; one that is there stays until this is written.
      const kept = (await tx.execute(sql`
        select id from knowledge_pages where id = any(${sql.param(pages)}::bigint[]) order by id for key share`)) as unknown as {
        rows: { id: string }[];
      };
      const there = new Set(kept.rows.map(({ id }) => Number(id)));
      // Of an older format: the count that is wrong from here on the sweep puts right.
      await tx.execute(sql`
        delete from ${searchPassages} where page = any(${sql.param(pages)}::bigint[]) or document = any(${sql.param(documents)}::text[])`);
      const stored = rows.filter(({ page }) => page === null || there.has(page));
      for (let at = 0; at < stored.length; at += ROWS)
        await tx.insert(searchPassages).values(stored.slice(at, at + ROWS));
      const having = new Map<string, number>();
      let length = 0;
      for (const row of stored) {
        length += row.length;
        for (const term of row.terms) having.set(term, (having.get(term) ?? 0) + 1);
      }
      const terms = [...having].sort(([a], [b]) => compareStrings(a, b));
      await tx.execute(sql`
        insert into search_terms as t (term, passages)
        select * from unnest(${sql.param(terms.map(([term]) => term))}::text[], ${sql.param(terms.map(([, count]) => count))}::int[])
        on conflict (term) do update set passages = t.passages + excluded.passages`);
      await tx.execute(sql`
        insert into search_totals as t (id, passages, words) values (1, ${stored.length}, ${length})
        on conflict (id) do update set passages = t.passages + excluded.passages, words = t.words + excluded.words`);
    });
    this.deps.changed?.(false);
  }
}

interface Cut {
  readonly owner: Owner;
  readonly language: keyof WordForms;
  readonly passages: readonly (Passage & {
    readonly words: readonly string[];
    readonly pathWords: readonly string[];
  })[];
}

const titleOnly = (owner: Owner): Cut => {
  const path = [owner.title.replaceAll("\0", " ").toWellFormed().slice(0, 200)];
  const pathWords = wordsOf(path.join(" "));
  return {
    owner,
    language: "english",
    passages: [{ path, heading: 0, text: "", words: [], pathWords }],
  };
};

interface IndexedDocument {
  readonly content: string;
  readonly file: string;
  readonly name: string;
  readonly keys: DocumentKey[];
}

/**
 * The documents on `main` with a text here, by what their passages hang on: the text and the name, since both are searched. A renamed document gets new
 * passages, and two documents with one text and two names each have their own.
 */
export function documentsOf({ result }: CompiledRef): Map<string, IndexedDocument> {
  const found = new Map<string, IndexedDocument>();
  for (const { key, content, file, name } of elementsOfKind(result.model, "document")) {
    if (content === undefined || file === undefined) continue;
    const owner = `${content} ${createHash("sha256").update(name).digest("hex").slice(0, 16)}`;
    const known = found.get(owner);
    if (known === undefined) found.set(owner, { content, file, name, keys: [key as DocumentKey] });
    else known.keys.push(key as DocumentKey);
  }
  return found;
}

function countOf(
  words: readonly string[],
  path: readonly string[],
  formOf: (word: string) => string,
): { length: number; terms: string[]; times: number[] } {
  const counts = new Map<string, number>();
  let length = 0;
  const count = (word: string, times: number) => {
    const form = formOf(word);
    if (form === "") return;
    counts.set(form, (counts.get(form) ?? 0) + times);
    length += times;
    for (const part of partsOf(word) ?? []) {
      const other = formOf(part);
      if (other !== "") counts.set(PART + other, (counts.get(PART + other) ?? 0) + times);
    }
  };
  for (const word of words) count(word, 1);
  for (const word of path) count(word, PATH_TIMES);
  const terms = [...counts.keys()].sort();
  return { length, terms, times: terms.map((term) => counts.get(term) ?? 0) };
}
