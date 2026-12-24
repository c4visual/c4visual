/**
 * "Pflege ändern" (ADR-0026; docs/design/README.md "Editing in Mein Bereich", the `EditSections`
 * design): a check list, one row per Stammdaten group the department maintains (checkbox, "Objekt
 * · Gruppe", a 12px line with the leading system and "danach: keine Abteilung" when unchecking
 * leaves none) and "Gruppe hinzufügen", a menu of the catalog's groups by object, each with
 * "gepflegt von …", under its search field "Gruppe suchen …". Every box that differs from the group's `maintainedBy` is one
 * `setMaintainedBy`; all of them go as one proposal.
 */
import type { CompanyModel, DataKey } from "@c4visual/model";
import { PlusIcon } from "lucide-react";
import { Fragment, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { usePickerSearch } from "../../../components/ui/dropdown-menu-search";
import { useLocale } from "../../../i18n/use-locale";
import { cn } from "../../../lib/utils";
import type { MasterDataGroup } from "../../my-area/my-area-data";
import { dslPath, nameOf, qualifiedName } from "../../views/text";
import type { EditFormProps } from "../edit-form";
import { FieldError } from "../fields";
import type { SectionForm } from "../section-edit";
import {
  addableSections,
  leavesNoDepartment,
  maintainableGroups,
  maintainedKeys,
  maintenanceOperations,
} from "./maintenance";

const PATH = "font-mono text-text-muted text-xs";
const MENU_HEADING = "font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";

export function MaintenanceForm(props: EditFormProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { model, department, onOperations, technical } = props;
  const groups = useMemo(() => maintainableGroups(model, department), [model, department]);
  const [listed, setListed] = useState<readonly DataKey[]>(() =>
    maintainedKeys(groups, department),
  );
  // What the department maintained when the list was filled: the boxes compare with that, not
  // with a newer model's, so an untouched box never changes anything back.
  const [maintained] = useState<ReadonlySet<DataKey>>(() => new Set(listed));
  const [checked, setChecked] = useState<ReadonlySet<DataKey>>(maintained);
  const operations = useMemo(
    () => maintenanceOperations(groups, department, listed, checked, maintained),
    [groups, department, listed, checked, maintained],
  );
  useEffect(() => onOperations(operations), [operations, onOperations]);

  const byKey = new Map(groups.map((entry) => [entry.group.key as string, entry]));
  const rows = listed.flatMap((key) => {
    const entry = byKey.get(key);
    return entry === undefined ? [] : [entry];
  });
  const groupName = (entry: MasterDataGroup) =>
    entry.group === entry.object ? t("edit.forms.maintenance.noGroups") : entry.group.name;

  const toggle = (key: DataKey, on: boolean) => {
    const next = new Set(checked);
    if (on) next.add(key);
    else next.delete(key);
    setChecked(next);
  };
  const add = (key: DataKey) => {
    setListed([...listed, key]);
    toggle(key, true);
  };

  return (
    <>
      <p className="m-0 text-[13px] text-text-3 leading-[19px]">
        {t("edit.forms.maintenance.question", { department: nameOf(model, department) })}
      </p>
      {rows.length > 0 && (
        <div className="flex flex-col">
          {rows.map((entry, index) => {
            const key = entry.group.key;
            const on = checked.has(key);
            const operation = operations.findIndex(
              (candidate) => candidate.op === "setMaintainedBy" && candidate.group === key,
            );
            const error = operation === -1 ? undefined : props.fieldError(operation, "group");
            const leading =
              entry.group.leadingSystems.length === 0
                ? "–"
                : entry.group.leadingSystems
                    .map((system) => qualifiedName(model, system))
                    .join(", ");
            const meta = [
              t("edit.forms.maintenance.leading", { systems: leading }),
              ...(leavesNoDepartment(entry, department, on)
                ? [t("edit.forms.maintenance.afterNone")]
                : []),
            ].join(" · ");
            const rowId = `${id}-${index}`;
            return (
              <div
                key={key}
                data-group={key}
                className="flex items-start gap-2.5 border-border border-t py-2.5"
              >
                <input
                  id={rowId}
                  type="checkbox"
                  checked={on}
                  disabled={props.disabled}
                  aria-describedby={error === undefined ? `${rowId}-meta` : `${rowId}-error`}
                  aria-invalid={error === undefined ? undefined : true}
                  onChange={(event) => toggle(key, event.currentTarget.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-accent-fill"
                />
                <div className="flex min-w-0 flex-1 flex-col text-[13px] leading-[19px]">
                  <label htmlFor={rowId} className="cursor-pointer">
                    <b>{entry.object.name}</b> · {groupName(entry)}
                    {technical && <span className={cn(PATH, "ml-2")}>{dslPath(key)}</span>}
                  </label>
                  <span id={`${rowId}-meta`} className="text-text-muted text-xs leading-[18px]">
                    {meta}
                  </span>
                  <FieldError id={`${rowId}-error`} text={error} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      <AddGroup
        model={model}
        groups={groups}
        listed={listed}
        locale={locale}
        technical={technical}
        disabled={props.disabled}
        groupName={groupName}
        onAdd={add}
      />
    </>
  );
}

/** "Gruppe hinzufügen": the groups not listed yet, by object, each with who maintains it today. */
function AddGroup(props: {
  readonly model: CompanyModel;
  readonly groups: readonly MasterDataGroup[];
  readonly listed: readonly DataKey[];
  readonly locale: string;
  readonly technical: boolean;
  readonly disabled: boolean;
  readonly groupName: (entry: MasterDataGroup) => string;
  readonly onAdd: (key: DataKey) => void;
}) {
  const { t } = useTranslation();
  const { groupName, technical } = props;
  const offered = addableSections(props.groups, props.listed, props.locale);
  const count = offered.reduce((sum, section) => sum + section.groups.length, 0);
  // The search field always, whatever the count: the `EditSections` design draws "Gruppe suchen …"
  // above the groups, not the pickers' threshold of the step links.
  const search = usePickerSearch({
    shown: count > 0,
    label: t("edit.forms.maintenance.search"),
    placeholder: t("edit.forms.maintenance.searchPlaceholder"),
  });
  const sections = offered
    .map((section) => ({
      ...section,
      groups: section.groups.filter((entry) => {
        const label = `${entry.object.name} ${groupName(entry)}`;
        return search.matches(technical ? [label, dslPath(entry.group.key)] : [label]);
      }),
    }))
    .filter((section) => section.groups.length > 0);
  const list = new Intl.ListFormat(props.locale, { type: "conjunction" });
  return (
    <span>
      <DropdownMenu onOpenChange={search.onOpenChange}>
        <DropdownMenuTrigger asChild disabled={props.disabled} {...search.triggerProps}>
          <button
            type="button"
            className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-border-control bg-surface px-2 text-[13px] text-text hover:bg-surface-subtle disabled:cursor-default disabled:opacity-50"
          >
            <PlusIcon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            {t("edit.forms.maintenance.add")}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className={cn(
            "max-w-[calc(100vw-32px)]",
            search.shown && "w-80",
            search.contentClassName,
          )}
          {...search.contentProps}
        >
          {search.list(
            count === 0 ? (
              <DropdownMenuLabel>{t("edit.forms.maintenance.noMore")}</DropdownMenuLabel>
            ) : sections.length === 0 ? (
              <DropdownMenuLabel>{t("processEdit.link.noMatch")}</DropdownMenuLabel>
            ) : (
              sections.map((section) => (
                <Fragment key={section.object?.key ?? ""}>
                  <DropdownMenuLabel className={MENU_HEADING}>
                    {section.object?.name ?? t("edit.forms.maintenance.more")}
                  </DropdownMenuLabel>
                  {section.groups.map((entry) => {
                    const by = entry.group.maintainedBy.map((key) => nameOf(props.model, key));
                    return (
                      <DropdownMenuItem
                        key={entry.group.key}
                        data-group={entry.group.key}
                        onSelect={() => props.onAdd(entry.group.key)}
                        className="flex-col items-start gap-0 leading-[19px]"
                      >
                        <span className="min-w-0 max-w-full">
                          <b>{entry.object.name}</b> · {groupName(entry)}
                          {technical && (
                            <span className={cn(PATH, "ml-2")}>{dslPath(entry.group.key)}</span>
                          )}
                        </span>
                        <span className="text-text-muted text-xs leading-[18px]">
                          {by.length === 0
                            ? t("edit.forms.maintenance.maintainedByNone")
                            : t("edit.forms.maintenance.maintainedBy", {
                                departments: list.format(by),
                              })}
                        </span>
                      </DropdownMenuItem>
                    );
                  })}
                </Fragment>
              ))
            ),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

export const MAINTENANCE_FORM: SectionForm = {
  Form: MaintenanceForm,
  fields: () => ["group"],
};
