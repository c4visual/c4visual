import { INSTRUCTION_WARNINGS } from "@c4visual/model";
import { z } from "zod";
import { IsoDateTime } from "./primitives";

/**
 * The areas an admin can switch off for the whole company (ADR-0055). Tidiness in the app and no security: no route refuses anything because an area is
 * off. What the others rest on (landscape, processes, instructions, Stammdaten, Architektur, review, findings) is none of them. Append only.
 */
export const AREAS = [
  "valueStreams",
  "kpis",
  "capabilities",
  "processComments",
  "knowledge",
] as const;

export const Area = z.enum(AREAS);

export type Area = z.infer<typeof Area>;

/** The areas with a switch: those of which everything can be hidden in the app. The page does not name the others, and they are on. */
export const SWITCHABLE_AREAS = [
  "valueStreams",
  "kpis",
  "capabilities",
  "processComments",
  "knowledge",
] as const satisfies readonly Area[];

/** What there is of an area, for whoever is about to switch it off: on `main`, or in the database. */
export const AREA_COUNTS = [
  "valueStreams",
  "stages",
  "measures",
  "reports",
  "capabilities",
  "comments",
  "openComments",
  "sources",
  "pages",
] as const;

export const AreaCount = z.enum(AREA_COUNTS);

export type AreaCount = z.infer<typeof AreaCount>;

export const AreaState = z.object({
  area: Area,
  on: z.boolean(),
  /** Since when it is off. */
  offSince: IsoDateTime.nullable(),
  /** `null`: `main` cannot be read. */
  counts: z.partialRecord(AreaCount, z.int().nonnegative()).nullable(),
});

export type AreaState = z.infer<typeof AreaState>;

export const AreasResponse = z.object({
  /** Those of `SWITCHABLE_AREAS`, in its order. */
  areas: z.array(AreaState),
  /** Who is warned about missing work instructions: a switch of its own, which the page names (ADR-0050). `null`: `main` cannot be read. */
  instructionWarnings: z.enum(INSTRUCTION_WARNINGS).nullable(),
});

export type AreasResponse = z.infer<typeof AreasResponse>;

export const AreaParams = z.strictObject({ area: Area });

export const SwitchAreaRequest = z.strictObject({ on: z.boolean() });

export type SwitchAreaRequest = z.infer<typeof SwitchAreaRequest>;
