import { type CommandName, parseCommandLine } from "./args";
import { assess } from "./commands/assess";
import { build } from "./commands/build";
import { diffCommand } from "./commands/diff";
import { exportCommand } from "./commands/export";
import { importCommand } from "./commands/import";
import { init } from "./commands/init";
import { mcp } from "./commands/mcp";
import { validate } from "./commands/validate";
import type { Command, CommandContext } from "./context";
import { CliError, EXIT_CODES, type ExitCode } from "./errors";
import { helpLines } from "./help";
import { type CliIo, writeLines } from "./io";
import { environmentLocale } from "./locale";
import { type Messages, messagesFor } from "./messages";
import { displayPath } from "./paths";
import { VERSION } from "./version";

const COMMAND_RUNNERS: Readonly<Record<CommandName, Command>> = {
  validate,
  build,
  assess,
  export: exportCommand,
  diff: diffCommand,
  import: importCommand,
  init,
  mcp,
};

/**
 * Runs the CLI with the arguments after `c4visual` and returns the exit code (0 no errors,
 * 1 errors found, 2 usage or IO failure). Never throws and never calls `process.exit`: the bin
 * sets `process.exitCode`, so pending output is flushed first.
 */
export async function run(argv: readonly string[], io: CliIo): Promise<ExitCode> {
  const fallbackLocale = environmentLocale(io);
  const line = parseCommandLine(argv);
  const context: CommandContext = {
    io,
    fallbackLocale,
    locale: (line.kind === "run" ? line.options.lang : undefined) ?? fallbackLocale,
    show: (absolute) => displayPath(io.cwd, absolute),
  };

  try {
    switch (line.kind) {
      case "version":
        await writeLines(io.stdout, [`c4visual ${VERSION}`]);
        return EXIT_CODES.ok;
      case "help": {
        const lines = helpLines(messagesFor(line.lang ?? fallbackLocale), line.command);
        await writeLines(line.missingCommand ? io.stderr : io.stdout, lines);
        return line.missingCommand ? EXIT_CODES.failure : EXIT_CODES.ok;
      }
      case "error": {
        const messages = messagesFor(line.lang ?? fallbackLocale);
        await writeLines(io.stderr, [
          `c4visual: ${messages.text(line.error.key, line.error.params)}`,
          usageHint(messages, line.command),
        ]);
        return EXIT_CODES.failure;
      }
      case "run":
        return await COMMAND_RUNNERS[line.command](line.dir, line.options, context);
    }
  } catch (error) {
    await report(error, context, line.kind === "run" ? line.command : undefined);
    return EXIT_CODES.failure;
  }
}

/** One line on stderr for a `CliError`; anything else is a bug, so its stack goes along. */
async function report(error: unknown, context: CommandContext, command?: CommandName) {
  const messages = messagesFor(context.locale);
  const lines =
    error instanceof CliError
      ? [
          `c4visual: ${messages.text(error.key, error.params)}`,
          ...(error.usage ? [usageHint(messages, command)] : []),
        ]
      : [
          `c4visual: ${messages.text("cli.error.unexpected", { reason: describe(error) })}`,
          ...(error instanceof Error && error.stack !== undefined ? [error.stack] : []),
        ];
  await writeLines(context.io.stderr, lines).catch(() => undefined);
}

function usageHint(messages: Messages, command?: CommandName): string {
  return messages.text("cli.error.usageHint", {
    command: command === undefined ? "c4visual" : `c4visual ${command}`,
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
