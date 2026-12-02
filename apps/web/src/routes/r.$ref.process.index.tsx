import { createFileRoute } from "@tanstack/react-router";
import { ProcessListPage } from "../features/process-journey/process-list-page";

/** The processes to pick a journey from. */
export const Route = createFileRoute("/r/$ref/process/")({
  component: ProcessesRoute,
});

function ProcessesRoute() {
  const { ref } = Route.useParams();
  return <ProcessListPage currentRef={ref} />;
}
