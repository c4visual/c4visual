import {
  type CommitImportResponse,
  checkFileChanges,
  IMPORT_LIMITS,
  type ImportChangedDetails,
  type ImportOperationLimitDetails,
  type ImportPreview,
  type ImportRowRef,
  type ImportSheetKind,
  type ImportTemplateQuery,
  type ProposalSummary,
} from "@c4visual/api-contract";
import { planHashOf, STARTER_ORGANIZATION_FILE, starterWorkspace } from "@c4visual/engine";
import { getResources } from "@c4visual/i18n";
import {
  ImportError,
  type ImportFile,
  type ImportRows,
  type ImportWorkbook,
  importTemplate,
  planImport as planImportRows,
  rowId,
  type TemplateFile,
  workbookLocale,
} from "@c4visual/import";
import type { CompanyModel, FileSet, LandscapeKey, OrgKey } from "@c4visual/model";
import type { Signature } from "@c4visual/workspace";
import {
  authorizeChange,
  departmentOf,
  type Principal,
  TOKEN_SCOPES,
} from "../auth/permissions.ts";
import { hasRole } from "../auth/roles.ts";
import { ApiProblem } from "../errors.ts";
import {
  authorizePlan,
  EDIT_COMMIT_ATTEMPTS,
  type EditActing,
  type EditDependencies,
  type EditPlan,
  editPlanOf,
  editPreviewOf,
  stagedOf,
  summaryLines,
} from "./edits.ts";
import { requireGate } from "./gate.ts";
import type { ReadImportFunction } from "./import-reader.ts";
import { maintainedByOfPlan } from "./maintained-by.ts";

// The spreadsheet import (ADR-0032): a write channel of edit operations. Each request
// reads the file (`readImportFile` of `@c4visual/import`, in a worker: import-reader.ts), turns its rows into operations
// on the ref's head and plans them (`planImport` of `@c4visual/import`, with `applyOperations`
// in the compile pool, as `planEdits` does; `c4visual import` runs the same loop).
// `previewImport` answers each row's action and the plan; `commitImport` re-plans on the current
// head and commits only the previewed plan (same `planHash`) as one commit with the origin
// `import`; `proposeImport` re-plans on the target's head and creates one proposal. Up to
// `IMPORT_LIMITS.maxOperations` (500) operations as one change: the import routes' own limit,
// never a client's. Experts and admins over REST only; the gate has no override.
//
// An empty install (ADR-0032 update 2026-11-14): on a `main` without a commit the catalog
// import is the first commit. Its rows are planned on a starter workspace (`starterWorkspace`:
// `c4visual.json` and the company, named by `C4V_BRAND_NAME`), which the commit writes with them;
// the preview says so (`new_workspace`), and its `baseCommit` is `null`. There is nothing to
// propose onto, and a scenario or a department's import still needs a commit (`ref_not_found`).
//
// A department's import of local tools (ADR-0032 update 2026-11-14): `previewLocalImport`
// and `proposeLocalImport` read the systems and interfaces sheets as the department's `local`
// elements (`importRows` with `department`), for KeyUsers of the department and up over REST,
// always as a proposal; every planned path must lie in `departments/<id>/`, for every role.

export interface ImportDependencies extends EditDependencies {
  /** Reads the file: `ImportReader.read`, off the event loop. */
  readonly readImport: ReadImportFunction;
  /**
   * The company's name (`C4V_BRAND_NAME`), for the company an import on an empty `main` declares;
   * `null` or absent: the default name in the file's language.
   */
  readonly companyName?: string | null | undefined;
}

/** The ref an import may start: the first commit of an empty install goes to `main`. */
const FIRST_COMMIT_REF = "main";

const EMPTY_MODEL: CompanyModel = { elements: {} };

