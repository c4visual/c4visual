import {
  type CapabilityKey,
  COLUMN_FIELDS,
  type DataKey,
  DOCUMENT_FIELDS,
  DOCUMENT_KINDS,
  DSL_RESERVED_WORDS,
  EDIT_FAILURE_REASONS,
  ELEMENT_FIELD_NAMES,
  ELEMENT_FIELDS,
  type ElementFieldTarget,
  type ElementKey,
  elementFieldKind,
  FIELD_TYPES,
  FILTER_OPERATORS,
  type FieldKey,
  HISTORY_ROLES,
  INTERVIEW_TEXT_MAX_LENGTH,
  type InterfaceKey,
  ISA_LEVELS,
  isDocumentPath,
  isMeasureFormula,
  isSettableProperty,
  KNOWN_SYSTEM_CATEGORIES,
  type LandscapeKey,
  MEASURE_AGGREGATIONS,
  MEASURE_DATA_LINK_FIELDS,
  MEASURE_DIRECTIONS,
  MEASURE_FIELDS,
  type MeasureFormula,
  type MeasureKey,
  type Namespace,
  type OrgKey,
  OVER_TIME_AGGREGATIONS,
  type PerformerKey,
  PROCESS_CATEGORIES,
  type ProcessKey,
  type PropertyTarget,
  parseElementKey,
  propertyTargetKind,
  REPORT_FIELDS,
  REVIEW_STATUSES,
  type ReportKey,
  type RoleKey,
  SCHEMA_FIELDS,
  type SchemaKey,
  SNAPSHOT_KINDS,
  SQL_DIALECTS,
  type StageKey,
  TABLE_FIELDS,
  TABLE_KINDS,
  type ValueStreamKey,
} from "@c4visual/model";
import { z } from "zod";
import { FileChangesShape, RenamedKeysSchema } from "./changes";
import { DocumentKeySchema } from "./documents";
import { EditParamsSchema, OperationSummarySchema } from "./edit-summaries";
import { MANUAL_STEP_DESCRIPTION } from "./process-description";

export { OperationSummarySchema } from "./edit-summaries";

import { DiagnosticSchema, ModelDiffSchema } from "./payloads";
import {
  CommitId,
  ElementKeySchema,
  isWorkspaceFilePath,
  RefName,
  refKind,
  SafeRelativePath,
  WritableRef,
} from "./primitives";
import {
  CommitMessage,
  CommitToProposalRequest,
  CreateProposalRequest,
  ProposalDescription,
  ProposalTitle,
} from "./proposals";
import { ElementNames, ElementParents, StepNames } from "./upload";

// Semantic edit operations (ADR-0022): the schemas of the model's `EditOperation` vocabulary and
// the two edit routes. A form (or a review action) sends operations, never text edits; the server
// plans them on the ref's head (`previewEdits`), and re-plans them at submit (`commitEdits`
// commits only if the re-plan's `planHash` equals the previewed one).

/** Limits of an operation batch and of the texts in it. */
export const EDIT_LIMITS = {
  /** Operations per request (ADR-0022: a batch of 1-50). */
  operations: 50,
  /** Display names (`"<name>"`): one line. */
  name: 200,
  /** One-line texts: a `uses` purpose, a trigger's schedule, a system's `vendor` and `tags`. */
  text: 200,
  /** A system's `url`: one line. */
  url: 2000,
  /** Descriptions: several lines. */
  description: 4000,
  /** A DSL identifier (`id`, `category`, `protocol`, `format`). */
  identifier: 100,
  /** A BPMN element id (step, lane). */
  bpmnId: 200,
  /** Items of one list (`reads`, `writes`, `via`, `carries`, `uses`, `usedBy`). */
  list: 200,
  /** Steps of a new process. */
  steps: 100,
} as const;

// Text: no control characters (a description may break lines and indent with tabs) and no half of a
// surrogate pair (`\p{Cs}` with `u`), which no UTF-8 file can hold; not blank.
const CONTROL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;
const CONTROL_EXCEPT_LINES = /(?![\t\n])[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

function oneLine(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value.trim() !== "", "Expected text, not only spaces")
    .refine((value) => !CONTROL.test(value), "Expected one line without control characters");
}

/** A display name: one line of text. */
export const Name = oneLine(EDIT_LIMITS.name);
const Text = oneLine(EDIT_LIMITS.text);
const Url = oneLine(EDIT_LIMITS.url);
const Description = z
  .string()
  .min(1)
  .max(EDIT_LIMITS.description)
  .refine((value) => value.trim() !== "", "Expected text, not only spaces")
  .refine((value) => !CONTROL_EXCEPT_LINES.test(value), "Expected text without control characters");

/** A DSL identifier (spec §2), e.g. a new declaration's `id` or a `category`. */
const DslToken = z
  .string()
  .max(EDIT_LIMITS.identifier)
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]*$/,
    "Expected letters, digits or _, starting with a letter or _ (for example lieferantenbewertung)",
  );

const reservedWords = new Set<string>(DSL_RESERVED_WORDS);
const Identifier = DslToken.refine(
  (value) => !reservedWords.has(value),
  "Reserved DSL words are not allowed as ids; use letters, digits or _, starting with a letter or _ (for example system_2)",
);
/** The keywords the grammar's `Value` takes besides an `Id` (spec §2, spec 1.1). */
const VALUE_KEYWORDS = new Set(["manual", "count", "site", "legalEntity"]);
/** Open DSL values also accept the keywords of the grammar's `Value` (spec §2). */
const DslValue = DslToken.refine(
  (value) => VALUE_KEYWORDS.has(value) || !reservedWords.has(value),
  "Expected a DSL value: an identifier that is not a reserved word, or manual, count, site or legalEntity",
);

/**
 * What a system `category` is (spec §7), for the model-facing tool schemas: the known
 * values, from `KNOWN_SYSTEM_CATEGORIES`, and to map a participant's word onto one. The set stays
 * open; the schema accepts any DSL value.
 */
export const SYSTEM_CATEGORY_DESCRIPTION = `System category, an open set. Known values: ${KNOWN_SYSTEM_CATEGORIES.join(", ")}. A known value sets the icon and the default ISA-95 level. Map the participant's word to a known value (Tabellenkalkulation → spreadsheet, Datenbank → database); use another identifier only when no known value fits.`;

/**
 * A step or lane id: a BPMN element id (an XML NCName such as `Task_Auftrag` or `sid-4F2A-91C3`)
 * or, without BPMN, a DSL identifier (which is an NCName too).
 */
export const StepId = z
  .string()
  .max(EDIT_LIMITS.bpmnId)
  .regex(/^[\p{L}_][\p{L}\p{N}_.-]*$/u, "Expected a BPMN element id or a DSL identifier");

const Count = z.number().int().min(0).max(1_000_000);

/** An ISA-95 level (spec §7): 0-4. */
const Level = z.literal([...ISA_LEVELS], "Expected an ISA-95 level: 0, 1, 2, 3 or 4");

/** A `.bpmn` workspace file (`departments/<id>/**\/*.bpmn`). */
const BpmnPath = z
  .string()
  .refine(
    (path) => isWorkspaceFilePath(path) && path.endsWith(".bpmn"),
    "Expected a .bpmn file under departments/<id>/",
  );

/** A catalog `.c4v` file (`catalog/**\/*.c4v`). */
const CatalogPath = z
  .string()
  .refine(
    (path) => isWorkspaceFilePath(path) && path.startsWith("catalog/") && path.endsWith(".c4v"),
    "Expected a .c4v file under catalog/",
  );

// Keys: the namespace a position accepts and, where the key format fixes it, the path depth.
// Departments and processes are top-level (`org:einkauf`, `process:o2c`), roles are
// `role:<department>.<id>`, and local elements `<namespace>:<department>.<id>`.

interface KeyRule {
  readonly namespace: Namespace;
  /** Exact number of path segments. */
  readonly segments?: number;
  /** Least number of path segments. */
  readonly minSegments?: number;
}

function matchesKey(value: unknown, rules: readonly KeyRule[]): boolean {
  if (typeof value !== "string") return false;
  const parsed = parseElementKey(value);
  if (parsed === undefined) return false;
  const depth = parsed.segments.length;
  return rules.some(
    (rule) =>
      rule.namespace === parsed.namespace &&
      (rule.segments === undefined || depth === rule.segments) &&
      (rule.minSegments === undefined || depth >= rule.minSegments),
  );
}

