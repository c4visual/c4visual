import { createFileRoute } from "@tanstack/react-router";
import { DataModelPage } from "../features/masterdata/data-model-page";
import { parseDataModelSearch } from "../features/masterdata/data-model-search";

/**
 * "Stammdaten", tab Datenmodell: „Diagramm | Busmatrix“. Search
 * `view=busMatrix` (the bus matrix; absent: the diagram), `focus` (a record's key: its star) and
 * `colorBy=leadingSystem` or `colorBy=standard` („Einfärben nach“; absent: Führendes
 * System). The segment holds a hyphen, which no DSL id does, so
 * it never shadows a data id (`/r/$ref/masterdata/$id`).
 */
export const Route = createFileRoute("/r/$ref/masterdata/data-model")({
  validateSearch: parseDataModelSearch,
  component: DataModelRoute,
});

function DataModelRoute() {
  const { ref } = Route.useParams();
  return <DataModelPage currentRef={ref} search={Route.useSearch()} />;
}
