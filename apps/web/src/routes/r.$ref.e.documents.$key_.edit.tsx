import { ReaderReportId } from "@c4visual/api-contract";
import { createFileRoute } from "@tanstack/react-router";
import { WriteDocumentPage } from "../features/document-editor/write-document-page";

/**
 * The writing page of a document that is there. Not nested in its page (`$key_`), which has no outlet. `report`: the
 * report of a reader it is corrected for.
 */
export const Route = createFileRoute("/r/$ref/e/documents/$key_/edit")({
  validateSearch: (search: Record<string, unknown>): { report?: string | undefined } => ({
    report: ReaderReportId.safeParse(search.report).data,
  }),
  component: EditDocumentRoute,
});

function EditDocumentRoute() {
  const { ref, key } = Route.useParams();
  const { report } = Route.useSearch();
  return (
    <WriteDocumentPage
      key={`${ref}\n${key}`}
      currentRef={ref}
      documentKey={key}
      start={{}}
      report={report}
    />
  );
}
