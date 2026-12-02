import type { OperationSummary } from "@c4visual/model";
import type { TFunction } from "i18next";

/** One line of the confirmation's „Das wird als Vorschlag gesendet“. */
export interface SummaryLine {
  readonly text: string;
  /** What the operation does to existing steps (`interviewSummaryConsequence`), if anything. */
  readonly consequence?: string;
}

/**
 * The lines a participant confirms, from the frozen operation summaries in their order: a lane
 * takeover a later one of the same lane replaces is left out (the later one is what is sent), and
 * equal lines are shown once, counted ("(2×)") when different operations read the same.
 */
export function summaryLines(
  summaries: readonly OperationSummary[],
  render: (summary: OperationSummary) => SummaryLine,
  t: TFunction,
): SummaryLine[] {
  const lastTakeover = new Map<string, number>();
  summaries.forEach((summary, index) => {
    const key = laneKey(summary);
    if (key !== undefined) lastTakeover.set(key, index);
  });
  const lines = new Map<
    string,
    { readonly line: SummaryLine; readonly operations: Set<string>; count: number }
  >();
  summaries.forEach((summary, index) => {
    const key = laneKey(summary);
    if (key !== undefined && lastTakeover.get(key) !== index) return;
    const line = render(summary);
    const text = `${line.text}\n${line.consequence ?? ""}`;
    const entry = lines.get(text);
    if (entry === undefined) {
      lines.set(text, { line, operations: new Set([JSON.stringify(summary)]), count: 1 });
      return;
    }
    entry.operations.add(JSON.stringify(summary));
    entry.count += 1;
  });
  return [...lines.values()].map(({ line, operations, count }) =>
    operations.size > 1
      ? { ...line, text: t("interview.confirmation.repeated", { text: line.text, count }) }
      : line,
  );
}

/** The lane a lane takeover (`setLanePerformer`) is about. */
function laneKey(summary: OperationSummary): string | undefined {
  const { process, lane } = summary.params;
  return summary.op === "setLanePerformer" &&
    typeof process === "string" &&
    typeof lane === "string"
    ? JSON.stringify([process, lane])
    : undefined;
}
