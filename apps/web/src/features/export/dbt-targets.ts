import {
  allElements,
  type CompanyModel,
  dwhSystems,
  isDwhTable,
  type LandscapeKey,
  tableSystem,
} from "@c4visual/model";

/** One choice of the „Exportieren“ menu's dbt section: a DWH system and its label. */
export interface DbtTarget {
  readonly key: LandscapeKey;
  readonly label: string;
}

/**
 * The DWH systems of the open ref (`dwhSystems`, by key), the choices of „dbt für das DWH-System“.
 * The label is the system's name, followed by „› <container>“ when
 * every DWH table of the system lies in one container's schemas (the design's „Berichtsplattform
 * (BI) › DWH“, the Datenquellen list's System column); otherwise the name alone.
 */
export function dbtTargets(model: CompanyModel): DbtTarget[] {
  const systems = dwhSystems(model);
  if (systems.length === 0) return [];
  const places = new Map<LandscapeKey, Set<LandscapeKey>>();
  for (const element of allElements(model)) {
    if (element.kind !== "table" || !isDwhTable(model, element)) continue;
    const system = tableSystem(model, element);
    const schema = model.elements[element.parent];
    if (system === undefined || schema?.kind !== "schema" || schema.system === undefined) continue;
    const known = places.get(system) ?? new Set<LandscapeKey>();
    known.add(schema.system);
    places.set(system, known);
  }
  return systems.map((key) => {
    const name = model.elements[key]?.name ?? key;
    const [only, ...more] = places.get(key) ?? [];
    const container = only === undefined || only === key ? undefined : model.elements[only];
    return {
      key,
      label: more.length === 0 && container !== undefined ? `${name} › ${container.name}` : name,
    };
  });
}
