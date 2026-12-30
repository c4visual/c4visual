import {
  DICTIONARY_FOUND,
  isPossiblyOutdated,
  type KnowledgeLayer,
  type KnowledgePageHit,
  type KnowledgeSearchRequest,
  type KnowledgeSearchResponse,
  type KnowledgeTableHit,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  compareStrings,
  type DocumentKey,
  documentsOfSystemSteps,
  type ElementKey,
  type ModelDocument,
  type ModelElement,
  portfolioValue,
} from "@c4visual/model";
import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  knowledgePages,
  knowledgeSources,
  knowledgeStatePages,
  knowledgeStates,
  searchPassages,
} from "../db/schema.ts";
import type { DocumentStates } from "../documents/approvals.ts";
import {
  passageOf,
  type SearchPiece,
  searchableText,
  searchWords,
} from "../documents/search-text.ts";
import { ApiProblem } from "../errors.ts";
import { foldName } from "../knowledge/dictionary.ts";
import { findTablesIn } from "../knowledge/dictionary-search.ts";
import type { SourceRow, StateRow } from "../knowledge/rows.ts";
import { asksForAi, type KnowledgeReader } from "../knowledge/sources.ts";
import type { CompiledRef, ModelService } from "../model/model-service.ts";
import { KeyedLock, KeyWaitTimeout } from "../proposals/keyed-lock.ts";
import type { Meaning, MeaningState } from "./meaning.ts";
import { documentsOf, type PassageIndex } from "./passage-index.ts";
import { documentOwner, pageOwner } from "./vector-index.ts";
import type { Near } from "./vectors.ts";
import { codesOf, PART, partsOf, spellingsOf, wordsOf } from "./words.ts";

// The search of the knowledge base (#665, ADR-0053 §10) by words: BM25 over the passages of the index, codes and exact names in front. What was asked for
// is written nowhere: it stands in no log, no error and no table.

/** Longer nobody waits for the searches of others. */
const WAIT_MS = 10_000;
/** A search makes so much of a missing index itself. */
const FILL_MS = 2000;
/** The index is asked for the rarest words until so many passages have one of them; all words then rank these. */
const CANDIDATES = 20_000;
/** Longer no list may take: the others wait for it. The answer is 503 then. */
const RANK_MS = 5000;
/** With fewer hits than this, more words are asked for after all. */
const ENOUGH = 20;
const ALL_CANDIDATES = 100_000;
/** Pages of one list that are looked at further; the systems are counted among the first of them. */
const RANKED = 200;
const COUNTED = 100;
/** Up to so many words somebody types names; more are a question, whose words are not searched inside other words. */
const TYPED_WORDS = 4;
/** What a word inside another one, or a part of a code, is worth beside the word itself. */
const PART_WORTH = 0.5;
/** Words that contain a typed one, the commonest first. */
const CONTAINING_MAX = 300;
/** Characters of a passage that has none of the words as they are marked. */
const EXCERPT = 220;
/** So long a search waits for the numbers of its question; then it goes by words alone. */
const MEANING_MS = 700;
/** What only meaning finds and is less near than this is a weak hit: in #658 so were 2 of 77 right first hits, and 8 of 10 questions nothing answered. */
const NEAR = 0.4;
/** Codes of one search that put a page in front; each is one more look at every candidate. */
const CODES_MAX = 5;
/** Names that are looked up in the dictionaries, or one of each search when there are more searches. */
const NAMES_MAX = 3;

interface Term {
  readonly term: string;
  readonly weight: number;
  readonly passages: number;
}

/** What one search asks the index for. */
interface Plan {
  readonly query: string;
  readonly terms: readonly Term[];
  /** Each code and exact name of the search, in its forms. */
  readonly codes: readonly (readonly string[])[];
  readonly average: number;
  /** What it means, as numbers; `null`: this search goes by words alone, perhaps only since they could not be compared. */
  numbers: Int8Array | null;
}

