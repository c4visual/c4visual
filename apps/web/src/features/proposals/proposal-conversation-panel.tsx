import {
  diffChangeCount,
  type ProposalComment,
  type ProposalNumber,
  ROUTES,
  roleAllows,
} from "@c4visual/api-contract";
import { type DocumentKey, type ElementKey, isElementKey, type ModelDiff } from "@c4visual/model";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MessageSquareIcon } from "lucide-react";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Trans, useTranslation } from "react-i18next";
import { Avatar } from "../../components/ui/avatar";
import { Button } from "../../components/ui/button";
import { callApi, useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { type DiagnosticLabels, diagnosticLabels } from "../diagnostics/render";
import { otherRefSearch } from "../scenarios/ref-search";
import { useCompiled } from "../views/compiled";
import { Chip } from "../views/ui/panel";
import { changesAsAuthor } from "./author-rights";
import { CommentContent } from "./comment-content";
import { openChangesRequest } from "./my-proposals";
import {
  anchoredCount,
  anchorOptions,
  COMMENT_MAX,
  canComment,
  canDeleteComment,
  canEditComment,
  canRequestChanges,
  commentErrorKey,
  isCommentText,
  isReplying,
  liveComments,
  shownAnchor,
} from "./proposal-conversation";
import {
  type ProposalReviewContext,
  type ProposalReviewSlots,
  useTime,
} from "./proposal-review-page";
import { userName } from "./proposal-text";
import { PROPOSALS_QUERY_KEY, proposalCommentsQuery } from "./queries";
import { ReviewPanel } from "./review-panel";

// The Gespräch of a proposal's review page (web-proposal-comments, Proposal and ProposalKeyUser
// designs, docs/design/README.md "Prüfung", Conversation): the thread with Rückfrage and anchor
// chips, own edits and deletes, the comment box with "Bezieht sich auf" and "Als Rückfrage
// markieren", the diff rows' comment buttons, and the author's notice while a Rückfrage is open.
// Comment text is company data: plain text, never HTML, never translated.

/** What `compose` sets before it focuses the comment box. */
export interface ComposeOptions {
  /** The anchor to preselect: an element the proposal changes, or `null` for the whole proposal. */
  readonly elementKey?: ElementKey | null;
  /** Check "Als Rückfrage markieren" (Experts and admins; ignored where the box has no checkbox). */
  readonly requestsChanges?: boolean;
}

/** The comment box's state, shared by the Gespräch, the diff rows and the notices. */
export interface ProposalConversation {
  /** Preselects the anchor and the Rückfrage marking, then focuses the comment box. */
  readonly compose: (options?: ComposeOptions) => void;
}

interface ConversationState extends ProposalConversation {
  readonly number: ProposalNumber;
  /** The chosen anchor; `undefined` until chosen (the author's reply takes the Rückfrage's). */
  readonly anchor: ElementKey | null | undefined;
  readonly setAnchor: Dispatch<SetStateAction<ElementKey | null | undefined>>;
  readonly requestsChanges: boolean;
  readonly setRequestsChanges: Dispatch<SetStateAction<boolean>>;
  readonly textarea: RefObject<HTMLTextAreaElement | null>;
}

const ConversationContext = createContext<ConversationState | null>(null);

/**
 * Holds the comment box of proposal `number` for the slots of `conversationSlots`; wraps the
 * review page (`routes/r.$ref.review.proposals.$number.tsx`).
 */
export function ProposalConversationProvider(props: {
  readonly number: ProposalNumber;
  readonly children: ReactNode;
}) {
  const [anchor, setAnchor] = useState<ElementKey | null | undefined>(undefined);
  const [requestsChanges, setRequestsChanges] = useState(false);
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const compose = useCallback((options: ComposeOptions = {}) => {
    if (options.elementKey !== undefined) setAnchor(options.elementKey);
    if (options.requestsChanges !== undefined) setRequestsChanges(options.requestsChanges);
    const box = textarea.current;
    if (box === null) return;
    box.scrollIntoView?.({ block: "center", behavior: "smooth" });
    box.focus({ preventScroll: true });
  }, []);
  const value = useMemo(
    () => ({
      number: props.number,
      anchor,
      setAnchor,
      requestsChanges,
      setRequestsChanges,
      textarea,
      compose,
    }),
    [props.number, anchor, requestsChanges, compose],
  );
  return (
    <ConversationContext.Provider value={value}>{props.children}</ConversationContext.Provider>
  );
}

function useConversationState(): ConversationState {
  const state = useContext(ConversationContext);
  if (state === null) throw new Error("ProposalConversationProvider is missing");
  return state;
}

/**
 * The comment box of the page, for other slots: the header's "Rückfrage" (web-proposal-actions)
 * calls `compose({ requestsChanges: true })`. `undefined` outside `ProposalConversationProvider`:
 * a page without the Gespräch has no box to open, so such a button stays hidden.
 */
export function useProposalConversation(): ProposalConversation | undefined {
  const compose = useContext(ConversationContext)?.compose;
  return useMemo(() => (compose === undefined ? undefined : { compose }), [compose]);
}

/**
 * The slots of the review page this story fills: the author's Rückfrage notice, the diff rows'
 * comment buttons and the Gespräch. Registered in `PROPOSAL_REVIEW_SLOTS` (`review-slots.tsx`);
 * render the page inside `ProposalConversationProvider`.
 */
export const conversationSlots = {
  notices: (context) => <ChangesRequestedNotice context={context} />,
  elementActions: (context, key) => <ElementCommentButton context={context} elementKey={key} />,
  conversation: (context) => <Conversation context={context} />,
} satisfies Pick<ProposalReviewSlots, "notices" | "elementActions" | "conversation">;

/**
 * After a write: the proposal's detail (review state, timeline, comment count) and thread, and
 * every list and badge, but not the review, which a comment does not change.
 */
function refreshAfterWrite(queryClient: QueryClient, number: ProposalNumber): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: PROPOSALS_QUERY_KEY,
    predicate: (query) => !(query.queryKey[1] === number && query.queryKey[2] === "review"),
  });
}

