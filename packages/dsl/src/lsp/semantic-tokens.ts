import {
  type AstNode,
  AstUtils,
  type Cancellation,
  type CstNode,
  CstUtils,
  GrammarAST,
  GrammarUtils,
  interruptAndCheck,
  isLeafCstNode,
  type LangiumDocument,
} from "langium";
import { AbstractSemanticTokenProvider, type SemanticTokenAcceptor } from "langium/lsp";
import * as ast from "../generated/ast.js";
import { type PathSegment, pathSegments, segmentDeclaration } from "../path-segments.js";
import type { C4visualScopeProvider } from "../scope-provider.js";
import {
  type ReferenceFamily,
  SEMANTIC_TOKEN_MODIFIERS,
  SEMANTIC_TOKEN_TYPES,
  type SemanticTokenType,
} from "../semantic-tokens.js";
import type { C4visualLspServices } from "./lsp-module.js";

/** One token of a file: its text range (offsets) and role. Multi-line for comments and text blocks. */
export interface SemanticRole {
  readonly offset: number;
  readonly end: number;
  readonly type: SemanticTokenType;
  readonly family?: ReferenceFamily;
}

/** The family of each declaration type that a reference can name (spec §4's namespaces). */
const FAMILY_OF_TYPE: Readonly<Record<string, ReferenceFamily>> = {
  Company: "architecture",
  LegalEntity: "architecture",
  Site: "architecture",
  Department: "architecture",
  Role: "architecture",
  Actor: "architecture",
  System: "architecture",
  Module: "architecture",
  Container: "architecture",
  Component: "architecture",
  Interface: "architecture",
  Capability: "architecture",
  Zone: "architecture",
  Asset: "architecture",
  Process: "architecture",
  // Spec 1.3: a value stream and its stages, beside the processes placed on them.
  ValueStream: "architecture",
  Stage: "architecture",
  // Spec 1.6: a document, beside the process or the system it describes.
  Document: "architecture",
  Lane: "architecture",
  Step: "architecture",
  MasterData: "data",
  AttributeGroup: "data",
  TransactionData: "data",
  DataField: "data",
  // A line's `partOf` header as a field path's start segment (spec 1.1).
  HeaderStatement: "data",
  Measure: "data",
  Report: "data",
  Schema: "physical",
  Table: "physical",
  Column: "physical",
};

/** The family of a declaration (or a description's) AST type; `undefined` for any other type. */
export function familyOfType(type: string): ReferenceFamily | undefined {
  return FAMILY_OF_TYPE[type];
}

/** The terminals and the role their text has wherever it stands. */
const TERMINAL_ROLES: Readonly<Record<string, SemanticTokenType>> = {
  STRING: "string",
  TEXT_BLOCK: "string",
  INT: "number",
  DECIMAL: "number",
};

/** The hidden terminals that are comments (whitespace has no token). */
const COMMENTS = new Set(["SL_COMMENT", "ML_COMMENT"]);

/** Whether a parser rule declares something: it assigns `name`, or it is a `propertyScale`. */
const declarationRules = new WeakMap<GrammarAST.ParserRule, boolean>();
function isDeclarationRule(rule: GrammarAST.ParserRule): boolean {
  let known = declarationRules.get(rule);
  if (known === undefined) {
    known =
      rule.name === "PropertyScale" ||
      AstUtils.streamAllContents(rule).some(
        (node) => GrammarAST.isAssignment(node) && node.feature === "name",
      );
    declarationRules.set(rule, known);
  }
  return known;
}

/**
 * The role of an identifier (an `ID`, or a soft keyword through the `Id` rule) that is neither a
 * declaration's name nor a reference: by the property it is assigned to. A value of a value set,
 * a `where` value (`true`) → fixed value; a `properties` key → attribute keyword; a
 * `propertyScale`'s property → declared id. `undefined` elsewhere.
 */
function identifierRole(leaf: CstNode): SemanticTokenType | undefined {
  switch (GrammarUtils.findAssignment(leaf)?.feature) {
    case "value":
    case "values":
      return "fixedValue";
    case "key":
      return "attributeKeyword";
    case "property":
      return "declaredId";
    default:
      return undefined;
  }
}

