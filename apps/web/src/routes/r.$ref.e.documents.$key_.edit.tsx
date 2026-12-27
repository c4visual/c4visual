import { createFileRoute } from "@tanstack/react-router";
import { WriteDocumentPage } from "../features/document-editor/write-document-page";

/** The writing page of a document that is there. Not nested in its page (`$key_`), which has no outlet. */
export const Route = createFileRoute("/r/$ref/e/documents/$key_/edit")({
  component: EditDocumentRoute,
});

function EditDocumentRoute() {
  const { ref, key } = Route.useParams();
  return <WriteDocumentPage key={`${ref}\n${key}`} currentRef={ref} documentKey={key} start={{}} />;
}