/** A page or a document, by its best passage. */
interface Ranked {
  readonly owner: string;
  readonly passage: number;
  readonly query: string;
  /** Codes and exact names of the search in it. */
  readonly codes: number;
  /** Found by meaning alone, and not near. */
  readonly weak: boolean;
}

type Among =
  | { readonly kind: "page"; readonly states: readonly string[] }
  | { readonly kind: "document"; readonly owners: readonly string[] };

type LiveSource = { readonly source: SourceRow; readonly state: StateRow };

export interface KnowledgeSearchDeps {
  readonly db: Database;
  readonly models: () => Pick<ModelService, "getCompiled">;
  readonly index: PassageIndex;
  readonly meaning: Pick<Meaning, "ask" | "nearest" | "warm" | "state">;
  readonly statesOnMain: (commit: string) => Promise<DocumentStates>;
  /** Whether a version, a commit id too, is one of the demo company: it has the same keys as others, and none of the install's sources. */
  readonly isDemo: (ref: string) => Promise<boolean>;
  readonly now?: () => Date;
  readonly waitMs?: number;
}

export class KnowledgeSearch {
  private readonly deps: KnowledgeSearchDeps;
  private readonly db: Database;
  /** One search at a time, and of one person one waits: apart from the search on „Anleitungen“, so neither holds up the other. */
  private readonly lock = new KeyedLock();

  constructor(deps: KnowledgeSearchDeps) {
    this.deps = deps;
    this.db = deps.db;
  }

  /** @throws ApiProblem `service_unavailable` when the searches of others take too long, `ref_not_found` */
  async search(
    reader: KnowledgeReader,
    request: KnowledgeSearchRequest,
    user: string,
    isGone: () => boolean = () => false,
  ): Promise<KnowledgeSearchResponse> {
    const queries = request.queries.filter((query) => query.trim() !== "");
    if (queries.length === 0) {
      // A page asks for nothing when its search field opens.
      this.deps.meaning.warm();
      return NOTHING;
    }
    // Before this search is in line, too: another version may have to be compiled first.
    const { ref } = request;
    // `main` is read once, in `answer`: a merge between two readings would make it another version than itself.
    const isOther = ref !== undefined && ref !== "main";
    const version = isOther ? await this.deps.models().getCompiled(ref) : undefined;
    if (version === null) throw new ApiProblem("ref_not_found", `No ref or commit ${ref}`);
    if (isOther && (await this.deps.isDemo(ref))) return NOTHING;
    const wait = { waitMs: this.deps.waitMs ?? WAIT_MS };
    // Before this search is in line: while the container computes, others can search. The dictionary goes by words only.
    const needsNumbers = request.layers?.some((layer) => layer !== "tables") ?? true;
    const numbers = needsNumbers ? await this.deps.meaning.ask(queries, MEANING_MS) : null;
    const task = async () =>
      isGone() ? NOTHING : this.answer(reader, { ...request, queries }, numbers, version);
    try {
      return await this.lock.run(`user:${user}`, () => this.lock.run("search", task, wait), wait);
    } catch (error) {
      if (!(error instanceof KeyWaitTimeout)) throw error;
      throw new ApiProblem("service_unavailable", "Too many searches at once; try again");
    }
  }

