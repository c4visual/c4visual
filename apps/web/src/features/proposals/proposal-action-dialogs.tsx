import {
  type EditProposalRequest,
  type MergeProposalRequest,
  type ProposalDetail,
  ROUTES,
} from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { callApi, useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { INPUT } from "../scenarios/create-ref-dialogs";
import { hasOpenChangesRequest, openChangesRequest } from "./my-proposals";
import {
  type ActionProblem,
  actionProblem,
  editRequest,
  MAX_DESCRIPTION,
  MAX_REASON,
  MAX_TITLE,
  overtakenTexts,
  validReason,
  validTitle,
} from "./proposal-actions";
import { problemValues, userName } from "./proposal-text";
import {
  invalidateClosedProposal,
  invalidateEditedProposal,
  proposalCommentsQuery,
  reloadProposal,
} from "./queries";

const TEXTAREA =
  "w-full resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 text-sm text-text leading-5 placeholder:text-text-muted";

/** What every dialog reports to the page: a refusal that reloads the proposal. */
interface DialogProps {
  readonly proposal: ProposalDetail;
  readonly open: boolean;
  readonly onClose: () => void;
  /** A refusal that reloads (`ActionProblem.reload`): the dialog closes, the page shows it. */
  readonly onReloadProblem: (problem: ActionProblem) => void;
}

const NOTE = "rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]";

/** What an Expert should know before a department's text is taken over (ADR-0049 §7). */
export function TakenOverNote(props: { readonly departments: readonly string[] }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const me = useSession().data?.user;
  return (
    <p className={NOTE} data-merge-note="taken-over">
      {t("proposals.documents.takenOver", {
        count: props.departments.length,
        departments: new Intl.ListFormat(locale).format(props.departments),
        person: me === undefined ? "" : userName(me),
      })}
    </p>
  );
}

/** A refusal inside a dialog: a neutral note (`surface-subtle`), not a finding. */
function ProblemNote(props: { readonly problem: ActionProblem }) {
  const { t } = useTranslation();
  return (
    <p
      role="alert"
      className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      <Trans
        i18nKey={props.problem.key}
        values={problemValues(props.problem.params, t)}
        components={{ b: <b className="font-semibold" /> }}
      />
    </p>
  );
}

/**
 * One action in a dialog: the mutation, then on success the invalidation of everything it makes
 * stale (a close's by default; `merge`: also what is compiled at the target; `edit`: what an edit
 * of the texts does); a refusal that reloads closes the dialog and goes to the page, any other
 * stays in the dialog.
 */
function useCloseAction<T>(
  props: DialogProps,
  call: (input: T) => Promise<unknown>,
  action?: "edit" | "merge",
) {
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<ActionProblem | null>(null);
  const mutation = useMutation({
    mutationFn: call,
    onSuccess: () =>
      action === "edit"
        ? invalidateEditedProposal(queryClient)
        : invalidateClosedProposal(queryClient, props.proposal, action === "merge"),
  });
  const run = async (input: T) => {
    setProblem(null);
    try {
      await mutation.mutateAsync(input);
      mutation.reset();
      props.onClose();
    } catch (error) {
      const next = actionProblem(error, props.proposal.target, action);
      if (!next.reload) {
        setProblem(next);
        return;
      }
      mutation.reset();
      props.onReloadProblem(next);
      props.onClose();
      await reloadProposal(queryClient, props.proposal);
    }
  };
  const close = () => {
    if (mutation.isPending) return;
    setProblem(null);
    mutation.reset();
    props.onClose();
  };
  return { run, close, problem, pending: mutation.isPending };
}

/**
 * "Vorschlag #n in <Ziel> übernehmen?" (520px; the look of the withdraw dialog): the one
 * confirmation before `mergeProposal` writes a merge commit to the target, which the app cannot
 * take back. It names the target (`main` or a scenario) and, while a Rückfrage waits for its
 * author, says so with the reviewer's name (the Gespräch's latest live Rückfrage,
 * `openChangesRequest`; without a name while the thread is not there). "Abbrechen" takes the focus, so
 * Enter on the header's button never merges; the primary "Übernehmen" sends `request`, the two
 * heads the page showed when the header's button was pressed (ADR-0023 "Merge": compare-and-swap
 * on both). A refusal that reloads closes the dialog and goes under the page header, any other
 * (no connection, no rights, a gone head commit) stays here.
 */
export function MergeDialog(
  props: DialogProps & {
    /** What "Übernehmen" sends; `undefined` while the dialog is closed. */
    readonly request: MergeProposalRequest | undefined;
    /** „Freigeben“ instead of „Übernehmen“ (`mergeWord`). */
    readonly word: "approve" | "merge";
    /** The departments whose texts will read „Übernommen von …“ (`takenOverFrom`), by name. */
    readonly takenOver: readonly string[];
  },
) {
  const { t } = useTranslation();
  const noteId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const { proposal, request, takenOver } = props;
  const approve = props.word === "approve";
  const texts = approve ? "proposals.documents.approve" : "proposals.actions.merge";
  const me = useSession().data?.user;
  const own = approve && me !== undefined && proposal.createdBy.id === me.id;
  const action = useCloseAction(
    props,
    (body: MergeProposalRequest) =>
      callApi(ROUTES.mergeProposal, { params: { number: proposal.number }, body }),
    "merge",
  );
  const asked = hasOpenChangesRequest(proposal);
  // The Gespräch's query: on the review page it is loaded already.
  const comments = useQuery({
    ...proposalCommentsQuery(proposal.number),
    enabled: props.open && asked,
  });
  const by = asked ? openChangesRequest(comments.data?.comments ?? []) : undefined;
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && action.close()}>
      <DialogContent
        className="w-[520px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>
            {t(`${texts}.title`, {
              number: proposal.number,
              target: proposal.target,
            })}
          </DialogTitle>
          <DialogDescription className="mt-1">
            {t(`${texts}.description`, { target: proposal.target })}
          </DialogDescription>
        </div>
        {(asked || own || takenOver.length > 0 || action.problem !== null) && (
          <div className="flex flex-col gap-4 px-[18px] py-4">
            {takenOver.length > 0 && <TakenOverNote departments={takenOver} />}
            {own && <p className={NOTE}>{t("proposals.documents.approve.own")}</p>}
            {asked && (
              <p
                id={noteId}
                data-merge-note="changes-requested"
                className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
              >
                <Trans
                  i18nKey={
                    by === undefined
                      ? (`${texts}.changesRequested` as const)
                      : (`${texts}.changesRequestedBy` as const)
                  }
                  values={by === undefined ? {} : { name: userName(by.author) }}
                  components={{ b: <b className="font-semibold" /> }}
                />
              </p>
            )}
            {action.problem !== null && <ProblemNote problem={action.problem} />}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button ref={cancel} onClick={action.close}>
            {t("proposals.actions.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={action.pending || request === undefined}
            aria-describedby={asked ? noteId : undefined}
            onClick={() => request !== undefined && void action.run(request)}
          >
            {action.pending
              ? t(approve ? "edit.submit.approving" : "proposals.actions.merge.pending")
              : t(
                  approve
                    ? "proposals.documents.approve.button"
                    : "proposals.actions.merge.confirm",
                )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Vorschlag #n ablehnen" (520px): the reviewer's reason (required, at most 4000 characters,
 * company data shown to the author as written), then `declineProposal`. "Ablehnen" is the normal
 * primary button: red is for errors.
 */
export function DeclineDialog(props: DialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  const { proposal } = props;
  const action = useCloseAction(props, (text: string) =>
    callApi(ROUTES.declineProposal, {
      params: { number: proposal.number },
      body: { reason: text.trim() },
    }),
  );
  // While the decline is sent the dialog stays open (`useCloseAction`), and so does the reason.
  const close = () => {
    if (action.pending) return;
    action.close();
    setReason("");
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent className="w-[520px]">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (validReason(reason)) void action.run(reason);
          }}
        >
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>
              {t("proposals.actions.decline.title", { number: proposal.number })}
            </DialogTitle>
            <DialogDescription className="mt-1">
              {t("proposals.actions.decline.description")}
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-4 px-[18px] py-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-reason`} className="font-medium text-[13px]">
                {t("proposals.actions.decline.reason")}
              </label>
              <textarea
                id={`${id}-reason`}
                rows={3}
                required
                maxLength={MAX_REASON}
                value={reason}
                placeholder={t("proposals.actions.decline.placeholder")}
                onChange={(event) => setReason(event.currentTarget.value)}
                className={TEXTAREA}
              />
            </div>
            {action.problem !== null && <ProblemNote problem={action.problem} />}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button onClick={close}>{t("proposals.actions.cancel")}</Button>
            <Button
              type="submit"
              variant="primary"
              disabled={action.pending || !validReason(reason)}
            >
              {action.pending
                ? t("proposals.actions.decline.pending")
                : t("proposals.actions.decline.confirm")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Vorschlag #n zurückziehen?" (520px): the author closes their proposal after a confirmation
 * (`withdrawProposal`); a closed proposal stays closed.
 */
export function WithdrawDialog(props: DialogProps) {
  const { t } = useTranslation();
  const { proposal } = props;
  const action = useCloseAction(props, (_: undefined) =>
    callApi(ROUTES.withdrawProposal, { params: { number: proposal.number } }),
  );
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && action.close()}>
      <DialogContent className="w-[520px]">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>
            {t("proposals.actions.withdraw.title", { number: proposal.number })}
          </DialogTitle>
          <DialogDescription className="mt-1">
            {t("proposals.actions.withdraw.description")}
          </DialogDescription>
        </div>
        {action.problem !== null && (
          <div className="px-[18px] pt-4">
            <ProblemNote problem={action.problem} />
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={action.close}>{t("proposals.actions.cancel")}</Button>
          <Button
            variant="primary"
            disabled={action.pending}
            onClick={() => void action.run(undefined)}
          >
            {action.pending
              ? t("proposals.actions.withdraw.pending")
              : t("proposals.actions.withdraw.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Titel und Beschreibung von Vorschlag #n" (520px; the fields of "Als Vorschlag für
 * main"): the author or a reviewer changes an open proposal's title (required, at most 120
 * characters, one line) and description (optional, at most 4000), then `editProposal` with the
 * texts that differ; nothing changed, nothing is sent. Both are company data, shown as written.
 * The fields start from the proposal's texts each time the dialog opens.
 */
export function EditTextsDialog(props: DialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const { proposal } = props;
  const [texts, setTexts] = useState({ title: "", description: "" });
  /** The proposal's texts as the person has seen them: at the opening, or in the note below. What is loaded meanwhile is none of them (#1046). */
  const [seen, setSeen] = useState(texts);
  const [overtaken, setOvertaken] = useState<ReturnType<typeof overtakenTexts>>({});
  const [submitted, setSubmitted] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (props.open !== wasOpen) {
    // Adjusted while rendering: an opening dialog shows the proposal's current texts.
    setWasOpen(props.open);
    if (props.open) {
      const { title, description } = proposal;
      setTexts({ title, description });
      setSeen({ title, description });
      setOvertaken({});
      setSubmitted(false);
    }
  }
  const action = useCloseAction(
    props,
    (body: EditProposalRequest) =>
      callApi(ROUTES.editProposal, { params: { number: proposal.number }, body }),
    "edit",
  );
  const titleProblem = submitted && !validTitle(texts.title);
  const note = useRef<HTMLDivElement>(null);
  // Away from the field: a second Enter must not replace what has not been read.
  useEffect(() => {
    if (Object.keys(overtaken).length > 0) note.current?.focus();
  }, [overtaken]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!validTitle(texts.title)) return;
    const body = editRequest(seen, texts);
    if (body === undefined) return action.close();
    const others = overtakenTexts(body, seen, proposal);
    setOvertaken(others);
    // Shown once, and replaced only then.
    if (Object.keys(others).length > 0) return setSeen({ ...seen, ...others });
    void action.run(body);
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && action.close()}>
      <DialogContent className="w-[520px]">
        <form onSubmit={submit} noValidate>
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>
              {t("proposals.actions.edit.title", { number: proposal.number })}
            </DialogTitle>
            <DialogDescription className="mt-1">
              {t("proposals.actions.edit.description")}
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-4 px-[18px] py-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-title`} className="font-medium text-[13px]">
                {t("proposals.actions.edit.titleLabel")}
              </label>
              <input
                id={`${id}-title`}
                type="text"
                value={texts.title}
                maxLength={MAX_TITLE}
                onChange={(event) => setTexts({ ...texts, title: event.currentTarget.value })}
                aria-invalid={titleProblem}
                aria-describedby={titleProblem ? `${id}-title-error` : undefined}
                autoComplete="off"
                className={INPUT}
              />
              {titleProblem && (
                <p
                  id={`${id}-title-error`}
                  role="alert"
                  className="text-[13px] text-error-text leading-[19px]"
                >
                  {t("proposals.actions.edit.titleEmpty")}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-description`} className="font-medium text-[13px]">
                {t("proposals.actions.edit.descriptionLabel")}
              </label>
              <textarea
                id={`${id}-description`}
                rows={3}
                value={texts.description}
                maxLength={MAX_DESCRIPTION}
                onChange={(event) => setTexts({ ...texts, description: event.currentTarget.value })}
                className={TEXTAREA}
              />
            </div>
            {Object.keys(overtaken).length > 0 && (
              <div
                ref={note}
                role="alert"
                tabIndex={-1}
                className={cn(NOTE, "flex flex-col gap-1.5")}
              >
                {(["title", "description"] as const).map((field) => {
                  const text = overtaken[field];
                  return (
                    text !== undefined && (
                      <div key={field}>
                        <p className="m-0 font-semibold">
                          {t(`proposals.actions.edit.overtaken.${field}`)}
                        </p>
                        <p className="m-0 max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
                          {text === "" ? t("proposals.actions.edit.overtaken.empty") : text}
                        </p>
                      </div>
                    )
                  );
                })}
                <p className="m-0">{t("proposals.actions.edit.overtaken.then")}</p>
              </div>
            )}
            {action.problem !== null && <ProblemNote problem={action.problem} />}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button onClick={action.close}>{t("proposals.actions.cancel")}</Button>
            <Button
              type="submit"
              variant="primary"
              disabled={action.pending}
              // The second half of a double click is no answer to what the first one showed.
              onClick={(event) => event.detail > 1 && event.preventDefault()}
            >
              {action.pending
                ? t("proposals.actions.edit.pending")
                : t("proposals.actions.edit.confirm")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
