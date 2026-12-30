import { constants, inflateRawSync, inflateSync } from "node:zlib";
import { valuesOf } from "./entries";

// The objects of a PDF file as they stand in it, for what pdf.js does not say: which of them are not there, and which data break off.

/** What is unpacked and looked at of one file, in bytes: the file is hostile, and each number of an object may be named again and again. */
const LOOKED_MAX = 100_000_000;
/** What looking into a stream costs at least, whatever comes out of it. */
const LOOK = 20_000;
/** The text of one object that is looked at, and of the entries before a stream. */
const OBJECT_MAX = 4_000_000;
const ENTRIES_MAX = 2000;
/** What is unpacked to see whether contents come to their end, of all and of one. */
const UNPACKED_MAX = 300_000_000;
const STREAM_MAX = 20_000_000;
const OBJECTS_MAX = 1_000_000;
/** Objects with the same number that are looked at, from the last one back. */
const TRIES = 20;

export const isDictionary = (text: string | undefined): text is string =>
  text?.startsWith("<<") === true;

/** Without the comments and spaces before it. */
const stripped = (text: string): string => {
  let at = 0;
  for (;;) {
    while (at < text.length && /[\s\0]/.test(text[at] as string)) at++;
    if (text[at] !== "%") return at === 0 ? text : text.slice(at);
    while (at < text.length && !/[\r\n]/.test(text[at] as string)) at++;
  }
};

/** Where an object stands: at a place of the file, or in a stream that was unpacked. `before`: an earlier one with the same number. */
interface Place {
  readonly at: number;
  readonly to?: number;
  readonly from?: string;
  readonly before: Place | undefined;
}

/** A content becomes ten times as long, not a thousand times. One that does may cost more than it is worth. */
const unpackedAtMost = (data: Buffer): number =>
  Math.min(STREAM_MAX, Math.max(100_000, 50 * data.length));

/** Packed data, also with a wrong sum at the end or none. */
function unpacked(data: Buffer, maxOutputLength: number): Buffer | undefined {
  try {
    return inflateSync(data, { maxOutputLength });
  } catch {
    try {
      return inflateRawSync(data.subarray(2), { maxOutputLength });
    } catch {
      return undefined;
    }
  }
}

/** Whether the file says how it is encrypted. The word alone may stand in any text. */
function isEncrypted(file: Buffer): boolean {
  let at = file.indexOf("/Encrypt");
  for (let tries = 0; at !== -1; at = file.indexOf("/Encrypt", at + 8))
    if (++tries > 1000 || /^\/Encrypt\s*(?:<<|\d)/.test(file.toString("latin1", at, at + 40)))
      return true;
  return false;
}

/** The objects of a file by their number. */
export class Objects {
  readonly #file: Buffer;
  readonly #places = new Map<number, Place>();
  /** Of those that stand for themselves. */
  readonly #plain = new Map<number, Place>();
  #isUnread = false;
  #left = LOOKED_MAX;
  /** What may still be unpacked to see whether it comes to its end. Of an encrypted file nobody can say it here. */
  #unpacked: number;
  #count = 0;

  constructor(file: Buffer) {
    this.#file = file;
    this.#unpacked = isEncrypted(file) ? 0 : UNPACKED_MAX;
    // Whether they stand for themselves or in a stream of several, in the order of the file. Each search goes on where the last one ended.
    let packed = file.indexOf("/ObjStm");
    let at = this.#next(0);
    while (at !== undefined && !this.isSpent) {
      const next = this.#next(at.behind);
      this.#add(at.number, { at: at.behind });
      while (packed !== -1 && packed < at.behind) packed = file.indexOf("/ObjStm", at.behind);
      if (packed !== -1 && (next === undefined || packed < next.behind)) this.#unpack(at.behind);
      at = next;
    }
  }

  #add(number: number, place: Omit<Place, "before">): void {
    this.#places.set(number, { ...place, before: this.#places.get(number) });
    if (place.from === undefined)
      this.#plain.set(number, { ...place, before: this.#plain.get(number) });
    if (++this.#count > OBJECTS_MAX) this.#left = 0;
  }

