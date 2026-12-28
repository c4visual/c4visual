import { DocumentDraftParams } from "@c4visual/api-contract";
import {
  type DocumentKey,
  type DocumentTarget,
  isElementKey,
  type ProcessKey,
} from "@c4visual/model";
import { createFileRoute } from "@tanstack/react-router";
import { AiDraftPage } from "../features/document-editor/ai-draft-page";

interface AiDraftSearch {
  readonly document?: DocumentKey | undefined;
  readonly process?: ProcessKey | undefined;
  readonly step?: string | undefined;
  readonly about?: DocumentTarget["target"] | undefined;
  /** The draft that is there already. */
  readonly draft?: string | undefined;
}

/** „Mit KI entwerfen“ and „Mit KI überarbeiten“ (#577), from the place or the document somebody came from. */
export const Route = createFileRoute("/r/$ref/instructions_/draft")({
  validateSearch: (search: Record<string, unknown>): AiDraftSearch => {
    const { document, process, step, about } = search;
    const isAbout = (key: unknown): key is DocumentTarget["target"] =>
      typeof key === "string" && (isElementKey(key, "element") || isElementKey(key, "interface"));
    const known = typeof process === "string" && isElementKey(process, "process");
    return {
      document:
        typeof document === "string" && isElementKey(document, "document") ? document : undefined,
      process: known ? process : undefined,
      step: known && typeof step === "string" ? step : undefined,
      about: isAbout(about) ? about : undefined,
      draft: DocumentDraftParams.safeParse({ id: search.draft }).data?.id,
    };
  },
  component: AiDraftRoute,
});

function AiDraftRoute() {
  const { ref } = Route.useParams();
  const { document, process, step, about, draft } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AiDraftPage
      key={JSON.stringify([ref, document, process, step, about])}
      currentRef={ref}
      start={{ document, target: process ?? about, step }}
      draftId={draft}
      onDraft={(id) =>
        void navigate({ search: (before) => ({ ...before, draft: id }), replace: true })
      }
    />
  );
}
