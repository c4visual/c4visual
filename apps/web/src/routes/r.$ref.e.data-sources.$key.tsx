import { createFileRoute } from "@tanstack/react-router";
import { TablePage } from "../features/catalog/table-page";

/**
 * The page of one physical table by key (`schema:bi_mart.fakt_umsatz`,
 * URL-encoded); a table's element page sends here.
 */
export const Route = createFileRoute("/r/$ref/e/data-sources/$key")({
  component: TableRoute,
});

function TableRoute() {
  const { ref, key } = Route.useParams();
  return <TablePage currentRef={ref} tableKey={key} />;
}
