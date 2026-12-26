import {
  type BpmnFiles,
  bpmnFilePaths,
  checkBpmnLinks,
  type ProcessCoverage,
  parseBpmnFiles,
} from "@c4visual/bpmn";
import {
  buildPartialModels,
  isSyntaxError,
  type LinkedWorkspace,
  linkWorkspace,
  propertyValueDiagnostics,
} from "@c4visual/dsl";
import {
  allElements,
  type CompanyModel,
  compareDiagnostics,
  type Diagnostic,
  type DocumentList,
  documentList,
  type FileSet,
  merge,
  type PartialModel,
  RULES,
  runRules,
  SEVERITIES,
  type Severity,
  type SourcePosition,
  type StepSequences,
  withDocumentContents,
  withMeasureTimes,
} from "@c4visual/model";
import { classifyFile, FILE_KINDS, type FileKind, WORKSPACE_CONFIG_FILE } from "./classify";
import { isOutsideLayout, layoutFindings } from "./layout-findings";
import { withBpmnStepNames } from "./step-names";
import { stepSequencesOf } from "./step-sequences";
import { checkDslVersion, workspaceSettings } from "./workspace-config";

/**
 * What one compile produces: plain, JSON-serializable data, deep-equal for the same `FileSet`.
 * `stepSequences` makes it a `RuleContext` and a `ViewContext` as it is.
 */
export interface CompileResult {
  /**
   * The merged company model, with BPMN step names filled in (`ProcessStep.name`). Empty when the
   * DSL version is not supported.
   */
  readonly model: CompanyModel;
  /** Every finding of every stage, sorted with `compareDiagnostics`. */
  readonly diagnostics: readonly Diagnostic[];
  /**
   * The BPMN step order per process whose BPMN file parsed, by process key: the input of the
   * process rules and the journey view. Other processes run in written order.
   */
  readonly stepSequences: StepSequences;
  /** Mapped vs. all BPMN tasks per process whose BPMN file parsed, sorted by process key. */
  readonly bpmnCoverage: readonly ProcessCoverage[];
  readonly stats: CompileStats;
}

/** Counts for logs and summaries. Deterministic: no timings. */
export interface CompileStats {
  /** Files of the workspace per `FileKind`; the `document` files are those of the list. */
  readonly files: Readonly<Record<FileKind, number>>;
  /** Elements in the merged model. */
  readonly elements: number;
  /** Findings per severity. */
  readonly diagnostics: Readonly<Record<Severity, number>>;
}

/**
 * Compiles a workspace ([architecture overview §4](../../../docs/architecture/overview.md#4-compile-pipeline-packagesengine)):
 *
 * 1. Classify every path (spec §3) and check `dslVersion` in `c4visual.json`. If it is missing or
 *    not supported, the result is that one error (C4V-FILE-005) and an empty model.
 * 2. Parse and link all catalog and department `.c4v` files in one shared Langium workspace
 *    (`dsl`): the syntax errors (`isSyntaxError`), C4V-SYN-002, REF, ID-002/003, FILE-001/002, VAL-001. A file
 *    built to stop the parser (blocks nested hundreds deep, megabytes of unclosed comments) is
 *    a finding, never a thrown error (`packages/dsl/src/lexer.ts`).
 * 3. Build one partial model per file (`dsl`) and merge them (`model`): ID-001, FILE-003/004,
 *    VAL-004. Check the property values against the merged property scales (`dsl`): VAL-003, and
 *    the well-known properties without a scale against their built-in types: VAL-005/006. The
 *    model takes its `currency` and `fiscalYearStart` from `c4visual.json` (spec §3), and each
 *    measure without `time` its fact's only date field (`withMeasureTimes`, spec 1.1), and each
 *    document the content id of its text (`withDocumentContents`, spec 1.6).
 * 4. Parse the BPMN files the processes reference: steps without a DSL name get the name of
 *    their flow node. Check the links (`bpmn`): PR-001/002/004/007 and DOC-004, coverage and the step order
 *    per process.
 * 5. Run the domain rules (`model`) with that step order and the list of the Markdown files.
 * 6. Report the files the layout leaves out: FILE-006 for a `.c4v` or `.bpmn` file outside it,
 *    PR-008 for a department `.bpmn` file no process names.
 *
 * `documents` lists the Markdown files of the workspace (spec 1.6, ADR-0049) with their content ids;
 * their texts are no input, and a `.md` file in `files` is not read. One that cannot be read is
 * marked in the list and never stops the compile. **Without a list the caller does not know them:** no
 * finding then says that a text is missing or that nobody names it (C4V-DOC-001, -002, -005). Whoever
 * shows findings or gates a save passes the list, an empty one for a workspace without texts.
 *
 * Pure: no IO, no clock, no randomness; the result depends only on the content of `files` and
 * `documents`, not on their order. The date-relative findings of the well-known properties (VAL-008/009) are
 * therefore not part of it: `portfolioDateFindings(model, today)` of `@c4visual/model` computes
 * them for a date the caller passes in. Async because Langium's document builder and the BPMN parser are.
 */
