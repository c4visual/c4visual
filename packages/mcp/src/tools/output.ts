/**
 * Building blocks of the tools' output schemas (MCP `outputSchema`). Every tool answers a JSON
 * object twice: as `structuredContent`, checked by the SDK against its output schema and listed to
 * clients as JSON Schema, and as the same JSON in a text block for clients that only read text.
 *
 * Objects are strict (`additionalProperties: false`, as zod emits output objects anyway), so the
 * server rejects an undeclared field exactly like a validating client would: a field added to an
 * answer without its schema fails the tests, not a client. Optional fields follow the compact-JSON
 * conventions (`SERVER_INSTRUCTIONS`): absent lists are empty, absent flags are false.
 */

import { PROPOSAL_EVENT_TYPES, PROPOSAL_ORIGINS, PROPOSAL_STATUSES } from "@c4visual/api-contract";
import {
  type ElementKind,
  KIND_NAMESPACE,
  SEVERITIES,
  SQL_DIALECTS,
  TABLE_ROLES,
} from "@c4visual/model";
import { z } from "zod";

/** Every element kind, for input filters and output `kind` fields. */
export const ELEMENT_KINDS = Object.keys(KIND_NAMESPACE) as [ElementKind, ...ElementKind[]];

/** An element key `<namespace>:<path>` (`element:erp.vertrieb`), the id for follow-up calls. */
export const key = z.string();

/** Element keys in the order the tool documents. */
export const keys = z.array(key);

/** A flag that is either `true` or absent (= false). */
export const flag = z.literal(true).optional();

/** A count or a 1-based number. */
export const count = z.number().int().nonnegative();

/** A field path (spec 1.1): field keys from the start field, one per `->` hop. */
export const fieldPath = keys.describe(
  "A field path: the field keys from the start field to the end field, one per '->' hop, e.g. ['field:rechnung.kunde','field:kunde.branche'].",
);

/** A process step that writes data (`WritingStep` of `@c4visual/model`). */
export const writingStep = z.strictObject({
  process: key,
  step: z.string().describe("The step id (for a process with BPMN its BPMN element id)."),
  name: z.string().optional().describe("The step's display name."),
  system: key.optional().describe("The system or module the step runs on."),
  data: key.describe("What the step writes: the data itself or its header (partOf)."),
});

/** The org dimensions and the master data a path reaches. */
export const dimension = z
  .string()
  .describe(
    "A master-data key (data:kunde), or the org dimension 'site' (Werk) or 'legalEntity' (Gesellschaft).",
  );

/** `{ ref, commit? }` of every per-ref answer (`refOf`). */
export const refFields = {
  ref: z.string().describe("The ref the answer describes (a branch, tag or commit id)."),
  commit: z.string().optional().describe("The commit that was compiled; absent for a folder."),
};

/** `names`: the display name per element key in the answer. */
export const names = z
  .record(z.string(), z.string())
  .describe("Display name per element key in the answer; show users the names.");

/** Findings per severity. */
export const counts = z.strictObject({ error: count, warning: count, info: count });

/** `DiagnosticOutput` (format/diagnostics.ts). */
export const diagnostic = z.strictObject({
  code: z.string().describe("Stable code C4V-<AREA>-<NNN>."),
  severity: z.enum(SEVERITIES),
  message: z.string().describe("The finding in the user's language."),
  target: key.optional().describe("The element the finding is about."),
  file: z.string().optional().describe("Workspace-relative file; absent for workspace findings."),
  line: count.optional().describe("1-based line in `file`."),
  params: z
    .record(z.string(), z.union([z.string(), z.number(), z.array(z.string())]))
    .describe("The finding's parameters: element keys, step ids, numbers."),
});

/** Findings about the element an answer describes; absent when there are none. */
export const diagnostics = z.array(diagnostic).optional();

/** `SourceOutput` (format/source.ts). */
export const source = z.strictObject({
  file: z.string(),
  line: count,
  department: key.optional(),
  local: flag,
});

/**
 * What a tool's `run` returns: the output schema's type, read-only all the way down, so model
 * data (readonly arrays) fits without copies.
 */
export type Answer<Output extends z.ZodType> = DeepReadonly<z.output<Output>>;

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Name in keyof T]: DeepReadonly<T[Name]> }
    : T;

/** The fields of a proposal in `list_proposals` and `get_proposal` (format/proposals.ts). */
export const proposalFields = {
  number: count.describe("The proposal number, #<n> in the web app; pass it as `proposal`."),
  ref: z.string().describe("Its branch, e.g. 'proposal/42': pass it as `ref` to read its files."),
  title: z.string(),
  status: z.enum(PROPOSAL_STATUSES),
  target: z.string().describe("The branch it merges into: 'main' or 'scenario/<slug>'."),
  origin: z
    .enum(PROPOSAL_ORIGINS)
    .describe("The channel that created it (mcp, upload, editor, form, …)."),
  departments: keys
    .optional()
    .describe(
      "Org keys of the departments whose files it changes, and those its setMaintainedBy operations name while it changes a catalog file.",
    ),
  catalog: flag.describe("It changes files under catalog/."),
  by: z.string().describe("Who created it (display name)."),
  mine: flag.describe("You created it."),
  createdAt: z.string(),
  updatedAt: z.string().describe("Last commit, comment, status or review-state change."),
  head: z.string().describe("Its newest commit (closed: the archived head)."),
  stale: flag.describe("The target moved since it was created or refreshed."),
  commentCount: count.describe("Comments in its thread (get_proposal lists them)."),
  changesRequested: flag.describe(
    "A reviewer's 'Rückfrage' (request for changes) is open: answer it, e.g. with propose_change and `proposal`.",
  ),
};

