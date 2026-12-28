import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { formatDateTime } from "../account/api-tokens";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { DocumentsLine } from "./interview-documents";
import { InterviewExpiryText } from "./interview-expiry";
import { FocusSummary } from "./interview-focus";
import { InterviewNextLink } from "./next-step";
import { ProcessLine } from "./process-line";
import { ownInterviewsQuery } from "./queries";

/** The columns of the InterviewAccess design's "Meine Interviews" table, in its order. */
const COLUMNS = ["department", "status", "expires", "activity", "action"] as const;

const COLUMN_LABELS = {
  department: "interview.participant.department",
  status: "interview.invitations.status",
  expires: "interview.participant.expires",
  activity: "interview.participant.activity",
  action: "interview.invitations.action",
} as const satisfies Readonly<Record<(typeof COLUMNS)[number], string>>;

export function MyInterviewsPage() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const session = useSession().data;
  const list = useInfiniteQuery({
    ...ownInterviewsQuery(session?.user.id ?? ""),
    enabled: !!session,
    refetchInterval: 10_000,
  });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const noRoleEmpty = session?.role === null && list.isSuccess && rows.length === 0;
  // The InterviewAccess design names the signed-in person before the subtitle.
  const name = session?.user.displayName;
  return (
    <>
      <PageHeader
        eyebrow={t("interview.participant.title")}
        title={t("interview.participant.title")}
        subtitle={
          name
            ? t("interview.participant.subtitle", { name })
            : t("interview.participant.subtitleUnnamed")
        }
      />
      {!session?.aiAvailable && !noRoleEmpty && (
        <DialogNote role="status">{t("interview.participant.unavailable")}</DialogNote>
      )}
      <Panel title={t("interview.participant.title")}>
        <p className="px-[18px] pt-[18px] pb-3.5 text-sm text-text-2">
          {t("interview.participant.intro")}
        </p>
        {list.isError ? (
          <PanelMessage>
            <span role="alert">{t("interview.participant.failed")}</span>{" "}
            <Button onClick={() => void list.refetch()}>{t("interview.invitations.retry")}</Button>
          </PanelMessage>
        ) : list.isPending ? (
          <PanelMessage>{t("interview.participant.loading")}</PanelMessage>
        ) : rows.length === 0 ? (
          <PanelMessage>
            {noRoleEmpty ? (
              <>
                <span>{t("shell.noAccess.title")}</span>{" "}
                <span>{t("shell.noAccess.description")}</span>
              </>
            ) : (
              t("interview.participant.empty")
            )}
          </PanelMessage>
        ) : (
          <div className="relative overflow-x-auto overflow-y-hidden">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr>
                  {COLUMNS.map((key) => (
                    <th
                      key={key}
                      scope="col"
                      className="whitespace-nowrap px-[18px] py-3 font-medium text-text-muted text-xs"
                    >
                      {t(COLUMN_LABELS[key])}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-border border-t">
                    <td className="px-[18px] py-4 font-medium">
                      <span className="flex flex-col gap-1">
                        {row.departmentName ?? t("interview.participant.unknownDepartment")}
                        <span className="font-normal">
                          <ProcessLine process={row.process} name={row.processName} />
                          <DocumentsLine documents={row.documents} />
                        </span>
                        {row.focus && (
                          <span className="font-normal">
                            <FocusSummary focus={row.focus} compact />
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-[18px] py-4">
                      <Chip tone="neutral" className="whitespace-nowrap font-medium">
                        {t(`interview.status.${row.status}`)}
                      </Chip>
                      {row.proposal && (
                        <span className="mt-1 block text-text-3">
                          {t("interview.participant.proposal", { number: row.proposal.number })} ·{" "}
                          {t(`proposals.status.${row.proposal.status}`)}
                          {row.proposal.changesRequested && row.proposal.canRead && (
                            <>
                              {" "}
                              <Chip tone="neutral" className="whitespace-nowrap font-medium">
                                {t("proposals.status.changesRequested")}
                              </Chip>
                            </>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="px-[18px] py-4">
                      <InterviewExpiryText row={row} />
                    </td>
                    <td className="px-[18px] py-4">
                      {row.lastParticipantActivityAt ? (
                        <time dateTime={row.lastParticipantActivityAt}>
                          {formatDateTime(locale, row.lastParticipantActivityAt)}
                        </time>
                      ) : (
                        t(
                          row.lastParticipantActivityAt === null
                            ? "interview.participant.notStarted"
                            : "interview.participant.never",
                        )
                      )}
                    </td>
                    <td className="px-[18px] py-4">
                      <InterviewNextLink row={row} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.hasNextPage && !list.isError && (
          <div className="border-border border-t p-4">
            <Button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {t("interview.invitations.more")}
            </Button>
          </div>
        )}
        {rows.length > 0 && (
          <div className="p-[18px] pt-3.5">
            <DialogNote role="status">{t("interview.participant.openingNotice")}</DialogNote>
          </div>
        )}
      </Panel>
    </>
  );
}
