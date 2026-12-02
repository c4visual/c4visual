import { getResources, type Locale } from "@c4visual/i18n";
import { suggestId } from "@c4visual/model";

// The starter capability map (ADR-0032 update 2026-11-14): what a machine builder must be
// able to do, as the example workspace maps it (five areas, fifteen capabilities). The template
// offers it as a second download, so that the capability map of a new install does not start
// empty: no supporting systems are filled in, every tile starts as a gap (C4V-CAP-001) to fill.
// The names come from `packages/i18n` (`import.template.starter.capability.*`); the ids are
// suggested from the names, so a German map gets German ids and an English one English ids.

/** The areas (L1) and their capabilities (L2), by their i18n key, in the example's order. */
export const STARTER_CAPABILITY_MAP = [
  {
    area: "vertrieb_service",
    capabilities: [
      "kundenbetreuung",
      "angebotserstellung",
      "auftragsabwicklung",
      "ersatzteilverkauf",
    ],
  },
  { area: "entwicklung", capabilities: ["produktentwicklung", "aenderungswesen"] },
  {
    area: "supply_chain",
    capabilities: ["beschaffung", "bestandsfuehrung", "versandabwicklung"],
  },
  {
    area: "fertigung",
    capabilities: ["produktionsplanung", "fertigungssteuerung", "bde_mde", "qualitaetspruefung"],
  },
  { area: "finanzen_verwaltung", capabilities: ["finanzbuchhaltung", "archivierung"] },
] as const;

/** One capability of the starter map: its id, name and its parent's id (an area has none). */
export interface StarterCapability {
  readonly id: string;
  readonly name: string;
  readonly parent?: string;
}

/**
 * The starter map in `locale`, parents before their children (the order the import needs): each
 * id suggested from the name (`suggestId`), unique within the map.
 */
export function starterCapabilities(locale: Locale): StarterCapability[] {
  const names: Readonly<Record<string, string>> = getResources(locale, "ui").import.template.starter
    .capability;
  const ids = new Set<string>();
  const declare = (key: string, parent?: string): StarterCapability => {
    const name = names[key] ?? key;
    const id = suggestId(name, (candidate) => ids.has(candidate), "capability");
    ids.add(id);
    return { id, name, ...(parent === undefined ? {} : { parent }) };
  };
  const rows: StarterCapability[] = [];
  for (const { area, capabilities } of STARTER_CAPABILITY_MAP) {
    const parent = declare(area);
    rows.push(parent);
    for (const key of capabilities) rows.push(declare(key, parent.id));
  }
  return rows;
}
