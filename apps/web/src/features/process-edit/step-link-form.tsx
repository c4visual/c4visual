/**
 * `StepLinkForm` (web-step-linking-panel, ProcessEdit designs): the pickers that link a process
 * step to its system and data, without DSL. System is a menu of the systems and modules (or
 * "Kein System"), "ohne IT (von Hand)" marks manual work, Liest / Schreibt are chips with × and a
 * "Daten hinzufügen" menu of the data not yet listed. Expert mode adds "Über", the interfaces the
 * step uses, as chips with "Schnittstelle hinzufügen" (web-step-linking-lanes-expert). The
 * pickers offer only the kinds the step's positions accept (`linkOptions`, spec §16). A local
 * system (shadow IT) carries the warning chip "lokal (Schatten-IT)" under the System button, and
 * with `onNewTool` the System menu ends in "Neues Werkzeug…" (web-link-new-local-tool).
 * Last comes "Beschrieben in Prozess" (`CalledProcessField`, ADR-0048, #490): the process that
 * describes the step, of any department, with the sentence on what the other fields then say.
 * `StepRoleField` is the step's Rolle: its own role, else the lane's ("· von der Lane"), with
 * "Andere Rolle", a menu of the roles, actors and departments; `PerformerMenuItems` are that
 * menu's items, which the lane's "Wer arbeitet hier?" reuses.
 *
 * Controlled and presentation only: every pick reports the `linkStep` fields it changes (lists
 * whole) and the value the form should show next; the caller applies it (the process editor to
 * its working copy at once, the journey's form for processes without BPMN on submit). Keyboard:
 * Tab reaches every control; Enter, Space or ↓ open a menu, the arrows and type-ahead move in
 * it, Enter picks, Esc closes; × buttons remove with Enter or Space. A System, data, interface
 * or role menu with more than 15 entries gets a search field at its top instead of type-ahead
 * (`usePickerSearch`; the role menus too); the process menu always has it, since it also finds a
 * process by its department. Expert mode adds the DSL paths in Plex
 * Mono.
 */
