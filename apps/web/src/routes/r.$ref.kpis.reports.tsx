import { createFileRoute } from "@tanstack/react-router";
import { parseReportsSearch } from "../features/kpis/kpis-search";
import { ReportsPage } from "../features/kpis/reports-page";

/**
 * "Kennzahlen", tab Berichte: the report inventory of the ref, filtered by
 * `?q=` and `?department=`.
 */
export const Route = createFileRoute("/r/$ref/kpis/reports")({
  validateSearch: parseReportsSearch,
  component: ReportsRoute,
});

function ReportsRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ReportsPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
