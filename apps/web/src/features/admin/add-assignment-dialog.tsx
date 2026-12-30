import type { AdminUser, RoleAssignment, UserRole } from "@c4visual/api-contract";
import { type FormEvent, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { Label } from "../views/ui/panel";
import { useCreateRoleAssignment } from "./queries";
import { assignmentProblem, sortUsers, userOption } from "./role-assignments";
import { departmentFocus, INPUT, RoleFields } from "./role-fields";
import { type DepartmentChoice, mappingDepartment } from "./role-mappings";

/**
 * "Rolle zuweisen" (520px, docs/design/README.md "Administration · Direkte Rollen"): PERSON, a
 * select of everyone who signed in once (name, and email to tell namesakes apart), with their
 * last sign-in below; then ROLLE, ABTEILUNG and ANDERE ABTEILUNG as in "Zuordnung hinzufügen". A
 * 409 is the note "Diese Rolle hat die Person schon.", a 404 "Diese Person gibt es nicht mehr.",
 * a 400 marks its field; the dialog stays open.
 */
export function AddAssignmentDialog(props: {
  readonly open: boolean;
  /** Every known user; `undefined` while the list loads. */
  readonly users: readonly AdminUser[] | undefined;
  /** `main`'s departments; `undefined` while they load. */
  readonly departments: readonly DepartmentChoice[] | undefined;
  /** The ids a new department cannot take on `main` (`useMainTakenIds`). */
  readonly taken: ReadonlyMap<string, string>;
  readonly onClose: () => void;
  readonly onAdded: (assignment: RoleAssignment) => void;
}) {
  const create = useCreateRoleAssignment();
  const close = () => {
    create.reset();
    props.onClose();
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[calc(100vh-108px)] w-[520px] overflow-y-auto">
        {/* Mounted per opening: every opening starts with an empty form. */}
        {props.open && (
          <AssignmentForm
            create={create}
            users={props.users ?? []}
            departments={props.departments}
            taken={props.taken}
            onCancel={close}
            onAdded={(assignment) => {
              create.reset();
              props.onAdded(assignment);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AssignmentForm(props: {
  readonly create: ReturnType<typeof useCreateRoleAssignment>;
  readonly users: readonly AdminUser[];
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly taken: ReadonlyMap<string, string>;
  readonly onCancel: () => void;
  readonly onAdded: (assignment: RoleAssignment) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { create } = props;
  const personSelect = useRef<HTMLSelectElement>(null);
  const departmentSelect = useRef<HTMLSelectElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<UserRole>("viewer");
  const [department, setDepartment] = useState("");
  const [other, setOther] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const server = create.isError ? assignmentProblem(create.error) : undefined;
  const personMissing = submitted && userId === "";
  const personInvalid = personMissing || server?.kind === "person";
  const note =
    server === undefined || server.kind === "person" || server.kind === "department"
      ? undefined
      : server.kind === "conflict"
        ? t("admin.assign.conflict")
        : server.kind === "personGone"
          ? t("admin.assign.personGone")
          : t(server.kind === "unknown" ? "shell.unknown.list" : "admin.errors.failed");
  const users = sortUsers(props.users, locale);
  const chosen = users.find((user) => user.id === userId);

  // An edit answers a refused request: the server's verdict no longer applies.
  const edited = () => {
    if (create.isError) create.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (userId === "") return personSelect.current?.focus();
    const focus = departmentFocus({ role, department, other }, props.departments, props.taken);
    if (focus !== undefined) {
      return (focus === "other" ? otherInput : departmentSelect).current?.focus();
    }
    create.mutate(
      role === "keyuser"
        ? { userId, role, department: mappingDepartment({ department, other }) }
        : { userId, role },
      { onSuccess: props.onAdded },
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("admin.assign.title")}</DialogTitle>
      </div>
      <div className="flex flex-col gap-5 px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-person`}>
            <Label>{t("admin.assign.person")}</Label>
          </label>
          <select
            ref={personSelect}
            id={`${id}-person`}
            value={userId}
            onChange={(event) => {
              edited();
              setUserId(event.currentTarget.value);
            }}
            aria-invalid={personInvalid}
            aria-describedby={`${id}-person-hint`}
            className={cn(INPUT, "text-[13px]")}
          >
            <option value="">{t("admin.assign.personPlaceholder")}</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {userOption(user)}
              </option>
            ))}
          </select>
          <p
            id={`${id}-person-hint`}
            role={personInvalid ? "alert" : undefined}
            className={cn("text-xs", personInvalid ? "text-error-text" : "text-text-3")}
          >
            {personInvalid ? (
              t("admin.assign.personMissing")
            ) : chosen === undefined ? (
              t("admin.assign.personHint")
            ) : chosen.lastLoginAt === null ? (
              t("admin.allTokens.neverSignedIn")
            ) : (
              <Trans
                i18nKey="admin.allTokens.lastSignIn"
                values={{ date: formatDate(locale, chosen.lastLoginAt) }}
                components={{ time: <time dateTime={chosen.lastLoginAt} /> }}
              />
            )}
          </p>
        </div>

        <RoleFields
          id={id}
          role={role}
          department={department}
          other={other}
          setRole={setRole}
          setDepartment={setDepartment}
          setOther={setOther}
          edited={edited}
          departments={props.departments}
          taken={props.taken}
          submitted={submitted}
          serverDepartment={server?.kind === "department"}
          departmentSelect={departmentSelect}
          otherInput={otherInput}
        />

        {note !== undefined && <DialogNote role="alert">{note}</DialogNote>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onCancel}>{t("admin.assign.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {t("admin.assign.submit")}
        </Button>
      </div>
    </form>
  );
}
