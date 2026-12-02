import { createFileRoute } from "@tanstack/react-router";
import { InterviewProposalPage } from "../features/interviews/participant-proposal";
export const Route = createFileRoute("/interviews/$id/proposal")({ component: Page });
function Page() {
  return <InterviewProposalPage key={Route.useParams().id} id={Route.useParams().id} />;
}