function key<K extends ElementKey>(message: string, ...rules: KeyRule[]) {
  return z.custom<K>((value) => matchesKey(value, rules), message);
}

const DEPARTMENT: KeyRule = { namespace: "org", segments: 1 };
const ROLE: KeyRule = { namespace: "role", segments: 2 };

export const DepartmentKey = key<OrgKey>(
  "Expected a department key such as org:einkauf",
  DEPARTMENT,
);
const SiteKeySchema = key<OrgKey>("Expected an existing site key such as org:werk_a", DEPARTMENT);
const RoleKeySchema = key<RoleKey>("Expected a role key such as role:vertrieb.innendienst", ROLE);
export const LandscapeKeySchema = key<LandscapeKey>(
  "Expected an element key such as element:erp.pps",
  {
    namespace: "element",
  },
);
const DataKeySchema = key<DataKey>("Expected a data key such as data:material.dispo", {
  namespace: "data",
});
const InterfaceKeySchema = key<InterfaceKey>("Expected an interface key", {
  namespace: "interface",
});
/** What a `describes` line may name. */
export const DocumentTargetKeySchema = key<ProcessKey | LandscapeKey | InterfaceKey>(
  "Expected a process, system, module or interface key",
  { namespace: "process", segments: 1 },
  { namespace: "element" },
  { namespace: "interface" },
);
const CapabilityKeySchema = key<CapabilityKey>(
  "Expected an existing catalog capability key such as capability:vertrieb",
  { namespace: "capability", segments: 1 },
);
export const ProcessKeySchema = key<ProcessKey>("Expected a process key such as process:o2c", {
  namespace: "process",
  segments: 1,
});
const ValueStreamKeySchema = key<ValueStreamKey>(
  "Expected a value stream key such as valueStream:o2c",
  { namespace: "valueStream", segments: 1 },
);
const StageKeySchema = key<StageKey>("Expected a stage key such as stage:o2c.auftrag", {
  namespace: "stage",
  segments: 2,
});
const MeasureKeySchema = key<MeasureKey>("Expected a measure key such as measure:nettoumsatz", {
  namespace: "measure",
  segments: 1,
});
const ReportKeySchema = key<ReportKey>("Expected a report key such as report:monatsbericht", {
  namespace: "report",
  segments: 1,
});
/** A field (spec 1.1): `field:<object>.<field>`, or `field:<department>.<object>.<field>` when local. */
const FieldKeySchema = key<FieldKey>(
  "Expected a field key such as field:kunde.nummer",
  { namespace: "field", segments: 2 },
  { namespace: "field", segments: 3 },
);
/** A department or one of its roles: who `uses` something. */
const UserKey = key<OrgKey | RoleKey>("Expected a department or role key", DEPARTMENT, ROLE);
const PerformerKeySchema = key<PerformerKey>(
  "Expected a role, actor or department key",
  ROLE,
  { namespace: "element" },
  DEPARTMENT,
);
/** A local declaration: `<namespace>:<department>.<id>` (and its parts). */
const LocalKey = key<LandscapeKey | InterfaceKey | DataKey>(
  "Expected the key of a local system, interface or data element",
  { namespace: "element", minSegments: 2 },
  { namespace: "interface", minSegments: 2 },
  { namespace: "data", minSegments: 2 },
);
/** A catalog element a local one maps to. */
const MapTargetKey = key<LandscapeKey | InterfaceKey | DataKey>(
  "Expected an element, interface or data key",
  { namespace: "element" },
  { namespace: "interface" },
  { namespace: "data" },
);
const DeclarationKey = key<RoleKey | LandscapeKey | InterfaceKey | DataKey>(
  "Expected the key of a role or of a local declaration",
  ROLE,
  { namespace: "element", minSegments: 2 },
  { namespace: "interface", minSegments: 2 },
  { namespace: "data", minSegments: 2 },
);

/** `true` when no two items share an `identity`. */
function uniqueItems<T>(items: readonly T[], identity: (value: T) => string): boolean {
  return new Set(items.map((value) => identity(value))).size === items.length;
}

/** A list without repeated items (by `identity`), at most `EDIT_LIMITS.list` long. */
function list<T extends z.ZodType>(item: T, identity: (value: z.output<T>) => string = String) {
  return z
    .array(item)
    .max(EDIT_LIMITS.list)
    .refine((items) => uniqueItems(items, identity), "Expected each item once")
    .readonly();
}

/** The department of a role key (`role:vertrieb.innendienst` → `org:vertrieb`). */
function roleDepartment(role: string): string | undefined {
  const parsed = parseElementKey(role);
  return parsed?.namespace === "role" ? `org:${parsed.segments[0]}` : undefined;
}

function namespaceOf(value: string): string | undefined {
  return parseElementKey(value)?.namespace;
}

const UsageSchema = z
  .strictObject({
    target: LandscapeKeySchema,
    purpose: Text.optional(),
  })
  .readonly();

export const InterfaceTriggerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["event", "manual", "ondemand"]) }).readonly(),
  z.strictObject({ kind: z.literal("schedule"), schedule: Text }).readonly(),
]);

const NewProcessStepSchema = z
  .strictObject({
    name: Name,
    system: LandscapeKeySchema.optional(),
    reads: list(DataKeySchema).optional(),
    writes: list(DataKeySchema).optional(),
    id: Identifier.optional(),
  })
  .readonly();

const SetDescriptionSchema = z
  .strictObject({
    op: z.literal("setDescription"),
    element: ElementKeySchema,
    description: Description.nullable(),
  })
  .readonly();

const EnsureDepartmentSchema = z
  .strictObject({
    op: z.literal("ensureDepartment"),
    department: DepartmentKey.refine(
      (value) => !reservedWords.has(value.slice("org:".length)),
      "Reserved DSL words are not allowed as department ids; choose a key such as org:system_2",
    ),
    name: Name,
  })
  .readonly();

const AddRoleSchema = z
  .strictObject({
    op: z.literal("addRole"),
    department: DepartmentKey,
    name: Name,
    id: Identifier.optional(),
    count: Count.optional(),
    description: Description.optional(),
    uses: list(UsageSchema, (usage) => `${usage.target} ${usage.purpose ?? ""}`).optional(),
  })
  .readonly();

const UpdateRoleSchema = z
  .strictObject({
    op: z.literal("updateRole"),
    role: RoleKeySchema,
    name: Name.optional(),
    count: Count.nullable().optional(),
  })
  .refine((op) => op.name !== undefined || op.count !== undefined, {
    message: "Expected name or count",
  })
  .readonly();

const AddUsageSchema = z
  .strictObject({
    op: z.literal("addUsage"),
    by: UserKey,
    target: LandscapeKeySchema,
    purpose: Text.optional(),
  })
  .readonly();

const RemoveUsageSchema = z
  .strictObject({
    op: z.literal("removeUsage"),
    by: UserKey,
    target: LandscapeKeySchema,
  })
  .readonly();

const AddLocalSystemSchema = z
  .strictObject({
    op: z.literal("addLocalSystem"),
    department: DepartmentKey,
    name: Name,
    id: Identifier.optional(),
    category: DslValue.describe(SYSTEM_CATEGORY_DESCRIPTION).optional(),
    description: Description.optional(),
    external: z.boolean().optional(),
    usedBy: list(UserKey).optional(),
  })
  .superRefine((op, ctx) => {
    for (const [index, user] of (op.usedBy ?? []).entries()) {
      const department = namespaceOf(user) === "role" ? roleDepartment(user) : user;
      if (department !== op.department) {
        ctx.addIssue({
          code: "custom",
          message: "usedBy names the department or one of its roles",
          path: ["usedBy", index],
        });
      }
    }
  })
  .readonly();

const AddLocalInterfaceSchema = z
  .strictObject({
    op: z.literal("addLocalInterface"),
    department: DepartmentKey,
    name: Name,
    id: Identifier.optional(),
    source: LandscapeKeySchema,
    target: LandscapeKeySchema,
    bidirectional: z.boolean().optional(),
    protocol: DslValue.optional(),
    format: DslValue.optional(),
    trigger: InterfaceTriggerSchema.optional(),
    carries: list(DataKeySchema).optional(),
    description: Description.optional(),
  })
  .readonly();

