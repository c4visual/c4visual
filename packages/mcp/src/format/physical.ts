/**
 * Shared pieces of the physical read tools (ADR-0013 update 2026-11-29,
 * ADR-0042): the physical names of schemas, tables and columns (as written and as the schema's
 * dialect writes them in SQL), the stored tables and columns of `semanticModel`'s physical layer,
 * column lineage and join paths in their compact output form. Plain functions of the model, no
 * clock (invariant 2); they read `@c4visual/model`'s analyses, never `views`.
 */

import {
  type ColumnLineage,
  type CompanyModel,
  compareElementKeys,
  type FieldKey,
  type HeaderJoin,
  type JoinBlock,
  type JoinPath,
  type JoinStep,
  type ModelElement,
  type PhysicalSchema,
  quoteIdentifier,
  type SchemaKey,
  type SqlDialect,
  type StoredColumn,
  type StoredTable,
  schemaDialect,
} from "@c4visual/model";

/** The schema a schema, table or column belongs to; `undefined` when a parent is missing. */
export function schemaOf(model: CompanyModel, element: ModelElement): PhysicalSchema | undefined {
  let current: ModelElement | undefined = element;
  // A column's table's schema at most two parents up.
  for (let steps = 0; steps < 3 && current !== undefined; steps++) {
    if (current.kind === "schema") return current;
    if (current.kind !== "table" && current.kind !== "column") return undefined;
    current = model.elements[current.parent];
  }
  return undefined;
}

/** The dialect in effect for a schema, table or column (`schemaDialect` of its schema). */
export function dialectOf(model: CompanyModel, element: ModelElement): SqlDialect | undefined {
  const schema = schemaOf(model, element);
  return schema === undefined ? undefined : schemaDialect(model, schema);
}

/**
 * The physical names from the database to `element`: the schema's `database` when it states
 * one, the schema, the table, the column (`["ERPDB","dbo","RECHNUNGSPOS","NETTO"]`); `undefined`
 * for another kind or a missing parent.
 */
function physicalParts(model: CompanyModel, element: ModelElement): string[] | undefined {
  const names: string[] = [];
  let current: ModelElement | undefined = element;
  for (let steps = 0; steps < 3 && current !== undefined; steps++) {
    if (current.kind === "schema") {
      return [
        ...(current.database === undefined ? [] : [current.database]),
        current.name,
        ...names,
      ];
    }
    if (current.kind !== "table" && current.kind !== "column") return undefined;
    names.unshift(current.name);
    current = model.elements[current.parent];
  }
  return undefined;
}

/**
 * The qualified physical name as written, joined with `.` (`ERPDB.dbo.RECHNUNGSPOS.NETTO`), as
 * the editor's hover shows it; `undefined` for another kind or a missing parent.
 */
export function physicalName(model: CompanyModel, element: ModelElement): string | undefined {
  return physicalParts(model, element)?.join(".");
}

/**
 * The qualified physical name as the schema's dialect writes it in SQL (`quoteIdentifier` per
 * part: `ERPDB.dbo.[ORDER]`); `undefined` without a dialect (C4V-SRC-020: no SQL text).
 */
export function sqlName(model: CompanyModel, element: ModelElement): string | undefined {
  const dialect = dialectOf(model, element);
  if (dialect === undefined) return undefined;
  return physicalParts(model, element)
    ?.map((part) => quoteIdentifier(part, dialect) as string)
    .join(".");
}

/** `physicalName` and `sqlName` of a key, as output fields; empty for a key that is no element. */
export function namesOfPhysical(model: CompanyModel, key: SchemaKey) {
  const element = model.elements[key];
  if (element === undefined) return {};
  const physical = physicalName(model, element);
  const sql = sqlName(model, element);
  return {
    ...(physical === undefined ? {} : { physicalName: physical }),
    ...(sql === undefined ? {} : { sql }),
  };
}

/** A stored table (`StoredTable`) with its physical names. */
export function storedTableOutput(model: CompanyModel, stored: StoredTable) {
  return {
    table: stored.table,
    ...namesOfPhysical(model, stored.table),
    ...(stored.system === undefined ? {} : { system: stored.system }),
    role: stored.role,
    ...(stored.leading ? { leading: true as const } : {}),
  };
}

/** A stored column (`StoredColumn`) with its physical names and datatype. */
export function storedColumnOutput(model: CompanyModel, stored: StoredColumn) {
  const column = model.elements[stored.column];
  const datatype = column?.kind === "column" ? column.datatype : undefined;
  return {
    column: stored.column,
    ...namesOfPhysical(model, stored.column),
    table: stored.table,
    ...(datatype === undefined ? {} : { datatype }),
    ...(stored.system === undefined ? {} : { system: stored.system }),
    role: stored.role,
    ...(stored.leading ? { leading: true as const } : {}),
  };
}

