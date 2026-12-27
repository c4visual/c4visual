import { createFileRoute } from "@tanstack/react-router";
import { WaitingPage } from "../features/waiting/waiting-page";

/** "Prüfung", tab „Zu erledigen“ (#573): what waits for the Experts. */
export const Route = createFileRoute("/r/$ref/review/waiting")({
  component: WaitingRoute,
});

function WaitingRoute() {
  const { ref } = Route.useParams();
  return <WaitingPage key={ref} currentRef={ref} />;
}
