/**
 * The journey's own search params (`/r/$ref/process/$id`), beside `changes` (the change
 * overlay). No React.
 */
import { isElementKey, type LandscapeKey } from "@c4visual/model";
import type { ViewJourney } from "@c4visual/views";

/** `?system=none`: the steps that run on no system (the matrix column "ohne IT"). */
export const NO_SYSTEM = "none";

/**
 * `?system=`: the system whose steps the journey opens highlighted, as a cell of "Prozesse ×
 * Systeme" links it: an element key, or `none`.
 */
export type JourneySystem = LandscapeKey | typeof NO_SYSTEM;

export function parseJourneySystem(value: unknown): JourneySystem | undefined {
  if (value === NO_SYSTEM) return NO_SYSTEM;
  return typeof value === "string" && isElementKey(value, "element") ? value : undefined;
}

/**
 * The `system` part of the route's `validateSearch`. An invalid value stays in the result as
 * `undefined`: the router lays the validated search over the raw one, so a missing key would keep
 * the raw value (as `parseInterfacesSearch` does).
 */
export function parseJourneySystemSearch(search: Record<string, unknown>): {
  readonly system: JourneySystem | undefined;
} {
  return { system: parseJourneySystem(search.system) };
}

/** The longest step id `?step=` takes, as the process editor's `?task=`. */
const MAX_STEP_ID = 256;

/**
 * The `step` part of the route's `validateSearch`: the id of the step the page shows (#489). An
 * invalid value stays as `undefined`, as for `system`; an id the journey does not have is the
 * page's to ignore.
 */
export function parseJourneyStepSearch(search: Record<string, unknown>): {
  readonly step: string | undefined;
} {
  const { step } = search;
  const valid = typeof step === "string" && step.length > 0 && step.length <= MAX_STEP_ID;
  return { step: valid ? step : undefined };
}

/** `?rail=instructions`: the rail opens at „Anleitungen“, where the reports of a step stand, whatever this browser remembers (#573). */
export function parseJourneyRailSearch(search: Record<string, unknown>): {
  readonly rail: "instructions" | undefined;
} {
  return { rail: search.rail === "instructions" ? "instructions" : undefined };
}

/**
 * The journey step numbers `system` stands for: the steps that run on it or one of its parts
 * (`ViewJourneyStep.system`), or the steps on no system.
 */
export function stepsOnSystem(journey: ViewJourney, system: JourneySystem): readonly number[] {
  return journey.steps
    .filter((step) => (system === NO_SYSTEM ? step.system === undefined : step.system === system))
    .map((step) => step.number);
}
