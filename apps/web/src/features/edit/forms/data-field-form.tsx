/**
 * „Feld vorschlagen / beschreiben“ (ADR-0041: a form of the „Änderung
 * vorschlagen“ panel). Daten: the groups the department maintains and the records its steps write
 * (`departmentFieldHolders`); then „Neues Feld vorschlagen“ (Name, Bedeutung, Werte, Andere Namen,
 * Hinweise → one `addField`; Expert mode adds the ID in Plex Mono) or „Vorhandenes Feld
 * beschreiben“ (Feld, then its Bedeutung, Werte, Andere Namen and Hinweise filled with what it holds
 * → one `setElementField` per changed attribute). Typ, Schlüssel, Verweis auf and the leading system
 * show read-only under „Pflegt die IT“: ADR-0041 leaves them with IT, so the form has no control for them
 * and no operation of it sets them. The server decides.
 */
import { EDIT_LIMITS } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DataKey,
  type EditOperation,
  elementsOfKind,
  type FieldKey,
  suggestId,
} from "@c4visual/model";
import type { FieldListRow } from "@c4visual/views";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useContentLocale } from "../../../i18n/use-locale";
import { dslPath, enumLabel, nameOf, qualifiedName, usePlainT } from "../../views/text";
import type { EditFormDefinition, EditFormProps } from "../edit-form";
import { choiceClass, FieldError, fieldClass, LABEL } from "../fields";
import {
  DESCRIBED_ATTRIBUTES,
  type DescribedAttribute,
  departmentFieldHolders,
  describeFieldOperations,
  describeFieldStart,
  type FieldHolder,
  holderName,
  newFieldOperations,
  roundTrips,
} from "./data-fields";
import { TextArea, TextField } from "./measure-form";

const GRID = "grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3";
const BLOCK_LABEL = "m-0 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";

/** The id the planner would derive for a new field named `name` of `object` (Expert's hint). */
export function suggestedFieldId(name: string, model: CompanyModel, object: DataKey): string {
  const taken = new Set(
    elementsOfKind(model, "field")
      .filter((field) => field.parent === object)
      .map((field) => field.id),
  );
  return suggestId(name, taken, "field");
}

