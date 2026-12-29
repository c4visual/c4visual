/**
 * „Kennzahl vorschlagen“ (a form of the „Änderung vorschlagen“
 * panel): Name, Definition, Einheit, Richtung, Ziel and the lists „Andere Namen“, „Hinweise“ and
 * „Beispielfragen“ (one entry per line) → one `addMeasure` in the department's folder (ADR-0022).
 * Expert mode adds the ID field (Plex Mono); Key-Users never see an id, the planner derives it from
 * the name. Only the name is required: from the first input on, an empty name is marked with „Bitte
 * geben Sie einen Namen ein.“.
 */
import { EDIT_LIMITS } from "@c4visual/api-contract";
import { MEASURE_DIRECTIONS, type MeasureDirection } from "@c4visual/model";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { enumLabel, usePlainT } from "../../views/text";
import type { EditFormDefinition, EditFormProps } from "../edit-form";
import { FieldError, fieldClass, LABEL } from "../fields";
import { measureOperations, suggestedKpiId } from "./kpi";

const HINT = "text-text-muted text-xs leading-[18px]";
const GRID = "grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3";

export function MeasureForm(props: EditFormProps) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const id = useId();
  const { department, onOperations, technical } = props;
  const [name, setName] = useState("");
  const [definition, setDefinition] = useState("");
  const [unit, setUnit] = useState("");
  const [direction, setDirection] = useState<MeasureDirection | undefined>(undefined);
  const [target, setTarget] = useState("");
  const [aliases, setAliases] = useState("");
  const [caveats, setCaveats] = useState("");
  const [questions, setQuestions] = useState("");
  const [measureId, setMeasureId] = useState("");
  // Nothing to preview before the first input; from then on an empty name is marked.
  const [touched, setTouched] = useState(false);
  const operations = useMemo(
    () =>
      touched
        ? measureOperations({
            department,
            name,
            definition,
            unit,
            direction,
            target,
            aliases,
            caveats,
            questions,
            ...(technical ? { id: measureId } : {}),
          })
        : [],
    [
      touched,
      department,
      name,
      definition,
      unit,
      direction,
      target,
      aliases,
      caveats,
      questions,
      technical,
      measureId,
    ],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);

  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    if (value.trim() !== "") setTouched(true);
  };
  const blank = name.trim() === "";
  const nameRefused = props.fieldError(0, "name");
  const nameError =
    nameRefused !== undefined && blank ? t("edit.forms.measure.nameMissing") : nameRefused;
  const idError = props.fieldError(0, "id");
  const directionError = props.fieldError(0, "direction");
  const field = (key: string) => props.fieldError(0, key);

  return (
    <div className="flex flex-col gap-3">
      <div className={GRID}>
        <TextField
          id={`${id}-name`}
          label={t("edit.forms.measure.name")}
          value={name}
          max={EDIT_LIMITS.name}
          required
          error={nameError}
          disabled={props.disabled}
          onChange={edit(setName)}
        />
        <TextField
          id={`${id}-unit`}
          label={t("edit.forms.measure.unit")}
          value={unit}
          max={EDIT_LIMITS.text}
          error={field("unit")}
          disabled={props.disabled}
          onChange={edit(setUnit)}
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-direction`} className={LABEL}>
            {t("edit.forms.measure.direction")}
          </label>
          <select
            id={`${id}-direction`}
            value={direction ?? ""}
            disabled={props.disabled}
            aria-invalid={directionError === undefined ? undefined : true}
            aria-describedby={directionError === undefined ? undefined : `${id}-direction-error`}
            onChange={(event) => {
              const value = event.currentTarget.value;
              const next = MEASURE_DIRECTIONS.find((candidate) => candidate === value);
              setDirection(next);
              if (next !== undefined) setTouched(true);
            }}
            className={fieldClass(directionError, "min-h-10 px-2.5")}
          >
            <option value="">{t("edit.forms.measure.directionNone")}</option>
            {MEASURE_DIRECTIONS.map((value) => (
              <option key={value} value={value}>
                {enumLabel(plain, "measureDirection", value)}
              </option>
            ))}
          </select>
          <FieldError id={`${id}-direction-error`} text={directionError} />
        </div>
        <TextField
          id={`${id}-target`}
          label={t("edit.forms.measure.target")}
          value={target}
          max={EDIT_LIMITS.text}
          error={field("target")}
          disabled={props.disabled}
          onChange={edit(setTarget)}
        />
        {technical && (
          <TextField
            id={`${id}-id`}
            label={t("edit.forms.measure.id")}
            value={measureId}
            max={EDIT_LIMITS.identifier}
            mono
            error={idError}
            hint={
              blank ? (
                t("edit.forms.measure.idHintEmpty")
              ) : (
                <Trans
                  i18nKey="edit.forms.measure.idHint"
                  values={{ id: suggestedKpiId(name, props.model, "measure") }}
                  components={{ id: <span className="font-mono" /> }}
                />
              )
            }
            disabled={props.disabled}
            onChange={setMeasureId}
          />
        )}
      </div>
      <TextArea
        id={`${id}-definition`}
        label={t("edit.forms.measure.definition")}
        hint={t("edit.forms.measure.definitionHint")}
        value={definition}
        max={EDIT_LIMITS.description}
        rows={3}
        error={field("description")}
        disabled={props.disabled}
        onChange={edit(setDefinition)}
      />
      <div className={GRID}>
        <TextArea
          id={`${id}-aliases`}
          label={t("edit.forms.measure.aliases")}
          hint={t("edit.forms.measure.perLine")}
          value={aliases}
          rows={2}
          error={field("aliases")}
          disabled={props.disabled}
          onChange={edit(setAliases)}
        />
        <TextArea
          id={`${id}-caveats`}
          label={t("edit.forms.measure.caveats")}
          hint={t("edit.forms.measure.perLine")}
          value={caveats}
          rows={2}
          error={field("caveats")}
          disabled={props.disabled}
          onChange={edit(setCaveats)}
        />
        <TextArea
          id={`${id}-questions`}
          label={t("edit.forms.measure.questions")}
          hint={t("edit.forms.measure.perLine")}
          value={questions}
          rows={2}
          error={field("questions")}
          disabled={props.disabled}
          onChange={edit(setQuestions)}
        />
      </div>
    </div>
  );
}

/** A one-line field of the KPI forms: label, input, the hint or the 12px error line. */
export function TextField(props: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly max: number;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly required?: boolean;
  /** Plex Mono: an id. */
  readonly mono?: boolean;
  readonly hint?: ReactNode;
}) {
  const described =
    props.error !== undefined
      ? `${props.id}-error`
      : props.hint !== undefined
        ? `${props.id}-hint`
        : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={props.id} className={LABEL}>
        {props.label}
      </label>
      <input
        id={props.id}
        type="text"
        value={props.value}
        maxLength={props.max}
        autoComplete="off"
        spellCheck={props.mono === true ? false : undefined}
        required={props.required}
        aria-required={props.required === true ? true : undefined}
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : true}
        aria-describedby={described}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        className={fieldClass(
          props.error,
          props.mono === true ? "min-h-10 px-2.5 font-mono" : "min-h-10 px-2.5",
        )}
      />
      {props.error === undefined ? (
        props.hint !== undefined && (
          <span id={`${props.id}-hint`} className={HINT}>
            {props.hint}
          </span>
        )
      ) : (
        <FieldError id={`${props.id}-error`} text={props.error} />
      )}
    </div>
  );
}

/** A several-line field of the KPI and field forms (the description form's textarea look). */
export function TextArea(props: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly rows: number;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly max?: number;
  /** Shown, not edited (the hint says why). */
  readonly readOnly?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={props.id} className={LABEL}>
        {props.label}
      </label>
      <textarea
        id={props.id}
        rows={props.rows}
        value={props.value}
        maxLength={props.max}
        disabled={props.disabled}
        readOnly={props.readOnly}
        aria-invalid={props.error === undefined ? undefined : true}
        aria-describedby={props.error === undefined ? `${props.id}-hint` : `${props.id}-error`}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        className={fieldClass(props.error, "resize-y px-2.5 py-2 leading-5")}
      />
      {props.error === undefined ? (
        <span id={`${props.id}-hint`} className={HINT}>
          {props.hint}
        </span>
      ) : (
        <FieldError id={`${props.id}-error`} text={props.error} />
      )}
    </div>
  );
}

export const MEASURE_FORM: EditFormDefinition = {
  id: "measure",
  label: "edit.forms.measure.label",
  area: "kpis",
  Form: MeasureForm,
  fields: () => [
    "name",
    "id",
    "description",
    "unit",
    "direction",
    "target",
    "aliases",
    "caveats",
    "questions",
  ],
};
