import { createFileRoute } from "@tanstack/react-router";
import { ProcessListPage } from "../features/process-journey/process-list-page";
import { parseProcessMapSearch } from "../features/process-journey/process-map-search";

/**
 * The processes to pick a journey from, under the process map: `?stream=o2c&area=vertrieb&
 * stage=auftrag&hints=off&process=auftrag_erfassen` (`process-map-search.ts`).
 */
export const Route = createFileRoute("/r/$ref/process/")({
  validateSearch: parseProcessMapSearch,
  component: ProcessesRoute,
});

function ProcessesRoute() {
  const { ref } = Route.useParams();
  const navigate = Route.useNavigate();
  return (
    <ProcessListPage
      currentRef={ref}
      search={Route.useSearch()}
      onSearch={(search, replace) => void navigate({ search, ...(replace ? { replace } : {}) })}
    />
  );
}
