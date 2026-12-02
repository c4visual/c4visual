import type { RoleAssignment } from "@c4visual/api-contract";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { isForbidden } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { formatDate, formatDateTime } from "../account/api-tokens";
import { Chip } from "../views/ui/panel";
import { AddAssignmentDialog } from "./add-assignment-dialog";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { ownerName } from "./all-tokens";
import { EndSessionsDialog } from "./end-sessions-dialog";
import { useRoleAssignments } from "./queries";
import { RemoveAssignmentDialog } from "./remove-assignment-dialog";
import { namedVisitorUser, sortAssignments } from "./role-assignments";
import type { DepartmentChoice } from "./role-mappings";
import {
  DepartmentCell,
  useMainDepartments,
  useMainTakenIds,
  useMappingRole,
} from "./role-mappings-page";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";

/**
 * `/admin/role-assignments` (docs/design/README.md, "Administration · Direkte Rollen"):
 * the roles given to one person directly, whatever their IdP groups, a KeyUser assignment with
 * its department. The leaver note points to "API-Tokens", where all of a person's tokens are
 * revoked at once, and to "Sitzungen beenden", which signs one person out of every
 * browser. "Rolle zuweisen" opens the add dialog, "Entfernen" asks first; the list reloads after
 * each change. Admins only: others get the "Nur für Administratoren." note, and the
 * server refuses the routes anyway.
 */
export function RoleAssignmentsPage() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const admin = useIsAdmin();
  const assignments = useRoleAssignments(admin);
  const departments = useMainDepartments(admin);
  const taken = useMainTakenIds(admin);
  const forbidden = isForbidden(assignments.error);
  useReloadSessionWhenForbidden(forbidden);
  const roleOf = useMappingRole(departments);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState(false);
  const [removing, setRemoving] = useState<RoleAssignment>();
  const [status, setStatus] = useState("");
  const headingId = useId();
  const statusLine = useRef<HTMLParagraphElement>(null);
  // The create answer names the visitor as the server stores it; the list's `select` does not
  // reach it.
  const named = (assignment: RoleAssignment) => ({
    person: ownerName(namedVisitorUser(assignment.user, t("admin.publicDemoVisitor"))),
    role: roleOf(assignment),
  });

  let body: ReactNode;
  if (assignments.isPending) {
    body = (
      <p role="status" className="px-[18px] py-6 text-[13px] text-text-muted">
        {t("admin.roleAssignments.loading")}
      </p>
    );
  } else if (assignments.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="alert" className="text-sm text-text-3">
          {t("admin.roleAssignments.loadError")}
        </p>
        <Button onClick={() => void assignments.refetch()}>
          {t("admin.roleAssignments.retry")}
        </Button>
      </div>
    );
  } else if (assignments.data.assignments.length === 0) {
    body = <p className="px-[18px] py-6 text-sm text-text-3">{t("admin.roleAssignments.empty")}</p>;
  } else {
    body = (
      <AssignmentTable
        assignments={sortAssignments(assignments.data.assignments, locale)}
        departments={departments}
        roleOf={roleOf}
        onRemove={setRemoving}
      />
    );
  }

  return (
    <AdminPage
      title={t("admin.roleAssignments.title")}
      subtitle={t("admin.roleAssignments.subtitle")}
      forbidden={forbidden}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setEnding(true)}>{t("admin.endSessions.open")}</Button>
          <Button variant="primary" onClick={() => setAdding(true)}>
            {t("admin.roleAssignments.add")}
          </Button>
        </div>
      }
    >
      <AdminNote role="note">
        <Trans
          i18nKey="admin.roleAssignments.leaver"
          components={{
            b: <b className="text-text" />,
            a: <Link to="/admin/api-tokens" className="underline underline-offset-2" />,
          }}
        />
      </AdminNote>
      <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
          <h2 id={headingId} className="font-semibold text-base">
            {t("admin.roleAssignments.panel")}
          </h2>
          {assignments.isSuccess && (
            <span className="text-[13px] text-text-3">
              {t("admin.roleAssignments.count", { count: assignments.data.assignments.length })}
            </span>
          )}
        </div>
        {/* Additions and removals are announced here, above the table. */}
        <p
          ref={statusLine}
          role="status"
          tabIndex={-1}
          className={cn("px-[18px] text-[13px] text-text-2 outline-none", status !== "" && "pt-3")}
        >
          {status}
        </p>
        {body}
      </section>
      <AddAssignmentDialog
        open={adding}
        users={assignments.data?.users}
        departments={departments}
        taken={taken}
        onClose={() => setAdding(false)}
        onAdded={(assignment) => {
          setAdding(false);
          setStatus(t("admin.roleAssignments.added", named(assignment)));
        }}
      />
      <EndSessionsDialog
        open={ending}
        users={assignments.data?.users}
        onClose={() => setEnding(false)}
        onEnded={(user, ended) => {
          setEnding(false);
          const person = ownerName(user);
          setStatus(
            ended === 0
              ? t("admin.endSessions.noneOpen", { person })
              : t("admin.endSessions.ended", { person, count: ended }),
          );
        }}
      />
      <RemoveAssignmentDialog
        assignment={removing}
        roleOf={roleOf}
        onFocusLost={() => statusLine.current?.focus()}
        onClose={() => setRemoving(undefined)}
        onRemoved={(assignment, gone) => {
          setRemoving(undefined);
          setStatus(
            t(
              gone ? "admin.roleAssignments.alreadyRemoved" : "admin.roleAssignments.removed",
              named(assignment),
            ),
          );
        }}
      />
    </AdminPage>
  );
}

function AssignmentTable(props: {
  readonly assignments: readonly RoleAssignment[];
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
              {t("admin.roleAssignments.column.person")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.roleAssignments.column.role")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.roleAssignments.column.department")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.roleAssignments.column.created")}
            </th>
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              <span className="sr-only">{t("admin.roleAssignments.column.action")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.assignments.map((assignment) => {
            const { user } = assignment;
            return (
              <tr key={assignment.id} className="border-border border-b last:border-b-0">
                <td className={cn(CELL, "px-[18px]")}>
                  <span className="flex flex-col">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{ownerName(user)}</span>
                      {user.local && <Chip>{t("admin.roleAssignments.localAdmin")}</Chip>}
                    </span>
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
                  </span>
                </td>
                <td className={cn(CELL, "whitespace-nowrap px-2")}>
                  {t(`role.${assignment.role}`)}
                </td>
                <td className={cn(CELL, "px-2")}>
                  <DepartmentCell
                    department={assignment.department}
                    departments={props.departments}
                  />
                </td>
                <td className={cn(CELL, "whitespace-nowrap px-2")}>
                  <time dateTime={assignment.createdAt}>
                    {formatDateTime(locale, assignment.createdAt)}
                  </time>
                </td>
                <td className={cn(CELL, "px-[18px] text-right")}>
                  <Button
                    className="min-h-9"
                    aria-label={t("admin.roleAssignments.removeNamed", {
                      person: ownerName(user),
                      role: props.roleOf(assignment),
                    })}
                    onClick={() => props.onRemove(assignment)}
                  >
                    {t("admin.roleAssignments.remove")}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
