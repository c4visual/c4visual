// A tiny Order-to-Cash for the C4V-VS rules (spec 1.3, ADR-0043): three stages, the transaction
// data that flows along them, and helpers for processes placed on them.
import type { Diagnostic } from "../../../src/diagnostic";
import type { CompanyModel, ModelElement } from "../../../src/model";
import {
  masterData,
  model,
  type ProcessOptions,
  process,
  stage,
  transactionData,
  valueStream,
} from "../../builders";

/** The value stream `o2c` with the stages angebot (0), auftrag (1) and versand (2). */
export const O2C: readonly ModelElement[] = [
  valueStream("o2c", { name: "Order-to-Cash" }),
  stage("o2c.angebot", 0, { name: "Angebot" }),
  stage("o2c.auftrag", 1, { name: "Auftrag" }),
  stage("o2c.versand", 2, { name: "Versand" }),
];

/** Transaction data along the stream, a header with its line, and one master data. */
export const DATA: readonly ModelElement[] = [
  transactionData("angebot"),
  transactionData("kundenauftrag"),
  transactionData("auftragsposition", { partOf: "kundenauftrag" }),
  transactionData("lieferung"),
  masterData("kunde"),
];

/** A core process of `department` (default `vertrieb`) with one step, which may call a process. */
export function proc(
  id: string,
  options: Omit<ProcessOptions, "department" | "steps"> & {
    readonly department?: string;
    readonly reads?: readonly string[];
    readonly writes?: readonly string[];
    readonly calls?: string;
  } = {},
): ModelElement {
  const { reads, writes, calls, department, ...rest } = options;
  return process(id, {
    department: department ?? "vertrieb",
    ...rest,
    steps: [{ id: `${id}_schritt`, name: "Schritt", reads, writes, calls }],
  });
}

/** The value stream, the data and `processes` as one model. */
export function withStream(...processes: readonly ModelElement[]): CompanyModel {
  return model(...O2C, ...DATA, ...processes);
}

/** A finding as `[target, params]`, the shape the tests compare. */
export function compact(found: readonly Diagnostic[]): unknown[] {
  return found.map((diagnostic) => [diagnostic.target, diagnostic.params]);
}