/** A DWH column's lineage (`ColumnLineage`), without empty lists and `false` flags. */
export function columnLineageOutput(lineage: ColumnLineage) {
  return {
    column: lineage.column,
    table: lineage.table,
    field: lineage.field,
    ...(lineage.sources.length === 0 ? {} : { sources: lineage.sources }),
    ...(lineage.ambiguous ? { ambiguous: true as const } : {}),
    ...(lineage.origins.length === 0 ? {} : { origins: lineage.origins }),
  };
}

/** A join step (`JoinStep`) as the tools answer it: `history` without absent parts. */
export function joinStepOutput(step: JoinStep) {
  return {
    kind: step.kind,
    from: step.from,
    fromAlias: step.fromAlias,
    to: step.to,
    alias: step.alias,
    pairs: step.pairs.map((pair) => ({
      from: pair.from,
      to: pair.to,
      ...(pair.field === undefined ? {} : { field: pair.field }),
    })),
    ...(step.history === undefined ? {} : { history: { ...step.history } }),
    ...(step.fragment === undefined ? {} : { fragment: step.fragment }),
  };
}

/** Where a join path stands: `derivable: true`, or why not (`blocked`, the `missing` key fields). */
function derivation(path: {
  readonly derivable: boolean;
  readonly blocked?: JoinBlock;
  readonly missing: readonly FieldKey[];
}) {
  return path.derivable
    ? { derivable: true as const }
    : {
        ...(path.blocked === undefined ? {} : { blocked: path.blocked }),
        ...(path.missing.length === 0 ? {} : { missing: path.missing }),
      };
}

/** A join path in full (`get_join_path`): every step with its column pairs and fragment. */
export function joinPathOutput(path: JoinPath) {
  return {
    role: path.role,
    dimension: path.target,
    factTable: path.factTable,
    ...(path.system === undefined ? {} : { system: path.system }),
    layer: path.layer,
    ...(path.table === undefined ? {} : { table: path.table }),
    ...derivation(path),
    ...(path.dialect === undefined ? {} : { dialect: path.dialect }),
    steps: path.steps.map(joinStepOutput),
  };
}

/**
 * A join path in short (`get_fact`, `explain_measure`): where it goes and its `ON` fragments in
 * step order; `get_join_path` has the column pairs and the validity condition's columns.
 */
export function joinSummaryOutput(path: JoinPath) {
  const fragments = path.steps
    .map((step) => step.fragment)
    .filter((fragment): fragment is string => fragment !== undefined);
  return {
    role: path.role,
    dimension: path.target,
    factTable: path.factTable,
    ...(path.system === undefined ? {} : { system: path.system }),
    layer: path.layer,
    ...(path.table === undefined ? {} : { table: path.table }),
    ...derivation(path),
    ...(fragments.length === 0 ? {} : { fragments }),
  };
}

/** A line table's join to a header table (`HeaderJoin`). */
export function headerJoinOutput(join: HeaderJoin) {
  return {
    header: join.header,
    factTable: join.factTable,
    headerTable: join.headerTable,
    ...(join.system === undefined ? {} : { system: join.system }),
    layer: join.layer,
    ...derivation(join),
    ...(join.dialect === undefined ? {} : { dialect: join.dialect }),
    step: joinStepOutput(join.step),
  };
}

/** The tables a join answer names (fact, header and dimension tables), each once, by key. */
export function joinTables(
  model: CompanyModel,
  paths: readonly JoinPath[],
  headers: readonly HeaderJoin[] = [],
) {
  const keys = new Set<SchemaKey>();
  for (const path of paths) {
    keys.add(path.factTable);
    for (const step of path.steps) {
      keys.add(step.from);
      keys.add(step.to);
    }
  }
  for (const join of headers) {
    keys.add(join.factTable);
    keys.add(join.headerTable);
  }
  return [...keys]
    .sort(compareElementKeys)
    .map((table) => ({ table, ...namesOfPhysical(model, table) }));
}

/** The most join summaries `get_fact` and `explain_measure` list; get_join_path pages the rest. */
export const MAX_JOIN_SUMMARIES = 50;

/** At most `MAX_JOIN_SUMMARIES` join summaries, and how many are left out. */
export function joinSummaries(paths: readonly JoinPath[]) {
  const shown = paths.slice(0, MAX_JOIN_SUMMARIES);
  return {
    ...(shown.length === 0 ? {} : { joins: shown.map(joinSummaryOutput) }),
    ...(paths.length > shown.length ? { moreJoins: paths.length - shown.length } : {}),
  };
}
