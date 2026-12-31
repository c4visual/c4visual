/**
 * „Dokument speichern“ (#568): says what is saved and that git keeps texts for good, and sends the text, the declaration
 * and what it belongs to as one change, the way the role may (`EditSubmitModes`). A change of the text alone needs no
 * preview; everything else is previewed as in the other forms (`features/edit`).
 */
import type { FileChanges, Session } from "@c4visual/api-contract";
import type { CompanyModel, DocumentKey, EditOperation, OrgKey } from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogAnswer, DialogNote, DialogSection } from "../../components/dialog-parts";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError } from "../../lib/api";
import { adoptSession, signedInNow } from "../../lib/auth";
import { useAudience } from "../../preferences/audience-provider";
import { documentTextQuery } from "../documents/queries";
import { type EditProblem, editProblem, editProblemText } from "../edit/errors";
import type { EditTextOptions } from "../edit/labels";
import { useNewest } from "../edit/newest";
import { editPreviewText, MAX_PANEL_SUMMARIES, shownSummaries } from "../edit/preview-text";
import { NOTHING_SINCE, type Since, SinceNote, useSincePause } from "../edit/since-note";
import type { EditSubmitKind, EditSubmitModes, EditSubmitted } from "../edit/submit";
import {
  type EditContext,
  shownFailure,
  useEditPreview,
  useEditSubmit,
  useRequestIds,
} from "../edit/use-edit";
import { PROPOSAL_TITLE_MAX, proposalTitle } from "../editor/save";
import { sameGrants } from "../process-edit/held-session";
import { Findings, Gate } from "../proposals/promote-local-dialog";
import {
  ReviewFooter,
  ReviewProblem,
  ReviewProposalSection,
  ReviewSent,
  reviewBlockers,
  reviewProposalTitle,
  reviewSubmitRequest,
  sendsProposal,
} from "../proposals/review-submit";
import type { Compiled } from "../views/compiled";
import { nameOf } from "../views/text";
import { type AskedProposal, saveText, TextChangedError } from "./save-text";

/** What is saved. */
export interface DocumentChange {
  readonly name: string;
  /** The document that is there already; a new one has none. */
  readonly document: DocumentKey | undefined;
  readonly operations: readonly EditOperation[];
  /** The same on the document as it is by now, and what of somebody else's changes that replaces (`useNewest`). */
  readonly against?: (now: CompanyModel) => {
    readonly operations: readonly EditOperation[];
    readonly since: Since;
  };
  /** The text to write, `base` the one it takes the place of; it goes into the document's file as it is by then. */
  readonly text: { readonly path: string; readonly content: string } | undefined;
  readonly base: string | null;
  /** Further new documents that go with it, whose declarations are among the operations (#578). */
  readonly more?: readonly { readonly path: string; readonly content: string }[];
  /** The proposal's title as suggested; the one of the preview unless given. */
  readonly title?: string | undefined;
  /** What it does to the text, in words; „Text von … ändern“ unless given. */
  readonly summary?: string;
  /** How many points the text to be saved leaves open (#577): said, never a reason not to save. */
  readonly openPoints?: number;
  /** The documents with these points, where more than one is saved. */
  readonly openIn?: readonly string[] | undefined;
  /** What the person should know before it goes out. */
  readonly note?: string | undefined;
}

