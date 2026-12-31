/**
 * A section edit mode of Mein Bereich (docs/design/README.md "Editing in Mein Bereich", "Section
 * edit modes"; the `EditSections` design): a section's "Bearbeiten" / "Pflege ändern" turns it into
 * a small form whose footer names the change (the summaries' line) and shows the delta as one
 * line (the preview's chips and one sentence),
 * "Abbrechen" and "Vorschlag senden" (Experts and admins: "Als Vorschlag speichern", "Speichern";
 * a Key-User on their own proposal's ref: "Zum Vorschlag hinzufügen").
 * The proposal title comes from the summaries; there is no title field. Sent, the section shows the
 * ref again with `SectionSentLine`. Everything goes through the plumbing of `use-edit.ts`, the
 * refusals as in the edit panel.
 *
 * The parts: `useSectionEdit` (preview, submit, refusal), `SectionEditFooter`, `SectionSentLine`.
 * A form with `EditFormProps` fields uses them through `SectionEdit`; a form that lays out its own
 * boxes ("Wer nutzt was", `usage-edit.tsx`) uses the hook and the footer directly, with
 * `SectionErrorNote` for the gate's refusal.
 */

import type { UserRole } from "@c4visual/api-contract";
import type { CompanyModel, Diagnostic, EditOperation, OrgKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useAudience } from "../../preferences/audience-provider";
import { type DiagnosticLabels, diagnosticMessage, type PreviewNames } from "../diagnostics/render";
import { Chip } from "../views/ui/panel";
import type { EditFormDefinition } from "./edit-form";
import { blocker, ErrorNote, fieldId, ProblemNote, place } from "./edit-panel";
import { type EditProblem, editProblemText } from "./errors";
import { type EditTextOptions, NO_NAMES, plannedLabels } from "./labels";
import type { Newest } from "./newest";
import { type OpenFormEntry, useOpenForm } from "./one-form";
import { PreviewStatus } from "./preview-status";
import {
  type EditPreviewText,
  editPreviewText,
  sectionChangeLine,
  sectionDeltaLine,
} from "./preview-text";
import {
  type EditSubmitKind,
  type EditSubmitModes,
  type EditSubmitted,
  SUBMIT_LABELS,
  submittedText,
} from "./submit";
import {
  type EditContext,
  type EditPreviewState,
  type EditSubmitRequest,
  retryFailure,
  shownFailure,
  useEditPreview,
  useEditSubmit,
} from "./use-edit";

export interface SectionEditInput {
  readonly ref: string;
  /** The section form's operations; empty while there is nothing to change. */
  readonly operations: readonly EditOperation[];
  readonly context: EditContext;
  /** The model of the ref's head, so summaries and findings name elements as they are named now. */
  readonly model: CompanyModel;
  /** The section is in edit mode (it previews only then). */
  readonly open: boolean;
  /** The footer's primary button (`EditSubmitModes.primary`). */
  readonly primary?: EditSubmitKind;
  /** The form among the page's open forms (`one-form.tsx`), while `open`. */
  readonly openForm?: SectionOpenForm | undefined;
  /**
   * A field changed since the form opened (`InputWatch`): input even while it plans nothing, for
   * a form whose fields can hold such input ("Wer nutzt was"). Without it the input is the
   * operations.
   */
  readonly changed?: boolean;
  /** The states the form compares (`useNewest`), for one that says what somebody else has changed. */
  readonly newest?: Newest;
  /**
   * What the person has typed and picked, as text. With `newest` the operations also change by themselves, when a list
   * is merged: that must not take a refusal away that nobody has read. Without it the operations stand for it.
   */
  readonly typed?: string;
}

/**
 * A section form among the page's open forms: its id, and its entry without `hasInput` (the
 * section knows it: it has operations or a changed field, and was not sent).
 */
export interface SectionOpenForm extends Omit<OpenFormEntry, "hasInput"> {
  readonly id: string;
}

/** The state of a section form: its preview in words, the refusal, the submit. */
export interface SectionEditState {
  readonly state: EditPreviewState;
  /** The ready preview in words (`editPreviewText`). */
  readonly text: EditPreviewText | undefined;
  /** The names of the ready preview, else none. */
  readonly names: PreviewNames;
  /** A refused submit, else a refused preview. */
  readonly problem: EditProblem | undefined;
  /**
   * The operations the problem is about. With `newest` the form can have made others since: then its field and index
   * say nothing about them.
   */
  readonly problemOf: readonly EditOperation[] | undefined;
  /** What the last submit wrote, until `reset`. */
  readonly submitted: EditSubmitted | undefined;
  /** The button of the running submit. */
  readonly submitting: EditSubmitKind | undefined;
  readonly options: EditTextOptions;
  readonly send: (kind: EditSubmitKind) => void;
  /** "Erneut versuchen": previews again, or repeats the last submit. */
  readonly retry: () => void;
  /** Forgets the submit (its refusal or its sent state). */
  readonly reset: () => void;
}

