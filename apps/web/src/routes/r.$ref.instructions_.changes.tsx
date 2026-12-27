import { createFileRoute } from "@tanstack/react-router";
import { parseAffectedDocumentsSearch } from "../features/documents/affected-documents";
import { AffectedDocumentsPage } from "../features/documents/affected-documents-page";

/** „Betroffene Dokumente“ (#574): `?department=org:lager&kind=test_case`, with `compare` as on every page at a ref. */
export const Route = createFileRoute("/r/$ref/instructions_/changes")({
  validateSearch: parseAffectedDocumentsSearch,
  component: AffectedDocumentsRoute,
});

function AffectedDocumentsRoute() {
  const { ref } = Route.useParams();
  const navigate = Route.useNavigate();
  const search = Route.useSearch();
  return (
    <AffectedDocumentsPage
      key={ref}
      currentRef={ref}
      search={search}
      onSearch={(change) =>
        void navigate({ search: { ...search, ...change }, replace: true, resetScroll: false })
      }
    />
  );
}
