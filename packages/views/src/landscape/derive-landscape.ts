import {
  type AttributeGroup,
  activeProcesses,
  type CompanyModel,
  type DataElement,
  type Department,
  type Diagnostic,
  type ElementKey,
  elementsOfKind,
  type Interface,
  type LandscapeKey,
  type MasterData,
  type ModelElement,
  type OrgKey,
  type Process,
  parseElementKey,
  portfolioValue,
  type Relationship,
  type Site,
  type System,
} from "@c4visual/model";
import { AUDIENCE_PRESETS, type AudiencePreset } from "../audience";
import { compareStrings, sortedUnique } from "../compare";
import { containerOf, containmentChain, isPartOf, partnerOf, systemPartsOf } from "../elements";
import { ViewRequestError } from "../errors";
import { compact, GraphBuilder } from "../graph-builder";
import {
  categoryOf,
  elementStatus,
  type GroupedElement,
  interfaceDetails,
  interfaceStatus,
  isGroupedElement,
  nodeDetails,
} from "../semantics";
import {
  type Emphasis,
  type GroupKind,
  type LandscapeRequest,
  LEADING_DATA_SUMMARY_MIN,
  type NodeCategory,
  type ViewGraph,
  type ViewNodeDetails,
} from "../types";

/**
 * The company landscape (docs/product/views.md, view 1):
 *
 * - **L0 company:** every system, actor and zone (with its assets), grouped; interfaces between
 *   them. No `focus` needed; a given focus is highlighted.
 * - **L1 department** (`focus` = department): the department as the focus group with its roles,
 *   processes and maintained Stammdaten; the systems and modules it, its roles and its process
 *   steps use, its local systems and the leading systems of its data; interfaces between them.
 * - **L1 site** (`focus` = site): systems, zones and assets at the site; interface partners
 *   elsewhere as context.
 * - **L2 system context** (`focus` = system or part): the system, who uses it, its interface
 *   partners and the Stammdaten it leads or consumes (transaction data it creates for Experts).
 *   Once it leads at least `LEADING_DATA_SUMMARY_MIN` master-data objects, the ones it leads are
 *   one summary node, "Führt n Stammdaten-Objekte", with a `consumes` edge to the leading
 *   systems of the groups of them it only consumes.
 * - **L3 system parts** (`focus` = system or part): the system with its modules (functional) or
 *   containers and components (technical), their relationships, users and interface partners
 *   (context).
 */
export function deriveLandscape(
  model: CompanyModel,
  request: LandscapeRequest,
  diagnostics: readonly Diagnostic[],
  options: LandscapeOptions = {},
): ViewGraph {
  return new Landscape(model, request, options).derive(diagnostics);
}

/** Internal options of `deriveLandscape` (not part of the package's API). */
export interface LandscapeOptions {
  /**
   * Whether L2 folds the Stammdaten the system leads into the summary node: `true` folds
   * them once it leads any, `false` never; absent, once it leads `LEADING_DATA_SUMMARY_MIN`
   * objects. The change overlay derives the base with the head's decision, so both fold alike.
   */
  readonly foldLeadingData?: boolean;
}

/** The id of the summary node of the Stammdaten the L2 focus system leads. */
export const LEADING_DATA_SUMMARY_ID = "summary:leadingData";

/** Where the topmost element of a containment chain goes: a group id, or undefined (top level). */
type Place = (element: ModelElement) => string | undefined;

const TOP_LEVEL: Place = () => undefined;

/** One target of a `uses` statement of a department, role or actor. */
interface UsageFact {
  readonly user: ElementKey;
  /** The department of the user (a role's department); absent for actors. */
  readonly department?: OrgKey;
  readonly target: LandscapeKey;
  readonly purpose?: string;
}

