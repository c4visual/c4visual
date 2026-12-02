import { USER_ROLES, type UserRole } from "@c4visual/api-contract";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { Label, Segmented } from "../views/ui/panel";
import { type DepartmentChoice, departmentProblems, lookUpDepartment } from "./role-mappings";

export const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text placeholder:text-text-muted aria-[invalid=true]:border-error-line";

/**
 * Whether `main` declares no department (or there is no `main`): the select has nothing to offer,
 * so a missing department is asked for in the typed field. `false` while the departments load.
 */
export function noDepartmentChoices(departments: readonly DepartmentChoice[] | undefined) {
  return departments !== undefined && departments.length === 0;
}

/**
 * ROLLE, ABTEILUNG and ANDERE ABTEILUNG of the "Zuordnung hinzufügen" and "Rolle zuweisen" dialogs
 * (docs/design/README.md): the role as a `Segmented` with one line on what it may; for Key-User
 * the department, required, from `main`'s departments by name (the id in Plex Mono below) or typed
 * as an id `main` does not declare yet (`lower_snake_case`, no DSL keyword, not the id of one of
 * `main`'s top-level elements: `taken`, C4V-ID-003). One department per grant: a choice empties
 * the typed id, typing resets the choice. The form owns the state; these fields show the problems
 * of a submitted form (`departmentProblems`) and of a 400 at `department` (`serverDepartment`:
 * the typed field while an id is typed, else the select).
 */
export function RoleFields(props: {
  /** The form's `useId()`, the prefix of the fields' ids. */
  readonly id: string;
  readonly role: UserRole;
  readonly department: string;
  readonly other: string;
  readonly setRole: (role: UserRole) => void;
  readonly setDepartment: (department: string) => void;
  readonly setOther: (other: string) => void;
  /** Called before each change: the form drops a refused request's verdict. */
  readonly edited: () => void;
  /** `main`'s departments; `undefined` while they load. */
  readonly departments: readonly DepartmentChoice[] | undefined;
  /** The ids a new department cannot take on `main`, with the name of what holds each. */
  readonly taken: ReadonlyMap<string, string>;
  /** The form was submitted once: its own problems show. */
  readonly submitted: boolean;
  /** The server refused the department (a 400 at `department`). */
  readonly serverDepartment: boolean;
  readonly departmentSelect: RefObject<HTMLSelectElement | null>;
  readonly otherInput: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation();
  const { id, role, department, other, edited } = props;
  const local = departmentProblems({ role, department, other }, props.taken);
  const departments = props.departments ?? [];
  const noChoices = noDepartmentChoices(props.departments);
  const typed = other.trim() !== "";
  const missing = role === "keyuser" && props.submitted && local.department;
  const serverDepartment = role === "keyuser" && props.serverDepartment;
  const departmentInvalid = (missing && !noChoices) || (serverDepartment && !typed);
  const otherProblem =
    role !== "keyuser"
      ? undefined
      : props.submitted && local.other !== undefined
        ? local.other
        : serverDepartment && typed
          ? "invalid"
          : missing && noChoices
            ? "missing"
            : undefined;
  const chosen = departments.find((choice) => choice.id === department);
  const typedLookup = typed ? lookUpDepartment(props.departments, other.trim()) : undefined;
  // The id of a top-level element of `main`: said while typing, refused on submit.
  const takenBy = typed ? props.taken.get(other.trim()) : undefined;

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label>
          <span aria-hidden="true">{t("admin.add.role")}</span>
        </Label>
        <Segmented
          label={t("admin.add.role")}
          options={USER_ROLES.map((value) => ({ value, label: t(`role.${value}`) }))}
          value={role}
          onChange={(value) => {
            edited();
            props.setRole(value);
          }}
        />
        <p className="text-text-3 text-xs">{t(`admin.add.roleHint.${role}`)}</p>
      </div>

      {role === "keyuser" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-department`}>
            <Label>{t("admin.add.department")}</Label>
          </label>
          <select
            ref={props.departmentSelect}
            id={`${id}-department`}
            value={department}
            disabled={noChoices}
            onChange={(event) => {
              edited();
              props.setDepartment(event.currentTarget.value);
              // One department per grant: a choice replaces a typed id.
              props.setOther("");
            }}
            aria-invalid={departmentInvalid}
            aria-describedby={`${id}-department-hint`}
            className={cn(INPUT, "text-[13px]")}
          >
            <option value="">{t("admin.add.departmentPlaceholder")}</option>
            {departments.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </select>
          <p
            id={`${id}-department-hint`}
            role={departmentInvalid ? "alert" : undefined}
            className={cn("text-xs", departmentInvalid ? "text-error-text" : "text-text-3")}
          >
            {departmentInvalid ? (
              t("admin.add.departmentMissing")
            ) : chosen !== undefined ? (
              <span className="font-mono">{chosen.id}</span>
            ) : noChoices ? (
              t("admin.add.noDepartments")
            ) : null}
          </p>
        </div>
      )}

      {role === "keyuser" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-other`}>
            <Label>{t("admin.add.other")}</Label>
          </label>
          <input
            ref={props.otherInput}
            id={`${id}-other`}
            type="text"
            value={other}
            maxLength={64}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            onChange={(event) => {
              edited();
              props.setOther(event.currentTarget.value);
              // One department per grant: a typed id replaces the choice.
              props.setDepartment("");
            }}
            aria-invalid={otherProblem !== undefined}
            aria-describedby={`${id}-other-hint`}
            className={cn(INPUT, "font-mono text-xs")}
          />
          <p
            id={`${id}-other-hint`}
            role={otherProblem !== undefined ? "alert" : undefined}
            className={cn(
              "text-xs",
              otherProblem !== undefined ? "text-error-text" : "text-text-3",
            )}
          >
            {otherProblem === "missing"
              ? t("admin.add.otherMissing")
              : otherProblem === "reserved"
                ? t("admin.add.otherReserved", { id: other.trim() })
                : otherProblem === "device"
                  ? t("admin.add.otherDevice", { id: other.trim() })
                  : otherProblem === "invalid"
                    ? t("admin.add.otherInvalid")
                    : takenBy !== undefined
                      ? t("admin.add.otherTaken", { id: other.trim(), name: takenBy })
                      : typedLookup?.kind === "known"
                        ? t("admin.add.otherKnown", { name: typedLookup.name })
                        : typedLookup?.kind === "unknown"
                          ? t("admin.add.otherUnknown")
                          : t("admin.add.otherHint")}
          </p>
        </div>
      )}
    </>
  );
}

/**
 * Where a submitted form's department problem is: the field to focus, or `undefined` when the
 * department fields are fine (or the role is not Key-User).
 */
export function departmentFocus(
  form: { readonly role: UserRole; readonly department: string; readonly other: string },
  departments: readonly DepartmentChoice[] | undefined,
  taken?: ReadonlyMap<string, string>,
): "select" | "other" | undefined {
  const local = departmentProblems(form, taken);
  if (local.department) return noDepartmentChoices(departments) ? "other" : "select";
  if (local.other !== undefined) return "other";
  return undefined;
}
