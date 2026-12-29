import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import {
  type EndJobRequest,
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_TIMES,
  KNOWLEDGE_VERSION_HEADER,
  KnowledgeJobOffer,
  type KnowledgeLane,
  KnowledgePictureAnswer,
  KnowledgeRefusal,
  KnowledgeTexts,
  type KnowledgeTextsRequest,
} from "@c4visual/api-contract";
import type { KnowledgeContainerConfig } from "./config";

/** The server understood the request and does not take it. */
export class Refused extends Error {
  readonly refusal: KnowledgeRefusal["refused"];
  /** The server's version, when the two differ. */
  readonly server: string | undefined;
  constructor(refusal: KnowledgeRefusal) {
    super(refusal.refused);
    this.name = "Refused";
    this.refusal = refusal.refused;
    this.server = refusal.server;
  }
}

/** The server was not reached, or it could not work just now: the same request may be sent again. */
export class Unavailable extends Error {
  constructor(cause: unknown) {
    super("The server is not available", { cause });
    this.name = "Unavailable";
  }
}

/** How long a request may take that the server answers at once. */
const ANSWER_MS = 60_000;
/**
 * How much longer than the server holds it a request for a job may take. A server that went away in the middle may
 * leave no answer and no reset; the page for admins calls the container gone after 90 s without a request.
 */
const WAIT_MARGIN_MS = 10_000;

/** The run a request belongs to. */
export interface Held {
  readonly id: string;
  readonly lease: string;
}

/** The requests of the container (ADR-0053 §3). It only asks; the credential goes to the configured address and nowhere else. */
export class ServerClient {
  readonly #config: Pick<KnowledgeContainerConfig, "serverUrl" | "token" | "version">;

  constructor(config: Pick<KnowledgeContainerConfig, "serverUrl" | "token" | "version">) {
    this.#config = config;
  }

  /** The next job of `lane`, or `null` when there was none for a while. */
  async wait(lane: KnowledgeLane, signal: AbortSignal): Promise<KnowledgeJobOffer | null> {
    const response = await this.#send(KNOWLEDGE_JOBS_PATHS.wait, { lane }, signal, {
      timeoutMs: KNOWLEDGE_TIMES.wait + WAIT_MARGIN_MS,
    });
    return response.status === 204 ? null : KnowledgeJobOffer.parse(await read(response));
  }

  /** Brings the numbers of the last texts and takes the next ones, or `null` when there were none for a while. */
  async texts(
    request: KnowledgeTextsRequest,
    signal: AbortSignal,
  ): Promise<KnowledgeTexts["texts"] | null> {
    const response = await this.#send(KNOWLEDGE_JOBS_PATHS.texts, request, signal, {
      timeoutMs: KNOWLEDGE_TIMES.wait + WAIT_MARGIN_MS,
    });
    return response.status === 204 ? null : KnowledgeTexts.parse(await read(response)).texts;
  }

  async renew(held: Held, signal: AbortSignal): Promise<void> {
    await read(await this.#send(path("renew", held), {}, signal, { held }));
  }

  /** The file that passes through for the job, once and without a time limit: the server ends one that stands still. */
  async input(held: Held, signal: AbortSignal): Promise<Readable> {
    const response = await this.#send(path("input", held), undefined, signal, { held });
    if (response.body === null) throw new Unavailable("no body");
    return Readable.fromWeb(response.body as ReadableStream);
  }

  async picture(
    held: Held,
    bytes: Uint8Array,
    signal: AbortSignal,
  ): Promise<KnowledgePictureAnswer> {
    const response = await this.#send(path("picture", held), bytes, signal, { held });
    return KnowledgePictureAnswer.parse(await read(response));
  }

  async next(held: Held, signal: AbortSignal): Promise<unknown> {
    return read(await this.#send(path("next", held), {}, signal, { held }));
  }

  async batch(held: Held, number: number, batch: object, signal: AbortSignal): Promise<void> {
    const url = path("batch", held).replace(":number", String(number));
    await read(await this.#send(url, batch, signal, { held }));
  }

  async end(held: Held, request: EndJobRequest, signal: AbortSignal): Promise<void> {
    await read(await this.#send(path("end", held), request, signal, { held }));
  }

  async #send(
    url: string,
    body: object | Uint8Array | undefined,
    signal: AbortSignal,
    options: { readonly held?: Held; readonly timeoutMs?: number },
  ): Promise<Response> {
    const { serverUrl, token, version } = this.#config;
    const raw = body instanceof Uint8Array;
    let response: Response;
    try {
      response = await fetch(`${serverUrl}${url}`, {
        method: body === undefined ? "GET" : "POST",
        // The credential follows no redirect.
        redirect: "error",
        // The time limit would hold for the body, too, which for a file may take long.
        signal:
          body === undefined
            ? signal
            : AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs ?? ANSWER_MS)]),
        headers: {
          ...(token === null ? {} : { authorization: `Bearer ${token}` }),
          [KNOWLEDGE_VERSION_HEADER]: version,
          ...(options.held === undefined ? {} : { [KNOWLEDGE_LEASE_HEADER]: options.held.lease }),
          ...(body === undefined
            ? {}
            : { "content-type": raw ? "application/octet-stream" : "application/json" }),
        },
        ...(body === undefined ? {} : { body: raw ? new Uint8Array(body) : JSON.stringify(body) }),
      });
    } catch (error) {
      signal.throwIfAborted();
      throw new Unavailable(error);
    }
    if (response.ok) return response;
    const answer = KnowledgeRefusal.safeParse(await response.json().catch(() => null));
    if (answer.success) throw new Refused(answer.data);
    // Anything else in the 400s is about the body (too large, not readable): sending it again helps nobody.
    if (response.status >= 400 && response.status < 500 && response.status !== 404)
      throw new Refused({ refused: "batch" });
    throw new Unavailable(response.status);
  }
}

const path = (name: "renew" | "next" | "input" | "picture" | "batch" | "end", held: Held) =>
  KNOWLEDGE_JOBS_PATHS[name].replace(":id", held.id);

/** The body of an answer; a connection that ends inside it counts as none. */
async function read(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw new Unavailable(error);
  }
}