  private async answer(
    reader: KnowledgeReader,
    { queries, element, layers, limit, ref }: KnowledgeSearchRequest,
    numbers: readonly Int8Array[] | null,
    version: CompiledRef | undefined,
  ): Promise<KnowledgeSearchResponse> {
    const main = await this.deps.models().getCompiled("main");
    if (ref === "main" && main === null) throw new ApiProblem("ref_not_found", "No ref main");
    const model = (version ?? main)?.result.model;
    const wants = (layer: KnowledgeLayer) => layers === undefined || layers.includes(layer);
    const all =
      wants("tables") || wants("pages")
        ? await this.sources(element, ref === undefined ? undefined : model)
        : [];
    // After the sources are read: a state used from here on is not searched, and says nothing about what is.
    const complete = await this.deps.index.fill(main, FILL_MS);
    const plans: Plan[] = [];
    for (const [at, query] of queries.entries()) {
      const plan = { ...(await this.plan(query)), numbers: numbers?.[at] ?? null };
      if (plan.terms.length > 0 || plan.numbers !== null) plans.push(plan);
    }
    const isOpen = ({ source }: LiveSource) => source.ai || !asksForAi(reader);
    const open = all.filter(isOpen);

    // The index holds the documents of `main` only: under another version they would be wrong.
    const hasDocuments = wants("documents") && main && (version ?? main).commit === main.commit;
    const documents = hasDocuments ? await this.documents(plans, main, element, limit) : NO_HITS;
    const tables = wants("tables") ? await this.tables(queries, open, model, limit) : NO_HITS;
    const pages = wants("pages") ? await this.pages(plans, open, model, limit) : NO_PAGES;
    const by = plans.some((plan) => plan.numbers !== null) ? "meaning" : "words";
    return {
      ...{ documents, tables, ...pages, complete, by },
      ...(by === "words" && (hasDocuments || (wants("pages") && open.some(hasPages)))
        ? WITHOUT_MEANING[this.deps.meaning.state]
        : {}),
    };
  }

  // -------------------------------------------------------------------------------------------------- the words

  private async plan(query: string): Promise<Omit<Plan, "numbers">> {
    const { index } = this.deps;
    const words = [...new Set(wordsOf(query))];
    const others = words.flatMap((word) => [...spellingsOf(word), ...(partsOf(word) ?? [])]);
    const forms = await index.formsOf([...words, ...others]);
    const both = (word: string) => {
      const { german = "", english = "" } = forms.get(word) ?? {};
      return [...new Set([german, english])].filter((form) => form !== "");
    };
    const telling = words.filter((word) => both(word).length > 0);
    const isTyped = telling.length <= TYPED_WORDS;
    const itself = telling.map((word) => [word, ...spellingsOf(word)].flatMap(both));
    const parts = telling.map((word) =>
      // Always, never only when the whole code stands nowhere: that would tell of sources this reader may not see.
      [...(partsOf(word) ?? []), ...(isTyped ? [word] : [])]
        .flatMap(both)
        .map((form) => PART + form),
    );
    const counts = await this.counts([...itself.flat(), ...parts.flat()]);
    const { passages, words: length } = await this.totals();
    const weightOf = (having: number) =>
      Math.log(1 + (Math.max(passages - having, 0) + 0.5) / (having + 0.5));

    const terms = new Map<string, Term>();
    const add = (term: string, having: number | undefined, worth: number) => {
      if (having === undefined) return;
      const weight = worth * weightOf(having);
      if (weight > (terms.get(term)?.weight ?? 0))
        terms.set(term, { term, weight, passages: having });
    };
    for (const [at, own] of itself.entries()) {
      const found = own.filter((form) => counts.has(form));
      // As rare as the word is in all its forms: that one of them is English and stands nowhere else says nothing.
      const having = found.reduce((sum, form) => sum + (counts.get(form) ?? 0), 0);
      for (const form of found) add(form, having, 1);
      for (const form of parts[at] ?? []) add(form, counts.get(form), PART_WORTH);
    }
    if (isTyped)
      for (const { term, passages: having } of await this.containing(itself.flat()))
        add(term, having, PART_WORTH);
    return {
      query,
      terms: [...terms.values()].sort(
        (a, b) => a.passages - b.passages || compareStrings(a.term, b.term),
      ),
      codes: codesOf(query)
        .slice(0, CODES_MAX)
        .map((code) => both(code).filter((form) => counts.has(form)))
        .filter((forms) => forms.length > 0),
      average: length / Math.max(passages, 1),
    };
  }

  private async counts(terms: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const { rows } = (await this.db.execute(sql`
      select term, passages from search_terms where term = any(${sql.param([...terms])}::text[])`)) as unknown as {
      rows: { term: string; passages: number }[];
    };
    return new Map(rows.map(({ term, passages }) => [term, passages]));
  }

