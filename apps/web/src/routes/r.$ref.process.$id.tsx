import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import {
  type JourneySystem,
  parseJourneyRailSearch,
  parseJourneyStepSearch,
  parseJourneySystemSearch,
} from "../features/process-journey/journey-search";
import { ProcessJourneyPage } from "../features/process-journey/process-journey-page";
import { type ChangesSearch, parseChangesSearch } from "../features/scenarios/change-overlay";

/**
 * `changes`: the change overlay; `system`: the steps a matrix cell opens highlighted; `step`: the
 * step the page shows; `rail`: the tab the rail opens at.
 */
interface JourneySearch extends ChangesSearch {
  readonly system?: JourneySystem | undefined;
  readonly step?: string | undefined;
  readonly rail?: "instructions" | undefined;
}

function parseJourneySearch(search: Record<string, unknown>): JourneySearch {
  return {
    ...parseChangesSearch(search),
    ...parseJourneySystemSearch(search),
    ...parseJourneyStepSearch(search),
    ...parseJourneyRailSearch(search),
  };
}

/**
 * Process journey of one process (`$id` = its DSL path, `o2c`): BPMN pane + journey pane;
 * `?changes=true` draws the change overlay of a compared ref; `?system=<element key>`
 * (or `none`: the steps on no system) opens it with the steps on that system highlighted, as a
 * cell of "Prozesse × Systeme" links it. `?step=<step id>` opens it at that step and follows the
 * chosen one (#489), with replace and without moving the scroll, so Back returns to the step.
 */
export const Route = createFileRoute("/r/$ref/process/$id")({
  validateSearch: parseJourneySearch,
  component: ProcessJourneyRoute,
});

function ProcessJourneyRoute() {
  const { ref, id } = Route.useParams();
  const { changes, system, step, rail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const onStepChange = useCallback(
    (next: string | undefined) =>
      void navigate({
        search: (previous) => ({ ...previous, step: next }),
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  );
  return (
    <ProcessJourneyPage
      currentRef={ref}
      id={id}
      changes={changes === true}
      onStepChange={onStepChange}
      {...(system === undefined ? {} : { system })}
      {...(step === undefined ? {} : { step })}
      {...(rail === undefined ? {} : { rail })}
    />
  );
}