class Landscape {
  private readonly model: CompanyModel;
  private readonly request: LandscapeRequest;
  private readonly options: LandscapeOptions;
  private readonly preset: AudiencePreset;
  private readonly graph = new GraphBuilder("landscape");
  private readonly usages: readonly UsageFact[];
  /** System key → departments that use it or its parts. */
  private readonly usedBy: ReadonlyMap<ElementKey, readonly OrgKey[]>;
  /** Interface key → the edge that draws it (findings on interfaces go there). */
  private readonly interfaceEdges = new Map<string, string>();
  /** Data key → the summary node that stands for it: what the L2 focus system leads. */
  private readonly folded = new Map<ElementKey, string>();
  /** Zone node id → number of its assets not drawn. */
  private readonly collapsed = new Map<string, number>();
  /** Edges are added after all nodes, so they attach to the innermost visible node. */
  private readonly pendingEdges: (() => void)[] = [];

  constructor(model: CompanyModel, request: LandscapeRequest, options: LandscapeOptions) {
    this.model = model;
    this.request = request;
    this.options = options;
    this.preset = AUDIENCE_PRESETS[request.audience];
    this.usages = collectUsages(model);
    this.usedBy = usedByIndex(model, this.usages);
  }

  derive(diagnostics: readonly Diagnostic[]): ViewGraph {
    switch (this.request.level) {
      case "L0":
        this.company();
        break;
      case "L1":
        this.unit();
        break;
      case "L2":
        this.systemContext();
        break;
      case "L3":
        this.systemParts();
        break;
    }
    for (const addEdges of this.pendingEdges) addEdges();
    for (const [zone, count] of this.collapsed) {
      this.graph.addBadge({
        id: `badge:${zone}:collapsed`,
        kind: "collapsed",
        target: zone,
        elementKind: "asset",
        count,
        label: { key: "views.badge.collapsed.asset", params: { count } },
      });
    }
    return this.graph.build({
      diagnostics,
      resolve: (target) => this.interfaceEdges.get(target) ?? this.resolve(target),
      summarizeFindings: this.preset.summarizeFindings,
      findingDetails: !this.preset.technicalDetails && !this.preset.summarizeFindings,
    });
  }

  // -------------------------------------------------------------------------------------------
  // Levels

  /** L0: the whole landscape. Departments' usage is node data (`usedBy`), actors' are edges. */
  private company(): void {
    const focus = this.optionalFocus();
    this.addLandscape(() => true);
    for (const usage of this.usages) {
      if (usage.department === undefined) this.later(() => this.usesEdge(usage));
    }
    this.later(() => this.connectInterfaces());
    if (focus !== undefined) {
      const id = this.resolve(focus.key);
      if (id !== undefined) this.graph.emphasize(id, "focus");
    }
  }

  /** L1: a department or a site. */
  private unit(): void {
    const focus = this.requiredFocus();
    if (focus.kind === "department") this.department(focus);
    else if (focus.kind === "site") this.site(focus);
    else throw new ViewRequestError("focusKind", focus.key);
  }

  private department(department: Department): void {
    const group = this.departmentGroup(department.key, "focus");
    const inGroup: Place = () => group;

    if (this.preset.showRoles) {
      for (const role of elementsOfKind(this.model, "role")) {
        if (role.department === department.key) this.add(role.key, undefined, inGroup);
      }
    }
    // An archived process (`lifecycle end_of_life`, #272) leaves the department's view.
    const processes = activeProcesses(this.model).filter(
      (process) => process.department === department.key,
    );
    for (const process of processes) this.add(process.key, undefined, inGroup);

    for (const system of elementsOfKind(this.model, "system")) {
      const local = system.provenance.local && system.provenance.department === department.key;
      if (local && this.passes(system.key)) this.add(system.key);
    }
    const usages = this.usages.filter((usage) => usage.department === department.key);
    for (const usage of usages) {
      if (this.passes(usage.target)) this.add(usage.target);
      this.later(() => this.usesEdge(usage));
    }
    for (const process of processes) {
      for (const step of process.steps) {
        const system = step.system;
        if (system === undefined) continue;
        if (this.passes(system)) this.add(system);
        this.later(() => this.processEdge(process, system));
      }
    }

    const maintained = elementsOfKind(this.model, "masterData", "attributeGroup").filter((data) =>
      data.maintainedBy.includes(department.key),
    );
    for (const data of maintained) {
      const node = this.addData(data, inGroup);
      for (const leading of data.leadingSystems) {
        if (this.passes(leading)) this.add(leading);
        this.later(() => this.dataEdge("leading", data, node, leading));
      }
    }
    this.later(() => this.connectInterfaces());
  }

