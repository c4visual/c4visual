import { createFileRoute } from "@tanstack/react-router";
import { parseAuditSearch } from "../features/admin/audit";
import { AuditPage } from "../features/admin/audit-page";

/**
 * The audit log: admins only (docs/design/README.md, "Protokoll"), filtered by `?period=`,
 * `?kind=`, `?origin=`, `?ref=` and `?actor=`.
 */
export const Route = createFileRoute("/admin/audit")({
  validateSearch: parseAuditSearch,
  component: AuditRoute,
});

function AuditRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AuditPage
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
