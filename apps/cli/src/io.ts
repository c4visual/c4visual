import type { Readable, Writable } from "node:stream";

/** What the CLI takes from its process. `run` gets it passed in, so tests use their own streams. */
export interface CliIo {
  /** Directory that relative paths on the command line resolve against. */
  readonly cwd: string;
  /** Environment variables (`LC_ALL`, `LC_MESSAGES`, `LANG` choose the default language). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The system locale (BCP 47, e.g. `de-DE`), used when the environment sets no language. */
  readonly systemLocale?: string;
  /** Read by `mcp` only (JSON-RPC messages). */
  readonly stdin: Readable;
  /** Command output: the human-readable report, or exactly one JSON document with `--json`. */
  readonly stdout: Writable;
  /** Logs and error messages. Never mixed into stdout. */
  readonly stderr: Writable;
  /**
   * The clock: `validate` reads the current date from it when `--today` is not given (the
   * reference date of the date-relative findings). Absent: the system clock. The compile
   * itself never reads it.
   */
  readonly now?: () => Date;
}

/** The local calendar date of `date` as `YYYY-MM-DD`. */
export function localIsoDate(date: Date): string {
  const pad = (value: number, length: number) => String(value).padStart(length, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** The streams and settings of the current Node process. */
export function processIo(): CliIo {
  return {
    cwd: process.cwd(),
    env: process.env,
    systemLocale: Intl.DateTimeFormat().resolvedOptions().locale,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    now: () => new Date(),
  };
}

/** Writes `text` and resolves once the stream has taken it (backpressure, large JSON). */
export function write(stream: Writable, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.write(text, (error) => (error ? reject(error) : resolve()));
  });
}

/** Writes `lines`, each followed by a line feed. */
export function writeLines(stream: Writable, lines: readonly string[]): Promise<void> {
  return lines.length === 0 ? Promise.resolve() : write(stream, `${lines.join("\n")}\n`);
}

/** Writes `value` as one pretty-printed JSON document followed by a line feed. */
export function writeJson(stream: Writable, value: unknown): Promise<void> {
  return write(stream, `${JSON.stringify(value, null, 2)}\n`);
}
