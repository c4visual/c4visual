import { createFileRoute, redirect } from "@tanstack/react-router";
import { InterviewInvitationsPage } from "../features/interviews/invitation-page";
export const Route = createFileRoute("/r/$ref/review/interviews")({
  beforeLoad: ({ params }) => {
    if (params.ref !== "main")
      // Another ref: a direct comparison stays with the ref it was picked on.
      throw redirect({
        to: "/r/$ref/review/interviews",
        params: { ref: "main" },
        search: { compare: undefined },
      });
  },
  component: InterviewInvitationsPage,
});
