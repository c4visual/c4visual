/**
 * "Neuer Prozess" (web-process-new; docs/design/README.md "Process editor", the `ProcessEntry`
 * design's 640px dialog): Name, Kurzbeschreibung and "Wie beschreiben Sie den Ablauf?" with
 * "Diagramm zeichnen" or "Schritte auflisten"; Expert mode adds the ID and the target files.
 *
 * - **Schritte auflisten:** the named steps; "Vorschlag senden" (Experts: "Als Vorschlag
 *   speichern", "Speichern"; the author Key-User on their proposal's ref: "Zum Vorschlag
 *   hinzufügen") sends `addProcess` with them as an operation proposal (or commits it, or adds it
 *   to the proposal), then the dialog shows the panel's sent state.
 * - **Diagramm zeichnen:** "Weiter zum Diagramm" sends `addProcess` (with `bpmn`) and the template
 *   `.bpmn` as `extraChanges` (`newProcessProposal`) the way the footer's modes say:
 *   a Key-User's proposal, an Expert's commit onto `main` or a scenario ("Als Vorschlag speichern"
 *   beside it proposes instead), or one more commit of the proposal on a proposal ref (the author
 *   Key-User's `commitToProposal`, an Expert's `commitEdits`). Then the process editor opens on
 *   the ref that has the process, where it is drawn right away. The template's path skips every
 *   file of the preview's `baseCommit` (`commitFilesQuery`), also a `.bpmn` that no process names:
 *   once those files are there the batch is previewed with `bpmn` and the template,
 *   so the `planHash` a commit sends covers them, and the button waits for that preview.
 *
 * The batch is previewed as the panel's forms are (`useEditPreview`, no preview block on the
 * design): its notes and the 12px reason of a disabled button show here; the proposal's title is
 * the suggested one (no title field). Everything goes through `use-edit.ts`; the server decides.
 */
import type { UserRole } from "@c4visual/api-contract";
import { EDIT_LIMITS } from "@c4visual/api-contract";
import type { CompanyModel, EditOperation, OrgKey } from "@c4visual/model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { APP_VERSION } from "../../lib/version";
import { useAudience } from "../../preferences/audience-provider";
import { otherRefSearch } from "../scenarios/ref-search";
import { commitFilesQuery, compiledQuery } from "../views/compiled";
import { Chip } from "../views/ui/panel";
import { ErrorNote, ProblemNote } from "./edit-panel";
import { type EditProblem, editProblem, editProblemText } from "./errors";
import { FieldError, fieldClass, LABEL } from "./fields";
import { type EditTextOptions, NO_NAMES } from "./labels";
import {
  type NewProcessMode,
  newProcessDiagram,
  newProcessId,
  newProcessOperations,
  newProcessProposal,
  suggestedProcessId,
} from "./new-process";
import type { EditFieldIssue } from "./operations";
import { editPreviewText } from "./preview-text";
import {
  type EditSubmitKind,
  type EditSubmitModes,
  SUBMIT_LABELS,
  submitBlocker,
  submittedText,
} from "./submit";
import {
  type EditPreviewState,
  type EditSubmitRequest,
  useEditPreview,
  useEditSubmit,
} from "./use-edit";

export interface NewProcessDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly model: CompanyModel;
  readonly department: OrgKey;
  readonly currentRef: string;
  /** The footer's buttons (`editPanelAccess`). */
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
}

export function NewProcessDialog(props: NewProcessDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-108px)] flex-col">
        {/* A new body per opening, so the fields start empty each time. */}
        {props.open && <NewProcessBody {...props} />}
      </DialogContent>
    </Dialog>
  );
}

/** The fields an operation's refusal can mark, by operation (`addProcess`, `setDescription`). */
type MarkedField = "name" | "id" | "description" | "steps";