import type {
  DataKey,
  InterfaceKey,
  LandscapeKey,
  LinkStep,
  PerformerKey,
  ProcessKey,
} from "@c4visual/model";
import { PlusIcon } from "lucide-react";
import { Fragment, type ReactNode, type Ref, useId, useMemo, useRef } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import {
  type PickerSearch,
  pickerSearchShown,
  startsWithPickerQuery,
  usePickerSearch,
} from "../../components/ui/dropdown-menu-search";
import { cn } from "../../lib/utils";
import { dslPath } from "../views/names";
import { type Translate, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import type {
  DataOption,
  LinkOption,
  LinkOptions,
  PerformerOption,
  PerformerOptionGroup,
  ProcessOption,
  StepLinkValue,
} from "./link-options";

/**
 * The `linkStep` fields a pick changes: `system`, `performer` and `calls` (`null` removes them),
 * `manual`, whole lists.
 */
export type StepLinkChange = Partial<
  Pick<LinkStep, "system" | "manual" | "reads" | "writes" | "via" | "performer" | "calls">
>;

/** `value` after `change`, as the form shows it once the change applied. */
export function nextStepLinkValue(value: StepLinkValue, change: StepLinkChange): StepLinkValue {
  const { system: _system, performer: _performer, calls: _calls, ...rest } = value;
  const system = change.system === undefined ? value.system : (change.system ?? undefined);
  const performer =
    change.performer === undefined ? value.performer : (change.performer ?? undefined);
  const calls = change.calls === undefined ? value.calls : (change.calls ?? undefined);
  return {
    ...rest,
    ...(system === undefined ? {} : { system }),
    manual: change.manual ?? value.manual,
    reads: change.reads ?? value.reads,
    writes: change.writes ?? value.writes,
    via: change.via ?? value.via,
    ...(performer === undefined ? {} : { performer }),
    ...(calls === undefined ? {} : { calls }),
  };
}

/**
 * `change` with its lists in the order the step was loaded with, what is new after that: an entry
 * removed and picked again is back in its place, so the file is as it was. Their order says
 * nothing (`sameKeys`).
 */
export function inLoadedOrder(change: StepLinkChange, loaded: StepLinkValue): StepLinkChange {
  const ordered = <K extends string>(keys: readonly K[], before: readonly K[]): K[] => {
    const rank = (key: K) => (before.includes(key) ? before.indexOf(key) : before.length);
    return [...keys].sort((a, b) => rank(a) - rank(b));
  };
  return {
    ...change,
    ...(change.reads === undefined ? {} : { reads: ordered(change.reads, loaded.reads) }),
    ...(change.writes === undefined ? {} : { writes: ordered(change.writes, loaded.writes) }),
    ...(change.via === undefined ? {} : { via: ordered(change.via, loaded.via) }),
  };
}

export interface StepLinkFormProps {
  readonly value: StepLinkValue;
  /** What the pickers offer: `linkOptions(model, locale)`. */
  readonly options: LinkOptions;
  /** A pick: the fields it changes and the value to show next (`nextStepLinkValue`). */
  readonly onChange: (change: StepLinkChange, next: StepLinkValue) => void;
  /** Expert mode: DSL paths beside the names. */
  readonly technical?: boolean;
  /** The System field's button, e.g. to move focus there (the unlinked-task navigation). */
  readonly systemRef?: Ref<HTMLButtonElement>;
  /**
   * "Neues Werkzeug…" at the end of the System menu (web-link-new-local-tool): the caller asks
   * for the tool's name and applies `addLocalSystem` with the link. Without it, no such item.
   */
  readonly onNewTool?: () => void;
  /**
   * A field between System and Liest: the journey's form puts its Rolle there (the
   * `ProcessEntry` design's order: System, Rolle, liest, schreibt).
   */
  readonly afterSystem?: ReactNode;
}

/** Value used by the System menu for "Kein System". */
const NO_SYSTEM = "";

export function StepLinkForm(props: StepLinkFormProps) {
  const { value, options, technical = false } = props;
  const t = usePlainT();
  const labels = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of [...options.systems, ...options.data, ...options.interfaces]) {
      map.set(option.key, option.label);
    }
    return map;
  }, [options]);
  const label = (key: string) => labels.get(key) ?? dslPath(key);
  const change = (fields: StepLinkChange) =>
    props.onChange(fields, nextStepLinkValue(value, fields));

  return (
    <>
      <SystemField
        value={value}
        options={options.systems}
        label={label}
        technical={technical}
        t={t}
        systemRef={props.systemRef}
        onNewTool={props.onNewTool}
        onChange={change}
      />
      {props.afterSystem}
      <DataField
        title={t("processEdit.link.reads")}
        keys={value.reads}
        options={options.data}
        label={label}
        technical={technical}
        t={t}
        onChange={(reads) => change({ reads })}
      />
      <DataField
        title={t("processEdit.link.writes")}
        keys={value.writes}
        options={options.data}
        label={label}
        technical={technical}
        t={t}
        onChange={(writes) => change({ writes })}
      />
      {technical && (
        <ChipsField
          title={t("processEdit.link.via")}
          keys={value.via}
          groups={[{ options: options.interfaces }]}
          label={label}
          technical={technical}
          t={t}
          add={t("processEdit.link.addInterface")}
          search={t("processEdit.link.searchInterfaces")}
          empty={t("processEdit.link.noInterface")}
          none={t("processEdit.link.noMoreInterfaces")}
          onChange={(via) => change({ via: via as InterfaceKey[] })}
        />
      )}
      <CalledProcessField
        calls={value.calls}
        options={options.processes}
        technical={technical}
        t={t}
        onChange={change}
      />
    </>
  );
}

const FIELD_LABEL = "font-medium text-[13px] leading-[19px]";
const PATH = "font-mono text-text-muted text-xs";

