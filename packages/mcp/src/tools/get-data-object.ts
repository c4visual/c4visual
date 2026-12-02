import {
  type CompanyModel,
  type DataElement,
  type DataField,
  type DataKey,
  elementsOfKind,
  FIELD_TYPES,
  masterDataLineage,
  SNAPSHOT_KINDS,
} from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { fieldOutput, findingsAbout, semanticOf } from "../format/business";
import { namesOf } from "../format/names";
import { columnLineageOutput, storedColumnOutput, storedTableOutput } from "../format/physical";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refArgument, refOf } from "./tool";

const field = z.strictObject({
  field: out.key,
  group: out.key.optional().describe("The attribute group that holds it (master data)."),
  type: z.enum(FIELD_TYPES).optional(),
  keyField: out.flag.describe("A key field: the key fields identify a record."),
  unit: z.string().optional().describe("Its unit as written, e.g. 'EUR'."),
  unitField: out.key.optional().describe("The field of the record that holds its unit."),
  references: out.key
    .optional()
    .describe("The master data (a dimension or code table) or transaction data it references."),
  values: z
    .array(z.strictObject({ code: z.string(), label: z.string().optional() }))
    .optional()
    .describe("Its declared code list."),
  description: z.string().optional().describe("What the field means."),
  aliases: z.array(z.string()).optional(),
  caveats: z.array(z.string()).optional(),
});

const group = z.strictObject({
  data: out.key,
  implicit: out.flag.describe("The object has no groups; this one is addressed by its key."),
  leading: out.keys.describe("Its leading system (exactly one when the model is valid)."),
  maintainedBy: out.keys,
  consumers: out.keys,
});

/** The successful get_data_object result, also registered as its MCP output schema. */
export const GetDataObjectOutputSchema = z.strictObject({
  ...out.refFields,
  object: out.key,
  kind: z.enum(["masterData", "transactionData"]),
  focus: out.key.optional().describe("The attribute group `data` named."),
  description: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  caveats: z.array(z.string()).optional(),
  businessKey: z.string().optional().describe("The object's key label (master data)."),
  owner: out.key.optional(),
  groups: z.array(group).optional().describe("Master data: its attribute groups."),
  consumers: out.keys.optional().describe("Master data: object-level consumers."),
  origin: out.key.optional().describe("Transaction data: where its records are created."),
  grain: z.string().optional().describe("Transaction data: the grain's label."),
  partOf: out.key.optional().describe("Transaction data: its header."),
  snapshot: z.enum(SNAPSHOT_KINDS).optional(),
  fact: out.flag.describe("Transaction data with fields: get_fact shows its dimensions."),
  fields: z.array(field).optional().describe("Its fields (with `data` a group: that group's)."),
  measures: out.keys.optional().describe("The KPIs computed over it (explain_measure)."),
  physical: z
    .strictObject({
      tables: z
        .array(out.storedTable)
        .optional()
        .describe(
          "The tables that store it (with a group: that group), in the source systems and the data warehouse, the leading first.",
        ),
      fields: z
        .array(z.strictObject({ field: out.key, columns: z.array(out.storedColumn) }))
        .optional()
        .describe("Per field of `fields` some column stores: those columns, the leading first."),
      lineage: z
        .array(out.columnLineage)
        .optional()
        .describe("Per data-warehouse column of `fields`: where it is loaded from."),
    })
    .optional()
    .describe("Where it is stored in the databases; absent when nowhere (find_source per field)."),
  diagnostics: out.diagnostics,
  names: out.names,
});

export type GetDataObjectOutput = z.infer<typeof GetDataObjectOutputSchema>;

