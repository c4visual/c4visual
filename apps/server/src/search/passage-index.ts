import { compareStrings, elementsOfKind } from "@c4visual/model";
import { sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { searchPassages } from "../db/schema.ts";
import { searchableText } from "../documents/search-text.ts";
import type { CompiledRef, ModelService } from "../model/model-service.ts";
import { type Schedule, schedule } from "../schedule.ts";
import { type Passage, passagesOf } from "./passages.ts";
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
/** Rows of one insert. */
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

export interface PassageIndexDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly log: { error(object: object, message: string): void };
}

export class PassageIndex {
  private readonly deps: PassageIndexDeps;
  private readonly db: Database;
  private readonly forms = new Map<string, WordForms>();
  private filling: Promise<boolean> | undefined;
  private stopped = false;
  private isFull = false;
  /** Runs {@link sweep} at once, when a timer has it. */
  private again: () => void = () => {};
  /** Up to here everything has its passages: a commit of `main`, and the highest number of a page. */
  private done: { commit: string | null; page: number } = { commit: null, page: -1 };

  constructor(deps: PassageIndexDeps) {
    this.deps = deps;
    this.db = deps.db;
  }

  /**
   * Makes what is missing, for `budgetMs` at most, and says whether nothing is missing now. One at a time: whoever comes while another one is
   * at work gets `false` at once and searches in what is there, and so does one for whom it fails.
   */
  async fill(main: CompiledRef | null, budgetMs = Number.POSITIVE_INFINITY): Promise<boolean> {
    if (this.filling !== undefined) return false;
    const until = performance.now() + budgetMs;
    this.filling = this.make(main, () => this.stopped || performance.now() > until);
    try {
      this.isFull = await this.filling;
    } catch (error) {
      this.isFull = false;
      this.deps.log.error({ err: error }, "knowledge search: index not brought up to date");
    } finally {
      this.filling = undefined;
    }
    return this.isFull;
  }

  /** Everything that is missing, also what a search would not notice, and away with what no text on `main` needs. */
  async sweep(): Promise<void> {
    const main = await this.deps.models().getCompiled("main");
    this.done = { commit: null, page: -1 };
    if (!(await this.fill(main)) || main === null) return;
    const contents = documentsOf(main).map(({ content }) => content);
    await this.db.execute(sql`
      delete from ${searchPassages} where document is not null and document <> all(${sql.param(contents)}::text[])`);
  }

  /** Throws the index away and starts anew; until it is there, a search finds what there is and says so. */
  async rebuild(): Promise<void> {
    this.stopped = true;
    await this.filling?.catch(() => {});
    this.stopped = false;
    await this.db.execute(sql`truncate search_passages, search_terms, search_totals`);
    this.done = { commit: null, page: -1 };
    this.isFull = false;
    this.again();
  }

  /** Whether nothing was missing when somebody looked last. */
  get isComplete(): boolean {
    return this.isFull;
  }

  async size(): Promise<number> {
    return this.db.$count(searchPassages);
  }

