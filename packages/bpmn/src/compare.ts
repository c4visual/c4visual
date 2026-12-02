/**
 * Code-unit order for BPMN ids and paths: deterministic across runtimes and locales (never
 * `localeCompare`).
 */
export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