  private site(site: Site): void {
    if (this.request.grouping === "site") this.siteGroup(site.key, "focus");
    this.addLandscape((element) => this.sitesOf(element).includes(site.key));
    const content = new Set(this.graph.nodeIds());
    const touches = (key: ElementKey) => {
      const id = this.resolve(key);
      return id !== undefined && content.has(id);
    };
    this.addPartners(touches, "context");
    this.later(() => this.connectInterfaces(touches));
  }

  /** L2: one system, its users, interface partners and data. */
  private systemContext(): void {
    const system = this.focusSystem();
    this.add(system.key, "focus");
    const touches = (key: ElementKey) => isPartOf(this.model, key, system.key);
    this.addUsers(touches);
    this.addPartners(touches, undefined);

    const data = elementsOfKind(this.model, "masterData", "attributeGroup");
    const summary = this.leadingSummary(system, data, touches);
    for (const element of data) {
      const leads = element.leadingSystems.filter(touches);
      const consumes = element.consumers.filter(touches);
      if (leads.length === 0 && consumes.length === 0) continue;
      if (summary?.folds(element)) {
        // One `leading` edge from the summary for everything it folds.
        for (const key of leads)
          this.later(() => this.dataEdge("leading", element, summary.id, key));
        continue;
      }
      const sources = summary?.consumedFrom(element) ?? [];
      if (summary !== undefined && sources.length > 0) {
        // A group of a folded object that it only consumes: no card of its own, one `consumes`
        // edge between the summary and each system leading it, the data flowing to it.
        for (const key of sources) {
          this.add(key);
          this.later(() => this.dataEdge("consumes", element, summary.id, key, true));
        }
        continue;
      }
      const node = this.addData(element, TOP_LEVEL);
      for (const key of leads) this.later(() => this.dataEdge("leading", element, node, key));
      for (const key of consumes) this.later(() => this.dataEdge("consumes", element, node, key));
    }
    if (this.preset.showTransactionData) {
      for (const data of elementsOfKind(this.model, "transactionData")) {
        const origin = data.origin;
        if (origin === undefined || !touches(origin)) continue;
        const node = this.addData(data, TOP_LEVEL);
        this.later(() => this.dataEdge("origin", data, node, origin));
      }
    }
    this.later(() => this.connectInterfaces(touches));
  }

  /**
   * The Stammdaten the L2 focus system leads as one node, once they are at least
   * `LEADING_DATA_SUMMARY_MIN` master-data objects (of which it leads the object or one of its
   * groups): it folds the objects and groups it leads and the objects of the groups it leads
   * (`folds`); their `leading` edges are its one `leading` edge. A group of those objects that it only consumes is no card of its own but
   * a `consumes` edge between the summary and each system leading it (`consumedFrom`), from that
   * system to the summary like every `consumes` edge runs to the consumer; without a drawn leading
   * system the group keeps its card. Findings on the objects and any of their groups attach to it
   * (`resolve`). Undefined when the system leads fewer objects: each is drawn as before
   * (`options.foldLeadingData` overrides the threshold).
   */
  private leadingSummary(
    system: System,
    data: readonly (MasterData | AttributeGroup)[],
    touches: (key: ElementKey) => boolean,
  ):
    | {
        readonly id: string;
        readonly folds: (data: MasterData | AttributeGroup) => boolean;
        readonly consumedFrom: (data: MasterData | AttributeGroup) => readonly LandscapeKey[];
      }
    | undefined {
    const objectOf = (element: DataElement) =>
      element.kind === "attributeGroup" ? element.parent : element.key;
    const led = data.filter((element) => element.leadingSystems.some(touches));
    const objects = new Set(led.map(objectOf));
    const fold = this.options.foldLeadingData;
    const minimum =
      fold === undefined ? LEADING_DATA_SUMMARY_MIN : fold ? 1 : Number.POSITIVE_INFINITY;
    if (objects.size < minimum) return undefined;
    const elements = sortedUnique(led.map((element) => element.key));
    // An object it leads a group of is folded too, also when it consumes the object itself
    // (object-level `consumers`, spec §8): it has no leading system, so no card and no edge.
    const folds = (element: MasterData | AttributeGroup) =>
      elements.includes(element.key) || (element.kind === "masterData" && objects.has(element.key));
    const consumedFrom = (element: MasterData | AttributeGroup) =>
      objects.has(objectOf(element)) && !folds(element) && element.consumers.some(touches)
        ? element.leadingSystems.filter((key) => !touches(key) && this.passes(key))
        : [];
    const id = LEADING_DATA_SUMMARY_ID;
    this.graph.addNode({
      id,
      element: system.key,
      kind: "masterData",
      label: "",
      status: [],
      details: {},
      summary: {
        kind: "leadingData",
        label: { key: "views.landscape.summary.leadingData", params: { count: objects.size } },
        elements,
      },
    });
    for (const key of [...objects, ...elements]) this.folded.set(key, id);
    return { id, folds, consumedFrom };
  }