/** A file a proposal changes (`propose_change`, `get_proposal`). */
export const changedFile = z.strictObject({
  path: z.string(),
  change: z.enum(["created", "updated", "deleted"]),
});

/** One timeline entry of `get_proposal` (comments are listed separately). */
export const proposalEvent = z.strictObject({
  type: z.enum(PROPOSAL_EVENT_TYPES),
  at: z.string(),
  by: z.string().optional().describe("Who did it (display name); absent for the system."),
  commit: z
    .string()
    .optional()
    .describe("The commit it added (created, committed, refreshed, merged)."),
  origin: z.enum(PROPOSAL_ORIGINS).optional().describe("The channel of a commit (committed)."),
  targetHead: z.string().optional().describe("The target head merged in (refreshed)."),
  resolved: flag.describe("An Expert resolved conflicts (refreshed)."),
  from: z.string().optional().describe("The head before a force push (review_restarted)."),
  to: z.string().optional().describe("The head after a force push (review_restarted)."),
  reason: z.string().optional().describe("The reviewer's reason (declined)."),
  status: z
    .enum(["merged", "declined"])
    .optional()
    .describe("How the startup reconcile closed it."),
});

/** One comment of `get_proposal`'s thread (deleted comments are left out). */
export const proposalComment = z.strictObject({
  id: z.string(),
  by: z.string().describe("The author (display name)."),
  mine: flag.describe("You wrote it."),
  at: z.string(),
  body: z.string().describe("Plain text, as written."),
  element: key.optional().describe("The changed element the comment is anchored to."),
  requestsChanges: flag.describe("A 'Rückfrage': the reviewer asks the author for changes."),
  editedAt: z.string().optional(),
});

// ---------------------------------------------------------------------------------------------
// The physical layer (ADR-0013 update 2026-11-29, ADR-0042)

/** A table's derived role (`TableRole` of `@c4visual/model`). */
export const tableRole = z
  .enum(TABLE_ROLES)
  .describe(
    "source: a table of an operational system; fact, dimension or dwh: a data-warehouse table (it loads from others) holding transaction data, master data or an org dimension, or neither.",
  );

/** The physical names of a schema, table or column (format/physical.ts). */
export const physicalNames = {
  physicalName: z
    .string()
    .optional()
    .describe("The qualified physical name as written, e.g. 'ERPDB.dbo.RECHNUNGSPOS.NETTO'."),
  sql: z
    .string()
    .optional()
    .describe(
      "The same name as the schema's SQL dialect writes it (quoted where needed); absent without a dialect: then there is no SQL text.",
    ),
};

/** A table that stores some data (`StoredTable`). */
export const storedTable = z.strictObject({
  table: key,
  ...physicalNames,
  system: key.optional().describe("The system of the table's schema."),
  role: tableRole,
  leading: flag.describe(
    "Its system leads the data's attribute group (master data) or creates its records (transaction data).",
  ),
});

/** A column that stores a field (`StoredColumn`): never a `references` column. */
export const storedColumn = z.strictObject({
  column: key,
  ...physicalNames,
  table: key,
  datatype: z.string().optional().describe("The physical type as written, e.g. 'DECIMAL(15,2)'."),
  system: key.optional().describe("The system of the column's schema."),
  role: tableRole.describe("Its table's derived role."),
  leading: flag.describe(
    "Its system leads the field's attribute group (master data) or creates its records (transaction data).",
  ),
});

/** Where a data-warehouse column is loaded from (`ColumnLineage`). */
export const columnLineage = z.strictObject({
  column: key.describe("A column of a data-warehouse table."),
  table: key,
  field: key.describe("The field it stores."),
  sources: keys
    .optional()
    .describe(
      "The columns it is loaded from: the same field in the nearest tables its table loads from (loadsFrom). Absent: none found.",
    ),
  ambiguous: flag.describe("Two or more sources: the lineage cannot be decided (C4V-SRC-016)."),
  origins: keys.optional().describe("The columns of source tables the value comes from."),
});

/** One column pair of a join step (`JoinPair`). */
export const joinPair = z.strictObject({
  from: key.describe("A column of the step's left table."),
  to: key.describe("The column of the step's right table it equals."),
  field: key.optional().describe("The key field the pair carries (business keys, header joins)."),
});

