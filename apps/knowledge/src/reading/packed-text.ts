import type { Transform } from "node:stream";
import { Readable } from "node:stream";
import { createDeflateRaw, createGunzip, createInflateRaw } from "node:zlib";

/** The bytes are no text, or more of them than one file may have. */
export class NoText extends Error {
  readonly reason: "format" | "too-large";
  constructor(reason: NoText["reason"]) {
    super(reason);
    this.name = "NoText";
    this.reason = reason;
  }
}

type Encoding = "utf-8" | "windows-1252" | "utf-16le" | "utf-16be";

/**
 * A text of hundreds of megabytes that is read several times and never stands in memory as it is: a file that came packed (gzip) stays so, and
 * another one is packed while it arrives, to about a sixth.
 */
export class PackedText {
  readonly #pieces: readonly Buffer[];
  readonly #unpack: () => Transform;
  readonly #encoding: Encoding;

  private constructor(pieces: readonly Buffer[], unpack: () => Transform, encoding: Encoding) {
    this.#pieces = pieces;
    this.#unpack = unpack;
    this.#encoding = encoding;
  }

  static isPacked(start: Uint8Array): boolean {
    return start[0] === 0x1f && start[1] === 0x8b;
  }

  /**
   * Takes all of `chunks`. `most`: the bytes the text may have, unpacked: that is what counts, for a small file may hold a very large one.
   *
   * @throws NoText
   */
  static async take(
    chunks: AsyncIterable<Buffer>,
    isPacked: boolean,
    most: number,
  ): Promise<PackedText> {
    const pieces: Buffer[] = [];
    const found = new EncodingSeen(most);
    if (isPacked) {
      for await (const chunk of chunks) pieces.push(chunk);
      for await (const chunk of through(pieces, createGunzip())) found.add(chunk);
      return new PackedText(pieces, createGunzip, found.end());
    }
    async function* seen(): AsyncGenerator<Buffer> {
      for await (const chunk of chunks) {
        found.add(chunk);
        yield chunk;
      }
    }
    const packing = createDeflateRaw({ level: 1 });
    for await (const piece of through(seen(), packing)) pieces.push(piece);
    return new PackedText(pieces, createInflateRaw, found.end());
  }

  /** The text from its beginning, in pieces. */
  async *read(): AsyncGenerator<string> {
    // A file says at its very beginning what it is encoded in, and the decoder leaves that sign out.
    const decoder = new TextDecoder(this.#encoding);
    for await (const chunk of through(this.#pieces, this.#unpack()))
      yield decoder.decode(chunk, { stream: true });
    yield decoder.decode();
  }
}

/** `chunks` through a packer or unpacker; one that finds something else than it can read says that this is no such file. */
async function* through(
  chunks: Iterable<Buffer> | AsyncIterable<Buffer>,
  by: Transform,
): AsyncGenerator<Buffer> {
  const source = Readable.from(chunks);
  source.once("error", (error) => by.destroy(error));
  try {
    yield* source.pipe(by) as AsyncIterable<Buffer>;
  } catch (error) {
    // zlib's own errors: Z_DATA_ERROR, Z_BUF_ERROR for one that is cut off.
    if ((error as { readonly code?: string }).code?.startsWith("Z_")) throw new NoText("format");
    throw error;
  } finally {
    source.destroy();
  }
}

/**
 * What a text is encoded in, as `decodeCsv` of the import tells it: by the sign at its beginning, else UTF-8 when all of it is, else Windows-1252,
 * which German Excel writes. A zero byte outside UTF-16 means no text.
 */
class EncodingSeen {
  readonly #most: number;
  #bytes = 0;
  /** The first three bytes, which may come one by one. */
  #start = Buffer.alloc(0);
  #hasZero = false;
  /** Undefined from the first byte on that is no UTF-8. */
  #utf8: InstanceType<typeof TextDecoder> | undefined = new TextDecoder("utf-8", { fatal: true });

  constructor(most: number) {
    this.#most = most;
  }

  add(chunk: Buffer): void {
    this.#bytes += chunk.length;
    if (this.#bytes > this.#most) throw new NoText("too-large");
    if (this.#start.length < 3)
      this.#start = Buffer.concat([this.#start, chunk.subarray(0, 3 - this.#start.length)]);
    this.#hasZero ||= chunk.includes(0);
    this.#decode(() => this.#utf8?.decode(chunk, { stream: true }));
  }

  end(): Encoding {
    const [b0, b1, b2] = this.#start;
    if (b0 === 0xff && b1 === 0xfe) return "utf-16le";
    if (b0 === 0xfe && b1 === 0xff) return "utf-16be";
    if (this.#hasZero) throw new NoText("format");
    this.#decode(() => this.#utf8?.decode());
    if (this.#utf8 !== undefined) return "utf-8";
    if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) throw new NoText("format");
    return "windows-1252";
  }

  #decode(decode: () => void): void {
    try {
      decode();
    } catch {
      this.#utf8 = undefined;
    }
  }
}
