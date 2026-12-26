// AST → model builder (spec §14 step 3): one `PartialModel` per linked `.c4v` file, every element
// with its provenance. The merge (`@c4visual/model`) unites the partial models; rules and analyses
// run on the merged model. Pure and deterministic: no IO, no clock, no randomness.

import {
  type Actor,
  ASSET_KINDS,
  type Asset,
  type AttributeGroup,
  CATALOG_DOCUMENT_KINDS,
  type Capability,
  type CapabilityKey,
  type CommonAttributes,
  type Company,
  type Component,
  type Container,
  type DataField,
  type DataKey,
  type DataPath,
  DEPARTMENT_DOCUMENT_KINDS,
  type Department,
  type DepartmentContribution,
  type DepartmentFields,
  type DocumentTarget,
  defaultAssetLevel,
  defaultSystemLevel,
  type ElementKey,
  FIELD_TYPES,
  type FieldKey,
  type FieldValue,
  type FilterOperator,
  type FormulaOperator,
  type GroupFields,
  HISTORY_ROLES,
  type Interface,
  ISA_LEVELS,
  type IsaLevel,
  isElementKey,
  type LegalEntity,
  type MasterData,
  MEASURE_AGGREGATIONS,
  MEASURE_DIRECTIONS,
  type Measure,
  type MeasureFilter,
  type MeasureFormula,
  type ModelDocument,
  type ModelElement,
  type Module,
  type Namespace,
  type OrgDimension,
  type OrgKey,
  OVER_TIME_AGGREGATIONS,
  type PartialModel,
  type PerformerKey,
  type PhysicalColumn,
  type PhysicalSchema,
  type PhysicalTable,
  PROCESS_CATEGORIES,
  type Process,
  type ProcessLane,
  type ProcessStep,
  type PropertyScale,
  type Provenance,
  type Relationship,
  type Report,
  type Role,
  type Site,
  SNAPSHOT_KINDS,
  type SourceRange,
  SQL_DIALECTS,
  type Stage,
  type System,
  TABLE_KINDS,
  TRIGGER_KINDS,
  type TransactionData,
  type Trigger,
  type Usage,
  type ValueStream,
  type ValueStreamTarget,
  type Zone,
} from "@c4visual/model";
import { type AstNode, type CstNode, CstUtils, GrammarUtils, type Reference } from "langium";
import * as ast from "./generated/ast.js";
import type { LinkedWorkspace } from "./link.js";
import {
  compareStrings,
  elementKeyOf,
  enclosingDepartment,
  isIdentifier,
  isLocalDeclaration,
  referenceKey,
  scopingDepartment,
} from "./names.js";
import type { ParsedFile } from "./parse.js";
import { recoveredNames } from "./recovered-names.js";
import { sourceFileArea } from "./source-files.js";

/**
 * Builds the partial model of every file of a linked workspace (spec §14 step 3), sorted by file
 * path. The input is the result of `linkWorkspace`; its diagnostics are not repeated here.
 */
export function buildPartialModels(
  workspace: Pick<LinkedWorkspace, "files">,
): readonly PartialModel[] {
  return [...workspace.files]
    .sort((a, b) => compareStrings(a.file, b.file))
    .map((file) => buildPartialModel(file));
}

/**
 * Builds the partial model of one `.c4v` file: its declarations as model elements in source order
 * (a declaration before its parts), and its nameless department blocks as contributions. See
 * `packages/dsl/CLAUDE.md` ("Model builder") for references, syntax errors, repeated statements,
 * value sets and defaults.
 *
 * The file must come from `linkWorkspace`, so that references are resolved; a single file is
 * linked with `linkWorkspace([[path, text]])`. The builder reports no diagnostics.
 */
export function buildPartialModel(file: Pick<ParsedFile, "file" | "ast">): PartialModel {
  const area = sourceFileArea(file.file);
  const context: BuildContext = {
    file: file.file,
    recovered: recoveredNames(file.ast),
    ...(area.area === "department" && isIdentifier(area.department)
      ? { folder: `org:${area.department}` as const }
      : {}),
  };
  const elements: ModelElement[] = [];
  const contributions: DepartmentContribution[] = [];
  const scales: PropertyScale[] = [];
  for (const declaration of file.ast.declarations) {
    if (ast.isPropertyScale(declaration)) {
      const scale = area.area === "catalog" ? propertyScale(context, declaration) : undefined;
      if (scale !== undefined) scales.push(scale);
      continue;
    }
    if (!ast.isDepartment(declaration)) {
      elements.push(...catalogDeclaration(context, declaration));
      continue;
    }
    const built = department(context, declaration);
    elements.push(...built.elements);
    if (built.contribution !== undefined) contributions.push(built.contribution);
  }
  return {
    file: file.file,
    elements: elements.sort((a, b) => compareRanges(a.provenance.range, b.provenance.range)),
    contributions,
    ...(scales.length === 0 ? {} : { propertyScales: scales }),
  };
}

interface BuildContext {
  /** Workspace-relative POSIX path of the file. */
  readonly file: string;
  /** The department of the folder `departments/<id>/` holding the file. */
  readonly folder?: OrgKey;
  /**
   * True for a declaration, step or lane whose identifier error recovery made up (a fragment of
   * the written word, or the word behind a skipped token): it is left out with everything inside
   * it, like one without an identifier (`recoveredNames`).
   */
  readonly recovered: (node: AstNode, property?: string) => boolean;
}

/** A keyed declaration as far as the shared pieces need it. */
type DeclarationNode = ast.CatalogDeclaration | ast.Department | KeyedPart;
type KeyedPart =
  | ast.LegalEntity
  | ast.Site
  | ast.Module
  | ast.Container
  | ast.Component
  | ast.AttributeGroup
  | ast.Role
  | ast.Process
  | ast.Measure
  | ast.Report
  | ast.DataField
  | ast.Table
  | ast.Column
  | ast.Stage;

// ---------------------------------------------------------------------------------------------
// Declarations