/** Element names for anchors: the review's names, then the ref's model (Expert adds the key). */
function useAnchorNames(context: ProposalReviewContext): DiagnosticLabels {
  const model = useCompiled(context.proposal.head).data?.model;
  return diagnosticLabels(model, "keyuser", context.review);
}

/** A text link in a 12px line ("Bearbeiten · Löschen"; the review page's "Schwärzen"). */
export const LINK_BUTTON =
  "cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-accent hover:text-accent-hover disabled:cursor-default disabled:opacity-50";

const FIELD_LABEL = "font-medium text-[13px] leading-[19px]";

const TEXTAREA =
  "box-border w-full resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 text-sm text-text leading-5 placeholder:text-text-muted";

// --- Notice ---------------------------------------------------------------------------------------

/** The document a proposal is about when it changes nothing else: its author corrects it on its writing page (#568). */
function onlyDocument(diff: ModelDiff | undefined): DocumentKey | undefined {
  if (diff === undefined || diffChangeCount(diff) !== 1) return undefined;
  const [entry] = [...diff.added, ...diff.changed];
  return entry !== undefined && isElementKey(entry.key, "document") ? entry.key : undefined;
}

/**
 * While a Rückfrage is open, its author sees "Rückfrage von <Name> (IT)." under the page header
 * with "Vorschlag ändern" (the proposal's branch: the editor in Expert mode, else Mein Bereich of
 * the proposal's department with "Änderung vorschlagen" open, whose forms add to the proposal, or the writing page of
 * the one document it is about) and
 * "Antworten" (focuses the box). The author's comment or commit ends it (the server resets the
 * review state). "Vorschlag ändern" shows only where the viewer may amend the proposal: not for the
 * creator of an interview proposal, whom the server refuses every commit (docs/design/interview.md
 * "After submit and Rückfrage"), unless they are an Expert. That creator reads the reply-only text
 * of the InterviewLifecycle design instead ("Das Interview ist nur noch lesbar. …"), after the same
 * bold lead.
 */
