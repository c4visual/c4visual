/**
 * View requests and view graphs: the contract between `views`, the API (`api-contract`) and the
 * renderer (`diagram-ui`). A `ViewGraph` carries **semantics, never colors**: nodes, edges and
 * groups say what something is (`category`, `status`, `emphasis`, `severity`), and the UI maps
 * those values to design tokens. The vocabulary is listed in `packages/views/CLAUDE.md`.
 */

import type {
  AssetKind,
  CapabilityKey,
  CompanyModel,
  CoverageStatus,
  DataKey,
  Diagnostic,
  DiagnosticCode,
  ElementKey,
  ElementKind,
  InterfaceKey,
  IsaLevel,
  LandscapeKey,
  LineageMatrixCell,
  MatrixCellKind,
  ModelDiff,
  OrgKey,
  PerformerKey,
  ProcessCategory,
  ProcessKey,
  ProcessRuleContext,
  Severity,
  StageKey,
  StepSequences,
  Trigger,
  ValueStreamKey,
} from "@c4visual/model";

// ---------------------------------------------------------------------------------------------
// Request

/**
 * Presentation presets of docs/product/views.md. They decide what a view shows, never what a user
 * may see: authorization is server-side (ADR-0008). Spelled like the i18n keys (`audience.keyUser`).
 */
export const AUDIENCES = ["management", "keyUser", "expert"] as const;
export type Audience = (typeof AUDIENCES)[number];

/** Landscape drill-down: L0 company → L1 department or site → L2 system context → L3 parts. */
export const LANDSCAPE_LEVELS = ["L0", "L1", "L2", "L3"] as const;
export type LandscapeLevel = (typeof LANDSCAPE_LEVELS)[number];

/**
 * How landscape elements are grouped: by owning department, by site, or in ISA-95 bands
 * (level 4 / level 3 / levels 2–0, plus the external group).
 */
export const LANDSCAPE_GROUPINGS = ["department", "site", "isa95"] as const;
export type LandscapeGrouping = (typeof LANDSCAPE_GROUPINGS)[number];

/** L3 shows a system's modules (functional) or its containers and components (technical). */
export const SYSTEM_PARTS = ["functional", "technical"] as const;
export type SystemParts = (typeof SYSTEM_PARTS)[number];

/**
 * Narrows the landscape (systems, actors, zones, assets, interfaces). Absent or empty fields don't
 * filter. The focus element is always shown; org content (departments, roles, processes, data)
 * is not filtered.
 */
export interface ViewFilters {
  /** Systems at one of these sites (or without a declared site), zones and their assets there. */
  readonly sites?: readonly OrgKey[];
  /** Systems owned by one of these departments or used by them or their roles. */
  readonly departments?: readonly OrgKey[];
  /** Systems of these categories (`erp`, `mes`, …). Other kinds are not affected. */
  readonly systemCategories?: readonly string[];
  /** Landscape elements with at least one of these tags. */
  readonly tags?: readonly string[];
  /** `catalog`: hide `local` elements and interfaces; `local`: show only those. */
  readonly origin?: "catalog" | "local";
  /**
   * Systems whose well-known property `lifecycle` is one of these (`portfolioValue`: the built-in
   * value, aliases resolved, or the workspace's own word). A system without the property does not
   * pass. Other kinds are not affected.
   */
  readonly lifecycles?: readonly string[];
  /** Systems whose well-known property `criticality` is one of these, as `lifecycles`. */
  readonly criticalities?: readonly string[];
}

interface ViewRequestBase {
  /**
   * The element the view centres on. Landscape: optional at L0 (highlighted), a department or site
   * at L1, a system (or one of its parts) at L2 and L3. Process journey: the process (required).
   * Stammdaten map: optional, a master-data object or one of its groups (= its object). Capability
   * heatmap: optional, a capability (its subtree is shown). Data model: optional, a record
   * (transaction data): its star.
   */
  readonly focus?: ElementKey;
  readonly audience: Audience;
  /** Narrows the landscape only; the other view types ignore it. */
  readonly filters: ViewFilters;
  /**
   * The git ref whose compiled model the view is derived from (`main`, `scenario/…`,
   * `snapshot/…`). `deriveView` does not read it: the caller passes that ref's model. It belongs to
   * the request so that a request identifies a view completely (URLs, caches).
   */
  readonly ref: string;
}

/**
 * Which groups of a landscape are drawn collapsed: `all` every group that can collapse,
 * a list the groups with these ids (`ViewGroup.id`; ids the view lacks are ignored), `auto` the
 * audience's default: at L0 every group for Management (the overview), for Key users and Experts
 * every group once the landscape has more than `COLLAPSE_AUTO_MAX_CARDS` cards, else none; at
 * L1–L3 every group but the focus's once its cards and the lanes that would collapse are more than
 * that limit (readable at company size, 2026-11-17), else none. With a filter set, Management too
 * sees an L0 of up to that many cards expanded.
 */
export type CollapsedGroups = "auto" | "all" | readonly string[];

/**
 * With `collapsed: "auto"`, Key users and Experts see an L0 of up to this many cards expanded, and
 * so does Management once a filter is set; a context (L1–L3) of up to this many cards and
 * collapsible lanes starts expanded for every audience.
 */
export const COLLAPSE_AUTO_MAX_CARDS = 40;

export interface LandscapeRequest extends ViewRequestBase {
  readonly type: "landscape";
  readonly level: LandscapeLevel;
  readonly grouping: LandscapeGrouping;
  /** L3 only. Default: `technical` for Experts, `functional` otherwise. */
  readonly parts?: SystemParts;
  /** The groups drawn collapsed. Absent: none. */
  readonly collapsed?: CollapsedGroups;
  /** Keep this card and its one- or two-edge neighbourhood before groups collapse. */
  readonly around?: ElementKey;
  /** Default one; meaningful only with `around`. */
  readonly steps?: 1 | 2;
  /** Default standard; property reuses the heatmap's graded semantic steps. */
  readonly colorBy?: "standard" | "property";
  readonly property?: string;
}

/**
 * The systems and interfaces a process touches, numbered in step order (`focus` = the process).
 * The step order comes from `ViewContext.stepSequences` (BPMN), else the written order.
 */
export interface ProcessJourneyRequest extends ViewRequestBase {
  readonly type: "processJourney";
}

/**
 * Who leads which master data and where it flows: the object graph of the `focus` object (of all
 * objects without a focus), plus the Datenhoheitsmatrix of every object (`ViewGraph.matrix`).
 */
export interface MasterDataMapRequest extends ViewRequestBase {
  readonly type: "masterDataMap";
}

/**
 * What a capability tile is coloured by: `coverage` (gap, one system, several systems), `local`
 * (share of local systems among the supporting systems), `property` (a property of the
 * capability itself, e.g. `criticality`) or `systemProperty` (a property of its supporting
 * systems, e.g. `lifecycle`: their common value, "mixed" or "not set").
 */
