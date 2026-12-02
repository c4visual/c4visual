import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Command } from "../context";
import { CliError } from "../errors";
import { write, writeJson, writeLines } from "../io";
import { resolveArgument } from "../paths";
import { ioErrorParams } from "../workspace";
import { compileFolder, humanReport, type ValidationJson, validationJson } from "./compile-folder";

/** The `--json` document of `build --out <file>`. */
export interface BuildJson extends ValidationJson {
  /** Absolute OS path of the written file. */
  readonly out: string;
}

/**
 * `c4visual build [folder] [--out <file>] [--json] [--max-warnings <n>] [--lang de|en]`: writes the
 * engine's `CompileResult` (model, diagnostics, step sequences, BPMN coverage, stats) as JSON, also
 * when it has errors; the exit code says whether it has. Without `--out` (or with `-`) the result
 * goes to stdout and the report to stderr.
 */
export const build: Command = async (dir, options, context) => {
  const compiled = await compileFolder(dir, options, context);
  const json = `${JSON.stringify(compiled.result, null, 2)}\n`;
  const { io } = context;

  if (options.out === undefined || options.out === "-") {
    await write(io.stdout, json);
    if (!options.json) {
      await writeLines(io.stderr, humanReport(compiled, context, options.maxWarnings));
    }
    return compiled.outcome.exitCode;
  }

  const out = resolveArgument(io.cwd, options.out);
  try {
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, json, "utf8");
  } catch (error) {
    throw new CliError("cli.error.write", ioErrorParams(error, out, context.show), {
      cause: error,
    });
  }

  if (options.json) {
    const document: BuildJson = { ...validationJson(compiled, options.maxWarnings), out };
    await writeJson(io.stdout, document);
  } else {
    const { stats } = compiled.result;
    const files = Object.values(stats.files).reduce((sum, count) => sum + count, 0);
    await writeLines(io.stdout, [
      ...humanReport(compiled, context, options.maxWarnings),
      compiled.messages.text("cli.build.wrote", {
        path: context.show(out),
        elements: stats.elements,
        files,
      }),
    ]);
  }
  return compiled.outcome.exitCode;
};
