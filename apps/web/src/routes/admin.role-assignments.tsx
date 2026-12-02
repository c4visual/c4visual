import { createFileRoute } from "@tanstack/react-router";
import { RoleAssignmentsPage } from "../features/admin/role-assignments-page";

/** Roles given to one person directly: admins only (docs/design/README.md, "Direkte Rollen"). */
export const Route = createFileRoute("/admin/role-assignments")({
  component: RoleAssignmentsPage,
});
