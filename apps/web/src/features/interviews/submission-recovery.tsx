import { ROUTES } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { ApiRequestError, callApi, useSession } from "../../lib/api";
import { participantKey } from "./participant-queries";
import { interviewReviewProblem } from "./use-review";

/** Works after reload without a browser writer token. GET can only inspect/help the same attempt. */
export function ParticipantSubmissionRecovery(props: {
  readonly id: string;
  readonly onRefresh: () => Promise<unknown>;
  readonly onForbidden: () => void;
}) {
  const { t } = useTranslation();
  const viewer = useSession().data?.user.id ?? "";
  const status = useQuery({
    queryKey: [...participantKey(viewer, props.id), "submission"],
    queryFn: ({ signal }) =>
      callApi(ROUTES.interviewSubmission, { params: { id: props.id }, signal }),
    enabled: false,
    retry: false,
  });
  useEffect(() => {
    if (status.data !== undefined) void props.onRefresh();
  }, [status.data, props.onRefresh]);
  useEffect(() => {
    if (
      status.error instanceof ApiRequestError &&
      (status.error.status === 401 || status.error.status === 403)
    )
      props.onForbidden();
  }, [status.error, props.onForbidden]);
  return (
    <div className="space-y-3">
      {status.error && (
        <DialogNote role="status">{t(interviewReviewProblem(status.error))}</DialogNote>
      )}
      {status.data?.state === "unresolved" && (
        <DialogNote role="status">{t("interview.confirmation.unresolved")}</DialogNote>
      )}
      <Button disabled={status.isFetching} onClick={() => void status.refetch()}>
        {t(status.isFetching ? "interview.confirmation.checking" : "interview.confirmation.check")}
      </Button>
    </div>
  );
}
