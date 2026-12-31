/** Pure compile pipeline: FileSet -> company model + diagnostics. */

export type { WorkspaceEdit } from "@c4visual/dsl";
/**
 * The compiler's "did you mean …?" rule for a value of a value set (C4V-VAL-001, C4V-VAL-002):
 * the interview's draft check names the same suggestion.
 */
export { closestAllowedValue } from "@c4visual/dsl";
export {
  type AppliedOperations,
  type ApplyOptions,
  type ApplyResult,
  applyOperations,
  type PlannedDeclarations,
  plannedDeclarations,
  type RefusedOperation,
} from "./apply-operations";
export {
  classifyFile,
  FILE_KINDS,
  type FileClassification,
  type FileKind,
  WORKSPACE_CONFIG_FILE,
} from "./classify";
export { type CompileResult, type CompileStats, compile } from "./compile";
export {
  type Compiler,
  type CompilerChange,
  type CompilerOptions,
  createCompiler,
} from "./compiler";
export { exchangeTexts } from "./exchange-texts";
export { summarizeOperation } from "./operation-summary";
export { planHashOf } from "./plan-hash";
export {
  type ProcessDraft,
  type ProcessDraftIssue,
  type ProcessDraftOpenPoint,
  type ProcessDraftOptions,
  type ProcessDraftRefusal,
  type ProcessDraftResult,
  type ProcessDraftSummary,
  planProcessDiagram,
  planProcessDraft,
  validateProcessDraftResult,
} from "./process-draft";
export {
  identifierOf,
  SCAFFOLD_VALUE_STREAMS_FILE,
  type ScaffoldInput,
  type ScaffoldTexts,
  scaffoldFiles,
} from "./scaffold";
export {
  STARTER_ORGANIZATION_FILE,
  type StarterWorkspaceInput,
  starterWorkspace,
} from "./starter-workspace";
export {
  checkDslVersion,
  type InstructionWarningsEdit,
  SUPPORTED_DSL_VERSIONS,
  setInstructionWarnings,
  UNSUPPORTED_DSL_VERSION,
} from "./workspace-config";
