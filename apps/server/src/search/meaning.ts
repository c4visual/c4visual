import { randomUUID } from "node:crypto";
import {
  type KNOWLEDGE_MEANING_STATES,
  KNOWLEDGE_TEXTS_MAX,
  KNOWLEDGE_TIMES,
  type KnowledgeTexts,
  type KnowledgeTextsRequest,
} from "@c4visual/api-contract";
import { inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { searchPassages, searchVectors } from "../db/schema.ts";
import { KnowledgeRefused } from "../knowledge-jobs/service.ts";
import { documentOwner, pageOwner, SEARCH_MODEL, VectorIndex } from "./vector-index.ts";
import type { Near } from "./vectors.ts";

// The search by meaning (#665, ADR-0053 §10): the knowledge container turns texts into numbers, the server keeps and compares them. The container asks with one
// request that waits; a question goes out before any passage. A question stands in memory only: it is in no table, no log and no error.

/**
 * Signs of the passages of one answer, about one of full length: a question that comes meanwhile waits until the container is done with them, and the time grows
 * with their length, not with their number.
 */
const SIGNS = 1500;
/** Passages without numbers that are looked up at once. */
const AHEAD = 200;
/** Passages on their way at most. */
const HANDED_MAX = 100;
/** Questions that wait at once; whoever comes then is answered by words. */
const QUESTIONS_MAX = 40;
/** Between two requests the container works on what it got; longer it is not in touch, or reads a file. */
const WORKING_MS = 5000;
/** The model has started by then. */
const WARM_MS = 10_000;

export type MeaningState = (typeof KNOWLEDGE_MEANING_STATES)[number];

interface Question {
  readonly text: string;
  readonly answer: (vector: Int8Array) => void;
  isSent: boolean;
}

export interface MeaningDeps {
  readonly db: Database;
  readonly log: { error(object: object, message: string): void };
  /** The install's own switch (`C4V_KNOWLEDGE_MEANING`). */
  readonly isOn: boolean;
  /** Milliseconds that only go forward. */
  readonly clock?: () => number;
}

export class Meaning {
  private readonly deps: MeaningDeps;
  private readonly db: Database;
  private readonly clock: () => number;
  private readonly vectors: VectorIndex;
  private readonly questions = new Map<string, Question>();
  /** What a container has got and not brought back yet, the latest last. While one is replaced there may be two. */
  private readonly handed = new Set<number>();
  private ahead: { readonly id: number; readonly text: string }[] = [];
  private readonly waiting = new Set<() => void>();
  private lastSeen = Number.NEGATIVE_INFINITY;
  /** What the container last said of its model. */
  private model: KnowledgeTextsRequest["model"] = "ready";

  constructor(deps: MeaningDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.clock = deps.clock ?? (() => performance.now());
    this.vectors = new VectorIndex(deps);
  }

  /** What an admin sees. */
  get state(): MeaningState {
    if (!this.deps.isOn) return "off";
    if (this.waiting.size === 0 && this.clock() - this.lastSeen > KNOWLEDGE_TIMES.wait * 2)
      return "no-container";
    return this.model === "ready" ? "on" : this.model;
  }

  /** Whether a question sent now has somebody who works on it. */
  private get isListening(): boolean {
    if (!this.deps.isOn || this.model !== "ready") return false;
    return this.waiting.size > 0 || this.clock() - this.lastSeen < WORKING_MS;
  }

  count(): Promise<number> {
    return this.db.$count(searchVectors, sql`${searchVectors.model} = ${SEARCH_MODEL}`);
  }

  /** New passages are there. */
  wake(): void {
    for (const wake of this.waiting) wake();
  }

  passagesGone(): void {
    this.vectors.passagesGone();
  }

  async close(): Promise<void> {
    this.wake();
    await this.vectors.close();
  }

  // ---------------------------------------------------------------------------------------------------- the container

  /**
   * Takes what the container has computed and answers the next texts, or `null` when there was none for a while.
   *
   * @throws KnowledgeRefused `batch` for numbers nobody asked for
   */
  async next(request: KnowledgeTextsRequest, signal: AbortSignal): Promise<KnowledgeTexts | null> {
    this.lastSeen = this.clock();
    this.model = request.model;
    await this.take(request.done);
    const until = this.clock() + KNOWLEDGE_TIMES.wait;
    while (!signal.aborted) {
      const isReady = this.deps.isOn && request.model === "ready";
      const texts = isReady ? await this.texts() : [];
      if (texts.length > 0) {
        if (signal.aborted) {
          // It has gone meanwhile, and the next one gets them.
          for (const { id } of texts) {
            const question = this.questions.get(id);
            if (question !== undefined) question.isSent = false;
          }
          this.wake();
          break;
        }
        this.lastSeen = this.clock();
        return { texts };
      }
      const left = until - this.clock();
      if (left <= 0) break;
      await this.pause(left, signal);
    }
    this.lastSeen = this.clock();
    return null;
  }

  private async take(done: KnowledgeTextsRequest["done"]): Promise<void> {
    const found: { passage: number; vector: Buffer }[] = [];
    for (const { id, vector: text } of done) {
      const vector = Buffer.from(text, "base64");
      const question = this.questions.get(id);
      const passage = Number(id);
      // Of two times the same number the second one was not asked for.
      const wasHanded = this.handed.delete(passage);
      if (question !== undefined)
        question.answer(
          new Int8Array(
            vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength),
          ),
        );
      else if (wasHanded) found.push({ passage, vector });
      // Nobody waits for that question any more.
      else if (!/^[0-9a-f]{8}-/.test(id)) throw new KnowledgeRefused("batch");
    }
    if (found.length === 0) return;
    const owners = await this.db.transaction(async (tx) => {
      // The page may have gone, or have been cut anew.
      const there = await tx
        .select({
          id: searchPassages.id,
          page: searchPassages.page,
          document: searchPassages.document,
        })
        .from(searchPassages)
        .where(
          inArray(
            searchPassages.id,
            found.map(({ passage }) => passage),
          ),
        )
        .for("key share");
      const owners = new Map(
        there.map(({ id, page, document }) => [
          id,
          page === null ? documentOwner(document ?? "") : pageOwner(page),
        ]),
      );
      const rows = found.filter(({ passage }) => owners.has(passage));
      if (rows.length > 0)
        await tx
          .insert(searchVectors)
          .values(rows.map((row) => ({ ...row, model: SEARCH_MODEL })))
          .onConflictDoUpdate({
            target: searchVectors.passage,
            set: { model: sql`excluded.model`, vector: sql`excluded.vector` },
          });
      return owners;
    });
    this.vectors.add(
      found.flatMap(({ passage, vector }) => {
        const owner = owners.get(passage);
        return owner === undefined ? [] : [{ passage, owner, vector }];
      }),
    );
  }

  private async texts(): Promise<KnowledgeTexts["texts"]> {
    const questions = this.unsent();
    if (questions.length > 0) return questions;
    if (this.ahead.length === 0) {
      this.ahead = await this.missing();
      // One may have come while the database answered.
      const late = this.unsent();
      if (late.length > 0) return late;
    }
    const passages = this.ahead.splice(0, together(this.ahead));
    for (const { id } of passages) this.handed.add(id);
    // What was never brought back is given out again by the database.
    for (const id of [...this.handed].slice(0, -HANDED_MAX)) this.handed.delete(id);
    return passages.map(({ id, text }) => ({ id: String(id), kind: "passage", text }));
  }

  private unsent(): KnowledgeTexts["texts"] {
    const found = [...this.questions]
      .filter(([, { isSent }]) => !isSent)
      .slice(0, KNOWLEDGE_TEXTS_MAX);
    for (const [, question] of found) question.isSent = true;
    return found.map(([id, { text }]) => ({ id, kind: "question", text }));
  }

  private async missing(): Promise<{ id: number; text: string }[]> {
    const { rows } = (await this.db.execute(sql`
      select p.id, p.path, p.text from ${searchPassages} p
      where not exists (select 1 from ${searchVectors} v where v.passage = p.id and v.model = ${SEARCH_MODEL})
      order by p.id limit ${AHEAD}`)) as unknown as {
      rows: { id: string; path: string[]; text: string }[];
    };
    return rows.map(({ id, path, text }) => ({
      id: Number(id),
      // As it was measured: where it stands belongs to what a passage says.
      text: `${path.join(" > ")}\n${text}`,
    }));
  }

  private pause(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const over = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", over);
        this.waiting.delete(over);
        resolve();
      };
      const timer = setTimeout(over, ms);
      signal.addEventListener("abort", over);
      this.waiting.add(over);
    });
  }

  // ---------------------------------------------------------------------------------------------------- the search

  /** Has the model started and the vectors read, which take seconds: somebody is about to search. */
  warm(): void {
    if (!this.isListening) return;
    void this.vectors.load();
    void this.questionsOf(["?"], WARM_MS);
  }

  /** The numbers of these questions; `null` when not all are there after `ms`, and at once when nobody works on them. */
  async ask(texts: readonly string[], ms: number): Promise<readonly Int8Array[] | null> {
    if (texts.length === 0 || !this.isListening) return null;
    if (!this.vectors.isReady) {
      this.warm();
      return null;
    }
    // After a failure they are read once more; until then the old ones answer.
    void this.vectors.load();
    if (this.questions.size + texts.length > QUESTIONS_MAX) return null;
    return this.questionsOf(texts, ms);
  }

  private async questionsOf(
    texts: readonly string[],
    ms: number,
  ): Promise<readonly Int8Array[] | null> {
    const ids: string[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answers = texts.map(
      (text) =>
        new Promise<Int8Array>((answer) => {
          const id = randomUUID();
          ids.push(id);
          this.questions.set(id, { text, answer, isSent: false });
        }),
    );
    this.wake();
    try {
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      });
      return await Promise.race([Promise.all(answers), late]);
    } finally {
      clearTimeout(timer);
      for (const id of ids) this.questions.delete(id);
    }
  }

  nearest(
    question: Int8Array,
    allowed: readonly string[],
    limit: number,
  ): Promise<readonly Near[] | null> {
    return this.vectors.nearest(question, allowed, limit);
  }
}

/** How many of the next passages go together: as many short ones as {@link SIGNS} allows, and a long one alone. */
function together(ahead: readonly { readonly text: string }[]): number {
  let signs = 0;
  const end = ahead.findIndex(({ text }, at) => {
    signs += text.length;
    return at === KNOWLEDGE_TEXTS_MAX || (at > 0 && signs > SIGNS);
  });
  return end === -1 ? ahead.length : end;
}
