import { DOCUMENT_PROBLEMS } from "@c4visual/model";
import { z } from "zod";
import { FILE_CHANGES_MAX } from "./changes";
import { DiagnosticSchema, ModelDiffSchema } from "./payloads";
import {
  CommitId,
  ElementKeySchema,
  IsoDateTime,
  RefName,
  refKind,
  SafeRelativePath,
  WritableRef,
} from "./primitives";
import { CommitMessage, ProposalDescription, ProposalTitle } from "./proposals";
import { ReviewAddedElements } from "./review-additions";

// Upload (overview §7): stage files or a zip onto a branch → the server overlays them on the
// branch's tree, compiles and answers with a preview → confirm → commit (Experts and admins: no
// new errors, and only if the branch has not moved since staging) or propose (KeyUsers, and
// Experts who send it for review: a new proposal onto `main` or a scenario, or a commit onto an
// open proposal's branch).

/**
 * One uploaded file: workspace path and UTF-8 text. A client that cannot read a document's file as UTF-8 sends `content`
 * as `"\ud800"`, a lone surrogate, which no UTF-8 text holds: the server then leaves that document out and lists it as
 * `encoding` (`skippedDocuments`). Any other file with such a text refuses the upload (`not-utf8`).
 */
export const UploadFile = z.strictObject({
  path: SafeRelativePath,
  content: z.string(),
});

export type UploadFile = z.infer<typeof UploadFile>;

/**
 * Body of the stage route. Either single files (`kind: "files"`, paths relative to the workspace
 * root) or a zip archive (`kind: "zip"`, base64; entry paths relative to the workspace root).
 * Files outside the workspace layout are ignored and listed in the preview (`isWorkspaceFilePath`).
 * A zip whose entries all sit in one top-level folder and that has no workspace file outside it
 * (the workspace folder zipped as a whole) is read relative to that folder.
 * The upload overlays the branch: files not in the upload stay as they are.
 */
export const UploadRequest = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("files"),
    files: z
      .array(UploadFile)
      .max(FILE_CHANGES_MAX)
      .min(1)
      .refine(
        (files) => new Set(files.map((file) => file.path)).size === files.length,
        "Duplicate file path",
      ),
  }),
  z.strictObject({
    kind: z.literal("zip"),
    data: z.base64().min(1),
  }),
]);

export type UploadRequest = z.infer<typeof UploadRequest>;

/** Opaque id of a staged upload, used once to commit it. */
export const UploadId = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, "Expected an upload id");

export type UploadId = z.infer<typeof UploadId>;

/**
 * Refs an upload may be staged onto: `main` and `scenario/<slug>` (committed or proposed) and
 * `proposal/<id>` (proposed only: a commit onto that open proposal). Not tags.
 */
export const UploadRef = RefName.refine((value) => {
  const kind = refKind(value);
  return kind === "main" || kind === "scenario" || kind === "proposal";
}, "Uploads go to main, a scenario or a proposal branch");

export type UploadRef = z.infer<typeof UploadRef>;

/** Path params of the stage route: the branch the upload targets. */
export const UploadTargetParams = z.strictObject({
  ref: UploadRef,
});

export type UploadTargetParams = z.infer<typeof UploadTargetParams>;

/** Path params of the commit route: only `main` and scenarios take a direct commit. */
export const UploadParams = z.strictObject({
  ref: WritableRef,
  uploadId: UploadId,
});

export type UploadParams = z.infer<typeof UploadParams>;

/** Path params of the propose route: any ref an upload is staged onto. */
export const ProposeUploadParams = z.strictObject({
  ref: UploadRef,
  uploadId: UploadId,
});

export type ProposeUploadParams = z.infer<typeof ProposeUploadParams>;

/** What the upload does to a file of the branch. */
export const FILE_CHANGES = ["added", "modified", "unchanged"] as const;

export const FileChange = z.enum(FILE_CHANGES);

export type FileChange = z.infer<typeof FileChange>;

/**
 * The keys of a `ModelDiff` (`UploadPreview.diff`): added, removed and changed elements, each list
 * sorted with `compareElementKeys`. `changed`: same key, different content (provenance ignored).
 */
export const ElementChanges = z.object({
  added: z.array(ElementKeySchema),
  removed: z.array(ElementKeySchema),
  changed: z.array(ElementKeySchema),
});

export type ElementChanges = z.infer<typeof ElementChanges>;

/**
 * Display names (`ModelElement.name`) by element key, sorted with `compareElementKeys`: what a
 * client needs to name elements its model lacks (a first upload adds every element).
 */
export const ElementNames = z.record(ElementKeySchema, z.string());

export type ElementNames = z.infer<typeof ElementNames>;

/**
 * The parent of a part by its key (module, container, component → its system or container;
 * attribute group → its masterData), sorted by key. Clients name parts with their system
 * ("ERP · PPS"), as the views do.
 */
export const ElementParents = z.record(ElementKeySchema, ElementKeySchema);

export type ElementParents = z.infer<typeof ElementParents>;

/**
 * Step names by process key, then by step id (for processes with BPMN, the BPMN element id), in
 * process order; steps without a name are left out. Diagnostics carry step ids
 * (`step`, `fromStep`, `toStep`), and only Experts read ids.
 */
export const StepNames = z.record(ElementKeySchema, z.record(z.string(), z.string()));

export type StepNames = z.infer<typeof StepNames>;

