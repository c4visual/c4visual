/**
 * "Änderung vorschlagen" on Mein Bereich (docs/design/README.md "Editing in Mein Bereich"; the
 * `KeyUser`, `EditPanel` and `EditPanelStates` designs): the segmented guided forms (`EDIT_FORMS`),
 * the live preview block (VORSCHAU, ÄNDERUNGEN, DATEIEN in Expert mode, BEFUNDE, VORSCHLAG), the
 * error notes, the footer ("Abbrechen", "Vorschlag senden"; Experts and admins "Als Vorschlag
 * speichern" and "Speichern"; on the author's own proposal ref "Zum Vorschlag hinzufügen") and
 * the sent state. Everything goes through the plumbing of `use-edit.ts`; the panel stays open on
 * every refusal. A page opens a form with a finding (`EditPanelOpen`: "Datenfluss erfassen" on a
 * Medienbruch card), which the form starts from. On Mein Bereich the panel is the form at the top
 * of the rail: its "Abbrechen" closes it there (`onCancel`).
 */

import type { UserRole } from "@c4visual/api-contract";
import type { CompanyModel, Diagnostic, EditOperation, OrgKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import {
  Fragment,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { DialogDescription } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useAreasOnArrival } from "../../lib/areas-on-arrival";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { useExplanations } from "../diagnostics/diagnostic-explanation";
import { diagnosticMessage, type PreviewNames } from "../diagnostics/render";
import { useApprovingDepartment } from "../proposals/approving-department";
import { changeKeys, ElementChangeList } from "../proposals/element-changes";
import { usePlainT } from "../views/text";
import { Chip, FINDING_CARD, SEVERITY_TEXT } from "../views/ui/panel";
import type { DataFieldStart, EditFormDefinition } from "./edit-form";
import { EDIT_FORMS } from "./edit-forms";
import { type EditProblem, editProblemText, replansPreview, tooManyProblem } from "./errors";
import { choiceClass, fieldClass, LABEL } from "./fields";
import { type EditTextOptions, NO_NAMES, plannedLabels } from "./labels";
import { DiscardDialog, InputWatch, useOneForm, useOpenForm } from "./one-form";
import type { EditFieldIssue } from "./operations";
import { PreviewStatus } from "./preview-status";
import {
  type EditPreviewText,
  editPreviewText,
  FINDING_CHIPS,
  MAX_PANEL_SUMMARIES,
  shownSummaries,
} from "./preview-text";
import {
  type EditSubmitKind,
  type EditSubmitModes,
  type EditSubmitted,
  SUBMIT_LABELS,
  submitBlocker,
  submittedText,
} from "./submit";
import {
  type EditPreviewState,
  type EditSubmitRequest,
  shownFailure,
  useEditPreview,
  useEditSubmit,
} from "./use-edit";

/** The panel's id among the page's open forms (`one-form.tsx`). */
export const PANEL_FORM = "panel";

/** Longest proposal title (`ProposalTitle`). */
const TITLE_MAX = 120;

/** The 12px uppercase label of the preview block and its parts. */
const BLOCK_LABEL = "m-0 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";

export interface EditPanelProps {
  readonly model: CompanyModel;
  readonly department: OrgKey;
  readonly currentRef: string;
  /** The footer's buttons (`editPanelAccess`). */
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
  /** The section, for the page header's "Änderung vorschlagen". */
  readonly panelRef?: Ref<HTMLElement>;
  /** The findings of the ref's head, for the forms (`EditFormProps.diagnostics`). */
  readonly diagnostics?: readonly Diagnostic[];
  /**
   * A request to open a form, a new object per request: the panel switches to `form` and starts
   * it afresh from `finding` (`EditFormProps.finding`).
   */
  readonly open?: EditPanelOpen;
  /** "Abbrechen" also closes the panel (Mein Bereich's rail); without it the form starts afresh. */
  readonly onCancel?: () => void;
}

/**
 * "Open this form from that finding" (a finding card's "Datenfluss erfassen"), or with that data
 * („Feld vorschlagen“, „Feld beschreiben“: `EditFormProps.dataField`).
 */
export interface EditPanelOpen {
  /** `EditFormDefinition.id`. */
  readonly form: string;
  readonly finding?: Diagnostic;
  readonly dataField?: DataFieldStart;
}

const NO_DIAGNOSTICS: readonly Diagnostic[] = [];

/** Where the refusal of a preview or submit shows: under fields, or as a note. */
export interface Placement {
  /** Error text by `"<index> <field>"`. */
  readonly fields: ReadonlyMap<string, string>;
  readonly note?: EditProblem;
  /** The schema refuses a field the form does not show. */
  readonly invalidNote?: boolean;
}

export function fieldId(index: number, field: string): string {
  return `${index} ${field}`;
}

/** The issues the form shows under a field; the rest become a note. */
function shownIssues(
  issues: readonly EditFieldIssue[],
  operations: readonly EditOperation[],
  form: Pick<EditFormDefinition, "fields">,
): { readonly shown: EditFieldIssue[]; readonly hidden: boolean } {
  const shown: EditFieldIssue[] = [];
  let hidden = false;
  for (const issue of issues) {
    const operation = operations[issue.index];
    if (
      issue.field !== undefined &&
      operation !== undefined &&
      form.fields(operation).includes(issue.field)
    ) {
      shown.push(issue);
    } else hidden = true;
  }
  return { shown, hidden: hidden || issues.length === 0 };
}

export function EditPanel(props: EditPanelProps) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const id = useId();
  const technical = audience === "expert";
  const { model, department, currentRef, modes, role } = props;
  const diagnostics = props.diagnostics ?? NO_DIAGNOSTICS;
  // A page that opens the panel on a form shows that one from the start.
  const areas = useAreasOnArrival(currentRef);
  const forms = EDIT_FORMS.filter(({ area }) => areas.isOn(area));
  const [formId, setFormId] = useState(
    forms.find((entry) => entry.id === props.open?.form)?.id ?? forms[0]?.id,
  );
  // The finding the open form started from; a new segment, "Abbrechen" or "Weitere Änderung" drop it.
  const [finding, setFinding] = useState<Diagnostic | undefined>(undefined);
  // Where the field form starts when a page opened it; dropped as the finding is.
  const [dataField, setDataField] = useState<DataFieldStart | undefined>(undefined);
  const form = forms.find((entry) => entry.id === formId) ?? forms[0];
  // A new key mounts the form afresh: "Abbrechen", "Weitere Änderung".
  const [formKey, setFormKey] = useState(0);
  const [operations, setOperations] = useState<readonly EditOperation[]>([]);
  const [title, setTitle] = useState<string | undefined>(undefined);
  const [note, setNote] = useState("");
  // The button of the last submit: its "Wird gesendet …", and what "Erneut versuchen" repeats.
  const [sending, setSending] = useState<EditSubmitKind>(modes.primary);
  // The form (and finding) another choice would open, while "Änderungen verwerfen?" asks.
  const [switchTo, setSwitchTo] = useState<EditPanelOpen | undefined>(undefined);
  // A field of the open form changed since it opened: input that is no operation yet, such as
  // "Daten fließen anders" before every required field is chosen, is input all the same.
  const [changed, setChanged] = useState(false);

  const context = useMemo(() => ({ role, department, technical }), [role, department, technical]);
  const submit = useEditSubmit({ ref: currentRef, context });
  // Once sent, nothing is left to lose: the sent state shows no form, so another one
  // opens without "Änderungen verwerfen?".
  const hasInput = (operations.length > 0 || changed) && submit.submitted === undefined;
  const preview = useEditPreview({
    ref: currentRef,
    operations,
    context,
    enabled: submit.submitted === undefined,
  });
  const options: EditTextOptions = { t, locale, audience, model };
  const state = preview.state;
  const remains =
    state.status === "ready" && form?.remains !== undefined
      ? form.remains({ model, diagnostics, operations: state.operations, preview: state.preview })
      : NO_DIAGNOSTICS;
  const text =
    state.status === "ready"
      ? editPreviewText(state.preview, currentRef, options, remains)
      : undefined;
  const names: PreviewNames = state.status === "ready" ? state.preview : NO_NAMES;

  // A changed input answers a refused submit: the note goes until the next one.
  const input = JSON.stringify(operations);
  const { reset: resetSubmit, problem: submitProblem } = submit;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new input clears the refusal
  useEffect(() => {
    if (submitProblem !== undefined) resetSubmit();
  }, [input]);

  const start = useCallback(() => {
    resetSubmit();
    setOperations([]);
    setTitle(undefined);
    setNote("");
    setFinding(undefined);
    setDataField(undefined);
    setChanged(false);
    setFormKey((key) => key + 1);
  }, [resetSubmit]);

  // Opens a form afresh, from a finding when a page asked with one.
  const openForm = (next: EditPanelOpen) => {
    start();
    setFormId(next.form);
    setFinding(next.finding);
    setDataField(next.dataField);
  };
  // Every way to open another form comes here (the segments, a page's request): only one form is
  // open, one with input asks first; a section edit mode of the page with input too (`one-form`).
  const oneForm = useOneForm();
  // The panel asks first for its own input, and only then claims the page: "Weiter bearbeiten"
  // keeps every form as it was.
  const chooseForm = (next: EditPanelOpen) => {
    // A running submit writes either way: its answer shows before another form opens.
    if (submit.submitting) return;
    if (hasInput) setSwitchTo(next);
    else oneForm.claim(PANEL_FORM, () => openForm(next));
  };
  // The panel always shows a form: it takes part in the page's "one open form" once it has input.
  const section = useRef<HTMLElement | null>(null);
  const { panelRef } = props;
  const setSection = useCallback(
    (element: HTMLElement | null) => {
      section.current = element;
      if (typeof panelRef === "function") panelRef(element);
      else if (panelRef !== undefined && panelRef !== null) panelRef.current = element;
    },
    [panelRef],
  );
  useOpenForm(
    PANEL_FORM,
    hasInput && form !== undefined
      ? {
          label: t(form.label),
          hasInput: true,
          busy: submit.submitting,
          close: start,
          focus: () =>
            section.current?.querySelector<HTMLElement>("input[type='radio']:checked")?.focus(),
        }
      : undefined,
  );

  // A page's request opens its form, from its finding.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new request opens a form
  useEffect(() => {
    const request = props.open;
    if (request === undefined || !forms.some((entry) => entry.id === request.form)) return;
    chooseForm(request);
  }, [props.open]);

  if (form === undefined) return null;
  const { problem, isOfPreview } = shownFailure(submitProblem, state);
  const placement = place(state, problem, operations, form, options, names, t);
  const proposes = modes.primary === "propose";
  const suggested = text?.title ?? "";
  const shownTitle = title ?? suggested;

  const send = (kind: EditSubmitKind) => {
    if (state.status !== "ready") return;
    const request: EditSubmitRequest =
      kind === "commit" || kind === "append"
        ? { kind, operations: state.operations, preview: state.preview }
        : {
            kind,
            operations: state.operations,
            preview: state.preview,
            title: proposes ? shownTitle : "",
            suggested,
            ...(proposes && note.trim() !== "" ? { note } : {}),
          };
    setSending(kind);
    submit.submit(request);
  };
  /** Another title or note is another proposal: „Erneut versuchen“ would send the one before. */
  const edited = (change: () => void) => {
    submit.reset();
    change();
  };
  const retry = () => {
    if (isOfPreview || submitProblem === undefined) preview.retry();
    else if (sending === "propose") submit.retryProposal();
    else send(sending);
  };

  return (
    <section
      ref={setSection}
      aria-label={t("edit.panel.title")}
      data-preview-state={state.status}
      className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <div>
        <h2 className="m-0 font-semibold text-base">{t("edit.panel.title")}</h2>
        <p className="mt-1 text-[13px] text-text-3">{t("edit.panel.hint")}</p>
      </div>
      {submit.submitted === undefined ? (
        <>
          <div
            role="radiogroup"
            aria-label={t("edit.panel.forms")}
            className="flex flex-wrap gap-2"
          >
            {forms.map((entry) => {
              const checked = entry.id === form.id;
              // A native radio (arrow keys move between the forms) drawn as the design's button.
              return (
                <label key={entry.id} className={choiceClass(checked)}>
                  <input
                    type="radio"
                    name={`${id}-form`}
                    value={entry.id}
                    checked={checked}
                    disabled={submit.submitting}
                    onChange={() => chooseForm({ form: entry.id })}
                    className="sr-only"
                  />
                  {t(entry.label)}
                </label>
              );
            })}
          </div>
          {/* Values a finding fills fire no change event: they are no input until the user changes a field. */}
          <InputWatch onChanged={() => setChanged(true)}>
            <form.Form
              key={`${form.id} ${formKey}`}
              model={model}
              department={department}
              areas={areas}
              technical={technical}
              onOperations={setOperations}
              fieldError={(index, field) => placement.fields.get(fieldId(index, field))}
              disabled={submit.submitting}
              diagnostics={diagnostics}
              preview={state.status === "ready" ? state.preview : undefined}
              {...(finding === undefined ? {} : { finding })}
              {...(dataField === undefined ? {} : { dataField })}
            />
          </InputWatch>
          {text !== undefined && text.introducedErrors > 0 && problem === undefined && (
            <ErrorNote
              text={t("edit.errors.compileErrors")}
              errors={(state.status === "ready" ? state.preview.introduced : []).filter(
                (diagnostic) => diagnostic.severity === "error",
              )}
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
                onRetry={placement.note.retry === true ? retry : undefined}
              />
            ))}
          {placement.invalidNote === true && <ProblemNote text={t("edit.errors.badRequest")} />}
          <PreviewStatus state={submit.submitting ? "idle" : state.status} text={text} />
          {state.status === "pending" && (
            <div className="flex flex-col gap-3.5 border-border border-t pt-3.5">
              <h3 className={BLOCK_LABEL}>{t("edit.preview.label")}</h3>
              <p className="m-0 text-[13px] text-text-muted">{t("edit.preview.calculating")}</p>
            </div>
          )}
          {text !== undefined && state.status === "ready" && (
            <PreviewBlock
              text={text}
              state={state}
              technical={technical}
              options={options}
              plain={plain}
              proposal={
                proposes ? (
                  <ProposalFields
                    id={id}
                    title={shownTitle}
                    onTitle={(next) => edited(() => setTitle(next))}
                    note={note}
                    onNote={(next) => edited(() => setNote(next))}
                    disabled={submit.submitting}
                  />
                ) : undefined
              }
            />
          )}
          <Footer
            modes={modes}
            state={state}
            problem={problem}
            titleMissing={proposes && state.status === "ready" && shownTitle.trim() === ""}
            submitting={submit.submitting ? sending : undefined}
            onCancel={() => {
              start();
              props.onCancel?.();
            }}
            onSend={send}
          />
        </>
      ) : (
        <SentOutcome
          submitted={submit.submitted}
          currentRef={currentRef}
          action={{ label: t("edit.panel.another"), onClick: start }}
        />
      )}
      <DiscardDialog
        open={switchTo !== undefined}
        form={t(form.label)}
        onDiscard={() => {
          const next = switchTo;
          if (next !== undefined) oneForm.claim(PANEL_FORM, () => openForm(next));
          setSwitchTo(undefined);
        }}
        onKeep={() => setSwitchTo(undefined)}
      />
    </section>
  );
}

