import { classifyFile } from "@c4visual/engine/classify";
import {
  diagnosticsDelta,
  isDocumentPath,
  isSafeWorkspacePath,
  MAX_DOCUMENT_BYTES,
  MAX_PATH_LENGTH,
  storedText,
  textBytes,
} from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { diagnosticOutput } from "../format/diagnostics";
import { documentTooLarge } from "./get-file";
import * as out from "./output";
import {
  DOCUMENT_TEXT_NOTE,
  defineTool,
  FILE_TEXT_PROBLEM,
  fitsFileText,
  refArgument,
  refOf,
  unknownRef,
} from "./tool";

/** At most this many diagnostics are listed; `total` counts all of them. */
const MAX_LISTED = 100;
const MAX_TOTAL_CHARACTERS = 5_000_000;

/** The successful validate_dsl result, also registered as its MCP output schema. */
export const ValidateDslOutputSchema = z.strictObject({
  ...out.refFields,
  valid: z.boolean().describe("No errors in the whole workspace with the files."),
  counts: out.counts.describe("Findings per severity in the whole workspace with the files."),
  resolved: out.count.describe("How many findings of the ref no longer occur."),
  total: out.count.describe("How many findings `diagnostics` would list without the limit."),
  diagnostics: z
    .array(out.diagnostic)
    .describe("Findings in the given files and the ones the change introduces elsewhere."),
  truncated: out.flag.describe(`More than ${MAX_LISTED} findings; the rest is cut off.`),
  ignored: z
    .array(z.string())
    .optional()
    .describe("Given paths outside the workspace layout, not compiled."),
});

export type ValidateDslOutput = z.infer<typeof ValidateDslOutputSchema>;

export const validateDslTool = defineTool({
  name: "validate_dsl",
  title: "Validate DSL",
  description: [
    "Checks changed or new workspace files (.c4v DSL, .bpmn, the .md texts of documents) against a ref without saving anything: the files are laid over the ref's files (same path = replaced) and the whole workspace is compiled. Use it to verify a DSL edit before proposing it.",
    "Paths are relative to the workspace root with '/': catalog/*.c4v for IT's shared elements, departments/<id>/*.c4v and departments/<id>/**/*.bpmn for a department. Files outside this layout are not compiled and are listed in `ignored`; a .c4v or .bpmn file among them gets the warning C4V-FILE-006.",
    `The .md text of a document lies below catalog/ or departments/<id>/ and holds at most 1 MB; its wording is not checked. ${DOCUMENT_TEXT_NOTE}`,
    "Returns { ref, commit?, valid, counts: { error, warning, info }, resolved, total, diagnostics: [{ code, severity, message, target?, file?, line?, params }], truncated?, ignored? }: valid = no errors in the whole workspace; diagnostics = the findings in the given files plus the findings elsewhere that the change introduces (messages localized, at most 100); resolved = how many findings of the ref no longer occur.",
    'Example: validate_dsl {"files":[{"path":"departments/einkauf/einkauf.c4v","content":"department einkauf \\"Einkauf\\" { … }"}]} -> {"ref":"main","valid":true,"counts":{"error":0,"warning":6,"info":3},"resolved":0,"total":3,"diagnostics":[{"code":"C4V-LOC-001","severity":"warning","file":"departments/einkauf/einkauf.c4v","line":12,…},…]}',
  ].join("\n"),
  input: {
    ref: refArgument,
    files: z
      .array(
        z
          .object({
            path: z
              .string()
              .min(1)
              .max(MAX_PATH_LENGTH)
              .describe("Workspace-relative path, e.g. 'departments/einkauf/einkauf.c4v'."),
            content: z
              .string()
              .max(MAX_DOCUMENT_BYTES)
              .describe("The complete file content (UTF-8)."),
          })
          .refine(fitsFileText, FILE_TEXT_PROBLEM),
      )
      .min(1)
      .max(50)
      .describe("The files to check, each with its complete content."),
  },
  output: ValidateDslOutputSchema,
  permission: "read",
  readsRef: true,
  paths: (args) => args.files.map((file) => file.path),
  async run(args, call) {
    checkFiles(args.files);
    const overlay = new Map(args.files.map((file) => [file.path, file.content]));
    const [base, result] = await Promise.all([
      call.compiled(),
      call.ctx.compileOverlay(call.ref, overlay),
    ]);
    if (result === undefined) throw unknownRef(call.ref);
    // A refusal names a deleted path, and validate_dsl deletes nothing: a host error.
    if ("refused" in result) throw new Error("compileOverlay refused an overlay without deletes");
    // Both compiles resolve the ref on their own: findings of two commits are not compared.
    if (base.commit !== result.commit) {
      throw new McpToolError("ref_changed", { key: "refMovedWhileValidating" });
    }
    const { model, diagnostics, stats } = result.result;
    const delta = diagnosticsDelta(base.result.diagnostics, diagnostics);
    const introduced = new Set(delta.introduced);
    const listed = diagnostics.filter(
      (diagnostic) =>
        (diagnostic.source !== undefined && overlay.has(diagnostic.source.file)) ||
        introduced.has(diagnostic),
    );
    const ignored = args.files
      .map((file) => file.path)
      .filter((path) => classifyFile(path).kind === "ignored")
      .sort();
    return {
      ...refOf(result),
      valid: stats.diagnostics.error === 0,
      counts: stats.diagnostics,
      resolved: delta.resolved.length,
      total: listed.length,
      diagnostics: listed
        .slice(0, MAX_LISTED)
        .map((diagnostic) => diagnosticOutput(diagnostic, model, call.ctx.locale)),
      ...(listed.length > MAX_LISTED ? { truncated: true as const } : {}),
      ...(ignored.length === 0 ? {} : { ignored }),
    };
  },
});

function checkFiles(files: readonly { readonly path: string; readonly content: string }[]): void {
  const seen = new Set<string>();
  let characters = 0;
  for (const { path, content } of files) {
    if (!isSafeWorkspacePath(path)) {
      throw new McpToolError("invalid_path", { key: "invalidPath", params: { path } });
    }
    if (seen.has(path)) {
      throw new McpToolError("invalid_path", { key: "listedTwice", params: { path } });
    }
    if (isDocumentPath(path) && textBytes(storedText(content)) > MAX_DOCUMENT_BYTES) {
      throw documentTooLarge(path);
    }
    seen.add(path);
    characters += content.length;
  }
  if (characters > MAX_TOTAL_CHARACTERS) {
    throw new McpToolError("too_large", {
      key: "filesTooLarge",
      params: { max: MAX_TOTAL_CHARACTERS },
    });
  }
}
