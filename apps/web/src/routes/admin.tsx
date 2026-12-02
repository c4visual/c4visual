import { createFileRoute } from "@tanstack/react-router";
import { RefFreeLayout } from "../components/shell/signed-in";
import { ErrorPage } from "../components/shell/status-page";
import { requireSession } from "../lib/auth";

/**
 * The Administration pages (`/admin/role-mappings`): no model data, so no ref in the URL. They
 * need a session like every page at a ref; the shell shows the last ref opened in this tab. The
 * admin role is checked by each page (the "Nur für Administratoren." note) and by the server.
 */
export const Route = createFileRoute("/admin")({
  beforeLoad: async ({ context, location }) => ({
    access: await requireSession(context.queryClient, location.href),
  }),
  component: AdminLayout,
  errorComponent: ErrorPage,
});

function AdminLayout() {
  const access = Route.useRouteContext({ select: (context) => context.access });
  return <RefFreeLayout access={access} />;
}
