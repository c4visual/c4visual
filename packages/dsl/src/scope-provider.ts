import {
  type AstNode,
  type AstNodeDescription,
  type AstNodeDescriptionProvider,
  type AstReflection,
  EMPTY_SCOPE,
  type IndexManager,
  type LangiumCoreServices,
  MultiMapScope,
  type ReferenceInfo,
  type Scope,
  type ScopeProvider,
  type Stream,
  StreamScope,
  stream,
  WorkspaceCache,
} from "langium";
import type * as ast from "./generated/ast.js";
import { referencePosition } from "./reference-positions.js";
import type { C4visualDescription } from "./scope-computation.js";
import {
  compareSourceOrder,
  departmentRelativeName,
  headerText,
  type InnerScopeLevel,
  inNamespaces,
  lineHeader,
  placeReferenceType,
  preferredDeclaration,
  type RecordObject,
  recordFields,
  type ScopeLevel,
  schemaParts,
  scopeLevelsAt,
  systemParts,
} from "./scope-levels.js";

/**
 * Resolves references as spec §4 describes, with the levels of `scopeLevelsAt` (the one
 * implementation `resolveReferenceText` shares): a reference is looked up by its text, innermost
 * level first:
 *
 * 0. Inside a field (spec 1.1): the fields of the field's object by their id (`waehrung`).
 * 1. Inside a system block (catalog or `local`): the system's parts by their path relative to the
 *    system (`app`, `db`, `app.api`, `pps`); inside a schema block (spec 1.2), its tables and
 *    columns by their path relative to the schema (`rechnungskopf`, `rechnungskopf.nummer`).
 * 2. Inside a department block: the department-scoped elements of that department (roles,
 *    `local` declarations and their parts, from every file of the workspace) by their path relative
 *    to the department (`innendienst`, `lieferantenbewertung`).
 * 3. The global index: every declaration by its full path (`erp.pps`, `logistik.versand`,
 *    `einkauf.lieferantenbewertung`, `werk_a`).
 *
 * Every level holds only the namespaces of the reference type (`OrgElement`, `ArchitectureElement`,
 * `DataElement`, `Interface`, `Capability`, or `Performer` = roles, elements and org), so the same
 * id in different namespaces never collides. Within a level, candidates are ordered by file path,
 * then position: with duplicate declarations a reference resolves to the first one, the same one
 * the merge keeps (C4V-ID-001 reports the others). Where a level has a name in several namespaces
 * of the reference type (a field and a group of one object at `from`, a role and a `local`
 * declaration of one department at `role`), the name resolves to the one of a kind the position
 * accepts (`preferredDeclaration`).
 */
export class C4visualScopeProvider implements ScopeProvider {
  readonly #reflection: AstReflection;
  readonly #indexManager: IndexManager;
  readonly #descriptions: AstNodeDescriptionProvider;
  readonly #globalScopes: WorkspaceCache<string, Scope>;
  readonly #departmentSymbols: WorkspaceCache<string, readonly AstNodeDescription[]>;
  readonly #processScopes: WorkspaceCache<"processes", ReadonlyMap<string, Scope>>;

  constructor(services: LangiumCoreServices) {
    this.#reflection = services.shared.AstReflection;
    this.#indexManager = services.shared.workspace.IndexManager;
    this.#descriptions = services.workspace.AstNodeDescriptionProvider;
    this.#globalScopes = new WorkspaceCache(services.shared);
    this.#departmentSymbols = new WorkspaceCache(services.shared);
    this.#processScopes = new WorkspaceCache(services.shared);
  }