const AddProcessSchema = z
  .strictObject({
    op: z.literal("addProcess"),
    department: DepartmentKey,
    name: Name,
    id: Identifier.optional(),
    bpmn: BpmnPath.optional(),
    steps: z.array(NewProcessStepSchema).max(EDIT_LIMITS.steps).readonly().optional(),
    reviewStatus: z.enum(REVIEW_STATUSES).optional(),
  })
  .readonly();

const RemoveDeclarationSchema = z
  .strictObject({
    op: z.literal("removeDeclaration"),
    element: DeclarationKey,
  })
  .readonly();

/** The fields of `linkStep` that an AI draft may set too: all but `calls`. */
const LINK_STEP_SHAPE = {
  op: z.literal("linkStep"),
  process: ProcessKeySchema,
  step: StepId,
  name: Name.nullable().optional(),
  system: LandscapeKeySchema.nullable().optional(),
  reads: list(DataKeySchema).optional(),
  writes: list(DataKeySchema).optional(),
  via: list(InterfaceKeySchema).optional(),
  performer: PerformerKeySchema.nullable().optional(),
  manual: z.boolean().describe(MANUAL_STEP_DESCRIPTION).optional(),
};
/** `linkStep`, with `calls`: the process that describes the step (spec 1.5, ADR-0048). */
const LinkStepSchema = z
  .strictObject({ ...LINK_STEP_SHAPE, calls: ProcessKeySchema.nullable().optional() })
  .readonly();
/**
 * `linkStep` in the interview's form (ADR-0022 update 2026-12-23): without `calls`, so the
 * assistant's tools neither offer a step's called process nor accept it.
 */
export const InterviewLinkStepSchema = z.strictObject(LINK_STEP_SHAPE).readonly();

const SetLanePerformerSchema = z
  .strictObject({
    op: z.literal("setLanePerformer"),
    process: ProcessKeySchema,
    lane: StepId,
    performer: PerformerKeySchema.nullable(),
  })
  .readonly();

const REMOVE_STEP_SHAPE = {
  op: z.literal("removeStep"),
  process: ProcessKeySchema,
  step: StepId,
};
/** The person's answer for documents that lose their last `describes` line (`LastLineAnswer`, ADR-0049 §3). */
const LAST_LINE_ANSWER = {
  keepDocuments: list(DocumentKeySchema).optional(),
  removeDocuments: list(DocumentKeySchema).optional(),
};
const RemoveStepSchema = z.strictObject({ ...REMOVE_STEP_SHAPE, ...LAST_LINE_ANSWER }).readonly();
/**
 * `removeStep` in the interview's form (ADR-0022 update 2026-12-27): without the answer for documents, which the
 * server gives itself there ("it stays").
 */
export const InterviewRemoveStepSchema = z.strictObject(REMOVE_STEP_SHAPE).readonly();

const SetProcessBpmnSchema = z
  .strictObject({
    op: z.literal("setProcessBpmn"),
    process: ProcessKeySchema,
    bpmn: BpmnPath.nullable(),
  })
  .readonly();

const MapLocalSchema = z
  .strictObject({
    op: z.literal("mapLocal"),
    local: LocalKey,
    target: MapTargetKey,
  })
  .superRefine((op, ctx) => {
    if (namespaceOf(op.target) !== namespaceOf(op.local)) {
      ctx.addIssue({
        code: "custom",
        message: "The target is in the namespace of the local element",
        path: ["target"],
      });
    } else if (op.target === op.local) {
      ctx.addIssue({
        code: "custom",
        message: "A local element does not map to itself",
        path: ["target"],
      });
    }
  })
  .readonly();

const PromoteLocalSchema = z
  .strictObject({
    op: z.literal("promoteLocal"),
    local: LocalKey,
    file: CatalogPath.optional(),
    id: Identifier.optional(),
  })
  .readonly();

/**
 * ADR-0026: a data key (an attribute group, or an object for its implicit group; the planner
 * checks which) and a department. Whether it is the caller's department the server checks.
 */
const SetMaintainedBySchema = z
  .strictObject({
    op: z.literal("setMaintainedBy"),
    group: DataKeySchema,
    department: DepartmentKey,
    maintains: z.boolean(),
  })
  .readonly();

const SetDepartmentPartOfSchema = z
  .strictObject({
    op: z.literal("setDepartmentPartOf"),
    department: DepartmentKey,
    partOf: DepartmentKey.nullable(),
  })
  .readonly();
const SetDepartmentSitesSchema = z
  .strictObject({
    op: z.literal("setDepartmentSites"),
    department: DepartmentKey,
    sites: list(SiteKeySchema),
  })
  .readonly();
const SetProcessCategorySchema = z
  .strictObject({
    op: z.literal("setProcessCategory"),
    process: ProcessKeySchema,
    category: z.enum(PROCESS_CATEGORIES).nullable(),
  })
  .readonly();
const RenameProcessSchema = z
  .strictObject({
    op: z.literal("renameProcess"),
    process: ProcessKeySchema,
    name: Name,
  })
  .readonly();
const SetProcessCapabilitiesSchema = z
  .strictObject({
    op: z.literal("setProcessCapabilities"),
    process: ProcessKeySchema,
    capabilities: list(CapabilityKeySchema),
  })
  .readonly();

/**
 * ADR-0032: a catalog system. `owner` a department, `sites` sites; whether they exist and
 * are of that kind the planner checks. `category` is an open set like `addLocalSystem.category`,
 * without the interview's description (the interview never offers catalog operations).
 */
const AddSystemSchema = z
  .strictObject({
    op: z.literal("addSystem"),
    name: Name,
    id: Identifier.optional(),
    file: CatalogPath.optional(),
    category: DslValue.optional(),
    vendor: Text.optional(),
    owner: DepartmentKey.optional(),
    level: Level.optional(),
    sites: list(SiteKeySchema).optional(),
    external: z.boolean().optional(),
    description: Description.optional(),
    url: Url.optional(),
    tags: list(Text).optional(),
  })
  .readonly();

/** ADR-0032: a catalog interface, with the fields of `addLocalInterface` plus `middleware` and `owner`. */
const AddInterfaceSchema = z
  .strictObject({
    op: z.literal("addInterface"),
    name: Name,
    id: Identifier.optional(),
    file: CatalogPath.optional(),
    source: LandscapeKeySchema,
    target: LandscapeKeySchema,
    bidirectional: z.boolean().optional(),
    protocol: DslValue.optional(),
    format: DslValue.optional(),
    trigger: InterfaceTriggerSchema.optional(),
    carries: list(DataKeySchema).optional(),
    middleware: LandscapeKeySchema.optional(),
    owner: DepartmentKey.optional(),
    description: Description.optional(),
  })
  .readonly();

/** A catalog master-data object: `data:<id>` (whether it is one the planner checks). */
const MasterDataKeySchema = key<DataKey>(
  "Expected a master-data object key such as data:material",
  {
    namespace: "data",
    segments: 1,
  },
);

/** ADR-0032: a catalog Stammdaten object; its groups follow with `addMasterDataGroup`. */
const AddMasterDataSchema = z
  .strictObject({
    op: z.literal("addMasterData"),
    name: Name,
    id: Identifier.optional(),
    key: Text.optional(),
    owner: DepartmentKey.optional(),
  })
  .readonly();

/**
 * ADR-0032: one row of the Stammdaten matrix, an attribute group of a catalog object with
 * exactly one `leading` system (ADR-0005). Without `name` the object's implicit group, so an `id`
 * needs a `name`; whether the object mixes both styles (C4V-MD-005) the planner checks.
 */
const AddMasterDataGroupSchema = z
  .strictObject({
    op: z.literal("addMasterDataGroup"),
    object: MasterDataKeySchema,
    id: Identifier.optional(),
    name: Name.optional(),
    leading: LandscapeKeySchema,
    maintainedBy: list(DepartmentKey).optional(),
    consumers: list(LandscapeKeySchema).optional(),
    attributes: list(Text).optional(),
  })
  .refine((op) => op.id === undefined || op.name !== undefined, {
    message: "Expected a name for the group id; without both the group is the implicit one",
    path: ["name"],
  })
  .readonly();