/**
 * The plumbing of a section form: previews `operations` while `open` and nothing was sent yet,
 * sends the previewed ones (a Key-User's proposal with the suggested title, or one more commit of
 * their own proposal; an Expert's commit or proposal), and clears a refused submit when the input changes.
 */
export function useSectionEdit(input: SectionEditInput): SectionEditState {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const { ref, operations, context, model, newest } = input;
  const submit = useEditSubmit({ ref, context, newest });
  const preview = useEditPreview({
    ref,
    operations,
    context,
    enabled: input.open && submit.submitted === undefined,
    newest,
  });
  const [sending, setSending] = useState<EditSubmitKind>(input.primary ?? "propose");
  const { openForm } = input;
  useOpenForm(
    openForm?.id,
    openForm === undefined || !input.open
      ? undefined
      : {
          label: openForm.label,
          hasInput:
            (operations.length > 0 || input.changed === true) && submit.submitted === undefined,
          busy: submit.submitting,
          close: openForm.close,
          ...(openForm.focus === undefined ? {} : { focus: openForm.focus }),
        },
  );
  const { state } = preview;
  const options = useMemo(
    (): EditTextOptions => ({ t, locale, audience, model }),
    [t, locale, audience, model],
  );
  const text = state.status === "ready" ? editPreviewText(state.preview, ref, options) : undefined;

  // What the person changes answers a refused submit: the note goes until the next one.
  const { reset, problem: submitProblem } = submit;
  const current = input.typed ?? JSON.stringify(operations);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new input clears the refusal
  useEffect(() => {
    if (submitProblem !== undefined) reset();
    newest?.typed();
  }, [current]);
  const failure = shownFailure(submitProblem, state);

  const send = useCallback(
    (kind: EditSubmitKind) => {
      if (state.status !== "ready") return;
      const request: EditSubmitRequest =
        kind === "commit" || kind === "append"
          ? { kind, operations: state.operations, preview: state.preview }
          : {
              kind,
              operations: state.operations,
              preview: state.preview,
              title: "",
              suggested: text?.title ?? "",
            };
      setSending(kind);
      submit.submit(request);
    },
    [state, text, submit],
  );
  return {
    state,
    text,
    names: state.status === "ready" ? state.preview : NO_NAMES,
    problem: failure.problem,
    problemOf: failure.isOfPreview ? operations : submit.sent,
    submitted: submit.submitted,
    submitting: submit.submitting ? sending : undefined,
    options,
    send,
    retry: () =>
      retryFailure({
        ...{ isOfPreview: failure.isOfPreview, retryPreview: preview.retry },
        ...{ submit, sending, send },
      }),
    reset,
  };
}

/** The form of a section: its fields as `EditFormProps`, and the operation fields it shows. */
export type SectionForm = Pick<EditFormDefinition, "Form" | "fields">;

export interface SectionEditProps {
  readonly model: CompanyModel;
  readonly department: OrgKey;
  readonly currentRef: string;
  /** The footer's buttons (`editPanelAccess`). */
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
  readonly form: SectionForm;
  /** A neutral note between the form and the footer. */
  readonly note?: ReactNode;
  /** "Abbrechen": the section shows the ref again. */
  readonly onCancel: () => void;
  /** After a proposal or a commit: the section shows the ref again, with the status line. */
  readonly onSubmitted: (submitted: EditSubmitted) => void;
  /** The form among the page's open forms (`one-form.tsx`). */
  readonly openForm?: SectionOpenForm;
}

