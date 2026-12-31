/** The .c4v language: grammar, scoping, language server, model builder, text-edit API. */

export {
  type C4visualAddedServices,
  C4visualModule,
  type C4visualServices,
  createC4visualServices,
} from "./c4visual-module.js";
export {
  type Diagnostic,
  type DiagnosticSeverity,
  isSyntaxError,
  NESTED_TOO_DEEP,
  PARENTHESES_TOO_DEEP,
  RESERVED_WORD_AS_ID,
  type SourcePosition,
  type SourceRange,
  SYNTAX_ERROR,
  UNKNOWN_CHARACTER,
  UNREADABLE_FILE,
} from "./diagnostic.js";
export * from "./edit/index.js";
export * as ast from "./generated/ast.js";
export { C4visualLanguageMetaData } from "./generated/module.js";
export {
  C4visualDocumentBuilder,
  C4visualDocumentFactory,
  C4visualIndexManager,
  C4visualSharedModule,
} from "./incremental-build.js";
export { type LinkedWorkspace, linkWorkspace } from "./link.js";
export { linkingDiagnostics } from "./linking-checks.js";
export { documentsWithLostStatements } from "./lost-statements.js";
export { buildPartialModel, buildPartialModels } from "./model-builder.js";
export {
  declarationKeyword,
  declarationPath,
  elementKeyOf,
  type KeyedDeclaration,
  namespaceOf,
  referenceKey,
  scopingDepartment,
} from "./names.js";
export { type ParsedFile, parseSource } from "./parse.js";
export { propertyValueDiagnostics } from "./property-values.js";
export {
  type ReferencePosition,
  referencePosition,
  statementPosition,
} from "./reference-positions.js";
export { type C4visualDescription, C4visualScopeComputation } from "./scope-computation.js";
export { C4visualScopeProvider } from "./scope-provider.js";
export { type SourceFileArea, sourceFileArea } from "./source-files.js";
export {
  C4visualParserErrorMessageProvider,
  type SyntaxServices,
  syntaxDiagnostics,
} from "./syntax-errors.js";
export {
  exchangeTexts,
  OTHER_STRINGS,
  type StringPlace,
  type TextPlace,
} from "./text-places.js";
export { closestAllowedValue } from "./value-checks.js";
export { C4visualValueConverter, convertString, convertTextBlock } from "./value-converter.js";
export {
  createWorkspaceSession,
  type UnlinkedWorkspace,
  WORKSPACE_URI_SCHEME,
  type WorkspaceChange,
  type WorkspaceLinkListener,
  type WorkspaceLinkResult,
  type WorkspaceSession,
  type WorkspaceSessionOptions,
  workspaceDocumentUri,
  workspaceFilePath,
} from "./workspace-session.js";
