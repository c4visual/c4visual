import { createFileRoute } from "@tanstack/react-router";
import { KnowledgeReaderPage } from "../features/knowledge/knowledge-page";

/**
 * A knowledge source and its pages (#666). The address holds the ids of source and page and no system, so it survives an update, a rename and a
 * move. This route draws the page of its child too, so that the tree stays as it is from page to page. `prepared`: the state nobody has decided on.
 */
export const Route = createFileRoute("/r/$ref/e/knowledge/$source")({
  validateSearch: (search: Record<string, unknown>): { prepared?: true | undefined } => ({
    prepared: search.prepared === true ? true : undefined,
  }),
  component: KnowledgeRoute,
});

function KnowledgeRoute() {
  const { ref, source } = Route.useParams();
  const { prepared } = Route.useSearch();
  return (
    <KnowledgeReaderPage
      key={`${source} ${prepared}`}
      currentRef={ref}
      source={source}
      prepared={prepared === true}
    />
  );
}
