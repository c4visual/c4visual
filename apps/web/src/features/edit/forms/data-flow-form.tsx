/**
 * "Daten fließen anders" (docs/design/README.md "Editing in Mein Bereich", the `EditPanel` design):
 * Von, Nach, Daten, "Wie kommen die Daten hinüber?" ("von Hand" / "als Datei" / "automatisch") and
 * a Name suggested as "Angebot CRM → ERP" → `addLocalInterface` (ADR-0022). Opened from a
 * Medienbruch ("Datenfluss erfassen"), Von, Nach and Daten start filled. "von Hand" documents the
 * handover but keeps the Medienbruch: the form says so once the preview shows it.
 */
import type { CompanyModel, Diagnostic } from "@c4visual/model";
import type { TFunction } from "i18next";
import { useEffect, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocale } from "../../../i18n/use-locale";
import {
  type DataOptionGroup,
  type LinkOption,
  linkOptions,
} from "../../process-edit/link-options";
import { qualifiedName } from "../../views/names";
import type { EditFormDefinition, EditFormProps } from "../edit-form";
import { choiceClass, FieldError, fieldClass, LABEL } from "../fields";
import {
  DATA_FLOW_HOWS,
  type DataFlowValue,
  dataFlowFromFinding,
  dataFlowOperations,
  keptMedienbrueche,
} from "./data-flow";

/** The operation fields the form shows. */
const FIELDS = ["source", "target", "carries", "protocol", "name"] as const;

const DATA_GROUPS: readonly DataOptionGroup[] = ["masterData", "transactionData"];
const NO_DIAGNOSTICS: readonly Diagnostic[] = [];

/**
 * The Name the form suggests until one is typed: "Angebot CRM → ERP" (data, source, target as the
 * Key-User reads them); "CRM → ERP" before the data is chosen, empty before both systems are.
 */
export function suggestedDataFlowName(
  model: CompanyModel,
  value: DataFlowValue,
  t: TFunction,
): string {
  if (value.source === undefined || value.target === undefined) return "";
  const source = qualifiedName(model, value.source);
  const target = qualifiedName(model, value.target);
  return value.data === undefined
    ? t("edit.forms.dataFlow.defaultNameSystems", { source, target })
    : t("edit.forms.dataFlow.defaultName", {
        data: qualifiedName(model, value.data),
        source,
        target,
      });
}

export function DataFlowForm(props: EditFormProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { model, department, onOperations, technical } = props;
  const options = useMemo(() => linkOptions(model, locale), [model, locale]);
  const [value, setValue] = useState<DataFlowValue>(() => dataFlowFromFinding(props.finding));
  // The suggestion follows Von, Nach and Daten until the Key-User types a name.
  const [typedName, setTypedName] = useState<string | undefined>(undefined);
  const name = typedName ?? suggestedDataFlowName(model, value, t);
  const operations = useMemo(
    () => dataFlowOperations(department, value, name),
    [department, value, name],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);

  const { preview, diagnostics = NO_DIAGNOSTICS } = props;
  const keeps =
    value.how === "manual" &&
    preview !== undefined &&
    keptMedienbrueche({ model, diagnostics, operations, preview }).length > 0;

  const error = (field: (typeof FIELDS)[number]) => props.fieldError(0, field);
  const label = (option: LinkOption<string>) =>
    technical ? `${option.label} · ${option.key}` : option.label;
  const change = (next: Partial<DataFlowValue>) => setValue((current) => ({ ...current, ...next }));

  const systemSelect = (field: "source" | "target") => {
    const fieldErrorText = error(field);
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-${field}`} className={LABEL}>
          {t(`edit.forms.dataFlow.${field}`)}
        </label>
        <select
          id={`${id}-${field}`}
          value={value[field] ?? ""}
          disabled={props.disabled}
          aria-invalid={fieldErrorText === undefined ? undefined : true}
          aria-describedby={fieldErrorText === undefined ? undefined : `${id}-${field}-error`}
          onChange={(event) => {
            const next = event.currentTarget.value;
            change({ [field]: next === "" ? undefined : next });
          }}
          className={fieldClass(fieldErrorText, "min-h-10 px-2.5")}
        >
          <option value="">{t("edit.forms.dataFlow.chooseSystem")}</option>
          {options.systems.map((option) => (
            <option key={option.key} value={option.key}>
              {label(option)}
            </option>
          ))}
        </select>
        <FieldError id={`${id}-${field}-error`} text={fieldErrorText} />
      </div>
    );
  };

  const dataError = error("carries");
  const howError = error("protocol");
  const nameError = error("name");
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        {systemSelect("source")}
        {systemSelect("target")}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-data`} className={LABEL}>
            {t("edit.forms.dataFlow.data")}
          </label>
          <select
            id={`${id}-data`}
            value={value.data ?? ""}
            disabled={props.disabled}
            aria-invalid={dataError === undefined ? undefined : true}
            aria-describedby={dataError === undefined ? undefined : `${id}-data-error`}
            onChange={(event) => {
              const next = event.currentTarget.value;
              change({ data: next === "" ? undefined : (next as DataFlowValue["data"]) });
            }}
            className={fieldClass(dataError, "min-h-10 px-2.5")}
          >
            <option value="">{t("edit.forms.dataFlow.chooseData")}</option>
            {DATA_GROUPS.map((group) => {
              const entries = options.data.filter((option) => option.group === group);
              if (entries.length === 0) return null;
              return (
                <optgroup key={group} label={t(`edit.forms.dataFlow.dataGroups.${group}`)}>
                  {entries.map((option) => (
                    <option key={option.key} value={option.key}>
                      {label(option)}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          <FieldError id={`${id}-data-error`} text={dataError} />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span id={`${id}-how`} className={LABEL}>
          {t("edit.forms.dataFlow.how")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby={`${id}-how`}
          aria-invalid={howError === undefined ? undefined : true}
          aria-describedby={howError === undefined ? undefined : `${id}-how-error`}
          className="flex flex-wrap gap-2"
        >
          {DATA_FLOW_HOWS.map((how) => (
            <label key={how} className={choiceClass(value.how === how)}>
              <input
                type="radio"
                name={`${id}-how`}
                value={how}
                checked={value.how === how}
                disabled={props.disabled}
                onChange={() => change({ how })}
                className="sr-only"
              />
              {t(`edit.forms.dataFlow.hows.${how}`)}
            </label>
          ))}
        </div>
        <FieldError id={`${id}-how-error`} text={howError} />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className={LABEL}>
          {t("edit.forms.dataFlow.name")}
        </label>
        <input
          id={`${id}-name`}
          type="text"
          value={name}
          disabled={props.disabled}
          aria-invalid={nameError === undefined ? undefined : true}
          aria-describedby={nameError === undefined ? undefined : `${id}-name-error`}
          onChange={(event) => setTypedName(event.currentTarget.value)}
          className={fieldClass(nameError, "min-h-10 px-2.5")}
        />
        <FieldError id={`${id}-name-error`} text={nameError} />
      </div>
      {keeps && (
        <p
          data-note="medienbruch-remains"
          className="m-0 rounded-lg bg-surface-subtle p-3 text-[13px] text-text-3 leading-[19px]"
        >
          <Trans i18nKey="edit.forms.dataFlow.manualNote" components={{ b: <b /> }} />
        </p>
      )}
    </div>
  );
}

export const DATA_FLOW_FORM: EditFormDefinition = {
  id: "dataFlow",
  label: "edit.forms.dataFlow.label",
  Form: DataFlowForm,
  fields: () => FIELDS,
  remains: keptMedienbrueche,
};