/** A catalog declaration (or a `local` one) with its parts. */
function catalogDeclaration(
  context: BuildContext,
  node: ast.CatalogDeclaration,
): readonly ModelElement[] {
  switch (node.$type) {
    case "Company":
      return company(context, node);
    case "Actor":
      return actor(context, node);
    case "System":
      return system(context, node);
    case "MasterData":
      return masterData(context, node);
    case "TransactionData":
      return transactionData(context, node);
    case "Interface":
      return iface(context, node);
    case "Capability":
      return capability(context, node, undefined);
    case "Zone":
      return zone(context, node);
    case "Asset":
      return asset(context, node);
    case "Schema":
      return schema(context, node);
    case "ValueStream":
      return valueStream(context, node);
    case "Document":
      return documentElement(context, node, undefined);
  }
}

/**
 * A `propertyScale` of a catalog file (spec §5): its values from lowest to highest. One in a
 * department file is C4V-FILE-002 and does not count. Without a property key (a syntax error)
 * there is nothing to declare.
 */
function propertyScale(context: BuildContext, node: ast.PropertyScale): PropertyScale | undefined {
  const cst = node.$cstNode;
  if (cst === undefined || typeof node.property !== "string" || node.property === "") {
    return undefined;
  }
  if (context.recovered(node, "property")) return undefined;
  const key = GrammarUtils.findNodeForProperty(cst, "property") ?? cst;
  return {
    property: node.property,
    values: strings(node.values),
    provenance: {
      file: context.file,
      range: copyRange(cst.range),
      selectionRange: copyRange(key.range),
    },
  };
}

// org (spec §6, §12) ---------------------------------------------------------------------------

function company(context: BuildContext, node: ast.Company): ModelElement[] {
  const base = elementBase(context, node, "org");
  if (base === undefined) return [];
  return [
    compact<Company>({ kind: "company", ...base }),
    ...node.legalEntities.flatMap((entity) => {
      const entityBase = elementBase(context, entity, "org");
      return entityBase === undefined
        ? []
        : [compact<LegalEntity>({ kind: "legalEntity", ...entityBase })];
    }),
    ...node.sites.flatMap((site) => {
      const siteBase = elementBase(context, site, "org");
      if (siteBase === undefined) return [];
      return [
        compact<Site>({
          kind: "site",
          ...siteBase,
          city: first(site.statements, ast.isCityStatement)?.value,
          legalEntity: firstKey(site.statements, ast.isLegalEntityStatement, "org"),
        }),
      ];
    }),
  ];
}

/**
 * A department block with its roles, `local` declarations, processes, measures, reports and documents. The
 * block with a display name is the `Department`; a block without one is a
 * `DepartmentContribution` (spec §3).
 */
function department(
  context: BuildContext,
  node: ast.Department,
): { readonly elements: readonly ModelElement[]; readonly contribution?: DepartmentContribution } {
  const key = context.recovered(node) ? undefined : keyOf(node, "org");
  const provenance = key === undefined ? undefined : provenanceOf(context, node);
  if (key === undefined || provenance === undefined) return { elements: [] };
  const fields: DepartmentFields = compact<DepartmentFields>({
    partOf: firstKey(node.statements, ast.isPartOfStatement, "org"),
    sites: listKeys(node.statements, ast.isSitesStatement, "org"),
    uses: usages(node.statements),
    ...common(node.statements),
  });
  const contents = [
    ...node.roles.flatMap((role) => roleElement(context, role, key)),
    ...node.locals.flatMap((local) => catalogDeclaration(context, local)),
    ...node.processes.flatMap((process) => processElement(context, process, key)),
    ...node.measures.flatMap((measure) => measureElement(context, measure, key)),
    ...node.reports.flatMap((report) => reportElement(context, report, key)),
    ...node.documents.flatMap((document) => documentElement(context, document, key)),
  ];
  if (typeof node.displayName !== "string") {
    return { elements: contents, contribution: { department: key, ...fields, provenance } };
  }
  const declaration: Department = {
    kind: "department",
    key,
    id: node.name,
    name: node.displayName,
    ...fields,
    provenance,
  };
  return { elements: [declaration, ...contents] };
}

function roleElement(context: BuildContext, node: ast.Role, department: OrgKey): Role[] {
  const base = elementBase(context, node, "role");
  if (base === undefined) return [];
  const count = first(node.statements, ast.isCountStatement)?.value;
  return [
    compact<Role>({
      kind: "role",
      ...base,
      department,
      count: typeof count === "number" ? count : undefined,
      uses: usages(node.statements),
    }),
  ];
}

// element (spec §6, §7, §11) -------------------------------------------------------------------

function actor(context: BuildContext, node: ast.Actor): Actor[] {
  const base = elementBase(context, node, "element");
  return base === undefined ? [] : [{ kind: "actor", ...base, uses: usages(node.statements) }];
}

/** A system, then its modules, containers and their components. */
function system(context: BuildContext, node: ast.System): ModelElement[] {
  const base = elementBase(context, node, "element");
  if (base === undefined) return [];
  const category = first(node.statements, ast.isCategoryStatement)?.value;
  const elements: ModelElement[] = [
    compact<System>({
      kind: "system",
      ...base,
      category,
      vendor: first(node.statements, ast.isVendorStatement)?.value,
      owner: ownerOf(node),
      level: levelOf(node.statements) ?? defaultSystemLevel(category),
      sites: listKeys(node.statements, ast.isSitesStatement, "org"),
      supports: listKeys(node.statements, ast.isSupportsStatement, "capability"),
      external: node.statements.some(ast.isExternalStatement),
      relationships: node.relationships.flatMap((r) => relationship(r, base.provenance)),
    }),
  ];
  for (const module of node.modules) {
    const moduleBase = elementBase(context, module, "element");
    if (moduleBase === undefined) continue;
    elements.push({
      kind: "module",
      ...moduleBase,
      parent: base.key,
      supports: listKeys(module.statements, ast.isSupportsStatement, "capability"),
    } satisfies Module);
  }
  for (const container of node.containers) {
    const containerBase = elementBase(context, container, "element");
    if (containerBase === undefined) continue;
    elements.push(
      compact<Container>({
        kind: "container",
        ...containerBase,
        parent: base.key,
        technology: first(container.statements, ast.isTechnologyStatement)?.value,
      }),
    );
    for (const component of container.components) {
      const componentBase = elementBase(context, component, "element");
      if (componentBase === undefined) continue;
      elements.push(
        compact<Component>({
          kind: "component",
          ...componentBase,
          parent: containerBase.key,
          technology: first(component.statements, ast.isTechnologyStatement)?.value,
        }),
      );
    }
  }
  return elements;
}

