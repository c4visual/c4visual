/**
 * "Beschreibung korrigieren": the element of the department (select) and its description
 * (textarea, filled with the current one) → `setDescription` (ADR-0022). Emptying the text removes
 * the description.
 */
import { EDIT_LIMITS } from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../../i18n/use-locale";
import { areaOfKind } from "../../../lib/areas";
import { findElement } from "../../views/names";
import { enumLabel, usePlainT } from "../../views/text";
import type { EditFormDefinition, EditFormProps } from "../edit-form";
import { FieldError, fieldClass, LABEL } from "../fields";
import { describableElements, descriptionOperations, kindKeyword } from "./description";

export function DescriptionForm(props: EditFormProps) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { locale } = useLocale();
  const id = useId();
  const { model, department, onOperations, areas } = props;
  const groups = useMemo(
    () =>
      describableElements(
        model,
        department,
        locale,
        (kind) => areas?.isOn(areaOfKind(kind)) ?? true,
      ),
    [model, department, locale, areas],
  );
  // The department itself first; a department declared in the catalog starts at its first role.
  const [element, setElement] = useState<ElementKey | undefined>(groups[0]?.elements[0]?.key);
  // The description the text was filled with: the operation compares with that, not with a newer
  // model's (a commit elsewhere, a refetch), so an untouched text never changes it back.
  const [seed, setSeed] = useState(() =>
    element === undefined ? undefined : findElement(model, element)?.description,
  );
  const [text, setText] = useState(seed ?? "");
  // The element went away with a newer model (a refresh): the form starts afresh on the first one,
  // so it never shows one element and sends an edit of another.
  if (
    element !== undefined &&
    !groups.some((group) => group.elements.some((option) => option.key === element))
  ) {
    const first = groups[0]?.elements[0]?.key;
    const description = first === undefined ? undefined : findElement(model, first)?.description;
    setElement(first);
    setSeed(description);
    setText(description ?? "");
  }
  const operations = useMemo(
    () => (element === undefined ? [] : descriptionOperations(element, seed, text)),
    [element, seed, text],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);

  const elementError = props.fieldError(0, "element");
  const textError = props.fieldError(0, "description");
  if (element === undefined) {
    return <p className="m-0 text-[13px] text-text-3">{t("edit.forms.description.empty")}</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-element`} className={LABEL}>
          {t("edit.forms.description.element")}
        </label>
        <select
          id={`${id}-element`}
          value={element}
          disabled={props.disabled}
          aria-invalid={elementError === undefined ? undefined : true}
          aria-describedby={elementError === undefined ? undefined : `${id}-element-error`}
          onChange={(event) => {
            const next = event.currentTarget.value as ElementKey;
            const description = findElement(model, next)?.description;
            setElement(next);
            setSeed(description);
            setText(description ?? "");
          }}
          className={fieldClass(elementError, "min-h-10 px-2.5")}
        >
          {groups.map((group) => (
            <optgroup
              key={group.kind}
              label={enumLabel(plain, "elementKind", kindKeyword(group.kind))}
            >
              {group.elements.map((option) => (
                <option key={option.key} value={option.key}>
                  {props.technical ? `${option.name} · ${option.key}` : option.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <FieldError id={`${id}-element-error`} text={elementError} />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-text`} className={LABEL}>
          {t("edit.forms.description.text")}
        </label>
        <textarea
          id={`${id}-text`}
          rows={4}
          maxLength={EDIT_LIMITS.description}
          value={text}
          disabled={props.disabled}
          aria-invalid={textError === undefined ? undefined : true}
          aria-describedby={textError === undefined ? `${id}-text-hint` : `${id}-text-error`}
          onChange={(event) => setText(event.currentTarget.value)}
          className={fieldClass(textError, "resize-y px-2.5 py-2 leading-5")}
        />
        {textError === undefined ? (
          <span id={`${id}-text-hint`} className="text-text-muted text-xs leading-[18px]">
            {t("edit.forms.description.hint")}
          </span>
        ) : (
          <FieldError id={`${id}-text-error`} text={textError} />
        )}
      </div>
    </div>
  );
}

export const DESCRIPTION_FORM: EditFormDefinition = {
  id: "description",
  label: "edit.forms.description.label",
  Form: DescriptionForm,
  fields: () => ["element", "description"],
};
