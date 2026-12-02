import { createFileRoute } from "@tanstack/react-router";
import { ErrorPage, NoAccessPage } from "../components/shell/status-page";
import { ConsentPage, type ConsentSearch } from "../features/oauth/consent-page";
import { useSession } from "../lib/api";
import { requireSession } from "../lib/auth";

/**
 * MCP sign-in (ADR-0034): the consent page, where the server's authorization endpoint
 * (`GET /oauth/authorize`) sends the browser with `?request=<the parameters>`, or with
 * `?error=<reason>` for a request it does not send back to the client. It needs a session like
 * every page: without one the sign-in opens (OIDC or the local admin) and comes back here. A user
 * without a role sees the no-access page: MCP needs viewer.
 */
export const Route = createFileRoute("/oauth/consent")({
  validateSearch: (search: Record<string, unknown>): ConsentSearch => ({
    request: typeof search.request === "string" ? search.request : undefined,
    error:
      typeof search.error === "string" && /^[a-z_]{1,64}$/.test(search.error)
        ? search.error
        : undefined,
  }),
  beforeLoad: async ({ context, location }) => ({
    access: await requireSession(context.queryClient, location.href),
  }),
  component: ConsentRoute,
  errorComponent: ErrorPage,
});

function ConsentRoute() {
  const session = useSession();
  const access = Route.useRouteContext({ select: (context) => context.access });
  const search = Route.useSearch();
  if (access === "forbidden" || session.data?.role === null) return <NoAccessPage />;
  return <ConsentPage search={search} />;
}
