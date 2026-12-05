import {
  type AstNode,
  AstUtils,
  type CstNode,
  DefaultReferences,
  DocumentState,
  type FindReferencesOptions,
  type ReferenceDescription,
  type Stream,
  stream,
  UriUtils,
} from "langium";
import type { C4visualServices } from "../c4visual-module.js";
import * as ast from "../generated/ast.js";
import { compareStrings } from "../names.js";
import { pathSegmentAt, pathSegments, segmentDeclaration } from "../path-segments.js";
import type { C4visualScopeProvider } from "../scope-provider.js";

/**
 * Langium's references, aware of dot paths (spec §4). In `erp.app.api` each segment names a
 * declaration of its own: `erp` the system, `app` its container, `api` the component. So a segment
 * leads to the declaration it names (definition, highlight), and the references of a declaration
 * include the segments that name it in longer paths (`erp` in `erp.pps`, `rechnung` in
 * `rechnung.auftraggeber`). The header segment of a field path (`rechnung` in
 * `position.rechnung -> datum`) leads to the header, and the header's references include it.
 * Results are sorted by document URI, then offset.
 */
export class C4visualReferences extends DefaultReferences {
  readonly #scopes: C4visualScopeProvider;

  constructor(services: C4visualServices) {
    super(services);
    this.#scopes = services.references.ScopeProvider;
  }

  override findDeclarations(sourceCstNode: CstNode): AstNode[] {
    const segment = pathSegmentAt(sourceCstNode);
    if (segment === undefined || segment.index === segment.count - 1) {
      // A field path's `<line>.<header>` start (spec 1.1) resolves to the line's `partOf`
      // statement; its last segment names the header.
      return super
        .findDeclarations(sourceCstNode)
        .flatMap((node) => (ast.isHeaderStatement(node) ? (node.target?.ref ?? []) : [node]));
    }
    const declaration = segmentDeclaration(segment, this.#scopes);
    return declaration === undefined ? [] : [declaration];
  }

  override findReferences(
    targetNode: AstNode,
    options: FindReferencesOptions,
  ): Stream<ReferenceDescription> {
    const all = [
      ...super.findReferences(targetNode, options),
      ...this.#segmentReferences(targetNode, options),
    ];
    return stream(all.sort(compareReferences));
  }

  /**
   * The segments that name `target` but whose reference targets another declaration: an earlier
   * segment of a longer path (`erp` in `erp.pps`), and the header segment of a field path's
   * `<line>.<header>` start, whose reference targets the line's `partOf` statement.
   */
  #segmentReferences(target: AstNode, options: FindReferencesOptions): ReferenceDescription[] {
    if (!hasPathParts(target)) return [];
    const targetUri = AstUtils.getDocument(target).uri;
    const targetPath = this.nodeLocator.getAstNodePath(target);
    const found: ReferenceDescription[] = [];
    for (const document of this.documents.all) {
      if (document.state < DocumentState.Linked) continue;
      if (
        options.documentUri !== undefined &&
        !UriUtils.equals(document.uri, options.documentUri)
      ) {
        continue;
      }
      for (const segment of pathSegments(document.parseResult.value)) {
        const last = segment.index === segment.count - 1;
        if (last && !ast.isHeaderStatement(segment.reference.ref)) continue;
        if (segmentDeclaration(segment, this.#scopes) !== target) continue;
        found.push({
          sourceUri: document.uri,
          sourcePath: this.nodeLocator.getAstNodePath(segment.container),
          targetUri,
          targetPath,
          segment: {
            offset: segment.leaf.offset,
            end: segment.leaf.end,
            length: segment.leaf.length,
            range: segment.leaf.range,
          },
          local: UriUtils.equals(document.uri, targetUri),
        });
      }
    }
    return found;
  }
}

/**
 * Declarations that can start a longer dot path: owners of parts, departments and transaction data
 * (a field path's start, `rechnung.auftraggeber`, and a line's header, `position.rechnung`), and
 * schemas and tables (spec 1.2: `erp_dbo` and `rechnungskopf` in `loadsFrom
 * erp_dbo.rechnungskopf` or `references erp_dbo.rechnungskopf.nummer`), and value streams (spec
 * 1.3: `o2c` in `stage o2c.auftrag`).
 */
function hasPathParts(node: AstNode): boolean {
  return (
    ast.isSystem(node) ||
    ast.isContainer(node) ||
    ast.isMasterData(node) ||
    ast.isTransactionData(node) ||
    ast.isDepartment(node) ||
    ast.isSchema(node) ||
    ast.isTable(node) ||
    ast.isValueStream(node)
  );
}

function compareReferences(a: ReferenceDescription, b: ReferenceDescription): number {
  return (
    compareStrings(a.sourceUri.toString(), b.sourceUri.toString()) ||
    a.segment.offset - b.segment.offset
  );
}
