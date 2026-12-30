import {
  compareStrings,
  type DocumentKey,
  type ElementKey,
  elementsOfKind,
  type ModelDocument,
} from "@c4visual/model";
import { and, eq, lt, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentChangeOrigins, documentTexts } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { CompiledRef, ModelService } from "../model/model-service.ts";
import { KeyedLock, KeyWaitTimeout } from "../proposals/keyed-lock.ts";
import { type Schedule, schedule } from "../schedule.ts";
import {
  fold,
  foldSearched,
  isHit,
  LEVEL_WEIGHTS,
  levelInName,
  markWords,
  passageOf,
  SEARCH_FORMAT,
  type SearchableText,
  type SearchLevel,
  type SearchPiece,
  type SearchWord,
  searchableText,
  searchWords,
} from "./search-text.ts";

// Finding words in documents (#566). `document_texts` holds what can be searched of each text once, by content
// id: derived from git, made when a search or the sweep misses it, so it may be emptied at any time. A plain
// scan and no extension: 500 texts of 20 KB take PostgreSQL about 15 ms for each word, `pg_trgm` needs a right
// some installs' database user lacks, and PostgreSQL's text search tears codes apart (notes/document-search.md).
// What was searched is never stored and never logged.

/** So long after a start the first index is made: the start itself has enough to do. */
export const SEARCH_START_DELAY_MS = 10_000;
/** How often the index is brought up to date without a search. */
export const SEARCH_SWEEP_INTERVAL_MS = 60 * 60_000;
/** A text no ref holds any more is kept this long: an open page may still search its commit. */
const UNUSED_MS = 24 * 60 * 60_000;
/** At most so many texts, and so many bytes of them, are read from git and written at once. */
const FILL_BATCH = 50;
const FILL_BYTES = 2 * 1024 * 1024;
/** Longer nobody waits in a queue for the searches before their own. */
const WAIT_MS = 10_000;
/** What a document's name counts beside its text, for each word. */
const NAME_WEIGHT = 2;
/** The same where the name only shares a beginning with the word: an exact word in a text is worth more. */
const LIKE_NAME_WEIGHT = 0.5;
const HEADING_WEIGHT = 0.5;
/** Without a document that has all the words, one must have words worth this share of them. */
const SHARE_MIN = 0.5;

interface SearchLog {
  error(object: object, message: string): void;
}

export interface DocumentSearchDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly log: SearchLog;
  readonly now?: () => Date;
  /** How long a search waits in each queue. Default: ten seconds. */
  readonly waitMs?: number;
}

export interface DocumentSearchRequest {
  readonly query: string;
  /** Only among these; absent: every document. */
  readonly documents?: readonly DocumentKey[] | undefined;
  /** Ranked like the others, but left out of the hits and of `total`: the page shows them already. */
  readonly without?: readonly DocumentKey[] | undefined;
  readonly limit: number;
}

export interface DocumentHit {
  readonly document: DocumentKey;
  readonly name: SearchPiece[];
  /** Whether its name alone has every word. */
  readonly inName: boolean;
  readonly passage: SearchPiece[] | null;
}

export interface DocumentSearchResult {
  readonly hits: DocumentHit[];
  readonly total: number;
  /** Whether the hits have every word that counts; else they have most of them. */
  readonly everyWord: boolean;
}

/** What a text has of one word. */
interface Found {
  readonly level: SearchLevel;
  readonly count: number;
  readonly heading: boolean;
}

const NOWHERE: Found = { level: 0, count: 0, heading: false };
const NOTHING: DocumentSearchResult = { hits: [], total: 0, everyWord: true };

export class DocumentSearch {
  private readonly db: Database;
  private readonly models: () => ModelService;
  private readonly log: SearchLog;
  private readonly now: () => Date;
  private readonly waitMs: number;
  /**
   * One search and one filling at a time, so nobody's typing uses up the database connections. A person's searches wait
   * for each other first (`user:…`), so everybody else waits for one of them at most.
   */
  private readonly lock = new KeyedLock();
  private stopped = false;

  constructor(deps: DocumentSearchDeps) {
    this.db = deps.db;
    this.models = deps.models;
    this.log = deps.log;
    this.now = deps.now ?? (() => new Date());
    this.waitMs = deps.waitMs ?? WAIT_MS;
  }

  // -------------------------------------------------------------------------------- searching

