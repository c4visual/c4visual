import { createFileRoute, redirect } from "@tanstack/react-router";

/** `/admin` opens the first Administration tab, Rollen-Zuordnung. */
export const Route = createFileRoute("/admin/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/role-mappings", replace: true });
  },
});