  /** L3: one system with its parts. */
  private systemParts(): void {
    const system = this.focusSystem();
    this.add(system.key, "focus");
    const parts = this.request.parts ?? this.preset.defaultParts;
    for (const part of systemPartsOf(this.model, system.key, parts)) this.add(part.key);
    for (const relationship of system.relationships) {
      this.later(() => this.relationshipEdge(relationship));
    }
    const touches = (key: ElementKey) => isPartOf(this.model, key, system.key);
    this.addUsers(touches);
    this.addPartners(touches, "context");
    this.later(() => this.connectInterfaces(touches));
  }

  // -------------------------------------------------------------------------------------------
  // Focus

  private optionalFocus(): ModelElement | undefined {
    return this.request.focus === undefined ? undefined : this.requiredFocus();
  }

  private requiredFocus(): ModelElement {
    const key = this.request.focus;
    if (key === undefined) throw new ViewRequestError("focusRequired");
    const element = this.model.elements[key];
    if (element === undefined) throw new ViewRequestError("focusNotFound", key);
    return element;
  }

  /** The focus system; a module, container or component stands for its system. */
  private focusSystem(): System {
    const focus = this.requiredFocus();
    const system = containmentChain(this.model, focus.key).find(
      (element): element is System => element.kind === "system",
    );
    if (system === undefined) throw new ViewRequestError("focusKind", focus.key);
    return system;
  }

  // -------------------------------------------------------------------------------------------
  // Content

  /** Systems, actors, zones and assets matching `where` and the filters. */
  private addLandscape(where: (element: GroupedElement) => boolean): void {
    for (const element of elementsOfKind(this.model, "system", "actor", "zone")) {
      if (where(element) && this.passes(element.key)) this.add(element.key);
    }
    for (const asset of elementsOfKind(this.model, "asset")) {
      if (!where(asset) || !this.passes(asset.key)) continue;
      const zone = asset.zone;
      // Collapsed zones never draw an asset: a passing asset draws its zone (as it would as the
      // asset's container) and is counted there, whether the zone itself passed or not.
      if (
        zone !== undefined &&
        this.model.elements[zone]?.kind === "zone" &&
        this.preset.collapseZones &&
        this.add(zone) !== undefined
      ) {
        this.collapsed.set(zone, (this.collapsed.get(zone) ?? 0) + 1);
      } else {
        this.add(asset.key);
      }
    }
  }

  /** Departments, roles and actors using the elements `touches` accepts, with `uses` edges. */
  private addUsers(touches: (key: ElementKey) => boolean): void {
    for (const usage of this.usages) {
      if (!touches(usage.target)) continue;
      const user = this.model.elements[usage.user];
      if (user === undefined) continue;
      if (user.kind === "role") {
        const group = this.departmentGroup(user.department);
        if (this.preset.showRoles) this.add(user.key, undefined, () => group);
      } else if (user.kind === "department") {
        this.departmentGroup(user.key);
      } else if (this.passes(user.key)) {
        this.add(user.key);
      }
      this.later(() => this.usesEdge(usage));
    }
  }

