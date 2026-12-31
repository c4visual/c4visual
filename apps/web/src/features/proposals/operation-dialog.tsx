/**
 * The dialog of a guided edit that is one operation (ADR-0022), behind a button of the page: it says
 * what happens, previews the operation through features/edit as the other guided edits do (the
 * gate, the change in words, the findings) and sends it as the role may (`EditSubmitModes`): a
 * Key-User proposes, or adds to their own open proposal; an Expert or admin saves it, or on `main`
 * and scenarios sends a proposal instead. The server decides (invariant 8). „Prozess
 * archivieren“ and „wiederherstellen“, „Prozess löschen“ and the hand-off edits give it their texts
 * and what they show above the gate.
 */

import type { CompanyModel, DocumentKey, EditOperation, ElementKey } from "@c4visual/model";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogAnswer, DialogSection } from "../../components/dialog-parts";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { LastDocumentsQuestion, useLastDocuments } from "../documents/last-documents";
import { useDeletedSince } from "../edit/deleted-since";
import { type EditProblem, editProblem, editProblemText } from "../edit/errors";
import type { EditTextOptions } from "../edit/labels";
import { useNewest } from "../edit/newest";
import { editPreviewText, MAX_PANEL_SUMMARIES, shownSummaries } from "../edit/preview-text";
import { NOTHING_SINCE, type Since, SinceNote, useSincePause } from "../edit/since-note";
import type { EditSubmitKind, EditSubmitModes, EditSubmitted } from "../edit/submit";
import {
  type EditContext,
  retryFailure,
  shownFailure,
  useEditPreview,
  useEditSubmit,
} from "../edit/use-edit";
import type { Compiled } from "../views/compiled";
import { dslPath } from "../views/text";
import { Findings, Gate } from "./promote-local-dialog";
import {
  ReviewFooter,
  ReviewProblem,
  ReviewProposalSection,
  ReviewSent,
  reviewBlockers,
  reviewProposalTitle,
  reviewSubmitRequest,
  sendsProposal,
} from "./review-submit";

/** The documents a refused preview asks about (`documents_unanswered`); `undefined` for every other problem. */
function unansweredDocuments(problem: EditProblem): readonly DocumentKey[] | undefined {
  const { invalid } = problem;
  return invalid?.reason === "documents_unanswered"
    ? (invalid.params.documents as readonly DocumentKey[])
    : undefined;
}

