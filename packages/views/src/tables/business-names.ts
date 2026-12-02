import {
  type CompanyModel,
  canonicalMapping,
  type SchemaKey,
  tableRole,
  tableSystem,
} from "@c4visual/model";
import type { ViewLabel } from "../types";

/** Between the names of the data one table holds („Kunde, Kundengruppe“), as the lineage cards. */
const SEPARATOR = ", ";

/**
 * The business name of a physical table:
 * what it holds, a middle dot, then where, „<Daten> · <System>“ for a source table
 * („Ausgangsrechnung · ERP“, „Kundenstamm · Lagerverwaltung (LVS)“) and „<Daten> · DWH“ for a DWH
 * table („Kundenstamm · DWH“); the date dimension „Kalender“, an org table its org dimension
 * („Werke“, „Gesellschaften“). No preposition, so the words read right whatever the system's name
 * is (2026-11-30: „im“ read wrong before a feminine or plural name). Absent for a table
 * that holds nothing, for a source table whose system does not resolve and for a key that is no
 * table: its physical name stays. The one name of Management mode for the Datenquellen list, the
 * table page, „Was hängt an diesem System?“ and the lineage diagram's cards, so they all read
 * alike.
 */
export function tableBusinessLabel(model: CompanyModel, key: SchemaKey): ViewLabel | undefined {
  const table = model.elements[key];
  if (table?.kind !== "table") return undefined;
  const holds = table.holds.filter((data) => model.elements[data] !== undefined);
  const what =
    holds.length > 0
      ? "data"
      : table.tableKind === "date"
        ? "date"
        : table.holdsOrg.length > 0
          ? table.holdsOrg[0]
          : undefined;
  if (what === undefined) return undefined;
  const stage = tableRole(model, table) === "source" ? "source" : "dwh";
  const system = tableSystem(model, table);
  const systemName = system === undefined ? undefined : model.elements[system]?.name;
  if (stage === "source" && systemName === undefined) return undefined;
  const params = {
    ...(what === "data"
      ? { data: holds.map((data) => model.elements[data]?.name ?? data).join(SEPARATOR) }
      : {}),
    ...(stage === "source" && systemName !== undefined ? { system: systemName } : {}),
  };
  const name = `views.lineage.title.${stage}.${what}`;
  return Object.keys(params).length === 0 ? { key: name } : { key: name, params };
}

/**
 * The business name of a physical column: the name of the field it maps (the canonical
 * end of `maps`, as the „Spalten“ table's „Bildet ab“). Absent for a column that maps nothing
 * (a surrogate key) and for a key that is no column: its physical name stays.
 */
export function columnBusinessName(model: CompanyModel, key: SchemaKey): string | undefined {
  const column = model.elements[key];
  if (column?.kind !== "column" || column.maps === undefined) return undefined;
  const end = canonicalMapping(model, column.maps).at(-1);
  const field = end === undefined ? undefined : model.elements[end];
  return field?.kind === "field" ? field.name : undefined;
}
