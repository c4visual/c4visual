import { DOCUMENT_PROBLEMS } from "@c4visual/model";
import { z } from "zod";
import {
  CompanyModelSchema,
  DiagnosticSchema,
  ModelElementSchema,
  StepSequencesSchema,
} from "./payloads";
import {
  CommitId,
  DiagnosticCodeSchema,
  ElementKeySchema,
  isWorkspaceFilePath,
  OrgKeySchema,
  queryList,
  RefOrCommit,
  SeveritySchema,
} from "./primitives";

// Every per-ref answer names the commit it was compiled from: the server caches by commit id and
// sends it as the ETag, and the client can switch to commit-id URLs, which never change.

/**
 * BPMN task coverage of one process whose BPMN file parsed: the engine's `ProcessCoverage`
 * (`@c4visual/bpmn`, which this package does not depend on). Task ids in step order.
 */
export const BpmnCoverage = z.object({
  process: ElementKeySchema,
  /** BPMN tasks in the file, in every pool. */
  total: z.number().int().nonnegative(),
  /** Task ids with a `step`. */
  mapped: z.array(z.string()).readonly(),
  /** Task ids without a `step` (C4V-PR-004). */
  unmapped: z.array(z.string()).readonly(),
});

export type BpmnCoverage = z.infer<typeof BpmnCoverage>;

/**
 * Answer of `GET /api/v1/refs/:ref/model`: the compiled company model plus what the views need
 * besides the diagnostics: the BPMN step order per process (`stepSequences`, the views'
 * `ViewContext`) and the BPMN task coverage per process (`bpmnCoverage`, by process key).
 */
export const ModelResponse = z.object({
  commit: CommitId,
  model: CompanyModelSchema,
  stepSequences: StepSequencesSchema,
  bpmnCoverage: z.array(BpmnCoverage),
});

export type ModelResponse = z.infer<typeof ModelResponse>;

/**
 * Filters of `GET /api/v1/refs/:ref/diagnostics`. Each may repeat (`?severity=error&severity=warning`)
 * and matches any of its values; different filters must all match. `department` matches the findings
 * a department should review (model `departmentFindingFilter`): located in `departments/<id>/`, or
 * about an element declared there, owned by it (`owner`) or Stammdaten it maintains (`maintainedBy`).
 */
export const DiagnosticsQuery = z.strictObject({
  severity: queryList(SeveritySchema).optional(),
  department: queryList(OrgKeySchema).optional(),
  code: queryList(DiagnosticCodeSchema).optional(),
});

export type DiagnosticsQuery = z.infer<typeof DiagnosticsQuery>;

/** Answer of `GET /api/v1/refs/:ref/diagnostics`, sorted with `compareDiagnostics`. */
export const DiagnosticsResponse = z.object({
  commit: CommitId,
  diagnostics: z.array(DiagnosticSchema),
});

export type DiagnosticsResponse = z.infer<typeof DiagnosticsResponse>;

/** Path params of `GET /api/v1/refs/:ref/elements/:key`; the key is URL-encoded in the path. */
export const ElementParams = z.strictObject({
  ref: RefOrCommit,
  key: ElementKeySchema,
});

export type ElementParams = z.infer<typeof ElementParams>;

/** Answer of the element route: the element and the diagnostics whose `target` it is. */
export const ElementResponse = z.object({
  commit: CommitId,
  element: ModelElementSchema,
  diagnostics: z.array(DiagnosticSchema),
});

export type ElementResponse = z.infer<typeof ElementResponse>;

/**
 * Path params of `GET /api/v1/refs/:ref/files/:path`: a workspace file (`isWorkspaceFilePath`:
 * `c4visual.json`, `.c4v`, `.bpmn` and `.md` files of the layout), URL-encoded in one path segment.
 */
export const FileParams = z.strictObject({
  ref: RefOrCommit,
  path: z.string().refine(isWorkspaceFilePath, "Expected a workspace file path"),
});

export type FileParams = z.infer<typeof FileParams>;

/** Answer of the file route: the file's text (LF line endings) at the ref's commit. */
export const FileResponse = z.object({
  commit: CommitId,
  path: z.string(),
  content: z.string(),
});

export type FileResponse = z.infer<typeof FileResponse>;

/**
 * One file of `WorkspaceResponse`: a path the compiler reads (`c4visual.json`, `*.c4v`, `*.bpmn`;
 * also outside the layout, which the compiler reports) and its text with LF line endings.
 */
export const WorkspaceFile = z.object({
  path: z.string().min(1),
  content: z.string(),
});

export type WorkspaceFile = z.infer<typeof WorkspaceFile>;

/**
 * One document's text file of `WorkspaceResponse` (spec 1.6, ADR-0049): its path and content id, never
 * its text, which the file route returns when a document is opened. The shape of `DocumentFile` of
 * `@c4visual/model`; `unreadable` says what is wrong with the file (the model is there all the same).
 */
export const WorkspaceDocument = z.object({
  path: z.string().min(1),
  id: z.string().nullable(),
  unreadable: z.enum(DOCUMENT_PROBLEMS).optional(),
});

export type WorkspaceDocument = z.infer<typeof WorkspaceDocument>;

/**
 * Answer of `GET /api/v1/refs/:ref/workspace`: every workspace file of the ref's commit, the
 * `FileSet` the model was compiled from (`GitWorkspace.readFiles`). Sorted by path (UTF-16 code
 * units, as `comparePaths`), each path once; a tree without workspace files gives `files: []`.
 * `commit: null` only for a `main` that does not exist yet (empty repository): the empty tree,
 * without files, which an editor saves onto with `expectedParent: null` (as uploads do).
 */
export const WorkspaceResponse = z
  .object({
    commit: CommitId.nullable(),
    files: z
      .array(WorkspaceFile)
      .refine(isSortedByPath, "Expected files sorted by path, each once"),
    /**
     * The Markdown files, sorted by path, each once: the second input of the compile. Optional: an
     * older server sends none.
     */
    documents: z
      .array(WorkspaceDocument)
      .refine(isSortedByPath, "Expected documents sorted by path, each once")
      .optional(),
  })
  .refine((answer) => answer.commit !== null || answer.files.length === 0, {
    message: "Expected no files for the empty tree (commit null)",
    path: ["files"],
  });

export type WorkspaceResponse = z.infer<typeof WorkspaceResponse>;

/** Strictly ascending paths: sorted and without duplicates. */
function isSortedByPath(files: readonly { readonly path: string }[]): boolean {
  return files.every((file, index) => {
    const previous = files[index - 1];
    return previous === undefined || previous.path < file.path;
  });
}
