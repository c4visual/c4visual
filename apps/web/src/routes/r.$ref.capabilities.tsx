import { createFileRoute } from "@tanstack/react-router";
import {
  CapabilitiesPage,
  parseCapabilitiesSearch,
} from "../features/capabilities/capabilities-page";

/**
 * Capability heatmap: `?colorBy=local`, `?colorBy=property&property=criticality` or
 * `?colorBy=systemProperty&property=lifecycle`.
 */
export const Route = createFileRoute("/r/$ref/capabilities")({
  validateSearch: parseCapabilitiesSearch,
  component: CapabilitiesRoute,
});

function CapabilitiesRoute() {
  const { ref } = Route.useParams();
  return <CapabilitiesPage currentRef={ref} search={Route.useSearch()} />;
}
