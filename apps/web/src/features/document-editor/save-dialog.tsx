/**
 * „Dokument speichern“ (#568): says what is saved and that git keeps texts for good, and sends the text, the declaration
 * and what it belongs to as one change, the way the role may (`EditSubmitModes`). A change of the text alone needs no
 * preview; everything else is previewed as in the other forms (`features/edit`).
 */
import type { FileChanges, Session } from "@c4visual/api-contract";
import type { DocumentKey, EditOperation, OrgKey } from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote, DialogSection } from "../../components/dialog-parts";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { adoptSession, signedInNow } from "../../lib/auth";
import { useAudience } from "../../preferences/audience-provider";
import { documentTextQuery } from "../documents/queries";
import { type EditProblem, editProblem, editProblemText } from "../edit/errors";
import type { EditTextOptions } from "../edit/labels";
import { editPreviewText, MAX_PANEL_SUMMARIES, shownSummaries } from "../edit/preview-text";
import type { EditSubmitKind, EditSubmitModes, EditSubmitted } from "../edit/submit";
import { type EditContext, useEditPreview, useEditSubmit, useRequestIds } from "../edit/use-edit";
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
  /** The text to write, `base` the one it takes the place of. */
  readonly text: { readonly path: string; readonly content: string } | undefined;
  readonly base: string | null;
  /** What it does to the text, in words; „Text von … ändern“ unless given. */
  readonly summary?: string;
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
  readonly onClose: (submitted: EditSubmitted | undefined) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const queryClient = useQueryClient();
  const { currentRef, compiled, change, approves, onChanged, onSaved } = props;
  const modes: EditSubmitModes =
    approves === undefined ? props.modes : { primary: "approve", alternative: "propose" };
  const { operations, text, base, document } = change;
  const alone = operations.length === 0;
  const context: EditContext = useMemo(
    () => ({ role: props.writer?.role ?? null, technical: audience === "expert" }),
    [props.writer?.role, audience],
  );
  const extraChanges: FileChanges | undefined = useMemo(
    () => (text === undefined ? undefined : { upsert: [text], delete: [] }),
    [text],
  );
  const { state, retry } = useEditPreview({
    ref: currentRef,
    operations,
    ...(extraChanges === undefined ? {} : { extraChanges }),
    context,
  });
  const preview = state.status === "ready" ? state.preview : undefined;
  // The plan is made on the newest version: the text it replaces has to be the one the work started from.
  const replaces = !alone && document !== undefined && text !== undefined;
  const there = useQuery({
    ...documentTextQuery(preview?.baseCommit ?? "", document ?? "document:none"),
    enabled: replaces && preview !== undefined,
  });
  const changed = replaces && there.data !== undefined && there.data.text !== base;
  const checking = replaces && preview !== undefined && there.data === undefined;
  useEffect(() => {
    if (changed) onChanged();
  }, [changed, onChanged]);

  const submit = useEditSubmit({ ref: currentRef, context });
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
        requestId: (commit) => requests.idOf([commit, request.title, text?.content]),
        asked,
      }),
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
  const [unsent, setUnsent] = useState<"otherPerson" | "nobody" | EditProblem>();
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
    : reviewProposalTitle(preview, currentRef, textOptions);
  const shownTitle = title ?? suggested;
  const busy = waiting || submit.submitting || save.isPending;
  const failed = alone
    ? save.error === null || save.error instanceof TextChangedError
      ? undefined
      : editProblem(save.error, { ...context, ref: currentRef, operations: [] })
    : (submit.problem ?? (state.status === "failed" ? state.problem : undefined));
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
      setUnsent(editProblem(error, { ...context, ref: currentRef, operations: [] }));
      return false;
    }
  };
  const send = async (kind: EditSubmitKind) => {
    setSending(kind);
    setUnsent(undefined);
    setWaiting(true);
    const goes = await isWriter();
    setWaiting(false);
    if (!goes) return;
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
              {text !== undefined && <DialogNote>{t("documents.write.save.privacy")}</DialogNote>}
              {sendsProposal(modes) && (alone || preview !== undefined) && (
                <ReviewProposalSection
                  title={shownTitle}
                  hint={t("documents.write.save.titleHint", { max: PROPOSAL_TITLE_MAX })}
                  onTitle={(next) => {
                    submit.reset();
                    save.reset();
                    setTitle(next);
                  }}
                  disabled={busy}
                />
              )}
              {typeof unsent === "string" ? (
                <DialogNote role="alert">{t(`documents.write.save.${unsent}`)}</DialogNote>
              ) : (
                problem !== undefined && (
                  <ReviewProblem
                    retry={
                      problem.retry !== true
                        ? undefined
                        : alone || unsent !== undefined || submit.problem !== undefined
                          ? () => void send(sending)
                          : retry
                    }
                  >
                    {editProblemText(problem, textOptions, preview)}
                  </ReviewProblem>
                )
              )}
            </div>
            <ReviewFooter
              blockers={
                alone
                  ? titleBlockers
                  : reviewBlockers(
                      state,
                      shownTitle,
                      checking || changed ? "edit.submit.waitForPreview" : undefined,
                    )
              }
              modes={modes}
              submitting={busy ? sending : undefined}
              onCancel={close}
              onSubmit={(kind) => void send(kind)}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
