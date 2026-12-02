import type { ElementKey } from "@c4visual/model";
import type {
  CapabilityHeatmapRequest,
  LandscapeRequest,
  MasterDataMapRequest,
  ProcessJourneyRequest,
} from "@c4visual/views";

/** A landscape request with defaults: L0, grouped by department, Key user, no filters, `main`. */
export function landscape(
  overrides: Partial<Omit<LandscapeRequest, "type">> = {},
): LandscapeRequest {
  return {
    type: "landscape",
    level: "L0",
    grouping: "department",
    audience: "keyUser",
    filters: {},
    ref: "main",
    ...overrides,
  };
}

/** A process journey request for `focus` (Key user, `main`). */
export function journey(
  focus: ElementKey,
  overrides: Partial<Omit<ProcessJourneyRequest, "type">> = {},
): ProcessJourneyRequest {
  return {
    type: "processJourney",
    focus,
    audience: "keyUser",
    filters: {},
    ref: "main",
    ...overrides,
  };
}

/** A Stammdaten map request (Key user, `main`, no focus unless given). */
export function masterDataMap(
  overrides: Partial<Omit<MasterDataMapRequest, "type">> = {},
): MasterDataMapRequest {
  return { type: "masterDataMap", audience: "keyUser", filters: {}, ref: "main", ...overrides };
}

/** A capability heatmap request (Management, coloured by coverage, `main`). */
export function heatmap(
  overrides: Partial<Omit<CapabilityHeatmapRequest, "type">> = {},
): CapabilityHeatmapRequest {
  return {
    type: "capabilityHeatmap",
    audience: "management",
    filters: {},
    ref: "main",
    ...overrides,
  };
}
