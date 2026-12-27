// The edit API (ADR-0007, ADR-0022): text edits, the primitives that compute them from the syntax
// tree, the literal writer, reference texts, id suggestions, the id rename and `planOperation`
// with the operation planners (`src/edit/ops/`), which build on these only.

export {
  childrenOf,
  type DeclarationMatch,
  findDeclaration,
  findDeclarations,
  statementsOf,
} from "./declarations.js";
export { editFailure, isEditFailure, type PlanResult } from "./failure.js";
export { planKeepingDocuments } from "./keep-documents.js";
export { stringLiteral, textLiteral } from "./literals.js";
export { DEFAULT_CATALOG_FILES } from "./ops/catalog-file.js";
export type { PlanHints } from "./ops/index.js";
export { planOperation } from "./plan-operation.js";
export {
  addListItem,
  bracesOf,
  expandDeclaration,
  type InsertAnchor,
  type InsertOptions,
  insertAfterValue,
  insertStatement,
  type RemoveOptions,
  removeListItems,
  removeNode,
  removeNodes,
  removeValue,
  replaceListItems,
  replaceValue,
  statementAnchor,
  valueTexts,
} from "./primitives.js";
export {
  type Promotion,
  type PromotionPlace,
  promotedKeys,
  type ReferenceSite,
  type ReferenceType,
  type ResolveOptions,
  referenceText,
  resolveReferenceText,
} from "./reference-text.js";
export {
  isRenameFailure,
  RENAME_FAILURE_REASONS,
  type RenameFailure,
  type RenameFailureReason,
  type RenameTarget,
  renameDeclaration,
  renameTargetAt,
  reservedWords,
} from "./rename.js";
export {
  blockSnippet,
  isMultiline,
  prefixed,
  renderSnippet,
  type Snippet,
  type SnippetLine,
  snippetLines,
} from "./snippet.js";
export {
  DEFAULT_INDENT_UNIT,
  type RestOfLine,
  SourceText,
  type Span,
  sourceTextOf,
  spanOf,
} from "./source-text.js";
export { SUGGESTED_ID_MAX_LENGTH, suggestId, type TakenIds } from "./suggest-id.js";
export {
  applyTextEdits,
  applyWorkspaceEdit,
  createWorkspaceEdit,
  type FileCreate,
  type FileEdits,
  type TextEdit,
  type WorkspaceEdit,
  type WorkspaceEditParts,
} from "./text-edit.js";