/** One join of a path (`JoinStep`). */
export const joinStep = z.strictObject({
  kind: z
    .enum(["references", "businessKey", "header", "org", "date"])
    .describe(
      "references: a declared foreign key (no validity condition); businessKey: the business key's columns; header: a line to its header; org: a plant or company code; date: a date column to the date dimension.",
    ),
  from: key,
  fromAlias: z.string().describe("The alias of `from`: f (fact table), h (header) or d1, d2 …"),
  to: key,
  alias: z.string().describe("The alias of `to`: h for a header, d for the last dimension table."),
  pairs: z.array(joinPair).describe("The column pairs, ANDed."),
  history: z
    .strictObject({
      kind: z
        .enum(["validity", "current"])
        .describe(
          "validity: the fact date in [from, to), an open end NULL; current: the current flag is true.",
        ),
      factDate: key.optional().describe("The fact's date column the validity is checked at."),
      factAlias: z.string().optional().describe("The alias of factDate's table (f or h)."),
      from: key.optional().describe("The dimension's 'valid from' column."),
      to: key.optional().describe("The dimension's 'valid to' column."),
      current: key.optional().describe("The dimension's current flag column."),
    })
    .optional()
    .describe("The validity condition of a historized dimension, part of `fragment`."),
  fragment: z
    .string()
    .optional()
    .describe(
      "The SQL 'ON …' text in the schema's dialect, with the aliases; absent without a dialect or when the path is not derivable.",
    ),
});

/** Why a join is not derivable (`JoinBlock`): reported, never guessed (ADR-0042 §3). */
const joinBlocked = z
  .enum(["noDimensionTable", "missingPair", "noKey", "factDate", "history"])
  .optional()
  .describe(
    "Why it is not derivable: noDimensionTable (no table of the system and layer holds the dimension), missingPair (`missing` key fields have no column on one side), noKey (the dimension has no key), factDate (no single fact date for the validity condition), history (incomplete validity columns).",
  );

/** Where a join path stands (`derivable: true`, or `blocked` with the `missing` key fields). */
const joinDerivation = {
  derivable: flag.describe("The join is derived from the files; absent: see `blocked`."),
  blocked: joinBlocked,
  missing: keys.optional().describe("The key fields without a column pair (missingPair)."),
};

/** The common fields of a join path, in full and in short. */
const joinPathFields = {
  role: fieldPath.describe(
    "The fact's role (get_fact `dimensions[].roles`): the field path to the dimension; for the date dimension the date field.",
  ),
  dimension: z
    .string()
    .describe(
      "A master-data key (data:kunde), the org dimension 'site' or 'legalEntity', or 'date' for the date dimension.",
    ),
  factTable: key.describe("The table that holds the fact."),
  system: key.optional().describe("The fact table's system."),
  layer: z
    .enum(["source", "dwh"])
    .describe(
      "source: the operational system's tables; dwh: the data warehouse's. A join stays in one system and layer.",
    ),
  table: key.optional().describe("The dimension table it ends at; absent when none is reached."),
  ...joinDerivation,
};

/** A join path in full (`get_join_path`). */
export const joinPath = z.strictObject({
  ...joinPathFields,
  dialect: z
    .enum(SQL_DIALECTS)
    .optional()
    .describe("The SQL dialect of the fragments; absent: no SQL text, use the pairs."),
  steps: z
    .array(joinStep)
    .describe("The joins in order; for a path not derivable, those derived so far."),
});

/** A join path in short (`get_fact`, `explain_measure`). */
export const joinSummary = z.strictObject({
  ...joinPathFields,
  fragments: z
    .array(z.string())
    .optional()
    .describe("The 'ON …' texts of its steps in order; absent without a dialect or not derivable."),
});

/** A line table's join to a table of its header (`HeaderJoin`). */
export const headerJoin = z.strictObject({
  header: key.describe("The header (partOf) the header table holds."),
  factTable: key,
  headerTable: key,
  system: key.optional(),
  layer: z.enum(["source", "dwh"]),
  ...joinDerivation,
  dialect: z.enum(SQL_DIALECTS).optional(),
  step: joinStep,
});

/** How many join paths a short list leaves out (`MAX_JOIN_SUMMARIES`). */
export const moreJoins = count
  .optional()
  .describe("Join paths left out beyond the first 50: get_join_path pages them all.");

/** A table a join answer names, with its physical names (the `FROM` and `JOIN` targets). */
export const joinTable = z.strictObject({ table: key, ...physicalNames });

/**
 * The target of each stage of a value stream (spec 1.4, `stageTarget` of `@c4visual/model`): its
 * own `expects` or its stream's, the `avoids` and guidelines of both; only stages with something.
 */
export const stageTargets = z
  .array(
    z.strictObject({
      stage: key,
      expectsCategories: z.array(z.string()).optional(),
      expectsSystems: keys.optional(),
      avoidsCategories: z.array(z.string()).optional(),
      avoidsSystems: keys.optional(),
      guidelines: z.array(z.string()).optional(),
    }),
  )
  .describe(
    "The target of each stage (spec 1.4): the system categories and systems its steps should run in (a stage's own `expects` replaces its stream's), those they should avoid (stream and stage), and the guidelines (for readers, never measured); absent when the value stream states none.",
  );
