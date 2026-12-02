import { IMPORT_LIMITS, type ImportSheetKind } from "@c4visual/api-contract";
import type {
  CompanyModel,
  EditFailure,
  EditOperation,
  LandscapeKey,
  OrgKey,
} from "@c4visual/model";
import { type FailedRow, type ImportRows, importRows } from "./plan-rows";
import type { ImportWorkbook } from "./sheets";

/** A planner's refusal of one operation of a batch (the engine's `RefusedOperation`). */
export interface RefusedImportOperation {
  readonly ok: false;
  /** The index of the refused operation in the batch. */
  readonly index: number;
  readonly failure: EditFailure;
}

export interface PlanImportInput<Applied extends { readonly ok: true }> {
  /** The model the rows are matched against, the one the operations are planned on. */
  readonly model: CompanyModel;
  readonly workbook: ImportWorkbook;
  /** A CSV file's content kind; default: from its headers. */
  readonly content?: ImportSheetKind | undefined;
  /**
   * A department's import of local tools: the department (`org:<id>`) whose `local`
   * elements the rows are; `undefined` for the catalog import.
   */
  readonly department?: OrgKey | undefined;
  /**
   * The system or container of the tables sheet's rows whose System cell is empty (the
   * request's `system`).
   */
  readonly system?: LandscapeKey | undefined;
  /** Rows the Expert unticked (`rowId`). */
  readonly excluded?: ReadonlySet<string> | undefined;
  /**
   * Plans a batch on the model's files, all or nothing: the engine's `applyOperations` (the
   * server runs it in its compile pool, the CLI in process).
   */
  readonly apply: (
    operations: readonly EditOperation[],
  ) => Promise<Applied | RefusedImportOperation>;
}

/** A file's rows and, when they plan 1 to `IMPORT_LIMITS.maxOperations` operations, their plan. */
export interface PlannedImport<Applied> {
  readonly rows: ImportRows;
  /** `undefined` for 0 operations and for more than `IMPORT_LIMITS.maxOperations`. */
  readonly applied: Applied | undefined;
}

/**
 * Reads a file's rows on a model and plans their operations (ADR-0032), the one loop of the
 * server's import and `c4visual import`: the rows (`importRows`), then `apply`. A row whose
 * operation a planner refuses becomes `planner_failed`, and the rows are read and planned again
 * without it (rows that reference it are then `unknown_reference`), until a plan succeeds. No plan
 * for 0 operations or more than the limit. Writes nothing.
 *
 * @throws ImportError `invalid_import` (`no_known_headers`, `too_many_rows`)
 */
export async function planImport<Applied extends { readonly ok: true }>(
  input: PlanImportInput<Applied>,
): Promise<PlannedImport<Applied>> {
  const excluded = input.excluded ?? new Set<string>();
  const failed = new Map<string, FailedRow>();
  for (;;) {
    const rows = importRows({
      model: input.model,
      workbook: input.workbook,
      content: input.content,
      excluded,
      failed,
      department: input.department,
      system: input.system,
    });
    const count = rows.operations.length;
    if (count === 0 || count > IMPORT_LIMITS.maxOperations) return { rows, applied: undefined };
    const applied = await input.apply(rows.operations);
    if (applied.ok) return { rows, applied };
    const row = rows.rowOfOperation[applied.index];
    const operation = rows.operations[applied.index];
    // Each pass drops one more row, so this ends; a refusal without its row is a bug.
    if (row === undefined || operation === undefined || failed.has(row)) {
      throw new Error(`The import's operation ${applied.index} was refused twice`);
    }
    failed.set(row, { op: operation.op, failure: applied.failure });
  }
}
