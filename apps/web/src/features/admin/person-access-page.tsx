import type {
  AdminApiToken,
  AdminApiTokensResponse,
  AdminUser,
  RoleAssignment,
  UserAccess,
} from "@c4visual/api-contract";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { orUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { formatDate, formatDateTime } from "../account/api-tokens";
import { Chip } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { ownerName } from "./all-tokens";
import { TokenTable } from "./all-tokens-page";
import { EndSessionsDialog } from "./end-sessions-dialog";
import { type PeopleSearch, type PersonRole, personRoles, personTokens } from "./person-access";
import {
  allApiTokensQuery,
  isGone,
  useRevokeAnyApiToken,
  useRoleAssignments,
  useUserAccess,
} from "./queries";
import { RemoveAssignmentDialog } from "./remove-assignment-dialog";
import { type RevokeAllTarget, RevokeAllTokensDialog } from "./revoke-all-tokens-dialog";
import { RevokeAnyTokenDialog } from "./revoke-any-token-dialog";
import { sortUsers, userOption } from "./role-assignments";
import { INPUT } from "./role-fields";
import type { DepartmentChoice } from "./role-mappings";
import { DepartmentCell, useMainDepartments, useMappingRole } from "./role-mappings-page";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";
const PANEL = "rounded-xl border border-border bg-surface";
const PANEL_HEAD = "flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5";

/**
 * `/admin/people` (docs/design/README.md "Administration · Personen"): one person's access
 * in one place, for offboarding a leaver. The PERSON select of "Rolle zuweisen" (`?user=`), then
 * the panels "Rollen" (direct assignments, removable here, and the roles mappings give through
 * the person's groups), "IdP-Gruppen" (those of the last sign-in), "Sitzungen" (how many are
 * open, "Sitzungen beenden") and "API-Tokens" (the table of "API-Tokens (alle)" without PERSON,
 * "Widerrufen", "Alle Tokens widerrufen"). The dialogs are those of the other Administration
 * pages; each change reloads what it touched. Admins only: others get the "Nur für
 * Administratoren." note, and the server refuses the routes anyway.
 */
export function PersonAccessPage(props: {
  readonly search: PeopleSearch;
  readonly onSearchChange: (search: PeopleSearch) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const admin = useIsAdmin();
  const assignments = useRoleAssignments(admin);
  const userId = props.search.user;
  const access = useUserAccess(userId ?? "", admin && userId !== undefined);
  const tokens = useQuery({ ...allApiTokensQuery, enabled: admin && userId !== undefined });
  const departments = useMainDepartments(admin);
  const forbidden =
    isForbidden(assignments.error) || isForbidden(access.error) || isForbidden(tokens.error);
  useReloadSessionWhenForbidden(forbidden);
  const [status, setStatus] = useState("");
  const statusLine = useRef<HTMLParagraphElement>(null);
  const headingId = useId();
  const selectId = useId();

  const users = sortUsers(assignments.data?.users ?? [], locale);
  const chosen =
    access.data?.user ?? (userId === undefined ? undefined : users.find((u) => u.id === userId));

  let person: ReactNode;
  if (assignments.isPending) {
    person = <Muted role="status">{t("admin.people.loadingPeople")}</Muted>;
  } else if (assignments.isError) {
    person = (
      <Failed text={t("admin.people.peopleError")} onRetry={() => void assignments.refetch()} />
    );
  } else if (userId === undefined) {
    person = <p className="px-[18px] py-6 text-sm text-text-3">{t("admin.people.hint")}</p>;
  } else if (isGone(access.error)) {
    person = (
      <p role="alert" className="px-[18px] py-6 text-sm text-text-3">
        {t("admin.assign.personGone")}
      </p>
    );
  } else if (chosen !== undefined) {
    person = <PersonLine user={chosen} />;
  }

  return (
    <AdminPage
      title={t("admin.people.title")}
      subtitle={t("admin.people.subtitle")}
      forbidden={forbidden}
    >
      <AdminNote role="note">
        <Trans i18nKey="admin.people.leaver" components={{ b: <b className="text-text" /> }} />
      </AdminNote>
      <section aria-labelledby={headingId} className={PANEL}>
        <div className={PANEL_HEAD}>
          <h2 id={headingId} className="font-semibold text-base">
            {t("admin.people.panel")}
          </h2>
          <span className="flex-1" />
          <label htmlFor={selectId} className="sr-only">
            {t("admin.people.choose")}
          </label>
          <select
            id={selectId}
            value={userId ?? ""}
            disabled={!assignments.isSuccess}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setStatus("");
              props.onSearchChange(next === "" ? {} : { user: next });
            }}
            className={cn(INPUT, "w-full max-w-[320px] text-[13px]")}
          >
            <option value="">{t("admin.assign.personPlaceholder")}</option>
            {/* A linked person the list lacks (gone, or still loading) stays selectable. */}
            {userId !== undefined && !users.some((user) => user.id === userId) && (
              <option value={userId}>{chosen === undefined ? userId : userOption(chosen)}</option>
            )}
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {userOption(user)}
              </option>
            ))}
          </select>
        </div>
        {/* Removals, revocations and ended sessions are announced here. */}
        <p
          ref={statusLine}
          role="status"
          tabIndex={-1}
          className={cn("px-[18px] text-[13px] text-text-2 outline-none", status !== "" && "pt-3")}
        >
          {status}
        </p>
        {person}
      </section>
      {userId !== undefined && !isGone(access.error) && (
        <PersonPanels
          key={userId}
          userId={userId}
          access={access}
          assignments={assignments.data?.assignments}
          users={assignments.data?.users}
          tokens={tokens}
          departments={departments}
          onStatus={(text) => setStatus(text)}
          focusStatus={() => statusLine.current?.focus()}
        />
      )}
    </AdminPage>
  );
}

