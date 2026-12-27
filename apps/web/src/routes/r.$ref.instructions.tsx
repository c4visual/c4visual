import { createFileRoute } from "@tanstack/react-router";
import { InstructionsPage } from "../features/documents/instructions-page";
import { parseInstructionsSearch } from "../features/documents/instructions-search";

/**
 * „Anleitungen“: `?department=org:lager&role=role:lager.lagerist&list=tests&q=retoure` (`instructions-search.ts`), so a
 * company can link to the instructions of one department from its intranet.
 */
export const Route = createFileRoute("/r/$ref/instructions")({
  validateSearch: parseInstructionsSearch,
  component: InstructionsRoute,
});

function InstructionsRoute() {
  const { ref } = Route.useParams();
  const navigate = Route.useNavigate();
  return (
    <InstructionsPage
      key={ref}
      currentRef={ref}
      search={Route.useSearch()}
      onSearch={(search) => void navigate({ search, replace: true, resetScroll: false })}
    />
  );
}
