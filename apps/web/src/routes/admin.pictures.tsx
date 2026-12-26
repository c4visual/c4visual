import { createFileRoute } from "@tanstack/react-router";
import { parsePicturesSearch } from "../features/admin/pictures";
import { PicturesPage } from "../features/admin/pictures-page";

/** The pictures of documents: admins only (ADR-0049 §6), `?list=` and `?page=`. */
export const Route = createFileRoute("/admin/pictures")({
  validateSearch: parsePicturesSearch,
  component: PicturesRoute,
});

function PicturesRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PicturesPage search={search} onSearchChange={(next) => void navigate({ search: next })} />
  );
}
