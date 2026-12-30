import { createHash } from "node:crypto";
import { REPEAT_HEADER, RepeatParams, type RequestOutcome } from "@c4visual/api-contract";
import type { FastifyRequest } from "fastify";
import { requireAuth } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";

/** How long the end of a save is known, and how many saves are known at once: per person, and of all. */
export const REPEAT_LIMITS = {
  keptMs: 10 * 60_000,
  perPerson: 20,
  all: 500,
  /** An answer larger than this is not kept: the refusal's details are left out, a success says only that it went well. */
  answerBytes: 32 * 1024,
  /** How long `requestOutcome` waits for a running save: below the limit of any usual proxy. */
  waitMs: 5000,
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

interface Entry {
  readonly key: RepeatKey;
  /** The first run; it is given to requests that come while it lasts, and forgotten with its end. */
  running: Promise<unknown> | undefined;
  ended:
    | { readonly at: number; readonly outcome: Ended; readonly problem?: ApiProblem }
    | undefined;
}

/**
 * The saves of the last minutes by the id their request names (#939): a proxy may tear the connection before the answer,
 * and a browser then sends the same request a second time by itself. The second gets the answer of the first and starts
 * nothing. Held in memory only, with no content of a request: a server that starts again knows nothing.
 */
export class RequestMemory {
  private readonly entries = new Map<string, Entry>();

  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /**
   * Runs `work`, the save of `key`, or gives the answer of the run that has this id already.
   *
   * @throws ApiProblem `conflict` when the id belongs to another content or the rights changed; what `work` throws
   */
  async run<T>(key: RepeatKey, status: number, work: () => Promise<T>): Promise<T> {
    const known = this.entry(key);
    if (known !== undefined) {
      if (known.key.content !== key.content || known.key.rights !== key.rights) {
        throw new ApiProblem("conflict", "This request id belongs to another request");
      }
      if (known.ended === undefined) return (await known.running) as T;
      if (known.ended.problem !== undefined) throw known.ended.problem;
      const { outcome } = known.ended;
      if (outcome.body === undefined && outcome.status !== 204) {
        throw new ApiProblem("conflict", "This request was answered already");
      }
      return outcome.body as T;
    }
    // More saves at once than are remembered: this one runs as a request without an id does.
    if (!this.makeRoom(key.userId)) return work();
    const entry: Entry = { key, running: undefined, ended: undefined };
    this.entries.set(nameOf(key), entry);
    // Also a `work` that throws at once ends as a rejection: an entry always runs or has ended.
    const running = (async () => work())();
    entry.running = running;
    try {
      const answer = await running;
      this.end(entry, { state: "ended", status, body: small(answer) });
      return answer;
    } catch (error) {
      const problem =
        error instanceof ApiProblem
          ? new ApiProblem(error.code, error.message, small(error.details))
          : new ApiProblem("internal_error", "The request failed");
      this.end(entry, { state: "ended", status: problem.statusCode, body: problem.body }, problem);
      throw error;
    } finally {
      entry.running = undefined;
    }
  }

  /** How the person's save ended; waits `waitMs` for one that runs. `undefined`: nothing is known of it. */
  async outcome(
    key: Omit<RepeatKey, "content">,
    waitMs: number = REPEAT_LIMITS.waitMs,
  ): Promise<RequestOutcome | undefined> {
    const entry = this.entry(key);
    if (entry === undefined || entry.key.rights !== key.rights) return undefined;
    if (entry.running !== undefined) await endOrTime(entry.running, waitMs);
    return entry.ended?.outcome ?? { state: "running" };
  }

  /** Resolves once no save runs any more: a server that stops lets them end, also those nobody waits for. */
  async settled(): Promise<void> {
    for (;;) {
      const running = [...this.entries.values()].flatMap((entry) => entry.running ?? []);
      if (running.length === 0) return;
      await Promise.allSettled(running);
    }
  }

  private end(entry: Entry, outcome: Ended, problem?: ApiProblem): void {
    entry.ended = { at: this.now(), outcome, ...(problem === undefined ? {} : { problem }) };
  }

  private entry(key: { readonly userId: string; readonly id: string }): Entry | undefined {
    const oldest = this.now() - REPEAT_LIMITS.keptMs;
    for (const [name, entry] of this.entries) {
      if (entry.ended !== undefined && entry.ended.at <= oldest) this.entries.delete(name);
    }
    return this.entries.get(nameOf(key));
  }

  /** Forgets the oldest ended saves until there is room for one more of `userId`; `false` while too many still run. */
  private makeRoom(userId: string): boolean {
    const over = (entries: readonly [string, Entry][], max: number): boolean => {
      const ended = entries.filter(([, entry]) => entry.ended !== undefined);
      const tooMany = entries.length - max + 1;
      if (tooMany > ended.length) return true;
      for (const [name] of ended.slice(0, Math.max(0, tooMany))) this.entries.delete(name);
      return false;
    };
    const own = [...this.entries].filter(([, entry]) => entry.key.userId === userId);
    return !over(own, REPEAT_LIMITS.perPerson) && !over([...this.entries], REPEAT_LIMITS.all);
  }
}

declare module "fastify" {
  interface FastifyInstance {
    /** The saves of the last minutes (#939); absent in an app that a test builds from routes alone. */
    requestMemory?: RequestMemory;
  }
}

const nameOf = (key: { readonly userId: string; readonly id: string }) => `${key.userId} ${key.id}`;

/** The value, if it is small enough to be kept. */
function small(value: unknown): unknown {
  return value === undefined || JSON.stringify(value).length <= REPEAT_LIMITS.answerBytes
    ? value
    : undefined;
}

async function endOrTime(running: Promise<unknown>, waitMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const time = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  await Promise.race([
    running.then(
      () => {},
      () => {},
    ),
    time,
  ]);
  clearTimeout(timer);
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
