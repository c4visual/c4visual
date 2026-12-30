import { type IncomingMessage, request } from "node:http";
import type { Socket } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip } from "node:zlib";
import { type KnowledgeHost, knowledgeHostOf } from "@c4visual/api-contract";
import type { Connect } from "./connection";
import { NotFetched } from "./not-fetched";
import type { Pace } from "./pace";

// The one way of the container to the outside (ADR-0053 §12, #662). Whatever asks a site for anything goes through `get`: pages, pictures, `robots.txt`
// and every redirect. `scripts/architecture.test.mjs` finds another way.

export interface WebClientOptions {
  /** From the container's own variable, never from a job. */
  readonly hosts: readonly KnowledgeHost[];
  readonly connect: Connect;
  readonly pace: Pace;
  /** How the reader names itself. */
  readonly agent: string;
  readonly times?: { readonly connectMs: number; readonly allMs: number };
}

export interface GetOptions {
  /** Bytes of the answer, as it came and unpacked. */
  readonly bytes: number;
  /** The kinds of content to take, as `text/html`; those of an answer that is no success are not looked at. */
  readonly types?: readonly string[];
  /** Whether to go where the site sends us; the same rules hold there. */
  readonly mayFollow?: (address: string) => boolean;
  readonly signal: AbortSignal;
}

export interface WebAnswer {
  /** Where it came from in the end. */
  readonly address: string;
  readonly status: number;
  readonly headers: ReadonlyMap<string, string>;
  /** Of an answer that is no success the start at most, and nothing when it is not to be unpacked. */
  readonly body: Buffer;
  /** Without what stands behind it, in small letters. */
  readonly type: string | undefined;
  readonly charset: string | undefined;
}

const TIMES = { connectMs: 10_000, allMs: 60_000 };
const MAX_REDIRECTS = 5;
/** Pauses of all redirects of one page together; the first of them may be as long as a site may ask for. */
const REDIRECTS_MS = 5 * 60_000;
/** Of an answer that is no success so much is enough to tell a puzzle from a mistake. */
const ERROR_BYTES = 256 * 1024;
/** Letters of an address that is asked for at most. */
export const MAX_ADDRESS = 2000;

export class WebClient {
  readonly #options: WebClientOptions;
  readonly #hosts: ReadonlySet<KnowledgeHost>;

  constructor(options: WebClientOptions) {
    this.#options = options;
    this.#hosts = new Set(options.hosts);
  }

  /** @throws NotFetched */
  async get(address: string, options: GetOptions): Promise<WebAnswer> {
    const { pace } = this.#options;
    let at = address;
    let waited = 0;
    for (let step = 0; step <= MAX_REDIRECTS; step++) {
      const url = this.#allowed(at);
      const answer = await pace.run(() => this.#ask(url, options), options.signal);
      waited += step === 0 ? 0 : pace.sinceLast;
      const next = [301, 302, 303, 307, 308].includes(answer.status)
        ? readable(answer.headers.get("location"))
        : undefined;
      if (next === undefined) return answer;
      if (!URL.canParse(next, url.href)) throw new NotFetched("address");
      const to = new URL(next, url.href);
      to.hash = "";
      at = this.#allowed(to.href).href;
      if (options.mayFollow?.(at) === false) throw new NotFetched("elsewhere");
      // Each redirect waits for its turn as well. A site with long pauses gets no chain of them.
      if (waited + pace.sinceLast > REDIRECTS_MS) throw new NotFetched("redirects");
    }
    throw new NotFetched("redirects");
  }

  /** Whether the host is one this install may read from. */
  isAllowed(address: string): boolean {
    const host = URL.canParse(address) ? knowledgeHostOf(new URL(address)) : undefined;
    return host !== undefined && this.#hosts.has(host);
  }

  #allowed(address: string): URL {
    if (address.length > MAX_ADDRESS || !URL.canParse(address)) throw new NotFetched("address");
    const url = new URL(address);
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "")
      throw new NotFetched("address");
    const host = knowledgeHostOf(url);
    if (host === undefined || !this.#hosts.has(host)) throw new NotFetched("host");
    return url;
  }

  async #ask(url: URL, { bytes, types, signal }: GetOptions): Promise<WebAnswer> {
    signal.throwIfAborted();
    const { connect, agent, times = TIMES } = this.#options;
    const clock = new AbortController();
    const all = setTimeout(() => clock.abort(), times.allMs);
    const opening = setTimeout(() => clock.abort(), times.connectMs);
    const both = AbortSignal.any([signal, clock.signal]);
    let socket: Socket | undefined;
    try {
      socket = await connect({ name: url.hostname, port: Number(url.port || 443) }, both);
      clearTimeout(opening);
      const message = await send(socket, url, agent, both);
      const headers = headersOf(message);
      const status = message.statusCode ?? 0;
      const [type, charset] = contentType(headers.get("content-type"));
      const isGood = status >= 200 && status < 300;
      if (isGood && types !== undefined && !types.includes(type ?? ""))
        throw new NotFetched("type");
      const encoding = headers.get("content-encoding");
      const isRedirect = status >= 300 && status < 400;
      const body = isGood
        ? await whole(message, encoding, bytes, both)
        : isRedirect
          ? Buffer.alloc(0)
          : await startOf(message, encoding, both);
      // Stopped by us meanwhile: that says nothing about the site.
      signal.throwIfAborted();
      return { address: url.href, status, headers, body, type, charset };
    } catch (error) {
      signal.throwIfAborted();
      if (clock.signal.aborted) throw new NotFetched("too-slow");
      throw error instanceof NotFetched ? error : new NotFetched("connection");
    } finally {
      clearTimeout(all);
      clearTimeout(opening);
      socket?.destroy();
    }
  }
}

