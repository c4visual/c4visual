import {
  type Area,
  INTERVIEW_FOCUS_AREAS,
  INTERVIEW_FOCUS_NOTE_MAX,
  type InterviewFocus,
  type InterviewFocusArea,
} from "@c4visual/api-contract";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useAreas } from "../../lib/areas";
import { DEFAULT_REF } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { fieldClass } from "../edit/fields";
import { Chip } from "../views/ui/panel";

// The inviter's focus of an interview (ADR-0017, 2026-11-17): areas the interviewer asks about
// first and deeper, and a short note. None: the general interview.

/** The areas of the interview about something that can be switched off (ADR-0055). */
const AREA_OF_FOCUS: Partial<Record<InterviewFocusArea, Area>> = {
  capabilities: "capabilities",
  "kpis-and-reports": "kpis",
  "value-stream": "valueStreams",
};

/** The form's state of a focus. */
export interface FocusDraft {
  readonly areas: readonly InterviewFocusArea[];
  readonly note: string;
}

export const NO_FOCUS: FocusDraft = { areas: [], note: "" };

/** The note's length as the contract counts it: characters (UTF-16 units) after trimming. */
export function focusNoteLength(note: string): number {
  return note.trim().length;
}

/** Whether the note is too long: the dialog refuses it before sending. */
export function focusNoteTooLong(draft: FocusDraft): boolean {
  return focusNoteLength(draft.note) > INTERVIEW_FOCUS_NOTE_MAX;
}

/** The request's `focus`: `undefined` without an area and without a note (the general interview). */
export function focusRequest(draft: FocusDraft): InterviewFocus | undefined {
  const note = draft.note.trim();
  if (draft.areas.length === 0 && note === "") return undefined;
  return { areas: INTERVIEW_FOCUS_AREAS.filter((area) => draft.areas.includes(area)), note };
}

/**
 * „Schwerpunkt“ in the invitation dialog: one toggle chip per area (`aria-pressed`), a hint what a
 * focus does, and „Hinweis zum Schwerpunkt (optional)“ with its character counter.
 */
export function FocusFields(props: {
  readonly value: FocusDraft;
  readonly onChange: (value: FocusDraft) => void;
  readonly disabled: boolean;
  /** The dialog was submitted with a too long note. */
  readonly invalid: boolean;
}) {
  const { t, i18n } = useTranslation();
  // An interview is about the main version.
  const areas = useAreas(DEFAULT_REF);
  const id = useId();
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const length = focusNoteLength(props.value.note);
  const tooLong = length > INTERVIEW_FOCUS_NOTE_MAX;
  const toggle = (area: InterviewFocusArea) =>
    props.onChange({
      ...props.value,
      areas: props.value.areas.includes(area)
        ? props.value.areas.filter((item) => item !== area)
        : [...props.value.areas, area],
    });
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="mb-1.5 p-0 font-semibold text-xs">{t("interview.focus.legend")}</legend>
        <div className="flex flex-wrap gap-2">
          {INTERVIEW_FOCUS_AREAS.filter(
            (area) => areas.isOn(AREA_OF_FOCUS[area]) || props.value.areas.includes(area),
          ).map((area) => {
            const active = props.value.areas.includes(area);
            return (
              <button
                key={area}
                type="button"
                aria-pressed={active}
                disabled={props.disabled}
                data-focus-area={area}
                onClick={() => toggle(area)}
                className={cn(
                  "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-[13px] disabled:pointer-events-none disabled:opacity-50",
                  active
                    ? "border-accent-fill bg-surface-active font-semibold text-text"
                    : "border-border-control bg-surface text-text-2 hover:bg-surface-subtle hover:text-text",
                )}
              >
                {active && <span aria-hidden="true">✓</span>}
                {t(`interview.focus.area.${area}`)}
              </button>
            );
          })}
        </div>
        <p className="text-[13px] text-text-3 leading-5">{t("interview.focus.hint")}</p>
        {props.value.areas.includes("roles-and-people") && (
          <p className="text-[13px] text-text-3 leading-5">{t("interview.focus.rolesHint")}</p>
        )}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label className="font-semibold text-xs" htmlFor={`${id}-note`}>
          {t("interview.focus.note")}
        </label>
        <textarea
          id={`${id}-note`}
          value={props.value.note}
          rows={3}
          disabled={props.disabled}
          placeholder={t("interview.focus.notePlaceholder")}
          aria-invalid={props.invalid && tooLong ? true : undefined}
          aria-describedby={`${id}-count`}
          onChange={(event) => props.onChange({ ...props.value, note: event.currentTarget.value })}
          className={fieldClass(
            props.invalid && tooLong ? "tooLong" : undefined,
            "min-h-[4.5rem] resize-y px-3 py-2 leading-5",
          )}
        />
        <span
          id={`${id}-count`}
          className={cn("text-xs", tooLong ? "text-error-text" : "text-text-3")}
        >
          {tooLong
            ? t("interview.focus.noteTooLong", { max: number.format(INTERVIEW_FOCUS_NOTE_MAX) })
            : t("interview.focus.noteCount", {
                used: number.format(length),
                max: number.format(INTERVIEW_FOCUS_NOTE_MAX),
              })}
        </span>
      </div>
    </div>
  );
}

/**
 * A read-only focus: the areas as chips and the note. `compact` (list rows): the note on one
 * line, cut with its whole text as the title. Nothing without a focus.
 */
export function FocusSummary(props: {
  readonly focus: InterviewFocus | null | undefined;
  readonly compact?: boolean;
}) {
  const { t } = useTranslation();
  const focus = props.focus;
  if (focus == null) return null;
  return (
    <span className={cn("flex min-w-0 flex-col gap-1", props.compact && "max-w-[22rem]")}>
      {focus.areas.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {focus.areas.map((area) => (
            <Chip key={area}>{t(`interview.focus.area.${area}`)}</Chip>
          ))}
        </span>
      )}
      {focus.note !== "" && (
        <span
          className={cn(
            "text-[13px] text-text-2",
            props.compact ? "truncate" : "whitespace-pre-wrap break-words",
          )}
          title={props.compact ? focus.note : undefined}
        >
          {focus.note}
        </span>
      )}
    </span>
  );
}