  getScope(context: ReferenceInfo): Scope {
    return this.scopeAt(context.container, this.#reflection.getReferenceType(context));
  }

  /**
   * The scope of a reference written inside `container`, holding the declarations of
   * `referenceType` (an AST type such as `ArchitectureElement`), or of every namespace if it is
   * `undefined` (used to find references to the wrong namespace, C4V-REF-002). `accepts` are the
   * kinds the position takes (default: those of `container`'s reference position): among the
   * declarations of one name at a level, they pick the namespace (`preferredDeclaration`).
   */
  scopeAt(
    container: AstNode,
    referenceType: string | undefined,
    accepts: readonly string[] | undefined = referencePosition(container)?.accepts,
  ): Scope {
    const type = placeType(container, referenceType);
    const levels = scopeLevelsAt(container, referenceType).map(
      (level): Scope =>
        level.kind === "global"
          ? this.globalScope(type)
          : level.kind === "processes" || level.kind === "everyProcess"
            ? this.#processScope(level)
            : level.kind === "header"
              ? new HeaderScope((text) => this.#lineHeader(container, text))
              : new StreamScope(stream(this.#innerLevel(level, type))),
    );
    return levels.length === 0 ? EMPTY_SCOPE : new LevelsScope(levels, accepts);
  }

  /**
   * The levels of `scopeAt(container, referenceType)`, innermost first: the record's fields (inside
   * a field), the system's parts (inside a system block), the department-scoped declarations (inside a department block), then the
   * global index. Each level is in resolution order (file path, then position): a name resolves
   * in the first level that has it, to the description `preferredDeclaration` picks among that
   * level's descriptions of the name. Completion ranks its candidates by these levels.
   */
  scopeLevels(
    container: AstNode,
    referenceType: string | undefined,
  ): readonly (readonly AstNodeDescription[])[] {
    const type = placeType(container, referenceType);
    return scopeLevelsAt(container, referenceType).map((level) =>
      level.kind === "global"
        ? this.globalScope(type).getAllElements().toArray()
        : level.kind === "processes" || level.kind === "everyProcess"
          ? this.#processScope(level).getAllElements().toArray()
          : level.kind === "header"
            ? []
            : this.#innerLevel(level, type),
    );
  }

  /** The global level alone: every declaration of `referenceType` by its full path. */
  globalScope(referenceType: string | undefined): Scope {
    return this.#globalScopes.get(referenceType ?? "", () => {
      const all = this.#indexManager.allElements(referenceType).toArray();
      return new MultiMapScope(all.sort(compareDescriptions));
    });
  }

  /**
   * The header level's lookup (`lineHeader`, spec 1.1): `<line>.<header id>` at `container`, the
   * line resolved as data at the department and global levels of `container`.
   */
  #lineHeader(container: AstNode, text: string): AstNodeDescription | undefined {
    const split = headerText(text);
    if (split === undefined) return undefined;
    // The levels of the path's statement: those of the path without the header level, so a
    // line's path is never itself read as `<line>.<header>` (no recursion over a path's dots).
    const site = container.$container ?? container;
    const line = this.scopeAt(site, "DataElement").getElement(split.line)?.node;
    const statement = lineHeader(line, split.header);
    return statement === undefined
      ? undefined
      : this.#descriptions.createDescription(statement, text);
  }

  /** A level inside the global one, with the declarations of `referenceType` only. */
  #innerLevel(
    level: InnerScopeLevel,
    referenceType: string | undefined,
  ): readonly AstNodeDescription[] {
    const descriptions =
      level.kind === "record" || level.kind === "path"
        ? this.#recordFields(level.kind === "record" ? level.record : level.object)
        : level.kind === "system"
          ? this.#systemParts(level.system)
          : level.kind === "schema"
            ? this.#schemaParts(level.schema)
            : this.#departmentScoped(level.department);
    return descriptions.filter((description) => inNamespaces(description.type, referenceType));
  }