// schema (spec §8, spec 1.2) -------------------------------------------------------------------

/**
 * A physical schema, then each table followed by its columns (ADR-0042 §1). The display names are
 * the physical names; `landing` needs both of its strings.
 */
function schema(context: BuildContext, node: ast.Schema): ModelElement[] {
  const base = elementBase(context, node, "schema");
  if (base === undefined) return [];
  const landing = first(node.statements, ast.isLandingStatement);
  const elements: ModelElement[] = [
    compact<PhysicalSchema>({
      kind: "schema",
      ...base,
      system: firstKey(node.statements, ast.isSystemStatement, "element"),
      database: first(node.statements, ast.isDatabaseStatement)?.value,
      landing:
        typeof landing?.database === "string" && typeof landing.schema === "string"
          ? { database: landing.database, schema: landing.schema }
          : undefined,
      dialect: valueIn(first(node.statements, ast.isDialectStatement)?.value, SQL_DIALECTS),
      caveats: caveatsOf(node.statements),
    }),
  ];
  for (const table of node.tables) {
    const tableBase = elementBase(context, table, "schema");
    if (tableBase === undefined) continue;
    const holds = table.statements.filter(ast.isHoldsStatement);
    elements.push(
      compact<PhysicalTable>({
        kind: "table",
        ...tableBase,
        parent: base.key,
        holds: listKeys(holds, ast.isHoldsStatement, "data"),
        holdsOrg: holds.flatMap((statement) => statement.org.filter(isOrgDimension)),
        tableKind: valueIn(first(table.statements, ast.isKindStatement)?.value, TABLE_KINDS),
        loadsFrom: listKeys(table.statements, ast.isLoadsFromStatement, "schema"),
        dbt: stringOrUndefined(first(table.statements, ast.isDbtStatement)?.value),
        caveats: caveatsOf(table.statements),
      }),
    );
    for (const column of table.columns) {
      const columnBase = elementBase(context, column, "schema");
      if (columnBase === undefined) continue;
      const maps = first(column.statements, ast.isMapsStatement)?.path;
      const mapsKeys = pathKeys(maps);
      elements.push(
        compact<PhysicalColumn>({
          kind: "column",
          ...columnBase,
          parent: tableBase.key,
          keyColumn: column.statements.some(ast.isColumnKeyStatement),
          datatype: stringOrUndefined(first(column.statements, ast.isDatatypeStatement)?.value),
          maps: mapsKeys,
          mapsLine: mapsKeys === undefined ? undefined : pathLine(maps),
          references: firstKey(column.statements, ast.isColumnReferencesStatement, "schema"),
          surrogate: column.statements.some(ast.isSurrogateStatement),
          history: valueIn(first(column.statements, ast.isHistoryStatement)?.value, HISTORY_ROLES),
          caveats: caveatsOf(column.statements),
        }),
      );
    }
  }
  return elements;
}

/** The `caveat`s of a schema, table or column (spec 1.2), in source order. */
function caveatsOf(statements: readonly AstNode[]): string[] {
  return strings(statements.filter(ast.isCaveatStatement).map((s) => s.value));
}

/** `site` or `legalEntity` of `holds site | legalEntity` (spec 1.2). */
function isOrgDimension(value: unknown): value is OrgDimension {
  return value === "site" || value === "legalEntity";
}

/**
 * The line a field path is written from through its header (`rechnungsposition.rechnung -> datum`
 * → `data:rechnungsposition`, spec 1.2's `mapsLine`): the transaction data whose `partOf` the
 * path's start names. `undefined` for a path that starts at a field.
 */
function pathLine(path: ast.FieldPath | undefined): DataKey | undefined {
  const start = path?.start?.ref;
  if (!ast.isHeaderStatement(start)) return undefined;
  const line = start.$container;
  if (!ast.isTransactionData(line)) return undefined;
  const key = elementKeyOf(line);
  return key !== undefined && isElementKey(key, "data") ? key : undefined;
}

/**
 * `app -> db "label"`: the system's provenance at the relationship's range, selecting
 * `app -> db`.
 */
function relationship(node: ast.Relationship, system: Provenance): Relationship[] {
  const source = referenceKeyIn(node.source, "element");
  const target = referenceKeyIn(node.target, "element");
  const cst = node.$cstNode;
  if (source === undefined || target === undefined || cst === undefined) return [];
  const from = GrammarUtils.findNodeForProperty(cst, "source")?.range ?? cst.range;
  const to = GrammarUtils.findNodeForProperty(cst, "target")?.range ?? cst.range;
  return [
    compact<Relationship>({
      source,
      target,
      label: stringOrUndefined(node.label),
      technology: first(node.statements, ast.isTechnologyStatement)?.value,
      ...common(node.statements),
      provenance: nested(system, cst.range, { start: from.start, end: to.end }),
    }),
  ];
}

function zone(context: BuildContext, node: ast.Zone): Zone[] {
  const base = elementBase(context, node, "element");
  if (base === undefined) return [];
  return [
    compact<Zone>({
      kind: "zone",
      ...base,
      site: firstKey(node.statements, ast.isSiteStatement, "org"),
      level: levelOf(node.statements),
    }),
  ];
}

function asset(context: BuildContext, node: ast.Asset): Asset[] {
  const base = elementBase(context, node, "element");
  if (base === undefined) return [];
  const assetKind = valueIn(first(node.statements, ast.isKindStatement)?.value, ASSET_KINDS);
  return [
    compact<Asset>({
      kind: "asset",
      ...base,
      assetKind,
      zone: firstKey(node.statements, ast.isZoneStatement, "element"),
      level: levelOf(node.statements) ?? defaultAssetLevel(assetKind),
      vendor: first(node.statements, ast.isVendorStatement)?.value,
    }),
  ];
}

