import type { KnowledgeTexts, KnowledgeTextsRequest } from "@c4visual/api-contract";
import { KNOWLEDGE_VECTOR_BYTES } from "@c4visual/api-contract";
import type { Pauses } from "../lane";
import { errorName, type Log } from "../log";
import { containerMemory } from "../reading/limits";
import { Refused, type ServerClient } from "../server-client";
import { sleep } from "../sleep";
import type { Model } from "./model";

/** The model takes 0.8 GB, and what else the container does needs room, too. Measured in #658. */
const MEMORY_MIN = 1.5 * 1024 ** 3;

export const hasMemory = (limit = containerMemory()) => limit === null || limit >= MEMORY_MIN;

/** Room for a slow answer before the loop counts as standing still. */
const SLACK_MS = 150_000;

/** Any text a model that works can turn into numbers. */
const PROOF = [{ kind: "passage", text: "Test" }] as const;
/** What stands for a text the model cannot do anything with: near to nothing. */
const NOTHING = Buffer.alloc(KNOWLEDGE_VECTOR_BYTES).toString("base64");

/** Keeps the model and the reading of a file apart: both together do not fit into the container. A single page of a wiki does (`readHtmlPage`). */
export class Room {
  readonly #model: Pick<Model, "end">;
  #files = 0;
  #change = new AbortController();

  constructor(model: Pick<Model, "end">) {
    this.#model = model;
  }

  /** Whether a file is being read. */
  get isBusy(): boolean {
    return this.#files > 0;
  }

  /** Aborted when that changes. */
  get change(): AbortSignal {
    return this.#change.signal;
  }

  /** Runs `work`, the reading of a file, without the model beside it. */
  readonly alone = async <T>(work: () => Promise<T>): Promise<T> => {
    this.#count(1);
    try {
      await this.#model.end();
      return await work();
    } finally {
      this.#count(-1);
    }
  };

  #count(by: 1 | -1): void {
    const before = this.isBusy;
    this.#files += by;
    if (this.isBusy === before) return;
    const changed = this.#change;
    this.#change = new AbortController();
    changed.abort();
  }
}

export interface TextsOptions {
  readonly client: Pick<ServerClient, "texts">;
  readonly model: Pick<Model, "numbers">;
  readonly room: Pick<Room, "isBusy" | "change">;
  readonly hasMemory: boolean;
  readonly log: Log;
  readonly signal: AbortSignal;
  readonly alive: (withinMs: number) => void;
  readonly pauses: Pauses;
}

/**
 * The search by meaning (ADR-0053 §10): asks for texts and brings back their numbers, one request after the other, until `signal`. It keeps
 * nothing: what gets lost on the way the server gives out again. No text is ever logged, it may be a question somebody asks.
 */
export async function runTexts(options: TextsOptions): Promise<void> {
  const { client, model, room, log, signal, alive, pauses } = options;
  let done: KnowledgeTextsRequest["done"] = [];
  let pause = pauses.first;
  let isBroken = false;
  while (!signal.aborted) {
    alive(SLACK_MS);
    // While a file is read or the model does not work it goes on asking, so that an admin sees why; it gets no text then.
    const now = AbortSignal.any([signal, room.change]);
    try {
      if (isBroken && !room.isBusy) isBroken = !(await works(model, now));
      const state = options.hasMemory
        ? room.isBusy
          ? "busy"
          : isBroken
            ? "broken"
            : "ready"
        : "memory";
      const request = { model: state, done } as const;
      done = [];
      const texts = (await client.texts(request, now)) ?? [];
      pause = pauses.first;
      if (texts.length > 0) done = await numbersOf(texts, model, now);
    } catch (error) {
      if (now.aborted) continue;
      if (error instanceof Broken) {
        isBroken = true;
        log.error(
          errorName(error.cause),
          "the search model does not work, the search goes by words",
        );
        continue;
      }
      // Why a server refuses or does not answer the lanes say already.
      await sleep(error instanceof Refused ? pauses.refused : pause, signal);
      pause = Math.min(pause * 2, pauses.longest);
    }
  }
}

class Broken extends Error {}

const works = (model: TextsOptions["model"], signal: AbortSignal): Promise<boolean> =>
  model.numbers(PROOF, signal).then(
    () => true,
    () => false,
  );

/** @throws Broken when the model does not work at all */
async function numbersOf(
  texts: KnowledgeTexts["texts"],
  model: TextsOptions["model"],
  signal: AbortSignal,
): Promise<KnowledgeTextsRequest["done"]> {
  try {
    const numbers = await model.numbers(texts, signal);
    return texts.map(({ id }, at) => ({ id, vector: numbers[at] ?? NOTHING }));
  } catch (error) {
    signal.throwIfAborted();
    if (!(await works(model, signal))) {
      signal.throwIfAborted();
      throw new Broken("", { cause: error });
    }
    if (texts.length > 1) {
      // One of them it cannot do; the others shall not go without.
      const done: KnowledgeTextsRequest["done"][number][] = [];
      for (const text of texts) done.push(...(await numbersOf([text], model, signal)));
      return done;
    }
    // Otherwise the server would give it out again for ever. A question goes by words.
    return texts.flatMap(({ id, kind }) => (kind === "passage" ? [{ id, vector: NOTHING }] : []));
  }
}
