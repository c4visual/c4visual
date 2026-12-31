import { createHash } from "node:crypto";
import {
  type AnsweredDetails,
  REPEAT_HEADER,
  RepeatParams,
  type RequestOutcome,
} from "@c4visual/api-contract";
import type { FastifyRequest } from "fastify";
import { requireAuth } from "../auth/access.ts";
import type { ErrorAnswer } from "../error-answer.ts";
import { type ApiError, ApiProblem, apiError, KeptAnswer } from "../errors.ts";

/** How long the answer of a save is kept, and how many are: per person, and of all. A save that runs is always known. */
export const REPEAT_LIMITS = {
  keptMs: 10 * 60_000,
  perPerson: 20,
  all: 500,
  /** In bytes. A larger answer is not kept: the refusal's details are left out, a success says only that it went well. */
  answerBytes: 32 * 1024,
  /** How long `requestOutcome` waits for a running save: below the limit of any usual proxy. */
  waitMs: 5000,
  /**
   * How long a server that stops waits at most for the saves that began last, twice (`stopping.ts`): once below the 10 seconds of a Compose file without
   * `stop_grace_period`, so that the other hooks still run there.
   */
  stopMs: 7000,
} as const;

/** A save as its request names it: whose, which, and what it holds. */
export interface RepeatKey {
  readonly userId: string;
  readonly id: string;
  /** What the person may do: whose rights changed since gets no answer from the memory. */
  readonly rights: string;
  /** A hash of route and content: the same id with another content is another save. */
  readonly content: string;
}

type Ended = Extract<RequestOutcome, { state: "ended" }>;

/** The rule for caches of one answer, `Cache-Control`: what the save's handler said, and where it is said again. */
export interface CacheRule {
  said(): string | undefined;
  say(rule: string): void;
}

/** What stands around the handler of a save; without it (tests) nothing is said of caches. */
export interface Around {
  readonly cache?: CacheRule;
  /** What the server answers to an error of the handler, as its error handler does. */
  readonly answerTo?: (error: unknown) => ErrorAnswer | undefined;
}

/** How a save ended. */
interface Kept {
  readonly key: RepeatKey;
  readonly at: number;
  readonly outcome: Ended;
  /** No other header of the first answer is kept, and never a cookie. */
  readonly cache: string | undefined;
}

interface Running {
  readonly key: RepeatKey;
  /** What the save answers or throws, whole. */
  readonly answer: Promise<unknown>;
  /** Its end, which stands even when it is forgotten the next moment; never rejects. */
  readonly end: Promise<Kept>;
}

/**
 * The saves of the last minutes by the id their request names (#939): a proxy may tear the connection before the answer,
 * and a browser then sends the same request a second time by itself. The second gets the answer of the first and starts
 * nothing. Held in memory only, with no content of a request: a server that starts again knows nothing.
 *
 * What runs and what is kept stand apart (#1003): a running save is never dropped, whatever the number, or it could come
 * in twice and a server that stops would not wait for it. Only the answers have a limit.
 */
export class RequestMemory {
  private readonly runs = new Map<string, Running>();
  /** In the order in which they ended. */
  private readonly kept = new Map<string, Kept>();
  private readonly now: () => number;
  private timer: NodeJS.Timeout | undefined;
  private isClosed = false;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /**
   * Runs `work`, the save of `key`, or gives the answer of the run that has this id already, with its rule for caches.
   *
   * @throws ApiProblem `conflict` when the id belongs to another content or the rights changed, and with {@link AnsweredDetails} when the save came in and its
   *   answer was too large to keep; `service_unavailable` once the memory is closed; what `work` throws
   */
  async run<T>(
    key: RepeatKey,
    status: number,
    work: () => Promise<T>,
    { cache, answerTo }: Around = {},
  ): Promise<T> {
    // Nothing begins any more that nobody would wait for.
    if (this.isClosed) throw new ApiProblem("service_unavailable", "The server is stopping");
    const name = nameOf(key);
    const running = this.runs.get(name);
    const known = running ?? this.keptOf(name);
    if (known !== undefined && !isSame(known.key, key)) {
      cache?.say("no-store");
      throw new ApiProblem("conflict", "This request id belongs to another request");
    }
    if (running !== undefined) {
      const { cache: rule } = await running.end;
      if (rule !== undefined) cache?.say(rule);
      return running.answer as Promise<T>;
    }
    const kept = this.keptOf(name);
    if (kept !== undefined) {
      if (kept.cache !== undefined) cache?.say(kept.cache);
      const { outcome } = kept;
      if (outcome.status >= 400) throw new KeptAnswer(outcome.status, outcome.body as ApiError);
      if (outcome.body === undefined && outcome.status !== 204) {
        const details: AnsweredDetails = { reason: "answered" };
        throw new ApiProblem("conflict", "This request was answered already", details);
      }
      return outcome.body as T;
    }
    // A step later, so that a `work` that throws at once ends like any other: after it is known.
    const answer = Promise.resolve().then(work);
    const end = answer.then(
      (body) => this.end(key, { state: "ended", status, body: small(body) }, cache?.said()),
      (error: unknown) => this.end(key, failedOf(error, answerTo), cache?.said()),
    );
    this.runs.set(name, { key, answer, end });
    await end;
    return answer;
  }

  /** How the person's save ended; waits `waitMs` for one that runs. `undefined`: nothing is known of it. */
  async outcome(
    key: Omit<RepeatKey, "content">,
    waitMs: number = REPEAT_LIMITS.waitMs,
  ): Promise<RequestOutcome | undefined> {
    const name = nameOf(key);
    const running = this.runs.get(name);
    const known = running ?? this.keptOf(name);
    if (known === undefined || known.key.rights !== key.rights) return undefined;
    const kept = running === undefined ? this.keptOf(name) : await inTime(running.end, waitMs);
    return kept?.outcome ?? { state: "running" };
  }