function ChangesRequestedNotice(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const { compose } = useConversationState();
  const { proposal } = props.context;
  const comments = useQuery(proposalCommentsQuery(proposal.number));
  if (!isReplying(session, proposal)) return null;
  const request = openChangesRequest(comments.data?.comments ?? []);
  const document = onlyDocument(props.context.review?.diff);
  const amends = changesAsAuthor(proposal, session?.user.id) || roleAllows("expert", session?.role);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
      data-notice="changes-requested"
    >
      <span className="flex-[1_1_360px]">
        <Trans
          i18nKey={
            amends
              ? request === undefined
                ? "proposals.review.conversation.notice.it"
                : "proposals.review.conversation.notice.by"
              : request === undefined
                ? "proposals.review.conversation.notice.replyOnly.it"
                : "proposals.review.conversation.notice.replyOnly.by"
          }
          values={{ name: request === undefined ? "" : userName(request.author) }}
          components={{ b: <b className="font-semibold text-text" /> }}
        />
      </span>
      <span className="flex flex-wrap gap-2">
        {amends && (
          <Button asChild>
            {audience === "expert" ? (
              <Link
                to="/r/$ref/editor"
                params={{ ref: proposal.ref }}
                search={otherRefSearch(props.context.currentRef, proposal.ref)}
              >
                {t("proposals.review.conversation.notice.change")}
              </Link>
            ) : document !== undefined ? (
              <Link
                to="/r/$ref/e/documents/$key/edit"
                params={{ ref: proposal.ref, key: document }}
                search={otherRefSearch(props.context.currentRef, proposal.ref)}
              >
                {t("proposals.review.conversation.notice.change")}
              </Link>
            ) : (
              <Link
                to="/r/$ref/my-area"
                params={{ ref: proposal.ref }}
                search={{
                  department: proposal.departments[0],
                  edit: true,
                  ...otherRefSearch(props.context.currentRef, proposal.ref),
                }}
              >
                {t("proposals.review.conversation.notice.change")}
              </Link>
            )}
          </Button>
        )}
        <Button variant="primary" onClick={() => compose()}>
          {t("proposals.review.conversation.notice.reply")}
        </Button>
      </span>
    </div>
  );
}

// --- Diff rows -------------------------------------------------------------------------------------

/**
 * The right end of a diff row: a comment button with the count of anchored comments ("Kommentieren"
 * while there is none) that preselects the element in the box. Where nobody can comment (a closed
 * proposal), only a count that is not zero.
 */
function ElementCommentButton(props: {
  readonly context: ProposalReviewContext;
  readonly elementKey: ElementKey;
}) {
  const { t } = useTranslation();
  const session = useSession().data;
  const { compose } = useConversationState();
  const names = useAnchorNames(props.context);
  const comments = useQuery(proposalCommentsQuery(props.context.proposal.number));
  const count = anchoredCount(comments.data?.comments ?? [], props.elementKey);
  const name = names.element(props.elementKey);
  const icon = <MessageSquareIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />;
  if (!canComment(session, props.context.proposal)) {
    if (count === 0) return null;
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-text-3">
        {icon}
        <span aria-hidden="true">{count}</span>
        <span className="sr-only">
          {t("proposals.review.conversation.anchored", { count, name })}
        </span>
      </span>
    );
  }
  return (
    <Button
      className="min-h-9 gap-1.5 px-2.5"
      aria-label={
        count === 0
          ? t("proposals.review.conversation.commentOn", { name })
          : t("proposals.review.conversation.commentOnCount", { name, count })
      }
      data-comments={count}
      onClick={() => compose({ elementKey: props.elementKey })}
    >
      {icon}
      {count === 0 ? t("proposals.review.conversation.commentButton") : count}
    </Button>
  );
}

// --- Gespräch --------------------------------------------------------------------------------------

/** "Gespräch" in the side column: the thread, oldest first, then the comment box. */
function Conversation(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const session = useSession().data;
  const { proposal } = props.context;
  const comments = useQuery(proposalCommentsQuery(proposal.number));
  const thread = comments.data?.comments;
  const count = thread === undefined ? proposal.commentCount : liveComments(thread).length;
  let body: ReactNode;
  if (thread === undefined) {
    body = (
      <p
        role={comments.isPending ? "status" : "alert"}
        className="py-3 text-[13px] text-text-3 leading-[19px]"
      >
        {comments.isPending
          ? t("proposals.review.conversation.loading")
          : t("proposals.review.conversation.loadError")}
      </p>
    );
  } else if (thread.length === 0) {
    body = (
      <p className="py-3 text-[13px] text-text-3 leading-[19px]">
        {t("proposals.review.conversation.empty")}
      </p>
    );
  } else {
    body = thread.map((comment, index) => (
      <CommentEntry
        key={comment.id}
        context={props.context}
        comment={comment}
        first={index === 0}
      />
    ));
  }
  return (
    <ReviewPanel
      title={t("proposals.review.conversation.title")}
      hint={
        <span className="text-[13px] text-text-muted">
          {t("proposals.review.conversation.count", { count })}
        </span>
      }
    >
      <div className="px-4 pb-4">
        {body}
        {canComment(session, proposal) ? (
          <CommentBox context={props.context} comments={thread ?? []} />
        ) : (
          proposal.status !== "open" && (
            <p className="border-border border-t pt-3 text-[13px] text-text-3 leading-[19px]">
              {t("proposals.review.conversation.closed")}
            </p>
          )
        )}
      </div>
    </ReviewPanel>
  );
}

