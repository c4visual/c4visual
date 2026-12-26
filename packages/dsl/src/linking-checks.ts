// Linking checks of one linked file: references (REF), identifiers (ID), placement (FILE),
// closed value sets (VAL, in `value-checks.ts`) and repeated single-valued statements (C4V-SYN-002,
// in `statement-checks.ts`), spec §15. Duplicates (C4V-ID-001) and department declarations
// (C4V-FILE-003, C4V-FILE-004) are checked by the merge in `@c4visual/model`, which sees the
// declarations of all files by key.

import type { DiagnosticParams, ElementKey } from "@c4visual/model";
import {
  type AstNode,
  AstUtils,
  type CstNode,
  GrammarUtils,
  isReference,
  type LangiumDocument,
  type Reference,
  type ReferenceInfo,
} from "langium";
import { type Diagnostic, type SourceRange, SYNTAX_ERROR } from "./diagnostic.js";
import * as ast from "./generated/ast.js";
import {
  declarationKeyword,
  elementKeyOf,
  enclosingDepartment,
  isIdentifier,
  isKeyedDeclaration,
  keywordOfType,
  namespaceOfType,
} from "./names.js";
import { findingTarget, firstAtOrAfter, recoveredNames } from "./recovered-names.js";
import {
  DESCRIBES_INTERFACE,
  DESCRIBES_STEP,
  referencePosition,
  refusedKind,
} from "./reference-positions.js";
import { isLocalDescription } from "./scope-computation.js";
import { prefixReferenceType, segmentBefore, systemParts } from "./scope-levels.js";
import type { C4visualScopeProvider } from "./scope-provider.js";
import { type SourceFileArea, sourceFileArea } from "./source-files.js";
import { repeatedStatementFindings } from "./statement-checks.js";
import { isLowerSnakeCase, Suggestions, toLowerSnakeCase } from "./suggestions.js";
import { swallowedSoftKeyword } from "./syntax-errors.js";
import { targetCategoryFindings, valueFinding } from "./value-checks.js";

const UNKNOWN_REFERENCE = "C4V-REF-001";
const WRONG_KIND = "C4V-REF-002";
const FOREIGN_PART = "C4V-REF-003";
const NAMING_CONVENTION = "C4V-ID-002";
const DEPARTMENT_ID_COLLISION = "C4V-ID-003";
const DEPARTMENT_FOLDER_MISMATCH = "C4V-FILE-001";
const MISPLACED_DECLARATION = "C4V-FILE-002";

/**
 * The REF, ID, FILE, VAL and C4V-SYN-002 diagnostics of one linked file (`file` = its workspace-relative path), in
 * no particular order. Needs the scope provider of the workspace the document was linked in.
 */
export function linkingDiagnostics(
  document: LangiumDocument<ast.SourceFile>,
  file: string,
  scopes: C4visualScopeProvider,
): Diagnostic[] {
  const root = document.parseResult.value;
  // The checks of a declared id (ID-002, ID-003, FILE-001, FILE-002) skip an id that error
  // recovery made up (`st` of `stück`): the syntax error is the finding, the builder leaves the
  // declaration out. A finding inside such a declaration stays, without a target (`targetOf`).
  const recovered = recoveredNames(root);
  // A statement whose keyword is a parser error (C4V-SYN-001, C4V-SYN-004: `properties { owner
  // "Max" }` takes `owner` for a second owner statement) is no repetition the author wrote: the
  // syntax error is the finding, no C4V-SYN-002 beside it.
  const parserErrorAt = new Set(
    document.parseResult.parserErrors.map((error) => error.token.startOffset),
  );
  const misparsed = (range: SourceRange) =>
    parserErrorAt.has(document.textDocument.offsetAt(range.start));
  const diagnostics: Diagnostic[] = [];
  const report = (diagnostic: Omit<Diagnostic, "source">, range: SourceRange | undefined): void => {
    if (range !== undefined) diagnostics.push({ ...diagnostic, source: { file, range } });
  };

  const area = sourceFileArea(file);
  const kindless = kindlessDocuments(document);
  const suggestions = new Suggestions();
  for (const node of AstUtils.streamAst(root)) {
    // A document at the top level of a department file is C4V-FILE-002 (spec 1.6): its `kind` and
    // its `describes` lines belong to the place it should have, so they get no finding of their own.
    if (area.area === "department" && isTopLevelDocumentPart(node)) {
      if (ast.isDocument(node) && !recovered(node)) checkNaming(node, scopes, recovered, report);
      checkRepeatedStatements(node, recovered, misparsed, report);
      continue;
    }
    for (const info of AstUtils.streamReferences(node)) {
      if (!isReference(info.reference)) continue;
      checkReference(info, info.reference, scopes, recovered, suggestions, report);
      checkRelationshipEndpoint(info, info.reference, recovered, report);
    }
    if (!recovered(node)) checkNaming(node, scopes, recovered, report);
    checkValue(node, recovered, report);
    if (kindless(node)) report(missingKind(node, recovered), nameRange(node));
    checkRepeatedStatements(node, recovered, misparsed, report);
  }
  checkPlacement(root, area, recovered, report);
  checkDepartmentIds(root, scopes, recovered, report);
  return diagnostics;
}