  /**
   * Resolves once no save runs any more: a server that stops lets them end, also those nobody waits for. With `withinMs` it does not wait longer than that, and
   * says how many still run.
   */
  async settled(withinMs?: number): Promise<number> {
    const ends = async () => {
      while (this.runs.size > 0) {
        await Promise.all([...this.runs.values()].map(({ end }) => end));
      }
    };
    await (withinMs === undefined ? ends() : inTime(ends(), withinMs));
    return this.runs.size;
  }

  /** How many saves run now. */
  get running(): number {
    return this.runs.size;
  }

  /** The server has stopped: no save begins any more, and nothing is kept. */
  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    this.kept.clear();
  }

  /** The save has ended: from running to kept in one step. Too many kept: those that ended first are forgotten. */
  private end(key: RepeatKey, outcome: Ended, cache: string | undefined): Kept {
    const name = nameOf(key);
    const kept = { key, at: this.now(), outcome, cache };
    this.runs.delete(name);
    this.kept.set(name, kept);
    const own = [...this.kept].filter(([, one]) => one.key.userId === key.userId);
    this.forget(own, REPEAT_LIMITS.perPerson);
    this.forget([...this.kept], REPEAT_LIMITS.all);
    this.expire();
    return kept;
  }

  /** Forgets what was kept long enough, and comes back for the next one: on a quiet server no other save would (#1022). */
  private expire(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = this.now();
    for (const [name, { at }] of this.kept)
      if (at <= now - REPEAT_LIMITS.keptMs) this.kept.delete(name);
    const [oldest] = this.kept.values();
    if (oldest === undefined || this.isClosed) return;
    // Not sooner than in a second and not later than after the whole time, whatever the clock was set to.
    const left = Math.min(
      Math.max(oldest.at + REPEAT_LIMITS.keptMs - now, 1000),
      REPEAT_LIMITS.keptMs,
    );
    this.timer = setTimeout(() => this.expire(), left);
    // It keeps no server alive.
    this.timer.unref();
  }

  private forget(entries: readonly (readonly [string, Kept])[], most: number): void {
    for (const [name] of entries.slice(0, Math.max(0, entries.length - most))) {
      this.kept.delete(name);
    }
  }

  private keptOf(name: string): Kept | undefined {
    const oldest = this.now() - REPEAT_LIMITS.keptMs;
    for (const [other, { at }] of this.kept) if (at <= oldest) this.kept.delete(other);
    return this.kept.get(name);
  }
}

declare module "fastify" {
  interface FastifyInstance {
    /** The saves of the last minutes (#939); absent in an app that a test builds from routes alone. */
    requestMemory?: RequestMemory;
    /** What the error handler answers (`errorAnswerOf`); absent there as well. */
    errorAnswer?: (error: unknown, request: FastifyRequest) => ErrorAnswer;
  }
}

const nameOf = (key: { readonly userId: string; readonly id: string }) => `${key.userId} ${key.id}`;

/**
 * How a failed save is told again: with the status and code of its first answer (#1011). The text of an error that is not the
 * server's own is not kept.
 */
function failedOf(error: unknown, answerTo: Around["answerTo"]): Ended {
  const answer = answerTo?.(error) ?? plainAnswer(error);
  const { code, message, details } = answer.body;
  const body = apiError(code, answer.isForeign ? "The request failed" : message, small(details));
  return { state: "ended", status: answer.status, body };
}

/** In an app that a test builds without the server's error handler. */
const plainAnswer = (error: unknown): ErrorAnswer =>
  error instanceof ApiProblem
    ? { status: error.statusCode, body: error.body }
    : { status: 500, body: apiError("internal_error", "The request failed") };

const isSame = (one: RepeatKey, other: RepeatKey) =>
  one.content === other.content && one.rights === other.rights;

/**
 * The value, if it is small enough to be kept: in bytes, since a Chinese letter has three. What cannot be written as JSON is
 * not kept either; it must not throw, or the save would never count as ended.
 */
function small(value: unknown): unknown {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return undefined;
  }
  return text !== undefined && Buffer.byteLength(text) <= REPEAT_LIMITS.answerBytes
    ? value
    : undefined;
}

/** What `end` resolves to, or `undefined` when it takes longer than `waitMs`. */
async function inTime<T>(end: Promise<T>, waitMs: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const time = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs);
  });
  try {
    return await Promise.race([end, time]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the caller may do now, as one text to compare. Without the grants of an invitation (ADR-0021): only `grantAware`
 * routes load them, and what the memory answers is the person's own text.
 */
export function rightsOf(request: FastifyRequest): string {
  const { role, departments, scopes, tokenId } = requireAuth(request);
  return JSON.stringify([role, departments, scopes, tokenId]);
}

/** The key of a request that names its id; `undefined` without one, for programs as before. */
export function repeatKeyOf(request: FastifyRequest): RepeatKey | undefined {
  const id = RepeatParams.safeParse({ id: request.headers[REPEAT_HEADER] });
  if (!id.success) return undefined;
  const content = createHash("sha256")
    .update(`${request.method} ${request.url}\n`)
    .update(JSON.stringify(request.body ?? null))
    .digest("base64");
  return {
    userId: requireAuth(request).userId,
    id: id.data.id.toLowerCase(),
    rights: rightsOf(request),
    content,
  };
}
