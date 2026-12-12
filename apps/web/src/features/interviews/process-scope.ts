import type { OperationSummary } from "@c4visual/model";

/**
 * Whether an operation of a process interview's draft lies outside the interview's process
 * (ADR-0017, update 2026-12-12): it changes another process of the department, or adds a new
 * one. The focus is soft, so such operations stay allowed; the review marks them
 * („außerhalb des Interviewprozesses“). `false` for a department interview and for operations on
 * no process.
 */
export function outsideInterviewProcess(
  summary: OperationSummary,
  process: string | null | undefined,
): boolean {
  if (process == null) return false;
  if (summary.op === "addProcess") return true;
  const target = summary.params.process;
  return typeof target === "string" && target.startsWith("process:") && target !== process;
}
