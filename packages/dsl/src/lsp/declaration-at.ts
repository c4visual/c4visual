// The declaration at the cursor (`c4v/declarationAt`, editor-live-preview): the innermost keyed
// declaration whose text holds a position, so the editor's preview shows the view of what the
// cursor is in. A language server extension of our own; LSP has no such request.

import type { ElementKey, SourceRange } from "@c4visual/model";
import {
  type AstNode,
  AstUtils,
  type Cancellation,
  DocumentState,
  GrammarUtils,
  type LangiumDocument,
} from "langium";
import { createRequestHandler, type LangiumSharedServices } from "langium/lsp";
import * as ast from "../generated/ast.js";
import { declarationKeyword, elementKeyOf } from "../names.js";
import {
  describesPosition,
  INTERFACE_ENDPOINTS,
  REPORT_SYSTEM,
  type ReferencePosition,
  referencePosition,
  SCHEMA_SYSTEM,
  statementPosition,
} from "../reference-positions.js";

/** The request's method. Params: `DeclarationAtParams`; result: `DeclarationAt` or `null`. */
export const DECLARATION_AT_REQUEST = "c4v/declarationAt";

/** LSP `TextDocumentPositionParams` (0-based line and character). */
export interface DeclarationAtParams {
  readonly textDocument: { readonly uri: string };
  readonly position: { readonly line: number; readonly character: number };
}

/** A keyed declaration around a position. */
export interface DeclarationAt {
  /** The model key (`element:erp.pps`, `interface:crm_erp_angebot`, `process:o2c`). */
  readonly key: ElementKey;
  /** The declaration keyword (`system`, `group`, `masterData`, …), see `declarationKeyword`. */
  readonly kind: string;
  /** The declaration's whole text (0-based, end exclusive, as in LSP). */
  readonly range: SourceRange;
  /**
   * The reference position the offset is in (spec §16, `referencePosition`): its keyword and the
   * declaration keywords it accepts (`by` → `field`), for the editor's „Elemente“ to list what
   * fits first. Absent outside a reference position.
   */
  readonly reference?: ReferencePosition;
}

/**
 * The innermost keyed declaration whose text holds `offset` (its end included, so the cursor
 * right after a closing `}` still belongs to the block): a module inside its system, a role
 * inside its department block; a BPMN step or lane, a statement or a comment inside a declaration
 * gives that declaration. `undefined` between top-level declarations, and for declarations whose
 * identifier is missing after a syntax error (they have no key).
 */
export function declarationAt(
  document: LangiumDocument,
  offset: number,
): DeclarationAt | undefined {
  let found: AstNode | undefined;
  let current: AstNode | undefined = document.parseResult.value;
  while (current !== undefined) {
    if (elementKeyOf(current) !== undefined) found = current;
    current = AstUtils.streamContents(current).find((child) => holds(child, offset));
  }
  if (found === undefined) return undefined;
  const key = elementKeyOf(found);
  const kind = declarationKeyword(found);
  const cst = found.$cstNode;
  if (key === undefined || kind === undefined || cst === undefined) return undefined;
  const reference = referenceAt(document, offset);
  return { key, kind, range: cst.range, ...(reference === undefined ? {} : { reference }) };
}

/**
 * The reference position `offset` is in: the innermost node on the way down that holds
 * references (a statement, a field path, an interface's or relationship's header) and holds the
 * offset, unless a declaration inside it holds it. While a statement is being written its node
 * may end before the offset (`by ` and nothing yet): then the nearest statement keyword before it
 * on its line (after a `{`) decides, read in the innermost node around it (`keywordPosition`).
 */
export function referenceAt(
  document: LangiumDocument,
  offset: number,
): ReferencePosition | undefined {
  let found: ReferencePosition | undefined;
  let innermost: AstNode | undefined;
  let current: AstNode | undefined = document.parseResult.value;
  while (current !== undefined) {
    innermost = current;
    const position = referencePosition(current);
    if (position !== undefined && inReferencePart(current, offset)) found = position;
    else if (elementKeyOf(current) !== undefined) found = undefined;
    current = AstUtils.streamContents(current).find((child) => holds(child, offset));
  }
  if (found !== undefined || innermost === undefined) return found;
  const text = document.textDocument.getText();
  const start = Math.max(text.lastIndexOf("\n", offset - 1), text.lastIndexOf("{", offset - 1));
  const line = text.slice(start + 1, offset);
  // A document's line (spec 1.6): by its first words, since error recovery leaves the document of an
  // unfinished `describes` out of the tree. No other word of a document starts a reference position.
  const describes = UNFINISHED_DESCRIBES.exec(line);
  if (describes !== null) {
    return describesPosition(innermost, describes[1] === undefined ? "element" : "interface");
  }
  if (AstUtils.getContainerOfType(innermost, ast.isDocument) !== undefined) return undefined;
  const words = line.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  for (const word of words.reverse()) {
    const position = keywordPosition(word, innermost);
    if (position !== undefined) return position;
  }
  return undefined;
}

/**
 * Whether `offset` is in the part of `node` that holds references: an interface's or a
 * relationship's header (up to its target), every other node whole. When the target did not
 * parse (error recovery leaves `target` out: `app ->`, `crm -> "Name" {`), the header runs to
 * the block's `{`, or to the node's end without one: the block's statements have positions of
 * their own.
 */
