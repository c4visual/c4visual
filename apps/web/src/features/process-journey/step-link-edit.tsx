/**
 * "Verknüpfung bearbeiten" for a process without BPMN (the `ProcessEntry` design's
 * step-link form and the `EditSections` design's footer and sent states): the step details turn
 * into "Schritt verknüpfen" with the pickers of `StepLinkForm` (System or "ohne IT", Rolle, Liest,
 * Schreibt, "Über" for Experts, and "Beschrieben in Prozess"). The picks become one `linkStep`
 * (`stepLinkOperations`) that goes through the section plumbing of `features/edit`
 * (`useSectionEdit`, `SectionEditFooter`): the delta as the chips and one line, "Abbrechen" and "Vorschlag senden" (Experts: "Als
 * Vorschlag speichern" and "Speichern"; a Key-User on their own proposal's ref: "Zum Vorschlag
 * hinzufügen"). Refusals show as the edit panel's notes; the form stays open on every refusal.
 * Afterwards the step details show `SectionSentLine` with the note `edit.forms.stepLinks.sentHint`.
 */
import type { UserRole } from "@c4visual/api-contract";
import type { PerformerKey, Process } from "@c4visual/model";
import type { ViewJourneyStep } from "@c4visual/views";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useLocale } from "../../i18n/use-locale";
import { useAudience } from "../../preferences/audience-provider";
import { ErrorNote, ProblemNote } from "../edit/edit-panel";
import { type EditProblem, editProblemText } from "../edit/errors";
import { useNewest } from "../edit/newest";
import {
  SectionEditFooter,
  type SectionOpenForm,
  sectionErrors,
  useSectionEdit,
} from "../edit/section-edit";
import { NOTHING_SINCE, type Since, SinceNote, useSincePause } from "../edit/since-note";
import type { EditSubmitModes, EditSubmitted } from "../edit/submit";
import {
  type LinkOptions,
  linkOptions,
  type StepLinkField,
  type StepLinkValue,
  stepLinkValue,
  stepOf,
} from "../process-edit/link-options";
import {
  FieldValue,
  nextStepLinkValue,
  PerformerMenuItems,
  performerMenuClassName,
  type StepLinkChange,
  StepLinkForm,
  usePerformerSearch,
} from "../process-edit/step-link-form";
import type { Compiled } from "../views/compiled";
import { dslPath, findElement } from "../views/names";
import { Label } from "../views/ui/panel";
import { replacedLinks, stepLinkOperations, type TouchedLinks } from "./step-links";

export interface StepLinkEditProps {
  readonly compiled: Compiled;
  readonly process: Process;
  readonly step: ViewJourneyStep;
  readonly currentRef: string;
  /** The footer's buttons (`stepLinkEntry`). */
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
  /** "Abbrechen": back to the step details. */
  readonly onCancel: () => void;
  /** Sent or saved: the step details show again, with `SectionSentLine`. */
  readonly onSubmitted: (submitted: EditSubmitted) => void;
  /** The form among the page's open forms (`one-form.tsx`). */
  readonly openForm?: SectionOpenForm;
}