function markedField(
  issue: EditFieldIssue,
  operations: readonly EditOperation[],
  technical: boolean,
): MarkedField | undefined {
  const operation = operations[issue.index];
  if (operation?.op === "addProcess") {
    if (issue.field === "name" || issue.field === "steps") return issue.field;
    if (issue.field === "id" && technical) return "id";
  }
  if (operation?.op === "setDescription" && issue.field === "description") return "description";
  return undefined;
}

/** Where a refusal shows: under its fields, or as a note. */
interface Placement {
  readonly fields: Partial<Record<MarkedField, string>>;
  readonly note?: EditProblem;
  readonly invalidNote?: boolean;
}

function place(
  state: EditPreviewState,
  problem: EditProblem | undefined,
  operations: readonly EditOperation[],
  technical: boolean,
  text: (problem: EditProblem) => string,
  badRequest: string,
): Placement {
  const issues = problem?.fields ?? (state.status === "invalid" ? state.fields : []);
  const fields: Partial<Record<MarkedField, string>> = {};
  let hidden = issues.length === 0;
  for (const issue of issues) {
    const field = markedField(issue, operations, technical);
    if (field === undefined) hidden = true;
    else fields[field] = problem === undefined ? badRequest : text(problem);
  }
  if (problem !== undefined) return hidden ? { fields, note: problem } : { fields };
  if (state.status === "invalid") return { fields, invalidNote: hidden };
  return { fields: {} };
}