/** `true` for a document at the top level of a file, and for its statements. */
function isTopLevelDocumentPart(node: AstNode): boolean {
  const document = ast.isDocument(node) ? node : node.$container;
  return ast.isDocument(document) && ast.isSourceFile(document.$container);
}

// ---------------------------------------------------------------------------------------------
// C4V-SYN-001 at a document without `kind` (spec 1.6, §13): the statement is required, which the
// grammar cannot say (its blocks are order-insensitive lists)

/**
 * `true` for a document that has no `kind` statement, unless the parser or the lexer reported an
 * error in it: the `kind` may be what error recovery lost, and that error is the finding.
 */
function kindlessDocuments(
  document: LangiumDocument<ast.SourceFile>,
): (node: AstNode) => node is ast.Document {
  const { parserErrors, lexerErrors } = document.parseResult;
  // At the end of the file an error has no offset of its own: the token before it says where.
  const errors = [
    ...parserErrors.flatMap((error) => [
      error.token.startOffset,
      (error as { readonly previousToken?: { readonly startOffset: number } }).previousToken
        ?.startOffset ?? Number.NaN,
    ]),
    ...lexerErrors.map((error) => error.offset),
  ]
    .filter((offset) => Number.isFinite(offset))
    .sort((a, b) => a - b);
  return (node): node is ast.Document => {
    if (!ast.isDocument(node) || node.statements.some(ast.isKindStatement)) return false;
    const cst = node.$cstNode;
    if (cst === undefined) return false;
    const first = errors[firstAtOrAfter(errors, cst.offset)];
    return first === undefined || first >= cst.end;
  };
}

/** Params as for every C4V-SYN-001: `found`, the unfinished declaration, and what it misses. */
function missingKind(node: ast.Document, recovered: Recovered): Omit<Diagnostic, "source"> {
  return {
    code: SYNTAX_ERROR,
    severity: "error",
    params: { found: "document", expected: "'kind'" },
    ...targetOf(node, recovered),
  };
}

type Report = (diagnostic: Omit<Diagnostic, "source">, range: SourceRange | undefined) => void;

/** `recoveredNames` of the file: true for a node whose identifier error recovery made up. */
type Recovered = ReturnType<typeof recoveredNames>;

// ---------------------------------------------------------------------------------------------
// C4V-REF-001, C4V-REF-002; C4V-SYN-001 at a swallowed soft keyword (`swallowedSoftKeyword`)

