import { createFileRoute } from "@tanstack/react-router";
import {
  type JourneySystem,
  parseJourneySystemSearch,
} from "../features/process-journey/journey-search";
import { ProcessJourneyPage } from "../features/process-journey/process-journey-page";
import { type ChangesSearch, parseChangesSearch } from "../features/scenarios/change-overlay";

/** `changes`: the change overlay; `system`: the steps a matrix cell opens highlighted. */
interface JourneySearch extends ChangesSearch {
  readonly system?: JourneySystem | undefined;
}

function parseJourneySearch(search: Record<string, unknown>): JourneySearch {
  return { ...parseChangesSearch(search), ...parseJourneySystemSearch(search) };
}

/**
 * Process journey of one process (`$id` = its DSL path, `o2c`): BPMN pane + journey pane;
 * `?changes=true` draws the change overlay of a compared ref; `?system=<element key>`
 * (or `none`: the steps on no system) opens it with the steps on that system highlighted, as a
 * cell of "Prozesse × Systeme" links it.
 */
export const Route = createFileRoute("/r/$ref/process/$id")({
  validateSearch: parseJourneySearch,
  component: ProcessJourneyRoute,
});

function ProcessJourneyRoute() {
  const { ref, id } = Route.useParams();
  const { changes, system } = Route.useSearch();
  return (
    <ProcessJourneyPage
      currentRef={ref}
      id={id}
      changes={changes === true}
      {...(system === undefined ? {} : { system })}
    />
  );
}
