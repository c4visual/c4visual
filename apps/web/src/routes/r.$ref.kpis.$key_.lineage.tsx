import { createFileRoute } from "@tanstack/react-router";
import { LineagePage } from "../features/kpis/lineage-page";
import { parseLineageSearch } from "../features/kpis/lineage-search";

/**
 * The lineage diagram of one KPI or report („Herkunft der Zahl(en)“): `$key` its key
 * (`measure:nettoumsatz`, `report:monatsbericht`, URL-encoded). Search `colorBy=system` or
 * `colorBy=standard` („Einfärben nach“; absent: System) and `untraced=expanded` (the untraced KPIs
 * one card each). Not nested in the KPI page's route (`$key_`), so that page never renders it;
 * Kennzahlen stays the active section.
 */
export const Route = createFileRoute("/r/$ref/kpis/$key_/lineage")({
  validateSearch: parseLineageSearch,
  component: LineageRoute,
});

function LineageRoute() {
  const { ref, key } = Route.useParams();
  return <LineagePage key={key} currentRef={ref} elementKey={key} search={Route.useSearch()} />;
}
