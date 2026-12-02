import {
  type ConsumerStatus,
  type DataConsumer,
  type DataKey,
  type GroupLineage,
  type MasterDataLineage,
  masterDataLineage,
  type ReceiverEndpoint,
} from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { diagnosticOutput } from "../format/diagnostics";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refArgument, refOf } from "./tool";

const CONSUMER_STATUSES = [
  "interface",
  "manual",
  "internal",
  "missing",
] as const satisfies readonly ConsumerStatus[];

const ENDPOINTS = ["target", "source", "middleware"] as const satisfies readonly ReceiverEndpoint[];

/** An object in the overview. */
const overviewObject = z.strictObject({
  key: out.key,
  owner: out.key.optional(),
  groups: z.array(
    z.strictObject({
      data: out.key,
      leading: out.keys,
      consumers: out.keys,
      gaps: out.count.optional().describe("How many consumers of the group no interface reaches."),
    }),
  ),
  consumers: out.keys.optional().describe("Object-level consumers."),
  gaps: out.count.optional().describe("How many consumers of the object no interface reaches."),
});

const consumer = z.strictObject({
  element: out.key,
  system: out.key.optional().describe("The system `element` is a module of."),
  status: z.enum(CONSUMER_STATUSES),
  interfaces: out.keys,
});

const group = z.strictObject({
  data: out.key,
  implicit: out.flag.describe("The object has no groups; this one is addressed by its key."),
  leading: z.array(
    z.strictObject({ element: out.key, system: out.key.optional(), local: out.flag }),
  ),
  maintainedBy: out.keys,
  consumers: z.array(consumer),
  receivers: z.array(
    z.strictObject({
      element: out.key,
      interface: out.key,
      endpoint: z.enum(ENDPOINTS),
      manual: out.flag,
    }),
  ),
});

/** The successful get_masterdata_lineage result, also registered as its MCP output schema. */
export const GetMasterDataLineageOutputSchema = z
  .strictObject({
    ...out.refFields,
    objects: z.array(overviewObject).optional().describe("Without `data`: every object."),
    object: out.key.optional().describe("With `data`: the object."),
    owner: out.key.optional(),
    focus: out.key.optional().describe("The attribute group `data` named."),
    groups: z.array(group).optional(),
    consumers: z.array(consumer).optional().describe("Object-level consumers."),
    gaps: z
      .array(z.strictObject({ data: out.key, consumer: out.key }))
      .optional()
      .describe("Consumers no interface reaches (C4V-MD-003)."),
    diagnostics: out.diagnostics,
    names: out.names,
  })
  .describe(
    "Without `data`: { ref, commit?, objects, names }. With `data`: { ref, commit?, object, owner?, focus?, groups, consumers, gaps, diagnostics?, names }.",
  );

export type GetMasterDataLineageOutput = z.infer<typeof GetMasterDataLineageOutputSchema>;

