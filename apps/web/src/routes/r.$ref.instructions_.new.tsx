import { DocumentDraftParams, ReaderReportId } from "@c4visual/api-contract";
import { type DocumentTarget, isElementKey, type ProcessKey } from "@c4visual/model";
import { createFileRoute } from "@tanstack/react-router";
import { WriteDocumentPage } from "../features/document-editor/write-document-page";

interface NewDocumentSearch {
  readonly process?: ProcessKey | undefined;
  readonly step?: string | undefined;
  readonly about?: DocumentTarget["target"] | undefined;
  /** The report of a reader it is written from. */
  readonly report?: string | undefined;
  /** The draft of the AI it starts with (#577). */
  readonly draft?: string | undefined;
}

/** „Dokument schreiben“: the process, the step or the system it is written for, from the place somebody came from. */
export const Route = createFileRoute("/r/$ref/instructions_/new")({
  validateSearch: (search: Record<string, unknown>): NewDocumentSearch => {
    const { process, step, about } = search;
    const isTarget = (key: unknown): key is DocumentTarget["target"] =>
      typeof key === "string" && (isElementKey(key, "element") || isElementKey(key, "interface"));
    const known = typeof process === "string" && isElementKey(process, "process");
    return {
      process: known ? process : undefined,
      step: known && typeof step === "string" ? step : undefined,
      about: isTarget(about) ? about : undefined,
      report: ReaderReportId.safeParse(search.report).data,
      draft: DocumentDraftParams.safeParse({ id: search.draft }).data?.id,
    };
  },
  component: NewDocumentRoute,
});

function NewDocumentRoute() {
  const { ref } = Route.useParams();
  const { process, step, about, report, draft } = Route.useSearch();
  return (
    <WriteDocumentPage
      key={JSON.stringify([ref, process, step, about, draft])}
      currentRef={ref}
      documentKey={undefined}
      start={{ process, step, system: about }}
      report={report}
      aiDraft={draft}
    />
  );
}