  /** The next "12 0 obj", with whatever spaces between. */
  #next(from: number): { readonly number: number; readonly behind: number } | undefined {
    for (
      let at = this.#file.indexOf("obj", from);
      at !== -1;
      at = this.#file.indexOf("obj", at + 3)
    ) {
      // Mostly the end of one, "endobj".
      if ((this.#file[at - 1] ?? 0) > 32) continue;
      const before = this.#file.toString("latin1", Math.max(0, at - 40), at);
      const found = /(\d{1,9})[\s\0]{1,12}\d{1,5}[\s\0]{1,12}$/.exec(before);
      if (found !== null) return { number: Number(found[1]), behind: at + 3 };
    }
    return undefined;
  }

  /** The last one with a number that is a dictionary, or the last one: a text of the file may look like the beginning of one. `undefined`: it is not there. */
  of(number: number): string | undefined {
    const last = this.#places.get(number);
    let first: string | undefined;
    for (let place = last, tries = 0; place && tries < TRIES && !this.isSpent; tries++) {
      const text = this.#textAt(place);
      if (isDictionary(text)) return text;
      first ??= text;
      place = place.before;
    }
    return first;
  }

  #textAt({ at, to, from }: Place): string {
    if (from !== undefined) {
      const text = from.slice(at, Math.min(to ?? Infinity, at + OBJECT_MAX));
      this.#left -= text.length + 100;
      return stripped(text);
    }
    const about = this.#file.subarray(at, at + OBJECT_MAX);
    const end = about.indexOf("endobj");
    this.#left -= (end === -1 ? about.length : end) + 100;
    return stripped(about.toString("latin1", 0, end === -1 ? undefined : end));
  }

  /** Whether an object stands for itself in the file, as every stream does. */
  isPlain(number: number): boolean {
    return this.#plain.has(number);
  }

  /** Whether that is one with nothing in it. */
  isNull(number: number): boolean {
    const at = this.#plain.get(number)?.at ?? 0;
    return /^\s*null\b/.test(this.#file.toString("latin1", at, at + 40));
  }

  /** Each dictionary with this number that is no stream, the last one first: a file keeps the older ones, and one attached to it has numbers of its own. */
  *versionsOf(number: number): Generator<string> {
    let tries = 0;
    for (let place = this.#places.get(number); place && tries < TRIES; place = place.before) {
      tries++;
      if (this.isSpent) return;
      const text = this.#textAt(place);
      // Each of them is taken apart.
      this.#left -= 4 * text.length;
      if (isDictionary(text)) yield text;
    }
  }

  /** What a stream says of itself; `undefined`: it is none. */
  entriesOf(number: number): string | undefined {
    const place = this.#plain.get(number);
    return place === undefined ? undefined : this.#entriesAt(place.at)?.text;
  }

  #entriesAt(at: number): { readonly text: string; readonly behind: number } | undefined {
    const about = this.#file.subarray(at, at + OBJECT_MAX);
    const end = about.indexOf("stream");
    this.#left -= (end === -1 ? about.length : end) + 100;
    const text = about.toString("latin1", 0, Math.max(0, end));
    return end === -1 || text.includes("endobj") ? undefined : { text, behind: at + end };
  }