function checkReference(
  info: ReferenceInfo,
  reference: Reference,
  scopes: C4visualScopeProvider,
  recovered: Recovered,
  suggestions: Suggestions,
  report: Report,
): void {
  const container = info.container;
  const written = reference.$refText;
  const range = reference.$refNode?.range;
  let position = referencePosition(container);
  if (written === "" || position === undefined) return;

  // The target's kind: resolved in the namespace(s) of the position, or else declared in another
  // namespace (also a wrong kind); `undefined` if the reference names nothing at all.
  const resolved = reference.ref;
  // A field path (spec 1.1): a line's header as its start needs a hop, and a hop after a segment
  // that names nothing gets no finding of its own (the segment's finding is the one).
  if (ast.isHeaderStatement(resolved) && ast.isFieldPath(container)) {
    if (container.hops.length === 0) {
      report(headerWithoutHop(written, resolved, position.keyword, container, recovered), range);
    }
    return;
  }
  if (resolved === undefined && ast.isPathHop(container) && !hopReachable(container)) return;
  const elsewhere =
    resolved === undefined ? scopes.scopeAt(container, undefined).getElement(written) : undefined;
  const found =
    resolved === undefined ? keywordOfType(elsewhere?.type ?? "") : declarationKeyword(resolved);
  let refused = resolved === undefined ? undefined : refusedKind(position, resolved);
  if (
    resolved !== undefined &&
    isCatalogStep(container) &&
    position.accepts.includes(found ?? "")
  ) {
    // `describes erp step "…"` in the catalog: a kind `describes` accepts, but not with a step. Also
    // for a `local` one, so the finding stays the same when a promote or map moves it.
    position = DESCRIBES_STEP;
    refused = found;
  } else if (resolved !== undefined && refused === undefined) {
    return;
  } else if (
    // `describes interface p2p` in a department, where p2p is no interface but a process.
    resolved === undefined &&
    ast.isDescribesInterfaceStatement(container) &&
    found !== undefined &&
    position.accepts.includes(found)
  ) {
    position = DESCRIBES_INTERFACE;
  }
  // A soft keyword on the next line that names nothing: the statement is unfinished (spec §2).
  const swallowed = found === undefined ? swallowedSoftKeyword(reference.$refNode) : undefined;
  if (swallowed !== undefined) {
    report({ ...swallowed, ...targetOf(container, recovered) }, range);
    return;
  }
  const kind =
    refused ?? (found === undefined || position.accepts.includes(found) ? undefined : found);
  // The hint param `named` of a C4V-REF-002, and of a C4V-REF-001 of a document that describes
  // another department's process: the key of the declaration the text names.
  // The rename rewrites the segments that name it (`renameDeclaration`), a promote or map writes
  // the new key's text, and `diagnosticsDelta` compares the finding by that key then.
  const namedNode = resolved ?? elsewhere?.node;
  const named = namedNode === undefined ? undefined : elementKeyOf(namedNode);

  const { accepts, catalogOnly } = position;
  const candidates = scopes
    .getScope(info)
    .getAllElements()
    .filter(
      (description) =>
        accepts.includes(keywordOfType(description.type) ?? "") &&
        !(catalogOnly && isLocalDescription(description)),
    )
    .map((description) => description.name)
    .toArray();
  const suggestion = suggestions.closest(written, candidates);
  const prefix = found === undefined ? resolvedPrefix(info, written, scopes) : undefined;
  const params: DiagnosticParams =
    kind === undefined
      ? {
          reference: written,
          ...(prefix === undefined ? {} : { prefix }),
          ...(named === undefined ? {} : { named }),
        }
      : {
          reference: written,
          kind,
          keyword: position.keyword,
          expected: position.accepts,
          ...(named === undefined ? {} : { named }),
        };
  report(
    {
      code: kind === undefined ? UNKNOWN_REFERENCE : WRONG_KIND,
      severity: "error",
      params: suggestion === undefined ? params : { ...params, suggestion },
      ...targetOf(container, recovered),
    },
    range,
  );
}

/** `describes <system> step "<id>"` of a document in the catalog: only a department's has a step. */
function isCatalogStep(container: AstNode): boolean {
  return (
    ast.isDescribesStatement(container) &&
    container.step !== undefined &&
    enclosingDepartment(container) === undefined
  );
}

/**
 * The C4V-REF-002 of a field path that is only a line's header (`time rechnungsposition.rechnung`,
 * spec 1.1): a header is a path's start before a `->` hop, never the field the path ends at.
 */
function headerWithoutHop(
  written: string,
  statement: ast.HeaderStatement,
  keyword: string,
  container: AstNode,
  recovered: Recovered,
): Omit<Diagnostic, "source"> {
  const header = statement.target?.ref;
  const named = header === undefined ? undefined : elementKeyOf(header);
  return {
    code: WRONG_KIND,
    severity: "error",
    params: {
      reference: written,
      kind: "transactionData",
      keyword,
      expected: ["field"],
      ...(named === undefined ? {} : { named }),
    },
    ...targetOf(container, recovered),
  };
}

