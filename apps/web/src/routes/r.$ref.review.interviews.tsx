import { createFileRoute, redirect } from "@tanstack/react-router";
import { InterviewInvitationsPage } from "../features/interviews/invitation-page";
import { parseInviteSearch } from "../features/interviews/invite-link";

/**
 * Expert/admin invitation management, always at main. `inviteDepartment`, `inviteProcess` and
 * `inviteDocuments` open the invite dialog filled in (`features/interviews/invite-link.ts`, ADR-0017 2026-12-12).
 */
export const Route = createFileRoute("/r/$ref/review/interviews")({
  validateSearch: parseInviteSearch,
  beforeLoad: ({ params, search }) => {
    if (params.ref !== "main")
      // Another ref: a direct comparison stays with the ref it was picked on.
      throw redirect({
        to: "/r/$ref/review/interviews",
        params: { ref: "main" },
        search: {
          compare: undefined,
          inviteDepartment: search.inviteDepartment,
          inviteProcess: search.inviteProcess,
          inviteDocuments: search.inviteDocuments,
        },
      });
  },
  component: InterviewsRoute,
});

function InterviewsRoute() {
  const { inviteDepartment, inviteProcess, inviteDocuments } = Route.useSearch();
  return <InterviewInvitationsPage invite={{ inviteDepartment, inviteProcess, inviteDocuments }} />;
}
