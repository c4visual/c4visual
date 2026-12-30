import type { RoleMapping, UserRole } from "@c4visual/api-contract";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { Label } from "../views/ui/panel";
import { useCreateRoleMapping } from "./queries";
import { departmentFocus, INPUT, RoleFields } from "./role-fields";
import {
  type DepartmentChoice,
  formProblems,
  mappingDepartment,
  mappingProblem,
} from "./role-mappings";

/**
 * "Zuordnung hinzufügen" (520px, docs/design/README.md): GRUPPE exactly as the claim carries it,
 * ROLLE as a `Segmented` with one line on what the role may, and ABTEILUNG only for Key-User and
 * then required (`main`'s departments by name, the id in Plex Mono), with ANDERE ABTEILUNG below
 * for a typed id that `main` does not declare yet (Plex Mono, `lower_snake_case`). A 409 is
 * the note "Diese Zuordnung gibt es schon." in the dialog, a 400 marks its field; the dialog stays
 * open.
 */
export function AddMappingDialog(props: {
  readonly open: boolean;
  /** `main`'s departments; `undefined` while they load. */
  readonly departments: readonly DepartmentChoice[] | undefined;
  /** The ids a new department cannot take on `main` (`useMainTakenIds`). */
  readonly taken: ReadonlyMap<string, string>;
  readonly onClose: () => void;
  readonly onAdded: (mapping: RoleMapping) => void;
}) {
  const create = useCreateRoleMapping();
  const close = () => {
    create.reset();
    props.onClose();
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[calc(100vh-108px)] w-[520px] overflow-y-auto">
        {/* Mounted per opening: every opening starts with an empty form. */}
        {props.open && (
          <MappingForm
            create={create}
            departments={props.departments}
            taken={props.taken}
            onCancel={close}
            onAdded={(mapping) => {
              create.reset();
              props.onAdded(mapping);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MappingForm(props: {
  readonly create: ReturnType<typeof useCreateRoleMapping>;
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly taken: ReadonlyMap<string, string>;
  readonly onCancel: () => void;
  readonly onAdded: (mapping: RoleMapping) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { create } = props;
  const groupInput = useRef<HTMLInputElement>(null);
  const departmentSelect = useRef<HTMLSelectElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);
  const [group, setGroup] = useState("");
  const [role, setRole] = useState<UserRole>("viewer");
  const [department, setDepartment] = useState("");
  const [other, setOther] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const local = formProblems({ group, role, department, other }, props.taken);
  const server = create.isError ? mappingProblem(create.error) : undefined;
  const groupInvalid = (submitted && local.group) || server?.kind === "group";
  const note =
    server === undefined || server.kind === "group" || server.kind === "department"
      ? undefined
      : server.kind === "conflict"
        ? t("admin.add.conflict")
        : t(server.kind === "unknown" ? "shell.unknown.list" : "admin.errors.failed");

  // An edit answers a refused request: the server's verdict no longer applies.
  const edited = () => {
    if (create.isError) create.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (local.group) return groupInput.current?.focus();
    const focus = departmentFocus({ role, department, other }, props.departments, props.taken);
    if (focus !== undefined) {
      return (focus === "other" ? otherInput : departmentSelect).current?.focus();
    }
    create.mutate(
      role === "keyuser"
        ? { group: group.trim(), role, department: mappingDepartment({ department, other }) }
        : { group: group.trim(), role },
      { onSuccess: props.onAdded },
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("admin.add.title")}</DialogTitle>
      </div>
      <div className="flex flex-col gap-5 px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-group`}>
            <Label>{t("admin.add.group")}</Label>
          </label>
          <input
            ref={groupInput}
            id={`${id}-group`}
            type="text"
            value={group}
            maxLength={300}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              edited();
              setGroup(event.currentTarget.value);
            }}
            aria-invalid={groupInvalid}
            aria-describedby={`${id}-group-hint`}
            className={cn(INPUT, "font-mono text-xs")}
          />
          <p
            id={`${id}-group-hint`}
            role={groupInvalid ? "alert" : undefined}
            className={cn("text-xs", groupInvalid ? "text-error-text" : "text-text-3")}
          >
            {groupInvalid ? t("admin.add.groupInvalid") : t("admin.add.groupHint")}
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
        <Button onClick={props.onCancel}>{t("admin.add.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {t("admin.add.submit")}
        </Button>
      </div>
    </form>
  );
}
