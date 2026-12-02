import { createFileRoute } from "@tanstack/react-router";
import { parseMeasuresSearch } from "../features/kpis/kpis-search";
import { MeasuresPage } from "../features/kpis/measures-page";

/**
 * "Kennzahlen", tab Kennzahlen: the KPI catalogue of the ref, filtered by
 * `?q=`, `?department=` and `?withoutData=`.
 */
export const Route = createFileRoute("/r/$ref/kpis/")({
  validateSearch: parseMeasuresSearch,
  component: MeasuresRoute,
});

function MeasuresRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MeasuresPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
