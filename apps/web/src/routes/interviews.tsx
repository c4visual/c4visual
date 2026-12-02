import { createFileRoute } from "@tanstack/react-router";
import { ParticipantShell } from "../features/interviews/participant-shell";
import { requireIdentity } from "../lib/auth";
export const Route = createFileRoute("/interviews")({
  beforeLoad: ({ context, location }) => requireIdentity(context.queryClient, location.href),
  component: ParticipantShell,
});
