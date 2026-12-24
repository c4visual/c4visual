/**
 * Code-unit order for BPMN ids and paths: deterministic across runtimes and locales (never
 * `localeCompare`).
 */
export { compareStrings as compareIds } from "@c4visual/model";