export const HEATMAP_COLOR_BY = ["coverage", "local", "property", "systemProperty"] as const;
export type HeatmapColorBy = (typeof HEATMAP_COLOR_BY)[number];

/** The capability map as nested tiles (`focus`: optional, a capability and its subtree). */
export interface CapabilityHeatmapRequest extends ViewRequestBase {
  readonly type: "capabilityHeatmap";
  /** Default `coverage`. */
  readonly colorBy?: HeatmapColorBy;
  /**
   * The property key for `colorBy: "property"` and `"systemProperty"` (required then), e.g.
   * `criticality` or `lifecycle`.
   */
  readonly property?: string;
}

/**
 * What the data model diagram's cards are coloured by („Einfärben nach“): `standard` (no
 * colouring) or `leadingSystem`, a record's origin and a Stammdaten object's leading system
 * (`ViewGraph.propertyColoring` with the property `DATA_MODEL_COLOR_PROPERTY`), coloured by the
 * colour profiles (ADR-0039).
 */
export const DATA_MODEL_COLOR_BY = ["standard", "leadingSystem"] as const;
export type DataModelColorBy = (typeof DATA_MODEL_COLOR_BY)[number];

/**
 * The key a colour profile files the data model's colours under (ADR-0039: property key → value
 * → palette colour): the values are system keys. A property key is `lower_snake_case`, so no
 * declared property shares it.
 */
export const DATA_MODEL_COLOR_PROPERTY = "leadingSystem";

/**
 * The data model diagram, derived from the business model (`semanticModel`): the
 * records (transaction data with fields) grouped by the department whose steps write them
 * most often (a tie: the first by process key and step order), and the Stammdaten they reach, or with a `focus` (a record) that record's star.
 */
export interface DataModelRequest extends ViewRequestBase {
  readonly type: "dataModel";
  /** Default `standard`. */
  readonly colorBy?: DataModelColorBy;
  /** `false`: a record's star without its KPIs, for a company that has switched them off (ADR-0055). */
  readonly measures?: boolean;
}

/**
 * What the lineage diagram's cards are coloured by („Einfärben nach“): `standard` (no
 * colouring) or `system`, a table by its system and a report by the system it runs on
 * (`ViewGraph.propertyColoring` with the data model's property `DATA_MODEL_COLOR_PROPERTY`, so a
 * colour profile colours a system once for both diagrams, ADR-0039); KPIs stay plain.
 */
export const LINEAGE_COLOR_BY = ["standard", "system"] as const;
export type LineageColorBy = (typeof LINEAGE_COLOR_BY)[number];

/**
 * The lineage diagram: where the numbers of a KPI or a report come from, in
 * four lanes left to right, Quelltabellen → DWH-Tabellen → Kennzahlen → Berichte, derived from
 * the physical layer of the business model (`semanticModel(model).physical`) and the
 * join paths (`joinPaths`). `focus` (required): a KPI (`measure:…`) or a report
 * (`report:…`).
 */
export interface LineageRequest extends ViewRequestBase {
  readonly type: "lineage";
  /** Default `standard`. */
  readonly colorBy?: LineageColorBy;
  /**
   * The KPIs of the focus not yet traced to a source as one card each instead of the one
   * collapsed card („n Kennzahlen noch nicht bis zur Quelle belegt“). Default: collapsed.
   */
  readonly expandUntraced?: boolean;
}

/**
 * What the process map's cards are coloured by („Einfärben nach“, #402): `standard` (no
 * colouring), `reviewStatus` (the process's `review_status`: Entwurf, In Abstimmung, Abgestimmt,
 * Überarbeitung nötig, „ohne Status“), `lifecycle` (the process's `lifecycle`) or `department`
 * (the process's department). The colours come from the colour profiles (ADR-0039), filed under
 * `PROCESS_MAP_COLOR_PROPERTIES`.
 */
export const PROCESS_MAP_COLOR_BY = [
  "standard",
  "reviewStatus",
  "lifecycle",
  "department",
] as const;
export type ProcessMapColorBy = (typeof PROCESS_MAP_COLOR_BY)[number];

/**
 * The key a colour profile files the process map's department colours under (ADR-0039: property
 * key → value → palette colour): the values are department keys (`org:<id>`). Not
 * `lower_snake_case`, so no declared property shares it.
 */
export const PROCESS_MAP_DEPARTMENT_PROPERTY = "processDepartment";

/** The property each process map colouring is filed under in a colour profile (ADR-0039). */
export const PROCESS_MAP_COLOR_PROPERTIES = {
  reviewStatus: "review_status",
  lifecycle: "lifecycle",
  department: PROCESS_MAP_DEPARTMENT_PROPERTY,
} as const satisfies Readonly<Record<Exclude<ProcessMapColorBy, "standard">, string>>;

/**
 * The process map (ADR-0043 §9, spec 1.3): the stages of one value stream as columns, the
 * departments with processes on it as rows (sub-departments under their parent), the processes
 * in the cells; management and support processes in bands above and below, core processes
 * placed on no value stream in a row „Nicht zugeordnet“. `focus` is not read. Without any value
 * stream in the workspace the graph is empty (`ViewProcessMap.valueStream` absent).
 */
export interface ProcessMapRequest extends ViewRequestBase {
  readonly type: "processMap";
  /** The value stream (`valueStream:<id>`); default the first (`valueStreamsInOrder`). */
  readonly valueStream?: ValueStreamKey;
  /** A department (`org:<id>`): it and its sub-departments (`partOf`). Default: all. */
  readonly area?: OrgKey;
  /**
   * A stage of the value stream: the cards on it are the focus, every other card and band is
   * context (drawn faded). Default: none.
   */
  readonly stage?: StageKey;
  /**
   * The hand-off hints (C4V-VS-004) as relations and edges. Default on; Management never sees
   * them (`AudiencePreset.summarizeFindings`, the calm overview).
   */
  readonly hints?: boolean;
  /**
   * „Einfärben nach“ (#402): the cards' `propertyFacet` and the graph's `propertyColoring`.
   * Default `standard` (no colouring).
   */
  readonly colorBy?: ProcessMapColorBy;
}

/** One variant per view type of docs/product/views.md. */
export type ViewRequest =
  | LandscapeRequest
  | ProcessJourneyRequest
  | MasterDataMapRequest
  | CapabilityHeatmapRequest
  | DataModelRequest
  | LineageRequest
  | ProcessMapRequest;

export type ViewType = ViewRequest["type"];

export const VIEW_TYPES = [
  "landscape",
  "processJourney",
  "masterDataMap",
  "capabilityHeatmap",
  "dataModel",
  "lineage",
  "processMap",
] as const satisfies readonly ViewType[];

