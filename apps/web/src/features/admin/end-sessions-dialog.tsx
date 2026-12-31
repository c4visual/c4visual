import type { AdminUser } from "@c4visual/api-contract";
import { type FormEvent, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { orUnknown, useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { Label } from "../views/ui/panel";
import { isGone, useEndUserSessions } from "./queries";
import { sortUsers, userOption } from "./role-assignments";
import { INPUT } from "./role-fields";

/**
 * "Sitzungen beenden" (520px, docs/design/README.md "Administration · Direkte Rollen"):
 * PERSON, the select of "Rolle zuweisen" (everyone who signed in once), with their last
 * sign-in below; what ending does (signed out in every browser, the IdP decides at the next
 * sign-in, API tokens stay; while mail is configured, `session.mail`, also that their
 * notification mails pause until their next sign-in, ADR-0036), that it is audited, and
 * for the admin's own sessions that they are signed out here too. A 404 is the note "Diese
 * Person gibt es nicht mehr.", other failures `admin.errors.failed`; the dialog stays open.
 * "Sitzungen beenden" is the normal primary button. Opened from a person's access view
 * ("Personen"), the select starts at that person.
 */
export function EndSessionsDialog(props: {
  readonly open: boolean;
  /** Every known user; `undefined` while the list loads. */
  readonly users: readonly AdminUser[] | undefined;
  /** The person the select starts at; without it, every opening starts without one. */
  readonly userId?: string;
  readonly onClose: () => void;
  /** After the server ended them: whose, and how many were open. */
  readonly onEnded: (user: AdminUser, ended: number) => void;
}) {
  const end = useEndUserSessions();
  const close = () => {
    end.reset();
    props.onClose();
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[calc(100vh-108px)] w-[520px] overflow-y-auto">
        {/* Mounted per opening: every opening starts at `userId`, or without a person. */}
        {props.open && (
          <EndSessionsForm
            end={end}
            users={props.users ?? []}
            initialUserId={props.userId ?? ""}
            onCancel={close}
            onEnded={(user, ended) => {
              end.reset();
              props.onEnded(user, ended);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EndSessionsForm(props: {
  readonly end: ReturnType<typeof useEndUserSessions>;
  readonly users: readonly AdminUser[];
  readonly initialUserId: string;
  readonly onCancel: () => void;
  readonly onEnded: (user: AdminUser, ended: number) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { data: session } = useSession();
  const id = useId();
  const { end } = props;
  const personSelect = useRef<HTMLSelectElement>(null);
  const [userId, setUserId] = useState(props.initialUserId);
  const [submitted, setSubmitted] = useState(false);

  const personMissing = submitted && userId === "";
  const users = sortUsers(props.users, locale);
  const chosen = users.find((user) => user.id === userId);
  const note = !end.isError
    ? undefined
    : isGone(end.error)
      ? t("admin.assign.personGone")
      : t(orUnknown(end.error, "admin.errors.failed"));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (chosen === undefined) return personSelect.current?.focus();
    end.mutate(chosen.id, { onSuccess: ({ ended }) => props.onEnded(chosen, ended) });
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("admin.endSessions.title")}</DialogTitle>
        <DialogDescription className="mt-1">
          {t("admin.endSessions.description")}
          {session?.mail === true && ` ${t("admin.endSessions.mailPaused")}`}
        </DialogDescription>
        <p className="mt-1 text-sm text-text-3">{t("admin.endSessions.audited")}</p>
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
              if (end.isError) end.reset();
              setUserId(event.currentTarget.value);
            }}
            aria-invalid={personMissing}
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
            role={personMissing ? "alert" : undefined}
            className={cn("text-xs", personMissing ? "text-error-text" : "text-text-3")}
          >
            {personMissing ? (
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
          {chosen !== undefined && chosen.id === session?.user.id && (
            <p className="text-sm text-text-3">{t("admin.endSessions.self")}</p>
          )}
        </div>
        {note !== undefined && <DialogNote role="alert">{note}</DialogNote>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onCancel}>{t("admin.endSessions.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={end.isPending}>
          {t("admin.endSessions.confirm")}
        </Button>
      </div>
    </form>
  );
}
