import { createFileRoute } from "@tanstack/react-router";
import { CatalogPage } from "../features/catalog/catalog-page";

/** "Architektur": the catalog tree; each element opens `/r/$ref/e/$key`. */
export const Route = createFileRoute("/r/$ref/e/")({
  component: CatalogRoute,
});

function CatalogRoute() {
  const { ref } = Route.useParams();
  return <CatalogPage currentRef={ref} />;
}
