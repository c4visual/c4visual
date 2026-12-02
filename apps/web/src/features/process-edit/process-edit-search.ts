import { z } from "zod";

/**
 * Search params of `/r/$ref/process/$id/edit`: the BPMN element to select and scroll to
 * (`?task=Task_Auftrag`), so a BPMN task deep-links into the editor. An invalid value is dropped,
 * so old or hand-made links still open the page.
 */
export const ProcessEditSearch = z.object({
  task: z.string().min(1).max(256).optional().catch(undefined),
});

export type ProcessEditSearch = z.infer<typeof ProcessEditSearch>;

/**
 * `validateSearch` of the route. An invalid value stays in the result as `undefined`: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseProcessEditSearch(search: Record<string, unknown>): ProcessEditSearch {
  return ProcessEditSearch.parse(search);
}
