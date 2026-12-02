import { createFileRoute } from "@tanstack/react-router";
import { parseLocalElementsSearch } from "../features/proposals/local-elements";
import { LocalElementsPage } from "../features/proposals/local-elements-page";
import { useLocalReviewActions } from "../features/proposals/local-review-actions";

/** "Prüfung", tab Lokale Elemente: the departments' shadow IT, filtered by `?department=`. */
export const Route = createFileRoute("/r/$ref/review/local")({
  validateSearch: parseLocalElementsSearch,
  component: LocalElementsRoute,
});

function LocalElementsRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const review = useLocalReviewActions(ref);
  return (
    <>
      <LocalElementsPage
        currentRef={ref}
        search={search}
        onSearchChange={(next) => void navigate({ search: next, replace: true })}
        actions={review.actions}
      />
      {review.dialog}
    </>
  );
}
