/**
 * "Wer nutzt was" in edit mode (docs/design/README.md "Editing in Mein Bereich", the
 * `EditSections` design): the hint that only roles and their head count go here (spec §12), per
 * role its `surface-subtle` box with Name, Personen (88px, optional), Systeme as the step-link
 * form's removable chips with "System hinzufügen", and "Rolle entfernen"; a removed role as one
 * `text-3` line with "wird entfernt" and "Rückgängig"; "Rolle hinzufügen"; the read-only owner
 * line; then the gate's error note (what would break) and the section footer
 * (`section-edit.tsx`). The drafts become one batch of `addRole`, `updateRole`,
 * `removeDeclaration`, `addUsage` and `removeUsage` (`rolesUsageOperations`), so one proposal.
 */
import type { UserRole } from "@c4visual/api-contract";
import type { BpmnDocument } from "@c4visual/bpmn";
import type {
  CompanyModel,
  Diagnostic,
  EditOperation,
  LandscapeKey,
  OrgKey,
} from "@c4visual/model";
import { useQueries } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import type { DiagnosticLabels } from "../diagnostics/render";
import { ChangedFields, elementsSince } from "../edit/deleted-since";
import { ProblemNote } from "../edit/edit-panel";
import { editProblemText, tooManyProblem } from "../edit/errors";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import {
  brokenLanes,
  newRoleDraft,
  purposesSince,
  type RoleDraft,
  type RoleField,
  type RoleSource,
  removedRoleOf,
  roleDrafts,
  roleFieldOf,
  rolesSince,
  rolesUsageOperations,
  usageOptions,
} from "../edit/forms/roles-usage";
import { type EditBase, useNewest } from "../edit/newest";
import { InputWatch } from "../edit/one-form";
import type { EditFieldIssue } from "../edit/operations";
import {
  SectionEditFooter,
  SectionErrorNote,
  type SectionOpenForm,
  sectionErrors,
  useSectionEdit,
} from "../edit/section-edit";
import { type Since, SinceNote, useSincePause } from "../edit/since-note";
import type { EditSubmitModes, EditSubmitted } from "../edit/submit";
import { ChipsField } from "../process-edit/step-link-form";
import { bpmnDocumentQuery } from "../views/compiled";
import { qualifiedName, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import { departmentRoles } from "./my-area-data";

export interface UsageEditProps {
  readonly model: CompanyModel;
  readonly department: OrgKey;
  /** The state the page shows. */
  readonly compiled: EditBase;
  /** The department's roles as the page shows them, when "Bearbeiten" was pressed. */
  readonly roles: readonly RoleSource[];
  readonly currentRef: string;
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
  /** Expert mode: keys and paths in Plex Mono. */
  readonly technical: boolean;
  /** "Wir sind Eigentümer von …", when the department owns systems. */
  readonly owns: ReactNode;
  /** "Abbrechen". */
  readonly onCancel: () => void;
  /** The change was sent or saved: the section shows `main` again with the status line. */
  readonly onSent: (submitted: EditSubmitted) => void;
  /** The form among the page's open forms (`one-form.tsx`). */
  readonly openForm?: SectionOpenForm;
}

/** The fields to mark per box: error text by `"<box id> <field>"`. */
type FieldErrors = ReadonlyMap<string, string>;

function fieldKey(row: string, field: RoleField): string {
  return `${row} ${field}`;
}

/** The refusals the boxes show under a field, and whether some go to a note. */
function placeIssues(
  issues: readonly EditFieldIssue[],
  operations: readonly EditOperation[],
  rows: readonly string[],
  text: string,
): { readonly fields: FieldErrors; readonly hidden: boolean } {
  const fields = new Map<string, string>();
  let hidden = issues.length === 0;
  for (const issue of issues) {
    const operation = operations[issue.index];
    const row = rows[issue.index];
    const field = operation === undefined ? undefined : roleFieldOf(operation, issue.field);
    if (row === undefined || field === undefined) hidden = true;
    else fields.set(fieldKey(row, field), text);
  }
  return { fields, hidden };
}

export function UsageEdit(props: UsageEditProps) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { locale } = useLocale();
  const id = useId();
  const { model, department, technical } = props;
  const [initial] = useState(() => roleDrafts(props.roles));
  const [drafts, setDrafts] = useState<readonly RoleDraft[]>(initial);
  const [added, setAdded] = useState(0);
  // The box whose Name field gets the focus: a new one, or the one brought back.
  const [focus, setFocus] = useState<string | undefined>(undefined);
  // A field changed since the section opened: a Name or Personen set back, or a Name with only a
  // space more, plans nothing and is input all the same (as the panel's since 895).
  const [changed, setChanged] = useState(false);
  const newest = useNewest(props.compiled);
  const now = useMemo(
    () => roleDrafts(departmentRoles(newest.now.model, department)),
    [newest.now, department],
  );
  const { operations, rows } = useMemo(
    () => rolesUsageOperations(department, initial, drafts, now),
    [department, initial, drafts, now],
  );
  const since = useMemo((): Since => {
    const replaced = rolesSince(initial, drafts, now).map(({ old, now: there, field }) => ({
      what: `${old.name}, ${t(`edit.forms.roles.${field}`)}`,
      before: old[field] || t("edit.forms.roles.none"),
      now: there[field] || t("edit.forms.roles.none"),
    }));
    const gone = drafts.flatMap(({ role, removed }) => (removed && role ? [role] : []));
    const changes = elementsSince(newest, gone)?.changes;
    const taken = purposesSince(initial, drafts, now).map((one) => ({
      what: `${one.old.name}, ${qualifiedName(newest.now.model, one.target)}`,
      before: one.before ?? t("edit.forms.roles.none"),
      now: one.now ?? t("edit.forms.roles.none"),
    }));
    return changes === undefined
      ? { replaced, taken }
      : { replaced, taken, element: <ChangedFields newest={newest} changes={changes} /> };
  }, [initial, drafts, now, newest, t]);
  const isPaused = useSincePause(newest, since);
  const context = useMemo(
    () => ({ role: props.role, department, technical }),
    [props.role, department, technical],
  );
  const edit = useSectionEdit({
    ref: props.currentRef,
    operations,
    context,
    model,
    open: true,
    openForm: props.openForm,
    changed,
    newest,
    typed: JSON.stringify(drafts),
  });
  const options = useMemo(
    () => usageOptions(model, department, locale, plain),
    [model, department, locale, plain],
  );

  const { onSent } = props;
  useEffect(() => {
    if (edit.submitted !== undefined) onSent(edit.submitted);
  }, [edit.submitted, onSent]);
  useEffect(() => {
    if (focus === undefined) return;
    document.getElementById(`${id}-${focus}-name`)?.focus();
    setFocus(undefined);
  }, [focus, id]);

  const change = (row: string, next: Partial<RoleDraft>) =>
    setDrafts((list) =>
      list.map((draft) => {
        if (draft.id !== row) return draft;
        const typed = (["name", "count"] as const).filter((field) => next[field] !== undefined);
        return { ...draft, ...next, touched: [...new Set([...(draft.touched ?? []), ...typed])] };
      }),
    );

  // Refusals of shown fields go under them; everything else is a note.
  const { problem, state } = edit;
  // One about operations that the form has made anew since would stand under another role.
  const isAboutThese = JSON.stringify(edit.problemOf) === JSON.stringify(operations);
  const placed =
    problem !== undefined
      ? placeIssues(
          isAboutThese ? problem.fields : [],
          operations,
          rows,
          editProblemText(problem, edit.options, edit.names),
        )
      : state.status === "invalid"
        ? placeIssues(state.fields, operations, rows, t("edit.errors.badRequest"))
        : { fields: new Map<string, string>(), hidden: false };
  const errors = sectionErrors(edit);
  // What would break: a new error about a role the form removes.
  const removed = drafts.flatMap((draft) =>
    draft.removed && draft.role !== undefined ? [draft.role] : [],
  );
  const breaksRole = errors.some((error) => removedRoleOf(error, removed) !== undefined);
  // The lanes those errors are on, named as the drawing names them.
  const lanes = brokenLanes(model, errors, removed);
  const laneName = useLaneNames(
    state.status === "ready" ? state.preview.baseCommit : undefined,
    [...lanes.values()].flatMap((lane) => (lane.bpmnFile === undefined ? [] : [lane.bpmnFile])),
  );
  const describe = (diagnostic: Diagnostic, labels: DiagnosticLabels) => {
    const role = removedRoleOf(diagnostic, removed);
    if (role === undefined || diagnostic.target === undefined) return undefined;
    const element = labels.element(diagnostic.target);
    const broken = lanes.get(diagnostic);
    const lane = broken === undefined ? undefined : laneName(broken.bpmnFile, broken.lane);
    return lane === undefined
      ? t("edit.forms.roles.usedBy", { element, role: labels.element(role) })
      : t("edit.forms.roles.usedByLane", { element, role: labels.element(role), lane });
  };
  // Too many operations for one request: no field is wrong, the note says what to do.
  const tooMany =
    problem === undefined && state.status === "invalid" && state.tooMany !== undefined
      ? tooManyProblem(state.tooMany)
      : undefined;
  const note =
    problem !== undefined && problem.key !== "edit.errors.compileErrors" && placed.hidden
      ? problem
      : tooMany;
  const fieldError = (row: string, field: RoleField) => placed.fields.get(fieldKey(row, field));

  return (
    <>
      <p className="m-0 text-text-muted text-xs leading-[18px]">{t("edit.forms.roles.hint")}</p>
      {/* The boxes' fields: any change is input (a picker's search is not). */}
      <InputWatch onChanged={() => setChanged(true)}>
        {drafts.map((draft) =>
          draft.removed ? (
            <RemovedRole
              key={draft.id}
              draft={initial.find((entry) => entry.id === draft.id) ?? draft}
              disabled={edit.submitting !== undefined}
              onUndo={() => {
                change(draft.id, { removed: false });
                setFocus(draft.id);
              }}
            />
          ) : (
            <RoleBox
              key={draft.id}
              id={`${id}-${draft.id}`}
              draft={draft}
              model={model}
              options={options}
              technical={technical}
              disabled={edit.submitting !== undefined}
              fieldError={(field) => fieldError(draft.id, field)}
              onChange={(next) => change(draft.id, next)}
              onRemove={() =>
                draft.role === undefined
                  ? setDrafts((list) => list.filter((entry) => entry.id !== draft.id))
                  : change(draft.id, { removed: true })
              }
            />
          ),
        )}
      </InputWatch>
      <span>
        <button
          type="button"
          disabled={edit.submitting !== undefined}
          onClick={() => {
            const row = `new:${added + 1}`;
            setAdded((count) => count + 1);
            setDrafts((list) => [...list, newRoleDraft(row)]);
            setFocus(row);
          }}
          className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-border-control bg-surface px-2 text-[13px] text-text hover:bg-surface-subtle disabled:opacity-50"
        >
          <PlusIcon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
          {t("edit.forms.roles.add")}
        </button>
      </span>
      <p className="m-0 text-[13px] text-text-3">
        {props.owns}
        {props.owns !== undefined && <br />}
        <span className="text-text-muted text-xs leading-[18px]">
          {t("edit.forms.roles.ownerHint")}
        </span>
      </p>
      {errors.length > 0 && (
        <SectionErrorNote
          errors={errors}
          options={edit.options}
          names={edit.names}
          describe={describe}
          hint={breaksRole ? t("edit.forms.roles.keepRole") : undefined}
        />
      )}
      {note !== undefined && (
        <ProblemNote
          text={editProblemText(note, edit.options, edit.names)}
          onRetry={note.retry === true ? edit.retry : undefined}
        />
      )}
      {problem === undefined &&
        state.status === "invalid" &&
        placed.hidden &&
        tooMany === undefined && <ProblemNote text={t("edit.errors.badRequest")} />}
      <SinceNote newest={newest} since={since} isInPage />
      <SectionEditFooter
        modes={props.modes}
        edit={edit}
        isPaused={isPaused}
        sentence={breaksRole ? t("edit.forms.roles.stillUsed") : undefined}
        onCancel={props.onCancel}
      />
    </>
  );
}