export const getMasterDataLineageTool = defineTool({
  name: "get_masterdata_lineage",
  title: "Get Stammdaten lineage",
  description: [
    "Shows the lineage of Stammdaten (master data such as Materialstamm, Kundenstamm, Stückliste): per attribute group the one leading system (führendes System, where the data is created and maintained), the maintaining departments, the consuming systems and the interfaces that deliver the data to them, plus gaps (a consumer that no interface reaches, finding C4V-MD-003).",
    "Returns { ref, commit?, objects?, object?, owner?, focus?, groups?, consumers?, gaps?, diagnostics?, names }: overview fields and object-detail fields are alternatives, described below.",
    "Without `data` it returns an overview of every object: { ref, commit?, objects: [{ key, owner?, groups: [{ data, leading, consumers, gaps? }], consumers?, gaps? }], names }.",
    "With `data` (a master-data object or attribute group key or id, e.g. 'data:material', 'material' or 'data:material.dispo') it returns the full lineage of that object: { ref, commit?, object, owner?, focus?, groups: [{ data, implicit?, leading: [{ element, system?, local? }], maintainedBy, consumers: [{ element, system?, status, interfaces }], receivers: [{ element, interface, endpoint, manual? }] }], consumers, gaps, diagnostics?, names }.",
    "Consumer status: interface (delivered by an interface), manual (only by a manual interface), internal (the consumer is inside the leading system), missing (gap). `system` is given when the element is a module of it; receivers are every system an interface actually delivers the data to, declared consumer or not. An object without groups has one implicit group (implicit: true) addressed by the object key. With a group key, `groups` holds only that group and `focus` names it.",
    'Example: get_masterdata_lineage {"data":"kunde"} -> {"object":"data:kunde","owner":"org:vertrieb","groups":[{"data":"data:kunde.kontakt","leading":[{"element":"element:crm"}],"consumers":[{"element":"element:erp","status":"interface","interfaces":["interface:crm_erp_kunde"]}],…},…],"consumers":[{"element":"element:webshop","status":"missing","interfaces":[]}],"gaps":[{"data":"data:kunde","consumer":"element:webshop"}],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    data: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "Master-data object or attribute group, e.g. 'data:material' or 'material.dispo'. Omit for the overview.",
      ),
  },
  output: GetMasterDataLineageOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics } = compiled.result;
    const lineage = masterDataLineage(model);

    if (args.data === undefined) {
      const objects = lineage.map((object) => ({
        key: object.object,
        ...(object.owner === undefined ? {} : { owner: object.owner }),
        groups: object.groups.map((group) => ({
          data: group.data,
          leading: group.leading.map((leading) => leading.element),
          consumers: group.consumers.map((consumer) => consumer.element),
          ...gapCount(object, group.data),
        })),
        ...(object.consumers.length === 0
          ? {}
          : { consumers: object.consumers.map((consumer) => consumer.element) }),
        ...(object.gaps.length === 0 ? {} : { gaps: object.gaps.length }),
      }));
      return { ...refOf(compiled), objects, names: namesOf(model, objects) };
    }

    const element = resolveElement(model, args.data, {
      namespaces: ["data"],
      kinds: ["masterData", "attributeGroup"],
    });
    const objectKey = (element.kind === "attributeGroup" ? element.parent : element.key) as DataKey;
    const object = lineage.find((entry) => entry.object === objectKey);
    if (object === undefined) {
      throw new McpToolError("not_found", {
        key: "masterDataNotDeclared",
        params: { key: objectKey },
      });
    }
    const focus = element.kind === "attributeGroup" ? element.key : undefined;
    const groups = object.groups.filter((group) => focus === undefined || group.data === focus);
    const related = new Set<string>([object.object, ...object.groups.map((group) => group.data)]);
    const findings = diagnostics
      .filter((diagnostic) => diagnostic.target !== undefined && related.has(diagnostic.target))
      .map((diagnostic) => diagnosticOutput(diagnostic, model, call.ctx.locale));
    const body = {
      object: object.object,
      ...(object.owner === undefined ? {} : { owner: object.owner }),
      ...(focus === undefined ? {} : { focus }),
      groups: groups.map(groupOutput),
      consumers: object.consumers.map(consumerOutput),
      gaps: object.gaps,
      ...(findings.length === 0 ? {} : { diagnostics: findings }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

function gapCount(object: MasterDataLineage, data: DataKey): { gaps?: number } {
  const gaps = object.gaps.filter((gap) => gap.data === data).length;
  return gaps === 0 ? {} : { gaps };
}

function groupOutput(group: GroupLineage) {
  return {
    data: group.data,
    ...(group.implicit ? { implicit: true as const } : {}),
    leading: group.leading.map((leading) => ({
      element: leading.element,
      ...(leading.system === leading.element ? {} : { system: leading.system }),
      ...(leading.local ? { local: true as const } : {}),
    })),
    maintainedBy: group.maintainedBy,
    consumers: group.consumers.map(consumerOutput),
    receivers: group.receivers.map((receiver) => ({
      element: receiver.element,
      interface: receiver.interface,
      endpoint: receiver.endpoint,
      ...(receiver.manual ? { manual: true as const } : {}),
    })),
  };
}

function consumerOutput(consumer: DataConsumer) {
  return {
    element: consumer.element,
    ...(consumer.system === consumer.element ? {} : { system: consumer.system }),
    status: consumer.status,
    interfaces: consumer.interfaces,
  };
}