  /**
   * Finds the documents of a version by name and text, for `user`. `gone`: nobody waits for the answer any more.
   *
   * @throws ApiProblem 503 `service_unavailable` when others' searches take too long
   */
  async search(
    { commit, result }: CompiledRef,
    { query, documents: among, without, limit }: DocumentSearchRequest,
    user: string,
    gone: () => boolean = () => false,
  ): Promise<DocumentSearchResult> {
    const words = searchWords(query);
    const wanted = among === undefined ? undefined : new Set<ElementKey>(among);
    const documents = elementsOfKind(result.model, "document").filter(
      ({ key }) => wanted?.has(key) ?? true,
    );
    if (words.length === 0 || documents.length === 0) return NOTHING;
    const contents = await this.fill(commit, documents, gone);
    return this.inTurn(user, async () =>
      gone()
        ? NOTHING
        : this.answer(documents, contents, words, {
            phrase: fold(query).text,
            without: new Set<ElementKey>(without),
            limit,
          }),
    );
  }

  private async answer(
    documents: readonly ModelDocument[],
    contents: readonly string[],
    words: readonly SearchWord[],
    options: {
      readonly phrase: string;
      readonly without: ReadonlySet<ElementKey>;
      readonly limit: number;
    },
  ): Promise<DocumentSearchResult> {
    const { phrase, without, limit } = options;
    const found = await this.match(contents, words, phrase.trimEnd());
    const entries = documents.map((document) => {
      const text = document.content === undefined ? undefined : found.get(document.content);
      const name = foldSearched(document.name).text;
      return {
        document,
        texts: words.map((_, at) => text?.words[at] ?? NOWHERE),
        names: words.map((word) => levelInName(name, word, document.name)),
        phrase: text?.phrase === true || (words.length > 1 && name.includes(phrase)),
      };
    });
    const occurs = ({ texts, names }: (typeof entries)[number], at: number) =>
      names[at] !== 0 || texts[at]?.level !== 0;
    const isThere = (level: SearchLevel | undefined, at: number) =>
      isHit(level ?? 0, words[at] as SearchWord);
    const has = ({ texts, names }: (typeof entries)[number], at: number) =>
      isThere(names[at], at) || isThere(texts[at]?.level, at);
    // A word that few documents have says more; one that none has says nothing. „MES“ inside „Messe“ counts here, though it is no hit: else a document that has only
    // the common words of the search would be one instead.
    const weights = words.map((_, at) => {
      const having = entries.filter((entry) => occurs(entry, at)).length;
      return having === 0 ? 0 : Math.log(1 + entries.length / having);
    });
    const all = weights.reduce((sum, weight) => sum + weight, 0);
    if (all === 0) return NOTHING;
    const complete = entries.filter((entry) => words.every((_, at) => has(entry, at)));
    const everyWord = complete.length > 0;
    const hits = (
      everyWord
        ? complete
        : entries.filter((entry) => {
            const share = weights.reduce(
              (sum, weight, at) => sum + (has(entry, at) ? weight : 0),
              0,
            );
            return share / all >= SHARE_MIN;
          })
    )
      .map((entry) => ({
        document: entry.document,
        inName: entry.names.every((level) => level >= 3),
        score:
          (entry.phrase ? all / words.length : 0) +
          weights.reduce((sum, weight, at) => {
            const text = entry.texts[at] ?? NOWHERE;
            const { level, count, heading } = isThere(text.level, at) ? text : NOWHERE;
            const inName = entry.names[at] ?? 0;
            const name = isThere(inName, at) ? inName : 0;
            return (
              sum +
              weight *
                (LEVEL_WEIGHTS[level] * (0.5 + count / (count + 3)) +
                  (heading ? HEADING_WEIGHT : 0) +
                  LEVEL_WEIGHTS[name] * (name >= 3 ? NAME_WEIGHT : LIKE_NAME_WEIGHT))
            );
          }, 0),
      }))
      .sort(
        (a, b) =>
          Number(b.inName) - Number(a.inName) ||
          b.score - a.score ||
          compareStrings(a.document.name, b.document.name) ||
          compareStrings(a.document.key, b.document.key),
      )
      // Only now: what is left out still says how rare a word is, and whether a document has them all.
      .filter(({ document }) => !without.has(document.key));
    const shown = hits.slice(0, limit);
    const passages = await this.passages(
      shown.flatMap(({ document }) => document.content ?? []),
      words,
      weights,
    );
    return {
      hits: shown.map(({ document, inName }) => ({
        document: document.key as DocumentKey,
        name: markWords(document.name, words),
        inName,
        passage: passages.get(document.content ?? "") ?? null,
      })),
      total: hits.length,
      everyWord,
    };
  }

  /** Runs `task` after the searches before it, one of each person at a time. */
  async inTurn<T>(user: string, task: () => Promise<T>): Promise<T> {
    const wait = { waitMs: this.waitMs };
    try {
      return await this.lock.run(`user:${user}`, () => this.lock.run("search", task, wait), wait);
    } catch (error) {
      if (!(error instanceof KeyWaitTimeout)) throw error;
      throw new ApiProblem("service_unavailable", "Too many searches at once; try again");
    }
  }