  /**
   * For interfaces with exactly one endpoint accepted by `touches`: draws the other endpoint (a
   * part as its system) if it passes the filters.
   */
  private addPartners(touches: (key: ElementKey) => boolean, emphasis: Emphasis | undefined): void {
    for (const iface of elementsOfKind(this.model, "interface")) {
      if (!this.passesOrigin(iface)) continue;
      const source = touches(iface.source);
      if (source === touches(iface.target)) continue;
      const partner = partnerOf(this.model, source ? iface.target : iface.source);
      if (partner !== undefined && this.passes(partner.key)) this.add(partner.key, emphasis);
    }
  }

  /** The node of a data element: its master-data object when attribute groups are folded. */
  private addData(data: DataElement, place: Place): string {
    const key =
      data.kind === "attributeGroup" && this.preset.foldAttributeGroups ? data.parent : data.key;
    return this.add(key, undefined, place) ?? key;
  }

  /**
   * Adds the element's node and the nodes of its containers (system of a module, zone of an
   * asset, …). The topmost one goes where `place` says. Returns the node id.
   */
  private add(
    key: ElementKey,
    emphasis?: Emphasis,
    place: Place = this.byGrouping,
    visiting: ReadonlySet<ElementKey> = new Set(),
  ): string | undefined {
    const element = this.model.elements[key];
    if (element === undefined || visiting.has(key)) return undefined;
    const containerKey = containerOf(element);
    const container = containerKey === undefined ? undefined : this.model.elements[containerKey];
    const parent =
      container === undefined
        ? place(element)
        : this.add(
            container.key,
            emphasis === "focus" ? undefined : emphasis,
            place,
            new Set([...visiting, key]),
          );
    if (this.graph.hasNode(key)) {
      this.graph.emphasize(key, emphasis);
      return key;
    }
    this.graph.addNode(
      compact({
        id: key,
        element: key,
        kind: element.kind,
        label: element.name,
        parent,
        category: categoryOf(this.model, element),
        status: elementStatus(element),
        emphasis,
        details: this.nodeDetails(element),
      }),
    );
    return key;
  }

  private nodeDetails(element: ModelElement): ViewNodeDetails {
    const details = nodeDetails(element, this.preset);
    const usedBy = element.kind === "system" ? (this.usedBy.get(element.key) ?? []) : [];
    return usedBy.length > 0 ? { ...details, usedBy } : details;
  }

  // -------------------------------------------------------------------------------------------
  // Groups

  /** Places systems, actors, zones and top-level assets by the request's grouping. */
  private readonly byGrouping: Place = (element) =>
    isGroupedElement(element) ? this.groupOf(element) : undefined;

  private groupOf(element: GroupedElement): string {
    if (element.kind === "actor" || (element.kind === "system" && element.external)) {
      return this.syntheticGroup("external", "external");
    }
    switch (this.request.grouping) {
      case "department":
        if (element.kind !== "system") return this.levelGroup("ot");
        return element.owner === undefined
          ? this.syntheticGroup("unowned")
          : this.departmentGroup(element.owner);
      case "site": {
        const [site, ...more] = this.sitesOf(element);
        return site !== undefined && more.length === 0
          ? this.siteGroup(site)
          : this.syntheticGroup("companyWide");
      }
      case "isa95":
        return this.levelGroup(categoryOf(this.model, element) ?? "ot");
    }
  }

  /** Declared sites: of a system, of a zone, of an asset's zone. */
  private sitesOf(element: GroupedElement): readonly OrgKey[] {
    switch (element.kind) {
      case "system":
        return element.sites;
      case "zone":
        return element.site === undefined ? [] : [element.site];
      case "asset": {
        const zone = element.zone === undefined ? undefined : this.model.elements[element.zone];
        return zone?.kind === "zone" ? this.sitesOf(zone) : [];
      }
      case "actor":
        return [];
    }
  }

  private departmentGroup(key: OrgKey, emphasis?: Emphasis): string {
    return this.orgGroup("department", key, emphasis);
  }

  private siteGroup(key: OrgKey, emphasis?: Emphasis): string {
    return this.orgGroup("site", key, emphasis);
  }

  private orgGroup(kind: "department" | "site", key: OrgKey, emphasis?: Emphasis): string {
    const name = this.model.elements[key]?.name ?? parseElementKey(key)?.path ?? key;
    return this.graph.ensureGroup(
      compact({ id: `group:${key}`, kind, element: key, label: { text: name }, emphasis }),
    );
  }