export const getDataObjectTool = defineTool({
  name: "get_data_object",
  title: "Get data object",
  description: [
    "Returns one business data object with its record structure: Stammdaten (master data such as Kundenstamm, with attribute groups) or transaction data (Bewegungsdaten such as Ausgangsrechnung). Use it to know which fields a record has, what they mean, their codes, which system leads them and who consumes them. Only declared meaning and code lists, never data records.",
    "`data` is a master-data object, attribute group or transaction-data key or id (e.g. 'data:kunde', 'kunde', 'data:kunde.kontakt' or 'data:rechnung'); with a group, `focus` names it and `groups` and `fields` hold only that group's.",
    "Returns { ref, commit?, object, kind, focus?, description?, aliases?, caveats?, businessKey?, owner?, groups?, consumers?, origin?, grain?, partOf?, snapshot?, fact?, fields?, measures?, physical?, diagnostics?, names }:",
    "groups = master data's attribute groups [{ data, implicit?, leading, maintainedBy, consumers }] (the leading system is where the group is created and maintained); fields = [{ field, group?, type?, keyField?, unit?, unitField?, references?, values?: [{ code, label? }], description?, aliases?, caveats? }] (description = the field's meaning, values = its code list, references = the master data or transaction data it points to); origin, grain, partOf and snapshot = transaction data's structure (fact: true means get_fact shows its dimensions); measures = the KPIs computed over it; physical = the tables and, per field, the columns that store it (with qualified physical names) and the lineage of the data-warehouse columns.",
    'Example: get_data_object {"data":"kunde"} -> {"object":"data:kunde","kind":"masterData","aliases":["Debitor","Customer"],"businessKey":"Kundennummer","owner":"org:vertrieb","groups":[{"data":"data:kunde.kontakt","leading":["element:crm"],"maintainedBy":["org:vertrieb"],"consumers":["element:erp"]},…],"fields":[{"field":"field:kunde.branche","group":"data:kunde.kontakt","type":"code","values":[{"code":"MB","label":"Maschinenbau"},…]},{"field":"field:kunde.nummer","group":"data:kunde.kontakt","type":"text","keyField":true,"description":"Eindeutige Nummer des Kunden, vom CRM vergeben.",…}],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    data: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe(
        "Master data, an attribute group or transaction data: a key or id, e.g. 'data:kunde', 'kunde.kontakt' or 'rechnung'.",
      ),
  },
  output: GetDataObjectOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics } = compiled.result;
    const element = resolveElement(model, args.data, {
      namespaces: ["data"],
      kinds: ["masterData", "attributeGroup", "transactionData"],
    }) as DataElement;
    const objectKey = (element.kind === "attributeGroup" ? element.parent : element.key) as DataKey;
    const object = model.elements[objectKey];
    if (object?.kind !== "masterData" && object?.kind !== "transactionData") {
      throw new McpToolError("not_found", {
        key: "masterDataNotDeclared",
        params: { key: objectKey },
      });
    }
    const focus = element.kind === "attributeGroup" ? element.key : undefined;
    const fields = elementsOfKind(model, "field").filter(
      (candidate) =>
        candidate.parent === object.key &&
        (focus === undefined || (candidate.group ?? candidate.parent) === focus),
    );
    const measures = semanticOf(model)
      .measures.filter((measure) => measure.origin.data === object.key)
      .map((measure) => measure.measure);
    const structure =
      object.kind === "masterData"
        ? masterDataBody(model, object.key, focus)
        : {
            ...(object.origin === undefined ? {} : { origin: object.origin }),
            ...(object.grain === undefined ? {} : { grain: object.grain }),
            ...(object.partOf === undefined ? {} : { partOf: object.partOf }),
            ...(object.snapshot === undefined ? {} : { snapshot: object.snapshot }),
            ...(semanticOf(model).facts.some((fact) => fact.fact === object.key)
              ? { fact: true as const }
              : {}),
          };
    const related = new Set<string>([
      object.key,
      ...(focus === undefined ? [] : [focus]),
      ...fields.map((candidate) => candidate.key),
    ]);
    const findings = findingsAbout(diagnostics, related, model, call.ctx.locale);
    const body = {
      object: object.key,
      kind: object.kind,
      ...(focus === undefined ? {} : { focus }),
      ...(object.description === undefined ? {} : { description: object.description }),
      ...(object.aliases.length === 0 ? {} : { aliases: object.aliases }),
      ...(object.caveats.length === 0 ? {} : { caveats: object.caveats }),
      ...(object.kind === "masterData" && object.businessKey !== undefined
        ? { businessKey: object.businessKey }
        : {}),
      ...structure,
      ...(fields.length === 0 ? {} : { fields: fields.map(fieldOutput) }),
      ...(measures.length === 0 ? {} : { measures }),
      ...physicalOutput(model, object.key, focus, fields),
      ...(findings.length === 0 ? {} : { diagnostics: findings }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

/** Master data's owner, groups (only `focus` when given) and object-level consumers. */
function masterDataBody(model: CompanyModel, object: DataKey, focus: DataKey | undefined) {
  const lineage = masterDataLineage(model).find((entry) => entry.object === object);
  if (lineage === undefined) return {};
  const groups = lineage.groups
    .filter((entry) => focus === undefined || entry.data === focus)
    .map((entry) => ({
      data: entry.data,
      ...(entry.implicit ? { implicit: true as const } : {}),
      leading: entry.leading.map((leading) => leading.element),
      maintainedBy: entry.maintainedBy,
      consumers: entry.consumers.map((consumer) => consumer.element),
    }));
  const consumers = lineage.consumers.map((consumer) => consumer.element);
  return {
    ...(lineage.owner === undefined ? {} : { owner: lineage.owner }),
    ...(groups.length === 0 ? {} : { groups }),
    ...(consumers.length === 0 || focus !== undefined ? {} : { consumers }),
  };
}

/**
 * Where the object (or the focused group) and its fields are stored: the tables
 * of `storage.objects` (`storage.groups` for a group), the columns of each field and the lineage
 * of the data-warehouse columns; absent when nothing is stored.
 */
function physicalOutput(
  model: CompanyModel,
  object: DataKey,
  focus: DataKey | undefined,
  fields: readonly DataField[],
) {
  const { storage, columns } = semanticOf(model).physical;
  const stored =
    (focus === undefined
      ? storage.objects.find((entry) => entry.data === object)
      : storage.groups.find((entry) => entry.data === focus)
    )?.tables ?? [];
  const byField = new Map(storage.fields.map((entry) => [entry.field, entry.columns]));
  const fieldColumns = fields
    .map((field) => ({ field: field.key, columns: byField.get(field.key) ?? [] }))
    .filter((entry) => entry.columns.length > 0);
  const dwh = new Set<string>(
    fieldColumns.flatMap((entry) =>
      entry.columns.filter((column) => column.role !== "source").map((column) => column.column),
    ),
  );
  const lineage = columns.filter((entry) => dwh.has(entry.column));
  if (stored.length === 0 && fieldColumns.length === 0) return {};
  return {
    physical: {
      ...(stored.length === 0
        ? {}
        : { tables: stored.map((table) => storedTableOutput(model, table)) }),
      ...(fieldColumns.length === 0
        ? {}
        : {
            fields: fieldColumns.map((entry) => ({
              field: entry.field,
              columns: entry.columns.map((column) => storedColumnOutput(model, column)),
            })),
          }),
      ...(lineage.length === 0 ? {} : { lineage: lineage.map(columnLineageOutput) }),
    },
  };
}