export interface ImportInput extends EditActing {
  /** `main` or `scenario/<slug>`. */
  readonly ref: string;
  readonly file: ImportFile;
  /** A CSV file's content kind (default: from its headers). */
  readonly content?: ImportSheetKind | undefined;
  /** The rows the Expert unticked. */
  readonly excludedRows?: readonly ImportRowRef[] | undefined;
  /**
   * The system or container that fills the tables sheet's empty System cells (ADR-0032 update
   * 2026-11-29); the catalog import's only.
   */
  readonly system?: LandscapeKey | undefined;
}

/** A department's import of local tools: the file and the department. */
export interface LocalImportInput extends ImportInput {
  /** `org:<id>`: the rows become its `local` elements in `departments/<id>/`. */
  readonly department: OrgKey;
}

export interface ProposeLocalImportInput extends LocalImportInput {
  readonly author: Signature;
  /** The preview's `baseCommit`: on the target's history. */
  readonly base: string;
  readonly title: string;
  readonly note?: string | undefined;
}

export interface CommitImportInput extends ImportInput {
  /**
   * The preview's `baseCommit` (`null`: an empty `main`); the server re-plans on the current head
   * whatever it is.
   */
  readonly expectedHead: string | null;
  /** The preview plan's `planHash`: only a re-plan with this hash is committed. */
  readonly planHash: string;
  readonly message?: string | undefined;
  readonly author: Signature;
}

export interface ProposeImportInput extends ImportInput {
  readonly author: Signature;
  /** The preview's `baseCommit`: on the target's history. */
  readonly base: string;
  readonly title: string;
  readonly note?: string | undefined;
}

/** A file's rows and their plan on one head. */
export interface ImportPlan {
  /** The commit the rows were planned on; `null`: an empty `main`, planned on the starter files. */
  readonly head: string | null;
  /** On an empty `main`: the company the starter workspace declares. */
  readonly starter?: { readonly company: string; readonly file: string };
  readonly workbook: ImportWorkbook;
  readonly rows: ImportRows;
  /** `undefined` for 0 operations and for more than `IMPORT_LIMITS.maxOperations`. */
  readonly plan: EditPlan | undefined;
}

/**
 * Only Experts and admins import, only over REST (ADR-0032 "Who imports"): the routes require the
 * role `expert` and are not grantAware; the service refuses any other principal or transport too.
 *
 * @throws ApiProblem `forbidden` (`reason` `transport` or `role`)
 */
export function requireImporter(principal: Principal, transport: EditActing["transport"]): void {
  if (transport !== "rest") {
    throw new ApiProblem("forbidden", "Spreadsheets are imported over REST only", {
      reason: "transport",
    });
  }
  if (principal.role === null || !hasRole(principal.role, "expert")) {
    throw new ApiProblem("forbidden", "Only Experts and admins import spreadsheets", {
      reason: "role",
    });
  }
}

/**
 * A department's import of local tools: KeyUsers and up, over REST only (the routes are
 * not grantAware); a KeyUser only into one of their own departments (`department`), as
 * `authorizeChange` limits their proposals to `departments/<id>/**`. The planned paths are checked
 * again by {@link requireDepartmentPaths} and `authorizeChange`.
 *
 * @throws ApiProblem `forbidden` (`reason` `transport`, `role` or `department`)
 */
export function requireLocalImporter(
  principal: Principal,
  transport: EditActing["transport"],
  department: OrgKey,
): void {
  if (transport !== "rest") {
    throw new ApiProblem("forbidden", "Spreadsheets are imported over REST only", {
      reason: "transport",
    });
  }
  if (principal.role === null || !hasRole(principal.role, "keyuser")) {
    throw new ApiProblem("forbidden", "Only KeyUsers and up import a department's local tools", {
      reason: "role",
    });
  }
  const id = department.slice("org:".length);
  if (!hasRole(principal.role, "expert") && !principal.departments.includes(id)) {
    throw new ApiProblem("forbidden", `Local tools are imported into your own departments only`, {
      reason: "department",
    });
  }
}

