import { AstUtils, type CstNode, CstUtils, type MaybePromise } from "langium";
import { DefaultDefinitionProvider } from "langium/lsp";
import { pathSegmentAt } from "../path-segments.js";

/** A `LocationLink` of the language server protocol. */
type LocationLink = NonNullable<
  Awaited<ReturnType<DefaultDefinitionProvider["getDefinition"]>>
>[number];

/**
 * Go to definition per dot-path segment: in `erp.app.api`, `erp` leads to the system and `api` to
 * the component (`C4visualReferences.findDeclarations`). The origin of a link is the segment under
 * the cursor; a bare name is its own origin.
 */
export class C4visualDefinitionProvider extends DefaultDefinitionProvider {
  protected override collectLocationLinks(
    sourceCstNode: CstNode,
  ): MaybePromise<LocationLink[] | undefined> {
    const segment = pathSegmentAt(sourceCstNode);
    const origin =
      segment !== undefined
        ? segment.leaf
        : (CstUtils.getDatatypeNode(sourceCstNode) ?? sourceCstNode);
    const links = this.references.findDeclarationNodes(sourceCstNode).map(
      (target): LocationLink => ({
        targetUri: AstUtils.getDocument(target.astNode).textDocument.uri,
        targetRange: (target.astNode.$cstNode ?? target).range,
        targetSelectionRange: target.range,
        originSelectionRange: origin.range,
      }),
    );
    return links.length > 0 ? links : undefined;
  }
}
