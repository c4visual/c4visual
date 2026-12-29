import { RefOrCommit } from "@c4visual/api-contract";
import { createFileRoute, notFound, Outlet, retainSearchParams } from "@tanstack/react-router";
import { AppShell } from "../components/shell/app-shell";
import { AreaGate } from "../components/shell/area-gate";
import { useRememberRef } from "../components/shell/last-ref";
import { useSignInWhenSessionEnds } from "../components/shell/signed-in";
import { ErrorPage, NoAccessPage } from "../components/shell/status-page";
import { ImportProvider } from "../features/import/import-provider";
import { parseRefSearch } from "../features/scenarios/ref-search";
import { UploadProvider } from "../features/upload/upload-provider";
import { useSession } from "../lib/api";
import { requireSession } from "../lib/auth";

/**
 * Every page that shows model data lives under `/r/$ref` (a ref name, URL-encoded:
 * `scenario%2Ferp-2027`, or a commit id), so deep links stay valid. Anything else is not found.
 * The pages need a session: without one the sign-in opens and comes back to the same URL; a user
 * without a role sees the no-access page. The guard hands that over as `access` in the route
 * context instead of throwing, so the expected 403 passes no error boundary (and React reports
 * nothing on the console). A direct comparison (`compare`) is a search param of every page
 * at the ref, and every navigation inside `/r/$ref` keeps it.
 */
export const Route = createFileRoute("/r/$ref")({
  validateSearch: parseRefSearch,
  search: { middlewares: [retainSearchParams(["compare"])] },
  beforeLoad: async ({ params, context, location }) => {
    if (!RefOrCommit.safeParse(params.ref).success) throw notFound();
    return { access: await requireSession(context.queryClient, location.href) };
  },
  component: RefLayout,
  errorComponent: ErrorPage,
});

function RefLayout() {
  const { ref } = Route.useParams();
  const session = useSession();
  const access = Route.useRouteContext({ select: (context) => context.access });
  // A nullable identity never mounts workspace pages or company navigation, including after
  // a live role withdrawal. My Interviews remains separately reachable.
  if (access === "forbidden" || session.data?.role === null) return <NoAccessPage />;
  return <SignedInLayout currentRef={ref} />;
}

function SignedInLayout(props: { readonly currentRef: string }) {
  useSignInWhenSessionEnds();
  // The pages without a ref (`/account/…`) open the shell at this ref.
  useRememberRef(props.currentRef);
  // The upload and import dialogs of the ref, opened from page headers and the command palette.
  return (
    <UploadProvider currentRef={props.currentRef}>
      <ImportProvider currentRef={props.currentRef}>
        <AppShell currentRef={props.currentRef}>
          <AreaGate currentRef={props.currentRef}>
            <Outlet />
          </AreaGate>
        </AppShell>
      </ImportProvider>
    </UploadProvider>
  );
}
