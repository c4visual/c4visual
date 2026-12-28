/**
 * What each diagnostic code means, in German and English (#739): its name, what it says, why it matters and
 * how to fix it. An entry point of its own and no namespace of `resources`: only the web app and the help
 * page need these texts, so the CLI, the MCP server and the VS Code extension do not carry them.
 */
import type { DiagnosticCode } from "./diagnostic-params";
import type { Locale } from "./index";
import de from "./locales/de/diagnostic-help.json" with { type: "json" };
import en from "./locales/en/diagnostic-help.json" with { type: "json" };

/** Plain text; words of the file language stand in backticks. */
export interface DiagnosticHelp {
  /** A few words, no sentence: "Stammdaten ohne Schnittstelle". */
  readonly name: string;
  readonly means: string;
  readonly matters: string;
  /** One way to fix it per entry, the most likely first. */
  readonly fix: readonly string[];
}

export const diagnosticHelp: Readonly<
  Record<Locale, Readonly<Partial<Record<DiagnosticCode, DiagnosticHelp>>>>
> = { de, en };