/**
 * Every path a department's import plans lies in the department's folder: the rows are
 * its `local` elements, never the catalog's or another department's, for every role (an Expert's
 * catalog changes are the catalog import's).
 *
 * @throws ApiProblem `forbidden` (`reason` `department`, `paths`: the paths outside it)
 */
export function requireDepartmentPaths(plan: Pick<EditPlan, "paths">, department: OrgKey): void {
  const id = department.slice("org:".length);
  const outside = plan.paths.filter((path) => departmentOf(path) !== id);
  if (outside.length === 0) return;
  throw new ApiProblem(
    "forbidden",
    `A department's import changes only departments/${id}/; it would change ${outside.join(", ")}`,
    { reason: "department", paths: outside },
  );
}

/**
 * Reads the file's rows on the commit `head` and plans their operations (ADR-0032): `planImport`
 * of `@c4visual/import` on the head's model, with `applyOperations` on its files in the compile
 * pool. A row whose operation a planner refuses becomes `planner_failed`, and the rows are read
 * and planned again without it (rows that reference it are then `unknown_reference`), until a
 * plan succeeds. No plan for 0 operations or more than the limit. Writes nothing. With a `department`
 * the rows are that department's local tools; a ref without such a department is
 * `element_not_found`.
 *
 * @throws ApiProblem `invalid_import` (`no_known_headers`, `too_many_rows`), `element_not_found`
 */
export async function planImport(
  deps: ImportDependencies,
  head: string,
  workbook: ImportWorkbook,
  input: Pick<ImportInput, "content" | "excludedRows" | "system"> & {
    readonly department?: OrgKey;
  },
): Promise<ImportPlan> {
  const { files, result: base } = await deps.models.readCompiled(head);
  const { department } = input;
  if (department !== undefined && base.model.elements[department]?.kind !== "department") {
    throw new ApiProblem("element_not_found", `No department ${department} at ${head}`, {
      element: department,
    });
  }
  const excluded = new Set((input.excludedRows ?? []).map((row) => rowId(row.sheet, row.row)));
  const { rows, applied } = await asProblem(() =>
    planImportRows({
      model: base.model,
      workbook,
      content: input.content,
      excluded,
      department,
      system: input.system,
      apply: (operations) => deps.models.applyOperations(files, operations, { base }),
    }),
  );
  const plan = applied === undefined ? undefined : editPlanOf(head, files, base, applied);
  return { head, workbook, rows, plan };
}

/**
 * Plans the file as the first commit of an empty `main`: the rows are matched against and
 * planned on the starter workspace (`starterWorkspace`: `c4visual.json` with the language of the
 * file's headers, and the company named `deps.companyName`, else the default name in that
 * language), so that the sites and departments the systems sheet names have a company and a
 * manifest. The plan's changes hold the starter files with the rows' files laid over them; its
 * findings and its gate compare with the empty tree (C4V-FILE-005 alone), so every error of the
 * result is new. The catalog import only (no `department`: nothing declares one yet).
 *
 * @throws ApiProblem `invalid_import` (`no_known_headers`, `too_many_rows`)
 */