/**
 * What `deriveView` needs beyond the model and the diagnostics: the BPMN step order per process
 * (`stepSequences`, computed by `bpmn`), the same context the process rules get. Processes
 * without a sequence use their written step order. `changes` turns the landscape, the process
 * journey and the Stammdaten map into a comparison (the change overlay); the
 * capability heatmap ignores it.
 */
export interface ViewContext extends ProcessRuleContext {
  readonly changes?: ViewChanges;
}

/**
 * A comparison for the change overlay: the semantic diff from `base` to the model `deriveView`
 * gets (`diff` of `@c4visual/model`, as `GET /api/v1/compare` returns it, renames included), and
 * the base's compiled model, where removed elements stood. `stepSequences`: the base's BPMN step
 * order per process (as `ViewContext.stepSequences` for the model), which the base's process
 * journey follows; without it, the base's processes run in their written step order.
 */
export interface ViewChanges {
  readonly diff: ModelDiff;
  readonly base: CompanyModel;
  readonly stepSequences?: StepSequences;
}

// ---------------------------------------------------------------------------------------------
// Semantic vocabulary

/**
 * Where a landscape element sits: ISA-95 level 4 (business), level 3 (operations), levels 2–0
 * (shop floor, OT), or outside the company (external systems and actors).
 */
export const NODE_CATEGORIES = ["isa4", "isa3", "ot", "external"] as const;
export type NodeCategory = (typeof NODE_CATEGORIES)[number];

/**
 * Facts about an element or interface: `local` = declared `local` in a department (shadow IT,
 * awaiting review); `manual` = an interface with `protocol manual` (a person moves the data), or a
 * `consumes` edge whose consumer gets the data only through such interfaces. Risks and gaps are
 * findings: see `severity` and the badges.
 */
export const VIEW_STATUSES = ["local", "manual"] as const;
export type ViewStatus = (typeof VIEW_STATUSES)[number];

/**
 * `focus`: the element or group the view centres on. `context`: shown only because it connects to
 * the view's content (interface partners outside an L1 site or an L3 system). Absent = content.
 */
export const EMPHASES = ["focus", "context"] as const;
export type Emphasis = (typeof EMPHASES)[number];

/**
 * - `interface`: data exchange (one interface, or several between the same two nodes when
 *   aggregated); points from source to target.
 * - `handover`: manual handover (Medienbruch, C4V-PR-003) in a process journey: a step reads data
 *   that a step whose write reaches it along the flows (every such writer, spec §13; over a
 *   loop flow or along a message flow it can come later in step order) produced on another
 *   system, and no interface but a manual one carries it.
 *   Points from the writing step's node to the reading step's; the finding's severity is on the
 *   edge. A risk (warning), not a manual interface.
 * - `uses`: a department, role or actor uses a system, module, container or asset.
 * - `process`: steps of a process run in the target system or module.
 * - `leading`: the target system leads the data (führendes System).
 * - `consumes`: the target system consumes the data.
 * - `maintains`: the source department maintains the target data (Pflegeverantwortung, the M of
 *   the Datenhoheitsmatrix).
 * - `origin`: transaction data is created in the target system.
 * - `relationship`: technical relationship between parts of one system (L3, technical).
 * - `reference`: a record or Stammdaten object references a Stammdaten object (data model);
 *   its label names the roles (the fields, `Auftraggeber`, `Rechnungsempfänger → Branche`).
 * - `partOf`: a line belongs to its header (`partOf`, data model); points from line to header.
 * - `relatedFact`: a record's field references other transaction data (data model); labelled with
 *   the field.
 * - `loadedInto`: a table is loaded into a DWH table (`loadsFrom`, lineage diagram); points
 *   from the table loaded from; labelled with the interfaces and their rhythm, or „ohne
 *   Schnittstelle“ (then `severity` `warning`: no interface carries the load, C4V-SRC-005).
 * - `basisFor`: a DWH table a KPI reads (lineage diagram); points to the KPI; labelled with the
 *   columns its table gives the drawn KPIs („NET_AMOUNT, COST_AMOUNT“; business words for
 *   Management and Key users), the edge's own columns in `elements`.
 * - `shownIn`: a KPI is shown in a report (lineage diagram); points to the report.
 * - `followUp`: a process hands over to a follow-up it declares (`triggers`, process map);
 *   points from the handing process to the follow-up, which has it as predecessor.
 * - `handOffHint`: a derived hand-off hint (C4V-VS-004, process map): the target reads
 *   transaction data the source writes and is not declared as its follow-up; the data in
 *   `details.carries`. A hint, not a declaration: the map flags it as such.
 *
 * Data edges (`leading`, `consumes`, `origin`) point from the data node to the system; the data
 * model's edges point from the referencing record or object to the referenced one.
 */
export const EDGE_KINDS = [
  "interface",
  "handover",
  "uses",
  "process",
  "leading",
  "consumes",
  "maintains",
  "origin",
  "relationship",
  "reference",
  "partOf",
  "relatedFact",
  "loadedInto",
  "basisFor",
  "shownIn",
  "followUp",
  "handOffHint",
] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

/**
 * - `department`, `site`: an org unit (the group's `element`).
 * - `level`: an ISA-95 band, with `category` `isa4`, `isa3` or `ot`. Grouping by department puts
 *   zones and assets (which have no owner) into the `ot` band.
 * - `companyWide`: grouping by site, systems with no or several sites.
 * - `unowned`: grouping by department, internal systems without an owner.
 * - `external`: external systems and actors (every grouping).
 * - `noProcess`: the data model's records that no process step writes.
 * - `stage`: a lane of the lineage diagram: Quelltabellen, DWH-Tabellen, Kennzahlen,
 *   Berichte (`LINEAGE_STAGES`).
 * - `valueStage`: a column of the process map, one stage of the value stream (its `element`);
 *   laid out as the column's header.
 * - `managementBand`, `supportBand`: the process map's bands of management processes (above)
 *   and support processes (below).
 * - `unplaced`: the process map's row „Nicht zugeordnet“, core processes placed on no value
 *   stream. The process map's rows of departments are `department` groups.
 */
export const GROUP_KINDS = [
  "department",
  "site",
  "level",
  "companyWide",
  "unowned",
  "external",
  "noProcess",
  "stage",
  "valueStage",
  "managementBand",
  "supportBand",
  "unplaced",
] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];

/**
 * - `finding`: the findings of one code on one item (Key users, Experts).
 * - `findings`: all findings on one item, summarized (Management).
 * - `collapsed`: children not drawn (a zone's assets for Management).
 * - `changes`: what a comparison added, changed or removed inside a collapsed group.
 */
export const BADGE_KINDS = ["finding", "findings", "collapsed", "changes"] as const;
export type BadgeKind = (typeof BADGE_KINDS)[number];