/**
 * What `setElementField` addresses (`elementFieldKind` of `@c4visual/model`): a
 * catalog system `element:<id>`, interface `interface:<id>`, Stammdaten object `data:<id>`,
 * attribute group `data:<object>.<group>`, (`name` only) capability `capability:<id>` or
 * field `field:<object>.<field>` (a local object's `field:<department>.<object>.<field>`).
 * Whether it is declared and of that kind the planner checks. The check is the model's
 * function itself, so the two never drift.
 */
const ElementFieldTargetSchema = z.custom<ElementFieldTarget>(
  (value) => typeof value === "string" && elementFieldKind(value) !== undefined,
  "Expected the key of a catalog system, interface, Stammdaten object, attribute group, capability or field, such as element:erp, data:material.dispo or field:kunde.nummer",
);

/** A field's `type` (spec §8, spec 1.1). */
const FieldTypeSchema = z.enum(FIELD_TYPES);

/** One code of a field's code list: `value "MB" "Maschinenbau"`, or the code alone. */
const FieldValueSchema = z.strictObject({ code: Text, label: Text.optional() }).readonly();

/** A field's code list, each code once, in order. */
const FieldValues = list(FieldValueSchema, (value) => value.code);

/**
 * ADR-0032: one field of an existing catalog element. Exactly one field, from the closed
 * list of the element's kind (`ELEMENT_FIELDS`); each field takes the values `addSystem`,
 * `addInterface` and `addMasterData(Group)` take for it, a list replaces the list. `null` on a
 * scalar field and the empty list on a list field clear it (ADR-0022 field rules); `name`
 * and `external` (`false` removes the flag) take no `null`.
 */
const SetElementFieldSchema = z
  .strictObject({
    op: z.literal("setElementField"),
    element: ElementFieldTargetSchema,
    name: Name.optional(),
    category: DslValue.nullable().optional(),
    vendor: Text.nullable().optional(),
    owner: DepartmentKey.nullable().optional(),
    level: Level.nullable().optional(),
    sites: list(SiteKeySchema).optional(),
    external: z.boolean().optional(),
    url: Url.nullable().optional(),
    tags: list(Text).optional(),
    description: Description.nullable().optional(),
    protocol: DslValue.nullable().optional(),
    format: DslValue.nullable().optional(),
    trigger: InterfaceTriggerSchema.nullable().optional(),
    middleware: LandscapeKeySchema.nullable().optional(),
    carries: list(DataKeySchema).optional(),
    key: Text.nullable().optional(),
    consumers: list(LandscapeKeySchema).optional(),
    attributes: list(Text).optional(),
    type: FieldTypeSchema.nullable().optional(),
    keyField: z.boolean().optional(),
    unit: Text.nullable().optional(),
    unitField: FieldKeySchema.nullable().optional(),
    values: FieldValues.optional(),
    references: DataKeySchema.nullable().optional(),
    aliases: list(Text).optional(),
    caveats: list(Text).optional(),
  })
  .superRefine((op, ctx) => {
    const present = ELEMENT_FIELD_NAMES.filter((field) => op[field] !== undefined);
    if (present.length !== 1) {
      ctx.addIssue({
        code: "custom",
        message: `Expected exactly one field: ${ELEMENT_FIELD_NAMES.join(", ")}`,
      });
    }
    const kind = elementFieldKind(op.element);
    if (kind === undefined) return;
    const fields: readonly string[] = ELEMENT_FIELDS[kind];
    for (const field of present) {
      if (fields.includes(field)) continue;
      ctx.addIssue({
        code: "custom",
        message: `${field} is no field of ${op.element} (${kind}); its fields are ${fields.join(", ")}`,
        path: [field],
      });
    }
  })
  .readonly();

/**
 * What `setProperty` addresses (`propertyTargetKind` of `@c4visual/model`): the keys of
 * `setElementField` (fields included), and a capability `capability:<id>`, a module
 * `element:<system>.<module>`, the org structure `org:<id>` (ADR-0009), and a process with the keys of `PROCESS_PROPERTIES`. Whether it is declared
 * and of that kind the planner checks. The check is the model's function itself, so the two never
 * drift.
 */
const PropertyTargetSchema = z.custom<PropertyTarget>(
  (value) => typeof value === "string" && propertyTargetKind(value) !== undefined,
  "Expected the key of a catalog system, module, interface, Stammdaten object or attribute group, a field, a capability, an org element or a process, such as element:erp, field:kunde.nummer, capability:vertrieb, org:werk_a or process:o2c",
);

/**
 * ADR-0032: one `properties` entry of an existing declaration (spec §5); `value: null`
 * removes the entry.
 */
const SetPropertySchema = z
  .strictObject({
    op: z.literal("setProperty"),
    element: PropertyTargetSchema,
    key: Text,
    value: Text.nullable(),
  })
  .refine(({ element, key }) => isSettableProperty(propertyTargetKind(element) ?? "system", key), {
    path: ["key"],
    error: "Expected business_owner: a process's other properties have operations of their own",
  })
  .readonly();

/**
 * ADR-0032 (update 2026-11-14): a catalog transaction data object, with the system or module where
 * its records are created.
 */
const AddTransactionDataSchema = z
  .strictObject({
    op: z.literal("addTransactionData"),
    name: Name,
    id: Identifier.optional(),
    origin: LandscapeKeySchema.optional(),
  })
  .readonly();

/** ADR-0032 (update 2026-11-14): the `origin` of a catalog transaction data object `data:<id>`. */
const SetOriginSchema = z
  .strictObject({
    op: z.literal("setOrigin"),
    data: key<DataKey>("Expected a transaction data key such as data:kundenauftrag", {
      namespace: "data",
      segments: 1,
    }),
    origin: LandscapeKeySchema,
  })
  .readonly();

/**
 * ADR-0032 (update 2026-11-14): a site in the workspace's company block, as the import's
 * systems sheet names it.
 */
const AddSiteSchema = z
  .strictObject({
    op: z.literal("addSite"),
    name: Name,
    id: Identifier.optional(),
    city: Text.optional(),
  })
  .readonly();

/**
 * ADR-0032 (update 2026-11-14): a catalog capability, nested in `parent` when given (the
 * import's capabilities sheet).
 */
const AddCapabilitySchema = z
  .strictObject({
    op: z.literal("addCapability"),
    name: Name,
    id: Identifier.optional(),
    parent: CapabilityKeySchema.optional(),
    description: Description.optional(),
  })
  .readonly();

/**
 * ADR-0032 (update 2026-11-14): a catalog system `element:<id>` or module
 * `element:<system>.<module>` supports a capability.
 */
const SupportCapabilitySchema = z
  .strictObject({
    op: z.literal("supportCapability"),
    element: key<LandscapeKey>(
      "Expected the key of a catalog system or module, such as element:erp or element:erp.pps",
      { namespace: "element", segments: 1 },
      { namespace: "element", segments: 2 },
    ),
    capability: CapabilityKeySchema,
  })
  .readonly();

/** `direction up | down` of a measure (spec §12, spec 1.1). */
const MeasureDirectionSchema = z.enum(MEASURE_DIRECTIONS);

/**
 * ADR-0022 update 2026-11-28: a KPI in the department's folder. Whether the
 * department exists and the id is free the planner checks.
 */
const AddMeasureSchema = z
  .strictObject({
    op: z.literal("addMeasure"),
    department: DepartmentKey,
    name: Name,
    id: Identifier.optional(),
    description: Description.optional(),
    unit: Text.optional(),
    direction: MeasureDirectionSchema.optional(),
    target: Text.optional(),
    aliases: list(Text).optional(),
    caveats: list(Text).optional(),
    questions: list(Text).optional(),
  })
  .readonly();

/**
 * ADR-0022 update 2026-11-28: a report in the department's folder. `system` a
 * system, `measures` measures, `recipients` departments, roles and actors; whether they exist
 * and are of that kind the planner checks.
 */
const AddReportSchema = z
  .strictObject({
    op: z.literal("addReport"),
    department: DepartmentKey,
    name: Name,
    id: Identifier.optional(),
    system: LandscapeKeySchema.optional(),
    measures: list(MeasureKeySchema).optional(),
    recipients: list(PerformerKeySchema).optional(),
    schedule: Text.optional(),
    description: Description.optional(),
    aliases: list(Text).optional(),
  })
  .readonly();

