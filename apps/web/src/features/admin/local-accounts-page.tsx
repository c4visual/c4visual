import type { LocalAccount, LocalAccountsResponse } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { Chip } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import {
  type AccountActionRequest,
  CreateLocalAccountDialog,
  LocalAccountActionDialog,
} from "./local-account-dialogs";
import {
  type AccountAction,
  accountActions,
  accountName,
  accountState,
  localAccountsQuery,
} from "./local-accounts";
import type { DepartmentChoice } from "./role-mappings";
import { useMainDepartments, useMainTakenIds, useMappingRole } from "./role-mappings-page";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";
/**
 * The row actions' column: sticky at the scroller's right edge, as the process matrix keeps its
 * first column (`STICKY_FIRST`), so a table wider than its card never hides them.
 */
const ACTIONS =
  "sticky right-0 z-10 bg-surface group-data-[covered]/accounts:shadow-[inset_1px_0_0_var(--c4v-border)]";

/**
 * Marks the scroller with `data-covered` while columns lie under the sticky actions (it is not
 * scrolled to its end), so their column draws the table's line at its left edge, as the matrix's
 * frozen column does while scrolled (`markScrolled`). On the element itself: nothing renders.
 */
function markCovered(scroller: HTMLElement): void {
  scroller.toggleAttribute(
    "data-covered",
    scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1,
  );
}

/** Keeps `markCovered` current while the scroller or the table changes size. */
function useCoveredMark(): (scroller: HTMLDivElement | null) => void {
  const observer = useRef<ResizeObserver>(undefined);
  return useCallback((scroller: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = undefined;
    if (scroller === null) return;
    markCovered(scroller);
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(() => markCovered(scroller));
    observer.current.observe(scroller);
    const table = scroller.firstElementChild;
    if (table !== null) observer.current.observe(table);
  }, []);
}

const CODE = { code: <code className="font-mono text-xs" /> };

const ACTION_KEYS = {
  reset: {
    label: "admin.localAccounts.action.reset",
    named: "admin.localAccounts.action.resetNamed",
  },
  disable: {
    label: "admin.localAccounts.action.disable",
    named: "admin.localAccounts.action.disableNamed",
  },
  enable: {
    label: "admin.localAccounts.action.enable",
    named: "admin.localAccounts.action.enableNamed",
  },
  delete: {
    label: "admin.localAccounts.action.delete",
    named: "admin.localAccounts.action.deleteNamed",
  },
} as const satisfies Record<AccountAction, object>;

const DONE_KEYS = {
  reset: "admin.localAccounts.status.reset",
  disable: "admin.localAccounts.status.disabled",
  enable: "admin.localAccounts.status.enabled",
  delete: "admin.localAccounts.status.deleted",
} as const satisfies Record<AccountAction, string>;

/**
 * `/admin/local-accounts` (Administration · Lokale Konten, ADR-0038; built from the parts of
 * "Direkte Rollen" and the token page, no look of its own): the accounts an admin creates for
 * people without a company login. "Konto anlegen" opens the create dialog, which shows the
 * generated one-time password once; each row offers "Passwort zurücksetzen", "Deaktivieren" or
 * "Aktivieren", and "Löschen" while the account never signed in; each asks first. While local
 * accounts are off (`C4V_LOCAL_ACCOUNTS`), the page explains the setting instead of the list.
 * Admins only: others get the "Nur für Administratoren." note, and the server refuses the routes
 * anyway.
 */
export function LocalAccountsPage() {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const { data: session } = useSession();
  const accounts = useQuery({ ...localAccountsQuery, enabled: admin });
  const departments = useMainDepartments(admin);
  const taken = useMainTakenIds(admin);
  const forbidden = isForbidden(accounts.error);
  useReloadSessionWhenForbidden(forbidden);
  const [creating, setCreating] = useState(false);
  const [request, setRequest] = useState<AccountActionRequest>();
  const [status, setStatus] = useState("");
  const headingId = useId();
  const statusLine = useRef<HTMLParagraphElement>(null);
  const enabled = accounts.data?.enabled === true;

  let body: ReactNode;
  if (accounts.isPending) {
    body = (
      <p role="status" className="px-[18px] py-6 text-[13px] text-text-muted">
        {t("admin.localAccounts.loading")}
      </p>
    );
  } else if (accounts.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="alert" className="text-sm text-text-3">
          {t("admin.localAccounts.loadError")}
        </p>
        <Button onClick={() => void accounts.refetch()}>{t("admin.localAccounts.retry")}</Button>
      </div>
    );
  } else if (accounts.data.accounts.length === 0) {
    body = <p className="px-[18px] py-6 text-sm text-text-3">{t("admin.localAccounts.empty")}</p>;
  } else {
    body = (
      <AccountTable
        accounts={accounts.data.accounts}
        departments={departments}
        selfId={session?.user.id}
        onAction={(action, account) => setRequest({ action, account })}
      />
    );
  }

  return (
    <AdminPage
      title={t("admin.localAccounts.title")}
      subtitle={t("admin.localAccounts.subtitle")}
      forbidden={forbidden}
      action={
        enabled && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            {t("admin.localAccounts.add")}
          </Button>
        )
      }
    >
      {accounts.isSuccess && !enabled ? (
        <OffNote setting={accounts.data} />
      ) : (
        <>
          <AdminNote role="note">
            <Trans
              i18nKey="admin.localAccounts.note"
              components={{ a: <Link to="/admin/role-assignments" /> }}
            />
          </AdminNote>
          <section
            aria-labelledby={headingId}
            className="rounded-xl border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
              <h2 id={headingId} className="font-semibold text-base">
                {t("admin.localAccounts.panel")}
              </h2>
              {accounts.isSuccess && (
                <span className="text-[13px] text-text-3">
                  {t("admin.localAccounts.count", { count: accounts.data.accounts.length })}
                </span>
              )}
            </div>
            {/* Changes are announced here, above the table. */}
            <p
              ref={statusLine}
              role="status"
              tabIndex={-1}
              className={cn(
                "px-[18px] text-[13px] text-text-2 outline-none",
                status !== "" && "pt-3",
              )}
            >
              {status}
            </p>
            {body}
          </section>
        </>
      )}
      <CreateLocalAccountDialog
        open={creating}
        departments={departments}
        taken={taken}
        onClose={() => setCreating(false)}
        onCreated={(account) =>
          setStatus(t("admin.localAccounts.status.created", { person: accountName(account) }))
        }
      />
      <LocalAccountActionDialog
        request={request}
        onFocusLost={() => statusLine.current?.focus()}
        onClose={() => setRequest(undefined)}
        onDone={(done, gone) =>
          setStatus(
            t(gone ? "admin.localAccounts.status.gone" : DONE_KEYS[done.action], {
              person: accountName(done.account),
            }),
          )
        }
      />
    </AdminPage>
  );
}

