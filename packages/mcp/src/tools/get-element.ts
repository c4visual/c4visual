import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  elementsOfKind,
  type FieldKey,
  formulaOperands,
  type Interface,
  type LandscapeKey,
  type MeasureKey,
  type ModelElement,
  measurePaths,
  type PerformerKey,
  type PhysicalElement,
  type Process,
  processCallers,
  processHandOffs,
  processReviewStatus,
  type SchemaKey,
  SQL_DIALECTS,
  type StepSequence,
  schemaDialect,
  sequenceOf,
  systemOf,
  systemUsers,
} from "@c4visual/model";
import { z } from "zod";
import type { McpCompiled } from "../context";
import { semanticOf } from "../format/business";
import { compact } from "../format/compact";
import { diagnosticOutput } from "../format/diagnostics";
import { appPage, DocumentsOutputSchema, documentsOutput } from "../format/documents";
import { HandOffsOutputSchema, handOffsOutput } from "../format/hand-offs";
import { KnowledgeSourcesOutputSchema, sourcesAbout, sourcesOutput } from "../format/knowledge";
import { kindLabel, namesOf } from "../format/names";
import { dialectOf, physicalName, schemaOf, sqlName } from "../format/physical";
import { sourceOutput } from "../format/source";
import { resolveElement } from "../search";
import * as out from "./output";
import { DOCUMENT_STATE_NOTE, defineTool, refArgument, refOf } from "./tool";

/** How a process step uses the element (`steps[].uses`). */
const STEP_USES = ["system", "reads", "writes", "via", "performer", "calls"] as const;
type StepUse = (typeof STEP_USES)[number];

const part = z.strictObject({ key: out.key, kind: z.enum(out.ELEMENT_KINDS), name: z.string() });

const elementOutput = z
  .looseObject({
    kind: z.enum(out.ELEMENT_KINDS),
    key: out.key,
    id: z.string(),
    name: z.string(),
  })
  .describe(
    "The element's own fields; the others depend on `kind`. References are keys; absent lists are empty, absent flags false.",
  );

/** The successful get_element result, also registered as its MCP output schema. */
export const GetElementOutputSchema = z.strictObject({
  ...out.refFields,
  element: elementOutput,
  kindLabel: z.string().describe("The element kind in the user's language."),
  source: out.source.describe("Where the element is declared."),
  parts: z.array(part).optional(),
  interfaces: z
    .array(
      z.strictObject({
        key: out.key,
        source: out.key,
        target: out.key,
        middleware: out.key.optional(),
        bidirectional: out.flag,
        protocol: z.string().optional(),
        carries: out.keys,
      }),
    )
    .optional(),
  usedBy: out.keys
    .optional()
    .describe(
      "For a system: the departments, roles, actors and processes that use it. Who calls a process is in `steps`.",
    ),
  archivedProcesses: out.keys
    .optional()
    .describe(
      "Those of `usedBy` that are archived processes (lifecycle end_of_life): they still name the system, but no longer run, so no finding counts them as use.",
    ),
  measures: out.keys
    .optional()
    .describe(
      "For data or a field: the KPIs that use it (from, time, by, where or unit). For a KPI: the KPIs whose formula uses it.",
    ),
  reports: out.keys.optional().describe("The reports that show a KPI."),
  steps: z
    .array(
      z.strictObject({
        process: out.key,
        step: z.string(),
        uses: z.array(z.enum(STEP_USES)),
      }),
    )
    .optional()
    .describe(
      'The process steps that use the element. For a process: the steps of other, active processes that call it (`uses` ["calls"], spec 1.5); their data is not checked against it.',
    ),
  physical: z
    .strictObject({
      ...out.physicalNames,
      dialect: z
        .enum(SQL_DIALECTS)
        .optional()
        .describe("The schema's SQL dialect; absent: none is known, so there is no SQL text."),
      system: out.key.optional().describe("The system the schema belongs to."),
      role: out.tableRole.optional().describe("A table's derived role."),
      stores: out.keys
        .optional()
        .describe("A table: the master data and transaction data it stores."),
      sources: out.keys
        .optional()
        .describe("A table: the tables it loads from, read transitively (loadsFrom)."),
      loadedBy: out.keys.optional().describe("A table: the tables that load from it directly."),
      field: out.key
        .optional()
        .describe(
          "A column: the field it stores (its maps path's end); absent for a `references` column, which stands for a role.",
        ),
      loadedFrom: out.keys
        .optional()
        .describe("A data-warehouse column: the columns it is loaded from."),
      ambiguous: out.flag.describe(
        "A data-warehouse column with two or more sources (C4V-SRC-016).",
      ),
      origins: out.keys
        .optional()
        .describe("A data-warehouse column: the source columns its value comes from."),
      referencedBy: out.keys
        .optional()
        .describe("A key column: the foreign-key columns (`references`) that point to it."),
    })
    .optional()
    .describe(
      "For a schema, table or column: its qualified physical name, dialect and system; for a table its role, what it stores and its loads; for a column the field it stores and its lineage.",
    ),
  handOffs: HandOffsOutputSchema.optional().describe(
    "For a process: its place on each value stream and its hand-offs (ADR-0043).",
  ),
  reviewStatus: z
    .string()
    .optional()
    .describe(
      "For a process: its review status (`review_status`: draft, in_review, approved, rework); absent: no status, never approved.",
    ),
  documents: DocumentsOutputSchema.describe(
    "The documents that describe a process, system, module or interface; for a document itself, with its state. Absent: none.",
  ),
  page: appPage.describe(
    "For a system or module: its page in the app, where a person reports that something about it is wrong or missing. For a process: only with `documents`.",
  ),
  knowledge: KnowledgeSourcesOutputSchema.optional().describe(
    "For a system or module: documentation from outside and data dictionaries about it (get_knowledge_page, search_tables). Not approved by anybody in the company. Absent: none.",
  ),
  diagnostics: out.diagnostics,
  names: out.names,
});