/** The role of a keyword leaf that is neither a declaration's name nor a reference. */
function keywordRole(leaf: CstNode, keyword: GrammarAST.Keyword): SemanticTokenType | undefined {
  if (!/^[A-Za-z]/.test(keyword.value)) return "operator";
  const rule = AstUtils.getContainerOfType(keyword, GrammarAST.isParserRule);
  if (rule === undefined) return undefined;
  // `manual`, `count`, `site`, `legalEntity` as values (`protocol manual`, `type site`).
  if (rule.name === "Value") return "fixedValue";
  // A soft keyword where an identifier stands (`type` as a value, a `properties` key).
  if (rule.name === "Id") return identifierRole(leaf);
  const assignment = AstUtils.getContainerOfType(keyword, GrammarAST.isAssignment);
  // `where … not in`: the flag `not` reads as the statement's words.
  if (assignment !== undefined)
    return assignment.feature === "negated" ? "attributeKeyword" : "fixedValue";
  return isDeclarationRule(rule) ? "declarationKeyword" : "attributeKeyword";
}

/** The role of a leaf by its grammar source alone (no name, no reference). */
function leafRole(leaf: CstNode): SemanticTokenType | undefined {
  const source = leaf.grammarSource;
  if (GrammarAST.isKeyword(source)) return keywordRole(leaf, source);
  if (GrammarAST.isRuleCall(source)) {
    const rule = source.rule.ref;
    if (GrammarAST.isTerminalRule(rule)) return TERMINAL_ROLES[rule.name] ?? identifierRole(leaf);
  }
  return undefined;
}

/** The non-hidden leaves of a CST node (an `Id` is one, a qualified name several). */
function leavesOf(node: CstNode | undefined): CstNode[] {
  if (node === undefined) return [];
  return CstUtils.streamCst(node)
    .filter((each) => isLeafCstNode(each) && !each.hidden)
    .toArray();
}

/**
 * The declared ids of a file: each declaration's `name` as `declaredId` with its family. A
 * department block without a display name is a contribution (spec §3): its id names the
 * department, a reference.
 */
function declaredIds(root: AstNode): Map<number, Omit<SemanticRole, "offset" | "end">> {
  const roles = new Map<number, Omit<SemanticRole, "offset" | "end">>();
  for (const node of AstUtils.streamAst(root)) {
    if (!("name" in node) || node.$cstNode === undefined) continue;
    const family = familyOfType(node.$type);
    const contribution = ast.isDepartment(node) && node.displayName === undefined;
    const name = GrammarUtils.findNodeForProperty(node.$cstNode, "name");
    for (const leaf of leavesOf(name)) {
      const type = contribution ? "reference" : "declaredId";
      roles.set(leaf.offset, family === undefined ? { type } : { type, family });
    }
  }
  return roles;
}

/**
 * The role of each segment of each reference. A resolved segment takes the family of the
 * declaration it names (`segmentDeclaration`; a segment without one, the target's). In a path that
 * does not resolve, a leading segment that names a declaration on its own (`rechnungsposition` in
 * `rechnungsposition.nettowrt`, looked up in every namespace at the reference) keeps its family;
 * from the first unknown segment on, the path is `unresolvedReference`.
 */
function referenceRoles(
  root: AstNode,
  scopes: C4visualScopeProvider | undefined,
): Map<number, Omit<SemanticRole, "offset" | "end">> {
  const roles = new Map<number, Omit<SemanticRole, "offset" | "end">>();
  let path: string[] = [];
  let known = true;
  for (const segment of pathSegments(root)) {
    if (segment.index === 0) {
      path = [];
      known = true;
    }
    path.push(segment.leaf.text);
    const family = known ? segmentFamily(segment, path.join("."), scopes) : undefined;
    if (family === undefined) known = false;
    roles.set(
      segment.leaf.offset,
      family === undefined ? { type: "unresolvedReference" } : { type: "reference", family },
    );
  }
  return roles;
}