export async function compile(files: FileSet, documents?: DocumentList): Promise<CompileResult> {
  const input = classifyFiles(files, documents);
  const versionError = checkDslVersion(files.get(WORKSPACE_CONFIG_FILE));
  if (versionError !== undefined) return unsupportedVersion(versionError, input.fileCounts);
  const linked = await linkWorkspace(input.sources);
  return compileLinked({
    linked,
    partials: buildPartialModels(linked),
    readBpmn: (paths) => parseBpmnFiles(input.bpmnSources, paths),
    classified: input,
  });
}

/** The inputs of the pipeline in a `FileSet`, by `FileKind`. */
export interface ClassifiedFiles {
  /** The catalog and department `.c4v` files, the input of `linkWorkspace`. */
  readonly sources: readonly (readonly [path: string, content: string])[];
  /** The `.bpmn` files below `departments/<id>/`, by path. */
  readonly bpmnSources: ReadonlyMap<string, string>;
  /** The `.c4v` and `.bpmn` files outside the layout (C4V-FILE-006), in `FileSet` order. */
  readonly outsideLayout: readonly string[];
  /**
   * The content of `c4visual.json`, if the `FileSet` has it: the model's `currency` and
   * `fiscalYearStart` (spec §3).
   */
  readonly config?: string;
  /** The Markdown files, sorted, with the unreadable ones marked (`documentList`); absent: unknown. */
  readonly documents?: DocumentList;
  readonly fileCounts: Readonly<Record<FileKind, number>>;
}

/** Sorts the files of a `FileSet` by `FileKind` (internal: shared with the incremental compiler). */
export function classifyFiles(files: FileSet, documents?: DocumentList): ClassifiedFiles {
  const sources: [string, string][] = [];
  const bpmnSources = new Map<string, string>();
  const outsideLayout: string[] = [];
  let config: string | undefined;
  const fileCounts = Object.fromEntries(FILE_KINDS.map((kind) => [kind, 0])) as Record<
    FileKind,
    number
  >;
  for (const [path, content] of files) {
    const { kind } = classifyFile(path);
    // Counted from the list of documents below: a text among the files is no input.
    if (kind === "document") continue;
    fileCounts[kind]++;
    if (kind === "catalog" || kind === "department") sources.push([path, content]);
    else if (kind === "bpmn") bpmnSources.set(path, content);
    else if (kind === "config") config = content;
    else if (isOutsideLayout(path, kind)) outsideLayout.push(path);
  }
  const listed = documents && documentList(documents);
  fileCounts.document = listed?.length ?? 0;
  return {
    sources,
    bpmnSources,
    outsideLayout,
    ...(listed === undefined ? {} : { documents: listed }),
    fileCounts,
    ...(config === undefined ? {} : { config }),
  };
}