function SystemField(props: {
  readonly value: StepLinkValue;
  readonly options: readonly LinkOption<LandscapeKey>[];
  readonly label: (key: string) => string;
  readonly technical: boolean;
  readonly t: Translate;
  readonly systemRef: Ref<HTMLButtonElement> | undefined;
  readonly onNewTool: (() => void) | undefined;
  readonly onChange: (change: StepLinkChange) => void;
}) {
  const { value, t, technical } = props;
  const id = useId();
  const system = value.system;
  const noSystem = t("processEdit.link.noSystem");
  // "Kein System" and the options.
  const search = usePickerSearch({
    shown: pickerSearchShown(props.options.length + 1),
    label: t("processEdit.link.searchSystems"),
    placeholder: t("processEdit.link.searchPlaceholder"),
  });
  const local =
    system !== undefined && props.options.some((option) => option.key === system && option.local);
  return (
    <div className="flex flex-col gap-1.5">
      <label id={`${id}-label`} htmlFor={`${id}-system`} className={FIELD_LABEL}>
        {t("processEdit.link.system")}
      </label>
      <DropdownMenu onOpenChange={search.onOpenChange}>
        <DropdownMenuTrigger asChild disabled={value.manual}>
          <button
            ref={props.systemRef}
            type="button"
            id={`${id}-system`}
            aria-labelledby={`${id}-label ${id}-value`}
            className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-border-input bg-surface px-2.5 text-left text-sm text-text disabled:cursor-default disabled:opacity-50"
          >
            <span
              id={`${id}-value`}
              className={
                system === undefined
                  ? "min-w-0 flex-1 truncate text-text-muted"
                  : "min-w-0 flex-1 truncate"
              }
            >
              {system === undefined
                ? t(
                    value.manual
                      ? "processEdit.link.manualSystem"
                      : "processEdit.link.chooseSystem",
                  )
                : props.label(system)}
            </span>
            {props.technical && system !== undefined && (
              <span className={PATH}>{dslPath(system)}</span>
            )}
            <span aria-hidden="true" className="text-text-muted">
              ▾
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className={cn(
            "w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-32px)]",
            search.contentClassName,
          )}
          {...search.contentProps}
        >
          <SystemMenuItems
            search={search}
            options={props.options}
            system={system}
            noSystem={noSystem}
            technical={technical}
            t={t}
            onNewTool={props.onNewTool}
            onChange={props.onChange}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {local && (
        <span className="flex flex-wrap gap-1.5">
          <Chip tone="warning" className="py-0.5">
            {t("processEdit.link.local")}
          </Chip>
        </span>
      )}
      <label className="inline-flex min-h-6 cursor-pointer items-center gap-2 self-start text-[13px] text-text">
        <input
          type="checkbox"
          checked={value.manual}
          onChange={(event) =>
            props.onChange(
              event.currentTarget.checked ? { manual: true, system: null } : { manual: false },
            )
          }
          className="size-4 shrink-0 accent-accent-fill"
        />
        {t("processEdit.link.manual")}
      </label>
    </div>
  );
}

/**
 * The System menu's items, filtered by its search. A component of its own: Radix mounts the
 * menu's content only while it is open, so the items are built only then, not on every render of
 * the panel.
 */