// data (spec §8) ---------------------------------------------------------------------------------

/**
 * A master-data object, then its attribute groups. Without `group` blocks, the object-level
 * `leading`, `maintainedBy`, `consumers` and `attributes` describe the implicit group addressed by
 * the object itself (its `GroupFields`). Next to groups they stay on the object, where
 * C4V-MD-005 finds `leading`/`maintainedBy` and `consumers` mean "consumes at least one group".
 */
function masterData(context: BuildContext, node: ast.MasterData): ModelElement[] {
  const base = elementBase(context, node, "data");
  if (base === undefined) return [];
  return [
    compact<MasterData>({
      kind: "masterData",
      ...base,
      businessKey: first(node.statements, ast.isKeyStatement)?.value,
      owner: ownerOf(node),
      ...groupFields(node.statements),
      ...described(node.statements),
    }),
    ...node.groups.flatMap((group): ModelElement[] => {
      const groupBase = elementBase(context, group, "data");
      if (groupBase === undefined) return [];
      return [
        {
          kind: "attributeGroup",
          ...groupBase,
          parent: base.key,
          ...groupFields(group.statements),
        } satisfies AttributeGroup,
        ...group.fields.flatMap((field) => dataField(context, field, base.key, groupBase.key)),
      ];
    }),
    ...node.fields.flatMap((field) => dataField(context, field, base.key, undefined)),
  ];
}

/**
 * A field (spec §8, spec 1.1) of the object `parent`, keyed per object (`field:kunde.nummer`);
 * `group` is the explicit group that holds it, absent at object level and in transaction data.
 */
function dataField(
  context: BuildContext,
  node: ast.DataField,
  parent: DataKey,
  group: DataKey | undefined,
): DataField[] {
  const base = elementBase(context, node, "field");
  if (base === undefined) return [];
  const statements = node.statements;
  const unit = first(statements, ast.isFieldUnitStatement);
  return [
    compact<DataField>({
      kind: "field",
      ...base,
      parent,
      group,
      ...described(statements),
      type: valueIn(first(statements, ast.isTypeStatement)?.value, FIELD_TYPES),
      keyField: statements.some(ast.isFieldKeyStatement),
      unit: stringOrUndefined(unit?.value),
      unitField: unit?.target === undefined ? undefined : recordFieldKey(unit.target, parent),
      values: statements.filter(ast.isValueStatement).flatMap(fieldValue),
      references: firstKey(statements, ast.isReferencesStatement, "data"),
    }),
  ];
}

/** One code of a field's code list; none for a `value` without its code (a syntax error). */
function fieldValue(statement: ast.ValueStatement): FieldValue[] {
  if (typeof statement.code !== "string") return [];
  const label = stringOrUndefined(statement.label);
  return [label === undefined ? { code: statement.code } : { code: statement.code, label }];
}

/**
 * The key of a field of the record `parent` that `reference` names (a field's `unit`): its
 * target's key, or for an unresolved reference (C4V-REF-001) the key that field would have,
 * `field:<object>.<text>`, so the statement survives as a key no element has.
 */
function recordFieldKey(reference: Reference, parent: DataKey): FieldKey | undefined {
  const resolved = referenceKey(reference);
  if (resolved !== undefined) return isElementKey(resolved, "field") ? resolved : undefined;
  const text = reference.$refText.trim();
  return isIdentifier(text) ? `field:${parent.slice("data:".length)}.${text}` : undefined;
}

/** `aliases` and `caveat` of an object or a field (spec 1.1), each in source order. */
function described(statements: readonly AstNode[]): Pick<DataField, "aliases" | "caveats"> {
  return {
    aliases: strings(statements.filter(ast.isAliasesStatement).flatMap((s) => s.values)),
    caveats: strings(statements.filter(ast.isCaveatStatement).map((s) => s.value)),
  };
}

function groupFields(statements: readonly AstNode[]): GroupFields {
  return {
    leadingSystems: statements
      .filter(ast.isLeadingStatement)
      .flatMap((statement) => referenceKeyIn(statement.target, "element") ?? []),
    maintainedBy: listKeys(statements, ast.isMaintainedByStatement, "org"),
    consumers: listKeys(statements, ast.isConsumersStatement, "element"),
    attributes: strings(statements.filter(ast.isAttributesStatement).flatMap((s) => s.values)),
  };
}

function transactionData(context: BuildContext, node: ast.TransactionData): ModelElement[] {
  const base = elementBase(context, node, "data");
  if (base === undefined) return [];
  return [
    compact<TransactionData>({
      kind: "transactionData",
      ...base,
      origin: firstKey(node.statements, ast.isOriginStatement, "element"),
      grain: stringOrUndefined(first(node.statements, ast.isGrainStatement)?.value),
      partOf: firstKey(node.statements, ast.isHeaderStatement, "data"),
      snapshot: valueIn(first(node.statements, ast.isSnapshotStatement)?.value, SNAPSHOT_KINDS),
      ...described(node.statements),
    }),
    ...node.fields.flatMap((field) => dataField(context, field, base.key, undefined)),
  ];
}

// interface (spec §9) ----------------------------------------------------------------------------

function iface(context: BuildContext, node: ast.Interface): Interface[] {
  const base = elementBase(context, node, "interface");
  const source = referenceKeyIn(node.source, "element");
  const target = referenceKeyIn(node.target, "element");
  if (base === undefined || source === undefined || target === undefined) return [];
  return [
    compact<Interface>({
      kind: "interface",
      ...base,
      source,
      target,
      bidirectional: node.bidirectional === true,
      protocol: first(node.statements, ast.isProtocolStatement)?.value,
      format: first(node.statements, ast.isFormatStatement)?.value,
      trigger: triggerOf(first(node.statements, ast.isTriggerStatement)),
      middleware: firstKey(node.statements, ast.isMiddlewareStatement, "element"),
      carries: listKeys(node.statements, ast.isCarriesStatement, "data"),
      owner: ownerOf(node),
    }),
  ];
}