/** The result for an unsupported `dslVersion`: that one error and an empty model. */
export function unsupportedVersion(
  versionError: Diagnostic,
  fileCounts: Readonly<Record<FileKind, number>>,
): CompileResult {
  return result({ elements: {} }, [versionError], {}, [], fileCounts);
}

/** What the pipeline needs once the `.c4v` files are linked. */
export interface LinkedInput {
  readonly linked: LinkedWorkspace;
  /** The partial model of every file of `linked`, in the same (path) order. */
  readonly partials: readonly PartialModel[];
  /** Reads the given BPMN paths, as `parseBpmnFiles` over the classified BPMN files does. */
  readonly readBpmn: (paths: readonly string[]) => Promise<BpmnFiles>;
  /** The classified files of the same `FileSet`: the layout findings and the file counts. */
  readonly classified: ClassifiedFiles;
}

/**
 * Steps 3 to 6 of `compile` on a linked workspace and its partial models: merge, BPMN step names,
 * links, step order, rules and layout findings, always on the whole model (internal: shared with the incremental
 * compiler).
 */
export async function compileLinked(input: LinkedInput): Promise<CompileResult> {
  const { linked, classified } = input;
  const merged = merge(input.partials);
  const bpmnFiles = await input.readBpmn(bpmnFilePaths(merged.model));
  const settings = workspaceSettings(classified.config);
  const model: CompanyModel = {
    ...withDocumentContents(
      withMeasureTimes(withBpmnStepNames(merged.model, bpmnFiles)),
      classified.documents ?? [],
    ),
    ...settings,
  };
  const links = checkBpmnLinks(model, bpmnFiles);
  const stepSequences = stepSequencesOf(model, bpmnFiles);
  const diagnostics = [
    ...linked.diagnostics,
    ...merged.diagnostics,
    ...propertyValueDiagnostics(linked.files, merged.model),
    ...links.diagnostics,
    ...withoutLostTexts(
      runRules(model, RULES, {
        stepSequences,
        ...(classified.documents === undefined ? {} : { documents: classified.documents }),
      }),
      model,
      linked.diagnostics,
    ),
    ...layoutFindings(classified.outsideLayout, classified.bpmnSources.keys(), model),
  ];
  return result(model, diagnostics, stepSequences, links.coverage, classified.fileCounts);
}

function isBefore(a: SourcePosition, b: SourcePosition): boolean {
  return a.line < b.line || (a.line === b.line && a.character < b.character);
}

/**
 * `findings` without the C4V-DOC-001 that a document names neither `file` nor `url` when a syntax error lies
 * in it: that is what the parser lost (`file x.md` without quotes), and the syntax error is the finding.
 */
function withoutLostTexts(
  findings: readonly Diagnostic[],
  model: CompanyModel,
  linked: readonly Diagnostic[],
): readonly Diagnostic[] {
  const syntaxErrors = linked.filter(({ code }) => isSyntaxError(code));
  if (syntaxErrors.length === 0) return findings;
  return findings.filter(({ code, params, target }) => {
    if (code !== "C4V-DOC-001" || params.textProblem !== "neither" || target === undefined)
      return true;
    const provenance = model.elements[target]?.provenance;
    return !syntaxErrors.some(
      ({ source }) =>
        source !== undefined &&
        source.file === provenance?.file &&
        !isBefore(source.range.start, provenance.range.start) &&
        !isBefore(provenance.range.end, source.range.start),
    );
  });
}

function result(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  stepSequences: StepSequences,
  bpmnCoverage: readonly ProcessCoverage[],
  files: Readonly<Record<FileKind, number>>,
): CompileResult {
  const sorted = [...diagnostics].sort(compareDiagnostics);
  const bySeverity = Object.fromEntries(
    SEVERITIES.map((severity) => [severity, sorted.filter((d) => d.severity === severity).length]),
  ) as Record<Severity, number>;
  return {
    model,
    diagnostics: sorted,
    stepSequences,
    bpmnCoverage,
    stats: { files, elements: allElements(model).length, diagnostics: bySeverity },
  };
}
