import type { Locale } from "@c4visual/i18n";
import type { CommandOptions } from "./args";
import type { ExitCode } from "./errors";
import type { CliIo } from "./io";

/** What every command gets from `run`. */
export interface CommandContext {
  readonly io: CliIo;
  /** The language when neither `--lang` nor the workspace (`defaultLocale`) sets one. */
  readonly fallbackLocale: Locale;
  /**
   * The language of error messages. Starts as `--lang` or the fallback; a command sets it to its
   * output language once it knows it (after reading `c4visual.json`).
   */
  locale: Locale;
  /** An absolute path as printed (relative to the cwd, `/` separators). */
  show(absolute: string): string;
}

/** A command: the folder argument (absent = cwd) and the parsed options. */
export type Command = (
  dir: string | undefined,
  options: CommandOptions,
  context: CommandContext,
) => Promise<ExitCode>;
