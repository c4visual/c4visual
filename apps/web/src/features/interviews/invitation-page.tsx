import type {
  InterviewInvitation,
  InterviewInvitationResponse,
  PendingInterviewInvitation,
} from "@c4visual/api-contract";
import { allElements, isArchivedProcess } from "@c4visual/model";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { formatDateTime } from "../account/api-tokens";
import { useReloadSessionWhenForbidden } from "../admin/admin-page";
import { INPUT } from "../admin/role-fields";
import { ReviewTabs } from "../proposals/review-tabs";
import { compiledQuery } from "../views/compiled";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { DocumentsLine } from "./interview-documents";
import { InterviewExpiryText } from "./interview-expiry";
import { FocusSummary } from "./interview-focus";
import {
  type InterviewDocumentChoice,
  type InterviewProcessChoice,
  InviteDialog,
  RevokeInvitationDialog,
  RevokePendingInvitationDialog,
} from "./invitation-dialogs";
import {
  canCancelInvitation,
  canManageInvitations,
  knownAccountLabel,
  myInterviewsLink,
} from "./invitations";
import type { InviteSearch } from "./invite-link";
import { ProcessLine } from "./process-line";
import {
  invitationListQuery,
  knownInterviewUsersQuery,
  pendingInvitationListQuery,
} from "./queries";