  schedule(intervalMs = PASSAGE_SWEEP_INTERVAL_MS): Schedule {
    const sweep = schedule({
      job: () => this.sweep(),
      intervalMs,
      startDelayMs: PASSAGE_START_DELAY_MS,
      onError: (error) =>
        this.deps.log.error({ err: error }, "knowledge search: index not brought up to date"),
    });
    this.again = () => void sweep.run();
    return {
      ...sweep,
      stop: () => {
        this.stopped = true;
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

  private async make(main: CompiledRef | null, isOver: () => boolean): Promise<boolean> {
    const commit = main?.commit ?? null;
    if (main !== null && commit !== this.done.commit) {
      if (!(await this.fillDocuments(main, isOver))) return false;
    }
    this.done.commit = commit;
    const last = await this.lastPage();
    while (last > this.done.page) {
      const missing = await this.missingPages();
      if (missing.length === 0) this.done.page = last;
      else if (isOver()) return false;
      else await this.fillPages(missing);
    }
    return true;
  }

  private async fillDocuments(main: CompiledRef, isOver: () => boolean): Promise<boolean> {
    const files = new Map(documentsOf(main).map((one) => [one.content, one] as const));
    const { rows } = (await this.db.execute(sql`
      select content from unnest(${sql.param([...files.keys()])}::text[]) as content
      where not exists (select 1 from ${searchPassages} p where p.document = content and p.format = ${PASSAGE_FORMAT})
      order by content`)) as unknown as { rows: { content: string }[] };
    const models = this.deps.models();
    for (let at = 0; at < rows.length; at += BATCH_TEXTS) {
      if (isOver()) return false;
      const contents = rows.slice(at, at + BATCH_TEXTS).map(({ content }) => content);
      const texts = await models.readBlobs(contents);
      const owners: Owner[] = [];
      for (const content of contents) {
        const { file = "", name = "" } = files.get(content) ?? {};
        // The id is that of the text as the app stores it; a file with other line ends has another blob.
        const text = texts.get(content) ?? (await models.readFile(main.commit, file)) ?? "";
        owners.push({ page: null, document: content, title: name, text });
      }
      await this.store(owners);
    }
    return true;
  }

  private async lastPage(): Promise<number> {
    const { rows } = (await this.db.execute(
      sql`select max(id) as last from knowledge_pages`,
    )) as unknown as { rows: { last: string | null }[] };
    return Number(rows[0]?.last ?? -1);
  }

  private async missingPages(): Promise<{ id: number; length: number }[]> {
    const { rows } = (await this.db.execute(sql`
      select id, length(text) as length from knowledge_pages k
      where id > ${this.done.page}
        and not exists (select 1 from ${searchPassages} p where p.page = k.id and p.format = ${PASSAGE_FORMAT})
      order by id limit ${BATCH_TEXTS}`)) as unknown as { rows: { id: string; length: number }[] };
    return rows.map(({ id, length }) => ({ id: Number(id), length }));
  }

  private async fillPages(missing: readonly { id: number; length: number }[]): Promise<void> {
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

  private async store(owners: readonly Owner[]): Promise<void> {
    const cut: {
      readonly owner: Owner;
      readonly number: number;
      readonly passage: Passage;
      readonly words: readonly string[];
      readonly path: readonly string[];
      readonly language: keyof WordForms;
    }[] = [];
    // PostgreSQL stores neither a NUL nor half a character.
    const clean = (text: string) => text.replaceAll("\0", " ").toWellFormed();
    for (const owner of owners) {
      const text = clean(owner.text);
      // Told by the whole text: a short passage may have no small word at all.
      const language = isGerman(wordsOf(text)) ? "german" : "english";
      const title = clean(owner.title);
      for (const [number, passage] of passagesOf(title, text).entries())
        cut.push({
          owner,
          number,
          passage,
          words: wordsOf(searchableText(passage.text).plain),
          path: wordsOf(passage.path.join(" ")),
          language,
        });
      // Other requests get their turn between two texts.
      await new Promise((resolve) => setImmediate(resolve));
    }
    const all = new Set<string>();
    for (const { words, path } of cut)
      for (const word of [...words, ...path])
        for (const one of [word, ...(partsOf(word) ?? [])]) all.add(one);
    const forms = await this.formsOf(all);
    const having = new Map<string, number>();
    let length = 0;
    const rows = cut.map(({ owner, number, passage, words, path, language }) => {
      const counted = countOf(words, path, (word) => forms.get(word)?.[language] ?? "");
      length += counted.length;
      for (const term of counted.terms) having.set(term, (having.get(term) ?? 0) + 1);
      return {
        page: owner.page,
        document: owner.document,
        format: PASSAGE_FORMAT,
        number,
        path: [...passage.path],
        text: passage.text,
        ...counted,
      };
    });
    await this.db.transaction(async (tx) => {
      const pages = owners.flatMap(({ page }) => page ?? []);
      const documents = owners.flatMap(({ document }) => document ?? []);
      // A page may have gone meanwhile; one that is there stays until this is written.
      const kept = (await tx.execute(sql`
        select id from knowledge_pages where id = any(${sql.param(pages)}::bigint[]) order by id for key share`)) as unknown as {
        rows: { id: string }[];
      };
      const there = new Set(kept.rows.map(({ id }) => Number(id)));
      await tx.execute(sql`
        delete from ${searchPassages} where page = any(${sql.param(pages)}::bigint[]) or document = any(${sql.param(documents)}::text[])`);
      const stored = rows.filter(({ page }) => page === null || there.has(page));
      for (let at = 0; at < stored.length; at += ROWS)
        await tx.insert(searchPassages).values(stored.slice(at, at + ROWS));
      const terms = [...having].sort(([a], [b]) => compareStrings(a, b));
      await tx.execute(sql`
        insert into search_terms as t (term, passages)
        select * from unnest(${sql.param(terms.map(([term]) => term))}::text[], ${sql.param(terms.map(([, count]) => count))}::int[])
        on conflict (term) do update set passages = t.passages + excluded.passages`);
      await tx.execute(sql`
        insert into search_totals as t (id, passages, words) values (1, ${rows.length}, ${length})
        on conflict (id) do update set passages = t.passages + excluded.passages, words = t.words + excluded.words`);
    });
  }
}

/** Each document on `main` with a text here, one for each text. */
function documentsOf({ result }: CompiledRef): { content: string; file: string; name: string }[] {
  const found = new Map<string, { content: string; file: string; name: string }>();
  for (const { content, file, name } of elementsOfKind(result.model, "document"))
    if (content !== undefined && file !== undefined && !found.has(content))
      found.set(content, { content, file, name });
  return [...found.values()];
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
