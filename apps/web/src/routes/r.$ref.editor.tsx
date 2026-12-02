import { createFileRoute } from "@tanstack/react-router";
import { EditorPage } from "../features/editor/editor-page";
import { parseEditorSearch } from "../features/editor/editor-search";

/**
 * The Expert DSL editor: the files of the ref in Monaco, `?file=` (workspace path), `?line=` and
 * `?column=` (1-based) to open and reveal, `?endLine=` and `?endColumn=` (1-based, exclusive) to
 * select the range up to. A lazy chunk of its own (router code splitting); Monaco loads only when
 * the editor shows.
 */
export const Route = createFileRoute("/r/$ref/editor")({
  validateSearch: parseEditorSearch,
  component: EditorRoute,
});

function EditorRoute() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  return <EditorPage currentRef={ref} search={search} />;
}
