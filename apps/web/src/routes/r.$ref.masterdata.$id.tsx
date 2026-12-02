import { createFileRoute } from "@tanstack/react-router";
import { MasterDataPage } from "../features/masterdata/master-data-page";
import { parseMasterDataMatrixSearch } from "../features/masterdata/matrix-search";
import { parseChangesSearch } from "../features/scenarios/change-overlay";

/**
 * Stammdaten map of one master-data object, or the page of one record (transaction data); `$id` is
 * its DSL path (`material`, `rechnung`); `?changes=true` draws the change overlay of a compared ref
 * on its data flow; `?q=`, `?leadingOnly=` and `?order=` filter the matrix under it. The tabs'
 * segments hold a hyphen, so every data id has this page; `matrix` and `transactions`, the tabs'
 * former segments, send to their tab when no data has that id.
 */
export const Route = createFileRoute("/r/$ref/masterdata/$id")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...parseMasterDataMatrixSearch(search),
    ...parseChangesSearch(search),
  }),
  component: MasterDataRoute,
});

function MasterDataRoute() {
  const { ref, id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MasterDataPage
      currentRef={ref}
      id={id}
      changes={search.changes === true}
      matrixSearch={search}
      onMatrixSearchChange={(next) =>
        void navigate({ search: (previous) => ({ ...previous, ...next }), replace: true })
      }
    />
  );
}
