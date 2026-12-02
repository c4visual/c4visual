import { createFileRoute } from "@tanstack/react-router";
import { parseAllTokensSearch } from "../features/admin/all-tokens";
import { AllTokensPage } from "../features/admin/all-tokens-page";

/** Every user's API tokens: admins only (docs/design/README.md, "API-Tokens (alle)"), `?q=`. */
export const Route = createFileRoute("/admin/api-tokens")({
  validateSearch: parseAllTokensSearch,
  component: AllTokensRoute,
});

function AllTokensRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AllTokensPage
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
