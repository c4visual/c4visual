import type { CliMessageKey, MessageParams } from "./messages";

/** Exit codes of every command (apps/cli/CLAUDE.md). */
export const EXIT_CODES = {
  /** No errors (and at most `--max-warnings` warnings). */
  ok: 0,
  /** The workspace has errors, or more warnings than `--max-warnings`. */
  errors: 1,
  /** Usage error (unknown command or option, bad value) or IO failure. */
  failure: 2,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

/**
 * A usage or IO failure the user can fix: exit code 2 and one localized line on stderr. The
 * `message` is the key, for logs; the text comes from `packages/i18n`.
 */
export class CliError extends Error {
  readonly key: CliMessageKey;
  readonly params: MessageParams;
  /** Print the usage hint (`c4visual --help`) after the message. */
  readonly usage: boolean;

  constructor(
    key: CliMessageKey,
    params: MessageParams = {},
    options: ErrorOptions & { readonly usage?: boolean } = {},
  ) {
    super(key, options);
    this.name = "CliError";
    this.key = key;
    this.params = params;
    this.usage = options.usage ?? false;
  }
}