async function planFirstImport(
  deps: ImportDependencies,
  workbook: ImportWorkbook,
  input: Pick<ImportInput, "content" | "excludedRows" | "system">,
): Promise<ImportPlan> {
  const locale = await asProblem(() => workbookLocale(workbook, input.content));
  const ui = getResources(locale, "ui");
  const company = deps.companyName ?? ui.import.template.starter.company;
  const starter = starterWorkspace({
    company,
    locale,
    comment: ui.scaffold.template.organization,
  });
  const none: FileSet = new Map();
  const [empty, seeded] = await Promise.all([
    deps.models.compileFiles(none),
    deps.models.compileFiles(starter),
  ]);
  const excluded = new Set((input.excludedRows ?? []).map((row) => rowId(row.sheet, row.row)));
  const { rows, applied } = await asProblem(() =>
    planImportRows({
      model: seeded.model,
      workbook,
      content: input.content,
      excluded,
      system: input.system,
      apply: (operations) => deps.models.applyOperations(starter, operations, { base: empty }),
    }),
  );
  const info = { company, file: STARTER_ORGANIZATION_FILE };
  if (applied === undefined) return { head: null, starter: info, workbook, rows, plan: undefined };
  // The starter files are part of the change: the rows' versions of them win.
  const files: FileSet = new Map(
    [...starter, ...applied.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const plan = editPlanOf(NO_COMMIT, none, empty, { ...applied, files });
  // The engine hashed only the row edits relative to `starter`. The first commit also writes
  // the manifest and company, so its confirmation hash must cover the complete change set.
  return {
    head: null,
    starter: info,
    workbook,
    rows,
    plan: { ...plan, applied: { ...plan.applied, planHash: planHashOf(plan.changes) } },
  };
}

/** `EditPlan.head` of a plan on the empty tree; the preview answers `null` for it. */
const NO_COMMIT = "";

/** The plan of a file on `head`, or as the first commit of an empty `main` (`null`). */
function planOn(
  deps: ImportDependencies,
  head: string | null,
  workbook: ImportWorkbook,
  input: Pick<ImportInput, "content" | "excludedRows" | "system">,
): Promise<ImportPlan> {
  return head === null
    ? planFirstImport(deps, workbook, input)
    : planImport(deps, head, workbook, input);
}

/** An `ImportError` of `@c4visual/import` as the API problem of the same code and details. */
async function asProblem<T>(read: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ImportError) {
      throw new ApiProblem(error.code, error.message, error.details);
    }
    throw error;
  }
}

/** The `ImportPreview` of a plan. */
export function importPreviewOf(planned: ImportPlan): ImportPreview {
  const { workbook, rows, plan } = planned;
  const preview = plan === undefined ? null : { ...editPreviewOf(plan), baseCommit: planned.head };
  const operations = rows.operations.length;
  // An empty main: the note that the import starts the workspace, before the file's notes.
  const starter =
    planned.starter === undefined
      ? []
      : [{ code: "new_workspace" as const, sheet: "", params: planned.starter }];
  return {
    format: workbook.format,
    ...(workbook.format === "csv"
      ? { csv: { delimiter: workbook.delimiter, encoding: workbook.encoding } }
      : {}),
    baseCommit: planned.head,
    sheets: [...rows.sheets],
    rows: [...rows.rows],
    infos: [...starter, ...rows.infos],
    operations,
    maxOperations: IMPORT_LIMITS.maxOperations,
    plan: preview,
    canSubmit:
      preview?.canSubmit === true && operations > 0 && operations <= IMPORT_LIMITS.maxOperations,
  };
}

async function requireHead(deps: ImportDependencies, ref: string): Promise<string> {
  const head = await deps.models.resolve(ref);
  if (head === null) throw new ApiProblem("ref_not_found", `No branch ${ref}`);
  return head;
}

/**
 * The head the catalog import plans on: the ref's, or `null` for a `main` without a commit (an
 * empty install), which the import starts. Any other missing ref is `ref_not_found`.
 */
async function headOrStart(deps: ImportDependencies, ref: string): Promise<string | null> {
  const head = await deps.models.resolve(ref);
  if (head === null && ref !== FIRST_COMMIT_REF) {
    throw new ApiProblem("ref_not_found", `No branch ${ref}`);
  }
  return head;
}

function readFile(deps: ImportDependencies, file: ImportFile): Promise<ImportWorkbook> {
  return asProblem(() => deps.readImport(file, deps.limits));
}

/**
 * Previews an import on the head of `ref` (stateless, writes nothing): reads the file, plans its
 * rows ({@link planImport}; on a `main` without a commit as its first commit,
 * {@link planFirstImport}) and asks `authorizeChange` whether the caller may propose the planned
 * paths onto the ref (the route's token scope is `read`, so the token scope is not checked here;
 * `commitImport` and `proposeImport` check theirs).
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `invalid_import`, `payload_too_large` (the file)
 */