  private levelGroup(category: NodeCategory): string {
    const band = category === "external" ? "ot" : category;
    return this.graph.ensureGroup({
      id: `group:level:${band}`,
      kind: "level",
      category: band,
      label: { key: `views.landscape.group.level.${band}` },
    });
  }

  private syntheticGroup(
    kind: Exclude<GroupKind, "department" | "site" | "level">,
    category?: NodeCategory,
  ): string {
    return this.graph.ensureGroup(
      compact({
        id: `group:${kind}`,
        kind,
        category,
        label: { key: `views.landscape.group.${kind}` },
      }),
    );
  }

  // -------------------------------------------------------------------------------------------
  // Edges

  private later(addEdges: () => void): void {
    this.pendingEdges.push(addEdges);
  }

  /** Interfaces between drawn nodes; with `touches`, only those with an endpoint it accepts. */
  private connectInterfaces(touches?: (key: ElementKey) => boolean): void {
    for (const iface of elementsOfKind(this.model, "interface")) {
      if (!this.passesOrigin(iface)) continue;
      if (touches !== undefined && !touches(iface.source) && !touches(iface.target)) continue;
      const source = this.resolve(iface.source);
      const target = this.resolve(iface.target);
      if (source === undefined || target === undefined || source === target) continue;
      this.interfaceEdge(iface, source, target);
    }
  }

  private interfaceEdge(iface: Interface, source: string, target: string): void {
    const [first, second] = [source, target].sort(compareStrings);
    const id = this.preset.aggregateInterfaces
      ? `edge:interface:${first}|${second}`
      : `edge:${iface.key}`;
    this.graph.addEdge({
      id,
      kind: "interface",
      source,
      target,
      elements: [iface.key],
      bidirectional: iface.bidirectional,
      status: interfaceStatus(iface),
      label: { text: iface.name },
      aggregateLabelKey: "views.landscape.edge.interfaces",
      details: interfaceDetails(iface, this.preset),
    });
    this.interfaceEdges.set(iface.key, id);
  }

  private usesEdge(usage: UsageFact): void {
    const source = this.resolve(usage.user);
    const target = this.resolve(usage.target);
    if (source === undefined || target === undefined || source === target) return;
    const purpose = this.preset.businessDetails ? usage.purpose : undefined;
    this.graph.addEdge({
      id: `edge:uses:${source}|${target}`,
      kind: "uses",
      source,
      target,
      elements: [usage.user, usage.target],
      label: purpose === undefined ? undefined : { text: purpose },
      details: purpose === undefined ? undefined : { purposes: [purpose] },
    });
  }

  private processEdge(process: Process, system: LandscapeKey): void {
    const source = this.resolve(process.key);
    const target = this.resolve(system);
    if (source === undefined || target === undefined || source === target) return;
    this.graph.addEdge({
      id: `edge:process:${source}|${target}`,
      kind: "process",
      source,
      target,
      elements: [process.key, system],
    });
  }

  /**
   * An edge between a data node and a system, from the node; `fromSystem` turns it around (the
   * summary's `consumes` edge: the data flows from the leading system to the summary,
   * which stands for the focus system's Stammdaten, as a `consumes` edge's arrow shows).
   */
  private dataEdge(
    kind: "leading" | "consumes" | "origin",
    data: DataElement,
    node: string,
    system: LandscapeKey,
    fromSystem = false,
  ): void {
    const other = this.resolve(system);
    if (other === undefined || other === node) return;
    const [source, target] = fromSystem ? [other, node] : [node, other];
    this.graph.addEdge({
      id: `edge:${kind}:${source}|${target}`,
      kind,
      source,
      target,
      elements: [data.key, system],
    });
  }

  private relationshipEdge(relationship: Relationship): void {
    const source = this.resolve(relationship.source);
    const target = this.resolve(relationship.target);
    if (source === undefined || target === undefined || source === target) return;
    const technology = this.preset.technicalDetails ? relationship.technology : undefined;
    this.graph.addEdge({
      id: `edge:relationship:${source}|${target}`,
      kind: "relationship",
      source,
      target,
      elements: [relationship.source, relationship.target],
      label: relationship.label === undefined ? undefined : { text: relationship.label },
      details: technology === undefined ? undefined : { technology },
    });
  }