export function StepLinkEdit(props: StepLinkEditProps) {
  const { compiled, process, step, currentRef, modes } = props;
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const options = useMemo(() => linkOptions(compiled.model, locale), [compiled.model, locale]);
  // The step as the form opened on it: a model refetched meanwhile (another user's commit) moves
  // neither the base nor the picks, so only what this user changed becomes the operation, on the
  // step as it is by now.
  const [initial] = useState(() => stepLinkValue(stepOf(process, step.id)));
  const [value, setValue] = useState<StepLinkValue>(initial);
  const [touched, setTouched] = useState<TouchedLinks>(new Set());
  const newest = useNewest(compiled);
  const now = useMemo(() => {
    const there = findElement(newest.now.model, process.key);
    const found = there?.kind === "process" ? stepOf(there, step.id) : undefined;
    // Gone: the server says so.
    return found === undefined ? initial : stepLinkValue(found);
  }, [newest.now, process.key, step.id, initial]);
  const operations = useMemo(
    () => stepLinkOperations(process.key, step.id, initial, value, now, touched),
    [process.key, step.id, initial, value, now, touched],
  );
  const pick = (change: StepLinkChange, next: StepLinkValue) => {
    setValue(next);
    setTouched(new Set([...touched, ...(Object.keys(change) as StepLinkField[])]));
  };
  const nameIn = (key: string | undefined, none: string) =>
    key === undefined ? none : (findElement(newest.now.model, key)?.name ?? dslPath(key));
  const said = (field: StepLinkField, links: StepLinkValue): string => {
    if (field === "performer") return nameIn(links.performer, t("processEdit.lane.none"));
    if (field === "calls") return nameIn(links.calls, t("processEdit.link.noProcess"));
    if (links.manual) return t("processEdit.link.manual");
    return nameIn(links.system, t("processEdit.link.noSystem"));
  };
  const since: Since = {
    ...NOTHING_SINCE,
    replaced: replacedLinks(initial, value, now, touched).map((field) => ({
      what:
        field === "performer"
          ? t("processEdit.link.role")
          : field === "calls"
            ? t("processEdit.link.calls")
            : t("processEdit.link.system"),
      ...{ before: said(field, initial), now: said(field, now) },
    })),
  };
  const isPaused = useSincePause(newest, since);
  const context = useMemo(
    () => ({ role: props.role, department: process.department, technical }),
    [props.role, process.department, technical],
  );
  const edit = useSectionEdit({
    ref: currentRef,
    operations,
    context,
    model: compiled.model,
    open: true,
    primary: modes.primary,
    openForm: props.openForm,
    newest,
    typed: JSON.stringify([value, [...touched]]),
  });
  const { text, names, submitted } = edit;
  // The planner would make a missing step, but for its name. This form makes none: the step is gone.
  const problem: EditProblem | undefined =
    edit.problem?.key === "edit.errors.invalid.name_required"
      ? {
          ...edit.problem,
          key: "edit.errors.invalid.not_found_step",
          params: { process: process.key, step: step.id },
        }
      : edit.problem;
  const textOptions = edit.options;

  // The form opens on its first field: System, or "ohne IT" while that disables System.
  const fields = useRef<HTMLDivElement>(null);
  useEffect(() => {
    fields.current?.querySelector<HTMLElement>("button:enabled, input:enabled")?.focus();
  }, []);

  // Reported once per submit; the caller closes the form.
  const onSubmitted = useRef(props.onSubmitted);
  onSubmitted.current = props.onSubmitted;
  useEffect(() => {
    if (submitted !== undefined) onSubmitted.current(submitted);
  }, [submitted]);

  const performerLabel = (key: PerformerKey) =>
    options.performers.find((option) => option.key === key)?.label ?? dslPath(key);

  return (
    <section
      aria-label={t("edit.forms.stepLinks.label")}
      className="flex flex-col gap-3.5 rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <div className="flex flex-col gap-3">
        <Label>{t("explore.journey.step.number", { number: step.number })}</Label>
        <h2 className="font-semibold text-lg">
          {step.name ?? step.id}
          {technical && (
            <span className="ml-2 font-mono font-normal text-text-muted text-xs">{step.id}</span>
          )}
        </h2>
      </div>
      <div
        ref={fields}
        className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-x-4 gap-y-3.5"
      >
        <StepLinkForm
          process={process.key}
          value={value}
          options={options}
          technical={technical}
          onChange={pick}
          afterSystem={
            <RoleField
              performer={value.performer}
              options={options}
              label={performerLabel}
              technical={technical}
              onChange={(performer) => pick({ performer }, nextStepLinkValue(value, { performer }))}
            />
          }
        />
      </div>
      <SinceNote newest={newest} since={since} isInPage />
      {text !== undefined && text.introducedErrors > 0 && problem === undefined && (
        <ErrorNote
          text={t("edit.errors.compileErrors")}
          errors={sectionErrors(edit)}
          options={textOptions}
          names={names}
        />
      )}
      {problem !== undefined &&
        (problem.key === "edit.errors.compileErrors" ? (
          <ErrorNote
            text={editProblemText(problem, textOptions, names)}
            errors={problem.introduced ?? []}
            options={textOptions}
            names={names}
          />
        ) : (
          <ProblemNote
            text={editProblemText(problem, textOptions, names)}
            onRetry={problem.retry === true ? edit.retry : undefined}
          />
        ))}
      {edit.state.status === "invalid" && <ProblemNote text={t("edit.errors.badRequest")} />}
      <SectionEditFooter modes={modes} edit={edit} isPaused={isPaused} onCancel={props.onCancel} />
    </section>
  );
}

/**
 * Rolle of a step without a lane: a menu of the roles, actors and departments with "Keine Rolle"
 * first, drawn as the System field's button (the `ProcessEntry` design).
 */
function RoleField(props: {
  readonly performer: PerformerKey | undefined;
  readonly options: LinkOptions;
  readonly label: (key: PerformerKey) => string;
  readonly technical: boolean;
  readonly onChange: (performer: PerformerKey | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { performer } = props;
  const search = usePerformerSearch(props.options.performers);
  return (
    <div className="flex flex-col gap-1.5">
      <label
        id={`${id}-label`}
        htmlFor={`${id}-role`}
        className="font-medium text-[13px] leading-[19px]"
      >
        {t("processEdit.link.role")}
      </label>
      <DropdownMenu onOpenChange={search.onOpenChange}>
        <DropdownMenuTrigger asChild {...search.triggerProps}>
          <button
            type="button"
            id={`${id}-role`}
            aria-labelledby={`${id}-label ${id}-value`}
            className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-border-input bg-surface px-2.5 text-left text-sm text-text"
          >
            <FieldValue
              id={`${id}-value`}
              name={performer === undefined ? undefined : props.label(performer)}
              path={props.technical && performer !== undefined ? dslPath(performer) : undefined}
              placeholder={t("processEdit.lane.choose")}
            />
            <span aria-hidden="true" className="text-text-muted">
              ▾
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className={performerMenuClassName(search, true)}
          {...search.contentProps}
        >
          <PerformerMenuItems
            search={search}
            value={performer}
            options={props.options.performers}
            first={t("processEdit.lane.none")}
            technical={props.technical}
            onChange={props.onChange}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