export async function previewImport(
  deps: ImportDependencies,
  input: ImportInput,
): Promise<ImportPreview> {
  const { transport } = input;
  requireImporter(input.principal, transport);
  const principal = { ...input.principal, scopes: TOKEN_SCOPES };
  const workbook = await readFile(deps, input.file);
  const head = await headOrStart(deps, input.ref);
  const planned = await planOn(deps, head, workbook, input);
  if (planned.plan !== undefined) {
    authorizePlan(
      principal,
      { action: "propose", target: input.ref },
      planned.plan,
      transport,
      maintainedByOfPlan(planned.rows.operations, planned.plan.applied),
    );
  }
  return importPreviewOf(planned);
}

/**
 * The submit's checks of a plan, in order: the operation limit (413 `payload_too_large`,
 * `ImportOperationLimitDetails`), something to do (`invalid_changes` `no-changes`: every row
 * `unchanged` or `skipped`), the change-set limits (`invalid_changes`, 413) and something to
 * write.
 */
function requireSubmittable(
  deps: ImportDependencies,
  planned: ImportPlan,
): asserts planned is ImportPlan & { plan: EditPlan } {
  const operations = planned.rows.operations.length;
  if (operations > IMPORT_LIMITS.maxOperations) {
    const details: ImportOperationLimitDetails = {
      limit: "maxOperations",
      maxOperations: IMPORT_LIMITS.maxOperations,
      operations,
    };
    throw new ApiProblem(
      "payload_too_large",
      `The import plans ${operations} operations; at most ${IMPORT_LIMITS.maxOperations} are one change`,
      details,
    );
  }
  if (planned.plan === undefined || planned.plan.paths.length === 0) {
    throw new ApiProblem("invalid_changes", "The import changes nothing", {
      reason: "no-changes",
    });
  }
  const problem = checkFileChanges(planned.plan.changes, deps.limits);
  if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);
}

/**
 * Commits an import as previewed (ADR-0032, Experts and admins over REST). Per attempt:
 *
 * 1. Re-plan the file on the current head of `ref` ({@link planImport}); a `main` without a
 *    commit is planned as its first commit ({@link planFirstImport}) and written with
 *    `expectedParent: null`, so a commit that lands first loses nothing: the next attempt plans
 *    on it and answers `ref_changed` with the new preview.
 * 2. The operation limit, something to change ({@link requireSubmittable}).
 * 3. The re-plan's `planHash` must equal the previewed one, else 409 `ref_changed` with
 *    `ImportChangedDetails { preview }` (the new preview to confirm).
 * 4. `authorizeChange` (`commit` onto the ref) on the planned paths; the "no new errors" gate
 *    (422 `compile_errors`, no override).
 * 5. One commit by `author` with compare-and-swap on the re-planned head, origin `import`, the
 *    plan's compile cached, the audit port (`recordAudit` through `ModelService.commitFiles`). The
 *    import renames nothing, so no `C4visual-Renamed-Key` trailer.
 *
 * A lost compare-and-swap starts the next attempt; after {@link EDIT_COMMIT_ATTEMPTS} it answers
 * `ref_changed` with the last preview.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `invalid_import`, `payload_too_large`,
 *   `invalid_changes`, `ref_changed`, `compile_errors`
 */
