// What the KPI and report planner tests share: the example's `.c4v` files, a plan that
// throws on a refusal, and the measure or report as the builder reads it.

import { readdirSync, readFileSync } from "node:fs";
import type { EditOperation, Measure, MeasureKey, Report, ReportKey } from "@c4visual/model";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  planOperation,
} from "../src/index.js";
import type { SyncPlan } from "./edit-helpers.js";

const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);

/** The example's `.c4v` files by workspace path (the planners read no `.bpmn`). */
export const example: Readonly<Record<string, string>> = Object.fromEntries(
  readdirSync(workspace, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".c4v"))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
);

export const GESCHAEFTSFUEHRUNG = "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v";
export const EINKAUF = "departments/einkauf/einkauf.c4v";
export const PRODUKTION = "departments/produktion/produktion.c4v";
export const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

/** A plan of one operation; throws on a refusal. */
export function planned(operation: EditOperation): SyncPlan {
  return (linked) => {
    const result = planOperation(linked, operation);
    if (isEditFailure(result)) {
      throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
    }
    return result;
  };
}

/** The measure as the builder reads it. */
export function measureOf(linked: LinkedWorkspace, key: MeasureKey): Measure {
  for (const partial of buildPartialModels(linked)) {
    const element = partial.elements.find((candidate) => candidate.key === key);
    if (element?.kind === "measure") return element;
  }
  throw new Error(`no measure ${key}`);
}

/** The report as the builder reads it. */
export function reportOf(linked: LinkedWorkspace, key: ReportKey): Report {
  for (const partial of buildPartialModels(linked)) {
    const element = partial.elements.find((candidate) => candidate.key === key);
    if (element?.kind === "report") return element;
  }
  throw new Error(`no report ${key}`);
}
