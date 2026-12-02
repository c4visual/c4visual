import { createFileRoute } from "@tanstack/react-router";
import { LocalAccountsPage } from "../features/admin/local-accounts-page";

/** Accounts an admin creates for people without a company login: admins only (ADR-0038). */
export const Route = createFileRoute("/admin/local-accounts")({
  component: LocalAccountsPage,
});