function segmentFamily(
  segment: PathSegment,
  prefix: string,
  scopes: C4visualScopeProvider | undefined,
): ReferenceFamily | undefined {
  const target = segment.reference.ref;
  if (target !== undefined) {
    const named = segmentDeclaration(segment, scopes);
    return familyOfType((named ?? target).$type);
  }
  if (segment.index === segment.count - 1 || scopes === undefined) return undefined;
  const description = scopes.scopeAt(segment.container, undefined).getElement(prefix);
  return description === undefined ? undefined : familyOfType(description.type);
}

/**
 * The semantic roles of a linked file, in text order (docs/design/README.md, "Editor"): the
 * declaration and attribute keywords, the fixed values, the declared ids, each reference segment
 * by its family (or unresolved), strings, numbers, operators and comments. Whitespace and
 * anything error recovery made up without a grammar source get no token. `scopes` resolves the
 * leading segments of an unresolved path and a department's blocks; without it, they count as
 * unresolved.
 */
export function semanticRoles(root: AstNode, scopes?: C4visualScopeProvider): SemanticRole[] {
  const cst = root.$cstNode;
  if (cst === undefined) return [];
  const names = declaredIds(root);
  const references = referenceRoles(root, scopes);
  const roles: SemanticRole[] = [];
  for (const node of CstUtils.streamCst(cst)) {
    if (!isLeafCstNode(node) || node.length === 0) continue;
    const at = { offset: node.offset, end: node.end };
    if (node.hidden) {
      if (COMMENTS.has(node.tokenType.name)) roles.push({ ...at, type: "comment" });
      continue;
    }
    const role = references.get(node.offset) ?? names.get(node.offset);
    if (role !== undefined) {
      roles.push({ ...at, ...role });
      continue;
    }
    const type = leafRole(node);
    if (type !== undefined) roles.push({ ...at, type });
  }
  return roles.sort((a, b) => a.offset - b.offset);
}

/**
 * The semantic tokens of `.c4v` (`textDocument/semanticTokens/full` and `/range`): the
 * legend `SEMANTIC_TOKENS_LEGEND` of `@c4visual/dsl/semantic-tokens`, the roles of
 * `semanticRoles`. A multi-line comment or text block becomes one token per line (no client
 * needs `multilineTokenSupport`), without the line breaks; an empty line gets none. No deltas:
 * the file is computed anew on each request, as Langium parses it anew. Waits for `Linked`
 * (Langium's default), so the references have their targets.
 */
export class C4visualSemanticTokenProvider extends AbstractSemanticTokenProvider {
  readonly #scopes: C4visualScopeProvider;

  constructor(services: C4visualLspServices) {
    super(services);
    this.#scopes = services.references.ScopeProvider;
  }

  override get tokenTypes(): Record<string, number> {
    return Object.fromEntries(SEMANTIC_TOKEN_TYPES.map((type, index) => [type, index]));
  }

  override get tokenModifiers(): Record<string, number> {
    return Object.fromEntries(
      SEMANTIC_TOKEN_MODIFIERS.map((modifier, index) => [modifier, 1 << index]),
    );
  }

  protected override async computeHighlighting(
    document: LangiumDocument,
    acceptor: SemanticTokenAcceptor,
    cancelToken: Cancellation.CancellationToken,
  ): Promise<void> {
    await interruptAndCheck(cancelToken);
    const text = document.textDocument;
    for (const role of semanticRoles(document.parseResult.value, this.#scopes)) {
      const start = text.positionAt(role.offset);
      const end = text.positionAt(role.end);
      for (let line = start.line; line <= end.line; line++) {
        const from = line === start.line ? start.character : 0;
        const lineText = text.getText({
          start: { line, character: 0 },
          end: { line: line + 1, character: 0 },
        });
        const to = line === end.line ? end.character : lineText.replace(/\r?\n$/, "").length;
        if (to <= from) continue;
        acceptor({
          line,
          char: from,
          length: to - from,
          type: role.type,
          ...(role.family === undefined ? {} : { modifier: role.family }),
        });
      }
    }
  }

  /** Unused: `computeHighlighting` walks the syntax tree's leaves, comments included. */
  protected override highlightElement(): undefined {
    return undefined;
  }
}
