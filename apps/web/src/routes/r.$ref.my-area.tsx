import { createFileRoute } from "@tanstack/react-router";
import { MyAreaPage, parseMyAreaSearch } from "../features/my-area/my-area-page";

/** "Mein Bereich": one department (`?department=org:vertrieb`; default: the user's own). */
export const Route = createFileRoute("/r/$ref/my-area")({
  validateSearch: parseMyAreaSearch,
  component: MyAreaRoute,
});

function MyAreaRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MyAreaPage
      currentRef={ref}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
