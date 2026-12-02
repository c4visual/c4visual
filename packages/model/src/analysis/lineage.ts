/**
 * Master-data lineage (spec §8, §14 step 8, ADR-0005): per object and attribute group, who leads
 * it, who maintains it, who consumes it and which interfaces actually deliver it. Feeds the
 * Stammdaten map, the Datenhoheitsmatrix (`lineageMatrix`) and C4V-MD-003.
 *
 * Matching rules:
 * - An interface delivers a group if it `carries` the group or its object (the whole object counts
 *   for every group). It delivers the object if it carries the object or any of its groups (an
 *   object-level consumer "consumes at least one group").
 * - It delivers to its `target`, to its `source` when bidirectional, and to its `middleware`, which
 *   the data passes through.
 * - Consumers and receivers are compared at system level (`systemOf`): an interface into `erp`
 *   serves the consumer `erp.pps`, and a consumer inside a leading system of the data needs no
 *   interface (status `internal`).
 */

import {
  compareElementKeys,
  type DataKey,
  type ElementKey,
  type InterfaceKey,
  type LandscapeKey,
  type OrgKey,
} from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import type { AttributeGroup, MasterData } from "../types/data";
import type { Interface } from "../types/interface";
import { systemOf } from "./system-of";

/** A declared `leading` system or module. */
export interface LeadingSystem {
  /** As declared: a system or a module. */
  readonly element: LandscapeKey;
  /** `systemOf(element)`. */
  readonly system: LandscapeKey;
  /** The element or its system is `local` (unreviewed shadow IT, C4V-MD-004). */
  readonly local: boolean;
}

/**
 * How a declared consumer gets the data: through at least one non-manual interface (`interface`),
 * only through `protocol manual` interfaces (`manual`), without an interface because its system
 * leads the data (`internal`), or not at all (`missing`, a gap: C4V-MD-003).
 */
export type ConsumerStatus = "interface" | "manual" | "internal" | "missing";

/** A declared consumer and how the data reaches it. */
export interface DataConsumer {
  /** As declared: a system, module, container or asset. */
  readonly element: LandscapeKey;
  /** `systemOf(element)`: the level at which deliveries are matched. */
  readonly system: LandscapeKey;
  readonly status: ConsumerStatus;
  /** Interfaces delivering the data to `system`, manual ones included, by key. */
  readonly interfaces: readonly InterfaceKey[];
}

/** Which end of an interface receives the data. */
export type ReceiverEndpoint = "target" | "source" | "middleware";

/** One element that actually receives the data through one interface, declared consumer or not. */
export interface DataReceiver {
  /** The receiving endpoint or middleware, as declared on the interface. */
  readonly element: LandscapeKey;
  /** `systemOf(element)`. */
  readonly system: LandscapeKey;
  readonly interface: InterfaceKey;
  /** `target`; `source` of a bidirectional interface; `middleware` the data passes through. */
  readonly endpoint: ReceiverEndpoint;
  /** The interface's `carries` references that match: the object and/or groups, by key. */
  readonly carries: readonly DataKey[];
  /** `protocol manual`: a person moves the data (C4V-IF-002). */
  readonly manual: boolean;
}

/** One attribute group, explicit or implicit. */
export interface GroupLineage {
  /** The group (`data:material.dispo`), or the object of an implicit group (`data:arbeitsplan`). */
  readonly data: DataKey;
  /** The object has no `group` blocks; its object-level statements describe this group. */
  readonly implicit: boolean;
  /** Declared leading systems, distinct, by key. Exactly one is valid (C4V-MD-001/002). */
  readonly leading: readonly LeadingSystem[];
  /** Maintaining departments (Pflegeverantwortung), by key. */
  readonly maintainedBy: readonly OrgKey[];
  /** Consumers declared on the group (on the object for an implicit group), by key. */
  readonly consumers: readonly DataConsumer[];
  /** Every receipt of the group through an interface, by interface, endpoint, element. */
  readonly receivers: readonly DataReceiver[];
}

