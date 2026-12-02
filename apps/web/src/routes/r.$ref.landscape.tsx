import { createFileRoute } from "@tanstack/react-router";
import { LandscapePage } from "../features/landscape/landscape-page";
import { parseLandscapeSearch } from "../features/landscape/landscape-search";

/** Company landscape with drill-down: `?level=L2&focus=element%3Aerp&grouping=site`. */
export const Route = createFileRoute("/r/$ref/landscape")({
  validateSearch: parseLandscapeSearch,
  component: LandscapeRoute,
});

function LandscapeRoute() {
  const { ref } = Route.useParams();
  return <LandscapePage currentRef={ref} search={Route.useSearch()} />;
}
