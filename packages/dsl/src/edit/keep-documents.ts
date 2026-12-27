// The answer of the places that have nobody to ask (ADR-0049 §3, #562): the interview, and „Prozess löschen“ in the
// text editor and VS Code. A document that loses its last `describes` line stays for its department, since nothing
// is lost that way.

import type { DocumentKey, InterviewOperation } from "@c4visual/model";
import type { LinkedWorkspace } from "../link.js";
import { isEditFailure, type PlanResult } from "./failure.js";
import type { PlanHints } from "./ops/index.js";
import { planOperation } from "./plan-operation.js";

/**
 * `planOperation`, and once more with the answer "it stays" for the documents it asks about
 * (`documents_unanswered`). `operation` is the one that was planned: with that answer in it, so whoever stores or
 * shows the operation names the documents. Every other refusal is returned as it is.
 */
export function planKeepingDocuments<T extends InterviewOperation>(
  linked: Pick<LinkedWorkspace, "files">,
  operation: T,
  hints: PlanHints = {},
): { readonly plan: PlanResult; readonly operation: T } {
  const plan = planOperation(linked, operation, hints);
  if (!isEditFailure(plan) || plan.reason !== "documents_unanswered") return { plan, operation };
  const asked = plan.params.documents as readonly DocumentKey[];
  const before = "keepDocuments" in operation ? (operation.keepDocuments ?? []) : [];
  const answered = { ...operation, keepDocuments: [...before, ...asked] };
  return { plan: planOperation(linked, answered, hints), operation: answered };
}
