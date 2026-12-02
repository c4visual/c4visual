import type { InterviewInvitation } from "@c4visual/api-contract";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { interviewNextStep } from "./invitations";

/** The one link of an own interview for its state (`interviewNextStep`). */
export function InterviewNextLink(props: {
  readonly row: Pick<InterviewInvitation, "id" | "status" | "proposal">;
}) {
  const { t } = useTranslation();
  const step = interviewNextStep(props.row);
  return (
    <Button asChild variant="primary">
      {step === "viewProposal" ? (
        <Link to="/interviews/$id/proposal" params={{ id: props.row.id }}>
          {t("interview.next.viewProposal")}
        </Link>
      ) : (
        <Link to="/interviews/$id" params={{ id: props.row.id }}>
          {t(`interview.next.${step}`)}
        </Link>
      )}
    </Button>
  );
}
