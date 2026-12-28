/**
 * The process map's state in the Prozesse page's address (`/r/$ref/process?stream=o2c&area=
 * vertrieb&stage=auftrag&hints=off&process=auftrag_erfassen`), so a link opens the same
 * discussion: the value stream, the area (a department with its sub-departments), the focused
 * stage, hints off and the selected process, each by its DSL id. Unknown ids are kept and shown
 * as nothing selected; the map's derivation refuses a wrong stream, area or stage. `list=archived`
 * shows the archived processes under the map instead of the active ones (#272); `status=approved`
 * (or `draft`, `in_review`, `rework`, `none` for „ohne Status“) lists only the processes with that
 * review status (#402). `report=<id>` opens the maturity panel with that AI review report (#399:
 * the link of an AI proposal). `goal=people` or `goal=system&goalSystem=erp` opens it as well: what „Was hilft als Nächstes?“ is asked for (#727).
 */
import {
  type CompanyModel,
  compareElementKeys,
  elementsOfKind,
  isCoreProcess,
  type OrgKey,
  type ProcessKey,
  processHandOffs,
  type StageKey,
  type ValueStreamKey,
} from "@c4visual/model";
import { isReviewStatusFilter, type ReviewStatusFilter } from "./review-status";

export interface ProcessMapSearch {
  /** The value stream's id (`o2c`); absent: the first. */
  readonly stream?: string;
  /** A department's id: it and its sub-departments. */
  readonly area?: string;
  /** A stage's id within the stream (`auftrag`). */
  readonly stage?: string;
  /** `off`: no hand-off hints. */
  readonly hints?: "off";
  /** The selected process's id. */
  readonly process?: string;
  /** `archived`: the cards under the map list the archived processes (#272). */
  readonly list?: "archived";
  /** An AI review report's id: the maturity panel opens with it (#399). */
  readonly report?: string;
  /** The cards' review status filter (#402): a status, or `none` for „ohne Status“. */
  readonly status?: ReviewStatusFilter;
  /** What „Was hilft als Nächstes?“ puts first; absent: in general. */
  readonly goal?: "system" | "people";
  /** The system of `goal=system`, by its id. */
  readonly goalSystem?: string;
}

/** The longest id the address carries. */
const MAX_ID_LENGTH = 200;

function id(value: unknown): string | undefined {
  return typeof value === "string" &&
    value !== "" &&
    value.length <= MAX_ID_LENGTH &&
    !/[\s:]/.test(value)
    ? value
    : undefined;
}

export function parseProcessMapSearch(search: Record<string, unknown>): ProcessMapSearch {
  const stream = id(search.stream);
  const area = id(search.area);
  const stage = id(search.stage);
  const process = id(search.process);
  const goalSystem = id(search.goalSystem);
  return {
    ...(stream === undefined ? {} : { stream }),
    ...(area === undefined ? {} : { area }),
    ...(stage === undefined ? {} : { stage }),
    ...(search.hints === "off" ? { hints: "off" as const } : {}),
    ...(process === undefined ? {} : { process }),
    ...(search.list === "archived" ? { list: "archived" as const } : {}),
    ...(typeof search.report === "string" && UUID.test(search.report)
      ? { report: search.report }
      : {}),
    ...(isReviewStatusFilter(search.status) ? { status: search.status } : {}),
    ...(search.goal === "people" || search.goal === "system" ? { goal: search.goal } : {}),
    ...(search.goal === "system" && goalSystem !== undefined ? { goalSystem } : {}),
  };
}

/** A report id as the server makes them. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The keys the address names, for the view request and the selection. */
export interface ProcessMapKeys {
  readonly valueStream?: ValueStreamKey;
  readonly area?: OrgKey;
  readonly stage?: StageKey;
  readonly process?: ProcessKey;
}

/** The keys of the address's ids; the stage within the drawn stream (`stream` or the first). */
export function processMapKeys(search: ProcessMapSearch, first?: ValueStreamKey): ProcessMapKeys {
  const valueStream =
    search.stream === undefined ? first : (`valueStream:${search.stream}` as ValueStreamKey);
  const streamId = valueStream?.slice("valueStream:".length);
  return {
    ...(valueStream === undefined ? {} : { valueStream }),
    ...(search.area === undefined ? {} : { area: `org:${search.area}` as OrgKey }),
    ...(search.stage === undefined || streamId === undefined
      ? {}
      : { stage: `stage:${streamId}.${search.stage}` as StageKey }),
    ...(search.process === undefined ? {} : { process: `process:${search.process}` as ProcessKey }),
  };
}

/** A department and every department below it (`partOf`, transitively). */
export function departmentsBelow(model: CompanyModel, area: OrgKey): ReadonlySet<OrgKey> {
  const result = new Set<OrgKey>([area]);
  const departments = elementsOfKind(model, "department");
  for (let grown = true; grown; ) {
    grown = false;
    for (const department of departments) {
      if (
        !result.has(department.key) &&
        department.partOf !== undefined &&
        result.has(department.partOf)
      ) {
        result.add(department.key);
        grown = true;
      }
    }
  }
  return result;
}

/**
 * The area chips of a value stream: the departments the map draws at the top of its hierarchy;
 * where that is one department above all others (a Geschäftsführung), the level below it.
 * In the stream's order (the first stage their processes stand on), then by key.
 */
export function processMapAreas(model: CompanyModel, stream: ValueStreamKey): OrgKey[] {
  const handOffs = processHandOffs(model);
  const parent = new Map<OrgKey, OrgKey | undefined>(
    elementsOfKind(model, "department").map((department) => [department.key, department.partOf]),
  );
  const first = new Map<OrgKey, number>();
  for (const process of elementsOfKind(model, "process")) {
    if (!isCoreProcess(process)) continue;
    const place = handOffs[process.key]?.places.find((entry) => entry.valueStream === stream);
    if (place === undefined) continue;
    const seen = new Set<OrgKey>();
    for (
      let key: OrgKey | undefined = process.department;
      key !== undefined && parent.has(key) && !seen.has(key);
      key = parent.get(key)
    ) {
      seen.add(key);
      first.set(key, Math.min(first.get(key) ?? Number.MAX_SAFE_INTEGER, place.order));
    }
  }
  const drawn = [...first.keys()];
  const order = (a: OrgKey, b: OrgKey) =>
    (first.get(a) ?? 0) - (first.get(b) ?? 0) || compareElementKeys(a, b);
  let level = drawn.filter((key) => {
    const up = parent.get(key);
    return up === undefined || !first.has(up) || up === key;
  });
  for (let depth = 0; level.length === 1 && depth < drawn.length; depth++) {
    const top = level[0];
    const below = drawn.filter((key) => parent.get(key) === top && key !== top);
    if (below.length === 0) break;
    level = below;
  }
  return level.sort(order);
}
