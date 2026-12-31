import {
  isSameValue as isSame,
  type KnowledgeFileAnswers,
  type KnowledgeSeenAnswers,
  type KnowledgeSourceFacts,
  mergeSeen,
} from "@c4visual/api-contract";
import { ApiProblem } from "../errors.ts";
import type { SourceRow } from "./rows.ts";

// An answer is given against what the person saw (#1015, #1016). Under the lock of the source it is refused when something holds that is neither what they saw nor what they say:
// somebody else has answered meanwhile, and whoever sends an old window again would take that back without knowing it. By value and not by time: what a first try has saved is what
// they say, so trying again never refuses itself, and an answer that went to and fro is the one they saw. **A „Nein“ for the AI that comes by itself is never refused** (`setAi`),
// it can only take away. Beside an upload it is one answer among others: whoever has clicked it has said it by itself before, and one that nobody has touched replaces no „Ja“ (#1045).

const changed = () =>
  new ApiProblem(
    "knowledge_answers_changed",
    "Somebody else has changed an answer or a fact of the source since it was looked at",
  );

type Basis = KnowledgeSeenAnswers["basis"];
const isSameBasis = (a: Basis, b: Basis) => isSame(a?.basis, b?.basis) && isSame(a?.text, b?.text);

/** What holds for a source now, as somebody sees it who answers its questions. */
export const answersNow = (
  source: Pick<SourceRow, "basis" | "basisText" | "ai" | "aiAt" | "rightsHolder">,
): Required<KnowledgeSeenAnswers> => ({
  basis:
    source.basis === null || source.basisText === null
      ? null
      : { basis: source.basis, text: source.basisText },
  ai: source.aiAt === null ? null : source.ai,
  rightsHolder: source.rightsHolder,
});

/** What somebody says, as far as they were asked. */
export type SaidAnswers = Partial<KnowledgeFileAnswers> & { readonly rightsHolder?: string };

/** @throws ApiProblem `knowledge_answers_changed` */
export function requireSeen(
  now: Required<KnowledgeSeenAnswers>,
  seen: Partial<KnowledgeSeenAnswers> | undefined,
  { basis, text, ai, rightsHolder }: SaidAnswers,
): void {
  if (seen === undefined) return;
  const said = basis === undefined || text === undefined ? undefined : { basis, text };
  const isOther =
    (seen.basis !== undefined &&
      said !== undefined &&
      !isSameBasis(now.basis, seen.basis) &&
      !isSameBasis(now.basis, said)) ||
    (seen.ai !== undefined && ai !== undefined && now.ai !== seen.ai && now.ai !== ai) ||
    (seen.rightsHolder !== undefined &&
      rightsHolder !== undefined &&
      !isSame(now.rightsHolder, seen.rightsHolder) &&
      !isSame(now.rightsHolder, rightsHolder));
  if (isOther) throw changed();
}

/** Whose it is and under which licence are one statement; every other fact stands for itself. */
const TOGETHER = [["licence", "rightsHolder"]] as const;

/**
 * The facts to store: what the person has changed against what they saw, and for all the rest what is stored by now.
 *
 * @throws ApiProblem `knowledge_answers_changed` when somebody else has changed the same to something else
 */
export function factsToStore(
  now: Pick<SourceRow, keyof KnowledgeSourceFacts>,
  seen: KnowledgeSourceFacts | undefined,
  said: KnowledgeSourceFacts,
): KnowledgeSourceFacts {
  // Of the row only its facts: what else it holds nobody has said here.
  const facts = Object.fromEntries(
    Object.keys(said).map((name) => [name, now[name as keyof KnowledgeSourceFacts]]),
  ) as KnowledgeSourceFacts;
  const { stored, clashes } = mergeSeen(facts, seen, said, TOGETHER);
  if (clashes.length > 0) throw changed();
  return stored;
}