/**
 * A lane's name in the drawings of `commit` (the lane's, or its pool's for a participant), the id
 * for an unnamed lane, one the drawing lacks, a process without one or a drawing that does not
 * load; `undefined` while the drawing loads, so the note names the lane once it is known.
 */
function useLaneNames(
  commit: string | undefined,
  files: readonly string[],
): (file: string | undefined, lane: string) => string | undefined {
  const paths = [...new Set(files)].sort();
  const drawings = useQueries({
    queries: paths.map((path) => ({
      ...bpmnDocumentQuery(commit ?? "", path),
      enabled: commit !== undefined,
      select: laneNamesOf,
    })),
  });
  return (file, lane) => {
    if (file === undefined) return lane;
    const drawing = drawings[paths.indexOf(file)];
    if (drawing === undefined || drawing.isPending) return undefined;
    return drawing.data?.get(lane) ?? lane;
  };
}

/** A drawing's named lanes and pools by id (`select`: stable, so computed once per document). */
function laneNamesOf(document: BpmnDocument): ReadonlyMap<string, string> {
  return new Map(
    [...document.participants, ...document.lanes].flatMap(({ id, name }) =>
      name === undefined || name.trim() === "" ? [] : [[id, name] as const],
    ),
  );
}

/** One role's box: Name, Personen, Systeme, "Rolle entfernen". */
function RoleBox(props: {
  readonly id: string;
  readonly draft: RoleDraft;
  readonly model: CompanyModel;
  readonly options: ReturnType<typeof usageOptions>;
  readonly technical: boolean;
  readonly disabled: boolean;
  readonly fieldError: (field: RoleField) => string | undefined;
  readonly onChange: (next: Partial<RoleDraft>) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { id, draft } = props;
  const nameError = props.fieldError("name");
  const countError = props.fieldError("count");
  const systemsError = props.fieldError("systems");
  const name = draft.name.trim();
  return (
    // biome-ignore lint/a11y/useSemanticElements: one role's fields, drawn as the design's box
    <div
      role="group"
      aria-label={
        name === "" ? t("edit.forms.roles.newRole") : t("edit.forms.roles.role", { name })
      }
      data-role={draft.id}
      className="flex flex-col gap-2.5 rounded-lg bg-surface-subtle p-3"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2.5">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={LABEL}>
            {t("edit.forms.roles.name")}
            {props.technical && draft.role !== undefined && (
              <span className="ml-2 font-mono font-normal text-text-muted text-xs">
                {draft.role}
              </span>
            )}
          </label>
          <input
            id={`${id}-name`}
            type="text"
            value={draft.name}
            maxLength={200}
            required
            disabled={props.disabled}
            aria-invalid={nameError === undefined ? undefined : true}
            aria-describedby={nameError === undefined ? undefined : `${id}-name-error`}
            onChange={(event) => props.onChange({ name: event.currentTarget.value })}
            className={fieldClass(nameError, "min-h-10 px-2.5")}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-count`} className={LABEL}>
            {t("edit.forms.roles.count")}
          </label>
          <input
            id={`${id}-count`}
            // Text, not a number field: a browser empties a number field's value for text that
            // is no number, which would read as "no head count" and remove it (`parseCount`).
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={draft.count}
            disabled={props.disabled}
            aria-invalid={countError === undefined ? undefined : true}
            aria-describedby={countError === undefined ? undefined : `${id}-count-error`}
            onChange={(event) => props.onChange({ count: event.currentTarget.value })}
            className={fieldClass(countError, "min-h-10 px-2.5")}
          />
        </div>
        {(nameError !== undefined || countError !== undefined) && (
          <div className="col-span-2 flex flex-col gap-1">
            <FieldError id={`${id}-name-error`} text={nameError} />
            <FieldError id={`${id}-count-error`} text={countError} />
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5" data-field="systems">
        <ChipsField
          title={t("edit.forms.roles.systems")}
          keys={draft.uses}
          groups={props.options}
          label={(key) => qualifiedName(props.model, key)}
          technical={props.technical}
          t={plain}
          add={t("edit.forms.roles.addSystem")}
          search={t("edit.forms.roles.searchSystems")}
          none={t("edit.forms.roles.noMoreSystems")}
          disabled={props.disabled}
          onChange={(keys) => props.onChange({ uses: keys as LandscapeKey[] })}
        />
        <FieldError id={`${id}-systems-error`} text={systemsError} />
      </div>
      <span>
        <Button className="min-h-9" disabled={props.disabled} onClick={props.onRemove}>
          {t("edit.forms.roles.remove")}
        </Button>
      </span>
    </div>
  );
}

/**
 * A removed role: one `text-3` line with its name and head count, "wird entfernt", "Rückgängig"
 * (disabled while the form is sent, as every other control of the form).
 */
function RemovedRole(props: {
  readonly draft: RoleDraft;
  readonly disabled: boolean;
  readonly onUndo: () => void;
}) {
  const { t } = useTranslation();
  const { draft } = props;
  return (
    <div
      data-role={draft.id}
      data-removed=""
      className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-subtle p-3 text-text-3"
    >
      <b className="font-semibold text-sm">{draft.name}</b>
      {draft.count !== "" && <span className="text-[13px]">· {draft.count}</span>}
      <Chip className="whitespace-nowrap py-0.5">{t("edit.forms.roles.removed")}</Chip>
      <span className="flex-1" />
      <button
        type="button"
        disabled={props.disabled}
        onClick={props.onUndo}
        className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-[13px] text-accent hover:text-accent-hover disabled:cursor-default disabled:opacity-50"
      >
        {t("edit.forms.roles.undo")}
      </button>
    </div>
  );
}