function NewProcessBody(props: NewProcessDialogProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const id = useId();
  const technical = audience === "expert";
  const { model, department, currentRef, modes, role } = props;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<NewProcessMode>("draw");
  const [steps, setSteps] = useState<readonly string[]>([""]);
  // The Expert's own id; otherwise the id made from the name, or the planner's for a taken one.
  const [typedId, setTypedId] = useState<string>();
  const [replaced, setReplaced] = useState<Readonly<Record<string, string>>>({});
  const madeId = newProcessId(name, model);
  const processId = typedId ?? replaced[madeId] ?? madeId;
  // The mode and process of the last submit: "Weiter zum Diagramm" opens that process.
  const [sent, setSent] = useState<{
    readonly mode: NewProcessMode;
    readonly id: string;
    readonly kind: EditSubmitKind;
  }>();

  const plain = useMemo(
    () => newProcessOperations({ department, name, id: processId, description, mode, steps }),
    [department, name, processId, description, mode, steps],
  );
  const context = useMemo(() => ({ role, department, technical }), [role, department, technical]);

  // "Diagramm zeichnen": the files of the commit the plan starts from (a preview's `baseCommit`),
  // so the template's path skips every file there, also a `.bpmn` that no process names (like
  // the editor's). The first preview, without the template, names that
  // commit; from then on the batch is previewed with `bpmn` and the template, and only
  // such a preview moves the commit (a plain one never does, so the two never chase each other).
  const [base, setBase] = useState<string>();
  const baseCommit = mode === "draw" ? base : undefined;
  const baseFiles = useQuery({
    ...commitFilesQuery(baseCommit ?? ""),
    enabled: baseCommit !== undefined,
  });
  const add = plain.find((operation) => operation.op === "addProcess");
  const drawFiles = baseCommit === undefined ? undefined : baseFiles.data;
  const drawn = useMemo(
    () =>
      add?.op === "addProcess" && add.id !== undefined && drawFiles !== undefined
        ? newProcessProposal(
            plain,
            newProcessDiagram(
              { department, id: add.id, name: add.name },
              model,
              APP_VERSION,
              drawFiles,
            ),
          )
        : undefined,
    [add, plain, department, model, drawFiles],
  );
  const operations = drawn?.operations ?? plain;

  const submit = useEditSubmit({ ref: currentRef, context });
  const preview = useEditPreview({
    ref: currentRef,
    operations,
    ...(drawn === undefined ? {} : { extraChanges: drawn.extraChanges }),
    context,
    enabled: submit.submitted === undefined,
  });
  const state = preview.state;
  if (
    state.status === "ready" &&
    state.preview.baseCommit !== base &&
    (base === undefined || state.extraChanges !== undefined)
  ) {
    setBase(state.preview.baseCommit);
  }
  const options: EditTextOptions = { t, locale, audience, model };
  const names = state.status === "ready" ? state.preview : NO_NAMES;
  const text =
    state.status === "ready" ? editPreviewText(state.preview, currentRef, options) : undefined;

  const filesProblem =
    baseCommit !== undefined && baseFiles.isError
      ? editProblem(baseFiles.error, { ...context, ref: currentRef, operations })
      : undefined;
  // The preview "Weiter zum Diagramm" sends: the batch with the template, on the commit whose
  // files placed it.
  const drawReady =
    mode === "draw" &&
    state.status === "ready" &&
    state.extraChanges !== undefined &&
    state.preview.baseCommit === baseCommit;

  // An id the planner finds taken (a reserved word, a process the model cannot see) takes its
  // suggestion, unless the Expert typed it.
  const refused = state.status === "failed" ? state.problem.invalid : undefined;
  useEffect(() => {
    const suggestion = refused?.index === 0 ? suggestedProcessId(refused) : undefined;
    if (suggestion === undefined || typedId !== undefined) return;
    setReplaced((current) =>
      current[madeId] === suggestion ? current : { ...current, [madeId]: suggestion },
    );
  }, [refused, typedId, madeId]);

  // A changed input answers a refused submit: the note goes until the next one.
  const input = JSON.stringify(operations);
  const { reset: resetSubmit, problem: submitProblem, submitted } = submit;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new input clears the refusal
  useEffect(() => {
    if (submitProblem !== undefined) resetSubmit();
  }, [input]);

  // "Weiter zum Diagramm": the process is there (a new proposal, a commit on the ref or one more
  // commit of the proposal at the ref), it opens in the editor. On the ref shown, once its model
  // has the commit, so the editor finds the new process.
  useEffect(() => {
    if (submitted === undefined || sent?.mode !== "draw") return;
    const ref = submitted.kind === "commit" ? submitted.commit.ref : submitted.proposal.ref;
    let cancelled = false;
    const open = () => {
      if (cancelled) return;
      void navigate({
        to: "/r/$ref/process/$id/edit",
        params: { ref, id: sent.id },
        search: otherRefSearch(currentRef, ref),
      });
    };
    if (submitted.kind === "proposal") open();
    else
      void queryClient.refetchQueries({ queryKey: compiledQuery(ref).queryKey }).then(open, open);
    return () => {
      cancelled = true;
    };
  }, [submitted, sent, navigate, currentRef, queryClient]);

  const problem = submitProblem ?? (state.status === "failed" ? state.problem : filesProblem);
  const placement = place(
    state,
    problem,
    operations,
    technical,
    (found) => editProblemText(found, options, names),
    t("edit.errors.badRequest"),
  );
  const busy = submit.submitting;

  const send = (kind: EditSubmitKind) => {
    if (state.status !== "ready") return;
    const added = state.operations.find((operation) => operation.op === "addProcess");
    if (added === undefined || added.id === undefined) return;
    if (mode === "draw" && !drawReady) return;
    // "Diagramm zeichnen": the template previewed with the batch.
    const extra = mode === "draw" && state.extraChanges ? { extraChanges: state.extraChanges } : {};
    const { operations: sending, preview: previewed } = state;
    const request: EditSubmitRequest =
      kind === "propose"
        ? {
            kind,
            operations: sending,
            preview: previewed,
            title: "",
            suggested: text?.title ?? "",
            ...extra,
          }
        : { kind, operations: sending, preview: previewed, ...extra };
    setSent({ mode, id: added.id, kind });
    submit.submit(request);
  };
  const retry = () => {
    if (submitProblem !== undefined && sent !== undefined) send(sent.kind);
    else if (problem !== undefined && problem === filesProblem) void baseFiles.refetch();
    else preview.retry();
  };

  const departmentName = model.elements[department]?.name ?? department;
  const departmentFile = model.elements[department]?.provenance.file;
  const diagram =
    mode === "draw" && name.trim() !== "" && processId !== ""
      ? newProcessDiagram({ department, id: processId, name }, model, APP_VERSION, drawFiles)
      : undefined;
  const plannedFiles =
    state.status === "ready"
      ? state.preview.files.map((file) => file.path)
      : departmentFile === undefined
        ? []
        : [departmentFile];
  // The template first; a preview with it lists it too.
  const files =
    diagram === undefined
      ? plannedFiles
      : [diagram.path, ...plannedFiles.filter((path) => path !== diagram.path)];

  if (submitted !== undefined && sent?.mode !== "draw") {
    return <Sent submitted={submitted} currentRef={currentRef} onClose={props.onClose} />;
  }

  const fieldIds = {
    name: `${id}-name`,
    description: `${id}-description`,
    id: `${id}-id`,
    steps: `${id}-steps`,
  };
  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("edit.newProcess.title")}</DialogTitle>
        <DialogDescription className="mt-1 text-text-2 leading-5">
          {modes.primary === "propose"
            ? t("edit.newProcess.description", { department: departmentName })
            : modes.primary === "append"
              ? t("edit.newProcess.descriptionAppend", { department: departmentName })
              : t("edit.newProcess.descriptionExpert", {
                  department: departmentName,
                  ref: currentRef,
                })}
        </DialogDescription>
      </div>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldIds.name} className={LABEL}>
            {t("edit.newProcess.name")}
          </label>
          <input
            id={fieldIds.name}
            type="text"
            value={name}
            maxLength={EDIT_LIMITS.name}
            autoComplete="off"
            disabled={busy}
            aria-invalid={placement.fields.name !== undefined}
            aria-describedby={
              placement.fields.name === undefined ? undefined : `${fieldIds.name}-error`
            }
            onChange={(event) => setName(event.currentTarget.value)}
            className={fieldClass(placement.fields.name, "min-h-10 px-2.5")}
          />
          <FieldError id={`${fieldIds.name}-error`} text={placement.fields.name} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldIds.description} className={LABEL}>
            {t("edit.newProcess.shortDescription")}
          </label>
          <input
            id={fieldIds.description}
            type="text"
            value={description}
            maxLength={EDIT_LIMITS.description}
            autoComplete="off"
            disabled={busy}
            aria-invalid={placement.fields.description !== undefined}
            aria-describedby={
              placement.fields.description === undefined
                ? undefined
                : `${fieldIds.description}-error`
            }
            onChange={(event) => setDescription(event.currentTarget.value)}
            className={fieldClass(placement.fields.description, "min-h-10 px-2.5")}
          />
          <FieldError id={`${fieldIds.description}-error`} text={placement.fields.description} />
        </div>
        <div className="flex flex-col gap-2">
          <span id={`${id}-how`} className={LABEL}>
            {t("edit.newProcess.how")}
          </span>
          <div role="radiogroup" aria-labelledby={`${id}-how`} className="flex flex-wrap gap-2">
            {(["draw", "steps"] as const).map((entry) => {
              const checked = entry === mode;
              // A native radio (arrow keys move between them) drawn as the design's button.
              return (
                <label
                  key={entry}
                  className={cn(
                    "inline-flex min-h-10 cursor-pointer items-center rounded-lg px-3 text-[13px]",
                    "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent-line has-[:focus-visible]:outline-offset-2",
                    checked
                      ? "border-[1.5px] border-accent bg-accent-tint font-semibold text-accent"
                      : "border border-border-control bg-surface text-text hover:bg-surface-subtle",
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-mode`}
                    value={entry}
                    checked={checked}
                    disabled={busy}
                    onChange={() => setMode(entry)}
                    className="sr-only"
                  />
                  {t(entry === "draw" ? "edit.newProcess.draw" : "edit.newProcess.list")}
                </label>
              );
            })}
          </div>
          {mode === "draw" && (
            <p className="m-0 text-text-muted text-xs leading-[18px]">
              {modes.primary === "propose"
                ? t("edit.newProcess.drawHint")
                : modes.primary === "append"
                  ? t("edit.newProcess.drawHintAppend")
                  : t("edit.newProcess.drawHintCommit", { ref: currentRef })}
            </p>
          )}
        </div>
        {mode === "steps" && (
          <StepRows
            id={fieldIds.steps}
            steps={steps}
            onSteps={setSteps}
            disabled={busy}
            error={placement.fields.steps}
          />
        )}
        {technical && (
          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
              <label htmlFor={fieldIds.id} className={LABEL}>
                {t("edit.newProcess.id")}
              </label>
              <input
                id={fieldIds.id}
                type="text"
                value={processId}
                maxLength={EDIT_LIMITS.identifier}
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                aria-invalid={placement.fields.id !== undefined}
                aria-describedby={
                  placement.fields.id === undefined ? undefined : `${fieldIds.id}-error`
                }
                onChange={(event) => setTypedId(event.currentTarget.value)}
                className={fieldClass(placement.fields.id, "min-h-10 px-2.5 font-mono text-xs")}
              />
              {placement.fields.id !== undefined && (
                <span className="col-start-2">
                  <FieldError id={`${fieldIds.id}-error`} text={placement.fields.id} />
                </span>
              )}
              <span className="font-medium text-[13px]">{t("edit.newProcess.files")}</span>
              <span className="flex min-w-0 flex-col gap-0.5">
                {files.map((path) => (
                  <span key={path} className="break-all font-mono text-xs">
                    {path}
                  </span>
                ))}
              </span>
            </div>
          </div>
        )}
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
      </div>
      <Footer
        mode={mode}
        modes={modes}
        state={state}
        problem={problem}
        nameMissing={name.trim() === ""}
        waiting={mode === "draw" && state.status === "ready" && !drawReady}
        submitting={busy ? sent?.kind : undefined}
        onCancel={props.onClose}
        onSend={send}
      />
    </>
  );
}

/** "Schritte": one numbered field per step, "Schritt hinzufügen" and the hint. */
function StepRows(props: {
  readonly id: string;
  readonly steps: readonly string[];
  readonly onSteps: (steps: readonly string[]) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const { t } = useTranslation();
  const { steps } = props;
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className={cn(LABEL, "mb-2 p-0")}>{t("edit.newProcess.steps")}</legend>
      {steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are only added at the end
        <div key={index} className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="flex-[0_0_24px] text-right text-[13px] text-text-muted"
          >
            {index + 1}
          </span>
          <input
            type="text"
            value={step}
            maxLength={EDIT_LIMITS.name}
            autoComplete="off"
            disabled={props.disabled}
            aria-label={t("edit.newProcess.step", { number: index + 1 })}
            aria-invalid={props.error !== undefined}
            onChange={(event) => {
              const value = event.currentTarget.value;
              props.onSteps(steps.map((current, at) => (at === index ? value : current)));
            }}
            className={fieldClass(props.error, "min-h-10 min-w-0 flex-auto px-2.5")}
          />
        </div>
      ))}
      <span className="ml-8 self-start">
        <button
          type="button"
          disabled={props.disabled || steps.length >= EDIT_LIMITS.steps}
          onClick={() => props.onSteps([...steps, ""])}
          className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-border-control bg-surface px-2 text-[13px] text-text hover:bg-surface-subtle disabled:pointer-events-none disabled:opacity-50"
        >
          <PlusIcon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
          {t("edit.newProcess.addStep")}
        </button>
      </span>
      <FieldError id={`${props.id}-error`} text={props.error} />
      <p className="m-0 text-text-muted text-xs leading-[18px]">{t("edit.newProcess.stepsHint")}</p>
    </fieldset>
  );
}

/**
 * "Abbrechen" and the submit buttons with the 12px reason of a disabled one: "Erst einen Namen
 * eingeben", "Erst nach der Vorschau", "Erst den Fehler beheben". "Diagramm zeichnen": "Weiter zum
 * Diagramm" (the modes' primary kind), for Experts on `main` and scenarios with "Als Vorschlag
 * speichern" beside it as in "Schritte auflisten", once the batch is previewed with the template
 * (`waiting`: "Erst nach der Vorschau").
 */
function Footer(props: {
  readonly mode: NewProcessMode;
  readonly modes: EditSubmitModes;
  readonly state: EditPreviewState;
  readonly problem: EditProblem | undefined;
  readonly nameMissing: boolean;
  /** The preview is there, the files of its base commit are not (yet). */
  readonly waiting: boolean;
  readonly submitting: EditSubmitKind | undefined;
  readonly onCancel: () => void;
  readonly onSend: (kind: EditSubmitKind) => void;
}) {
  const { t } = useTranslation();
  const { modes, state, mode } = props;
  const reason =
    blocker(state, props.problem, props.nameMissing) ??
    (props.waiting ? ("edit.submit.waitForPreview" as const) : undefined);
  const busy = props.submitting !== undefined;
  const disabled = state.status !== "ready" || reason !== undefined || props.waiting || busy;
  // A commit onto `main` or a scenario, a proposal of its own, or (on a proposal ref) one more
  // commit of that proposal.
  const primaryKind = modes.primary;
  const primary = SUBMIT_LABELS[primaryKind];
  return (
    <div
      className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3"
      data-preview-state={state.status}
    >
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
      {mode === "draw" ? (
        <Button variant="primary" disabled={disabled} onClick={() => props.onSend(primaryKind)}>
          {t(
            props.submitting === primaryKind
              ? "edit.newProcess.continuing"
              : "edit.newProcess.continue",
          )}
        </Button>
      ) : (
        <Button variant="primary" disabled={disabled} onClick={() => props.onSend(primaryKind)}>
          {t(props.submitting === primaryKind ? primary.running : primary.idle)}
        </Button>
      )}
      {reason !== undefined && (
        <span className="basis-full text-right text-text-muted text-xs leading-[18px]">
          {t(reason)}
        </span>
      )}
    </div>
  );
}

function blocker(state: EditPreviewState, problem: EditProblem | undefined, nameMissing: boolean) {
  if (nameMissing) return "edit.newProcess.nameMissing" as const;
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
      if (problem !== undefined && problem.stale !== true && problem.retry !== true) {
        return "edit.submit.fixError" as const;
      }
      return undefined;
    }
  }
}

/** "Schritte auflisten" sent: the panel's "Vorschlag gesendet" (or "Gespeichert") in the dialog. */
function Sent(props: {
  readonly submitted: NonNullable<ReturnType<typeof useEditSubmit>["submitted"]>;
  readonly currentRef: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { submitted } = props;
  const shown = submittedText(submitted, t);
  const description =
    submitted.kind === "proposal"
      ? t("edit.sent.proposalDescription", {
          number: submitted.proposal.number,
          title: submitted.proposal.title,
          ref: props.currentRef,
        })
      : shown.description;
  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("edit.newProcess.title")}</DialogTitle>
      </div>
      <div role="status" className="flex flex-col items-start gap-2 px-[18px] py-4">
        <Chip tone="ok" className="whitespace-nowrap py-0.5">
          {shown.chip}
        </Chip>
        <DialogDescription className="m-0 text-text-2 leading-5">{description}</DialogDescription>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("edit.newProcess.close")}</Button>
        {submitted.kind === "proposal" && (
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