/** The chosen person: name, "lokaler Administrator", email and their last sign-in. */
function PersonLine(props: { readonly user: AdminUser }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { user } = props;
  const name = ownerName(user);
  return (
    <div className="flex flex-col gap-0.5 px-[18px] py-3.5 text-[13px]">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">{name}</span>
        {user.local && <Chip>{t("admin.roleAssignments.localAdmin")}</Chip>}
      </span>
      {user.email !== null && user.email !== name && (
        <span className="text-text-2">{user.email}</span>
      )}
      <span className="text-text-3 text-xs">
        {user.lastLoginAt === null ? (
          t("admin.allTokens.neverSignedIn")
        ) : (
          <Trans
            i18nKey="admin.allTokens.lastSignIn"
            values={{ date: formatDate(locale, user.lastLoginAt) }}
            components={{ time: <time dateTime={user.lastLoginAt} /> }}
          />
        )}
      </span>
    </div>
  );
}

function PersonPanels(props: {
  readonly userId: string;
  readonly access: UseQueryResult<UserAccess>;
  readonly assignments: readonly RoleAssignment[] | undefined;
  readonly users: readonly AdminUser[] | undefined;
  readonly tokens: UseQueryResult<AdminApiTokensResponse>;
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly onStatus: (text: string) => void;
  readonly focusStatus: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const roleOf = useMappingRole(props.departments);
  const [removing, setRemoving] = useState<RoleAssignment>();
  const [ending, setEnding] = useState(false);
  const [revoking, setRevoking] = useState<AdminApiToken>();
  const [revokingAll, setRevokingAll] = useState<RevokeAllTarget>();
  const remove = useRevokeAnyApiToken();
  const { access, onStatus } = props;
  const now = Date.now();
  const named = (token: AdminApiToken) => ({ name: token.name, owner: ownerName(token.owner) });
  const assignmentNamed = (assignment: RoleAssignment) => ({
    person: ownerName(assignment.user),
    role: roleOf(assignment),
  });

  if (access.isPending) {
    return (
      <section className={PANEL}>
        <Muted role="status">{t("admin.people.loading")}</Muted>
      </section>
    );
  }
  if (access.isError) {
    return (
      <section className={PANEL}>
        <Failed text={t("admin.people.loadError")} onRetry={() => void access.refetch()} />
      </section>
    );
  }
  const { data } = access;
  const roles =
    props.assignments === undefined
      ? undefined
      : personRoles(props.userId, props.assignments, data.mappings);
  const owned =
    props.tokens.data === undefined
      ? undefined
      : personTokens(props.tokens.data.tokens, props.userId, locale);

  const removeExpired = (token: AdminApiToken) =>
    remove.mutateAsync(token.id).then(
      () => onStatus(t("admin.allTokens.removed", named(token))),
      (error: unknown) =>
        onStatus(
          isGone(error)
            ? t("admin.allTokens.alreadyRemoved", named(token))
            : t(orUnknown(error, "admin.errors.failed")),
        ),
    );

  return (
    <>
      <Panel
        title={t("admin.people.roles.panel")}
        hint={
          roles === undefined ? undefined : t("admin.people.roles.count", { count: roles.length })
        }
      >
        {roles === undefined ? (
          <Muted role="status">{t("admin.people.loading")}</Muted>
        ) : roles.length === 0 ? (
          <p className="px-[18px] py-6 text-sm text-text-3">{t("admin.people.roles.empty")}</p>
        ) : (
          <RoleTable
            roles={roles}
            departments={props.departments}
            roleOf={roleOf}
            onRemove={setRemoving}
          />
        )}
        {data.mappings.length > 0 && (
          <p className="border-border border-t px-[18px] py-3 text-text-3 text-xs">
            <Trans
              i18nKey="admin.people.roles.groupNote"
              components={{ a: <Link to="/admin/role-mappings" /> }}
            />
          </p>
        )}
      </Panel>
      <Panel title={t("admin.people.groups.panel")} hint={t("admin.people.groups.hint")}>
        {data.groups.length === 0 ? (
          <p className="px-[18px] py-4 text-sm text-text-3">
            {data.user.local ? t("admin.people.groups.local") : t("admin.people.groups.empty")}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-wrap gap-1.5 px-[18px] py-3.5">
            {data.groups.map((group) => (
              <li key={group}>
                <Chip className="break-all font-mono">{group}</Chip>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel
        title={t("admin.people.sessions.panel")}
        action={<Button onClick={() => setEnding(true)}>{t("admin.endSessions.open")}</Button>}
      >
        <div className="flex flex-col gap-1 px-[18px] py-3.5 text-[13px]">
          <span>
            {data.sessions === 0
              ? t("admin.people.sessions.none")
              : t("admin.people.sessions.open", { count: data.sessions })}
          </span>
          <span className="text-text-3 text-xs">{t("admin.people.sessions.note")}</span>
        </div>
      </Panel>
      <Panel
        title={t("admin.people.tokens.panel")}
        hint={owned === undefined ? undefined : t("admin.allTokens.count", { count: owned.length })}
        action={
          owned !== undefined &&
          owned.length >= 2 && (
            <Button
              aria-label={t("admin.allTokens.revokeAllNamed", { owner: ownerName(data.user) })}
              onClick={() => setRevokingAll({ owner: data.user, count: owned.length })}
            >
              {t("admin.allTokens.revokeAll")}
            </Button>
          )
        }
      >
        {props.tokens.isError ? (
          <Failed
            text={t("admin.allTokens.loadError")}
            onRetry={() => void props.tokens.refetch()}
          />
        ) : owned === undefined ? (
          <Muted role="status">{t("admin.allTokens.loading")}</Muted>
        ) : owned.length === 0 ? (
          <p className="px-[18px] py-4 text-sm text-text-3">{t("admin.people.tokens.empty")}</p>
        ) : (
          <TokenTable
            tokens={owned}
            person={false}
            revokeAll={new Map()}
            now={now}
            removing={remove.isPending ? remove.variables : undefined}
            onRevoke={setRevoking}
            onRevokeAll={setRevokingAll}
            onRemove={(token) => void removeExpired(token)}
          />
        )}
      </Panel>
      <RemoveAssignmentDialog
        assignment={removing}
        roleOf={roleOf}
        onFocusLost={props.focusStatus}
        onClose={() => setRemoving(undefined)}
        onRemoved={(assignment, gone) => {
          setRemoving(undefined);
          onStatus(
            t(
              gone ? "admin.roleAssignments.alreadyRemoved" : "admin.roleAssignments.removed",
              assignmentNamed(assignment),
            ),
          );
        }}
      />
      <EndSessionsDialog
        open={ending}
        users={props.users}
        userId={props.userId}
        onClose={() => setEnding(false)}
        onEnded={(user, ended) => {
          setEnding(false);
          const person = ownerName(user);
          onStatus(
            ended === 0
              ? t("admin.endSessions.noneOpen", { person })
              : t("admin.endSessions.ended", { person, count: ended }),
          );
        }}
      />
      <RevokeAnyTokenDialog
        token={revoking}
        onFocusLost={props.focusStatus}
        onClose={() => setRevoking(undefined)}
        onRevoked={(token, gone) => {
          setRevoking(undefined);
          onStatus(
            t(gone ? "admin.allTokens.alreadyRevoked" : "admin.allTokens.revoked", named(token)),
          );
        }}
      />
      <RevokeAllTokensDialog
        target={revokingAll}
        onFocusLost={props.focusStatus}
        onClose={() => setRevokingAll(undefined)}
        onRevoked={(target, revoked) => {
          setRevokingAll(undefined);
          const owner = ownerName(target.owner);
          onStatus(
            revoked === 0
              ? t("admin.allTokens.alreadyRevokedAll", { owner })
              : t("admin.allTokens.revokedAll", { count: revoked, owner }),
          );
        }}
      />
    </>
  );
}

/** One full-width panel of the page: the h2, a `text-3` hint, an action on the right. */
function Panel(props: {
  readonly title: string;
  readonly hint?: string | undefined;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={PANEL}>
      <div className={PANEL_HEAD}>
        <h2 id={id} className="font-semibold text-base">
          {props.title}
        </h2>
        {props.hint !== undefined && <span className="text-[13px] text-text-3">{props.hint}</span>}
        {props.action !== undefined && props.action !== false && (
          <>
            <span className="flex-1" />
            {props.action}
          </>
        )}
      </div>
      {props.children}
    </section>
  );
}

function Muted(props: { readonly role?: "status"; readonly children: ReactNode }) {
  return (
    <p role={props.role} className="px-[18px] py-6 text-[13px] text-text-muted">
      {props.children}
    </p>
  );
}

function Failed(props: { readonly text: string; readonly onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-start gap-3 px-[18px] py-6">
      <p role="alert" className="text-sm text-text-3">
        {props.text}
      </p>
      <Button onClick={props.onRetry}>{t("admin.people.retry")}</Button>
    </div>
  );
}

function RoleTable(props: {
  readonly roles: readonly PersonRole[];
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly roleOf: (assignment: RoleAssignment) => string;
  readonly onRemove: (assignment: RoleAssignment) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[720px] border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              {t("admin.people.roles.column.role")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.people.roles.column.department")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.people.roles.column.source")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.people.roles.column.created")}
            </th>
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              <span className="sr-only">{t("admin.people.roles.column.action")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.roles.map((row) => (
            <tr
              key={row.source === "direct" ? row.assignment.id : row.mapping.id}
              className="border-border border-b last:border-b-0"
            >
              <td className={cn(CELL, "whitespace-nowrap px-[18px]")}>{t(`role.${row.role}`)}</td>
              <td className={cn(CELL, "px-2")}>
                <DepartmentCell department={row.department} departments={props.departments} />
              </td>
              <td className={cn(CELL, "px-2")}>
                {row.source === "direct" ? (
                  t("admin.people.roles.direct")
                ) : (
                  <span className="flex flex-col">
                    <span>{t("admin.people.roles.group")}</span>
                    <span className="break-all font-mono text-text-3 text-xs">
                      {row.mapping.group}
                    </span>
                  </span>
                )}
              </td>
              <td className={cn(CELL, "whitespace-nowrap px-2")}>
                <time dateTime={row.createdAt}>{formatDateTime(locale, row.createdAt)}</time>
              </td>
              <td className={cn(CELL, "px-[18px] text-right")}>
                {row.source === "direct" && (
                  <Button
                    className="min-h-9"
                    aria-label={t("admin.roleAssignments.removeNamed", {
                      person: ownerName(row.assignment.user),
                      role: props.roleOf(row.assignment),
                    })}
                    onClick={() => props.onRemove(row.assignment)}
                  >
                    {t("admin.roleAssignments.remove")}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