export function DataFieldForm(props: EditFormProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { model, department } = props;
  const holders = useMemo(() => {
    const collator = new Intl.Collator(i18n.language);
    return departmentFieldHolders(model, department, collator.compare);
  }, [model, department, i18n.language]);
  // The data a page named, else for „Feld beschreiben“ the first with fields, else the first.
  const start =
    holders.find((holder) => holder.key === props.dataField?.holder) ??
    (props.dataField?.describe === true
      ? holders.find((holder) => holder.fields.length > 0)
      : undefined) ??
    holders[0];
  const [holderKey, setHolderKey] = useState<DataKey | undefined>(start?.key);
  // Data that went away with a newer model (a refresh): the form shows the first, afresh.
  const holder = holders.find((entry) => entry.key === holderKey) ?? holders[0];
  const [describe, setDescribe] = useState(
    props.dataField?.describe === true && (start?.fields.length ?? 0) > 0,
  );
  // No data left: nothing to send either.
  const { onOperations } = props;
  const none = holder === undefined;
  useEffect(() => {
    if (none) onOperations([]);
  }, [none, onOperations]);
  if (holder === undefined) {
    return <p className="m-0 text-[13px] text-text-3">{t("edit.forms.field.empty")}</p>;
  }
  const holderError =
    describe && holder.fields.length > 0 ? undefined : props.fieldError(0, "data");
  // „Vorhandenes Feld beschreiben“ only while the data has fields.
  const describing = describe && holder.fields.length > 0;
  const choose = (next: DataKey) => {
    setHolderKey(next);
    if ((holders.find((entry) => entry.key === next)?.fields.length ?? 0) === 0) setDescribe(false);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-data`} className={LABEL}>
          {t("edit.forms.field.data")}
        </label>
        <select
          id={`${id}-data`}
          value={holder.key}
          disabled={props.disabled}
          aria-invalid={holderError === undefined ? undefined : true}
          aria-describedby={holderError === undefined ? undefined : `${id}-data-error`}
          onChange={(event) => choose(event.currentTarget.value as DataKey)}
          className={fieldClass(holderError, "min-h-10 px-2.5")}
        >
          {(["masterData", "transactionData"] as const).map((kind) => {
            const options = holders.filter((entry) => entry.kind === kind);
            if (options.length === 0) return null;
            return (
              <optgroup key={kind} label={t(`edit.forms.field.${kind}`)}>
                {options.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {props.technical
                      ? `${holderName(model, entry.key)} · ${dslPath(entry.key)}`
                      : holderName(model, entry.key)}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
        <FieldError id={`${id}-data-error`} text={holderError} />
      </div>
      <div
        role="radiogroup"
        aria-label={t("edit.forms.field.mode")}
        className="flex flex-wrap gap-2"
      >
        {([false, true] as const).map((value) => {
          const unavailable = value && holder.fields.length === 0;
          return (
            <label
              key={String(value)}
              className={choiceClass(describing === value)}
              aria-disabled={unavailable ? true : undefined}
            >
              <input
                type="radio"
                name={`${id}-mode`}
                value={value ? "describe" : "new"}
                checked={describing === value}
                disabled={props.disabled || unavailable}
                onChange={() => setDescribe(value)}
                className="sr-only"
              />
              {t(value ? "edit.forms.field.modeDescribe" : "edit.forms.field.modeNew")}
            </label>
          );
        })}
      </div>
      {holder.fields.length === 0 && (
        <p className="m-0 text-text-muted text-xs leading-[18px]">
          {t("edit.forms.field.noFields")}
        </p>
      )}
      {describing ? (
        <DescribeField key={holder.key} {...props} holder={holder} />
      ) : (
        <NewField key={holder.key} {...props} holder={holder} />
      )}
    </div>
  );
}

type HolderProps = EditFormProps & { readonly holder: FieldHolder };

/** „Neues Feld vorschlagen“: one `addField` on the holder, from the first input on. */
function NewField(props: HolderProps) {
  const { t } = useTranslation();
  const id = useId();
  const { holder, onOperations, technical, model } = props;
  const [name, setName] = useState("");
  const [fieldId, setFieldId] = useState("");
  const [meaning, setMeaning] = useState("");
  const [values, setValues] = useState("");
  const [aliases, setAliases] = useState("");
  const [caveats, setCaveats] = useState("");
  // Nothing to preview before the first input; from then on an empty name is marked.
  const [touched, setTouched] = useState(false);
  const operations = useMemo(
    () =>
      touched
        ? newFieldOperations({
            holder: holder.key,
            name,
            meaning,
            values,
            aliases,
            caveats,
            ...(technical ? { id: fieldId } : {}),
          })
        : [],
    [touched, holder.key, name, meaning, values, aliases, caveats, technical, fieldId],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    if (value.trim() !== "") setTouched(true);
  };
  const blank = name.trim() === "";
  const nameRefused = props.fieldError(0, "name");
  const nameError =
    nameRefused !== undefined && blank ? t("edit.forms.field.nameMissing") : nameRefused;
  const field = (key: string) => props.fieldError(0, key);
  return (
    <>
      <div className={GRID}>
        <TextField
          id={`${id}-name`}
          label={t("edit.forms.field.name")}
          value={name}
          max={EDIT_LIMITS.name}
          required
          error={nameError}
          disabled={props.disabled}
          onChange={edit(setName)}
        />
        {technical && (
          <TextField
            id={`${id}-id`}
            label={t("edit.forms.field.id")}
            value={fieldId}
            max={EDIT_LIMITS.identifier}
            mono
            error={field("id")}
            hint={
              blank ? (
                t("edit.forms.field.idHintEmpty")
              ) : (
                <Trans
                  i18nKey="edit.forms.field.idHint"
                  values={{ id: suggestedFieldId(name, model, holder.object) }}
                  components={{ id: <span className="font-mono" /> }}
                />
              )
            }
            disabled={props.disabled}
            onChange={setFieldId}
          />
        )}
      </div>
      <DescriptionFields
        id={id}
        texts={{ description: meaning, values, aliases, caveats }}
        onChange={{
          description: edit(setMeaning),
          values: edit(setValues),
          aliases: edit(setAliases),
          caveats: edit(setCaveats),
        }}
        error={(attribute) => field(attribute)}
        disabled={props.disabled}
      />
      <ItFacts model={model} holder={holder} />
    </>
  );
}

const NO_TEXTS = { meaning: "", values: "", aliases: "", caveats: "" };

/**
 * „Vorhandenes Feld beschreiben“: the field (select), then its texts as it holds them; each changed
 * attribute is one `setElementField`.
 */
function DescribeField(props: HolderProps) {
  const { t } = useTranslation();
  const id = useId();
  const { holder, onOperations, model } = props;
  const [fieldKey, setFieldKey] = useState<FieldKey | undefined>(holder.fields[0]?.field);
  const row = holder.fields.find((entry) => entry.field === fieldKey) ?? holder.fields[0];
  // The field as the texts were filled from it: the operations compare with that, so a newer
  // model (a commit elsewhere, a refetch) never turns the texts into a change back.
  const [seed, setSeed] = useState(row);
  const [texts, setTexts] = useState(() =>
    row === undefined ? NO_TEXTS : describeFieldStart(row),
  );
  // The field the texts belong to went away with a newer model (a refresh): the form starts
  // afresh on the field it shows, so it never shows one field and sends an edit of another.
  if (seed?.field !== row?.field) {
    setFieldKey(row?.field);
    setSeed(row);
    setTexts(row === undefined ? NO_TEXTS : describeFieldStart(row));
  }
  const described = useMemo(
    () => (seed === undefined ? [] : describeFieldOperations({ field: seed, ...texts })),
    [seed, texts],
  );
  const operations = useMemo<EditOperation[]>(
    () => described.map((entry) => entry.operation),
    [described],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);
  if (row === undefined) return null;
  const indexOf = (attribute: DescribedAttribute) =>
    described.findIndex((entry) => entry.attribute === attribute);
  const error = (attribute: DescribedAttribute) => {
    const index = indexOf(attribute);
    return index < 0 ? undefined : props.fieldError(index, attribute);
  };
  const fieldError = described.length === 0 ? undefined : props.fieldError(0, "element");
  const set = (key: keyof typeof texts) => (value: string) =>
    setTexts((current) => ({ ...current, [key]: value }));
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-field`} className={LABEL}>
          {t("edit.forms.field.field")}
        </label>
        <select
          id={`${id}-field`}
          value={row.field}
          disabled={props.disabled}
          aria-invalid={fieldError === undefined ? undefined : true}
          aria-describedby={fieldError === undefined ? undefined : `${id}-field-error`}
          onChange={(event) => {
            const next = holder.fields.find((entry) => entry.field === event.currentTarget.value);
            if (next === undefined) return;
            setFieldKey(next.field);
            setSeed(next);
            setTexts(describeFieldStart(next));
          }}
          className={fieldClass(fieldError, "min-h-10 px-2.5")}
        >
          {holder.fields.map((entry) => (
            <option key={entry.field} value={entry.field}>
              {props.technical ? `${entry.name} · ${dslPath(entry.field)}` : entry.name}
            </option>
          ))}
        </select>
        <FieldError id={`${id}-field-error`} text={fieldError} />
      </div>
      <DescriptionFields
        id={id}
        readOnly={(attribute) => seed !== undefined && !roundTrips(seed, attribute)}
        texts={{
          description: texts.meaning,
          values: texts.values,
          aliases: texts.aliases,
          caveats: texts.caveats,
        }}
        onChange={{
          description: set("meaning"),
          values: set("values"),
          aliases: set("aliases"),
          caveats: set("caveats"),
        }}
        error={error}
        disabled={props.disabled}
      />
      <ItFacts model={model} holder={holder} row={row} />
    </>
  );
}