/**
 * What a comparison (`ViewContext.changes`) did to a node, edge or group: `added` (Neu),
 * `changed` (Geändert: the element itself, or a part it stands for that has no node of its own;
 * a renamed element is one changed element), `removed` (Entfernt: a ghost, drawn where the base
 * placed it). Changes are not findings: no severity, and a ghost carries no status.
 */
export const VIEW_CHANGES = ["added", "changed", "removed"] as const;
export type ViewChange = (typeof VIEW_CHANGES)[number];

export const LEGEND_FACETS = [
  "kind",
  "category",
  "status",
  "emphasis",
  "edge",
  "step",
  "severity",
  "change",
] as const;
export type LegendFacet = (typeof LEGEND_FACETS)[number];

// ---------------------------------------------------------------------------------------------
// Graph

/**
 * Display text: an element name (`text`), or a generated i18n key (`key`, interpolated with
 * `params`), ui by default. Built-in property words use `params.ns: "enums"`.
 */
export type ViewLabel =
  | { readonly text: string }
  | { readonly key: string; readonly params?: Readonly<Record<string, string | number>> };

export interface ViewPoint {
  readonly x: number;
  readonly y: number;
}

/** Absolute position (top-left corner) and size in px, origin at the graph's top-left corner. */
export interface ViewBox extends ViewPoint {
  readonly width: number;
  readonly height: number;
}

/** What a node shows besides its label. Fields are absent when the audience hides them. */
export interface ViewNodeDetails {
  /** The DSL identifier (Experts only). */
  readonly id?: string;
  readonly description?: string;
  /** System category (`erp`, `mes`, `spreadsheet`, …): drives the icon. */
  readonly systemCategory?: string;
  readonly vendor?: string;
  /** Containers and components (Experts only). */
  readonly technology?: string;
  /** ISA-95 level of systems, zones and assets (Experts only; `category` says the band). */
  readonly level?: IsaLevel;
  readonly assetKind?: AssetKind;
  /** Head count of a role. */
  readonly headcount?: number;
  readonly processCategory?: ProcessCategory;
  /** Systems: departments that use it or its parts, directly or through their roles. */
  readonly usedBy?: readonly OrgKey[];
  /** Process journey: numbers (1-based, journey order) of the steps that run on this node. */
  readonly steps?: readonly number[];
  /**
   * Capabilities: gap, one system or several systems, counting the support of the whole subtree
   * (`CoverageStatus` of `capabilityCoverage`).
   */
  readonly coverage?: CoverageStatus;
  /** Capabilities: systems and modules whose `supports` names this capability itself, by key. */
  readonly supportedBy?: readonly LandscapeKey[];
  /** Capabilities: processes whose `capabilities` name this capability itself, by key. */
  readonly processes?: readonly ProcessKey[];
  /**
   * Ghosts of removed elements (`change: "removed"`): the name of the department whose folder
   * declared the element, on the base (the meta line's "entfernt · Produktion"). Absent for
   * catalog elements.
   */
  readonly declaredIn?: string;
  /**
   * The data model diagram: a record's grain label (`grain "Eine Zeile je
   * Rechnungsposition"`), its card's meta line in place of the kind.
   */
  readonly grain?: string;
  /**
   * The lineage diagram: the card's meta line in place of the kind, generated
   * („Fakt · mart“, „Quelltabelle · dbo“, „bis zur Quelle belegt“, „Bericht · monatlich“; a
   * Management card's grain line „Eine Zeile je Kunde“).
   */
  readonly meta?: ViewLabel;
}

/** What an edge shows besides its label. Fields are absent when the audience hides them. */
export interface ViewEdgeDetails {
  /** Interfaces: carried data (Key users, Experts). */
  readonly carries?: readonly DataKey[];
  /** Uses: the purposes of the `uses` statements (Key users, Experts). */
  readonly purposes?: readonly string[];
  /** Interface technicalities (Experts only). */
  readonly protocol?: string;
  readonly format?: string;
  readonly trigger?: Trigger;
  readonly middleware?: LandscapeKey;
  /** Relationships (Experts only). */
  readonly technology?: string;
  /**
   * Process journey: numbers (1-based, journey order) of the steps the edge serves: the step whose
   * `via` names the interface, and the reading step of each handover it stands for.
   */
  readonly steps?: readonly number[];
}

export interface ViewNode {
  /** Unique in the graph. In the landscape it is the element key. */
  readonly id: string;
  readonly element: ElementKey;
  readonly kind: ElementKind;
  /** The element's name. */
  readonly label: string;
  /** Id of the enclosing node (system of a module, zone of an asset) or group. */
  readonly parent?: string;
  /** Landscape elements only. */
  readonly category?: NodeCategory;
  /** Sorted in `VIEW_STATUSES` order. */
  readonly status: readonly ViewStatus[];
  readonly emphasis?: Emphasis;
  /** The highest severity of the findings attached to the node. */
  readonly severity?: Severity;
  /** With `ViewContext.changes` only: what the comparison did to the element. */
  readonly change?: ViewChange;
  readonly details: ViewNodeDetails;
  /**
   * Landscape system-property value (parts inherit their containing system); data model: the
   * leading system of a record or Stammdaten object (`DataModelRequest.colorBy`).
   */
  readonly propertyFacet?: ViewPropertyFacet;
  /**
   * A node that stands for several elements folded into one card; absent on every other
   * node. Its `label` is empty and its `element` names whose elements it folds (the L2 focus
   * system); `itemElement` gives none, so it opens no element panel.
   */
  readonly summary?: ViewNodeSummary;
  /**
   * A generated title in place of `label` (the lineage diagram's business names „Ausgangsrechnung
   * · ERP“, „Rechnungsposition · DWH“ and its collapsed card „4 Kennzahlen noch nicht bis zur Quelle
   * belegt“); `label` keeps the element's name. Absent on every other node.
   */
  readonly title?: ViewLabel;
  /** Set by `layoutView`. */
  readonly layout?: ViewBox;
}

/**
 * What a summary node folds (`ViewNode.summary`): `leadingData`, the Stammdaten the L2 focus
 * system leads, once it leads at least `LEADING_DATA_SUMMARY_MIN` master-data objects.
 */
export const NODE_SUMMARY_KINDS = ["leadingData"] as const;
export type NodeSummaryKind = (typeof NODE_SUMMARY_KINDS)[number];

/**
 * From this many master-data objects on, the L2 view folds the Stammdaten its focus system leads
 * into one summary node: a hub such as the ERP leads most of them, one row of cards above
 * it made its system context 3–5k px wide.
 */
export const LEADING_DATA_SUMMARY_MIN = 3;

export interface ViewNodeSummary {
  readonly kind: NodeSummaryKind;
  /** The card's title: `views.landscape.summary.<kind>` with `count`, the master-data objects. */
  readonly label: ViewLabel;
  /**
   * The folded elements, sorted: the master-data objects and attribute groups it leads. The groups
   * of those objects it only consumes are `consumes` edges from their leading systems.
   */
  readonly elements: readonly DataKey[];
}

