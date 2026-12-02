import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { scaffoldFiles } from "@c4visual/engine";
import { getResources, type Locale } from "@c4visual/i18n";
import type { FileSet } from "@c4visual/model";
import type { Command, CommandContext } from "../context";
import { CliError, EXIT_CODES } from "../errors";
import { exampleFiles, exampleLocale } from "../example";
import { writeJson, writeLines } from "../io";
import { messagesFor } from "../messages";
import { resolveArgument, shellArgument, workspaceFilePath } from "../paths";
import { ioErrorParams } from "../workspace";

/** The `--json` document of `init`. */
export interface InitJson {
  /** Absolute OS path of the workspace folder. */
  readonly workspace: string;
  /**
   * `defaultLocale` written to `c4visual.json`, also the language of the comments (`de` for
   * `--example`, whatever `--lang` says).
   */
  readonly locale: Locale;
  /** The created files, POSIX paths relative to `workspace`. */
  readonly files: readonly string[];
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/**
 * `c4visual init [folder] [--name <name>] [--example] [--json] [--lang de|en]`: creates the folder
 * if needed and writes a workspace that validates without findings, or with `--example` the
 * bundled Muster Fertigung example (German, with the findings its README lists). Never
 * overwrites a file: if one of them exists, nothing is written (exit code 2).
 */
export const init: Command = async (dir, options, context) => {
  const { io } = context;
  const root = resolveArgument(io.cwd, dir);
  const messages = messagesFor(options.lang ?? context.fallbackLocale);
  context.locale = messages.locale;

  let files: FileSet;
  let locale: Locale;
  if (options.example) {
    if (options.name !== undefined)
      throw new CliError("cli.error.exampleName", {}, { usage: true });
    files = exampleFiles();
    locale = exampleLocale(files);
  } else {
    const name = (options.name ?? messages.ui("scaffold.companyName")).trim();
    if (name === "" || CONTROL_CHARACTER.test(name)) {
      throw new CliError("cli.error.name", {}, { usage: true });
    }
    files = await scaffoldFiles({
      company: name,
      locale: messages.locale,
      texts: getResources(messages.locale, "ui").scaffold.template,
      fallbackName: messages.ui("scaffold.companyName"),
    });
    locale = messages.locale;
  }

  await writeNewFiles(root, files, context);

  const paths = [...files.keys()];
  if (options.json) {
    const document: InitJson = { workspace: root, locale, files: paths };
    await writeJson(io.stdout, document);
  } else {
    const shown = context.show(root);
    const command =
      shown === "." ? "c4visual validate" : `c4visual validate ${shellArgument(shown)}`;
    await writeLines(io.stdout, [
      messages.text(options.example ? "cli.init.createdExample" : "cli.init.created", {
        path: shown,
      }),
      ...paths.map((path) => `  ${path}`),
      messages.text("cli.init.next", { command }),
      ...(options.example ? [messages.text("cli.init.exampleFindings")] : []),
    ]);
  }
  return EXIT_CODES.ok;
};

/** Writes `files` below `root`, but nothing at all if one of them exists already. */
async function writeNewFiles(root: string, files: FileSet, context: CommandContext) {
  for (const path of files.keys()) {
    const target = workspaceFilePath(root, path);
    let found: boolean;
    try {
      found = await exists(target);
    } catch (error) {
      // e.g. ENOTDIR: the folder argument is a file.
      throw new CliError("cli.error.write", ioErrorParams(error, target, context.show), {
        cause: error,
      });
    }
    if (found) throw new CliError("cli.error.fileExists", { path: context.show(target) });
  }
  for (const [path, content] of files) {
    const target = workspaceFilePath(root, path);
    try {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, { encoding: "utf8", flag: "wx" });
    } catch (error) {
      throw new CliError("cli.error.write", ioErrorParams(error, target, context.show), {
        cause: error,
      });
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") return false;
    throw error;
  }
}
