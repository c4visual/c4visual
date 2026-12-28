import { DocumentDraftParams, ReaderReportId } from "@c4visual/api-contract";
import { createFileRoute } from "@tanstack/react-router";
import { WriteDocumentPage } from "../features/document-editor/write-document-page";

/**
 * The writing page of a document that is there. Not nested in its page (`$key_`), which has no outlet. `report`: the
 * report of a reader it is corrected for; `draft`: the draft of the AI it is revised with (#577).
 */
export const Route = createFileRoute("/r/$ref/e/documents/$key_/edit")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { report?: string | undefined; draft?: string | undefined } => ({
    report: ReaderReportId.safeParse(search.report).data,
    draft: DocumentDraftParams.safeParse({ id: search.draft }).data?.id,
  }),
  component: EditDocumentRoute,
});

function EditDocumentRoute() {
  const { ref, key } = Route.useParams();
  const { report, draft } = Route.useSearch();
  return (
    <WriteDocumentPage
      key={`${ref}\n${key}\n${draft ?? ""}`}
      currentRef={ref}
      documentKey={key}
      start={{}}
      report={report}
      aiDraft={draft}
    />
  );
}
