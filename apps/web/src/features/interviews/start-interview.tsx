import { type InterviewInvitation, OPEN_INTERVIEW_STATUSES } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { useAudience } from "../../preferences/audience-provider";
import { formatDateTime } from "../account/api-tokens";
import { useReloadSessionWhenForbidden } from "../admin/admin-page";
import { Chip, Panel } from "../views/ui/panel";
import { canStartInterview, invitationProblem } from "./invitations";
import { InterviewNextLink } from "./next-step";
import { ownInterviewsQuery, useStartInterview } from "./queries";

const OPEN_STATUSES: ReadonlySet<InterviewInvitation["status"]> = new Set(OPEN_INTERVIEW_STATUSES);

/**
 * Mein Bereich's interview entry, one action per state: without an open interview of the
 * department „Interview beginnen“ creates (or finds) it and goes in; with one, its own next step
 * (`InterviewNextLink`) is the only action. When another person is interviewed about the same
 * department, the start stays here to show that notice, with the link.
 */
export function StartInterview(props: {
  readonly department: OrgKey;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const session = useSession().data;
  const { audience } = useAudience();
  const [denied, setDenied] = useState(false);
  const available =
    !denied && canStartInterview(session, props.department, props.currentRef, audience);
  const viewer = session?.user.id ?? "";
  const mine = useInfiniteQuery({ ...ownInterviewsQuery(viewer), enabled: available });
  const start = useStartInterview(viewer, () => setDenied(true));
  const forbidden = denied || isForbidden(mine.error) || isForbidden(start.error);
  useReloadSessionWhenForbidden(forbidden);
  useEffect(() => {
    if (forbidden) setDenied(true);
  }, [forbidden]);
  if (!available || forbidden) return null;
  const rows = mine.data?.pages.flatMap((page) => page.items) ?? [];
  const existing = rows.find(
    (row) => row.department === props.department && OPEN_STATUSES.has(row.status),
  );
  const latest = rows.find((row) => row.id === start.data?.invitation.id);
  const accepted = latest ?? start.data?.invitation ?? existing;
  const begin = () =>
    start.mutate(
      { department: props.department },
      {
        onSuccess: (result) => {
          if (result.otherOpenInterviews === 0)
            void navigate({ to: "/interviews/$id", params: { id: result.invitation.id } });
        },
      },
    );
  return (
    <Panel title={t("interview.start.title")} bodyClassName="flex flex-col items-start gap-3 p-4">
      <p className="text-sm text-text-3">{t("interview.start.hint")}</p>
      {accepted ? (
        <DialogNote role="status">
          {start.data?.created === false && <>{t("interview.start.existing")} </>}
          {t("interview.start.yours")}{" "}
          <Chip tone="neutral">{t(`interview.status.${accepted.status}`)}</Chip>{" "}
          {accepted.status === "invited" && (
            <>
              {t("interview.invitations.validUntil", {
                date: formatDateTime(locale, accepted.expiresAt),
              })}{" "}
            </>
          )}
          <InterviewNextLink row={accepted} />
        </DialogNote>
      ) : (
        !mine.isPending && (
          <Button variant="primary" disabled={start.isPending} onClick={begin}>
            {t(start.isPending ? "interview.start.preparing" : "interview.start.action")}
          </Button>
        )
      )}
      {(start.data?.otherOpenInterviews ?? 0) > 0 && (
        <DialogNote role="status">
          {t("interview.invitations.otherOpen", { count: start.data?.otherOpenInterviews })}
        </DialogNote>
      )}
      {start.isError && <DialogNote role="alert">{t(invitationProblem(start.error))}</DialogNote>}
      {mine.isError && (
        <DialogNote role="alert">
          {t("interview.invitations.loadFailed")}{" "}
          <Button onClick={() => void mine.refetch()}>{t("interview.invitations.retry")}</Button>
        </DialogNote>
      )}
    </Panel>
  );
}
