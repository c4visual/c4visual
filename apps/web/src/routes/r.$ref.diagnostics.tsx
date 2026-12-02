import { createFileRoute } from "@tanstack/react-router";
import { DiagnosticsPage, parseDiagnosticsSearch } from "../features/diagnostics/diagnostics-page";

/** Diagnostics of the ref, filtered by `?severity=`, `?department=` and `?code=`. */
export const Route = createFileRoute("/r/$ref/diagnostics")({
  validateSearch: parseDiagnosticsSearch,
  component: DiagnosticsRoute,
});

function DiagnosticsRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <DiagnosticsPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