  private async totals(): Promise<{ passages: number; words: number }> {
    const { rows } = (await this.db.execute(
      sql`select passages, words from search_totals`,
    )) as unknown as { rows: { passages: string; words: string }[] };
    return { passages: Number(rows[0]?.passages ?? 0), words: Number(rows[0]?.words ?? 0) };
  }

  /** The words that have one of these inside: „Bestellfreigabe“ for „Freigabe“. Words of letters only: no part ({@link PART}), path or name of a program. */
  private async containing(
    forms: readonly string[],
  ): Promise<{ term: string; passages: number }[]> {
    const long = forms.filter((form) => form.length >= 4 && /^\p{L}+$/u.test(form));
    if (long.length === 0) return [];
    const { rows } = (await this.db.execute(sql`
      select term, passages from search_terms
      where (${sql.join(
        long.map((form) => sql`strpos(term, ${form}) > 0`),
        sql` or `,
      )}) and term !~ '[0-9_./~]' and term <> all(${sql.param(long)}::text[])
      order by passages desc, term limit ${CONTAINING_MAX}`)) as unknown as {
      rows: { term: string; passages: number }[];
    };
    return rows;
  }

  // --------------------------------------------------------------------------------------------------- the order

  /** The best pages or documents for each search, joined to one list: each place is worth 1 / (60 + place). */
  private async ranked(plans: readonly Plan[], among: Among): Promise<Ranked[]> {
    const lists: Ranked[][] = [];
    const allowed: ReadonlyMap<string, string> = plans.some(({ numbers }) => numbers !== null)
      ? await this.ownersOf(among)
      : new Map();
    for (const plan of plans) {
      const words = await this.rank(plan, among);
      const near =
        plan.numbers === null
          ? null
          : await this.deps.meaning.nearest(plan.numbers, [...allowed.keys()], RANKED);
      if (near === null) plan.numbers = null;
      lists.push(near === null ? words : byTurns(words, near, allowed, plan.query));
    }
    const [only] = lists;
    if (only !== undefined && lists.length === 1) return only;
    const best = new Map<string, { hit: Ranked; place: number; worth: number }>();
    for (const list of lists)
      for (const [place, hit] of list.entries()) {
        const known = best.get(hit.owner);
        const worth = (known?.worth ?? 0) + 1 / (61 + place);
        // Its passage is shown: one of a good hit, whatever place a weak one has.
        const isBetter =
          known === undefined ||
          (hit.weak === known.hit.weak ? place < known.place : known.hit.weak);
        best.set(hit.owner, isBetter ? { hit, place, worth } : { ...known, worth });
      }
    return [...best.values()]
      .sort((a, b) => b.worth - a.worth || compareStrings(a.hit.owner, b.hit.owner))
      .slice(0, RANKED)
      .map(({ hit }) => hit);
  }

  /** Whom the vectors are compared for, by the name they have there. */
  private async ownersOf(among: Among): Promise<ReadonlyMap<string, string>> {
    if (among.kind === "document")
      return new Map(among.owners.map((owner) => [documentOwner(owner), owner]));
    const rows = await this.db
      .selectDistinct({ page: knowledgeStatePages.page })
      .from(knowledgeStatePages)
      .where(inArray(knowledgeStatePages.state, [...among.states]));
    return new Map(rows.map(({ page }) => [pageOwner(page), String(page)]));
  }