/** `trigger event | manual | ondemand` or `trigger schedule "<text>"`. */
function triggerOf(statement: ast.TriggerStatement | undefined): Trigger | undefined {
  const value = statement?.value;
  if (value === "schedule") {
    const schedule = stringOrUndefined(statement?.schedule);
    return schedule === undefined ? undefined : { kind: "schedule", schedule };
  }
  const kind = valueIn(value, TRIGGER_KINDS);
  return kind === undefined || kind === "schedule" ? undefined : { kind };
}

// capability (spec §10) --------------------------------------------------------------------------

/** A capability, then its nested capabilities (depth first). Ids stay global. */
function capability(
  context: BuildContext,
  node: ast.Capability,
  parent: CapabilityKey | undefined,
): Capability[] {
  const base = elementBase(context, node, "capability");
  if (base === undefined) return [];
  return [
    compact<Capability>({ kind: "capability", ...base, parent }),
    ...node.children.flatMap((child) => capability(context, child, base.key)),
  ];
}

// valueStream (spec §13, spec 1.3) ----------------------------------------------------------------

/**
 * A value stream and its stages; a stage's `order` is its position in the written order (the stage
 * order, ADR-0043 §1).
 */
function valueStream(context: BuildContext, node: ast.ValueStream): ModelElement[] {
  const base = elementBase(context, node, "valueStream");
  if (base === undefined) return [];
  const elements: ModelElement[] = [
    compact<ValueStream>({ kind: "valueStream", ...base, ...targetOf(node.statements) }),
  ];
  node.stages.forEach((stage, order) => {
    const stageBase = elementBase(context, stage, "stage");
    if (stageBase === undefined) return;
    elements.push(
      compact<Stage>({
        kind: "stage",
        ...stageBase,
        parent: base.key,
        order,
        ...targetOf(stage.statements),
      }),
    );
  });
  return elements;
}

/**
 * The target of a value stream or a stage (spec 1.4): `expects` and `avoids` by category and by
 * system, and the `guideline`s; repeated lines add up, each entry once, in written order. A
 * system reference that does not resolve is dropped (C4V-REF-001 reports it), as a step's.
 */
function targetOf(statements: readonly AstNode[]): ValueStreamTarget {
  const expects = statements.filter(ast.isExpectsStatement);
  const avoids = statements.filter(ast.isAvoidsStatement);
  return {
    expectsCategories: unique(strings(expects.flatMap((statement) => statement.values))),
    expectsSystems: unique(listKeys(expects, ast.isExpectsStatement, "element")),
    avoidsCategories: unique(strings(avoids.flatMap((statement) => statement.values))),
    avoidsSystems: unique(listKeys(avoids, ast.isAvoidsStatement, "element")),
    guidelines: unique(
      strings(statements.filter(ast.isGuidelineStatement).map((statement) => statement.value)),
    ),
  };
}

/** Each entry once, at its first place. */
function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

// process (spec §13) -----------------------------------------------------------------------------

function processElement(context: BuildContext, node: ast.Process, department: OrgKey): Process[] {
  const base = elementBase(context, node, "process");
  if (base === undefined) return [];
  const bpmn = first(node.statements, ast.isBpmnStatement)?.value;
  return [
    compact<Process>({
      kind: "process",
      ...base,
      department,
      category: valueIn(first(node.statements, ast.isCategoryStatement)?.value, PROCESS_CATEGORIES),
      bpmnFile: typeof bpmn === "string" ? resolveRelativePath(context.file, bpmn) : undefined,
      capabilities: listKeys(node.statements, ast.isCapabilitiesStatement, "capability"),
      stages: node.statements
        .filter(ast.isStageStatement)
        .flatMap((statement) => referenceKeyIn(statement.target, "stage") ?? []),
      triggers: listKeys(node.statements, ast.isTriggersStatement, "process"),
      notTriggers: listKeys(node.statements, ast.isNotTriggersStatement, "process"),
      lanes: node.lanes.flatMap((lane) => laneOf(context, lane, base.provenance)),
      steps: node.steps.flatMap((step) => stepOf(context, step, base.provenance)),
    }),
  ];
}

function laneOf(context: BuildContext, node: ast.Lane, process: Provenance): ProcessLane[] {
  const performer = performerOf(node.performer);
  const cst = node.$cstNode;
  if (!isBpmnId(node.name) || performer === undefined || cst === undefined) return [];
  if (context.recovered(node)) return [];
  return [{ id: node.name, performer, provenance: nested(process, cst.range, nameRange(cst)) }];
}

function stepOf(context: BuildContext, node: ast.Step, process: Provenance): ProcessStep[] {
  const cst = node.$cstNode;
  if (!isBpmnId(node.name) || cst === undefined || context.recovered(node)) return [];
  return [
    compact<ProcessStep>({
      id: node.name,
      name: stringOrUndefined(node.displayName),
      system: firstKey(node.statements, ast.isSystemStatement, "element"),
      reads: listKeys(node.statements, ast.isReadsStatement, "data"),
      writes: listKeys(node.statements, ast.isWritesStatement, "data"),
      via: listKeys(node.statements, ast.isViaStatement, "interface"),
      performer: performerOf(first(node.statements, ast.isRoleStatement)),
      calls: firstKey(node.statements, ast.isCallsStatement, "process"),
      manual: node.statements.some(ast.isManualStatement),
      ...common(node.statements),
      provenance: nested(process, cst.range, nameRange(cst)),
    }),
  ];
}

/**
 * A step or lane `role` (a role, actor or department; unresolved: namespace `role`), a lane
 * `actor` or `department`.
 */
function performerOf(
  statement: ast.RoleStatement | ast.ActorStatement | ast.DepartmentStatement | undefined,
): PerformerKey | undefined {
  switch (statement?.$type) {
    case "RoleStatement": {
      const resolved = statement.target === undefined ? undefined : referenceKey(statement.target);
      if (resolved === undefined) return danglingKey(statement.target, "role");
      return isElementKey(resolved, "role") ||
        isElementKey(resolved, "element") ||
        isElementKey(resolved, "org")
        ? resolved
        : undefined;
    }
    case "ActorStatement":
      return referenceKeyIn(statement.target, "element");
    case "DepartmentStatement":
      return referenceKeyIn(statement.target, "org");
    default:
      return undefined;
  }
}

