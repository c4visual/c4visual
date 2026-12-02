import { createFileRoute } from "@tanstack/react-router";
import { TransactionsPage } from "../features/masterdata/transactions-page";

/**
 * "Stammdaten", tab Bewegungsdaten: the transaction data of the ref with their
 * origin, grain, header, fields, KPIs and snapshot. A record's page is `/r/$ref/masterdata/$id`.
 * The segment holds a hyphen, which no DSL id does, so it never shadows a record; the
 * former address `/r/$ref/masterdata/transactions` sends here unless a data id `transactions`
 * takes it.
 */
export const Route = createFileRoute("/r/$ref/masterdata/transaction-data")({
  component: TransactionsRoute,
});

function TransactionsRoute() {
  const { ref } = Route.useParams();
  return <TransactionsPage currentRef={ref} />;
}
