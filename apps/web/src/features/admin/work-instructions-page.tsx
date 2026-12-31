import type { SetInstructionWarningsRequest } from "@c4visual/api-contract";
import { INSTRUCTION_WARNINGS, type InstructionWarnings, type OrgKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { isOutcomeUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { DEFAULT_REF } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { fieldClass } from "../edit/fields";
import { DiscardDialog } from "../edit/one-form";
import { compiledQuery } from "../views/compiled";
import { Panel, PanelMessage, Segmented } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { departmentChoices } from "./role-mappings";
import {
  changedWarnings,
  type DepartmentWarnings,
  draftCompany,
  draftDepartment,
  isMissingMain,
  NO_DRAFT,
  NO_INSTRUCTION,
  saveProblemKey,
  settingsUnreadable,
  useSaveInstructionWarnings,
  type WarningsDraft,
  warningsPerDepartment,
  withoutSaved,
} from "./work-instructions";

/** The select's value for "as the company". */
const INHERIT = "";

/**
 * `/admin/work-instructions` (ADR-0050): who is told about missing work instructions (C4V-DOC-006). One
 * choice for the company, and per department its own or the company's, with the number of warnings it has on
 * `main`. The choices stay a draft until „Speichern“ sends the changed ones as one commit to `main`; leaving
 * the page or „Verwerfen“ asks first. Admins only: others get the note and fetch nothing.
 */
export function WorkInstructionsPage() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const admin = useIsAdmin();
  const main = useQuery({ ...compiledQuery(DEFAULT_REF), enabled: admin });
  const save = useSaveInstructionWarnings();
  const forbidden = isForbidden(main.error) || isForbidden(save.error);
  useReloadSessionWhenForbidden(forbidden);
  const [draft, setDraft] = useState<WarningsDraft>(NO_DRAFT);
  const [saved, setSaved] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const bar = useRef<HTMLElement>(null);

  const missingMain = isMissingMain(main.error);
  const unusable = main.data !== undefined && settingsUnreadable(main.data);
  const compiled = missingMain || unusable ? undefined : main.data;
  const departments = useMemo(
    () =>
      departmentChoices(compiled?.model, locale).map(({ id, name }) => ({
        key: `org:${id}` as OrgKey,
        id,
        name,
      })),
    [compiled, locale],
  );
  const counts = useMemo(
    () => (compiled === undefined ? undefined : warningsPerDepartment(compiled)),
    [compiled],
  );
  const changes =
    compiled === undefined
      ? undefined
      : changedWarnings(
          compiled.model,
          departments.map(({ key }) => key),
          draft,
        );
  const changed = (changes?.count ?? 0) > 0;
  // Nobody knew whether a save came in, and what was loaded again is what the page shows.
  const isSame = !changed && isOutcomeUnknown(save.error);
  // As after a save: a choice that stands there is no draft any more, or it would come back when somebody changes it.
  useEffect(() => {
    if (isSame) setDraft(NO_DRAFT);
  }, [isSame]);

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => changed && current.pathname !== next.pathname,
    enableBeforeUnload: () => changed,
    withResolver: true,
  });

  const edit = (next: WarningsDraft) => {
    setDraft(next);
    setSaved(false);
    if (!save.isPending) save.reset();
  };
  const submit = (body: SetInstructionWarningsRequest) => {
    setSaved(false);
    save.mutate(body, {
      onSuccess: (reloaded) => {
        // Without the new state the draft stays: the page would show the old choices again.
        if (!reloaded) return;
        setDraft((now) => withoutSaved(now, body));
        setSaved(true);
        // „Speichern“ has nothing left to do and would lose the focus.
        if (bar.current?.contains(document.activeElement) === true) bar.current.focus();
      },
    });
  };

  return (
    <AdminPage
      title={t("admin.workInstructions.title")}
      subtitle={t("admin.workInstructions.subtitle")}
      forbidden={forbidden}
    >
      {compiled === undefined || changes === undefined ? (
        <Panel>
          {missingMain ? (
            <PanelMessage>{t("admin.workInstructions.noMain")}</PanelMessage>
          ) : unusable ? (
            <PanelMessage>{t("admin.workInstructions.unusable")}</PanelMessage>
          ) : main.isError ? (
            <div className="flex flex-col items-start gap-3 p-[18px]">
              <p role="alert" className="text-sm">
                {t("admin.aiSettings.loadError")}
              </p>
              <Button onClick={() => void main.refetch()}>{t("admin.aiSettings.retry")}</Button>
            </div>
          ) : (
            <PanelMessage>{t("admin.aiSettings.loading")}</PanelMessage>
          )}
        </Panel>
      ) : (
        <>
          {/* A reload that failed keeps the page and the draft, and says so. */}
          {main.isError && (
            <div className="flex flex-col items-start gap-3">
              <p role="alert" className="text-sm">
                {t("admin.aiSettings.loadError")}
              </p>
              <Button onClick={() => void main.refetch()}>{t("admin.aiSettings.retry")}</Button>
            </div>
          )}
          <AdminNote role="note">{t("admin.workInstructions.note")}</AdminNote>
          <CompanyPanel
            choice={draftCompany(compiled.model, draft)}
            onChange={(company) => edit({ ...draft, company })}
          />
          <Panel title={t("admin.workInstructions.departments")}>
            {departments.length === 0 ? (
              <PanelMessage>{t("admin.workInstructions.noDepartments")}</PanelMessage>
            ) : (
              <ul
                className="m-0 list-none p-0"
                aria-label={t("admin.workInstructions.departments")}
              >
                {departments.map(({ key, id, name }) => (
                  <DepartmentRow
                    key={key}
                    department={key}
                    id={id}
                    name={name}
                    warnings={counts?.get(key) ?? 0}
                    company={draftCompany(compiled.model, draft)}
                    choice={draftDepartment(compiled.model, draft, key)}
                    onChange={(choice) =>
                      edit({
                        ...draft,
                        departments: new Map(draft.departments).set(key, choice),
                      })
                    }
                  />
                ))}
              </ul>
            )}
          </Panel>
          {/* The save bar of „Farben“: a sibling of the panels, whose `overflow-hidden` would stop `sticky`. */}
          <section
            ref={bar}
            tabIndex={-1}
            aria-label={t("admin.tabs.workInstructions")}
            data-warnings-save-bar={changed ? "changed" : "clean"}
            className={cn(
              "flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-border bg-surface py-2.5 pr-3 pl-4",
              changed && "sticky bottom-4 z-10 shadow-[0_8px_24px_var(--c4v-shadow)]",
            )}
          >
            {changed && (
              <span aria-hidden="true" className="text-text-2">
                ●
              </span>
            )}
            <p role="status" className="min-w-0 text-[13px]">
              {changed ? (
                <b>{t("admin.workInstructions.unsaved", { count: changes.count })}</b>
              ) : saved ? (
                t("admin.workInstructions.saved")
              ) : isSame ? (
                t("admin.colours.clean")
              ) : (
                ""
              )}
            </p>
            {save.isError && !isSame && (
              <p role="alert" className="min-w-0 text-error-text text-sm">
                {t(saveProblemKey(save.error))}
              </p>
            )}
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <Button disabled={!changed || save.isPending} onClick={() => setDiscarding(true)}>
                {t("admin.workInstructions.discard")}
              </Button>
              {/* Not disabled while it saves: it keeps the focus. */}
              <Button
                variant="primary"
                disabled={!changed}
                aria-disabled={save.isPending || undefined}
                className="aria-disabled:opacity-50"
                onClick={() => {
                  if (!save.isPending) submit(changes.body);
                }}
              >
                {t(
                  save.isPending ? "admin.workInstructions.saving" : "admin.workInstructions.save",
                )}
              </Button>
            </span>
          </section>
        </>
      )}
      <DiscardDialog
        open={blocker.status === "blocked" || discarding}
        form={t("admin.tabs.workInstructions")}
        onDiscard={() => {
          if (blocker.status === "blocked") {
            blocker.proceed();
            return;
          }
          setDiscarding(false);
          edit(NO_DRAFT);
        }}
        onKeep={() => {
          if (blocker.status === "blocked") blocker.reset();
          setDiscarding(false);
        }}
        closeFocus={() => (changed ? undefined : () => bar.current?.focus())}
      />
    </AdminPage>
  );
}

