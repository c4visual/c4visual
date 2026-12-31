import {
  LOGIN_PAGE_PATH,
  type LocalAccount,
  LocalAccountDisplayName,
  LocalAccountUsername,
  type UserRole,
} from "@c4visual/api-contract";
import { XIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { z } from "zod";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { CodeBlock, CopyButton } from "../account/dialog-parts";
import { Label } from "../views/ui/panel";
import {
  type AccountAction,
  accountActionProblem,
  accountName,
  createAccountProblem,
  useCreateLocalAccount,
  useLocalAccountAction,
} from "./local-accounts";
import { departmentFocus, INPUT, RoleFields } from "./role-fields";
import { type DepartmentChoice, mappingDepartment } from "./role-mappings";

/** The email as the contract's `CreateLocalAccountRequest` takes it. */
const Email = z.email().max(320);

/**
 * "Konto anlegen" (520px, ADR-0038; the parts of "Rolle zuweisen" and of the token page's
 * shown-once dialog): BENUTZERNAME, NAME, E-MAIL (optional), then ROLLE, ABTEILUNG and ANDERE
 * ABTEILUNG as in "Rolle zuweisen"; then, in the same dialog, the one-time password the server
 * generated, shown once. While it shows, only × and "Fertig" close the dialog (not Esc, not a
 * click outside), and closing drops it: nothing keeps it. While the request runs, nothing closes
 * it: a close then would drop the answer, and with it the password, though the account exists. A 409 marks the user name as taken, a
 * 400 marks its field; the dialog stays open.
 */
export function CreateLocalAccountDialog(props: {
  readonly open: boolean;
  /** `main`'s departments; `undefined` while they load. */
  readonly departments: readonly DepartmentChoice[] | undefined;
  /** The ids a new department cannot take on `main` (`useMainTakenIds`). */
  readonly taken: ReadonlyMap<string, string>;
  readonly onClose: () => void;
  /** After the server created the account (the dialog still shows its password). */
  readonly onCreated: (account: LocalAccount) => void;
}) {
  const create = useCreateLocalAccount();
  const created = create.data;
  const close = () => {
    create.reset();
    props.onClose();
  };
  const keepOpen = (event: Event) => {
    if (created !== undefined || create.isPending) event.preventDefault();
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="max-h-[calc(100vh-108px)] w-[520px] overflow-y-auto"
        onEscapeKeyDown={keepOpen}
        onInteractOutside={keepOpen}
      >
        {created !== undefined ? (
          <OneTimePassword
            title="admin.localAccounts.oneTime.titleCreated"
            account={created.account}
            password={created.password}
            onDone={close}
          />
        ) : (
          // Mounted per opening: every opening starts with an empty form.
          props.open && (
            <AccountForm
              create={create}
              departments={props.departments}
              taken={props.taken}
              onCancel={close}
              onCreated={props.onCreated}
            />
          )
        )}
      </DialogContent>
    </Dialog>
  );
}

function AccountForm(props: {
  readonly create: ReturnType<typeof useCreateLocalAccount>;
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly taken: ReadonlyMap<string, string>;
  readonly onCancel: () => void;
  readonly onCreated: (account: LocalAccount) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { create } = props;
  const usernameInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const departmentSelect = useRef<HTMLSelectElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("viewer");
  const [department, setDepartment] = useState("");
  const [other, setOther] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const server = create.isError ? createAccountProblem(create.error) : undefined;
  const usernameValid = LocalAccountUsername.safeParse(username).success;
  const nameValid = LocalAccountDisplayName.safeParse(displayName).success;
  const emailValid = email.trim() === "" || Email.safeParse(email.trim()).success;
  const taken = server?.kind === "taken";
  const usernameInvalid = (submitted && !usernameValid) || server?.kind === "username" || taken;
  const nameInvalid = (submitted && !nameValid) || server?.kind === "displayName";
  const emailInvalid = (submitted && !emailValid) || server?.kind === "email";
  const note =
    server?.kind === "disabled"
      ? t("admin.localAccounts.off.disabled")
      : server?.kind === "unknown"
        ? t("admin.localAccounts.create.unknown")
        : server?.kind === "failed"
          ? t("admin.errors.failed")
          : undefined;

  // An edit answers a refused request: the server's verdict no longer applies.
  const edited = () => {
    if (create.isError) create.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!usernameValid) return usernameInput.current?.focus();
    if (!nameValid) return nameInput.current?.focus();
    if (!emailValid) return emailInput.current?.focus();
    const focus = departmentFocus({ role, department, other }, props.departments, props.taken);
    if (focus !== undefined) {
      return (focus === "other" ? otherInput : departmentSelect).current?.focus();
    }
    create.mutate(
      {
        username,
        displayName: displayName.trim(),
        ...(email.trim() === "" ? {} : { email: email.trim() }),
        role,
        ...(role === "keyuser" ? { department: mappingDepartment({ department, other }) } : {}),
      },
      {
        onSuccess: ({ account }) => props.onCreated(account),
        onError: (error) => {
          if (createAccountProblem(error).kind === "taken") usernameInput.current?.focus();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("admin.localAccounts.create.title")}</DialogTitle>
      </div>
      <div className="flex flex-col gap-5 px-[18px] py-4">
        <Field
          id={`${id}-username`}
          label={t("admin.localAccounts.create.username")}
          invalid={usernameInvalid}
          hint={
            taken
              ? t("admin.localAccounts.create.usernameTaken")
              : usernameInvalid
                ? t("admin.localAccounts.create.usernameInvalid")
                : t("admin.localAccounts.create.usernameHint")
          }
        >
          <input
            ref={usernameInput}
            id={`${id}-username`}
            type="text"
            value={username}
            maxLength={64}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            onChange={(event) => {
              edited();
              // The sign-in lower-cases what is typed: the form shows the name as it is stored.
              setUsername(event.currentTarget.value.toLowerCase());
            }}
            aria-invalid={usernameInvalid}
            aria-describedby={`${id}-username-hint`}
            className={cn(INPUT, "font-mono text-xs")}
          />
        </Field>
        <Field
          id={`${id}-name`}
          label={t("admin.localAccounts.create.displayName")}
          invalid={nameInvalid}
          hint={
            nameInvalid
              ? t("admin.localAccounts.create.displayNameMissing")
              : t("admin.localAccounts.create.displayNameHint")
          }
        >
          <input
            ref={nameInput}
            id={`${id}-name`}
            type="text"
            value={displayName}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => {
              edited();
              setDisplayName(event.currentTarget.value);
            }}
            aria-invalid={nameInvalid}
            aria-describedby={`${id}-name-hint`}
            className={INPUT}
          />
        </Field>
        <Field
          id={`${id}-email`}
          label={t("admin.localAccounts.create.email")}
          invalid={emailInvalid}
          hint={
            emailInvalid
              ? t("admin.localAccounts.create.emailInvalid")
              : t("admin.localAccounts.create.emailHint")
          }
        >
          <input
            ref={emailInput}
            id={`${id}-email`}
            type="email"
            value={email}
            maxLength={320}
            autoComplete="off"
            onChange={(event) => {
              edited();
              setEmail(event.currentTarget.value);
            }}
            aria-invalid={emailInvalid}
            aria-describedby={`${id}-email-hint`}
            className={INPUT}
          />
        </Field>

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

        <DialogNote>{t("admin.localAccounts.create.passwordNote")}</DialogNote>
        {note !== undefined && <DialogNote role="alert">{note}</DialogNote>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button disabled={create.isPending} onClick={props.onCancel}>
          {t("admin.localAccounts.create.cancel")}
        </Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {t("admin.localAccounts.create.submit")}
        </Button>
      </div>
    </form>
  );
}

/** One labelled field with its hint line, which turns into the field's problem. */
function Field(props: {
  readonly id: string;
  readonly label: string;
  readonly invalid: boolean;
  readonly hint: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id}>
        <Label>{props.label}</Label>
      </label>
      {props.children}
      <p
        id={`${props.id}-hint`}
        role={props.invalid ? "alert" : undefined}
        className={cn("text-xs", props.invalid ? "text-error-text" : "text-text-3")}
      >
        {props.hint}
      </p>
    </div>
  );
}

/**
 * The shown-once state of "Konto anlegen" and "Passwort zurücksetzen" (the token page's "Token
 * angelegt"): the user name, the one-time password and the sign-in page's address, each with
 * "Kopieren", and how to hand them over.
 */
function OneTimePassword(props: {
  readonly title:
    | "admin.localAccounts.oneTime.titleCreated"
    | "admin.localAccounts.oneTime.titleReset";
  readonly account: LocalAccount;
  readonly password: string;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  // The form that had the focus is gone: start reading at the new content.
  useEffect(() => body.current?.focus(), []);
  const signIn = `${window.location.origin}${LOGIN_PAGE_PATH}`;
  return (
    <>
      <div className="flex items-center gap-3 border-border border-b px-[18px] py-3.5">
        <DialogTitle className="flex-1">{t(props.title)}</DialogTitle>
        <Button
          size="icon"
          className="size-9"
          aria-label={t("account.created.close")}
          onClick={props.onDone}
        >
          <XIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        </Button>
      </div>
      <div ref={body} tabIndex={-1} className="flex flex-col gap-4 px-[18px] py-4 outline-none">
        <DialogNote>
          <Trans
            i18nKey="admin.localAccounts.oneTime.once"
            components={{ b: <b className="font-semibold" /> }}
          />
        </DialogNote>
        <CopyValue
          label={t("admin.localAccounts.oneTime.username")}
          text={props.account.username}
        />
        <CopyValue label={t("admin.localAccounts.oneTime.password")} text={props.password} />
        <CopyValue label={t("admin.localAccounts.oneTime.signIn")} text={signIn} />
        <p className="text-text-3 text-xs">
          {t("admin.localAccounts.oneTime.handOver", { person: accountName(props.account) })}
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button variant="primary" onClick={props.onDone}>
          {t("account.created.done")}
        </Button>
      </div>
    </>
  );
}

/** One labelled value to copy: the label, the code block and "Kopieren". */
function CopyValue(props: { readonly label: string; readonly text: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="m-0">
        <Label>{props.label}</Label>
      </h3>
      <div className="flex flex-wrap items-center gap-2">
        <CodeBlock>{props.text}</CodeBlock>
        <CopyButton text={props.text} name={props.label} />
      </div>
    </section>
  );
}

const CONFIRM_KEYS = {
  reset: {
    title: "admin.localAccounts.confirm.reset.title",
    description: "admin.localAccounts.confirm.reset.description",
    confirm: "admin.localAccounts.confirm.reset.confirm",
  },
  disable: {
    title: "admin.localAccounts.confirm.disable.title",
    description: "admin.localAccounts.confirm.disable.description",
    confirm: "admin.localAccounts.confirm.disable.confirm",
  },
  enable: {
    title: "admin.localAccounts.confirm.enable.title",
    description: "admin.localAccounts.confirm.enable.description",
    confirm: "admin.localAccounts.confirm.enable.confirm",
  },
  delete: {
    title: "admin.localAccounts.confirm.delete.title",
    description: "admin.localAccounts.confirm.delete.description",
    confirm: "admin.localAccounts.confirm.delete.confirm",
  },
} as const satisfies Record<AccountAction, object>;

/** What the page asks the dialog to do: one action on one account. */
export interface AccountActionRequest {
  readonly action: AccountAction;
  readonly account: LocalAccount;
}

/**
 * The confirmation of a row action (520px, the look of "Rolle entfernen?"): "Passwort
 * zurücksetzen?", "Konto deaktivieren?", "Konto aktivieren?" or "Konto löschen?", each with what
 * it does and that it is audited. After a reset the same dialog shows the new one-time password
 * once (as after "Konto anlegen"); while the request runs nothing closes the dialog, whose answer
 * (a reset's password) would be lost though the server acted. A 404 means the account is gone: the dialog closes and the
 * page says so (`gone`). A delete refused because the person signed in meanwhile says to disable
 * instead; other failures stay as a note. The confirming button is the normal primary one: red is
 * for errors.
 */
export function LocalAccountActionDialog(props: {
  readonly request: AccountActionRequest | undefined;
  readonly onClose: () => void;
  /** After the server did it (`gone`: the account was gone already). */
  readonly onDone: (request: AccountActionRequest, gone: boolean) => void;
  /** Where the focus goes when the row that opened the dialog is gone. */
  readonly onFocusLost: () => void;
}) {
  const opener = useRef<Element | null>(null);
  const { t } = useTranslation();
  const act = useLocalAccountAction();
  const { request } = props;
  const reset = act.data?.action === "reset" ? act.data : undefined;
  const close = () => {
    act.reset();
    props.onClose();
  };
  const keepOpen = (event: Event) => {
    if (reset !== undefined || act.isPending) event.preventDefault();
  };
  const confirm = (target: AccountActionRequest) =>
    act.mutate(
      { action: target.action, id: target.account.id },
      {
        onSuccess: (result) => {
          props.onDone(target, false);
          // A reset stays open: its one-time password shows once.
          if (result.action !== "reset") close();
        },
        onError: (error) => {
          if (accountActionProblem(error) !== "gone") return;
          props.onDone(target, true);
          close();
        },
      },
    );
  const problem = act.isError ? accountActionProblem(act.error) : undefined;
  const person = request === undefined ? "" : accountName(request.account);

  return (
    <Dialog open={request !== undefined} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="max-h-[calc(100vh-108px)] w-[520px] overflow-y-auto"
        onEscapeKeyDown={keepOpen}
        onInteractOutside={keepOpen}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected === true) return;
          event.preventDefault();
          props.onFocusLost();
        }}
      >
        {request !== undefined &&
          (reset !== undefined ? (
            <OneTimePassword
              title="admin.localAccounts.oneTime.titleReset"
              account={reset.account}
              password={reset.password}
              onDone={close}
            />
          ) : (
            <>
              <div className="border-border border-b px-[18px] py-3.5">
                <DialogTitle>{t(CONFIRM_KEYS[request.action].title)}</DialogTitle>
                <DialogDescription className="mt-1">
                  {t(CONFIRM_KEYS[request.action].description, { person })}
                </DialogDescription>
                <p className="mt-1 text-sm text-text-3">
                  {t("admin.localAccounts.confirm.audited")}
                </p>
              </div>
              {problem !== undefined && problem !== "gone" && (
                <div className="px-[18px] pt-4">
                  <DialogNote role="alert">
                    {problem === "signedIn"
                      ? t("admin.localAccounts.confirm.delete.signedIn", { person })
                      : problem === "disabled"
                        ? t("admin.localAccounts.off.disabled")
                        : problem !== "unknown"
                          ? t("admin.errors.failed")
                          : request.action === "reset"
                            ? t("admin.localAccounts.confirm.reset.unknown")
                            : t("shell.unknown.again")}
                  </DialogNote>
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
                <Button disabled={act.isPending} onClick={close}>
                  {t("admin.localAccounts.confirm.cancel")}
                </Button>
                <Button
                  variant="primary"
                  disabled={act.isPending || problem === "signedIn"}
                  onClick={() => confirm(request)}
                >
                  {t(CONFIRM_KEYS[request.action].confirm)}
                </Button>
              </div>
            </>
          ))}
      </DialogContent>
    </Dialog>
  );
}
