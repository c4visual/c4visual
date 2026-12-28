import { isElementKey, type ProcessKey } from "@c4visual/model";
import { createFileRoute } from "@tanstack/react-router";
import { TestCasesPage } from "../features/test-cases/test-cases-page";

/** „Testfälle entwerfen“ (#578) for one process. */
export const Route = createFileRoute("/r/$ref/instructions_/test-cases")({
  validateSearch: ({
    process,
  }: Record<string, unknown>): { readonly process?: ProcessKey | undefined } => ({
    process: typeof process === "string" && isElementKey(process, "process") ? process : undefined,
  }),
  component: TestCasesRoute,
});

function TestCasesRoute() {
  const { ref } = Route.useParams();
  const { process } = Route.useSearch();
  return (
    <TestCasesPage key={JSON.stringify([ref, process])} currentRef={ref} processKey={process} />
  );
}
