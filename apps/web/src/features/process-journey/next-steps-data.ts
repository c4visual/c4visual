/**
 * „Was hilft als Nächstes?“ (#727) without a page: what the server answers as `valueStreamNextSteps` takes it, the systems to choose from, when
 * three steps are said in one sentence, and what somebody has put aside in this browser.
 */
import type { DocumentStatesResponse, OpenReaderReportsResponse } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  type DocumentStanding,
  type ElementKey,
  type LandscapeKey,
  MAX_NEXT_STEPS,
  type NextStep,
  type NextSteps,
  type ProcessRuleContext,
  portfolioValue,
  processJourney,
  sequenceOf,
} from "@c4visual/model";
import { readPreference, removePreference, writePreference } from "../../preferences/storage";

export const standingOf = (
  answer: DocumentStatesResponse,
): ReadonlyMap<DocumentKey, DocumentStanding> =>
  // One that is still looked up is left out: it reads "unknown" then, never a guess.
  new Map(
    answer.documents
      .filter(({ unsure }) => unsure !== true)
      .map(({ document, state, changed }) => [document, { state, changed }]),
  );

/** The open reports by element, a step's under its process: how many and since when, so that a new one is noticed. */
export function reportsOf(answer: OpenReaderReportsResponse): ReadonlyMap<ElementKey, string> {
  const found = new Map<ElementKey, string[]>();
  for (const { element, step = "", count, latest } of answer.open)
    found.set(element, [...(found.get(element) ?? []), `${step}:${count}:${latest}`]);
  return new Map([...found].map(([element, all]) => [element, all.sort().join(",")]));
}

/** The systems the processes of the stream run in, by name; those that are phased out by themselves. */
export function systemsOnStream(
  model: CompanyModel,
  { processes }: Pick<NextSteps, "processes">,
  context: ProcessRuleContext,
  locale: string,
) {
  const keys = new Set<LandscapeKey>();
  for (const { process: key } of processes) {
    const process = model.elements[key];
    if (process === undefined) continue;
    for (const { system } of processJourney(model, process, sequenceOf(context, key)).steps)
      if (system !== undefined) keys.add(system);
  }
  const systems = [...keys]
    .flatMap((key) => {
      const element = model.elements[key];
      return element?.kind === "system" ? [element] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name, locale) || (a.key < b.key ? -1 : 1));
  const isPhasedOut = (system: (typeof systems)[number]) =>
    portfolioValue(model, system, "lifecycle") === "phase_out";
  return {
    phasedOut: systems.filter(isPhasedOut),
    others: systems.filter((system) => !isPhasedOut(system)),
  };
}

/** Three steps that ask the same of the same people are said once, with a button for each. A proposal has words of its own. */
export function isOneSentence(steps: readonly NextStep[]): boolean {
  const [first] = steps;
  return (
    first !== undefined &&
    steps.length === MAX_NEXT_STEPS &&
    steps.every(
      ({ rule, department, proposed }) =>
        rule === first.rule && department === first.department && proposed === undefined,
    )
  );
}

/** What a step is about: the instruction, where that is what has to be seen to. */
export const subjectOf = ({ rule, document, process, stage }: NextStep) =>
  (rule === "approveInstruction" || rule === "instructionChanged" ? document : undefined) ??
  process ??
  stage;

/** So many value streams and versions keep what is put aside; the oldest go first. */
const MOST_PLACES = 50;
const asideKey = (user: string) => `nextSteps.putAside.${user}`;
/** One value stream at one version. */
export const placeOf = (ref: string, valueStream: string) => `${ref} ${valueStream}`;

function readPlaces(user: string): Record<string, readonly string[]> {
  try {
    const kept: unknown = JSON.parse(readPreference(asideKey(user)) ?? "{}");
    if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {};
    return Object.fromEntries(
      Object.entries(kept).filter(
        ([, marks]) => Array.isArray(marks) && marks.every((mark) => typeof mark === "string"),
      ),
    );
  } catch {
    return {};
  }
}

/** The marks of the steps `user` has put aside at `place` in this browser. */
export const readPutAside = (user: string, place: string): readonly string[] =>
  readPlaces(user)[place] ?? [];

export function writePutAside(user: string, place: string, marks: readonly string[]): void {
  const { [place]: _, ...others } = readPlaces(user);
  const all = Object.entries(others).slice(1 - MOST_PLACES);
  if (marks.length > 0) all.push([place, marks]);
  if (all.length === 0) removePreference(asideKey(user));
  else writePreference(asideKey(user), JSON.stringify(Object.fromEntries(all)));
}
