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

/**
 * The severity of each code in the table of spec §15. A finding has its own: C4V-SRC-003 is an info when the system
 * receives the data through an interface.
 */
export const diagnosticSeverity: Readonly<Record<DiagnosticCode, "error" | "warning" | "info">> = {
  "C4V-CAP-001": "info",
  "C4V-DOC-001": "error",
  "C4V-DOC-002": "info",
  "C4V-DOC-003": "warning",
  "C4V-DOC-004": "warning",
  "C4V-DOC-005": "warning",
  "C4V-DOC-006": "warning",
  "C4V-FILE-001": "error",
  "C4V-FILE-002": "error",
  "C4V-FILE-003": "error",
  "C4V-FILE-004": "error",
  "C4V-FILE-005": "error",
  "C4V-FILE-006": "warning",
  "C4V-ID-001": "error",
  "C4V-ID-002": "info",
  "C4V-ID-003": "error",
  "C4V-IF-001": "warning",
  "C4V-IF-002": "info",
  "C4V-IF-003": "error",
  "C4V-KPI-001": "warning",
  "C4V-KPI-002": "info",
  "C4V-KPI-003": "error",
  "C4V-KPI-004": "warning",
  "C4V-KPI-005": "error",
  "C4V-KPI-006": "warning",
  "C4V-KPI-007": "warning",
  "C4V-KPI-008": "warning",
  "C4V-KPI-009": "warning",
  "C4V-KPI-010": "info",
  "C4V-KPI-011": "warning",
  "C4V-KPI-012": "warning",
  "C4V-KPI-013": "warning",
  "C4V-KPI-014": "error",
  "C4V-KPI-015": "warning",
  "C4V-LOC-001": "warning",
  "C4V-LOC-002": "warning",
  "C4V-MD-001": "error",
  "C4V-MD-002": "error",
  "C4V-MD-003": "warning",
  "C4V-MD-004": "warning",
  "C4V-MD-005": "error",
  "C4V-MD-006": "error",
  "C4V-MD-007": "error",
  "C4V-MD-008": "info",
  "C4V-MD-009": "info",
  "C4V-MD-010": "info",
  "C4V-ORG-001": "error",
  "C4V-ORG-002": "error",
  "C4V-OT-001": "warning",
  "C4V-PR-001": "error",
  "C4V-PR-002": "error",
  "C4V-PR-003": "warning",
  "C4V-PR-004": "info",
  "C4V-PR-005": "warning",
  "C4V-PR-006": "error",
  "C4V-PR-007": "error",
  "C4V-PR-008": "info",
  "C4V-PR-009": "error",
  "C4V-PR-010": "warning",
  "C4V-PR-011": "warning",
  "C4V-REF-001": "error",
  "C4V-REF-002": "error",
  "C4V-REF-003": "error",
  "C4V-SRC-001": "warning",
  "C4V-SRC-002": "warning",
  "C4V-SRC-003": "warning",
  "C4V-SRC-004": "warning",
  "C4V-SRC-005": "warning",
  "C4V-SRC-006": "error",
  "C4V-SRC-007": "info",
  "C4V-SRC-008": "error",
  "C4V-SRC-009": "info",
  "C4V-SRC-010": "info",
  "C4V-SRC-011": "warning",
  "C4V-SRC-012": "info",
  "C4V-SRC-013": "warning",
  "C4V-SRC-014": "error",
  "C4V-SRC-015": "info",
  "C4V-SRC-016": "warning",
  "C4V-SRC-017": "warning",
  "C4V-SRC-018": "warning",
  "C4V-SRC-019": "warning",
  "C4V-SRC-020": "info",
  "C4V-SYN-001": "error",
  "C4V-SYN-002": "warning",
  "C4V-SYN-003": "error",
  "C4V-SYN-004": "error",
  "C4V-SYN-005": "error",
  "C4V-SYN-006": "error",
  "C4V-SYN-007": "error",
  "C4V-SYS-001": "warning",
  "C4V-SYS-002": "info",
  "C4V-VAL-001": "error",
  "C4V-VAL-002": "info",
  "C4V-VAL-003": "warning",
  "C4V-VAL-004": "warning",
  "C4V-VAL-005": "warning",
  "C4V-VAL-006": "warning",
  "C4V-VAL-007": "info",
  "C4V-VAL-008": "info",
  "C4V-VAL-009": "info",
  "C4V-VS-001": "warning",
  "C4V-VS-002": "warning",
  "C4V-VS-003": "warning",
  "C4V-VS-004": "info",
  "C4V-VS-005": "info",
  "C4V-VS-006": "info",
  "C4V-VS-007": "warning",
  "C4V-VS-008": "warning",
  "C4V-VS-009": "warning",
  "C4V-VS-010": "info",
};

export const diagnosticHelp: Readonly<
  Record<Locale, Readonly<Record<DiagnosticCode, DiagnosticHelp>>>
> = { de, en };
