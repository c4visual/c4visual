/**
 * One comment on a process or step with its short reply thread (ADR-0044): kind and state as
 * chips (never colour alone), the step it points at, the text as plain text (never HTML), who
 * wrote it and when, „Prozess seither geändert“, the replies, and the caller's actions: the state
 * (offen, erledigt, verworfen) where the answer allows it (`canResolve`), „Antworten“ while
 * comments may be written, „Löschen“ where `canDelete` allows it.
 */
import {
  PROCESS_COMMENT_STATES,
  type ProcessComment,
  type ProcessCommentState,
} from "@c4visual/api-contract";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { When } from "../proposals/proposal-line-text";
import { Chip } from "../views/ui/panel";
import { COMMENT_SELECT, COMMENT_TEXTAREA } from "./comment-entry";
import {
  COMMENT_BODY_MAX,
  commentProblem,
  commentWriteProblem,
  isCommentBody,
  useCommentWrites,
} from "./comments-data";

const STATE_TONE = { open: "accent", done: "ok", rejected: "neutral" } as const satisfies Record<
  ProcessCommentState,
  "accent" | "ok" | "neutral"
>;

/** The author's name, or „Unbekannt“. */
function nameOf(
  user: { readonly displayName: string | null },
  t: (key: "explore.comments.unknownUser") => string,
) {
  return user.displayName ?? t("explore.comments.unknownUser");
}

export function CommentThread(props: {
  readonly comment: ProcessComment;
  /** What the comment points at: the step's name as a button that selects it, or „Zum Prozess“. */
  readonly anchor?: ReactNode;
  /** Whether the caller may write (replies); the server decides again. */
  readonly mayWrite: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { comment } = props;
  const writes = useCommentWrites();
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  // The reply as typed now: a send that answers later takes away only the text it sent (#437).
  const currentReply = useRef(reply);
  currentReply.current = reply;
  // The field takes the focus when „Antworten“ opens it.
  const replyField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (replying) replyField.current?.focus();
  }, [replying]);
  // One error line for the thread's last write: every write clears the others' failures (#425),
  // never a write still running, whose pending state keeps its button disabled (#438).
  const clear = () => {
    for (const write of [writes.setState, writes.remove, writes.reply]) {
      if (write.isError) write.reset();
    }
  };
  const failed =
    writes.setState.isError || writes.remove.isError || writes.reply.isError ? (
      <p role="alert" className="m-0 text-[13px] text-error-text leading-[19px]">
        {t(writes.reply.isError ? commentProblem(writes.reply.error) : commentWriteProblem(writes))}
      </p>
    ) : null;

  return (
    <article
      className="flex flex-col gap-2 border-border border-b px-[18px] py-3 last:border-b-0"
      data-comment={comment.id}
      data-state={comment.state}
      aria-labelledby={`${id}-head`}
    >
      <div id={`${id}-head`} className="flex flex-wrap items-center gap-2 text-[13px]">
        <Chip>{t(`views.table.processComments.kind.${comment.kind}`)}</Chip>
        <Chip tone={STATE_TONE[comment.state]}>
          {t(`views.table.processComments.state.${comment.state}`)}
        </Chip>
        {props.anchor}
        <span className="text-text-3">
          {nameOf(comment.author, t)} · <When at={comment.createdAt} />
        </span>
        {comment.changedSince && (
          <Chip tone="warning">{t("views.table.processComments.column.changed")}</Chip>
        )}
      </div>
      <p className="m-0 max-w-prose whitespace-pre-line break-words text-sm">{comment.body}</p>
      {comment.stateChangedBy !== null && comment.stateChangedAt !== null && (
        <p className="m-0 text-text-3 text-xs">
          {t("explore.comments.stateChanged", {
            state: t(`views.table.processComments.state.${comment.state}`),
            name: nameOf(comment.stateChangedBy, t),
          })}{" "}
          <When at={comment.stateChangedAt} />
        </p>
      )}
      {comment.replies.length > 0 && (
        <ol
          aria-label={t("explore.comments.replies")}
          className="m-0 flex list-none flex-col gap-1.5 border-border border-l-2 py-0.5 pl-3"
        >
          {comment.replies.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-0.5" data-reply={entry.id}>
              <span className="text-text-3 text-xs">
                {nameOf(entry.author, t)} · <When at={entry.createdAt} />
              </span>
              <span className="flex flex-wrap items-start gap-2">
                <span className="min-w-0 flex-1 whitespace-pre-line break-words text-sm">
                  {entry.body}
                </span>
                {entry.canDelete && (
                  <button
                    type="button"
                    className="cursor-pointer border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover disabled:cursor-default disabled:opacity-60"
                    disabled={writes.remove.isPending}
                    onClick={() => {
                      clear();
                      writes.remove.mutate({ id: comment.id, replyId: entry.id });
                    }}
                  >
                    {t("explore.comments.deleteReply")}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {comment.canResolve && (
          <>
            <label htmlFor={`${id}-state`} className="text-[13px] text-text-3">
              {t("explore.comments.stateLabel")}
            </label>
            <select
              id={`${id}-state`}
              value={comment.state}
              disabled={writes.setState.isPending}
              onChange={(event) => {
                const value = event.currentTarget.value;
                const state = PROCESS_COMMENT_STATES.find((entry) => entry === value);
                if (state === undefined) return;
                clear();
                writes.setState.mutate({ id: comment.id, state });
              }}
              className={COMMENT_SELECT}
            >
              {PROCESS_COMMENT_STATES.map((state) => (
                <option key={state} value={state}>
                  {t(`views.table.processComments.state.${state}`)}
                </option>
              ))}
            </select>
          </>
        )}
        {props.mayWrite && !replying && (
          <Button type="button" className="min-h-9" onClick={() => setReplying(true)}>
            {t("explore.comments.reply.open")}
          </Button>
        )}
        {comment.canDelete && (
          <Button
            type="button"
            className="min-h-9"
            disabled={writes.remove.isPending}
            onClick={() => {
              clear();
              writes.remove.mutate({ id: comment.id });
            }}
          >
            {t("explore.comments.delete")}
          </Button>
        )}
      </div>
      {replying && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!isCommentBody(reply) || writes.reply.isPending) return;
            clear();
            const sent = reply;
            writes.reply.mutate(
              { id: comment.id, body: sent },
              {
                onSuccess: () => {
                  // Typed meanwhile stays, with the focus; only an unchanged field closes.
                  const now = currentReply.current;
                  if (now === sent) {
                    setReply("");
                    setReplying(false);
                    return;
                  }
                  setReply(now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);
                  replyField.current?.focus();
                },
              },
            );
          }}
        >
          <label htmlFor={`${id}-reply`} className="font-medium text-[13px] leading-[19px]">
            {t("explore.comments.reply.label")}
          </label>
          <textarea
            ref={replyField}
            id={`${id}-reply`}
            rows={2}
            value={reply}
            maxLength={COMMENT_BODY_MAX}
            onChange={(event) => setReply(event.currentTarget.value)}
            className={COMMENT_TEXTAREA}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" className="min-h-9" onClick={() => setReplying(false)}>
              {t("explore.comments.entry.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="min-h-9"
              disabled={!isCommentBody(reply) || writes.reply.isPending}
            >
              {t("explore.comments.reply.submit")}
            </Button>
          </div>
        </form>
      )}
      {failed}
    </article>
  );
}
