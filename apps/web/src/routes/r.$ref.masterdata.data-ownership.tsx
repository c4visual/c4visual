import { createFileRoute } from "@tanstack/react-router";
import { MasterDataPage } from "../features/masterdata/master-data-page";
import { parseMasterDataMatrixSearch } from "../features/masterdata/matrix-search";

/**
 * "Stammdaten", tab Datenhoheit: the Datenhoheitsmatrix, master data × systems, filtered by `?q=`,
 * `?leadingOnly=` and `?order=`. The segment holds a hyphen, which no DSL id does, so it
 * never shadows a data id (`/r/$ref/masterdata/$id`); the former address
 * `/r/$ref/masterdata/matrix` sends here unless a data id `matrix` takes it.
 */
export const Route = createFileRoute("/r/$ref/masterdata/data-ownership")({
  validateSearch: parseMasterDataMatrixSearch,
  component: MasterDataMatrixRoute,
});

function MasterDataMatrixRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MasterDataPage
      currentRef={ref}
      matrixSearch={search}
      onMatrixSearchChange={(next) =>
        void navigate({ search: (previous) => ({ ...previous, ...next }), replace: true })
      }
    />
  );
}