export async function commitImport(
  deps: ImportDependencies,
  input: CommitImportInput,
): Promise<CommitImportResponse> {
  const { ref, principal, transport } = input;
  requireImporter(principal, transport);
  const workbook = await readFile(deps, input.file);
  let last: ImportPlan | undefined;
  for (let attempt = 0; attempt < EDIT_COMMIT_ATTEMPTS; attempt++) {
    const head = await headOrStart(deps, ref);
    const planned = await planOn(deps, head, workbook, input);
    last = planned;
    requireSubmittable(deps, planned);
    const { plan } = planned;
    if (plan.applied.planHash !== input.planHash) throw importChanged(ref, planned);
    authorizePlan(principal, { action: "commit", target: ref }, plan, transport, []);
    requireGate(plan.gate);
    const operations = planned.rows.operations.length;
    const result = await deps.models.commitFiles(
      {
        ref,
        expectedParent: head,
        changes: plan.changes,
        author: input.author,
        message: input.message ?? importMessage(ref, input.file.name, plan),
        compiled: plan.applied.result,
      },
      {
        origin: "import",
        actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
      },
    );
    if (result.status === "committed") {
      return { ref, commit: result.commit, parent: head, operations };
    }
  }
  throw importChanged(ref, last as ImportPlan);
}

/**
 * Creates a change proposal from an import (ADR-0032, ADR-0023; Experts and admins over REST): the
 * file is re-planned on the target's current head (`base` on its history: `ref_not_found`,
 * `invalid_changes` `base-not-on-target`) without a `planHash` check (an Expert reviews the
 * result), checked as a commit is ({@link requireSubmittable}, `authorizeChange` with `propose`
 * onto the target and the ADR-0026 exception of the plan's `setMaintainedBy` files, the gate), and
 * created through `ProposalService.create` with the origin `import`, the plan's compile and the
 * stored operations and summaries.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `invalid_import`, `payload_too_large`,
 *   `invalid_changes`, `compile_errors`, and the refusals of `ProposalService.create`
 */
export async function proposeImport(
  deps: ImportDependencies,
  input: ProposeImportInput,
): Promise<ProposalSummary> {
  const { principal, transport, ref: target } = input;
  requireImporter(principal, transport);
  const workbook = await readFile(deps, input.file);
  const head = await deps.proposals.targetHeadFor(target, input.base);
  const planned = await planImport(deps, head, workbook, input);
  requireSubmittable(deps, planned);
  const { plan } = planned;
  const operations = planned.rows.operations;
  const maintainedBy = maintainedByOfPlan(operations, plan.applied);
  authorizePlan(principal, { action: "propose", target }, plan, transport, maintainedBy);
  requireGate(plan.gate);
  return deps.proposals.create({
    principal,
    transport,
    author: input.author,
    target,
    baseCommit: head,
    title: input.title,
    description: input.note,
    origin: "import",
    changes: plan.changes,
    message: [input.title.trim(), "", ...summaryLines(plan)].join("\n"),
    staged: stagedOf(plan),
    operations: { operations, summaries: plan.applied.summaries, extraPaths: [] },
    maintainedBy,
  });
}

function importChanged(ref: string, planned: ImportPlan): ApiProblem {
  const details: ImportChangedDetails = { preview: importPreviewOf(planned) };
  return new ApiProblem(
    "ref_changed",
    `${ref} moved and the import now plans differently; confirm the new preview`,
    details,
  );
}

/** `Import to main: inventar.xlsx (3 operations)`, then one line per operation summary. */
function importMessage(ref: string, fileName: string, plan: EditPlan): string {
  const count = plan.applied.summaries.length;
  const name = fileName.replaceAll(/\s+/gu, " ").trim().slice(0, 120);
  return [
    `Import to ${ref}: ${name} (${count} operation${count === 1 ? "" : "s"})`,
    "",
    ...summaryLines(plan),
  ].join("\n");
}

/**
 * Previews a department's import of local tools on the head of `ref` (stateless, writes
 * nothing): as {@link previewImport}, for a KeyUser of the department and up
 * ({@link requireLocalImporter}), the planned paths within the department's folder
 * ({@link requireDepartmentPaths}) and `authorizeChange` with `propose` onto the ref.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `element_not_found`, `invalid_import`,
 *   `payload_too_large` (the file)
 */