/** Exactly one of `fields` is present (`setMeasureField`, `setReportField`). */
function exactlyOneField(fields: readonly string[]) {
  return (op: Readonly<Record<string, unknown>>, ctx: z.RefinementCtx) => {
    const present = fields.filter((field) => op[field] !== undefined);
    if (present.length !== 1) {
      ctx.addIssue({ code: "custom", message: `Expected exactly one field: ${fields.join(", ")}` });
    }
  };
}

/** The business statements of a measure in `setMeasureField`. */
const MEASURE_BUSINESS_SHAPE = {
  op: z.literal("setMeasureField"),
  measure: MeasureKeySchema,
  description: Description.nullable().optional(),
  unit: Text.nullable().optional(),
  direction: MeasureDirectionSchema.nullable().optional(),
  target: Text.nullable().optional(),
  aliases: list(Text).optional(),
  caveats: list(Text).optional(),
  questions: list(Text).optional(),
};

/**
 * What a measure is computed `from` (spec 1.1): a field `field:<object>.<field>` (a local
 * object's `field:<department>.<object>.<field>`) or a transactionData or masterData
 * `data:<object>`. Whether it is declared and of that kind the planner checks.
 */
const MeasureSourceSchema = key<FieldKey | DataKey>(
  "Expected a field key such as field:rechnung.nettowert, or the key of a transactionData or masterData such as data:rechnung",
  { namespace: "field", segments: 2 },
  { namespace: "field", segments: 3 },
  { namespace: "data", segments: 1 },
  { namespace: "data", segments: 2 },
);

/**
 * A field path (spec 1.1, ADR-0040 §4) as `Measure.time` holds it: the field keys from the start
 * field to the field it ends at, one per `->` hop (`["field:rechnung.kunde",
 * "field:kunde.branche"]`). Whether each hop is a field of the object the field before
 * references the planner checks.
 */
const DataPathSchema = z.array(FieldKeySchema).min(1).max(EDIT_LIMITS.list).readonly();

/** A `where` filter (spec 1.1): a path to a `code` or `boolean` field, `in` or `notIn` its values. */
const MeasureFilterSchema = z
  .strictObject({
    path: DataPathSchema,
    operator: z.enum(FILTER_OPERATORS),
    values: z
      .array(Text)
      .min(1)
      .max(EDIT_LIMITS.list)
      .refine((items) => uniqueItems(items, String), "Expected each value once")
      .readonly(),
  })
  .readonly();

/**
 * A `formula` (spec 1.1, ADR-0040 §5) as `Measure.formula` holds it: numbers as the DSL writes
 * them, measures `measure:<id>`, operations of one precedence level, nested at most 32 deep
 * (`isMeasureFormula`, checked with a loop).
 */
const MeasureFormulaSchema = z.custom<MeasureFormula>(
  (value) => isMeasureFormula(value, EDIT_LIMITS.list),
  "Expected a formula: numbers, measure keys and operations of +, - or *, / with two or more operands",
);

/** The identity of a path in a list (each path once). */
function pathIdentity(path: readonly string[]): string {
  return path.join(" -> ");
}

/**
 * ADR-0022 update 2026-11-28: one field of an existing measure, from the closed
 * list `MEASURE_FIELDS`: the business statements and the data links. `null` on a scalar
 * field and the empty list on a list field clear it.
 */
const SetMeasureFieldSchema = z
  .strictObject({
    ...MEASURE_BUSINESS_SHAPE,
    from: MeasureSourceSchema.nullable().optional(),
    aggregation: z.enum(MEASURE_AGGREGATIONS).nullable().optional(),
    time: DataPathSchema.nullable().optional(),
    overTime: z.enum(OVER_TIME_AGGREGATIONS).nullable().optional(),
    by: list(DataPathSchema, pathIdentity).optional(),
    where: list(MeasureFilterSchema, (filter) =>
      JSON.stringify([filter.path, filter.operator, filter.values]),
    ).optional(),
    formula: MeasureFormulaSchema.nullable().optional(),
  })
  .superRefine(exactlyOneField(MEASURE_FIELDS))
  .readonly();

/** The business fields of a measure: `MEASURE_FIELDS` without the data links. */
const MEASURE_BUSINESS_FIELDS = MEASURE_FIELDS.filter(
  (field) => !(MEASURE_DATA_LINK_FIELDS as readonly string[]).includes(field),
);

/**
 * ADR-0017 update 2026-11-28: `setMeasureField` in the interview's form, what its draft
 * tools offer: exactly one business statement of a KPI (`description`, `unit`, `direction`,
 * `target`, `aliases`, `caveats`, `questions`), never a data link (`MEASURE_DATA_LINK_FIELDS`):
 * linking a KPI to data is the Expert's modelling work. Every value it accepts is a
 * `setMeasureField` of `EditOperationSchema`.
 */
export const InterviewSetMeasureFieldSchema = z
  .strictObject(MEASURE_BUSINESS_SHAPE)
  .superRefine(exactlyOneField(MEASURE_BUSINESS_FIELDS))
  .readonly();

/**
 * ADR-0022 update 2026-11-28: one field of an existing report, from the closed list
 * `REPORT_FIELDS`, with `setMeasureField`'s rules.
 */
const SetReportFieldSchema = z
  .strictObject({
    op: z.literal("setReportField"),
    report: ReportKeySchema,
    system: LandscapeKeySchema.nullable().optional(),
    measures: list(MeasureKeySchema).optional(),
    recipients: list(PerformerKeySchema).optional(),
    schedule: Text.nullable().optional(),
    description: Description.nullable().optional(),
    aliases: list(Text).optional(),
  })
  .superRefine(exactlyOneField(REPORT_FIELDS))
  .readonly();

/**
 * ADR-0022 update 2026-11-28: a field in an attribute group, a master-data object's
 * implicit group or transaction data (`data`). The present fields are the attributes it sets
 * (ADR-0041); a unit is a literal or a field, not both. Whether `data` holds a record, the id is
 * free and the references resolve the planner checks.
 */
const AddFieldSchema = z
  .strictObject({
    op: z.literal("addField"),
    data: DataKeySchema,
    name: Name,
    id: Identifier.optional(),
    description: Description.optional(),
    type: FieldTypeSchema.optional(),
    keyField: z.boolean().optional(),
    unit: Text.optional(),
    unitField: FieldKeySchema.optional(),
    values: FieldValues.optional(),
    references: DataKeySchema.optional(),
    aliases: list(Text).optional(),
    caveats: list(Text).optional(),
  })
  .refine((op) => op.unit === undefined || op.unitField === undefined, {
    message: "Expected one unit: a literal (unit) or a field (unitField), not both",
    path: ["unitField"],
  })
  .readonly();

/**
 * ADR-0041: `addField` in its key-user form, what the interview's draft tools
 * offer: the id, the display name, the meaning, the code list, the aliases and the caveats, never
 * `type`, `keyField`, `unit`, `unitField` or `references` (`KEYUSER_ADD_FIELD` of
 * `@c4visual/model`). Every value it accepts is an `addField` of `EditOperationSchema`.
 */
export const KeyUserAddFieldSchema = z
  .strictObject({
    op: z.literal("addField"),
    data: DataKeySchema,
    name: Name,
    id: Identifier.optional(),
    description: Description.optional(),
    values: FieldValues.optional(),
    aliases: list(Text).optional(),
    caveats: list(Text).optional(),
  })
  .readonly();

/** The fields a key user sets on an existing field (`KEYUSER_SET_FIELD` of `@c4visual/model`). */
const KEYUSER_FIELD_FIELDS = ["description", "values", "aliases", "caveats"] as const;

/**
 * ADR-0041: `setElementField` on an existing field in its key-user form: exactly
 * one of its meaning, code list, aliases and caveats, never its display name, `type`, `keyField`,
 * `unit`, `unitField` or `references`. Every value it accepts is a `setElementField` of
 * `EditOperationSchema`.
 */
export const KeyUserSetFieldSchema = z
  .strictObject({
    op: z.literal("setElementField"),
    element: FieldKeySchema,
    description: Description.nullable().optional(),
    values: FieldValues.optional(),
    aliases: list(Text).optional(),
    caveats: list(Text).optional(),
  })
  .superRefine(exactlyOneField(KEYUSER_FIELD_FIELDS))
  .readonly();

/**
 * ADR-0022 update 2026-11-28: „Attribute in Felder umwandeln“, the `attributes` list
 * of an attribute group or of a master-data object without groups becomes fields.
 */