/** A section form with `EditFormProps` fields: the form, its refusals and the footer. */
export function SectionEdit(props: SectionEditProps) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const { model, department, currentRef, modes, role, form, onSubmitted } = props;
  const [operations, setOperations] = useState<readonly EditOperation[]>([]);
  const context = useMemo(() => ({ role, department, technical }), [role, department, technical]);
  const edit = useSectionEdit({
    ref: currentRef,
    operations,
    context,
    model,
    open: true,
    primary: modes.primary,
    openForm: props.openForm,
  });
  const { state, text, names, options, problem, submitted } = edit;
  useEffect(() => {
    if (submitted !== undefined) onSubmitted(submitted);
  }, [submitted, onSubmitted]);

  const placement = place(state, problem, operations, form, options, names, t);
  return (
    <>
      <form.Form
        model={model}
        department={department}
        technical={technical}
        onOperations={setOperations}
        fieldError={(index, field) => placement.fields.get(fieldId(index, field))}
        disabled={edit.submitting !== undefined}
      />
      {props.note}
      {text !== undefined && text.introducedErrors > 0 && problem === undefined && (
        <ErrorNote
          text={t("edit.errors.compileErrors")}
          errors={sectionErrors(edit)}
          options={options}
          names={names}
        />
      )}
      {placement.note !== undefined &&
        (placement.note.key === "edit.errors.compileErrors" ? (
          <ErrorNote
            text={editProblemText(placement.note, options, names)}
            errors={placement.note.introduced ?? []}
            options={options}
            names={names}
          />
        ) : (
          <ProblemNote
            text={editProblemText(placement.note, options, names)}
            onRetry={placement.note.retry === true ? edit.retry : undefined}
          />
        ))}
      {placement.invalidNote === true && <ProblemNote text={t("edit.errors.badRequest")} />}
      <SectionEditFooter modes={modes} edit={edit} onCancel={props.onCancel} />
    </>
  );
}

/**
 * The gate's refusal over the footer for a form that names what would break (`error` colours,
 * role `alert`): "1 neuer Fehler verhindert das Senden." in bold, the new errors in the audience's
 * words (or as the form's `describe` says what would break) and the form's `hint`.
 */
export function SectionErrorNote(props: {
  readonly errors: readonly Diagnostic[];
  readonly options: EditTextOptions;
  readonly names: PreviewNames;
  readonly hint?: string | undefined;
  /** The form's sentence for an error it knows, else the diagnostic's message. */
  readonly describe?: (diagnostic: Diagnostic, labels: DiagnosticLabels) => string | undefined;
}) {
  const { t } = useTranslation();
  const labels = plannedLabels(props.options, props.names);
  const texts = [
    ...new Set(
      props.errors.map(
        (diagnostic) =>
          props.describe?.(diagnostic, labels) ??
          diagnosticMessage(props.options.locale, diagnostic, labels),
      ),
    ),
  ];
  return (
    <p
      role="alert"
      className="m-0 rounded-lg border border-error-line bg-error-bg px-3 py-2.5 text-[13px] text-error-text leading-[19px]"
    >
      <b>{t("edit.section.blocked", { count: props.errors.length })}</b>
      {texts.map((text) => (
        <span key={text}> {text}</span>
      ))}
      {props.hint !== undefined && ` ${props.hint}`}
    </p>
  );
}

/** The introduced errors of a ready preview, or of a 422 `compile_errors`. */
export function sectionErrors(
  edit: Pick<SectionEditState, "state" | "problem">,
): readonly Diagnostic[] {
  if (edit.problem?.key === "edit.errors.compileErrors") return edit.problem.introduced ?? [];
  if (edit.state.status !== "ready") return [];
  return edit.state.preview.introduced.filter((diagnostic) => diagnostic.severity === "error");
}

/**
 * The section form's footer: "Vorschau wird berechnet …" while the preview runs, else the change
 * line (`sectionChangeLine`: what the edit changes) above the delta chips and one line (the
 * form's `sentence`, e.g. "Rolle wird noch verwendet", else `sectionDeltaLine`); "Abbrechen" and
 * the submit buttons with the 12px reason of a disabled one ("Erst nach der Vorschau", "Erst den
 * Fehler beheben").
 */
