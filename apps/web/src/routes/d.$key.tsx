import { RefSlug } from "@c4visual/api-contract";
import { createFileRoute } from "@tanstack/react-router";
import { ErrorPage, NoAccessPage } from "../components/shell/status-page";
import { DocumentLinkPage } from "../features/documents/document-link-page";
import { documentKeyOf } from "../features/documents/document-page";
import { requireSession } from "../lib/auth";

/**
 * The address on a printed document, in its QR code (#559): the document's key and, for a print from a scenario,
 * the scenario. Never change it: the sheets hang in the hall. Without a session the sign-in opens and comes back.
 */
export const Route = createFileRoute("/d/$key")({
  validateSearch: (search: Record<string, unknown>): { scenario?: string | undefined } => ({
    scenario: RefSlug.safeParse(search.scenario).data,
  }),
  beforeLoad: async ({ context, location }) => ({
    access: await requireSession(context.queryClient, location.href),
  }),
  component: PrintedCodeRoute,
  errorComponent: ErrorPage,
});

function PrintedCodeRoute() {
  const { key } = Route.useParams();
  const { scenario } = Route.useSearch();
  const access = Route.useRouteContext({ select: (context) => context.access });
  if (access === "forbidden") return <NoAccessPage />;
  return <DocumentLinkPage documentKey={documentKeyOf(key)} scenario={scenario} />;
}
