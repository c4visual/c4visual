import {
  type InterviewInvitation,
  type InterviewInvitationResponse,
  InterviewInviteEmail,
  type InterviewKnownUsersResponse,
  type InterviewProcess,
  type PendingInterviewInvitation,
} from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useContentLocale } from "../../i18n/use-locale";
import { INPUT } from "../admin/role-fields";
import {
  type FocusDraft,
  FocusFields,
  focusNoteTooLong,
  focusRequest,
  NO_FOCUS,
} from "./interview-focus";
import {
  documentRefusalOf,
  invitationProblem,
  knownAccountLabels,
  pendingConflictOf,
  processRefusalOf,
} from "./invitations";
import {
  useCancelInvitation,
  useCreateInvitation,
  useCreatePendingInvitation,
  useRevokePendingInvitation,
} from "./queries";

export interface InterviewDepartmentChoice {
  readonly key: `org:${string}`;
  readonly name: string;
}
/** A process of a department on `main` the dialog offers (ADR-0017, 2026-12-12). */
export interface InterviewProcessChoice {
  readonly key: InterviewProcess;
  readonly name: string;
  readonly department: `org:${string}`;
}
/** A document the interview starts from (#579), with its name on `main`. */
export interface InterviewDocumentChoice {
  readonly key: DocumentKey;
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
  /** A pending invitation for someone who has not signed in yet (ADR-0017, 2026-12-10). */
  readonly onPendingCreated: (value: PendingInterviewInvitation) => void;
  /** Email notifications are on: the invitation goes out by mail (ADR-0036, 2026-12-11). */
  readonly mail: boolean;
  /**
   * The departments' processes on `main` that are not archived, sorted by name: the „Prozess“
   * select offers those of the chosen department (ADR-0017, 2026-12-12).
   */
  readonly processes?: readonly InterviewProcessChoice[];
  /** What the dialog opens with: the deep link's department and process (`invite-link.ts`). */
  readonly initialDepartment?: string | undefined;
  readonly initialProcess?: string | undefined;
  /** The documents chosen on the page „Anleitungen“ (#579): then no process is offered. */
  readonly initialDocuments?: readonly InterviewDocumentChoice[] | undefined;
  /** How many of the chosen documents main no longer has: said, never left out silently. */
  readonly missingDocuments?: number | undefined;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const known = useCreateInvitation(props.viewer, props.onForbidden);
  const pending = useCreatePendingInvitation(props.viewer, props.onForbidden);
  const id = useId();
  const opener = useRef<Element | null>(null);
  const personSelect = useRef<HTMLSelectElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const departmentSelect = useRef<HTMLSelectElement>(null);
  const [mode, setMode] = useState<"account" | "email">("account");
  const [userId, setUserId] = useState("");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState(props.initialDepartment ?? "");
  const [process, setProcess] = useState(props.initialProcess ?? "");
  const [documents, setDocuments] = useState(props.initialDocuments ?? []);
  const processes = (props.processes ?? []).filter((item) => item.department === department);
  const [focus, setFocus] = useState<FocusDraft>(NO_FOCUS);
  const [submitted, setSubmitted] = useState(false);
  /** The address belonged to a known account: the form switched to it. */
  const [switchedToAccount, setSwitchedToAccount] = useState(false);
  const isPending = known.isPending || pending.isPending;
  const reset = () => {
    known.reset();
    pending.reset();
    setSwitchedToAccount(false);
  };
  const close = () => {
    if (!isPending) {
      reset();
      props.onClose();
    }
  };
  const labels = knownAccountLabels(props.users, t("interview.invitations.unnamedAccount"));
  const personValid =
    mode === "account"
      ? props.users.some((user) => user.id === userId)
      : InterviewInviteEmail.safeParse(email).success;
  const departmentValid = props.departments.some((item) => item.key === department);
  // The deep link's process may be archived or gone from main meanwhile: then it is not offered,
  // the select shows „Ganze Abteilung“ and that is what is sent, with a note that says so (#426).
  // The departments and processes come from the same load of main, so once the department is
  // valid, `processes` is complete.
  const processGone =
    departmentValid && process !== "" && !processes.some((item) => item.key === process);
  const chosenProcess = processGone ? "" : process;
  const pendingConflict = pendingConflictOf(pending.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!personValid)
      return (mode === "account" ? personSelect.current : emailInput.current)?.focus();
    if (!departmentValid) return departmentSelect.current?.focus();
    if (focusNoteTooLong(focus))
      return document.querySelector<HTMLTextAreaElement>(`[id="${id}-focus"] textarea`)?.focus();
    if (!props.enabled || isPending) return;
    const chosen = focusRequest(focus);
    const common = {
      department: department as `org:${string}`,
      ...(chosen === undefined ? {} : { focus: chosen }),
      ...(documents.length > 0
        ? { documents: documents.map(({ key }) => key) }
        : chosenProcess === ""
          ? {}
          : { process: chosenProcess as InterviewProcess }),
    };
    if (mode === "account") {
      known.mutate({ userId, ...common }, { onSuccess: props.onCreated });
      return;
    }
    pending.mutate(
      { email, ...common },
      {
        onSuccess: (response) => props.onPendingCreated(response.invitation),
        onError: (error) => {
          const conflict = pendingConflictOf(error);
          if (conflict?.reason !== "known_account" || conflict.userId === null) return;
          // The person has signed in meanwhile: invite their account instead.
          setMode("account");
          setUserId(conflict.userId);
          setSwitchedToAccount(true);
          pending.reset();
        },
      },
    );
  };
  const failure = known.isError ? known.error : pending.isError ? pending.error : null;
  const processRefusal = processRefusalOf(failure);
  const documentRefusal = documentRefusalOf(failure);
  const chooseAgain = (
    <Link to="/r/$ref/instructions" params={{ ref: "main" }}>
      {t("interview.documents.chooseAgain")}
    </Link>
  );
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
              {t("interview.invitations.knownOnly")}{" "}
              {t(props.mail ? "interview.invitations.mailNote" : "interview.invitations.noMail")}
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-4 px-[18px] py-4">
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 font-semibold text-xs">
                {t("interview.invitations.inviteBy")}
              </legend>
              <div className="flex flex-wrap gap-4 text-sm">
                {(["account", "email"] as const).map((value) => (
                  <label key={value} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`${id}-mode`}
                      value={value}
                      checked={mode === value}
                      disabled={isPending}
                      onChange={() => {
                        reset();
                        setMode(value);
                      }}
                    />
                    {t(
                      value === "account"
                        ? "interview.invitations.byAccount"
                        : "interview.invitations.byEmail",
                    )}
                  </label>
                ))}
              </div>
            </fieldset>
            {mode === "account" ? (
              <>
                <label className="flex flex-col gap-1.5" htmlFor={`${id}-person`}>
                  <span className="font-semibold text-xs">{t("interview.invitations.person")}</span>
                  <select
                    ref={personSelect}
                    id={`${id}-person`}
                    value={userId}
                    className={INPUT}
                    disabled={isPending || props.usersPending}
                    aria-invalid={submitted && !personValid}
                    onChange={(event) => {
                      reset();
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
                {switchedToAccount && (
                  <DialogNote role="status">
                    {t("interview.invitations.error.knownAccount")}
                  </DialogNote>
                )}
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
              </>
            ) : (
              <label className="flex flex-col gap-1.5" htmlFor={`${id}-email`}>
                <span className="font-semibold text-xs">
                  {t("interview.invitations.emailLabel")}
                </span>
                <input
                  ref={emailInput}
                  id={`${id}-email`}
                  type="email"
                  autoComplete="off"
                  spellCheck={false}
                  className={INPUT}
                  value={email}
                  disabled={isPending}
                  aria-invalid={submitted && !personValid}
                  aria-describedby={`${id}-email-hint`}
                  onChange={(event) => {
                    reset();
                    setEmail(event.currentTarget.value);
                  }}
                />
              </label>
            )}
            {mode === "email" && (
              <p id={`${id}-email-hint`} className="-mt-2.5 text-sm text-text-3">
                {t("interview.invitations.emailHint")}
              </p>
            )}
            <label className="flex flex-col gap-1.5" htmlFor={`${id}-department`}>
              <span className="font-semibold text-xs">{t("interview.invitations.department")}</span>
              <select
                ref={departmentSelect}
                id={`${id}-department`}
                className={INPUT}
                value={department}
                disabled={isPending || props.departmentsPending}
                aria-invalid={submitted && !departmentValid}
                aria-describedby={`${id}-department-rule`}
                onChange={(event) => {
                  reset();
                  setDepartment(event.currentTarget.value);
                  // Another department's processes are never offered.
                  setProcess("");
                  // Nor its documents.
                  setDocuments([]);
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
            {/* Only `main`'s departments can be invited (ADR-0017, update 2026-12-12). */}
            <p
              id={`${id}-department-rule`}
              className="-mt-2.5 text-sm text-text-3"
              data-invite-department-rule=""
            >
              {t("interview.invitations.departmentRule")}
            </p>
            {documents.length > 0 && (
              <section aria-labelledby={`${id}-documents`} className="flex flex-col gap-1.5">
                <h3 id={`${id}-documents`} className="m-0 font-semibold text-xs">
                  {t("interview.invitations.documentsLabel")}
                </h3>
                <ul className="m-0 list-disc space-y-1 pl-5 text-sm" data-invite-documents="">
                  {documents.map(({ key, name }) => (
                    <li key={key} className="break-words" lang={content}>
                      {name}
                    </li>
                  ))}
                </ul>
                <span className="text-sm text-text-3">
                  {t("interview.invitations.documentsHint")}
                </span>
              </section>
            )}
            {departmentValid && documents.length === 0 && (
              <div className="flex flex-col gap-1.5">
                <label className="font-semibold text-xs" htmlFor={`${id}-process`}>
                  {t("interview.invitations.process")}
                </label>
                <select
                  id={`${id}-process`}
                  className={INPUT}
                  value={chosenProcess}
                  disabled={isPending || processes.length === 0}
                  aria-describedby={`${id}-process-hint`}
                  data-invite-process=""
                  onChange={(event) => {
                    reset();
                    setProcess(event.currentTarget.value);
                  }}
                >
                  <option value="">{t("interview.invitations.chooseProcess")}</option>
                  {processes.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <span id={`${id}-process-hint`} className="text-sm text-text-3">
                  {t(
                    processes.length === 0
                      ? "interview.invitations.noProcesses"
                      : "interview.invitations.processHint",
                  )}
                </span>
              </div>
            )}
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
                disabled={isPending}
                invalid={submitted}
                onChange={(value) => {
                  reset();
                  setFocus(value);
                }}
              />
            </div>
            {(props.missingDocuments ?? 0) > 0 && (
              <DialogNote role="status">
                <span data-invite-documents-gone="">
                  {t(
                    documents.length > 0
                      ? "interview.invitations.documentsSomeGone"
                      : "interview.invitations.documentsAllGone",
                  )}{" "}
                  {chooseAgain}
                </span>
              </DialogNote>
            )}
            {processGone && (
              <DialogNote role="status">
                <span data-invite-process-gone="">
                  {t("interview.invitations.processNoLongerOffered")}
                </span>
              </DialogNote>
            )}
            {submitted && (!personValid || !departmentValid) && (
              <DialogNote role="alert">
                {t(
                  mode === "email" && !personValid
                    ? "interview.invitations.emailInvalid"
                    : "interview.invitations.selectionRequired",
                )}
              </DialogNote>
            )}
            <p className="text-sm text-text-3">{t("interview.invitations.validityAfterCreate")}</p>
            {!props.enabled && (
              <DialogNote role="status">{t("interview.invitations.error.unavailable")}</DialogNote>
            )}
            {failure !== null && (
              <DialogNote role="alert">
                {t(
                  documentRefusal !== null
                    ? documentRefusal === "documents_disabled"
                      ? "interview.documents.disabled"
                      : documentRefusal === "documents_too_long"
                        ? "interview.documents.tooLong"
                        : "interview.documents.changed"
                    : pendingConflict?.reason === "pending_exists"
                      ? "interview.invitations.error.pendingExists"
                      : processRefusal === "process_archived"
                        ? "interview.invitations.error.processArchived"
                        : processRefusal === "process_not_in_department"
                          ? "interview.invitations.error.processNotInDepartment"
                          : invitationProblem(failure),
                )}{" "}
                {documentRefusal !== null &&
                  documentRefusal !== "documents_disabled" &&
                  chooseAgain}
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
            <Button disabled={isPending} onClick={close}>
              {t("interview.invitations.back")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={
                isPending ||
                !props.enabled ||
                (mode === "account" && props.usersPending) ||
                props.departmentsPending
              }
            >
              {t(isPending ? "interview.invitations.saving" : "interview.invitations.invite")}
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

/** Deletes an invitation that waits for a person's first sign-in (ADR-0017, 2026-12-10). */
export function RevokePendingInvitationDialog(props: {
  readonly invitation: PendingInterviewInvitation;
  readonly viewer: string;
  readonly onClose: () => void;
  readonly onRevoked: () => void;
  readonly onFocusLost: () => void;
  readonly onForbidden: () => void;
}) {
  const { t } = useTranslation();
  const revoke = useRevokePendingInvitation(props.viewer, props.onForbidden);
  const opener = useRef<Element | null>(null);
  const close = () => {
    if (!revoke.isPending) props.onClose();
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
            {t("interview.invitations.pendingRevokeDescription", {
              email: props.invitation.email,
            })}
          </DialogDescription>
        </div>
        {revoke.isError && (
          <div className="px-[18px] py-4">
            <DialogNote role="alert">{t(invitationProblem(revoke.error))}</DialogNote>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button disabled={revoke.isPending} onClick={close}>
            {t("interview.invitations.back")}
          </Button>
          <Button
            variant="primary"
            disabled={revoke.isPending}
            onClick={() => revoke.mutate(props.invitation.id, { onSuccess: props.onRevoked })}
          >
            {t(
              revoke.isPending ? "interview.invitations.revoking" : "interview.invitations.revoke",
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
