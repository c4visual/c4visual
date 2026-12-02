import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import { RouteAnnouncer } from "../components/shell/route-announcer";
import { ErrorPage, NotFoundPage } from "../components/shell/status-page";

/** What every route's loader and `beforeLoad` get. */
export interface RouterContext {
  readonly queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: Root,
  notFoundComponent: NotFoundPage,
  errorComponent: ErrorPage,
});

/** Every page, and after it the live region that announces a page change. */
function Root() {
  return (
    <>
      <Outlet />
      <RouteAnnouncer />
    </>
  );
}
