/**
 * „Bericht vorschlagen“ (a form of the „Änderung vorschlagen“
 * panel): Name, Werkzeug (the catalog's systems, then the department's own local tools,
 * C4V-KPI-010), Kennzahlen (KPIs of any department), Empfänger (roles, external actors,
 * departments) and Rhythmus → one `addReport` in the department's folder (ADR-0022). The
 * lists are the step-link form's chips with a menu. Expert mode adds the ID field (Plex Mono).
 * Only the name is required: from the first input on, an empty name is marked.
 */
import { EDIT_LIMITS } from "@c4visual/api-contract";
import type { LandscapeKey, MeasureKey, PerformerKey } from "@c4visual/model";
import { useEffect, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocale } from "../../../i18n/use-locale";
import { linkOptions } from "../../process-edit/link-options";
import { ChipsField } from "../../process-edit/step-link-form";
import { qualifiedName, usePlainT } from "../../views/text";
import type { EditFormDefinition, EditFormProps } from "../edit-form";
import { FieldError, fieldClass, LABEL } from "../fields";
import { reportMeasures, reportOperations, reportTools, suggestedKpiId } from "./kpi";
import { TextField } from "./measure-form";

const PERFORMER_GROUPS = ["role", "actor", "department"] as const;

export function ReportForm(props: EditFormProps) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { locale } = useLocale();
  const id = useId();
  const { model, department, onOperations, technical } = props;
  const tools = useMemo(() => reportTools(model, department, locale), [model, department, locale]);
  const measureGroups = useMemo(
    () =>
      reportMeasures(model, department, locale).map((group) => ({
        heading: qualifiedName(model, group.department),
        options: group.options,
      })),
    [model, department, locale],
  );
  const recipientGroups = useMemo(() => {
    const { performers } = linkOptions(model, locale);
    return PERFORMER_GROUPS.map((group) => ({
      heading: plain(`elementKind.${group}`, { ns: "enums" }),
      options: performers.filter((option) => option.group === group),
    }));
  }, [model, locale, plain]);
  const labels = useMemo(() => {
    const known = new Map<string, string>();
    for (const group of [...measureGroups, ...recipientGroups]) {
      for (const option of group.options) known.set(option.key, option.label);
    }
    return known;
  }, [measureGroups, recipientGroups]);

  const [name, setName] = useState("");
  const [system, setSystem] = useState<LandscapeKey | undefined>(undefined);
  const [measures, setMeasures] = useState<readonly MeasureKey[]>([]);
  const [recipients, setRecipients] = useState<readonly PerformerKey[]>([]);
  const [schedule, setSchedule] = useState("");
  const [reportId, setReportId] = useState("");
  // Nothing to preview before the first input; from then on an empty name is marked.
  const [touched, setTouched] = useState(false);
  const operations = useMemo(
    () =>
      touched
        ? reportOperations({
            department,
            name,
            system,
            measures,
            recipients,
            schedule,
            ...(technical ? { id: reportId } : {}),
          })
        : [],
    [touched, department, name, system, measures, recipients, schedule, technical, reportId],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);

  const blank = name.trim() === "";
  const nameRefused = props.fieldError(0, "name");
  const nameError =
    nameRefused !== undefined && blank ? t("edit.forms.report.nameMissing") : nameRefused;
  const toolError = props.fieldError(0, "system");
  const measuresError = props.fieldError(0, "measures");
  const recipientsError = props.fieldError(0, "recipients");
  const option = (label: string, path: string) => (technical ? `${label} · ${path}` : label);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        <TextField
          id={`${id}-name`}
          label={t("edit.forms.report.name")}
          value={name}
          max={EDIT_LIMITS.name}
          required
          error={nameError}
          disabled={props.disabled}
          onChange={(value) => {
            setName(value);
            if (value.trim() !== "") setTouched(true);
          }}
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-tool`} className={LABEL}>
            {t("edit.forms.report.tool")}
          </label>
          <select
            id={`${id}-tool`}
            value={system ?? ""}
            disabled={props.disabled}
            aria-invalid={toolError === undefined ? undefined : true}
            aria-describedby={toolError === undefined ? undefined : `${id}-tool-error`}
            onChange={(event) => {
              const value = event.currentTarget.value;
              const next = [...tools.catalog, ...tools.local].find(
                (candidate) => candidate.key === value,
              )?.key;
              setSystem(next);
              if (next !== undefined) setTouched(true);
            }}
            className={fieldClass(toolError, "min-h-10 px-2.5")}
          >
            <option value="">{t("edit.forms.report.toolNone")}</option>
            {tools.catalog.length > 0 && (
              <optgroup label={t("edit.forms.report.toolCatalog")}>
                {tools.catalog.map((tool) => (
                  <option key={tool.key} value={tool.key}>
                    {option(tool.label, tool.path)}
                  </option>
                ))}
              </optgroup>
            )}
            {tools.local.length > 0 && (
              <optgroup label={t("edit.forms.report.toolLocal")}>
                {tools.local.map((tool) => (
                  <option key={tool.key} value={tool.key}>
                    {option(tool.label, tool.path)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <FieldError id={`${id}-tool-error`} text={toolError} />
        </div>
        <TextField
          id={`${id}-schedule`}
          label={t("edit.forms.report.schedule")}
          value={schedule}
          max={EDIT_LIMITS.text}
          hint={t("edit.forms.report.scheduleHint")}
          error={props.fieldError(0, "schedule")}
          disabled={props.disabled}
          onChange={(value) => {
            setSchedule(value);
            if (value.trim() !== "") setTouched(true);
          }}
        />
        {technical && (
          <TextField
            id={`${id}-id`}
            label={t("edit.forms.report.id")}
            value={reportId}
            max={EDIT_LIMITS.identifier}
            mono
            error={props.fieldError(0, "id")}
            hint={
              blank ? (
                t("edit.forms.report.idHintEmpty")
              ) : (
                <Trans
                  i18nKey="edit.forms.report.idHint"
                  values={{ id: suggestedKpiId(name, model, "report") }}
                  components={{ id: <span className="font-mono" /> }}
                />
              )
            }
            disabled={props.disabled}
            onChange={setReportId}
          />
        )}
      </div>
      <div className="flex flex-col gap-1.5" data-field="measures">
        <ChipsField
          title={t("edit.forms.report.measures")}
          keys={measures}
          groups={measureGroups}
          label={(key) => labels.get(key) ?? key}
          technical={technical}
          t={plain}
          add={t("edit.forms.report.addMeasure")}
          search={t("edit.forms.report.searchMeasures")}
          none={t("edit.forms.report.noMoreMeasures")}
          empty={t("edit.forms.report.noMeasures")}
          onChange={(keys) => {
            setMeasures(keys as MeasureKey[]);
            setTouched(true);
          }}
          disabled={props.disabled}
          invalid={measuresError !== undefined}
          describedBy={measuresError === undefined ? undefined : `${id}-measures-error`}
        />
        <FieldError id={`${id}-measures-error`} text={measuresError} />
      </div>
      <div className="flex flex-col gap-1.5" data-field="recipients">
        <ChipsField
          title={t("edit.forms.report.recipients")}
          keys={recipients}
          groups={recipientGroups}
          label={(key) => labels.get(key) ?? key}
          technical={technical}
          t={plain}
          add={t("edit.forms.report.addRecipient")}
          search={t("edit.forms.report.searchRecipients")}
          none={t("edit.forms.report.noMoreRecipients")}
          empty={t("edit.forms.report.noRecipients")}
          onChange={(keys) => {
            setRecipients(keys as PerformerKey[]);
            setTouched(true);
          }}
          disabled={props.disabled}
          invalid={recipientsError !== undefined}
          describedBy={recipientsError === undefined ? undefined : `${id}-recipients-error`}
        />
        <FieldError id={`${id}-recipients-error`} text={recipientsError} />
      </div>
    </div>
  );
}

export const REPORT_FORM: EditFormDefinition = {
  id: "report",
  label: "edit.forms.report.label",
  area: "kpis",
  Form: ReportForm,
  fields: () => ["name", "id", "system", "measures", "recipients", "schedule"],
};
