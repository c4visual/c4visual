/**
 * What a window saw of a source when it was opened (#1015). It answers against that, never against what is stored by then: the server refuses what would take back a word somebody else has
 * said since, and here the form takes over what they said, but for what the person has changed themselves. Pure.
 */
import {
  KNOWLEDGE_OUTDATED_MONTHS,
  type KnowledgeSeenAnswers,
  type KnowledgeSource,
  type KnowledgeSourceFacts,
} from "@c4visual/api-contract";
import type { TypedAnswers } from "./questions";

export interface AsSeen extends KnowledgeSeenAnswers {
  readonly facts: KnowledgeSourceFacts;
}

/** Those of a source nobody has named yet. */
export const NEW_FACTS: KnowledgeSourceFacts = {
  name: "",
  kind: "files",
  publisher: "vendor",
  version: null,
  language: null,
  licence: null,
  rightsHolder: null,
  responsible: null,
  ended: false,
  outdatedMonths: KNOWLEDGE_OUTDATED_MONTHS,
};

/** Of a source nothing is known of. */
export const NOTHING_SEEN: AsSeen = { facts: NEW_FACTS, basis: null, ai: null };

/** `facts` of a stored source, as the form holds them. */
export function factsOf({ name, details }: KnowledgeSource): KnowledgeSourceFacts | undefined {
  if (details === null) return undefined;
  const { live: _live, maintenance: _maintenance, ...facts } = details;
  return { name, ...facts };
}

/** On what basis a source is kept now, without who said so. */
export function basisOf({ details }: KnowledgeSource): KnowledgeSeenAnswers["basis"] {
  const basis = details?.maintenance?.basis ?? null;
  return basis === null ? null : { basis: basis.basis, text: basis.text };
}

/** What of a source stands in a window. Whoever loaded it before they might maintain it was shown no answers: then they saw none, and it is a stored source all the same (#1040). */
export function asSeen(source: KnowledgeSource): AsSeen {
  // „Ja“ is told to everybody, and nobody has it without an answer.
  const answered = source.ai || source.details?.maintenance?.aiAnswer != null;
  return {
    facts: factsOf(source) ?? NEW_FACTS,
    basis: basisOf(source),
    ai: answered ? source.ai : null,
  };
}

/** What a window asks for, one by one. The basis and its text are one. */
export type SeenField = keyof KnowledgeSourceFacts | "ai" | "basis";

export interface SeenForm {
  readonly facts: KnowledgeSourceFacts;
  readonly answers: TypedAnswers;
  /** What the person has clicked or typed, **also when it is the same as before**: it is theirs, and nothing somebody else has said takes its place (#1040). */
  readonly touched: ReadonlySet<SeenField>;
}

const plain = (value: unknown) => (typeof value === "string" ? value.trim() || null : value);
export const isSame = (a: unknown, b: unknown) => (plain(a) ?? null) === (plain(b) ?? null);

export const isSameBasis = (
  a: { readonly basis?: string; readonly text?: string } | null,
  b: KnowledgeSeenAnswers["basis"],
) => isSame(a?.basis, b?.basis) && isSame(a?.text, b?.text);

/** The form with what holds now wherever the person has touched nothing. */
export function rebased({ facts, answers, touched }: SeenForm, now: AsSeen): SeenForm {
  const kept = Object.entries(facts).filter(([field]) => touched.has(field as SeenField));
  return {
    facts: { ...now.facts, ...Object.fromEntries(kept) },
    answers: {
      ...(touched.has("basis")
        ? { basis: answers.basis, text: answers.text }
        : { basis: now.basis?.basis ?? "", text: now.basis?.text ?? "" }),
      ai: touched.has("ai") ? answers.ai : (now.ai ?? false),
    },
    touched,
  };
}

/** Whether what holds is what stands in the form. */
export const holds = (
  field: SeenField,
  { facts, answers }: Pick<SeenForm, "facts" | "answers">,
  now: AsSeen,
): boolean =>
  field === "ai"
    ? now.ai === answers.ai
    : field === "basis"
      ? isSameBasis(answers, now.basis)
      : isSame(facts[field], now.facts[field]);

/** What is another by now, the questions first. */
export function changedSince(seen: AsSeen, now: AsSeen): SeenField[] {
  const facts = Object.keys(now.facts) as (keyof KnowledgeSourceFacts)[];
  return [
    ...(seen.ai === now.ai ? [] : (["ai"] as const)),
    ...(isSameBasis(seen.basis, now.basis) ? [] : (["basis"] as const)),
    ...facts.filter((field) => !isSame(seen.facts[field], now.facts[field])),
  ];
}
