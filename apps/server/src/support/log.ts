import { ROUTES as API } from "@c4visual/api-contract";
import { Shown } from "./shown.ts";

// The warnings and errors for the support file (ADR-0056): the same ones once, with how often and when. The server collects its own in memory, the command reads those of
// a container log. Both read lines of pino, as they are written.

/** Different warnings and errors at most; a route, a code and a place make another one of the same message. */
export const SUPPORT_ENTRIES_MAX = 100;
/** A longer line is not looked into. */
const LINE_MAX = 64 * 1024;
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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** What a line says, `null` when it is no warning or error, `undefined` when it is no line of the log at all. */
function read(line: string): Read | null | undefined {
  if (line.length > LINE_MAX)
    return {
      level: "error",
      message: Shown.message(undefined),
      details: [],
      precision: "minute",
      at: Number.NaN,
    };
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
  return {
    level: said.level >= 60 ? "fatal" : said.level >= 50 ? "error" : "warning",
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
    precision: route !== undefined && ONLY_THE_DAY.has(String(route)) ? "day" : "minute",
    at: isTime(said.time) ? said.time : Number.NaN,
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
    if (this.#entries.size >= SUPPORT_ENTRIES_MAX && !this.#makeRoom(about.level)) return;
    this.#entries.set(key, { ...about, first: at, last: at, times: 1 });
  }

  /** Leaves out the warning that was heard longest ago, else the error; a new warning never costs an error its place. */
  #makeRoom(level: Level): boolean {
    this.#leftOut = Math.min(this.#leftOut + 1, TIMES_MAX);
    let oldest: { key: string; isWarning: boolean; last: number } | undefined;
    for (const [key, entry] of this.#entries) {
      const isWarning = entry.level === "warning";
      if (
        oldest === undefined ||
        (isWarning && !oldest.isWarning) ||
        (isWarning === oldest.isWarning && (entry.last || 0) < oldest.last)
      )
        oldest = { key, isWarning, last: entry.last || 0 };
    }
    if (oldest === undefined || (level === "warning" && !oldest.isWarning)) return false;
    return this.#entries.delete(oldest.key);
  }

  /** The newest first. */
  get found(): {
    readonly entries: readonly SupportEntry[];
    readonly lines: number;
    /** Different ones for which there was no room. */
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
