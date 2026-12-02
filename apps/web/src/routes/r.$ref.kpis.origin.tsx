import { createFileRoute } from "@tanstack/react-router";
import { CoveragePage } from "../features/kpis/coverage-page";
import { parseCoverageSearch } from "../features/kpis/kpis-search";

/**
 * "Kennzahlen", tab Herkunft: the coverage report „Herkunft der Kennzahlen“ of the
 * ref, filtered by `?q=`, `?department=`, `?report=` and `?sourced=` (`yes`, `no`).
 */
export const Route = createFileRoute("/r/$ref/kpis/origin")({
  validateSearch: parseCoverageSearch,
  component: CoverageRoute,
});

function CoverageRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <CoveragePage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