const AttributesToFieldsSchema = z
  .strictObject({ op: z.literal("attributesToFields"), data: DataKeySchema })
  .readonly();

/** ADR-0022 update 2026-11-28: the `grain` label of transaction data; `null` removes it. */
const SetGrainSchema = z
  .strictObject({ op: z.literal("setGrain"), data: DataKeySchema, grain: Text.nullable() })
  .readonly();

/** ADR-0022 update 2026-11-28: the `partOf` header of transaction data; `null` removes it. */
const SetPartOfSchema = z
  .strictObject({
    op: z.literal("setPartOf"),
    data: DataKeySchema,
    partOf: DataKeySchema.nullable(),
  })
  .readonly();

/** ADR-0022 update 2026-11-28: `snapshot periodic` of transaction data; `null` removes it. */
const SetSnapshotSchema = z
  .strictObject({
    op: z.literal("setSnapshot"),
    data: DataKeySchema,
    snapshot: z.enum(SNAPSHOT_KINDS).nullable(),
  })
  .readonly();

// ── Physical schemas (ADR-0022 update 2026-11-29, ADR-0042) ─────────────────
// Catalog operations for Experts and admins ("IT only"). Keys of namespace `schema` by depth: a
// schema `schema:<schema>`, a table `schema:<schema>.<table>`, a column
// `schema:<schema>.<table>.<column>`. Whether a key is declared, of an accepted kind and in the
// catalog the planner checks.

const SchemaKeySchema = key<SchemaKey>("Expected a schema key such as schema:erp_dbo", {
  namespace: "schema",
  segments: 1,
});
const TableKeySchema = key<SchemaKey>("Expected a table key such as schema:erp_dbo.rechnungskopf", {
  namespace: "schema",
  segments: 2,
});
const ColumnKeySchema = key<SchemaKey>(
  "Expected a column key such as schema:erp_dbo.rechnungskopf.nummer",
  { namespace: "schema", segments: 3 },
);

/** What a table `holds` (ADR-0042 §2, §5): a data key, or the org dimensions `site`, `legalEntity`. */
const TableHoldingSchema = z.union([DataKeySchema, z.enum(["site", "legalEntity"])]);

/** `landing "<database>" "<schema>"` (ADR-0042 §9). */
const SchemaLandingSchema = z.strictObject({ database: Text, schema: Text }).readonly();

/** A column's fields (`COLUMN_FIELDS`) as a new column carries them. */
const NEW_COLUMN_SHAPE = {
  name: Name,
  id: Identifier.optional(),
  description: Description.optional(),
  key: z.boolean().optional(),
  datatype: Text.optional(),
  maps: DataPathSchema.optional(),
  references: ColumnKeySchema.optional(),
  surrogate: z.boolean().optional(),
  history: z.enum(HISTORY_ROLES).optional(),
  caveats: list(Text).optional(),
};

/** A column of `addTable`; columns are unique by id, else by physical name. */
const NewColumnSchema = z.strictObject(NEW_COLUMN_SHAPE).readonly();

/** A schema of one system or container, in `file` or `catalog/schemas/<system>.c4v`. */
const AddSchemaSchema = z
  .strictObject({
    op: z.literal("addSchema"),
    name: Name,
    system: LandscapeKeySchema,
    id: Identifier.optional(),
    file: CatalogPath.optional(),
    description: Description.optional(),
    database: Text.optional(),
    landing: SchemaLandingSchema.optional(),
    dialect: z.enum(SQL_DIALECTS).optional(),
    caveats: list(Text).optional(),
  })
  .readonly();

/** A table of a schema, carrying its columns (one operation for a new table). */
const AddTableSchema = z
  .strictObject({
    op: z.literal("addTable"),
    schema: SchemaKeySchema,
    name: Name,
    id: Identifier.optional(),
    description: Description.optional(),
    holds: list(TableHoldingSchema).optional(),
    kind: z.enum(TABLE_KINDS).optional(),
    loadsFrom: list(TableKeySchema).optional(),
    dbt: Text.optional(),
    caveats: list(Text).optional(),
    columns: list(NewColumnSchema, (column) => column.id ?? `"${column.name}"`).optional(),
  })
  .readonly();

/** A column of a table. */
const AddColumnSchema = z
  .strictObject({ op: z.literal("addColumn"), table: TableKeySchema, ...NEW_COLUMN_SHAPE })
  .readonly();

/** One field of `SCHEMA_FIELDS`; `null` and the empty list clear it. */
const SetSchemaFieldSchema = z
  .strictObject({
    op: z.literal("setSchemaField"),
    schema: SchemaKeySchema,
    database: Text.nullable().optional(),
    landing: SchemaLandingSchema.nullable().optional(),
    dialect: z.enum(SQL_DIALECTS).nullable().optional(),
    caveats: list(Text).optional(),
  })
  .superRefine(exactlyOneField(SCHEMA_FIELDS))
  .readonly();

/** One field of `TABLE_FIELDS`; `null` and the empty list clear it. */
const SetTableFieldSchema = z
  .strictObject({
    op: z.literal("setTableField"),
    table: TableKeySchema,
    holds: list(TableHoldingSchema).optional(),
    loadsFrom: list(TableKeySchema).optional(),
    dbt: Text.nullable().optional(),
    kind: z.enum(TABLE_KINDS).nullable().optional(),
    caveats: list(Text).optional(),
  })
  .superRefine(exactlyOneField(TABLE_FIELDS))
  .readonly();

/** One field of `COLUMN_FIELDS`; `null`, the empty list and a flag `false` clear it. */
const SetColumnFieldSchema = z
  .strictObject({
    op: z.literal("setColumnField"),
    column: ColumnKeySchema,
    key: z.boolean().optional(),
    datatype: Text.nullable().optional(),
    maps: DataPathSchema.nullable().optional(),
    references: ColumnKeySchema.nullable().optional(),
    surrogate: z.boolean().optional(),
    history: z.enum(HISTORY_ROLES).nullable().optional(),
    caveats: list(Text).optional(),
  })
  .superRefine(exactlyOneField(COLUMN_FIELDS))
  .readonly();

/**
 * One semantic edit operation (`EditOperation` of `@c4visual/model`, ADR-0022): strict objects
 * discriminated by `op`, keys checked per position (namespace and depth: `org:<id>`,
 * `role:<department>.<id>`, local `<namespace>:<department>.<id>`), texts limited by
 * `EDIT_LIMITS` and free of control characters, list items unique. What needs the model (does the
 * key exist, is it of an accepted kind, is it the caller's department) the planner checks
 * (`invalid_edit`). Parsed operations are frozen.
 */
/**
 * Value streams (ADR-0043, spec 1.3; ADR-0022 update 2026-12-05): a catalog value stream with its
 * stages, a stage added to one, a process's place on a stream and its hand-offs. Whether the keys
 * exist and are of that kind the planner checks.
 */
const NewStageSchema = z.strictObject({ name: Name, id: Identifier.optional() }).readonly();
const AddValueStreamSchema = z
  .strictObject({
    op: z.literal("addValueStream"),
    name: Name,
    id: Identifier.optional(),
    description: Description.optional(),
    stages: z.array(NewStageSchema).max(EDIT_LIMITS.list).readonly().optional(),
  })
  .readonly();
const AddStageSchema = z
  .strictObject({
    op: z.literal("addStage"),
    valueStream: ValueStreamKeySchema,
    name: Name,
    id: Identifier.optional(),
    before: StageKeySchema.optional(),
  })
  .readonly();
const SetProcessStageSchema = z
  .strictObject({
    op: z.literal("setProcessStage"),
    process: ProcessKeySchema,
    valueStream: ValueStreamKeySchema,
    stage: StageKeySchema.nullable(),
  })
  .readonly();
const followUp = <Op extends string>(op: Op) =>
  z
    .strictObject({ op: z.literal(op), process: ProcessKeySchema, followUp: ProcessKeySchema })
    .readonly();
const AddFollowUpSchema = followUp("addFollowUp");
const RemoveFollowUpSchema = followUp("removeFollowUp");
const DeclineHandOffSchema = followUp("declineHandOff");
/**
 * `removeProcess` (ADR-0022 update 2026-12-06): a department's process, with the own department's
 * `triggers`, `notTriggers` and steps' `calls` naming it when `removeReferences` is `true`.
 */