  /** What each text has of the words, by content id; a text that has none of them is left out. Public for its test. */
  async match(
    contents: readonly string[],
    words: readonly SearchWord[],
    phrase: string,
  ): Promise<ReadonlyMap<string, { readonly words: Found[]; readonly phrase: boolean }>> {
    const has = (text: string) => sql`strpos(t.words, ${text}) > 0`;
    const any = (texts: readonly string[]) => sql`(${sql.join(texts.map(has), sql` or `)})`;
    const columns = words.map(({ forms, stems, abbreviation }) => {
      const count = sql.join(
        stems.map(
          (stem) =>
            sql`(octet_length(t.words) - octet_length(replace(t.words, ${stem}, ''))) / octet_length(${stem}::text)`,
        ),
        sql` + `,
      );
      const heading = sql.join(
        stems.map((stem) => sql`strpos(t.headings, ${stem}) > 0`),
        sql` or `,
      );
      // The order and the numbers of `levelOf`.
      const isNowhere = sql`not ${any(stems)}`;
      const isWhole = any(forms.map((form) => ` ${form} `));
      if (abbreviation !== undefined) {
        // The places of `standingAlone` in one look, letters only; as looks of their own they took nearly as long as the rest of the search. Where it is no hit nobody
        // asks how often it is there: „LAG“ stands inside every text about a „Lager“.
        const isAlone = sql`t.words ~ ${`[ .-](${forms.join("|")})[ .-]`}`;
        const isWritten = sql`strpos(t.plain, ${abbreviation.written}) > 0`;
        return sql`case when ${isNowhere} then json_build_array(0, 0, false)
          when ${isAlone} or ${isWritten} then json_build_array(case when ${isWhole} then 5 else 4 end, ${count}, ${heading})
          else json_build_array(1, 0, false) end`;
      }
      const level = sql`case when ${isNowhere} then 0
        when ${isWhole} then 5
        when ${any(forms.map((form) => ` ${form}`))} then 4
        when ${any(forms)} then 3
        when ${any(stems.map((stem) => ` ${stem}`))} then 2 else 1 end`;
      return sql`json_build_array(${level}, ${count}, ${heading})`;
    });
    const wanted = any(words.flatMap(({ stems }) => stems));
    // `offset 0` keeps the inner select apart, so a text is unpacked once and not for every word.
    const { rows } = (await this.db.execute(sql`
      select t.content, json_build_array(${sql.join(columns, sql`, `)}) as words,
        ${words.length > 1 ? has(phrase) : sql`false`} as phrase
      from (
        select ${documentTexts.content}, ${documentTexts.headings}, ${documentTexts.words} || '' as words
          ${words.some(({ abbreviation }) => abbreviation !== undefined) ? sql`, ${documentTexts.plain} as plain` : sql``}
        from ${documentTexts}
        where ${this.current(contents)}
        offset 0
      ) t
      where ${wanted}`)) as unknown as {
      rows: {
        content: string;
        words: [SearchLevel, number, boolean][];
        phrase: boolean;
      }[];
    };
    return new Map(
      rows.map((row) => [
        row.content,
        {
          words: row.words.map(([level, count, heading]) => ({ level, count, heading })),
          phrase: row.phrase,
        },
      ]),
    );
  }

  private async passages(
    contents: readonly string[],
    words: readonly SearchWord[],
    weights: readonly number[],
  ): Promise<ReadonlyMap<string, SearchPiece[] | null>> {
    const passages = new Map<string, SearchPiece[] | null>();
    for (const content of new Set(contents)) {
      // One after the other: a text may have a megabyte.
      const [row] = await this.db
        .select({ plain: documentTexts.plain, words: documentTexts.words })
        .from(documentTexts)
        .where(this.current([content]));
      if (row !== undefined) passages.set(content, passageOf(row, words, weights));
    }
    return passages;
  }

  private current(contents: readonly string[]): SQL | undefined {
    return and(
      sql`${documentTexts.content} = any(${sql.param([...contents])}::text[])`,
      eq(documentTexts.format, SEARCH_FORMAT),
    );
  }

  // --------------------------------------------------------------------------------- the index

