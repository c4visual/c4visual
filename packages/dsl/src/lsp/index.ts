/**
 * `@c4visual/dsl/lsp`: the language server of the `.c4v` language (definition, references,
 * outline, completion, hover, rename, quick fixes, semantic tokens) on the workspace session's shared services. The
 * only part of the package that imports `langium/lsp`; the main entry stays free of it.
 * Isomorphic: runs in a browser worker.
 */

export {
  type PathSegment,
  pathSegmentAt,
  pathSegments,
  segmentDeclaration,
} from "../path-segments.js";
export {
  type C4visualCodeAction,
  C4visualCodeActionProvider,
  type CodeActionTitle,
  lspWorkspaceEdit,
  QUICK_FIXES,
  type QuickFix,
  type QuickFixEdit,
  quickFixTitle,
} from "./code-actions.js";
export { C4visualCompletionProvider } from "./completion.js";
export {
  addDeclarationAtHandler,
  DECLARATION_AT_REQUEST,
  type DeclarationAt,
  type DeclarationAtParams,
  declarationAt,
  referenceAt,
} from "./declaration-at.js";
export { C4visualDefinitionProvider } from "./definition-provider.js";
export {
  C4visualDocumentSymbolProvider,
  C4visualNodeKindProvider,
  SYMBOL_KIND,
} from "./document-symbols.js";
export {
  C4visualHoverProvider,
  type DeclarationInfo,
  declarationInfo,
  escapeMarkdown,
  HOVER_FACT_NAMES,
  type HoverFact,
  type HoverFactName,
  type HoverFormatter,
  type HoverLabels,
  type HoverValue,
  hoverMarkdown,
} from "./hover.js";
export {
  C4VISUAL_SERVICE_REQUIREMENTS,
  type C4visualLspContext,
  C4visualLspModule,
  type C4visualLspServices,
  type C4visualLspServicesResult,
  C4visualSharedLspModule,
  c4visualLspModule,
  createC4visualLspServices,
  startC4visualLanguageServer,
} from "./lsp-module.js";
export { C4visualReferences } from "./references.js";
export {
  type C4visualRenameEdit,
  C4visualRenameProvider,
  type RenameRefusal,
  RenameRefusedError,
  type UnreadableFile,
} from "./rename-provider.js";
export {
  C4visualSemanticTokenProvider,
  familyOfType,
  type SemanticRole,
  semanticRoles,
} from "./semantic-tokens.js";
export {
  createDiagnosticsPublisher,
  DIAGNOSTIC_SOURCE,
  type DiagnosticMessage,
  type DiagnosticsByFile,
  diagnosticsByFile,
  type LspDiagnostic,
  type PublishWorkspaceDiagnostics,
  toLspDiagnostic,
} from "./workspace-diagnostics.js";
