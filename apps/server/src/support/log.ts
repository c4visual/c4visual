import { ROUTES as API } from "@c4visual/api-contract";
import { Shown } from "./shown.ts";

// The warnings and errors for the support file (ADR-0056): the same ones once, with how often and when. The server collects its own in memory, the command reads those of
// a container log. Both read lines of pino, as they are written.

/** Different warnings and errors at most; a route, a code and a place make another one of the same message. */
export const SUPPORT_ENTRIES_MAX = 100;
/** Of a longer line only the level and the time are looked at. */
const LINE_MAX = 1024 * 1024;
const DAY_MS = 24 * 60 * 60_000;
const TIMES_MAX = 1_000_000_000;
/** A line of another program may say any time. */
const isTime = (at: unknown): at is number => typeof at === "number" && at > 0 && at < 8.64e15;

export const SUPPORT_LEVELS = ["warning", "error", "fatal"] as const;
type Level = (typeof SUPPORT_LEVELS)[number];

/** Who calls these stands in no log line, and when is not told either (ADR-0052). */
const ONLY_THE_DAY: ReadonlySet<string> = new Set([
  `${API.createReaderReport.method} ${API.createReaderReport.path}`,
]);

export interface SupportEntry {
  readonly level: Level;
  readonly message: Shown;
  readonly details: readonly Shown[];
  readonly precision: "minute" | "day";
  readonly first: number;
  readonly last: number;
  readonly times: number;
}

type Read = Omit<SupportEntry, "first" | "last" | "times"> & { readonly at: number };

const levelOf = (level: number): Level =>
  level >= 60 ? "fatal" : level >= 50 ? "error" : "warning";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** What a line says, `null` when it is no warning or error, `undefined` when it is no line of the log at all. */
function read(line: string): Read | null | undefined {
  if (line.length > LINE_MAX) {
    // Only how it begins, as pino writes it.
    const [, digits, time] = /^\{"level":(\d\d),"time":(\d{1,16}),/.exec(line.slice(0, 100)) ?? [];
    if (digits === undefined) return undefined;
    if (Number(digits) < 40) return null;
    return {
      ...{ level: levelOf(Number(digits)), message: Shown.message(undefined), details: [] },
      ...{ precision: "minute", at: isTime(Number(time)) ? Number(time) : Number.NaN },
    };
  }
  // Whatever a terminal, `docker compose` or PowerShell puts before it.
  const begin = line.indexOf("{");
  if (begin === -1) return undefined;
  let said: unknown;
  try {
    said = JSON.parse(line.slice(begin));
  } catch {
    return undefined;
  }
  if (!isObject(said) || typeof said.level !== "number") return undefined;
  if (said.level < 40) return null;
  const err = isObject(said.err) ? said.err : undefined;
  const exit = err?.exitCode ?? said.exitCode;
  const route = Shown.route(said.route);
  const precision = route !== undefined && ONLY_THE_DAY.has(String(route)) ? "day" : "minute";
  const at = isTime(said.time) ? said.time : Number.NaN;
  return {
    level: levelOf(said.level),
    // The server adds what is wrong with its database, and that names the host.
    message: Shown.message(
      typeof said.msg === "string" && said.msg.startsWith("startup failed: ")
        ? "startup failed"
        : said.msg,
    ),
    details: [
      ...(err === undefined ? [] : [Shown.errorClass(err.type)]),
      Shown.code(err?.code ?? said.code),
      typeof exit === "number" ? Shown.exit(exit) : undefined,
      Shown.place(err?.stack),
      route,
    ].filter((one) => one !== undefined),
    precision,
    // Rounded here already, or its place between the others would tell the time.
    at: precision === "day" ? Math.floor(at / DAY_MS) * DAY_MS : at,
  };
}

export class SupportLog {
  readonly #entries = new Map<string, { -readonly [K in keyof SupportEntry]: SupportEntry[K] }>();
  #lines = 0;
  #leftOut = 0;
  #others = 0;

  /** Every line the server writes. It never throws and says nothing itself: it is called while a line is being written. */
  heard(line: string): void {
    // `{"level":40`: what goes well costs one look at a character.
    if (line.charCodeAt(9) < 52 && line.startsWith('{"level":')) return;
    try {
      this.add(line);
    } catch {
      // A line that cannot be read must not cost the one that is written.
    }
  }

  add(line: string): void {
    const said = read(line);
    if (said === null) return;
    if (said === undefined) {
      if (line.trim() !== "") this.#others = Math.min(this.#others + 1, TIMES_MAX);
      return;
    }
    this.#lines = Math.min(this.#lines + 1, TIMES_MAX);
    const { at, ...about } = said;
    const key = [about.level, about.message, ...about.details].join("|");
    const known = this.#entries.get(key);
    if (known !== undefined) {
      known.times = Math.min(known.times + 1, TIMES_MAX);
      if (!(known.first <= at)) known.first = Number.isNaN(at) ? known.first : at;
      if (!(known.last >= at)) known.last = Number.isNaN(at) ? known.last : at;
      return;
    }
    if (this.#entries.size >= SUPPORT_ENTRIES_MAX && !this.#makeRoom(about.level)) {
      this.#leaveOut(1);
      return;
    }
    this.#entries.set(key, { ...about, first: at, last: at, times: 1 });
  }

  /** Leaves out the warning that was heard longest ago, else the error; a new warning never costs an error its place. */
  #makeRoom(level: Level): boolean {
    let oldest: { key: string; isWarning: boolean; last: number; times: number } | undefined;
    for (const [key, entry] of this.#entries) {
      const isWarning = entry.level === "warning";
      if (
        oldest === undefined ||
        (isWarning && !oldest.isWarning) ||
        (isWarning === oldest.isWarning && (entry.last || 0) < oldest.last)
      )
        oldest = { key, isWarning, last: entry.last || 0, times: entry.times };
    }
    if (oldest === undefined || (level === "warning" && !oldest.isWarning)) return false;
    this.#leaveOut(oldest.times);
    return this.#entries.delete(oldest.key);
  }

  #leaveOut(lines: number): void {
    this.#leftOut = Math.min(this.#leftOut + lines, TIMES_MAX);
  }

  /** The newest first. */
  get found(): {
    readonly entries: readonly SupportEntry[];
    readonly lines: number;
    /** Of `lines`, those for which there was no room. */
    readonly leftOut: number;
    /** Lines that are none of the log, such as what a program prints that does not start. */
    readonly others: number;
  } {
    return {
      entries: [...this.#entries.values()]
        .map((entry) => ({ ...entry }))
        .sort((a, b) => (b.last || 0) - (a.last || 0)),
      ...{ lines: this.#lines, leftOut: this.#leftOut, others: this.#others },
    };
  }
}

/** The lines of a log, each no longer than what is looked at of it: a log without an end of a line must not fill the memory. */
export async function* linesOf(input: AsyncIterable<string>): AsyncGenerator<string> {
  let line = "";
  for await (const chunk of input) {
    const parts = chunk.split("\n");
    for (const [index, part] of parts.entries()) {
      if (index > 0) {
        yield line;
        line = "";
      }
      if (line.length <= LINE_MAX) line += part.slice(0, LINE_MAX + 1);
    }
  }
  if (line !== "") yield line;
}