export interface ViewEdgeLayout {
  /** Orthogonal polyline: start point, bend points, end point. */
  readonly points: readonly ViewPoint[];
  readonly label?: ViewBox;
}

export interface ViewEdge {
  /** Unique in the graph, stable across runs. */
  readonly id: string;
  readonly kind: EdgeKind;
  /** Node or group id. */
  readonly source: string;
  readonly target: string;
  /**
   * The model elements the edge stands for, sorted: the interfaces of an interface edge; for
   * derived relations (uses, process, data, relationship) the declaring and the referenced
   * elements, e.g. `[role:vertrieb.innendienst, element:erp.vertrieb]`.
   */
  readonly elements: readonly ElementKey[];
  readonly label?: ViewLabel;
  /**
   * The label is not drawn beside the route and gets no room in the layout; the canvas shows it on
   * hover or selection. Set where the audience hides edge labels that hold text only (Management,
   * `AudiencePreset.edgeTextLabels`): on an edge with a label, no journey steps and no badge.
   */
  readonly labelOnDemand?: true;
  /** Data flows both ways (`<->`, or interfaces in both directions aggregated into one edge). */
  readonly bidirectional: boolean;
  /** Union over the edge's interfaces, sorted in `VIEW_STATUSES` order. */
  readonly status: readonly ViewStatus[];
  readonly severity?: Severity;
  /**
   * With `ViewContext.changes` only: `added` (not on the base), `changed` (an interface it stands
   * for changed, or it stands for other elements, label, direction or status than on the base),
   * `removed` (a ghost: on the base only, between drawn nodes).
   */
  readonly change?: ViewChange;
  readonly details: ViewEdgeDetails;
  /**
   * The edge stands for every edge of its kind between a collapsed group and another item,
   * or for several edges of one look between the same two drawn boxes (cleaner lines,
   * 2026-11-16, `bundleEdges`): drawn without direction, its `label` is the count. Absent on
   * every other edge.
   */
  readonly bundle?: ViewEdgeBundle;
  /** Set by `layoutView`. */
  readonly layout?: ViewEdgeLayout;
}

/**
 * What a bundled edge stands for (`ViewEdge.bundle`): `count` interfaces (the edge's `elements`)
 * for an `interface` edge, else that many edges of the expanded view.
 */
export interface ViewEdgeBundle {
  readonly count: number;
  /**
   * The ids of the edges it stands for, sorted, where several lines between the same two boxes
   * became one (cleaner lines, 2026-11-16, `bundleEdges`): a selection of one of them selects the
   * bundle (`drawnItem`). Absent on the edges of collapsed groups.
   */
  readonly edges?: readonly string[];
}

/**
 * The element kinds a collapsed group counts (`ViewGroupCollapsed.counts`), in the order of its
 * count line. Every other node of a landscape (a module, container, component or attribute group)
 * is drawn inside one of these.
 */
export const GROUP_COUNT_KINDS = [
  "system",
  "actor",
  "zone",
  "asset",
  "role",
  "process",
  "masterData",
  "transactionData",
] as const satisfies readonly ElementKind[];
export type GroupCountKind = (typeof GROUP_COUNT_KINDS)[number];

/** One part of a collapsed group's count line: "6 Systeme". */
export interface ViewGroupCount {
  readonly kind: GroupCountKind;
  readonly count: number;
  /** `views.landscape.holds.<kind>` with `count`. */
  readonly label: ViewLabel;
}

/** What a collapsed group holds (`ViewGroup.collapsed`). */
export interface ViewGroupCollapsed {
  /**
   * The cards the group holds in the expanded view, by kind in `GROUP_COUNT_KINDS` order, only
   * kinds that occur; ghosts of removed elements are not counted.
   */
  readonly counts: readonly ViewGroupCount[];
}

export interface ViewGroup {
  /** `group:<element key>` for departments and sites, `group:<kind>[:<category>]` otherwise. */
  readonly id: string;
  readonly kind: GroupKind;
  /** The department or site. */
  readonly element?: ElementKey;
  readonly label: ViewLabel;
  /** ISA-95 bands and the external group. */
  readonly category?: NodeCategory;
  readonly emphasis?: Emphasis;
  readonly severity?: Severity;
  /**
   * With `ViewContext.changes` only, for department and site groups: what the comparison did to
   * the org unit (`removed`: a group only the base has, holding ghosts).
   */
  readonly change?: ViewChange;
  /**
   * The group can be drawn collapsed: a landscape group that holds cards and neither is
   * nor holds the view's focus. Also set on a collapsed group.
   */
  readonly collapsible?: true;
  /**
   * The group is drawn collapsed (`LandscapeRequest.collapsed`): one summary card without its
   * members. A group that holds no card (a user department whose roles the audience hides) is
   * such a card too, without `collapsible` (`cardEmptyGroups`, 2026-11-17). Its edges are bundled (`ViewEdge.bundle`), the findings inside are one `findings`
   * badge, the changes inside one `changes` badge, and its `severity` is the highest inside.
   */
  readonly collapsed?: ViewGroupCollapsed;
  /** Collapsed landscape group: highest ordered live system value plus counts. */
  readonly propertyFacet?: ViewPropertyFacet;
  /**
   * A process map's stage head (`valueStage`, spec 1.4): the stage's target for its tooltip;
   * absent when the stage and its stream state none.
   */
  readonly stageTarget?: ViewStageTarget;
  /** Set by `layoutView`. */
  readonly layout?: ViewBox;
}

/**
 * The target of a stage (spec 1.4, `stageTarget` of `@c4visual/model`): its own `expects` or its
 * stream's, the `avoids` and guidelines of both. Categories as written (the host labels them),
 * systems by display name, each list in the target's order.
 */
export interface ViewStageTarget {
  readonly expectsCategories: readonly string[];
  readonly expectsSystems: readonly string[];
  readonly avoidsCategories: readonly string[];
  readonly avoidsSystems: readonly string[];
  readonly guidelines: readonly string[];
}

interface BadgeBase {
  readonly id: string;
  /** Node, edge or group id. */
  readonly target: string;
  readonly label: ViewLabel;
  readonly count: number;
}

export interface FindingBadge extends BadgeBase {
  readonly kind: "finding";
  readonly code: DiagnosticCode;
  readonly severity: Severity;
  /** Exact diagnostics of this code on this drawn target, for a host-rendered tooltip. */
  readonly diagnostics?: readonly Diagnostic[];
  /** Host-rendered text in the view locale; optional, never measured for layout. */
  readonly title?: string;
}

