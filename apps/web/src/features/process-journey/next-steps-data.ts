/**
 * „Was hilft als Nächstes?“ (#727) without a page: what the server answers as `valueStreamNextSteps` takes it, and what somebody has put aside in this
 * browser.
 */
import type { DocumentStatesResponse, OpenReaderReportsResponse } from "@c4visual/api-contract";
import type { DocumentKey, DocumentStanding, ElementKey } from "@c4visual/model";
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
