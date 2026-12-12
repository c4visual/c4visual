import { createFileRoute } from "@tanstack/react-router";
import { CommentsPage } from "../features/process-comments/comments-page";
import { parseCommentsSearch } from "../features/process-comments/comments-search";

/**
 * "Architektur", tab Kommentare (ADR-0044): the comments on `main`'s processes for Experts and
 * admins, filtered by value stream, stage, department, process, kind, state, author, date and
 * „Prozess seither geändert“.
 */
export const Route = createFileRoute("/r/$ref/e/comments")({
  validateSearch: parseCommentsSearch,
  component: CommentsRoute,
});

function CommentsRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <CommentsPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
