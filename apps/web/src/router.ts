import type { QueryClient } from "@tanstack/react-query";
import { createRouter, type RouterHistory } from "@tanstack/react-router";
import { routeTree } from "./generated/route-tree.gen";

/**
 * The app's router on the generated file-route tree (src/routes → src/generated). `history`
 * defaults to the browser history; tests pass a memory history.
 */
export function createAppRouter(options: {
  readonly queryClient: QueryClient;
  readonly history?: RouterHistory;
}) {
  return createRouter({
    routeTree,
    context: { queryClient: options.queryClient },
    history: options.history,
    defaultPreload: "intent",
    scrollRestoration: true,
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
