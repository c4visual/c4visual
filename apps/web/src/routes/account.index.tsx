import { createFileRoute, redirect } from "@tanstack/react-router";

/** `/account` opens the API tokens, its only page. */
export const Route = createFileRoute("/account/")({
  beforeLoad: () => {
    throw redirect({ to: "/account/api-tokens", replace: true });
  },
});