// measure (spec §12, spec 1.1) --------------------------------------------------------------------

/** A measure of a department block: owned by that department (ADR-0040). */
function measureElement(context: BuildContext, node: ast.Measure, department: OrgKey): Measure[] {
  const base = elementBase(context, node, "measure");
  if (base === undefined) return [];
  const statements = node.statements;
  return [
    compact<Measure>({
      kind: "measure",
      ...base,
      department,
      unit: stringOrUndefined(first(statements, ast.isUnitStatement)?.value),
      unitPath: pathKeys(first(statements, ast.isUnitStatement)?.path),
      direction: valueIn(first(statements, ast.isDirectionStatement)?.value, MEASURE_DIRECTIONS),
      targetValue: stringOrUndefined(first(statements, ast.isTargetStatement)?.value),
      aliases: strings(statements.filter(ast.isAliasesStatement).flatMap((s) => s.values)),
      caveats: strings(statements.filter(ast.isCaveatStatement).map((s) => s.value)),
      questions: strings(statements.filter(ast.isQuestionStatement).map((s) => s.value)),
      from: measureSourceKey(first(statements, ast.isFromStatement)?.target),
      aggregation: valueIn(
        first(statements, ast.isAggregationStatement)?.value,
        MEASURE_AGGREGATIONS,
      ),
      time: pathKeys(first(statements, ast.isTimeStatement)?.path),
      overTime: valueIn(first(statements, ast.isOverTimeStatement)?.value, OVER_TIME_AGGREGATIONS),
      by: statements.filter(ast.isByStatement).flatMap(({ path }) => {
        const keys = pathKeys(path);
        return keys === undefined ? [] : [keys];
      }),
      where: statements.filter(ast.isWhereStatement).flatMap(measureFilter),
      formula: formulaOf(first(statements, ast.isFormulaStatement)?.expression),
    }),
  ];
}

/**
 * A `formula` (spec 1.1) as model data (`MeasureFormula`): each `+`/`-` and `*`/`/` level an
 * operation of its operands, a level with one operand that operand itself, so parentheses and a
 * single term leave no node of their own (`(a)` is `a`). An operand that names nothing
 * (C4V-REF-001) or another kind stays as `measure:<text>`. `undefined` without a formula and for a
 * formula the parser could not read whole (C4V-SYN-001). The recursion follows the written
 * parentheses, which the lexer limits to 32 levels (C4V-SYN-007), never the operands' count.
 */
export function formulaOf(sum: ast.FormulaSum | undefined): MeasureFormula | undefined {
  if (sum === undefined) return undefined;
  return operation(sum.operands, sum.operators, (product) =>
    operation(product.operands, product.operators, formulaFactor),
  );
}

/** Operands joined by operators of one level; `undefined` when a part is missing. */
function operation<T>(
  operands: readonly T[],
  operators: readonly FormulaOperator[],
  partOf: (operand: T) => MeasureFormula | undefined,
): MeasureFormula | undefined {
  if (operands.length === 0 || operators.length !== operands.length - 1) return undefined;
  const parts: MeasureFormula[] = [];
  for (const operand of operands) {
    const part = partOf(operand);
    if (part === undefined) return undefined;
    parts.push(part);
  }
  if (parts.length === 1) return parts[0];
  return { operands: parts, operators: [...operators] };
}

function formulaFactor(factor: ast.FormulaFactor): MeasureFormula | undefined {
  if (ast.isFormulaNumber(factor)) {
    return typeof factor.value === "string" && factor.value !== ""
      ? { number: factor.value }
      : undefined;
  }
  if (ast.isFormulaOperand(factor)) {
    const measure =
      referenceKeyIn(factor.target, "measure") ?? danglingKey(factor.target, "measure");
    return measure === undefined ? undefined : { measure };
  }
  return formulaOf(factor.expression);
}

/**
 * The keys of a field path (spec 1.1, ADR-0040 §4): the start field, then each `->` hop's field.
 * A line's header as the start (`rechnungsposition.rechnung -> datum`) names no field and is left
 * out, so the path is the same as `rechnung.datum`. A segment that names nothing (C4V-REF-001) or
 * another kind (C4V-REF-002) stays as `field:<text>`, a key no element has. `undefined` without a
 * path, for a path that names no field (a header without a hop, C4V-REF-002) and after a syntax
 * error.
 */
function pathKeys(path: ast.FieldPath | undefined): DataPath | undefined {
  if (path === undefined) return undefined;
  const keys: FieldKey[] = [];
  if (!ast.isHeaderStatement(path.start?.ref)) {
    const start = referenceKeyIn(path.start, "field");
    if (start === undefined) return undefined;
    keys.push(start);
  }
  for (const hop of path.hops) {
    const key = referenceKeyIn(hop.target, "field");
    if (key === undefined) return undefined;
    keys.push(key);
  }
  return keys.length === 0 ? undefined : keys;
}

/** A `where` filter (spec 1.1): its path, `in` or `notIn` (`not in`), its values as written. */
function measureFilter(statement: ast.WhereStatement): MeasureFilter[] {
  const path = pathKeys(statement.path);
  if (path === undefined) return [];
  const operator: FilterOperator = statement.negated ? "notIn" : "in";
  return [{ path, operator, values: strings(statement.values) }];
}

/**
 * The key of a measure's `from` (spec 1.1): the field or object it names (a group too, its
 * C4V-REF-002 kept as other positions keep a wrong kind), or for a text that names nothing
 * (C4V-REF-001) or another kind (a system: C4V-REF-002) `data:<text>`, a key no element has.
 */
function measureSourceKey(reference: Reference | undefined): FieldKey | DataKey | undefined {
  if (reference === undefined) return undefined;
  const resolved = referenceKey(reference);
  if (resolved === undefined) return danglingKey(reference, "data");
  return isElementKey(resolved, "field") || isElementKey(resolved, "data")
    ? resolved
    : danglingKey(reference, "data");
}

