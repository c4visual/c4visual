import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import { ProcessEditPage } from "../features/process-edit/process-edit-page";
import { parseProcessEditSearch } from "../features/process-edit/process-edit-search";

/**
 * The process editor of one process (`$id` = its DSL path, `o2c`): the BPMN modeler beside the
 * linking panel; `?task=` selects and scrolls to a BPMN element, and follows the selection (a
 * replace navigation, so a reload or a shared link keeps it). Not nested in the journey
 * route (`$id_`), so the journey never renders it. A lazy chunk of its own (router code
 * splitting); the modeler loads only when the page shows it.
 */
export const Route = createFileRoute("/r/$ref/process/$id_/edit")({
  validateSearch: parseProcessEditSearch,
  component: ProcessEditRoute,
});

function ProcessEditRoute() {
  const { ref, id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const onTaskChange = useCallback(
    (task: string | null) =>
      void navigate({
        search: (previous) => ({ ...previous, task: task ?? undefined }),
        replace: true,
      }),
    [navigate],
  );
  // A fresh page per ref and process: the modeler's unsaved drawing belongs to one of each.
  return (
    <ProcessEditPage
      key={`${ref}\n${id}`}
      currentRef={ref}
      id={id}
      search={search}
      onTaskChange={onTaskChange}
    />
  );
}