const RemoveProcessSchema = z
  .strictObject({
    op: z.literal("removeProcess"),
    process: ProcessKeySchema,
    removeReferences: z.boolean().optional(),
    ...LAST_LINE_ANSWER,
  })
  .readonly();
/**
 * `archiveProcess` and `restoreProcess` (ADR-0022 update 2026-12-06, #272): a department's
 * process's `lifecycle "end_of_life"` set or removed.
 */
const ArchiveProcessSchema = z
  .strictObject({ op: z.literal("archiveProcess"), process: ProcessKeySchema })
  .readonly();
const RestoreProcessSchema = z
  .strictObject({ op: z.literal("restoreProcess"), process: ProcessKeySchema })
  .readonly();
/**
 * A process's review status (`review_status`, ADR-0022 update 2026-12-12, #402): set to one of
 * `REVIEW_STATUSES` or removed (`null`).
 */
export const ReviewStatusSchema = z.enum(REVIEW_STATUSES);
const SetProcessReviewStatusSchema = z
  .strictObject({
    op: z.literal("setProcessReviewStatus"),
    process: ProcessKeySchema,
    status: ReviewStatusSchema.nullable(),
  })
  .readonly();

/**
 * `setProcessReviewStatus` in its interview form (ADR-0017 update 2026-12-12, #402): `draft` or
 * `in_review` for the department's processes; „Abgestimmt“ and „Überarbeitung nötig“ are a
 * review's verdict, never the interview's (the server's draft step refuses them as well).
 */
export const InterviewSetProcessReviewStatusSchema = z
  .strictObject({
    op: z.literal("setProcessReviewStatus"),
    process: ProcessKeySchema,
    status: z
      .enum(["draft", "in_review"])
      .describe(
        "draft (Entwurf) or in_review (In Abstimmung) when the participants say the process is ready to be agreed; never approved",
      ),
  })
  .readonly();

/** A `describes` line (ADR-0049): a process or one of its steps, or in the catalog a system, module or interface. */
const DocumentTargetSchema = z
  .strictObject({
    target: DocumentTargetKeySchema,
    step: StepId.optional(),
  })
  .readonly();
const Describes = list(DocumentTargetSchema, ({ target, step }) =>
  JSON.stringify([target, step ?? null]),
);
/** The text of a document: a `.md` file below `catalog/` or a department's folder. */
const DocumentPath = z
  .string()
  .refine(
    (path) => isWorkspaceFilePath(path) && isDocumentPath(path),
    "Expected a .md file under departments/<id>/ or catalog/",
  );
/**
 * The document operations (ADR-0022 update 2026-12-27, #562). The text of a `file` comes with them as an extra
 * change; the planner checks where it lies and which `kind` and targets fit the place.
 */
const AddDocumentSchema = z
  .strictObject({
    op: z.literal("addDocument"),
    department: DepartmentKey.optional(),
    name: Name,
    id: Identifier.optional(),
    kind: z.enum(DOCUMENT_KINDS),
    file: DocumentPath.optional(),
    url: Url.optional(),
    describes: Describes.optional(),
  })
  .refine((op) => (op.file === undefined) !== (op.url === undefined), {
    message: "Expected either the text's file or its url",
    path: ["url"],
  })
  .readonly();
const RenameDocumentSchema = z
  .strictObject({ op: z.literal("renameDocument"), document: DocumentKeySchema, name: Name })
  .readonly();
const SetDocumentFieldSchema = z
  .strictObject({
    op: z.literal("setDocumentField"),
    document: DocumentKeySchema,
    kind: z.enum(DOCUMENT_KINDS).optional(),
    file: DocumentPath.optional(),
    url: Url.optional(),
    describes: Describes.optional(),
  })
  .superRefine(exactlyOneField(DOCUMENT_FIELDS))
  .readonly();
const RemoveDocumentSchema = z
  .strictObject({ op: z.literal("removeDocument"), document: DocumentKeySchema })
  .readonly();

export const EditOperationSchema = z.discriminatedUnion("op", [
  SetDescriptionSchema,
  EnsureDepartmentSchema,
  AddRoleSchema,
  UpdateRoleSchema,
  AddUsageSchema,
  RemoveUsageSchema,
  AddLocalSystemSchema,
  AddLocalInterfaceSchema,
  AddProcessSchema,
  RemoveDeclarationSchema,
  LinkStepSchema,
  SetLanePerformerSchema,
  RemoveStepSchema,
  SetProcessBpmnSchema,
  MapLocalSchema,
  PromoteLocalSchema,
  SetMaintainedBySchema,
  SetDepartmentPartOfSchema,
  SetDepartmentSitesSchema,
  SetProcessCategorySchema,
  SetProcessCapabilitiesSchema,
  AddSystemSchema,
  AddInterfaceSchema,
  AddMasterDataSchema,
  AddMasterDataGroupSchema,
  SetElementFieldSchema,
  SetPropertySchema,
  AddTransactionDataSchema,
  SetOriginSchema,
  AddSiteSchema,
  AddCapabilitySchema,
  SupportCapabilitySchema,
  RenameProcessSchema,
  AddMeasureSchema,
  AddReportSchema,
  SetMeasureFieldSchema,
  SetReportFieldSchema,
  AddFieldSchema,
  AttributesToFieldsSchema,
  SetGrainSchema,
  SetPartOfSchema,
  SetSnapshotSchema,
  AddSchemaSchema,
  AddTableSchema,
  AddColumnSchema,
  SetSchemaFieldSchema,
  SetTableFieldSchema,
  SetColumnFieldSchema,
  AddValueStreamSchema,
  AddStageSchema,
  SetProcessStageSchema,
  AddFollowUpSchema,
  RemoveFollowUpSchema,
  DeclineHandOffSchema,
  RemoveProcessSchema,
  ArchiveProcessSchema,
  RestoreProcessSchema,
  SetProcessReviewStatusSchema,
  AddDocumentSchema,
  RenameDocumentSchema,
  SetDocumentFieldSchema,
  RemoveDocumentSchema,
]);

/** The fallback is accepted only by trusted interview callers, never the ordinary edit schema. */
export const WriteDepartmentTextSchema = z
  .strictObject({
    op: z.literal("writeDepartmentText"),
    path: z
      .string()
      .refine(
        (path) =>
          path.isWellFormed() &&
          isWorkspaceFilePath(path) &&
          path.startsWith("departments/") &&
          path.endsWith(".c4v"),
        "Expected a safe .c4v path under the interview department",
      ),
    mode: z.enum(["create", "append"]),
    text: z
      .string()
      .min(1)
      .max(INTERVIEW_TEXT_MAX_LENGTH)
      .refine(
        (text) =>
          text.isWellFormed() &&
          text.trim() !== "" &&
          !/(?![\t\r\n])[\p{Cc}\p{Zl}\p{Zp}]/u.test(text),
        "Expected nonblank DSL text without control characters",
      ),
  })
  .readonly();
export const InterviewOperationSchema = z.discriminatedUnion("op", [
  ...EditOperationSchema.options,
  WriteDepartmentTextSchema,
]);

/** The operations of one request: 1 to `EDIT_LIMITS.operations`, applied in order. */
const EditOperations = z.array(EditOperationSchema).min(1).max(EDIT_LIMITS.operations);

/** An `EditFailure` of `@c4visual/model`: a planner's refusal, `reason` and `params`. */
export const EditFailureSchema = z
  .strictObject({
    reason: z.enum(EDIT_FAILURE_REASONS),
    params: EditParamsSchema,
  })
  .readonly();

/**
 * Refs the edit routes plan on and write to: `main`, `scenario/<slug>` and `proposal/<id>` (an
 * Expert's commit to a proposal ref is appended through the server's ProposalService). Not tags,
 * not commit ids.
 */
export const EditableRef = RefName.refine((value) => {
  const kind = refKind(value);
  return kind === "main" || kind === "scenario" || kind === "proposal";
}, "Edits go to main, a scenario or a proposal branch");

export type EditableRef = z.infer<typeof EditableRef>;

/** Path params of the edit routes. */
export const EditTargetParams = z.strictObject({
  ref: EditableRef,
});

export type EditTargetParams = z.infer<typeof EditTargetParams>;

/**
 * Opaque, stable hash of a plan's resulting `FileChanges` (the engine's `applyOperations`); of a direct commit also of what the overwritten files held.
 * Clients only pass it back; compare it as a string.
 */