  private async rank(plan: Plan, among: Among, candidates = CANDIDATES): Promise<Ranked[]> {
    const { terms, codes, average, query } = plan;
    if (terms.length === 0) return [];
    const asked: string[] = [];
    let sum = 0;
    for (const { term, passages } of terms) {
      if (asked.length > 0 && sum + passages > candidates) break;
      asked.push(term);
      sum += passages;
    }
    const owner = among.kind === "page" ? sql`p.page` : sql`p.document`;
    // Filtered before anything is ranked and cut: a better hit nobody may see never pushes one out.
    const inside: SQL =
      among.kind === "page"
        ? sql`f.owner in (select page from ${knowledgeStatePages} where state = any(${sql.param([...among.states])}::uuid[]))`
        : sql`f.owner = any(${sql.param([...among.owners])}::text[])`;
    const statement = sql`
      with wanted as materialized (
        select * from unnest(${sql.param(terms.map(({ term }) => term))}::text[], ${sql.param(terms.map(({ weight }) => weight))}::float8[]) as w(term, weight)
      ), found as materialized (
        select p.id, ${owner} as owner from ${searchPassages} p where p.terms && ${sql.param(asked)}::text[]
      ), hits as (
        select p.id, f.owner,
          sum(w.weight * x.times * 2.2 / (x.times + 1.2 * (0.25 + 0.75 * p.length / ${average}::float8))) as score,
          ${
            codes.length === 0
              ? sql`0`
              : sql.join(
                  codes.map((forms) => sql`(p.terms && ${sql.param([...forms])}::text[])::int`),
                  sql` + `,
                )
          } as codes
        from found f join ${searchPassages} p on p.id = f.id
          cross join lateral unnest(p.terms, p.times) as x(term, times) join wanted w on w.term = x.term
        where ${inside}
        group by p.id, f.owner
      )
      select owner::text, (array_agg(id order by codes desc, score desc, id))[1] as passage, max(codes) as codes
      from hits group by owner order by max(codes) desc, max(score) desc, owner limit ${RANKED}`;
    const { rows } = (await this.db.transaction(async (tx) => {
      // PostgreSQL thinks comparing two lists of words as cheap as two numbers, and would read every passage instead of the index.
      await tx.execute(
        sql`select set_config('enable_seqscan', 'off', true), set_config('jit', 'off', true),
          set_config('statement_timeout', ${String(RANK_MS)}, true)`,
      );
      return tx.execute(statement);
    })) as unknown as { rows: { owner: string; passage: string; codes: number }[] };
    // Its rare words may stand only where this reader or this system has nothing: then its common ones have to do.
    if (rows.length < ENOUGH && asked.length < terms.length && candidates < ALL_CANDIDATES)
      return this.rank(plan, among, ALL_CANDIDATES);
    return rows.map(({ owner, passage, codes }) => ({
      owner,
      passage: Number(passage),
      query,
      codes,
      weak: false,
    }));
  }

