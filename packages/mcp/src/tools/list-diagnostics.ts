import {
  type Diagnostic,
  departmentFindingFilter,
  isElementKey,
  type OrgKey,
  SEVERITIES,
  type Severity,
} from "@c4visual/model";
import { z } from "zod";
import { diagnosticOutput } from "../format/diagnostics";
import { resolveElement } from "../search";
import * as out from "./output";
import { cursorArgument, defineTool, paginate, refArgument, refOf } from "./tool";

/** The successful list_diagnostics result, also registered as its MCP output schema. */
export const ListDiagnosticsOutputSchema = z.strictObject({
  ...out.refFields,
  counts: out.counts.describe("Findings per severity in the whole model, filters ignored."),
  total: out.count.describe("How many findings match, on all pages."),
  items: z.array(out.diagnostic),
  nextCursor: z.string().optional().describe("Pass it as `cursor` for the next page."),
});

export type ListDiagnosticsOutput = z.infer<typeof ListDiagnosticsOutputSchema>;

export const listDiagnosticsTool = defineTool({
  name: "list_diagnostics",
  title: "List diagnostics",
  description: [
    "Lists the findings of the model check: errors (broken model), warnings (gaps such as a Medienbruch = data re-typed by hand between systems, Stammdaten without delivering interface, unreviewed shadow IT, OT bypassing the MES) and infos (manual interfaces, unsupported capabilities).",
    "Filters combine with AND; list filters match any of their values. Sorted by file and position.",
    "Returns { ref, commit?, counts: { error, warning, info } (whole model), total (matching), items: [{ code, severity, message, target?, file?, line?, params }], nextCursor? }. `message` is localized; `target` and the element params are keys for get_element; `line` is 1-based.",
    'Example: list_diagnostics {"severity":["warning"],"limit":2} -> {"counts":{"error":0,"warning":6,"info":3},"total":6,"items":[{"code":"C4V-MD-003","severity":"warning","message":"…","target":"data:kunde","file":"catalog/masterdata.c4v","line":58,"params":{"data":"data:kunde","consumer":"element:webshop"}},…],"nextCursor":"2"}',
  ].join("\n"),
  input: {
    ref: refArgument,
    severity: z
      .array(z.enum(SEVERITIES))
      .min(1)
      .max(SEVERITIES.length)
      .optional()
      .describe("Only these severities: 'error', 'warning', 'info'."),
    code: z
      .array(z.string().regex(/^C4V-[A-Z]+-[0-9]{3}$/))
      .min(1)
      .max(50)
      .optional()
      .describe(
        "Only these codes, e.g. ['C4V-PR-003'] (Medienbruch) or ['C4V-LOC-001'] (shadow IT).",
      ),
    target: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe("Only findings about this element (key or unique id), e.g. 'process:o2c'."),
    department: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "Only the findings the department should review (as in its KeyUser area): in its files (departments/<id>/), or about an element declared there, owned by it or Stammdaten it maintains (maintainedBy). Key or id, e.g. 'einkauf'.",
      ),
    file: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe("Only findings in this file, or below this folder when it ends with '/'."),
    limit: z.number().int().min(1).max(200).default(50).describe("Page size, 1-200 (default 50)."),
    cursor: cursorArgument,
  },
  output: ListDiagnosticsOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics, stats } = compiled.result;
    // A full key filters as it is: findings may target keys that no longer resolve.
    const target =
      args.target === undefined
        ? undefined
        : isElementKey(args.target)
          ? args.target
          : resolveElement(model, args.target).key;
    const department =
      args.department === undefined
        ? undefined
        : departmentFindingFilter(model, [
            // `kinds` makes it a department, so its key is an org key.
            resolveElement(model, args.department, { kinds: ["department"] }).key as OrgKey,
          ]);
    const severities = args.severity === undefined ? undefined : new Set<Severity>(args.severity);
    const codes = args.code === undefined ? undefined : new Set<string>(args.code);
    const matching = diagnostics.filter(
      (diagnostic) =>
        (severities === undefined || severities.has(diagnostic.severity)) &&
        (codes === undefined || codes.has(diagnostic.code)) &&
        (target === undefined || diagnostic.target === target) &&
        (department === undefined || department(diagnostic)) &&
        (args.file === undefined || inFile(diagnostic, args.file)),
    );
    const { page, nextCursor } = paginate(matching, args.limit, args.cursor);
    return {
      ...refOf(compiled),
      counts: stats.diagnostics,
      total: matching.length,
      items: page.map((diagnostic) => diagnosticOutput(diagnostic, model, call.ctx.locale)),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
  },
});

function inFile(diagnostic: Diagnostic, file: string): boolean {
  const path = diagnostic.source?.file;
  if (path === undefined) return false;
  return file.endsWith("/") ? path.startsWith(file) : path === file;
}
