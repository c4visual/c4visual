/**
 * „Prozess löschen“ (#264): the confirmation behind Weitere Aktionen · „Prozess löschen“ on the process
 * page. It names the process and its department, lists what still names it (`removeProcessView`:
 * the own department's `triggers`, `notTriggers` and `calls`, with the checkbox „Diese Verweise in
 * <Abteilung> mitlöschen“, on by default; another department's, which that department removes
 * itself) and what ends with it (its diagram, capability support, places on value streams), then
 * previews `removeProcess` through features/edit as the other guided edits do (the gate, the
 * change in words, the findings) and sends it as the role may (`editPanelAccess`): a Key-User
 * proposes, or adds to their own open proposal; an Expert or admin saves it, or sends a proposal
 * instead. The server decides (invariant 8). Once saved, the process is gone at this ref: closing
 * goes to the process list.
 */
import type { ProcessKey } from "@c4visual/model";
import { useNavigate } from "@tanstack/react-router";
import { useId, useMemo, useState } from "react";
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
import { placeText } from "./hand-offs-section";
import {
  type ProcessReference,
  type RemoveProcessView,
  removeProcessOperation,
  removeProcessView,
} from "./remove-process";

type Sending = "commit" | "propose" | "append";

export function RemoveProcessDialog(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: ProcessKey;
  readonly modes: EditSubmitModes;
  readonly onClose: () => void;
  /** Where the focus goes when the dialog closes (`DialogContent`). */
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const session = useSession().data;
  const { currentRef, compiled, modes } = props;
  // What the process was when the dialog opened: once the delete is saved it is gone.
  const [view] = useState(() => removeProcessView(compiled.model, props.process));
  const [removeReferences, setRemoveReferences] = useState(true);
  const withReferences = removeReferences && (view?.own.length ?? 0) > 0;
  const operations = useMemo(
    () => [removeProcessOperation(props.process, withReferences)],
    [props.process, withReferences],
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
  // Saved at this ref (a commit, or added to the own proposal here): the page has no process left.
  const closeSent = () => {
    props.onClose();
    if (submit.submitted !== undefined && submit.submitted.kind !== "proposal") {
      void navigate({ to: "/r/$ref/process", params: { ref: currentRef } });
    }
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

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="flex max-h-[calc(100vh-108px)] w-[600px] flex-col"
        onCloseAutoFocus={props.onCloseAutoFocus}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("explore.removeProcess.title")}</DialogTitle>
          <DialogDescription className="mt-1 text-text-2">
            {t("explore.removeProcess.description", {
              process: view?.process.name ?? props.process,
              department: view?.departmentName ?? "",
            })}
          </DialogDescription>
        </div>
        {submit.submitted !== undefined ? (
          <ReviewSent submitted={submit.submitted} currentRef={currentRef} onClose={closeSent} />
        ) : (
          <>
            <div
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4"
              data-preview-state={state.status}
            >
              {view !== undefined && (
                <References
                  view={view}
                  removeReferences={removeReferences}
                  onRemoveReferences={(next) => {
                    submit.reset();
                    setRemoveReferences(next);
                  }}
                  disabled={busy}
                />
              )}
              {view !== undefined && <Ends view={view} technical={audience === "expert"} />}
              <Gate
                currentRef={currentRef}
                pending={state.status === "pending"}
                preview={preview}
                chip={text?.chips[0]}
              />
              {summaries !== undefined && summaries.shown.length > 0 && (
                <Section title={t("explore.removeProcess.changes")}>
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

/** „Was den Prozess noch nennt“: the own department's references with the checkbox, then others'. */
function References(props: {
  readonly view: RemoveProcessView;
  readonly removeReferences: boolean;
  readonly onRemoveReferences: (next: boolean) => void;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { view } = props;
  const nothing = view.own.length === 0 && view.others.length === 0;
  return (
    <Section title={t("explore.removeProcess.references.title")}>
      {nothing && (
        <p className="m-0 text-[13px] text-text-3">{t("explore.removeProcess.references.none")}</p>
      )}
      {view.own.length > 0 && (
        <div className="flex flex-col gap-2" data-references="own">
          <ReferenceList department={view.departmentName} references={view.own} />
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={props.removeReferences}
              disabled={props.disabled}
              onChange={(event) => props.onRemoveReferences(event.currentTarget.checked)}
              aria-describedby={`${id}-hint`}
              className="mt-0.5 size-4 shrink-0 accent-accent-fill"
            />
            <span className="flex flex-col">
              <span className="font-medium text-[13px]">
                {t("explore.removeProcess.references.remove", { department: view.departmentName })}
              </span>
              <span id={`${id}-hint`} className="text-text-3 text-xs">
                {t("explore.removeProcess.references.removeHint")}
              </span>
            </span>
          </label>
        </div>
      )}
      {view.others.map((other) => (
        <div key={other.department} className="flex flex-col gap-1" data-references="other">
          <ReferenceList department={other.departmentName} references={other.references} />
          <p className="m-0 text-text-3 text-xs">
            {t("explore.removeProcess.references.other", { department: other.departmentName })}
          </p>
        </div>
      ))}
    </Section>
  );
}

function ReferenceList(props: {
  readonly department: string;
  readonly references: readonly ProcessReference[];
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <span className="font-semibold text-[13px]">{props.department}</span>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-text-2">
        {props.references.map((reference) => (
          <li
            key={
              reference.kind === "calls"
                ? `calls:${reference.key}\n${reference.step}`
                : `${reference.kind}:${reference.key}`
            }
          >
            {reference.kind === "calls"
              ? t("explore.removeProcess.references.calls", {
                  name: reference.name,
                  step: reference.stepName,
                })
              : t(`explore.removeProcess.references.${reference.kind}`, { name: reference.name })}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** „Was mit dem Prozess endet“: its diagram, capability support and places on value streams. */
function Ends(props: { readonly view: RemoveProcessView; readonly technical: boolean }) {
  const { t } = useTranslation();
  const { view } = props;
  const lines: string[] = [];
  if (view.bpmnFile !== undefined) {
    lines.push(
      props.technical
        ? t("explore.removeProcess.ends.diagramFile", { file: view.bpmnFile })
        : t("explore.removeProcess.ends.diagram"),
    );
  }
  if (view.capabilities.length > 0) {
    lines.push(
      t("explore.removeProcess.ends.capabilities", {
        capabilities: view.capabilities.join(", "),
      }),
    );
  }
  if (view.places.length > 0) {
    lines.push(
      t("explore.removeProcess.ends.stages", { stages: view.places.map(placeText).join(", ") }),
    );
  }
  return (
    <Section title={t("explore.removeProcess.ends.title")}>
      {lines.length === 0 ? (
        <p className="m-0 text-[13px] text-text-3">{t("explore.removeProcess.ends.nothing")}</p>
      ) : (
        <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-text-2">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </Section>
  );
}
