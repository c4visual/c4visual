import { createFileRoute } from "@tanstack/react-router";
import { headingNumber } from "../features/documents/arrive-at-heading";
import { KnowledgeReaderPage } from "../features/knowledge/knowledge-page";

/**
 * A knowledge source and its pages (#666). The address holds the ids of source and page and no system, so it survives an update, a rename and a
 * move. This route draws the page of its child too, so that the tree stays as it is from page to page. `prepared`: the state nobody has decided on.
 * `at`: the heading of the page where a hit of the search stands, counted from 1.
 */
export const Route = createFileRoute("/r/$ref/e/knowledge/$source")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { prepared?: true | undefined; at?: number | undefined } => ({
    prepared: search.prepared === true ? true : undefined,
    at: headingNumber(search.at),
  }),
  component: KnowledgeRoute,
});

function KnowledgeRoute() {
  const { ref, source } = Route.useParams();
  const { prepared, at } = Route.useSearch();
  return (
    <KnowledgeReaderPage
      key={`${source} ${prepared}`}
      currentRef={ref}
      source={source}
      prepared={prepared === true}
      at={at}
    />
  );
}
