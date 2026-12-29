import type { DiagnosticCode } from "@c4visual/i18n";
import type { diagnosticHelp, diagnosticSeverity } from "@c4visual/i18n/diagnostic-help";
import { useQuery } from "@tanstack/react-query";

/** The names and explanations of the codes in both languages (#739). */
export type DiagnosticHelpTexts = typeof diagnosticHelp & {
  readonly severity: typeof diagnosticSeverity;
};

/**
 * The explanations of the codes, loaded with their first use: a chunk of its own, so the app does not start
 * with them.
 */
export function useDiagnosticHelpQuery() {
  return useQuery({
    queryKey: ["diagnostic-help"],
    queryFn: async (): Promise<DiagnosticHelpTexts> => {
      const { diagnosticHelp, diagnosticSeverity } = await import("@c4visual/i18n/diagnostic-help");
      return { ...diagnosticHelp, severity: diagnosticSeverity };
    },
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
}

/** The explanations, `undefined` until they are there: the lists then show their messages alone. */
export function useDiagnosticHelp(): DiagnosticHelpTexts | undefined {
  return useDiagnosticHelpQuery().data;
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The codes a search finds, by code: by the number or a part of it, however it is separated (`C4V-MD-003`,
 * `MD-003`, `md 003`, `md`), or by its words, each somewhere in the number or in the name in one language, so
 * the two together find it as well. One character finds nothing: it would list nearly every code.
 */
export function findCodes(help: DiagnosticHelpTexts, search: string): DiagnosticCode[] {
  const number = letters(search);
  if (number.length < 2) return [];
  const words = search
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => letters(word) !== "");
  return (Object.keys(help.severity) as DiagnosticCode[])
    .filter((code) => {
      const digits = letters(code);
      return (
        digits.includes(number) ||
        [help.de[code].name, help.en[code].name].some((name) =>
          words.every(
            (word) => digits.includes(letters(word)) || name.toLowerCase().includes(word),
          ),
        )
      );
    })
    .sort();
}
