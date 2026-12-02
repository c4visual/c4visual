import { type CapabilityCoverage, type CoverageStatus, capabilityCoverage } from "@c4visual/model";
import { z } from "zod";
import { diagnosticOutput } from "../format/diagnostics";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refArgument, refOf } from "./tool";

const STATUSES = ["gap", "single", "overlap"] as const satisfies readonly CoverageStatus[];

/** The successful get_capability_coverage result, also registered as its MCP output schema. */
export const GetCapabilityCoverageOutputSchema = z
  .strictObject({
    ...out.refFields,
    capabilities: z
      .array(
        z.strictObject({
          key: out.key,
          parent: out.key.optional(),
          status: z.enum(STATUSES),
          systems: out.keys,
          gaps: out.keys.optional().describe("Unsupported leaf capabilities below (C4V-CAP-001)."),
        }),
      )
      .optional()
      .describe("Without `capability`: every capability (with `status`: those with it)."),
    capability: z
      .strictObject({
        key: out.key,
        parent: out.key.optional(),
        children: out.keys,
        status: z.enum(STATUSES),
        supportedBy: out.keys.describe("Systems and modules supporting the capability itself."),
        processes: out.keys.describe("Processes realizing the capability itself."),
        aggregatedSupportedBy: out.keys.describe("supportedBy including the descendants."),
        aggregatedProcesses: out.keys.describe("processes including the descendants."),
        systems: out.keys.describe("aggregatedSupportedBy collapsed to systems."),
        gaps: out.keys,
      })
      .optional()
      .describe("With `capability`: its full coverage."),
    diagnostics: out.diagnostics,
    names: out.names,
  })
  .describe(
    "Without `capability`: { ref, commit?, capabilities, names }. With `capability`: { ref, commit?, capability, diagnostics?, names }.",
  );

export type GetCapabilityCoverageOutput = z.infer<typeof GetCapabilityCoverageOutputSchema>;

export const getCapabilityCoverageTool = defineTool({
  name: "get_capability_coverage",
  title: "Get capability coverage",
  description: [
    "Shows how well the IT landscape supports the business capabilities (capability map / heatmap): per capability the systems and modules supporting it, the processes realizing it, and its status: gap (no system), single (one system) or overlap (two or more systems, possible redundancy). Parent capabilities aggregate their children; modules count as their system.",
    "Returns { ref, commit?, capabilities?, capability?, diagnostics?, names }: the overview has capabilities; a specific lookup has capability and optional diagnostics.",
    "Without `capability` it lists every capability: { ref, commit?, capabilities: [{ key, parent?, status, systems, gaps? }], names }, optionally only one `status`. gaps = the unsupported leaf capabilities below (finding C4V-CAP-001).",
    "With `capability` (key or id, e.g. 'capability:bestandsfuehrung' or 'bestandsfuehrung') it returns { ref, commit?, capability: { key, parent?, children, status, supportedBy, processes, aggregatedSupportedBy, aggregatedProcesses, systems, gaps }, diagnostics?, names }: supportedBy/processes name the capability itself, the aggregated lists include its descendants.",
    'Example: get_capability_coverage {"status":"overlap"} -> {"capabilities":[{"key":"capability:bestandsfuehrung","parent":"capability:supply_chain","status":"overlap","systems":["element:erp","element:wms"]},…],"names":{…}}',
  ].join("\n"),
  input: {
    ref: refArgument,
    capability: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe("Capability key or id, e.g. 'capability:beschaffung'. Omit to list all."),
    status: z
      .enum(STATUSES)
      .optional()
      .describe("Only capabilities with this status when listing: 'gap', 'single' or 'overlap'."),
  },
  output: GetCapabilityCoverageOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics } = compiled.result;
    const coverage = capabilityCoverage(model);

    if (args.capability === undefined) {
      const capabilities = coverage
        .filter((entry) => args.status === undefined || entry.status === args.status)
        .map((entry) => ({
          key: entry.capability,
          ...(entry.parent === undefined ? {} : { parent: entry.parent }),
          status: entry.status,
          systems: entry.systems,
          ...(entry.gaps.length === 0 ? {} : { gaps: entry.gaps }),
        }));
      return { ...refOf(compiled), capabilities, names: namesOf(model, capabilities) };
    }

    const element = resolveElement(model, args.capability, { namespaces: ["capability"] });
    const entry = coverage.find((item) => item.capability === element.key) as CapabilityCoverage;
    const findings = diagnostics
      .filter((diagnostic) => diagnostic.target === element.key)
      .map((diagnostic) => diagnosticOutput(diagnostic, model, call.ctx.locale));
    const body = {
      capability: {
        key: entry.capability,
        ...(entry.parent === undefined ? {} : { parent: entry.parent }),
        children: entry.children,
        status: entry.status,
        supportedBy: entry.supportedBy,
        processes: entry.processes,
        aggregatedSupportedBy: entry.aggregatedSupportedBy,
        aggregatedProcesses: entry.aggregatedProcesses,
        systems: entry.systems,
        gaps: entry.gaps,
      },
      ...(findings.length === 0 ? {} : { diagnostics: findings }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});