function send(socket: Socket, url: URL, agent: string, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const asked = request({
      method: "GET",
      // The connection is made and checked by now; this only speaks on it.
      createConnection: () => socket,
      path: `${url.pathname}${url.search}`,
      setDefaultHeaders: false,
      headers: {
        Host: url.host,
        "User-Agent": agent,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Encoding": "gzip, br",
        Connection: "close",
      },
      signal,
      // Said outright: an option of Node could switch it on otherwise.
      insecureHTTPParser: false,
    });
    asked.once("response", resolve);
    asked.on("error", reject);
    // An answer that wants to speak something else than HTTP ends the request without a word.
    asked.once("close", () => reject(new NotFetched("connection")));
    asked.end();
  });
}

/** An address in a header is UTF-8 more often than what the standard says; Node reads it byte by byte. */
function readable(value: string | undefined): string | undefined {
  if (value === undefined || !/[\x80-\xFF]/.test(value)) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(value, "latin1"));
  } catch {
    return value;
  }
}

/** Headers whose values may name a reader of their own: they stay apart, one to a line. */
const APART = "x-robots-tag";

/** Each name once: a site that sends one twice has both counted. */
function headersOf(message: IncomingMessage): Map<string, string> {
  const found = new Map<string, string>();
  for (let at = 0; at + 1 < message.rawHeaders.length; at += 2) {
    const name = (message.rawHeaders[at] as string).toLowerCase();
    const value = message.rawHeaders[at + 1] as string;
    const known = found.get(name);
    // The first of these counts; two of them have no meaning together.
    if (known !== undefined && ["location", "content-type", "content-encoding"].includes(name))
      continue;
    found.set(
      name,
      known === undefined ? value : `${known}${name === APART ? "\n" : ", "}${value}`,
    );
  }
  return found;
}

function contentType(
  value: string | undefined,
): [type: string | undefined, charset: string | undefined] {
  const type = value?.split(";", 1)[0]?.trim().toLowerCase();
  const charset = /;\s*charset\s*=\s*"?([\w:.-]{1,40})/i.exec(value ?? "")?.[1];
  return [type || undefined, charset];
}

/** The answer unpacked, and broken off as soon as more than `most` has come: a packed one can go on for ever and hold nothing. */
function unpacked(message: IncomingMessage, encoding: string | undefined, most: number): Readable {
  let packed = 0;
  let failure: NotFetched["reason"] = "connection";
  message.on("data", (chunk: Buffer) => {
    packed += chunk.length;
    if (packed <= most) return;
    failure = "too-large";
    message.destroy(new NotFetched(failure));
  });
  const name = encoding?.trim().toLowerCase() ?? "";
  if (name === "" || name === "identity") return message;
  if (name !== "gzip" && name !== "x-gzip" && name !== "br") throw new NotFetched("encoding");
  const unpack = name === "br" ? createBrotliDecompress() : createGunzip();
  message.once("error", (error) => unpack.destroy(error));
  // A connection that breaks off ends the message without an error of its own.
  message.once("aborted", () => unpack.destroy(new NotFetched(failure)));
  return message.pipe(unpack);
}

async function whole(
  message: IncomingMessage,
  encoding: string | undefined,
  most: number,
  signal: AbortSignal,
): Promise<Buffer> {
  const said = Number(message.headers["content-length"]);
  if (said > most) throw new NotFetched("too-large");
  const from = unpacked(message, encoding, most);
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of from as AsyncIterable<Buffer>) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > most) throw new NotFetched("too-large");
      parts.push(chunk);
    }
  } catch (error) {
    if (error instanceof NotFetched) throw error;
    throw new NotFetched(from === message || signal.aborted ? "connection" : "encoding");
  } finally {
    from.destroy();
  }
  if (!message.complete) throw new NotFetched("connection");
  return Buffer.concat(parts);
}

/** The start of an answer nobody reads as a page: whatever is wrong with it, its status has said enough. */
async function startOf(
  message: IncomingMessage,
  encoding: string | undefined,
  signal: AbortSignal,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of unpacked(message, encoding, ERROR_BYTES) as AsyncIterable<Buffer>) {
      parts.push(chunk);
      size += chunk.length;
      if (size >= ERROR_BYTES || signal.aborted) break;
    }
  } catch {
    // What came until then.
  }
  return Buffer.concat(parts).subarray(0, ERROR_BYTES);
}
