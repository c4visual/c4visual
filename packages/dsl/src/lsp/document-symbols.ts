import type { AstNode, AstNodeDescription, CstNode, LangiumDocument } from "langium";
import { DefaultDocumentSymbolProvider, DefaultNodeKindProvider } from "langium/lsp";

/** A `DocumentSymbol` of the language server protocol. */
type DocumentSymbol = Awaited<ReturnType<DefaultDocumentSymbolProvider["getSymbols"]>>[number];

/** A `SymbolKind` of the language server protocol. */
type SymbolKind = ReturnType<DefaultNodeKindProvider["getSymbolKind"]>;

/** `SymbolKind` values of the language server protocol (stable protocol constants). */
export const SYMBOL_KIND = {
  File: 1,
  Module: 2,
  Namespace: 3,
  Package: 4,
  Class: 5,
  Method: 6,
  Field: 8,
  Enum: 10,
  Interface: 11,
  Function: 12,
  Number: 16,
  Object: 19,
  EnumMember: 22,
  Struct: 23,
  Event: 24,
} as const;

/** The outline kind of each declaration type, by AST `$type`; everything else is a `Field`. */
const KIND_OF_TYPE: Readonly<Record<string, number>> = {
  Company: SYMBOL_KIND.Namespace,
  LegalEntity: SYMBOL_KIND.Namespace,
  Site: SYMBOL_KIND.Package,
  Department: SYMBOL_KIND.Namespace,
  Role: SYMBOL_KIND.Object,
  Actor: SYMBOL_KIND.Object,
  System: SYMBOL_KIND.Class,
  Module: SYMBOL_KIND.Module,
  Container: SYMBOL_KIND.Package,
  Component: SYMBOL_KIND.Class,
  Zone: SYMBOL_KIND.Namespace,
  Asset: SYMBOL_KIND.Object,
  MasterData: SYMBOL_KIND.Struct,
  AttributeGroup: SYMBOL_KIND.Field,
  DataField: SYMBOL_KIND.Field,
  TransactionData: SYMBOL_KIND.Struct,
  Interface: SYMBOL_KIND.Interface,
  Capability: SYMBOL_KIND.Enum,
  Process: SYMBOL_KIND.Function,
  Lane: SYMBOL_KIND.Field,
  Step: SYMBOL_KIND.Method,
  // Spec 1.1: a KPI is a number, a report a document.
  Measure: SYMBOL_KIND.Number,
  Report: SYMBOL_KIND.File,
  // Spec 1.2: a physical schema is a namespace of tables, a table a record, a column its
  // field.
  Schema: SYMBOL_KIND.Namespace,
  Table: SYMBOL_KIND.Struct,
  Column: SYMBOL_KIND.Field,
  // Spec 1.3: a value stream is an ordered set of stages.
  ValueStream: SYMBOL_KIND.Enum,
  Stage: SYMBOL_KIND.EnumMember,
  // Spec 1.6: a document's text is a file.
  Document: SYMBOL_KIND.File,
};

/** Symbol kinds per declaration type for the outline and workspace symbols. */
export class C4visualNodeKindProvider extends DefaultNodeKindProvider {
  override getSymbolKind(node: AstNode | AstNodeDescription): SymbolKind {
    const type = "$type" in node ? node.$type : node.type;
    return (KIND_OF_TYPE[type] ?? SYMBOL_KIND.Field) as SymbolKind;
  }
}

/**
 * The outline of a file: every declaration with an identifier, nested as written (a system's
 * modules, containers and components; a department's roles, `local` declarations, processes
 * with their lanes and steps, measures and reports; a data object's groups and fields; a
 * schema's tables and their columns). The name is the identifier (a step or lane: its BPMN id),
 * the detail the display name (of a schema, table or column its physical name).
 */
export class C4visualDocumentSymbolProvider extends DefaultDocumentSymbolProvider {
  protected override createSymbol(
    document: LangiumDocument,
    astNode: AstNode,
    cstNode: CstNode,
    nameNode: CstNode,
    computedName?: string,
  ): DocumentSymbol {
    const symbol = super.createSymbol(document, astNode, cstNode, nameNode, computedName);
    const displayName = "displayName" in astNode ? astNode.displayName : undefined;
    return typeof displayName === "string" ? { ...symbol, detail: displayName } : symbol;
  }
}