// report (spec §12, spec 1.1) ---------------------------------------------------------------------

/** A report of a department block: owned by that department (ADR-0040). */
function reportElement(context: BuildContext, node: ast.Report, department: OrgKey): Report[] {
  const base = elementBase(context, node, "report");
  if (base === undefined) return [];
  const statements = node.statements;
  return [
    compact<Report>({
      kind: "report",
      ...base,
      department,
      system: firstKey(statements, ast.isSystemStatement, "element"),
      measures: listKeys(statements, ast.isMeasuresStatement, "measure"),
      recipients: statements
        .filter(ast.isRecipientsStatement)
        .flatMap((statement) => statement.targets.flatMap((target) => recipientOf(target) ?? [])),
      trigger: triggerOf(first(statements, ast.isTriggerStatement)),
      aliases: strings(statements.filter(ast.isAliasesStatement).flatMap((s) => s.values)),
    }),
  ];
}

/** A report's recipient: a role, actor or department, as a step's `role` (unresolved: `role`). */
function recipientOf(reference: Reference): PerformerKey | undefined {
  const resolved = referenceKey(reference);
  if (resolved === undefined) return danglingKey(reference, "role");
  return isElementKey(resolved, "role") ||
    isElementKey(resolved, "element") ||
    isElementKey(resolved, "org")
    ? resolved
    : undefined;
}

// document (spec §13, spec 1.6) --------------------------------------------------------------------

/**
 * A document of a department block, or without `department` of the catalog. A `kind` that is missing
 * (C4V-SYN-001) or does not fit the place (C4V-VAL-001) is left out. The content id of the text is not
 * known here: the compile sets it (`withDocumentContents`).
 */
function documentElement(
  context: BuildContext,
  node: ast.Document,
  department: OrgKey | undefined,
): ModelDocument[] {
  const base = elementBase(context, node, "document");
  if (base === undefined) return [];
  const kind = first(node.statements, ast.isKindStatement)?.value;
  const file = first(node.statements, ast.isFileStatement)?.value;
  return [
    compact<ModelDocument>({
      kind: "document",
      ...base,
      department,
      documentKind:
        department === undefined
          ? valueIn(kind, CATALOG_DOCUMENT_KINDS)
          : valueIn(kind, DEPARTMENT_DOCUMENT_KINDS),
      file: typeof file === "string" ? resolveRelativePath(context.file, file) : undefined,
      describes: describedBy(node.statements, department === undefined ? "element" : "process"),
    }),
  ];
}

/**
 * The `describes` targets in written order, each once (spec §14 step 11). A target that `describes`
 * does not accept there (C4V-REF-001/002) stays as written, in the namespace of the position; whether
 * it relates the document is for the model to say (`describedTarget`).
 */
function describedBy(
  statements: readonly AstNode[],
  namespace: "element" | "process",
): DocumentTarget[] {
  const targets = new Map<string, DocumentTarget>();
  for (const statement of statements) {
    const target = ast.isDescribesStatement(statement)
      ? referenceKeyIn(statement.target, namespace)
      : ast.isDescribesInterfaceStatement(statement)
        ? referenceKeyIn(statement.target, "interface")
        : undefined;
    if (target === undefined) continue;
    const step = ast.isDescribesStatement(statement) ? statement.step : undefined;
    const id = JSON.stringify([target, step]);
    if (!targets.has(id)) targets.set(id, compact<DocumentTarget>({ target, step }));
  }
  return [...targets.values()];
}

/**
 * A path relative to a workspace file, as a workspace-relative POSIX path: `processes/o2c.bpmn`
 * in `departments/vertrieb/vertrieb.c4v` → `departments/vertrieb/processes/o2c.bpmn`. `.` and
 * empty segments are dropped and `..` steps up; a path that leaves the workspace keeps its
 * leading `..` segments (and is then not found, C4V-PR-001).
 */