  /** The department-scoped declarations of `department`, named relative to it. */
  #departmentScoped(department: string): readonly AstNodeDescription[] {
    return this.#departmentSymbols.get(department, () =>
      this.#indexManager
        .allElements()
        .filter((description) => (description as C4visualDescription).department === department)
        .toArray()
        .sort(compareDescriptions)
        .flatMap((description) => {
          const name = departmentRelativeName(department, description.name);
          return name === undefined ? [] : [{ ...description, name }];
        }),
    );
  }

  /** The processes by their id: every one, or those one department declares (spec 1.6). */
  #processScope(
    level: Extract<ScopeLevel, { readonly kind: "processes" | "everyProcess" }>,
  ): Scope {
    const all = this.globalScope("Process");
    if (level.kind === "everyProcess") return all;
    const byDepartment = this.#processScopes.get("processes", () => {
      const groups = new Map<string, AstNodeDescription[]>();
      for (const description of all.getAllElements()) {
        const department = (description as C4visualDescription).processOf;
        if (department === undefined) continue;
        const group = groups.get(department);
        if (group === undefined) groups.set(department, [description]);
        else group.push(description);
      }
      return new Map([...groups].map(([id, group]) => [id, new MultiMapScope(group)]));
    });
    return byDepartment.get(level.department) ?? EMPTY_SCOPE;
  }

  /** The fields of an object's record, named by their id. */
  #recordFields(record: RecordObject): AstNodeDescription[] {
    return recordFields(record).map((field) =>
      this.#descriptions.createDescription(field, field.name),
    );
  }

  /** The tables and columns of a schema, named relative to it. */
  #schemaParts(schema: ast.Schema): AstNodeDescription[] {
    return schemaParts(schema).map(({ node, name }) =>
      this.#descriptions.createDescription(node, name),
    );
  }

  /** The parts of a system, named relative to it: modules, containers and their components. */
  #systemParts(system: ast.System): AstNodeDescription[] {
    return systemParts(system).map(({ node, name }) =>
      this.#descriptions.createDescription(node, name),
    );
  }
}

/** `placeReferenceType`, also for the lookup in every namespace (`undefined`). */
function placeType(container: AstNode, referenceType: string | undefined): string | undefined {
  return referenceType === undefined ? undefined : placeReferenceType(container, referenceType);
}

/**
 * The header level (spec 1.1): no listed elements (completion and suggestions do not offer the
 * `<line>.<header>` form), a lookup by text only.
 */
class HeaderScope implements Scope {
  readonly #lookUp: (text: string) => AstNodeDescription | undefined;

  constructor(lookUp: (text: string) => AstNodeDescription | undefined) {
    this.#lookUp = lookUp;
  }

  getElement(name: string): AstNodeDescription | undefined {
    return this.#lookUp(name);
  }

  getElements(name: string): Stream<AstNodeDescription> {
    const found = this.#lookUp(name);
    return stream(found === undefined ? [] : [found]);
  }

  getAllElements(): Stream<AstNodeDescription> {
    return stream([]);
  }
}

/**
 * The levels of a reference's scope, innermost first: a name resolves in the first level that has
 * it, to the declaration `preferredDeclaration` picks among that level's declarations of the name
 * (the first, or the one of a kind the position accepts when the name is in several namespaces).
 */
class LevelsScope implements Scope {
  readonly #levels: readonly Scope[];
  readonly #accepts: readonly string[] | undefined;

  constructor(levels: readonly Scope[], accepts: readonly string[] | undefined) {
    this.#levels = levels;
    this.#accepts = accepts;
  }

  getElement(name: string): AstNodeDescription | undefined {
    for (const level of this.#levels) {
      const found = preferredDeclaration(
        level.getElements(name).toArray(),
        (description) => description.type,
        this.#accepts,
      );
      if (found !== undefined) return found;
    }
    return undefined;
  }

  getElements(name: string): Stream<AstNodeDescription> {
    return stream(this.#levels).flatMap((level) => level.getElements(name));
  }

  getAllElements(): Stream<AstNodeDescription> {
    return stream(this.#levels).flatMap((level) => level.getAllElements());
  }
}

/** By file path, then position: the order of declarations across a workspace. */
function compareDescriptions(a: AstNodeDescription, b: AstNodeDescription): number {
  return compareSourceOrder(
    { file: a.documentUri.path, offset: a.selectionSegment?.offset ?? 0 },
    { file: b.documentUri.path, offset: b.selectionSegment?.offset ?? 0 },
  );
}