function SystemMenuItems(props: {
  readonly search: PickerSearch;
  readonly options: readonly LinkOption<LandscapeKey>[];
  readonly system: LandscapeKey | undefined;
  readonly noSystem: string;
  readonly technical: boolean;
  readonly t: Translate;
  readonly onNewTool: (() => void) | undefined;
  readonly onChange: (change: StepLinkChange) => void;
}) {
  const { search, system, noSystem, t } = props;
  const texts = (option: LinkOption<string>) =>
    props.technical ? [option.label, option.path] : [option.label];
  const showNoSystem = search.matches([noSystem]);
  const shown = props.options.filter((option) => search.matches(texts(option)));
  return search.list(
    <>
      {!showNoSystem && shown.length === 0 && (
        <DropdownMenuLabel>{t("processEdit.link.noMatch")}</DropdownMenuLabel>
      )}
      <DropdownMenuRadioGroup
        value={system ?? NO_SYSTEM}
        onValueChange={(key) =>
          props.onChange({ system: key === NO_SYSTEM ? null : (key as LandscapeKey) })
        }
      >
        {showNoSystem && (
          <DropdownMenuRadioItem value={NO_SYSTEM} className="text-text-2">
            {noSystem}
          </DropdownMenuRadioItem>
        )}
        {shown.map((option) => (
          <DropdownMenuRadioItem key={option.key} value={option.key}>
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {props.technical && <span className={PATH}>{option.path}</span>}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {props.onNewTool !== undefined && (
        <>
          <DropdownMenuSeparator />
          {/* Shown whatever the search query, never picked by its Enter. */}
          <DropdownMenuItem data-picker-extra="" onSelect={props.onNewTool}>
            <PlusIcon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            {t("processEdit.newTool.menu")}
          </DropdownMenuItem>
        </>
      )}
    </>,
  );
}

/** Value used by the process menu for "Kein Prozess". */
const NO_PROCESS = "";

/**
 * "Beschrieben in Prozess" (`calls`, ADR-0048): the process that describes the step in full, a
 * menu of every active process under its department, "Kein Prozess" first (while searching last,
 * see `CalledProcessMenuItems`). The sentence below it always stands: the step keeps its own
 * system, data and role. An archived process is not offered; one the step names already shows its
 * name and "Archiviert".
 */
function CalledProcessField(props: {
  readonly calls: ProcessKey | undefined;
  readonly options: readonly ProcessOption[];
  readonly technical: boolean;
  readonly t: Translate;
  readonly onChange: (change: StepLinkChange) => void;
}) {
  const { calls, t, technical } = props;
  const id = useId();
  const called = props.options.find((option) => option.key === calls);
  const search = usePickerSearch({
    shown: true,
    label: t("processEdit.link.searchProcesses"),
    placeholder: t("processEdit.link.searchPlaceholder"),
  });
  return (
    <div className="flex flex-col gap-1.5" data-called-process-field="">
      <label id={`${id}-label`} htmlFor={`${id}-process`} className={FIELD_LABEL}>
        {t("processEdit.link.calls")}
      </label>
      <DropdownMenu onOpenChange={search.onOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            id={`${id}-process`}
            aria-labelledby={`${id}-label ${id}-value`}
            aria-describedby={`${id}-hint`}
            className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-border-input bg-surface px-2.5 text-left text-sm text-text"
          >
            <span
              id={`${id}-value`}
              className={
                calls === undefined
                  ? "min-w-0 flex-1 truncate text-text-muted"
                  : "min-w-0 flex-1 truncate"
              }
            >
              {calls === undefined
                ? t("processEdit.link.chooseProcess")
                : called === undefined
                  ? dslPath(calls)
                  : `${called.label} · ${called.departmentName}`}
            </span>
            {technical && called !== undefined && <span className={PATH}>{called.path}</span>}
            <span aria-hidden="true" className="text-text-muted">
              ▾
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className={cn(
            "w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-32px)]",
            search.contentClassName,
          )}
          {...search.contentProps}
        >
          <CalledProcessMenuItems
            search={search}
            options={props.options}
            calls={calls}
            technical={technical}
            t={t}
            onChange={props.onChange}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {called?.archived === true && (
        <span className="flex flex-wrap gap-1.5">
          <Chip tone="warning" className="py-0.5">
            {t("explore.processes.archived.chip")}
          </Chip>
        </span>
      )}
      <p id={`${id}-hint`} className="m-0 text-text-muted text-xs leading-[18px]">
        {t("processEdit.link.callsHint")}
      </p>
    </div>
  );
}

/**
 * The process menu's items: built only while the menu is open (`SystemMenuItems`). Enter in the
 * search picks the first entry, so "Kein Prozess" never stands before a match and shows only for
 * a query it begins with: "pro" or "ein" looks for a process and must not clear the link.
 */
function CalledProcessMenuItems(props: {
  readonly search: PickerSearch;
  /** Sorted by department (`linkOptions`); the archived ones are left out here. */
  readonly options: readonly ProcessOption[];
  readonly calls: ProcessKey | undefined;
  readonly technical: boolean;
  readonly t: Translate;
  readonly onChange: (change: StepLinkChange) => void;
}) {
  const { search, t } = props;
  const none = t("processEdit.link.noProcess");
  const searching = search.query !== "";
  const showNone = !searching || startsWithPickerQuery(none, search.query);
  const groups = new Map<string, ProcessOption[]>();
  for (const option of props.options) {
    if (option.archived === true) continue;
    const texts = [option.label, option.departmentName];
    if (!search.matches(props.technical ? [...texts, option.path] : texts)) continue;
    groups.set(option.department, [...(groups.get(option.department) ?? []), option]);
  }
  const noneItem = showNone && (
    <DropdownMenuRadioItem value={NO_PROCESS} className="text-text-2">
      {none}
    </DropdownMenuRadioItem>
  );
  return search.list(
    <>
      {!showNone && groups.size === 0 && (
        <DropdownMenuLabel>{t("processEdit.link.noMatch")}</DropdownMenuLabel>
      )}
      <DropdownMenuRadioGroup
        value={props.calls ?? NO_PROCESS}
        onValueChange={(key) => {
          // Radix also reports the checked item. "Kein Prozess" on a task without a step would
          // write an empty one, which counts as mapped.
          if (key === (props.calls ?? NO_PROCESS)) return;
          props.onChange({ calls: key === NO_PROCESS ? null : (key as ProcessKey) });
        }}
      >
        {!searching && noneItem}
        {[...groups].map(([department, options]) => (
          <Fragment key={department}>
            <DropdownMenuLabel className={MENU_HEADING}>
              {options[0]?.departmentName}
            </DropdownMenuLabel>
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.key} value={option.key}>
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {props.technical && <span className={PATH}>{option.path}</span>}
              </DropdownMenuRadioItem>
            ))}
          </Fragment>
        ))}
        {searching && showNone && groups.size > 0 && <DropdownMenuSeparator />}
        {searching && noneItem}
      </DropdownMenuRadioGroup>
    </>,
  );
}

