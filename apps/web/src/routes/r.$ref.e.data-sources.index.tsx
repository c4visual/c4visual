import { createFileRoute } from "@tanstack/react-router";
import { DataSourcesPage } from "../features/catalog/data-sources-page";
import { parseDataSourcesSearch } from "../features/catalog/tables-search";

/**
 * "Architektur", tab Datenquellen: the physical tables of the ref, filtered by
 * `?side=dwh` („Quellsysteme | DWH“), `?q=`, `?system=` and `?findings=`.
 */
export const Route = createFileRoute("/r/$ref/e/data-sources/")({
  validateSearch: parseDataSourcesSearch,
  component: DataSourcesRoute,
});

function DataSourcesRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <DataSourcesPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