export interface FindingsBadge extends BadgeBase {
  readonly kind: "findings";
  /** The highest severity. */
  readonly severity: Severity;
  /** Sorted, without duplicates. */
  readonly codes: readonly DiagnosticCode[];
  /** A collapsed Key-User group/bundle preserves the member badges' exact diagnostics. */
  readonly diagnostics?: readonly Diagnostic[];
  readonly title?: string;
}

export interface CollapsedBadge extends BadgeBase {
  readonly kind: "collapsed";
  /** The kind of the children that are not drawn. */
  readonly elementKind: ElementKind;
}

/** The elements a comparison added, changed or removed inside a collapsed group. */
export interface ChangesBadge extends BadgeBase {
  readonly kind: "changes";
}

export type ViewBadge = FindingBadge | FindingsBadge | CollapsedBadge | ChangesBadge;

/** One legend line: a semantic value that occurs in the graph, with its i18n key (`ui`). */
export interface LegendEntry {
  readonly facet: LegendFacet;
  readonly value: string;
  readonly label: ViewLabel;
}

/** What `layoutView` sets on the graph as a whole. */
export interface ViewGraphLayout {
  readonly width: number;
  readonly height: number;
  /**
   * The compound cards and group lanes (node and group ids, sorted) whose header text or label
   * the layout could not keep clear as it should: they need more room for routes around
   * the text or under the label than ELK left them, because the layout ran out of ELK runs
   * (`MAX_LAYOUT_RUNS`), or a route still runs through their text or label. Set only when there
   * is one; the canvas logs it. The example views have none (test/layout-budget.test.ts).
   */
  readonly uncleared?: readonly string[];
}

export interface ViewGraph {
  readonly type: ViewType;
  /** Sorted by id; also the order in which they are handed to the layout. */
  readonly nodes: readonly ViewNode[];
  readonly edges: readonly ViewEdge[];
  readonly groups: readonly ViewGroup[];
  readonly badges: readonly ViewBadge[];
  /** Only values that occur in the graph, by facet in `LEGEND_FACETS` order. */
  readonly legend: readonly LegendEntry[];
  /** Process journey only: the step list and the handovers. */
  readonly journey?: ViewJourney;
  /** Stammdaten map only: the Datenhoheitsmatrix of every master-data object. */
  readonly matrix?: ViewMatrix;
  /** Capability heatmap only: the colour-by facet and the bucket of every tile. */
  readonly heatmap?: ViewHeatmap;
  /** Lineage diagram only: the focus, the drawn order and the KPIs not yet traced to a source. */
  readonly lineage?: ViewLineage;
  /** Process map only: the stream, its columns and rows, and the relations of every card. */
  readonly processMap?: ViewProcessMap;
  /**
   * Landscape, data model (`colorBy: "leadingSystem"`), lineage and process map (`colorBy`) only:
   * semantic property values/grades, never actual colors.
   */
  readonly propertyColoring?: ViewPropertyColoring;
  /** Landscape only: the centre, edge distance and number of filtered cards hidden by focus. */
  readonly neighbourhood?: {
    readonly around: ElementKey;
    readonly steps: 1 | 2;
    readonly hidden: number;
  };
  /** Size of the laid-out graph, and the routes it could not clear. Set by `layoutView`. */
  readonly layout?: ViewGraphLayout;
}

// ---------------------------------------------------------------------------------------------
// View-specific data: plain JSON, sorted, never colors

/** What view-specific data needs to show an element it references. */
export interface ViewElementRef {
  readonly kind: ElementKind;
  readonly name: string;
  /** Modules, containers and components: their system (also in the table), for "ERP · Vertrieb". */
  readonly system?: LandscapeKey;
}

/** Every key the view-specific data references that resolves, inserted in key order. */
export type ViewElementRefs = Readonly<Record<string, ViewElementRef>>;

/** Process journey: the journey analysis (`processJourney`) for the step list and the BPMN pane. */
export interface ViewJourney {
  readonly process: ProcessKey;
  /**
   * The process's BPMN file (workspace path), to load the BPMN pane; not for display. Absent: no
   * BPMN, the step list stands for the diagram.
   */
  readonly bpmnFile?: string;
  /**
   * In step order (the drawn order): BPMN sequence flows (`ViewContext`), else the written order.
   */
  readonly steps: readonly ViewJourneyStep[];
  /** Data handed over between steps on different systems, by reading step, then data key. */
  readonly handovers: readonly ViewJourneyHandover[];
  /** Step ids missing from the BPMN step order (C4V-PR-002), in written order. Not numbered. */
  readonly unplacedSteps: readonly string[];
  /** The processes the steps call (`ViewJourneyStep.calls`), each once, by key. Absent: none. */
  readonly called?: readonly ViewCalledProcess[];
  readonly refs: ViewElementRefs;
}

/**
 * A process that describes a step (`calls`, ADR-0048), as it is. Read from the called process
 * alone and never compared with the calling step: data is not checked across the link.
 */
export interface ViewCalledProcess {
  readonly process: ProcessKey;
  readonly department: OrgKey;
  /** `lifecycle` `end_of_life` (`isArchivedProcess`). */
  readonly archived: boolean;
  /** `processReviewStatus`; absent: no status. May be a text outside the well-known values. */
  readonly reviewStatus?: string;
  /** The systems and assets its journey touches (`elements` without the actors), by key. */
  readonly systems: readonly LandscapeKey[];
  /** What its steps read and write, each once, by key. */
  readonly reads: readonly DataKey[];
  readonly writes: readonly DataKey[];
}

export interface ViewJourneyStep {
  /** 1-based position: the number in `details.steps` of nodes and edges. */
  readonly number: number;
  /** BPMN flow-node id; the DSL id for a process without BPMN. */
  readonly id: string;
  /** `ProcessStep.name`: the DSL name, else (engine) the name of the BPMN flow node. */
  readonly name?: string;
  /** The step's `system` as written: a system, module, container, component or asset. */
  readonly element?: LandscapeKey;
  /** `element` collapsed to its system: the level at which handovers are compared. */
  readonly system?: LandscapeKey;
  /** The node that draws `element`. Absent for steps without a system (manual work). */
  readonly node?: string;
  /** The step's `role`, else the performer of its BPMN lane. */
  readonly performer?: PerformerKey;
  readonly reads: readonly DataKey[];
  readonly writes: readonly DataKey[];
  readonly via: readonly InterfaceKey[];
  /** Performed without IT (paper, phone). */
  readonly manual: boolean;
  /** The process that describes this step (`calls`), when it resolves: an entry of `called`. */
  readonly calls?: ProcessKey;
  /**
   * Highest severity of the findings about this step: a Medienbruch on its reading step
   * (C4V-PR-003), C4V-PR-005, C4V-PR-002.
   */
  readonly severity?: Severity;
  /** Their codes, sorted. */
  readonly codes?: readonly DiagnosticCode[];
}