/** `invite`: the deep link's department and process, which open the invite dialog filled in. */
export function InterviewInvitationsPage(props: { readonly invite?: InviteSearch } = {}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { locale } = useLocale();
  const session = useSession().data;
  const [denied, setDenied] = useState(false);
  const allowed = canManageInvitations(session) && !denied;
  const viewer = session?.user.id ?? "";
  const list = useInfiniteQuery({ ...invitationListQuery(viewer), enabled: allowed });
  const people = useInfiniteQuery({ ...knownInterviewUsersQuery(viewer), enabled: allowed });
  const waiting = useInfiniteQuery({ ...pendingInvitationListQuery(viewer), enabled: allowed });
  const main = useQuery({ ...compiledQuery("main"), enabled: allowed });
  const [inviting, setInviting] = useState(false);
  /** What the dialog opens with: the deep link's department and process, else nothing. */
  const [opening, setOpening] = useState<{
    readonly department?: string | undefined;
    readonly process?: string | undefined;
    readonly documents?: readonly InterviewDocumentChoice[] | undefined;
    /** How many documents the link names: more than `documents` when main lost some. */
    readonly chosen?: number | undefined;
  }>({});
  const [revoking, setRevoking] = useState<InterviewInvitation>();
  const [created, setCreated] = useState<InterviewInvitationResponse>();
  const [createdPending, setCreatedPending] = useState<PendingInterviewInvitation>();
  const [revokingPending, setRevokingPending] = useState<PendingInterviewInvitation>();
  const [revoked, setRevoked] = useState(false);
  const heading = useRef<HTMLDivElement>(null);
  const forbidden =
    denied ||
    isForbidden(list.error) ||
    isForbidden(people.error) ||
    isForbidden(main.error) ||
    isForbidden(waiting.error);
  useReloadSessionWhenForbidden(forbidden);
  useEffect(() => {
    if (forbidden) {
      setDenied(true);
      setInviting(false);
      setRevoking(undefined);
      setCreated(undefined);
      setCreatedPending(undefined);
      setRevokingPending(undefined);
      setRevoked(false);
    }
  }, [forbidden]);
  const users = people.data?.pages.flatMap((page) => page.users) ?? [];
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const pendingRows = waiting.data?.pages.flatMap((page) => page.items) ?? [];
  const departments =
    main.data === undefined
      ? []
      : allElements(main.data.model)
          .filter((item) => item.kind === "department")
          .map((item) => ({ key: item.key as `org:${string}`, name: item.name }))
          .sort((a, b) => a.name.localeCompare(b.name, locale));
  // The processes on main the dialog offers per department: not archived, sorted by name.
  const processes: InterviewProcessChoice[] =
    main.data === undefined
      ? []
      : allElements(main.data.model)
          .flatMap((item) =>
            item.kind === "process" && !isArchivedProcess(main.data.model, item)
              ? [{ key: item.key, name: item.name, department: item.department }]
              : [],
          )
          .sort((a, b) => a.name.localeCompare(b.name, locale));
  const linked = props.invite ?? {};
  const linkedDepartment =
    linked.inviteDepartment ??
    (linked.inviteProcess === undefined
      ? undefined
      : processes.find((item) => item.key === linked.inviteProcess)?.department);
  const hasLink = linked.inviteDepartment !== undefined || linked.inviteProcess !== undefined;
  // The deep link opens the dialog once main is loaded (the process names its department there),
  // then leaves the address, so a reload or Back does not open it again.
  useEffect(() => {
    if (!hasLink || !allowed || session?.aiAvailable !== true || main.isPending) return;
    // The chosen documents are read from main: without it the page offers a retry, and the link waits.
    if (linked.inviteDocuments !== undefined && main.data === undefined) return;
    setOpening({
      department: linkedDepartment,
      process: linked.inviteProcess,
      documents: linked.inviteDocuments?.flatMap((key) => {
        const document = main.data?.model.elements[key];
        return document?.kind === "document" && document.department === linkedDepartment
          ? [{ key, name: document.name }]
          : [];
      }),
      chosen: linked.inviteDocuments?.length,
    });
    setInviting(true);
    void navigate({
      to: "/r/$ref/review/interviews",
      params: { ref: "main" },
      search: (previous) => ({
        ...previous,
        inviteDepartment: undefined,
        inviteProcess: undefined,
        inviteDocuments: undefined,
      }),
      replace: true,
    });
  }, [
    hasLink,
    allowed,
    session?.aiAvailable,
    main.isPending,
    linkedDepartment,
    linked.inviteProcess,
    linked.inviteDocuments,
    main.data,
    navigate,
  ]);
  const processName = (row: { process?: string | null; processName?: string | null }) =>
    row.process == null
      ? undefined
      : (row.processName ?? processes.find((item) => item.key === row.process)?.name);
  const personName = (id: string) => {
    const person = users.find((user) => user.id === id);
    return person === undefined
      ? t("interview.invitations.unresolvedAccount")
      : knownAccountLabel(person, t("interview.invitations.unnamedAccount"));
  };
  const departmentName = (key: string) =>
    departments.find((item) => item.key === key)?.name ??
    t(
      main.isSuccess
        ? "interview.invitations.unknownDepartment"
        : "interview.invitations.unresolvedDepartment",
      { id: key },
    );
  if (!allowed || forbidden)
    return (
      <>
        <div ref={heading} tabIndex={-1}>
          <PageHeader
            eyebrow={t("proposals.page.title")}
            title={t("interview.invitations.title")}
          />
        </div>
        <Panel>
          <PanelMessage>{t("interview.invitations.onlyExperts")}</PanelMessage>
        </Panel>
      </>
    );
  return (
    <>
      <div ref={heading} tabIndex={-1}>
        <PageHeader
          eyebrow={t("proposals.page.title")}
          title={t("interview.invitations.title")}
          subtitle={t("interview.invitations.mainOnly")}
          actions={
            session?.aiAvailable === true ? (
              <Button
                variant="primary"
                onClick={() => {
                  setOpening({});
                  setInviting(true);
                }}
              >
                {t("interview.invitations.invite")}
              </Button>
            ) : undefined
          }
        />
      </div>
      <ReviewTabs currentRef="main" active="interviews" proposals={undefined} local={undefined} />
      {session?.aiAvailable !== true && (
        <DialogNote role="status">{t("interview.invitations.unavailableManage")}</DialogNote>
      )}
      {created && (
        <DialogNote role="status">
          {t("interview.invitations.created", {
            name: personName(created.invitation.userId),
            department: departmentName(created.invitation.department),
          })}{" "}
          {t("interview.invitations.validUntil", {
            date: formatDateTime(locale, created.invitation.expiresAt),
          })}
          {created.otherOpenInterviews > 0 && (
            <> {t("interview.invitations.otherOpen", { count: created.otherOpenInterviews })}</>
          )}
        </DialogNote>
      )}
      {createdPending && (
        <PendingCreatedNote
          mail={session?.mail === true}
          invitation={createdPending}
          department={departmentName(createdPending.department)}
          date={formatDateTime(locale, createdPending.expiresAt)}
        />
      )}
      {revoked && <DialogNote role="status">{t("interview.invitations.revoked")}</DialogNote>}
      {(people.isError || main.isError) && (
        <DialogNote role="alert">
          {t("interview.invitations.namesFailed")}{" "}
          <Button
            onClick={() => {
              void people.refetch();
              void main.refetch();
            }}
          >
            {t("interview.invitations.retry")}
          </Button>
        </DialogNote>
      )}
      <Panel title={t("interview.invitations.listTitle")}>
        {list.isPending ? (
          <PanelMessage>{t("interview.invitations.loading")}</PanelMessage>
        ) : (
          <>
            {list.isError && (
              <div className="p-4">
                <DialogNote role="alert">
                  {t("interview.invitations.loadFailed")}{" "}
                  <Button onClick={() => void list.refetch()}>
                    {t("interview.invitations.retry")}
                  </Button>
                </DialogNote>
              </div>
            )}
            {rows.length === 0 && !list.isError ? (
              <PanelMessage>{t("interview.invitations.empty")}</PanelMessage>
            ) : (
              <div className="relative overflow-x-auto overflow-y-hidden p-4">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr>
                      {(
                        ["person", "department", "status", "expires", "activity", "action"] as const
                      ).map((key) => (
                        <th
                          key={key}
                          className="border-border border-b px-2 py-2 font-medium whitespace-nowrap"
                        >
                          {t(`interview.invitations.${key}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td className="border-border border-b px-2 py-3">
                          {personName(row.userId)}
                        </td>
                        <td className="border-border border-b px-2 py-3">
                          <span className="flex flex-col gap-1">
                            {departmentName(row.department)}
                            <ProcessLine process={row.process} name={processName(row)} />
                            <DocumentsLine documents={row.documents} />
                            <FocusSummary focus={row.focus} compact />
                          </span>
                        </td>
                        <td className="border-border border-b px-2 py-3">
                          <Chip tone="neutral">{t(`interview.status.${row.status}`)}</Chip>
                        </td>
                        <td className="border-border border-b px-2 py-3 whitespace-nowrap">
                          <InterviewExpiryText row={row} />
                        </td>
                        <td className="border-border border-b px-2 py-3 whitespace-nowrap">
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
                        <td className="border-border border-b px-2 py-3">
                          {canCancelInvitation(row) && (
                            <Button onClick={() => setRevoking(row)}>
                              {t("interview.invitations.revoke")}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {list.hasNextPage && (
              <div className="border-border border-t p-4">
                <Button
                  disabled={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  {t("interview.invitations.more")}
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
      {(pendingRows.length > 0 || waiting.isError) && (
        <Panel title={t("interview.invitations.pendingTitle")}>
          {waiting.isError && (
            <div className="p-4">
              <DialogNote role="alert">
                {t("interview.invitations.loadFailed")}{" "}
                <Button onClick={() => void waiting.refetch()}>
                  {t("interview.invitations.retry")}
                </Button>
              </DialogNote>
            </div>
          )}
          {pendingRows.length > 0 && (
            <div className="relative overflow-x-auto overflow-y-hidden p-4">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr>
                    {(["email", "department", "status", "expires", "action"] as const).map(
                      (key) => (
                        <th
                          key={key}
                          className="border-border border-b px-2 py-2 font-medium whitespace-nowrap"
                        >
                          {t(
                            key === "email"
                              ? "interview.invitations.byEmail"
                              : `interview.invitations.${key}`,
                          )}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {pendingRows.map((row) => (
                    <tr key={row.id}>
                      <td className="border-border border-b px-2 py-3">{row.email}</td>
                      <td className="border-border border-b px-2 py-3">
                        <span className="flex flex-col gap-1">
                          {departmentName(row.department)}
                          <ProcessLine process={row.process} name={processName(row)} />
                          <DocumentsLine documents={row.documents} />
                          <FocusSummary focus={row.focus} compact />
                        </span>
                      </td>
                      <td className="border-border border-b px-2 py-3">
                        <Chip tone="neutral">{t("interview.invitations.pendingStatus")}</Chip>
                      </td>
                      <td className="border-border border-b px-2 py-3 whitespace-nowrap">
                        <time dateTime={row.expiresAt}>
                          {formatDateTime(locale, row.expiresAt)}
                        </time>
                      </td>
                      <td className="border-border border-b px-2 py-3">
                        <Button onClick={() => setRevokingPending(row)}>
                          {t("interview.invitations.revoke")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {waiting.hasNextPage && (
            <div className="border-border border-t p-4">
              <Button
                disabled={waiting.isFetchingNextPage}
                onClick={() => void waiting.fetchNextPage()}
              >
                {t("interview.invitations.more")}
              </Button>
            </div>
          )}
        </Panel>
      )}
      {inviting && (
        <InviteDialog
          open
          viewer={viewer}
          onForbidden={() => setDenied(true)}
          enabled={session?.aiAvailable === true}
          users={users}
          usersPending={people.isPending}
          usersError={people.error}
          moreUsers={people.hasNextPage}
          loadingMore={people.isFetchingNextPage}
          onMoreUsers={() => void people.fetchNextPage()}
          onRetryUsers={() => void people.refetch()}
          departments={departments}
          processes={processes}
          initialDepartment={opening.department}
          initialProcess={opening.process}
          initialDocuments={opening.documents}
          missingDocuments={(opening.chosen ?? 0) - (opening.documents?.length ?? 0)}
          departmentsPending={main.isPending || main.isError}
          departmentsError={main.error}
          onRetryDepartments={() => void main.refetch()}
          onFocusLost={() => heading.current?.focus()}
          onClose={() => setInviting(false)}
          onCreated={(response) => {
            setInviting(false);
            setCreated(response);
            setCreatedPending(undefined);
            setRevoked(false);
          }}
          mail={session?.mail === true}
          onPendingCreated={(invitation) => {
            setInviting(false);
            setCreatedPending(invitation);
            setCreated(undefined);
            setRevoked(false);
          }}
        />
      )}
      {revoking && (
        <RevokeInvitationDialog
          invitation={revoking}
          person={personName(revoking.userId)}
          viewer={viewer}
          onForbidden={() => setDenied(true)}
          onClose={() => setRevoking(undefined)}
          onFocusLost={() => heading.current?.focus()}
          onRevoked={() => {
            setRevoking(undefined);
            setRevoked(true);
            setCreated(undefined);
            heading.current?.focus();
          }}
        />
      )}
      {revokingPending && (
        <RevokePendingInvitationDialog
          invitation={revokingPending}
          viewer={viewer}
          onForbidden={() => setDenied(true)}
          onClose={() => setRevokingPending(undefined)}
          onFocusLost={() => heading.current?.focus()}
          onRevoked={() => {
            setRevokingPending(undefined);
            setRevoked(true);
            setCreatedPending(undefined);
            heading.current?.focus();
          }}
        />
      )}
    </>
  );
}

/**
 * After a pending invitation: without mail (ADR-0017, 2026-12-10) C4visual sends nothing, so the
 * Expert gets a text to send the person, with the link to My Interviews.
 */
function PendingCreatedNote(props: {
  readonly mail: boolean;
  readonly invitation: PendingInterviewInvitation;
  readonly department: string;
  readonly date: string;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const message = t("interview.invitations.pendingMessage", {
    department: props.department,
    date: props.date,
    link: myInterviewsLink(window.location.origin),
  });
  return (
    <DialogNote role="status">
      <span className="flex flex-col gap-2">
        <span>
          {t("interview.invitations.pendingCreated", {
            email: props.invitation.email,
            department: props.department,
          })}{" "}
          {t("interview.invitations.validUntil", { date: props.date })}{" "}
          {t(
            props.mail
              ? "interview.invitations.pendingMailed"
              : "interview.invitations.pendingTell",
          )}
        </span>
        <textarea
          readOnly
          aria-label={t("interview.invitations.pendingMessageLabel")}
          className={`${INPUT} min-h-20 w-full resize-y py-2 leading-5`}
          value={message}
        />
        <span className="flex items-center gap-2">
          <Button
            onClick={() => {
              void navigator.clipboard
                ?.writeText(message)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            {t("interview.invitations.copy")}
          </Button>
          {copied && <span role="status">{t("interview.invitations.copied")}</span>}
        </span>
      </span>
    </DialogNote>
  );
}