/** Bedeutung, Werte, Andere Namen and Hinweise: what a key user describes. */
function DescriptionFields(props: {
  readonly id: string;
  readonly texts: Readonly<Record<DescribedAttribute, string>>;
  readonly onChange: Readonly<Record<DescribedAttribute, (value: string) => void>>;
  readonly error: (attribute: DescribedAttribute) => string | undefined;
  readonly disabled: boolean;
  /** An attribute the form cannot show as the field holds it (`roundTrips`): read-only, with why. */
  readonly readOnly?: (attribute: DescribedAttribute) => boolean;
}) {
  const { t } = useTranslation();
  const { id, texts, onChange, error } = props;
  const readOnly = (attribute: DescribedAttribute) => props.readOnly?.(attribute) === true;
  const hint = (attribute: DescribedAttribute, text: string) =>
    readOnly(attribute) ? t("edit.forms.field.notEditable") : text;
  return (
    <>
      <TextArea
        id={`${id}-meaning`}
        label={t("edit.forms.field.meaning")}
        hint={t("edit.forms.field.meaningHint")}
        value={texts.description}
        max={EDIT_LIMITS.description}
        rows={3}
        error={error("description")}
        disabled={props.disabled}
        onChange={onChange.description}
      />
      <TextArea
        id={`${id}-values`}
        label={t("edit.forms.field.values")}
        hint={hint("values", t("edit.forms.field.valuesHint"))}
        readOnly={readOnly("values")}
        value={texts.values}
        rows={3}
        error={error("values")}
        disabled={props.disabled}
        onChange={onChange.values}
      />
      <div className={GRID}>
        <TextArea
          id={`${id}-aliases`}
          label={t("edit.forms.field.aliases")}
          hint={hint("aliases", t("edit.forms.field.perLine"))}
          readOnly={readOnly("aliases")}
          value={texts.aliases}
          rows={2}
          error={error("aliases")}
          disabled={props.disabled}
          onChange={onChange.aliases}
        />
        <TextArea
          id={`${id}-caveats`}
          label={t("edit.forms.field.caveats")}
          hint={hint("caveats", t("edit.forms.field.perLine"))}
          readOnly={readOnly("caveats")}
          value={texts.caveats}
          rows={2}
          error={error("caveats")}
          disabled={props.disabled}
          onChange={onChange.caveats}
        />
      </div>
    </>
  );
}

