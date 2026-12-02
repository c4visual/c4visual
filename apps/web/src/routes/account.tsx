import { createFileRoute } from "@tanstack/react-router";
import { RefFreeLayout } from "../components/shell/signed-in";
import { ErrorPage } from "../components/shell/status-page";
import { requireSession } from "../lib/auth";

/**
 * The account pages (`/account/api-tokens`): no model data, so no ref in the URL. They need a
 * session like every page at a ref; the shell shows the last ref opened in this tab.
 */
export const Route = createFileRoute("/account")({
  beforeLoad: async ({ context, location }) => ({
    access: await requireSession(context.queryClient, location.href),
  }),
  component: AccountLayout,
  errorComponent: ErrorPage,
});

function AccountLayout() {
  const access = Route.useRouteContext({ select: (context) => context.access });
  return <RefFreeLayout access={access} />;
}