export function resolveRelativePath(file: string, path: string): string {
  const segments = file.split("/").slice(0, -1);
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && segments.length > 0 && segments.at(-1) !== "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}

// ---------------------------------------------------------------------------------------------
// Shared pieces

/**
 * The fields every element has (spec §5): key, id, display name (the id after a syntax error),
 * common attributes and provenance. `undefined` for a declaration without a valid identifier.
 */
function elementBase<N extends Namespace>(
  context: BuildContext,
  node: DeclarationNode,
  namespace: N,
) {
  const key = context.recovered(node) ? undefined : keyOf(node, namespace);
  const provenance = key === undefined ? undefined : provenanceOf(context, node);
  if (key === undefined || provenance === undefined) return undefined;
  return {
    key,
    id: node.name,
    name: typeof node.displayName === "string" ? node.displayName : node.name,
    ...common(node.statements),
    provenance,
  };
}

function keyOf<N extends Namespace>(node: AstNode, namespace: N): ElementKey<N> | undefined {
  const key = elementKeyOf(node);
  return key !== undefined && isElementKey(key, namespace) ? key : undefined;
}

/** `description`, `tags`, `url`, `properties` (spec §5). */
function common(statements: readonly AstNode[]): CommonAttributes {
  const properties = new Map<string, string>();
  for (const statement of statements.filter(ast.isPropertiesStatement)) {
    for (const entry of statement.entries) {
      const { key, value } = entry;
      if (typeof key === "string" && typeof value === "string" && !properties.has(key)) {
        properties.set(key, value);
      }
    }
  }
  return compact<CommonAttributes>({
    description: first(statements, ast.isDescriptionStatement)?.value,
    tags: strings(statements.filter(ast.isTagsStatement).flatMap((statement) => statement.values)),
    url: first(statements, ast.isUrlStatement)?.value,
    // `Object.fromEntries` defines own properties, so a key like `__proto__` stays a plain key.
    properties: Object.fromEntries(properties),
  });
}

/** `uses <refs> ["purpose"]` of actors, departments and roles (spec §12). */
function usages(statements: readonly AstNode[]): Usage[] {
  return statements.filter(ast.isUsesStatement).flatMap((statement) => {
    const purpose = stringOrUndefined(statement.purpose);
    return referenceKeysIn(statement.targets, "element").map((target) =>
      compact<Usage>({ target, purpose }),
    );
  });
}

/** The `owner` statement; for a `local` element the declaring department by default (spec §5). */
function ownerOf(node: ast.System | ast.MasterData | ast.Interface): OrgKey | undefined {
  const owner = firstKey(node.statements, ast.isOwnerStatement, "org");
  if (owner !== undefined) return owner;
  const department = scopingDepartment(node);
  return department !== undefined && isIdentifier(department.name)
    ? `org:${department.name}`
    : undefined;
}

/** The first `level` statement, if it is an ISA-95 level (0–4). */
function levelOf(statements: readonly AstNode[]): IsaLevel | undefined {
  const level = first(statements, ast.isLevelStatement)?.value;
  return ISA_LEVELS.find((isaLevel) => isaLevel === level);
}

/** `value` if it belongs to the closed value set `values`. */
function valueIn<V extends string>(value: unknown, values: readonly V[]): V | undefined {
  return values.find((candidate) => candidate === value);
}

// References ------------------------------------------------------------------------------------

/** The key of the first matching statement's `target`. */
function firstKey<S extends AstNode & { readonly target?: Reference }, N extends Namespace>(
  statements: readonly AstNode[],
  guard: (node: unknown) => node is S,
  namespace: N,
): ElementKey<N> | undefined {
  return referenceKeyIn(first(statements, guard)?.target, namespace);
}

/** The keys of every matching statement's `targets`, in source order. */
function listKeys<
  S extends AstNode & { readonly targets: readonly Reference[] },
  N extends Namespace,
>(
  statements: readonly AstNode[],
  guard: (node: unknown) => node is S,
  namespace: N,
): ElementKey<N>[] {
  return referenceKeysIn(
    statements.filter(guard).flatMap((statement) => statement.targets),
    namespace,
  );
}

function referenceKeysIn<N extends Namespace>(
  references: readonly Reference[],
  namespace: N,
): ElementKey<N>[] {
  return references.flatMap((reference) => referenceKeyIn(reference, namespace) ?? []);
}

/** The target's key, or the dangling key the reference's text names in `namespace`. */
function referenceKeyIn<N extends Namespace>(
  reference: Reference | undefined,
  namespace: N,
): ElementKey<N> | undefined {
  if (reference === undefined) return undefined;
  const resolved = referenceKey(reference);
  if (resolved === undefined) return danglingKey(reference, namespace);
  return isElementKey(resolved, namespace) ? resolved : undefined;
}

/** A dot path of identifiers (spec §2), as reference text. */
const PATH = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/**
 * `<namespace>:<text>` for an unresolved reference (C4V-REF-001/002), so the statement survives
 * as a key no element has; `undefined` if the text is not a dot path (after a syntax error).
 */
function danglingKey<N extends Namespace>(
  reference: Reference | undefined,
  namespace: N,
): ElementKey<N> | undefined {
  const text = (reference?.$refText ?? "").replace(/\s+/g, "");
  return PATH.test(text) ? `${namespace}:${text}` : undefined;
}

// Provenance ------------------------------------------------------------------------------------

/**
 * Provenance of a keyed declaration (spec §14 step 3): its range (a `local` declaration's from the
 * `local` keyword), the identifier as selection, the department of the file's folder (outside
 * department folders: the enclosing department block, if any) and whether it is department-local
 * (a `local` declaration or one of its parts).
 */
function provenanceOf(context: BuildContext, node: AstNode): Provenance | undefined {
  const cst = node.$cstNode;
  if (cst === undefined) return undefined;
  return compact<Provenance>({
    file: context.file,
    range: declarationRange(node, cst),
    selectionRange: nameRange(cst),
    department: context.folder ?? enclosingDepartmentKey(node),
    local: isLocalDeclaration(node),
  });
}

/** Provenance of a step, lane or relationship: the enclosing element's, at its own place. */
function nested(parent: Provenance, range: SourceRange, selectionRange: SourceRange): Provenance {
  return { ...parent, range: copyRange(range), selectionRange: copyRange(selectionRange) };
}

/** The node's CST range; for a `local` declaration it starts at the `local` keyword. */
function declarationRange(node: AstNode, cst: CstNode): SourceRange {
  if (ast.isDepartment(node.$container) && node.$containerProperty === "locals") {
    const keyword = CstUtils.getPreviousNode(cst, false);
    if (keyword?.text === "local") {
      return copyRange({ start: keyword.range.start, end: cst.range.end });
    }
  }
  return copyRange(cst.range);
}

/** The range of the declared identifier (or BPMN id); the whole node if it has none. */
function nameRange(cst: CstNode): SourceRange {
  return copyRange((GrammarUtils.findNodeForProperty(cst, "name") ?? cst).range);
}

function enclosingDepartmentKey(node: AstNode): OrgKey | undefined {
  const department = enclosingDepartment(node);
  return department !== undefined && isIdentifier(department.name)
    ? `org:${department.name}`
    : undefined;
}

/** A plain copy: Langium's ranges belong to the CST. */
function copyRange(range: SourceRange): SourceRange {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

/** By start; at the same start, the enclosing (longer) range first. */
function compareRanges(a: SourceRange, b: SourceRange): number {
  return (
    a.start.line - b.start.line ||
    a.start.character - b.start.character ||
    b.end.line - a.end.line ||
    b.end.character - a.end.character
  );
}

// Values ----------------------------------------------------------------------------------------

function first<S extends AstNode>(
  statements: readonly AstNode[],
  guard: (node: unknown) => node is S,
): S | undefined {
  return statements.find(guard);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The strings among `values` (error recovery can leave holes). */
function strings(values: readonly unknown[]): string[] {
  return values.filter((value): value is string => typeof value === "string");
}

/** A step or lane id: an identifier or a BPMN id string. */
function isBpmnId(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** Drops `undefined` properties: absent scalars are omitted, never `undefined` or `null`. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