export interface ViewJourneyHandover {
  /** The data as the reading step reads it. */
  readonly data: DataKey;
  /** Step numbers of the writing and the reading step. */
  readonly from: number;
  readonly to: number;
  readonly fromSystem: LandscapeKey;
  readonly toSystem: LandscapeKey;
  /** Interfaces from `fromSystem` to `toSystem` carrying the data, manual ones included, by key. */
  readonly interfaces: readonly InterfaceKey[];
  /**
   * No interface but a manual one carries the data (C4V-PR-003): drawn as a `handover` edge, next
   * to the edges of the manual interfaces that document it.
   */
  readonly medienbruch: boolean;
  /**
   * The edges that draw it: its interfaces' edges, plus the `handover` edge when it is a
   * Medienbruch (a manual interface documents it). Sorted.
   */
  readonly edges: readonly string[];
}

/**
 * Cell kinds of the Datenhoheitsmatrix in legend order: `leading` (L / F), `consumer` with an
 * interface or inside a leading system (C / K), `consumerManual` reached only by manual
 * interfaces (C~ / K~), `consumerMissing` without any interface (C! / K!).
 */
export const MATRIX_CELL_KINDS = [
  "leading",
  "consumer",
  "consumerManual",
  "consumerMissing",
] as const satisfies readonly MatrixCellKind[];

/** Datenhoheitsmatrix: master-data objects and groups × systems (`lineageMatrix`). */
export interface ViewMatrix {
  /** Columns: every system with a cell in some row, by key (modules collapse to their system). */
  readonly systems: readonly LandscapeKey[];
  /** Each master-data object followed by its groups, in data-key order. */
  readonly rows: readonly ViewMatrixRow[];
  readonly refs: ViewElementRefs;
}

/**
 * A master-data object or one of its groups. The object row of an object with groups holds its
 * object-level consumers ("at least one group"); an object without groups is a single row.
 */
export interface ViewMatrixRow {
  readonly data: DataKey;
  readonly object: DataKey;
  readonly level: "object" | "group";
  /** Maintaining departments (the M of the matrix), by key. */
  readonly maintainedBy: readonly OrgKey[];
  /** Only systems with a role in this row, by system key. */
  readonly cells: readonly ViewMatrixCell[];
  /** Highest severity of the findings about the row's data (C4V-MD-001 … C4V-MD-005). */
  readonly severity?: Severity;
  /** Their codes, sorted. */
  readonly codes?: readonly DiagnosticCode[];
  /**
   * Only in a folded matrix (`foldMasterDataMatrix`), on the row of an object with
   * groups: `collapsed` when the row stands for the object and all its groups (its cells the
   * strongest role per system), `expanded` when its groups follow it (its cells the object-level
   * consumers, as in the derived matrix).
   */
  readonly fold?: "collapsed" | "expanded";
}

/**
 * One system's role in one row: `kind` (`MATRIX_CELL_KINDS`), the declared leading elements and
 * consumers in this column, and the interfaces delivering the row's data to them.
 */
export type ViewMatrixCell = LineageMatrixCell;

/** Capability heatmap: what the tiles are coloured by, and which tile is in which bucket. */
export interface ViewHeatmap {
  readonly colorBy: HeatmapColorBy;
  /** The property of `colorBy: "property"` and `"systemProperty"`. */
  readonly property?: string;
  /**
   * `property` and `systemProperty`: the declared order of the property's values
   * (`propertyScale`, spec §5), lowest first. Absent when the property has none: then no bucket
   * has a `grade`.
   */
  readonly scale?: readonly string[];
  /**
   * Only buckets with tiles, in legend order: `coverage` gap, single, overlap; `local` none,
   * some, all, unsupported; `property` and `systemProperty` the values of the `scale` in its
   * order (lowest first), then the other values in code-unit order, then "mixed"
   * (`systemProperty` only), then "not set". Every capability node is in exactly one bucket.
   */
  readonly buckets: readonly ViewHeatmapBucket[];
  /** The supporting elements and processes of the tiles (`details.supportedBy`, `processes`). */
  readonly refs: ViewElementRefs;
  /**
   * Every capability node in the declared order: the order of the `capability`
   * blocks, files in path order, then position in the file, so a parent comes before its
   * children. The map's columns and the cards in them follow it (`layoutView`), while `nodes`
   * stay in key order. `deriveView` always sets it; a hand-built graph without it is laid out in
   * key order.
   */
  readonly order?: readonly ElementKey[];
}

/**
 * The steps of the graded heatmap scale, lowest first: a value of a `propertyScale` gets the step
 * of its position, spread over the steps (`heatmapGrade`).
 */
export const HEATMAP_GRADES = [1, 2, 3] as const;
export type HeatmapGrade = (typeof HEATMAP_GRADES)[number];

/** Values of the `local` facet: how many of a capability's supporting systems are local. */
export const HEATMAP_LOCAL_SHARES = ["none", "some", "all", "unsupported"] as const;
export type HeatmapLocalShare = (typeof HEATMAP_LOCAL_SHARES)[number];

export interface ViewHeatmapBucket {
  /**
   * `coverage`: the `CoverageStatus`. `local`: a `HeatmapLocalShare`. `property`: the property
   * value; absent for the bucket of tiles that do not set the property. `systemProperty`: the
   * value every supporting system sets; absent for "mixed" and "not set".
   */
  readonly value?: string;
  /**
   * `systemProperty` only: the bucket of tiles whose supporting systems do not all set the same
   * value (some set another one, or some set none). No `value`.
   */
  readonly mixed?: true;
  /**
   * `property` and `systemProperty`: the value's step on the graded scale when the property has a
   * `scale` that lists it. Absent for other values, "mixed" and "not set".
   */
  readonly grade?: HeatmapGrade;
  /**
   * `views.heatmap.*` key for coverage, local, "mixed" and "not set"; the property value as
   * text.
   */
  readonly label: ViewLabel;
  /** By key. */
  readonly capabilities: readonly CapabilityKey[];
}

/** A system-property value drawn as text and an existing graded heatmap tint. */
export interface ViewPropertyFacet {
  readonly value?: string;
  /** Unordered/unranked members disagree; no highest value is invented. */
  readonly mixed?: true;
  readonly label: ViewLabel;
  readonly grade?: HeatmapGrade;
  /**
   * The system colourings only (the data model's leading system, the lineage's system, property
   * `DATA_MODEL_COLOR_PROPERTY`): the value's system's level or kind as the landscape draws it
   * (`categoryOf`: Ebene 4, Ebene 3, Shopfloor, extern). A fact, never a colour: „Standard“
   * colours a system by it (`STANDARD_SYSTEM_KIND_COLOURS`, ADR-0039 update 2026-11-30).
   */
  readonly category?: NodeCategory;
  /** Collapsed groups only: systems at this value, all live systems, and unranked/missing ones. */
  readonly count?: number;
  readonly total?: number;
  readonly unranked?: number;
}
export interface ViewPropertyBucket
  extends Pick<ViewPropertyFacet, "value" | "mixed" | "label" | "grade" | "category"> {
  /** Actual drawn node/group IDs, sorted; hidden members are represented by their summary. */
  readonly items: readonly string[];
}
export interface ViewPropertyColoring {
  readonly property: string;
  readonly label: ViewLabel;
  /** Authored propertyScale overrides built-in canonical order. */
  readonly scale: readonly string[];
  readonly buckets: readonly ViewPropertyBucket[];
}

