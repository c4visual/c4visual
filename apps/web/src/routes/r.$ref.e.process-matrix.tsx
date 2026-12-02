import { createFileRoute } from "@tanstack/react-router";
import { ProcessMatrixPage } from "../features/catalog/process-matrix-page";
import { parseProcessMatrixSearch } from "../features/catalog/tables-search";

/**
 * "Architektur", tab Prozesse × Systeme: which process touches which system, filtered by
 * `?department=`.
 */
export const Route = createFileRoute("/r/$ref/e/process-matrix")({
  validateSearch: parseProcessMatrixSearch,
  component: ProcessMatrixRoute,
});

function ProcessMatrixRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ProcessMatrixPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
