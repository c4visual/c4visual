import { createFileRoute } from "@tanstack/react-router";
import { ElementPage } from "../features/element/element-page";

/** One element by key (`element:erp.pps`, URL-encoded): details, usage, diagnostics. */
export const Route = createFileRoute("/r/$ref/e/$key")({
  component: ElementRoute,
});

function ElementRoute() {
  const { ref, key } = Route.useParams();
  return <ElementPage currentRef={ref} elementKey={key} />;
}