/**
 * Where the keyboard focus goes when an inline control is replaced: "Bearbeiten" or "Löschen"
 * after the edit box or the delete question closes, the comment itself once it is deleted.
 */
type FocusBack = "edit" | "delete" | "entry";

/**
 * Focuses `ref`'s element once it is mounted: the first control of an inline step that replaced
 * the pressed button, so the focus never falls to the page.
 */
export function useFocusOnMount(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    ref.current?.focus();
  }, [ref]);
}

/**
 * One comment: avatar, name, time, the Rückfrage and anchor chips, the text, own actions. The
 * focus follows the inline steps (`FocusBack`).
 */
function CommentEntry(props: {
  readonly context: ProposalReviewContext;
  readonly comment: ProposalComment;
  readonly first: boolean;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const time = useTime();
  const names = useAnchorNames(props.context);
  const { comment } = props;
  const { proposal } = props.context;
  const [mode, setMode] = useState<"view" | "edit" | "confirmDelete">("view");
  const entry = useRef<HTMLElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const focusBack = useRef<FocusBack | null>(null);
  useEffect(() => {
    if (mode !== "view" || focusBack.current === null) return;
    const target = { edit: editButton, delete: deleteButton, entry }[focusBack.current];
    focusBack.current = null;
    (target.current ?? entry.current)?.focus();
  }, [mode]);
  const back = (to: FocusBack) => {
    focusBack.current = to;
    setMode("view");
  };
  const name = userName(comment.author);
  const created = time(comment.createdAt);
  const deleted = comment.deletedAt !== null;
  const editable = canEditComment(session, proposal, comment);
  const deletable = canDeleteComment(session, proposal, comment);
  return (
    <article
      ref={entry}
      tabIndex={-1}
      className={cn("flex gap-2.5 py-3 outline-none", !props.first && "border-border border-t")}
      data-comment={comment.id}
      aria-label={t("proposals.review.conversation.entry", { name, time: created.text })}
    >
      <Avatar name={name} displayName={comment.author.displayName} size="comment" title={name} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <b className="font-semibold text-[13px]">{name}</b>
          <time
            dateTime={comment.createdAt}
            title={created.title}
            className="text-text-muted text-xs"
          >
            {created.text}
          </time>
          {comment.editedAt !== null && !deleted && (
            <span className="text-text-muted text-xs" title={time(comment.editedAt).title}>
              {t("proposals.review.conversation.edited")}
            </span>
          )}
          {comment.requestsChanges && !deleted && (
            <Chip tone="accent" className="whitespace-nowrap font-semibold">
              {t("proposals.status.changesRequested")}
            </Chip>
          )}
        </div>
        {comment.elementKey !== undefined && !deleted && (
          <span
            className="self-start rounded bg-track px-2 py-0.5 text-text-2 text-xs leading-[18px]"
            data-anchor={comment.elementKey}
          >
            {t("proposals.review.conversation.anchor", { name: names.element(comment.elementKey) })}
            {audience === "expert" && (
              <>
                {" "}
                <span className="font-mono text-text-muted text-xs">{comment.elementKey}</span>
              </>
            )}
          </span>
        )}
        {deleted ? (
          <p className="text-[13px] text-text-3 leading-[19px]">
            {t("proposals.review.conversation.deleted")}
          </p>
        ) : mode === "edit" ? (
          <EditBox context={props.context} comment={comment} onDone={() => back("edit")} />
        ) : (
          // Plain text, never HTML; line breaks as written.
          <CommentContent comment={comment} />
        )}
        {mode === "view" && (editable || deletable) && (
          <span className="text-text-muted text-xs">
            {editable && (
              <button
                ref={editButton}
                type="button"
                className={LINK_BUTTON}
                onClick={() => setMode("edit")}
              >
                {t("proposals.review.conversation.edit")}
              </button>
            )}
            {editable && deletable && " · "}
            {deletable && (
              <button
                ref={deleteButton}
                type="button"
                className={LINK_BUTTON}
                onClick={() => setMode("confirmDelete")}
              >
                {t("proposals.review.conversation.delete")}
              </button>
            )}
          </span>
        )}
        {mode === "confirmDelete" && (
          <DeleteConfirm
            context={props.context}
            comment={comment}
            onCancel={() => back("delete")}
            onDeleted={() => back("entry")}
          />
        )}
      </div>
    </article>
  );
}

/**
 * "Kommentar löschen? Löschen · Abbrechen": a soft delete keeps the comment's place. "Abbrechen"
 * takes the focus: deleting takes a deliberate move to "Löschen".
 */
function DeleteConfirm(props: {
  readonly context: ProposalReviewContext;
  readonly comment: ProposalComment;
  readonly onCancel: () => void;
  readonly onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const cancel = useRef<HTMLButtonElement>(null);
  useFocusOnMount(cancel);
  const number = props.context.proposal.number;
  const remove = useMutation({
    mutationFn: () =>
      callApi(ROUTES.deleteComment, { params: { number, commentId: props.comment.id } }),
    onSuccess: props.onDeleted,
    onSettled: () => refreshAfterWrite(queryClient, number),
  });
  return (
    <div className="flex flex-col gap-1">
      <span className="text-text-2 text-xs">
        {t("proposals.review.conversation.confirmDelete")}{" "}
        <button
          type="button"
          className={LINK_BUTTON}
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          {t("proposals.review.conversation.delete")}
        </button>
        {" · "}
        <button ref={cancel} type="button" className={LINK_BUTTON} onClick={props.onCancel}>
          {t("proposals.review.conversation.cancel")}
        </button>
      </span>
      {remove.isError && <WriteError error={remove.error} then="page" />}
    </div>
  );
}

/** Edits one's own comment in place: the text (focused), "Abbrechen" and "Speichern". */
function EditBox(props: {
  readonly context: ProposalReviewContext;
  readonly comment: ProposalComment;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  useFocusOnMount(field);
  const queryClient = useQueryClient();
  const number = props.context.proposal.number;
  const [text, setText] = useState(props.comment.body);
  const save = useMutation({
    mutationFn: (body: string) =>
      callApi(ROUTES.editComment, {
        params: { number, commentId: props.comment.id },
        body: { body },
      }),
    onSuccess: props.onDone,
    onSettled: () => refreshAfterWrite(queryClient, number),
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (isCommentText(text)) save.mutate(text);
      }}
    >
      <label htmlFor={id} className="sr-only">
        {t("proposals.review.conversation.editLabel")}
      </label>
      <textarea
        ref={field}
        id={id}
        rows={3}
        value={text}
        maxLength={COMMENT_MAX}
        onChange={(event) => setText(event.currentTarget.value)}
        className={TEXTAREA}
      />
      {save.isError && <WriteError error={save.error} then="again" />}
      <div className="flex justify-end gap-2">
        <Button onClick={props.onDone}>{t("proposals.review.conversation.cancel")}</Button>
        <Button type="submit" disabled={!isCommentText(text) || save.isPending}>
          {t("proposals.review.conversation.save")}
        </Button>
      </div>
    </form>
  );
}

/** What one press of the box's button sends, and the box's choices at that moment. */
interface SentComment {
  readonly text: string;
  readonly anchor: ElementKey | null;
  readonly requestsChanges: boolean;
  /** The provider's anchor and marking when sent: what the success resets if still the same. */
  readonly chosenAnchor: ElementKey | null | undefined;
  readonly chosenRequestsChanges: boolean;
}

/**
 * The box under the thread: the text, "Bezieht sich auf" (the whole proposal or a changed
 * element) and, for Experts and admins, "Als Rückfrage markieren" with whom it reaches. While the
 * author answers an open Rückfrage it reads "Antwort" / "Senden", anchored like the Rückfrage.
 */
function CommentBox(props: {
  readonly context: ProposalReviewContext;
  readonly comments: readonly ProposalComment[];
}) {
  const { t } = useTranslation();
  const id = useId();
  const session = useSession().data;
  const queryClient = useQueryClient();
  const state = useConversationState();
  const names = useAnchorNames(props.context);
  const { proposal, review } = props.context;
  const [text, setText] = useState("");
  const replying = isReplying(session, proposal);
  const options = anchorOptions(review);
  const anchor = shownAnchor(
    state.anchor,
    options,
    replying ? openChangesRequest(props.comments) : undefined,
  );
  const mayRequestChanges = canRequestChanges(session, proposal);
  const requestsChanges = mayRequestChanges && state.requestsChanges;
  const post = useMutation({
    mutationFn: (sent: SentComment) =>
      callApi(ROUTES.createComment, {
        params: { number: proposal.number },
        body: {
          body: sent.text,
          ...(sent.anchor === null ? {} : { elementKey: sent.anchor }),
          ...(sent.requestsChanges ? { requestsChanges: true } : {}),
        },
      }),
    // The box starts over, except for what changed while the comment was on its way: text typed
    // meanwhile, another anchor or marking are not in the posted comment and stay.
    onSuccess: (_comment, sent) => {
      setText((current) => (current === sent.text ? "" : current));
      state.setAnchor((current) => (current === sent.chosenAnchor ? undefined : current));
      state.setRequestsChanges((current) =>
        current === sent.chosenRequestsChanges ? false : current,
      );
    },
    onSettled: () => refreshAfterWrite(queryClient, proposal.number),
  });
  return (
    <form
      className="flex flex-col gap-2.5 border-border border-t pt-3"
      aria-label={
        replying
          ? t("proposals.review.conversation.replyLabel")
          : t("proposals.review.conversation.label")
      }
      onSubmit={(event) => {
        event.preventDefault();
        if (isCommentText(text) && !post.isPending) {
          post.mutate({
            text,
            anchor,
            requestsChanges,
            chosenAnchor: state.anchor,
            chosenRequestsChanges: state.requestsChanges,
          });
        }
      }}
    >
      <label htmlFor={`${id}-text`} className={FIELD_LABEL}>
        {replying
          ? t("proposals.review.conversation.replyLabel")
          : t("proposals.review.conversation.label")}
      </label>
      <textarea
        ref={state.textarea}
        id={`${id}-text`}
        rows={3}
        value={text}
        maxLength={COMMENT_MAX}
        placeholder={
          replying
            ? t("proposals.review.conversation.replyPlaceholder")
            : t("proposals.review.conversation.placeholder")
        }
        onChange={(event) => setText(event.currentTarget.value)}
        className={TEXTAREA}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-anchor`} className={FIELD_LABEL}>
          {t("proposals.review.conversation.anchorLabel")}
        </label>
        <select
          id={`${id}-anchor`}
          value={anchor ?? ""}
          onChange={(event) => {
            const value = event.currentTarget.value;
            state.setAnchor(options.find((key) => key === value) ?? null);
          }}
          className="box-border min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text"
        >
          <option value="">{t("proposals.review.conversation.anchorWhole")}</option>
          {options.map((key) => (
            <option key={key} value={key}>
              {names.element(key)}
            </option>
          ))}
        </select>
      </div>
      {mayRequestChanges && (
        <div className="flex items-start gap-2">
          <input
            id={`${id}-rq`}
            type="checkbox"
            checked={requestsChanges}
            onChange={(event) => state.setRequestsChanges(event.currentTarget.checked)}
            aria-describedby={`${id}-rq-hint`}
            className="mt-0.5 size-4 shrink-0 accent-accent-fill"
          />
          <label htmlFor={`${id}-rq`} className="text-[13px] leading-[19px]">
            {t("proposals.review.conversation.requestChanges")}
            <br />
            <span id={`${id}-rq-hint`} className="text-text-muted text-xs leading-[18px]">
              {t("proposals.review.conversation.requestChangesHint", {
                name: userName(proposal.createdBy),
              })}
            </span>
          </label>
        </div>
      )}
      {post.isError && <WriteError error={post.error} />}
      <div className="flex justify-end">
        <Button type="submit" disabled={!isCommentText(text) || post.isPending}>
          {replying
            ? t("proposals.review.conversation.replySubmit")
            : t(
                mayRequestChanges && requestsChanges
                  ? "proposals.review.conversation.requestChangesSubmit"
                  : "proposals.review.conversation.submit",
              )}
        </Button>
      </div>
    </form>
  );
}

function WriteError(props: {
  readonly error: unknown;
  readonly then?: Parameters<typeof commentErrorKey>[1];
}) {
  const { t } = useTranslation();
  return (
    <p role="alert" className="text-[13px] text-error-text leading-[19px]">
      {t(commentErrorKey(props.error, props.then))}
    </p>
  );
}
