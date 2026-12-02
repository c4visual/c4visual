import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import { compareStrings } from "../../names.js";
import { childrenOf, type DeclarationMatch } from "../declarations.js";
import type { InsertAnchor } from "../primitives.js";
import { sourceTextOf, spanOf } from "../source-text.js";
import type { DepartmentBlocks } from "./department.js";

export type DepartmentDeclarationKind =
  | "role"
  | "system"
  | "interface"
  | "process"
  | "measure"
  | "report";
type LandmarkKind = DepartmentDeclarationKind | "uses";
const ORDER: readonly LandmarkKind[] = [
  "role",
  "uses",
  "system",
  "interface",
  "process",
  "measure",
  "report",
];
interface Landmark {
  readonly block: DeclarationMatch<ast.Department>;
  readonly node: AstNode;
  readonly kind: LandmarkKind;
  readonly id: string;
}
function kindOf(node: AstNode): LandmarkKind | undefined {
  if (ast.isRole(node)) return "role";
  if (ast.isUsesStatement(node)) return "uses";
  if (ast.isSystem(node)) return "system";
  if (ast.isInterface(node)) return "interface";
  if (ast.isProcess(node)) return "process";
  if (ast.isMeasure(node)) return "measure";
  if (ast.isReport(node)) return "report";
  return undefined;
}
function at(landmark: Landmark, side: "before" | "after") {
  return {
    block: landmark.block,
    anchor: side === "before" ? { before: landmark.node } : { after: landmark.node },
  };
}
/**
 * Add around an existing ID neighbour, without sorting author text. With no same kind,
 * start in the named declaration and use its nearest preceding kind (roles, department uses,
 * local systems/interfaces, processes, measures, reports),
 * else the first following kind; with neither, follow the declaration's unclassified metadata.
 * Shared textual gaps can still conflict in Git; this is no union merge.
 */
export function departmentDeclarationPlace(
  department: DepartmentBlocks,
  declaration: DeclarationMatch<ast.Department>,
  kind: DepartmentDeclarationKind,
  id: string,
): { block: DeclarationMatch<ast.Department>; anchor: InsertAnchor } {
  const landmarks = department.blocks
    .flatMap((block) =>
      childrenOf(block.node).flatMap((node): Landmark[] => {
        const kind = kindOf(node);
        return kind === undefined
          ? []
          : [
              {
                block,
                node,
                kind,
                id: "name" in node && typeof node.name === "string" ? node.name : "",
              },
            ];
      }),
    )
    .sort(
      (a, b) =>
        compareStrings(a.block.file, b.block.file) || spanOf(a.node).start - spanOf(b.node).start,
    );
  const sameKind = landmarks
    .filter((item) => item.kind === kind)
    .sort((a, b) => compareStrings(a.id, b.id));
  const predecessor = sameKind.filter((item) => compareStrings(item.id, id) < 0).at(-1);
  if (predecessor !== undefined) return at(predecessor, "after");
  const first = sameKind[0];
  if (first !== undefined) return at(first, "before");
  const inDeclaration = landmarks.filter((item) => item.block.node === declaration.node);
  const rank = ORDER.indexOf(kind);
  for (let previous = rank - 1; previous >= 0; previous--) {
    const landmark = inDeclaration.filter((item) => item.kind === ORDER[previous]).at(-1);
    if (landmark !== undefined) return at(landmark, "after");
  }
  for (let next = rank + 1; next < ORDER.length; next++) {
    const landmark = inDeclaration.find((item) => item.kind === ORDER[next]);
    if (landmark !== undefined) return at(landmark, "before");
  }
  const metadata = childrenOf(declaration.node).at(-1);
  return { block: declaration, anchor: metadata === undefined ? "end" : { after: metadata } };
}

/**
 * `departmentDeclarationPlace` for a declaration with a block of its own (a process, a measure, a
 * report), with the blank lines `addProcess` writes: one before it when it follows a child whose
 * line ends there (not one-line code such as `{ a b }`), one after it when it goes before a
 * neighbour.
 */
export function separatedDeclarationPlace(
  department: DepartmentBlocks,
  declaration: DeclarationMatch<ast.Department>,
  kind: DepartmentDeclarationKind,
  id: string,
): {
  block: DeclarationMatch<ast.Department>;
  anchor: InsertAnchor;
  blankLineBefore: boolean;
  blankLineAfter: boolean;
} {
  const place = departmentDeclarationPlace(department, declaration, kind, id);
  const previous =
    place.anchor === "end"
      ? childrenOf(place.block.node).at(-1)
      : typeof place.anchor === "object" && "after" in place.anchor
        ? place.anchor.after
        : undefined;
  return {
    ...place,
    blankLineBefore:
      previous !== undefined && sourceTextOf(previous).restOfLine(spanOf(previous).end) !== "code",
    blankLineAfter: typeof place.anchor === "object" && "before" in place.anchor,
  };
}