function inReferencePart(node: AstNode, offset: number): boolean {
  if (ast.isInterface(node) || ast.isRelationship(node)) {
    const end =
      node.target?.$refNode?.end ??
      (node.$cstNode === undefined
        ? undefined
        : GrammarUtils.findNodeForKeyword(node.$cstNode, "{")?.offset);
    return end === undefined || offset <= end;
  }
  return true;
}

/** `describes ` or `describes interface ` at the start of a statement, and the path being written. */
const UNFINISHED_DESCRIBES = /^\s*describes\s+(interface\s+)?[\w.]*$/;

/** The statements with a reference position, by keyword, where the keyword alone decides. */
const KEYWORD_STATEMENTS: Readonly<Record<string, Parameters<typeof statementPosition>[0]>> = {
  actor: "ActorStatement",
  capabilities: "CapabilitiesStatement",
  carries: "CarriesStatement",
  consumers: "ConsumersStatement",
  department: "DepartmentStatement",
  from: "FromStatement",
  holds: "HoldsStatement",
  leading: "LeadingStatement",
  legalEntity: "LegalEntityStatement",
  loadsFrom: "LoadsFromStatement",
  maintainedBy: "MaintainedByStatement",
  measures: "MeasuresStatement",
  middleware: "MiddlewareStatement",
  origin: "OriginStatement",
  owner: "OwnerStatement",
  reads: "ReadsStatement",
  recipients: "RecipientsStatement",
  site: "SiteStatement",
  sites: "SitesStatement",
  supports: "SupportsStatement",
  uses: "UsesStatement",
  via: "ViaStatement",
  writes: "WritesStatement",
  zone: "ZoneStatement",
};

/** The field paths' keywords (spec 1.1): they accept fields. */
const PATH_STATEMENTS: ReadonlySet<string> = new Set(["by", "maps", "time", "unit", "where"]);

/** The reference position a statement `keyword` starts inside `node`, if it starts one there. */
function keywordPosition(keyword: string, node: AstNode): ReferencePosition | undefined {
  const inNode = (is: (value: AstNode) => value is AstNode) =>
    AstUtils.getContainerOfType(node, is);
  if (PATH_STATEMENTS.has(keyword)) return { keyword, accepts: ["field"] };
  if (keyword === "formula") return { keyword, accepts: ["measure"] };
  if (keyword === "system") {
    if (inNode(ast.isReport) !== undefined) return REPORT_SYSTEM;
    if (inNode(ast.isSchema) !== undefined) return SCHEMA_SYSTEM;
    return statementPosition("SystemStatement");
  }
  if (keyword === "role") {
    return statementPosition("RoleStatement", inNode(ast.isLane) === undefined ? "step" : "lane");
  }
  if (keyword === "references") {
    return inNode(ast.isColumn) === undefined
      ? statementPosition("ReferencesStatement")
      : statementPosition("ColumnReferencesStatement");
  }
  if (keyword === "partOf") {
    return inNode(ast.isTransactionData) === undefined
      ? statementPosition("PartOfStatement")
      : statementPosition("HeaderStatement");
  }
  if (keyword === "interface") return INTERFACE_ENDPOINTS;
  const statement = Object.hasOwn(KEYWORD_STATEMENTS, keyword)
    ? KEYWORD_STATEMENTS[keyword]
    : undefined;
  return statement === undefined ? undefined : statementPosition(statement);
}

function holds(node: AstNode, offset: number): boolean {
  const cst = node.$cstNode;
  return cst !== undefined && cst.offset <= offset && offset <= cst.end;
}

/**
 * Answers `c4v/declarationAt` on the services' connection, once the document is linked (as a
 * hover is). `startC4visualLanguageServer` registers it. A cancelled or failed request reaches the
 * client as a JSON-RPC error, never as a result (see `thrownIfError`).
 */
export function addDeclarationAtHandler(shared: LangiumSharedServices): void {
  const connection = shared.lsp.Connection;
  if (connection === undefined) return;
  const handler = createRequestHandler(
    (_services, document, params: DeclarationAtParams) =>
      declarationAt(document, document.textDocument.offsetAt(params.position)) ?? null,
    shared,
    DocumentState.Linked,
  );
  connection.onRequest(
    DECLARATION_AT_REQUEST,
    async (params: DeclarationAtParams, token: Cancellation.CancellationToken) =>
      thrownIfError(await handler(params, token)),
  );
}

/**
 * Throws an answer that is an error. Langium's `createRequestHandler` returns the `ResponseError`
 * of a cancelled or failed request instead of throwing it, and the connection sends a
 * returned value as an error only when it is a `ResponseError` of the connection's own
 * vscode-jsonrpc copy, anything else as the result. A thrown error always reaches the client as an
 * error: as it is from the same copy (so a cancellation stays `RequestCancelled`), as an internal
 * error with its message from another one.
 */
function thrownIfError<R>(answer: R): Exclude<R, Error> {
  if (answer instanceof Error) throw answer;
  return answer as Exclude<R, Error>;
}
