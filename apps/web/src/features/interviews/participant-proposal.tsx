import { ROUTES } from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { initials } from "../../components/shell/user-avatar";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { callApi, useSession } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { formatDateTime } from "../account/api-tokens";
import { DialogNote } from "../account/dialog-parts";
import { CommentContent } from "../proposals/comment-content";
import { InterviewReviewPanel } from "../proposals/interview-review-panel";
import { COMMENT_MAX, isCommentText } from "../proposals/proposal-conversation";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { Back } from "./participant-page";
import {
  participantCommentsQuery,
  participantKey,
  participantProposalQuery,
} from "./participant-queries";

/** A one-proposal conversation: no company query, file/edit/merge action or ordinary endpoint. */
export function InterviewProposalPage({ id }: { readonly id: string }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const input = useId();
  const identity = useSession().data;
  const viewer = identity?.user.id ?? "";
  const client = useQueryClient();
  const explanation = useRef<HTMLDivElement>(null);
  const focusedReply = useRef<HTMLElement | null>(null);
  const [denied, setDenied] = useState(false);
  const [body, setBody] = useState("");
  const detail = useQuery({
    ...participantProposalQuery(viewer, id),
    enabled: !!identity && !denied,
  });
  const comments = useQuery({
    ...participantCommentsQuery(viewer, id),
    enabled: !!identity && !denied,
  });
  const reply = useMutation({
    mutationFn: () =>
      callApi(ROUTES.createInterviewProposalComment, { params: { id }, body: { body } }),
    onSuccess: () => setBody(""),
    onError: (error) => {
      if (isForbidden(error)) {
        setDenied(true);
        setBody("");
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: participantKey(viewer, id) }),
  });
  const unavailable = denied || isForbidden(detail.error) || isForbidden(comments.error);
  useEffect(() => {
    if (!unavailable) return;
    if (
      focusedReply.current &&
      !focusedReply.current.isConnected &&
      document.activeElement === document.body
    ) {
      explanation.current?.focus();
      focusedReply.current = null;
    }
    setDenied(true);
    setBody("");
    client.removeQueries({
      queryKey: participantKey(viewer, id),
      predicate: (q) => q.queryKey.at(-1) === "comments" || q.queryKey.at(-1) === "proposal",
    });
  }, [unavailable, client, viewer, id]);
  if (unavailable)
    return (
      <>
        <Back />
        <PageHeader
          eyebrow={t("interview.participant.title")}
          title={t("interview.participant.conversation")}
        />
        <div ref={explanation} tabIndex={-1} className="outline-none">
          <Panel>
            <PanelMessage>{t("interview.participant.proposalUnavailable")}</PanelMessage>
          </Panel>
        </div>
      </>
    );
  if (detail.isError || comments.isError)
    return (
      <>
        <Back />
        <PageHeader
          eyebrow={t("interview.participant.title")}
          title={t("interview.participant.conversation")}
        />
        <Panel>
          <PanelMessage>
            <span role="alert">{t("interview.participant.failed")}</span>{" "}
            <Button
              onClick={() => {
                void detail.refetch();
                void comments.refetch();
              }}
            >
              {t("interview.invitations.retry")}
            </Button>
          </PanelMessage>
        </Panel>
      </>
    );
  if (!detail.data || !comments.data)
    return (
      <Panel>
        <PanelMessage>{t("interview.participant.loading")}</PanelMessage>
      </Panel>
    );
  const proposal = detail.data;
  return (
    <>
      <Back />
      <PageHeader
        eyebrow={t("interview.participant.proposal", { number: proposal.number })}
        title={t("interview.participant.conversation")}
        subtitle={proposal.title}
      />
      <DialogNote role="status">{t("interview.participant.replyOnly")}</DialogNote>
      {proposal.reviewState === "changes_requested" && (
        <DialogNote role="status">{t("interview.participant.replyHint")}</DialogNote>
      )}
      <InterviewReviewPanel
        number={proposal.number}
        scoped
        onAccessLost={(focused) => {
          // The evidence panel may never have received focus; retain the removed reply then.
          if (focused !== null) focusedReply.current = focused;
          setDenied(true);
        }}
      />
      <Panel title={t("interview.participant.conversation")}>
        <div className="p-[18px]">
          {comments.data.comments.length === 0 && (
            <p className="py-3 text-sm text-text-muted">{t("interview.participant.noComments")}</p>
          )}
          {comments.data.comments.map((comment) => {
            const name = comment.author.displayName ?? t("interview.participant.unnamedPerson");
            return (
              <article key={comment.id} className="flex gap-2.5 border-border border-b py-4">
                <span
                  aria-hidden="true"
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-tint font-semibold text-accent text-xs"
                >
                  {initials(name)}
                </span>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-semibold text-[13px]">{name}</b>
                    <time dateTime={comment.createdAt} className="text-text-muted text-xs">
                      {formatDateTime(locale, comment.createdAt)}
                    </time>
                    {comment.requestsChanges && comment.deletedAt === null && (
                      <Chip tone="accent">{t("proposals.status.changesRequested")}</Chip>
                    )}
                  </div>
                  <CommentContent comment={comment} />
                </div>
              </article>
            );
          })}
          <form
            className="mt-4 space-y-3"
            onFocusCapture={(event) => {
              if (event.target instanceof HTMLElement) focusedReply.current = event.target;
            }}
            onBlurCapture={() => {
              if (focusedReply.current?.isConnected) focusedReply.current = null;
            }}
            onSubmit={(event) => {
              event.preventDefault();
              if (isCommentText(body) && !reply.isPending) reply.mutate();
            }}
          >
            <label htmlFor={input} className="block font-medium text-[13px]">
              {t("interview.participant.reply")}
            </label>
            <textarea
              id={input}
              maxLength={COMMENT_MAX}
              rows={4}
              value={body}
              onChange={(event) => setBody(event.currentTarget.value)}
              className="box-border w-full resize-y rounded-lg border border-border-input bg-surface px-3 py-2 text-sm text-text"
            />
            {reply.isError && (
              <p role="alert" className="text-[13px] text-error-text">
                {t("interview.participant.replyFailed")}
              </p>
            )}
            <div className="flex justify-end">
              <Button
                variant="primary"
                type="submit"
                disabled={!isCommentText(body) || reply.isPending}
              >
                {t("interview.participant.send")}
              </Button>
            </div>
          </form>
        </div>
      </Panel>
    </>
  );
}