export type GetElementOutput = z.infer<typeof GetElementOutputSchema>;

export const getElementTool = defineTool({
  name: "get_element",
  title: "Get element",
  description: [
    "Returns one element of the company architecture model with everything connected to it.",
    "`key` is a full key from search_elements (e.g. element:erp, element:erp.vertrieb, data:material.dispo, interface:erp_wms, process:o2c, org:einkauf, role:vertrieb.innendienst, measure:nettoumsatz, report:monatsbericht, field:kunde.branche) or a bare id/path such as 'erp' when it is unique across namespaces (else the error lists candidates).",
    "Returns { ref, commit?, element, kindLabel, source: { file, line, department?, local? }, parts?, interfaces?, usedBy?, archivedProcesses?, measures?, reports?, steps?, physical?, handOffs?, reviewStatus?, documents?, page?, knowledge?, diagnostics?, names }:",
    "element = the element's own fields (references are keys; absent lists are empty, absent flags false); parts = modules/containers/attribute groups/sub-capabilities/fields whose parent or group it is; interfaces = interfaces from/to a system (its parts included) or carrying a data element; usedBy = departments, roles, actors and processes using a system (only for a system; who calls a process is in steps); archivedProcesses = those of usedBy that are archived: they name the system but no longer run; measures = for data or a field the KPIs that use it, for a KPI the KPIs whose formula uses it; reports = the reports that show a KPI (explain_measure explains a KPI in full, get_data_object a data object's fields); steps = process steps running on, reading or writing it, using it as an interface (via), or performed by it (a step's role or its BPMN lane), and for a process the steps of other, active processes that call it (uses [\"calls\"], spec 1.5: this process describes such a step in full; the calling step's data is not checked against the called process); physical = for a schema, table or column (schema:<schema>, schema:<schema>.<table>, schema:<schema>.<table>.<column>) its qualified physical name as written and as its SQL dialect writes it, its system, a table's role (source, fact, dimension, dwh), what it stores and its loads, a column's field and lineage (find_source and get_join_path give more); handOffs = for a process its place on each value stream and its hand-offs: { stages: [{ valueStream, stage }], followUps, predecessors, declined?, hints: [{ process, data }] } (get_process_map draws a whole stream); reviewStatus = for a process its review status (draft, in_review, approved, rework), absent without one; documents = the documents that describe a process, system, module or interface (for a document: itself): [{ document, kind?, steps?, whole?, state, changed?, url?, page? }] (get_document gives the text); page = the app's page of a system or module, and of a process with documents; knowledge = for a system or module the documentation from outside and the data dictionaries about it, as list_knowledge_sources describes them, not approved by anybody in the company; diagnostics = findings about it, with localized messages; names = display name per key in the answer.",
    DOCUMENT_STATE_NOTE,
    'Example: get_element {"key":"element:crm"} -> {"element":{"kind":"system","key":"element:crm","id":"crm","name":"CRM","category":"crm","owner":"org:vertrieb","level":4,…},"interfaces":[{"key":"interface:crm_erp_kunde","source":"element:crm","target":"element:erp",…}],"usedBy":["process:o2c","role:vertrieb.aussendienst",…],"names":{…}}',
  ].join("\n"),
  input: {
    ref: refArgument,
    key: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("Element key such as 'element:erp.vertrieb', or a unique bare id such as 'o2c'."),
  },
  output: GetElementOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics } = compiled.result;
    const element = resolveElement(model, args.key);
    const parts = partsOf(model, element);
    const interfaces = interfacesOf(model, element);
    const { users = [], archived = [] } =
      (element.kind === "system"
        ? systemUsers(model).find((entry) => entry.system === element.key)
        : undefined) ?? {};
    const usedBy = [...users, ...archived].sort(compareElementKeys);
    const measures = measuresOf(model, element);
    const reports =
      element.kind === "measure"
        ? (semanticOf(model).measures.find((entry) => entry.measure === element.key)?.origin
            .reports ?? [])
        : [];
    const steps = stepsUsing(compiled.result, element);
    const physical = physicalOf(model, element);
    const findings = diagnostics
      .filter((diagnostic) => diagnostic.target === element.key)
      .map((diagnostic) => diagnosticOutput(diagnostic, model, call.ctx.locale));
    const documents = await documentsOutput(call, compiled, element, "get_element");
    const isSystem = element.kind === "system" || element.kind === "module";
    const page =
      isSystem || (documents !== undefined && element.kind === "process")
        ? call.ctx.appPage?.(compiled.ref, element.key)
        : undefined;
    const knowledge =
      isSystem && call.ctx.knowledge !== undefined
        ? sourcesOutput(call, compiled, await sourcesAbout(call, compiled, element))
        : [];
    const body = {
      // `compact` keeps kind, key, id and name: strings, never dropped.
      element: compact(element) as out.Answer<typeof elementOutput>,
      kindLabel: kindLabel(element.kind, call.ctx.locale),
      source: sourceOutput(element.provenance),
      ...(parts.length === 0 ? {} : { parts }),
      ...(interfaces.length === 0 ? {} : { interfaces }),
      ...(usedBy.length === 0 ? {} : { usedBy }),
      ...(archived.length === 0 ? {} : { archivedProcesses: archived }),
      ...(measures.length === 0 ? {} : { measures }),
      ...(reports.length === 0 ? {} : { reports }),
      ...(steps.length === 0 ? {} : { steps }),
      ...(physical === undefined ? {} : { physical }),
      ...(element.kind === "process"
        ? { handOffs: handOffsOutput(processHandOffs(model)[element.key]) }
        : {}),
      ...(element.kind === "process" && processReviewStatus(model, element) !== undefined
        ? { reviewStatus: processReviewStatus(model, element) }
        : {}),
      ...(documents === undefined ? {} : { documents }),
      ...(page === undefined ? {} : { page }),
      ...(knowledge.length === 0 ? {} : { knowledge }),
      ...(findings.length === 0 ? {} : { diagnostics: findings }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

/**
 * Elements whose `parent` is `element`, by key: modules, containers, components, attribute
 * groups, sub-capabilities, fields (spec 1.1), a schema's tables and a table's columns (spec 1.2). A field belongs to its attribute group: an
 * object lists its groups and only the fields outside a group (an object without groups: all).
 */
function partsOf(model: CompanyModel, element: ModelElement) {
  return elementsOfKind(
    model,
    "module",
    "container",
    "component",
    "attributeGroup",
    "capability",
    "field",
    "table",
    "column",
  )
    .filter((part) =>
      part.kind === "field"
        ? (part.group ?? part.parent) === element.key
        : part.parent === element.key,
    )
    .map((part) => ({ key: part.key, kind: part.kind, name: part.name }));
}

/**
 * The KPIs that use `element`, by key: for a field the measures whose `from`, `time`, `by`,
 * `where` or `unit` path names it; for data the measures whose `from` is it or one of its fields,
 * or whose paths name one of its fields; for a KPI the measures whose `formula` names it.
 */
function measuresOf(model: CompanyModel, element: ModelElement): MeasureKey[] {
  const all = elementsOfKind(model, "measure");
  if (element.kind === "measure") {
    return all
      .filter(
        (measure) =>
          measure.formula !== undefined && formulaOperands(measure.formula).includes(element.key),
      )
      .map((measure) => measure.key);
  }
  let names: (key: string) => boolean;
  if (element.kind === "field") {
    names = (key) => key === element.key;
  } else if (element.kind === "masterData" || element.kind === "transactionData") {
    names = (key) => {
      if (key === element.key) return true;
      const named = model.elements[key as FieldKey];
      return named?.kind === "field" && named.parent === element.key;
    };
  } else {
    return [];
  }
  return all
    .filter(
      (measure) =>
        (measure.from !== undefined && names(measure.from)) ||
        measurePaths(measure).some((entry) => entry.path.some(names)),
    )
    .map((measure) => measure.key);
}

function interfacesOf(model: CompanyModel, element: ModelElement) {
  const all = elementsOfKind(model, "interface");
  let matching: readonly Interface[] = [];
  switch (element.kind) {
    case "system": {
      const touches = (key: LandscapeKey | undefined) =>
        key !== undefined && systemOf(model, key) === element.key;
      matching = all.filter((i) => touches(i.source) || touches(i.target) || touches(i.middleware));
      break;
    }
    case "module":
    case "container":
    case "component":
    case "actor":
    case "asset":
    case "zone":
      matching = all.filter(
        (i) => i.source === element.key || i.target === element.key || i.middleware === element.key,
      );
      break;
    case "masterData":
    case "attributeGroup":
    case "transactionData": {
      const related = new Set<DataKey>([element.key]);
      if (element.kind === "attributeGroup") related.add(element.parent);
      if (element.kind === "masterData") {
        for (const group of elementsOfKind(model, "attributeGroup")) {
          if (group.parent === element.key) related.add(group.key);
        }
      }
      matching = all.filter((i) => i.carries.some((data) => related.has(data)));
      break;
    }
    default:
      matching = [];
  }
  return matching.map((i) => ({
    key: i.key,
    source: i.source,
    target: i.target,
    ...(i.middleware === undefined ? {} : { middleware: i.middleware }),
    ...(i.bidirectional ? { bidirectional: true as const } : {}),
    ...(i.protocol === undefined ? {} : { protocol: i.protocol }),
    carries: i.carries,
  }));
}

/**
 * Process steps referencing `element`: by process key, then in written order. A step's performer
 * is its own `role`, else its BPMN lane's performer (`stepSequences`' lanes), as the journey
 * resolves it. The steps that call a process are those of `processCallers` (ADR-0048): no self call
 * and no archived caller, unlike the other uses.
 */
function stepsUsing(result: McpCompiled["result"], element: ModelElement) {
  const { model } = result;
  const found: { process: string; step: string; uses: StepUse[] }[] = [];
  const callers = new Set(
    element.kind === "process"
      ? processCallers(model)[element.key]?.map((caller) => caller.process)
      : [],
  );
  for (const process of elementsOfKind(model, "process")) {
    const sequence = sequenceOf(result, process.key);
    for (const step of process.steps) {
      const uses: StepUse[] = [];
      if (
        step.system !== undefined &&
        (step.system === element.key ||
          (element.kind === "system" && systemOf(model, step.system) === element.key))
      ) {
        uses.push("system");
      }
      if ((step.reads as readonly string[]).includes(element.key)) uses.push("reads");
      if ((step.writes as readonly string[]).includes(element.key)) uses.push("writes");
      if ((step.via as readonly string[]).includes(element.key)) uses.push("via");
      const performer = step.performer ?? lanePerformer(process, step.id, sequence);
      if (performer === element.key) uses.push("performer");
      if (step.calls === element.key && callers.has(process.key)) uses.push("calls");
      if (uses.length > 0) found.push({ process: process.key, step: step.id, uses });
    }
  }
  return found;
}

/** The performer of the lane holding `stepId` in the process's BPMN diagram, if any. */
function lanePerformer(
  process: Process,
  stepId: string,
  sequence: StepSequence | undefined,
): PerformerKey | undefined {
  const lanes = sequence?.lanes;
  if (lanes === undefined || !Object.hasOwn(lanes, stepId)) return undefined;
  const lane = lanes[stepId];
  return process.lanes.find((entry) => entry.id === lane)?.performer;
}

/**
 * The physical facts of a schema, table or column: its qualified physical names,
 * dialect and system; a table's derived role, what it stores and its loads (`SemanticPhysical`'s
 * `storage` and `tables`); a column's stored field, lineage and the foreign keys pointing to it.
 * `undefined` for every other kind.
 */
function physicalOf(model: CompanyModel, element: ModelElement) {
  if (element.kind !== "schema" && element.kind !== "table" && element.kind !== "column") {
    return undefined;
  }
  const physical = semanticOf(model).physical;
  const schema = schemaOf(model, element);
  const name = physicalName(model, element);
  const sql = sqlName(model, element);
  const dialect =
    element.kind === "schema" ? schemaDialect(model, element) : dialectOf(model, element);
  const system =
    schema?.system === undefined || model.elements[schema.system] === undefined
      ? undefined
      : systemOf(model, schema.system);
  return {
    ...(name === undefined ? {} : { physicalName: name }),
    ...(sql === undefined ? {} : { sql }),
    ...(dialect === undefined ? {} : { dialect }),
    ...(system === undefined ? {} : { system }),
    ...tableFacts(physical, element),
    ...columnFacts(model, physical, element),
  };
}

type Physical = ReturnType<typeof semanticOf>["physical"];

/** A table's role, the data it stores and its loads; nothing for a schema or column. */
function tableFacts(physical: Physical, element: PhysicalElement) {
  if (element.kind !== "table") return {};
  const lineage = physical.tables.find((entry) => entry.table === element.key);
  const stores = physical.storage.objects
    .filter((entry) => entry.tables.some((table) => table.table === element.key))
    .map((entry) => entry.data);
  return {
    ...(lineage === undefined ? {} : { role: lineage.role }),
    ...(stores.length === 0 ? {} : { stores }),
    ...(lineage === undefined || lineage.sources.length === 0 ? {} : { sources: lineage.sources }),
    ...(lineage === undefined || lineage.loadedBy.length === 0
      ? {}
      : { loadedBy: lineage.loadedBy }),
  };
}

/** A column's stored field, its lineage and the foreign keys to it; nothing for another kind. */
function columnFacts(model: CompanyModel, physical: Physical, element: PhysicalElement) {
  if (element.kind !== "column") return {};
  const field = physical.storage.fields.find((entry) =>
    entry.columns.some((column) => column.column === element.key),
  )?.field;
  const lineage = physical.columns.find((entry) => entry.column === element.key);
  const referencedBy: SchemaKey[] = elementsOfKind(model, "column")
    .filter((column) => column.references === element.key)
    .map((column) => column.key);
  return {
    ...(field === undefined ? {} : { field }),
    ...(lineage === undefined || lineage.sources.length === 0
      ? {}
      : { loadedFrom: lineage.sources }),
    ...(lineage?.ambiguous ? { ambiguous: true as const } : {}),
    ...(lineage === undefined || lineage.origins.length === 0 ? {} : { origins: lineage.origins }),
    ...(referencedBy.length === 0 ? {} : { referencedBy }),
  };
}