/**
 * Where a refusal shows (also for the section edit modes, `section-edit.tsx`): under the fields
 * `form` shows, the rest as a note.
 */
export function place(
  state: EditPreviewState,
  problem: EditProblem | undefined,
  operations: readonly EditOperation[],
  form: Pick<EditFormDefinition, "fields">,
  options: EditTextOptions,
  names: PreviewNames,
  t: EditTextOptions["t"],
): Placement {
  if (problem !== undefined) {
    const { shown, hidden } = shownIssues(problem.fields, operations, form);
    const text = editProblemText(problem, options, names);
    const fields = new Map(
      shown.map((issue) => [fieldId(issue.index, issue.field ?? ""), text] as const),
    );
    return hidden || shown.length === 0 ? { fields, note: problem } : { fields };
  }
  if (state.status === "invalid") {
    const { shown, hidden } = shownIssues(state.fields, operations, form);
    const text = t("edit.errors.badRequest");
    const fields = new Map(
      shown.map((issue) => [fieldId(issue.index, issue.field ?? ""), text] as const),
    );
    // Too many operations for one request: no field is wrong, the note says what to do.
    if (state.tooMany !== undefined) return { fields, note: tooManyProblem(state.tooMany) };
    return { fields, invalidNote: hidden && shown.length === 0 };
  }
  return { fields: new Map() };
}