function DataField(props: {
  readonly title: string;
  readonly keys: readonly DataKey[];
  readonly options: readonly DataOption[];
  readonly label: (key: string) => string;
  readonly technical: boolean;
  readonly t: Translate;
  readonly onChange: (keys: readonly DataKey[]) => void;
}) {
  const { t } = props;
  const groups = (["masterData", "transactionData"] as const).map((group) => ({
    heading: t(`elementKind.${group}`, { ns: "enums" }),
    options: props.options.filter((option) => option.group === group),
  }));
  return (
    <ChipsField
      title={props.title}
      keys={props.keys}
      groups={groups}
      label={props.label}
      technical={props.technical}
      t={t}
      add={t("processEdit.link.addData")}
      search={t("processEdit.link.searchData")}
      none={t("processEdit.link.noMoreData")}
      onChange={(keys) => props.onChange(keys as DataKey[])}
    />
  );
}

export interface ChipsGroup {
  readonly heading?: string;
  readonly options: readonly LinkOption<string>[];
}

/**
 * A list field: chips with × and a menu of the options not listed yet, under their headings.
 * `empty` stands in place of the chips while nothing is listed ("keine Schnittstelle").
 */
export function ChipsField(props: {
  readonly title: string;
  readonly keys: readonly string[];
  readonly groups: readonly ChipsGroup[];
  readonly label: (key: string) => string;
  readonly technical: boolean;
  readonly t: Translate;
  /** The add button. */
  readonly add: string;
  /** The search field's name, for a menu with more than 15 entries. */
  readonly search: string;
  /** The menu's text while every option is listed. */
  readonly none: string;
  readonly empty?: string;
  /** While the form is sent: no chip can be removed and the menu does not open. */
  readonly disabled?: boolean;
  readonly onChange: (keys: readonly string[]) => void;
  /** The field is refused: `aria-invalid` on the group, the line under it by `describedBy`. */
  readonly invalid?: boolean;
  /** The id of the field's error line. */
  readonly describedBy?: string | undefined;
}) {
  const { keys, t } = props;
  const disabled = props.disabled === true;
  const id = useId();
  const add = useRef<HTMLButtonElement>(null);
  const listed = new Set<string>(keys);
  const offered = props.groups
    .map((group) => ({
      ...group,
      options: group.options.filter((option) => !listed.has(option.key)),
    }))
    .filter(({ options }) => options.length > 0);
  const search = usePickerSearch({
    shown: pickerSearchShown(offered.reduce((sum, group) => sum + group.options.length, 0)),
    label: props.search,
    placeholder: t("processEdit.link.searchPlaceholder"),
  });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of chips and a menu button, not a form fieldset
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-invalid={props.invalid === true ? true : undefined}
      aria-describedby={props.describedBy}
      className="flex flex-col gap-1.5"
    >
      <span id={`${id}-label`} className={FIELD_LABEL}>
        {props.title}
      </span>
      <div
        className={cn(
          "flex flex-wrap items-center",
          props.empty === undefined ? "gap-1.5" : "gap-x-2 gap-y-1.5",
        )}
      >
        {keys.length === 0 && props.empty !== undefined && (
          <span className="text-[13px] text-text-2">{props.empty}</span>
        )}
        {keys.map((key) => {
          const name = props.label(key);
          return (
            <span
              key={key}
              className="inline-flex min-h-7 items-center gap-1.5 rounded bg-track py-0 pr-1 pl-2 text-[13px] text-text-2"
            >
              {name}
              {props.technical && <span className={PATH}>{dslPath(key)}</span>}
              <button
                type="button"
                aria-label={t("processEdit.link.remove", { name })}
                disabled={disabled}
                onClick={() => {
                  props.onChange(keys.filter((other) => other !== key));
                  // The chip goes; keyboard focus stays in the field.
                  add.current?.focus();
                }}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-sm text-text-2 hover:bg-surface-subtle disabled:cursor-default disabled:opacity-50"
              >
                ×
              </button>
            </span>
          );
        })}
        <DropdownMenu onOpenChange={search.onOpenChange}>
          <DropdownMenuTrigger asChild>
            <button
              ref={add}
              type="button"
              disabled={disabled}
              aria-describedby={
                props.describedBy === undefined ? `${id}-label` : `${id}-label ${props.describedBy}`
              }
              className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-border-control bg-surface px-2 text-[13px] text-text hover:bg-surface-subtle disabled:cursor-default disabled:opacity-50"
            >
              <PlusIcon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              {props.add}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            // With the search field the menu keeps its width while the list narrows.
            className={cn(
              "max-w-[calc(100vw-32px)]",
              search.shown && "w-80",
              search.contentClassName,
            )}
            {...search.contentProps}
          >
            <ChipsMenuItems
              search={search}
              offered={offered}
              keys={keys}
              technical={props.technical}
              none={props.none}
              t={t}
              onChange={props.onChange}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

/** A list field's menu items: built only while the menu is open (`SystemMenuItems`). */
function ChipsMenuItems(props: {
  readonly search: PickerSearch;
  /** The groups with the options not listed yet, none empty. */
  readonly offered: readonly ChipsGroup[];
  readonly keys: readonly string[];
  readonly technical: boolean;
  readonly none: string;
  readonly t: Translate;
  readonly onChange: (keys: readonly string[]) => void;
}) {
  const { search, keys, t } = props;
  const groups = props.offered
    .map((group) => ({
      ...group,
      options: group.options.filter((option) =>
        search.matches(props.technical ? [option.label, option.path] : [option.label]),
      ),
    }))
    .filter(({ options }) => options.length > 0);
  return search.list(
    props.offered.length === 0 ? (
      <DropdownMenuLabel>{props.none}</DropdownMenuLabel>
    ) : groups.length === 0 ? (
      <DropdownMenuLabel>{t("processEdit.link.noMatch")}</DropdownMenuLabel>
    ) : (
      groups.map(({ heading, options }) => (
        <Fragment key={heading ?? ""}>
          {heading !== undefined && (
            <DropdownMenuLabel className={MENU_HEADING}>{heading}</DropdownMenuLabel>
          )}
          {options.map((option) => (
            <DropdownMenuItem
              key={option.key}
              onSelect={() => props.onChange([...keys, option.key])}
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {props.technical && <span className={PATH}>{option.path}</span>}
            </DropdownMenuItem>
          ))}
        </Fragment>
      ))
    ),
  );
}

const MENU_HEADING = "font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";

/** The headings of the performer menus, in their order. */
const PERFORMER_GROUPS: readonly PerformerOptionGroup[] = ["role", "actor", "department"];

/** Value of the performer menus' first item: no role of its own (for a lane: none). */
const NO_PERFORMER = "";

/**
 * The search of a performer menu: its field above 15 entries, `first` counted with the
 * options (as "Kein System" in the System menu). For the menu's root (`onOpenChange`), its
 * content (`performerMenuClassName`, `contentProps`) and `PerformerMenuItems`.
 */
export function usePerformerSearch(options: readonly PerformerOption[]): PickerSearch {
  const t = usePlainT();
  return usePickerSearch({
    shown: pickerSearchShown(options.length + 1),
    label: t("processEdit.link.searchRoles"),
    placeholder: t("processEdit.link.searchPlaceholder"),
  });
}

/**
 * The classes of a performer menu's content: as wide as its trigger (`triggerWidth`, the lane's
 * and the journey's combobox), else as its items, and 320px with the search field, so the menu
 * keeps its width while it filters (as "Daten hinzufügen").
 */
export function performerMenuClassName(search: PickerSearch, triggerWidth = false): string {
  return cn(
    triggerWidth ? "w-(--radix-dropdown-menu-trigger-width)" : search.shown && "w-80",
    "max-w-[calc(100vw-32px)]",
    search.contentClassName,
  );
}

/**
 * The items of a performer menu: `first` ("Rolle der Lane", "Keine Rolle"), then the roles,
 * actors and departments under their headings, as radio items checked by `value`, filtered by
 * `search` (`usePerformerSearch`; `first` like any entry, a heading only with matches).
 */
export function PerformerMenuItems(props: {
  readonly search: PickerSearch;
  readonly value: PerformerKey | undefined;
  readonly options: readonly PerformerOption[];
  readonly first: string;
  readonly technical: boolean;
  /** A pick: the performer, or `null` for `first`. */
  readonly onChange: (performer: PerformerKey | null) => void;
}) {
  const { search } = props;
  const t = usePlainT();
  const showFirst = search.matches([props.first]);
  const groups = PERFORMER_GROUPS.map((group) => ({
    group,
    options: props.options.filter(
      (option) =>
        option.group === group &&
        search.matches(props.technical ? [option.label, option.path] : [option.label]),
    ),
  })).filter(({ options }) => options.length > 0);
  return search.list(
    <>
      {!showFirst && groups.length === 0 && (
        <DropdownMenuLabel>{t("processEdit.link.noMatch")}</DropdownMenuLabel>
      )}
      <DropdownMenuRadioGroup
        value={props.value ?? NO_PERFORMER}
        onValueChange={(key) => props.onChange(key === NO_PERFORMER ? null : (key as PerformerKey))}
      >
        {showFirst && (
          <DropdownMenuRadioItem value={NO_PERFORMER} className="text-text-2">
            {props.first}
          </DropdownMenuRadioItem>
        )}
        {groups.map(({ group, options }) => (
          <Fragment key={group}>
            <DropdownMenuLabel className={MENU_HEADING}>
              {t(`processEdit.link.performerGroup.${group}`)}
            </DropdownMenuLabel>
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.key} value={option.key}>
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {props.technical && <span className={PATH}>{option.path}</span>}
              </DropdownMenuRadioItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuRadioGroup>
    </>,
  );
}

export interface StepRoleFieldProps {
  /** The step's own role (`linkStep`'s `performer`). */
  readonly performer: PerformerKey | undefined;
  /** The role it gets from its lane, shown while it has none of its own. */
  readonly inherited: PerformerKey | undefined;
  readonly options: readonly PerformerOption[];
  /** A performer's display name. */
  readonly label: (key: PerformerKey) => string;
  /** False: the role only, without "Andere Rolle". */
  readonly writable: boolean;
  readonly technical?: boolean;
  /** A pick: the step's own role, or `null` for none of its own (the lane's again). */
  readonly onChange: (performer: PerformerKey | null) => void;
}

/**
 * Rolle: the step's own role, else its lane's with "· von der Lane", and "Andere Rolle", a menu
 * of the roles, actors and departments with "Rolle der Lane" (none of its own) first.
 */
export function StepRoleField(props: StepRoleFieldProps) {
  const { technical = false } = props;
  const t = usePlainT();
  const id = useId();
  const shown = props.performer ?? props.inherited;
  const search = usePerformerSearch(props.options);
  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className={FIELD_LABEL}>
        {t("processEdit.link.role")}
      </span>
      <p id={`${id}-value`} className="m-0 text-sm">
        {shown === undefined ? (
          "–"
        ) : (
          <>
            {props.label(shown)}
            {technical && <span className={cn("ml-2", PATH)}>{dslPath(shown)}</span>}
            {props.performer === undefined && (
              <span className="text-text-3"> {t("processEdit.link.fromLane")}</span>
            )}
          </>
        )}
      </p>
      {props.writable && (
        <DropdownMenu onOpenChange={search.onOpenChange}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-describedby={`${id}-label ${id}-value`}
              className="cursor-pointer self-start border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover"
            >
              {t("processEdit.link.otherRole")}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className={performerMenuClassName(search)}
            {...search.contentProps}
          >
            <PerformerMenuItems
              search={search}
              value={props.performer}
              options={props.options}
              first={t(
                props.inherited === undefined
                  ? "processEdit.link.noOwnRole"
                  : "processEdit.link.laneRole",
              )}
              technical={technical}
              onChange={props.onChange}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
