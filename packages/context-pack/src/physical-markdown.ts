/**
 * The Markdown of a physical chunk (`physical.ts`): the chunk's lines, then per table
 * its FROM and JOIN lines as one SQL block (or, without a dialect, the column pairs), its columns,
 * its date columns and its KPIs' aggregate expressions and WHERE fragments. Names and keys as in
 * every chunk; SQL text only where the data carries it.
 */

import type { FieldKey } from "@c4visual/model";
import type {
  PhysicalAliasData,
  PhysicalColumnData,
  PhysicalData,
  PhysicalJoinData,
  PhysicalMeasureData,
  PhysicalStepData,
  PhysicalTableData,
} from "./physical";
import {
  block,
  code,
  dimensionText,
  inline,
  interpolate,
  item,
  oneLine,
  path,
  type Render,
  ref,
  refs,
  textList,
} from "./render";

/** The lines of a physical chunk after its heading and key. */
export function physicalLines(render: Render, data: PhysicalData): string[] {
  const { texts } = render;
  const monthKey = `m${String(data.fiscalYearStart).padStart(2, "0")}`;
  const month = Object.hasOwn(texts.month, monthKey)
    ? texts.month[monthKey as keyof typeof texts.month]
    : String(data.fiscalYearStart);
  const lines = [
    item(texts.label.fact, ref(render, data.fact)),
    item(texts.physical.system, ref(render, data.system)),
    ...(data.grain === undefined ? [] : [item(texts.label.grain, inline(data.grain))]),
    item(texts.label.keyFields, refs(render, data.keyFields)),
    item(texts.label.currency, data.currency),
    item(texts.label.fiscalYearStart, month),
    ...(data.dwh === undefined ? [] : [item(texts.physical.preferDwh, refs(render, data.dwh))]),
    ...textList(texts.label.caveats, data.caveats),
    ...(data.truncated === true ? [item(texts.label.caveats, texts.physical.truncated)] : []),
  ];
  for (const table of data.tables) lines.push("", ...tableLines(render, table));
  return lines;
}

