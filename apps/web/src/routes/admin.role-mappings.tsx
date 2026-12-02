import { createFileRoute } from "@tanstack/react-router";
import { RoleMappingsPage } from "../features/admin/role-mappings-page";

/** IdP group → role mappings: admins only (docs/design/README.md, "Rollen-Zuordnung"). */
export const Route = createFileRoute("/admin/role-mappings")({
  component: RoleMappingsPage,
});
