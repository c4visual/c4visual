/**
 * "Wir nutzen ein Werkzeug, das fehlt" (the KeyUser design's first form): Name, Art and "Wer nutzt
 * es?" → `addLocalSystem` with the category (`external` for a partner's portal) and `usedBy`
 * (ADR-0003, ADR-0022), and the design's note that the tool is saved as a local system and shows
 * as shadow IT until IT reviews it (C4V-LOC-001). Expert mode adds the ID field (Plex Mono);
 * Key-Users never see an id, the planner derives it from the name.
 */
import { EDIT_LIMITS } from "@c4visual/api-contract";
import type { OrgKey, RoleKey } from "@c4visual/model";
import { useEffect, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocale } from "../../../i18n/use-locale";
import { newToolId } from "../../process-edit/new-tool";
import { findElement } from "../../views/names";
import type { EditFormDefinition, EditFormProps } from "../edit-form";
import { FieldError, fieldClass, LABEL } from "../fields";
import {
  LOCAL_TOOL_KINDS,
  type LocalToolKind,
  localToolOperations,
  localToolUsers,
} from "./local-tool";

const HINT = "text-text-muted text-xs leading-[18px]";

export function LocalToolForm(props: EditFormProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { model, department, onOperations, technical } = props;
  const users = useMemo(
    () => localToolUsers(model, department, locale),
    [model, department, locale],
  );
  const [name, setName] = useState("");
  // Nothing to preview until a name was typed; emptied afterwards, the field is marked.
  const [touched, setTouched] = useState(false);
  const [kind, setKind] = useState<LocalToolKind>(LOCAL_TOOL_KINDS[0].id);
  const [user, setUser] = useState<OrgKey | RoleKey | undefined>(
    users[0]?.key as OrgKey | RoleKey | undefined,
  );
  const [toolId, setToolId] = useState("");
  const operations = useMemo(
    () =>
      touched
        ? localToolOperations({
            department,
            name,
            kind,
            user,
            ...(technical ? { id: toolId } : {}),
          })
        : [],
    [touched, department, name, kind, user, technical, toolId],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);

  const blank = name.trim() === "";
  // The schema refuses an emptied name: the design's "Bitte geben Sie einen Namen ein.".
  const nameRefused = props.fieldError(0, "name");
  const nameError =
    nameRefused !== undefined && blank ? t("edit.forms.localTool.nameMissing") : nameRefused;
  const kindError = props.fieldError(0, "category");
  const userError = props.fieldError(0, "usedBy");
  const idError = props.fieldError(0, "id");
  const departmentName = findElement(model, department)?.name ?? department;
  // Informational only: equal names do not prove that two tools are the same system.
  const catalogMatch = Object.values(model.elements).find(
    (element) =>
      element.kind === "system" &&
      !element.provenance.local &&
      name.trim() !== "" &&
      element.name.trim().normalize("NFC").toLocaleLowerCase(locale) ===
        name.trim().normalize("NFC").toLocaleLowerCase(locale),
  );
  const nameDescription =
    [
      ...(nameError === undefined ? [] : [`${id}-name-error`]),
      ...(catalogMatch === undefined ? [] : [`${id}-catalog-match`]),
    ].join(" ") || undefined;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={LABEL}>
            {t("edit.forms.localTool.name")}
          </label>
          <input
            id={`${id}-name`}
            type="text"
            value={name}
            maxLength={EDIT_LIMITS.name}
            autoComplete="off"
            disabled={props.disabled}
            aria-invalid={nameError === undefined ? undefined : true}
            aria-describedby={nameDescription}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setName(next);
              if (next.trim() !== "") setTouched(true);
            }}
            className={fieldClass(nameError, "min-h-10 px-2.5")}
          />
          <FieldError id={`${id}-name-error`} text={nameError} />
          {catalogMatch !== undefined && (
            <span id={`${id}-catalog-match`} className={HINT}>
              {t("edit.forms.localTool.catalogMatch", { name: catalogMatch.name })}
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-kind`} className={LABEL}>
            {t("edit.forms.localTool.kind")}
          </label>
          <select
            id={`${id}-kind`}
            value={kind}
            disabled={props.disabled}
            aria-invalid={kindError === undefined ? undefined : true}
            aria-describedby={kindError === undefined ? undefined : `${id}-kind-error`}
            onChange={(event) => setKind(event.currentTarget.value as LocalToolKind)}
            className={fieldClass(kindError, "min-h-10 px-2.5")}
          >
            {LOCAL_TOOL_KINDS.map((option) => (
              <option key={option.id} value={option.id}>
                {t(`edit.forms.localTool.kinds.${option.id}`)}
              </option>
            ))}
          </select>
          <FieldError id={`${id}-kind-error`} text={kindError} />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-user`} className={LABEL}>
            {t("edit.forms.localTool.user")}
          </label>
          <select
            id={`${id}-user`}
            value={user ?? ""}
            disabled={props.disabled || users.length === 0}
            aria-invalid={userError === undefined ? undefined : true}
            aria-describedby={userError === undefined ? undefined : `${id}-user-error`}
            onChange={(event) => setUser(event.currentTarget.value as OrgKey | RoleKey)}
            className={fieldClass(userError, "min-h-10 px-2.5")}
          >
            {users.map((option) => (
              <option key={option.key} value={option.key}>
                {technical ? `${option.name} · ${option.key}` : option.name}
              </option>
            ))}
          </select>
          <FieldError id={`${id}-user-error`} text={userError} />
        </div>
        {technical && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-id`} className={LABEL}>
              {t("edit.forms.localTool.id")}
            </label>
            <input
              id={`${id}-id`}
              type="text"
              value={toolId}
              maxLength={EDIT_LIMITS.identifier}
              autoComplete="off"
              spellCheck={false}
              disabled={props.disabled}
              aria-invalid={idError === undefined ? undefined : true}
              aria-describedby={idError === undefined ? `${id}-id-hint` : `${id}-id-error`}
              onChange={(event) => setToolId(event.currentTarget.value)}
              className={fieldClass(idError, "min-h-10 px-2.5 font-mono")}
            />
            {idError === undefined ? (
              <span id={`${id}-id-hint`} className={HINT}>
                {blank ? (
                  t("edit.forms.localTool.idHintEmpty")
                ) : (
                  <Trans
                    i18nKey="edit.forms.localTool.idHint"
                    values={{ id: newToolId(name, model, department) }}
                    components={{ id: <span className="font-mono" /> }}
                  />
                )}
              </span>
            ) : (
              <FieldError id={`${id}-id-error`} text={idError} />
            )}
          </div>
        )}
      </div>
      <p className="m-0 rounded-lg bg-surface-subtle p-3 text-[13px] text-text-3 leading-[19px]">
        <Trans
          i18nKey="edit.forms.localTool.note"
          values={{ department: departmentName }}
          components={{ b: <b /> }}
        />
      </p>
    </div>
  );
}

export const LOCAL_TOOL_FORM: EditFormDefinition = {
  id: "localTool",
  label: "edit.forms.localTool.label",
  Form: LocalToolForm,
  fields: () => ["name", "category", "usedBy", "id"],
};