  /** What a hit shows of its passage. */
  private async shown(
    hits: readonly Ranked[],
  ): Promise<ReadonlyMap<number, Pick<KnowledgePageHit, "path" | "heading" | "passage" | "weak">>> {
    if (hits.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: searchPassages.id,
        path: searchPassages.path,
        heading: searchPassages.heading,
        text: searchPassages.text,
      })
      .from(searchPassages)
      .where(
        inArray(
          searchPassages.id,
          hits.map(({ passage }) => passage),
        ),
      );
    const found = new Map(rows.map((row) => [row.id, row]));
    return new Map(
      hits.flatMap(({ passage: id, query, weak }) => {
        const row = found.get(id);
        if (row === undefined) return [];
        const text = searchableText(row.text);
        const passage = passageOf(text, searchWords(query), []) ?? excerptOf(text.plain);
        return [[id, { path: row.path, heading: row.heading, passage, weak }]] as const;
      }),
    );
  }

  // --------------------------------------------------------------------------------------------------- the layers

  private async documents(
    plans: readonly Plan[],
    main: CompiledRef,
    element: ElementKey | undefined,
    limit: number,
  ): Promise<KnowledgeSearchResponse["documents"]> {
    const isIn = isNearSystem(main.result.model, element);
    const documents = new Map(
      [...documentsOf(main)].flatMap(([owner, { keys, name }]) => {
        const some = keys.filter(isIn);
        return some.length === 0 ? [] : [[owner, { keys: some, name }] as const];
      }),
    );
    if (documents.size === 0) return NO_HITS;
    const hits = await this.ranked(plans, { kind: "document", owners: [...documents.keys()] });
    if (hits.length === 0) return NO_HITS;
    const states = new Map(
      (await this.deps.statesOnMain(main.commit)).map(
        ({ document, state, changed, unsure, demo }) => [
          document,
          // A state without its marks says more than holds, than is known, or than a person said.
          {
            state,
            ...(changed ? { changed: true as const } : {}),
            ...(unsure === true ? { unsure } : {}),
            ...(demo === true ? { demo } : {}),
          },
        ],
      ),
    );
    const first = hits.slice(0, limit);
    const shown = await this.shown(first);
    const found = first.flatMap(({ owner, passage }) => {
      const { keys, name } = documents.get(owner) ?? { keys: [], name: "" };
      const place = shown.get(passage);
      if (place === undefined) return [];
      return keys.map((document) => ({
        document,
        name,
        ...(states.get(document) ?? { state: "taken-over" as const }),
        ...place,
      }));
    });
    return { hits: found.slice(0, limit), more: hits.length > limit || found.length > limit };
  }

  /**
   * The dictionaries have a search of their own (#664); a question is looked up by the names in it. All of them make one list for each name. What is called exactly
   * like one of the names stands in front of everything else, so no longer name in another dictionary or for an earlier name takes its place.
   */
  private async tables(
    queries: readonly string[],
    open: readonly LiveSource[],
    model: CompanyModel | undefined,
    limit: number,
  ): Promise<KnowledgeSearchResponse["tables"]> {
    const dictionaries = new Map(
      open.filter(({ source }) => source.kind === "dictionary").map((one) => [one.state.id, one]),
    );
    if (dictionaries.size === 0) return NO_HITS;
    const lists = [];
    const names = namesOf(queries);
    for (const name of names)
      lists.push(await findTablesIn(this.db, [...dictionaries.keys()], name));
    const all = lists.flatMap(({ hits }) => hits);
    const isExact = ({ table }: (typeof all)[number]) => table.match === "table";
    const hits = new Map<string, KnowledgeTableHit>();
    const found = new Map<string, KnowledgeTableHit["table"]["found"][]>();
    for (const { state, table } of all) {
      const key = `${state} ${table.key}`;
      found.set(key, [...(found.get(key) ?? []), table.found]);
    }
    for (const hit of [...all.filter(isExact), ...all]) {
      const { source, state } = dictionaries.get(hit.state) ?? {};
      const key = `${hit.state} ${hit.table.key}`;
      if (source === undefined || state === undefined || hits.has(key)) continue;
      const uploadedAt = state.createdAt.toISOString();
      const table = { ...hit.table, found: joined(found.get(key) ?? [], names) };
      hits.set(key, { ...factsOf(source, model), uploadedAt, table });
    }
    // Of one name no more than a page of hits comes, and how many there are.
    const isCut = lists.some(({ hits, total }) => total > hits.length);
    return { hits: [...hits.values()].slice(0, limit), more: isCut || hits.size > limit };
  }

  private async pages(
    plans: readonly Plan[],
    open: readonly LiveSource[],
    model: CompanyModel | undefined,
    limit: number,
  ): Promise<Pick<KnowledgeSearchResponse, "pages" | "systems">> {
    const sources = new Map(open.filter(hasPages).map((one) => [one.state.id, one]));
    if (sources.size === 0 || plans.length === 0) return NO_PAGES;
    const hits = await this.ranked(plans, { kind: "page", states: [...sources.keys()] });
    if (hits.length === 0) return NO_PAGES;
    const rows = await this.db
      .select({
        id: knowledgePages.id,
        state: knowledgeStatePages.state,
        key: knowledgeStatePages.address,
        readAt: knowledgeStatePages.readAt,
        title: knowledgePages.title,
        original: knowledgePages.original,
        version: knowledgePages.version,
        date: knowledgePages.date,
      })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(
        and(
          inArray(knowledgeStatePages.state, [...sources.keys()]),
          inArray(
            knowledgeStatePages.page,
            hits.map(({ owner }) => Number(owner)),
          ),
        ),
      )
      .orderBy(knowledgeStatePages.key);
    // The same text may stand in two places of a source: the first one is named.
    const found = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!found.has(String(row.id))) found.set(String(row.id), row);

    const systems = new Map<ElementKey, number>();
    // Something is always the nearest: that says nothing about a system.
    for (const { owner } of hits.filter(({ weak }) => !weak).slice(0, COUNTED)) {
      const element = sources.get(found.get(owner)?.state ?? "")?.source.element as
        | ElementKey
        | undefined;
      if (element !== undefined) systems.set(element, (systems.get(element) ?? 0) + 1);
    }
    const first = hits.slice(0, limit);
    const shown = await this.shown(first);
    const now = this.deps.now?.() ?? new Date();
    return {
      pages: {
        hits: first.flatMap(({ owner, passage }): KnowledgePageHit[] => {
          const row = found.get(owner);
          const place = shown.get(passage);
          const source = sources.get(row?.state ?? "")?.source;
          if (row === undefined || place === undefined || source === undefined) return [];
          const dated = { date: row.date, readAt: row.readAt.toISOString() };
          return [
            {
              ...factsOf(source, model),
              publisher: source.publisher,
              key: row.key,
              title: row.title,
              original: row.original,
              version: row.version ?? source.version,
              ...dated,
              outdated: isPossiblyOutdated(source.kind, dated, now, source.outdatedMonths),
              ...place,
            },
          ];
        }),
        more: hits.length > limit,
      },
      systems: [...systems]
        .map(([element, count]) => ({ element, hits: count }))
        .sort((a, b) => b.hits - a.hits || compareStrings(a.element, b.element)),
    };
  }

  // -------------------------------------------------------------------------------------------------- the sources

  /** What is in use below `element`: a system with its modules, a module with its system. */
  /** Those in use near the element; with a model only what this one has: a system of a scenario is not on `main`. */
  private async sources(
    element: ElementKey | undefined,
    model: CompanyModel | undefined,
  ): Promise<LiveSource[]> {
    const rows = await this.db
      .select({ source: knowledgeSources, state: knowledgeStates })
      .from(knowledgeSources)
      .innerJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeSources.liveState))
      .where(isNull(knowledgeSources.deletedAt))
      .orderBy(knowledgeSources.name, knowledgeSources.id);
    return rows.filter(
      ({ source }) =>
        (element === undefined || isNear(source.element, element)) &&
        (model === undefined || Object.hasOwn(model.elements, source.element)),
    );
  }
}