export async function previewLocalImport(
  deps: ImportDependencies,
  input: LocalImportInput,
): Promise<ImportPreview> {
  const { transport, department } = input;
  requireLocalImporter(input.principal, transport, department);
  const principal = { ...input.principal, scopes: TOKEN_SCOPES };
  const workbook = await readFile(deps, input.file);
  const head = await requireHead(deps, input.ref);
  const planned = await planImport(deps, head, workbook, input);
  if (planned.plan !== undefined) {
    requireDepartmentPaths(planned.plan, department);
    authorizePlan(principal, { action: "propose", target: input.ref }, planned.plan, transport, []);
  }
  return importPreviewOf(planned);
}

/**
 * Creates a change proposal from a department's import of local tools (ADR-0023): as
 * {@link proposeImport} (re-planned on the target's current head, no `planHash` check, the
 * operation limit, the gate, origin `import`), for a KeyUser of the department and up, with every
 * planned path in the department's folder. There is no commit: a department's import is always a
 * proposal an Expert reviews.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `element_not_found`, `invalid_import`,
 *   `payload_too_large`, `invalid_changes`, `compile_errors`, and the refusals of
 *   `ProposalService.create`
 */
export async function proposeLocalImport(
  deps: ImportDependencies,
  input: ProposeLocalImportInput,
): Promise<ProposalSummary> {
  const { principal, transport, ref: target, department } = input;
  requireLocalImporter(principal, transport, department);
  const workbook = await readFile(deps, input.file);
  const head = await deps.proposals.targetHeadFor(target, input.base);
  const planned = await planImport(deps, head, workbook, input);
  requireSubmittable(deps, planned);
  const { plan } = planned;
  requireDepartmentPaths(plan, department);
  authorizePlan(principal, { action: "propose", target }, plan, transport, []);
  requireGate(plan.gate);
  return deps.proposals.create({
    principal,
    transport,
    author: input.author,
    target,
    baseCommit: head,
    title: input.title,
    description: input.note,
    origin: "import",
    changes: plan.changes,
    message: [input.title.trim(), "", ...summaryLines(plan)].join("\n"),
    staged: stagedOf(plan),
    operations: {
      operations: planned.rows.operations,
      summaries: plan.applied.summaries,
      extraPaths: [],
    },
    maintainedBy: [],
  });
}

/**
 * The import template of a ref (ADR-0032): its compiled catalog as an `.xlsx` or the
 * `.csv` of one content kind (`importTemplate`), headers in the caller's locale. Every reading role
 * over REST, with read token scope and no grant-only access, any ref or commit. A `main` without a
 * commit (an empty install) gives the template of an empty catalog: the headers and the guide,
 * and the starter capability map as for any ref. Writes nothing.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`
 */
export async function importTemplateOf(
  deps: Pick<ImportDependencies, "models">,
  input: EditActing & { readonly ref: string; readonly query: ImportTemplateQuery },
): Promise<TemplateFile> {
  // Read-only catalog output is not an import: every reading role may download it.
  if (input.transport !== "rest")
    throw new ApiProblem("forbidden", "Catalog exports use REST", { reason: "transport" });
  if (input.principal.role === null || !hasRole(input.principal.role, "viewer"))
    throw new ApiProblem("forbidden", "A reading role is required", { reason: "role" });
  const allowed = authorizeChange(input.principal, {
    action: "read",
    target: input.ref,
    transport: input.transport,
    paths: [],
  });
  if (!allowed.allowed)
    throw new ApiProblem("forbidden", "Catalog export is not permitted", {
      reason: allowed.reason,
    });
  const compiled = await deps.models.getCompiled(input.ref);
  if (compiled === null && input.ref !== FIRST_COMMIT_REF) {
    throw new ApiProblem("ref_not_found", `No ref or commit ${input.ref}`);
  }
  return importTemplate(compiled?.result.model ?? EMPTY_MODEL, input.ref, input.query);
}