/** The bold first sentence of a note, then the rest. */
function leadSentence(text: string): readonly [string, string] {
  const match = /^(.+?[.!?])(\s.*)?$/su.exec(text);
  if (match === null) return [text, ""];
  return [match[1] ?? text, match[2] ?? ""];
}

/** A bordered neutral note (`surface-subtle`, role `alert`) with an optional "Erneut versuchen". */
export function ProblemNote(props: {
  readonly text: string;
  readonly onRetry?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [lead, rest] = leadSentence(props.text);
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5"
    >
      <p className="m-0 min-w-0 flex-[1_1_200px] text-[13px] text-text-2 leading-[19px]">
        <b>{lead}</b>
        {rest}
      </p>
      {props.onRetry !== undefined && (
        <Button onClick={props.onRetry}>{t("edit.panel.retry")}</Button>
      )}
    </div>
  );
}

/** The gate's refusal (the upload dialog's error note): the text and the errors it names. */
export function ErrorNote(props: {
  readonly text: string;
  readonly errors: readonly Diagnostic[];
  readonly options: EditTextOptions;
  readonly names: PreviewNames;
}) {
  const labels = plannedLabels(props.options, props.names);
  return (
    <div
      role="alert"
      className="flex flex-col gap-1 rounded-lg border border-error-line bg-error-bg px-3 py-2.5 text-[13px] text-error-text leading-[19px]"
    >
      <p className="m-0 font-semibold">{props.text}</p>
      {props.errors.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {props.errors.map((diagnostic, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; the order is stable
            <li key={index}>{diagnosticMessage(props.options.locale, diagnostic, labels)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PreviewBlock(props: {
  readonly text: EditPreviewText;
  readonly state: Extract<EditPreviewState, { status: "ready" }>;
  readonly technical: boolean;
  readonly options: EditTextOptions;
  readonly plain: ReturnType<typeof usePlainT>;
  readonly proposal: ReactNode;
}) {
  const { t } = useTranslation();
  const { text, state } = props;
  const { preview } = state;
  const labels = plannedLabels(props.options, preview);
  const explanations = useExplanations<HTMLDivElement>(
    text.findings.map(({ diagnostic }) => diagnostic),
    { level: 4 },
  );
  return (
    <div
      ref={explanations.region}
      className="flex flex-col gap-3.5 border-border border-t pt-3.5"
      data-preview=""
    >
      <h3 className={BLOCK_LABEL}>{t("edit.preview.label")}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 flex-[1_1_100%] text-[13px] text-text-3">{text.base}</p>
        {text.chips.map((chip) => (
          <Chip key={chip.text} tone={chip.tone} className="whitespace-nowrap py-0.5">
            {chip.text}
          </Chip>
        ))}
      </div>
      {text.nothing !== undefined && <p className="m-0 text-[13px] text-text-3">{text.nothing}</p>}
      <PreviewPart label={t("edit.preview.changes")}>
        <SummaryList text={text} options={props.options} />
        <ElementChangeList
          changes={changeKeys(preview.changes)}
          diff={preview.changes}
          steps={preview.steps}
          labels={labels}
          narrow
        />
      </PreviewPart>
      {props.technical && preview.files.length > 0 && (
        <PreviewPart label={t("edit.preview.files")}>
          {preview.files.map((file) => (
            <div key={file.path} className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs">{file.path}</span>
              <Chip className="whitespace-nowrap">
                {t(`edit.preview.fileChange.${file.change}`)}
              </Chip>
            </div>
          ))}
        </PreviewPart>
      )}
      {text.findings.length > 0 && (
        <PreviewPart label={t("edit.preview.findings")}>
          {text.findings.map((finding, index) => {
            const { name, explanation } = explanations.of(index, finding.diagnostic);
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; the order is stable
              <Fragment key={index}>
                <div
                  data-code={finding.diagnostic.code}
                  data-state={finding.state}
                  className={cn(
                    "flex gap-2.5 rounded-lg border p-3",
                    FINDING_CARD[finding.diagnostic.severity],
                  )}
                >
                  <span className="flex min-w-[72px] flex-col items-start gap-1.5">
                    <span
                      className={cn(
                        "font-semibold text-xs",
                        SEVERITY_TEXT[finding.diagnostic.severity],
                      )}
                    >
                      {props.plain(`diagnostics.severity.${finding.diagnostic.severity}`)}
                    </span>
                    <Chip
                      tone={finding.state === "resolved" ? "ok" : "neutral"}
                      className="whitespace-nowrap py-0.5"
                    >
                      {t(FINDING_CHIPS[finding.state])}
                    </Chip>
                  </span>
                  <span
                    className={cn(
                      "min-w-0 text-[13px]",
                      finding.state === "resolved" && "text-text-3",
                    )}
                  >
                    {name}
                    <span className="block">
                      {finding.message}
                      {props.technical && (
                        <span className="ml-2 font-mono text-text-muted text-xs">
                          {finding.diagnostic.code}
                        </span>
                      )}
                    </span>
                    {finding.hint !== undefined && (
                      <span className="mt-1 block text-text-3 text-xs leading-[18px]">
                        {finding.hint}
                      </span>
                    )}
                  </span>
                </div>
                {explanation}
              </Fragment>
            );
          })}
        </PreviewPart>
      )}
      {props.proposal !== undefined && (
        <PreviewPart label={t("edit.preview.proposal")}>{props.proposal}</PreviewPart>
      )}
    </div>
  );
}

/**
 * The first lines of ÄNDERUNGEN: what the edit changes, one operation summary per line
 * ("Eigenes Werkzeug „Messeleads.xlsx“ für Vertrieb erfassen, genutzt von Außendienst"), at most
 * `MAX_PANEL_SUMMARIES`, then "und 2 weitere Änderungen"; the chips and field lines follow.
 */
function SummaryList(props: { readonly text: EditPreviewText; readonly options: EditTextOptions }) {
  const { shown, more } = shownSummaries(props.text, MAX_PANEL_SUMMARIES, props.options);
  if (shown.length === 0) return null;
  return (
    <ul
      className="m-0 flex list-none flex-col gap-1 p-0 text-[13px] leading-[19px]"
      data-summaries=""
    >
      {shown.map((summary, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: summaries follow the operations' order
        <li key={index}>{summary}</li>
      ))}
      {more !== undefined && <li className="text-text-3">{more}</li>}
    </ul>
  );
}

function PreviewPart(props: { readonly label: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h4 id={id} className={BLOCK_LABEL}>
        {props.label}
      </h4>
      {props.children}
    </section>
  );
}

/** VORSCHLAG: the title (suggested, editable, required, 120 characters) and the message to IT. */
function ProposalFields(props: {
  readonly id: string;
  readonly title: string;
  readonly onTitle: (title: string) => void;
  readonly note: string;
  readonly onNote: (note: string) => void;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation();
  const { id } = props;
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className={LABEL}>
          {t("edit.proposal.title")}
        </label>
        <input
          id={`${id}-title`}
          type="text"
          value={props.title}
          maxLength={TITLE_MAX}
          required
          aria-required="true"
          aria-describedby={`${id}-title-hint`}
          disabled={props.disabled}
          onChange={(event) => props.onTitle(event.currentTarget.value)}
          className={fieldClass(undefined, "min-h-10 px-2.5")}
        />
        <span id={`${id}-title-hint`} className="text-text-muted text-xs leading-[18px]">
          {t("edit.proposal.titleHint", { max: TITLE_MAX })}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className={LABEL}>
          {t("edit.proposal.note")}
        </label>
        <textarea
          id={`${id}-note`}
          rows={2}
          maxLength={4000}
          value={props.note}
          disabled={props.disabled}
          onChange={(event) => props.onNote(event.currentTarget.value)}
          className={fieldClass(undefined, "resize-y px-2.5 py-2 leading-5")}
        />
      </div>
    </>
  );
}

/**
 * "Abbrechen" and the submit buttons with the 12px reason of a disabled one: "Erst nach der
 * Vorschau" while the preview is computed, "Erst den Fehler beheben" while it is refused or
 * introduces an error, "Erst einen Titel eingeben" without a title.
 */
function Footer(props: {
  readonly modes: EditSubmitModes;
  readonly state: EditPreviewState;
  readonly problem: EditProblem | undefined;
  readonly titleMissing: boolean;
  readonly submitting: EditSubmitKind | undefined;
  readonly onCancel: () => void;
  readonly onSend: (kind: EditSubmitKind) => void;
}) {
  const { t } = useTranslation();
  const { modes, state } = props;
  const reason = blocker(state, props.problem, props.titleMissing);
  const busy = props.submitting !== undefined;
  const disabled = state.status !== "ready" || reason !== undefined || busy;
  const primary = SUBMIT_LABELS[modes.primary];
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button onClick={props.onCancel} disabled={busy}>
        {t("edit.panel.cancel")}
      </Button>
      {modes.alternative === "propose" && (
        <Button disabled={disabled} onClick={() => props.onSend("propose")}>
          {t(
            props.submitting === "propose"
              ? SUBMIT_LABELS.proposeAsExpert.running
              : SUBMIT_LABELS.proposeAsExpert.idle,
          )}
        </Button>
      )}
      <Button variant="primary" disabled={disabled} onClick={() => props.onSend(modes.primary)}>
        {t(props.submitting === modes.primary ? primary.running : primary.idle)}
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
 * The 12px reason of a disabled submit button, if any: the panel's footer and the section footers
 * (`section-edit.tsx`, which have no title: `titleMissing` false).
 */
export function blocker(
  state: EditPreviewState,
  problem: EditProblem | undefined,
  titleMissing: boolean,
) {
  switch (state.status) {
    case "idle":
      return undefined;
    case "pending":
      return "edit.submit.waitForPreview" as const;
    case "invalid":
    case "failed":
      return "edit.submit.fixError" as const;
    case "ready": {
      const found = submitBlocker(state.preview);
      if (found !== undefined) return found;
      // A refusal the preview was planned again for is the plan's to show (`replansPreview`).
      if (
        problem !== undefined &&
        problem.stale !== true &&
        problem.retry !== true &&
        !replansPreview(problem)
      ) {
        return "edit.submit.fixError" as const;
      }
      return titleMissing ? ("edit.submit.titleMissing" as const) : undefined;
    }
  }
}

/**
 * The sent state of the panel and of "Neuer Prozess" (`dialog`): "Vorschlag gesendet" (or
 * "Gespeichert", "Zum Vorschlag hinzugefügt"), the line, the form's `action` ("Weitere Änderung",
 * the dialog's "Schließen") and, for every outcome but a commit, "Vorschlag öffnen". The status
 * takes the focus once the form that was sent is gone (in the panel only when nothing else has it).
 */
export function SentOutcome(props: {
  readonly submitted: EditSubmitted;
  readonly currentRef: string;
  /** The button before "Vorschlag öffnen". */
  readonly action: { readonly label: string; readonly onClick: () => void };
  /** Inside the dialog: its padding, and the line as the dialog's description. */
  readonly dialog?: boolean;
}) {
  const { t } = useTranslation();
  const { submitted } = props;
  const dialog = props.dialog === true;
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The submitted form disappeared. Respect a newer explicit focus choice while it was saving
    // or when a retained note mounts again after selecting another process step; in the dialog
    // the whole body changed, so the focus goes to the outcome.
    if (dialog || document.activeElement === document.body) status.current?.focus();
  }, [dialog]);
  const shown = submittedText(submitted, t);
  const proposal = submitted.kind === "proposal" ? submitted.proposal : undefined;
  const department = useApprovingDepartment(proposal, props.currentRef);
  const values = { number: proposal?.number, title: proposal?.title, ref: props.currentRef };
  const description =
    proposal === undefined
      ? shown.description
      : department === undefined
        ? t("edit.sent.proposalDescription", values)
        : t("proposals.documents.sent", { ...values, department });
  return (
    <>
      <div
        ref={status}
        tabIndex={-1}
        role="status"
        aria-atomic="true"
        className={cn("flex flex-col items-start gap-2", dialog && "px-[18px] py-4")}
      >
        <Chip tone="ok" className="whitespace-nowrap py-0.5">
          {shown.chip}
        </Chip>
        {dialog ? (
          <DialogDescription className="m-0 text-text-2 leading-5">{description}</DialogDescription>
        ) : (
          <p className="m-0 text-sm text-text-2 leading-5">{description}</p>
        )}
      </div>
      <div
        className={cn(
          "flex flex-wrap justify-end gap-2",
          dialog && "border-border border-t px-[18px] py-3",
        )}
      >
        <Button onClick={props.action.onClick}>{props.action.label}</Button>
        {submitted.kind !== "commit" && (
          <Button variant="primary" asChild>
            <Link
              to="/r/$ref/review/proposals/$number"
              params={{ ref: props.currentRef, number: String(submitted.proposal.number) }}
              className="no-underline hover:text-on-accent"
            >
              {t("edit.panel.openProposal")}
            </Link>
          </Button>
        )}
      </div>
    </>
  );
}