/** Why a search went by words where it need not: in every other state nothing changes in a moment. */
const WITHOUT_MEANING: Partial<
  Record<MeaningState, Pick<KnowledgeSearchResponse, "withoutMeaning">>
> = { on: { withoutMeaning: "late" }, busy: { withoutMeaning: "busy" } };
const hasPages = ({ source }: LiveSource) => source.kind !== "dictionary";
const NO_HITS = { hits: [], more: false };
const NO_PAGES = { pages: NO_HITS, systems: [] };
const NOTHING: KnowledgeSearchResponse = {
  documents: NO_HITS,
  tables: NO_HITS,
  ...NO_PAGES,
  complete: true,
  by: "words",
};

/**
 * One list of two: what has a code of the search, then by turns one found by meaning and one found by words, meaning first. So the first of either is always near the
 * top, and nothing has to be weighed (ADR-0053 §11).
 */
function byTurns(
  words: readonly Ranked[],
  near: readonly Near[],
  allowed: ReadonlyMap<string, string>,
  query: string,
): Ranked[] {
  const byWords = new Map(words.map((hit) => [hit.owner, hit]));
  const byMeaning = near.map(({ owner: name, passage, nearness }): Ranked => {
    const owner = allowed.get(name) ?? name;
    // The passage with the words is shown: it is marked there why it is a hit.
    return byWords.get(owner) ?? { owner, passage, query, codes: 0, weak: nearness < NEAR };
  });
  const turns = Array.from({ length: Math.max(words.length, near.length) }, (_, at) => [
    byMeaning[at],
    words[at],
  ]).flat();
  const all = [...words.filter(({ codes }) => codes > 0), ...turns].filter(
    (hit) => hit !== undefined,
  );
  return [...new Map(all.map((hit) => [hit.owner, hit])).values()].slice(0, RANKED);
}

