import { parseXml, type ZipPackage } from "./zip-xml";

// The relationships of an Office Open XML package (ECMA-376 part 2), which `.xlsx` and `.docx` share:
// how one part names another, and the addresses outside the package.

/** The namespace of relationship ids in a part's content, transitional and strict. */
export const OFFICE_RELATIONSHIPS_NAMESPACES = {
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://purl.oclc.org/ooxml/officeDocument/relationships": "r",
} as const;

const PACKAGE_NAMESPACES = {
  "http://schemas.openxmlformats.org/package/2006/relationships": "p",
} as const;

/** The end of the type URI of the package's main part (transitional and strict differ in the rest). */
export const OFFICE_DOCUMENT = "/officeDocument";

export interface Relationship {
  readonly type: string;
  /** The target part's zip entry name; of an external one the address as it is written. */
  readonly target: string;
  /** Whether the target lies outside the package. Nothing ever loads it. */
  readonly external: boolean;
}

/** The relationships part of a part: `xl/workbook.xml` → `xl/_rels/workbook.xml.rels`. */
function relsPart(part: string): string {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

/** A relationship target as a zip entry name: relative to the source part's folder, or absolute. */
function resolveTarget(source: string, target: string): string {
  const base = target.startsWith("/") ? [] : source.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") base.pop();
    else if (segment !== "." && segment !== "") base.push(segment);
  }
  return base.join("/");
}

/** The relationships of `source` by id (`source` `""` is the package itself). */
export function readRelationships(pkg: ZipPackage, source: string): Map<string, Relationship> {
  const part = source === "" ? "_rels/.rels" : relsPart(source);
  const xml = pkg.read([part]).get(part);
  const relationships = new Map<string, Relationship>();
  if (xml === undefined) return relationships;
  parseXml(xml, part, PACKAGE_NAMESPACES, {
    open(name, attrs) {
      if (name !== "p:Relationship") return;
      const { Id: id, Type: type, Target: target, TargetMode: mode } = attrs();
      if (id === undefined || type === undefined || target === undefined) return;
      const external = mode === "External";
      relationships.set(id, {
        type,
        target: external ? target : resolveTarget(source, target),
        external,
      });
    },
  });
  return relationships;
}

/** The part the first internal relationship of a type leads to, by the end of the type's URI. */
export function firstOfType(
  relationships: ReadonlyMap<string, Relationship>,
  type: string,
): string | undefined {
  for (const relationship of relationships.values()) {
    if (!relationship.external && relationship.type.endsWith(type)) return relationship.target;
  }
  return undefined;
}
