/**
 * „Prozess archivieren“ and „Prozess wiederherstellen“ (#272): the confirmation behind the process
 * page's Weitere Aktionen menu and the list's „Wiederherstellen“. It names the process and its
 * department, says what archiving (or restoring) does and which active processes still name it as
 * a follow-up (they get C4V-VS-009) or call it in a step (C4V-PR-011), then previews `archiveProcess` or `restoreProcess` through
 * features/edit as the other guided edits do (the gate, the change in words, the findings) and
 * sends it as the role may (`editPanelAccess`): a Key-User proposes, or adds to their own open
 * proposal; an Expert or admin saves it, or sends a proposal instead. The server decides
 * (invariant 8). The process stays at its address either way.
 */
import type { ProcessKey } from "@c4visual/model";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { type EditProblem, editProblemText } from "../edit/errors";
import type { EditTextOptions } from "../edit/labels";
import { editPreviewText, MAX_PANEL_SUMMARIES, shownSummaries } from "../edit/preview-text";
import { type EditSubmitModes, SUBMIT_LABELS } from "../edit/submit";
import { type EditContext, useEditPreview, useEditSubmit } from "../edit/use-edit";
import { Findings, Gate } from "../proposals/promote-local-dialog";
import {
  ReviewProposalSection,
  ReviewSent,
  reviewBlockers,
  reviewProposalTitle,
  Section,
} from "../proposals/review-submit";
import type { Compiled } from "../views/compiled";
import { archiveOperation, archiveProcessView } from "./archive-process";

type Sending = "commit" | "propose" | "append";

export function ArchiveProcessDialog(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: ProcessKey;
  /** `true`: restore an archived process; else archive it. */
  readonly restore: boolean;
  readonly modes: EditSubmitModes;
  readonly onClose: () => void;
  /** Where the focus goes when the dialog closes (`DialogContent`). */
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const session = useSession().data;
  const { currentRef, compiled, modes, restore } = props;
  // What the process was when the dialog opened: once saved, it is archived or restored.
  const [view] = useState(() => archiveProcessView(compiled.model, props.process));
  const operations = useMemo(
    () => [archiveOperation(props.process, restore)],
    [props.process, restore],
  );
  const context: EditContext = useMemo(
    () => ({ role: session?.role ?? null, technical: audience === "expert" }),
    [session?.role, audience],
  );
  const { state, retry } = useEditPreview({ ref: currentRef, operations, context });
  const submit = useEditSubmit({ ref: currentRef, context });
  const [title, setTitle] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState<Sending>(modes.primary);
  const preview = state.status === "ready" ? state.preview : undefined;
  const textOptions: EditTextOptions = {
    t,
    locale,
    audience: audience === "expert" ? "expert" : "keyuser",
    model: compiled.model,
  };
  const text =
    preview === undefined ? undefined : editPreviewText(preview, currentRef, textOptions);
  const summaries =
    text === undefined ? undefined : shownSummaries(text, MAX_PANEL_SUMMARIES, textOptions);
  const problem: EditProblem | undefined =
    submit.problem ?? (state.status === "failed" ? state.problem : undefined);
  const suggestedTitle = reviewProposalTitle(preview, currentRef, textOptions);
  const shownTitle = title ?? suggestedTitle;
  const blockers = reviewBlockers(state, shownTitle);
  const proposes = modes.primary === "propose" || modes.alternative === "propose";
  const close = () => {
    if (!submit.submitting) props.onClose();
  };
  const send = (kind: Sending) => {
    if (state.status !== "ready") return;
    setSending(kind);
    const { operations: checked, preview: planned } = state;
    submit.submit(
      kind === "propose"
        ? {
            kind,
            operations: checked,
            preview: planned,
            title: shownTitle,
            suggested: suggestedTitle,
          }
        : { kind, operations: checked, preview: planned },
    );
  };
  const busy = submit.submitting;
  const label = (kind: Sending) => {
    const labels =
      kind === "propose" && modes.primary === "commit"
        ? SUBMIT_LABELS.proposeAsExpert
        : SUBMIT_LABELS[kind];
    return t(busy && sending === kind ? labels.running : labels.idle);
  };
  const blocker = (kind: Sending) => (kind === "propose" ? blockers.propose : blockers.commit);
  const reason = blockers.commit ?? (proposes ? blockers.propose : undefined);
  const texts = restore ? "explore.archiveProcess.restore" : "explore.archiveProcess.archive";
  const effects = restore
    ? [t("explore.archiveProcess.restore.returns")]
    : [t("explore.archiveProcess.archive.stays"), t("explore.archiveProcess.archive.leaves")];

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="flex max-h-[calc(100vh-108px)] w-[600px] flex-col"
        onCloseAutoFocus={props.onCloseAutoFocus}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t(`${texts}.title`)}</DialogTitle>
          <DialogDescription className="mt-1 text-text-2">
            {t(`${texts}.description`, {
              process: view?.process.name ?? props.process,
              department: view?.departmentName ?? "",
            })}
          </DialogDescription>
        </div>
        {submit.submitted !== undefined ? (
          <ReviewSent
            submitted={submit.submitted}
            currentRef={currentRef}
            onClose={props.onClose}
          />
        ) : (
          <>
            <div
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4"
              data-preview-state={state.status}
            >
              <Section title={t("explore.archiveProcess.effects")}>
                <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-text-2">
                  {effects.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                  {!restore && view !== undefined && view.followedBy.length > 0 && (
                    <li data-followed-by="">
                      {t("explore.archiveProcess.archive.followedBy", {
                        processes: view.followedBy.join(", "),
                      })}
                    </li>
                  )}
                  {!restore && view !== undefined && view.calledBy.length > 0 && (
                    <li data-called-by="">
                      {t("explore.archiveProcess.archive.calledBy", {
                        processes: view.calledBy.join(", "),
                      })}
                    </li>
                  )}
                </ul>
              </Section>
              <Gate
                currentRef={currentRef}
                pending={state.status === "pending"}
                preview={preview}
                chip={text?.chips[0]}
              />
              {summaries !== undefined && summaries.shown.length > 0 && (
                <Section title={t("explore.archiveProcess.changes")}>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                    {summaries.shown.map((summary) => (
                      <li key={summary}>{summary}</li>
                    ))}
                  </ul>
                </Section>
              )}
              {preview !== undefined && <Findings preview={preview} model={compiled.model} />}
              {proposes && preview !== undefined && (
                <ReviewProposalSection
                  title={shownTitle}
                  onTitle={(next) => {
                    submit.reset();
                    setTitle(next);
                  }}
                  disabled={busy}
                />
              )}
              {problem !== undefined && (
                <p
                  role="alert"
                  className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
                >
                  {editProblemText(problem, textOptions, preview)}
                  {problem.retry === true && (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={retry}
                        className="cursor-pointer font-semibold text-accent hover:text-accent-hover"
                      >
                        {t("proposals.local.promote.retry")}
                      </button>
                    </>
                  )}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
              {reason !== undefined && (
                <span className="text-text-muted text-xs" data-submit-reason="">
                  {t(reason)}
                </span>
              )}
              <Button disabled={busy} onClick={close}>
                {t("proposals.actions.cancel")}
              </Button>
              {modes.alternative === "propose" && (
                <Button
                  disabled={blocker("propose") !== undefined || busy}
                  onClick={() => send("propose")}
                >
                  {label("propose")}
                </Button>
              )}
              <Button
                variant="primary"
                disabled={blocker(modes.primary) !== undefined || busy}
                onClick={() => send(modes.primary)}
              >
                {label(modes.primary)}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
