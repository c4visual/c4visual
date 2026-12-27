import { createFileRoute, useLocation } from "@tanstack/react-router";
import { InstructionsPage } from "../features/documents/instructions-page";
import { parseInstructionsSearch } from "../features/documents/instructions-search";

/**
 * „Anleitungen“: `?department=org:lager&role=role:lager.lagerist&list=tests` (`instructions-search.ts`), so a company can
 * link to the instructions of one department from its intranet.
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
      query={useLocation({ select: ({ state }) => state.instructionsQuery }) ?? ""}
      onSearch={(search, query) =>
        void navigate({
          search,
          state: query === "" ? {} : { instructionsQuery: query },
          replace: true,
          resetScroll: false,
        })
      }
    />
  );
}
