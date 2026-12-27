import {
  compareStrings,
  type DataPath,
  type DocumentTarget,
  type EditParam,
  type FieldKey,
  type FieldValue,
  formulaOperands,
  type InterviewOperation,
  type MeasureFilter,
  type MeasureFormula,
  type NewColumn,
  type NewProcessStep,
  type NewStage,
  type OperationSummary,
  type SchemaLanding,
  type Trigger,
  type Usage,
} from "@c4visual/model";

/**
 * What an operation does, as `packages/i18n` renders it (`edit.summary.<op>`): `{ op, params }`
 * with keys and plain values, no prose (ADR-0022). The params are the operation's present fields
 * except `op`, by name, in name order:
 *
 * - strings, numbers, booleans and key lists as they are;
 * - `uses` (`Usage[]`): the target keys; `steps` (`NewProcessStep[]`): the step names;
 * - `values` (a field's code list, `FieldValue[]`): the codes;
 * - `stages` (a new value stream's, `NewStage[]`): the stage names;
 * - a document's `describes` (`DocumentTarget[]`): the keys they name, each once;
 * - `trigger`: its kind, plus `schedule` for a schedule;
 * - a measure's data links (`setMeasureField`): `time` the field its path ends at,
 *   `by` and `where` the field each path ends at, `formula` its operands (`formulaOperands`);
 * - the schema operations: a column's `maps` the field its path ends at, a new table's
 *   `columns` their physical names, `landing` its database and schema;
 * - a field set to `null` (removed) is listed in `removed`, by name.
 */
export function summarizeOperation(operation: InterviewOperation): OperationSummary {
  if (operation.op === "writeDepartmentText") {
    const lines =
      operation.text.split(/\r\n|\r|\n/).length - (/[\r\n]$/.test(operation.text) ? 1 : 0);
    return { op: operation.op, params: { path: operation.path, mode: operation.mode, lines } };
  }
  const { op, ...fields } = operation;
  const params: Record<string, EditParam> = {};
  const removed: string[] = [];
  const measure = op === "setMeasureField";
  const column = op === "addColumn" || op === "setColumnField";
  for (const [name, value] of Object.entries(fields) as [string, unknown][]) {
    if (value === undefined) continue;
    if (value === null) removed.push(name);
    else if (measure && (name === "time" || name === "by" || name === "where")) {
      params[name] = pathEnds(name, value);
    } else if (measure && name === "formula") {
      params.formula = formulaOperands(value as MeasureFormula);
    } else if (column && name === "maps") {
      params.maps = pathEnds("time", value);
    } else if (name === "columns") {
      params.columns = (value as readonly NewColumn[]).map((entry) => entry.name);
    } else if (name === "landing") {
      const landing = value as SchemaLanding;
      params.landing = [landing.database, landing.schema];
    } else if (name === "uses") {
      params.uses = (value as readonly Usage[]).map(({ target }) => target);
    } else if (name === "values") {
      params.values = (value as readonly FieldValue[]).map(({ code }) => code);
    } else if (name === "stages") {
      params.stages = (value as readonly NewStage[]).map((stage) => stage.name);
    } else if (name === "steps") {
      params.steps = (value as readonly NewProcessStep[]).map((step) => step.name);
    } else if (name === "describes") {
      params.describes = [
        ...new Set((value as readonly DocumentTarget[]).map(({ target }) => target)),
      ];
    } else if (name === "trigger") {
      const trigger = value as Trigger;
      params.trigger = trigger.kind;
      if (trigger.kind === "schedule") params.schedule = trigger.schedule;
    } else params[name] = value as EditParam;
  }
  if (removed.length > 0) params.removed = removed.sort(compareStrings);
  const sorted = Object.keys(params)
    .sort(compareStrings)
    .map((name) => [name, params[name] as EditParam] as const);
  return { op, params: Object.fromEntries(sorted) };
}

/**
 * A measure's field paths in a summary: the field each ends at, the one the reader
 * knows (`time` one key, `by` and `where` one key per item, in order).
 */
function pathEnds(name: "time" | "by" | "where", value: unknown): EditParam {
  const end = (path: DataPath): FieldKey => path[path.length - 1] as FieldKey;
  if (name === "time") return end(value as DataPath);
  if (name === "by") return (value as readonly DataPath[]).map(end);
  return (value as readonly MeasureFilter[]).map(({ path }) => end(path));
}
