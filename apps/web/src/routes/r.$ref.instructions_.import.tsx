import { createFileRoute } from "@tanstack/react-router";
import { WordImportPage } from "../features/word-import/word-import-page";

/** „Word-Dateien einbringen“; the version in the address is the one the proposals are for. */
export const Route = createFileRoute("/r/$ref/instructions_/import")({
  component: WordImportRoute,
});

function WordImportRoute() {
  const { ref } = Route.useParams();
  return <WordImportPage key={ref} currentRef={ref} />;
}
