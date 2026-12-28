import type { DiagnosticCode } from "@c4visual/i18n";
import type { diagnosticHelp } from "@c4visual/i18n/diagnostic-help";
import { useQuery } from "@tanstack/react-query";

/** The names and explanations of the codes in both languages (#739). */
export type DiagnosticHelpTexts = typeof diagnosticHelp;

/**
 * The explanations of the codes, loaded with their first use: a chunk of its own, so the app does not start
 * with them. `undefined` until they are there.
 */
export function useDiagnosticHelp(): DiagnosticHelpTexts | undefined {
  return useQuery({
    queryKey: ["diagnostic-help"],
    queryFn: async () => (await import("@c4visual/i18n/diagnostic-help")).diagnosticHelp,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  }).data;
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The codes a search finds, by code: by the number or a part of it, however it is separated (`C4V-MD-003`,
 * `MD-003`, `md 003`, `md`), else by the words of the name in German or English, each word somewhere in it.
 * One character finds nothing: it would list nearly every code.
 */
export function findCodes(help: DiagnosticHelpTexts, search: string): DiagnosticCode[] {
  const number = letters(search);
  if (number.length < 2) return [];
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return (Object.keys(help.de) as DiagnosticCode[])
    .filter((code) => {
      if (letters(code).includes(number)) return true;
      return [help.de[code]?.name, help.en[code]?.name].some((name) => {
        const text = name?.toLowerCase();
        return text !== undefined && words.every((word) => text.includes(word));
      });
    })
    .sort();
}