export function OperationDialog(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  /**
   * The change, or `undefined` while what it needs is not filled in; a function where it depends on what somebody else
   * has changed since the dialog was opened (`now`: the newest model, `useNewest`).
   */
  readonly operation:
    | EditOperation
    | undefined
    | ((now: CompanyModel) => EditOperation | undefined);
  /** What of somebody else's changes goes with it, said before the save. */
  readonly since?: (now: CompanyModel) => Since;
  /** What the operation deletes: all that somebody else has changed of it since is said. `also`: names that refer to it by now. */
  readonly deletes?: {
    /** Beside the documents that the person has chosen to delete with it. */
    readonly element: ElementKey;
    readonly also?: (now: CompanyModel) => readonly string[];
  };
  /** The fields are filled in and say what is there already; otherwise something is missing in them. */
  readonly unchanged?: boolean;
  readonly title: string;
  readonly description: string;
  /** The heading over the change in words. */
  readonly changesTitle: string;
  readonly modes: EditSubmitModes;
  /**
   * What stands above the gate. `busy`: a submit runs; `changed`: call it before a control changes
   * the operation, so a failed submit's note goes.
   */
  readonly sections?: (dialog: {
    readonly busy: boolean;
    readonly changed: () => void;
    /** The model the preview was planned on. */
    readonly now: CompanyModel;
  }) => ReactNode;
  /** Says "Die Änderung ändert nichts." when the plan writes no file. */
  readonly saysNothing?: boolean;
  readonly onClose: () => void;
  /** After `onClose`, when the sent state is closed. */
  readonly onSentClosed?: (submitted: EditSubmitted) => void;
  /** Where the focus goes when the dialog closes (`DialogContent`). */
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const session = useSession().data;
  const { currentRef, compiled, modes } = props;
  const context: EditContext = useMemo(
    () => ({ role: session?.role ?? null, technical: audience === "expert" }),
    [session?.role, audience],
  );
  // The documents the server asks about: they would lose their last `describes` line (#562). The operation carries the
  // answer once every one of them has it; until then it is refused and names them.
  const { asked, answers, answer, ask, onAnswer } = useLastDocuments();
  const newest = useNewest(compiled);
  const operation =
    typeof props.operation === "function" ? props.operation(newest.now.model) : props.operation;
  const compared =
    typeof props.operation === "function" ||
    props.since !== undefined ||
    props.deletes !== undefined
      ? newest
      : undefined;
  const { state, retry: retryPreview } = useEditPreview({
    ref: currentRef,
    operations:
      operation === undefined
        ? []
        : [answer === undefined ? operation : { ...operation, ...answer }],
    context,
    newest: compared,
  });
  // Of the documents the person has chosen to delete only those the plan removes: one that belongs elsewhere as well by now stays.
  const chosen = answer?.removeDocuments ?? [];
  const removed = state.status === "ready" ? state.preview.changes.removed : [];
  const going = chosen.filter((key) => removed.some((entry) => entry.key === key)).join("\n");
  const whole = props.deletes?.element;
  const deleted = useMemo(
    () =>
      (whole === undefined ? [] : [whole, ...going.split("\n").filter(Boolean)]) as ElementKey[],
    [whole, going],
  );
  const gone = useDeletedSince(newest, deleted, props.deletes?.also?.(newest.now.model));
  const refused = state.status === "failed" ? unansweredDocuments(state.problem) : undefined;
  useEffect(() => {
    if (refused !== undefined) ask(refused.map((key) => ({ key })));
  }, [refused, ask]);
  const submit = useEditSubmit({ ref: currentRef, context, newest: compared });
  const since: Since =
    gone.note === undefined
      ? (props.since?.(newest.now.model) ?? NOTHING_SINCE)
      : { ...NOTHING_SINCE, element: gone.note };
  const isPaused = useSincePause(newest, since);
  // The typed proposal title; until one is typed, the preview's suggestion.
  const [title, setTitle] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState<EditSubmitKind>(modes.primary);
  const preview = state.status === "ready" ? state.preview : undefined;
  const textOptions: EditTextOptions = {
    t,
    locale,
    audience: audience === "expert" ? "expert" : "keyuser",
    // As it is by now, where the dialog compares: what a document still belongs to.
    model: (compared?.now ?? compiled).model,
  };
  const text =
    preview === undefined ? undefined : editPreviewText(preview, currentRef, textOptions);
  const summaries =
    text === undefined ? [] : shownSummaries(text, MAX_PANEL_SUMMARIES, textOptions).shown;
  const failure = shownFailure(submit.problem, state);
  const problem: EditProblem | undefined =
    (gone.unread === undefined
      ? undefined
      : {
          ...editProblem(gone.unread.error, { ...context, ref: currentRef, operations: [] }),
          retry: true,
        }) ??
    // A question about documents is no failure: it stands in the dialog.
    (refused === undefined ? failure.problem : submit.problem);
  /** The person does something: a refused save is over with it. */
  const changed = () => {
    submit.reset();
    newest.typed();
  };
  const suggestedTitle = reviewProposalTitle(preview, currentRef, textOptions);
  const shownTitle = title ?? suggestedTitle;
  const { submitted, submitting: busy } = submit;
  const close = () => {
    if (!busy) props.onClose();
  };
  const send = (kind: EditSubmitKind) => {
    if (state.status !== "ready") return;
    setSending(kind);
    submit.submit(reviewSubmitRequest(kind, state, shownTitle, suggestedTitle));
  };

  const { isOfPreview } = failure;
  const retry = () => retryFailure({ isOfPreview, retryPreview, submit, sending, send });

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="flex max-h-[calc(100vh-108px)] w-[600px] flex-col"
        onCloseAutoFocus={props.onCloseAutoFocus}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription className="mt-1 text-text-2">{props.description}</DialogDescription>
        </div>
        {submitted !== undefined ? (
          <ReviewSent
            submitted={submitted}
            currentRef={currentRef}
            onClose={() => {
              props.onClose();
              props.onSentClosed?.(submitted);
            }}
          />
        ) : (
          <>
            <div
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4"
              data-preview-state={state.status}
            >
              {props.sections?.({ busy, changed, now: newest.now.model })}
              {asked.length > 0 && (
                <LastDocumentsQuestion
                  documents={asked.map(({ key }) => ({
                    key,
                    name: compiled.model.elements[key]?.name ?? dslPath(key),
                  }))}
                  answers={answers}
                  onAnswer={(key, next) => {
                    changed();
                    onAnswer(key, next);
                  }}
                  disabled={busy}
                />
              )}
              <Gate
                currentRef={currentRef}
                pending={state.status === "pending"}
                preview={preview}
                chip={text?.chips[0]}
              />
              {summaries.length > 0 && (
                <DialogSection title={props.changesTitle}>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                    {summaries.map((summary) => (
                      <li key={summary}>{summary}</li>
                    ))}
                  </ul>
                </DialogSection>
              )}
              {props.saysNothing === true && text?.nothing !== undefined && (
                <p className="m-0 text-[13px] text-text-3">{text.nothing}</p>
              )}
              {preview !== undefined && <Findings preview={preview} model={compiled.model} />}
              {sendsProposal(modes) && preview !== undefined && (
                <ReviewProposalSection
                  title={shownTitle}
                  onTitle={(next) => {
                    changed();
                    setTitle(next);
                  }}
                  disabled={busy}
                />
              )}
            </div>
            <SinceNote newest={newest} since={since} />
            {problem !== undefined && (
              <DialogAnswer>
                <ReviewProblem
                  retry={problem.retry === true ? (gone.unread?.retry ?? retry) : undefined}
                >
                  {editProblemText(problem, textOptions, preview)}
                </ReviewProblem>
              </DialogAnswer>
            )}
            <ReviewFooter
              blockers={reviewBlockers(
                state,
                shownTitle,
                operation === undefined
                  ? props.unchanged === true
                    ? "edit.submit.changeFirst"
                    : "edit.submit.fillFields"
                  : asked.length > 0 && answer === undefined
                    ? "edit.submit.answerDocuments"
                    : gone.isAsking || gone.unread !== undefined
                      ? "edit.submit.waitForPreview"
                      : undefined,
              )}
              modes={modes}
              submitting={busy ? sending : undefined}
              isPaused={isPaused}
              onCancel={close}
              onSubmit={send}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
