import { createFileRoute } from "@tanstack/react-router";
import { parsePeopleSearch } from "../features/admin/person-access";
import { PersonAccessPage } from "../features/admin/person-access-page";

/** One person's access, for offboarding: admins only (docs/design/README.md, "Personen"), `?user=`. */
export const Route = createFileRoute("/admin/people")({
  validateSearch: parsePeopleSearch,
  component: PersonAccessRoute,
});

function PersonAccessRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PersonAccessPage
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
