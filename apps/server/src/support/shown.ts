import { ROUTES as API, KNOWLEDGE_JOB_REASONS } from "@c4visual/api-contract";
import { ROUTES } from "../routes/descriptors.ts";
import { SUPPORT_CLASSES, SUPPORT_CODES } from "./codes.ts";
import { SUPPORT_MESSAGES } from "./messages.ts";

// What may stand in the support file (ADR-0056). The file is made of `Shown` alone, and only this module makes one: from a word that is written here, from a number, or
// from a text that is compared with a closed list. A text from elsewhere does not compile, and one that gets here at run time comes out as a word that says so.

/** Every word of the file that is ours, its headings and labels too. */
export const SUPPORT_WORDS = [
  // Answers.
  ...[
    "yes",
    "no",
    "on",
    "off",
    "all",
    "none",
    "unknown",
    "since",
    "version",
    "commit",
    "last",
    "at",
  ],
  ...[
    "not known here",
    "no answer in time",
    "failed",
    "refused",
    "still to do",
    "of a newer version",
  ],
  ...["in use", "limit", "of", "after", "running", "waiting", "busy", "ago", "place", "exit", "x"],
  ...[
    "linux",
    "win32",
    "darwin",
    "x64",
    "arm64",
    "another system",
    "another processor",
    "Node",
    "PostgreSQL",
    "git",
  ],
  // Headings.
  ...["SERVER", "DATABASE", "REPOSITORY", "SET UP", "AREAS", "PARTS", "WARNINGS AND ERRORS"],
  // Labels.
  ...[
    "started",
    "runs on",
    "memory",
    "compile workers",
    "crashed",
    "answers",
    "migrations",
    "can be read",
    "can be written",
  ],
  ...[
    "free disk space",
    "https address",
    "company login",
    "local admin",
    "local accounts",
    "email",
    "mirror",
    "AI key",
  ],
  ...[
    "knowledge container",
    "git over http",
    "sign-in for AI clients",
    "public demo",
    "variables set",
  ],
  ...[
    "unknown C4V_ names",
    "refused variables",
    "settings",
    "search by meaning",
    "reading jobs",
    "last self-test",
  ],
  ...[
    "AI assistant",
    "last success",
    "last failure",
    "kinds",
    "lines",
    "lines left out",
    "the log has",
    "warnings",
    "errors",
    "other lines",
    "newest first",
  ],
  // States of the parts.
  ...[
    "connected",
    "no contact right now",
    "waiting for the container",
    "not in touch yet",
    "not reachable",
  ],
  ...[
    "different versions",
    "not set up",
    "no container",
    "too little memory",
    "paused for a file",
    "model does not work",
  ],
  ...["ok", "idle", "failing", "available", "no key", "done", "nothing yet", "nothing to push yet"],
  ...[
    "key refused",
    "model unavailable",
    "request rejected",
    "rate limited",
    "provider unavailable",
    "timeout",
    "network",
  ],
  // Levels and what is not listed.
  ...[
    "warning",
    "error",
    "fatal",
    "(a message that is not listed)",
    "(a code that is not listed)",
    "(a route that is not listed)",
  ],
  ...["value streams", "KPIs", "capabilities", "comments on processes", "knowledge"],
  ...KNOWLEDGE_JOB_REASONS,
] as const;

export type SupportWord = (typeof SUPPORT_WORDS)[number];

/** Gives the text of the list, never the one that was asked about: no line of a log is kept alive by it. */
type Closed = ReadonlyMap<string, string>;
const closed = (texts: Iterable<string>): Closed => new Map([...texts].map((text) => [text, text]));

const WORDS = closed(SUPPORT_WORDS);
const MESSAGES = closed(SUPPORT_MESSAGES);
const CODES = closed(SUPPORT_CODES);
const CLASSES = closed(SUPPORT_CLASSES);
const ROUTE_NAMES = closed([
  ...Object.values(API).map(({ method, path }) => `${method} ${path}`),
  ...Object.values(ROUTES).map(({ method, url }) => `${method} ${url}`),
]);
/** The bundles of the image: whoever helps finds the line in the one of the same version. */
const BUNDLES = closed([
  ...["server", "compile-worker", "import-worker", "page-worker", "vector-worker", "support"],
]);
/**
 * A line of a stack that names a place, never one of the message before it. Nothing in it may take the end of a line, neither `\r` nor U+2028, or many empty lines
 * are read again and again, while a line of the log is being written (#1038).
 */
