import { AstUtils, isReference } from "langium";
import { isSyntaxError, type ParsedFile } from "../src/index.js";
import { elementKeyOf } from "../src/names.js";

/**
 * Every reference of the files with what it names, and every syntax error, as text: two workspaces with the same texts
 * have the same lines. Reads every link, so in an unlinked workspace (`updateUnlinked`) it resolves them all.
 */
export function linksOf(files: readonly ParsedFile[]): string[] {
  return files.flatMap(({ file, ast, diagnostics }) => [
    ...AstUtils.streamAst(ast).flatMap((node) =>
      AstUtils.streamReferences(node).map(({ reference, property }) => {
        const target = isReference(reference) ? reference.ref : undefined;
        const root = target === undefined ? undefined : AstUtils.getDocument(target);
        // The place says that it is a node of the current syntax tree, and which of two with one key.
        const current =
          root === undefined || AstUtils.findRootNode(target as never) === root.parseResult.value;
        return `${file}:${node.$cstNode?.offset} ${property} ${reference.$refText} -> ${
          target === undefined
            ? "nothing"
            : `${target.$type} ${elementKeyOf(target) ?? ""} ${root?.uri.path}:${target.$cstNode?.offset}${current ? "" : " OF AN OLD TREE"}`
        }`;
      }),
    ),
    ...diagnostics
      .filter(({ code }) => isSyntaxError(code))
      .map(({ code, source }) => `${file} ${code} ${JSON.stringify(source?.range)}`),
  ]);
}