export const PlanHash = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, "Expected a plan hash");

export type PlanHash = z.infer<typeof PlanHash>;

/**
 * Body of `previewEdits`. `extraChanges` are generated files that come with the operations (the
 * template `.bpmn` of "Neuer Prozess" with "Diagramm zeichnen"), for paths the operations do
 * not plan: they are part of the plan, its `planHash` and its authorized paths, as they are at
 * `commitEdits`, so a commit with them needs a preview with the same ones.
 */
export const PreviewEditsRequest = z.strictObject({
  operations: EditOperations,
  extraChanges: FileChangesShape.optional(),
});

export type PreviewEditsRequest = z.infer<typeof PreviewEditsRequest>;

/** What a plan does to a file of the ref. */
export const EDIT_FILE_CHANGES = ["added", "modified", "deleted"] as const;

export const EditFileChange = z.enum(EDIT_FILE_CHANGES);

export type EditFileChange = z.infer<typeof EditFileChange>;

/**
 * Answer of `previewEdits`: the operations planned on the ref's head, nothing written. The
 * server authorizes the planned paths (`files`), so a refused path is `forbidden` (403).
 */
export const EditPreview = z.object({
  /** The head the plan was made on: `expectedHead` of `commitEdits`. */
  baseCommit: CommitId,
  /** Pass to `commitEdits`: it commits only if its re-plan on the head has this hash. */
  planHash: PlanHash,
  /** Every file the plan writes or deletes, sorted by path. */
  files: z.array(z.object({ path: SafeRelativePath, change: EditFileChange })),
  /**
   * The model's semantic diff (`diff` of `@c4visual/model`) from the head to the planned
   * workspace: added, removed and changed elements with their changed fields.
   */
  changes: ModelDiffSchema,
  /**
   * Keys the plan renames, old → new (`promoteLocal`: `element:<dept>.x` → `element:x`, parts
   * included; `mapLocal`: local → target), sorted by old key; `{}` for most plans. Commits write
   * one `C4visual-Renamed-Key` trailer per entry.
   */
  renamedKeys: RenamedKeysSchema,
  /**
   * Findings the plan adds (`diagnosticsDelta` of `@c4visual/model` with `renamedKeys`), sorted
   * with `compareDiagnostics`.
   */
  introduced: z.array(DiagnosticSchema),
  /** Findings of the head the plan removes, sorted with `compareDiagnostics`. */
  resolved: z.array(DiagnosticSchema),
  /**
   * Display names of every key in `changes`, `renamedKeys`, the summaries' key params and the
   * findings (targets and key params), plus the parents of the parts and columns (a column's table) among them; from the planned
   * compile, removed keys from the head.
   */
  names: ElementNames,
  /** The parent of every part and of every column (its table, spec 1.2) in `names`. */
  parents: ElementParents,
  /** Step names of the processes in `names`, from the planned compile. */
  steps: StepNames,
  /** One summary per operation, in request order. */
  summaries: z.array(OperationSummarySchema),
  /** No introduced finding of severity `error`, and at least one file changes. */
  canSubmit: z.boolean(),
});

export type EditPreview = z.infer<typeof EditPreview>;

/**
 * Body of `commitEdits`: the previewed operations, the preview's `baseCommit` and `planHash`.
 * `extraChanges` are the generated files previewed with them: the `planHash` covers them,
 * every path they name is authorized as a planned one (ADR-0022) and, on a proposal ref, stored
 * with the operations as `extraPaths`. Without a message, the server writes one from the
 * summaries.
 */
export const CommitEditsRequest = z.strictObject({
  operations: EditOperations,
  extraChanges: FileChangesShape.optional(),
  /** The preview's `baseCommit`. */
  expectedHead: CommitId,
  planHash: PlanHash,
  message: CommitMessage.optional(),
});

export type CommitEditsRequest = z.infer<typeof CommitEditsRequest>;

/** Answer of `commitEdits`: the new commit on the ref. */
export const CommitEditsResponse = z.object({
  ref: EditableRef,
  commit: CommitId,
  /** The head the operations were re-planned on. */
  parent: CommitId,
});

export type CommitEditsResponse = z.infer<typeof CommitEditsResponse>;

/** `details` of `invalid_edit` (422): the operation a planner refused and why. */
export const InvalidEditDetails = z.object({
  /** Index of the refused operation in `operations`. */
  index: z.number().int().min(0),
  reason: z.enum(EDIT_FAILURE_REASONS),
  params: EditParamsSchema,
});

export type InvalidEditDetails = z.infer<typeof InvalidEditDetails>;

/**
 * `details` of `ref_changed` (409) from `commitEdits`: the head moved and the re-plan differs
 * from the previewed one, so this is the new preview to confirm.
 */
export const EditsChangedDetails = z.object({
  preview: EditPreview,
});

export type EditsChangedDetails = z.infer<typeof EditsChangedDetails>;

/**
 * Body of `POST /api/v1/proposals` from a guided form (ADR-0022 "Preview, re-plan, submit"):
 * semantic edit operations instead of text. `base` is the preview's `baseCommit`, a commit on the
 * target's history; the server re-plans the operations on the current head of `target` (no
 * `planHash` check: an Expert reviews the result) and creates the proposal there.
 * `extraChanges` are generated files that come with the operations (the interview's BPMN draft), for
 * paths the operations do not plan. Every planned path and every `extraChanges` path is
 * authorized; a KeyUser's proposal changes one department. `note` is the "Nachricht an die IT",
 * the proposal's description. The origin is the server's (`form`; `review` for `promoteLocal`
 * and `mapLocal`), never sent.
 */
export const CreateOperationsProposalRequest = z.strictObject({
  source: z.literal("operations"),
  requestId: z.uuid().optional(),
  title: ProposalTitle,
  target: WritableRef,
  base: CommitId,
  operations: EditOperations,
  extraChanges: FileChangesShape.optional(),
  note: ProposalDescription.optional(),
});

export type CreateOperationsProposalRequest = z.infer<typeof CreateOperationsProposalRequest>;

/**
 * The body of `createProposal`: a change set (`CreateProposalRequest`, `source` left out or
 * `changes`) or edit operations (`CreateOperationsProposalRequest`, `source: "operations"`).
 */
export const CreateProposalBody = z.discriminatedUnion("source", [
  CreateProposalRequest,
  CreateOperationsProposalRequest,
]);

export type CreateProposalBody = z.infer<typeof CreateProposalBody>;

/**
 * Body of `POST /api/v1/proposals/:number/commits` from a guided form (ADR-0022, ADR-0023): the
 * author's "Zum Vorschlag hinzufügen" on their own proposal's ref. `expectedHead` is the preview's
 * `baseCommit`, the proposal head the operations were planned on: the server plans them there
 * again (the same plan, invariant 2) and adds them as one commit, with compare-and-swap on that
 * head (`proposal_changed` when the proposal moved; preview again). The planned paths are
 * authorized as for every commit to the proposal, with the ADR-0026 exception for a catalog file
 * the plan changes through `setMaintainedBy` alone; a KeyUser's proposal stays in one department.
 * `extraChanges` are generated files that come with the operations (the template `.bpmn` of
 * "Neuer Prozess"), for paths the operations do not plan: every path they name is
 * authorized too. The operations are stored with the commit, the `extraChanges` paths as
 * `extraPaths` (ADR-0022). The origin is the server's (`form`; `review` for `promoteLocal` and
 * `mapLocal`), never sent; without `message` the server writes one from the summaries.
 */
export const CommitOperationsToProposalRequest = z.strictObject({
  source: z.literal("operations"),
  expectedHead: CommitId,
  operations: EditOperations,
  extraChanges: FileChangesShape.optional(),
  message: CommitMessage.optional(),
});

export type CommitOperationsToProposalRequest = z.infer<typeof CommitOperationsToProposalRequest>;

/**
 * The body of `commitToProposal`: a change set (`CommitToProposalRequest`, `source` left out or
 * `changes`) or edit operations (`CommitOperationsToProposalRequest`, `source: "operations"`).
 */
export const CommitToProposalBody = z.discriminatedUnion("source", [
  CommitToProposalRequest,
  CommitOperationsToProposalRequest,
]);

export type CommitToProposalBody = z.infer<typeof CommitToProposalBody>;
