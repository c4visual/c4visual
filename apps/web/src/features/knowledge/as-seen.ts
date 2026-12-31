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

/** `undefined` for a source somebody may only read. */
export function asSeen(source: KnowledgeSource): AsSeen | undefined {
  const facts = factsOf(source);
  const maintenance = source.details?.maintenance;
  if (facts === undefined || maintenance == null) return undefined;
  const { aiAnswer } = maintenance;
  return {
    facts,
    basis: basisOf(source),
    ai: aiAnswer === null ? null : source.ai,
  };
}

export interface SeenForm {
  readonly facts: KnowledgeSourceFacts;
  readonly answers: TypedAnswers;
}

const plain = (value: unknown) => (typeof value === "string" ? value.trim() || null : value);
export const isSame = (a: unknown, b: unknown) => (plain(a) ?? null) === (plain(b) ?? null);

export const isSameBasis = (
  a: Partial<KnowledgeSeenAnswers["basis"]>,
  b: KnowledgeSeenAnswers["basis"],
) => isSame(a?.basis, b?.basis) && isSame(a?.text, b?.text);

/** The form with what holds now wherever the person had left it as they saw it. */
export function rebased({ facts, answers }: SeenForm, seen: AsSeen, now: AsSeen): SeenForm {
  const kept = Object.entries(facts).map(([field, value]) => {
    const name = field as keyof KnowledgeSourceFacts;
    return [name, isSame(value, seen.facts[name]) ? now.facts[name] : value];
  });
  const isBasisLeft = isSameBasis(
    { basis: answers.basis || undefined, text: answers.text },
    seen.basis,
  );
  return {
    facts: Object.fromEntries(kept) as KnowledgeSourceFacts,
    answers: {
      ...(isBasisLeft
        ? { basis: now.basis?.basis ?? "", text: now.basis?.text ?? "" }
        : { basis: answers.basis, text: answers.text }),
      ai: answers.ai === (seen.ai ?? false) ? (now.ai ?? false) : answers.ai,
    },
  };
}

export type SeenField = keyof KnowledgeSourceFacts | "ai" | "basis";

/** What is another by now, the questions first. */
export function changedSince(seen: AsSeen, now: AsSeen): SeenField[] {
  const facts = Object.keys(now.facts) as (keyof KnowledgeSourceFacts)[];
  return [
    ...(seen.ai === now.ai ? [] : (["ai"] as const)),
    ...(isSameBasis(seen.basis, now.basis) ? [] : (["basis"] as const)),
    ...facts.filter((field) => !isSame(seen.facts[field], now.facts[field])),
  ];
}