  // -------------------------------------------------------------------------------------------
  // Resolution and filters

  /**
   * The node or group that represents `key`: its own node, else the summary node that folds it or
   * its master-data object (L2), else the nearest visible container (system of a module,
   * zone of an asset, master-data object of a folded group) or the group of a role's or process's
   * department.
   */
  private resolve(key: ElementKey): string | undefined {
    if (this.graph.hasNode(key)) return key;
    const element = this.model.elements[key];
    const object = element?.kind === "attributeGroup" ? element.parent : undefined;
    const summary = this.folded.get(key) ?? (object && this.folded.get(object));
    return summary ?? this.graph.resolve(this.model, key);
  }

  /**
   * Whether the request's filters keep the element. Parts are judged by their system; elements
   * outside the landscape (org, data, processes) are always kept; dangling keys never.
   */
  private passes(key: ElementKey): boolean {
    const chain = containmentChain(this.model, key);
    const element = chain.find(isGroupedElement);
    if (element === undefined) return chain.length > 0;
    // A neighbourhood's selected centre survives filters just like an explicit focus. Parts
    // resolve to their drawn containing system/zone; neighbours still pass every filter.
    const around = this.request.around;
    if (
      around !== undefined &&
      containmentChain(this.model, around).some((item) => item.key === element.key)
    )
      return true;
    const filters = this.request.filters;
    if (!this.passesOrigin(element)) return false;
    const tags = filters.tags ?? [];
    if (tags.length > 0 && !element.tags.some((tag) => tags.includes(tag))) return false;
    const sites = filters.sites ?? [];
    const declared = this.sitesOf(element);
    if (sites.length > 0 && declared.length > 0 && !declared.some((s) => sites.includes(s))) {
      return false;
    }
    if (element.kind !== "system") return true;
    const categories = filters.systemCategories ?? [];
    if (
      categories.length > 0 &&
      (element.category === undefined || !categories.includes(element.category))
    ) {
      return false;
    }
    for (const [key, wanted] of [
      ["lifecycle", filters.lifecycles ?? []],
      ["criticality", filters.criticalities ?? []],
    ] as const) {
      if (wanted.length === 0) continue;
      const value = portfolioValue(this.model, element, key);
      if (value === undefined || !wanted.includes(value)) return false;
    }
    const departments = filters.departments ?? [];
    if (departments.length > 0) {
      const involved = [...(this.usedBy.get(element.key) ?? []), ...defined([element.owner])];
      if (!involved.some((department) => departments.includes(department))) return false;
    }
    return true;
  }

  private passesOrigin(element: ModelElement): boolean {
    const origin = this.request.filters.origin;
    if (origin === "catalog") return !element.provenance.local;
    if (origin === "local") return element.provenance.local;
    return true;
  }
}

function collectUsages(model: CompanyModel): UsageFact[] {
  const usages: UsageFact[] = [];
  for (const department of elementsOfKind(model, "department")) {
    for (const usage of department.uses) {
      usages.push(compact({ user: department.key, department: department.key, ...usage }));
    }
  }
  for (const role of elementsOfKind(model, "role")) {
    for (const usage of role.uses) {
      usages.push(compact({ user: role.key, department: role.department, ...usage }));
    }
  }
  for (const actor of elementsOfKind(model, "actor")) {
    for (const usage of actor.uses) usages.push(compact({ user: actor.key, ...usage }));
  }
  return usages;
}

function usedByIndex(model: CompanyModel, usages: readonly UsageFact[]): Map<ElementKey, OrgKey[]> {
  const index = new Map<ElementKey, OrgKey[]>();
  for (const usage of usages) {
    if (usage.department === undefined) continue;
    const system = containmentChain(model, usage.target).find((e) => e.kind === "system");
    if (system === undefined) continue;
    index.set(system.key, sortedUnique([...(index.get(system.key) ?? []), usage.department]));
  }
  return index;
}

function defined<T>(values: readonly (T | undefined)[]): T[] {
  return values.filter((value): value is T => value !== undefined);
}