/**
 * „Pflegt die IT“: what stays with IT, as text, never a control: a described field's Typ,
 * Schlüssel and Verweis auf, and the holder's leading system (a record: where it is created).
 */
function ItFacts(props: {
  readonly model: CompanyModel;
  readonly holder: FieldHolder;
  readonly row?: FieldListRow;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const content = useContentLocale();
  const { model, holder, row } = props;
  const unset = t("edit.forms.field.unset");
  const leading = holder.leading.map((key) => qualifiedName(model, key)).join(", ");
  return (
    <div
      className="flex flex-col gap-2 rounded-lg bg-surface-subtle p-3 text-[13px]"
      data-it-facts=""
    >
      <h3 className={BLOCK_LABEL}>{t("edit.forms.field.it")}</h3>
      <dl className="m-0 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-2.5 gap-y-1">
        {row !== undefined && (
          <>
            <ItFact name="type" label={t("edit.forms.field.type")}>
              {row.type === undefined ? unset : enumLabel(plain, "fieldType", row.type)}
            </ItFact>
            <ItFact name="key" label={t("edit.forms.field.key")}>
              {t(row.key ? "edit.forms.field.keyYes" : "edit.forms.field.keyNo")}
            </ItFact>
            <ItFact name="references" label={t("edit.forms.field.references")}>
              {row.references === undefined ? (
                unset
              ) : (
                <span lang={content}>{nameOf(model, row.references)}</span>
              )}
            </ItFact>
          </>
        )}
        <ItFact
          name="leading"
          label={t(
            holder.kind === "transactionData"
              ? "edit.forms.field.origin"
              : "edit.forms.field.leading",
          )}
        >
          {leading === "" ? unset : <span lang={content}>{leading}</span>}
        </ItFact>
      </dl>
      <p className="m-0 text-text-3 leading-[19px]">{t("edit.forms.field.itNote")}</p>
    </div>
  );
}

function ItFact(props: {
  readonly name: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="contents" data-fact={props.name}>
      <dt className="text-text-muted">{props.label}</dt>
      <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{props.children}</dd>
    </div>
  );
}

export const DATA_FIELD_FORM: EditFormDefinition = {
  id: "field",
  label: "edit.forms.field.label",
  Form: DataFieldForm,
  fields: (operation) =>
    operation.op === "addField"
      ? ["data", "name", "id", "description", "values", "aliases", "caveats"]
      : operation.op === "setElementField"
        ? [
            "element",
            ...DESCRIBED_ATTRIBUTES.filter((attribute) => operation[attribute] !== undefined),
          ]
        : [],
};