/** „Ganzes Unternehmen“: the three choices and what the chosen one does. */
function CompanyPanel(props: {
  readonly choice: InstructionWarnings;
  readonly onChange: (choice: InstructionWarnings) => void;
}) {
  const { t } = useTranslation();
  return (
    <Panel
      title={t("admin.workInstructions.company")}
      hint={t("admin.workInstructions.companyHint")}
      bodyClassName="flex flex-col items-start gap-3 p-[18px]"
    >
      <Segmented
        label={t("admin.workInstructions.company")}
        options={INSTRUCTION_WARNINGS.map((value) => ({
          value,
          label: t(`admin.workInstructions.choice.${value}`),
        }))}
        value={props.choice}
        onChange={props.onChange}
      />
      <p aria-live="polite" className="text-sm text-text-2">
        {t(`admin.workInstructions.hint.${props.choice}`)}
      </p>
    </Panel>
  );
}

/** One department: its name and id, its warnings on `main` with the way to them, and its choice. */
function DepartmentRow(props: {
  readonly department: OrgKey;
  readonly id: string;
  readonly name: string;
  readonly warnings: number;
  readonly company: InstructionWarnings;
  readonly choice: DepartmentWarnings;
  readonly onChange: (choice: DepartmentWarnings) => void;
}) {
  const { t } = useTranslation();
  const prefix = useId();
  const choice = (value: InstructionWarnings) => t(`admin.workInstructions.choice.${value}`);
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border border-b px-[18px] py-3 last:border-b-0"
      data-department={props.id}
    >
      <span className="flex min-w-0 flex-[1_1_200px] flex-col">
        <span id={`${prefix}-name`} className="break-words font-semibold text-sm">
          {props.name}
        </span>
        <span className="break-all font-mono text-text-3 text-xs">{props.id}</span>
      </span>
      <span className="text-[13px] sm:w-32">
        {props.warnings === 0 ? (
          <span className="text-text-3">{t("admin.workInstructions.none")}</span>
        ) : (
          <Link
            id={`${prefix}-count`}
            to="/r/$ref/diagnostics"
            params={{ ref: DEFAULT_REF }}
            search={{ code: NO_INSTRUCTION, department: props.department }}
            // „2 Warnungen Vertrieb“: a list of links alone still says whose they are.
            aria-labelledby={`${prefix}-count ${prefix}-name`}
            className="text-accent underline hover:text-accent-hover"
          >
            {t("admin.workInstructions.count", { count: props.warnings })}
          </Link>
        )}
      </span>
      <select
        aria-label={t("admin.workInstructions.selectLabel", { department: props.name })}
        value={props.choice ?? INHERIT}
        onChange={(event) => {
          const { value } = event.currentTarget;
          props.onChange(INSTRUCTION_WARNINGS.find((known) => known === value) ?? null);
        }}
        className={fieldClass(undefined, "min-h-10 px-2.5 sm:w-72")}
      >
        <option value={INHERIT}>
          {t("admin.workInstructions.inherit", { choice: choice(props.company) })}
        </option>
        {INSTRUCTION_WARNINGS.map((value) => (
          <option key={value} value={value}>
            {choice(value)}
          </option>
        ))}
      </select>
    </li>
  );
}
