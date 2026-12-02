import { createFileRoute } from "@tanstack/react-router";
import { InterfacesPage } from "../features/catalog/interfaces-page";
import { parseInterfacesSearch } from "../features/catalog/tables-search";

/**
 * "Architektur", tab Schnittstellen: the interface catalogue of the ref, filtered by
 * `?q=`, `?from=`, `?to=`, `?department=`, `?manual=`, `?findings=` and `?local=`.
 */
export const Route = createFileRoute("/r/$ref/e/interfaces")({
  validateSearch: parseInterfacesSearch,
  component: InterfacesRoute,
});

function InterfacesRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <InterfacesPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
