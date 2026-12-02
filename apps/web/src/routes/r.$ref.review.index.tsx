import { createFileRoute } from "@tanstack/react-router";
import { ProposalListPage } from "../features/proposals/proposal-list-page";
import { parseProposalListSearch } from "../features/proposals/proposal-list-search";

/**
 * "Prüfung", tab Vorschläge: the change proposals, filtered by `?status=`, `?scope=`,
 * `?department=`, `?origin=` and `?target=` (missing ones take the audience's defaults).
 */
export const Route = createFileRoute("/r/$ref/review/")({
  validateSearch: parseProposalListSearch,
  component: ReviewRoute,
});

function ReviewRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ProposalListPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
