import { compareDiagnostics, portfolioDateFindings } from "@c4visual/model";
import type { Command } from "../context";
import { localIsoDate, writeJson, writeLines } from "../io";
import { outcomeOf } from "../report";
import { type CompiledFolder, compileFolder, humanReport, validationJson } from "./compile-folder";

/**
 * `compiled` with the date-relative findings of the well-known properties for `today`
 * (C4V-VAL-008, C4V-VAL-009; spec §5) among its diagnostics: a compile never reads a clock, so
 * the command that prints the findings adds them for its reference date.
 */
function withDateFindings(
  compiled: CompiledFolder,
  today: string,
  maxWarnings: number | undefined,
): CompiledFolder {
  const dated = portfolioDateFindings(compiled.result.model, today);
  if (dated.length === 0) return compiled;
  const diagnostics = [...compiled.result.diagnostics, ...dated].sort(compareDiagnostics);
  return {
    ...compiled,
    result: { ...compiled.result, diagnostics },
    outcome: outcomeOf(diagnostics, maxWarnings),
  };
}

/**
 * `c4visual validate [folder] [--today <date>] [--json] [--max-warnings <n>] [--lang de|en]`:
 * compiles the folder and prints its diagnostics (or one `ValidationJson` document), with the
 * date-relative findings for `--today` (default: the current date; the JSON names it as
 * `today`). Exit code 1 on errors or too many warnings.
 */
export const validate: Command = async (dir, options, context) => {
  const today = options.today ?? localIsoDate((context.io.now ?? (() => new Date()))());
  const compiled = withDateFindings(
    await compileFolder(dir, options, context),
    today,
    options.maxWarnings,
  );
  if (options.json) {
    await writeJson(context.io.stdout, {
      ...validationJson(compiled, options.maxWarnings),
      today,
    });
  } else {
    await writeLines(context.io.stdout, humanReport(compiled, context, options.maxWarnings));
  }
  return compiled.outcome.exitCode;
};