/**
 * Why there is no list: `auto` with the company login configured (accounts come from there, and
 * how to turn local ones on on purpose), or the setting says `false`.
 */
function OffNote({ setting }: { readonly setting: LocalAccountsResponse }) {
  return (
    <AdminNote role="note">
      {setting.setting === "auto" ? (
        <Trans
          i18nKey="admin.localAccounts.off.auto"
          components={{ ...CODE, a: <Link to="/admin/role-mappings" /> }}
        />
      ) : (
        <Trans i18nKey="admin.localAccounts.off.false" components={CODE} />
      )}
    </AdminNote>
  );
}

function AccountTable(props: {
  readonly accounts: readonly LocalAccount[];
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly selfId: string | undefined;
  readonly onAction: (action: AccountAction, account: LocalAccount) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const roleOf = useMappingRole(props.departments);
  const covered = useCoveredMark();
  // No fixed minimum width: a wide table would push "Deaktivieren" and
  // "Löschen" out of the card at 1024px without a hint. The columns shrink to their content (the
  // email after its "@", the last sign-in and its heading wrap, the row's buttons stack); what
  // still does not fit scrolls under the row actions, which stay in view at the card's right edge
  // (`ACTIONS`).
  return (
    <div
      ref={covered}
      className="group/accounts relative overflow-x-auto overflow-y-hidden"
      onScroll={(event) => markCovered(event.currentTarget)}
    >
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              {t("admin.localAccounts.column.person")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.localAccounts.column.username")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.localAccounts.column.roles")}
            </th>
            <th scope="col" className={cn(HEAD, "whitespace-normal px-2")}>
              {t("admin.localAccounts.column.lastSignIn")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.localAccounts.column.state")}
            </th>
            <th scope="col" className={cn(HEAD, ACTIONS, "px-[18px]")}>
              <span className="sr-only">{t("admin.localAccounts.column.action")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.accounts.map((account) => {
            const self = account.id === props.selfId;
            const state = accountState(account);
            const person = accountName(account);
            return (
              <tr
                key={account.id}
                className={cn(
                  "border-border border-b last:border-b-0",
                  state === "disabled" && "text-text-3",
                )}
                data-state={state}
              >
                <td className={cn(CELL, "px-[18px]")}>
                  <span className="flex flex-col">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{person}</span>
                      {self && <Chip>{t("admin.localAccounts.own")}</Chip>}
                    </span>
                    {account.email !== null && (
                      <span className="text-text-3 text-xs">
                        <EmailText email={account.email} />
                      </span>
                    )}
                  </span>
                </td>
                <td className={cn(CELL, "px-2 font-mono text-xs")}>{account.username}</td>
                <td className={cn(CELL, "px-2")}>
                  {account.roles.length === 0 ? (
                    <span className="text-text-3">{t("admin.localAccounts.noRole")}</span>
                  ) : (
                    <span className="flex flex-wrap gap-1.5">
                      {account.roles.map((role) => (
                        <Chip key={`${role.role}:${role.department ?? ""}`}>{roleOf(role)}</Chip>
                      ))}
                    </span>
                  )}
                </td>
                <td className={cn(CELL, "px-2")}>
                  {account.lastLoginAt === null ? (
                    t("admin.localAccounts.never")
                  ) : (
                    <time dateTime={account.lastLoginAt}>
                      {formatDate(locale, account.lastLoginAt)}
                    </time>
                  )}
                </td>
                <td className={cn(CELL, "whitespace-nowrap px-2")}>
                  {state === "active" ? (
                    t("admin.localAccounts.state.active")
                  ) : (
                    <Chip>{t(`admin.localAccounts.state.${state}`)}</Chip>
                  )}
                </td>
                <td className={cn(CELL, ACTIONS, "px-[18px] text-right")}>
                  <span className="inline-flex flex-wrap justify-end gap-2">
                    {accountActions(account, self).map((action) => (
                      <Button
                        key={action}
                        className="min-h-9"
                        aria-label={t(ACTION_KEYS[action].named, { person })}
                        onClick={() => props.onAction(action, account)}
                      >
                        {t(ACTION_KEYS[action].label)}
                      </Button>
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** An email that may wrap after its "@" in a narrow table, never inside a name. */
function EmailText({ email }: { readonly email: string }) {
  const at = email.lastIndexOf("@");
  if (at <= 0) return email;
  return (
    <>
      {email.slice(0, at + 1)}
      <wbr />
      {email.slice(at + 1)}
    </>
  );
}
