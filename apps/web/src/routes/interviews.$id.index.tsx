import { createFileRoute } from "@tanstack/react-router";
import { InterviewParticipantPage } from "../features/interviews/participant-page";
export const Route = createFileRoute("/interviews/$id/")({ component: Page });
function Page() {
  return <InterviewParticipantPage key={Route.useParams().id} id={Route.useParams().id} />;
}