/**
 * What an upload does to the findings of its branch: the write gate's delta (ADR-0021,
 * `diagnosticsDelta` of `@c4visual/model`, mapped through the moved paths), every severity, both
 * lists sorted with `compareDiagnostics`. The findings of the staged workspace that are not in
 * `introduced` are the branch's own ("wie bisher in main").
 */
export const UploadDelta = z.object({
  /** Findings of the staged workspace the branch does not have (the objects of `diagnostics`). */
  introduced: z.array(DiagnosticSchema),
  /** Findings of the branch the staged workspace no longer has. */
  resolved: z.array(DiagnosticSchema),
});

export type UploadDelta = z.infer<typeof UploadDelta>;

/** Why an upload leaves a document's text out: not UTF-8, above 1 MiB, or a refused name. */
export const SKIPPED_DOCUMENT_REASONS = DOCUMENT_PROBLEMS;

export const SkippedDocumentReason = z.enum(SKIPPED_DOCUMENT_REASONS);

export type SkippedDocumentReason = z.infer<typeof SkippedDocumentReason>;

/** Answer of the stage route (201): compile result and diff of the staged workspace. */
export const UploadPreview = z.object({
  /** Pass to the commit route before `expiresAt`. */
  id: UploadId,
  ref: UploadRef,
  /**
   * The branch's commit when staged: parent of the new commit and the compare-and-swap
   * expectation (on a proposal ref: the proposal head the commit is added to). `null` when the
   * branch does not exist yet (first upload into an empty `main`).
   */
  baseCommit: CommitId.nullable(),
  expiresAt: IsoDateTime,
  /** The uploaded workspace files, sorted by path. */
  files: z.array(z.object({ path: SafeRelativePath, change: FileChange })),
  /** Uploaded paths outside the workspace layout, sorted; not committed. */
  ignored: z.array(SafeRelativePath),
  /**
   * The Markdown files below `catalog/` and `departments/<id>/` the upload leaves out because they
   * cannot be stored (ADR-0049), sorted by path, each with the reason; the rest is saved. They are in
   * `ignored` as well. Absent when there are none.
   */
  skippedDocuments: z
    .array(z.object({ path: SafeRelativePath, reason: SkippedDocumentReason }))
    .optional(),
  /** All diagnostics of the staged workspace, sorted with `compareDiagnostics`. */
  diagnostics: z.array(DiagnosticSchema),
  /**
   * The errors the write gate counts as introduced (`CompileErrorsDetails.introduced` of a refused
   * commit or proposal): `delta.introduced` of severity `error`, sorted. Empty when the upload
   * brings no new error, also on a branch that already has errors.
   */
  introduced: z.array(DiagnosticSchema),
  /** The findings the upload introduces and resolves, every severity. */
  delta: UploadDelta,
  /** The keys of `diff`. */
  elements: ElementChanges,
  /**
   * The model's semantic diff (`diff` of `@c4visual/model`) from the branch to the staged
   * workspace: keys added and removed with their kind and department, and the changed fields of
   * every changed element with their values.
   */
  diff: ModelDiffSchema,
  /**
   * The fields of the added elements: the proposal review's bounded, provenance-free
   * carrier (`ReviewAddedElements`), from the staged compile. Optional, so an older server's
   * preview still parses; a client then lists the new elements' names only.
   */
  addedElements: ReviewAddedElements.optional(),
  /**
   * Display names of every key in `elements` (added and changed: from the staged compile; removed:
   * from the branch), of every diagnostic target and of every element key in the diagnostics' key
   * params (`diagnosticKeyParams` of `@c4visual/i18n`; `diagnostics` and `delta.resolved`), of
   * every element the reference fields of `addedElements` name, plus the parents of the parts
   * among them.
   * Keys that resolve in neither model (dangling references) are left out.
   */
  names: ElementNames,
  /** The parent of every part in `names`. */
  parents: ElementParents,
  /** Step names of the processes in `names`, from the staged compile. */
  steps: StepNames,
  /**
   * The upload introduces no error (`introduced` is empty: the write gate of ADR-0021, errors the
   * branch already has do not block), and at least one file is added or modified. The same check
   * holds for a commit and a proposal; which of the two the caller may send is its role's and
   * token's business.
   */
  canCommit: z.boolean(),
});

export type UploadPreview = z.infer<typeof UploadPreview>;

/** Body of the commit route. Without a message, the server writes a default one. */
export const CommitUploadRequest = z.strictObject({
  message: CommitMessage.optional(),
});

export type CommitUploadRequest = z.infer<typeof CommitUploadRequest>;

/** Answer of the commit route: the new commit on the branch. */
export const CommitUploadResponse = z.object({
  ref: WritableRef,
  commit: CommitId,
  /** The previous commit of the branch (the preview's `baseCommit`). */
  parent: CommitId.nullable(),
});

export type CommitUploadResponse = z.infer<typeof CommitUploadResponse>;

/**
 * Body of the propose route. Onto `main` or a scenario the upload becomes a new proposal:
 * `title` is required (`bad_request` without), `description` optional. Onto a proposal ref it is
 * one more commit of that proposal, which keeps its title and description: both are refused
 * (`bad_request`). Without a message, the server writes a default one (a new proposal: its
 * title).
 */
export const ProposeUploadRequest = z.strictObject({
  title: ProposalTitle.optional(),
  description: ProposalDescription.optional(),
  message: CommitMessage.optional(),
});

export type ProposeUploadRequest = z.infer<typeof ProposeUploadRequest>;