/**
 * `false` for a field path's hop whose segment before names nothing, or names a field whose own
 * `references` names nothing: those findings are reported where they are, not at every hop after.
 */
function hopReachable(hop: ast.PathHop): boolean {
  const before = segmentBefore(hop);
  if (before === undefined) return false;
  const references = ast.isDataField(before)
    ? before.statements.find(ast.isReferencesStatement)
    : undefined;
  return references === undefined || references.target?.ref !== undefined;
}

/**
 * The hint param `prefix` of a C4V-REF-001: the key of the declaration that the longest
 * proper prefix of the unknown dot path names at its place, with the scope of the reference
 * (`element:erp` for `erp.fehlt`, `element:erp.app` for `erp.app.fehlt` and, inside the system,
 * for `app.fehlt`; `data:rechnung` for a field path's start `rechnung.fehlt`, whose prefixes are
 * looked up as `from` looks them up, `prefixReferenceType`); `undefined` for a bare name or
 * when no prefix resolves. The rename rewrites that prefix (`renameDeclaration`), and
 * `diagnosticsDelta` maps `reference` through it.
 */
function resolvedPrefix(
  info: ReferenceInfo,
  written: string,
  scopes: C4visualScopeProvider,
): ElementKey | undefined {
  const segments = written.split(".");
  const type = prefixReferenceType(ast.reflection.getReferenceType(info));
  const scope = scopes.scopeAt(info.container, type);
  for (let end = segments.length - 1; end > 0; end--) {
    const node = scope.getElement(segments.slice(0, end).join("."))?.node;
    const key = node === undefined ? undefined : elementKeyOf(node);
    if (key !== undefined) return key;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// C4V-REF-003: a relationship relates only the parts of its own system (spec §7)

/**
 * A relationship endpoint of an accepted kind (module, container, component) that is not a part
 * of the enclosing system: its key does not lie below the system's key. A target of the wrong
 * kind is C4V-REF-002 and an unresolved one C4V-REF-001, so neither is reported here too.
 * Comparing keys, not nodes, keeps a part of a duplicated system (C4V-ID-001) its own. Carries
 * a `suggestion` when the system has a part of the same trailing id (`ownPart`).
 */
function checkRelationshipEndpoint(
  info: ReferenceInfo,
  reference: Reference,
  recovered: Recovered,
  report: Report,
): void {
  const relationship = info.container;
  const target = reference.ref;
  if (!ast.isRelationship(relationship) || target === undefined) return;
  const kind = declarationKeyword(target);
  if (kind === undefined || !referencePosition(relationship)?.accepts.includes(kind)) return;
  const system = elementKeyOf(relationship.$container);
  const element = elementKeyOf(target);
  if (system === undefined || element === undefined || element.startsWith(`${system}.`)) return;
  const other = reference === relationship.source ? relationship.target : relationship.source;
  // Error recovery may leave the other endpoint out (`crm.app ->` and nothing after it).
  const suggestion = ownPart(relationship.$container, element, other?.ref);
  report(
    {
      code: FOREIGN_PART,
      severity: "error",
      params: { element, system, ...(suggestion === undefined ? {} : { suggestion }) },
      ...targetOf(relationship.$container, recovered),
    },
    reference.$refNode?.range,
  );
}

/**
 * The part of `system` that a foreign endpoint `element` probably meant: the part of the
 * same trailing id, by its path relative to the system (`db` for `erp.db`, `app.api` for
 * `erp.app.api` when only a component of `app` has the id). A direct part (the bare id) comes
 * first, then the parts in resolution order; `undefined` if the system has none of that id. Only
 * the enclosing block's parts count, so the hint needs no other file. The relationship's other
 * endpoint `other` is never suggested: `app -> erp.app` would become `app -> app`.
 */
function ownPart(
  system: ast.System,
  element: ElementKey,
  other: AstNode | undefined,
): string | undefined {
  const id = element.slice(element.lastIndexOf(".") + 1);
  const parts = systemParts(system)
    .filter(({ node }) => node !== other)
    .map(({ name }) => name);
  return parts.find((name) => name === id) ?? parts.find((name) => name.endsWith(`.${id}`));
}

// ---------------------------------------------------------------------------------------------
// C4V-ID-002: identifiers follow lower_snake_case; BPMN ids are exempt

/** A department id is reported once, at its first block (see `isFirstBlock`). */
function checkNaming(
  node: AstNode,
  scopes: C4visualScopeProvider,
  recovered: Recovered,
  report: Report,
): void {
  const id = namedId(node);
  if (id === undefined || isLowerSnakeCase(id)) return;
  if (ast.isDepartment(node) && !isFirstBlock(node, scopes)) return;
  const suggestion = toLowerSnakeCase(id);
  report(
    {
      code: NAMING_CONVENTION,
      severity: "info",
      params: suggestion === undefined ? { id } : { id, suggestion },
      ...targetOf(node, recovered),
    },
    nameRange(node),
  );
}

/**
 * The identifier a node declares, if the naming convention applies: keyed declarations and the
 * steps of processes without BPMN. Lanes, the steps of processes with BPMN and steps whose id is
 * written as a string carry BPMN element ids.
 */
function namedId(node: AstNode): string | undefined {
  if (isKeyedDeclaration(node)) return isIdentifier(node.name) ? node.name : undefined;
  if (!ast.isStep(node) || !isIdentifier(node.name)) return undefined;
  const writtenAsString = nameNode(node)?.text.startsWith('"') ?? false;
  const withBpmn = node.$container.statements.some(ast.isBpmnStatement);
  return writtenAsString || withBpmn ? undefined : node.name;
}

// ---------------------------------------------------------------------------------------------
// C4V-VAL-001: a value outside its closed value set; C4V-VAL-002: a system category close to a
// known one. At the value, targeting its element

function checkValue(node: AstNode, recovered: Recovered, report: Report): void {
  for (const hint of targetCategoryFindings(node)) {
    report({ ...hint.diagnostic, ...targetOf(node, recovered) }, hint.range);
  }
  const finding = valueFinding(node);
  if (finding === undefined) return;
  // A soft keyword on the next line outside the set: the statement is unfinished (spec §2).
  const swallowed =
    finding.diagnostic.code === "C4V-VAL-001"
      ? swallowedSoftKeyword(GrammarUtils.findNodeForProperty(node.$cstNode, "value"))
      : undefined;
  report({ ...(swallowed ?? finding.diagnostic), ...targetOf(node, recovered) }, finding.range);
}

// ---------------------------------------------------------------------------------------------
// C4V-SYN-002: a repeated single-valued statement, at the extra statement, targeting its element;
// none at a statement whose keyword the parser reported (`misparsed`)

function checkRepeatedStatements(
  node: AstNode,
  recovered: Recovered,
  misparsed: (range: SourceRange) => boolean,
  report: Report,
): void {
  for (const finding of repeatedStatementFindings(node)) {
    if (misparsed(finding.range)) continue;
    report({ ...finding.diagnostic, ...targetOf(node, recovered) }, finding.range);
  }
}

// ---------------------------------------------------------------------------------------------
// C4V-FILE-001, C4V-FILE-002: what a file may declare depends on its folder (spec §3)

function checkPlacement(
  root: ast.SourceFile,
  area: SourceFileArea,
  recovered: Recovered,
  report: Report,
): void {
  if (area.area === "other") return;
  for (const declaration of root.declarations) {
    if (ast.isPropertyScale(declaration)) {
      if (recovered(declaration, "property")) continue;
      if (area.area === "department" && typeof declaration.property === "string") {
        report(
          {
            code: MISPLACED_DECLARATION,
            severity: "error",
            params: { kind: "propertyScale", id: declaration.property },
          },
          propertyRange(declaration),
        );
      }
      continue;
    }
    if (!isIdentifier(declaration.name) || recovered(declaration)) continue;
    const key = elementKeyOf(declaration);
    const target = key === undefined ? {} : { target: key };
    if (ast.isDepartment(declaration)) {
      if (area.area === "catalog") {
        report(misplaced(declaration, target), nameRange(declaration));
      } else if (declaration.name !== area.department) {
        report(
          {
            code: DEPARTMENT_FOLDER_MISMATCH,
            severity: "error",
            params: { department: `org:${declaration.name}`, folder: area.department },
            ...target,
          },
          nameRange(declaration),
        );
      }
    } else if (area.area === "department") {
      report(misplaced(declaration, target), nameRange(declaration));
    }
  }
}

function misplaced(
  declaration: Exclude<ast.Declaration, ast.PropertyScale>,
  target: { target?: ElementKey },
): Omit<Diagnostic, "source"> {
  return {
    code: MISPLACED_DECLARATION,
    severity: "error",
    params: { kind: declarationKeyword(declaration) ?? declaration.$type, id: declaration.name },
    ...target,
  };
}

// ---------------------------------------------------------------------------------------------
// C4V-ID-003: a department id must not equal a top-level element id or data object id (spec §4)

/**
 * The top-level declarations a department must not share its id with, per reference type whose
 * global scope holds them: the heads of the paths `<id>.<part>` that the department's own
 * `<id>.<role or local>` paths would share at a reference. A system's parts (`element`) meet the
 * department's local systems and, at `role` and `recipients`, its roles; an object's groups
 * (`data`) and fields (`field`, at a measure's `from`) meet its local data objects. Actors, zones
 * and assets have no parts and are top-level elements all the same.
 */
const COLLIDING_TOP_LEVEL_TYPES: readonly (readonly [string, ReadonlySet<string>])[] = [
  ["ArchitectureElement", new Set(["System", "Actor", "Zone", "Asset"])],
  ["DataElement", new Set(["MasterData", "TransactionData"])],
];

/**
 * Reported once per department id, at its first block (see `isFirstBlock`), with the first
 * colliding declaration: an element before a data object.
 */
function checkDepartmentIds(
  root: ast.SourceFile,
  scopes: C4visualScopeProvider,
  recovered: Recovered,
  report: Report,
): void {
  for (const department of root.declarations.filter(ast.isDepartment)) {
    if (!isIdentifier(department.name) || recovered(department)) continue;
    let namespace: string | undefined;
    for (const [referenceType, types] of COLLIDING_TOP_LEVEL_TYPES) {
      // A bare id in the global scope is a top-level declaration: a part's or local's name is dotted.
      const found = scopes
        .globalScope(referenceType)
        .getElements(department.name)
        .find((description) => types.has(description.type));
      namespace = found === undefined ? undefined : namespaceOfType(found.type);
      if (namespace !== undefined) break;
    }
    if (namespace === undefined || !isFirstBlock(department, scopes)) continue;
    report(
      {
        code: DEPARTMENT_ID_COLLISION,
        severity: "error",
        params: {
          department: `org:${department.name}`,
          element: `${namespace}:${department.name}`,
        },
        target: `org:${department.name}`,
      },
      nameRange(department),
    );
  }
}

/**
 * Whether `department` is the block that findings about its id go to: the first declaration
 * (with display name) in workspace order (file path, then position), or the first block if the
 * department is only contributed (the merge reports C4V-FILE-003 then). A department split across
 * files thus gets each finding about its id once.
 */
function isFirstBlock(department: ast.Department, scopes: C4visualScopeProvider): boolean {
  const blocks = scopes
    .globalScope("Department")
    .getElements(department.name)
    .map((description) => description.node)
    .filter(ast.isDepartment)
    .toArray();
  return (blocks.find((block) => block.displayName !== undefined) ?? blocks[0]) === department;
}

// ---------------------------------------------------------------------------------------------
// Helpers

/** The `target` of a finding at `node` (`findingTarget`), as a spread. */
function targetOf(node: AstNode, recovered: Recovered): { target?: ElementKey } {
  const target = findingTarget(node, recovered);
  return target === undefined ? {} : { target };
}

function nameNode(node: AstNode): CstNode | undefined {
  return GrammarUtils.findNodeForProperty(node.$cstNode, "name");
}

function nameRange(node: AstNode): SourceRange | undefined {
  return (nameNode(node) ?? node.$cstNode)?.range;
}

/** The property key of a `propertyScale`; the whole declaration if it has none. */
function propertyRange(node: ast.PropertyScale): SourceRange | undefined {
  return (GrammarUtils.findNodeForProperty(node.$cstNode, "property") ?? node.$cstNode)?.range;
}
