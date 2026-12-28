import { RefSlug } from "@c4visual/api-contract";
import { createFileRoute } from "@tanstack/react-router";
import { headingNumber } from "../features/documents/arrive-at-heading";
import { DocumentPage } from "../features/documents/document-page";

/**
 * The page of one document by key (`document:einkauf.bestellen`, URL-encoded); a document's element page sends here.
 * `scenario`: the scenario a printed code came from, whose text may be another one than that of `main`.
 * `at`: the heading where a hit of the search stands, counted from 1.
 */
export const Route = createFileRoute("/r/$ref/e/documents/$key")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { scenario?: string | undefined; at?: number | undefined } => ({
    scenario: RefSlug.safeParse(search.scenario).data,
    at: headingNumber(search.at),
  }),
  component: DocumentRoute,
});

function DocumentRoute() {
  const { ref, key } = Route.useParams();
  const { scenario, at } = Route.useSearch();
  return <DocumentPage currentRef={ref} documentKey={key} printedFrom={scenario} at={at} />;
}