function tableLines(render: Render, table: PhysicalTableData): string[] {
  const { texts, enums } = render;
  const lines = [
    `### ${ref(render, table.table)} · ${enums.tableRole[table.role]}`,
    "",
    item(
      texts.physical.dialect,
      table.dialect === undefined ? texts.physical.noDialect : enums.dialect[table.dialect],
    ),
    ...(table.dbt === undefined ? [] : [item(texts.physical.dbt, code(table.dbt))]),
    ...(table.loadsFrom === undefined
      ? []
      : [item(texts.physical.loadsFrom, refs(render, table.loadsFrom))]),
    ...textList(texts.label.caveats, table.caveats),
    ...(table.truncated === true ? [item(texts.label.caveats, texts.physical.truncated)] : []),
    "",
  ];
  const fact = table.from[0] as PhysicalAliasData;
  if (fact.sql !== undefined) lines.push(...sqlBlock(render, table, fact));
  else lines.push(...pairLines(render, table, fact));
  if (table.joins.some((line) => line.derivable === true)) {
    lines.push("", item(texts.label.caveats, texts.physical.leftJoin));
  }
  lines.push("", `**${texts.physical.columns}**`, "");
  for (const entry of table.from) lines.push(...aliasLines(render, entry));
  if (table.timeColumns !== undefined) {
    lines.push(
      "",
      item(
        texts.physical.timeColumns,
        table.timeColumns
          .map((time) => {
            const column =
              time.column === undefined || time.alias === undefined
                ? texts.physical.notDerivable
                : columnRef(table, time.alias, time.column);
            return `${path(render, time.role)}: ${column}`;
          })
          .join("; "),
      ),
    );
  }
  if (table.measures !== undefined) {
    lines.push("", `**${texts.label.measures}**`, "");
    for (const measure of table.measures) lines.push(...measureLines(render, table, measure));
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// FROM and JOIN

/**
 * The FROM and JOIN lines as one SQL block; a line that is not derivable is a comment. Comments
 * set keys and column names without code spans (`inline`), so names stand as written.
 */
function sqlBlock(render: Render, table: PhysicalTableData, fact: PhysicalAliasData): string[] {
  const comments: Render = { ...render, span: inline };
  const sql = [`FROM ${fact.sql} f`];
  for (const line of table.joins) {
    const comment = lineComment(comments, line);
    if (line.derivable !== true) {
      sql.push(`-- ${comment}: ${blockedText(comments, line)}`);
      continue;
    }
    const steps = line.steps ?? [];
    if (steps.length === 0) sql.push(`-- ${comment}`);
    steps.forEach((step, at) => {
      const tail = at === steps.length - 1 ? ` -- ${comment}` : "";
      const target = table.from.find((entry) => entry.alias === step.alias);
      if (step.on === undefined || target?.sql === undefined) {
        sql.push(
          `-- ${target?.physicalName.join(".") ?? step.to} ${step.alias}: ${pairText(table, step, inline)}${tail}`,
        );
      } else {
        sql.push(`LEFT JOIN ${target.sql} ${step.alias} ${step.on}${tail}`);
      }
    });
  }
  return fenced(sql);
}

/** Without a dialect: the tables and their column pairs, no SQL text (C4V-SRC-020). */
function pairLines(render: Render, table: PhysicalTableData, fact: PhysicalAliasData): string[] {
  const { texts } = render;
  const lines = [
    item(
      texts.label.fact,
      `${code(fact.physicalName.join("."))} ${interpolate(texts.physical.alias, { alias: code("f") })}`,
    ),
  ];
  if (table.joins.length === 0) return lines;
  lines.push("", `**${texts.physical.joins}**`, "");
  for (const line of table.joins) {
    const head = lineComment(render, line);
    if (line.derivable !== true) {
      lines.push(`- ${head}: ${blockedText(render, line)}`);
      continue;
    }
    const steps = (line.steps ?? []).map((step) => {
      const target = table.from.find((entry) => entry.alias === step.alias);
      const name = code(target?.physicalName.join(".") ?? step.to);
      const history = historyText(render, table, step);
      return `${name} ${interpolate(texts.physical.alias, { alias: code(step.alias) })}: ${pairText(table, step)}${history === undefined ? "" : `; ${history}`}`;
    });
    lines.push(`- ${head}${steps.length === 0 ? "" : `: ${steps.join("; ")}`}`);
  }
  return lines;
}

/** What a line joins, in words: the header, or the role and its dimension. */
function lineComment(render: Render, line: PhysicalJoinData): string {
  const { texts, enums } = render;
  if (line.kind === "header") {
    return interpolate(texts.physical.header, { header: ref(render, line.header as string) });
  }
  const target =
    line.target === "date" ? enums.tableKind.date : dimensionText(render, line.target as string);
  const alternative = line.alternative === true ? ` (${texts.physical.alternative})` : "";
  return `${path(render, line.role ?? [])} → ${target}${alternative}`;
}

function blockedText(render: Render, line: PhysicalJoinData): string {
  const { blocked } = render.texts.physical;
  const reason = line.blocked ?? "missingPair";
  return interpolate(blocked[reason], {
    fields: refs(render, (line.missing ?? []) as FieldKey[]),
  });
}

/** The column pairs of a step: `f.KUNDEN_NR` = `d1.ACCOUNT_NO` (physical names as written). */
function pairText(
  table: PhysicalTableData,
  step: PhysicalStepData,
  span: (text: string) => string = code,
): string {
  return step.pairs
    .map(
      (pair) =>
        `${columnRef(table, step.fromAlias, pair.from, span)} = ${columnRef(table, step.alias, pair.to, span)}`,
    )
    .join(", ");
}

/** The validity condition in words, for a FROM without SQL text. */
function historyText(
  render: Render,
  table: PhysicalTableData,
  step: PhysicalStepData,
): string | undefined {
  const history = step.history;
  if (history === undefined) return undefined;
  const { texts } = render;
  if (history.kind === "current") {
    return interpolate(texts.physical.history.current, {
      current: columnRef(table, step.alias, history.current),
    });
  }
  return interpolate(texts.physical.history.validity, {
    date: columnRef(table, history.factAlias ?? "f", history.factDate),
    from: columnRef(table, step.alias, history.from),
    to: columnRef(table, step.alias, history.to),
  });
}

/** `` `alias.NAME` `` of a column of the FROM: its SQL name, else its physical name. */
function columnRef(
  table: PhysicalTableData,
  alias: string,
  key: string | undefined,
  span: (text: string) => string = code,
): string {
  const entry = table.from.find((candidate) => candidate.alias === alias);
  const column = entry?.columns.find((candidate) => candidate.column === key);
  if (column === undefined) return span(key ?? "");
  return span(`${alias}.${column.sql ?? column.name}`);
}

/**
 * An SQL block whose fence is longer than any backtick run inside it; a line break in a line
 * becomes a space. Both in linear time: the runs are counted in a loop (a spread of every run
 * overflows the call's arguments), each run of white space is matched once (`oneLine`).
 */
function fenced(lines: readonly string[]): string[] {
  const body = lines.map(oneLine);
  let longest = 0;
  for (const line of body) {
    let run = 0;
    for (let index = 0; index < line.length; index += 1) {
      run = line.charCodeAt(index) === 96 ? run + 1 : 0;
      if (run > longest) longest = run;
    }
  }
  const fence = "`".repeat(Math.max(3, longest + 1));
  return [`${fence}sql`, ...body, fence];
}

// ---------------------------------------------------------------------------------------------
// Columns

function aliasLines(render: Render, entry: PhysicalAliasData): string[] {
  const { texts } = render;
  const lines = [
    `- ${code(entry.alias)}: ${ref(render, entry.table)}${entry.sql === undefined ? "" : ` ${code(entry.sql)}`}`,
  ];
  for (const column of entry.columns) lines.push(...columnLines(render, entry, column));
  if (entry.truncated === true) lines.push(`  - ${texts.physical.truncated}`);
  return lines;
}

function columnLines(
  render: Render,
  entry: PhysicalAliasData,
  column: PhysicalColumnData,
): string[] {
  const { texts, enums } = render;
  const facts = [
    ...(column.datatype === undefined ? [] : [code(column.datatype)]),
    ...(column.key === true ? [texts.physical.key] : []),
    ...(column.surrogate === true ? [texts.physical.surrogate] : []),
    ...(column.history === undefined ? [] : [enums.history[column.history]]),
    ...(column.references === undefined
      ? []
      : [interpolate(texts.field.references, { target: ref(render, column.references) })]),
    ...(column.role === undefined
      ? []
      : [interpolate(texts.physical.role, { path: path(render, column.role) })]),
    ...(column.maps === undefined ? [] : [path(render, column.maps)]),
    ...(column.type === undefined ? [] : [enums.fieldType[column.type]]),
    ...(column.unit === undefined
      ? []
      : [interpolate(texts.field.unit, { unit: inline(column.unit) })]),
    ...(column.unitField === undefined
      ? []
      : [interpolate(texts.field.unitField, { field: ref(render, column.unitField) })]),
  ];
  const name = code(`${entry.alias}.${column.sql ?? column.name}`);
  const lines = [
    `  - ${name} (${code(column.column)})${facts.map((fact) => ` · ${fact}`).join("")}`,
  ];
  lines.push(
    ...block(column.description)
      .filter((line) => line !== "")
      .map((line) => `    ${line}`),
  );
  if (column.values !== undefined) {
    const values = column.values.map((value) =>
      value.label === undefined ? code(value.code) : `${code(value.code)} ${inline(value.label)}`,
    );
    lines.push(`    - ${texts.label.values}: ${values.join(", ")}`);
  }
  for (const caveat of column.caveats ?? []) {
    lines.push(`    - ${texts.label.caveats}: ${inline(caveat)}`);
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// KPIs

function measureLines(
  render: Render,
  table: PhysicalTableData,
  measure: PhysicalMeasureData,
): string[] {
  const { texts, enums } = render;
  const head = `- ${ref(render, measure.measure)}`;
  const additivity =
    measure.additivity === undefined ? [] : [`  - ${texts.additivity[measure.additivity]}`];
  const overTime =
    measure.overTime === undefined
      ? []
      : [`  - ${texts.label.overTime}: ${enums.overTimeAggregation[measure.overTime]}`];
  if (measure.derivable !== true) {
    const { blocked } = texts.physical;
    const reason = measure.blocked ?? "field";
    const filter = measure.where?.find((entry) => entry.column === undefined);
    const text = interpolate(blocked[reason], {
      field:
        measure.column === undefined
          ? code(table.table)
          : columnRef(table, measure.alias ?? "f", measure.column),
      path: path(render, reason === "time" ? (measure.time?.path ?? []) : (filter?.path ?? [])),
    });
    return [`${head}: ${text}`, ...additivity, ...overTime];
  }
  const aggregation =
    measure.expression !== undefined
      ? code(measure.expression)
      : `${measure.aggregation === undefined ? "" : enums.measureAggregation[measure.aggregation]}${
          measure.column === undefined || measure.alias === undefined
            ? ""
            : ` ${columnRef(table, measure.alias, measure.column)}`
        }`;
  const time =
    measure.time?.column === undefined || measure.time.alias === undefined
      ? ""
      : ` · ${interpolate(texts.physical.timeColumn, { column: columnRef(table, measure.time.alias, measure.time.column) })}`;
  const lines = [`${head}: ${aggregation}${time}`];
  const where = measure.where ?? [];
  if (where.length > 0) {
    if (where.every((filter) => filter.sql !== undefined)) {
      lines.push(`  - ${code(`WHERE ${where.map((filter) => filter.sql).join(" AND ")}`)}`);
    } else {
      for (const filter of where) {
        const column =
          filter.column === undefined || filter.alias === undefined
            ? ""
            : ` (${columnRef(table, filter.alias, filter.column)})`;
        lines.push(
          `  - ${texts.label.filters}: ${path(render, filter.path)}${column} ${enums.filterOperator[filter.operator]} ${filter.values.map(code).join(", ")}`,
        );
      }
    }
  }
  return [...lines, ...additivity, ...overTime];
}