/** Whether one is the other, or a module below it: `element:erp.pps` and `element:erp`, whatever the model says today. */
const isNear = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

/** Whether a document of `model` describes `element`, or a step that runs in it; every one without an element. */
export function isNearSystem(
  model: CompanyModel,
  element: ElementKey | undefined,
): (key: DocumentKey) => boolean {
  if (element === undefined) return () => true;
  const steps = new Set(documentsOfSystemSteps(model, element).map(({ document }) => document));
  return (key) => steps.has(key) || isAbout(model, model.elements[key] as ModelDocument, element);
}

/** Whether a document describes the system, one of its modules or an interface of it. */
function isAbout(model: CompanyModel, { describes }: ModelDocument, element: ElementKey): boolean {
  return describes.some(({ target }) => {
    const found = (model.elements as Readonly<Record<string, ModelElement>>)[target];
    const ends = found?.kind === "interface" ? [found.source, found.target] : [target];
    return ends.some((end) => end !== undefined && isNear(end, element));
  });
}

function factsOf(source: SourceRow, model: CompanyModel | undefined) {
  const key = source.element as ElementKey;
  const element = model && Object.hasOwn(model.elements, key) ? model.elements[key] : undefined;
  return {
    source: source.id,
    sourceName: source.name,
    element: key,
    lifecycle:
      (model && element && portfolioValue(model, element as ModelElement, "lifecycle")) ?? null,
    ai: source.ai,
  };
}

/** What of the searches may be the name of a table or a column: the codes of a question, or the few words somebody typed. One of each search before a second of any. */
export function namesOf(queries: readonly string[]): string[] {
  const names = queries.map((query) => {
    const codes = codesOf(query);
    if (codes.length > 0)
      return codes.flatMap((code) =>
        code.includes(".") ? [code, code.replaceAll(".", " ")] : [code],
      );
    const words = wordsOf(query);
    // PostgreSQL takes neither a NUL nor half a character.
    const typed = query
      .replace(/\p{Cc}+/gu, " ")
      .toWellFormed()
      .trim();
    return words.length > 0 && words.length <= TYPED_WORDS ? [typed] : [];
  });
  const inTurn = [0, 1].flatMap((turn) =>
    names.flatMap((all) => (turn === 0 ? all.slice(0, 1) : all.slice(1))),
  );
  return [...new Set(inTurn)].slice(0, Math.max(NAMES_MAX, queries.length));
}

/** The columns of a table that several names found: those called exactly like one of the names, then the best for each name before a second one for any. */
function joined(
  lists: readonly KnowledgeTableHit["table"]["found"][],
  names: readonly string[],
): KnowledgeTableHit["table"]["found"] {
  const exact = new Set(names.map(foldName));
  const inTurn = Array.from({ length: DICTIONARY_FOUND }, (_, turn) =>
    lists.flatMap((list) => list.slice(turn, turn + 1)),
  ).flat();
  const isExact = ({ name }: (typeof inTurn)[number]) => exact.has(foldName(name));
  const all = [...inTurn.filter(isExact), ...inTurn];
  return [...new Map(all.map((column) => [column.name, column])).values()].slice(
    0,
    DICTIONARY_FOUND,
  );
}

function excerptOf(plain: string): SearchPiece[] {
  const line = plain.replaceAll("\n", " · ");
  if (line === "") return [];
  return [{ text: line.length > EXCERPT ? `${line.slice(0, EXCERPT)} …` : line, found: false }];
}