  /**
   * Puts the texts of `documents` that the index lacks into it and answers their content ids. So a search never
   * depends on what was indexed before: a text just merged, pushed or restored is found by the next search.
   * Whoever waits here waits until it is there, however long: an answer without these texts would be wrong. Nothing is
   * made for a client that has gone meanwhile.
   */
  private async fill(
    commit: string,
    documents: readonly Pick<ModelDocument, "content" | "file">[],
    gone: () => boolean = () => false,
  ): Promise<string[]> {
    const files = new Map<string, string>();
    for (const { content, file } of documents) {
      if (content !== undefined && file !== undefined) files.set(content, file);
    }
    const contents = [...files.keys()];
    const missing = async () => {
      if (contents.length === 0) return [];
      const rows = await this.db
        .select({ content: documentTexts.content })
        .from(documentTexts)
        .where(this.current(contents));
      const present = new Set(rows.map(({ content }) => content));
      return contents.filter((content) => !present.has(content));
    };
    if ((await missing()).length === 0) return contents;
    // Asked again under the lock: whoever had it may have made the same ones.
    const make = async () => {
      if (gone()) return;
      const lacking = await missing();
      const sizes = await this.models().blobSizes(lacking);
      let batch: string[] = [];
      let bytes = 0;
      for (const content of lacking) {
        if (this.stopped) return;
        const size = sizes.get(content) ?? 0;
        if (batch.length === FILL_BATCH || (batch.length > 0 && bytes + size > FILL_BYTES)) {
          await this.add(commit, batch, files);
          batch = [];
          bytes = 0;
        }
        batch.push(content);
        bytes += size;
      }
      if (batch.length > 0) await this.add(commit, batch, files);
    };
    await this.lock.run("fill", make);
    return contents;
  }

  private async add(
    commit: string,
    contents: readonly string[],
    files: ReadonlyMap<string, string>,
  ): Promise<void> {
    const models = this.models();
    const texts = await models.readBlobs(contents);
    const rows: (typeof documentTexts.$inferInsert)[] = [];
    for (const content of contents) {
      if (this.stopped) return;
      // The id is that of the text as the app stores it; a file with other line ends has another blob.
      const text = texts.get(content) ?? (await models.readFile(commit, files.get(content) ?? ""));
      if (text === null) continue;
      rows.push({
        content,
        format: SEARCH_FORMAT,
        ...this.searchable(content, text),
        lastUsedAt: this.now(),
      });
      // Other requests get their turn between two texts.
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (rows.length === 0) return;
    await this.db
      .insert(documentTexts)
      .values(rows)
      .onConflictDoUpdate({
        target: documentTexts.content,
        set: {
          format: sql`excluded.format`,
          plain: sql`excluded.plain`,
          words: sql`excluded.words`,
          headings: sql`excluded.headings`,
          lastUsedAt: sql`excluded.last_used_at`,
        },
      });
  }

  /** One text that cannot be prepared costs its version nothing but the words of this text. */
  private searchable(content: string, text: string): SearchableText {
    try {
      return searchableText(text);
    } catch (error) {
      this.log.error({ err: error, content }, "document search: text not searchable");
      return { plain: "", words: "", headings: "" };
    }
  }

  /** Makes the entries every ref needs, so the first search after an upgrade is quick, and drops those none needs. */
  async sweep(): Promise<void> {
    const models = this.models();
    const heads = new Set((await models.listRefs()).map(({ commit }) => commit));
    const used = new Set<string>();
    let complete = true;
    for (const head of heads) {
      if (this.stopped) return;
      try {
        const files = (await models.readDocuments(head)).flatMap(({ id, path }) =>
          id === null ? [] : [{ content: id, file: path }],
        );
        for (const { content } of files) used.add(content);
        await this.fill(head, files);
      } catch (error) {
        complete = false;
        this.log.error({ err: error, commit: head }, "document search: texts not indexed");
      }
    }
    if (!complete || this.stopped) return;
    const inUse = sql`${documentTexts.content} = any(${sql.param([...used])}::text[])`;
    const now = this.now();
    // Written twice a day at most for each row, not every hour.
    await this.db
      .update(documentTexts)
      .set({ lastUsedAt: now })
      .where(and(inUse, lt(documentTexts.lastUsedAt, new Date(now.getTime() - UNUSED_MS / 2))));
    await this.db
      .delete(documentTexts)
      .where(
        and(sql`not ${inUse}`, lt(documentTexts.lastUsedAt, new Date(now.getTime() - UNUSED_MS))),
      );
    // Since when a step is another one is told of texts that are there, and found anew where it is asked for again.
    await this.db
      .delete(documentChangeOrigins)
      .where(sql`${documentChangeOrigins.content} <> all(${sql.param([...used])}::text[])`);
  }

  schedule(intervalMs = SEARCH_SWEEP_INTERVAL_MS): Schedule {
    const sweep = schedule({
      job: () => this.sweep(),
      intervalMs,
      startDelayMs: SEARCH_START_DELAY_MS,
      onError: (error) => this.log.error({ err: error }, "document search: sweep failed"),
    });
    return {
      ...sweep,
      stop: () => {
        this.stopped = true;
        return sweep.stop();
      },
    };
  }
}
