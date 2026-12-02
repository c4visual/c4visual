import { createFileRoute } from "@tanstack/react-router";
import { ApiTokensPage } from "../features/account/api-tokens-page";

/** The caller's own API tokens: every role (docs/design/README.md, "API-Tokens"). */
export const Route = createFileRoute("/account/api-tokens")({
  component: ApiTokensPage,
});
