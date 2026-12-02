import type {
  InterviewInvitation,
  InterviewInvitationResponse,
  InterviewKnownUsersResponse,
} from "@c4visual/api-contract";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { DialogNote } from "../account/dialog-parts";
import { INPUT } from "../admin/role-fields";
import {
  type FocusDraft,
  FocusFields,
  focusNoteTooLong,
  focusRequest,
  NO_FOCUS,
} from "./interview-focus";
import { invitationProblem, knownAccountLabels } from "./invitations";
import { useCancelInvitation, useCreateInvitation } from "./queries";

export interface InterviewDepartmentChoice {
  readonly key: `org:${string}`;
  readonly name: string;
}
export function InviteDialog(props: {
  readonly open: boolean;
  readonly viewer: string;
  readonly users: InterviewKnownUsersResponse["users"];
  readonly usersPending: boolean;
  readonly usersError: unknown;
  readonly moreUsers: boolean;
  readonly loadingMore: boolean;
  readonly onMoreUsers: () => void;
  readonly onRetryUsers: () => void;
  readonly departments: readonly InterviewDepartmentChoice[];
  readonly departmentsPending: boolean;
  readonly departmentsError: unknown;
  readonly onRetryDepartments: () => void;
  readonly onFocusLost: () => void;
  readonly onForbidden: () => void;
  readonly enabled: boolean;
  readonly onClose: () => void;
  readonly onCreated: (value: InterviewInvitationResponse) => void;
}) {
  const { t } = useTranslation();
  const create = useCreateInvitation(props.viewer, props.onForbidden);
  const id = useId();
  const opener = useRef<Element | null>(null);
  const personSelect = useRef<HTMLSelectElement>(null);
  const departmentSelect = useRef<HTMLSelectElement>(null);
  const [userId, setUserId] = useState("");
  const [department, setDepartment] = useState("");
  const [focus, setFocus] = useState<FocusDraft>(NO_FOCUS);
  const [submitted, setSubmitted] = useState(false);
  const close = () => {
    if (!create.isPending) {
      create.reset();
      props.onClose();
    }
  };
  const labels = knownAccountLabels(props.users, t("interview.invitations.unnamedAccount"));
  const personValid = props.users.some((user) => user.id === userId);
  const departmentValid = props.departments.some((item) => item.key === department);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!personValid) return personSelect.current?.focus();
    if (!departmentValid) return departmentSelect.current?.focus();
    if (focusNoteTooLong(focus))
      return document.querySelector<HTMLTextAreaElement>(`[id="${id}-focus"] textarea`)?.focus();
    if (!props.enabled || create.isPending) return;
    const chosen = focusRequest(focus);
    create.mutate(
      {
        userId,
        department: department as `org:${string}`,
        ...(chosen === undefined ? {} : { focus: chosen }),
      },
      {
        onSuccess: props.onCreated,
      },
    );
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="max-h-[calc(100vh-108px)] w-[520px] overflow-y-auto"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current instanceof HTMLElement && opener.current.isConnected)
            opener.current.focus();
          else props.onFocusLost();
        }}
      >
        <form noValidate onSubmit={submit}>
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>{t("interview.invitations.inviteTitle")}</DialogTitle>
            <DialogDescription className="mt-1">
              {t("interview.invitations.knownOnly")}
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-4 px-[18px] py-4">
            <label className="flex flex-col gap-1.5" htmlFor={`${id}-person`}>
              <span className="font-semibold text-xs">{t("interview.invitations.person")}</span>
              <select
                ref={personSelect}
                id={`${id}-person`}
                value={userId}
                className={INPUT}
                disabled={create.isPending || props.usersPending}
                aria-invalid={submitted && !personValid}
                onChange={(event) => {
                  create.reset();
                  setUserId(event.currentTarget.value);
                }}
              >
                <option value="">{t("interview.invitations.choosePerson")}</option>
                {props.users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {labels.get(user.id)}
                  </option>
                ))}
              </select>
            </label>
            {props.usersPending && (
              <p role="status" className="text-sm text-text-3">
                {t("interview.invitations.loading")}
              </p>
            )}
            {props.usersError != null && (
              <DialogNote role="alert">
                {t("interview.invitations.loadFailed")}{" "}
                <Button onClick={props.onRetryUsers}>{t("interview.invitations.retry")}</Button>
              </DialogNote>
            )}
            {props.moreUsers && (
              <Button disabled={props.loadingMore} onClick={props.onMoreUsers}>
                {t("interview.invitations.moreAccounts")}
              </Button>
            )}
            <label className="flex flex-col gap-1.5" htmlFor={`${id}-department`}>
              <span className="font-semibold text-xs">{t("interview.invitations.department")}</span>
              <select
                ref={departmentSelect}
                id={`${id}-department`}
                className={INPUT}
                value={department}
                disabled={create.isPending || props.departmentsPending}
                aria-invalid={submitted && !departmentValid}
                onChange={(event) => {
                  create.reset();
                  setDepartment(event.currentTarget.value);
                }}
              >
                <option value="">{t("interview.invitations.chooseDepartment")}</option>
                {props.departments.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            {props.departmentsError != null && (
              <DialogNote role="alert">
                {t("interview.invitations.namesFailed")}{" "}
                <Button onClick={props.onRetryDepartments}>
                  {t("interview.invitations.retry")}
                </Button>
              </DialogNote>
            )}
            <div id={`${id}-focus`}>
              <FocusFields
                value={focus}
                disabled={create.isPending}
                invalid={submitted}
                onChange={(value) => {
                  create.reset();
                  setFocus(value);
                }}
              />
            </div>
            {submitted && (!personValid || !departmentValid) && (
              <DialogNote role="alert">{t("interview.invitations.selectionRequired")}</DialogNote>
            )}
            <p className="text-sm text-text-3">{t("interview.invitations.validityAfterCreate")}</p>
            {!props.enabled && (
              <DialogNote role="status">{t("interview.invitations.error.unavailable")}</DialogNote>
            )}
            {create.isError && (
              <DialogNote role="alert">
                {t(invitationProblem(create.error))}
                <Button
                  onClick={() => {
                    props.onRetryUsers();
                    props.onRetryDepartments();
                  }}
                >
                  {t("interview.invitations.retry")}
                </Button>
              </DialogNote>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button disabled={create.isPending} onClick={close}>
              {t("interview.invitations.back")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={
                create.isPending || !props.enabled || props.usersPending || props.departmentsPending
              }
            >
              {t(
                create.isPending ? "interview.invitations.saving" : "interview.invitations.invite",
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RevokeInvitationDialog(props: {
  readonly invitation: InterviewInvitation;
  readonly person: string;
  readonly viewer: string;
  readonly onClose: () => void;
  readonly onRevoked: () => void;
  readonly onFocusLost: () => void;
  readonly onForbidden: () => void;
}) {
  const { t } = useTranslation();
  const cancel = useCancelInvitation(props.viewer, props.onForbidden);
  const opener = useRef<Element | null>(null);
  const close = () => {
    if (!cancel.isPending) props.onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="w-[520px]"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current instanceof HTMLElement && opener.current.isConnected)
            opener.current.focus();
          else props.onFocusLost();
        }}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("interview.invitations.revokeTitle")}</DialogTitle>
          <DialogDescription className="mt-1">
            {t("interview.invitations.revokeDescription", { name: props.person })}
          </DialogDescription>
        </div>
        {cancel.isError && (
          <div className="px-[18px] py-4">
            <DialogNote role="alert">
              {t(
                cancel.error instanceof Error &&
                  "code" in cancel.error &&
                  cancel.error.code === "conflict"
                  ? "interview.invitations.error.stateChanged"
                  : invitationProblem(cancel.error),
              )}
            </DialogNote>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button disabled={cancel.isPending} onClick={close}>
            {t("interview.invitations.back")}
          </Button>
          <Button
            variant="primary"
            disabled={cancel.isPending}
            onClick={() =>
              cancel.mutate(props.invitation.id, {
                onSuccess: props.onRevoked,
              })
            }
          >
            {t(
              cancel.isPending ? "interview.invitations.revoking" : "interview.invitations.revoke",
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
