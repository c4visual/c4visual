import { z } from "zod";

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