export function SaveDocumentDialog(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly change: DocumentChange;
  readonly modes: EditSubmitModes;
  /** The department the person approves this document for (ADR-0051): „Speichern und freigeben“ is offered. */
  readonly approves?: OrgKey | undefined;
  /** Who writes: nothing is sent once somebody else, or nobody, is signed in (another tab of this browser). */
  readonly writer: Session | undefined;
  /** Another person changed the text: the page asks which of the two stays. */
  readonly onChanged: () => void;
  readonly onSaved: (submitted: EditSubmitted) => void;
  /**
   * Runs before every save, with the document as it is saved: what a draft of the AI has to leave behind (#577). What it throws
   * is said, and nothing is saved.
   */
  readonly before?: ((change: DocumentChange) => Promise<void>) | undefined;
  readonly onClose: (submitted: EditSubmitted | undefined) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const queryClient = useQueryClient();
  const { currentRef, compiled, change, approves, onChanged, onSaved } = props;
  const modes: EditSubmitModes =
    approves === undefined ? props.modes : { primary: "approve", alternative: "propose" };
  const { text, more, base, document } = change;
  const newest = useNewest(compiled);
  const compared = useMemo(() => change.against?.(newest.now.model), [change, newest.now]);
  const operations = compared?.operations ?? change.operations;
  const since = compared?.since ?? NOTHING_SINCE;
  const isPaused = useSincePause(newest, since);
  // Somebody else has made the very same change: nothing is left to save.
  const nothing = operations.length === 0 && text === undefined;
  const alone = operations.length === 0 && !nothing;
  const against = document === undefined ? undefined : newest;
  const context: EditContext = useMemo(
    () => ({ role: props.writer?.role ?? null, technical: audience === "expert" }),
    [props.writer?.role, audience],
  );
  const [path, setPath] = useState(text?.path);
  const extraChanges: FileChanges | undefined = useMemo(
    () =>
      text === undefined
        ? undefined
        : {
            upsert: [{ path: path ?? text.path, content: text.content }, ...(more ?? [])],
            delete: [],
          },
    [text, path, more],
  );
  const { state, retry } = useEditPreview({
    ref: currentRef,
    operations,
    ...(extraChanges === undefined ? {} : { extraChanges }),
    context,
    newest: against,
  });
  const preview = state.status === "ready" ? state.preview : undefined;
  const submit = useEditSubmit({ ref: currentRef, context, newest: against });
  // The plan is made on the newest version, which the page may not know yet: the text it replaces there has to be the
  // one the work started from, and the new one goes into the file that version names.
  const replaces =
    !alone &&
    document !== undefined &&
    text !== undefined &&
    preview !== undefined &&
    submit.submitted === undefined;
  const planned = preview?.baseCommit ?? "";
  const there = useQuery({
    ...documentTextQuery(planned, document ?? "document:none"),
    enabled: replaces,
  });
  const declared = document === undefined ? undefined : newest.now.model.elements[document];
  const file = declared?.kind === "document" ? declared.file : undefined;
  const changed = replaces && there.data !== undefined && there.data.text !== base;
  const checking = replaces && (there.data === undefined || file !== path);
  const unread = there.isError ? there : undefined;
  useEffect(() => {
    if (!changed || document === undefined) return;
    // The page compares with what it has of this text.
    const { queryKey } = documentTextQuery(currentRef, document);
    queryClient.setQueryData(queryKey, there.data);
    void queryClient.invalidateQueries({ queryKey });
    onChanged();
  }, [changed, there.data, currentRef, document, queryClient, onChanged]);
  useEffect(() => {
    // Planned again, with the text where it belongs by now.
    if (replaces && file !== undefined) setPath(file);
  }, [replaces, file]);

  const requests = useRequestIds();
  const asked = useRef<AskedProposal>(undefined);
  const save = useMutation({
    mutationFn: (request: { readonly kind: EditSubmitKind; readonly title: string }) =>
      saveText(queryClient, {
        ref: currentRef,
        document: document ?? "document:none",
        base: base ?? "",
        text: text?.content ?? "",
        ...request,
        requestId: requests.idOf,
        asked,
      }),
    onSuccess: requests.done,
    onError: (error) => {
      if (error instanceof TextChangedError) onChanged();
    },
  });
  const submitted = submit.submitted ?? save.data;
  useEffect(() => {
    if (submitted !== undefined) onSaved(submitted);
  }, [submitted, onSaved]);

  const [title, setTitle] = useState<string>();
  const [sending, setSending] = useState<EditSubmitKind>(modes.primary);
  const [waiting, setWaiting] = useState(false);
  // The person the dialog opened for, whoever the page's session is by now.
  const [writer] = useState(props.writer?.user.id);
  const [unsent, setUnsent] = useState<"otherPerson" | "nobody" | "draftPictures" | EditProblem>();
  const textOptions: EditTextOptions = {
    t,
    locale,
    audience: audience === "expert" ? "expert" : "keyuser",
    model: compiled.model,
  };
  const shown =
    preview === undefined ? undefined : editPreviewText(preview, currentRef, textOptions);
  const ofText = change.summary ?? t("documents.write.save.ofText", { name: change.name });
  const summaries = [
    ...(shown === undefined ? [] : shownSummaries(shown, MAX_PANEL_SUMMARIES, textOptions).shown),
    ...(document !== undefined && text !== undefined ? [ofText] : []),
  ];
  const suggested = alone
    ? proposalTitle(ofText, ofText)
    : change.title === undefined
      ? reviewProposalTitle(preview, currentRef, textOptions)
      : proposalTitle(change.title, change.title);
  const shownTitle = title ?? suggested;
  const busy = waiting || submit.submitting || save.isPending;
  const problemOf = (error: unknown) =>
    editProblem(error, { ...context, ref: currentRef, operations: [] });
  const failure = shownFailure(submit.problem, state);
  const failed = alone
    ? save.error instanceof TextChangedError
      ? undefined
      : save.error === null
        ? // Only the text is left since, and the save that was refused is not answered yet.
          submit.problem
        : problemOf(save.error)
    : unread !== undefined
      ? { ...problemOf(unread.error), retry: true }
      : failure.problem;
  const problem = typeof unsent === "object" ? unsent : failed;
  /** Whether the writer is still the one signed in; else the dialog says why nothing goes out. */
  const isWriter = async () => {
    try {
      const now = await signedInNow(queryClient);
      if (now === null || now.user.id !== writer) {
        setUnsent(now === null ? "nobody" : "otherPerson");
        return false;
      }
      // Signed in again in another tab: the app's session from here on.
      if (props.writer !== undefined && sameGrants(props.writer, now))
        adoptSession(queryClient, now);
      return true;
    } catch (error) {
      setUnsent(problemOf(error));
      return false;
    }
  };
  const isPrepared = async () => {
    try {
      await props.before?.(change);
      return true;
    } catch (error) {
      const gone = error instanceof ApiRequestError && error.code === "document_draft_not_found";
      setUnsent(gone ? "draftPictures" : problemOf(error));
      return false;
    }
  };
  const send = async (kind: EditSubmitKind) => {
    setSending(kind);
    setUnsent(undefined);
    setWaiting(true);
    const goes = (await isWriter()) && (await isPrepared());
    setWaiting(false);
    if (!goes) return;
    if (alone) submit.reset();
    if (alone) save.mutate({ kind, title: proposalTitle(shownTitle, suggested) });
    else if (state.status === "ready")
      submit.submit({
        ...reviewSubmitRequest(kind, state, shownTitle, suggested),
        ...(extraChanges === undefined ? {} : { extraChanges }),
      });
  };
  const close = () => {
    if (!busy) props.onClose(submitted);
  };
  const titleBlockers =
    shownTitle.trim() === "" ? ({ propose: "proposals.local.proposal.titleMissing" } as const) : {};
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="flex w-[600px] flex-col"
        {...(submitted === undefined ? {} : { "aria-describedby": undefined })}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("documents.write.save.title")}</DialogTitle>
          {/* What can be chosen is over once it is saved. */}
          {submitted === undefined && (
            <DialogDescription className="mt-1 text-text-2">
              {approves !== undefined
                ? t("documents.write.save.helpApprove", {
                    department: nameOf(compiled.model, approves),
                  })
                : t(
                    modes.primary === "propose"
                      ? "documents.write.save.helpPropose"
                      : modes.primary === "append"
                        ? "documents.write.save.helpAppend"
                        : "documents.write.save.helpCommit",
                  )}
            </DialogDescription>
          )}
        </div>
        {submitted !== undefined ? (
          <ReviewSent submitted={submitted} currentRef={currentRef} onClose={close} />
        ) : (
          <>
            <div
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4"
              data-preview-state={alone ? "ready" : state.status}
            >
              {summaries.length > 0 && (
                <DialogSection title={t("explore.removeProcess.changes")}>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                    {summaries.map((summary) => (
                      <li key={summary}>{summary}</li>
                    ))}
                  </ul>
                </DialogSection>
              )}
              {!alone && (
                <Gate
                  currentRef={currentRef}
                  pending={state.status === "pending"}
                  preview={preview}
                  chip={shown?.chips[0]}
                />
              )}
              {preview !== undefined && <Findings preview={preview} model={compiled.model} />}
              {(change.openPoints ?? 0) > 0 && (
                <DialogNote>
                  {change.openIn === undefined
                    ? t("documents.write.openPoints", { count: change.openPoints ?? 0 })
                    : t("documents.write.openPointsIn", {
                        count: change.openPoints ?? 0,
                        names: new Intl.ListFormat(locale, { type: "conjunction" }).format(
                          change.openIn.map((name) => t("documents.write.quoted", { name })),
                        ),
                      })}
                </DialogNote>
              )}
              {change.note !== undefined && <DialogNote>{change.note}</DialogNote>}
              {text !== undefined && <DialogNote>{t("documents.write.save.privacy")}</DialogNote>}
              {sendsProposal(modes) && (alone || preview !== undefined) && (
                <ReviewProposalSection
                  title={shownTitle}
                  hint={t("documents.write.save.titleHint", { max: PROPOSAL_TITLE_MAX })}
                  onTitle={(next) => {
                    submit.reset();
                    newest.typed();
                    save.reset();
                    setTitle(next);
                  }}
                  disabled={busy}
                />
              )}
            </div>
            <SinceNote newest={newest} since={since} />
            {(unsent !== undefined || problem !== undefined) && (
              <DialogAnswer>
                {typeof unsent === "string" ? (
                  <DialogNote role="alert">{t(`documents.write.save.${unsent}`)}</DialogNote>
                ) : (
                  problem !== undefined && (
                    <ReviewProblem
                      retry={
                        problem.retry !== true
                          ? undefined
                          : unsent === undefined && unread !== undefined
                            ? () => void unread.refetch()
                            : alone || unsent !== undefined || !failure.isOfPreview
                              ? () => void send(sending)
                              : retry
                      }
                    >
                      {editProblemText(problem, textOptions, preview)}
                    </ReviewProblem>
                  )
                )}
              </DialogAnswer>
            )}
            <ReviewFooter
              blockers={
                alone
                  ? titleBlockers
                  : reviewBlockers(
                      state,
                      shownTitle,
                      nothing
                        ? "edit.submit.changeFirst"
                        : checking || changed
                          ? "edit.submit.waitForPreview"
                          : undefined,
                    )
              }
              modes={modes}
              submitting={busy ? sending : undefined}
              isPaused={isPaused}
              onCancel={close}
              onSubmit={(kind) => void send(kind)}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