/** A declared consumer without any interface delivering the data (C4V-MD-003). */
export interface LineageGap {
  /** Where the consumer is declared: the group, or the object (object-level or implicit group). */
  readonly data: DataKey;
  readonly consumer: LandscapeKey;
}

/** The lineage of one master-data object. */
export interface MasterDataLineage {
  readonly object: DataKey;
  /** Accountable department (Datenverantwortung). */
  readonly owner?: OrgKey;
  /** Explicit groups by key, or exactly one implicit group for an object without groups. */
  readonly groups: readonly GroupLineage[];
  /**
   * Object-level consumers of an object with groups ("consumes at least one group"), by key. Empty
   * for an object without groups: its consumers are those of its implicit group.
   */
  readonly consumers: readonly DataConsumer[];
  /** Every receipt of the object or any of its groups, by interface, endpoint, element. */
  readonly receivers: readonly DataReceiver[];
  /** Consumers without interface, of the groups and the object level, by data and consumer. */
  readonly gaps: readonly LineageGap[];
}

/**
 * The lineage of every master-data object, by key. Object-level `leading`/`maintainedBy` next to
 * `group` blocks (C4V-MD-005) are ignored.
 */
export function masterDataLineage(model: CompanyModel): readonly MasterDataLineage[] {
  const carriers = carriersByData(model);
  return masterDataObjects(model).map(({ object, groups }) => {
    const implicit = groups.length === 0;
    const groupLineages = (implicit ? [object] : groups).map((declaration) =>
      groupLineage(model, carriers, declaration, object.key, implicit),
    );
    const receivers = receiversOf(model, carriers, [object.key, ...groups.map((g) => g.key)]);
    const leadingSystems = new Set(groupLineages.flatMap((g) => g.leading.map((l) => l.system)));
    const consumers = implicit
      ? []
      : consumersOf(model, object.consumers, receivers, leadingSystems);
    const gaps = [
      ...groupLineages.flatMap((g) => gapsOf(g.data, g.consumers)),
      ...gapsOf(object.key, consumers),
    ].sort(
      (a, b) => compareElementKeys(a.data, b.data) || compareElementKeys(a.consumer, b.consumer),
    );
    return {
      object: object.key,
      ...(object.owner === undefined ? {} : { owner: object.owner }),
      groups: groupLineages,
      consumers,
      receivers,
      gaps,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Datenhoheitsmatrix

/**
 * What a matrix cell shows (views.md, Stammdaten map): `leading` (L), `consumer` with an interface
 * or internal to a leading system (C), `consumerManual` reached only by manual interfaces, and
 * `consumerMissing` without any interface (C!). Leading wins when a system is both.
 */
export type MatrixCellKind = "leading" | "consumer" | "consumerManual" | "consumerMissing";

/** One system's role for one row. */
export interface LineageMatrixCell {
  /** The column: a system (modules collapsed) or an asset. */
  readonly system: LandscapeKey;
  readonly kind: MatrixCellKind;
  /** Declared leading systems or modules in this column, by key. */
  readonly leading: readonly LandscapeKey[];
  /** Declared consumers in this column, by key. */
  readonly consumers: readonly LandscapeKey[];
  /** Interfaces delivering the row's data to this column's consumers, by key. */
  readonly interfaces: readonly InterfaceKey[];
}

/**
 * A master-data object or one of its groups. An object row holds the object-level consumers of an
 * object with groups, or everything of an object without groups (its implicit group).
 */
export interface LineageMatrixRow {
  readonly data: DataKey;
  readonly object: DataKey;
  readonly level: "object" | "group";
  /** Maintaining departments (the M of the matrix), by key. */
  readonly maintainedBy: readonly OrgKey[];
  /** Only systems with a role in this row, by system key. */
  readonly cells: readonly LineageMatrixCell[];
}

/** Datenhoheitsmatrix: master-data objects and groups × systems. */
export interface LineageMatrix {
  /** Columns: every system with a cell in some row, by key. */
  readonly systems: readonly LandscapeKey[];
  /** Each object followed by its explicit groups: in data-key order. */
  readonly rows: readonly LineageMatrixRow[];
}

/** Projects the lineage (`masterDataLineage`) onto the Datenhoheitsmatrix. */
export function lineageMatrix(lineage: readonly MasterDataLineage[]): LineageMatrix {
  const rows: LineageMatrixRow[] = [];
  for (const object of lineage) {
    const implicit = object.groups.find((g) => g.implicit);
    if (implicit !== undefined) {
      rows.push(matrixRow(object.object, object.object, "object", implicit));
      continue;
    }
    rows.push(
      matrixRow(object.object, object.object, "object", {
        leading: [],
        maintainedBy: [],
        consumers: object.consumers,
      }),
    );
    for (const group of object.groups) {
      rows.push(matrixRow(group.data, object.object, "group", group));
    }
  }
  return { systems: distinctSorted(rows.flatMap((r) => r.cells.map((c) => c.system))), rows };
}

function matrixRow(
  data: DataKey,
  object: DataKey,
  level: LineageMatrixRow["level"],
  content: Pick<GroupLineage, "leading" | "maintainedBy" | "consumers">,
): LineageMatrixRow {
  const columns = new Map<LandscapeKey, { leading: LeadingSystem[]; consumers: DataConsumer[] }>();
  const column = (system: LandscapeKey) => {
    let entry = columns.get(system);
    if (entry === undefined) {
      entry = { leading: [], consumers: [] };
      columns.set(system, entry);
    }
    return entry;
  };
  for (const leading of content.leading) column(leading.system).leading.push(leading);
  for (const consumer of content.consumers) column(consumer.system).consumers.push(consumer);
  const cells = [...columns.entries()]
    .sort(([a], [b]) => compareElementKeys(a, b))
    .map(
      ([system, { leading, consumers }]): LineageMatrixCell => ({
        system,
        kind: cellKind(leading, consumers),
        leading: distinctSorted(leading.map((l) => l.element)),
        consumers: distinctSorted(consumers.map((c) => c.element)),
        interfaces: distinctSorted(consumers.flatMap((c) => c.interfaces)),
      }),
    );
  return { data, object, level, maintainedBy: content.maintainedBy, cells };
}

function cellKind(
  leading: readonly LeadingSystem[],
  consumers: readonly DataConsumer[],
): MatrixCellKind {
  if (leading.length > 0) return "leading";
  const statuses = new Set(consumers.map((c) => c.status));
  if (statuses.has("interface") || statuses.has("internal")) return "consumer";
  if (statuses.has("manual")) return "consumerManual";
  return "consumerMissing";
}

// ---------------------------------------------------------------------------------------------
// Shared with the MD rules (not part of the public API)

/** A master-data object with its explicit groups (by key). */
export interface MasterDataObject {
  readonly object: MasterData;
  readonly groups: readonly AttributeGroup[];
}

/** Every master-data object with its explicit groups, by key. */
export function masterDataObjects(model: CompanyModel): readonly MasterDataObject[] {
  const groups = new Map<DataKey, AttributeGroup[]>();
  for (const group of elementsOfKind(model, "attributeGroup")) {
    const siblings = groups.get(group.parent);
    if (siblings === undefined) groups.set(group.parent, [group]);
    else siblings.push(group);
  }
  return elementsOfKind(model, "masterData").map((object) => ({
    object,
    groups: groups.get(object.key) ?? [],
  }));
}

/**
 * Every attribute group, by key: the explicit groups, and for an object without groups the object
 * itself (its implicit group).
 */
export function attributeGroups(model: CompanyModel): readonly (AttributeGroup | MasterData)[] {
  return masterDataObjects(model).flatMap(
    ({ object, groups }): readonly (AttributeGroup | MasterData)[] =>
      groups.length > 0 ? groups : [object],
  );
}

/** The element is `local`, or is a part of a `local` system. Unresolved keys are not local. */
export function isLocalElement(model: CompanyModel, key: LandscapeKey): boolean {
  const element = model.elements[key];
  if (element === undefined) return false;
  if (element.provenance.local) return true;
  const system = systemOf(model, key);
  return system !== key && (model.elements[system]?.provenance.local ?? false);
}

// ---------------------------------------------------------------------------------------------
// Internals

type Carriers = ReadonlyMap<DataKey, readonly Interface[]>;

/** Interfaces by carried data reference, each list in interface-key order. */
function carriersByData(model: CompanyModel): Carriers {
  const carriers = new Map<DataKey, Interface[]>();
  for (const iface of elementsOfKind(model, "interface")) {
    for (const data of new Set(iface.carries)) {
      const list = carriers.get(data);
      if (list === undefined) carriers.set(data, [iface]);
      else list.push(iface);
    }
  }
  return carriers;
}

function groupLineage(
  model: CompanyModel,
  carriers: Carriers,
  declaration: AttributeGroup | MasterData,
  object: DataKey,
  implicit: boolean,
): GroupLineage {
  const leading = distinctSorted(declaration.leadingSystems).map(
    (element): LeadingSystem => ({
      element,
      system: systemOf(model, element),
      local: isLocalElement(model, element),
    }),
  );
  const receivers = receiversOf(model, carriers, implicit ? [object] : [declaration.key, object]);
  const leadingSystems = new Set(leading.map((l) => l.system));
  return {
    data: declaration.key,
    implicit,
    leading,
    maintainedBy: distinctSorted(declaration.maintainedBy),
    consumers: consumersOf(model, declaration.consumers, receivers, leadingSystems),
    receivers,
  };
}

const ENDPOINT_ORDER: readonly ReceiverEndpoint[] = ["target", "source", "middleware"];

/** Receipts of any of `data` through the interfaces carrying it. */
function receiversOf(
  model: CompanyModel,
  carriers: Carriers,
  data: readonly DataKey[],
): readonly DataReceiver[] {
  const wanted = new Set(data);
  const interfaces = new Map<InterfaceKey, Interface>();
  for (const key of wanted) {
    for (const iface of carriers.get(key) ?? []) interfaces.set(iface.key, iface);
  }
  const receivers: DataReceiver[] = [];
  for (const [, iface] of [...interfaces].sort(([a], [b]) => compareElementKeys(a, b))) {
    const carries = distinctSorted(iface.carries.filter((key) => wanted.has(key)));
    const manual = iface.protocol === "manual";
    const ends: Record<ReceiverEndpoint, LandscapeKey | undefined> = {
      target: iface.target,
      source: iface.bidirectional ? iface.source : undefined,
      middleware: iface.middleware,
    };
    for (const endpoint of ENDPOINT_ORDER) {
      const element = ends[endpoint];
      if (element === undefined) continue;
      receivers.push({
        element,
        system: systemOf(model, element),
        interface: iface.key,
        endpoint,
        carries,
        manual,
      });
    }
  }
  return receivers;
}

function consumersOf(
  model: CompanyModel,
  declared: readonly LandscapeKey[],
  receivers: readonly DataReceiver[],
  leadingSystems: ReadonlySet<LandscapeKey>,
): readonly DataConsumer[] {
  return distinctSorted(declared).map((element): DataConsumer => {
    const system = systemOf(model, element);
    const deliveries = receivers.filter((r) => r.system === system);
    const status: ConsumerStatus = deliveries.some((r) => !r.manual)
      ? "interface"
      : deliveries.length > 0
        ? "manual"
        : leadingSystems.has(system)
          ? "internal"
          : "missing";
    return {
      element,
      system,
      status,
      interfaces: distinctSorted(deliveries.map((r) => r.interface)),
    };
  });
}

function gapsOf(data: DataKey, consumers: readonly DataConsumer[]): LineageGap[] {
  return consumers
    .filter((c) => c.status === "missing")
    .map((c) => ({ data, consumer: c.element }));
}

/** Distinct keys in key order. */
export function distinctSorted<K extends ElementKey>(keys: Iterable<K>): K[] {
  return [...new Set(keys)].sort(compareElementKeys);
}