export function SectionEditFooter(props: {
  readonly modes: EditSubmitModes;
  readonly edit: SectionEditState;
  /** The form's own line for the delta, instead of `sectionDeltaLine`. */
  readonly sentence?: string | undefined;
  /** What somebody else has changed was said a moment ago (`usePause`). */
  readonly isPaused?: boolean;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { modes, edit } = props;
  const { text } = edit;
  const reason = blocker(edit.state, edit.problem, false);
  const busy = edit.submitting !== undefined;
  const disabled =
    edit.state.status !== "ready" || reason !== undefined || busy || props.isPaused === true;
  const primary = SUBMIT_LABELS[modes.primary];
  const line =
    text === undefined ? undefined : (props.sentence ?? sectionDeltaLine(text, edit.options));
  const changes = text === undefined ? undefined : sectionChangeLine(text, edit.options);
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-border border-t pt-3"
      data-section-footer=""
      data-preview-state={edit.state.status}
    >
      <PreviewStatus
        state={busy || edit.submitted !== undefined ? "idle" : edit.state.status}
        text={text}
      />
      {edit.state.status === "pending" && (
        <span className="text-[13px] text-text-3 leading-[19px]">
          {t("edit.preview.calculating")}
        </span>
      )}
      {changes !== undefined && (
        <p
          className="m-0 min-w-0 basis-full text-[13px] text-text-2 leading-[19px]"
          data-changes-line=""
        >
          {changes}
        </p>
      )}
      {text?.chips.map((chip) => (
        <Chip key={chip.text} tone={chip.tone} className="whitespace-nowrap py-0.5">
          {chip.text}
        </Chip>
      ))}
      {line !== undefined && (
        <span className="min-w-0 text-[13px] text-text-3 leading-[19px]">{line}</span>
      )}
      <span className="flex-1" />
      <Button onClick={props.onCancel} disabled={busy}>
        {t("edit.panel.cancel")}
      </Button>
      {modes.alternative === "propose" && (
        <Button disabled={disabled} onClick={() => edit.send("propose")}>
          {t(
            edit.submitting === "propose"
              ? SUBMIT_LABELS.proposeAsExpert.running
              : SUBMIT_LABELS.proposeAsExpert.idle,
          )}
        </Button>
      )}
      <Button variant="primary" disabled={disabled} onClick={() => edit.send(modes.primary)}>
        {t(edit.submitting === modes.primary ? primary.running : primary.idle)}
      </Button>
      {reason !== undefined && (
        <span className="basis-full text-right text-text-muted text-xs leading-[18px]">
          {t(reason)}
        </span>
      )}
    </div>
  );
}

/**
 * The bordered status line above a section after a submit: "Vorschlag gesendet", "#n „…“ ·
 * Vorschlag öffnen" and "Bis zur Übernahme zeigt Mein Bereich den Stand von main."; after one
 * more commit of the proposal "Zum Vorschlag hinzugefügt", "Die Änderung ist jetzt ein weiterer
 * Stand von #n …" and "Vorschlag öffnen"; after an Expert's commit "Gespeichert" and "main steht
 * jetzt auf e4f5a6b.". The journey's step-link form passes its own `note`.
 */
export function SectionSentLine(props: {
  readonly submitted: EditSubmitted;
  readonly currentRef: string;
  /** The proposal's note instead of "Bis zur Übernahme zeigt Mein Bereich …" (the journey's). */
  readonly note?: string | undefined;
}) {
  const { t } = useTranslation();
  const { submitted } = props;
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The submitted form disappeared. Respect a newer explicit focus choice while it was saving
    // or when a retained note mounts again after selecting another process step.
    if (document.activeElement === document.body) status.current?.focus();
  }, []);
  const shown = submittedText(submitted, t);
  return (
    <div
      ref={status}
      tabIndex={-1}
      role="status"
      aria-atomic="true"
      className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-lg border border-border px-3 py-2.5"
    >
      <Chip tone="ok" className="whitespace-nowrap py-0.5">
        {shown.chip}
      </Chip>
      {submitted.kind === "proposal" ? (
        <>
          <span className="min-w-0 flex-[1_1_180px] text-[13px] text-text-2 leading-[19px]">
            {t("edit.section.sent", {
              number: submitted.proposal.number,
              title: submitted.proposal.title,
            })}{" "}
            <Link
              to="/r/$ref/review/proposals/$number"
              params={{ ref: props.currentRef, number: String(submitted.proposal.number) }}
              className="font-semibold"
            >
              {t("edit.panel.openProposal")}
            </Link>
          </span>
          <span className="basis-full text-text-muted text-xs leading-[18px]">
            {props.note ?? t("edit.section.sentNote", { ref: props.currentRef })}
          </span>
        </>
      ) : (
        <span className="min-w-0 flex-[1_1_180px] text-[13px] text-text-2 leading-[19px]">
          {shown.description}
          {submitted.kind === "appended" && (
            <>
              {" "}
              <Link
                to="/r/$ref/review/proposals/$number"
                params={{ ref: props.currentRef, number: String(submitted.proposal.number) }}
                className="font-semibold"
              >
                {t("edit.panel.openProposal")}
              </Link>
            </>
          )}
        </span>
      )}
    </div>
  );
}