const PLACE = /^[ \t]+at .*[/\\]([a-z-]{1,20})\.mjs:(\d{1,7}):\d{1,7}\)?$/gm;
/** A version of C4visual: numbers, and for a build from a checkout its commit. */
const BUILD =
  /^\d{1,4}(?:\.\d{1,4}){2}(?:-(?:alpha|beta|rc)\.\d{1,4})?(?:[-.]dev)?(?:\+(?:unknown|[0-9a-f]{12}))?$/;
const COUNT_MAX = 999_999_999;
const TIME = { min: Date.UTC(2020, 0), max: Date.UTC(2200, 0) } as const;

export class Shown {
  readonly #text: string;

  private constructor(text: string) {
    this.#text = text;
  }

  toString(): string {
    return this.#text;
  }

  static word(word: SupportWord): Shown {
    return new Shown(WORDS.get(word) ?? "unknown");
  }

  static yes(is: boolean): Shown {
    return Shown.word(is === true ? "yes" : "no");
  }

  static count(count: number): Shown {
    if (typeof count !== "number" || !Number.isFinite(count)) return Shown.word("unknown");
    const whole = Math.trunc(Math.abs(count));
    return new Shown(whole > COUNT_MAX ? `more than ${COUNT_MAX}` : String(whole));
  }

  static bytes(bytes: number, unit: "MB" | "GB"): Shown {
    const by = unit === "MB" ? 2 ** 20 : 2 ** 30;
    return new Shown(`${Shown.count(Math.floor(bytes / by))} ${unit}`);
  }

  static milliseconds(ms: number): Shown {
    return new Shown(`${Shown.count(Math.round(ms))} ms`);
  }

  /** UTC, to the minute or the day. */
  static time(at: Date | number, to: "minute" | "day" = "minute"): Shown {
    const ms = Number(at);
    if (!(ms >= TIME.min && ms < TIME.max)) return Shown.word("unknown");
    const text = new Date(ms).toISOString();
    return new Shown(
      to === "day" ? text.slice(0, 10) : `${text.slice(0, 10)} ${text.slice(11, 16)}`,
    );
  }

  /** `17.5`, of a program that says its version itself. */
  static numbers(numbers: readonly number[]): Shown {
    const isFine =
      numbers.length > 0 && numbers.every((n) => Number.isInteger(n) && n >= 0 && n < 10_000);
    return isFine ? new Shown(numbers.slice(0, 4).join(".")) : Shown.word("unknown");
  }

  static build(version: unknown): Shown {
    return typeof version === "string" && BUILD.test(version)
      ? new Shown(version)
      : Shown.word("unknown");
  }

  static commitId(commit: unknown): Shown {
    return typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit)
      ? new Shown(commit.slice(0, 12))
      : Shown.word("unknown");
  }

  static message(text: unknown): Shown {
    return Shown.#of(MESSAGES, text) ?? Shown.word("(a message that is not listed)");
  }

  /** `undefined`: there is none. */
  static code(code: unknown): Shown | undefined {
    if (code === undefined || code === null) return undefined;
    return Shown.#of(CODES, code) ?? Shown.word("(a code that is not listed)");
  }

  static errorClass(name: unknown): Shown {
    return Shown.#of(CLASSES, name) ?? new Shown("Error");
  }

  static route(route: unknown): Shown | undefined {
    if (route === undefined || route === null) return undefined;
    return Shown.#of(ROUTE_NAMES, route) ?? Shown.word("(a route that is not listed)");
  }

  /** Of a program that ended. */
  static exit(code: number): Shown {
    const isFine = Number.isInteger(code) && code >= 0 && code < 256;
    return new Shown(`exit ${isFine ? code : "unknown"}`);
  }

  /** The first place in one of our own bundles that a stack names. */
  static place(stack: unknown): Shown | undefined {
    if (typeof stack !== "string") return undefined;
    for (const [, file = "", line] of stack.matchAll(PLACE)) {
      const bundle = BUNDLES.get(file);
      if (bundle !== undefined) return new Shown(`${bundle}.mjs:${Number(line)}`);
    }
    return undefined;
  }

  /** The name of a variable, only when it stands in `known`. */
  static variable(name: string, known: readonly string[]): Shown | undefined {
    return Shown.#of(closed(known), name);
  }

  static #of(list: Closed, text: unknown): Shown | undefined {
    const found = typeof text === "string" ? list.get(text) : undefined;
    return found === undefined ? undefined : new Shown(found);
  }
}