/**
 * The legend's entry of a load no interface carries (`facet` `edge`): the dashed warning line
 * „ohne Schnittstelle“ after the three line kinds.
 */
export const LINEAGE_LEGEND_WITHOUT_INTERFACE = "withoutInterface";

/** The lanes of the lineage diagram, left to right. */
export const LINEAGE_STAGES = ["source", "dwh", "measure", "report"] as const;
export type LineageStage = (typeof LINEAGE_STAGES)[number];

/**
 * The lineage diagram: what the layout and the page need beyond the graph. Each
 * node stands in the lane (`ViewNode.parent`) of its stage, `group:lineage:<stage>`.
 */
export interface ViewLineage {
  /** The KPI or report the diagram is about. */
  readonly focus: ElementKey;
  /**
   * Every node in its lane's drawn order, top to bottom, lane by lane (`LINEAGE_STAGES`): source
   * tables beside what they load, the DWH tables in the order the KPIs read them (the value,
   * the time, the breakdowns), the traced KPIs in the report's order, then the untraced ones.
   * The layout follows it, while `nodes` stay in id order.
   */
  readonly order: readonly string[];
  /**
   * The KPIs of the focus not yet traced to a source (outside `coverage.sourced`), in the
   * report's order: for a report its KPIs, for a KPI itself when untraced.
   */
  readonly untraced: readonly ElementKey[];
  /**
   * The node of the collapsed card that stands for `untraced` („n Kennzahlen noch nicht bis zur
   * Quelle belegt“); absent when they are drawn one card each (`expandUntraced`) or there are
   * none. The card's `title` is that line, its meta line their names.
   */
  readonly collapsed?: string;
}

/** A row of the process map, top to bottom (`ViewProcessMap.lanes`). */
export interface ViewProcessMapLane {
  /** The row's group: a department's `group:<org key>`, a band or „Nicht zugeordnet“. */
  readonly group: string;
  readonly kind: "managementBand" | "department" | "unplaced" | "supportBand";
  /** A department's depth below the top of the drawn hierarchy (0, 1 for a sub-department …). */
  readonly depth: number;
  /** A sub-department's parent („Teil von Vertrieb“), drawn above it. */
  readonly partOf?: OrgKey;
  /**
   * A parent department without processes of its own on this stream: a slim heading row above
   * its sub-departments, no swimlane.
   */
  readonly heading?: true;
  /**
   * A top-level department with processes of its own: its row opens with its area's heading
   * strip (as a heading row's), its own processes below it, its name there indented as a
   * sub-department's. Every area of the map opens with its strip (#255).
   */
  readonly titled?: true;
}

/** A hand-off hint of a drawn process (C4V-VS-004): the follow-up it suggests and the data. */
export interface ViewProcessHint {
  readonly process: ProcessKey;
  /** The transaction data the process writes and the hinted one reads, by key. */
  readonly data: readonly DataKey[];
}

/** What the process map and its selection highlight for one drawn process. */
export interface ViewProcessRelations {
  readonly process: ProcessKey;
  /** Every process whose `triggers` name it, by key (drawn or not). */
  readonly predecessors: readonly ProcessKey[];
  /** Its declared follow-ups, in written order (drawn or not). */
  readonly followUps: readonly ProcessKey[];
  /**
   * Its hand-off hints whose hinted process is placed on the map's value stream too, by key;
   * empty without hints (Management, `hints: false`).
   */
  readonly hints: readonly ViewProcessHint[];
}

/** The counts of the page's facts line, for every audience (#265): „8 Abschnitte · 13 Prozesse …“. */
export interface ViewProcessMapCounts {
  readonly stages: number;
  /** The cards in the department rows and in „Nicht zugeordnet“. */
  readonly processes: number;
  /** The department rows that hold a card (heading rows not counted). */
  readonly departments: number;
  /** The hand-off hints drawn as edges. */
  readonly hints: number;
}

/**
 * The process map: what the layout and the page need beyond the graph. Every card's `parent` is
 * its row's group; a card in a department row stands in the column `columns[id]`.
 */
export interface ViewProcessMap {
  /** The value stream drawn; absent when the workspace declares none (an empty graph). */
  readonly valueStream?: ValueStreamKey;
  /** Every value stream of the workspace in order (`valueStreamsInOrder`), for a picker. */
  readonly valueStreams: readonly ValueStreamKey[];
  /** The stages of `valueStream` in their order: the columns, group `group:<stage key>`. */
  readonly stages: readonly StageKey[];
  /** The rows top to bottom: the management band, the departments, „Nicht zugeordnet“, support. */
  readonly lanes: readonly ViewProcessMapLane[];
  /** The column (index into `stages`) of every card in a department row, by node id. */
  readonly columns: Readonly<Record<string, number>>;
  /** Every drawn process with its relations, by process key. */
  readonly relations: readonly ViewProcessRelations[];
  /** Whether hand-off hints are part of the map (`ProcessMapRequest.hints`, never Management). */
  readonly hints: boolean;
  /** Key users and Experts only. */
  readonly counts?: ViewProcessMapCounts;
  /** The department of every process the relations name („Auftrag erfassen · Innendienst“). */
  readonly departments: Readonly<Record<string, OrgKey>>;
  /** The names of every value stream, process and department the relations and lanes name. */
  readonly refs: ViewElementRefs;
  /**
   * The review status (`review_status`, #402) of every drawn process that has one, by process
   * key: the built-in value, or the text as written (an own scale, a value outside the list). A
   * drawn process missing here is „ohne Status“.
   */
  readonly reviewStatuses: Readonly<Record<string, string>>;
  /** The grid's columns, set by the layout (`layoutProcessMap`); the canvas and export draw it. */
  readonly grid?: ViewProcessMapGrid;
}

/** The process map's grid: the label column and the stage columns, left to right. */
export interface ViewProcessMapGrid {
  /** The label column's width, from the drawing's left edge. */
  readonly labelWidth: number;
  /**
   * The stage heads' top in the header row: `PROCESS_MAP_STAGE_TOP`, 8px lower when a stage
   * carries a badge (it sits on the arrow's top edge, as a card's tag).
   */
  readonly stageTop: number;
  /** Each stage's column, in `stages` order: its left edge and width (cards inset by 5px). */
  readonly columns: readonly { readonly x: number; readonly width: number }[];
}
