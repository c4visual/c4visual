import { createFileRoute } from "@tanstack/react-router";
import { KpiPage } from "../features/kpis/kpi-page";

/**
 * One KPI or one report by key (`measure:nettoumsatz`, `report:monatsbericht`, URL-encoded). Keys
 * always hold a colon, so the static tab `reports` wins over it.
 */
export const Route = createFileRoute("/r/$ref/kpis/$key")({
  component: KpiRoute,
});

function KpiRoute() {
  const { ref, key } = Route.useParams();
  return <KpiPage currentRef={ref} elementKey={key} />;
}