  /**
   * Whether the data of a stream come to their end. `false` only where it is certain: they are packed in the one way nearly all are, and every one with this number breaks
   * off or cannot be unpacked.
   */
  isWhole(number: number): boolean {
    let tries = 0;
    let place = this.#plain.get(number);
    if (place === undefined) return true;
    for (; place !== undefined && tries < TRIES; tries++) {
      const stream = this.#streamAt(place.at);
      if (stream === undefined || !stream.isPacked || this.#isWhole(stream.data)) return true;
      place = place.before;
    }
    return false;
  }

  /** The data of a stream as text; `undefined`: nobody can say it here. */
  dataOf(number: number): string | undefined {
    const place = this.#plain.get(number);
    const stream = place === undefined ? undefined : this.#streamAt(place.at);
    if (stream === undefined) return undefined;
    const { data, isPacked } = stream;
    const text = isPacked ? unpacked(data, unpackedAtMost(data)) : data;
    this.#unpacked -= text?.length ?? unpackedAtMost(data);
    return text?.toString("latin1");
  }

  /** The data of a stream that is not packed, or in the one way nearly all are. */
  #streamAt(at: number): { readonly data: Buffer; readonly isPacked: boolean } | undefined {
    const entries = this.#unpacked <= 0 ? undefined : this.#entriesAt(at);
    if (entries === undefined) return undefined;
    const line = /^stream[ \t]{0,99}(?:\r\n?|\n)/.exec(
      this.#file.toString("latin1", entries.behind, entries.behind + 200),
    )?.[0];
    const values = valuesOf(entries.text);
    const filter = values.get("Filter");
    const isPacked = /^(?:\[ )?\/(?:FlateDecode|Fl)(?: \])?$/.test(filter ?? "");
    if (line === undefined || (filter !== undefined && !isPacked)) return undefined;
    const start = entries.behind + line.length;
    // The length counts when it leads to the end, as for pdf.js: the word may stand in the data as well.
    const said = start + Number(/^\d{1,10}$/.exec(values.get("Length") ?? "")?.[0] ?? Number.NaN);
    const isRight = /^\s{0,9}endstream/.test(this.#file.toString("latin1", said, said + 20));
    const end = isRight ? said : this.#file.indexOf("endstream", start);
    const data = this.#file.subarray(start, end === -1 ? undefined : end);
    this.#unpacked -= data.length;
    return { data, isPacked };
  }

  #isWhole(data: Buffer): boolean {
    const [method = 0, flags = 0] = data;
    // With another beginning pdf.js reads nothing of it. White space alone is an empty content.
    if ((method & 15) !== 8 || ((method << 8) + flags) % 31 !== 0)
      return data.length < 4 || !/[^\s\0]/.test(data.toString("latin1", 0, 1000));
    const maxOutputLength = unpackedAtMost(data);
    const codeOf = (error: unknown) => (error as { readonly code?: string }).code;
    this.#unpacked -= maxOutputLength;
    try {
      this.#unpacked += maxOutputLength - inflateSync(data, { maxOutputLength }).length;
      return true;
    } catch (error) {
      if (!["Z_BUF_ERROR", "Z_DATA_ERROR"].includes(codeOf(error) ?? "")) return true;
    }
    // Some programs leave the sum at the end out or get it wrong, and the text is whole.
    this.#unpacked -= maxOutputLength;
    const bare = data.subarray(2);
    let text: Buffer;
    try {
      const { buffer, engine } = inflateRawSync(bare, {
        ...{ maxOutputLength, info: true },
      }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
      if (!/[^\s\0]/.test(bare.toString("latin1", engine.bytesWritten + 8))) return true;
      // With so much behind it, damaged data only look as if they had an end.
      text = buffer;
    } catch (error) {
      if (codeOf(error) !== "Z_BUF_ERROR") return false;
      try {
        text = inflateRawSync(bare, { maxOutputLength, finishFlush: constants.Z_SYNC_FLUSH });
      } catch {
        return false;
      }
    }
    // Others write everything and do not say that it was all. Then the last thing it says is that something is done.
    return /(?:^|[\s\]>)])(?:ET|Q|EMC|Do|n|[SsF]|[Bbf]\*?)[\s\0]*$/.test(
      text.toString("latin1", Math.max(0, text.length - 100)),
    );
  }

  /** Whether some objects are packed in a way that is not read here: then one that is not found may be one of them. */
  get isUnread(): boolean {
    return this.#isUnread;
  }

  /** Whether so much was looked at that nothing more is said. */
  get isSpent(): boolean {
    return this.#left <= 0;
  }

  /** Takes the objects out of a stream. */
  #unpack(from: number): void {
    this.#left -= LOOK;
    const about = this.#file.toString("latin1", from, from + ENTRIES_MAX);
    const begin = about.indexOf("stream");
    const numberOf = (key: string) =>
      Number(new RegExp(`/${key}\\s{0,99}(\\d{1,9})`).exec(about.slice(0, begin))?.[1]);
    const [count, first] = [numberOf("N"), numberOf("First")];
    const isRead =
      begin !== -1 &&
      count > 0 &&
      first > 0 &&
      // Each row of it would have to be worked out from the one before.
      !/\/Predictor\s{0,99}\d\d/.test(about.slice(0, begin)) &&
      !this.isSpent;
    this.#isUnread ||= !isRead;
    if (!isRead) return;
    const start = from + begin + (about[begin + 6] === "\r" ? 8 : 7);
    let data = this.#file.subarray(start, start + this.#left);
    if (about.slice(0, begin).includes("/Filter")) {
      // It ends by itself, whatever stands behind it.
      const found = unpacked(data, this.#left);
      if (found === undefined) {
        this.#isUnread = true;
        this.#left -= OBJECT_MAX;
        return;
      }
      data = found;
    }
    this.#left -= data.length;
    const text = data.toString("latin1");
    // Two numbers for each: its own, and where it begins behind `first`.
    const numbers = /\d{1,9}/g;
    const next = () => {
      const found = numbers.exec(text);
      return found === null || found.index >= first ? undefined : Number(found[0]);
    };
    let [number, at] = [next(), next()];
    for (let one = 0; one < count && number !== undefined && at !== undefined; one++) {
      const [following, to] = [next(), next()];
      this.#add(number, {
        ...{ from: text, at: first + at },
        ...(to === undefined ? {} : { to: first + to }),
      });
      if (this.isSpent) return;
      [number, at] = [following, to];
    }
  }
}
